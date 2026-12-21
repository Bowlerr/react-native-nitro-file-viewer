import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const runnerPath = fileURLToPath(
  new URL('../scripts/e2e/run-ios-office-document-e2e.sh', import.meta.url)
);
const source = readFileSync(runnerPath, 'utf8');
const defaultLine = source.match(/^development_provisioning_updates=.*$/m)?.[0];
const section = source.match(
  /^development_provisioning_args=\(\)\ncase [\s\S]*?^esac$/m
)?.[0];
assert(defaultLine && section, 'Actual runner provisioning policy is required');

function probe(value) {
  // Hosted macOS shell startup can invoke Homebrew, which requires HOME.
  const env = { HOME: homedir(), PATH: '/usr/bin:/bin' };
  if (value !== undefined) {
    env.NFV_IOS_ALLOW_DEVELOPMENT_PROVISIONING_UPDATES = value;
  }
  return spawnSync(
    '/bin/bash',
    [
      '--noprofile',
      '--norc',
      '-c',
      `set -euo pipefail\n${defaultLine}\n${section}\nreport_args() { printf '%s\\n' "$#"; if (( $# )); then printf '%s\\n' "$@"; fi; }\nreport_args \${development_provisioning_args[@]+"\${development_provisioning_args[@]}"}`,
    ],
    { env, encoding: 'utf8', timeout: 5000 }
  );
}

test('existing-profile-only signing is the default, including empty input', () => {
  for (const value of [undefined, '', 'NO']) {
    const result = probe(value);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), '0');
    assert.equal(result.stderr, '');
  }
});

test('only explicit YES supplies the development provisioning flag', () => {
  const result = probe('YES');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), '1\n-allowProvisioningUpdates');
  assert.equal(result.stderr, '');
});

test('invalid provisioning choices fail before any external command', () => {
  for (const value of ['yes', 'true', '1', 'YES NO', '$(exit 0)']) {
    const result = probe(value);
    assert.equal(result.status, 64);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /must be YES or NO/);
  }
  const result = spawnSync('/bin/bash', [runnerPath, '12345678-1234'], {
    env: {
      PATH: '/no-commands-available',
      NITRO_FILE_VIEWER_DEVELOPMENT_TEAM: 'TESTTEAM',
      NFV_IOS_ALLOW_DEVELOPMENT_PROVISIONING_UPDATES: 'invalid',
    },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(result.status, 64);
  assert.match(result.stderr, /must be YES or NO/);
  assert.doesNotMatch(result.stderr, /required iOS DOC/);
});

test('build uses only the guarded array and records the provisioning mode', () => {
  assert.equal(source.match(/-allowProvisioningUpdates/g)?.length, 1);
  assert.equal(
    source.match(
      /\$\{development_provisioning_args\[@\]\+"\$\{development_provisioning_args\[@\]\}"\}/g
    )?.length,
    1
  );
  assert.match(
    source,
    /printf 'DEVELOPMENT_PROVISIONING_UPDATES=%s\\n' "\$development_provisioning_updates"/
  );
  assert.match(
    source,
    /CODE_SIGN_STYLE=Automatic \\\n  \$\{development_provisioning_args\[@\]\+"\$\{development_provisioning_args\[@\]\}"\} \\\n/
  );
});

test('optional performance arguments work under macOS Bash nounset', () => {
  const expansion =
    '${performance_build_settings[@]+"${performance_build_settings[@]}"}';
  assert.equal(source.split(expansion).length - 1, 2);
  assert.doesNotMatch(source, /^\s*"\$\{performance_build_settings\[@\]\}"/m);
  for (const assignment of ['()', '("VALUE=path with spaces")']) {
    const result = spawnSync(
      '/bin/bash',
      [
        '-c',
        `set -euo pipefail\nperformance_build_settings=${assignment}\nreport_args() { printf '%s\\n' "$#"; if (( $# )); then printf '%s\\n' "$@"; fi; }\nreport_args ${expansion}`,
      ],
      {
        env: { PATH: '/usr/bin:/bin' },
        encoding: 'utf8',
        timeout: 5000,
      }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout.trim(),
      assignment === '()' ? '0' : '1\nVALUE=path with spaces'
    );
  }
});

test('completed build outputs remain available for exact-artifact binding', () => {
  assert.doesNotMatch(source, /rm\s+-rf\s+--\s+"\$derived_data"/);
  assert.match(
    source,
    /printf 'BUILD_OUTPUTS_RETAINED=YES\\n' >> "\$result_env"/
  );
  assert.match(source, /write_tree_manifest "\$built_app"/);
});

test('performance completion handles an empty fixture list on macOS Bash', () => {
  const loop = source.match(/^for fixture in .*; do$/m)?.[0];
  assert(loop, 'Actual runner fixture loop is required');
  for (const assignment of ['()', '("document one.docx" "document two.doc")']) {
    const result = spawnSync(
      '/bin/bash',
      [
        '-c',
        `set -euo pipefail\nrequired_fixtures=${assignment}\n${loop}\n  printf '%s\\n' "$fixture"\ndone\nprintf 'count:%s\\n' "\${#required_fixtures[@]}"`,
      ],
      { env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8', timeout: 5000 }
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      result.stdout.trim(),
      assignment === '()'
        ? 'count:0'
        : 'document one.docx\ndocument two.doc\ncount:2'
    );
  }
});
