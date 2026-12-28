# The Science & Engineering Behind Microsoft Edge's PDF Experience (Clean-Room Study)

This document records a **legal, clean-room engineering analysis** of how Microsoft Edge's PDF viewer achieves its distinct fluidity, responsiveness, and ergonomics—based solely on open-source Chromium architecture (`chrome/browser/resources/pdf/`, `third_party/pdfium`), public W3C/ISO 32000 specifications, and black-box observation of standard PDF output.

---

## 1. Architectural Separation: Why Browser Viewers Feel Different from Desktop Editors

Most traditional open-source PDF viewers couple **PDF parsing/rasterization** directly to **scroll and zoom event handlers**. Every mouse wheel tick triggers a synchronous or queued re-rasterization of a 2000×3000 canvas, causing frame drops and input lag.

Chromium's "Unseasoned" PDF architecture (and Edge's viewer built on the same compositor principles) separates concerns into three strict layers:

1. **UI & Gesture Shell (`chrome/browser/resources/pdf/`):**
   - `viewport.ts` + `zoom_manager.ts` + `gesture_detector.ts`: Maintain the authoritative geometric layout (page offsets, gap sizes, logical scale, scroll anchoring) completely independent of bitmap rasterization.
   - `ink2_manager.ts`: Manages vector strokes on an overlay before committing them into PDF page objects.
2. **GPU Compositor (Blink / Viz / Skia):**
   - Moves and scales **already-rasterized layers** at native display refresh rate (60 Hz / 120 Hz / 144 Hz) via GPU matrix transforms without waiting for the PDF engine.
3. **PDF Engine Worker (`third_party/pdfium` or Adobe PDF Core):**
   - Runs off the UI thread. Parses streams, computes text bounding boxes, and rasterizes visible viewport regions asynchronously.

---

## 2. Smooth Focal-Point Zoom Physics

When you `Ctrl + Wheel` or pinch-zoom on a trackpad in Edge:

1. **Immediate GPU Transform Phase (0 ms latency):**
   - Instead of re-rendering the PDF canvas at the new scale on every wheel tick, the container applies a live CSS/compositor transform: `transform: scale(previewRatio)` anchored around the exact pointer location `(cursorX, cursorY)`.
   - The compositor scales cached textures in <1 ms per frame.
2. **Focal-Point Scroll Conservation Math:**
   - A point under the cursor at screen offset `(cx, cy)` with scroll `(sx, sy)` and zoom `z0` corresponds to document coordinate `((sx + cx) / z0, (sy + cy) / z0)`.
   - When zooming to `z1`, keeping that exact word pinned under the cursor requires:
     ```ts
     newScrollLeft = (oldScrollLeft + cursorX) * (z1 / z0) - cursorX;
     newScrollTop  = (oldScrollTop  + cursorY) * (z1 / z0) - cursorY;
     ```
3. **Debounced Hi-DPI Re-rasterization (~120–150 ms):**
   - Once zoom velocity settles, the viewport commits `z1`, clears the temporary CSS scale transform, updates the scroll container to the formula above, and rasterizes only visible pages (±2 buffer pages) at `z1 * window.devicePixelRatio`.
   - Any in-flight PDF render task from a previous zoom level is **cancelled immediately** (`renderTask.cancel()`) so stale work never queues up.

---

## 3. Low-Latency "Wet Ink" & Vector Stroke Eraser

Edge's inking feels like Windows Ink / OneNote rather than jagged HTML canvas lines because of four techniques:

1. **High-Frequency Coalesced Input (`getCoalescedEvents()`):**
   - Browsers fire `pointermove` once per display vsync (e.g., 60 Hz = every 16.6 ms), discarding intermediate hardware samples from 120–240 Hz pens and precision touchpads.
   - Calling `event.getCoalescedEvents()` inside `pointermove` recovers *every* intermediate sub-frame `(x, y, pressure)` sample, eliminating faceted polygon corners on fast curves.
2. **Live Ink Overlay Separated from Document Raster:**
   - Active strokes draw onto a lightweight overlay (`touch-action: none` to prevent browser scroll hijacking). The underlying PDF bitmap is never touched while drawing.
3. **Pressure & Velocity Ribbon Fitting:**
   - Rather than `ctx.lineTo()` constant-width polylines, points are converted into a smooth closed variable-width outline polygon (e.g., via `perfect-freehand` or Catmull-Rom / quadratic Bézier ribbons) factoring in pen pressure and pointer velocity.
4. **Vector Stroke Eraser (1-Touch Deletion):**
   - Pixel-mask erasers smear or leave ragged artifacts. Edge stores each stroke as a discrete vector path and checks eraser pointer segments against each stroke's **axis-aligned bounding box (AABB)** first, then **minimum point-to-segment distance**. Touching any part of a stroke deletes the whole stroke cleanly in O(strokes) microseconds.

---

## 4. Text-Snapped Highlighting & Multiply Blending

Edge's highlighter behaves intelligently depending on context:

- **On Selectable Text:** Selection rects (`Range.getClientRects()`) are grouped by baseline/vertical overlap and merged horizontally (`mergeLineRects`) into clean per-line rectangles with slight vertical padding, avoiding ugly saw-tooth gaps between words.
- **Blend Mode:** Highlights render with `mix-blend-mode: multiply` (and `/BM /Multiply` in PDF `/ExtGState` appearance streams). Unlike naive alpha-over (`rgba(..., 0.4)`), multiply keeps black text glyphs 100% crisp dark black instead of washing them out to gray.
- **Canonical PDF Coordinates:** PDF user space places `(0, 0)` at the **bottom-left** of the page in **72 DPI points**, whereas DOM/Canvas places `(0, 0)` at the **top-left** in CSS pixels:
  ```ts
  pdfX = screenX / scale;
  pdfY = pageHeightPt - (screenY / scale);
  ```
- **ISO 32000 `QuadPoints` Order:** Each highlighted line rect stores 8 numbers in PDF space: `[TLx, TLy, TRx, TRy, BLx, BLy, BRx, BRy]` (note: `TLy === TRy > BLy === BRy` in bottom-left PDF coordinates).

---

## 5. Native Persistence & In-Place Atomic Saving

Firefox's built-in PDF.js viewer historically exports edits by triggering a browser download (`document (1).pdf`), breaking file paths and cluttering Downloads. Desktop-grade editors must modify the opened file in place safely:

1. **Standard ISO 32000 Objects (No Flattening):**
   - Highlights are written as `/Subtype /Highlight` with `/Rect`, `/QuadPoints`, `/C` (RGB `0..1`), `/CA` (alpha), `/F 4` (Print flag), and `/AP << /N ... >>` (Normal appearance XObject).
   - Ink strokes are written as `/Subtype /Ink` with `/Rect`, `/InkList` (array of `[x1, y1, x2, y2, ...]`), `/BS << /Type /Border /W width >>`, `/C`, `/CA`, and `/AP << /N ... >>`.
   - Including `/AP` guarantees that **any** viewer (Edge, Chrome, Acrobat, macOS Preview) renders the exact stroke width, opacity, and multiply blend even if it does not synthesize dynamic appearances.
2. **Idempotent Autosave Deduplication (`/NM`):**
   - Every annotation managed by ComfyPDF carries a unique `/NM` name prefixed with `ef-`. On every save cycle, existing `ef-*` entries and explicitly deleted `/NM` entries are stripped before re-serializing current state—making repeated autosaves 100% idempotent while leaving hyperlinks, bookmarks, form fields, and third-party annotations untouched.
3. **Crash-Safe Atomic In-Place Overwrite:**
   - Never truncate the target file in place (`fs.writeFile` directly can leave a 0-byte corrupted PDF if power drops mid-write).
   - Instead: write to a hidden temporary file in the **same directory** (`.filename.pid.uuid.tmp`) -> `fsync` -> `fs.rename(tmp, originalPath)` (atomic POSIX/NTFS directory entry swap).

---

## 6. How to Observe Real Edge Output Legally

1. Open any PDF in Microsoft Edge, add a yellow highlight and a red pen stroke, and hit `Ctrl+S`.
2. Run our clean-room inspector against that file:
   ```bash
   npm run inspect-pdf -- path/to/edge-saved.pdf
   ```
3. Compare the `/Subtype`, `/QuadPoints`, `/InkList`, `/CA`, `/C`, `/BS`, and `/AP` flags printed by the tool against `samples/welcome.pdf`.
