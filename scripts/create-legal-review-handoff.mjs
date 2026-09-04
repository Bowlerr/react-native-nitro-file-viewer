#!/usr/bin/env node

import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from 'node:path';

const MAXIMUM_INPUT_BYTES = 32 * 1024 * 1024;
const MAXIMUM_RELEASE_ARTIFACT_BYTES = 1024 * 1024 * 1024;
const RELEASE_ARTIFACT_READ_BUFFER_BYTES = 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const REVIEW_QUESTIONS = [
  'MPL-2.0 modified-source and corresponding-source obligations',
  'LGPL static-linkage and relinking obligations for iOS',
  'Android shared-library, Prefab, source, and reverse-engineering notice obligations',
  'Fonts, dictionaries, hyphenation data, artwork, registries, and resource redistribution',
  'Component-specific notice and attribution completeness',
  'Durability and accessibility of corresponding-source and notice publication locations',
  'Factual and non-endorsing trademark use',
  'Pdfium binary provenance, third-party notices, source availability, and redistribution obligations',
];
const PDFIUM_COORDINATE =
  'io.github.chrisbowler:nitro-file-viewer-pdfium-runtime:1.0.0-rc.1';
const ANDROID_ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function canonicalTimestamp() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date().toISOString();
  if (!/^\d+$/u.test(epoch)) {
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  }
  return new Date(Number(epoch) * 1000).toISOString();
}

function requireString(value, description) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${description} must be a non-empty string`);
  }
  return value;
}

function requireStringArray(value, description) {
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== 'string' || item.trim() === '')
  ) {
    throw new Error(`${description} must be an array of non-empty strings`);
  }
  return [...new Set(value)].sort();
}

function requireSha256(value, description) {
  if (!SHA256_PATTERN.test(value || '')) {
    throw new Error(`${description} must be a lowercase SHA-256`);
  }
  return value;
}

function requireByteCount(value, description) {
  const parsed =
    typeof value === 'string' && /^\d+$/u.test(value) ? Number(value) : value;
  if (
    !Number.isSafeInteger(parsed) ||
    parsed <= 0 ||
    parsed > MAXIMUM_RELEASE_ARTIFACT_BYTES
  ) {
    throw new Error(
      `${description} must be a positive byte count no greater than ${MAXIMUM_RELEASE_ARTIFACT_BYTES}`
    );
  }
  return parsed;
}

function validateArtifactBinding(binding, description) {
  if (!isPlainObject(binding)) {
    throw new Error(`${description} binding must be an object`);
  }
  const path = requireString(binding.path, `${description} path`);
  const pathParts = path.split('/');
  if (
    isAbsolute(path) ||
    path.includes('\\') ||
    pathParts.some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error(`${description} path must be normalized and relative`);
  }
  if (binding.name !== basename(path)) {
    throw new Error(`${description} name must match its bound path`);
  }
  return {
    path,
    name: binding.name,
    bytes: requireByteCount(binding.bytes, `${description} size`),
    sha256: requireSha256(binding.sha256, `${description} SHA-256`),
  };
}

export function readExactReleaseArtifact({
  description,
  expectedBytes,
  expectedSha256,
  path,
  rootDirectory = process.cwd(),
}) {
  const label = requireString(description, 'artifact description');
  const expectedSize = requireByteCount(
    expectedBytes,
    `${label} expected size`
  );
  const expectedDigest = requireSha256(
    expectedSha256,
    `${label} expected SHA-256`
  );
  const requestedPath = requireString(path, `${label} path`);
  if (isAbsolute(requestedPath)) {
    throw new Error(`${label} path must be repository-relative`);
  }
  const root = realpathSync(resolve(rootDirectory));
  const absolute = resolve(root, requestedPath);
  const boundPath = relative(root, absolute);
  if (
    boundPath === '' ||
    boundPath === '..' ||
    boundPath.startsWith(`..${sep}`) ||
    isAbsolute(boundPath) ||
    requestedPath !== boundPath.split(sep).join('/')
  ) {
    throw new Error(`${label} path must be normalized within the repository`);
  }

  const pathParts = boundPath.split(sep);
  let ancestor = root;
  for (const part of pathParts.slice(0, -1)) {
    ancestor = resolve(ancestor, part);
    const ancestorMetadata = lstatSync(ancestor);
    if (!ancestorMetadata.isDirectory() || ancestorMetadata.isSymbolicLink()) {
      throw new Error(
        `${label} path contains a symlinked or non-directory ancestor`
      );
    }
  }
  if (realpathSync(absolute) !== absolute) {
    throw new Error(`${label} path must not resolve through a symlink`);
  }

  const pathMetadata = lstatSync(absolute);
  if (!pathMetadata.isFile() || pathMetadata.isSymbolicLink()) {
    throw new Error(`${requestedPath} must be a regular non-symlink file`);
  }
  if (pathMetadata.size !== expectedSize) {
    throw new Error(
      `${label} size mismatch: expected ${expectedSize}, got ${pathMetadata.size}`
    );
  }

  let descriptor;
  let digest;
  let totalBytes = 0;
  try {
    const noFollowFlag = Number.isInteger(constants.O_NOFOLLOW)
      ? constants.O_NOFOLLOW
      : 0;
    descriptor = openSync(absolute, constants.O_RDONLY + noFollowFlag);
    const before = fstatSync(descriptor);
    if (
      !before.isFile() ||
      before.dev !== pathMetadata.dev ||
      before.ino !== pathMetadata.ino ||
      before.size !== expectedSize
    ) {
      throw new Error(`${label} changed before it could be verified`);
    }
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(RELEASE_ARTIFACT_READ_BUFFER_BYTES);
    while (totalBytes < expectedSize) {
      const bytesRead = readSync(
        descriptor,
        buffer,
        0,
        Math.min(buffer.length, expectedSize - totalBytes),
        totalBytes
      );
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      totalBytes += bytesRead;
    }
    const after = fstatSync(descriptor);
    if (
      totalBytes !== expectedSize ||
      after.dev !== before.dev ||
      after.ino !== before.ino ||
      after.size !== before.size ||
      after.mtimeMs !== before.mtimeMs ||
      after.ctimeMs !== before.ctimeMs
    ) {
      throw new Error(`${label} changed while it was being verified`);
    }
    digest = hash.digest('hex');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }

  const finalPathMetadata = lstatSync(absolute);
  if (
    realpathSync(absolute) !== absolute ||
    !finalPathMetadata.isFile() ||
    finalPathMetadata.isSymbolicLink() ||
    finalPathMetadata.dev !== pathMetadata.dev ||
    finalPathMetadata.ino !== pathMetadata.ino ||
    finalPathMetadata.size !== pathMetadata.size ||
    finalPathMetadata.mtimeMs !== pathMetadata.mtimeMs ||
    finalPathMetadata.ctimeMs !== pathMetadata.ctimeMs
  ) {
    throw new Error(`${label} path changed while it was being verified`);
  }
  if (digest !== expectedDigest) {
    throw new Error(
      `${label} SHA-256 mismatch: expected ${expectedDigest}, got ${digest}`
    );
  }
  return {
    path: boundPath.split(sep).join('/'),
    name: basename(absolute),
    bytes: totalBytes,
    sha256: digest,
  };
}

function validateInventory(input) {
  const inventory = input.document;
  if (
    !isPlainObject(inventory) ||
    inventory.schemaVersion !== 1 ||
    inventory.legalApproval !== false ||
    inventory.licenseConclusionsAssignedByTool !== false ||
    !isPlainObject(inventory.summary) ||
    !Array.isArray(inventory.platforms) ||
    !Array.isArray(inventory.uniqueSources)
  ) {
    throw new Error(
      `${input.name} is not a non-approving legal-review inventory`
    );
  }
  if (
    inventory.summary.uniqueDistributedSourceCount !==
      inventory.uniqueSources.length ||
    inventory.summary.platformCount !== inventory.platforms.length
  ) {
    throw new Error(`${input.name} summary does not match its inventory`);
  }
  const platformNames = inventory.platforms.map((platform) => {
    if (!isPlainObject(platform)) {
      throw new Error(`${input.name} contains an invalid platform inventory`);
    }
    return requireString(platform.platform, 'inventory platform');
  });
  if (new Set(platformNames).size !== platformNames.length) {
    throw new Error(`${input.name} contains duplicate inventory platforms`);
  }
  const identities = new Set();
  const sources = inventory.uniqueSources.map((source) => {
    if (!isPlainObject(source)) {
      throw new Error(`${input.name} contains an invalid source component`);
    }
    const name = requireString(source.name, 'source name');
    const version = requireString(source.version, `${name} version`);
    const platforms = requireStringArray(source.platforms, `${name} platforms`);
    const sourceArchives = requireStringArray(
      source.sourceArchives,
      `${name} source archives`
    );
    const sourceVcsReferences = requireStringArray(
      source.sourceVcsReferences,
      `${name} source VCS references`
    );
    const sourceIdentityStatuses = requireStringArray(
      source.sourceIdentityStatuses,
      `${name} source identity statuses`
    );
    const declaredLicenseExpressions = requireStringArray(
      source.licenseExpressions,
      `${name} licence expressions`
    );
    const sourceSha256 =
      source.sourceSha256 === undefined
        ? null
        : requireSha256(source.sourceSha256, `${name} source SHA-256`);
    const identity = JSON.stringify([
      name,
      version,
      sourceSha256,
      sourceArchives,
      sourceVcsReferences,
    ]);
    if (identities.has(identity)) {
      throw new Error(
        `${input.name} contains duplicate source identity ${name}`
      );
    }
    identities.add(identity);
    return {
      reviewId: `source-${sha256(Buffer.from(identity)).slice(0, 24)}`,
      name,
      version,
      platforms,
      engineeringEvidence: {
        sourceSha256,
        sourceArchives,
        sourceVcsReferences,
        sourceIdentityStatuses,
        declaredLicenseExpressions,
        inventoryReviewStatus: requireString(
          source.reviewStatus,
          `${name} inventory review status`
        ),
      },
      qualifiedReview: {
        concludedLicenseExpression: null,
        redistributionPermitted: null,
        noticeRequirementsSatisfied: null,
        correspondingSourceRequired: null,
        relinkingRequired: null,
        reviewer: null,
        reviewedAt: null,
        rationale: null,
      },
    };
  });
  sources.sort((left, right) =>
    `${left.name}@${left.version}`.localeCompare(
      `${right.name}@${right.version}`
    )
  );
  const declaredLicenseCount = sources.filter(
    (source) => source.engineeringEvidence.declaredLicenseExpressions.length > 0
  ).length;
  const missingImmutableProvenanceCount = sources.filter((source) =>
    source.engineeringEvidence.sourceIdentityStatuses.includes(
      'name-version-only'
    )
  ).length;
  if (
    inventory.summary.uniqueSourcesWithDeclaredLicense !==
      declaredLicenseCount ||
    inventory.summary.uniqueSourcesMissingLicenseExpression !==
      sources.length - declaredLicenseCount ||
    inventory.summary.uniqueSourcesMissingImmutableProvenance !==
      missingImmutableProvenanceCount
  ) {
    throw new Error(`${input.name} legal summary does not match its sources`);
  }
  return { inventory, sources };
}

function validateNdkProvenance(input, sources) {
  const provenance = input.document;
  if (
    !isPlainObject(provenance) ||
    provenance.schemaVersion !== 1 ||
    provenance.releaseReady !== false ||
    !isPlainObject(provenance.ndk) ||
    !isPlainObject(provenance.verification) ||
    !Array.isArray(provenance.unresolved)
  ) {
    throw new Error(
      `${input.name} is not a held Android NDK provenance record`
    );
  }
  const ndkSource = sources.find((source) => source.name === 'android-ndk');
  if (!ndkSource || ndkSource.version !== provenance.ndk.revision) {
    throw new Error(
      'Android NDK provenance does not match the legal inventory'
    );
  }
  if (
    provenance.verification.dockerfileDefaultsMatchOfficialMetadata !== true ||
    (provenance.ndk.observedSha256 !== null &&
      !SHA256_PATTERN.test(provenance.ndk.observedSha256 || ''))
  ) {
    throw new Error('Android NDK provenance has invalid verification evidence');
  }
  const archiveCaptured = provenance.ndk.observedSha256 !== null;
  if (
    provenance.verification.archiveBytesObserved !== archiveCaptured ||
    provenance.verification.archiveSha256Observed !== archiveCaptured ||
    provenance.unresolved.some(
      (item) => typeof item !== 'string' || item.trim() === ''
    )
  ) {
    throw new Error('Android NDK provenance has inconsistent capture evidence');
  }
  return provenance;
}

function sortedSha256Map(value, description) {
  if (!isPlainObject(value)) {
    throw new Error(`${description} must be an object`);
  }
  const keys = Object.keys(value).sort();
  if (
    keys.length !== ANDROID_ABIS.length ||
    keys.some((key, index) => key !== [...ANDROID_ABIS].sort()[index])
  ) {
    throw new Error(`${description} must cover all four Android ABIs`);
  }
  return Object.fromEntries(
    keys.map((key) => [key, requireSha256(value[key], `${description} ${key}`)])
  );
}

function componentLicenseExpressions(component) {
  return [
    ...new Set(
      (Array.isArray(component.licenses) ? component.licenses : [])
        .map((entry) => {
          if (!isPlainObject(entry)) return null;
          if (
            typeof entry.expression === 'string' &&
            entry.expression.trim() !== ''
          ) {
            return entry.expression.trim();
          }
          if (isPlainObject(entry.license)) {
            const value = entry.license.id || entry.license.name;
            return typeof value === 'string' && value.trim() !== ''
              ? value.trim()
              : null;
          }
          return null;
        })
        .filter((entry) => entry !== null)
    ),
  ].sort();
}

function validatePdfiumEvidence({
  aarArtifact,
  provenanceInput,
  sbomArtifact,
  sbomInput,
}) {
  const provenance = provenanceInput.document;
  if (
    !isPlainObject(provenance) ||
    provenance.schemaVersion !== 1 ||
    provenance.coordinate !== PDFIUM_COORDINATE ||
    provenance.aarSha256 !== aarArtifact.sha256
  ) {
    throw new Error(
      `${provenanceInput.name} does not bind the exact Pdfium Android AAR`
    );
  }
  const pdfiumVersion = requireString(
    provenance.pdfiumVersion,
    'Pdfium version'
  );
  const sourceRepository = requireString(
    provenance.sourceRepository,
    'Pdfium source repository'
  );
  const sourceRevision = requireString(
    provenance.sourceRevision,
    'Pdfium source revision'
  );
  const binaryRepository = requireString(
    provenance.binaryRepository,
    'Pdfium binary repository'
  );
  const binaryReleaseTag = requireString(
    provenance.binaryReleaseTag,
    'Pdfium binary release tag'
  );
  const binaryRevision = requireString(
    provenance.binaryRevision,
    'Pdfium binary revision'
  );
  if (
    !/^[a-f0-9]{40,64}$/u.test(sourceRevision) ||
    !/^[a-f0-9]{40,64}$/u.test(binaryRevision)
  ) {
    throw new Error('Pdfium source and binary revisions must be immutable');
  }
  const upstreamArchives = sortedSha256Map(
    provenance.upstreamArchives,
    'Pdfium upstream archives'
  );
  const nativeLibraries = sortedSha256Map(
    provenance.nativeLibraries,
    'Pdfium native libraries'
  );

  const sbom = sbomInput.document;
  if (
    !isPlainObject(sbom) ||
    sbom.bomFormat !== 'CycloneDX' ||
    sbom.specVersion !== '1.6' ||
    !isPlainObject(sbom.metadata) ||
    !isPlainObject(sbom.metadata.component) ||
    sbom.metadata.component.name !== 'nitro-file-viewer-pdfium-runtime' ||
    !Array.isArray(sbom.components)
  ) {
    throw new Error(`${sbomInput.name} is not a Pdfium CycloneDX 1.6 SBOM`);
  }
  const rootHashes = Array.isArray(sbom.metadata.component.hashes)
    ? sbom.metadata.component.hashes
    : [];
  if (
    !rootHashes.some(
      (entry) =>
        isPlainObject(entry) &&
        entry.alg === 'SHA-256' &&
        entry.content === aarArtifact.sha256
    )
  ) {
    throw new Error(`${sbomInput.name} does not bind the Pdfium AAR SHA-256`);
  }
  const pdfiumComponent = sbom.components.find(
    (component) =>
      isPlainObject(component) &&
      component.name === 'pdfium' &&
      component.version === pdfiumVersion
  );
  if (!pdfiumComponent) {
    throw new Error(`${sbomInput.name} does not identify the Pdfium version`);
  }
  const sourceReferences = Array.isArray(pdfiumComponent.externalReferences)
    ? pdfiumComponent.externalReferences
    : [];
  if (
    !sourceReferences.some(
      (entry) =>
        isPlainObject(entry) &&
        entry.type === 'vcs' &&
        entry.url === `${sourceRepository}#${sourceRevision}`
    )
  ) {
    throw new Error(
      `${sbomInput.name} does not bind the Pdfium source revision`
    );
  }
  const componentHashes = new Set(
    sbom.components.flatMap((component) =>
      (Array.isArray(component.hashes) ? component.hashes : [])
        .filter(
          (entry) =>
            isPlainObject(entry) &&
            entry.alg === 'SHA-256' &&
            SHA256_PATTERN.test(entry.content || '')
        )
        .map((entry) => entry.content)
    )
  );
  if (
    Object.values(nativeLibraries).some(
      (digest) => !componentHashes.has(digest)
    )
  ) {
    throw new Error(`${sbomInput.name} omits a Pdfium native-library SHA-256`);
  }

  return {
    reviewId: 'runtime-pdfium-android',
    name: 'pdfium',
    version: pdfiumVersion,
    platforms: ANDROID_ABIS.map((abi) => `android-${abi}`).sort(),
    engineeringEvidence: {
      coordinate: provenance.coordinate,
      androidAar: aarArtifact,
      runtimeSbom: sbomArtifact,
      provenance: inputBinding(provenanceInput),
      sourceRepository,
      sourceRevision,
      binaryRepository,
      binaryReleaseTag,
      binaryRevision,
      upstreamArchives,
      nativeLibraries,
      declaredLicenseExpressions: componentLicenseExpressions(pdfiumComponent),
    },
    qualifiedReview: {
      concludedLicenseExpression: null,
      redistributionPermitted: null,
      noticeRequirementsSatisfied: null,
      correspondingSourceRequired: null,
      reviewer: null,
      reviewedAt: null,
      rationale: null,
    },
  };
}

function validateCorrespondingSourceLedger({
  buildSupportArtifact,
  ledgerInput,
  ledgerArtifact,
  sourceArtifact,
}) {
  if (
    ledgerInput.bytes.length !== ledgerArtifact.bytes ||
    sha256(ledgerInput.bytes) !== ledgerArtifact.sha256
  ) {
    throw new Error(
      'corresponding-source ledger input does not match its binding'
    );
  }
  const entries = new Map();
  for (const line of ledgerInput.bytes.toString('utf8').trimEnd().split('\n')) {
    const match = /^([a-f0-9]{64}) {2}([^\r\n]+)$/u.exec(line);
    if (!match || entries.has(match[2])) {
      throw new Error('corresponding-source ledger is malformed or duplicated');
    }
    entries.set(match[2], match[1]);
  }
  for (const artifact of [sourceArtifact, buildSupportArtifact]) {
    if (entries.get(artifact.name) !== artifact.sha256) {
      throw new Error(
        `corresponding-source ledger does not bind ${artifact.name}`
      );
    }
  }
}

function validateLegalReviewDocument(input) {
  const contents = input.bytes.toString('utf8');
  if (
    !contents.includes('release hold — legal sign-off has not been obtained') ||
    !/^\|\s*Decision\s*\|\s*\*\*Not approved\*\*\s*\|\s*$/mu.test(contents) ||
    !contents.includes('Do not fill this section speculatively.')
  ) {
    throw new Error(
      `${input.name} does not retain the required legal release hold`
    );
  }
}

function inputBinding(input) {
  return {
    name: input.name,
    bytes: input.bytes.length,
    sha256: sha256(input.bytes),
  };
}

export function createLegalReviewHandoff({
  androidAarArtifact,
  buildSupportArtifact,
  correspondingSourceArtifact,
  correspondingSourceLedgerArtifact,
  correspondingSourceLedgerInput,
  inventoryInput,
  iosArchiveArtifact,
  legalReviewInput,
  ndkProvenanceInput,
  pdfiumAarArtifact,
  pdfiumProvenanceInput,
  pdfiumSbomArtifact,
  pdfiumSbomInput,
  timestamp,
}) {
  const inventoryResult = validateInventory(inventoryInput);
  const ndkProvenance = validateNdkProvenance(
    ndkProvenanceInput,
    inventoryResult.sources
  );
  validateLegalReviewDocument(legalReviewInput);
  const artifactBindings = {
    androidAar: validateArtifactBinding(androidAarArtifact, 'Android AAR'),
    pdfiumAndroidAar: validateArtifactBinding(
      pdfiumAarArtifact,
      'Pdfium Android AAR'
    ),
    pdfiumRuntimeSbom: validateArtifactBinding(
      pdfiumSbomArtifact,
      'Pdfium runtime SBOM'
    ),
    iosArchive: validateArtifactBinding(iosArchiveArtifact, 'iOS archive'),
    correspondingSource: validateArtifactBinding(
      correspondingSourceArtifact,
      'corresponding source'
    ),
    correspondingSourceLedger: validateArtifactBinding(
      correspondingSourceLedgerArtifact,
      'corresponding-source ledger'
    ),
    correspondingSourceBuildSupport: validateArtifactBinding(
      buildSupportArtifact,
      'corresponding-source build support'
    ),
  };
  validateCorrespondingSourceLedger({
    buildSupportArtifact: artifactBindings.correspondingSourceBuildSupport,
    ledgerInput: correspondingSourceLedgerInput,
    ledgerArtifact: artifactBindings.correspondingSourceLedger,
    sourceArtifact: artifactBindings.correspondingSource,
  });
  const missingLicenseExpressionCount = inventoryResult.sources.filter(
    (source) =>
      source.engineeringEvidence.declaredLicenseExpressions.length === 0
  ).length;
  const pdfiumReview = validatePdfiumEvidence({
    aarArtifact: artifactBindings.pdfiumAndroidAar,
    provenanceInput: pdfiumProvenanceInput,
    sbomArtifact: artifactBindings.pdfiumRuntimeSbom,
    sbomInput: pdfiumSbomInput,
  });
  return {
    schemaVersion: 3,
    generatedAt: timestamp,
    status: 'release hold; qualified legal review required',
    legalApproval: false,
    publicationAuthorized: false,
    engineeringConclusionsAreLegalAdvice: false,
    evidenceBindings: {
      legalReviewInventory: inputBinding(inventoryInput),
      androidNdkProvenance: inputBinding(ndkProvenanceInput),
      pdfiumProvenance: inputBinding(pdfiumProvenanceInput),
      legalReviewDocument: inputBinding(legalReviewInput),
      releaseArtifacts: artifactBindings,
    },
    evidenceSummary: {
      platformCount: inventoryResult.inventory.summary.platformCount,
      componentReviewCount: inventoryResult.sources.length,
      completedComponentReviewCount: 0,
      pendingComponentReviewCount: inventoryResult.sources.length,
      componentsWithDeclaredLicenseExpression:
        inventoryResult.sources.length - missingLicenseExpressionCount,
      componentsMissingDeclaredLicenseExpression: missingLicenseExpressionCount,
      ndkArchiveSha256Captured:
        ndkProvenance.verification.archiveSha256Observed === true,
      additionalRuntimeReviewCount: 1,
      pendingAdditionalRuntimeReviewCount: 1,
    },
    requiredReviewerQuestions: REVIEW_QUESTIONS,
    gateReviews: [
      {
        id: 'LEGAL-01',
        subject: 'Complete licence and notice inventory',
        decision: null,
        rationale: null,
      },
      {
        id: 'LEGAL-02',
        subject: 'Corresponding-source and relinking obligations',
        decision: null,
        rationale: null,
      },
      {
        id: 'LEGAL-03',
        subject: 'Qualified documented legal review',
        decision: null,
        rationale: null,
      },
    ],
    componentReviews: inventoryResult.sources,
    additionalRuntimeReviews: [pdfiumReview],
    signOff: {
      reviewer: null,
      qualification: null,
      reviewedAt: null,
      approvedAndroidAarSha256: null,
      approvedPdfiumAndroidAarSha256: null,
      approvedIosArchiveSha256: null,
      approvedCorrespondingSourceSha256: null,
      approvedCorrespondingSourceLedgerSha256: null,
      approvedCorrespondingSourceBuildSupportSha256: null,
      requiredNoticeOrSourceWording: null,
      requiredRelinkingMechanismOrRationale: null,
      exceptionsOrConditions: null,
      decision: 'not-approved',
    },
  };
}

function usage() {
  return [
    'Usage:',
    '  node scripts/create-legal-review-handoff.mjs \\',
    '    --inventory <legal-review-inventory.json> \\',
    '    --ndk-provenance <android-ndk-provenance.json> \\',
    '    --legal-review <docs/LEGAL_REVIEW.md> \\',
    '    --android-aar <runtime.aar> \\',
    '    --android-aar-bytes <bytes> \\',
    '    --android-aar-sha256 <sha256> \\',
    '    --pdfium-aar <runtime.aar> \\',
    '    --pdfium-aar-bytes <bytes> \\',
    '    --pdfium-aar-sha256 <sha256> \\',
    '    --pdfium-sbom <runtime-sbom.cdx.json> \\',
    '    --pdfium-sbom-bytes <bytes> \\',
    '    --pdfium-sbom-sha256 <sha256> \\',
    '    --pdfium-provenance <runtime-provenance.json> \\',
    '    --ios-archive <runtime.zip> \\',
    '    --ios-archive-bytes <bytes> \\',
    '    --ios-archive-sha256 <sha256> \\',
    '    --corresponding-source <source.tar.gz> \\',
    '    --corresponding-source-bytes <bytes> \\',
    '    --corresponding-source-sha256 <sha256> \\',
    '    --corresponding-source-ledger <checksums.sha256> \\',
    '    --corresponding-source-ledger-bytes <bytes> \\',
    '    --corresponding-source-ledger-sha256 <sha256> \\',
    '    --build-support <build-support.zip> \\',
    '    --build-support-bytes <bytes> \\',
    '    --build-support-sha256 <sha256> \\',
    '    --output <legal-review-handoff.json>',
  ].join('\n');
}

function parseArguments(arguments_) {
  if (arguments_.length === 1 && arguments_[0] === '--help') {
    return { help: true };
  }
  const allowed = new Set([
    '--android-aar',
    '--android-aar-bytes',
    '--android-aar-sha256',
    '--build-support',
    '--build-support-bytes',
    '--build-support-sha256',
    '--corresponding-source',
    '--corresponding-source-bytes',
    '--corresponding-source-ledger',
    '--corresponding-source-ledger-bytes',
    '--corresponding-source-ledger-sha256',
    '--corresponding-source-sha256',
    '--inventory',
    '--ios-archive',
    '--ios-archive-bytes',
    '--ios-archive-sha256',
    '--legal-review',
    '--ndk-provenance',
    '--output',
    '--pdfium-aar',
    '--pdfium-aar-bytes',
    '--pdfium-aar-sha256',
    '--pdfium-provenance',
    '--pdfium-sbom',
    '--pdfium-sbom-bytes',
    '--pdfium-sbom-sha256',
  ]);
  if (arguments_.length !== allowed.size * 2) throw new Error(usage());
  const options = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    if (!allowed.has(name) || !value) throw new Error(usage());
    const key = name.slice(2).replaceAll('-', '_');
    if (Object.hasOwn(options, key))
      throw new Error(`duplicate option ${name}`);
    options[key] = value;
  }
  if (Object.keys(options).length !== allowed.size) throw new Error(usage());
  return options;
}

function readInput(path, parseJson) {
  const absolute = resolve(path);
  const metadata = lstatSync(absolute);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${path} must be a regular non-symlink file`);
  }
  if (metadata.size > MAXIMUM_INPUT_BYTES) {
    throw new Error(`${path} exceeds ${MAXIMUM_INPUT_BYTES} bytes`);
  }
  const bytes = readFileSync(absolute);
  return {
    bytes,
    document: parseJson ? JSON.parse(bytes.toString('utf8')) : undefined,
    name: basename(absolute),
  };
}

function run() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const handoff = createLegalReviewHandoff({
    androidAarArtifact: readExactReleaseArtifact({
      description: 'Android AAR',
      expectedBytes: options.android_aar_bytes,
      expectedSha256: options.android_aar_sha256,
      path: options.android_aar,
    }),
    buildSupportArtifact: readExactReleaseArtifact({
      description: 'corresponding-source build support',
      expectedBytes: options.build_support_bytes,
      expectedSha256: options.build_support_sha256,
      path: options.build_support,
    }),
    correspondingSourceArtifact: readExactReleaseArtifact({
      description: 'corresponding source',
      expectedBytes: options.corresponding_source_bytes,
      expectedSha256: options.corresponding_source_sha256,
      path: options.corresponding_source,
    }),
    correspondingSourceLedgerArtifact: readExactReleaseArtifact({
      description: 'corresponding-source ledger',
      expectedBytes: options.corresponding_source_ledger_bytes,
      expectedSha256: options.corresponding_source_ledger_sha256,
      path: options.corresponding_source_ledger,
    }),
    correspondingSourceLedgerInput: readInput(
      options.corresponding_source_ledger,
      false
    ),
    inventoryInput: readInput(options.inventory, true),
    iosArchiveArtifact: readExactReleaseArtifact({
      description: 'iOS archive',
      expectedBytes: options.ios_archive_bytes,
      expectedSha256: options.ios_archive_sha256,
      path: options.ios_archive,
    }),
    legalReviewInput: readInput(options.legal_review, false),
    ndkProvenanceInput: readInput(options.ndk_provenance, true),
    pdfiumAarArtifact: readExactReleaseArtifact({
      description: 'Pdfium Android AAR',
      expectedBytes: options.pdfium_aar_bytes,
      expectedSha256: options.pdfium_aar_sha256,
      path: options.pdfium_aar,
    }),
    pdfiumProvenanceInput: readInput(options.pdfium_provenance, true),
    pdfiumSbomArtifact: readExactReleaseArtifact({
      description: 'Pdfium runtime SBOM',
      expectedBytes: options.pdfium_sbom_bytes,
      expectedSha256: options.pdfium_sbom_sha256,
      path: options.pdfium_sbom,
    }),
    pdfiumSbomInput: readInput(options.pdfium_sbom, true),
    timestamp: canonicalTimestamp(),
  });
  const output = resolve(options.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(handoff, null, 2)}\n`, {
    flag: 'wx',
  });
  process.stdout.write(
    `Legal-review handoff written to ${output}\n` +
      `Pending component reviews: ${handoff.evidenceSummary.pendingComponentReviewCount}\n` +
      `Decision: ${handoff.signOff.decision}\n`
  );
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'create-legal-review-handoff.mjs'
) {
  try {
    run();
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`
    );
    process.exitCode = 1;
  }
}
