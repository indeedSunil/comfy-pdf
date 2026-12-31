<div align="center">

<img src="src/favicon.svg" alt="" width="76" height="76" />

# ComfyPDF

Fast, open-source PDF reader and annotator for **Linux**, **Windows**, **macOS**, the **Web**, and **Chromium / Firefox**.

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue.svg)](LICENSE)
[![Latest Release](https://img.shields.io/github/v/release/indeedSunil/comfy-pdf?color=0ea5e9)](https://github.com/indeedSunil/comfy-pdf/releases/latest)
[![Live Web App](https://img.shields.io/badge/web-Open%20ComfyPDF-22c55e)](https://comfypdf.indeedsunil.dev/)
[![Desktop: Tauri v2](https://img.shields.io/badge/desktop-Tauri%20v2-24C8DB.svg)](https://tauri.app/)
[![Extensions: MV3](https://img.shields.io/badge/extensions-Chrome%20%7C%20Firefox%20MV3-8b5cf6.svg)](https://github.com/indeedSunil/comfy-pdf/releases/latest)

[Open ComfyPDF](https://comfypdf.indeedsunil.dev/) · [Install the web app](#install-the-web-app) · [Download](https://github.com/indeedSunil/comfy-pdf/releases/latest) · [Report a bug](#report-a-bug)

<a href="docs/screenshots/hero-dark.png"><img src="docs/screenshots/hero-dark.png" alt="ComfyPDF in dark mode with a highlighted passage and a handwritten-style sticky note on a mountain field journal" width="960" /></a>

</div>

---

## Features

### Password-protected PDFs

Open a protected PDF and enter its password to read it. Choose **Remove password** in the tab bar to make an editable copy.

Enter the current password. Some documents require the owner password to allow changes. ComfyPDF opens the unlocked result in a new tab and leaves the original protected. Choose **Save As** to keep the unlocked file. Passwords are processed locally.

### Workspace navigation

Choose **ComfyPDF → Home** to return to the start screen with your tabs open. The tab bar includes Find (Ctrl/Cmd+F) and an **Enable autosave** or **Disable autosave** button for writable files. With two documents open, right-click a tab and choose **Open in split view**. The top bar groups the paired tabs in pane order. Click either tab or its pane to focus it for editing. Drag the divider to resize the panes while keeping each document’s zoom and whiteboard position. Select either paired tab to return to the split after visiting another document. Use the arrows beside an overflowing tab strip to cycle through tabs. F11 toggles Zen mode.

Click the existing gap beneath a PDF page to type a single-line note. Gap notes save inside the PDF for reopening in ComfyPDF. Other viewers display the original page dimensions. Choose **ComfyPDF → Paper color & texture** on a generated notebook page or whiteboard to change its paper color or pattern.

<p align="center">
  <a href="docs/screenshots/split-workspace.png"><img src="docs/screenshots/split-workspace.png" alt="Dark split workspace with paired tabs, an alpine field journal on the left, and its pages on a whiteboard on the right" width="960" /></a>
</p>

Home and **ComfyPDF → PDF tools** initially show Merge, Split, Add pages and Remove pages. Choose **See 8 more tools** for the rest. Page operations let you select numbered previews or type ranges. PDF tools are available from Home and the ComfyPDF menu.

Installed desktop builds check GitHub for newer releases and offer a download link. The PWA shows a notice when a new offline version is ready. Save and close all app windows before reopening to activate it.

### PDF tools and export

- **PDF tools** on Home and in the ComfyPDF menu offers 12 local actions. Merge, split or compress PDFs. Add, remove, extract, reorder or duplicate pages. Convert images to PDF, export a page as an image, add page numbers or apply a watermark.
- Page tools accept lists such as `1, 3-5`. Use `5-1` to reverse five pages. Generated PDFs open in new tabs for review. Page assembly skips files with interactive forms and may omit bookmarks. **Add pages** edits the open document directly and supports Undo.
- Choose **Export** in the top bar or the **ComfyPDF** menu. Export all pages as PDF or a single page as PNG or JPEG at 72, 144, 216 or 288 dpi. Unsaved edits are included. Export keeps your usual Save destination.
- Turn on **Include side margins** to widen the output and make edge annotations visible in other viewers. This requires uncropped, unrotated pages with a standard origin. At original width, PDFs keep margin edits for ComfyPDF and images show just the page.
- Under **ComfyPDF → Clear & reset**, **Clear all annotations** erases editable annotations across every page, including side notes. **Reset PDF** restores the document as it was when you opened the tab, including original annotations. Both ask for confirmation and support Undo. Your autosave preference still applies.
- **Zen mode** keeps tabs and core editing tools visible and requests fullscreen where supported. Use **Exit Zen** or press Escape to leave.

### Notebooks and whiteboards

- Choose **New PDF** on the welcome screen or from **+**. Start with blank, lined, grid or dotted paper. Choose A4, Letter or A5 and adjust orientation, spacing, density and opacity.
- Choose **Insert page** beside the page number or in **ComfyPDF**. Insert before or after any page and match its size or choose a new size. Undo and redo also work for page insertion.
- Choose **Whiteboard** on the welcome screen or **+ → Infinite whiteboard**. Pan with the hand or by dragging empty space in Select mode. Use the wheel to pan, Ctrl/Cmd + wheel to zoom, and **Fit drawing** to return to your work. Use the grid icon to change the background, which extends behind the floating dock. Saving creates a single PDF page sized to the drawing. Reopen it in ComfyPDF to continue on the infinite canvas.

- Choose **Import PDF pages** on the whiteboard. Enter a range such as `1, 3-5` or select all pages. Each page is placed on the canvas as a movable, resizable JPEG image and is saved with the board. Import reads the file in chunks and renders one page at a time. Smaller selections retain more detail, and each batch can contain up to 24 MiB of page images.

<p align="center">
  <a href="docs/screenshots/whiteboard-import.png"><img src="docs/screenshots/whiteboard-import.png" alt="Two imported field journal pages on a dotted whiteboard, with resize handles on one page and the annotation dock floating above" width="960" /></a>
</p>

### Reading & Performance
- **Start tour** — Choose **Start tour** on the welcome screen to explore the sample PDF. Replay the tour from **ComfyPDF → Help & feedback → Start tour**.
- **Multi-tab workspace** — Use **+** on the tab bar to open another PDF. Drag PDFs anywhere into the window, switch tabs with `Ctrl + Tab`, or close one with `Ctrl + W`. A dot marks unsaved changes.
- **Find in PDF** — Press `Ctrl + F` (`⌘ + F` on Mac) or choose **ComfyPDF → Find in PDF** to search all pages with selectable text. Use `Enter` and `Shift + Enter` to move between matches. Press `Esc` to clear the temporary highlights and close Find. Image-only scans need an OCR text layer.
- **Chapters & metadata sidebar (`Ctrl + B`)** — Searchable, recursive table-of-contents (**Chapters**) tree that starts collapsed and expands only the chapter you click, plus a PDF **Info** inspector (file size, page count/dimensions, title, author, PDF version, dates, and location).
- **Remembered settings** — Fonts, sizes, shape choices and colors carry across tabs and restarts. Zoom, reading position, side margins and the sidebar stay specific to each PDF.
- **Smooth centered zooming** — GPU-composited `Ctrl + Wheel` / pinch zoom anchored at the horizontal center (no rightward drift or 1-frame snap), preset zoom dropdown, and a toggling Fit-Width button.
- **Large-PDF speed & crisp text** — O(log N) windowed DOM page virtualization, isolated per-tab PDF.js workers, deferred text-layer creation while scrolling, off-thread `pdf-lib` Web Worker serialization, raw binary Tauri IPC, 2× minimum supersampled rasterization (crisp even below 150% zoom), and vector glyph fallback on WebKit2GTK to eliminate missing-glyph boxes.
- **Dark & Light modes** — Choose **ComfyPDF → View & layout → Appearance → Dark** or **Light** to change the toolbar, sidebar, menus and dialogs.
- **Flexible toolbar layout** — Drag the grip on the left of the annotation dock to move it. Use the arrow keys while the grip has focus. Double-click the grip or press Home to reset it to its configured **Top Bar** or **Bottom Dock** position under **ComfyPDF → View & layout**.

### Annotations & Borderless Side Margins
- **Highlighter (`H`)** — Select text to snap to words, or drag across a scan or image to mark an area without OCR. Drag horizontally for one line or diagonally for a larger rectangle. Use Select to click a highlight and choose **Add note**. A small speech bubble marks a linked note. On-page highlights save as standard PDF annotations.
- **Wet-ink pen (`D`)** — Enter a thickness from 0.5 to 24 pt, including decimals, or choose a preset. Coalesced high-frequency pointer sampling with `perfect-freehand` variable-width ribbons, custom pen-nib cursor, colors, widths, and **`Shift` + Draw** for perfectly straight lines.
- **Dual vector eraser (`E`)** — Switch between **Whole-stroke** erasure and **Part-by-part** analytical circle-clipping erasure with adjustable radius.
- **Formatted text boxes (`T`)** — Click a box to edit it. Select words to change their **bold**, *italic*, underline, font, size or color. With no selection, changes apply to the next text you type. Drag the toolbar grip to move the box and the right edge to change its width. Long pastes scroll inside the editor. ComfyPDF saves the entire text and warns when it extends beyond the page.
- **Markdown** — Open the arrow beside Text, choose **Add Markdown**, then tap the page. Preview headings, lists, bold, italics, inline code and quotes before inserting. Select the box and choose **Edit Markdown** to revise the source. Directly typing or formatting the rendered text converts it to ordinary styled text.
- **Font choices** — Choose Sans, Serif, Mono, DM Sans, Lora, Playfair Display, IBM Plex Mono or Caveat. Type a size from 6 to 144 pt (including decimals) and press Enter, or pick a preset. The arrows beside Text and Note set separate defaults for each PDF. The five added families are bundled for offline use.
- **Shapes (`S`)** — Rectangles, ellipses, lines and arrows with outline, fill, and borderless toggles, `Shift` aspect/45° angle lock, and resize handles. In Select mode, click the outline or filled area to unlock a shape, then drag to move or resize it. Click away or press `Esc` to lock text and shapes again.
- **Sticky notes (`N`)** — Click a colored pin to edit a note. Choose a font and size for the whole note. ComfyPDF remembers these choices when you reopen the PDF. Other viewers control their own note popups. Drag the pin or the open note’s header to move it.
- **Images (`I`)** — Insert PNG/JPEG/WebP/GIF/BMP via file picker, drag-and-drop at cursor, or `Ctrl + V` clipboard paste (`/Stamp` + `/AP`, movable and aspect-locked corner resize).
- **Borderless side-margin gutters** — Choose **ComfyPDF → View & layout → White margins** for white space beside the page even in dark mode. Expand the outer left and right margins to highlight, draw, write, pin notes, or drop images *outside* the PDF page without altering PDF page dimensions (persisted privately inside `/EFMarginData`). Margin text has no clunky background box and automatically adapts black/white contrast for Dark and Light mode.
- **Single-placement flow & history** — Placing text, a sticky note or a shape automatically returns to Select/Scroll mode; full **Undo / Redo** (`Ctrl + Z` / `Ctrl + Y`).

<p align="center">
  <a href="docs/screenshots/editor-light.png"><img src="docs/screenshots/editor-light.png" alt="Light mode with the chapter list open and the text toolbar set to Caveat at 23 pt" width="960" /></a>
</p>

### Active-Recall Study Tools
- **Spoiler Cover overlays** — Floating study boxes and full-width reading curtains to hide answers during active recall. Move, 8-edge resize, lock, toggle click-through, pick custom colors and opacity, duplicate, and hide or restore covers in the active tab (`Ctrl + Alt + H` / `Ctrl + Alt + U`) without modifying the PDF. Click an unlocked cover to hide it. Closing the tab discards its covers.

### Saving, Privacy & Offline First

**Autosave starts off on every platform.** Use Save or Save As to keep your edits. For writable files, use the tab bar’s **Enable autosave** or **Disable autosave** button. ComfyPDF remembers your choice in the current app or browser profile. After upgrading from v0.2.x, turn it on again if desired.

- **Atomic in-place saving (Desktop)** — Overwrites the original PDF safely (`temp -> fsync -> rename`) with optional 1.5s debounced autosave (deferred while actively drawing), external modification conflict detection, and unsaved-change exit prompts. Zero `document (1).pdf` duplicates.
- **Idempotent PDF standard output** — Writes real ISO 32000 `/Annots` + `/AP` appearance streams using `ef-` deduplication so repeated saves never duplicate annotations or break existing links and forms.
- **Opt-in persistent browser storage (Web & Extensions)** — Use **ComfyPDF → Saving & storage → Browser storage → Enable** to save local copies and reopen them from the welcome screen. This does not turn on autosave. The offline editor cache excludes your documents. Also supports Chromium File System Access in-place saving and `?src=` PDF URL opening from the extension context menu.
- **100% local, zero telemetry** — Your PDFs never leave your device.

---

## Install the web app

Open [ComfyPDF](https://comfypdf.indeedsunil.dev/) online once and let the editor finish downloading. After that you can launch it offline, open local PDFs and annotate them.

- **Desktop and Android** — Choose **ComfyPDF → Help & feedback → Install ComfyPDF** in a supporting browser such as Chrome or Edge.
- **iPhone and iPad** — In Safari, choose **Share → Add to Home Screen**. Enable **Open as Web App** if shown.
- **Mac Safari** — Choose **File → Add to Dock**.

On a phone, swipe the toolbar sideways for more tools. Pages fit the screen as you rotate the device.

<p align="center">
  <a href="docs/screenshots/mobile.png"><img src="docs/screenshots/mobile.png" alt="ComfyPDF on two phone-sized screens showing the welcome page and an open sticky note" width="680" /></a>
</p>

## Try Online & Downloads

| Platform | Download / Link |
| :--- | :--- |
| **Web App (instant, no install)** | [Open ComfyPDF](https://comfypdf.indeedsunil.dev/) |
| **Linux** | [AppImage / `.deb` / `.rpm`](https://github.com/indeedSunil/comfy-pdf/releases/latest) |
| **Windows** | [`.exe` Installer / `.msi`](https://github.com/indeedSunil/comfy-pdf/releases/latest) |
| **macOS (Apple Silicon & Intel)** | [`.dmg` (`aarch64` / `x64`)](https://github.com/indeedSunil/comfy-pdf/releases/latest) |
| **Chromium Extension (MV3)** | [`comfypdf-chromium-ext.zip`](https://github.com/indeedSunil/comfy-pdf/releases/latest) (Chrome, Brave, Edge) |
| **Firefox Extension (MV3)** | [`comfypdf-firefox-ext.zip`](https://github.com/indeedSunil/comfy-pdf/releases/latest) (Firefox 140+) |

### Quick Linux AppImage Run
```bash
chmod +x ComfyPDF*.AppImage
./ComfyPDF*.AppImage
# Optional desktop integration with AppImageLauncher:
ail-cli integrate ./ComfyPDF*.AppImage
```

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + O` | Open PDF in a new tab |
| `Ctrl + S` / `Ctrl + Shift + S` | Save in-place / Save As |
| `Ctrl + W` / `Ctrl + Tab` | Close active tab (with confirmation) / Switch tabs |
| `Ctrl + F` / `⌘ + F` | Find in PDF |
| `Enter` / `Shift + Enter` / `Esc` in Find | Next match / Previous match / Close Find |
| `Ctrl + B` | Toggle Chapters & Info sidebar |
| `Ctrl + Wheel` / Pinch | Smooth centered zoom |
| `Ctrl + =` / `Ctrl + -` / `Ctrl + 0` | Zoom In / Out / 100% |
| `Ctrl + Z` / `Ctrl + Y` | Undo / Redo |
| `V` / `H` / `D` / `T` / `S` / `N` / `I` / `E` | Select / Highlight / Draw / Text / Shape / Note / Image / Eraser |
| `Shift` + Draw or Line | Straight line or 45° snap |
| `Ctrl + Alt + H` | Show or hide this tab’s Spoiler Covers |
| `Ctrl + Alt + U` | Disable click-through on this tab’s Spoiler Covers |

---

## Build from Source

Requires **Node.js 22+** and **Rust** (`rustup`, or inside `./.toolchain/`). On Linux, Tauri v2 also needs WebKit2GTK 4.1, GTK 3, `librsvg`, and `openssl`:

- **Arch / CachyOS:** `sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg`
- **Debian / Ubuntu:** `sudo apt install -y libwebkit2gtk-4.1-dev libxdo-dev build-essential curl wget file libssl-dev libayatana-appindicator3-dev librsvg2-dev patchelf pkg-config`
- **Fedora:** `sudo dnf install -y webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel`

```bash
git clone https://github.com/indeedSunil/comfy-pdf.git comfypdf
cd comfypdf
npm install
npm run gen-sample

npm run build:web            # Static web app -> dist/
npm run build:extensions     # MV3 extensions -> dist-ext-*/ & release/*.zip
npm run tauri:dev            # Desktop dev window
npm run tauri:build:appimage # Linux AppImage

npm run typecheck && npm test && npm run tauri:test
```

---

## Report a bug

Choose **ComfyPDF → Help & feedback** before the first tab. You can [email contact@indeedsunil.dev](mailto:contact@indeedsunil.dev?subject=ComfyPDF%20bug%20report) or [create a GitHub issue](https://github.com/indeedSunil/comfy-pdf/issues/new).

Include your device, what you did, and what you expected. GitHub issues are public. ComfyPDF never attaches documents or logs.

## Documentation & License

- [docs/HOSTING_AND_PUBLISHING.md](docs/HOSTING_AND_PUBLISHING.md) — GitHub setup, web hosting, cross-platform CI releases, and browser store publishing.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — Tauri IPC contract, Web Worker pipeline, web storage, and `/EFMarginData` spec.
- [DETAILS.md](DETAILS.md) — Compact file map and invariants for contributors.
- [CONTRIBUTING.md](CONTRIBUTING.md) — Development workflow and PR checklist.

Licensed under the **GNU General Public License v3.0** (`GPL-3.0-only`). See [LICENSE](LICENSE).
