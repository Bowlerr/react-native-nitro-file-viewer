import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';

// Owns the raw PNG boundary. Expected pins are supplied by the fixed reviewed
// input inventory, not recalculated from mutable files into an allowlist.
export function decodePinnedOfficePng(bytes, expected) {
  assert.ok(Buffer.isBuffer(bytes), 'PNG bytes must be a Buffer');
  assert.equal(bytes.length, expected.bytes, 'PNG byte count mismatch');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256, 'PNG source pin mismatch');
  assert.ok(bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'PNG signature');
  assert.equal(bytes.toString('ascii', 12, 16), 'IHDR');
  assert.equal(bytes.readUInt32BE(8), 13);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const channels = bytes[25] === 2 ? 3 : bytes[25] === 6 ? 4 : 0;
  assert.equal(width, expected.width);
  assert.equal(height, expected.height);
  assert.equal(bytes[24], 8, 'Only reviewed eight-bit PNG inputs are supported');
  assert.ok(channels > 0, 'Only RGB/RGBA screenshots are supported');
  assert.equal(bytes[26], 0);
  assert.equal(bytes[27], 0);
  assert.equal(bytes[28], 0, 'Interlaced screenshots are not supported');
  const compressed = [];
  let endSeen = false;
  for (let offset = 8; offset < bytes.length;) {
    assert.ok(offset + 12 <= bytes.length, 'Truncated PNG chunk');
    const length = bytes.readUInt32BE(offset);
    assert.ok(offset + length + 12 <= bytes.length, 'PNG chunk length');
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (kind === 'IDAT') compressed.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
    if (kind === 'IEND') { endSeen = true; assert.equal(offset, bytes.length); break; }
  }
  assert.ok(endSeen && compressed.length > 0);
  const stride = width * channels;
  const inflated = inflateSync(Buffer.concat(compressed), { maxOutputLength: (stride + 1) * height });
  assert.equal(inflated.length, (stride + 1) * height);
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[y * (stride + 1)];
    assert.ok(filter <= 4, 'Unsupported PNG row filter');
    for (let x = 0; x < stride; x += 1) {
      const index = y * stride + x;
      const left = x >= channels ? raw[index - channels] : 0;
      const up = y > 0 ? raw[index - stride] : 0;
      const upperLeft = y > 0 && x >= channels ? raw[index - stride - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      if (filter === 2) predictor = up;
      if (filter === 3) predictor = Math.floor((left + up) / 2);
      if (filter === 4) {
        const p = left + up - upperLeft;
        const a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - upperLeft);
        predictor = a <= b && a <= c ? left : b <= c ? up : upperLeft;
      }
      raw[index] = (inflated[y * (stride + 1) + 1 + x] + predictor) & 255;
    }
  }
  const rgba = channels === 4 ? raw : Buffer.alloc(width * height * 4);
  if (channels === 3) {
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      rgba[pixel * 4] = raw[pixel * 3];
      rgba[pixel * 4 + 1] = raw[pixel * 3 + 1];
      rgba[pixel * 4 + 2] = raw[pixel * 3 + 2];
      rgba[pixel * 4 + 3] = 255;
    }
  }
  return { width, height, rgba, pngSha256: expected.sha256 };
}
