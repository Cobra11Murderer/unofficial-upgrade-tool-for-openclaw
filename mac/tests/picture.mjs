// How many dark or strongly colored points a picture of the window has, apart from its edges: next to none means that
// the browser has drawn nothing. Reads ordinary PNG files (8 bits, RGB or RGBA, not interlaced).
import zlib from 'node:zlib';
export function ink(png) {
  let at = 8, width, height, size; const data = [];
  while (at < png.length) {
    const n = png.readUInt32BE(at), type = png.toString('latin1', at + 4, at + 8), body = png.subarray(at + 8, at + 8 + n);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); size = { 2: 3, 6: 4 }[body[9]]; if (body[8] !== 8 || !size || body[12]) throw new Error(`a kind of PNG this can't read (${body[8]}, ${body[9]}, ${body[12]})`); }
    if (type === 'IDAT') data.push(body);
    at += n + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(data)), line = width * size; let before = Buffer.alloc(line), count = 0;
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (line + 1)], now = Buffer.from(raw.subarray(y * (line + 1) + 1, (y + 1) * (line + 1)));
    for (let i = 0; i < line; i++) {
      const a = i >= size ? now[i - size] : 0, b = before[i], c = i >= size ? before[i - size] : 0, p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      now[i] = now[i] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][kind];
    }
    if (y > height * 0.08 && y < height * 0.9) for (let x = Math.ceil(width * 0.03); x < width * 0.93; x++) { const i = x * size; if (Math.min(now[i], now[i + 1], now[i + 2]) < 110) count++; }
    before = now;
  }
  return count;
}
