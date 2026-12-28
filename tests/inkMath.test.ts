import { describe, expect, it } from 'vitest';
import {
  applyPartialEraseToAnnotations,
  buildPenCursorCss,
  clipStrokeByCircle,
  computeStrokeBoundsPdf,
  extractCoalescedPdfPoints,
  findErasedAnnotationIds,
  getStrokePolygonScreen,
  hitTestHighlightAnnotation,
  hitTestImageAnnotation,
  hitTestInkAnnotation,
  hitTestNoteAnnotation,
  hitTestShapeAnnotation,
  hitTestTextAnnotation,
  polygonToSvgPath,
} from '../src/core/inkMath';
import type {
  HighlightAnnotation,
  ImageAnnotation,
  InkAnnotation,
  NoteAnnotation,
  ShapeAnnotation,
  TextAnnotation,
} from '../src/types/annotations';

describe('inkMath', () => {
  it('generates smooth outline polygons and SVG paths for strokes and single-point dots', () => {
    const strokePts = [
      { x: 100, y: 600, pressure: 0.4 },
      { x: 130, y: 615, pressure: 0.6 },
      { x: 165, y: 610, pressure: 0.7 },
      { x: 200, y: 630, pressure: 0.5 },
    ];
    const poly = getStrokePolygonScreen(strokePts, 792, 1.5, 3, true);
    expect(poly.length).toBeGreaterThan(6);

    const svgPath = polygonToSvgPath(poly);
    expect(svgPath.startsWith('M ')).toBe(true);
    expect(svgPath.includes(' Q ')).toBe(true);
    expect(svgPath.endsWith('Z')).toBe(true);

    const dotPoly = getStrokePolygonScreen([{ x: 50, y: 50, pressure: 0.5 }], 792, 1.0, 2.5, true);
    expect(dotPoly.length).toBeGreaterThan(3);
  });

  it('computes accurate padded PDF bounding boxes', () => {
    const bounds = computeStrokeBoundsPdf(
      [
        [
          { x: 10, y: 20 },
          { x: 50, y: 80 },
        ],
        [
          { x: 5, y: 35 },
          { x: 40, y: 90 },
        ],
      ],
      4
    );
    expect(bounds).toEqual([1, 16, 54, 94]);
  });

  it('hit-tests ink strokes and highlights accurately for 1-touch vector erasing', () => {
    const ink: InkAnnotation = {
      id: 'ink-1',
      type: 'ink',
      pageIndex: 0,
      strokes: [
        [
          { x: 100, y: 500 },
          { x: 200, y: 500 },
        ],
      ],
      color: '#0078D4',
      opacity: 1,
      strokeWidth: 2.5,
      createdByApp: true,
    };

    const highlight: HighlightAnnotation = {
      id: 'hl-1',
      type: 'highlight',
      pageIndex: 0,
      quads: [[100, 320, 220, 320, 100, 300, 220, 300]],
      color: '#FFE666',
      opacity: 0.42,
      createdByApp: true,
    };

    // Direct hit on mid-segment of ink
    expect(hitTestInkAnnotation({ x: 150, y: 504 }, ink, 8)).toBe(true);
    // Miss outside radius
    expect(hitTestInkAnnotation({ x: 150, y: 525 }, ink, 8)).toBe(false);

    // Hit inside highlight quad
    expect(hitTestHighlightAnnotation({ x: 160, y: 310 }, highlight, 2)).toBe(true);
    expect(hitTestHighlightAnnotation({ x: 160, y: 340 }, highlight, 2)).toBe(false);

    // Combined eraser query
    expect(findErasedAnnotationIds({ x: 150, y: 502 }, [ink, highlight], 8)).toEqual(['ink-1']);
    expect(findErasedAnnotationIds({ x: 160, y: 310 }, [ink, highlight], 8)).toEqual(['hl-1']);
    expect(findErasedAnnotationIds({ x: 400, y: 400 }, [ink, highlight], 8)).toEqual([]);
  });

  it('clips ink strokes cleanly with circle-segment math for part-by-part erasing', () => {
    // 1. Splitting a single long segment in two around a middle circle
    const split = clipStrokeByCircle(
      [
        { x: 0, y: 0, pressure: 0.2 },
        { x: 100, y: 0, pressure: 0.8 },
      ],
      { x: 50, y: 0 },
      10
    );
    expect(split).toHaveLength(2);
    expect(split[0][0]).toMatchObject({ x: 0, y: 0 });
    expect(split[0][1].x).toBeCloseTo(40, 5);
    expect(split[1][0].x).toBeCloseTo(60, 5);
    expect(split[1][1]).toMatchObject({ x: 100, y: 0 });

    // 2. Trimming the end of a segment
    const trimmed = clipStrokeByCircle(
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
      ],
      { x: 50, y: 0 },
      15
    );
    expect(trimmed).toHaveLength(1);
    expect(trimmed[0][1].x).toBeCloseTo(35, 5);

    // 3. Completely inside the circle -> erased
    const erased = clipStrokeByCircle(
      [
        { x: 45, y: 0 },
        { x: 55, y: 0 },
      ],
      { x: 50, y: 0 },
      20
    );
    expect(erased).toHaveLength(0);

    // 4. Untouched stroke outside circle -> intact
    const untouched = clipStrokeByCircle(
      [
        { x: 0, y: 100 },
        { x: 100, y: 100 },
      ],
      { x: 50, y: 0 },
      10
    );
    expect(untouched).toHaveLength(1);
    expect(untouched[0]).toEqual([
      { x: 0, y: 100 },
      { x: 100, y: 100 },
    ]);
  });

  it('applies partial erasing to ink annotations and multi-quad highlights', () => {
    const extInk: InkAnnotation = {
      id: 'ext-ink',
      type: 'ink',
      pageIndex: 0,
      strokes: [
        [
          { x: 0, y: 200 },
          { x: 100, y: 200 },
        ],
      ],
      color: '#1A1A1A',
      opacity: 1,
      strokeWidth: 2,
      createdByApp: false,
      sourceKey: 'ext-ink-nm',
    };

    const multiQuadHighlight: HighlightAnnotation = {
      id: 'hl-multi',
      type: 'highlight',
      pageIndex: 0,
      quads: [
        [10, 120, 110, 120, 10, 100, 110, 100],
        [10, 90, 110, 90, 10, 70, 110, 70],
      ],
      color: '#FFE666',
      opacity: 0.42,
      createdByApp: true,
    };

    // Slice middle of third-party ink stroke -> splits into 2 sub-strokes & promotes to createdByApp
    const inkResult = applyPartialEraseToAnnotations(
      [{ x: 50, y: 200 }],
      [extInk, multiQuadHighlight],
      10
    );
    expect(inkResult.changed).toBe(true);
    expect(inkResult.removedSourceKeys).toEqual(['ext-ink-nm']);
    const updatedInk = inkResult.nextPageAnnotations[0] as InkAnnotation;
    expect(updatedInk.createdByApp).toBe(true);
    expect(updatedInk.strokes).toHaveLength(2);

    // Erase only the first line quad of the multi-line highlight
    const hlResult = applyPartialEraseToAnnotations(
      [{ x: 50, y: 110 }],
      inkResult.nextPageAnnotations,
      8
    );
    expect(hlResult.changed).toBe(true);
    const updatedHl = hlResult.nextPageAnnotations[1] as HighlightAnnotation;
    expect(updatedHl.quads).toHaveLength(1);
    expect(updatedHl.quads[0]).toEqual([10, 90, 110, 90, 10, 70, 110, 70]);
  });

  it('hit-tests and erases text annotations cleanly', () => {
    const textAnnot: TextAnnotation = {
      id: 'txt-1',
      type: 'text',
      pageIndex: 0,
      x: 100,
      y: 500,
      width: 180,
      text: 'Hello ComfyPDF',
      fontFamily: 'sans',
      fontSize: 14,
      color: '#1A1A1A',
      bold: false,
      italic: false,
      underline: false,
      createdByApp: false,
      sourceKey: 'ext-text-1',
    };

    expect(hitTestTextAnnotation({ x: 140, y: 492 }, textAnnot, 4)).toBe(true);
    expect(hitTestTextAnnotation({ x: 400, y: 492 }, textAnnot, 4)).toBe(false);
    expect(findErasedAnnotationIds({ x: 140, y: 492 }, [textAnnot], 8)).toEqual(['txt-1']);

    const res = applyPartialEraseToAnnotations([{ x: 140, y: 492 }], [textAnnot], 8);
    expect(res.changed).toBe(true);
    expect(res.nextPageAnnotations).toHaveLength(0);
    expect(res.removedSourceKeys).toEqual(['ext-text-1']);
  });

  it('hit-tests shapes, sticky notes, and builds Edge pen cursor CSS', () => {
    const rect: ShapeAnnotation = {
      id: 'rect-1',
      type: 'shape',
      shapeKind: 'rect',
      pageIndex: 0,
      x1: 100,
      y1: 500,
      x2: 200,
      y2: 400,
      color: '#D92B2B',
      fillColor: 'transparent',
      strokeWidth: 2,
      opacity: 1,
      createdByApp: true,
    };
    const circle: ShapeAnnotation = {
      id: 'circle-1',
      type: 'shape',
      shapeKind: 'circle',
      pageIndex: 0,
      x1: 250,
      y1: 500,
      x2: 350,
      y2: 400,
      color: '#0078D4',
      fillColor: 'transparent',
      strokeWidth: 2,
      opacity: 1,
      createdByApp: true,
    };
    const note: NoteAnnotation = {
      id: 'note-1',
      type: 'note',
      pageIndex: 0,
      x: 400,
      y: 500,
      color: '#FFF176',
      text: 'Check this',
      createdByApp: true,
    };

    // Border hit on hollow rect vs center miss
    expect(hitTestShapeAnnotation({ x: 100, y: 450 }, rect, 6)).toBe(true);
    expect(hitTestShapeAnnotation({ x: 150, y: 450 }, rect, 6)).toBe(false);

    // Edge hit on hollow circle vs center miss
    expect(hitTestShapeAnnotation({ x: 300, y: 500 }, circle, 6)).toBe(true);
    expect(hitTestShapeAnnotation({ x: 300, y: 450 }, circle, 6)).toBe(false);

    // Sticky note hit
    expect(hitTestNoteAnnotation({ x: 410, y: 490 }, note, 4)).toBe(true);
    expect(hitTestNoteAnnotation({ x: 460, y: 490 }, note, 4)).toBe(false);

    expect(findErasedAnnotationIds({ x: 410, y: 490 }, [rect, circle, note], 8)).toEqual([
      'note-1',
    ]);

    const cursorCss = buildPenCursorCss('#D92B2B');
    expect(cursorCss.startsWith('url("data:image/svg+xml,')).toBe(true);
    expect(cursorCss.includes('%23D92B2B')).toBe(true);
    expect(cursorCss.endsWith('2 22, crosshair')).toBe(true);
  });

  it('hit-tests and erases image annotations in both stroke and partial modes', () => {
    const imgAnnot: ImageAnnotation = {
      id: 'img-1',
      type: 'image',
      pageIndex: 0,
      x: 100,
      y: 500,
      width: 120,
      height: 80,
      mimeType: 'image/png',
      dataBase64: '',
      aspectRatio: 1.5,
      opacity: 1,
      createdByApp: true,
    };

    expect(hitTestImageAnnotation({ x: 160, y: 460 }, imgAnnot, 4)).toBe(true);
    expect(hitTestImageAnnotation({ x: 300, y: 460 }, imgAnnot, 4)).toBe(false);
    expect(findErasedAnnotationIds({ x: 300, y: 460 }, [imgAnnot], 8)).toEqual([]);
    expect(findErasedAnnotationIds({ x: 160, y: 460 }, [imgAnnot], 8)).toEqual(['img-1']);

    const missPartial = applyPartialEraseToAnnotations([{ x: 300, y: 460 }], [imgAnnot], 8);
    expect(missPartial.changed).toBe(false);
    expect(missPartial.nextPageAnnotations).toHaveLength(1);

    const hitPartial = applyPartialEraseToAnnotations([{ x: 160, y: 460 }], [imgAnnot], 8);
    expect(hitPartial.changed).toBe(true);
    expect(hitPartial.nextPageAnnotations).toHaveLength(0);
  });

  it('extractCoalescedPdfPoints extends past page horizontal bounds when horizontalMarginPx > 0', () => {
    const pageRect = { left: 300, top: 100, width: 612, height: 792 } as DOMRect;
    const leftMarginEv = {
      clientX: 150,
      clientY: 200,
      pointerType: 'pen',
      pressure: 0.75,
    } as unknown as PointerEvent;
    const rightMarginEv = {
      clientX: 1050,
      clientY: 200,
      pointerType: 'pen',
      pressure: 0.75,
    } as unknown as PointerEvent;

    // Default clamps to [0, width]
    expect(extractCoalescedPdfPoints(leftMarginEv, pageRect, 792, 1)[0].x).toBe(0);
    expect(extractCoalescedPdfPoints(rightMarginEv, pageRect, 792, 1)[0].x).toBe(612);

    // With 260px side margin allowance, negative and > width coordinates are preserved
    expect(extractCoalescedPdfPoints(leftMarginEv, pageRect, 792, 1, 260)[0].x).toBe(-150);
    expect(extractCoalescedPdfPoints(rightMarginEv, pageRect, 792, 1, 260)[0].x).toBe(750);
  });
});
