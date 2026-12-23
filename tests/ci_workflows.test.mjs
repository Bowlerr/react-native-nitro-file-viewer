import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const repositoryRoot = process.cwd();
const workflowPaths = readdirSync('.github/workflows')
  .filter((file) => /\.ya?ml$/u.test(file))
  .map((file) => `.github/workflows/${file}`);

function read(path) {
  return readFileSync(join(repositoryRoot, path), 'utf8');
}

function checkoutBlocks(source) {
  const lines = source.split('\n');
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (
      !/^\s+uses: actions\/checkout@[a-f0-9]{40}(?:\s+#.*)?$/u.test(
        lines[index]
      )
    ) {
      continue;
    }
    let start = index;
    while (start > 0 && !/^\s+- name:/u.test(lines[start])) start -= 1;
    const boundary = lines[start].match(/^(\s*)-/u);
    assert.notEqual(
      boundary,
      null,
      'checkout step must have a named step boundary'
    );
    const indentation = boundary[1];
    let end = index + 1;
    while (
      end < lines.length &&
      !new RegExp(`^${indentation}- name:`, 'u').test(lines[end])
    ) {
      end += 1;
    }
    blocks.push(`${lines.slice(start, end).join('\n')}\n`);
  }
  return blocks;
}

function jobBlock(source, job) {
  const lines = source.split('\n');
  const start = lines.indexOf(`  ${job}:`);
  assert.notEqual(start, -1, `workflow must contain the ${job} job`);
  let end = start + 1;
  while (end < lines.length && !/^(?:\S| {2}\S)/u.test(lines[end])) {
    end += 1;
  }
  return `${lines.slice(start, end).join('\n')}\n`;
}

test('GitHub workflows pin every external action to a full commit', () => {
  for (const path of [...workflowPaths, '.github/actions/setup/action.yml']) {
    const actionReferences = [
      ...read(path).matchAll(/^\s*uses:\s+([^\s#]+)/gmu),
    ].map((match) => match[1]);
    assert.ok(
      actionReferences.length > 0,
      `${path} must reference at least one action`
    );
    for (const reference of actionReferences) {
      if (reference.startsWith('./')) continue;
      assert.match(
        reference,
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*@[a-f0-9]{40}$/u,
        `${path} contains an action that is not commit pinned: ${reference}`
      );
    }
  }
});

test('workflow jobs start with no grants and restrict manual builds to upstream main', () => {
  for (const path of workflowPaths) {
    const source = read(path);
    const manual = path !== '.github/workflows/ci.yml';
    assert.match(source, /^permissions: \{\}$/mu, path);
    assert.doesNotMatch(source, /pull_request_target|secrets[.\[]/u, path);
    if (manual) {
      const triggers = source.split('\non:\n')[1].split(/^\S/mu)[0];
      assert.deepEqual(triggers.match(/^  \S.*$/gmu), ['  workflow_dispatch:']);
    }

    const jobs = source.split('\njobs:\n')[1];
    for (const [, name] of jobs.matchAll(/^  ([\w-]+):$/gmu)) {
      const job = jobBlock(source, name);
      const grants = job.match(/^    permissions:\n((?:      .+\n)+)/mu);
      const publish = path.endsWith('/publish-npm.yml') && name === 'publish';
      assert.equal(
        grants?.[1],
        '      contents: read\n' + (publish ? '      id-token: write\n' : ''),
        `${path}:${name}`
      );
      if (manual) {
        assert.ok(
          job.includes(
            '    if: >-\n' +
              "      github.repository == 'Bowlerr/react-native-nitro-file-viewer' &&\n" +
              '      github.event.repository.fork == false &&\n' +
              "      github.ref == 'refs/heads/main'" +
              (publish ? " &&\n      inputs.release_ref == 'v1.0.1'\n" : '\n')
          ),
          `${path}:${name} must exclude forks and non-main dispatches`
        );
      } else {
        assert.match(job, /^    runs-on: (?:ubuntu|macos)-latest$/mu);
      }
    }
  }
});

test('shell steps use environment variables and CI caches and uploads only on pushes', () => {
  for (const path of [...workflowPaths, '.github/actions/setup/action.yml']) {
    const source = read(path);
    for (const [, , command] of source.matchAll(
      /^( +)run: (.*(?:\n\1  .*|\n(?=\n))*)/gmu
    )) {
      assert.doesNotMatch(command, /\$\{\{/u, path);
    }
    if (path.endsWith('/ci.yml') || path.endsWith('/action.yml')) {
      assert.doesNotMatch(source, /secrets[.\[]|include-hidden-files: true/u);
      for (const step of source.split(/^ +- name: /mu)) {
        if (/uses: actions\/(?:cache|upload-artifact)/u.test(step)) {
          assert.match(step, /if: .*github\.event_name == 'push'/u, path);
        }
      }
    }
  }
});

test('CI grants only read access and bounds every job', () => {
  const source = read('.github/workflows/ci.yml');
  assert.doesNotMatch(
    source,
    /(?:^|\n)\s+(?:actions|checks|contents|deployments|issues|packages|pull-requests|security-events|statuses): write\s*(?:\n|$)/u
  );

  for (const job of ['lint', 'verify-package', 'build-android', 'build-ios']) {
    assert.match(
      source,
      new RegExp(
        `\\n  ${job}:\\n(?: {4}.+\\n)*? {4}timeout-minutes: [1-9][0-9]*\\n`,
        'u'
      ),
      `${job} must have a job-level timeout`
    );
  }
});

test('core verification jobs install pinned Zulu 17 before running verification', () => {
  for (const [path, job, command] of [
    ['.github/workflows/ci.yml', 'verify-package', 'yarn verify'],
    [
      '.github/workflows/stage-npm-release-candidate.yml',
      'stage',
      'corepack yarn verify',
    ],
    ['.github/workflows/publish-npm.yml', 'publish', 'corepack yarn verify'],
  ]) {
    const steps = jobBlock(read(path), job)
      .split(/^ {6}- /mu)
      .slice(1);
    const verifyIndex = steps.findIndex((step) =>
      step.split('\n').includes(`        run: ${command}`)
    );
    const javaIndex = steps.findIndex((step) =>
      /^ {8}uses: actions\/setup-java@c5195efecf7bdfc987ee8bae7a71cb8b11521c00(?:\s+#.*)?$/mu.test(
        step
      )
    );
    assert.notEqual(verifyIndex, -1, `${path}:${job} must run ${command}`);
    assert.ok(
      javaIndex >= 0 && javaIndex < verifyIndex,
      `${path}:${job} must install the pinned JDK before verification`
    );
    assert.match(
      steps[javaIndex],
      /^ {8}with:\n {10}distribution: 'zulu'\n {10}java-version: '17'\n/mu,
      `${path}:${job} must select Zulu 17`
    );
    assert.doesNotMatch(
      steps[javaIndex],
      /^ {8}(?:if|continue-on-error):/mu,
      `${path}:${job} must require successful JDK setup`
    );
  }
});

test('core hosted builds reconstruct exact Pdfium while holding unpublished LibreOffice', () => {
  const source = read('.github/workflows/ci.yml');
  const helperPath = '.github/scripts/stage-ci-pdfium-runtime.sh';
  const helper = read(helperPath);
  const attestation = readFileSync(
    join(repositoryRoot, '.github/ci/pdfium-attestation.json')
  );
  assert.match(
    source,
    /build-android:[\s\S]*?ORG_GRADLE_PROJECT_nitroFileViewerLite: 'true'[\s\S]*?Build example for Android/u
  );
  assert.match(
    source,
    /build-ios:[\s\S]*?NITRO_FILE_VIEWER_LITE: '1'[\s\S]*?Install cocoapods/u
  );
  const liteIndex = source.indexOf(
    "ORG_GRADLE_PROJECT_nitroFileViewerLite: 'true'"
  );
  const stageIndex = source.indexOf(
    '- name: Stage exact Pdfium runtime from public upstream inputs'
  );
  const repositoryIndex = source.indexOf(
    'ORG_GRADLE_PROJECT_nitroFileViewerLocalNativeRuntimeRepository'
  );
  const buildIndex = source.indexOf('- name: Build example for Android');
  assert.ok(
    liteIndex >= 0 &&
      liteIndex < stageIndex &&
      stageIndex < repositoryIndex &&
      repositoryIndex < buildIndex,
    'Android CI must select lite LibreOffice, stage exact Pdfium, export its isolated Maven repository, then build'
  );
  assert.match(source, /sdkmanager" "ndk;27\.1\.12297006"/u);
  const fuzzPrimeIndex = source.indexOf(
    '- name: Prime isolated Android detector fuzz dependencies'
  );
  const fuzzRunIndex = source.indexOf(
    '- name: Run coverage-guided Android detector fuzzing'
  );
  assert.ok(
    fuzzPrimeIndex >= 0 && fuzzPrimeIndex < fuzzRunIndex,
    'Android CI must hydrate the isolated Gradle cache before the offline fuzz campaign'
  );
  assert.match(
    source,
    /NFV_FUZZ_GRADLE_HOME: \$\{\{ github\.workspace \}\}\/\.artifacts\/android-gradle-home[\s\S]*?GRADLE_USER_HOME="\$NFV_FUZZ_GRADLE_HOME"[\s\S]*?assembleFuzzClasspath[\s\S]*?run: yarn test:android-detector-fuzz/u
  );
  const fuzzPrimeBlock = source.slice(fuzzPrimeIndex, fuzzRunIndex);
  for (const [category, path] of [
    [
      'production',
      'android/src/main/java/com/margelo/nitro/nitrofileviewer/FileFormatDetector.kt',
    ],
    [
      'harness',
      'android/src/test/java/com/margelo/nitro/nitrofileviewer/FileFormatDetectorFuzzer.kt',
    ],
    [
      'generated',
      'nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/ResolvedFormat.kt',
    ],
    [
      'generated',
      'nitrogen/generated/android/kotlin/com/margelo/nitro/nitrofileviewer/SupportedFormat.kt',
    ],
  ]) {
    assert.ok(
      fuzzPrimeBlock.includes(
        `prime_fuzz_input ${category} \\` + `\n            ${path}\n`
      ),
      `Android fuzz dependency hydration must compile the ${category} input ${path}`
    );
  }
  assert.match(
    fuzzPrimeBlock,
    /-PfuzzSnapshotRoot="\$NFV_FUZZ_PRIME_ROOT\/inputs"/u,
    'dependency hydration must compile the same categorized source layout as the offline campaign'
  );
  assert.doesNotMatch(
    fuzzPrimeBlock,
    /--offline/u,
    'dependency hydration must be allowed to populate a clean hosted-runner cache'
  );
  assert.doesNotMatch(
    source,
    /nitroFileViewerUseBinaryRuntime|NFV_IOS_STAGED_RUNTIME_POD_PATH/u,
    'core CI must not pretend to exercise the unpublished LibreOffice runtime'
  );

  assert.equal(statSync(join(repositoryRoot, helperPath)).mode & 0o111, 0o111);
  assert.equal(attestation.length, 18168);
  assert.equal(
    createHash('sha256').update(attestation).digest('hex'),
    'b3bdb5747e5f464787a5045a4f6e4e4836037abfed57251dcbfa1143da942620'
  );
  assert.match(helper, /--proto '=https' --tlsv1\.2/u);
  assert.match(helper, /env -u GH_TOKEN -u GITHUB_TOKEN/u);
  assert.match(helper, /gh attestation verify/u);
  assert.match(helper, /--bundle "\$attestation_source"/u);
  assert.match(
    helper,
    /--source-digest "\$BINARY_REVISION"[\s\S]*?--deny-self-hosted-runners/u
  );
  assert.deepEqual(
    [
      ...helper.matchAll(
        /^ {2}(pdfium-android-(?:arm|arm64|x64|x86)\.tgz)$/gmu
      ),
    ].map((match) => match[1]),
    [
      'pdfium-android-arm.tgz',
      'pdfium-android-arm64.tgz',
      'pdfium-android-x64.tgz',
      'pdfium-android-x86.tgz',
    ]
  );
  assert.match(helper, /package-pdfium-runtime-aar\.sh/u);
  assert.match(
    helper,
    /NFV_EXPECTED_PDFIUM_AAR_SHA256="\$ARTIFACT_SHA256"[\s\S]*?verify-pdfium-runtime-aar\.sh/u
  );
  assert.doesNotMatch(
    helper,
    /npm publish|mvn deploy|gpg --|package-android-runtime-aar\.sh|package-maven-central-bundle\.sh/u
  );
});

test('all workflow checkouts discard credentials', () => {
  for (const path of workflowPaths) {
    const source = read(path);
    const checkouts = checkoutBlocks(source);
    assert.ok(
      checkouts.length > 0,
      `${path} must contain a recognized checkout step`
    );
    for (const block of checkouts) {
      assert.match(
        block,
        /\n\s+persist-credentials: false\n/u,
        `${path} checkout must not retain the GitHub token`
      );
    }
  }
});

test('shared setup explicitly activates and installs the pinned package manager', () => {
  const source = read('.github/actions/setup/action.yml');
  assert.match(source, /run: corepack enable\n/u);
  assert.match(
    source,
    /- name: Install and validate dependencies\n {6}run: corepack yarn install --immutable\n {6}shell: bash\n/u
  );
  assert.doesNotMatch(
    source,
    /- name: Install and validate dependencies\n {6}if:/u,
    'immutable installation must run after both cache hits and misses'
  );
  assert.match(read('package.json'), /"packageManager": "yarn@4\.11\.0"/u);
  assert.match(read('.nvmrc'), /^v24\.22\.3\n?$/u);
  assert.match(
    source,
    /- name: Install Linux repository tools\n {6}if: runner\.os == 'Linux'[\s\S]*?command -v rg[\s\S]*?sudo apt-get install --yes --no-install-recommends ripgrep/u
  );
  assert.match(
    source,
    /- name: Install macOS repository tools\n {6}if: runner\.os == 'macOS'[\s\S]*?command -v rg[\s\S]*?HOMEBREW_NO_AUTO_UPDATE=1 brew install ripgrep/u
  );
});

test('publication requires a manual request, trusted tag signature, digest and release environment', () => {
  const source = read('.github/workflows/publish-npm.yml');
  assert.match(source, /\non:\n {2}workflow_dispatch:\n/u);
  assert.doesNotMatch(
    source,
    /^\s{2}(?:push|pull_request|merge_group|release|schedule):/mu
  );
  assert.match(source, /environment: npm-release/u);
  assert.ok(source.includes('ref: refs/tags/${{ inputs.release_ref }}'));
  assert.match(source, /id-token: write/u);
  assert.match(source, /persist-credentials: false/u);
  assert.match(
    source,
    /publish:\$\{NFV_RELEASE_REF\}:\$\{NFV_EXPECTED_SHA256\}/u
  );
  assert.match(source, /git describe --tags --exact-match HEAD/u);
  assert.match(source, /git cat-file -t "\$NFV_RELEASE_REF"/u);
  assert.ok(source.includes("inputs.release_ref == 'v1.0.1'"));
  assert.ok(source.includes('vars.NFV_TAG_PUBLIC_KEY'));
  assert.ok(source.includes('vars.NFV_TAG_FINGERPRINT'));
  assert.ok(
    source.includes('git verify-tag --raw "refs/tags/$NFV_RELEASE_REF"')
  );
  assert.ok(source.includes('VALIDSIG'));
  assert.ok(source.includes('valid == 1 && !bad'));
  assert.ok(
    source.indexOf('git verify-tag') < source.indexOf('corepack yarn install')
  );
  assert.ok(
    source.indexOf('verify-release-readiness.mjs') <
      source.indexOf('corepack yarn install')
  );
  assert.match(source, /node --version.+\.nvmrc/u);
  assert.match(source, /npm --version.+11\.19\.1/u);
  assert.match(source, /corepack --version.+0\.36\.0/u);
  assert.match(source, /runs-on: macos-latest/u);
  assert.match(source, /xcode-version: '26'/u);
  assert.ok(
    source.includes('NFV_RELEASE_APPROVAL: ${{ vars.NFV_RELEASE_APPROVAL }}')
  );
  assert.ok(source.includes('[[ -n "$NFV_RELEASE_APPROVAL" ]]'));
  assert.ok(source.includes('"$NFV_RELEASE_APPROVAL" > "$register"'));
  assert.doesNotMatch(source, /RELEASE_READINESS|git show .*GITHUB_SHA/u);
  assert.ok(source.includes('== "Signed source $(git rev-parse HEAD)"'));
  assert.ok(
    source.includes(
      'node scripts/verify-release-readiness.mjs --file "$register"'
    )
  );
  assert.ok(
    source.includes('--npm-sha256 "$NFV_EXPECTED_SHA256" --check-approval')
  );
  assert.match(source, /mktemp -d.+RUNNER_TEMP/u);
  assert.equal([...source.matchAll(/npm pack --json --silent/gu)].length, 2);
  assert.match(source, /npm_config_cache="\$cache_a" npm pack/u);
  assert.match(source, /npm_config_cache="\$cache_b" npm pack/u);
  assert.match(source, /sha256_a.+NFV_EXPECTED_SHA256/u);
  assert.match(source, /sha256_b.+NFV_EXPECTED_SHA256/u);
  assert.match(source, /cmp -- "\$archive_a" "\$archive_b"/u);
  assert.match(source, /printf 'archive=%s\\n' "\$archive_a"/u);
  assert.match(source, /npm publish "\$NFV_ARCHIVE"/u);
});

test('npm candidate staging is manual, immutable, reproducible, retained, and non-publishing', () => {
  const source = read('.github/workflows/stage-npm-release-candidate.yml');
  assert.match(source, /\non:\n {2}workflow_dispatch:\n/u);
  assert.doesNotMatch(
    source,
    /^\s{2}(?:push|pull_request|merge_group|release|schedule):/mu
  );
  assert.doesNotMatch(source, /id-token: write/u);
  assert.doesNotMatch(source, /npm publish|git tag|git push/u);
  assert.doesNotMatch(source, /verify-release-readiness\.mjs/u);
  assert.match(source, /ref: \$\{\{ inputs\.source_sha \}\}/u);
  assert.match(source, /\^\[a-f0-9\]\{40\}\$/u);
  assert.match(source, /stage:\$\{NFV_SOURCE_SHA\}:\$\{NFV_EXPECTED_SHA256\}/u);
  assert.match(source, /git rev-parse HEAD.+NFV_SOURCE_SHA/u);
  assert.match(source, /node --version.+\.nvmrc/u);
  assert.match(source, /npm --version.+11\.19\.1/u);
  assert.match(source, /corepack --version.+0\.36\.0/u);
  const setup = source.split('run: corepack yarn verify')[0];
  assert.match(setup, /runs-on: macos-latest/u);
  assert.match(
    setup,
    /uses: maxim-lobanov\/setup-xcode@[a-f0-9]{40}[^\n]*\n +with:\n +xcode-version: '26'/u
  );
  assert.match(setup, /command -v rg[\s\S]*?brew install ripgrep/u);
  assert.match(setup, /command -v gpg[\s\S]*?brew install gnupg/u);
  assert.match(source, /corepack yarn install --immutable/u);
  assert.match(source, /corepack yarn verify/u);
  assert.equal([...source.matchAll(/npm pack --json --silent/gu)].length, 2);
  assert.match(source, /npm_config_cache="\$cache_a" npm pack/u);
  assert.match(source, /npm_config_cache="\$cache_b" npm pack/u);
  assert.match(source, /sha256_a.+NFV_EXPECTED_SHA256/u);
  assert.match(source, /sha256_b.+NFV_EXPECTED_SHA256/u);
  assert.match(source, /cmp -- "\$archive_a" "\$archive_b"/u);
  assert.match(source, /SOURCE_DATE_EPOCH="\$source_date_epoch"/u);
  assert.match(source, /node scripts\/generate-sbom\.mjs/u);
  assert.match(source, /SBOM does not bind the approved tarball/u);
  assert.match(source, /publicationApproved: false/u);
  assert.match(source, /shasum -a 256 --check SHA256SUMS/u);
  assert.match(source, /node scripts\/verify-npm-staging-evidence\.mjs/u);
  assert.match(source, /--expected-source-sha "\$NFV_SOURCE_SHA"/u);
  assert.match(source, /uses: actions\/upload-artifact@[a-f0-9]{40}/u);
  assert.match(source, /if-no-files-found: error/u);
  assert.match(source, /retention-days: 30/u);
});

test('controlled engine builds remain manual and isolated to labeled runners', () => {
  const source = read('.github/workflows/libreoffice-android-runtime.yml');
  assert.match(source, /\non:\n {2}workflow_dispatch:\n/u);
  assert.doesNotMatch(
    source,
    /^\s{2}(?:push|pull_request|merge_group|release|schedule):/mu
  );
  assert.equal(
    [
      ...source.matchAll(
        /runs-on: \[self-hosted, linux, x64, libreoffice-android\]/gu
      ),
    ].length,
    2
  );
  assert.match(source, /abi: \[arm64-v8a, armeabi-v7a, x86_64, x86\]/u);
  assert.match(source, /test "\$ndk_revision" = "\$ANDROID_NDK_REVISION"/u);
  assert.doesNotMatch(
    source,
    /^ {6}(?:WORK_ROOT|MERGE_ROOT):\s+\$\{\{\s*runner\./mu,
    'runner context is unavailable in job-level env expressions'
  );
  assert.match(source, /WORK_NAME: nitro-lo-\$\{\{ github\.run_id \}\}/u);
  assert.match(
    source,
    /MERGE_NAME: nitro-lo-merge-\$\{\{ github\.run_id \}\}/u
  );
  assert.match(source, /"\$RUNNER_TEMP\/\$WORK_NAME\/source"/u);
  assert.match(source, /"\$RUNNER_TEMP\/\$MERGE_NAME"/u);
  assert.doesNotMatch(source, /test "\$ndk_revision" = 29\.0\.14206865/u);
});
