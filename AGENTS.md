# Agent Context Rules (Token-Saving Protocol)

1. **Always read `DETAILS.md` first** at the start of a task instead of running broad repo scans (`find`, `ls -R`, reading every file).
2. Read `docs/ARCHITECTURE.md` only when modifying IPC contracts, coordinate math, or PDF serialization; read `docs/EDGE_PDF_SCIENCE.md` when tuning UX physics (zoom, ink splines, blend modes).
3. **Non-Negotiable Invariants:**
   - Save edits **atomically in-place** to the original PDF file (`temp -> fsync -> rename` via `electron/fileService.ts`). Never spawn `file (1).pdf` copies.
   - Store all annotation geometry in **PDF user-space points (72 DPI, bottom-left origin)**, never raw screen pixels.
   - Keep `writeAnnotationsToPdf` **idempotent** using the `ef-` `/NM` prefix so repeated 1500 ms autosaves never duplicate annotations or clobber unrelated PDF objects (links/forms).
   - Always pass `pdfBytes.slice()` to `pdfjs-dist` because its Web Worker detaches the underlying `ArrayBuffer`.
   - Never trigger autosave mid-stroke while pointer input is active.
4. **Keep Context Fresh:** Whenever you add/rename/delete files, change IPC channels, or finish a milestone, update `DETAILS.md` (and `docs/ROADMAP.md` if applicable) in the same turn.
