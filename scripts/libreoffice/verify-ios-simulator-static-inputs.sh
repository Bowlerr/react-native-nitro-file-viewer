#!/usr/bin/env bash
set -euo pipefail

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
build_dir=${1:-}
report=${2:-}
publish_current=${3:-}
if [[ $# -lt 2 || $# -gt 3 || ( $# == 3 && "$publish_current" != --publish-current ) ||
      -z "$build_dir" || -z "$report" || "$build_dir" != /* ||
      "$report" != /* || ! -d "$build_dir" || -L "$build_dir" ]]; then
  echo "usage: $0 /absolute/simulator-build /absolute/report.tsv [--publish-current]" >&2
  exit 64
fi
if [[ "$(CDPATH= cd -- "$build_dir" && pwd -P)" != "$build_dir" ]]; then
  echo "Simulator build directory must be canonical" >&2
  exit 64
fi
manifest="$build_dir/workdir/CustomTarget/ios/ios-all-static-libs.list"
if [[ ! -s "$manifest" || -L "$manifest" ]]; then
  echo "missing Simulator static-input manifest: $manifest" >&2
  exit 65
fi
report_parent=$(dirname -- "$report")

# Explicit production publication preserves the old fixed-slot report first.
# The actual verifier below remains create-only: failures cannot fall back to
# a stale report. This metadata-only seam can also finish a pending build
# without running cache admission, autogen, make, or epoch completion again.
report_lifecycle() {
  node --input-type=module - "$1" "$build_dir" "$report" "$report_run" "${2:-}" "${prepared_pin:-}" <<'NFV_REPORT_LIFECYCLE'
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
const [mode, build, report, run, verifiedReport, expectedPreparedPin] = process.argv.slice(2);
const need = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const identity = s => Object.fromEntries(['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'uid', 'mode', 'nlink'].map(k => [k, String(s[k])]));
const present = file => {
  try { return fs.lstatSync(file, { bigint: true }); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
};
function read(file, expected = null) {
  const before = present(file);
  need(before?.isFile() && !before.isSymbolicLink() && before.nlink === 1n &&
    before.uid === BigInt(process.getuid()) && before.size <= 67108864n &&
    fs.realpathSync(file) === file, 'unsafe report metadata file');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  let bytes;
  try {
    need(JSON.stringify(identity(before)) === JSON.stringify(identity(fs.fstatSync(fd, { bigint: true }))), 'report descriptor differs from path');
    bytes = Buffer.alloc(Number(before.size));
    for (let offset = 0; offset < bytes.length;) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      need(count > 0, 'report metadata shortened while reading');
      offset += count;
    }
    need(fs.readSync(fd, Buffer.alloc(1), 0, 1, bytes.length) === 0, 'report metadata grew while reading');
    need(JSON.stringify(identity(before)) === JSON.stringify(identity(fs.fstatSync(fd, { bigint: true }))), 'report descriptor changed while reading');
    need(JSON.stringify(identity(before)) === JSON.stringify(identity(present(file))), 'report metadata changed while reading');
  } finally { fs.closeSync(fd); }
  const result = { path: file, bytes: bytes.length, sha256: sha(bytes), identity: identity(before) };
  need(expected === null || JSON.stringify(result) === JSON.stringify(expected), 'prepared metadata pin differs');
  return { bytes, pin: result };
}
const pin = file => read(file).pin;
function write(file, value) {
  const bytes = Buffer.from(JSON.stringify(value, null, 2) + '\n');
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  return pin(file);
}
try {
  const parent = path.join(build, 'workdir/NitroFileViewer');
  need(report === path.join(parent, 'simulator-static-inputs.tsv') &&
    path.dirname(run) === parent && path.basename(run).startsWith('simulator-static-inputs-run.'), 'canonical report publication paths required');
  for (const dir of [build, parent, run]) {
    const s = fs.lstatSync(dir);
    need(s.isDirectory() && !s.isSymbolicLink() && s.uid === process.getuid() && fs.realpathSync(dir) === dir, 'unsafe report directory');
  }
  need((fs.statSync(run).mode & 0o777) === 0o700, 'private report run required');
  const manifest = path.join(build, 'workdir/CustomTarget/ios/ios-all-static-libs.list');
  const preparedPath = path.join(run, 'prepared.json');
  if (mode === 'prepare') {
    const inputManifestPin = pin(manifest);
    let previousReport = null;
    if (present(report)) {
      const before = pin(report), preserved = path.join(run, 'previous-report.tsv');
      need(!present(preserved), 'history destination must be absent');
      fs.renameSync(report, preserved);
      const after = pin(preserved);
      need(before.bytes === after.bytes && before.sha256 === after.sha256 &&
        Object.keys(before.identity).filter(k => k !== 'ctimeNs').every(k => before.identity[k] === after.identity[k]), 'historical report preservation differs');
      previousReport = { before, preserved: after, method: 'same-filesystem-recoverable-rename' };
    }
    need(!present(report), 'canonical report slot must be absent');
    console.log(JSON.stringify(write(preparedPath, { schemaVersion: 1, kind: 'NFV_SIMULATOR_STATIC_REPORT_PREPARED', atUtc: new Date().toISOString(), build, report, run, inputManifestPin, previousReport })));
  } else {
    need(mode === 'publish', 'unknown report lifecycle mode');
    const preparedRead = read(preparedPath, JSON.parse(expectedPreparedPin));
    const prepared = JSON.parse(preparedRead.bytes.toString('utf8'));
    need(prepared.kind === 'NFV_SIMULATOR_STATIC_REPORT_PREPARED' && prepared.build === build && prepared.report === report && prepared.run === run, 'report preparation differs');
    const currentManifest = pin(manifest);
    need(currentManifest.bytes === prepared.inputManifestPin.bytes && currentManifest.sha256 === prepared.inputManifestPin.sha256, 'input manifest changed during verification');
    need(path.dirname(path.dirname(verifiedReport)) === parent &&
      path.basename(path.dirname(verifiedReport)).startsWith('.simulator-inputs.') &&
      path.basename(verifiedReport) === 'report.tsv', 'verified temporary report required');
    const verified = pin(verifiedReport);
    // COPYFILE_EXCL rejects even a dangling symlink that appears after prepare.
    // Do not replace or remove another writer's late destination.
    fs.copyFileSync(verifiedReport, report, fs.constants.COPYFILE_EXCL);
    const publishedFd = fs.openSync(report, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW);
    try { fs.fsyncSync(publishedFd); } finally { fs.closeSync(publishedFd); }
    const currentReport = pin(report);
    need(currentReport.bytes === verified.bytes && currentReport.sha256 === verified.sha256 &&
      JSON.stringify(pin(verifiedReport)) === JSON.stringify(verified), 'published report differs');
    if (prepared.previousReport) {
      const old = pin(path.join(run, 'previous-report.tsv'));
      need(old.sha256 === prepared.previousReport.preserved.sha256 && old.bytes === prepared.previousReport.preserved.bytes && old.identity.ino === prepared.previousReport.preserved.identity.ino, 'preserved report changed');
      need(old.identity.ino !== currentReport.identity.ino, 'current report must be a fresh inode');
    }
    const binding = write(path.join(run, 'binding.json'), { schemaVersion: 1, kind: 'NFV_SIMULATOR_STATIC_REPORT_BOUND', atUtc: new Date().toISOString(), build, run, inputManifestPin: currentManifest, currentReport, previousReport: prepared.previousReport, createOnlyVerificationSucceeded: true, nativeArtifactAccepted: false });
    console.log('Bound fresh Simulator static-input report: ' + JSON.stringify({ currentReport, binding }));
  }
} catch (e) {
  console.error('Simulator report lifecycle refused: ' + e.message);
  process.exitCode = 73;
}
NFV_REPORT_LIFECYCLE
}

report_run=
prepared_pin=
if [[ "$publish_current" == --publish-current ]]; then
  if [[ "$report" != "$build_dir/workdir/NitroFileViewer/simulator-static-inputs.tsv" ||
        ! -d "$report_parent" || -L "$report_parent" ]]; then
    echo "canonical report publication requires the existing build metadata directory" >&2
    exit 73
  fi
  umask 077
  report_run=$(mktemp -d "$report_parent/simulator-static-inputs-run.XXXXXXXX")
  prepared_pin=$(report_lifecycle prepare)
fi
if [[ ! -d "$report_parent" || -L "$report_parent" || -e "$report" ]]; then
  echo "report parent must exist and report must be new: $report" >&2
  exit 73
fi

temporary_root=$(mktemp -d "$report_parent/.simulator-inputs.XXXXXX")
cleanup() {
  case "$temporary_root" in
    "$report_parent"/.simulator-inputs.*) rm -rf -- "$temporary_root" ;;
  esac
}
trap cleanup EXIT
temporary_report="$temporary_root/report.tsv"
printf 'input\tsha256\tarchitecture\tplatform\tmembers\n' > "$temporary_report"

input_count=0
member_count=0
while IFS= read -r input || [[ -n "$input" ]]; do
  [[ -z "$input" ]] && continue
  # NFV_SIMULATOR_INPUT_PATH_POLICY_BEGIN
  if [[ "$input" != "$build_dir"/* ||
        "$input/" == */./* || "$input/" == */../* ||
        ! -s "$input" || -L "$input" ]]; then
    echo "Simulator static input is outside the build or missing: $input" >&2
    exit 65
  fi
  # Fold separators only for comparison; retain the raw manifest/report token.
  comparison_input=$input
  while [[ "$comparison_input" == *//* ]]; do
    comparison_input=${comparison_input//\/\//\/}
  done
  input_parent=$(CDPATH= cd -- "$(dirname -- "$input")" && pwd -P)
  if [[ "$input_parent/$(basename -- "$input")" != "$comparison_input" ]]; then
    echo "Simulator static input is not a canonical build path: $input" >&2
    exit 65
  fi
  # NFV_SIMULATOR_INPUT_PATH_POLICY_END
  case "$input" in
    *.a) archive="$input" ;;
    *.o)
      archive="$temporary_root/object-$input_count.a"
      xcrun libtool -static -o "$archive" "$input"
      ;;
    *)
      echo "unsupported Simulator static input: $input" >&2
      exit 65
      ;;
  esac
  if ! platform_result=$("$script_dir/verify-ios-static-platform.sh" \
    "$archive" arm64 IOSSIMULATOR 15.0 27.2); then
    printf '%s\n' "$platform_result" >&2
    echo "Simulator input contains a wrong-platform or malformed member: $input" >&2
    exit 65
  fi
  members=$(sed -n 's/^members=\([0-9][0-9]*\) .*/\1/p' <<< "$platform_result")
  if [[ ! "$members" =~ ^[1-9][0-9]*$ ]]; then
    echo "Simulator input verifier returned no member count: $input" >&2
    exit 65
  fi
  input_sha256=$(shasum -a 256 "$input" | sed 's/[[:space:]].*$//')
  printf '%s\t%s\tarm64\tIOSSIMULATOR\t%s\n' \
    "$input" "$input_sha256" "$members" >> "$temporary_report"
  input_count=$((input_count + 1))
  member_count=$((member_count + members))
done < "$manifest"

if (( input_count == 0 || member_count < input_count )); then
  echo "Simulator static-input manifest is empty or inconsistent" >&2
  exit 65
fi
if [[ "$publish_current" == --publish-current ]]; then
  report_lifecycle publish "$temporary_report"
else
  mv "$temporary_report" "$report"
fi
echo "Verified $input_count Simulator static inputs and $member_count arm64 IOSSIMULATOR Mach-O members."
