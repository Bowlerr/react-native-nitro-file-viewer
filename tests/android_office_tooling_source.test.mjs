import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  captureToolingSource,
  matrixFlowRoots,
  toolingSourcePaths,
  verifyRetainedToolingSource,
  verifyToolingSource,
} from '../scripts/e2e/capture-office-tooling-source.mjs';
import { sealEvidenceTree } from '../scripts/e2e/seal-evidence-tree.mjs';

const projectRoot = resolve(import.meta.dirname, '..');

function fixture() {
  const temporary = mkdtempSync(join(tmpdir(), 'nfv-tooling-source-'));
  const repository = join(temporary, 'repository');
  const evidence = join(temporary, 'evidence');
  mkdirSync(repository);
  mkdirSync(evidence);
  // A synthetic source tree makes parser/tamper checks independent of edits to
  // the real integration scripts. Only the collector and sealer code is copied.
  const sources = {
    'scripts/e2e/run-physical-android-office-documents-e2e.sh':
      '#!/bin/sh\nexit 0\n',
    'scripts/e2e/run-office-document-e2e.sh': '#!/bin/sh\nexit 0\n',
    'scripts/e2e/run-maestro-matrix.mjs':
      "import './android-unicode-accessibility-evidence.mjs';\nimport './maestro-uri.mjs';\nimport './maestro-transport-policy.mjs';\n",
    'scripts/e2e/android-unicode-accessibility-evidence.mjs':
      'export const milestones = [];\n',
    'scripts/e2e/maestro-uri.mjs': 'export const uri = "fixture";\n',
    'scripts/e2e/maestro-transport-policy.mjs':
      'export const policy = "fixture";\n',
    'scripts/e2e/capture-office-tooling-source.mjs': readFileSync(
      join(projectRoot, 'scripts/e2e/capture-office-tooling-source.mjs')
    ),
    'scripts/e2e/seal-evidence-tree.mjs': readFileSync(
      join(projectRoot, 'scripts/e2e/seal-evidence-tree.mjs')
    ),
    'fixtures/office/manifest.json': '{}\n',
    'third_party/libreoffice/revision.env': 'REVISION=fixture\n',
    '.maestro/word-document-rendering.yaml':
      'appId: example\n---\n- runFlow:\n    file: subflows/open-local-document.yaml\n',
    '.maestro/password-word-document-rendering.yaml':
      'appId: example\n---\n- launchApp\n',
    '.maestro/fixture-source-integrity.yaml':
      'appId: example\n---\n- launchApp\n',
    '.maestro/subflows/open-local-document.yaml':
      'appId: example\n---\n- launchApp\n',
  };
  for (const [path, bytes] of Object.entries(sources)) {
    const destination = join(repository, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
  }
  return { temporary, repository, evidence };
}

test('requires an edit-freeze acknowledgement and seals unchanged source provenance', () => {
  const item = fixture();
  try {
    assert.throws(
      () =>
        captureToolingSource(
          item.repository,
          item.evidence,
          'android-office-documents'
        ),
      /edit freeze is required/u
    );
    const pre = captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    assert.ok(
      pre.files.some(
        ({ path }) => path === 'scripts/e2e/maestro-transport-policy.mjs'
      )
    );
    assert.ok(
      pre.files.some(
        ({ path }) => path === '.maestro/subflows/open-local-document.yaml'
      )
    );
    assert.equal(
      pre.files.some(({ path }) => path.endsWith('/README.md')),
      false
    );
    const post = verifyToolingSource(
      item.repository,
      item.evidence,
      pre.preSha256
    );
    assert.equal(post.passed, true);
    assert.match(post.summary, /^TOOLING_SOURCE_RESULT=PASS$/mu);
    assert.equal(
      pre.preSha256,
      createHash('sha256')
        .update(readFileSync(join(item.evidence, 'tooling-source/pre.json')))
        .digest('hex')
    );
    assert.equal(pre.files.length, 14);
    for (const entry of pre.files) {
      const captured = readFileSync(
        join(item.evidence, 'tooling-source/source', entry.path)
      );
      assert.deepEqual(
        captured,
        readFileSync(join(item.repository, entry.path))
      );
      assert.equal(
        entry.sha256,
        createHash('sha256').update(captured).digest('hex')
      );
    }
    const ledger = readFileSync(sealEvidenceTree(item.evidence), 'utf8');
    assert.match(ledger, /tooling-source\/pre[.]json/u);
    assert.match(ledger, /tooling-source\/post[.]json/u);
    assert.match(
      ledger,
      /tooling-source\/source\/scripts\/e2e\/run-maestro-matrix[.]mjs/u
    );
    assert.throws(
      () =>
        captureToolingSource(
          item.repository,
          item.evidence,
          'android-office-documents',
          { editFreezeConfirmed: true }
        ),
      /EEXIST/u
    );
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

for (const [name, path, mutation] of [
  [
    'changed helper',
    'scripts/e2e/maestro-transport-policy.mjs',
    (path) => writeFileSync(path, '// changed\n'),
  ],
  [
    'changed nested flow',
    '.maestro/subflows/open-local-document.yaml',
    (path) => writeFileSync(path, '# changed\n'),
  ],
  ['removed source', 'scripts/e2e/maestro-uri.mjs', (path) => rmSync(path)],
  [
    'symlink replacement',
    'scripts/e2e/maestro-uri.mjs',
    (path) => {
      rmSync(path);
      symlinkSync('/does-not-exist', path);
    },
  ],
]) {
  test(`fails closed and preserves original provenance for ${name}`, () => {
    const item = fixture();
    try {
      const pre = captureToolingSource(
        item.repository,
        item.evidence,
        'android-office-documents',
        { editFreezeConfirmed: true }
      );
      const snapshotPath = join(item.evidence, 'tooling-source/source', path);
      const before = readFileSync(snapshotPath);
      mutation(join(item.repository, path));
      const post = verifyToolingSource(
        item.repository,
        item.evidence,
        pre.preSha256
      );
      assert.equal(post.passed, false);
      assert.match(post.summary, /^TOOLING_SOURCE_RESULT=FAILED$/mu);
      assert.notEqual(
        post.files.find((entry) => entry.path === path).result,
        'PASS'
      );
      assert.deepEqual(readFileSync(snapshotPath), before);
      const ledger = readFileSync(sealEvidenceTree(item.evidence), 'utf8');
      assert.match(ledger, /tooling-source\/post[.]json/u);
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

for (const [name, mutateManifest] of [
  [
    'omitted inventory entry',
    (pre) => {
      pre.files.pop();
    },
  ],
  [
    'modified expected hash',
    (pre) => {
      pre.files[0].sha256 = '0'.repeat(64);
    },
  ],
]) {
  test(`rejects ${name} against the independently retained capture digest`, () => {
    const item = fixture();
    try {
      const pre = captureToolingSource(
        item.repository,
        item.evidence,
        'android-office-documents',
        { editFreezeConfirmed: true }
      );
      const prePath = join(item.evidence, 'tooling-source/pre.json');
      const modified = JSON.parse(readFileSync(prePath, 'utf8'));
      mutateManifest(modified);
      writeFileSync(prePath, `${JSON.stringify(modified, null, 2)}\n`);
      assert.throws(
        () =>
          verifyToolingSource(item.repository, item.evidence, pre.preSha256),
        /pre-manifest identity changed/u
      );
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

test('requires the independent capture-time digest for verification', () => {
  const item = fixture();
  try {
    captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    assert.throws(
      () => verifyToolingSource(item.repository, item.evidence),
      /identity changed or is unbound/u
    );
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

for (const [name, replacement] of [
  ['scalar runFlow', '- runFlow: subflows/open-local-document.yaml'],
  ['inline runFlow', '- runFlow: { file: subflows/open-local-document.yaml }'],
  ['scalar runScript', '- runScript: helpers/example.js'],
  ['block runScript', '- runScript:\n    file: helpers/example.js'],
  ['quoted key', '- "runFlow":\n    file: subflows/open-local-document.yaml'],
  [
    'escaped key',
    '- "run\\u0046low":\n    file: subflows/open-local-document.yaml',
  ],
  ['anchor', '- runFlow: &flow\n    file: subflows/open-local-document.yaml'],
  ['alias', '- runFlow: *flow'],
  ['merge', '- runFlow:\n    <<: *flow'],
  ['tag', '- runFlow: !!map\n    file: subflows/open-local-document.yaml'],
  ['multiline scalar', '- runFlow: >\n    subflows/open-local-document.yaml'],
  ['dynamic filename', '- runFlow:\n    file: ${FLOW_PATH}.yaml'],
  [
    'unexpected dependency child',
    '- runFlow:\n    file: subflows/open-local-document.yaml\n    env:\n      NAME: value',
  ],
  ['orphan filename', '- file: subflows/open-local-document.yaml'],
  ['file-backed non-YAML flow', '- runFlow:\n    file: helpers/example.js'],
]) {
  test(`rejects unsupported YAML ${name} before snapshot publication`, () => {
    const item = fixture();
    try {
      writeFileSync(
        join(item.repository, '.maestro/word-document-rendering.yaml'),
        `appId: example\n---\n${replacement}\n`
      );
      assert.throws(
        () =>
          captureToolingSource(
            item.repository,
            item.evidence,
            'android-office-documents',
            { editFreezeConfirmed: true }
          ),
        /Unsupported tooling-source YAML|Unsafe tooling-source path/u
      );
      assert.equal(existsSync(join(item.evidence, 'tooling-source')), false);
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

for (const [name, replacement] of [
  ['dynamic ESM', "import('./late.mjs');\n"],
  ['comment-separated dynamic ESM', "import/* comment */('./late.mjs');\n"],
  ['newline-separated dynamic ESM', "import\n/* comment */\n('./late.mjs');\n"],
  ['template expression ESM', "const value = `${import('./late.mjs')}`;\n"],
  ['late static declaration', "const value = 1;\nimport './late.mjs';\n"],
  ['re-export', "export { value } from './late.mjs';\n"],
  [
    'comment-separated re-export',
    "export/* comment */{ value } from './late.mjs';\n",
  ],
  ['CommonJS', "require/* comment */('./late.cjs');\n"],
  ['escaped identifier', "requ\\u0069re('./late.cjs');\n"],
  ['alternate loader', "import { createRequire } from 'node:module';\n"],
  ['code evaluation', "eval('some code');\n"],
  ['function construction', "new Function('some code');\n"],
  ['escaped specifier', "import './\\u006cate.mjs';\n"],
  ['external package', "import 'unbound-package';\n"],
]) {
  test(`rejects unsupported JavaScript ${name} before snapshot publication`, () => {
    const item = fixture();
    try {
      writeFileSync(
        join(item.repository, 'scripts/e2e/maestro-uri.mjs'),
        replacement
      );
      assert.throws(
        () =>
          captureToolingSource(
            item.repository,
            item.evidence,
            'android-office-documents',
            { editFreezeConfirmed: true }
          ),
        /Unsupported tooling-source JavaScript|External tooling-source dependency/u
      );
      assert.equal(existsSync(join(item.evidence, 'tooling-source')), false);
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

test('follows a literal transitive ESM dependency and quoted YAML file', () => {
  const item = fixture();
  try {
    writeFileSync(
      join(item.repository, 'scripts/e2e/maestro-uri.mjs'),
      "// leading comment\nimport { value } from './extra.mjs';\nexport const result = value;\n"
    );
    writeFileSync(
      join(item.repository, 'scripts/e2e/extra.mjs'),
      'export const value = 1;\n'
    );
    writeFileSync(
      join(item.repository, '.maestro/word-document-rendering.yaml'),
      'appId: example\n---\n- runFlow:\n    file: "subflows/open-local-document.yaml"\n'
    );
    const pre = captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    assert.equal(pre.files.length, 15);
    assert.ok(pre.files.some(({ path }) => path === 'scripts/e2e/extra.mjs'));
    assert.equal(
      verifyToolingSource(item.repository, item.evidence, pre.preSha256).passed,
      true
    );
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

for (const [name, mutation] of [
  [
    'escaping ESM path',
    (item) =>
      writeFileSync(
        join(item.repository, 'scripts/e2e/maestro-uri.mjs'),
        "import '../../../outside.mjs';\n"
      ),
  ],
  [
    'escaping YAML path',
    (item) =>
      writeFileSync(
        join(item.repository, '.maestro/word-document-rendering.yaml'),
        'appId: example\n---\n- runFlow:\n    file: ../outside.yaml\n'
      ),
  ],
  [
    'symlinked source file',
    (item) => {
      const target = join(item.repository, 'scripts/e2e/maestro-uri.mjs');
      rmSync(target);
      symlinkSync('/does-not-exist', target);
    },
  ],
  [
    'symlinked source directory',
    (item) => {
      const target = join(item.repository, '.maestro/subflows');
      rmSync(target, { recursive: true });
      symlinkSync('/does-not-exist', target);
    },
  ],
  [
    'symlinked repository root',
    (item) => {
      const target = join(item.temporary, 'repository-link');
      symlinkSync(item.repository, target);
      item.repository = target;
    },
  ],
  [
    'symlinked evidence root',
    (item) => {
      const target = join(item.temporary, 'evidence-link');
      symlinkSync(item.evidence, target);
      item.evidence = target;
    },
  ],
]) {
  test(`rejects ${name} during capture`, () => {
    const item = fixture();
    try {
      mutation(item);
      assert.throws(
        () =>
          captureToolingSource(
            item.repository,
            item.evidence,
            'android-office-documents',
            { editFreezeConfirmed: true }
          ),
        /Unsafe tooling-source/u
      );
      assert.equal(existsSync(join(item.evidence, 'tooling-source')), false);
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

test('fails verification if retained source bytes change', () => {
  const item = fixture();
  try {
    const pre = captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    writeFileSync(
      join(item.evidence, 'tooling-source/source/scripts/e2e/maestro-uri.mjs'),
      '// changed snapshot\n'
    );
    assert.equal(
      verifyToolingSource(item.repository, item.evidence, pre.preSha256).passed,
      false
    );
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

test('rejects a symlinked pre-manifest even when bytes match its pin', () => {
  const item = fixture();
  try {
    const pre = captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    const target = join(item.evidence, 'tooling-source/pre.json');
    const alternate = join(item.temporary, 'alternate-pre.json');
    writeFileSync(alternate, readFileSync(target));
    rmSync(target);
    symlinkSync(alternate, target);
    assert.throws(
      () => verifyToolingSource(item.repository, item.evidence, pre.preSha256),
      /Unsafe tooling-source entry/u
    );
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

for (const mode of [
  'unchanged',
  'source drift',
  'missing pin',
  'rewritten manifest',
]) {
  test(`copied CLI verifies pinned provenance: ${mode}`, () => {
    const item = fixture();
    try {
      const capture = spawnSync(
        process.execPath,
        [
          join(
            item.repository,
            'scripts/e2e/capture-office-tooling-source.mjs'
          ),
          'capture',
          item.repository,
          item.evidence,
          'android-office-documents',
        ],
        {
          encoding: 'utf8',
          timeout: 5000,
          env: { ...process.env, NFV_E2E_TOOLING_EDIT_FREEZE: '1' },
        }
      );
      assert.equal(capture.status, 0, capture.stderr);
      assert.match(capture.stdout, /^[0-9a-f]{64}\n$/u);
      if (mode === 'source drift') {
        writeFileSync(
          join(item.repository, 'scripts/e2e/maestro-uri.mjs'),
          '// drift\n'
        );
      } else if (mode === 'rewritten manifest') {
        writeFileSync(join(item.evidence, 'tooling-source/pre.json'), '{}\n');
      }
      const verify = spawnSync(
        process.execPath,
        [
          join(
            item.evidence,
            'tooling-source/source/scripts/e2e/capture-office-tooling-source.mjs'
          ),
          'verify',
          item.repository,
          item.evidence,
          ...(mode === 'missing pin' ? [] : [capture.stdout.trim()]),
        ],
        { encoding: 'utf8', timeout: 5000 }
      );
      assert.equal(verify.status, mode === 'unchanged' ? 0 : 65, verify.stderr);
      if (mode === 'unchanged' || mode === 'source drift') {
        assert.match(
          verify.stdout,
          mode === 'unchanged'
            ? /^TOOLING_SOURCE_RESULT=PASS$/mu
            : /^TOOLING_SOURCE_RESULT=FAILED$/mu
        );
      } else {
        assert.equal(verify.stdout, '');
        assert.match(
          verify.stderr,
          /pre-manifest identity changed or is unbound/u
        );
      }
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

function evidenceBytes(root) {
  const files = {};
  function walk(directory, prefix = '') {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(directory, entry.name), path);
      else files[path] = readFileSync(join(root, path)).toString('base64');
    }
  }
  walk(root);
  return files;
}

test('read-only retained replay validates sealed evidence without a live repository', () => {
  const item = fixture();
  try {
    const pre = captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    const post = verifyToolingSource(
      item.repository,
      item.evidence,
      pre.preSha256
    );
    sealEvidenceTree(item.evidence);
    rmSync(item.repository, { recursive: true });
    const before = evidenceBytes(item.evidence);
    const replay = verifyRetainedToolingSource(item.evidence, pre.preSha256);
    assert.equal(replay.passed, true);
    assert.equal(replay.scope, 'android-office-documents');
    assert.equal(replay.summary, post.summary);
    assert.deepEqual(evidenceBytes(item.evidence), before);
    const cli = spawnSync(
      process.execPath,
      [
        join(
          item.evidence,
          'tooling-source/source/scripts/e2e/capture-office-tooling-source.mjs'
        ),
        'retained',
        item.evidence,
        pre.preSha256,
      ],
      { encoding: 'utf8', timeout: 5000 }
    );
    assert.equal(cli.status, 0, cli.stderr);
    assert.equal(cli.stdout, post.summary);
    assert.deepEqual(evidenceBytes(item.evidence), before);
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

function rewritePost(item, mutate) {
  const path = join(item.evidence, 'tooling-source/post.json');
  const post = JSON.parse(readFileSync(path, 'utf8'));
  mutate(post);
  const bytes = `${JSON.stringify(post, null, 2)}\n`;
  writeFileSync(path, bytes);
  const summaryPath = join(item.evidence, 'tooling-source/result.env');
  const summary = readFileSync(summaryPath, 'utf8').replace(
    /^TOOLING_SOURCE_POST_SHA256=.*$/mu,
    `TOOLING_SOURCE_POST_SHA256=${createHash('sha256').update(bytes).digest('hex')}`
  );
  writeFileSync(summaryPath, summary);
}

for (const [name, mutate] of [
  [
    'missing pre',
    (item) => rmSync(join(item.evidence, 'tooling-source/pre.json')),
  ],
  [
    'missing post',
    (item) => rmSync(join(item.evidence, 'tooling-source/post.json')),
  ],
  [
    'missing summary',
    (item) => rmSync(join(item.evidence, 'tooling-source/result.env')),
  ],
  [
    'rewritten pre',
    (item) =>
      writeFileSync(join(item.evidence, 'tooling-source/pre.json'), '{}\n'),
  ],
  [
    'malformed post',
    (item) =>
      writeFileSync(
        join(item.evidence, 'tooling-source/post.json'),
        '{invalid'
      ),
  ],
  [
    'failed post',
    (item) =>
      rewritePost(item, (post) => {
        post.result = 'FAILED';
      }),
  ],
  [
    'changed post scope',
    (item) =>
      rewritePost(item, (post) => {
        post.scope = 'android-office-all';
      }),
  ],
  [
    'missing post entry',
    (item) =>
      rewritePost(item, (post) => {
        post.files.pop();
      }),
  ],
  [
    'changed post SHA',
    (item) =>
      rewritePost(item, (post) => {
        post.files[0].sha256 = '0'.repeat(64);
      }),
  ],
  [
    'failed post entry',
    (item) =>
      rewritePost(item, (post) => {
        post.files[0].result = 'FAILED';
      }),
  ],
  [
    'unknown post field',
    (item) =>
      rewritePost(item, (post) => {
        post.unexpected = true;
      }),
  ],
  [
    'unknown post-entry field',
    (item) =>
      rewritePost(item, (post) => {
        post.files[0].unexpected = true;
      }),
  ],
  [
    'changed retained source',
    (item) =>
      writeFileSync(
        join(
          item.evidence,
          'tooling-source/source/scripts/e2e/maestro-uri.mjs'
        ),
        '// changed\n'
      ),
  ],
  [
    'unlisted retained source',
    (item) =>
      writeFileSync(
        join(item.evidence, 'tooling-source/source/unlisted.mjs'),
        '// unlisted\n'
      ),
  ],
  [
    'missing retained source',
    (item) =>
      rmSync(
        join(item.evidence, 'tooling-source/source/scripts/e2e/maestro-uri.mjs')
      ),
  ],
  [
    'symlinked retained source',
    (item) => {
      const path = join(
        item.evidence,
        'tooling-source/source/scripts/e2e/maestro-uri.mjs'
      );
      rmSync(path);
      symlinkSync('/does-not-exist', path);
    },
  ],
  [
    'summary count mismatch',
    (item) => {
      const path = join(item.evidence, 'tooling-source/result.env');
      writeFileSync(
        path,
        readFileSync(path, 'utf8').replace(
          'TOOLING_SOURCE_FILE_COUNT=14',
          'TOOLING_SOURCE_FILE_COUNT=13'
        )
      );
    },
  ],
  [
    'duplicate summary field',
    (item) => {
      const path = join(item.evidence, 'tooling-source/result.env');
      writeFileSync(
        path,
        `${readFileSync(path, 'utf8')}TOOLING_SOURCE_RESULT=PASS\n`
      );
    },
  ],
  [
    'symlinked summary',
    (item) => {
      const path = join(item.evidence, 'tooling-source/result.env');
      const alternate = join(item.temporary, 'alternate-summary');
      writeFileSync(alternate, readFileSync(path));
      rmSync(path);
      symlinkSync(alternate, path);
    },
  ],
]) {
  test(`read-only retained replay rejects ${name}`, () => {
    const item = fixture();
    try {
      const pre = captureToolingSource(
        item.repository,
        item.evidence,
        'android-office-documents',
        { editFreezeConfirmed: true }
      );
      verifyToolingSource(item.repository, item.evidence, pre.preSha256);
      mutate(item);
      assert.throws(() =>
        verifyRetainedToolingSource(item.evidence, pre.preSha256)
      );
    } finally {
      rmSync(item.temporary, { recursive: true, force: true });
    }
  });
}

test('read-only retained CLI exits 65 for missing pin or failed evidence', () => {
  const item = fixture();
  try {
    const pre = captureToolingSource(
      item.repository,
      item.evidence,
      'android-office-documents',
      { editFreezeConfirmed: true }
    );
    writeFileSync(
      join(item.repository, 'scripts/e2e/maestro-uri.mjs'),
      '// drift\n'
    );
    assert.equal(
      verifyToolingSource(item.repository, item.evidence, pre.preSha256).passed,
      false
    );
    const before = evidenceBytes(item.evidence);
    for (const args of [[item.evidence], [item.evidence, pre.preSha256]]) {
      const cli = spawnSync(
        process.execPath,
        [
          join(
            item.evidence,
            'tooling-source/source/scripts/e2e/capture-office-tooling-source.mjs'
          ),
          'retained',
          ...args,
        ],
        { encoding: 'utf8', timeout: 5000 }
      );
      assert.equal(cli.status, 65, cli.stderr);
      assert.equal(cli.stdout, '');
      assert.ok(cli.stderr.length > 0);
    }
    assert.deepEqual(evidenceBytes(item.evidence), before);
  } finally {
    rmSync(item.temporary, { recursive: true, force: true });
  }
});

for (const scope of [
  'android-office-documents',
  'android-office-all',
  'android-release-all',
]) {
  test(`source roots follow actual dry-run routing for ${scope}`, () => {
    const artifactRoot = join(
      projectRoot,
      '.artifacts',
      `tooling-source-route-${process.pid}-${scope}`
    );
    try {
      const result = spawnSync(
        process.execPath,
        [join(projectRoot, 'scripts/e2e/run-maestro-matrix.mjs')],
        {
          cwd: projectRoot,
          encoding: 'utf8',
          timeout: 10_000,
          env: {
            ...process.env,
            NFV_MAESTRO_DRY_RUN: '1',
            NFV_MAESTRO_DEVICE_ID: 'dry-run-tooling-source',
            NFV_MAESTRO_FIXTURE_URI_ROOT: 'file:///source-plan-only',
            NFV_MAESTRO_SCOPE: scope,
            NFV_MAESTRO_ARTIFACT_ROOT: artifactRoot,
            NFV_MAESTRO_EXPECTED_FLOW_COUNT: undefined,
            NFV_MAESTRO_ANDROID_ENDPOINT: '',
            NFV_MAESTRO_PRESTARTED_DRIVER: '0',
          },
        }
      );
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      const actual = [
        ...new Set(
          [
            ...result.stdout.matchAll(
              /^Dry run [^:]+: ([A-Za-z0-9._-]+[.]yaml) on /gmu
            ),
          ].map((match) => match[1])
        ),
      ].sort();
      assert.deepEqual(matrixFlowRoots(scope).sort(), actual);
      if (scope === 'android-release-all') {
        const inventory = JSON.parse(
          readFileSync(
            join(projectRoot, 'scripts/e2e/android-release-all-scenarios.json'),
            'utf8'
          )
        );
        assert.equal(inventory.scope, scope);
        assert.equal(inventory.expectedFlowCount, 55);
        const planned = Array.from(
          result.stdout.matchAll(/^Dry run ([^:]+): /gmu),
          (match) => match[1]
        );
        assert.equal(new Set(planned).size, inventory.expectedFlowCount);
        assert.deepEqual(
          inventory.scenarios.map(({ id }) => id).sort(),
          planned.sort()
        );
        for (const { path, sha256 } of [
          ...inventory.supportDefinitions,
          ...inventory.flowDefinitions,
        ]) {
          const bytes = readFileSync(join(projectRoot, path));
          assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, path);
        }
      }
      const sourcePaths = toolingSourcePaths(projectRoot, scope);
      // The shared runner loads these modules even when the iOS-only review
      // branch is not selected. Their executable bytes belong in the snapshot.
      for (const module of ['office-part-capture-review', 'office-worksheet-scale', 'office-pinned-png']) {
        assert.ok(sourcePaths.includes(`scripts/e2e/${module}.mjs`), `Missing QA dependency: ${module}`);
      }
      const yamlPaths = sourcePaths.filter((path) => path.endsWith('.yaml'));
      assert.equal(
        yamlPaths.length,
        {
          'android-office-documents': 4,
          'android-office-all': 9,
          'android-release-all': 19,
        }[scope]
      );
    } finally {
      rmSync(artifactRoot, { recursive: true, force: true });
    }
  });
}
