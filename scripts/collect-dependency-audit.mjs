#!/usr/bin/env node

import { createHash } from 'node:crypto';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const scriptPath = fileURLToPath(import.meta.url);
const projectRoot = dirname(dirname(scriptPath));
const DEFAULT_OUTPUT_DIRECTORY = join(
  projectRoot,
  '.artifacts',
  'dependency-audit'
);
const DISPOSITIONS_PATH = join(
  projectRoot,
  'docs',
  'dependency-audit-dispositions.json'
);

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function timestampFromEnvironment() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date().toISOString();
  if (!/^\d+$/u.test(epoch)) {
    throw new Error('SOURCE_DATE_EPOCH must contain whole Unix seconds');
  }
  return new Date(Number(epoch) * 1_000).toISOString();
}

function stringArray(value, field, key) {
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`${key} has an invalid ${field}`);
  }
  return [...value].sort();
}

export function findingKey(finding) {
  const url = finding?.children?.URL;
  if (typeof url === 'string') {
    const match = url.match(/\/advisories\/(GHSA-[a-z0-9-]+)\/?$/iu);
    if (match) return `advisory:${match[1]}`;
  }

  const issueId = finding?.children?.ID;
  if (
    typeof finding?.value === 'string' &&
    typeof issueId === 'string' &&
    issueId.endsWith(' (deprecation)')
  ) {
    return `deprecation:${finding.value}`;
  }

  throw new Error(
    `audit finding for ${String(finding?.value)} has no stable advisory or deprecation identity`
  );
}

export function parseAuditOutput(stdout) {
  if (typeof stdout !== 'string') {
    throw new Error('audit output must be text');
  }

  const findings = [];
  for (const [index, rawLine] of stdout.split(/\r?\n/u).entries()) {
    const line = rawLine.trim();
    if (!line) continue;

    let finding;
    try {
      finding = JSON.parse(line);
    } catch {
      throw new Error(`audit output line ${index + 1} is not valid JSON`);
    }
    if (!finding || typeof finding !== 'object' || Array.isArray(finding)) {
      throw new Error(`audit output line ${index + 1} is not a finding object`);
    }

    const children = finding.children;
    if (!children || typeof children !== 'object' || Array.isArray(children)) {
      throw new Error(`audit output line ${index + 1} has no finding details`);
    }
    const key = findingKey(finding);
    if (findings.some((entry) => entry.key === key)) {
      throw new Error(`audit output contains duplicate finding ${key}`);
    }

    findings.push({
      key,
      package: String(finding.value),
      issueId: String(children.ID),
      issue: String(children.Issue),
      url: typeof children.URL === 'string' ? children.URL : null,
      severity: String(children.Severity).toLowerCase(),
      vulnerableVersions: String(children['Vulnerable Versions']),
      treeVersions: stringArray(children['Tree Versions'], 'Tree Versions', key),
      dependents: stringArray(children.Dependents, 'Dependents', key),
    });
  }

  return findings.sort((left, right) => left.key.localeCompare(right.key));
}

export function validateDispositions(findings, registry) {
  const errors = [];
  if (registry?.schemaVersion !== 1 || !registry.findings) {
    return ['disposition registry must use schemaVersion 1 and contain findings'];
  }

  const observed = new Map(findings.map((finding) => [finding.key, finding]));
  for (const finding of findings) {
    const disposition = registry.findings[finding.key];
    if (!disposition) {
      errors.push(`audit finding ${finding.key} has no reviewed disposition`);
      continue;
    }
    if (disposition.package !== finding.package) {
      errors.push(`${finding.key} package changed from ${disposition.package} to ${finding.package}`);
    }
    if (disposition.severity !== finding.severity) {
      errors.push(`${finding.key} severity changed from ${disposition.severity} to ${finding.severity}`);
    }
    const expectedVersions = [...(disposition.expectedTreeVersions ?? [])].sort();
    if (JSON.stringify(expectedVersions) !== JSON.stringify(finding.treeVersions)) {
      errors.push(
        `${finding.key} tree versions changed from ${expectedVersions.join(', ')} to ${finding.treeVersions.join(', ')}`
      );
    }
    for (const field of ['scope', 'disposition', 'rationale']) {
      if (typeof disposition[field] !== 'string' || !disposition[field].trim()) {
        errors.push(`${finding.key} has no reviewed ${field}`);
      }
    }
  }

  for (const key of Object.keys(registry.findings)) {
    if (!observed.has(key)) {
      errors.push(`reviewed disposition ${key} is stale because the audit did not report it`);
    }
  }
  return errors;
}

export function createAuditSummary({
  exitStatus,
  findings,
  lockfileSha256,
  rawOutputSha256,
  registry,
  timestamp,
}) {
  const severityCounts = {};
  for (const finding of findings) {
    severityCounts[finding.severity] = (severityCounts[finding.severity] ?? 0) + 1;
  }

  return {
    schemaVersion: 1,
    generatedAt: timestamp,
    command: 'yarn npm audit --all --recursive --json',
    exitStatus,
    lockfileSha256,
    rawOutputSha256,
    dispositionRegistry: {
      path: 'docs/dependency-audit-dispositions.json',
      reviewedAt: registry.reviewedAt,
    },
    findingCount: findings.length,
    severityCounts,
    findings: findings.map((finding) => ({
      ...finding,
      reviewedDisposition: registry.findings[finding.key],
    })),
  };
}

function parseOutputDirectory(arguments_) {
  if (arguments_.length === 0) return DEFAULT_OUTPUT_DIRECTORY;
  if (
    arguments_.length === 2 &&
    arguments_[0] === '--output-dir' &&
    arguments_[1]
  ) {
    return resolve(arguments_[1]);
  }
  throw new Error(
    'usage: node scripts/collect-dependency-audit.mjs [--output-dir <path>]'
  );
}

function collect() {
  const outputDirectory = parseOutputDirectory(process.argv.slice(2));
  const rawOutputPath = join(outputDirectory, 'yarn-npm-audit.ndjson');
  const rawErrorPath = join(outputDirectory, 'yarn-npm-audit.stderr.txt');
  const summaryPath = join(outputDirectory, 'dependency-audit-summary.json');
  const yarnCommand = process.platform === 'win32' ? 'yarn.cmd' : 'yarn';
  const result = spawnSync(
    yarnCommand,
    ['npm', 'audit', '--all', '--recursive', '--json'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        CI: '1',
      },
    }
  );
  if (result.error) throw result.error;

  mkdirSync(outputDirectory, { recursive: true });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  writeFileSync(rawOutputPath, stdout);
  writeFileSync(rawErrorPath, stderr);

  if (result.signal || (result.status !== 0 && result.status !== 1)) {
    throw new Error(
      `yarn npm audit failed with ${result.signal ?? `status ${String(result.status)}`}; raw output was archived in ${outputDirectory}`
    );
  }

  const findings = parseAuditOutput(stdout);
  if ((result.status === 0) !== (findings.length === 0)) {
    throw new Error(
      `audit exit status ${String(result.status)} disagrees with ${findings.length} parsed findings`
    );
  }
  const registry = JSON.parse(readFileSync(DISPOSITIONS_PATH, 'utf8'));
  const dispositionErrors = validateDispositions(findings, registry);
  if (dispositionErrors.length > 0) {
    throw new Error(
      `dependency audit disposition check failed:\n- ${dispositionErrors.join('\n- ')}`
    );
  }

  const lockfile = readFileSync(join(projectRoot, 'yarn.lock'));
  const summary = createAuditSummary({
    exitStatus: result.status,
    findings,
    lockfileSha256: sha256(lockfile),
    rawOutputSha256: sha256(stdout),
    registry,
    timestamp: timestampFromEnvironment(),
  });
  writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(
    `Archived ${findings.length} reviewed dependency findings in ${outputDirectory}.\n`
  );
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : '';
if (invokedPath === scriptPath) {
  try {
    collect();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
