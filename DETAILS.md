# Folio PDF — Project Context & Quick Reference

Read this file first in any new session. It is the single source of truth for file layout, invariants, coordinate math, and commands so you do not need to scan the whole repository.

## Goal & Core Principles
- **Fast, Portable PDF Editing UX:** Clean-room Electron / Tauri v2 + React + TypeScript PDF editor with:
  1. **Compositor-first focal zoom:** `Ctrl+Wheel` / trackpad pinch applies instant GPU CSS `transform: scale(...)` anchored at the cursor, then commits crisp hi-DPI rasterization after 140 ms settle.
  2. **Virtualized viewport:** Only visible pages ± 2 buffer pages mount heavy canvases (`IntersectionObserver`).
  3. **Wet ink + vector eraser:** `PointerEvent.getCoalescedEvents()` + `perfect-freehand` pressure/velocity splines; eraser deletes entire vector strokes/highlights on contact via AABB + point-to-segment hit testing.
  4. **Text-snapped highlighting:** Snaps DOM selection rects (`mergeLineRects`) to ISO 32000 `QuadPoints` rendered with `mix-blend-mode: multiply`, plus floating selection popover.
- **In-Place Original-File Saving & Autosave:** Never create `file (1).pdf` duplicates like browser downloads. Always serialize standard ISO 32000 `/Annots` (`/Highlight`, `/Ink`) + `/AP` appearance streams and overwrite the **original PDF file atomically** (`temp file in same dir -> fsync -> rename`).

## Directory & File Map

### Implemented (M0–M5)
- `DETAILS.md` — This master context file (keep updated when files/architecture change).
- `AGENTS.md` — Session bootstrap rules & strict invariants for AI agents.
- `README.md` — User quick-start, shortcuts, and legal study workflow.
- `package.json` — Scripts, dependencies (`react`, `pdfjs-dist`, `pdf-lib`, `perfect-freehand`, `electron`), and `electron-builder` targets.
- `tsconfig.json` / `tsconfig.electron.json` — TypeScript configs for Vite web/tests and Electron CommonJS output.
- `vite.config.ts` / `vitest.config.ts` / `index.html` — Bundler (with `folio-pdfjs-assets` plugin copying `cmaps/` & `standard_fonts/` into `dist/pdfjs/`), test runner, and entry HTML with CSP.
- `docs/EDGE_PDF_SCIENCE.md` — Legal clean-room analysis of Chromium/Edge PDF viewer mechanics & physics.
- `docs/screenshots/` — Real app screenshots (`workspace.png`, `sidebar-and-cover.png`, `responsive-toolbar.png`) embedded in `README.md`.
- `docs/ARCHITECTURE.md` — Module boundaries, IPC contract, coordinate spaces, and undo/autosave flow.
- `docs/ROADMAP.md` — Phased milestones (M0–M5) with completion status.
- `scripts/smoke-electron.cjs` — Disposable desktop profile and fixture for testing CLI open, two independent touch strokes, deferred autosave, undo/redo, close confirmation and reopening. Pass `--large` for a 65 MiB fixture.
- `scripts/inspect-pdf-annots.mjs` — CLI to inspect `/Annots` dictionaries of Edge- or app-edited PDFs.
- `scripts/generate-sample-pdf.mjs` — Generates `samples/welcome.pdf` with native annotations.
- `scripts/postbuild-electron.mjs` — Writes `dist-electron/package.json` (`{ "type": "commonjs" }`) for Electron CJS loading.
- `samples/welcome.pdf` — 3-page sample PDF with 1 native `/Highlight` and 1 native `/Ink` annotation.
- `electron/fileService.ts` — Pure Node.js atomic in-place PDF reader/writer (`fsync` + `rename` + `FileConflictError`).
- `electron/main.ts` / `electron/preload.ts` — Sandboxed Electron window, main-frame IPC checks, session file grants, CLI opening, close-flush guard and `pdf:open-drop` through preload `openDrop(File)`.
- `src/types/annotations.ts` — Annotation models (`SIDE_MARGIN_PT`, `ThemeMode`, `ToolMode`, `ShapeAnnotation`, `NoteAnnotation`, `TextAnnotation`, `ImageAnnotation`, `HighlightAnnotation`, `InkAnnotation`) + light ink swatch for dark gray side gutters.
- `src/types/tabs.ts` — Multi-tab state (`PdfTabState`, `HistorySnapshot`, `preFitZoom`, per-tab `settings: DocumentSettings`, cached `outline` & `metadata`).
- `src/types/electron.d.ts` — Typed `window.edgePdf` bridge.
- `src/core/base64.ts` — Pure chunked Uint8Array <-> Base64 helpers shared by `fileAdapter` and `/Stamp` image serialization.
- `src/core/coords.ts` — Zoom clamping, `computeFocalScroll`, centered-page `computeCenteredPageFocalScroll` (supporting distinct `oldPadLeft`), `computeZoomPreviewTransform` (zero-snap GPU zoom preview), PDF 72-DPI transforms, `mergeLineRects`, `screenRectToPdfQuad`.
- `src/core/spoilerCovers.ts` — Lightweight study spoiler-cover state/geometry/persistence (`edgeflow.spoilerCovers.v1`, `#303030` default, curtain mode, move/edge-resize clamping).
- `src/core/imageUtils.ts` — PNG/JPEG passthrough & WebP/GIF/BMP-to-PNG normalization plus default PDF placement math.
- `src/core/inkMath.ts` — Coalesced pointer extraction, `buildPenCursorCss`, `perfect-freehand` polygons, hit-testing (ink/highlight/text/shape/note/image), `clipStrokeByCircle`, `applyPartialEraseToAnnotations`.
- `src/core/annotationData.ts` — Lightweight margin geometry and single-pass annotation token scanner shared by renderer and worker.
- `src/core/pdfFontNames.ts` — Repairs double-escaped glyph, font and encoding names in parsed font dictionaries. The serializer worker prepares a display copy for matching PDFs and normalizes names on saves to protect lowercase escapes.
- `src/core/pdfSerializer.ts` — `pdf-lib` reader/writer for `/Highlight`, `/Ink`, `/FreeText`, `/Square`, `/Circle`, `/Line`, `/Text`, and `ef-` `/Stamp` images + `/AP` streams + `ef-` deduplication + private Catalog `/EFMarginData` flate JSON stream for out-of-page margin items (`isMarginAnnotation`).
- `src/workers/pdfSerializer.worker.ts` — Dedicated Web Worker executing `readAnnotationsFromPdf` and `writeAnnotationsToPdf` off the main UI thread with zero-copy transferable `ArrayBuffer` responses.
- `src/core/pdfSerializerClient.ts` — Promise RPC client (`readAnnotationsOffThread`, `writeAnnotationsOffThread`, `hasPotentialEditableAnnotations`) with 4s idle worker termination to return JSC heap pages to Linux, transferable buffers, crash recovery and a dynamically imported fallback. Scans of 4 MiB or larger run in the worker.
- `src/core/pdfLoader.ts` — Isolated per-tab `PDFWorker` (`loadPdfDocument`, `destroyPdfDocument`), `shouldUseVectorFontPaths` (`disableFontFace: true`, `useSystemFonts: false` on WebKit2GTK/Tauri to eliminate `☒` tofu ligature boxes via exact Path2D glyphs), bundled `cMapUrl`/`standardFontDataUrl`, safe `pdfBytes.slice()` load, and O(1) `getInitialPageSizes`.
- `src/core/pdfMetadata.ts` — `extractPdfMetadata`, `extractPdfOutline` (chapters/TOC tree), `formatFileSize`, `formatPdfInfoDate`, `formatPageDimensions`.
- `src/core/preferences.ts` — Validated `localStorage` persistence: global app chrome (`edgeflow.preferences.v1` for dock layout, `theme`, & autosave), `resolveMarginTextColor` (adaptive monochrome margin text polarity for dark/light mode), plus LRU-capped (200) per-PDF settings (`edgeflow.docSettings.v1` keyed by `path:`/`name:` for zoom, page, scroll position, side margins, sidebar open/tab, and tool colors/widths/styles).
- `src/core/shapeGeometry.ts` — Shape hit-testing, move/8-handle resize, 45° line snap, `straightLinePoints` (Shift+Pen).
- `src/core/textSelectionGuard.ts` — Clean-room PDF.js `.endOfContent` `selectionchange` boundary guard preventing drag-selection across empty page whitespace from selecting the whole PDF, plus NUL-byte copy sanitization.
- `src/core/windowControls.ts` — Tauri v2 client-side window control bridge (`startWindowDrag`, `startWindowResize`, `minimizeWindow`, `toggleMaximizeWindow`, `setWindowAlwaysOnTop`, `resizeWindowPreset`, `centerWindow`, `closeWindow`).
- `src/core/fileAdapter.ts` — Raw binary Tauri v2 IPC (`read_binary_file`, `save_pdf_in_place_raw`, `save_pdf_as_raw`), Electron IPC, Browser File System Access API, `decodeFileUriList` (`file://` drops), and dual Webview/Window drop subscription.
- `src/main.tsx` / `src/index.css` — Full Dark & Light (`[data-theme='light']`) CSS variable system, integrated window title/tab bar + right-click window menu + 8-edge resize grips, Chapters/Metadata sidebar, loading overlay, strict `user-select` textLayer rules, transparent no-box margin text, `overflow-anchor: none` viewport, pixel-snapped bottom dock, responsive CSS.
- `src/components/ConfirmExitDialog.tsx` — Exit/close confirmation modal for unsaved files (`Save & Exit`, `Don't Save`, `Cancel`) and saved tabs closed via `Ctrl+W` (`Close Tab`, `Cancel`).
- `src/components/ErrorBoundary.tsx` — Top-level crash recovery boundary preventing unhandled errors from blanking the window.
- `src/components/LoadingOverlay.tsx` — Immediate PDF loading & progress screen with filename, stage, file size, and progress bar.
- `src/components/PdfSidebar.tsx` — Collapsible left sidebar (`Ctrl+B`) with searchable recursive **Chapters** (TOC) tree (collapsed by default; expands only the clicked chapter, resets on tab switch) and **Info** (PDF metadata) inspector.
- `src/components/TabBar.tsx` — Integrated desktop window title & multi-PDF tab bar: click-and-drag move, double-click maximize, top-left/right-click Window Menu (Minimize, Maximize/Restore, Always on Top, Resize Presets, Center, Close), browser-style `+` button beside last tab, and Minimize/Maximize/Close buttons.
- `src/components/WindowResizeHandles.tsx` — 8-direction (`N/S/E/W/NW/NE/SW/SE`) client-side resize grips for Wayland/Hyprland & X11 frameless resizing.
- `src/components/Toolbar.tsx` — Decluttered bar (`PanelLeft` sidebar toggle, Sun/Moon theme toggle, `⋮` menu for Autosave/Status/SaveAs/Top-or-Bottom dock/Appearance), Fit-Width toggle, Select/Highlight/Draw/Text/Shape/Note/Image/Dual-Eraser, plus lightweight `Cover` (Spoiler Cover) split menu.
- `src/components/SpoilerCoverLayer.tsx` — Floating plain-rectangle study cover overlay (move, 8-edge resize, right-click menu for Lock/Click-Through/Curtain/Color/Opacity/Duplicate/Hide, `Arrow`/`Shift+Arrow`/`Ctrl+Arrow`/`Esc`).
- `src/components/TextAnnotBox.tsx` — Transparent, borderless draggable `/FreeText` editor with theme-adaptive monochrome margin color (`resolveMarginTextColor`), Bold/Italic/Underline, Sans/Serif/Mono fonts, sizes, and colors.
- `src/components/StickyNotePin.tsx` — Draggable `/Text` sticky-note pin and expandable color-coded comment card.
- `src/components/ImageAnnotBox.tsx` — Draggable/resizable `/Stamp` image overlay with aspect-locked corners and delete handle.
- `src/components/PdfViewport.tsx` — True O(log N) windowed DOM virtualizer (`1800px` mount / `1200px` render overscan, ~6–8 mounted `PdfPageView` slots with exact flex-compensated top/bottom spacers), rAF zero-re-render dead-center GPU focal zoom (`computeZoomPreviewTransform` + atomic scroll commit), one-shot tab-scoped `jumpRequest` (`lastHandledJumpSeqRef`), stable `useCallback` props, per-tab scroll restoration, text-selection quad snapping, popover orchestration, PDF/image drop target resolution.
- `src/components/PdfPageView.tsx` — `React.memo`-wrapped stacked PDF canvas (`AnnotationMode.DISABLE`, minimum 2× supersampled rasterization via `computePdfCanvasDpr` capped at 2.5× / 16.7M pixels, lazy mixed-orientation dimension reporting, deterministic offscreen surface & `page.cleanup()` release, 140 ms deferred `TextLayer`) + per-stroke `WeakMap` SVG path cache + rAF live ink/shape coalescing + expanded-gutter surfaces (`marginPt`) + `.endOfContent` selection guard + `ImageAnnotBox`/`TextAnnotBox`/`StickyNotePin`.
- `src/components/SelectionPopover.tsx` — Floating mini-toolbar (`Highlight` swatches + `Copy`, and recolor/remove on existing highlights).
- `src/App.tsx` — Multi-tab lifecycle, instant O(1) Page-1 open + original bytes from `pdfDoc.getData()` on save for evicted desktop PDFs of at least 64 MiB + delayed background worker hydration/TOC/metadata, off-thread 1500 ms debounced in-place autosave (`useObjectStreams: false`), per-PDF persisted reading/tool settings (`edgeflow.docSettings.v1`, flushed on close/unload), auto-return to Select after placing a Note or Shape, persisted Spoiler Covers (`Ctrl+Alt+H`, `Ctrl+Alt+U`), universal window-wide drag-and-drop, shortcuts (`Ctrl+B`, `Ctrl+W`, `Ctrl+Tab`, `V/H/D/T/S/N/I/E`).
- `tests/` — Vitest suites (`fileService.test.ts`, `coords.test.ts`, `inkMath.test.ts`, `pdfSerializer.test.ts`, `pdfLoader.test.ts`, `fileAdapter.test.ts`, `preferencesAndMeta.test.ts`, `shapeGeometry.test.ts`, `spoilerCovers.test.ts`, `stress.test.ts`).
- `src-tauri/` — Tauri v2 native Rust shell (`folio-pdf` / `folio_pdf_lib`): `Cargo.toml`, `tauri.conf.json` (`decorations: false`), `capabilities/default.json` (`core:window:allow-*`), `src/main.rs` (native GPU-composited entry), `src/lib.rs` (session file grants, borrowed raw IPC bodies, close-flush guard, `app_handle().emit` drag-drop), `src/file_service.rs` (`stat_pdf_file`, `read_raw_bytes`, atomic `temp -> sync_all -> rename` + mtime conflict + Rust tests), `icons/`.
- `scripts/run-tauri.mjs` — Runs `cargo`/`tauri` with `RUSTUP_HOME`/`CARGO_HOME`/`XDG_CACHE_HOME` pinned to `./.toolchain/` (workspace-local Rust, gitignored).
- `scripts/generate-icons.mjs` — Generates `src-tauri/icons/*` with zero dependencies.

## Data Model & Critical Invariants
1. **Canonical Coordinate Space:** All stored annotation coordinates (`quads`, `strokes`) MUST be in **PDF user-space points (72 DPI, origin at bottom-left of each unscaled page)** so zoom/DPI changes never drift annotations.
2. **Idempotent Autosave (`/NM` prefix `ef-`):** `writeAnnotationsToPdf` replaces editable `ef-` annotations and entries in `deletedKeys`, reclaiming only detached objects. Saves wait for hydration and use the original loaded revision so undo can restore native annotations. This prevents duplicate annotations across repeated autosaves while preserving links, forms, and third-party annotations.
3. **PDF.js Buffer Safety:** `pdfjsLib.getDocument({ data })` transfers/detaches the passed `ArrayBuffer` to its worker. **Always pass `pdfBytes.slice()`** so the canonical `pdfBytes` held for `pdf-lib` saving stays intact.
4. **Atomic In-Place Save:** `atomicSavePdfInPlace` writes to a hidden `.tmp` sibling in the same directory, calls `fsync`, preserves file mode, and atomically `rename()`s over the original path. Never save while `isDrawing` is active; defer until `pointerup`.

## Commands
- `npm run dev` — Vite web dev server (`http://localhost:5173`).
- `npm run dev:electron` — Build Electron main/preload + launch Vite + Electron window.
- `npm run build` — Production build (`dist/` + `dist-electron/`).
- `npm run pack:portable` — Package portable output into `release/`.
- `npm run tauri:test` — Rust unit tests for `src-tauri/` (uses `./.toolchain/`).
- `npm run tauri:dev` — Tauri dev window.
- `npm run tauri:build` — Release binary + Linux AppImage in `src-tauri/target/release/bundle/appimage/`.
- `npm run typecheck` — Strict TypeScript checks for web + Electron.
- `npm test` — Run all Vitest suites. Use Node 22.12+ on the 22.x line, 24.x or 26+.
- `npm run test:electron` — Build and run the desktop smoke test in a graphical session. Append `-- --large` to exercise the large-document path.
- `npm run gen-sample` — Generate `samples/welcome.pdf`.
- `npm run inspect-pdf -- <file.pdf>` — Inspect PDF `/Annots` dictionaries.

## Current Milestone Status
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
- [x] M6.8: Restored WebKit2GTK GPU compositing, centered-page focal zoom fix (`computeCenteredPageFocalScroll`), per-stroke `WeakMap` path cache + rAF live ink coalescing + deferred `TextLayer` + `React.memo(PdfPageView)` + wider pre-render overscan, lightweight built-in Spoiler Cover study overlay, responsive toolbar wrapping fix, **Folio PDF** rename, real screenshots & README, and Git initialization (Complete)
- [x] M6.9: UX polish — collapsed-by-default Chapters outline (single-chapter expand), one-shot tab-scoped chapter jump fix, per-PDF persisted settings (`edgeflow.docSettings.v1`, LRU 200), and auto-return to Select tool after placing one Note or Shape (Complete)
- [x] M6.10: Dark/Light theme, borderless theme-adaptive margin text, smooth zero-snap centered zoom (`computeZoomPreviewTransform`), WebKit2GTK vector font paths + bundled CMaps/standard fonts (fixes `☒` tofu glyphs), 2× minimum PDF supersampling for crisp text, and `Ctrl+W` close-tab confirmation (Complete)
- [x] M6.11: Save integrity, desktop file and renderer isolation, annotation validation, worker cleanup, lazy serializer fallback, dependency updates and desktop smoke tests.
- [ ] M7: Browser MV3 extension target & extended annotation tools (Ctrl+F search, thumbnails)
