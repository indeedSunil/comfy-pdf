# Open-Source Publishing, Hosting & Extension Guide

This guide explains **what to push to GitHub**, how to host the **web version**, how to generate **Windows / macOS / Linux** installers automatically, and how to publish the **Chromium & Firefox** browser extensions.

---

## 1. What Goes to GitHub (and What Stays Local)

### Push to GitHub (already tracked cleanly)
- `src/` — React + TypeScript app, PDF renderer/serializer, web persistent storage
- `src-tauri/` — Tauri v2 Rust backend, config, capabilities, generated icons (`src-tauri/target/` is ignored)
- `extension/` — MV3 `manifest.chromium.json`, `manifest.firefox.json`, and `background.js`
- `scripts/` — Icon generator, extension builder, sample PDF generator, PDF inspector, Tauri wrapper
- `tests/` — Vitest unit and multi-PDF stress tests
- `docs/` — Architecture, roadmap, screenshots, and this guide
- `.github/workflows/` — CI, GitHub Pages deployment, and cross-platform release automation
- `samples/welcome.pdf`, `index.html`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `package.json`, `package-lock.json`
- `LICENSE` (GPL-3.0-only), `README.md`, `CONTRIBUTING.md`, `DETAILS.md`, `AGENTS.md`

### Never Push to GitHub (already in `.gitignore`)
- `node_modules/`
- `dist/`, `dist-ext-chromium/`, `dist-ext-firefox/`, `dist-electron/`
- `release/`, `*.AppImage`
- `src-tauri/target/`
- `.toolchain/` (local Rust toolchain cache, ~1.4 GB)
- `.env`, `.env.*`, `*.tmp`, `.DS_Store`

### First Push to GitHub
Create an empty repository named **`comfy-pdf`** on GitHub (do not initialize with a README or license), then run:

```bash
git remote add origin https://github.com/indeedSunil/comfy-pdf.git
git push -u origin master
```

*(If your default branch on GitHub is `main`, rename first with `git branch -M main && git push -u origin main`.)*

---

## 2. Host the Web Version

The web build is a static site (`dist/`) that runs **100% client-side** in the browser with zero backend required. Serve the complete build over HTTPS, including `manifest.webmanifest`, `pwa/`, and `sw.js`. Serve the worker as JavaScript and allow it to revalidate. The manifest and worker use relative paths so a repository subfolder is supported. Keep the web app at a stable URL to preserve local preferences. Autosave defaults to off. Browser storage is a separate opt-in under More.

### Option A: GitHub Pages (Recommended — Free & Automated)
1. Push your repo to GitHub (`.github/workflows/pages.yml` is already included).
2. In your GitHub repo, open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Push to `master`/`main` (or trigger **Actions → Deploy Web App to GitHub Pages → Run workflow**).
5. Your app will be live at:
   `https://<your-username>.github.io/comfy-pdf/`

### Option B: Cloudflare Pages / Vercel / Netlify
Connect your GitHub repository and use:
- **Build command:** `npm run build:web`
- **Output directory:** `dist`
- **Node version:** `22`

---

## 3. Automated Desktop Releases (Windows, macOS, Linux) + Extensions

Because Tauri v2 builds native binaries per OS, `.github/workflows/release.yml` automatically builds **all platforms** on GitHub's cloud runners whenever you push a version tag:

- **Linux:** `.AppImage`, `.deb`, `.rpm` (`ubuntu-22.04`)
- **Windows:** NSIS `.exe`, `.msi` (`windows-latest`)
- **macOS (Apple Silicon & Intel):** `.dmg` (`aarch64-apple-darwin`, `x86_64-apple-darwin`)
- **Web & Browser Extensions:** `comfypdf-web.zip`, `comfypdf-chromium-ext.zip`, `comfypdf-firefox-ext.zip`

### How to Publish a Release
1. Bump `"version"` in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `extension/manifest.chromium.json`, and `extension/manifest.firefox.json` to match (e.g., `0.2.0`). Update `package-lock.json` and `src-tauri/Cargo.lock` too.
2. Commit and tag:
   ```bash
   git tag v0.2.0
   git push origin v0.2.0
   ```
3. Wait for **Actions → Release** to finish (~10–15 minutes).
4. Go to **GitHub → Releases**, review the automatically published release notes and verify that all platform artifacts are attached.

> **Note on code signing:** Unsigned Windows/macOS installers work for open-source releases, though users will see standard SmartScreen / Gatekeeper prompts (on macOS: right-click → Open, or `xattr -cr "/Applications/ComfyPDF.app"`). You can add signing secrets later if you buy certificates.

---

## 4. Build, Test & Publish Browser Extensions

Build both extensions locally anytime:

```bash
npm run build:extensions
```

Outputs:
- Unpacked folders: `dist-ext-chromium/`, `dist-ext-firefox/`
- Store-ready ZIP archives: `release/comfypdf-chromium-ext.zip`, `release/comfypdf-firefox-ext.zip`

### Load Locally for Testing
- **Chrome / Brave / Edge / Chromium:**
  1. Open `chrome://extensions` (or `edge://extensions`).
  2. Enable **Developer mode**.
  3. Click **Load unpacked** and select `dist-ext-chromium/`.
- **Firefox:**
  1. Open `about:debugging#/runtime/this-firefox`.
  2. Click **Load Temporary Add-on…**.
  3. Select `dist-ext-firefox/manifest.json`.

### Publish to Extension Stores
1. **Chrome Web Store:**
   - Register at the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) (one-time \$5 fee).
   - Upload `release/comfypdf-chromium-ext.zip`.
   - Provide screenshots from `docs/screenshots/`, a short privacy statement (*"All PDFs are processed locally on your device; no files or telemetry are transmitted."*), and submit for review.
   - Note: justify `contextMenus`, `storage`, `unlimitedStorage`, and optional `<all_urls>` host permission (used solely for *"Open in ComfyPDF"* on remote PDF links).
2. **Microsoft Edge Add-ons:**
   - Reuse the exact same `release/comfypdf-chromium-ext.zip` at [Microsoft Partner Center](https://partner.microsoft.com/dashboard/microsoftedge/overview) (free).
3. **Firefox Add-ons (AMO):**
   - Sign in at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/) (free).
   - Upload `release/comfypdf-firefox-ext.zip`.
   - Upload a source code archive when prompted (Mozilla requires reproducible source for bundled/minified Vite builds — provide a clean zip of the repo excluding `node_modules/`, `dist/`, and `src-tauri/target/`, with build steps: `npm ci && npm run build:ext:firefox`).
   - Once signed by AMO, Firefox users can install it permanently with one click!
