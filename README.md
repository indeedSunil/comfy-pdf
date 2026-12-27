# Folio PDF

Desktop PDF reader and annotator built with Tauri v2, Rust, React, and TypeScript. Edits and annotations save atomically back into the original PDF file (`temp -> fsync -> rename`) without creating duplicate copies in Downloads.

![Folio PDF Workspace](docs/screenshots/workspace.png)

## Features

- **In-place atomic saving & autosave**: Writes standard ISO 32000 `/Annots` (`/Highlight`, `/Ink`, `/FreeText`, `/Square`, `/Circle`, `/Line`, `/Text`, `/Stamp`) and appearance streams (`/AP`) directly back into the opened file after a 1.5s pause when not actively drawing.
- **Large-PDF reading performance**: Virtualizes page DOM slots in an O(log N) scroll window, defers text-layer spans while scrolling, runs `pdf-lib` serialization in a background Web Worker, and streams raw binary buffers over Tauri IPC.
- **Cursor-anchored zooming**: Scales the viewport smoothly via CSS transforms during trackpad pinch or `Ctrl + Wheel`, then rasterizes hi-DPI canvases anchored at the pointer.
- **Annotations & side margins**: Text-snapped highlights with a selection popover, coalesced wet-ink splines (`Shift` for straight lines), whole-stroke or part-by-part vector eraser, movable/resizable shapes and images (`Ctrl+V` paste or drag-and-drop), formatted text boxes, sticky notes, and expandable gray side-margin gutters for margin study notes (stored privately in `/EFMarginData` without changing PDF page dimensions).
- **Multi-tab workspace & sidebar**: Browser-style tab strip with unsaved indicators and exit prompts, universal drag-and-drop onto any part of the window, searchable document outline (**Chapters**), and PDF metadata inspector (**Info**).
- **Built-in Spoiler Cover**: Lightweight floating rectangles and full-width curtains for active-recall studying — move/resize, lock, toggle click-through, adjust opacity/color, and hide/recover globally (`Ctrl+Alt+H`, `Ctrl+Alt+U`) without modifying the PDF.

| Chapters, Metadata & Spoiler Cover | Half-Screen Responsive Layout |
| :---: | :---: |
| ![Document Info sidebar and Spoiler Cover](docs/screenshots/sidebar-and-cover.png) | ![Responsive wrapped toolbar at 900px width](docs/screenshots/responsive-toolbar.png) |

## Download

Prebuilt Linux releases are published on the [GitHub Releases](https://github.com/indeedSunil/folio-pdf/releases) page:

1. Download **`Folio.PDF_0.1.0_amd64.AppImage`** (or `Folio PDF_0.1.0_amd64.AppImage`) from the latest release.
2. Make it executable and run it directly:

   ```bash
   chmod +x Folio*.AppImage
   ./Folio*.AppImage
   ```

3. **Optional — integrate with your desktop menu (AppImageLauncher):**

   ```bash
   ail-cli integrate ./Folio*.AppImage
   ```

   *(If FUSE is not installed on your system, launch with `--appimage-extract-and-run`.)*

## Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + O` | Open PDF in a new tab |
| `Ctrl + S` / `Ctrl + Shift + S` | Save in-place / Save As |
| `Ctrl + W` / `Ctrl + Tab` | Close active tab / Switch tabs |
| `Ctrl + B` | Toggle Chapters & Info sidebar |
| `Ctrl + Wheel` / Pinch | Cursor-anchored zoom |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | Zoom In / Out / 100% |
| `Ctrl + Z` / `Ctrl + Y` | Undo / Redo |
| `V` / `H` / `D` / `T` / `S` / `N` / `I` / `E` | Select / Highlight / Draw / Text / Shape / Note / Image / Eraser |
| `Shift` + Draw or Line | Straight line or 45-degree snap |
| `Ctrl + Alt + H` | Show or hide all Spoiler Covers |
| `Ctrl + Alt + U` | Disable click-through on all Spoiler Covers |

## Build from Source

### 1. System Prerequisites

- **Node.js** 22.12+ on the 22.x line, 24.x or 26+ and **npm**
- **Rust toolchain** (`cargo` and `rustc` — either installed via `rustup` or placed in `./.toolchain/`)
- **Linux WebKit2GTK & GTK 3 development libraries** (required by Tauri v2):

  **Arch / CachyOS:**
  ```bash
  sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg
  ```

  **Debian / Ubuntu:**
  ```bash
  sudo apt update
  sudo apt install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```

  **Fedora:**
  ```bash
  sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel
  ```

### 2. Clone & Install Dependencies

```bash
git clone https://github.com/indeedSunil/folio-pdf.git
cd folio-pdf
npm install
npm run gen-sample
```

### 3. Run or Build

```bash
# Launch desktop app in dev mode (Tauri + Vite)
npm run tauri:dev

# Build release native binary + Linux AppImage
# Output: src-tauri/target/release/folio-pdf
#         src-tauri/target/release/bundle/appimage/
npm run tauri:build

# Alternative: Electron desktop shell or browser-only preview
npm run dev:electron
npm run dev
```

### 4. Run Tests & Typecheck

```bash
npm run typecheck
npm test
npm run tauri:test
# Requires a desktop session. Uses a temporary PDF and profile.
npm run test:electron
npm run test:electron -- --large
```

## Architecture & Development Notes

- [DETAILS.md](DETAILS.md) — Compact file map, critical invariants, and module summary.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — IPC contracts, Web Worker pipeline, and `/EFMarginData` specification.
- [scripts/inspect-pdf-annots.mjs](scripts/inspect-pdf-annots.mjs) — Inspect raw `/Annots` dictionaries (`npm run inspect-pdf -- file.pdf`).
