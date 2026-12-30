// PNG (8-bit RGBA) and OpenEXR (32-bit float, uncompressed scanlines) writers. Both take the map as a stream of strips
// { row, rows, data }, RGBA float32, so a 4096 px map is never held whole.

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc32(bytes) { let c = ~0; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; }

function chunk(type, data) {
  const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)));
  return out;
}

const utf8 = (s) => new TextEncoder().encode(s);

/** texel(data, i, out) puts the texel at data[i..i+3] into out[0..3] as 0..1. notes: text stored in the file, as iTXt. */
export async function encodePNG(size, strips, texel, notes = {}) {
  const head = new Uint8Array(13), view = new DataView(head.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  head.set([8, 6, 0, 0, 0], 8);
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", head), ...Object.entries(notes).map(([k, v]) => chunk("iTXt", utf8(`${k}\0\0\0\0\0${v}`)))];
  const zip = new CompressionStream("deflate"), writer = zip.writable.getWriter(), width = size * 4;
  const packed = (async () => { for (const r = zip.readable.getReader(); ;) { const { done, value } = await r.read(); if (done) return; parts.push(chunk("IDAT", value)); } })();
  packed.catch(() => {});
  try {
    let above = new Uint8Array(width), line = new Uint8Array(width);
    const px = [0, 0, 0, 1];
    for await (const { rows, data } of strips) {
      const out = new Uint8Array(rows * (width + 1));
      for (let y = 0, o = 0; y < rows; y++) {
        out[o++] = 2;                        // filter "up"
        for (let x = 0; x < width; x += 4) {
          texel(data, y * width + x, px);
          for (let c = 0; c < 4; c++) { line[x + c] = Math.round(255 * Math.min(1, Math.max(0, px[c]))); out[o++] = line[x + c] - above[x + c]; }
        }
        [above, line] = [line, above];
      }
      await writer.write(out);
    }
    await writer.close();
    await packed;
  } catch (e) { writer.abort(e).catch(() => {}); throw e; }
  parts.push(chunk("IEND", new Uint8Array(0)));
  return new Blob(parts, { type: "image/png" });
}

/** channels: names in alphabetical order, as the format wants; texel(data, i, out) puts their values into out in that order.
    notes: text stored in the file as string attributes, whose names may have 31 characters. */
export async function encodeEXR(size, strips, channels, texel, notes = {}) {
  const bytes = [], u32 = (v) => bytes.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255), str = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); bytes.push(0); };
  const f32 = (v) => u32(new Uint32Array(Float32Array.of(v).buffer)[0]);
  const attr = (name, type, length, body) => { str(name); str(type); u32(length); body(); };
  const box = () => { u32(0); u32(0); u32(size - 1); u32(size - 1); };
  u32(20000630);
  u32(2);
  attr("channels", "chlist", channels.reduce((n, c) => n + c.length + 17, 1), () => { for (const c of channels) { str(c); u32(2); u32(0); u32(1); u32(1); } bytes.push(0); });
  attr("compression", "compression", 1, () => bytes.push(0));
  attr("dataWindow", "box2i", 16, box);
  attr("displayWindow", "box2i", 16, box);
  attr("lineOrder", "lineOrder", 1, () => bytes.push(0));
  attr("pixelAspectRatio", "float", 4, () => f32(1));
  attr("screenWindowCenter", "v2f", 8, () => { f32(0); f32(0); });
  attr("screenWindowWidth", "float", 4, () => f32(1));
  for (const [k, v] of Object.entries(notes)) { const text = utf8(v); attr(k, "string", text.length, () => { for (const b of text) bytes.push(b); }); }
  bytes.push(0);
  const line = size * 4 * channels.length, first = bytes.length + size * 8, table = new DataView(new ArrayBuffer(size * 8));
  for (let y = 0; y < size; y++) table.setBigUint64(y * 8, BigInt(first + y * (line + 8)), true);
  const parts = [Uint8Array.from(bytes), table.buffer], px = channels.map(() => 0);
  for await (const { row, rows, data } of strips) {
    const out = new DataView(new ArrayBuffer(rows * (line + 8)));
    for (let y = 0; y < rows; y++) {
      const at = y * (line + 8);
      out.setInt32(at, row + y, true);
      out.setInt32(at + 4, line, true);
      for (let x = 0; x < size; x++) {
        texel(data, (y * size + x) * 4, px);
        for (let c = 0; c < channels.length; c++) out.setFloat32(at + 8 + (c * size + x) * 4, px[c], true);
      }
    }
    parts.push(new Blob([out.buffer]));      // a Blob, so the browser may keep it out of memory
  }
  return new Blob(parts, { type: "image/x-exr" });
}

export const srgbToLinear = (c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

/** Passes strips through, refusing a map with a texel that is NaN or infinite. */
export async function* finite(strips, what) {
  for await (const s of strips) {
    for (let i = 0; i < s.data.length; i++) if (!Number.isFinite(s.data[i])) throw new Error(`the ${what} map is not finite at texel (${(i >> 2) % (s.data.length / 4 / s.rows)}, ${s.row + Math.floor((i >> 2) / (s.data.length / 4 / s.rows))}), so nothing was saved`);
    yield s;
  }
}
