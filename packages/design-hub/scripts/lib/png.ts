/// <reference types="node" />
// The colours of a picture Chrome wrote, for the tests that look at one: a
// PNG of 8-bit RGB or RGBA with no interlacing, which is all Chrome writes.
import { inflateSync } from 'node:zlib';

export type Pixels = { width: number; height: number; at: (x: number, y: number) => string };

/** What a row's filter added to a byte: left, above, and above left are the bytes it was made from. */
function added(filter: number, left: number, above: number, corner: number): number {
  if (filter === 1) return left;
  if (filter === 2) return above;
  if (filter === 3) return (left + above) >> 1;
  if (filter !== 4) return 0;
  const guess = left + above - corner;
  const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - above), Math.abs(guess - corner)];
  if (a <= b && a <= c) return left;
  return b <= c ? above : corner;
}

/** The picture's data, which Chrome cuts into several chunks. */
function dataOf(png: Buffer): Buffer {
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length; at += png.readUInt32BE(at) + 12)
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  return inflateSync(Buffer.concat(parts));
}

export function readPng(png: Buffer): Pixels {
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const size = { 2: 3, 6: 4 }[png[25]];
  if (png[24] !== 8 || !size || png[28] !== 0) throw new Error('Not a PNG Chrome writes.');
  const raw = dataOf(png);
  // A pixel of nothing before each row and a row of nothing before the first, which the filters read as 0.
  const row = size + width * size;
  const out = Buffer.alloc(row * (height + 1));
  let from = 0;
  for (let y = 1; y <= height; y++) {
    const filter = raw[from++];
    for (let here = y * row + size; here < (y + 1) * row; here++)
      out[here] = raw[from++] + added(filter, out[here - size], out[here - row], out[here - row - size]);
  }
  const start = (x: number, y: number) => (y + 1) * row + (x + 1) * size;
  return { width, height, at: (x, y) => `#${out.toString('hex', start(x, y), start(x, y) + 3)}` };
}
