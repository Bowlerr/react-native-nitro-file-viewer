import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const repo = fileURLToPath(new URL('..', import.meta.url));
assert.ok(process.argv[2] && process.argv[3] && /^[a-f0-9]{64}$/u.test(process.argv[4] ?? ''),
  'Usage: node android_link_activation_control.mjs fresh-evidence compiler-inputs.json pinned-inputs-sha256');
const evidence = resolve(process.argv[2]);
const notesControl = ['notes', 'notes-pending', 'notes-terminal'].includes(process.argv[5]);
mkdirSync(evidence, { recursive: false });
const hashes = [];
function read(path) {
  const bytes = readFileSync(join(repo, path));
  hashes.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  return bytes.toString('utf8');
}
function block(source, signature) {
  const start = source.indexOf(signature);
  assert.ok(start >= 0, signature);
  const open = source.indexOf('{', start);
  let depth = 1, end = open + 1;
  // These selected methods have no braces in quoted strings.
  while (depth && end < source.length) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0, signature);
  return source.slice(start, end).replace(/^\s*private /u, '  ');
}
function between(source, first, next) {
  const start = source.indexOf(first), end = source.indexOf(next, start);
  assert.ok(start >= 0 && end > start, first);
  return source.slice(start, end).replace(/^\s*override /u, '  ');
}
const prefix = 'android/src/main/java/com/margelo/nitro/nitrofileviewer/';
const native = read(prefix + 'LibreOfficeNative.kt');
const backend = read(prefix + 'LibreOfficeDocumentBackend.kt');
const worker = read(prefix + 'LibreOfficeWorkerService.kt');
const remote = read(prefix + 'RemoteLibreOfficeDocumentBackend.kt');
const protocol = read(prefix + 'LibreOfficeWorkerProtocol.kt');
const provider = notesControl ? read(prefix + 'LibreOfficeRendererProvider.kt') : '';
assert.match(worker, /LibreOfficeWorkerProtocol.ACTIVATE_LINK_ON_PART -> activateLinkOnPart\(request, callback, requestId\)/u);
const types = [
  block(native, 'internal enum class LibreOfficeDocumentKind'),
  block(native, 'internal data class LibreOfficeDocumentInfo'),
  between(native, 'internal data class LibreOfficeLinkActivation(', 'internal class LibreOfficeTile('),
].join('\n');
const document = [
  block(native.slice(native.indexOf('internal class LibreOfficeDocument(')), '  val info: LibreOfficeDocumentInfo'),
  ...['  fun setPart(', '  fun setPartMode(', ...(notesControl ? ['  fun setPartModeOnPart('] : []), '  fun activateLinkOnPart(',
    '  fun renderTile(', '  override fun close() = synchronized(this)', '  private fun requireOpen(): Long'].map(signature => {
    // close/requireOpen also occur on LibreOfficeTile; restrict to Document.
    const source = native.slice(native.indexOf('internal class LibreOfficeDocument('));
    return block(source, signature);
  }),
].join('\n');
const workerMethods = [
  block(worker, notesControl ? '  private fun setPartModeOnPart(' : '  private fun activateLinkOnPart('),
  block(worker, '  private fun session('),
  between(worker, '  private fun LibreOfficeDocumentInfo.toLongArray()', '  private fun sendBitmap(').replace('private fun', 'fun'),
  between(worker, '  private fun sendSuccess(', '  private fun successBundle(').replace('private fun', 'fun'),
  block(worker, '  private fun successBundle('),
].join('\n');
const remoteMethods = [
  between(remote, '  override val info: LibreOfficeDocumentInfo', '  override fun setPart('),
  block(remote, notesControl ? '  override fun setPartModeOnPart(' : '  override fun activateLinkOnPart(')
    .replace('override fun', 'fun'),
  block(remote, '  private fun decodeInfo('),
].join('\n');
const template = read(notesControl ? 'tests/fixtures/android_notes_binding.kt.in' : 'tests/fixtures/android_link_activation.kt.in');
const program = template.replace('/* PRODUCTION_TYPES */', types)
  .replace('/* PRODUCTION_PROTOCOL */', protocol.replace(/^package [^\n]+\n/u, ''))
  .replace('/* PRODUCTION_DOCUMENT_METHODS */', document)
  .replace('/* PRODUCTION_BACKEND_RELAY */', notesControl
    ? between(backend, '  override fun setPartModeOnPart(', '  override fun partName(')
    : between(backend, '  override fun activateLinkOnPart(', '  override fun clearSelection('))
  .replace('/* PRODUCTION_WORKER_METHODS */', workerMethods)
  .replace('/* PRODUCTION_REMOTE_METHODS */', remoteMethods)
  .replace('/* PRODUCTION_PROVIDER_METHODS */', notesControl ? [
    '  private fun setSpeakerNotesVisible(', '  private fun activateLinkAt(',
    '  private fun changePart(', '  private fun changePartOnWorker(',
    '  override fun enterPresentationMode(', '  private fun activatePresentationMode(',
    '  override fun exitPresentationMode(',
  ].map(signature => {
    const start = provider.indexOf(signature);
    const tail = provider.slice(start + signature.length);
    const following = tail.search(/\n  (?:private|override) fun /u);
    const end = start + signature.length + following;
    assert.ok(start >= 0 && end > start, signature);
    // Kotlin callback defaults contain {} before the function body.
    return provider.slice(start, end).replace('private fun', 'fun').replace('override fun', 'fun');
  }).join('\n') : '')
  .replace('/* CONTROL_MAIN */', process.argv[5] === 'notes-pending' ? 'pendingCases()'
    : process.argv[5] === 'notes-terminal' ? 'terminalCases()' : 'notesMain()');
const file = join(evidence, 'main.kt');
writeFileSync(file, program, { flag: 'wx' });
const inputsPath = resolve(process.argv[3]);
const inputsBytes = readFileSync(inputsPath);
const inputsSha = createHash('sha256').update(inputsBytes).digest('hex');
assert.equal(inputsSha, process.argv[4], 'Compiler manifest must match explicitly pinned input');
hashes.push({ path: inputsPath, bytes: inputsBytes.length, sha256: inputsSha });
const inputs = JSON.parse(inputsBytes).readOnlyInputs;
const jars = inputs.actual.map(row => row.path);
for (const expected of inputs.actual) {
  const { path } = expected;
  const bytes = readFileSync(path);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(bytes.length, expected.bytes, path);
  assert.equal(sha256, expected.sha256, path);
  hashes.push({ path, bytes: bytes.length, sha256 });
}
writeFileSync(join(evidence, 'BINDING.json'), JSON.stringify({
  hashes, generated: { path: file, bytes: Buffer.byteLength(program), sha256: createHash('sha256').update(program).digest('hex') },
  scope: 'Actual Kotlin Native-document transaction, in-process relay, worker handler and remote decode/cache bodies. Controlled platform transport/JNI doubles; no Binder/JNI/engine/app/device proof. Old locator grant is not reused.',
}, null, 2) + '\n', { flag: 'wx' });
const java = join(inputs.jdk, 'bin/java');
const classes = join(evidence, 'classes');
function execute(args, phase, timeout) {
  const startedAtUtc = new Date().toISOString();
  const result = spawnSync(java, args, { cwd: evidence, encoding: 'utf8', timeout, maxBuffer: 1048576 });
  const receipt = { phase, tool: java, args, startedAtUtc, endedAtUtc: new Date().toISOString(), status: result.status,
    signal: result.signal, error: result.error?.message ?? null, stdout: result.stdout, stderr: result.stderr };
  writeFileSync(join(evidence, phase + '.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(receipt));
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
}
const stdlib = jars.filter(path => /kotlin-stdlib|annotations/u.test(path));
execute(['-Xmx512m', '-cp', jars.join(':'), inputs.compilerMain, '-no-stdlib', '-no-reflect',
  '-jvm-target', '17', '-Xbackend-threads=1', '-classpath', stdlib.join(':'), file, '-d', classes], 'compile', 60000);
execute(['-Xmx256m', '-cp', [classes, ...stdlib].join(':'), 'MainKt'], 'run', 10000);
