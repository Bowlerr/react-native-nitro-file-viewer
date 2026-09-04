import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const PROJECT = resolve(import.meta.dirname, '..');

function source(path) {
  return readFileSync(resolve(PROJECT, path), 'utf8');
}

function environment(path) {
  return Object.fromEntries(
    source(path)
      .split(/\r?\n/u)
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        assert.ok(separator > 0, `invalid environment line: ${line}`);
        const key = line.slice(0, separator);
        let value = line.slice(separator + 1);
        if (
          value.length >= 2 &&
          ((value.startsWith("'") && value.endsWith("'")) ||
            (value.startsWith('"') && value.endsWith('"')))
        ) {
          value = value.slice(1, -1);
        }
        return [key, value];
      })
  );
}

test('Android pins the API-24-compatible attested PDFium runtime', () => {
  const pin = environment('third_party/pdfium-android/revision.env');

  assert.equal(pin.ARTIFACT_GROUP, 'io.github.chrisbowler');
  assert.equal(pin.ARTIFACT_NAME, 'nitro-file-viewer-pdfium-runtime');
  assert.equal(pin.ARTIFACT_VERSION, '1.0.0-rc.1');
  assert.match(pin.ARTIFACT_SHA256, /^[a-f0-9]{64}$/u);
  assert.equal(pin.PDFIUM_VERSION, '154.0.8021.0');
  assert.equal(pin.SOURCE_BRANCH, 'chromium/8021');
  assert.equal(pin.SOURCE_REVISION, '784a524ddaa26d86c0f499625b97902095c26dfe');
  assert.equal(pin.BINARY_REVISION, '9dd99a8991bed3a2f37658a31bcd5b403800fd03');
  assert.equal(pin.MIN_ANDROID_API, '23');
  assert.equal(pin.LICENSE_EXPRESSION, 'MIT AND BSD-3-Clause AND Apache-2.0');
  for (const key of [
    'ARM_ARCHIVE_SHA256',
    'ARM64_ARCHIVE_SHA256',
    'X64_ARCHIVE_SHA256',
    'X86_ARCHIVE_SHA256',
    'ATTESTATION_SHA256',
  ]) {
    assert.match(pin[key], /^[a-f0-9]{64}$/u, `${key} must be immutable`);
  }
});

test('the Pdfium producer must reproduce the frozen AAR identity', () => {
  const producer = source('scripts/android/package-pdfium-runtime-aar.sh');

  assert.match(
    producer,
    /if \[\[ "\$aar_sha256" != "\$ARTIFACT_SHA256" \]\]; then/u
  );
  assert.match(
    producer,
    /Generated Pdfium AAR does not match the frozen artifact pin/u
  );
  assert.doesNotMatch(
    producer,
    /NFV_EXPECTED_PDFIUM_AAR_SHA256="\$aar_sha256"/u
  );
});

test('Gradle fails closed before staging the four-ABI PDFium runtime', () => {
  const gradle = source('android/build.gradle');

  assert.match(gradle, /transitive = false/u);
  assert.match(
    gradle,
    /supportedPdfiumAbis = \["arm64-v8a", "armeabi-v7a", "x86_64", "x86"\]/u
  );
  assert.match(gradle, /Pdfium runtime checksum mismatch/u);
  assert.match(gradle, /android:minSdkVersion="24"/u);
  assert.match(gradle, /manifest\.contains\("uses-permission"\)/u);
  assert.match(gradle, /default_min_sdk_version = 23/u);
  assert.match(gradle, /pdf_enable_v8 = false/u);
  assert.match(gradle, /pdf_enable_xfa = false/u);
  assert.match(gradle, /"LIBC_\$\{it\}\\u0000"/u);
  assert.match(gradle, /noticeCount < 18/u);
  assert.match(gradle, /include\("assets\/nitro-file-viewer\/pdfium\/\*\*"\)/u);
  assert.match(gradle, /details\.path = "jniLibs\//u);
  assert.doesNotMatch(gradle, /io\.legere|pdfiumandroid-core/u);
});

test('Gradle invalidates PDFium staging when the requested ABI set changes', () => {
  const gradle = source('android/build.gradle');

  assert.match(gradle, /abstract ListProperty<String> getRequestedAbis\(\)/u);
  assert.match(
    gradle,
    /@OutputDirectory\s+abstract DirectoryProperty getDestinationDirectory\(\)/u
  );
  assert.match(
    gradle,
    /requestedAbis\.set\(requestedPdfiumAbis\.toList\(\)\.sort\(\)\)/u
  );
  assert.match(
    gradle,
    /nativeIncludes = requestedAbis\.collect \{ abi -> "jni\/\$\{abi\}\/libpdfium\.so" \}/u
  );
  assert.match(gradle, /contents\.include\(nativeIncludes\)/u);
  assert.match(gradle, /getFileSystemOperations\(\)\.sync/u);
  assert.match(gradle, /unsupportedPdfiumAbis/u);
});

test('Gradle runtime verification tasks are configuration-cache compatible', () => {
  const gradle = source('android/build.gradle');
  const taskTypes = gradle.slice(0, gradle.indexOf('\nbuildscript {'));
  const verificationTypes = taskTypes.slice(
    taskTypes.indexOf('abstract class VerifyPinnedRuntimeAar'),
    taskTypes.indexOf('abstract class StagePdfiumRuntimeAar')
  );
  const runtimeWiring = gradle.slice(
    gradle.indexOf('\nafterEvaluate {'),
    gradle.indexOf('tasks.register("fuzzDebugFileFormatDetector"')
  );

  assert.doesNotMatch(
    gradle,
    /resolvedConfiguration|resolvedArtifacts|project\.sync/u
  );
  assert.doesNotMatch(
    taskTypes,
    /\bProject\b|\bConfiguration\b|\bproject\b|\brootProject\b|\bconfigurations\b|\bproviders\b|getProject\(/u
  );
  assert.doesNotMatch(taskTypes, /\bdoFirst\b|\bdoLast\b/u);
  assert.doesNotMatch(verificationTypes, /@Output/u);
  assert.match(
    verificationTypes,
    /must be reverified on every relevant build/u
  );

  assert.match(
    taskTypes,
    /abstract class VerifyLibreOfficeRuntimeAar extends VerifyPinnedRuntimeAar/u
  );
  assert.match(
    taskTypes,
    /abstract class VerifyPdfiumRuntimeAar extends VerifyPinnedRuntimeAar/u
  );
  assert.match(
    taskTypes,
    /abstract class StagePdfiumRuntimeAar extends DefaultTask/u
  );
  assert.match(
    taskTypes,
    /@InputFile\s+@PathSensitive\(PathSensitivity\.NONE\)\s+abstract RegularFileProperty getRuntimeAar\(\)/u
  );
  assert.match(taskTypes, /@TaskAction\s+void verifyArtifact\(\)/u);
  assert.match(taskTypes, /@TaskAction\s+void stageArtifact\(\)/u);
  assert.match(
    taskTypes,
    /protected abstract ArchiveOperations getArchiveOperations\(\)/u
  );
  assert.match(
    taskTypes,
    /protected abstract FileSystemOperations getFileSystemOperations\(\)/u
  );
  assert.match(taskTypes, /getArchiveOperations\(\)\.zipTree\(artifactFile\)/u);
  assert.match(taskTypes, /getFileSystemOperations\(\)\.sync/u);

  assert.match(
    gradle,
    /layout\.file\(runtimeArchive\.elements\.map \{ elements ->/u
  );
  assert.match(
    runtimeWiring,
    /"validatePdfiumRuntimeArtifact",\s*VerifyPdfiumRuntimeAar/u
  );
  assert.match(
    runtimeWiring,
    /"stagePdfiumRuntimeArtifact",\s*StagePdfiumRuntimeAar[\s\S]*?dependsOn\(validatePdfiumRuntime\)/u
  );
  assert.match(
    runtimeWiring,
    /tasks\.register\("verifyPdfiumRuntimeArtifact"\)[\s\S]*?dependsOn\(stagePdfiumRuntime\)/u
  );
  assert.match(
    runtimeWiring,
    /tasks\.named\("preBuild"\)\.configure \{ dependsOn\(verifyPdfiumRuntime\) \}/u
  );
  assert.match(
    runtimeWiring,
    /"verifyLibreOfficeRuntimeArtifact",\s*VerifyLibreOfficeRuntimeAar/u
  );
});

test('the consumer tarball keeps runtime metadata but excludes maintainers', () => {
  const packageManifest = JSON.parse(source('package.json'));
  const requiredAsset =
    'android/src/main/assets/nitro-file-viewer/licenses/' +
    'pdfium-runtime-1.0.0-rc.1-MIT-BSD-third-party-notices.txt';

  assert.ok(packageManifest.files.includes('third_party/pdfium-android'));
  assert.ok(
    packageManifest.files.includes(
      '!scripts/android/package-pdfium-runtime-aar.sh'
    )
  );
  assert.ok(
    packageManifest.files.includes(
      '!scripts/android/verify-pdfium-runtime-aar.sh'
    )
  );
  assert.ok(existsSync(resolve(PROJECT, requiredAsset)));
  assert.match(
    source('scripts/verify-package-boundary.mjs'),
    new RegExp(requiredAsset, 'u')
  );
  assert.equal(
    existsSync(
      resolve(
        PROJECT,
        'android/src/main/assets/nitro-file-viewer/licenses/' +
          'pdfiumandroid-core-2.0.3-Apache-2.0-BSD-3-Clause.txt'
      )
    ),
    false
  );
});
