# Architecture Specification

## Module Boundaries

```text
+-------------------------------------------------------------------+
| Renderer (React + Vite)                                           |
|  App.tsx (document state, undo/redo, 1500ms debounced autosave)   |
|   ├── Toolbar.tsx (tools, flyouts, zoom, autosave status)         |
|   ├── PdfViewport.tsx (IntersectionObserver + GPU focal zoom)     |
|   │    └── PdfPageView.tsx (Base Canvas + Text Layer + Ink/Annot) |
|   └── SelectionPopover.tsx (floating highlight/copy pill)         |
|                                                                   |
|  Core Pure Modules (src/core/)                                    |
|   ├── coords.ts (PDF 72pt bottom-left <-> Screen top-left)        |
|   ├── inkMath.ts (coalesced points, perfect-freehand, hit-test)   |
|   ├── pdfSerializer.ts (pdf-lib read/write + /AP + ef- dedupe)    |
|   ├── pdfLoader.ts (pdfjs-dist worker + safe .slice() load)       |
|   └── fileAdapter.ts (Electron IPC or Browser File System Access) |
+---------------------------------+---------------------------------+
                                  | contextBridge (window.edgePdf)
+---------------------------------v---------------------------------+
| Electron Main Process (electron/)                                 |
|  main.ts (BrowserWindow, CLI file arg, close flush guard, IPC)    |
|  preload.ts (typed IPC bridge)                                    |
|  fileService.ts (pure Node.js atomic temp -> fsync -> rename)     |
+-------------------------------------------------------------------+
```

## IPC Contract (`window.edgePdf`)

| Channel | Direction | Payload / Return |
| :--- | :--- | :--- |
| `pdf:open-dialog` | Renderer -> Main | `Promise<OpenedPdfFile \| null>` |
| `pdf:open-drop` | Preload -> Main | `openDrop(File)` resolves an OS-backed file with Electron webUtils before invoking this channel |
| `pdf:read-sample` | Renderer -> Main | Bundled read-only sample, saved through Save As |
| `pdf:read-path` | Renderer -> Main | `(filePath: string) => Promise<OpenedPdfFile>` |
| `pdf:save-in-place` | Renderer -> Main | `({ filePath, bytes, expectedMtimeMs?, force? }) => Promise<SaveResult>` |
| `pdf:save-as-dialog` | Renderer -> Main | `({ defaultPath?, bytes }) => Promise<SaveAsResult \| null>` |
| `pdf:get-initial-file` | Renderer -> Main | `() => Promise<OpenedPdfFile \| null>` |
| `pdf:set-dirty` | Renderer -> Main | `(dirty: boolean) => void` (for close-window guard) |
| `pdf:request-flush-save` | Main -> Renderer | Cancelable close request event asking renderer to confirm / save unsaved changes |
| `pdf:flush-complete` | Renderer -> Main | Confirms window close may proceed (or discards per user choice) |

Electron accepts IPC from the editor main frame only. Native file choices, CLI arguments, OS-backed drops and successful Save As operations grant session access to the corresponding PDF. Tauri also accepts dropped images for reading. Both hosts check paths before file operations and require PDF output. The sample opens read-only.

## Tauri v2 Host (`src-tauri/`)

Same renderer, selected at runtime by `isTauriRuntime()` in `fileAdapter.ts`. Large PDF buffers cross IPC as **zero-base64 raw binary** (`tauri::ipc::Response` / `InvokeBody::Raw`) on Tokio's `spawn_blocking` pool so the GTK/WebKit main thread never blocks.

| Command / Event | Purpose |
| :--- | :--- |
| `pick_pdf_dialog`, `stat_pdf_path`, `stat_sample_pdf`, `take_initial_pdf_stat` | Pick/stat file metadata (`filePath`, `fileName`, `mtimeMs`, `size`) off the GTK thread before byte read |
| `read_binary_file` | Streams raw `ArrayBuffer` bytes from disk via `tauri::ipc::Response` (zero base64 JSON overhead) |
| `save_pdf_in_place_raw` | Atomic in-place save on an async command with a borrowed byte slice, accepting raw binary body + percent-encoded UTF-8 `x-ef-meta` header |
| `save_pdf_as_raw` | Async Save As dialog + forced atomic write accepting raw binary body |
| `set_dirty`, `confirm_flush_complete` | Cancelable close-window dirty guard |
| event `pdf:request-flush-save` | Rust -> renderer (`app_handle().emit`): ask user to save/discard/cancel before closing dirty window |
| event `pdf:files-dropped` / `pdf:drag-hover` + Webview `onDragDropEvent` | Rust/Webview -> renderer: dropped `.pdf` & image paths anywhere on the window |

## Off-Main-Thread Serialization & Fast Startup Pipeline

1. **Linux Client-Side Window Chrome & GPU Compositing:** `TabBar.tsx` + `WindowResizeHandles.tsx` implement client-side window controls (`decorations: false`, drag-to-move, double-click maximize, right-click window menu, minimize/maximize/close, and 8-direction resize grips) while preserving native GPU-accelerated WebKit2GTK compositing in `src-tauri/src/main.rs`.
2. **Immediate Loading Screen, Isolated Per-Tab Workers & Idle Buffer Eviction:** Each tab spawns its own dedicated `PDFWorker` (`destroyPdfDocument` terminates only that tab's worker on close). Desktop files `>= 64 MB` evict duplicate idle `Uint8Array` buffers from JS heap (`bytes: new Uint8Array(0)`) and retrieve the immutable opening revision via `pdfDoc.getData()` during saves. The caller terminates both the PDF.js wrapper and the underlying worker. `hasPotentialEditableAnnotations` skips `pdf-lib` startup hydration completely on unannotated books, and the serializer client terminates its worker after 4s idle to return JSC heap pages to Linux.
3. **True Windowed DOM Virtualization, Per-Stroke Caching & Centered Focal Zoom:** `PdfViewport.tsx` mounts ~6–8 `PdfPageView` components (`1800px` mount / `1200px` render overscan) in an O(log N) binary-searched scroll window, and zooms via `computeCenteredPageFocalScroll` so centered pages never drift leftward. `PdfPageView.tsx` uses `React.memo`, a `WeakMap` stroke SVG path cache, rAF live-ink/shape coalescing, and 140 ms deferred `TextLayer` DOM creation paired with `textSelectionGuard.ts`. `SpoilerCoverLayer.tsx` provides an independent study occlusion overlay persisted solely in `localStorage`.

## Private Margin Annotations (`/EFMarginData`)

Notes, ink drawings, shapes, text boxes, and images placed in the left/right gray gutters outside `[0, pageWidthPt]` (`isMarginAnnotation`) cannot be rendered cleanly outside a PDF page's `MediaBox` by external viewers without permanently mutating page geometry. EdgeFlow leaves page `MediaBox`/`CropBox` untouched and stores margin-positioned items in a compressed Flate stream under the PDF Catalog entry `/EFMarginData` (`{ version: 1, annotations }`), keeping the PDF self-contained in a single file while writing all on-page items as standard ISO 32000 `/Annots`.

## Exit & Close Confirmation Flow

1. Closing any unsaved tab (`dirty`, `saving`, or `error`) or attempting to close the Electron/Tauri desktop window while any tab has unsaved changes prevents immediate close and displays `ConfirmExitDialog` (`Save & Exit`, `Don't Save`, `Cancel`).
2. `Save & Exit` awaits any in-flight save or runs atomic `savePdfInPlace` / `savePdfAs` for all dirty tabs; if any save fails or is canceled, the dialog closes, focuses the failing tab, and keeps the window open.
3. In standard browser tabs, `window.beforeunload` guards against accidental page close whenever any tab has unsaved edits.

## Undo / Redo & Autosave Flow

1. Every annotation mutation (add highlight, add ink stroke, erase stroke/highlight) pushes a snapshot `{ annotations, deletedKeys }` onto the undo stack and marks `saveStatus = 'dirty'`.
2. If `autosaveEnabled === true` and a writable target exists (`filePath` in Electron or `FileSystemFileHandle` in browser):
   - A 1500 ms debounce timer starts.
   - If the user is actively holding down the pointer (`isDrawingRef.current === true`), the timer defers until `pointerup`.
   - On fire, `writeAnnotationsOffThread` serializes into a fresh `Uint8Array` inside `pdfSerializer.worker.ts` (keeping UI scrolling/drawing at 60 fps), `fileAdapter.savePdfInPlace` performs raw-binary atomic `temp -> fsync -> rename`, updates `mtimeMs`, and sets `saveStatus = 'saved'`.
3. Save, Save As, autosave and close share one writer per tab. They wait for annotation loading, which also updates early undo and redo snapshots. Writes use the opening revision and cumulative deletion keys. This allows undo after a completed save to restore third-party entries.
4. Autosave pauses during close confirmation and while disabled. Close rechecks for newer edits before releasing the tab. The file handle tracks the latest successful write timestamp and size, independently of the opening bytes.
