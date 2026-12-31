# Roadmap

## M0: Project Setup, Docs & Legal Inspector
- [x] Initialize Electron + React + TypeScript + Vite + Vitest workspace
- [x] Create token-saving context docs (`DETAILS.md`, `AGENTS.md`, `docs/`)
- [x] Document legal clean-room Edge PDF engineering (`docs/EDGE_PDF_SCIENCE.md`)
- [x] Build `scripts/inspect-pdf-annots.mjs` and `scripts/generate-sample-pdf.mjs`

## M1: Smooth Virtualized Viewport & Compositor Zoom
- [x] Virtualized page scroller (`IntersectionObserver` ±2 buffer pages)
- [x] GPU CSS matrix focal-point zoom during `Ctrl+Wheel` / pinch + 140 ms hi-DPI settle
- [x] Drag-and-drop and CLI file-argument opening

## M2: Text Layer & Text-Snapped Highlighter
- [x] Sub-pixel aligned `pdfjs-dist` text selection layer
- [x] Drag to highlight scans and image regions without OCR using standard PDF highlights.
- [x] Floating Edge-style `SelectionPopover` (`Highlight` swatches + `Copy`)
- [x] Multi-line rect merging (`mergeLineRects`) -> `QuadPoints` with `mix-blend-mode: multiply`

## M3: Wet Ink & Vector Stroke Eraser
- [x] `getCoalescedEvents()` high-frequency pointer sampling
- [x] `perfect-freehand` variable-width stroke ribbons
- [x] 1-touch vector stroke & highlight eraser (AABB + segment distance)

## M4: Native PDF Round-Trip & Atomic In-Place Autosave
- [x] Read/write ISO 32000 `/Highlight` + `/Ink` + `/AP` streams via `pdf-lib`
- [x] Idempotent `ef-` `/NM` deduplication across repeated saves
- [x] Atomic `temp -> fsync -> rename` in-place save + 1500 ms debounced autosave
- [x] Full Vitest coverage + typecheck + build verification

## M5: Multi-Tab PDFs, Partial Eraser & Responsive UI
- [x] Edge-style multi-PDF tab bar (`TabBar.tsx`, `Ctrl+W`, `Ctrl+Tab`, per-tab scroll & autosave isolation)
- [x] Analytical circle–segment part-by-part vector eraser alongside whole-stroke eraser (`clipStrokeByCircle`)
- [x] Responsive toolbar & viewport breakpoints (`1180px`, `820px`, `640px`)

## M5.5: Native Text Annotations, Decluttered Bar & Floating Bottom Dock
- [x] Interactive draggable `/FreeText` boxes with Bold/Italic/Underline, Sans/Serif/Mono fonts, and `/AP` PDF serialization
- [x] Decluttered toolbar (`⋮` menu for Autosave toggle, Save status, Save As, and Top/Bottom layout switch; removed redundant filename)
- [x] Fixed Enlarge / Fit-Width button toggle to restore previous zoom
- [x] Modern floating translucent Bottom Dock option with upward flyouts

## M5.6: Crisp Bottom Dock, Edge Pen Cursor, Shapes & Sticky Notes
- [x] Pixel-snapped flexbox-centered Bottom Dock (eliminates sub-pixel `translateX` blur)
- [x] Edge-style dynamic colored pen-nib SVG cursor in Draw (`D`) mode
- [x] Native Shapes (`/Square`, `/Circle`, `/Line` with Shift aspect/angle lock & outline/fill)
- [x] Native Sticky Notes (`/Text` draggable pins + expandable color-coded comment cards)

## M6: Tauri v2 Native Shell & Portable Distribution
- [x] Add `src-tauri/` Rust backend with atomic `temp -> fsync -> rename` in-place save (2 Rust tests pass)
- [x] Build standalone Linux `AppImage`
- [ ] Windows `portable` `.exe` (needs a Windows build host)

## M6.5: Interactive Shapes, Images & Private Side-Margin Gutters
- [x] Double-click shape move/8-handle resize, No-border shape toggle, and `Shift+Pen` straight lines
- [x] Image annotations (`/Subtype /Stamp` + `/AP`, picker `I`, `Ctrl+V` paste, cursor drag-and-drop, move/resize/erase)
- [x] Gray side-margin gutter canvas (ink, text, shapes, notes, images) persisted privately in PDF Catalog `/EFMarginData` without changing page dimensions

## M6.6: Large-PDF Performance, Stability, Chapters Sidebar & Persisted Preferences
- [x] Raw binary Tauri v2 IPC (`tauri::ipc::Response` / `InvokeBody::Raw` on `spawn_blocking`) eliminating base64 JSON stalls
- [x] Immediate `LoadingOverlay` progress screen + O(1) first-page mount + `AnnotationMode.DISABLE` (zero duplicate startup rewrite)
- [x] Off-main-thread `pdfSerializer.worker.ts` for non-blocking annotation hydration and 1500 ms autosave
- [x] WebKitGTK crash & freeze hardening (4096×4096 canvas pixel cap, deterministic offscreen surface & `page.cleanup()` release, O(log N) layout-free scroll binary search)
- [x] Universal window-wide drag-and-drop (`onDragDropEvent` + `app_handle().emit` + Linux `text/uri-list` `file://` decoding)
- [x] Collapsible `Chapters` (TOC outline) & `Info` (PDF metadata) left sidebar (`Ctrl+B`) + browser-style `+` button beside last tab
- [x] Persistent tool, color, stroke, dock, margin, and sidebar preferences (`edgeflow.preferences.v1`)

## M6.7: Wayland/Hyprland Window Chrome, Multi-Tab Worker Isolation, True DOM Virtualization & Text Selection Fix
- [x] Integrated client-side window title/tab bar (`decorations: false`): click-and-drag move, double-click maximize, right-click/button Window Menu (Minimize, Maximize/Restore, Always on Top, Resize Presets, Center, Close), Minimize/Maximize/Close buttons, and 8-direction edge/corner resize grips
- [x] Isolated per-tab `PDFWorker` instances (fixing shared-worker termination crash on tab close), `>= 64 MB` idle buffer eviction, `hasPotentialEditableAnnotations` zero-allocation pre-check, `useObjectStreams: false` fast saving, and 4s idle serializer worker heap reclamation
- [x] True O(log N) windowed DOM page virtualization (~6–8 mounted `PdfPageView` components regardless of page count) + `.endOfContent` text-selection anchor guard fixing whole-PDF runaway text selection

## M6.8: Smooth Annotations & Scrolling, Centered Focal Zoom, Spoiler Cover, Responsive Fix & Initial Release
- [x] Re-enabled native GPU compositing in `src-tauri/src/main.rs` (eliminates software CPU bottleneck during ink, zoom, and scrolling)
- [x] Centered-page focal zoom fix (`computeCenteredPageFocalScroll`) preventing leftward page shift when zooming with mouse wheel
- [x] `WeakMap` per-stroke SVG path cache + rAF live ink/shape coalescing + `React.memo(PdfPageView)` + 140 ms deferred `TextLayer` + `1200px` pre-render overscan
- [x] Lightweight built-in **Spoiler Cover** overlay (`spoilerCovers.ts`, `SpoilerCoverLayer.tsx`) inspired by `indeedSunil/spoiler-cover` (move, 8-edge resize, Lock, Click-Through, Curtain mode, Color/Opacity, `Ctrl+Alt+H`, `Ctrl+Alt+U`, `Esc`)
- [x] Responsive toolbar wrapping fix across narrow/half-screen windows (`821px–1120px`), captured real screenshots (`docs/screenshots/`), wrote release `README.md`, and initialized Git repository

## M6.9: Outline, Chapter Jump, Per-PDF Settings & Single-Placement Tool UX
- [x] Chapters/Outline tree starts collapsed by default and expands only the clicked chapter (resets on tab switch)
- [x] One-shot tab-scoped `jumpRequest` tracking (`lastHandledJumpSeqRef`) preventing chapter jumps from snapping back during later scrolling
- [x] Per-PDF persisted settings (`edgeflow.docSettings.v1`, LRU 200) storing zoom, page, scroll position, side margins, sidebar state, and tool styles independently per file
- [x] Auto-return to `select` (scrollable) tool after placing a single Sticky Note or Shape

## M6.10: Theme Modes, Sharp Text/Glyph Rendering, Centered Smooth Zoom & Ctrl+W Guard
- [x] Bundled `pdfjs-dist` `cmaps/` & `standard_fonts/` (`vite.config.ts`) and enabled vector font paths on WebKit2GTK/Tauri (`disableFontFace: true`, `useSystemFonts: false`) to fix `☒` tofu ligature/figure boxes
- [x] Minimum 2× PDF page supersampling (`computePdfCanvasDpr`, capped at 2.5× / 16.7M pixels) for razor-sharp text at 75%–125% zoom
- [x] Smooth rAF DOM-level dead-center zoom preview (`computeZoomPreviewTransform`) with `oldPadLeft` support, atomic scroll commit, and `overflow-anchor: none`
- [x] Full Dark & Light (`[data-theme='light']`) mode with toolbar toggle & `⋮` menu switch
- [x] Transparent no-box side-margin text annotations with automatic monochrome contrast adaptation (`resolveMarginTextColor`)
- [x] Confirmation dialog when closing even saved tabs via `Ctrl+W` (`ConfirmExitDialog` `mode: 'close-tab'`)

## M6.11 — Save integrity, security and performance
- [x] Serialize per-tab saves after annotation loading, preserve early history, pause autosave during gestures and exit prompts, and detect external changes.
- [x] Protect unrelated PDF entries and shared resources, validate private margin data, preserve Unicode note contents and reclaim obsolete appearances.
- [x] Restrict desktop file access, sandbox Electron, tighten production content policy and update development and native dependencies.
- [x] Terminate owned PDF workers, scan large files off-thread and load the fallback serializer on demand.
- [x] Add Electron smoke tests for ordinary and large PDFs.
- [x] Recover oldstyle digits, small caps and ligatures from double-escaped font encodings on open and preserve them across saves.

## M7: Open-Source Multi-Platform Release (Web, Extensions, Desktop CI)
- [x] Removed duplicate Electron shell and devDependencies; standardized on Tauri v2 + Web + MV3
- [x] Web version with opt-in persistent IndexedDB autosave, permission prompt (`WebStorageDialog`), and saved-PDF manager
- [x] Chromium & Firefox Manifest V3 extensions (`extension/`, `scripts/build-extensions.mjs`) with toolbar launch & context-menu PDF opener (`?src=`)
- [x] Cross-platform GitHub Actions workflows (`ci.yml`, `pages.yml`, `release.yml` for Windows/macOS/Linux + web/extensions)
- [x] GPL-3.0-only `LICENSE`, `CONTRIBUTING.md`, `docs/HOSTING_AND_PUBLISHING.md`, and updated `README.md`
- [x] Apply shared monochrome light and dark styles to tabs, top and bottom docks, panels, menus and dialogs while preserving document and annotation colors.
- [x] Use a shared logo on launch and across app icons, bundle Geist Sans, animate page loading and keep saved spoiler covers off the welcome screen.
- [x] Add an optional first-use tour, restyle sticky notes and text editing, restore font and size menus, and support dragging edited notes and shapes in Select mode.
- [x] Lock shapes and text until clicked. Add a focus outline, toolbar grip and width control for text boxes.
- [x] Support scrollable multiline paste, selection-only formatting, caret styles, overflow notices and rich `/FreeText` round trips on pages and in margins.
- [x] Add five offline fonts, custom decimal point sizes, embedded PDF text appearances and independent per-document defaults for text and sticky notes.
- [x] Fit pages to phone and tablet widths, adapt controls on rotation and keep tool menus, dialogs and tour steps within the screen.
- [x] Rename the editor to ComfyPDF and use a smiling folded page for the browser, desktop, extensions and sample document. Keep existing local data and install IDs.
- [x] Add a Report a bug email shortcut and show the desktop and mobile editors in the README for v0.2.0.
- [x] Simplify the toolbar in v0.2.1. Use the tab **+** for another PDF, More for theme selection and the bug icon for email or GitHub reports.
- [x] Add a standalone PWA and offline startup for mobile and desktop. Keep autosave off by default, remember both choices and separate browser storage consent.
- [x] Search PDF text with Ctrl/Cmd+F, highlight matches and navigate between pages.

## Notebook and whiteboard editing
- [x] Add customizable blank, lined, dotted and graph paper at launch and between PDF pages. Preserve annotations, search, chapters, undo and redo.
- [x] Highlight in the side margins, choose a white background, and link editable notes to highlights.
- [x] Add Markdown input with styled PDF output and decimal pen widths.
- [x] Add an infinite whiteboard with adjustable background, pan, zoom, fit to drawing and PDF save/reopen.

## Workspace and PDF tools
- [x] Reorganize Home and the tab strip, keep annotation tools together and offer fullscreen Zen mode with tabs.
- [x] Remember tool styles across tabs and restarts, support editable arrows and keep spoiler covers local to each tab.
- [x] Add twelve local PDF tools including page management, image conversion, compression, numbering and watermarking.
- [x] Export current work with optional visible margins as PDF or a selected PNG/JPEG page. Confirm and undo both clearing annotations and restoring the opening document.

## ComfyPDF v0.6.0
- [x] Prompt for the password when opening protected documents, support retry and cancel, and offer Remove password with permission checks.
- [x] Organize menu actions by task and close open flyouts on outside clicks and taps.
- [x] Prevent leftover whiteboard grids and shrinking views by separating the document and cover keys.

## Workspace navigation
- [x] Home navigation, split reference pane, notes in existing page gaps, colored paper textures, tab cycling, grouped PDF tools with previews, update notices and tab bar shortcuts.

## ComfyPDF v0.7.0
- [x] Customize page and whiteboard paper color, pattern, spacing, density and opacity.
- [x] Add split-view tab pairing, tab overflow cycling, a direct autosave toggle and F11 Zen mode.
- [x] Add notes in the existing page gap and keep PDF tools available from Home and the brand menu.
- [x] Offer desktop and PWA update notices and document the updated workspace in the README.

## ComfyPDF v0.8.0
- [x] Draggable annotation dock, continuous board background and paired tabs with zoom-preserving split panes.
- [x] Generated-sheet paper controls and selected PDF page import as independent whiteboard images.

## Future Enhancements
- [ ] Sidebar page thumbnails
- [ ] Optional swap of rendering backend to `@embedpdf/pdfium` (Wasm) for 1:1 C++ PDFium parity
