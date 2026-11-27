#!/usr/bin/env node

// Build-only policy: do not fold this overlay into the shared Android/device
// security or iOS compatibility identities. Corresponding source carries it.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const directory = dirname(fileURLToPath(import.meta.url));
const manifestSha256 =
  'fa7f9afad872839e81be9d95c3ee093fb0f57093b82370ef809508c4ec5781fe';
const sourceRelativePath = 'engine/solenv/gbuild/platform/iOS.mk';
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function readRegular(path, limit) {
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    stat.size === 0 ||
    stat.size > limit ||
    realpathSync(path) !== path
  ) {
    throw new Error('policy input must be a bounded canonical regular file');
  }
  return readFileSync(path);
}

export function loadSimulatorPathMapPolicy() {
  const bytes = readRegular(
    join(directory, 'ios-simulator-build-path-map.json'),
    4096
  );
  if (sha256(bytes) !== manifestSha256) {
    throw new Error('Simulator path-map manifest checksum mismatch');
  }
  const manifest = JSON.parse(bytes);
  if (
    manifest.schemaVersion !== 1 ||
    manifest.policy !== 'builddir-macro-prefix-map-v1' ||
    manifest.platform !== 'ios-simulator-arm64' ||
    manifest.sourceRelativePath !== sourceRelativePath ||
    manifest.patchFile !== 'ios-simulator-build-path-map.patch'
  ) {
    throw new Error('invalid Simulator path-map policy identity');
  }
  const patch = readRegular(join(directory, manifest.patchFile), 16384);
  if (sha256(patch) !== manifest.patchSha256) {
    throw new Error('Simulator path-map patch checksum mismatch');
  }
  return { ...manifest, manifestSha256, patch };
}

export function simulatorPathMapMetadata(
  policy = loadSimulatorPathMapPolicy()
) {
  return {
    IOS_SIMULATOR_PATH_MAP_POLICY: policy.policy,
    IOS_SIMULATOR_PATH_MAP_MANIFEST_SHA256: policy.manifestSha256,
    IOS_SIMULATOR_PATH_MAP_PATCH_SHA256: policy.patchSha256,
    IOS_SIMULATOR_PATH_MAP_SOURCE_SHA256: policy.sourceAfterSha256,
  };
}

export function assertSimulatorPathMapMetadata(metadata) {
  for (const [key, value] of Object.entries(simulatorPathMapMetadata())) {
    if (metadata[key] !== value) {
      throw new Error(`Simulator path-map provenance mismatch: ${key}`);
    }
  }
}

export function enforceSimulatorPathMap(checkout, mode = '--verify-only') {
  if (
    !['--apply', '--verify-only'].includes(mode) ||
    !isAbsolute(checkout) ||
    realpathSync(checkout) !== checkout ||
    !lstatSync(checkout).isDirectory()
  ) {
    throw new Error(
      'Simulator path-map requires a canonical checkout and explicit mode'
    );
  }
  const policy = loadSimulatorPathMapPolicy();
  const path = join(checkout, sourceRelativePath);
  const actual = sha256(readRegular(path, 65536));
  if (actual === policy.sourceAfterSha256) return policy;
  if (actual !== policy.sourceBeforeSha256) {
    throw new Error(
      'Simulator path-map source differs from both pinned identities'
    );
  }
  if (mode === '--verify-only') {
    throw new Error('Simulator path-map overlay is not applied');
  }
  // Apply the already verified bytes, not a path which could be reread after
  // validation. Git's real index is never used or changed by this operation.
  const options = {
    input: policy.patch,
    stdio: ['pipe', 'pipe', 'pipe'],
    timeout: 10000,
  };
  execFileSync(
    'git',
    ['-C', checkout, 'ls-files', '--error-unmatch', '--', sourceRelativePath],
    { ...options, input: undefined }
  );
  execFileSync(
    'git',
    ['-C', checkout, 'apply', '--check', '--whitespace=error', '-'],
    options
  );
  execFileSync(
    'git',
    ['-C', checkout, 'apply', '--whitespace=error', '-'],
    options
  );
  if (sha256(readRegular(path, 65536)) !== policy.sourceAfterSha256) {
    throw new Error('applied Simulator path-map source checksum mismatch');
  }
  return policy;
}

function readMetadata(path) {
  const metadata = {};
  for (const line of readRegular(path, 65536)
    .toString('utf8')
    .split(/\r?\n/u)) {
    if (!line || line.startsWith('#')) continue;
    const separator = line.indexOf('=');
    const key = line.slice(0, separator);
    if (separator <= 0 || Object.hasOwn(metadata, key)) {
      throw new Error('invalid or duplicate build metadata entry');
    }
    metadata[key] = line.slice(separator + 1);
  }
  return metadata;
}

const cacheEpochKind = 'NFV_SIMULATOR_CACHE_POLICY_EPOCH';
const cacheEpochRelative =
  'workdir/NitroFileViewer/ios-simulator-cache-epoch.json';
const migrationActionSet =
  '3645502ac493aa371286d99ededf09678b4d7fe3ef7f8a3cc12e9cae4f3954f4';
const currentMigrationPlan = Object.freeze({
  bytes: 1991200,
  sha256: '0e37875e6dd26e463080cded4afb45e955341649f2af4dcea92084526ebbf1d9',
});

function cacheNeed(condition, message) {
  if (!condition) throw new Error('Simulator cache epoch: ' + message);
}

function sameCacheValue(actual, expected, message) {
  cacheNeed(isDeepStrictEqual(actual, expected), message);
}

function cacheDirectory(path) {
  cacheNeed(
    isAbsolute(path) && resolve(path) === path && realpathSync(path) === path,
    'canonical directory required'
  );
  const stat = lstatSync(path);
  cacheNeed(
    stat.isDirectory() && !stat.isSymbolicLink(),
    'real directory required'
  );
  return { path, device: String(stat.dev), inode: String(stat.ino) };
}

function cachePin(path, limit = 8 * 1024 * 1024) {
  const bytes = readRegular(path, limit);
  return { path, bytes: bytes.length, sha256: sha256(bytes) };
}

function readCachePin(pin, limit = 8 * 1024 * 1024) {
  cacheNeed(
    pin &&
      typeof pin.path === 'string' &&
      Number.isSafeInteger(pin.bytes) &&
      pin.bytes > 0 &&
      /^[0-9a-f]{64}$/.test(pin.sha256),
    'invalid receipt pin'
  );
  const bytes = readRegular(pin.path, limit);
  sameCacheValue(
    { path: pin.path, bytes: bytes.length, sha256: sha256(bytes) },
    pin,
    'receipt pin changed'
  );
  return JSON.parse(bytes);
}

function sourcePolicyIdentity(policy) {
  const revision = readMetadata(
    join(directory, '../../third_party/libreoffice/revision.env')
  );
  cacheNeed(
    /^[0-9a-f]{40}$/.test(revision.ENGINE_REVISION) &&
      /^[0-9a-f]{64}$/.test(revision.SECURITY_PATCH_SHA256) &&
      /^[0-9a-f]{64}$/.test(revision.IOS_COMPAT_PATCH_SHA256),
    'source policy pin missing'
  );
  return {
    ENGINE_REVISION: revision.ENGINE_REVISION,
    SECURITY_PATCH_SHA256: revision.SECURITY_PATCH_SHA256,
    IOS_COMPAT_PATCH_SHA256: revision.IOS_COMPAT_PATCH_SHA256,
    ...simulatorPathMapMetadata(policy),
  };
}

function cacheSourceMetadata(checkout, policy) {
  const metadata = readMetadata(
    join(directory, '../../third_party/libreoffice/revision.env')
  );
  cacheNeed(
    sha256(readRegular(join(checkout, sourceRelativePath), 65536)) ===
      policy.sourceAfterSha256,
    'source overlay is not current'
  );
  return {
    ...sourcePolicyIdentity(policy),
    CURL_VERSION: metadata.CURL_VERSION,
    PATCHED_LOADER_SHA256: sha256(
      readRegular(
        join(checkout, 'engine/desktop/source/lib/init.cxx'),
        8 * 1024 * 1024
      )
    ),
    PLATFORM: 'ios-simulator-arm64',
  };
}

function cacheConfiguration(build, expectedAutogenSha256) {
  const autogen = readRegular(join(build, 'autogen.input'), 4096);
  cacheNeed(
    sha256(autogen) === expectedAutogenSha256,
    'autogen lineage changed'
  );
  return {
    AUTOGEN_INPUT_SHA256: expectedAutogenSha256,
    CONFIG_HOST_SHA256: sha256(
      readRegular(join(build, 'config_host.mk'), 2 * 1024 * 1024)
    ),
  };
}

function cacheMetadata(build, checkout, policy) {
  const path = join(build, 'workdir/NitroFileViewer/security-build.env');
  const actual = readMetadata(path);
  const expected = cacheSourceMetadata(checkout, policy);
  for (const [key, value] of Object.entries(expected)) {
    cacheNeed(actual[key] === value, 'source attestation differs');
  }
  return { fields: expected, pin: cachePin(path, 65536) };
}

function cacheStaticReport(build) {
  return cachePin(
    join(build, 'workdir/NitroFileViewer/simulator-static-inputs.tsv'),
    64 * 1024 * 1024
  );
}

function writeCacheEpoch(build, record) {
  const workdir = join(build, 'workdir');
  const metadata = join(workdir, 'NitroFileViewer');
  for (const path of [workdir, metadata]) {
    if (!lstatSync(path, { throwIfNoEntry: false }))
      mkdirSync(path, { mode: 0o700 });
    cacheDirectory(path);
  }
  const path = join(build, cacheEpochRelative);
  const temporary = path + '.' + randomUUID() + '.tmp';
  const bytes = JSON.stringify(record, null, 2) + '\n';
  cacheNeed(Buffer.byteLength(bytes) <= 65536, 'epoch record exceeds bound');
  try {
    writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    if (lstatSync(temporary, { throwIfNoEntry: false })) unlinkSync(temporary);
  }
}

function readCacheEpoch(build) {
  const path = join(build, cacheEpochRelative);
  const bytes = readRegular(path, 65536);
  const value = JSON.parse(bytes);
  cacheNeed(
    value.schemaVersion === 1 && value.kind === cacheEpochKind,
    'unrecognized epoch record'
  );
  return { value, sha256: sha256(bytes) };
}

function assertCachePolicyIdentity(actual, expected) {
  cacheNeed(
    actual && typeof actual === 'object' && !Array.isArray(actual),
    'policy identity missing'
  );
  for (const [key, value] of Object.entries(expected)) {
    cacheNeed(actual[key] === value, 'policy identity differs');
  }
}

function migrationAdmission(
  pointer,
  context,
  registrationIntent,
  migrationPlanIdentity
) {
  const receipt = readCachePin(pointer.quarantineReceiptPin);
  cacheNeed(
    receipt.schemaVersion === 1 &&
      receipt.kind === 'NFV_SIMULATOR_COMPLETE_SET_QUARANTINE_RECEIPT' &&
      receipt.complete === true &&
      receipt.actionSetSha256 === migrationActionSet &&
      receipt.actionCount === 1150 &&
      receipt.completedCount === 1150,
    'current exact quarantine receipt required'
  );
  cacheNeed(
    receipt.sourceRoot === context.lineage.checkout.path &&
      receipt.buildRoot === context.lineage.build.path,
    'quarantine roots differ'
  );
  assertCachePolicyIdentity(receipt.policyIdentity, context.policyIdentity);
  cacheNeed(isAbsolute(receipt.quarantineRoot), 'quarantine root missing');
  sameCacheValue(
    { bytes: receipt.planPin?.bytes, sha256: receipt.planPin?.sha256 },
    migrationPlanIdentity,
    'only current repair plan is admitted'
  );
  // The authenticated private plan supplies its own roots; no workstation path
  // belongs in this corresponding-source build-support asset.
  const plan = readCachePin(receipt.planPin);
  cacheNeed(
    plan.sourceRoot === receipt.sourceRoot &&
      plan.buildRoot === receipt.buildRoot &&
      plan.quarantineRoot === receipt.quarantineRoot &&
      plan.actionSetSha256 === migrationActionSet &&
      Array.isArray(plan.actions) &&
      plan.actions.length === receipt.actionCount,
    'authenticated repair plan scope differs'
  );
  cacheNeed(
    typeof registrationIntent === 'string' &&
      receipt.registrationIntentPin?.path === registrationIntent,
    'current registration intent required'
  );
  sameCacheValue(
    cachePin(registrationIntent),
    receipt.registrationIntentPin,
    'registration intent changed'
  );
  return {
    kind: 'targeted-conservative-migration-retaining-unaffected-cache',
    quarantineReceiptPin: pointer.quarantineReceiptPin,
    planPin: receipt.planPin,
    actionSetSha256: migrationActionSet,
    quarantineRoot: receipt.quarantineRoot,
    actionCount: receipt.actionCount,
    allNativeObjectsRecompiled: false,
  };
}

export function beginSimulatorCacheEpoch(
  checkout,
  build,
  buildMode,
  autogenInput,
  {
    policy = loadSimulatorPathMapPolicy(),
    registrationIntent = process.env.NFV_NATIVE_REGISTRATION_INTENT,
    migrationPlanIdentity = currentMigrationPlan,
  } = {}
) {
  cacheNeed(
    ['fresh-v1', 'continue-guarded-v1'].includes(buildMode),
    'invalid build mode'
  );
  cacheNeed(
    typeof autogenInput === 'string' &&
      autogenInput.length > 0 &&
      autogenInput.length < 4096 &&
      !autogenInput.endsWith('\n'),
    'canonical autogen input required'
  );
  const lineage = {
    checkout: cacheDirectory(checkout),
    build: cacheDirectory(build),
  };
  const sourcePolicy = sourcePolicyIdentity(policy);
  const autogenSha256 = sha256(Buffer.from(autogenInput + '\n'));
  const empty = readdirSync(build).length === 0;
  let origin,
    configuration = null,
    provenance,
    previousEpochSha256 = null;
  if (empty) {
    cacheNeed(
      buildMode === 'fresh-v1',
      'continuation is not a fresh bootstrap'
    );
    origin = 'fresh';
    provenance = { kind: 'empty-fresh-bootstrap', emptyRootVerified: true };
  } else {
    const previous = readCacheEpoch(build);
    previousEpochSha256 = previous.sha256;
    configuration = cacheConfiguration(build, autogenSha256);
    const context = {
      lineage,
      policyIdentity: {
        ...sourcePolicy,
        ...configuration,
        PATCHED_LOADER_SHA256: cacheSourceMetadata(checkout, policy)
          .PATCHED_LOADER_SHA256,
      },
    };
    // The migration pointer is a one-time exception, not a source-field bypass.
    if (previous.value.state === 'migration-admission') {
      origin = 'migration';
      provenance = migrationAdmission(
        previous.value,
        context,
        registrationIntent,
        migrationPlanIdentity
      );
    } else {
      cacheNeed(
        previous.value.state === 'complete',
        'pending or unknown cache denied'
      );
      sameCacheValue(
        previous.value.lineage,
        lineage,
        'build/source lineage changed'
      );
      sameCacheValue(
        previous.value.sourcePolicy,
        sourcePolicy,
        'compiled policy changed'
      );
      sameCacheValue(
        previous.value.configuration,
        configuration,
        'configuration changed'
      );
      sameCacheValue(
        previous.value.sourceMetadata,
        cacheMetadata(build, checkout, policy),
        'completed output attestation changed'
      );
      sameCacheValue(
        previous.value.staticInputReportPin,
        cacheStaticReport(build),
        'completed static-input report changed'
      );
      origin = 'retained';
      provenance = previous.value.provenance;
    }
  }
  const pending = {
    schemaVersion: 1,
    kind: cacheEpochKind,
    state: 'pending',
    epochId: randomUUID(),
    origin,
    lineage,
    sourcePolicy,
    autogenSha256,
    configuration,
    provenance,
    previousEpochSha256,
    runtimeVerificationRequired: true,
    nativeAccepted: false,
  };
  writeCacheEpoch(build, pending);
  return pending;
}

export function completeSimulatorCacheEpoch(
  checkout,
  build,
  epochId,
  completionPin = null,
  { policy = loadSimulatorPathMapPolicy() } = {}
) {
  const pending = readCacheEpoch(build).value;
  cacheNeed(
    pending.state === 'pending' && pending.epochId === epochId,
    'current pending epoch required'
  );
  cacheNeed(
    ['fresh', 'retained', 'migration'].includes(pending.origin) &&
      pending.runtimeVerificationRequired === true &&
      pending.nativeAccepted === false,
    'invalid pending output scope'
  );
  sameCacheValue(
    pending.lineage,
    { checkout: cacheDirectory(checkout), build: cacheDirectory(build) },
    'build/source lineage changed'
  );
  sameCacheValue(
    pending.sourcePolicy,
    sourcePolicyIdentity(policy),
    'compiled policy changed'
  );
  const configuration = cacheConfiguration(build, pending.autogenSha256);
  if (pending.configuration) {
    sameCacheValue(
      configuration,
      pending.configuration,
      'configuration changed during build'
    );
  }
  const sourceMetadata = cacheMetadata(build, checkout, policy);
  const staticInputReportPin = cacheStaticReport(build);
  let provenance = pending.provenance;
  if (pending.origin === 'migration') {
    cacheNeed(
      completionPin !== null,
      'migration make0 is not completion proof'
    );
    const receipt = readCachePin(completionPin);
    cacheNeed(
      receipt.schemaVersion === 1 &&
        receipt.kind === 'NFV_SIMULATOR_COMPILER_POLICY_OUTPUTS_ACCEPTED' &&
        receipt.acceptedByCoordinator === true &&
        receipt.actualBuildExitCode === 0 &&
        receipt.epochId === epochId &&
        receipt.runtimeArchiveCount === 355 &&
        receipt.allNativeObjectsRecompiled === false &&
        receipt.provenance === provenance.kind,
      'accepted full-set repair proof required'
    );
    cacheNeed(
      receipt.sourceRoot === checkout && receipt.buildRoot === build,
      'completion roots differ'
    );
    assertCachePolicyIdentity(receipt.policyIdentity, {
      ...pending.sourcePolicy,
      ...configuration,
      PATCHED_LOADER_SHA256: sourceMetadata.fields.PATCHED_LOADER_SHA256,
    });
    sameCacheValue(receipt.planPin, provenance.planPin, 'repair plan changed');
    sameCacheValue(
      receipt.quarantineReceiptPin,
      provenance.quarantineReceiptPin,
      'quarantine proof changed'
    );
    for (const key of [
      'buildResultPin',
      'sourceAttestationPin',
      'staticInputReportPin',
      'runtimeSbomPin',
      'privacyProofPin',
    ]) {
      const pin = receipt[key];
      cacheNeed(
        pin &&
          isAbsolute(pin.path) &&
          Number.isSafeInteger(pin.bytes) &&
          pin.bytes > 0 &&
          /^[0-9a-f]{64}$/.test(pin.sha256),
        'completion proof pin missing'
      );
    }
    sameCacheValue(
      receipt.sourceAttestationPin,
      sourceMetadata.pin,
      'completion attestation differs'
    );
    sameCacheValue(
      receipt.staticInputReportPin,
      staticInputReportPin,
      'completion static-input report differs'
    );
    provenance = { ...provenance, completionPin };
  } else {
    cacheNeed(completionPin === null, 'unexpected migration receipt');
  }
  const complete = {
    ...pending,
    state: 'complete',
    configuration,
    sourceMetadata,
    staticInputReportPin,
    provenance,
    completedAt: new Date().toISOString(),
  };
  writeCacheEpoch(build, complete);
  return complete;
}

function main(args) {
  const [mode, target] = args;
  if (mode === '--begin-cache-epoch') {
    cacheNeed(
      args.length === 5,
      'begin requires checkout/build/mode/autogen input'
    );
    const pending = beginSimulatorCacheEpoch(target, args[2], args[3], args[4]);
    process.stdout.write(pending.origin + ':' + pending.epochId + '\n');
    return;
  }
  if (mode === '--complete-cache-epoch') {
    cacheNeed(
      args.length === 4 || args.length === 7,
      'complete requires checkout/build/epoch and optional receipt pin'
    );
    const pin =
      args.length === 7
        ? { path: args[4], bytes: Number(args[5]), sha256: args[6] }
        : null;
    completeSimulatorCacheEpoch(target, args[2], args[3], pin);
    console.log(
      'Completed Simulator cache policy epoch; native acceptance remains separate.'
    );
    return;
  }
  if (args.length === 1 && mode === '--patch') {
    process.stdout.write(loadSimulatorPathMapPolicy().patch);
    return;
  }
  if (args.length === 1 && mode === '--metadata') {
    process.stdout.write(
      Object.entries(simulatorPathMapMetadata())
        .map(([key, value]) => `${key}=${value}\n`)
        .join('')
    );
    return;
  }
  if (args.length !== 2)
    throw new Error(
      'usage: --apply|--verify-only <checkout>, --verify-metadata <file>, --metadata, or --patch'
    );
  if (mode === '--verify-metadata') {
    assertSimulatorPathMapMetadata(readMetadata(target));
    main(['--metadata']);
    return;
  }
  enforceSimulatorPathMap(target, mode);
  console.log('Verified pinned Simulator build-root macro map.');
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(
      error instanceof Error && !error.stdout && !error.stderr
        ? error.message
        : 'Simulator path-map source operation failed'
    );
    process.exitCode = 65;
  }
}
