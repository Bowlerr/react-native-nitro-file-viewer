import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const PRIVATE_PROVIDER_FILES = Object.freeze([
  'scripts/private-native-inventory.mjs',
  'scripts/libreoffice/private_native_inventory.rb',
  'scripts/SOURCE_RESOURCE_BOUNDS.json',
  'android/private-native-inventory.gradle',
]);

export const REQUIRED_NATIVE_FILES = Object.freeze([
  "ios/libreoffice/engine-metadata.env",
  "ios/libreoffice/NitroFileViewerLibreOfficeRuntime.xcframework/Info.plist",
  "ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/Info.plist",
  "ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/program/bootstraprc",
  "ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/services.rdb",
  "ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/ICU.dat",
  "ios/libreoffice/NitroFileViewerLibreOfficeResources.bundle/share/registry/main.xcd",
  "android/pdfium-runtime.aar",
  "android/libreoffice/engine-metadata.env",
  "android/libreoffice/include/COKit/COKit.hxx",
  "android/libreoffice/include/COKit/COKitInit.h",
  "android/libreoffice/assets/program/bootstraprc",
  "android/libreoffice/assets/program/services.rdb",
  "android/libreoffice/assets/share/registry/main.xcd",
  "android/libreoffice/assets/nitro-file-viewer/engine-metadata.env",
  "android/libreoffice/assets/license.html",
  "android/libreoffice/assets/notice.txt"
]);

const shaPattern = /^[0-9a-f]{64}$/u;
const fail = message => { throw new Error('PRIVATE_NATIVE: ' + message); };
const safePath = value => typeof value === 'string' && value.length > 0 &&
  !value.startsWith('/') && !value.includes(String.fromCharCode(92)) &&
  !/[\x00-\x1f\x7f]/u.test(value) &&
  value.split('/').every(part => part !== '' && part !== '.' && part !== '..');

export function hashFile(filename) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(65536);
  const descriptor = fs.openSync(filename, 'r');
  try {
    for (let count; (count = fs.readSync(descriptor, buffer, 0, buffer.length, null)) !== 0;) {
      hash.update(buffer.subarray(0, count));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest('hex');
}

export class PrivateNativeInventory {
  constructor(packageRoot, metadata, platform = 'all') {
    // Resolving only the package root permits a normal package-manager root link.
    this.packageRoot = fs.realpathSync(packageRoot);
    this.nativeRoot = path.join(this.packageRoot, 'native');
    const rootStat = fs.lstatSync(this.nativeRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) fail('native root is not an ordinary directory');
    const manifestPath = path.join(this.nativeRoot, 'manifest.json');
    const manifestStat = fs.lstatSync(manifestPath);
    if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) fail('manifest is not an ordinary file');
    const manifestBytes = fs.readFileSync(manifestPath);
    const manifestSha = createHash('sha256').update(manifestBytes).digest('hex');
    if (metadata.nitroFileViewerNativeDistribution !== 'embedded-v1' ||
        typeof metadata.nitroFileViewerNativeManifestSha256 !== 'string' ||
        !shaPattern.test(metadata.nitroFileViewerNativeManifestSha256) ||
        manifestSha !== metadata.nitroFileViewerNativeManifestSha256) fail('manifest binding mismatch');
    const manifest = JSON.parse(manifestBytes);
    if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest) ||
        manifest.schemaVersion !== 1 || manifest.channel !== 'private-embedded' ||
        manifest.coreVersion !== metadata.version || manifest.state !== 'VERIFIED_NATIVE_PAYLOAD' ||
        !Array.isArray(manifest.requiredTargets) || manifest.requiredTargets.length === 0 ||
        !Array.isArray(manifest.functionalTargets) ||
        ![...manifest.requiredTargets, ...manifest.functionalTargets].every(item => typeof item === 'string' && item.length > 0) ||
        manifest.requiredTargets.some(item => !manifest.functionalTargets.includes(item)) ||
        !Array.isArray(manifest.files) || manifest.files.length === 0) fail('manifest header is invalid');

    const expected = new Map();
    for (const row of manifest.files) {
      if (row === null || typeof row !== 'object' || !safePath(row.path) ||
          row.path === 'manifest.json' || !Number.isSafeInteger(row.bytes) || row.bytes < 0 ||
          ![0o644, 0o755].includes(row.mode) || typeof row.sha256 !== 'string' ||
          !shaPattern.test(row.sha256) || !['text', 'binary'].includes(row.contentType)) fail('invalid file inventory row');
      if (expected.has(row.path)) fail('duplicate inventory path: ' + row.path);
      expected.set(row.path, row);
    }
    const actual = new Map();
    const directories = new Set(['']);
    const pending = [{absolute: this.nativeRoot, relative: ''}];
    while (pending.length) {
      const directory = pending.pop();
      for (const name of fs.readdirSync(directory.absolute).sort()) {
        const relative = directory.relative ? directory.relative + '/' + name : name;
        const absolute = path.join(directory.absolute, name);
        const stat = fs.lstatSync(absolute);
        if (stat.isSymbolicLink()) fail('internal symlink: ' + relative);
        if (stat.isDirectory()) {
          directories.add(relative);
          pending.push({absolute, relative});
        } else if (stat.isFile()) {
          if (relative !== 'manifest.json') actual.set(relative, {absolute, stat});
        } else fail('non-regular native entry: ' + relative);
      }
    }
    if (actual.size !== expected.size || [...actual.keys()].some(name => !expected.has(name)) ||
        [...expected.keys()].some(name => !actual.has(name))) fail('native inventory does not exactly cover the installed tree');
    const expectedDirectories = new Set(['']);
    for (const name of expected.keys()) {
      for (let parent = path.posix.dirname(name); parent !== '.'; parent = path.posix.dirname(parent)) expectedDirectories.add(parent);
    }
    if (directories.size !== expectedDirectories.size ||
        [...directories].some(name => !expectedDirectories.has(name))) fail('unlisted native directory');
    for (const name of REQUIRED_NATIVE_FILES) {
      if ((platform === 'all' || name.startsWith(platform + '/')) && !expected.has(name)) fail('missing consumed native file: ' + name);
    }
    for (const [name, row] of expected) {
      const file = actual.get(name);
      if (file.stat.size !== row.bytes || (file.stat.mode & 0o777) !== row.mode) fail('native size/mode mismatch: ' + name);
      if ((platform === 'all' || name.startsWith(platform + '/')) && hashFile(file.absolute) !== row.sha256) fail('native hash mismatch: ' + name);
    }
    const executableFiles = metadata.publishConfig?.executableFiles ?? [];
    if (!Array.isArray(executableFiles) || executableFiles.some(name => !safePath(name))) fail('invalid executable declarations');
    this.coreExecutableFiles = new Set(executableFiles);
    this.platform = platform;
    this.manifest = manifest;
    this.expectedPackageFiles = new Map([...expected].map(([name, row]) => ['native/' + name, row]));
    this.expectedPackageFiles.set('native/manifest.json', {bytes: manifestBytes.length, sha256: manifestSha, mode: manifestStat.mode & 0o777});
    this.nativeBytes = [...this.expectedPackageFiles.values()].reduce((sum, row) => sum + row.bytes, 0);
    if (!Number.isSafeInteger(this.nativeBytes)) fail('native byte sum is not a safe finite resource bound');
  }

  reportErrors(report) {
    const errors = [];
    if (!Array.isArray(report?.files)) return ['private package report has no file list'];
    if (!Number.isSafeInteger(report.entryCount) || report.entryCount !== report.files.length) errors.push('private entry count does not match file list');
    const seen = new Set();
    for (const file of report.files) {
      if (!safePath(file?.path) || !Number.isSafeInteger(file.size) || file.size < 0 ||
          ![0o644, 0o755].includes(file.mode) || typeof file.sha256 !== 'string' ||
          !shaPattern.test(file.sha256)) {
        errors.push('invalid private archive entry');
        continue;
      }
      if (seen.has(file.path)) errors.push('duplicate private archive path: ' + file.path);
      seen.add(file.path);
      if (!file.path.startsWith('native/') && file.mode !== (this.coreExecutableFiles.has(file.path) ? 0o755 : 0o644)) errors.push('core archive mode mismatch: ' + file.path);
      if (file.path.startsWith('native/')) {
        const expected = this.expectedPackageFiles.get(file.path);
        if (!expected) errors.push('unlisted native archive path: ' + file.path);
        else if (file.size !== expected.bytes || file.mode !== expected.mode || file.sha256 !== expected.sha256) errors.push('native archive body/size/mode mismatch: ' + file.path);
      }
    }
    for (const name of this.expectedPackageFiles.keys()) if (!seen.has(name)) errors.push('missing native archive path: ' + name);
    for (const name of PRIVATE_PROVIDER_FILES) if (!seen.has(name)) errors.push('missing private provider source: ' + name);
    const declaredBodyBytes = report.files.reduce((sum, file) => sum + file.size, 0);
    if (!Number.isSafeInteger(declaredBodyBytes) || report.unpackedSize !== declaredBodyBytes) errors.push('private unpacked bytes do not match file list');
    return errors;
  }

}

export function privatePackageResourceBounds(producerFiles) {
  let maximumBodyBytes = 0;
  let maximumTarBytes = 1024;
  for (const file of producerFiles) {
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0) fail('invalid producer byte count');
    maximumBodyBytes += file.bytes;
    maximumTarBytes += 512 + Math.ceil(file.bytes / 512) * 512;
  }
  if (!Number.isSafeInteger(maximumBodyBytes) || !Number.isSafeInteger(maximumTarBytes)) fail('producer bounds exceed the safe integer range');
  return {maximumBodyBytes, maximumTarBytes, entries: producerFiles.length,
    use: 'Supply these source-derived bounds to the existing admitted archive inspector; this function does not parse or buffer a tarball.'};
}
