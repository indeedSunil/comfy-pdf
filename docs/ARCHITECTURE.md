# Architecture Specification

## Module Boundaries

```text
+-------------------------------------------------------------------+
| Shared UI & Core (React + Vite + TypeScript)                      |
|  App.tsx (tabs, undo/redo, 1500ms debounced autosave, storage UX) |
|   ├── Toolbar.tsx (tools, flyouts, zoom, theme, storage status)   |
|   ├── PdfViewport.tsx (O(log N) virtualizer + centered GPU zoom)  |
|   │    └── PdfPageView.tsx (Base Canvas + Text Layer + Ink/Annot) |
|   ├── PdfSidebar.tsx (Chapters TOC + Metadata Info)               |
|   └── WebStorageDialog.tsx (opt-in browser persistence consent)   |
|                                                                   |
|  Core Pure Modules (src/core/)                                    |
|   ├── coords.ts (PDF 72pt bottom-left <-> Screen top-left)        |
|   ├── inkMath.ts (coalesced points, perfect-freehand, hit-test)   |
|   ├── pdfSerializer.ts (pdf-lib read/write + /AP + ef- dedupe)    |
|   ├── pdfLoader.ts (per-tab pdfjs-dist worker + vector fonts)     |
|   ├── webStorage.ts (opt-in IndexedDB + StorageManager.persist)   |
|   └── fileAdapter.ts (Tauri IPC | FS Access API | IndexedDB)      |
+---------------------------------+---------------------------------+
                                  |
         +------------------------+------------------------+
         |                                                 |
+--------v---------------------+          +----------------v--------+
| Tauri v2 Native Host (Rust)  |          | Web / MV3 Extension     |
|  Linux / Windows / macOS     |          |  GitHub Pages / Static  |
|  Atomic temp->fsync->rename  |          |  Chrome / Edge / Firefox|
+------------------------------+          +-------------------------+
```

## Tauri v2 Host (`src-tauri/`)

Same renderer, selected at runtime by `isTauriRuntime()` in `fileAdapter.ts`. Large PDF buffers cross IPC as **zero-base64 raw binary** (`tauri::ipc::Response` / `InvokeBody::Raw`) on Tokio's `spawn_blocking` pool so the GTK/WebKit main thread never blocks.

| Command / Event | Purpose |
| :--- | :--- |
| `pick_pdf_dialog`, `stat_pdf_path`, `stat_sample_pdf`, `take_initial_pdf_stat` | Pick/stat file metadata (`filePath`, `fileName`, `mtimeMs`, `size`) off the GTK thread before byte read |
| `read_binary_file` | Streams raw `ArrayBuffer` bytes from disk via `tauri::ipc::Response` (zero base64 JSON overhead) |
| `save_pdf_in_place_raw` | Atomic in-place save on an async command with a borrowed byte slice, accepting raw binary body + percent-encoded UTF-8 `x-ef-meta` header |
| `save_pdf_as_raw` | Async Save As dialog + forced atomic write accepting raw binary body |
| `open_bug_report` | Accepts only `email`, `github`, `project` or `review`. Opens a built-in bug or review email draft, issue editor or project page from `src/bug-report.json`. No renderer-provided URLs or PDF data. |
| `set_dirty`, `confirm_flush_complete` | Cancelable close-window dirty guard |
| event `pdf:request-flush-save` | Rust -> renderer (`app_handle().emit`): ask user to save/discard/cancel before closing dirty window |
| event `pdf:files-dropped` / `pdf:drag-hover` + Webview `onDragDropEvent` | Rust/Webview -> renderer: dropped `.pdf` & image paths anywhere on the window |

## Off-Main-Thread Serialization & Fast Startup Pipeline

1. **Linux Client-Side Window Chrome & GPU Compositing:** `TabBar.tsx` + `WindowResizeHandles.tsx` implement client-side window controls (`decorations: false`, drag-to-move, double-click maximize, right-click window menu, minimize/maximize/close, and 8-direction resize grips) while preserving native GPU-accelerated WebKit2GTK compositing in `src-tauri/src/main.rs`.
2. **Immediate Loading Screen, Isolated Per-Tab Workers & Idle Buffer Eviction:** Each tab spawns its own dedicated `PDFWorker` (`destroyPdfDocument` terminates only that tab's worker on close). Desktop files `>= 64 MB` evict duplicate idle `Uint8Array` buffers from JS heap (`bytes: new Uint8Array(0)`) and retrieve the immutable opening revision via `pdfDoc.getData()` during saves. The caller terminates both the PDF.js wrapper and the underlying worker. `hasPotentialEditableAnnotations` skips `pdf-lib` startup hydration completely on unannotated books, and the serializer client terminates its worker after 4s idle to return JSC heap pages to Linux.
3. **True Windowed DOM Virtualization, Per-Stroke Caching & Centered Focal Zoom:** `PdfViewport.tsx` mounts ~6–8 `PdfPageView` components (`1800px` mount / `1200px` render overscan) in an O(log N) binary-searched scroll window, and zooms via `computeCenteredPageFocalScroll` so centered pages never drift leftward. `PdfPageView.tsx` uses `React.memo`, a `WeakMap` stroke SVG path cache, rAF live-ink/shape coalescing, and 140 ms deferred `TextLayer` DOM creation paired with `textSelectionGuard.ts`. `SpoilerCoverLayer.tsx` provides an independent study occlusion overlay persisted solely in `localStorage`.

## Editable text

A text annotation uses one standard `/FreeText` entry. Its `/Contents` holds the complete text, including overflow. Uniform text uses the existing `/DS` and `/DA` defaults. For mixed styles, `/EFTextRuns` holds compressed JSON with consecutive exclusive UTF-16 end offsets and full style values. Invalid ranges fall back to the standard defaults. Margin text stores the same ranges in `/EFMarginData`. The `/AP` stream lays out styled lines within the original page, wrapping long tokens. The standard PDF fonts use WinAnsi. For bundled fonts the serializer loads `@pdf-lib/fontkit` on demand, shares the editor's TrueType assets and embeds one subset per face per PDF. Caveat uses synthetic italic. Unsupported glyphs appear as question marks in the appearance while ComfyPDF retains the Unicode text.

`/EFFontFamily` identifies the chosen family in ComfyPDF text and note annotations. Sticky notes also use `/EFFontSize` in points. These fields apply to the entire note in ComfyPDF. Other viewers display the standard `/Text` icon and choose their own popup formatting. Margin annotations keep these properties directly in JSON. The document settings store independent text and note defaults. Family IDs and sizes are validated against the shared model before use.

`textEditor.ts` represents the editable text as one pre-wrapped ProseMirror block with inline styles. Paste inserts plain text. Formatting applies to the current selection or becomes the typing style at a collapsed caret. Changes update the annotation model immediately. Moving and resizing preview locally in the UI and commit once in PDF points on pointer release.

## Private Margin Annotations (`/EFMarginData`)

Notes, ink drawings, shapes, text boxes, and images placed in the left/right gray gutters outside `[0, pageWidthPt]` (`isMarginAnnotation`) cannot be rendered cleanly outside a PDF page's `MediaBox` by external viewers without permanently mutating page geometry. ComfyPDF leaves page `MediaBox`/`CropBox` untouched and stores margin-positioned items in a compressed Flate stream under the PDF Catalog entry `/EFMarginData` (`{ version: 1, annotations }`), keeping the PDF self-contained in a single file while writing all on-page items as standard ISO 32000 `/Annots`.

## Exit & Close Confirmation Flow

1. Closing any unsaved tab (`dirty`, `saving`, or `error`) or attempting to close the Electron/Tauri desktop window while any tab has unsaved changes prevents immediate close and displays `ConfirmExitDialog` (`Save & Exit`, `Don't Save`, `Cancel`).
2. `Save & Exit` awaits any in-flight save or runs atomic `savePdfInPlace` / `savePdfAs` for all dirty tabs; if any save fails or is canceled, the dialog closes, focuses the failing tab, and keeps the window open.
3. In standard browser tabs, `window.beforeunload` guards against accidental page close whenever any tab has unsaved edits.

## Offline web app

The production web app registers a service worker relative to its deployment directory. The build computes a cache revision from the worker and the static files, including the sample PDF. The worker serves only these assets and the app entry point. User files and arbitrary requests are never added to the cache. Updates activate after open editors close. The extension packages omit the web worker for installation, the PWA icons and the web app manifest.

## Undo / Redo & Autosave Flow

Autosave defaults to off. The preferences store records `autosaveOptIn` separately from browser storage consent. Older builds wrote `autosaveEnabled: true` on startup without an explicit choice, so that field is ignored. Both On and Off are remembered after the upgrade.

1. Every annotation mutation (add highlight, add ink stroke, erase stroke/highlight) pushes a snapshot `{ annotations, deletedKeys }` onto the undo stack and marks `saveStatus = 'dirty'`.
2. If `autosaveEnabled === true` and a writable target exists (a Tauri path, a browser file handle or an enabled IndexedDB target):
   - A 1500 ms debounce timer starts.
   - If the user is actively holding down the pointer (`isDrawingRef.current === true`), the timer defers until `pointerup`.
   - On fire, `writeAnnotationsOffThread` serializes into a fresh `Uint8Array` inside `pdfSerializer.worker.ts` (keeping UI scrolling/drawing at 60 fps), `fileAdapter.savePdfInPlace` performs raw-binary atomic `temp -> fsync -> rename`, updates `mtimeMs`, and sets `saveStatus = 'saved'`.
3. Save, Save As, autosave and close share one writer per tab. They wait for annotation loading, which also updates early undo and redo snapshots. Writes use the opening revision and cumulative deletion keys. This allows undo after a completed save to restore third-party entries.
4. Autosave pauses during close confirmation and while disabled. Close rechecks for newer edits before releasing the tab. The file handle tracks the latest successful write timestamp and size, independently of the opening bytes.
