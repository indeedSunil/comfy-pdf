# Folio PDF

Open-source PDF reader and annotator built with **Tauri v2**, **Rust**, **React**, and **TypeScript**. Runs natively on **Linux, Windows, and macOS**, as a **zero-backend Web app**, and as a **Chromium / Firefox MV3 browser extension**.

Desktop edits save atomically back into the original PDF file (`temp -> fsync -> rename`) without spawning duplicate copies. In the browser and extensions, Folio PDF optionally asks permission to autosave annotated PDFs locally using persistent browser storage (`IndexedDB` + `StorageManager.persist()`).

![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)
![Tauri v2](https://img.shields.io/badge/desktop-Tauri%20v2-24C8DB.svg)
![Web + MV3 Extensions](https://img.shields.io/badge/web%20%26%20ext-Chromium%20%7C%20Firefox%20MV3-4c1.svg)

![Folio PDF Workspace](docs/screenshots/workspace.png)

## Features

- **In-place atomic saving & autosave**: Writes standard ISO 32000 `/Annots` (`/Highlight`, `/Ink`, `/FreeText`, `/Square`, `/Circle`, `/Line`, `/Text`, `/Stamp`) and appearance streams (`/AP`) directly back into the opened PDF after a 1.5s pause when not actively drawing.
- **Opt-in persistent web storage**: In the web app and browser extensions, PDFs stay local on your device. On your first edit (or via the `⋮` menu), Folio PDF asks whether to enable local `IndexedDB` autosave and requests browser persistent storage permission so saved PDFs survive refreshes without eviction.
- **Large-PDF reading performance**: O(log N) windowed DOM virtualization, deferred text-layer creation while scrolling, off-thread `pdf-lib` Web Worker serialization, raw binary Tauri IPC, and minimum 2× supersampled page rendering for crisp text below 150% zoom.
- **Zero-snap centered zooming**: Smooth rAF GPU-composited zooming that stays horizontally centered with no rightward drift or 1-frame snap.
- **Annotations & borderless side margins**: Text-snapped highlights, coalesced wet-ink splines (`Shift` for straight lines), whole-stroke or part-by-part vector eraser, movable/resizable shapes and images (`Ctrl+V` paste or drag-and-drop), formatted text boxes, sticky notes, and expandable side-margin gutters (stored privately in `/EFMarginData` without mutating PDF page dimensions) with automatic dark/light text contrast.
- **Dark & Light modes**: One-click Sun/Moon toggle in the toolbar and `⋮` menu.
- **Multi-tab workspace & sidebar**: Browser-style tab strip with unsaved indicators and `Ctrl+W` close confirmations, searchable collapsed-by-default **Chapters** (TOC) tree, **Info** (metadata) inspector, and universal drag-and-drop.
- **Built-in Spoiler Cover**: Lightweight floating rectangles and full-width curtains for active-recall studying — move/resize, lock, toggle click-through, adjust opacity/color, and hide/recover globally (`Ctrl+Alt+H`, `Ctrl+Alt+U`) without modifying the PDF.

| Chapters, Metadata & Spoiler Cover | Half-Screen Responsive Layout |
| :---: | :---: |
| ![Document Info sidebar and Spoiler Cover](docs/screenshots/sidebar-and-cover.png) | ![Responsive wrapped toolbar at 900px width](docs/screenshots/responsive-toolbar.png) |

## Downloads

Prebuilt artifacts for all platforms are published on the [GitHub Releases](https://github.com/indeedSunil/folio-pdf/releases) page:

- **Linux:** `.AppImage`, `.deb`, `.rpm`
  ```bash
  chmod +x Folio*.AppImage
  ./Folio*.AppImage
  # Optional desktop integration with AppImageLauncher:
  ail-cli integrate ./Folio*.AppImage
  ```
- **Windows:** NSIS installer (`.exe`) and `.msi`
- **macOS:** `.dmg` for Apple Silicon (`aarch64`) and Intel (`x86_64`)
- **Web App:** Host `dist/` on GitHub Pages, Cloudflare Pages, Vercel, or Netlify (zero backend required)
- **Browser Extensions:** `folio-pdf-chromium-ext.zip` (Chrome / Brave / Edge) and `folio-pdf-firefox-ext.zip` (Firefox MV3)

See [docs/HOSTING_AND_PUBLISHING.md](docs/HOSTING_AND_PUBLISHING.md) for complete instructions on hosting the web app, publishing releases via GitHub Actions, and submitting to the Chrome, Edge, and Firefox stores.

## Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + O` | Open PDF in a new tab |
| `Ctrl + S` / `Ctrl + Shift + S` | Save in-place / Save As |
| `Ctrl + W` / `Ctrl + Tab` | Close active tab (with confirmation) / Switch tabs |
| `Ctrl + B` | Toggle Chapters & Info sidebar |
| `Ctrl + Wheel` / Pinch | Smooth centered zoom |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | Zoom In / Out / 100% |
| `Ctrl + Z` / `Ctrl + Y` | Undo / Redo |
| `V` / `H` / `D` / `T` / `S` / `N` / `I` / `E` | Select / Highlight / Draw / Text / Shape / Note / Image / Eraser |
| `Shift` + Draw or Line | Straight line or 45° snap |
| `Ctrl + Alt + H` | Show or hide all Spoiler Covers |
| `Ctrl + Alt + U` | Disable click-through on all Spoiler Covers |

## Build from Source

### 1. Prerequisites

- **Node.js 22+** and **npm**
- **Rust toolchain** (`cargo` and `rustc` via `rustup`, or inside `./.toolchain/`)
- **Linux WebKit2GTK & GTK 3 libraries** (for Tauri desktop builds):
  - **Arch / CachyOS:** `sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg`
  - **Debian / Ubuntu:** `sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf pkg-config`
  - **Fedora:** `sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel`

### 2. Install & Build

```bash
git clone https://github.com/indeedSunil/folio-pdf.git
cd folio-pdf
npm install
npm run gen-sample

# Web app (output: dist/)
npm run build:web

# Chromium & Firefox MV3 extensions (output: dist-ext-*/ and release/*.zip)
npm run build:extensions

# Desktop dev window (Tauri + Vite)
npm run tauri:dev

# Desktop release build (Linux AppImage locally; cross-platform via GitHub Actions)
npm run tauri:build:appimage
```

### 3. Tests & Typecheck

```bash
npm run typecheck
npm test
npm run tauri:test
```

## Documentation & License

- [docs/HOSTING_AND_PUBLISHING.md](docs/HOSTING_AND_PUBLISHING.md) — GitHub setup, web hosting, cross-platform CI releases, and browser store publishing.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Tauri IPC contract, Web Worker pipeline, web storage, and `/EFMarginData` spec.
- [DETAILS.md](DETAILS.md) — Compact file map and invariants for contributors.
- [CONTRIBUTING.md](CONTRIBUTING.md) — Development workflow and PR checklist.

Licensed under the **GNU General Public License v3.0** (`GPL-3.0-only`). See [LICENSE](LICENSE).
