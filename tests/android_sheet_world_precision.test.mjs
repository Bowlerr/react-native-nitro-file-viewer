import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// This test compiles the production Android sources with the host JDK and
// runs them against the real org.json runtime, whose jar is not in the
// repository. Set NFV_ANDROID_WORLD_JSON_JAR to the path of an org.json jar to
// run it. Without that variable it is skipped, with the reason shown, so a
// fresh clone can run the unit tests. A missing JDK still fails it.
test('actual production sheet-world geometry, cell/search parser and draw readiness', (t) => {
  if (!process.env.NFV_ANDROID_WORLD_JSON_JAR) {
    t.skip('set NFV_ANDROID_WORLD_JSON_JAR to an org.json jar to run this');
    return;
  }
  assert.ok(process.env.JAVA_HOME);
  const source =
    process.env.NFV_ANDROID_WORLD_SOURCE ||
    fileURLToPath(
      new URL(
        '../android/src/main/java/com/margelo/nitro/nitrofileviewer/',
        import.meta.url
      )
    );
  const output = mkdtempSync(
    join(process.env.NFV_ANDROID_WORLD_EVIDENCE_DIR || tmpdir(), 'nfv-world-')
  );
  const json = process.env.NFV_ANDROID_WORLD_JSON_JAR;
  assert.ok(
    json && existsSync(json),
    'Use the existing pinned org.json host runtime; no mock parser.'
  );
  const sources = [
    join(source, 'LibreOfficeCanvasGeometry.java'),
    join(source, 'LibreOfficeViewportReadiness.java'),
  ];
  const parser = join(source, 'LibreOfficeDocumentParsers.java');
  if (existsSync(parser)) sources.push(parser);
  sources.push(
    fileURLToPath(
      new URL(
        '../android/src/test/java/com/margelo/nitro/nitrofileviewer/LibreOfficeWorldPrecisionHostTest.java',
        import.meta.url
      )
    )
  );
  const compiled = spawnSync(
    join(process.env.JAVA_HOME, 'bin/javac'),
    ['--release', '17', '-cp', json, '-d', output, ...sources],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 1048576 }
  );
  assert.ifError(compiled.error);
  assert.equal(compiled.status, 0, compiled.stderr || compiled.stdout);
  const result = spawnSync(
    join(process.env.JAVA_HOME, 'bin/java'),
    [
      '-Xmx128m',
      '-cp',
      output + ':' + json,
      'com.margelo.nitro.nitrofileviewer.LibreOfficeWorldPrecisionHostTest',
    ],
    { encoding: 'utf8', timeout: 10000, maxBuffer: 1048576 }
  );
  assert.ifError(result.error);
  console.log(result.stdout.trim());
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
