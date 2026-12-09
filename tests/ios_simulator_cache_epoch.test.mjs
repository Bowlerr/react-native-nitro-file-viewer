import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import {
  beginSimulatorCacheEpoch,
  completeSimulatorCacheEpoch,
  simulatorPathMapMetadata,
} from '../tools/libreoffice/ios-simulator-build-path-map.mjs';

// Every checkout/build/receipt below is synthetic text in an isolated temp root.
// No compiler, actual cache, archive, native object, or production epoch is read.
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const helper = resolve('tools/libreoffice/ios-simulator-build-path-map.mjs');
const builder = readFileSync(
  'scripts/libreoffice/build-ios-simulator-engine.sh',
  'utf8'
);
const revisions = Object.fromEntries(
  readFileSync('third_party/libreoffice/revision.env', 'utf8')
    .split('\n')
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const at = line.indexOf('=');
      return [line.slice(0, at), line.slice(at + 1)];
    })
);
const autogenInput = [
  '--with-distro=CPiOS',
  '--enable-ios-simulator',
  '--disable-symbols',
  '--disable-scripting',
  '--enable-werror',
  '--with-myspell-dicts',
  '--with-parallelism=4',
  '--with-load-limit=4',
].join('\n');
const config =
  'SDK=iPhoneSimulator.platform/Developer/SDKs/iPhoneSimulator27.2.sdk\nFLAGS=-mios-simulator-version-min=15.0\n';
const mappedSource = 'synthetic mapped common flags\n';
const loader = 'synthetic patched loader\n';
const actionSetSha256 =
  '3645502ac493aa371286d99ededf09678b4d7fe3ef7f8a3cc12e9cae4f3954f4';
const epochRelative = 'workdir/NitroFileViewer/ios-simulator-cache-epoch.json';
const policy = {
  policy: 'builddir-macro-prefix-map-v1',
  manifestSha256: '1'.repeat(64),
  patchSha256: '2'.repeat(64),
  sourceBeforeSha256: sha('synthetic before\n'),
  sourceAfterSha256: sha(mappedSource),
};
const sourceFields = {
  ENGINE_REVISION: revisions.ENGINE_REVISION,
  SECURITY_PATCH_SHA256: revisions.SECURITY_PATCH_SHA256,
  IOS_COMPAT_PATCH_SHA256: revisions.IOS_COMPAT_PATCH_SHA256,
  ...simulatorPathMapMetadata(policy),
  CURL_VERSION: revisions.CURL_VERSION,
  PATCHED_LOADER_SHA256: sha(loader),
  PLATFORM: 'ios-simulator-arm64',
};

function write(path, bytes) {
  mkdirSync(resolve(path, '..'), { recursive: true });
  writeFileSync(path, bytes, { mode: 0o600 });
}
function json(path, value) {
  write(path, JSON.stringify(value) + '\n');
}
function pin(path) {
  const bytes = readFileSync(path);
  return { path, bytes: bytes.length, sha256: sha(bytes) };
}
function fixture(run) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'nfv-cache-epoch-')));
  const checkout = join(root, 'checkout');
  const build = join(root, 'build');
  mkdirSync(checkout);
  mkdirSync(build);
  write(join(checkout, 'engine/solenv/gbuild/platform/iOS.mk'), mappedSource);
  write(join(checkout, 'engine/desktop/source/lib/init.cxx'), loader);
  const f = {
    root,
    checkout,
    build,
    policy,
    epoch: join(build, epochRelative),
    metadata: join(build, 'workdir/NitroFileViewer/security-build.env'),
    options: { policy },
    readEpoch() {
      return JSON.parse(readFileSync(this.epoch, 'utf8'));
    },
  };
  try {
    return run(f);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
function populate(f, fields = sourceFields) {
  write(join(f.build, 'autogen.input'), autogenInput + '\n');
  write(join(f.build, 'config_host.mk'), config);
  write(
    f.metadata,
    Object.entries(fields)
      .map(([key, value]) => key + '=' + value + '\n')
      .join('')
  );
  write(
    join(f.build, 'workdir/NitroFileViewer/simulator-static-inputs.tsv'),
    'synthetic platform verification report\n'
  );
}
function begin(f, mode = 'fresh-v1', options = f.options) {
  return beginSimulatorCacheEpoch(
    f.checkout,
    f.build,
    mode,
    autogenInput,
    options
  );
}
function complete(f, id, receipt = null) {
  return completeSimulatorCacheEpoch(
    f.checkout,
    f.build,
    id,
    receipt,
    f.options
  );
}
function completedFresh(f) {
  const pending = begin(f);
  populate(f);
  return complete(f, pending.epochId);
}
function migration(f) {
  const legacy = { ...sourceFields };
  for (const key of Object.keys(simulatorPathMapMetadata(policy)))
    delete legacy[key];
  populate(f, legacy);
  const plan = join(f.root, 'repair-plan.json');
  const registration = join(f.root, 'registration-intent.json');
  json(plan, {
    kind: 'SYNTHETIC_PLAN_ONLY',
    noActualCacheActions: true,
    sourceRoot: f.checkout,
    buildRoot: f.build,
    quarantineRoot: join(f.root, 'quarantine'),
    actionSetSha256,
    actions: Array.from({ length: 1150 }, (_, index) => ({
      fixtureAction: index,
    })),
  });
  json(registration, {
    kind: 'SYNTHETIC_FRESH_REGISTRATION',
    nonce: 'current-fixture',
  });
  const policyIdentity = {
    ...sourceFields,
    AUTOGEN_INPUT_SHA256: sha(autogenInput + '\n'),
    CONFIG_HOST_SHA256: sha(config),
  };
  const receipt = {
    schemaVersion: 1,
    kind: 'NFV_SIMULATOR_COMPLETE_SET_QUARANTINE_RECEIPT',
    complete: true,
    sourceRoot: f.checkout,
    buildRoot: f.build,
    actionSetSha256,
    actionCount: 1150,
    completedCount: 1150,
    planPin: pin(plan),
    quarantineRoot: join(f.root, 'quarantine'),
    registrationIntentPin: pin(registration),
    policyIdentity,
  };
  const receiptPath = join(f.root, 'quarantine-receipt.json');
  json(receiptPath, receipt);
  const pointer = {
    schemaVersion: 1,
    kind: 'NFV_SIMULATOR_CACHE_POLICY_EPOCH',
    state: 'migration-admission',
    quarantineReceiptPin: pin(receiptPath),
  };
  json(f.epoch, pointer);
  const options = {
    policy,
    registrationIntent: registration,
    // The CLI never accepts this fixture injection: production scope is fixed
    // to the pinned 1,991,200-byte plan, whose bytes authenticate its roots.
    migrationPlanIdentity: { bytes: pin(plan).bytes, sha256: pin(plan).sha256 },
  };
  return { receipt, receiptPath, pointer, options, policyIdentity };
}
function completion(f, pending, admission) {
  const proof = join(f.root, 'synthetic-proof.json');
  json(proof, { synthetic: true, nativeAccepted: false });
  return {
    schemaVersion: 1,
    kind: 'NFV_SIMULATOR_COMPILER_POLICY_OUTPUTS_ACCEPTED',
    acceptedByCoordinator: true,
    actualBuildExitCode: 0,
    epochId: pending.epochId,
    runtimeArchiveCount: 355,
    sourceRoot: f.checkout,
    buildRoot: f.build,
    allNativeObjectsRecompiled: false,
    provenance: 'targeted-conservative-migration-retaining-unaffected-cache',
    policyIdentity: admission.policyIdentity,
    planPin: admission.receipt.planPin,
    quarantineReceiptPin: admission.pointer.quarantineReceiptPin,
    buildResultPin: pin(proof),
    sourceAttestationPin: pin(f.metadata),
    staticInputReportPin: pin(
      join(f.build, 'workdir/NitroFileViewer/simulator-static-inputs.tsv')
    ),
    runtimeSbomPin: pin(proof),
    privacyProofPin: pin(proof),
  };
}

test('only an actually empty fresh root bootstraps; completed matching warm state can resume', () =>
  fixture((f) => {
    const pending = begin(f);
    assert.equal(pending.origin, 'fresh');
    assert.equal(f.readEpoch().state, 'pending');
    assert.throws(
      () => begin(f),
      'pending bootstrap cannot masquerade as a completed cache'
    );
    populate(f);
    assert.throws(() => complete(f, 'wrong-epoch'));
    const done = complete(f, pending.epochId);
    assert.equal(done.state, 'complete');
    assert.equal(done.runtimeVerificationRequired, true);
    assert.equal(done.nativeAccepted, false);
    const resumed = begin(f, 'continue-guarded-v1');
    assert.equal(resumed.origin, 'retained');
    assert.equal(resumed.previousEpochSha256.length, 64);
    complete(f, resumed.epochId);
    assert.deepEqual(f.readEpoch().provenance, done.provenance);
  }));

test('fresh-v1 cannot launder legacy or already-source-stamped retained caches', () => {
  for (const mode of ['fresh-v1', 'continue-guarded-v1'])
    fixture((f) => {
      populate(f); // All four new source-policy fields already exist: no output epoch.
      const original = readFileSync(f.metadata);
      assert.throws(() => begin(f, mode));
      assert.deepEqual(readFileSync(f.metadata), original);
      assert.throws(() => readFileSync(f.epoch));
    });
  fixture((f) => {
    write(
      join(f.build, 'old-cache-marker.txt'),
      'synthetic unmapped retained output\n'
    );
    assert.throws(() => begin(f));
  });
  fixture((f) => assert.throws(() => begin(f, 'continue-guarded-v1')));
});

test('completed epochs deny source, map, config, metadata, or build-lineage drift', () => {
  const changes = [
    (f) =>
      write(
        join(f.checkout, 'engine/desktop/source/lib/init.cxx'),
        'different loader\n'
      ),
    (f) =>
      write(
        join(f.checkout, 'engine/solenv/gbuild/platform/iOS.mk'),
        'old flags\n'
      ),
    (f) => write(join(f.build, 'autogen.input'), 'different flags\n'),
    (f) => write(join(f.build, 'config_host.mk'), config + 'OTHER=1\n'),
    (f) =>
      write(f.metadata, 'ENGINE_REVISION=' + revisions.ENGINE_REVISION + '\n'),
    (f) =>
      write(
        join(f.build, 'workdir/NitroFileViewer/simulator-static-inputs.tsv'),
        'different report\n'
      ),
    (f) => {
      f.options = { policy: { ...policy, patchSha256: '3'.repeat(64) } };
    },
    (f) => {
      const other = join(f.root, 'copied-build');
      cpSync(f.build, other, { recursive: true });
      f.build = other;
    },
  ];
  for (const change of changes)
    fixture((f) => {
      completedFresh(f);
      change(f);
      assert.throws(() => begin(f, 'fresh-v1'));
    });
});

test('current exact quarantine admission stays pending until independent full-set completion', () =>
  fixture((f) => {
    const admitted = migration(f);
    // Production defaults do not authorize a migration for arbitrary fixture roots.
    assert.throws(() =>
      begin(f, 'continue-guarded-v1', {
        policy,
        registrationIntent: admitted.options.registrationIntent,
      })
    );
    const pending = begin(f, 'continue-guarded-v1', admitted.options);
    assert.equal(pending.origin, 'migration');
    assert.equal(f.readEpoch().state, 'pending');
    populate(f); // Simulated make0/source stamp is deliberately insufficient.
    assert.throws(() => complete(f, pending.epochId), /make0/);
    assert.equal(f.readEpoch().state, 'pending');
    const receiptPath = join(f.root, 'completion.json');
    json(receiptPath, completion(f, pending, admitted));
    const done = complete(f, pending.epochId, pin(receiptPath));
    assert.equal(done.provenance.allNativeObjectsRecompiled, false);
    const warm = begin(f, 'continue-guarded-v1');
    complete(f, warm.epochId);
    assert.deepEqual(f.readEpoch().provenance, done.provenance);
    assert.equal(f.readEpoch().nativeAccepted, false);
  }));

test('plan-only, partial, wrong-scope and stale-context migration admissions fail closed', () => {
  const changes = [
    (a) => {
      a.receipt.complete = false;
    },
    (a) => {
      a.receipt.completedCount = 1149;
    },
    (a) => {
      a.receipt.actionSetSha256 = '0'.repeat(64);
    },
    (a) => {
      a.receipt.sourceRoot += '-other';
    },
    (a) => {
      a.receipt.policyIdentity.CONFIG_HOST_SHA256 = '0'.repeat(64);
    },
    (a) => {
      a.receipt.planPin.sha256 = '0'.repeat(64);
    },
    (a) => {
      const path = a.receipt.planPin.path;
      const plan = JSON.parse(readFileSync(path, 'utf8'));
      plan.sourceRoot += '-other';
      json(path, plan);
      a.receipt.planPin = pin(path);
      a.options.migrationPlanIdentity = {
        bytes: pin(path).bytes,
        sha256: pin(path).sha256,
      };
    },
    (a) => {
      a.options.registrationIntent = undefined;
    },
    (a) => {
      a.receipt.registrationIntentPin.sha256 = '0'.repeat(64);
    },
  ];
  for (const change of changes)
    fixture((f) => {
      const a = migration(f);
      change(a);
      json(a.receiptPath, a.receipt);
      a.pointer.quarantineReceiptPin = pin(a.receiptPath);
      json(f.epoch, a.pointer);
      assert.throws(() => begin(f, 'continue-guarded-v1', a.options));
      assert.equal(f.readEpoch().state, 'migration-admission');
    });
});

test('migration completion requires coordinator acceptance and all bound proof pins', () =>
  fixture((f) => {
    const a = migration(f);
    const pending = begin(f, 'continue-guarded-v1', a.options);
    populate(f);
    for (const mutate of [
      (r) => {
        r.acceptedByCoordinator = false;
      },
      (r) => {
        r.actualBuildExitCode = 1;
      },
      (r) => {
        r.epochId = 'other';
      },
      (r) => {
        r.runtimeArchiveCount = 354;
      },
      (r) => {
        r.allNativeObjectsRecompiled = true;
      },
      (r) => {
        r.policyIdentity = {
          ...r.policyIdentity,
          CONFIG_HOST_SHA256: '0'.repeat(64),
        };
      },
      (r) => {
        delete r.privacyProofPin;
      },
      (r) => {
        r.sourceAttestationPin = {
          ...r.sourceAttestationPin,
          sha256: '0'.repeat(64),
        };
      },
    ]) {
      const receipt = completion(f, pending, a);
      mutate(receipt);
      const path = join(f.root, 'bad-completion.json');
      json(path, receipt);
      assert.throws(() => complete(f, pending.epochId, pin(path)));
      assert.equal(f.readEpoch().state, 'pending');
    }
  }));

function sourceDerivedRun(
  f,
  {
    failMake = false,
    failVerifier = false,
    lateCollision = '',
    replacePrepared = false,
    mode = 'fresh-v1',
    postBuildOnly = false,
    options = {},
  } = {}
) {
  const admission = builder.slice(
    builder.indexOf('cache_epoch_admission='),
    builder.indexOf('if [[ -e "$autogen_input"')
  );
  const report = builder.slice(
    builder.indexOf('# NFV_SIMULATOR_POST_BUILD_REPORT_BEGIN'),
    builder.indexOf('# NFV_SIMULATOR_POST_BUILD_REPORT_END')
  );
  const tail = builder.slice(
    builder.lastIndexOf('if [[ "$cache_epoch_origin" == migration ]]'),
    builder.lastIndexOf('echo "Built arm64')
  );
  assert.ok(admission.includes('--begin-cache-epoch'));
  assert.ok(report.includes('verify-ios-simulator-static-inputs.sh'));
  assert.ok(report.includes('--publish-current'));
  assert.ok(tail.includes('--complete-cache-epoch'));
  const settings = join(f.root, 'settings.json');
  json(settings, {
    policy,
    fields: sourceFields,
    config,
    autogenInput,
    options,
    build: f.build,
  });
  const scripts = join(f.root, 'scripts');
  mkdirSync(scripts, { recursive: true });
  cpSync(
    'scripts/libreoffice/verify-ios-simulator-static-inputs.sh',
    join(scripts, 'verify-ios-simulator-static-inputs.sh')
  );
  // Only the Mach-O checker is synthetic. The real producer/report lifecycle
  // and create-only verifier execute against a plain-text fixture, not an engine.
  const platform = join(scripts, 'verify-ios-static-platform.sh');
  write(
    platform,
    [
      '#!' + process.execPath,
      "const fs=require('node:fs'),path=require('node:path'),env=process.env;",
      "if(env.FIXTURE_FAIL_PLATFORM==='1')process.exit(65);",
      "if(env.FIXTURE_LATE_COLLISION==='file')fs.writeFileSync(env.FIXTURE_REPORT_TARGET,'late competing report\\n',{flag:'wx'});",
      "if(env.FIXTURE_LATE_COLLISION==='symlink')fs.symlinkSync(env.FIXTURE_PROTECTED,env.FIXTURE_REPORT_TARGET);",
      "if(env.FIXTURE_REPLACE_PREPARED==='1'){const parent=path.dirname(env.FIXTURE_REPORT_TARGET);for(const name of fs.readdirSync(parent).filter(n=>n.startsWith('simulator-static-inputs-run.'))){const file=path.join(parent,name,'prepared.json');const bytes=fs.readFileSync(file);fs.writeFileSync(file+'.replacement',bytes,{flag:'wx',mode:0o600});fs.renameSync(file+'.replacement',file);}}",
      "console.log('members=1 architecture=arm64 platform=IOSSIMULATOR');",
    ].join('\n') + '\n'
  );
  chmodSync(platform, 0o700);
  const adapter = join(f.root, 'fixture-adapter.mjs');
  write(
    adapter,
    [
      "import fs from 'node:fs'; import path from 'node:path';",
      'import { beginSimulatorCacheEpoch, completeSimulatorCacheEpoch } from ' +
        JSON.stringify(pathToFileURL(helper).href) +
        ';',
      'const c=JSON.parse(fs.readFileSync(process.env.FIXTURE_SETTINGS));',
      'const a=process.argv.slice(2); const mode=a[1];',
      "if(mode==='--begin-cache-epoch'){const p=beginSimulatorCacheEpoch(a[2],a[3],a[4],a[5],{...c.options,policy:c.policy}); console.log(p.origin+':'+p.epochId);}",
      "else if(mode==='--complete-cache-epoch'){completeSimulatorCacheEpoch(a[2],a[3],a[4],null,{policy:c.policy});}",
      "else if(mode==='--fixture-make'){fs.writeFileSync(path.join(c.build,'autogen.input'),c.autogenInput+'\\n');fs.writeFileSync(path.join(c.build,'config_host.mk'),c.config);fs.writeFileSync(path.join(c.build,'workdir/NitroFileViewer/security-build.env'),Object.entries(c.fields).map(([k,v])=>k+'='+v+'\\n').join(''));fs.mkdirSync(path.join(c.build,'instdir/program'),{recursive:true});const input=path.join(c.build,'instdir/program/libfixture.a');fs.writeFileSync(input,'synthetic non-native payload\\n');fs.mkdirSync(path.join(c.build,'workdir/CustomTarget/ios'),{recursive:true});fs.writeFileSync(path.join(c.build,'workdir/CustomTarget/ios/ios-all-static-libs.list'),input+'\\n');}",
      'else process.exit(99);',
    ].join('\n')
  );
  const script = join(f.root, 'builder-tail.sh');
  write(
    script,
    'set -euo pipefail\n' +
      'node() { "$FIXTURE_NODE" "$FIXTURE_ADAPTER" "$@"; }\n' +
      (postBuildOnly
        ? ''
        : admission +
          '\nnode ignored --fixture-make\n' +
          (failMake ? 'exit 7\n' : 'true\n')) +
      report +
      '\n' +
      (postBuildOnly ? '' : tail)
  );
  const result = spawnSync('/bin/bash', [script], {
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      PATH: resolve(process.execPath, '..') + ':/usr/bin:/bin',
      FIXTURE_NODE: process.execPath,
      FIXTURE_ADAPTER: adapter,
      FIXTURE_SETTINGS: settings,
      FIXTURE_FAIL_PLATFORM: failVerifier ? '1' : '0',
      script_dir: scripts,
      FIXTURE_LATE_COLLISION: lateCollision,
      FIXTURE_REPLACE_PREPARED: replacePrepared ? '1' : '0',
      FIXTURE_REPORT_TARGET: join(
        f.build,
        'workdir/NitroFileViewer/simulator-static-inputs.tsv'
      ),
      FIXTURE_PROTECTED: join(f.root, 'protected-report.txt'),
      repository_root: '/synthetic/ignored',
      checkout_dir: f.checkout,
      build_dir: f.build,
      simulator_build_mode: mode,
      expected_autogen_input: autogenInput,
    },
  });
  assert.equal(result.error, undefined);
  return result;
}
function reportRuns(f) {
  const parent = join(f.build, 'workdir/NitroFileViewer');
  return readdirSync(parent)
    .filter((name) => name.startsWith('simulator-static-inputs-run.'))
    .map((name) => join(parent, name));
}
function fixtureInput(f) {
  const input = join(f.build, 'instdir/program/libfixture.a');
  write(input, 'synthetic non-native payload\n');
  write(
    join(f.build, 'workdir/CustomTarget/ios/ios-all-static-libs.list'),
    input + '\n'
  );
}

test('the actual source-derived report call gates completion after make and verifier failures', () => {
  for (const [options, status] of [
    [{ failMake: true }, 7],
    [{ failVerifier: true }, 65],
    [{}, 0],
  ])
    fixture((f) => {
      const result = sourceDerivedRun(f, options);
      assert.equal(result.status, status, result.stderr);
      assert.equal(f.readEpoch().state, status === 0 ? 'complete' : 'pending');
    });
});

test('two consecutive retained epochs preserve old bytes and publish fresh inodes even for identical reports', () => {
  fixture((f) => {
    let result = sourceDerivedRun(f);
    assert.equal(result.status, 0, result.stderr);
    const report = join(
      f.build,
      'workdir/NitroFileViewer/simulator-static-inputs.tsv'
    );
    for (let i = 0; i < 2; i++) {
      const before = pin(report),
        inode = lstatSync(report).ino;
      result = sourceDerivedRun(f, { mode: 'continue-guarded-v1' });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(f.readEpoch().state, 'complete');
      assert.deepEqual(pin(report), before, 'identical bytes remain valid');
      assert.notEqual(
        lstatSync(report).ino,
        inode,
        'each completed epoch has a fresh report inode'
      );
      const history = reportRuns(f).find(
        (run) =>
          existsSync(join(run, 'previous-report.tsv')) &&
          lstatSync(join(run, 'previous-report.tsv')).ino === inode
      );
      assert.ok(history);
      assert.equal(
        pin(join(history, 'previous-report.tsv')).sha256,
        before.sha256
      );
      const binding = JSON.parse(
        readFileSync(join(history, 'binding.json'), 'utf8')
      );
      assert.equal(binding.currentReport.sha256, before.sha256);
      assert.equal(binding.nativeArtifactAccepted, false);
    }
    assert.equal(reportRuns(f).length, 3);
  });
});

test('post-build-only verification preserves stale prior bytes and never admits or completes an epoch', () => {
  fixture((f) => {
    const pending = begin(f);
    populate(f);
    fixtureInput(f);
    const report = join(
      f.build,
      'workdir/NitroFileViewer/simulator-static-inputs.tsv'
    );
    const old = pin(report),
      inode = lstatSync(report).ino;
    const result = sourceDerivedRun(f, { postBuildOnly: true });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(f.readEpoch().state, 'pending');
    assert.equal(f.readEpoch().epochId, pending.epochId);
    assert.notEqual(pin(report).sha256, old.sha256);
    const history = reportRuns(f)[0];
    assert.equal(pin(join(history, 'previous-report.tsv')).sha256, old.sha256);
    assert.equal(lstatSync(join(history, 'previous-report.tsv')).ino, inode);
  });
});

test('failed post-build verification preserves history, leaves the slot absent and pending, and has no stale fallback', () => {
  fixture((f) => {
    const pending = begin(f);
    populate(f);
    fixtureInput(f);
    const report = join(
        f.build,
        'workdir/NitroFileViewer/simulator-static-inputs.tsv'
      ),
      old = pin(report);
    const result = sourceDerivedRun(f, {
      postBuildOnly: true,
      failVerifier: true,
    });
    assert.equal(result.status, 65, result.stderr);
    assert.equal(existsSync(report), false);
    assert.equal(f.readEpoch().state, 'pending');
    assert.equal(f.readEpoch().epochId, pending.epochId);
    const history = reportRuns(f)[0];
    assert.equal(pin(join(history, 'previous-report.tsv')).sha256, old.sha256);
    assert.equal(existsSync(join(history, 'binding.json')), false);
  });
});

test('migration stays pending after actual fresh report verification until separate accepted proof completion', () => {
  fixture((f) => {
    const a = migration(f);
    const result = sourceDerivedRun(f, {
      mode: 'continue-guarded-v1',
      options: a.options,
    });
    assert.equal(result.status, 0, result.stderr);
    const pending = f.readEpoch();
    assert.equal(pending.state, 'pending');
    assert.equal(pending.origin, 'migration');
    assert.equal(reportRuns(f).length, 1);
    const receipt = join(f.root, 'accepted-completion.json');
    json(receipt, completion(f, pending, a));
    assert.equal(complete(f, pending.epochId, pin(receipt)).state, 'complete');
  });
});

test('publication rejects a late file or symlink collision without overwriting it or completing the pending epoch', () => {
  for (const lateCollision of ['file', 'symlink'])
    fixture((f) => {
      const pending = begin(f);
      populate(f);
      fixtureInput(f);
      const report = join(
          f.build,
          'workdir/NitroFileViewer/simulator-static-inputs.tsv'
        ),
        old = pin(report);
      const protectedFile = join(f.root, 'protected-report.txt');
      write(protectedFile, 'protected fixture bytes\n');
      const result = sourceDerivedRun(f, {
        postBuildOnly: true,
        lateCollision,
      });
      assert.equal(result.status, 73, result.stderr);
      assert.match(result.stderr, /EEXIST/);
      assert.equal(f.readEpoch().state, 'pending');
      assert.equal(f.readEpoch().epochId, pending.epochId);
      assert.equal(
        lstatSync(report).isSymbolicLink(),
        lateCollision === 'symlink'
      );
      assert.equal(
        readFileSync(report, 'utf8'),
        lateCollision === 'file'
          ? 'late competing report\n'
          : 'protected fixture bytes\n'
      );
      assert.equal(
        readFileSync(protectedFile, 'utf8'),
        'protected fixture bytes\n'
      );
      const history = reportRuns(f)[0];
      assert.equal(
        pin(join(history, 'previous-report.tsv')).sha256,
        old.sha256
      );
      assert.equal(existsSync(join(history, 'binding.json')), false);
    });
});

test('publication rejects a byte-identical prepared-record replacement and never promotes the pending epoch', () => {
  fixture((f) => {
    const pending = begin(f);
    populate(f);
    fixtureInput(f);
    const report = join(
        f.build,
        'workdir/NitroFileViewer/simulator-static-inputs.tsv'
      ),
      old = pin(report);
    const result = sourceDerivedRun(f, {
      postBuildOnly: true,
      replacePrepared: true,
    });
    assert.equal(result.status, 73, result.stderr);
    assert.match(result.stderr, /prepared metadata pin differs/);
    assert.equal(existsSync(report), false);
    assert.equal(f.readEpoch().state, 'pending');
    assert.equal(f.readEpoch().epochId, pending.epochId);
    const history = reportRuns(f)[0];
    assert.equal(pin(join(history, 'previous-report.tsv')).sha256, old.sha256);
    assert.equal(existsSync(join(history, 'binding.json')), false);
  });
});

test('legacy create-only mode still refuses an existing report without changing its identity', () => {
  fixture((f) => {
    begin(f);
    populate(f);
    fixtureInput(f);
    const first = sourceDerivedRun(f, { postBuildOnly: true });
    assert.equal(first.status, 0, first.stderr);
    const report = join(
      f.build,
      'workdir/NitroFileViewer/simulator-static-inputs.tsv'
    );
    const before = pin(report),
      inode = lstatSync(report).ino,
      runCount = reportRuns(f).length;
    const result = spawnSync(
      '/bin/bash',
      [
        join(f.root, 'scripts/verify-ios-simulator-static-inputs.sh'),
        f.build,
        report,
      ],
      { encoding: 'utf8', timeout: 5000 }
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 73, result.stderr);
    assert.deepEqual(pin(report), before);
    assert.equal(lstatSync(report).ino, inode);
    assert.equal(reportRuns(f).length, runCount);
    assert.equal(f.readEpoch().state, 'pending');
  });
});

test('canonical publication rejects an existing symlink without following or moving it', () => {
  fixture((f) => {
    const pending = begin(f);
    populate(f);
    fixtureInput(f);
    const report = join(
      f.build,
      'workdir/NitroFileViewer/simulator-static-inputs.tsv'
    );
    const protectedFile = join(f.root, 'protected-old-report.txt');
    write(protectedFile, 'protected old fixture bytes\n');
    rmSync(report);
    symlinkSync(protectedFile, report);
    const result = sourceDerivedRun(f, { postBuildOnly: true });
    assert.equal(result.status, 73, result.stderr);
    assert.equal(lstatSync(report).isSymbolicLink(), true);
    assert.equal(
      readFileSync(protectedFile, 'utf8'),
      'protected old fixture bytes\n'
    );
    assert.equal(f.readEpoch().state, 'pending');
    assert.equal(f.readEpoch().epochId, pending.epochId);
    assert.ok(
      reportRuns(f).every(
        (run) =>
          !existsSync(join(run, 'previous-report.tsv')) &&
          !existsSync(join(run, 'binding.json'))
      )
    );
  });
});

test('source ordering, existing helper assets and decimal-1GB resource policy remain bounded', () => {
  const policyStart = builder.indexOf('# NFV_SIMULATOR_POLICY_BEGIN');
  const policyEnd =
    builder.indexOf('# NFV_SIMULATOR_POLICY_END') +
    '# NFV_SIMULATOR_POLICY_END'.length;
  assert.equal(
    sha(builder.slice(policyStart, policyEnd)),
    '5159013a59898723a0e737f961288daa7079062cf52c53ce7ae635928ed8ebf1'
  );
  const admission = builder.indexOf('--begin-cache-epoch');
  assert.ok(admission < builder.indexOf('if [[ -e "$autogen_input"'));
  // The graph-input-v1 phase attests and exits before cache-epoch admission;
  // the build phase must not attest until the epoch is admitted.
  const graphPhase = builder.indexOf(
    'if [[ "$producer_phase" == graph-input-v1 ]]; then'
  );
  const buildPhase = builder.indexOf('\n  exit 0\nfi\n', graphPhase);
  assert.ok(graphPhase > 0 && buildPhase > graphPhase && buildPhase < admission);
  assert.ok(
    admission <
      builder.indexOf(
        '"$script_dir/write-security-build-metadata.sh"',
        buildPhase
      )
  );
  assert.ok(
    builder.lastIndexOf('--complete-cache-epoch') >
      builder.lastIndexOf('nfv_simulator_final_floor_allows')
  );
  const source = readFileSync(helper, 'utf8');
  const relativeImports = [...source.matchAll(/from ['"](\.[^'"]+)['"]/gu)];
  assert.equal(
    relativeImports.length,
    0,
    'same already-copied helper/manifest/patch assets'
  );
  assert.ok(source.includes("if (mode === '--begin-cache-epoch')"));
  assert.ok(!source.includes('process.env.NFV_SIMULATOR_CACHE_MIGRATION'));
  assert.ok(source.includes('bytes: 1991200'));
  assert.ok(
    !source.includes('/Volumes/') && !source.includes('/Users/'),
    'corresponding-source support must not embed private workstation paths'
  );
  assert.ok(
    source.includes(
      '0e37875e6dd26e463080cded4afb45e955341649f2af4dcea92084526ebbf1d9'
    )
  );
});

test('symlink aliases and malformed epoch records cannot admit a warm cache', () => {
  fixture((f) => {
    const alias = join(f.root, 'alias');
    symlinkSync(f.build, alias);
    assert.throws(() =>
      beginSimulatorCacheEpoch(
        f.checkout,
        alias,
        'fresh-v1',
        autogenInput,
        f.options
      )
    );
  });
  fixture((f) => {
    populate(f);
    write(f.epoch, '{"state":"complete"}\n');
    assert.throws(() => begin(f));
  });
});
