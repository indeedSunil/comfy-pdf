import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const outDir = path.resolve(__dirname, '../src-tauri/icons');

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

// Use the smiling page as the single source for every ComfyPDF icon.
const mark = fs.readFileSync(path.resolve(__dirname, '../src/mark.svg'), 'utf8');
const paths = mark.match(/<path\b[^>]*\/>/g);
if (!paths?.length) throw new Error('Expected SVG paths in src/mark.svg');
const source = path.resolve(__dirname, '../src/favicon.svg');
fs.writeFileSync(source, `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="8" fill="#da4938"/>
  <g transform="translate(3.2 3.2) scale(.8)" fill="#fff">
    ${paths.join('\n    ')}
  </g>
</svg>\n`);
const sizes = [16, 32, 48, 128, 256, 512];
const run = args => execFileSync(process.execPath, [
  path.resolve(__dirname, '../node_modules/@tauri-apps/cli/tauri.js'), ...args,
], { stdio: 'inherit' });
run(['icon', source, '-o', outDir, ...sizes.flatMap((size) => ['-p', String(size)])]);
const [png16, png32, png48, png128, png256, png512] = sizes.map((size) =>
  fs.readFileSync(path.join(outDir, `${size}x${size}.png`))
);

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

fs.renameSync(path.join(outDir, '256x256.png'), path.join(outDir, '128x128@2x.png'));
fs.renameSync(path.join(outDir, '512x512.png'), path.join(outDir, 'icon.png'));
fs.writeFileSync(path.join(outDir, 'icon.ico'), ico);
fs.writeFileSync(path.join(outDir, 'icon.icns'), icns);

console.log('Generated Tauri & extension icons in', outDir);

// Full-bleed backgrounds for OS masks and Apple home screens.
const pwaDir = path.resolve(__dirname, '../public/pwa');
fs.mkdirSync(pwaDir, { recursive: true });
run(['icon', source, '-o', pwaDir, '-p', '192']);
const maskable = path.join(pwaDir, 'maskable.svg');
const tile = fs.readFileSync(source, 'utf8')
  .replace('rx="8"', 'rx="0"')
  .replace('translate(3.2 3.2) scale(.8)', 'translate(5.6 5.6) scale(.65)');
fs.writeFileSync(maskable, tile);
try {
  run(['icon', maskable, '-o', pwaDir, '-p', '180', '-p', '512']);
  fs.renameSync(path.join(pwaDir, '512x512.png'), path.join(pwaDir, 'maskable-512.png'));
  fs.writeFileSync(path.join(pwaDir, '512x512.png'), png512);
} finally {
  fs.unlinkSync(maskable);
}
