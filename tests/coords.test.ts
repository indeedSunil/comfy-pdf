import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  fitPageZoom,
  computeCenteredPageFocalScroll,
  computeFocalScroll,
  computeZoomPreviewTransform,
  mergeLineRects,
  pdfQuadToScreenRect,
  pdfToScreen,
  pointInScreenRect,
  screenRectToPdfQuad,
  screenToPdf,
} from '../src/core/coords';

describe('coords', () => {
  it.each([[320, 612], [390, 595], [640, 842], [844, 612], [1024, 595]])(
    'fits a %ipx viewport around a %ipt sheet without horizontal overflow',
    (width, page) => {
      const available = width - (width <= 640 ? 16 : 48);
      const sheet = Math.round(page * fitPageZoom(width, page, width <= 640));
      expect(sheet).toBeLessThanOrEqual(available);
      expect(sheet).toBeGreaterThanOrEqual(available - 1);
    }
  );

  it('clamps zoom safely within bounds', () => {
    expect(clampZoom(0.05)).toBe(MIN_ZOOM);
    expect(clampZoom(12)).toBe(MAX_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1.0);
    expect(clampZoom(1.5)).toBe(1.5);
  });

  it('keeps the PDF coordinate under the cursor pinned during focal zoom', () => {
    const oldZoom = 1.0;
    const newZoom = 2.0;
    const scrollLeft = 100;
    const scrollTop = 250;
    const cursorX = 320;
    const cursorY = 180;

    // Document-space pixel before zoom
    const docXBefore = (scrollLeft + cursorX) / oldZoom;
    const docYBefore = (scrollTop + cursorY) / oldZoom;

    const next = computeFocalScroll({
      scrollLeft,
      scrollTop,
      cursorX,
      cursorY,
      oldZoom,
      newZoom,
    });

    const docXAfter = (next.scrollLeft + cursorX) / newZoom;
    const docYAfter = (next.scrollTop + cursorY) / newZoom;

    expect(docXAfter).toBeCloseTo(docXBefore, 6);
    expect(docYAfter).toBeCloseTo(docYBefore, 6);
  });

  it('never returns negative focal scroll offsets', () => {
    const next = computeFocalScroll({
      scrollLeft: 0,
      scrollTop: 0,
      cursorX: 200,
      cursorY: 200,
      oldZoom: 2.0,
      newZoom: 0.5,
    });
    expect(next.scrollLeft).toBe(0);
    expect(next.scrollTop).toBe(0);
  });

  it('keeps horizontally centered pages centered when zooming across viewport width boundary', () => {
    // Viewport is 1200px wide, page is 612pt -> at 1.0x it is 612px wide, centered at left = 294px.
    // Zooming to 2.5x makes page 1530px wide (wider than 1200px viewport), so left collapses to padLeft=24px.
    // Cursor at viewport center (600px) should keep page center (765px) under cursorX=600px.
    const next = computeCenteredPageFocalScroll({
      scrollLeft: 0,
      scrollTop: 0,
      cursorX: 600,
      cursorY: 300,
      viewportWidth: 1200,
      oldZoom: 1.0,
      newZoom: 2.5,
      pageWidthPt: 612,
      padLeft: 24,
      padTop: 20,
      gap: 16,
      oldRelTops: new Float64Array([0, 808]),
      oldHeights: new Float64Array([792, 792]),
      pageHeightsPt: [792, 792],
    });
    const newPageW = Math.round(612 * 2.5);
    const newPageCenterStageX = 24 + newPageW / 2;
    expect(next.scrollLeft + 600).toBeCloseTo(newPageCenterStageX, 1);
  });

  it('keeps scrollLeft at 0 when zoomed page still fits inside viewportWidth', () => {
    const next = computeCenteredPageFocalScroll({
      scrollLeft: 0,
      scrollTop: 0,
      cursorX: 600,
      cursorY: 300,
      viewportWidth: 1200,
      oldZoom: 0.8,
      newZoom: 1.4,
      pageWidthPt: 612,
      padLeft: 24,
      padTop: 20,
      gap: 16,
      oldRelTops: new Float64Array([0]),
      oldHeights: new Float64Array([Math.round(792 * 0.8)]),
      pageHeightsPt: [792],
    });
    expect(next.scrollLeft).toBe(0);
  });

  it('anchors vertical focal point accurately on multi-page PDFs with fixed padTop and gap', () => {
    const padTop = 20;
    const gap = 16;
    const h0 = 792;
    const relTops = new Float64Array([0, h0 + gap, 2 * (h0 + gap)]);
    const heights = new Float64Array([h0, h0, h0]);
    const cursorY = 400;
    const scrollTop = 20 + 2 * (h0 + gap) + h0 * 0.5 - cursorY;

    const next = computeCenteredPageFocalScroll({
      scrollLeft: 0,
      scrollTop,
      cursorX: 500,
      cursorY,
      viewportWidth: 1200,
      oldZoom: 1.0,
      newZoom: 2.0,
      pageWidthPt: 612,
      padLeft: 24,
      padTop,
      gap,
      oldRelTops: relTops,
      oldHeights: heights,
      pageHeightsPt: [792, 792, 792],
    });

    const newH0 = Math.round(792 * 2.0);
    const expectedPage3Mid = padTop + 2 * (newH0 + gap) + newH0 * 0.5;
    expect(next.scrollTop + cursorY).toBeCloseTo(expectedPage3Mid, 1);
  });

  it('round-trips screen <-> PDF 72-DPI bottom-left coordinates accurately', () => {
    const pageHeightPt = 792;
    const scale = 1.75;
    const input = { x: 245, y: 510 };

    const pdfPt = screenToPdf(input.x, input.y, pageHeightPt, scale);
    expect(pdfPt.x).toBeCloseTo(140, 6);
    expect(pdfPt.y).toBeCloseTo(792 - 510 / 1.75, 6);

    const screenPt = pdfToScreen(pdfPt.x, pdfPt.y, pageHeightPt, scale);
    expect(screenPt.x).toBeCloseTo(input.x, 6);
    expect(screenPt.y).toBeCloseTo(input.y, 6);
  });

  it('merges same-line rects while keeping separate lines and columns distinct', () => {
    const merged = mergeLineRects([
      { x: 0, y: 0, width: 0.2, height: 14 }, // degenerate -> stripped
      { x: 50, y: 100, width: 40, height: 14 },
      { x: 94, y: 101, width: 60, height: 13 }, // adjacent word on line 1 -> merge
      { x: 320, y: 100, width: 55, height: 14 }, // far column on line 1 -> keep separate
      { x: 50, y: 124, width: 85, height: 14 }, // line 2 -> keep separate
    ]);

    expect(merged).toHaveLength(3);
    expect(merged[0]).toEqual({ x: 50, y: 100, width: 104, height: 14 });
    expect(merged[1]).toEqual({ x: 320, y: 100, width: 55, height: 14 });
    expect(merged[2]).toEqual({ x: 50, y: 124, width: 85, height: 14 });
  });

  it('produces valid ISO 32000 QuadPoints 8-tuples and round-trips across zoom levels', () => {
    const pageHeightPt = 792;
    const captureScale = 1.5;
    const rect = { x: 75, y: 150, width: 180, height: 21 };

    const quad = screenRectToPdfQuad(rect, pageHeightPt, captureScale, 0);
    // [TLx, TLy, TRx, TRy, BLx, BLy, BRx, BRy]
    expect(quad[0]).toBeCloseTo(50, 6);
    expect(quad[2]).toBeCloseTo(170, 6);
    expect(quad[1]).toBeCloseTo(quad[3], 6); // TLy === TRy
    expect(quad[5]).toBeCloseTo(quad[7], 6); // BLy === BRy
    expect(quad[1]).toBeGreaterThan(quad[5]); // Top > Bottom in PDF space

    for (const renderScale of [1.0, 1.5, 2.25]) {
      const projected = pdfQuadToScreenRect(quad, pageHeightPt, renderScale);
      const ratio = renderScale / captureScale;
      expect(projected.x).toBeCloseTo(rect.x * ratio, 5);
      expect(projected.y).toBeCloseTo(rect.y * ratio, 5);
      expect(projected.width).toBeCloseTo(rect.width * ratio, 5);
      expect(projected.height).toBeCloseTo(rect.height * ratio, 5);
    }

    expect(pointInScreenRect(80, 160, rect)).toBe(true);
    expect(pointInScreenRect(20, 160, rect)).toBe(false);
  });

  it('handles distinct oldPadLeft vs padLeft and matches zoom preview transform to settled layout', () => {
    const pageWidthPt = 612;
    const oldZoom = 1.0;
    const newZoom = 2.0;
    const viewportWidth = 1000;
    const oldPadLeft = 284; // expanded margin at 1.0x
    const padLeft = 544; // expanded margin at 2.0x
    const padTop = 20;
    const gap = 16;
    const oldRelTops = new Float64Array([0, 808]);
    const oldHeights = new Float64Array([792, 792]);
    const pageHeightsPt = [792, 792];
    const scrollLeft = 40;
    const scrollTop = 300;
    const cursorX = viewportWidth / 2;
    const cursorY = 350;

    const input = {
      scrollLeft,
      scrollTop,
      cursorX,
      cursorY,
      viewportWidth,
      oldZoom,
      newZoom,
      pageWidthPt,
      oldPadLeft,
      padLeft,
      padTop,
      gap,
      oldRelTops,
      oldHeights,
      pageHeightsPt,
    };

    const preview = computeZoomPreviewTransform(input);
    const oldPageLeft = Math.max(oldPadLeft, (viewportWidth - Math.round(pageWidthPt * oldZoom)) / 2);
    const newPageLeft = Math.max(padLeft, (viewportWidth - Math.round(pageWidthPt * newZoom)) / 2);
    const previewPageScreenX = -scrollLeft + preview.tx + oldPageLeft * preview.scale;
    const settledPageScreenX = newPageLeft - preview.targetScroll.scrollLeft;
    expect(previewPageScreenX).toBeCloseTo(settledPageScreenX, 1);

    const previewPageScreenY = -scrollTop + preview.ty + padTop * preview.scale;
    const settledPageScreenY = padTop - preview.targetScroll.scrollTop;
    expect(previewPageScreenY).toBeCloseTo(settledPageScreenY, 1);

    // Fits inside viewport case (no horizontal drift)
    const fitInput = {
      ...input,
      oldZoom: 0.7,
      newZoom: 1.0,
      oldPadLeft: 24,
      padLeft: 24,
      scrollLeft: 0,
      scrollTop: 0,
    };
    const fitPreview = computeZoomPreviewTransform(fitInput);
    expect(fitPreview.targetScroll.scrollLeft).toBe(0);
    const fitOldLeft = Math.max(24, (viewportWidth - Math.round(pageWidthPt * 0.7)) / 2);
    const fitNewLeft = Math.max(24, (viewportWidth - Math.round(pageWidthPt * 1.0)) / 2);
    expect(fitPreview.tx + fitOldLeft * fitPreview.scale).toBeCloseTo(fitNewLeft, 1);
  });
});
