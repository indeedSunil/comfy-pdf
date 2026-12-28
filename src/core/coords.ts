import type { PdfQuad } from '../types/annotations';

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4.0;

export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfPoint {
  x: number;
  y: number;
  pressure?: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface FocalScrollInput {
  scrollLeft: number;
  scrollTop: number;
  cursorX: number;
  cursorY: number;
  oldZoom: number;
  newZoom: number;
}

export interface FocalScrollOutput {
  scrollLeft: number;
  scrollTop: number;
}

export interface CenteredFocalScrollInput {
  scrollLeft: number;
  scrollTop: number;
  cursorX: number;
  cursorY: number;
  viewportWidth: number;
  oldZoom: number;
  newZoom: number;
  pageWidthPt: number;
  oldPadLeft?: number;
  padLeft: number;
  padTop: number;
  gap: number;
  oldRelTops: Float64Array;
  oldHeights: Float64Array;
  pageHeightsPt: number[];
}

export interface ZoomPreviewTransform {
  scale: number;
  tx: number;
  ty: number;
  targetScroll: FocalScrollOutput;
}

/**
 * Clamps viewport zoom between 25% and 400%.
 */
export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1.0;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

// Keep the horizontal gutter in sync with the stage at every zoom.
export function stageGutter(compact: boolean): number {
  return compact ? 8 : 24;
}

export function fitPageZoom(viewportWidth: number, pageWidthPt: number, compact: boolean): number {
  const available = viewportWidth - 2 * stageGutter(compact);
  // Round down so the rasterized sheet never introduces a horizontal scrollbar.
  return clampZoom(Math.floor((available / pageWidthPt) * 1000) / 1000);
}

/**
 * Computes scroll offsets needed to keep the PDF coordinate currently under (cursorX, cursorY)
 * anchored at the exact same viewport pixel after changing zoom from oldZoom -> newZoom.
 */
export function computeFocalScroll(input: FocalScrollInput): FocalScrollOutput {
  const { scrollLeft, scrollTop, cursorX, cursorY, oldZoom, newZoom } = input;
  if (oldZoom <= 0 || newZoom <= 0) {
    return { scrollLeft: Math.max(0, scrollLeft), scrollTop: Math.max(0, scrollTop) };
  }
  const ratio = newZoom / oldZoom;
  return {
    scrollLeft: Math.max(0, (scrollLeft + cursorX) * ratio - cursorX),
    scrollTop: Math.max(0, (scrollTop + cursorY) * ratio - cursorY),
  };
}

/**
 * Computes scroll offsets for a centered vertical page stack (`.pdf-pages-stage`) where pages
 * narrower than `viewportWidth` sit horizontally centered and fixed `padTop` / `gap` do not scale
 * with zoom. Keeps the PDF point under (cursorX, cursorY) anchored at the same screen pixel.
 */
export function computeCenteredPageFocalScroll(input: CenteredFocalScrollInput): FocalScrollOutput {
  const {
    scrollLeft,
    scrollTop,
    cursorX,
    cursorY,
    viewportWidth,
    oldZoom,
    newZoom,
    pageWidthPt,
    padLeft,
    padTop,
    gap,
    oldRelTops,
    oldHeights,
    pageHeightsPt,
  } = input;

  if (oldZoom <= 0 || newZoom <= 0) {
    return { scrollLeft: Math.max(0, scrollLeft), scrollTop: Math.max(0, scrollTop) };
  }

  const ratio = newZoom / oldZoom;

  // Horizontal centered-page anchor
  const effectiveOldPadLeft = input.oldPadLeft ?? padLeft;
  const oldPageW = Math.max(1, Math.round(pageWidthPt * oldZoom));
  const newPageW = Math.max(1, Math.round(pageWidthPt * newZoom));
  const oldPageLeft = Math.max(effectiveOldPadLeft, (viewportWidth - oldPageW) / 2);
  const newPageLeft = Math.max(padLeft, (viewportWidth - newPageW) / 2);

  const pageLocalX = scrollLeft + cursorX - oldPageLeft;
  const rawScrollLeft = newPageLeft + pageLocalX * ratio - cursorX;
  const maxScrollLeft = Math.max(0, newPageW + 2 * padLeft - viewportWidth);
  const nextScrollLeft = Math.min(maxScrollLeft, Math.max(0, rawScrollLeft));

  // Vertical page-indexed anchor accounting for fixed padTop and gap
  const count = oldRelTops.length;
  if (count === 0 || pageHeightsPt.length === 0) {
    return {
      scrollLeft: nextScrollLeft,
      scrollTop: Math.max(0, (scrollTop + cursorY) * ratio - cursorY),
    };
  }

  const oldStageY = scrollTop + cursorY;
  // Find page index under cursorY using oldRelTops
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (padTop + oldRelTops[mid] + oldHeights[mid] + gap * 0.5 < oldStageY) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const idx = Math.max(0, Math.min(count - 1, lo));
  const oldPageTop = padTop + oldRelTops[idx];
  const oldPageH = Math.max(1, oldHeights[idx]);
  const fracY = (oldStageY - oldPageTop) / oldPageH;

  let newRelTop = 0;
  for (let k = 0; k < idx; k++) {
    const h = Math.max(1, Math.round((pageHeightsPt[k] ?? 792) * newZoom));
    newRelTop += h + gap;
  }
  const newPageH = Math.max(1, Math.round((pageHeightsPt[idx] ?? 792) * newZoom));
  const nextScrollTop = Math.max(0, padTop + newRelTop + fracY * newPageH - cursorY);

  return {
    scrollLeft: nextScrollLeft,
    scrollTop: nextScrollTop,
  };
}

/**
 * Computes the compositor transform (`translate3d(tx, ty, 0) scale(scale)` with `transformOrigin: 0 0`)
 * that positions the scaled `.pdf-pages-stage` identically to where the settled layout will land
 * after `onZoomChange` commits `targetScroll`, eliminating any 1-frame snap or rightward drift.
 */
export function computeZoomPreviewTransform(
  input: CenteredFocalScrollInput & { targetScroll?: FocalScrollOutput }
): ZoomPreviewTransform {
  const {
    scrollLeft,
    scrollTop,
    cursorY,
    viewportWidth,
    oldZoom,
    newZoom,
    pageWidthPt,
    padLeft,
    padTop,
    gap,
    oldRelTops,
    oldHeights,
    pageHeightsPt,
  } = input;

  const targetScroll = input.targetScroll ?? computeCenteredPageFocalScroll(input);
  if (oldZoom <= 0 || newZoom <= 0) {
    return { scale: 1, tx: 0, ty: 0, targetScroll };
  }

  const ratio = newZoom / oldZoom;
  const effectiveOldPadLeft = input.oldPadLeft ?? padLeft;
  const oldPageW = Math.max(1, Math.round(pageWidthPt * oldZoom));
  const newPageW = Math.max(1, Math.round(pageWidthPt * newZoom));
  const oldPageLeft = Math.max(effectiveOldPadLeft, (viewportWidth - oldPageW) / 2);
  const newPageLeft = Math.max(padLeft, (viewportWidth - newPageW) / 2);

  const tx = (newPageLeft - targetScroll.scrollLeft) - (oldPageLeft * ratio - scrollLeft);

  const count = oldRelTops.length;
  let ty: number;
  if (count === 0 || pageHeightsPt.length === 0) {
    ty = (scrollTop + cursorY) * (1 - ratio);
  } else {
    const oldStageY = scrollTop + cursorY;
    let lo = 0;
    let hi = count - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (padTop + oldRelTops[mid] + oldHeights[mid] + gap * 0.5 < oldStageY) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const idx = Math.max(0, Math.min(count - 1, lo));
    const oldPageTop = padTop + oldRelTops[idx];
    let newRelTop = 0;
    for (let k = 0; k < idx; k++) {
      const h = Math.max(1, Math.round((pageHeightsPt[k] ?? 792) * newZoom));
      newRelTop += h + gap;
    }
    const newPageTop = padTop + newRelTop;
    ty = (newPageTop - targetScroll.scrollTop) - (oldPageTop * ratio - scrollTop);
  }

  return { scale: ratio, tx, ty, targetScroll };
}

/**
 * Converts page-relative screen coordinates (top-left origin, CSS px)
 * to canonical PDF user-space points (bottom-left origin, 72 DPI).
 */
export function screenToPdf(
  screenX: number,
  screenY: number,
  pageHeightPt: number,
  scale: number
): PdfPoint {
  return {
    x: screenX / scale,
    y: pageHeightPt - screenY / scale,
  };
}

/**
 * Converts canonical PDF user-space points (bottom-left origin, 72 DPI)
 * back to page-relative screen coordinates (top-left origin, CSS px).
 */
export function pdfToScreen(
  pdfX: number,
  pdfY: number,
  pageHeightPt: number,
  scale: number
): ScreenPoint {
  return {
    x: pdfX * scale,
    y: (pageHeightPt - pdfY) * scale,
  };
}

/**
 * Merges fragmented DOM selection client rects on the same horizontal text line
 * into clean per-line rectangles without bridging across separate columns.
 */
export function mergeLineRects(
  rects: ScreenRect[],
  options?: { yOverlapRatio?: number; maxHorizontalGap?: number }
): ScreenRect[] {
  const valid = rects.filter(
    (r) =>
      Number.isFinite(r.x) &&
      Number.isFinite(r.y) &&
      Number.isFinite(r.width) &&
      Number.isFinite(r.height) &&
      r.width >= 0.5 &&
      r.height >= 0.5
  );
  if (valid.length === 0) return [];

  const yOverlapRatio = options?.yOverlapRatio ?? 0.55;
  const sorted = [...valid].sort((a, b) => a.y - b.y || a.x - b.x);

  const lines: ScreenRect[][] = [];
  for (const rect of sorted) {
    const rectCenterY = rect.y + rect.height / 2;
    let placed = false;

    for (const line of lines) {
      const anchor = line[0];
      const anchorCenterY = anchor.y + anchor.height / 2;
      const threshold = Math.min(rect.height, anchor.height) * yOverlapRatio;
      if (Math.abs(rectCenterY - anchorCenterY) <= threshold) {
        line.push(rect);
        placed = true;
        break;
      }
    }

    if (!placed) {
      lines.push([rect]);
    }
  }

  const merged: ScreenRect[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let curr: ScreenRect = { ...line[0] };

    for (let i = 1; i < line.length; i++) {
      const next = line[i];
      const currRight = curr.x + curr.width;
      const gapLimit = options?.maxHorizontalGap ?? Math.max(8, curr.height * 0.75);

      if (next.x - currRight <= gapLimit) {
        const minX = Math.min(curr.x, next.x);
        const minY = Math.min(curr.y, next.y);
        const maxX = Math.max(currRight, next.x + next.width);
        const maxY = Math.max(curr.y + curr.height, next.y + next.height);
        curr = {
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
        };
      } else {
        merged.push(curr);
        curr = { ...next };
      }
    }
    merged.push(curr);
  }

  return merged;
}

/**
 * Converts a page-relative screen rectangle into an ISO 32000 QuadPoints 8-tuple
 * [TLx, TLy, TRx, TRy, BLx, BLy, BRx, BRy] in PDF user-space points (bottom-left origin).
 */
export function screenRectToPdfQuad(
  rect: ScreenRect,
  pageHeightPt: number,
  scale: number,
  padYPt = 0.75
): PdfQuad {
  const tl = screenToPdf(rect.x, rect.y, pageHeightPt, scale);
  const br = screenToPdf(rect.x + rect.width, rect.y + rect.height, pageHeightPt, scale);

  const minX = Math.min(tl.x, br.x);
  const maxX = Math.max(tl.x, br.x);
  const topY = Math.min(pageHeightPt, Math.max(tl.y, br.y) + padYPt);
  const bottomY = Math.max(0, Math.min(tl.y, br.y) - padYPt);

  return [minX, topY, maxX, topY, minX, bottomY, maxX, bottomY];
}

/**
 * Converts an ISO 32000 QuadPoints 8-tuple back into a page-relative screen rectangle.
 */
export function pdfQuadToScreenRect(
  quad: PdfQuad,
  pageHeightPt: number,
  scale: number
): ScreenRect {
  const xs = [quad[0], quad[2], quad[4], quad[6]];
  const ys = [quad[1], quad[3], quad[5], quad[7]];
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const topLeft = pdfToScreen(minX, maxY, pageHeightPt, scale);
  const bottomRight = pdfToScreen(maxX, minY, pageHeightPt, scale);

  return {
    x: topLeft.x,
    y: topLeft.y,
    width: Math.max(0, bottomRight.x - topLeft.x),
    height: Math.max(0, bottomRight.y - topLeft.y),
  };
}

export function pointInScreenRect(x: number, y: number, rect: ScreenRect): boolean {
  return (
    x >= rect.x &&
    x <= rect.x + rect.width &&
    y >= rect.y &&
    y <= rect.y + rect.height
  );
}
