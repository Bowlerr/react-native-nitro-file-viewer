import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import {
  verifyAndroidAttemptEvidence,
  writeAndroidAttemptEvidence,
} from '../scripts/e2e/android-attempt-evidence.mjs';
import { captureAndroidAttemptDiagnostics } from '../scripts/e2e/android-attempt-diagnostics.mjs';

const SCOPE = 'android-office-documents';
const FLOWS = [
  'open-document.doc',
  'open-document.docx',
  'password-document-password.doc',
  'password-document-password.docx',
  'fixture-source-integrity',
];
const PHASES = {
  beforeRefresh: 'before-refresh',
  beforeMaestro: 'before-maestro',
  afterMaestro: 'after-maestro',
};
const OUTPUTS = [
  'attempt-evidence.json',
  'attempt-evidence-sha256.txt',
  'attempt-evidence.env',
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const cli = resolve(
  import.meta.dirname,
  '../scripts/e2e/android-attempt-evidence.mjs'
);
function writeJson(root, path, value) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), `${JSON.stringify(value)}\n`);
}
function readJson(root, path) {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}
function fixture(t, { flows = FLOWS, earlier = [] } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'nfv-attempt-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const records = [];
  for (const [index, flowName] of flows.entries()) {
    writeFileSync(join(root, `${flowName}.xml`), '<testsuite/>\n');
    const outcomes = index === 0 ? [...earlier, 'passed'] : ['passed'];
    for (const [offset, outcome] of outcomes.entries()) {
      const attempt = offset + 1;
      const prefix = `debug/${flowName}/attempt-${attempt}-Ab123z/`;
      const maestro =
        outcome === 'refresh-failed'
          ? null
          : {
              durationMs: 1234,
              exitStatus: outcome === 'passed' ? 0 : null,
              signal: outcome === 'passed' ? null : 'SIGTERM',
              errorCode: outcome === 'passed' ? null : 'ETIMEDOUT',
              timedOut: outcome !== 'passed',
            };
      const snapshots = {};
      for (const [key, phase] of Object.entries(PHASES)) {
        if (outcome === 'refresh-failed' && key !== 'beforeRefresh') continue;
        const path = `${prefix}nfv-${phase}.json`;
        snapshots[key] = path;
        writeJson(root, path, {
          schemaVersion: 1,
          phase,
          attempt,
          captureComplete: outcome === 'passed' && key !== 'beforeRefresh',
          maestro: key === 'afterMaestro' ? maestro : null,
        });
      }
      const outcomePath = `${prefix}nfv-attempt-outcome.json`;
      writeJson(root, outcomePath, {
        schemaVersion: 1,
        flowName,
        attempt,
        outcome,
        maestro,
      });
      records.push({ flowName, attempt, outcome, snapshots, outcomePath });
    }
  }
  return { root, records };
}
function save(item, scope = SCOPE) {
  return writeAndroidAttemptEvidence(item.root, scope, item.records);
}
function assertNoOutputs(root) {
  for (const file of OUTPUTS) assert.equal(existsSync(join(root, file)), false);
}
function upgradeSnapshot(item, mutate = () => {}) {
  const path = item.records[0].snapshots.beforeMaestro;
  const value = readJson(item.root, path);
  value.schemaVersion = 2;
  value.coverage = {
    completeAttemptWindow: false,
    historicalExitRecordsAreNotAttemptAttributed: true,
    crashBufferRecordsAreNotAttemptAttributed: true,
    pidReuseNotExcluded: true,
    rawOutputRetained: false,
  };
  value.packageExitHistory = [
    'nitrofileviewer.example',
    'dev.mobile.maestro',
    'dev.mobile.maestro.test',
  ].map((packageName) => ({
    packageName,
    commandStatus: 'ok',
    observationStatus: 'ok',
    observation: {
      records: [
        {
          processName: packageName,
          pid: 123,
          realUid: 10123,
          packageUid: 10123,
          definingUid: 10123,
          reason: 'signaled',
          status: 9,
          statusMeaning: 'signal-number',
          deviceLocalTimestamp: '2026-09-14 10:20:30.000',
        },
      ],
      observedRecordCount: 1,
      meaning: 'retained-package-exit-history-not-attempt-attribution',
    },
  }));
  mutate(value);
  writeJson(item.root, path, value);
}

test('binds version 2 exit metadata while preserving mixed historical version 1 replay', (t) => {
  const item = fixture(t);
  upgradeSnapshot(item);
  const result = save(item);
  const files = result.records.flatMap((record) =>
    Object.values(record.snapshots)
  );
  const before = files.map((path) => readFileSync(join(item.root, path)));
  assert.equal(
    verifyAndroidAttemptEvidence(item.root, SCOPE, result.summarySha256).passed,
    true
  );
  files.forEach((path, index) =>
    assert.deepEqual(readFileSync(join(item.root, path)), before[index])
  );
});

for (const [name, mutate] of [
  [
    'missing coverage',
    (value) => {
      delete value.coverage;
    },
  ],
  [
    'false causal claim',
    (value) => {
      value.coverage.historicalExitRecordsAreNotAttemptAttributed = false;
    },
  ],
  [
    'false complete-window claim',
    (value) => {
      value.coverage.completeAttemptWindow = true;
    },
  ],
  [
    'raw retention',
    (value) => {
      value.coverage.rawOutputRetained = true;
    },
  ],
  [
    'missing history',
    (value) => {
      delete value.packageExitHistory;
    },
  ],
  [
    'missing package',
    (value) => {
      value.packageExitHistory.pop();
    },
  ],
  [
    'duplicate package',
    (value) => {
      value.packageExitHistory[1] = value.packageExitHistory[0];
    },
  ],
  [
    'missing observation',
    (value) => {
      value.packageExitHistory[0].observation = null;
    },
  ],
  [
    'parse failure marked complete',
    (value) => {
      value.packageExitHistory[0].observationStatus = 'parse-error';
    },
  ],
  [
    'unknown command status',
    (value) => {
      value.packageExitHistory[0].commandStatus = 'private-error-message';
    },
  ],
  [
    'missing UID',
    (value) => {
      delete value.packageExitHistory[0].observation.records[0].realUid;
    },
  ],
  [
    'negative UID',
    (value) => {
      value.packageExitHistory[0].observation.records[0].packageUid = -1;
    },
  ],
  [
    'missing status',
    (value) => {
      delete value.packageExitHistory[0].observation.records[0].status;
    },
  ],
  [
    'fractional status',
    (value) => {
      value.packageExitHistory[0].observation.records[0].status = 1.5;
    },
  ],
  [
    'wrong status meaning',
    (value) => {
      value.packageExitHistory[0].observation.records[0].statusMeaning =
        'expected-kill';
    },
  ],
  [
    'unrelated process',
    (value) => {
      value.packageExitHistory[0].observation.records[0].processName =
        'private.app';
    },
  ],
  [
    'sensitive extra field',
    (value) => {
      value.packageExitHistory[0].observation.records[0].description =
        'private-document';
    },
  ],
  [
    'count mismatch',
    (value) => {
      value.packageExitHistory[0].observation.observedRecordCount = 0;
    },
  ],
  [
    'record limit',
    (value) => {
      const observation = value.packageExitHistory[0].observation;
      observation.records = Array(33).fill(observation.records[0]);
      observation.observedRecordCount = 33;
    },
  ],
]) {
  test(`rejects version 2 ${name} before proof outputs`, (t) => {
    const item = fixture(t);
    upgradeSnapshot(item, mutate);
    assert.throws(() => save(item));
    assertNoOutputs(item.root);
  });
}

test('keeps unknown device-local timestamp and non-signal status uninterpreted', (t) => {
  const item = fixture(t);
  upgradeSnapshot(item, (value) => {
    const record = value.packageExitHistory[0].observation.records[0];
    record.deviceLocalTimestamp = null;
    record.reason = 'low-memory';
    record.status = -1;
    record.statusMeaning = 'uninterpreted';
  });
  assert.equal(save(item).passed, true);
});

test('actual version 2 collector output binds and replays through the evidence verifier', (t) => {
  const item = fixture(t);
  const snapshot = captureAndroidAttemptDiagnostics({
    phase: 'before-maestro',
    attempt: 1,
    now: () => 1_788_816_000_000,
    runSelectedAdb(args) {
      if (args[1] === 'pidof') return { status: 1, stdout: '', stderr: '' };
      if (args[3] === 'activities')
        return {
          status: 0,
          stderr: '',
          stdout: 'ACTIVITY MANAGER ACTIVITIES\n',
        };
      assert.equal(args[3], 'exit-info');
      return {
        status: 0,
        stderr: '',
        stdout: `ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)\nLast Timestamp of Persistence Into Persistent Storage: 2026-09-14 10:20:30.000\n  package: ${args[4]}\n   Historical Process Exit for uid=10123\n  ApplicationExitInfo #0:\n    timestamp=2026-09-14 10:20:30.000 pid=123 realUid=10123 packageUid=10123 definingUid=10123 user=0\n    process=${args[4]} reason=2 (SIGNALED) subreason=0 (UNKNOWN) status=9\n    importance=100 pss=1 rss=2 description=private-state state=empty trace=private-path\n`,
      };
    },
  });
  assert.equal(snapshot.schemaVersion, 2);
  assert.equal(snapshot.captureComplete, true);
  assert.equal(JSON.stringify(snapshot).includes('private-state'), false);
  writeJson(item.root, item.records[0].snapshots.beforeMaestro, snapshot);
  const result = save(item);
  assert.equal(
    verifyAndroidAttemptEvidence(item.root, SCOPE, result.summarySha256).passed,
    true
  );
});

test('rejects contradictory null-history statuses even on incomplete snapshots', (t) => {
  for (const [commandStatus, observationStatus] of [
    ['ok', 'command-error'],
    ['command-error', 'parse-error'],
    ['truncated', 'nonzero-exit'],
  ]) {
    const item = fixture(t);
    upgradeSnapshot(item, (value) => {
      value.captureComplete = false;
      Object.assign(value.packageExitHistory[0], {
        observation: null,
        commandStatus,
        observationStatus,
      });
    });
    assert.throws(() => save(item), /inconsistent null exit status/u);
    assertNoOutputs(item.root);
  }
});

test('rejects impossible version 2 calendar labels instead of authenticating a fabricated timestamp', (t) => {
  for (const timestamp of [
    '2026-13-32 25:61:61',
    '1900-02-29 00:00:00',
    '2026-04-31 12:00:00',
    '0000-01-01 00:00:00',
  ]) {
    const item = fixture(t);
    upgradeSnapshot(item, (value) => {
      value.packageExitHistory[0].observation.records[0].deviceLocalTimestamp =
        timestamp;
    });
    assert.throws(() => save(item), /version 2 exit record schema/u);
    assertNoOutputs(item.root);
  }
});

test('writes a summary-pinned diagnostic-only manifest and verifies without changing files', (t) => {
  const item = fixture(t);
  const result = save(item);
  assert.equal(result.flowCount, 5);
  assert.equal(result.attemptCount, 5);
  assert.equal(result.fileCount, 20);
  const summary = readJson(item.root, OUTPUTS[0]);
  assert.equal(summary.coverage, 'MAESTRO_ONLY_BOUNDED_SNAPSHOTS');
  assert.equal(summary.files.length, 20);
  assert(
    summary.files.every(
      ({ path, bytes, sha256 }) =>
        path.endsWith('.json') && bytes > 0 && /^[a-f0-9]{64}$/u.test(sha256)
    )
  );
  assert.equal(summary.manifestSha256, result.manifestSha256);
  assert.equal(
    result.summarySha256,
    sha(readFileSync(join(item.root, OUTPUTS[0])))
  );
  assert.equal(
    result.manifestSha256,
    sha(readFileSync(join(item.root, OUTPUTS[1])))
  );
  assert.equal(
    readFileSync(join(item.root, OUTPUTS[1]), 'utf8').includes('.xml'),
    false
  );
  const files = [
    ...OUTPUTS,
    ...summary.files.map(({ path }) => path),
    ...FLOWS.map((flow) => `${flow}.xml`),
  ];
  const before = files.map((path) => ({
    path,
    bytes: readFileSync(join(item.root, path)),
    mtime: lstatSync(join(item.root, path)).mtimeMs,
  }));
  const verified = verifyAndroidAttemptEvidence(
    item.root,
    SCOPE,
    result.summarySha256
  );
  assert.equal(verified.passed, true);
  assert.equal(verified.summary, result.summary);
  for (const entry of before) {
    assert.deepEqual(readFileSync(join(item.root, entry.path)), entry.bytes);
    assert.equal(lstatSync(join(item.root, entry.path)).mtimeMs, entry.mtime);
  }
});

test('retains incomplete earlier Maestro and refresh failures while requiring a complete final pass', (t) => {
  const item = fixture(t, { earlier: ['refresh-failed', 'maestro-failed'] });
  const result = save(item);
  assert.equal(result.attemptCount, 7);
  assert.equal(result.fileCount, 26);
  assert.deepEqual(Object.keys(item.records[0].snapshots), ['beforeRefresh']);
  assert.equal(
    verifyAndroidAttemptEvidence(item.root, SCOPE, result.summarySha256).passed,
    true
  );
});

test('accepts only a matching larger-scope canonical Maestro report set', (t) => {
  for (const [scope, count] of [
    ['android-office-all', 30],
    ['android-release-all', 46],
  ]) {
    const item = fixture(t, {
      flows: Array.from(
        { length: count },
        (_, index) => `canonical-flow-${index}`
      ),
    });
    const result = save(item, scope);
    assert.equal(result.flowCount, count);
    assert.equal(
      verifyAndroidAttemptEvidence(item.root, scope, result.summarySha256)
        .passed,
      true
    );
  }
});

test('does not count exact direct Unicode reports as Maestro attempt coverage', (t) => {
  const item = fixture(t);
  writeFileSync(
    join(item.root, 'password-document-unicode-password.docx.xml'),
    '<testsuite/>\n'
  );
  assert.equal(save(item).flowCount, 5);
});

for (const [name, mutate] of [
  [
    'unknown scope',
    (item) => {
      item.scope = 'android-unknown';
    },
  ],
  [
    'missing flow',
    (item) => {
      item.records.pop();
    },
  ],
  [
    'duplicate attempt',
    (item) => {
      item.records.push(item.records[0]);
    },
  ],
  [
    'noncontiguous attempt',
    (item) => {
      item.records[0].attempt = 2;
    },
  ],
  [
    'attempt beyond five',
    (item) => {
      item.records[0].attempt = 6;
    },
  ],
  [
    'unrelated focused names',
    (item) => {
      item.records[0].flowName = 'unrelated';
    },
  ],
  [
    'record extra field',
    (item) => {
      item.records[0].password = 'never-print-this-password';
    },
  ],
  [
    'snapshot missing key',
    (item) => {
      delete item.records[0].snapshots.beforeRefresh;
    },
  ],
  [
    'snapshot extra key',
    (item) => {
      item.records[0].snapshots.other = item.records[0].outcomePath;
    },
  ],
  [
    'snapshot path escape',
    (item) => {
      item.records[0].snapshots.beforeMaestro = '../outside.json';
    },
  ],
  [
    'absolute outcome path',
    (item) => {
      item.records[0].outcomePath = '/tmp/private.json';
    },
  ],
  [
    'mismatched attempt directory',
    (item) => {
      item.records[0].outcomePath = item.records[0].outcomePath.replace(
        'attempt-1-',
        'attempt-2-'
      );
    },
  ],
]) {
  test(`rejects ${name} before creating any proof outputs`, (t) => {
    const item = fixture(t);
    mutate(item);
    assert.throws(() => save(item, item.scope ?? SCOPE));
    assertNoOutputs(item.root);
  });
}

for (const [name, mutate] of [
  [
    'incomplete mandatory capture',
    (value) => {
      value.captureComplete = false;
    },
  ],
  [
    'unknown snapshot version',
    (value) => {
      value.schemaVersion = 3;
    },
  ],
  [
    'mismatched snapshot attempt',
    (value) => {
      value.attempt = 2;
    },
  ],
  [
    'mismatched phase',
    (value) => {
      value.phase = 'after-maestro';
    },
  ],
  [
    'nonboolean completeness',
    (value) => {
      value.captureComplete = 'true';
    },
  ],
]) {
  test(`rejects ${name}`, (t) => {
    const item = fixture(t);
    const path = item.records[0].snapshots.beforeMaestro;
    const value = readJson(item.root, path);
    mutate(value);
    writeJson(item.root, path, value);
    assert.throws(() => save(item));
    assertNoOutputs(item.root);
  });
}

test('rejects unknown, mismatched and secret-bearing outcome metadata', (t) => {
  for (const mutate of [
    (value) => {
      value.outcome = 'maestro-failed';
    },
    (value) => {
      value.maestro.signal = 'private-password';
    },
    (value) => {
      value.maestro.errorCode = 'private-password';
    },
    (value) => {
      value.maestro.stdout = 'content://private/report';
    },
    (value) => {
      value.maestro.durationMs = -1;
    },
    (value) => {
      value.maestro = null;
    },
  ]) {
    const item = fixture(t);
    const path = item.records[0].outcomePath;
    const value = readJson(item.root, path);
    mutate(value);
    writeJson(item.root, path, value);
    assert.throws(() => save(item));
  }
});

test('rejects a final failed flow even when its failure packet is otherwise valid', (t) => {
  const item = fixture(t, { earlier: ['maestro-failed'] });
  item.records.splice(1, 1);
  assert.throws(() => save(item));
});

test('rejects missing, empty, invalid and oversized diagnostic files', (t) => {
  for (const mode of ['missing', 'empty', 'invalid', 'oversize']) {
    const item = fixture(t);
    const path = join(item.root, item.records[0].snapshots.beforeRefresh);
    if (mode === 'missing') rmSync(path);
    else
      writeFileSync(
        path,
        mode === 'empty'
          ? ''
          : mode === 'invalid'
            ? '{'
            : 'x'.repeat(1024 * 1024 + 1)
      );
    assert.throws(() => save(item));
  }
});

test('rejects extra NFV JSON inputs, including files outside an expected attempt directory', (t) => {
  for (const path of [
    'nfv-unexpected.json',
    'debug/other/attempt-1-extra/nfv-before-refresh.json',
    'debug/open-document.doc/attempt-1-Ab123z/nfv-extra.json',
  ]) {
    const item = fixture(t);
    writeJson(item.root, path, {});
    assert.throws(() => save(item), /inventory/u);
  }
});

test('rejects symlinked diagnostic files, ancestor directories, roots and canonical reports', (t) => {
  for (const mode of ['file', 'ancestor', 'root', 'canonical']) {
    const item = fixture(t);
    const target =
      mode === 'file'
        ? join(item.root, item.records[0].snapshots.beforeRefresh)
        : mode === 'ancestor'
          ? join(item.root, 'debug')
          : mode === 'canonical'
            ? join(item.root, `${FLOWS[0]}.xml`)
            : item.root;
    const retained = `${target}-retained`;
    renameSync(target, retained);
    symlinkSync(retained, target);
    if (mode === 'root')
      t.after(() => rmSync(retained, { recursive: true, force: true }));
    assert.throws(() => save(item), /unsafe|symlink/u);
  }
});

test('rejects missing or extra canonical Maestro report names without parsing XML content', (t) => {
  for (const mode of ['missing', 'extra', 'wrong-unicode-name']) {
    const item = fixture(t);
    if (mode === 'missing') rmSync(join(item.root, `${FLOWS[0]}.xml`));
    else
      writeFileSync(
        join(
          item.root,
          mode === 'extra'
            ? 'unexpected.xml'
            : 'password-unrelated-unicode-password.docx.xml'
        ),
        '<testsuite/>\n'
      );
    assert.throws(() => save(item), /canonical/u);
  }
});

test('does not overwrite existing proof outputs', (t) => {
  for (const name of OUTPUTS) {
    const item = fixture(t);
    writeFileSync(join(item.root, name), 'sealed-existing-evidence\n');
    assert.throws(() => save(item), /already exists/u);
    assert.equal(
      readFileSync(join(item.root, name), 'utf8'),
      'sealed-existing-evidence\n'
    );
  }
});

test('detects each pinned diagnostic content change even when sidecar hashes are recomputed', (t) => {
  const item = fixture(t);
  const result = save(item);
  const path = item.records[0].snapshots.beforeRefresh;
  const bytes = `${JSON.stringify({ ...readJson(item.root, path), captureDurationMs: 54321 })}\n`;
  writeFileSync(join(item.root, path), bytes);
  const summary = readJson(item.root, OUTPUTS[0]);
  const manifest = summary.files
    .map(
      (file) =>
        `${file.path === path ? sha(bytes) : file.sha256}  ${file.path}\n`
    )
    .join('');
  writeFileSync(join(item.root, OUTPUTS[1]), manifest);
  writeFileSync(
    join(item.root, OUTPUTS[2]),
    result.summary.replace(result.manifestSha256, sha(manifest))
  );
  assert.throws(
    () => verifyAndroidAttemptEvidence(item.root, SCOPE, result.summarySha256),
    /input identity/u
  );
});

test('detects summary, manifest and env tampering independently', (t) => {
  for (const name of OUTPUTS) {
    const item = fixture(t);
    const result = save(item);
    writeFileSync(
      join(item.root, name),
      `${readFileSync(join(item.root, name), 'utf8')} \n`
    );
    assert.throws(() =>
      verifyAndroidAttemptEvidence(item.root, SCOPE, result.summarySha256)
    );
  }
});

test('requires the exact external summary digest and matching matrix scope', (t) => {
  const item = fixture(t);
  const result = save(item);
  for (const pin of [undefined, '', '0'.repeat(64), '../private'])
    assert.throws(() => verifyAndroidAttemptEvidence(item.root, SCOPE, pin));
  assert.throws(() =>
    verifyAndroidAttemptEvidence(
      item.root,
      'android-office-all',
      result.summarySha256
    )
  );
});

test('CLI prints the retained env only after successful read-only verification; failures exit 65', (t) => {
  const item = fixture(t);
  const result = save(item);
  const passed = spawnSync(
    process.execPath,
    [cli, 'verify', item.root, SCOPE, result.summarySha256],
    { encoding: 'utf8' }
  );
  assert.equal(passed.status, 0, passed.stderr);
  assert.equal(passed.stdout, result.summary);
  const alias = join(item.root, 'attempt-evidence-cli.mjs');
  symlinkSync(cli, alias);
  // Keep the invocation alias outside the verified evidence tree.
  const aliasRoot = mkdtempSync(join(tmpdir(), 'nfv-attempt-cli-'));
  t.after(() => rmSync(aliasRoot, { recursive: true, force: true }));
  const entry = join(aliasRoot, 'verify.mjs');
  renameSync(alias, entry);
  const throughAlias = spawnSync(
    process.execPath,
    [entry, 'verify', item.root, SCOPE, result.summarySha256],
    { encoding: 'utf8' }
  );
  assert.equal(throughAlias.status, 0, throughAlias.stderr);
  assert.equal(throughAlias.stdout, result.summary);
  const failed = spawnSync(
    process.execPath,
    [cli, 'verify', item.root, SCOPE, 'secret-password-sentinel'],
    { encoding: 'utf8' }
  );
  assert.equal(failed.status, 65);
  assert.equal(failed.stdout, '');
  assert.equal(failed.stderr.includes('secret-password-sentinel'), false);
});
