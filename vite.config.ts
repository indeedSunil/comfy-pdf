import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pdfjsRoot = path.resolve(__dirname, 'node_modules/pdfjs-dist');
const pdfjsAssetDirs = ['cmaps', 'standard_fonts'] as const;

function writeServiceWorker() {
  const out = path.resolve(__dirname, 'dist');
  const template = fs.readFileSync(path.resolve(__dirname, 'scripts/service-worker.js'), 'utf8');
  const files = fs.readdirSync(out, { recursive: true, encoding: 'utf8' })
    .filter(file => fs.statSync(path.join(out, file)).isFile())
    .map(file => file.split(path.sep).join('/'))
    .filter(file => /^(index\.html$|manifest\.webmanifest$|samples\/welcome\.pdf$|assets\/|fonts\/|pwa\/|pdfjs\/)/.test(file))
    .sort();
  const hash = createHash('sha256').update(template);
  for (const file of files) hash.update(file).update(fs.readFileSync(path.join(out, file)));
  const worker = template
    .replace('__REVISION__', hash.digest('hex').slice(0, 20))
    .replace('__STATIC_FILES__', JSON.stringify(files));
  fs.writeFileSync(path.join(out, 'sw.js'), worker);
}

function pdfjsAssetsPlugin(): Plugin {
  return {
    name: 'comfypdf-pdfjs-assets',
    transformIndexHtml(html, ctx) {
      // Vite's development-only React refresh preamble is an inline script.
      return ctx.server ? html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") : html;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url?.split('?')[0] ?? '';
        const match = rawUrl.match(/^\/pdfjs\/(cmaps|standard_fonts)\/(.+)$/);
        if (!match) return next();
        const subdir = match[1];
        let relFile: string;
        try {
          relFile = decodeURIComponent(match[2]);
        } catch {
          res.statusCode = 400;
          res.end();
          return;
        }
        const allowedRoot = path.resolve(pdfjsRoot, subdir);
        const fullPath = path.resolve(allowedRoot, relFile);
        if (!fullPath.startsWith(allowedRoot + path.sep) || !fs.existsSync(fullPath)) {
          return next();
        }
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        fs.createReadStream(fullPath).pipe(res);
      });
    },
    writeBundle() {
      fs.mkdirSync(path.resolve(__dirname, 'dist/samples'), { recursive: true });
      fs.copyFileSync(path.resolve(__dirname, 'samples/welcome.pdf'), path.resolve(__dirname, 'dist/samples/welcome.pdf'));
      const distPdfjs = path.resolve(__dirname, 'dist/pdfjs');
      for (const dir of pdfjsAssetDirs) {
        const src = path.resolve(pdfjsRoot, dir);
        const dst = path.resolve(distPdfjs, dir);
        if (fs.existsSync(src)) {
          fs.cpSync(src, dst, { recursive: true, force: true });
        }
      }
      writeServiceWorker();
    },
  };
}

export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [react(), pdfjsAssetsPlugin()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
  worker: {
    format: 'es',
  },
});
