import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const extSrcDir = path.join(rootDir, 'extension');
const iconDir = path.join(rootDir, 'src-tauri/icons');
const releaseDir = path.join(rootDir, 'release');

const requested = (process.argv[2] || 'all').toLowerCase();
const targets =
  requested === 'chromium'
    ? ['chromium']
    : requested === 'firefox'
      ? ['firefox']
      : requested === 'all'
        ? ['chromium', 'firefox']
        : (() => {
            console.error(`Unknown extension target: "${requested}" (expected chromium | firefox | all)`);
            process.exit(1);
          })();

function ensureWebBuild() {
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    console.log('Building web bundle first...');
    const res = spawnSync('npm', ['run', 'build:web'], {
      cwd: rootDir,
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      process.exit(res.status ?? 1);
    }
  }
}

function createZip(sourceDir, outZipPath) {
  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  if (fs.existsSync(outZipPath)) {
    fs.unlinkSync(outZipPath);
  }

  const zipTry = spawnSync('zip', ['-rq', outZipPath, '.'], {
    cwd: sourceDir,
    stdio: 'ignore',
  });
  if (zipTry.status === 0 && fs.existsSync(outZipPath)) {
    return;
  }

  // Fallback to Python zipfile (available on standard Linux/macOS/CI runners)
  const pyCode = [
    'import os, sys, zipfile',
    'src, dst = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:',
    '    for root, _, files in os.walk(src):',
    '        for f in sorted(files):',
    '            full = os.path.join(root, f)',
    '            zf.write(full, os.path.relpath(full, src))',
  ].join('\n');
  const pyTry = spawnSync('python3', ['-c', pyCode, sourceDir, outZipPath], {
    stdio: 'inherit',
  });
  if (pyTry.status !== 0) {
    throw new Error(`Failed to create archive ${outZipPath} (install zip or python3)`);
  }
}

ensureWebBuild();

for (const target of targets) {
  const outDir = path.join(rootDir, `dist-ext-${target}`);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(distDir, outDir, { recursive: true });

  // The extension has its own manifest and background worker.
  for (const name of ['sw.js', 'manifest.webmanifest', 'pwa']) {
    fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
  }

  // Strip inline CSP meta tag so MV3 manifest.json extension_pages CSP governs cleanly
  const indexPath = path.join(outDir, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  const cleanedHtml = html.replace(/<link rel="(?:manifest|apple-touch-icon)"[^>]*>\s*/gi, '').replace(
    /<meta\s+http-equiv=["']Content-Security-Policy["'][^>]*>\s*/i,
    ''
  );
  fs.writeFileSync(indexPath, cleanedHtml, 'utf8');

  fs.copyFileSync(path.join(extSrcDir, 'background.js'), path.join(outDir, 'background.js'));
  fs.copyFileSync(
    path.join(extSrcDir, `manifest.${target}.json`),
    path.join(outDir, 'manifest.json')
  );

  const outIconsDir = path.join(outDir, 'icons');
  fs.mkdirSync(outIconsDir, { recursive: true });
  for (const size of ['16', '32', '48', '128']) {
    fs.copyFileSync(
      path.join(iconDir, `${size}x${size}.png`),
      path.join(outIconsDir, `${size}.png`)
    );
  }

  const zipPath = path.join(releaseDir, `comfypdf-${target}-ext.zip`);
  createZip(outDir, zipPath);
  const sizeMb = (fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2);
  console.log(`Built ${target} extension -> ${path.relative(rootDir, outDir)}/ & ${path.relative(rootDir, zipPath)} (${sizeMb} MB)`);
}
