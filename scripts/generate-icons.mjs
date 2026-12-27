import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outDir = path.resolve(__dirname, '../src-tauri/icons');

// Build CRC32 lookup table once for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function blendPixel(buf, idx, r, g, b, alpha) {
  if (alpha <= 0) return;
  const a = clamp(alpha, 0, 1);
  const inv = 1 - a;
  buf[idx] = Math.round(buf[idx] * inv + r * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + g * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + b * a);
  buf[idx + 3] = Math.round(Math.min(255, buf[idx + 3] + a * (255 - buf[idx + 3])));
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - halfW + radius;
  const qy = Math.abs(py - cy) - halfH + radius;
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - radius;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function renderEdgeFlowIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.4 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const idx = (y * size + x) * 4;

      // Deep dark-blue rounded tile background
      const tileDist = sdRoundedBox(u, v, 0.5, 0.5, 0.44, 0.44, 0.14);
      const tileMask = 1 - smoothstep(-aa, aa, tileDist);
      if (tileMask > 0.001) {
        const grad = clamp(0.65 * u + 0.75 * v - 0.15, 0, 1);
        const bgR = Math.round(24 + grad * 16);
        const bgG = Math.round(42 + grad * 52);
        const bgB = Math.round(86 + grad * 94);
        rgba[idx] = bgR;
        rgba[idx + 1] = bgG;
        rgba[idx + 2] = bgB;
        rgba[idx + 3] = Math.round(tileMask * 255);
      }

      // Subtle top rim highlight inside tile
      const rimDist = Math.abs(tileDist + 0.012);
      if (tileMask > 0.2 && rimDist < 0.015) {
        const rimAlpha = (1 - smoothstep(0, 0.015, rimDist)) * 0.22 * (1 - v * 0.6);
        blendPixel(rgba, idx, 140, 200, 255, rimAlpha);
      }

      // Crisp white document sheet
      const docDist = sdRoundedBox(u, v, 0.45, 0.5, 0.21, 0.27, 0.035);
      const docAlpha = 1 - smoothstep(-aa, aa, docDist);
      if (docAlpha > 0.001) {
        blendPixel(rgba, idx, 245, 248, 255, docAlpha);

        // Soft top-right corner fold tint
        if (u > 0.55 && v < 0.34 && docAlpha > 0.5) {
          blendPixel(rgba, idx, 200, 218, 245, 0.7);
        }
      }

      // Highlighter bar + text lines inside document
      const hiDist = sdRoundedBox(u, v, 0.43, 0.39, 0.13, 0.028, 0.012);
      const hiAlpha = 1 - smoothstep(-aa, aa, hiDist);
      if (hiAlpha > 0.001) {
        blendPixel(rgba, idx, 255, 214, 51, hiAlpha * 0.92);
      }

      const line1 = sdRoundedBox(u, v, 0.43, 0.48, 0.13, 0.013, 0.006);
      const line2 = sdRoundedBox(u, v, 0.40, 0.55, 0.10, 0.013, 0.006);
      const lineAlpha = Math.max(1 - smoothstep(-aa, aa, line1), 1 - smoothstep(-aa, aa, line2));
      if (lineAlpha > 0.001) {
        blendPixel(rgba, idx, 96, 122, 166, lineAlpha * 0.75);
      }

      // Blue flow ink curve + pen nib motif on lower-right
      const curve1 = distToSegment(u, v, 0.34, 0.66, 0.52, 0.62);
      const curve2 = distToSegment(u, v, 0.52, 0.62, 0.66, 0.56);
      const curveAlpha = 1 - smoothstep(0.012, 0.012 + aa * 1.4, Math.min(curve1, curve2));
      if (curveAlpha > 0.001) {
        blendPixel(rgba, idx, 56, 189, 248, curveAlpha);
      }

      const penBody = distToSegment(u, v, 0.63, 0.57, 0.78, 0.37);
      const penBodyAlpha = 1 - smoothstep(0.036, 0.036 + aa * 1.5, penBody);
      if (penBodyAlpha > 0.001) {
        blendPixel(rgba, idx, 14, 165, 233, penBodyAlpha);
      }

      const penHighlight = distToSegment(u, v, 0.64, 0.55, 0.76, 0.39);
      const penHiAlpha = 1 - smoothstep(0.012, 0.012 + aa * 1.4, penHighlight);
      if (penHiAlpha > 0.001) {
        blendPixel(rgba, idx, 186, 230, 253, penHiAlpha * 0.7);
      }

      const penTip = distToSegment(u, v, 0.57, 0.65, 0.63, 0.57);
      const penTipAlpha = 1 - smoothstep(0.016, 0.016 + aa * 1.5, penTip);
      if (penTipAlpha > 0.001) {
        blendPixel(rgba, idx, 255, 255, 255, penTipAlpha);
      }
    }
  }

  return encodePng(size, size, rgba);
}

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = icon
  header.writeUInt16LE(entries.length, 4);

  const dirEntries = [];
  let offset = 6 + entries.length * 16;

  for (const { size, png } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

function encodeIcns(entries) {
  // Apple ICNS container embedding PNG-encoded icon chunks (supported on macOS 10.7+)
  // ic07 = 128x128, ic08 = 256x256, ic09 = 512x512
  const chunks = [];
  let bodyLen = 0;
  for (const { type, png } of entries) {
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(8 + png.length, 4);
    chunks.push(header, png);
    bodyLen += 8 + png.length;
  }
  const fileHeader = Buffer.alloc(8);
  fileHeader.write('icns', 0, 4, 'ascii');
  fileHeader.writeUInt32BE(8 + bodyLen, 4);
  return Buffer.concat([fileHeader, ...chunks]);
}

fs.mkdirSync(outDir, { recursive: true });

const png16 = renderEdgeFlowIcon(16);
const png32 = renderEdgeFlowIcon(32);
const png48 = renderEdgeFlowIcon(48);
const png128 = renderEdgeFlowIcon(128);
const png256 = renderEdgeFlowIcon(256);
const png512 = renderEdgeFlowIcon(512);
const ico = encodeIco([
  { size: 16, png: png16 },
  { size: 32, png: png32 },
  { size: 48, png: png48 },
  { size: 256, png: png256 },
]);
const icns = encodeIcns([
  { type: 'ic07', png: png128 },
  { type: 'ic08', png: png256 },
  { type: 'ic09', png: png512 },
]);

fs.writeFileSync(path.join(outDir, '16x16.png'), png16);
fs.writeFileSync(path.join(outDir, '32x32.png'), png32);
fs.writeFileSync(path.join(outDir, '48x48.png'), png48);
fs.writeFileSync(path.join(outDir, '128x128.png'), png128);
fs.writeFileSync(path.join(outDir, '128x128@2x.png'), png256);
fs.writeFileSync(path.join(outDir, 'icon.png'), png512);
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(outDir, 'icon.icns'), icns);

console.log('Generated Tauri & extension icons in', outDir);
