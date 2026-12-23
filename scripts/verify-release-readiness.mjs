#!/usr/bin/env node

import { lstatSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, resolve } from 'node:path';

const MAXIMUM_READINESS_BYTES = 8 * 1024 * 1024;
const ALLOWED_STATES = new Set(['OPEN', 'PARTIAL', 'PASS']);

export const EXPECTED_RELEASE_GATES = Object.freeze([
  ['DIST-01', 'Distribution ADR'],
  ['DIST-02', 'Default Android install'],
  ['DIST-03', 'Four-ABI Android runtime'],
  ['DIST-04', 'Android AAR and staged Maven repository'],
  ['DIST-05', 'Default iOS install'],
  ['DIST-06', 'iOS XCFramework and resource archive'],
  ['DIST-07', 'npm package boundary'],
  ['DIST-08', 'Clean npm and Yarn consumers'],
  ['DIST-09', 'Offline cached native builds'],
  ['API-01', 'Public TypeScript API freeze'],
  ['COR-01', 'Android exact RC fixture matrix'],
  ['COR-02', 'iOS exact RC fixture matrix'],
  ['COR-03', 'DOC/DOCX cross-platform gate'],
  ['COR-04', 'Full encrypted-format matrix'],
  ['COR-05', 'Decrypted-inner structural limits'],
  ['COR-06', 'Source immutability'],
  ['SEC-01', 'Active content remains inert'],
  ['SEC-02', 'Zero runtime network traffic'],
  ['SEC-03', 'Android Office containment'],
  ['SEC-04', 'Password secrecy and cleanup'],
  ['SEC-05', 'Malformed/oversized/encrypted corpus'],
  ['SEC-06', 'Sixty-minute fuzz campaigns'],
  ['SEC-07', 'Runtime vulnerability gate'],
  ['LEGAL-01', 'Complete licence inventory'],
  ['LEGAL-02', 'Corresponding source and relinking obligations'],
  ['LEGAL-03', 'Documented legal review'],
  ['ACC-01', 'iOS physical accessibility matrix'],
  ['ACC-02', 'Android physical accessibility matrix'],
  ['ACC-03', 'Automated accessibility regressions'],
  ['PERF-01', 'Explicit budgets'],
  ['PERF-02', 'Android built-in performance'],
  ['PERF-03', 'iOS and Office performance'],
  ['LIFE-01', 'Fifty-cycle renderer-family lifecycle'],
  ['LIFE-02', 'Cancellation/concurrency/recovery'],
  ['COMP-01', 'React Native version matrix'],
  ['COMP-02', 'OS/device matrix'],
  ['CI-01', 'Core hosted CI'],
  ['CI-02', 'Controlled engine CI'],
  ['CI-03', 'Binary integrity automation'],
  ['RC-01', 'Exact `1.0.0-rc.1` artifacts'],
  ['RC-02', 'Size ceilings'],
  ['RC-03', 'Publication commands and release report'],
]);

function trackedSection(source, candidate) {
  const lines = source.split(/\r?\n/u);
  const version = candidate ? '1.0.1' : '1.0.0';
  const heading = '## Tracked ' + version + ' release gates';
  const start = lines.findIndex((line) => line.trim() === heading);
  if (
    start < 0 ||
    lines.filter((line) => line.trim() === heading).length !== 1
  ) {
    throw new Error(
      'readiness document requires exactly one ' + version + ' gate section'
    );
  }
  if (candidate) {
    const header = lines.slice(0, start);
    const { version: packageVersion } = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8')
    );
    if (packageVersion !== version)
      throw new Error('candidate package version mismatch');
    const pins = [
      ['npm', candidate.npmSha256],
      ['Office pins', 'libreoffice/runtime-artifacts.env'],
      ['Pdfium pins', 'pdfium-android/revision.env'],
    ];
    for (const [label, value] of pins) {
      const digest =
        label === 'npm'
          ? value
          : createHash('sha256')
              .update(
                readFileSync(
                  new URL('../third_party/' + value, import.meta.url)
                )
              )
              .digest('hex');
      const prefix = label + ' SHA-256 ';
      const matches = header.filter((line) => line.startsWith(prefix));
      if (
        !/^[a-f0-9]{64}$/u.test(digest) ||
        matches.length !== 1 ||
        matches[0] !== prefix + '`' + digest + '`'
      ) {
        throw new Error(label + ' digest is missing, ambiguous or incorrect');
      }
    }
  }
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^#{2,3}[\t ]+\S/u.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start + 1, end);
}

export function parseReleaseReadiness(source, candidate) {
  if (typeof source !== 'string' || source.trim() === '') {
    throw new Error('readiness source must be non-empty Markdown');
  }
  const expectedNames = new Map(EXPECTED_RELEASE_GATES);
  if (candidate) expectedNames.set('RC-01', 'Exact `1.0.1` artifacts');
  const gates = [];
  const seen = new Set();
  for (const line of trackedSection(source, candidate)) {
    if (!/^\|[\t ]*[A-Z]+-[0-9]{2}[\t ]*\|/u.test(line)) continue;
    const cells = line.split('|');
    const id = (cells[1] || '').trim();
    const name = (cells[2] || '').trim();
    const state = (cells[3] || '').trim();
    const evidence = (cells[4] || '').trim();
    if (!expectedNames.has(id)) {
      throw new Error(`readiness register contains unexpected gate ${id}`);
    }
    if (seen.has(id)) {
      throw new Error(`readiness register contains duplicate gate ${id}`);
    }
    seen.add(id);
    if (name !== expectedNames.get(id)) {
      throw new Error(
        `readiness gate ${id} name changed: expected ${expectedNames.get(id)}, found ${name}`
      );
    }
    if (!ALLOWED_STATES.has(state)) {
      throw new Error(`readiness gate ${id} has invalid state ${state}`);
    }
    if (evidence === '') {
      throw new Error(`readiness gate ${id} has no evidence or required proof`);
    }
    gates.push({ evidence, id, name, state });
  }
  const missing = EXPECTED_RELEASE_GATES.map((gate) => gate[0]).filter(
    (id) => !seen.has(id)
  );
  if (missing.length > 0) {
    throw new Error(
      `readiness register omits required gates: ${missing.join(', ')}`
    );
  }
  if (gates.length !== EXPECTED_RELEASE_GATES.length) {
    throw new Error('readiness register gate count is inconsistent');
  }
  return gates;
}

function approvedGates(source, candidate) {
  const gates = parseReleaseReadiness(source, candidate);
  const blockers = gates.filter((gate) => gate.state !== 'PASS');
  if (blockers.length > 0) {
    throw new Error(
      `release readiness has ${blockers.length} blocker(s): ${blockers
        .map((gate) => `${gate.id}=${gate.state}`)
        .join(', ')}`
    );
  }
  return gates;
}

export function verifyReleaseReadiness(source, candidate) {
  const gates = approvedGates(source, candidate);
  return {
    gateCount: gates.length,
    passCount: gates.length,
  };
}

// Only validated identities and a reference to the complete local record
// leave the workstation. Never copy arbitrary headers, notes or evidence.
function formatApproval(source, candidate, record) {
  if (!candidate) throw new Error('a candidate digest is required');
  const gates = approvedGates(source, candidate);
  const lines = source.split(/\r?\n/u);
  const header = lines.slice(
    0,
    lines.findIndex((line) => line.trim() === '## Tracked 1.0.1 release gates')
  );
  const commits = header.filter((line) => line.startsWith('Signed source '));
  if (
    commits.length !== 1 ||
    !/^Signed source [a-f0-9]{40}$/u.test(commits[0])
  ) {
    throw new Error('one signed source commit is required');
  }
  const pins = header.filter((line) =>
    /^(npm|Office pins|Pdfium pins) SHA-256 `[a-f0-9]{64}`$/u.test(line)
  );
  return [
    commits[0],
    ...pins,
    '## Tracked 1.0.1 release gates',
    ...gates.map(
      ({ id, name }) => `| ${id} | ${name} | PASS | sha256:${record}#${id} |`
    ),
    '',
  ].join('\n');
}

export function releaseApproval(source, candidate) {
  return formatApproval(
    source,
    candidate,
    createHash('sha256').update(source).digest('hex')
  );
}

export function verifyReleaseApproval(receipt, candidate) {
  const record = /\| sha256:([a-f0-9]{64})#/u.exec(receipt)?.[1];
  if (
    !record ||
    receipt.trimEnd() !== formatApproval(receipt, candidate, record).trimEnd()
  ) {
    throw new Error('a complete redacted approval is required');
  }
}

function usage() {
  return 'Usage: node scripts/verify-release-readiness.mjs --file <register> [--npm-sha256 <1.0.1 digest> [--emit-approval|--check-approval]]';
}

function run() {
  const arguments_ = process.argv.slice(2);
  if (arguments_.length === 1 && arguments_[0] === '--help') {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (
    arguments_[0] !== '--file' ||
    !(
      arguments_.length === 2 ||
      (arguments_[2] === '--npm-sha256' &&
        (arguments_.length === 4 ||
          (arguments_.length === 5 &&
            ['--emit-approval', '--check-approval'].includes(arguments_[4]))))
    )
  ) {
    throw new Error(usage());
  }
  const path = resolve(arguments_[1]);
  const metadata = lstatSync(path);
  if (!metadata.isFile() || metadata.isSymbolicLink()) {
    throw new Error(`${arguments_[1]} must be a regular non-symlink file`);
  }
  if (metadata.size > MAXIMUM_READINESS_BYTES) {
    throw new Error(
      `${arguments_[1]} exceeds ${MAXIMUM_READINESS_BYTES} bytes`
    );
  }
  const source = readFileSync(path, 'utf8');
  const candidate =
    arguments_.length >= 4 ? { npmSha256: arguments_[3] } : undefined;
  if (arguments_[4] === '--emit-approval') {
    process.stdout.write(releaseApproval(source, candidate));
    return;
  }
  if (arguments_[4] === '--check-approval') {
    verifyReleaseApproval(source, candidate);
    return;
  }
  const result = verifyReleaseReadiness(source, candidate);
  process.stdout.write(
    `Release readiness verified: ${result.passCount}/${result.gateCount} PASS.\n`
  );
}

if (
  process.argv[1] &&
  basename(process.argv[1]) === 'verify-release-readiness.mjs'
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
