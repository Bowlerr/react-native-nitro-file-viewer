#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

const MAXIMUM_SBOM_BYTES = 32 * 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const IMMUTABLE_VCS_REFERENCE_PATTERN = /(?:#|@)[a-f0-9]{40,64}$/u;
const INCLUDED_DISTRIBUTION_STATUSES = new Set([
  'linked-code',
  'packaged-resource',
]);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function declaredCount(properties, name, inputName) {
  const value = properties.get(name);
  if (typeof value !== 'string' || !/^\d+$/u.test(value)) {
    throw new Error(`${inputName} does not declare a valid ${name}`);
  }
  return Number(value);
}

function propertyMap(component) {
  return new Map(
    (Array.isArray(component.properties) ? component.properties : [])
      .filter(
        (property) =>
          isPlainObject(property) &&
          typeof property.name === 'string' &&
          typeof property.value === 'string'
      )
      .map((property) => [property.name, property.value])
  );
}

function licenseExpressions(component) {
  const expressions = [];
  for (const entry of Array.isArray(component.licenses)
    ? component.licenses
    : []) {
    if (!isPlainObject(entry)) continue;
    if (
      typeof entry.expression === 'string' &&
      entry.expression.trim() !== ''
    ) {
      expressions.push(entry.expression.trim());
    } else if (isPlainObject(entry.license)) {
      const value = entry.license.id || entry.license.name;
      if (typeof value === 'string' && value.trim() !== '') {
        expressions.push(value.trim());
      }
    }
  }
  return [...new Set(expressions)].sort();
}

function componentSha256(component) {
  const hash = (Array.isArray(component.hashes) ? component.hashes : []).find(
    (entry) => isPlainObject(entry) && entry.alg === 'SHA-256'
  );
  return isPlainObject(hash) && SHA256_PATTERN.test(hash.content || '')
    ? hash.content
    : undefined;
}

function immutableVcsReferences(component) {
  return [
    ...new Set(
      (Array.isArray(component.externalReferences)
        ? component.externalReferences
        : []
      )
        .filter(
          (reference) =>
            isPlainObject(reference) &&
            reference.type === 'vcs' &&
            isNonEmptyString(reference.url) &&
            IMMUTABLE_VCS_REFERENCE_PATTERN.test(reference.url)
        )
        .map((reference) => reference.url)
    ),
  ].sort();
}

function canonicalTimestamp() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date().toISOString();
  if (!/^\d+$/u.test(epoch)) {
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  }
  return new Date(Number(epoch) * 1000).toISOString();
}

function isDistributedSource(component) {
  const properties = propertyMap(component);
  return (
    properties.get('nitro-file-viewer:link-status') === 'linked' ||
    INCLUDED_DISTRIBUTION_STATUSES.has(
      properties.get('nitro-file-viewer:distribution-status')
    )
  );
}

function analyzeSbom(input) {
  const sbom = input.document;
  if (
    !isPlainObject(sbom) ||
    sbom.bomFormat !== 'CycloneDX' ||
    sbom.specVersion !== '1.6' ||
    !isPlainObject(sbom.metadata) ||
    !isPlainObject(sbom.metadata.component) ||
    !Array.isArray(sbom.components) ||
    !Array.isArray(sbom.dependencies)
  ) {
    throw new Error(
      `${input.name} is not a complete CycloneDX 1.6 source-link SBOM`
    );
  }
  const rootProperties = propertyMap(sbom.metadata.component);
  const platform = rootProperties.get('nitro-file-viewer:platform');
  if (!isNonEmptyString(platform)) {
    throw new Error(`${input.name} does not declare a platform`);
  }
  if (
    rootProperties.get('nitro-file-viewer:unmapped-link-input-count') !== '0'
  ) {
    throw new Error(`${input.name} does not prove zero unmapped link inputs`);
  }

  const rootBomRef = sbom.metadata.component['bom-ref'];
  if (!isNonEmptyString(rootBomRef)) {
    throw new Error(`${input.name} metadata component has no bom-ref`);
  }

  const componentsByRef = new Map();
  for (const component of sbom.components) {
    if (!isPlainObject(component) || !isNonEmptyString(component['bom-ref'])) {
      throw new Error(`${input.name} contains a component without a bom-ref`);
    }
    if (componentsByRef.has(component['bom-ref'])) {
      throw new Error(
        `${input.name} contains duplicate bom-ref ${component['bom-ref']}`
      );
    }
    componentsByRef.set(component['bom-ref'], component);
  }
  if (componentsByRef.has(rootBomRef)) {
    throw new Error(`${input.name} repeats the root bom-ref as a component`);
  }

  const knownRefs = new Set([rootBomRef, ...componentsByRef.keys()]);
  const dependents = new Map();
  const dependencyRefs = new Set();
  for (const dependency of sbom.dependencies) {
    if (
      !isPlainObject(dependency) ||
      typeof dependency.ref !== 'string' ||
      !Array.isArray(dependency.dependsOn)
    ) {
      throw new Error(`${input.name} contains an invalid dependency entry`);
    }
    if (!knownRefs.has(dependency.ref)) {
      throw new Error(
        `${input.name} dependency references unknown component ${dependency.ref}`
      );
    }
    if (dependencyRefs.has(dependency.ref)) {
      throw new Error(
        `${input.name} contains duplicate dependency entry ${dependency.ref}`
      );
    }
    dependencyRefs.add(dependency.ref);
    const dependent =
      dependency.ref === rootBomRef
        ? sbom.metadata.component
        : componentsByRef.get(dependency.ref);
    const dependentName = isNonEmptyString(dependent.name)
      ? dependent.name
      : dependency.ref;
    for (const sourceRef of dependency.dependsOn) {
      if (!isNonEmptyString(sourceRef) || !knownRefs.has(sourceRef)) {
        throw new Error(
          `${input.name} dependency ${dependency.ref} references unknown component ${String(sourceRef)}`
        );
      }
      if (!dependents.has(sourceRef)) dependents.set(sourceRef, new Set());
      dependents.get(sourceRef).add(dependentName);
    }
  }

  const sources = sbom.components
    .filter(isDistributedSource)
    .map((component) => {
      const properties = propertyMap(component);
      const sourceArchive = properties.get('nitro-file-viewer:source-archive');
      const sourceSha256 = componentSha256(component);
      const sourceVcsReferences = immutableVcsReferences(component);
      if (!isNonEmptyString(component.name)) {
        throw new Error(
          `${input.name} distributed source ${component['bom-ref']} has no name`
        );
      }
      if (!isNonEmptyString(component.version)) {
        throw new Error(
          `${input.name} distributed source ${component['bom-ref']} has no version`
        );
      }
      if (isNonEmptyString(sourceArchive) && sourceSha256 === undefined) {
        throw new Error(
          `${input.name} distributed source ${component['bom-ref']} has no valid SHA-256`
        );
      }
      const licenses = licenseExpressions(component);
      const runtimeDependents = [
        ...(dependents.get(component['bom-ref']) || []),
      ].sort();
      if (runtimeDependents.length === 0) {
        throw new Error(
          `${input.name} distributed source ${component['bom-ref']} has no dependency-graph consumer`
        );
      }
      return {
        bomRef: component['bom-ref'],
        name: component.name,
        version: component.version,
        sourceArchive,
        sourceSha256,
        sourceVcsReferences,
        sourceIdentityStatus: isNonEmptyString(sourceArchive)
          ? 'archive-sha256'
          : sourceVcsReferences.length > 0
            ? 'immutable-vcs'
            : 'name-version-only',
        linkStatus: properties.get('nitro-file-viewer:link-status'),
        distributionStatus: properties.get(
          'nitro-file-viewer:distribution-status'
        ),
        licenseExpressions: licenses,
        reviewStatus:
          licenses.length === 0
            ? 'missing-license-expression'
            : 'declared-license-requires-review',
        dependentCount: runtimeDependents.length,
        runtimeDependents,
      };
    })
    .sort((left, right) => left.bomRef.localeCompare(right.bomRef));

  return {
    input: {
      name: input.name,
      bytes: input.bytes.length,
      sha256: sha256(input.bytes),
    },
    platform,
    rootBomRef,
    rootSha256: componentSha256(sbom.metadata.component),
    declaredLinkInputCount: declaredCount(
      rootProperties,
      'nitro-file-viewer:link-input-count',
      input.name
    ),
    declaredPackagedFontCount: declaredCount(
      rootProperties,
      'nitro-file-viewer:packaged-font-count',
      input.name
    ),
    declaredUnmappedLinkInputCount: 0,
    sourceComponentCount: sources.length,
    declaredLicenseCount: sources.filter(
      (source) => source.licenseExpressions.length > 0
    ).length,
    missingLicenseExpressionCount: sources.filter(
      (source) => source.licenseExpressions.length === 0
    ).length,
    missingImmutableProvenanceCount: sources.filter(
      (source) => source.sourceIdentityStatus === 'name-version-only'
    ).length,
    sources,
  };
}

export function createLicenseReviewInventory({ inputs, timestamp }) {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new Error('at least one source-link SBOM is required');
  }
  const platforms = inputs
    .map(analyzeSbom)
    .sort((left, right) => left.platform.localeCompare(right.platform));
  if (
    new Set(platforms.map((platform) => platform.platform)).size !==
    platforms.length
  ) {
    throw new Error('source-link SBOM platforms must be unique');
  }

  const crossPlatform = new Map();
  for (const platform of platforms) {
    for (const source of platform.sources) {
      const key = [
        source.name || '',
        source.version || '',
        source.sourceSha256 || source.bomRef,
      ].join('|');
      if (!crossPlatform.has(key)) {
        crossPlatform.set(key, {
          name: source.name,
          version: source.version,
          sourceSha256: source.sourceSha256,
          sourceArchives: new Set(),
          sourceVcsReferences: new Set(),
          sourceIdentityStatuses: new Set(),
          platforms: new Set(),
          licenseExpressions: new Set(),
          reviewStatus: source.reviewStatus,
        });
      }
      const entry = crossPlatform.get(key);
      if (source.sourceArchive) entry.sourceArchives.add(source.sourceArchive);
      for (const reference of source.sourceVcsReferences) {
        entry.sourceVcsReferences.add(reference);
      }
      entry.sourceIdentityStatuses.add(source.sourceIdentityStatus);
      entry.platforms.add(platform.platform);
      for (const license of source.licenseExpressions) {
        entry.licenseExpressions.add(license);
      }
      if (source.reviewStatus === 'missing-license-expression') {
        entry.reviewStatus = 'missing-license-expression';
      }
    }
  }
  const uniqueSources = [...crossPlatform.values()]
    .map((source) => ({
      name: source.name,
      version: source.version,
      sourceSha256: source.sourceSha256,
      sourceArchives: [...source.sourceArchives].sort(),
      sourceVcsReferences: [...source.sourceVcsReferences].sort(),
      sourceIdentityStatuses: [...source.sourceIdentityStatuses].sort(),
      platforms: [...source.platforms].sort(),
      licenseExpressions: [...source.licenseExpressions].sort(),
      reviewStatus: source.reviewStatus,
    }))
    .sort((left, right) =>
      `${left.name}@${left.version}`.localeCompare(
        `${right.name}@${right.version}`
      )
    );

  return {
    schemaVersion: 1,
    generatedAt: timestamp,
    status: 'engineering inventory; legal review required',
    legalApproval: false,
    licenseConclusionsAssignedByTool: false,
    summary: {
      platformCount: platforms.length,
      uniqueDistributedSourceCount: uniqueSources.length,
      uniqueSourcesWithDeclaredLicense: uniqueSources.filter(
        (source) => source.licenseExpressions.length > 0
      ).length,
      uniqueSourcesMissingLicenseExpression: uniqueSources.filter(
        (source) => source.licenseExpressions.length === 0
      ).length,
      uniqueSourcesMissingImmutableProvenance: uniqueSources.filter((source) =>
        source.sourceIdentityStatuses.includes('name-version-only')
      ).length,
    },
    platforms,
    uniqueSources,
  };
}

function usage() {
  return [
    'Usage:',
    '  node scripts/create-license-review-inventory.mjs \\',
    '    --sbom <source-link.cdx.json> [--sbom <source-link.cdx.json> ...] \\',
    '    --output <review-inventory.json>',
  ].join('\n');
}

function parseArguments(arguments_) {
  if (arguments_.length === 1 && arguments_[0] === '--help')
    return { help: true };
  const sboms = [];
  let output;
  for (let index = 0; index < arguments_.length; index += 2) {
    const name = arguments_[index];
    const value = arguments_[index + 1];
    if (!['--sbom', '--output'].includes(name) || !value)
      throw new Error(usage());
    if (name === '--sbom') sboms.push(value);
    else if (output !== undefined) throw new Error('duplicate option --output');
    else output = value;
  }
  if (sboms.length === 0 || output === undefined) throw new Error(usage());
  return { output, sboms };
}

function readInput(path) {
  const absolute = resolve(path);
  const metadata = lstatSync(absolute);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${path} must be a regular non-symlink file`);
  }
  if (metadata.size > MAXIMUM_SBOM_BYTES) {
    throw new Error(`${path} exceeds ${MAXIMUM_SBOM_BYTES} bytes`);
  }
  const bytes = readFileSync(absolute);
  return {
    bytes,
    document: JSON.parse(bytes.toString('utf8')),
    name: basename(path),
  };
}

function run() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const inventory = createLicenseReviewInventory({
    inputs: options.sboms.map(readInput),
    timestamp: canonicalTimestamp(),
  });
  const output = resolve(options.output);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(inventory, null, 2)}\n`, {
    flag: 'wx',
  });
  process.stdout.write(
    `Licence review inventory written to ${output}\n` +
      `Unique distributed sources: ${inventory.summary.uniqueDistributedSourceCount}\n` +
      `Missing licence expressions: ${inventory.summary.uniqueSourcesMissingLicenseExpression}\n`
  );
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'create-license-review-inventory.mjs'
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
