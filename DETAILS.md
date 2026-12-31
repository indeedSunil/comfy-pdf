# ComfyPDF — Project Context & Quick Reference

Read this file first in any new session. It is the single source of truth for file layout, invariants, coordinate math, and commands so you do not need to scan the whole repository.

Repository [indeedSunil/comfy-pdf](https://github.com/indeedSunil/comfy-pdf) · [Live web app](https://comfypdf.indeedsunil.dev/)

## Goal & Core Principles
- **Fast, Open-Source Multi-Platform PDF Editing UX (GPL-3.0):** Clean-room Tauri v2 (Linux/Windows/macOS) + Web + Chromium/Firefox MV3 extension + React + TypeScript PDF editor with:
  1. **Compositor-first focal zoom:** `Ctrl+Wheel` / trackpad pinch applies instant GPU CSS `transform: scale(...)` anchored at the cursor, then commits crisp hi-DPI rasterization after 140 ms settle.
  2. **Virtualized viewport:** Only visible pages ± 2 buffer pages mount heavy canvases (`IntersectionObserver`).
  3. **Wet ink + vector eraser:** `PointerEvent.getCoalescedEvents()` + `perfect-freehand` pressure/velocity splines; eraser deletes entire vector strokes/highlights on contact via AABB + point-to-segment hit testing.
  4. **Text-snapped highlighting:** Snaps DOM selection rects (`mergeLineRects`) to ISO 32000 `QuadPoints` rendered with `mix-blend-mode: multiply`, plus floating selection popover.
- **In-Place Original-File Saving & Autosave:** Never create `file (1).pdf` duplicates like browser downloads. Always serialize standard ISO 32000 `/Annots` (`/Highlight`, `/Ink`) + `/AP` appearance streams and overwrite the **original PDF file atomically** (`temp file in same dir -> fsync -> rename`).

## Directory & File Map

### Passwords and tab isolation
- `src/core/pdfLoader.ts` forwards PDF.js password requests to `src/components/PasswordDialog.tsx`. Each pending open gets its own callback. Protected PDFs render with native appearances in read-only mode, without editor hydration or writes.
- `src/core/pdfPassword.ts` loads LibPDF only for explicit password removal. Require successful authentication and owner or modify access. Open a separate editable tab without the source handle or automatic browser storage. `tests/pdfPassword.test.ts` covers these checks and input preservation.
- `src/components/Toolbar.tsx` groups the brand menu into document commands, view, storage, help and reset. Dismiss open menus in the capture phase of pointerdown. The workspace must use distinct React keys for documents and covers, even for one tab. Shared keys orphaned whiteboard elements when switching tabs.

### Workspace navigation
- Split panes in `src/App.tsx` reuse each document's PDF.js proxy or infinite board. The tab strip keeps the pair together in physical pane order when visiting other tabs. Focus the other pane via its tab or canvas. Divider movement preserves zoom and board camera.
- The annotation dock has a pointer and keyboard move grip. Double-click or press Home on the grip to return to its configured edge. The board background extends behind the top dock.
- `src/components/BoardPdfImport.tsx` reads selected ranges using PDF.js file-range transport, renders one canvas at a time and places independent JPEG stamps in board coordinates. A batch shares a 32-megapixel raster budget, a 1600-pixel maximum edge and a 24 MiB encoded limit. Offscreen board images are unmounted. Cancel discards an unfinished batch.
- New notebook pages carry a sheet ID and paper settings. An Info manifest restores generated sheet controls on reopen. Ordinary source pages do not offer color or texture editing.
- `PageChoices.tsx` renders eight bounded thumbnails at a time. `UpdateNotice.tsx` checks waiting service workers and desktop GitHub releases. The releases target opens a fixed download URL via the existing native link handler.
- Home clears the active tab selection. Gap inputs use private text annotations in /EFMarginData and preserve page dimensions. Page backgrounds use vector textures and color, with a multiply blend for existing PDF content. Split tabs support focus switching, a draggable divider and context menus.

### PDF tools and workspace
- `src/components/PdfTools.tsx` — Shared 12-tool grid on Home and in the editor, file and range controls, export options and separate destructive confirmations. Add pages reuses PaperDialog.
- `src/core/pdfTools.ts` — Local page assembly, ordered ranges, split, merge, conversion from images, numbering, watermarking and lossless object stream compression. Page assembly remaps margin data, assigns fresh IDs on duplicates and declines interactive forms.
- `src/core/exportFile.ts` — Explicit PDF export or PDF.js rendering of a selected page to PNG/JPEG. Desktop `src-tauri/src/lib.rs` handles raw `export_page_image` with a native picker, PNG/JPEG header and extension checks and atomic write. Export keeps the current save target.
- `src/core/pdfSerializer.ts` — Native arrow line endings and optional expanded export. Translate page content and annotation geometry into a wider page for external viewers. Normal saves retain private margins.
- `src/components/useZenMode.ts` — Browser and Tauri fullscreen, compact fallback, keeps tabs visible. Only leave fullscreen automatically if Zen entered it.
- `src/App.tsx` — Wait for hydration before export or clearing. Reset restores the opening snapshot, including original annotations, paper and page order. Clear removes editable annotations and records third-party deletion keys. Both use normal undo and autosave handling.
- `tests/workspace.test.ts` — Tool defaults, cover toggling, arrows, expanded export, ranges and PDF tool results.

### Notebook and whiteboard editing
- `src/core/paper.ts` — Blank, lined, grid and dot templates, CSS preview, board metadata validation and inserted page mapping. `PageSizePt.sourceNumber` tracks the original PDF.js page. Generated pages have a `paper` and `sheetId`. Page numbers remain one-based in the UI.
- `src/core/pdfPaper.ts` — New document construction, vector tiling patterns, resizing whiteboard export pages and replacement of generated background streams.
- `src/components/PaperDialog.tsx` — Shared modal, + tab chooser, new PDF, page insertion and board background settings. The sample remains available through the optional tour.
- `src/core/board.ts` and `src/components/Whiteboard.tsx` — Infinite camera with PDF-point projection, fit to drawing, wheel/touch navigation and a bounded rendering window using PdfPageView and the existing annotation tools.
- `src/core/markdown.ts` and `src/components/MarkdownDialog.tsx` — Marked lexer to plain text and styled runs, no HTML rendering. Markdown source round-trips through /EFMarkdown until direct formatted editing. Text dropdown starts placement.
- `src/components/AreaHighlighter.tsx` and `SelectionPopover.tsx` — Side-margin highlights and linked comments. On-page highlights store a comment in /Contents and the selection in /EFQuote. Margin highlights use /EFMarginData. White margins and decimal pen widths are per document.
- `tests/notebook.test.ts` — Page insertion and links, replay safety, Markdown, margin notes, pen widths, negative coordinates and board persistence.

### Implemented (M0–M7)
- `LICENSE` — GNU General Public License v3.0 (`GPL-3.0-only`).
- `CONTRIBUTING.md` — Open-source contribution guide & invariants checklist.
- `DETAILS.md` — This master context file (keep updated when files/architecture change).
- `AGENTS.md` — Session bootstrap rules & strict invariants for AI agents.
- `README.md` — User quick-start, cross-platform downloads, web/extension builds, shortcuts, and GPL-3.0 info.
- `package.json` — Scripts (`dev`, `build:web`, `build:extensions`, `tauri:build`, `tauri:build:appimage`, `typecheck`, `test`, `gen-icons`), dependencies (`react`, ProseMirror, `pdfjs-dist`, `pdf-lib`, `@pdf-lib/fontkit`, `perfect-freehand`, `@tauri-apps/api`). Electron removed.
- `tsconfig.json` / `vite.config.ts` / `vitest.config.ts` / `index.html` — Bundler (`comfypdf-pdfjs-assets` copies `cmaps/`, `standard_fonts/`, and `samples/welcome.pdf` into `dist/`), test runner, and entry HTML with CSP.
- `.github/workflows/` — `ci.yml` (typecheck/tests/web/extensions/Rust), `pages.yml` (GitHub Pages web deploy), `release.yml` (Windows/macOS/Linux desktop matrix + web & extension release archives).
- `extension/` — MV3 `manifest.chromium.json`, `manifest.firefox.json`, and shared `background.js` (toolbar launch + *"Open in ComfyPDF"* context menu).
- `docs/EDGE_PDF_SCIENCE.md` — Legal clean-room analysis of Chromium/Edge PDF viewer mechanics & physics.
- `docs/HOSTING_AND_PUBLISHING.md` — What to push to GitHub, web hosting, cross-platform CI releases, and Chrome/Edge/Firefox store submission guide.
- `docs/screenshots/` — Live editor captures in macOS-style frames (`hero-dark.png`, `editor-light.png`, `split-workspace.png`, `whiteboard-import.png`) and phone layouts (`mobile.png`) for `README.md`. The illustrated journal is a screenshot fixture.
- `docs/ARCHITECTURE.md` — Module boundaries, Tauri IPC contract, web storage, coordinate spaces, and undo/autosave flow.
- `docs/ROADMAP.md` — Phased milestones (M0–M7) with completion status.
- `scripts/build-extensions.mjs` — Packages `dist/` into `dist-ext-chromium/`, `dist-ext-firefox/`, and `release/comfypdf-{chromium,firefox}-ext.zip` (strips meta CSP so MV3 manifest CSP applies).
- `scripts/inspect-pdf-annots.mjs` — CLI to inspect `/Annots` dictionaries of edited PDFs.
- `scripts/generate-sample-pdf.mjs` — Generates `samples/welcome.pdf` with native annotations.
- `samples/welcome.pdf` — 3-page sample PDF with 1 native `/Highlight` and 1 native `/Ink` annotation.
- `src/types/annotations.ts` — Annotation models (`SIDE_MARGIN_PT`, `ThemeMode`, `ToolMode`, `ShapeAnnotation`, `NoteAnnotation`, `TextAnnotation`, `TextRun`, `ImageAnnotation`, `HighlightAnnotation`, `InkAnnotation`) + light ink swatch for dark gray side gutters.
- `src/types/tabs.ts` — Multi-tab state (`PdfTabState`, `HistorySnapshot`, `preFitZoom`, per-tab `settings: DocumentSettings`, cached `outline` & `metadata`).
- `src/core/base64.ts` — Pure chunked Uint8Array <-> Base64 helpers shared by `fileAdapter` and `/Stamp` image serialization.
- `src/core/coords.ts` — Zoom clamping, `stageGutter` and `fitPageZoom` for the responsive stage, `computeFocalScroll`, centered-page `computeCenteredPageFocalScroll` (supporting distinct `oldPadLeft`), `computeZoomPreviewTransform` (zero-snap GPU zoom preview), PDF 72-DPI transforms, `mergeLineRects`, `screenRectToPdfQuad`.
- `src/core/spoilerCovers.ts` — Tab-local cover geometry and show/hide logic. The app ignores legacy global cover storage.
- `src/core/imageUtils.ts` — PNG/JPEG passthrough & WebP/GIF/BMP-to-PNG normalization plus default PDF placement math.
- `src/core/inkMath.ts` — Coalesced pointer extraction, `buildPenCursorCss`, `perfect-freehand` polygons, hit-testing (ink/highlight/text/shape/note/image), `clipStrokeByCircle`, `applyPartialEraseToAnnotations`.
- `src/core/annotationData.ts` — Lightweight margin geometry and single-pass annotation token scanner shared by renderer and worker.
- `src/core/pdfFontNames.ts` — Repairs double-escaped glyph, font and encoding names in parsed font dictionaries. The serializer worker prepares a display copy for matching PDFs and normalizes names on saves to protect lowercase escapes.
- `src/core/textRuns.ts` — Text style defaults, consecutive UTF-16 style ranges and validation of mixed formatting loaded from PDF files.
- `src/core/pdfSerializer.ts` — `pdf-lib` reader/writer for `/Highlight`, `/Ink`, `/FreeText`, `/Square`, `/Circle`, `/Line`, `/Text`, and `ef-` `/Stamp` images + `/AP` streams + `ef-` deduplication + private Catalog `/EFMarginData` flate JSON stream for out-of-page margin items (`isMarginAnnotation`). Mixed `/FreeText` stores full text in `/Contents`, validated style ranges in `/EFTextRuns` and visible styled lines in `/AP`. Large strings are decoded without spreading onto the JS stack. Loads fontkit on demand to subset bundled TrueType faces in PDF appearances and stores note typography in `/EFFontFamily` and `/EFFontSize`.
- `src/workers/pdfSerializer.worker.ts` — Dedicated Web Worker executing `readAnnotationsFromPdf` and `writeAnnotationsToPdf` off the main UI thread with zero-copy transferable `ArrayBuffer` responses.
- `src/core/pdfSerializerClient.ts` — Promise RPC client (`readAnnotationsOffThread`, `writeAnnotationsOffThread`, `hasPotentialEditableAnnotations`) with 4s idle worker termination to return JSC heap pages to Linux, transferable buffers, crash recovery and a dynamically imported fallback. Scans of 4 MiB or larger run in the worker.
- `src/core/pdfLoader.ts` — Isolated per-tab `PDFWorker` (`loadPdfDocument`, `destroyPdfDocument`), `shouldUseVectorFontPaths` (`disableFontFace: true`, `useSystemFonts: false` on WebKit2GTK/Tauri to eliminate `☒` tofu ligature boxes via exact Path2D glyphs), bundled `cMapUrl`/`standardFontDataUrl`, safe `pdfBytes.slice()` load, and O(1) `getInitialPageSizes`.
- `src/core/pdfSearch.ts` — Cancellable, sequential PDF.js text search with progressive page counts, literal matching across text items and line breaks, and UTF-16 ranges for visible highlights.
- `src/core/pdfMetadata.ts` — `extractPdfMetadata`, `extractPdfOutline` (chapters/TOC tree), `formatFileSize`, `formatPdfInfoDate`, `formatPageDimensions`.
- `src/core/preferences.ts` — Validated `localStorage` persistence: global app chrome (`edgeflow.preferences.v1` for dock layout, `theme`, and `autosaveOptIn`, default false), `resolveMarginTextColor` (adaptive monochrome margin text polarity for dark/light mode), plus LRU-capped (200) per-PDF settings (`edgeflow.docSettings.v1` keyed by `path:`/`name:` for zoom, page, scroll position, side margins, sidebar open/tab, and legacy styles). Shared tool defaults in `comfypdf.annotationDefaults.v1` take priority across tabs and restarts.
- `src/core/shapeGeometry.ts` — Shape hit-testing, move/8-handle resize, 45° line snap, `straightLinePoints` (Shift+Pen).
- `src/core/textSelectionGuard.ts` — Clean-room PDF.js `.endOfContent` `selectionchange` boundary guard preventing drag-selection across empty page whitespace from selecting the whole PDF, plus NUL-byte copy sanitization.
- `src/core/windowControls.ts` — Tauri v2 client-side window control bridge (`startWindowDrag`, `startWindowResize`, `minimizeWindow`, `toggleMaximizeWindow`, `setWindowAlwaysOnTop`, `resizeWindowPreset`, `centerWindow`, `closeWindow`).
- `src/core/fileAdapter.ts` — Unified adapter for Tauri v2 raw binary IPC, Browser File System Access API (with `readwrite` permission verification), opt-in IndexedDB persistent storage (`browser-idb`), `?src=` URL loader for browser extension context menus, `decodeFileUriList`, and drag-drop listeners.
- `src/core/webStorage.ts` — Opt-in web/extension persistent storage (`folio.webStorageConsent.v1`, `navigator.storage.persist()`, `FileSystemFileHandle` permission check, IndexedDB `folio-pdf-web-storage` CRUD).
- `src/main.tsx` / `src/index.css` — Monochrome light and dark CSS tokens (`[data-theme='light']`) for the app, workspace, surfaces, controls, focus and status states, integrated window title/tab bar + right-click window menu + 8-edge resize grips, Chapters/Metadata sidebar, loading overlay, strict `user-select` textLayer rules, transparent no-box margin text, `overflow-anchor: none` viewport, centered floating top and bottom docks, responsive flyouts and welcome shortcuts.
- `src/components/ConfirmExitDialog.tsx` — Exit/close confirmation modal for unsaved files (`Save & Exit`, `Don't Save`, `Cancel`) and saved tabs closed via `Ctrl+W` (`Close Tab`, `Cancel`).
- `src/components/WebStorageDialog.tsx` — Browser storage permission prompt opened explicitly from the welcome screen or More. Independent of autosave.
- `src/components/ErrorBoundary.tsx` — Top-level crash recovery boundary preventing unhandled errors from blanking the window.
- `src/components/LoadingOverlay.tsx` — PDF progress display with turning pages, reduced-motion support, filename, stage, size, and reported progress.
- `src/components/PdfFindBar.tsx` — Find in PDF (`Ctrl/Cmd+F` or More), debounced queries and previous/next navigation. Closing Find or switching tabs discards the in-memory page text cache.
- `src/components/pdfFindHighlights.ts` — Measures DOM ranges on rendered text layers and paints temporary, non-interactive highlights. `PdfViewport` mounts distant matches and scrolls to the active match once.
- `src/components/PdfSidebar.tsx` — Collapsible left sidebar (`Ctrl+B`) with searchable recursive **Chapters** (TOC) tree (collapsed by default; expands only the clicked chapter, resets on tab switch) and **Info** (PDF metadata) inspector.
- `src/components/TabBar.tsx` — Integrated desktop window title & multi-PDF tab bar: click-and-drag move, double-click maximize, top-left/right-click Window Menu (Minimize, Maximize/Restore, Always on Top, Resize Presets, Center, Close), browser-style `+` button beside last tab, and Minimize/Maximize/Close buttons.
- `src/components/WindowResizeHandles.tsx` — 8-direction (`N/S/E/W/NW/NE/SW/SE`) client-side resize grips for Wayland/Hyprland & X11 frameless resizing.
- `src/components/Toolbar.tsx` — ComfyPDF menu, document navigation, file actions and Zen live on TabBar. The floating bar contains editing tools and study covers. The menu includes save preferences, clear/reset, appearance and bug reporting.
- `src/components/SpoilerCoverLayer.tsx` — Floating plain-rectangle study cover overlay (move, 8-edge resize, right-click menu for Lock/Click-Through/Curtain/Color/Opacity/Duplicate/Hide, `Arrow`/`Shift+Arrow`/`Ctrl+Arrow`/`Esc`).
- `src/components/StartTour.tsx` — Optional six-step walkthrough anchored to the current toolbar, offered on the welcome screen until first use (`folio.tour.seen.v1`) and replayable from More. Launching without a document opens the bundled sample.
- `src/components/useAnnotationPopover.ts` — Places text formatting and note controls inside the visible PDF viewport and accounts for the bottom dock.
- `src/components/FontControls.tsx` — Shared font selector, preset menu and editable 6–144 pt decimal input for toolbar defaults, selected text and individual notes. The text and note defaults are independent per PDF.
- `src/components/TextAnnotBox.tsx` — Click to edit borderless `/FreeText`, with a floating move grip, width handle, scrollable large-text editing, page overflow notice and theme-adaptive margin colors.
- `src/components/textEditor.ts` — ProseMirror single-block text editor, plain-text paste, selection and caret formatting, keyboard shortcuts, local typing history and conversion to PDF text runs.
- `src/components/StickyNotePin.tsx` — Draggable `/Text` pin with a themed editor and per-note family and size controls. Moving the pin or header previews locally and commits once on release.
- `src/components/ImageAnnotBox.tsx` — Draggable/resizable `/Stamp` image overlay with aspect-locked corners and delete handle.
- `src/components/PdfViewport.tsx` — True O(log N) windowed DOM virtualizer (`1800px` mount / `1200px` render overscan, ~6–8 mounted `PdfPageView` slots with exact flex-compensated top/bottom spacers), rAF zero-re-render dead-center GPU focal zoom (`computeZoomPreviewTransform` + atomic scroll commit), one-shot tab-scoped `jumpRequest` (`lastHandledJumpSeqRef`), stable `useCallback` props, per-tab scroll restoration, text-selection quad snapping, popover orchestration, PDF/image drop target resolution.
- `src/components/PdfPageView.tsx` — `React.memo`-wrapped stacked PDF canvas (`AnnotationMode.DISABLE`, minimum 2× supersampled rasterization via `computePdfCanvasDpr` capped at 2.5× / 16.7M pixels, lazy mixed-orientation dimension reporting, deterministic offscreen surface & `page.cleanup()` release, 140 ms deferred `TextLayer`) + click-to-select shapes before moving or resizing in Select mode, per-stroke `WeakMap` SVG path cache + rAF live ink/shape coalescing + expanded-gutter surfaces (`marginPt`) + `.endOfContent` selection guard + `ImageAnnotBox`/`TextAnnotBox`/`StickyNotePin`.
- `src/components/SelectionPopover.tsx` — Floating mini-toolbar (`Highlight` swatches + `Copy`, and recolor/remove on existing highlights).
- `src/App.tsx` — Multi-tab lifecycle, instant O(1) Page-1 open + original bytes from `pdfDoc.getData()` on save for evicted desktop PDFs of at least 64 MiB + delayed background worker hydration/TOC/metadata, off-thread 1500 ms debounced in-place autosave (`useObjectStreams: false`), per-PDF persisted reading/tool settings (`edgeflow.docSettings.v1`, flushed on close/unload), auto-return to Select after placing text, a Note or a Shape, session-only Spoiler Covers scoped to each tab (`Ctrl+Alt+H`, `Ctrl+Alt+U`), universal window-wide drag-and-drop, shortcuts (`Ctrl+B`, `Ctrl+W`, `Ctrl+Tab`, `V/H/D/T/S/N/I/E`).
- `tests/` — Vitest suites (`textEditor.test.ts`, `coords.test.ts`, `inkMath.test.ts`, `pdfLoader.test.ts`, `pdfSearch.test.ts`, `pdfSerializer.test.ts`, `fileAdapter.test.ts`, `preferencesAndMeta.test.ts`, `shapeGeometry.test.ts`, `spoilerCovers.test.ts`, `webStorage.test.ts`, `stress.test.ts`).
- `src-tauri/` — Tauri v2 native Rust shell (`comfypdf` / `comfypdf_lib`, `io.github.indeedsunil.foliopdf`, `targets: "all"`): `Cargo.toml` (`GPL-3.0-only`), `tauri.conf.json` (`decorations: false`), `capabilities/default.json` (`core:window:allow-*`), `src/main.rs` (native GPU-composited entry), `src/lib.rs` (session file grants, borrowed raw IPC bodies, close-flush guard, `app_handle().emit` drag-drop), `src/file_service.rs` (`stat_pdf_file`, `read_raw_bytes`, atomic `temp -> sync_all -> rename` + mtime conflict + Rust tests), `icons/` (`16`, `32`, `48`, `128`, `128@2x`, `icon.png`, `icon.ico`, `icon.icns`).
- `scripts/run-tauri.mjs` — Runs `cargo`/`tauri` with `RUSTUP_HOME`/`CARGO_HOME`/`XDG_CACHE_HOME` pinned to `./.toolchain/` (workspace-local Rust, gitignored).
- `public/manifest.webmanifest` and `public/pwa/` — Relative standalone PWA manifest, 192/512px icons, 512px maskable icon and 180px Apple touch icon. Regenerate with `npm run gen-icons`.
- `scripts/service-worker.js` — Template emitted by `vite.config.ts` as versioned `dist/sw.js` after PDF.js asset copying. Only built-in assets and the sample PDF enter the offline cache. Excluded from extension packaging.
- `src/components/InstallApp.tsx` — Web-only service worker registration and install prompt or platform instructions in More.
- `src/bug-report.json` — Built-in bug, project and review links. Native `open_bug_report` accepts only `email`, `github`, `project` and `review`. The reporter chooses whether to send or post.
- `src/mark.svg` — Monochrome smiling page master for ComfyPDF. Run `npm run gen-icons` after changing it, then `npm run gen-sample` to refresh the logo in the sample PDF.
- `src/favicon.svg` — Generated coral app icon used for the favicon, launch screen, welcome artwork and desktop window menu.
- `scripts/generate-icons.mjs` — Uses the installed Tauri CLI to rasterize `src/favicon.svg` for the desktop and extension icons (`PNG`, `ICO`, `ICNS`).
- `src/fonts/fonts.css` and `src/fonts/*.ttf` — 18 offline Latin faces for DM Sans, Lora, Playfair Display, IBM Plex Mono and Caveat. Shared by CSS and the PDF worker. Decompressed from Fontsource WOFF2 files (DM Sans 6.0.0, others 6.0.1) with `wawoff2`. Each family's SIL license is in `public/fonts/<family>-OFL.txt`.
- `public/fonts/geist-latin.woff2` and `public/fonts/geist-OFL.txt` — Offline Geist Sans UI font and SIL license from `@fontsource-variable/geist` 6.0.1.

## Data Model & Critical Invariants
1. **Canonical Coordinate Space:** All stored annotation coordinates (`quads`, `strokes`) MUST be in **PDF user-space points (72 DPI, origin at bottom-left of each unscaled page)** so zoom/DPI changes never drift annotations.
2. **Idempotent Autosave (`/NM` prefix `ef-`):** `writeAnnotationsToPdf` replaces editable `ef-` annotations and entries in `deletedKeys`, reclaiming only detached objects. Saves wait for hydration and use the original loaded revision so undo can restore native annotations. This prevents duplicate annotations across repeated autosaves while preserving links, forms, and third-party annotations.
3. **PDF.js Buffer Safety:** `pdfjsLib.getDocument({ data })` transfers/detaches the passed `ArrayBuffer` to its worker. **Always pass `pdfBytes.slice()`** so the canonical `pdfBytes` held for `pdf-lib` saving stays intact.
4. **Atomic In-Place Save:** `atomicSavePdfInPlace` writes to a hidden `.tmp` sibling in the same directory, calls `fsync`, preserves file mode, and atomically `rename()`s over the original path. Never save while `isDrawing` is active; defer until `pointerup`.

## Commands
- `npm run dev` — Vite web dev server (`http://localhost:5173`).
- `npm run build:web` — Production static web bundle (`dist/`).
- `npm run build:extensions` — Build Chromium & Firefox MV3 extensions (`dist-ext-*/` & `release/*.zip`).
- `npm run tauri:test` — Rust unit tests for `src-tauri/` (uses `./.toolchain/`).
- `npm run tauri:dev` — Tauri dev window.
- `npm run tauri:build:appimage` — Release binary + Linux AppImage in `src-tauri/target/release/bundle/appimage/`.
- `npm run typecheck` — Strict TypeScript check (`tsc --noEmit`).
- `npm test` — Run all Vitest suites. Use Node 22.12+ on the 22.x line, 24.x or 26+.
- `npm run gen-icons` — Generate desktop & extension icons (`PNG`, `ICO`, `ICNS`).
- `npm run gen-sample` — Generate `samples/welcome.pdf`.
- `npm run inspect-pdf -- <file.pdf>` — Inspect PDF `/Annots` dictionaries.

## Current Milestone Status
- [x] ComfyPDF v0.8.0 — Movable dock, paired split tabs, continuous board backgrounds, generated-sheet paper controls, and PDF page import with updated README captures.
- [x] ComfyPDF v0.6.0 — Password prompts, permission-aware password removal, categorized menus, whiteboard tab isolation, Zen mode, PDF tools, arrows, per-tab covers, export and confirmed resets.
- [x] ComfyPDF v0.7.0 — Custom page and whiteboard colors/textures, browser-style tab split and cycling, explicit autosave state in the tab bar, page-gap notes, focused PDF tools, F11 Zen mode, update notices and grouped tool previews.
- [x] Notebook and whiteboard milestone — New and insertable templates, white margins, edge highlights, linked highlight notes, Markdown, custom draw widths and reusable infinite whiteboards.
- [x] M0: Project setup, token-saving docs, legal clean-room study, PDF inspector (Complete)
- [x] M1: Minimal Electron + Vite shell, atomic in-place file service, virtualized viewport & compositor focal zoom (Complete)
- [x] M2: Aligned text layer, text-snapped highlighter & floating selection popover (Complete)
- [x] M3: Coalesced-pointer "wet ink" & 1-touch vector stroke eraser (Complete)
- [x] M4: Native ISO 32000 PDF round-trip, 1500 ms debounced autosave & full Vitest verification (Complete)
- [x] M5: Multi-tab PDFs, dual Stroke/Partial vector eraser & responsive UI (Complete)
- [x] M5.5: Native `/FreeText` (Bold/Italic/Underline, Sans/Serif/Mono), decluttered bar (`⋮` menu), Fit-Width toggle fix & Bottom Floating Dock (Complete)
- [x] M5.6: Crisp pixel-snapped Bottom Dock, Edge pen-nib cursor, native Shapes (`/Square`, `/Circle`, `/Line`) & Sticky Notes (`/Text`) (Complete)
- [x] M6: Tauri v2 native Rust shell (`src-tauri/`, ~4.5 MB binary) & Linux AppImage (~108 MB) (Complete; Windows `.exe` not built)
- [x] M6.5: Movable/resizable shapes, `/Stamp` image annotations, 260 pt private `/EFMarginData` side-margin gutters, exit confirmation & 7-PDF stress suite (Complete)
- [x] M6.6: Large-PDF fast startup + loading screen, off-thread `pdfSerializer.worker.ts` + raw binary Tauri IPC, WebKitGTK VRAM/scroll crash hardening, universal drag-and-drop, Chapters/Metadata sidebar, browser-style `+` tab button & persisted preferences (Complete)
- [x] M6.7: Wayland/Hyprland client-side window chrome (drag, min/max/close, right-click window menu, 8-edge resize grips), isolated per-tab `PDFWorker`s, `>= 64 MB` idle buffer eviction, true O(log N) windowed DOM virtualization & `.endOfContent` text-selection fix (Complete)
- [x] M6.8: Restored WebKit2GTK GPU compositing, centered-page focal zoom fix (`computeCenteredPageFocalScroll`), per-stroke `WeakMap` path cache + rAF live ink coalescing + deferred `TextLayer` + `React.memo(PdfPageView)` + wider pre-render overscan, lightweight built-in Spoiler Cover study overlay, responsive toolbar wrapping fix, initial rebrand, real screenshots & README, and Git initialization (Complete)
- [x] M6.9: UX polish — collapsed-by-default Chapters outline (single-chapter expand), one-shot tab-scoped chapter jump fix, per-PDF persisted settings (`edgeflow.docSettings.v1`, LRU 200), and auto-return to Select tool after placing one Note or Shape (Complete)
- [x] M6.10: Dark/Light theme, borderless theme-adaptive margin text, smooth zero-snap centered zoom (`computeZoomPreviewTransform`), WebKit2GTK vector font paths + bundled CMaps/standard fonts (fixes `☒` tofu glyphs), 2× minimum PDF supersampling for crisp text, and `Ctrl+W` close-tab confirmation (Complete)
- [x] M6.11: Save integrity, desktop file and renderer isolation, annotation validation, worker cleanup, lazy serializer fallback, dependency updates and desktop smoke tests.
- [x] M7: Open-source GPL-3.0 release — removed Electron, web app with opt-in persistent IndexedDB storage & permission dialog, Chromium & Firefox MV3 extensions, cross-platform GitHub Actions CI/Release/Pages workflows, `CONTRIBUTING.md` & hosting guide (Complete)
- [x] M7 editing update — Lock text and shapes until clicked, apply inline styles to selected text, support large multiline pastes and preserve mixed styles on repeated saves.
- [x] M7 typography update — Custom point sizes, five new offline font families, embedded PDF text appearances and sticky note typography with independent defaults.
- [x] M7 mobile web update — Per-tab viewport width measurement and automatic fit on narrow screens, safe-area insets, horizontally scrollable annotation tools, compact landscape dock, touch selection and tour positioning. Page coordinates and save formats are unchanged.
- [x] M7 ComfyPDF release branding — Renamed the UI, packages, extension actions and release archives. Retained the original Tauri identifier, Firefox add-on ID, browser storage keys and PDF metadata keys for compatibility.
- [x] ComfyPDF v0.2.0 — Refreshed README screenshots, added email bug reports and synchronized package, Tauri, Cargo and extension versions for the tagged release.
- [x] ComfyPDF v0.2.1 — Removed the duplicate dock Open button, kept the tab + and welcome actions, moved theme selection into More, added the bug icon and updated the README screenshots.
- [x] ComfyPDF v0.3.0 — Installable mobile and desktop web app, offline asset cache, autosave off by default and explicit choices persisted across launches. Ignore the old automatically written autosave field once on upgrade.
- [x] ComfyPDF v0.5.0 — `src/components/AreaHighlighter.tsx` handles drags outside selectable text in Highlight mode. It shares the existing highlight commit and persistence path. More includes GitHub and email review links.
- [x] ComfyPDF v0.4.0 — Find in PDF across virtualized pages with Ctrl/Cmd+F, temporary match highlights, and previous/next navigation.
