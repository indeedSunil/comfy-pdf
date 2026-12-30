import { hitTestShape } from './shapeGeometry';
import { getStroke } from 'perfect-freehand';
import { pdfToScreen, screenToPdf, type PdfPoint } from './coords';
import type {
  Annotation,
  HighlightAnnotation,
  ImageAnnotation,
  InkAnnotation,
  NoteAnnotation,
  PdfRect,
  ShapeAnnotation,
  TextAnnotation,
} from '../types/annotations';

/**
 * Builds a tilted pen-nib SVG cursor with colored tip and crisp white halo
 * anchored at hotspot (2, 22).
 */
export function buildPenCursorCss(colorHex: string): string {
  const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(colorHex) ? colorHex : '#0078D4';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
    `<path d="M17.5 2.5l4 4L8.5 19.5l-5.5 1.5 1.5-5.5z" fill="#1e222a" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M4.5 15.5l4 4-5.5 1.5z" fill="${safeColor}" stroke="#ffffff" stroke-width="1" stroke-linejoin="round"/>` +
    `<path d="M15.2 4.8l4 4" stroke="${safeColor}" stroke-width="2" stroke-linecap="round"/>` +
    `</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 22, crosshair`;
}

/**
 * Extracts high-frequency coalesced pointer samples (120-240 Hz on pens/touchpads)
 * and maps them into canonical PDF user-space points (72 DPI, bottom-left origin).
 */
export function extractCoalescedPdfPoints(
  e: PointerEvent,
  pageRect: DOMRect,
  pageHeightPt: number,
  scale: number,
  horizontalMarginPx = 0
): PdfPoint[] {
  const coalesced =
    typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
  const samples = coalesced.length > 0 ? coalesced : [e];
  const points: PdfPoint[] = [];

  const margin = horizontalMarginPx > 0 ? horizontalMarginPx : 0;
  const minX = margin === 0 ? 0 : -margin;
  const maxX = pageRect.width + margin;

  for (const sample of samples) {
    const localX = Math.max(minX, Math.min(maxX, sample.clientX - pageRect.left));
    const localY = Math.max(0, Math.min(pageRect.height, sample.clientY - pageRect.top));
    const pt = screenToPdf(localX, localY, pageHeightPt, scale);
    const pressure =
      sample.pointerType === 'pen' && sample.pressure > 0 ? sample.pressure : 0.5;

    const prev = points[points.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.15) {
      continue;
    }

    points.push({ x: pt.x, y: pt.y, pressure });
  }

  return points;
}

/**
 * Converts a PDF-space stroke into a smooth variable-width screen-space outline polygon.
 */
export function getStrokePolygonScreen(
  pointsPdf: PdfPoint[],
  pageHeightPt: number,
  scale: number,
  strokeWidthPt: number,
  isComplete = true
): number[][] {
  if (pointsPdf.length === 0) return [];

  const hasRealPressure = pointsPdf.some(
    (p) => p.pressure !== undefined && Math.abs(p.pressure - 0.5) > 0.01
  );

  const screenPoints = pointsPdf.map((pt) => {
    const s = pdfToScreen(pt.x, pt.y, pageHeightPt, scale);
    return [s.x, s.y, pt.pressure ?? 0.5];
  });

  return getStroke(screenPoints, {
    size: Math.max(1.5, strokeWidthPt * scale * 1.4),
    thinning: 0.45,
    smoothing: 0.62,
    streamline: 0.55,
    simulatePressure: !hasRealPressure,
    last: isComplete,
  });
}

function average(a: number, b: number): number {
  return (a + b) / 2;
}

/**
 * Converts a `perfect-freehand` outline polygon into a smooth closed SVG path (`M ... Q ... Z`).
 */
export function polygonToSvgPath(polygon: number[][]): string {
  const len = polygon.length;
  if (len === 0) return '';
  if (len < 3) {
    return `M ${polygon[0][0].toFixed(2)},${polygon[0][1].toFixed(2)} Z`;
  }

  let d = `M ${polygon[0][0].toFixed(2)},${polygon[0][1].toFixed(2)} Q `;
  for (let i = 0; i < len; i++) {
    const [x0, y0] = polygon[i];
    const [x1, y1] = polygon[(i + 1) % len];
    d += `${x0.toFixed(2)},${y0.toFixed(2)} ${average(x0, x1).toFixed(2)},${average(y0, y1).toFixed(2)} `;
  }
  return `${d}Z`;
}

/**
 * Draws a `perfect-freehand` outline polygon directly onto a 2D canvas without React re-renders.
 */
export function drawPolygonToCanvas(
  ctx: CanvasRenderingContext2D,
  polygon: number[][],
  color: string,
  opacity: number
): void {
  const len = polygon.length;
  if (len === 0) return;

  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity;
  ctx.beginPath();

  if (len < 3) {
    ctx.arc(polygon[0][0], polygon[0][1], 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.moveTo(polygon[0][0], polygon[0][1]);
  for (let i = 0; i < len; i++) {
    const [x0, y0] = polygon[i];
    const [x1, y1] = polygon[(i + 1) % len];
    ctx.quadraticCurveTo(x0, y0, average(x0, x1), average(y0, y1));
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Computes an axis-aligned bounding box [minX, minY, maxX, maxY] in PDF points.
 */
export function computeStrokeBoundsPdf(strokes: PdfPoint[][], padPt = 0): PdfRect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const stroke of strokes) {
    for (const pt of stroke) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  if (!Number.isFinite(minX)) {
    return [0, 0, 0, 0];
  }

  return [minX - padPt, minY - padPt, maxX + padPt, maxY + padPt];
}

export function pointToSegmentDistanceSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

export function hitTestInkAnnotation(
  pointPdf: PdfPoint,
  ink: InkAnnotation,
  eraserRadiusPdf = 8
): boolean {
  const hitRadius = eraserRadiusPdf + ink.strokeWidth * 0.6;
  const [minX, minY, maxX, maxY] = computeStrokeBoundsPdf(ink.strokes, hitRadius);

  if (
    pointPdf.x < minX ||
    pointPdf.x > maxX ||
    pointPdf.y < minY ||
    pointPdf.y > maxY
  ) {
    return false;
  }

  const hitRadiusSq = hitRadius * hitRadius;
  for (const stroke of ink.strokes) {
    if (stroke.length === 0) continue;
    if (stroke.length === 1) {
      const dx = pointPdf.x - stroke[0].x;
      const dy = pointPdf.y - stroke[0].y;
      if (dx * dx + dy * dy <= hitRadiusSq) return true;
      continue;
    }
    for (let i = 0; i < stroke.length - 1; i++) {
      const a = stroke[i];
      const b = stroke[i + 1];
      if (pointToSegmentDistanceSq(pointPdf.x, pointPdf.y, a.x, a.y, b.x, b.y) <= hitRadiusSq) {
        return true;
      }
    }
  }

  return false;
}

export function hitTestHighlightAnnotation(
  pointPdf: PdfPoint,
  highlight: HighlightAnnotation,
  padPdf = 2
): boolean {
  for (const quad of highlight.quads) {
    const minX = Math.min(quad[0], quad[2], quad[4], quad[6]) - padPdf;
    const maxX = Math.max(quad[0], quad[2], quad[4], quad[6]) + padPdf;
    const minY = Math.min(quad[1], quad[3], quad[5], quad[7]) - padPdf;
    const maxY = Math.max(quad[1], quad[3], quad[5], quad[7]) + padPdf;

    if (
      pointPdf.x >= minX &&
      pointPdf.x <= maxX &&
      pointPdf.y >= minY &&
      pointPdf.y <= maxY
    ) {
      return true;
    }
  }
  return false;
}

export function hitTestTextAnnotation(
  pointPdf: PdfPoint,
  textAnnot: TextAnnotation,
  padPdf = 4
): boolean {
  const lines = Math.max(1, textAnnot.text.split(/\r?\n/).length);
  const approxHeight = Math.max(20, lines * textAnnot.fontSize * 1.35 + 8);
  const minX = textAnnot.x - padPdf;
  const maxX = textAnnot.x + textAnnot.width + padPdf;
  const minY = textAnnot.y - approxHeight - padPdf;
  const maxY = textAnnot.y + padPdf;

  return (
    pointPdf.x >= minX &&
    pointPdf.x <= maxX &&
    pointPdf.y >= minY &&
    pointPdf.y <= maxY
  );
}

export function hitTestShapeAnnotation(
  pointPdf: PdfPoint,
  shape: ShapeAnnotation,
  radiusPdf = 8
): boolean {
  const hitR = radiusPdf + shape.strokeWidth * 0.6;
  const hitRSq = hitR * hitR;

  if (shape.shapeKind === 'arrow') return hitTestShape(shape,pointPdf,radiusPdf);
  if (shape.shapeKind === 'line') {
    return (
      pointToSegmentDistanceSq(
        pointPdf.x,
        pointPdf.y,
        shape.x1,
        shape.y1,
        shape.x2,
        shape.y2
      ) <= hitRSq
    );
  }

  const minX = Math.min(shape.x1, shape.x2);
  const maxX = Math.max(shape.x1, shape.x2);
  const minY = Math.min(shape.y1, shape.y2);
  const maxY = Math.max(shape.y1, shape.y2);
  const hasFill = Boolean(shape.fillColor && shape.fillColor !== 'transparent');

  if (shape.shapeKind === 'rect') {
    if (
      hasFill &&
      pointPdf.x >= minX - hitR &&
      pointPdf.x <= maxX + hitR &&
      pointPdf.y >= minY - hitR &&
      pointPdf.y <= maxY + hitR
    ) {
      return true;
    }
    const edges: Array<[number, number, number, number]> = [
      [minX, minY, maxX, minY],
      [maxX, minY, maxX, maxY],
      [maxX, maxY, minX, maxY],
      [minX, maxY, minX, minY],
    ];
    return edges.some(
      ([ax, ay, bx, by]) => pointToSegmentDistanceSq(pointPdf.x, pointPdf.y, ax, ay, bx, by) <= hitRSq
    );
  }

  // Circle / Ellipse
  const rx = Math.max(1, (maxX - minX) / 2);
  const ry = Math.max(1, (maxY - minY) / 2);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const nx = (pointPdf.x - cx) / rx;
  const ny = (pointPdf.y - cy) / ry;
  const normDist = Math.hypot(nx, ny);
  const normTol = hitR / Math.min(rx, ry);

  if (hasFill) {
    return normDist <= 1 + normTol;
  }
  return Math.abs(normDist - 1) <= normTol;
}

export function hitTestNoteAnnotation(
  pointPdf: PdfPoint,
  note: NoteAnnotation,
  padPdf = 4
): boolean {
  const size = 22;
  return (
    pointPdf.x >= note.x - padPdf &&
    pointPdf.x <= note.x + size + padPdf &&
    pointPdf.y >= note.y - size - padPdf &&
    pointPdf.y <= note.y + padPdf
  );
}

export function hitTestImageAnnotation(
  pointPdf: PdfPoint,
  image: ImageAnnotation,
  padPdf = 4
): boolean {
  return (
    pointPdf.x >= image.x - padPdf &&
    pointPdf.x <= image.x + image.width + padPdf &&
    pointPdf.y >= image.y - image.height - padPdf &&
    pointPdf.y <= image.y + padPdf
  );
}

/**
 * Returns IDs of all ink strokes, highlights, text boxes, shapes, notes, and images touched by the eraser point.
 */
export function findErasedAnnotationIds(
  pointPdf: PdfPoint,
  pageAnnotations: Annotation[],
  eraserRadiusPdf = 8
): string[] {
  const hits: string[] = [];
  for (const annot of pageAnnotations) {
    if (annot.type === 'ink') {
      if (hitTestInkAnnotation(pointPdf, annot, eraserRadiusPdf)) {
        hits.push(annot.id);
      }
    } else if (annot.type === 'text') {
      if (hitTestTextAnnotation(pointPdf, annot, Math.min(6, eraserRadiusPdf * 0.5))) {
        hits.push(annot.id);
      }
    } else if (annot.type === 'shape') {
      if (hitTestShapeAnnotation(pointPdf, annot, eraserRadiusPdf)) {
        hits.push(annot.id);
      }
    } else if (annot.type === 'note') {
      if (hitTestNoteAnnotation(pointPdf, annot, Math.min(6, eraserRadiusPdf * 0.5))) {
        hits.push(annot.id);
      }
    } else if (annot.type === 'image') {
      if (hitTestImageAnnotation(pointPdf, annot, Math.min(6, eraserRadiusPdf * 0.5))) {
        hits.push(annot.id);
      }
    } else if (hitTestHighlightAnnotation(pointPdf, annot, Math.min(4, eraserRadiusPdf * 0.4))) {
      hits.push(annot.id);
    }
  }
  return hits;
}

function interpolatePoint(a: PdfPoint, b: PdfPoint, t: number): PdfPoint {
  const pa = a.pressure ?? 0.5;
  const pb = b.pressure ?? 0.5;
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: pa + (pb - pa) * t,
  };
}

function polylineLength(pts: PdfPoint[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    len += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
  }
  return len;
}

/**
 * Clips a vector stroke polyline against a circular eraser in PDF user-space,
 * returning 0, 1, or multiple surviving sub-strokes using exact circle-segment intersections.
 */
export function clipStrokeByCircle(
  points: PdfPoint[],
  center: PdfPoint,
  radius: number
): PdfPoint[][] {
  if (points.length === 0) return [];
  const rSq = radius * radius;

  if (points.length === 1) {
    const dx = points[0].x - center.x;
    const dy = points[0].y - center.y;
    return dx * dx + dy * dy > rSq ? [[points[0]]] : [];
  }

  const out: PdfPoint[][] = [];
  let current: PdfPoint[] = [];

  const flushCurrent = () => {
    if (current.length >= 2 && polylineLength(current) >= 0.5) {
      out.push(current);
    }
    current = [];
  };

  const pushPoint = (pt: PdfPoint) => {
    const prev = current[current.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > 1e-4) {
      current.push(pt);
    }
  };

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;

    if (lenSq < 1e-8) continue;

    const fx = a.x - center.x;
    const fy = a.y - center.y;
    const coeffB = 2 * (fx * dx + fy * dy);
    const coeffC = fx * fx + fy * fy - rSq;
    const disc = coeffB * coeffB - 4 * lenSq * coeffC;

    if (disc <= 0) {
      // Entire line does not cross circle interior
      pushPoint(a);
      pushPoint(b);
      continue;
    }

    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-coeffB - sqrtDisc) / (2 * lenSq);
    const t2 = (-coeffB + sqrtDisc) / (2 * lenSq);

    // No overlap with [0, 1]
    if (t2 <= 0 || t1 >= 1) {
      pushPoint(a);
      pushPoint(b);
      continue;
    }

    // Outside interval before t1: [0, min(1, t1)]
    if (t1 > 1e-5) {
      const endT = Math.min(1, t1);
      pushPoint(a);
      pushPoint(interpolatePoint(a, b, endT));
    }

    // Inside circle on [max(0, t1), min(1, t2)] -> break sub-stroke
    if (t1 < 1 - 1e-5 && t2 > 1e-5) {
      flushCurrent();
    }

    // Outside interval after t2: [max(0, t2), 1]
    if (t2 < 1 - 1e-5) {
      const startT = Math.max(0, t2);
      pushPoint(interpolatePoint(a, b, startT));
      pushPoint(b);
    }
  }

  flushCurrent();
  return out;
}

/**
 * Applies part-by-part vector erasing across all annotations on a page.
 * Splits intersected ink strokes into surviving sub-strokes and removes touched highlight quads.
 */
export function applyPartialEraseToAnnotations(
  eraserPointsPdf: PdfPoint[],
  pageAnnotations: Annotation[],
  eraserRadiusPdf: number
): {
  nextPageAnnotations: Annotation[];
  removedSourceKeys: string[];
  changed: boolean;
} {
  if (eraserPointsPdf.length === 0 || pageAnnotations.length === 0) {
    return { nextPageAnnotations: pageAnnotations, removedSourceKeys: [], changed: false };
  }

  let changed = false;
  const removedSourceKeys: string[] = [];
  const nextPageAnnotations: Annotation[] = [];

  for (const annot of pageAnnotations) {
    if (annot.type === 'ink') {
      const effectiveRadius = eraserRadiusPdf + annot.strokeWidth * 0.25;
      const [minX, minY, maxX, maxY] = computeStrokeBoundsPdf(annot.strokes, effectiveRadius);
      const anyNear = eraserPointsPdf.some(
        (pt) => pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY
      );

      if (!anyNear) {
        nextPageAnnotations.push(annot);
        continue;
      }

      let strokes = annot.strokes;
      let inkModified = false;

      for (const center of eraserPointsPdf) {
        const nextStrokes: PdfPoint[][] = [];
        for (const stroke of strokes) {
          const clipped = clipStrokeByCircle(stroke, center, effectiveRadius);
          if (
            clipped.length !== 1 ||
            clipped[0].length !== stroke.length ||
            clipped[0].some((p, idx) => p.x !== stroke[idx].x || p.y !== stroke[idx].y)
          ) {
            inkModified = true;
          }
          nextStrokes.push(...clipped);
        }
        strokes = nextStrokes;
        if (strokes.length === 0) break;
      }

      if (!inkModified) {
        nextPageAnnotations.push(annot);
        continue;
      }

      changed = true;
      if (!annot.createdByApp && annot.sourceKey) {
        removedSourceKeys.push(annot.sourceKey);
      }
      if (strokes.length > 0) {
        nextPageAnnotations.push({
          ...annot,
          strokes,
          createdByApp: true,
        });
      }
    } else if (annot.type === 'highlight') {
      // For highlights, remove only individual quads touched by the eraser
      const pad = Math.min(4, eraserRadiusPdf * 0.4);
      const keptQuads = annot.quads.filter((quad) => {
        const qMinX = Math.min(quad[0], quad[2], quad[4], quad[6]) - pad;
        const qMaxX = Math.max(quad[0], quad[2], quad[4], quad[6]) + pad;
        const qMinY = Math.min(quad[1], quad[3], quad[5], quad[7]) - pad;
        const qMaxY = Math.max(quad[1], quad[3], quad[5], quad[7]) + pad;

        return !eraserPointsPdf.some(
          (pt) => pt.x >= qMinX && pt.x <= qMaxX && pt.y >= qMinY && pt.y <= qMaxY
        );
      });

      if (keptQuads.length === annot.quads.length) {
        nextPageAnnotations.push(annot);
        continue;
      }

      changed = true;
      if (!annot.createdByApp && annot.sourceKey) {
        removedSourceKeys.push(annot.sourceKey);
      }
      if (keptQuads.length > 0) {
        nextPageAnnotations.push({
          ...annot,
          quads: keptQuads,
          createdByApp: true,
        });
      }
    } else if (annot.type === 'text') {
      const pad = Math.min(6, eraserRadiusPdf * 0.5);
      const hit = eraserPointsPdf.some((pt) => hitTestTextAnnotation(pt, annot, pad));
      if (!hit) {
        nextPageAnnotations.push(annot);
        continue;
      }
      changed = true;
      if (!annot.createdByApp && annot.sourceKey) {
        removedSourceKeys.push(annot.sourceKey);
      }
    } else if (annot.type === 'shape') {
      const hit = eraserPointsPdf.some((pt) =>
        hitTestShapeAnnotation(pt, annot, eraserRadiusPdf)
      );
      if (!hit) {
        nextPageAnnotations.push(annot);
        continue;
      }
      changed = true;
      if (!annot.createdByApp && annot.sourceKey) {
        removedSourceKeys.push(annot.sourceKey);
      }
    } else if (annot.type === 'note') {
      const pad = Math.min(6, eraserRadiusPdf * 0.5);
      const hit = eraserPointsPdf.some((pt) => hitTestNoteAnnotation(pt, annot, pad));
      if (!hit) {
        nextPageAnnotations.push(annot);
        continue;
      }
      changed = true;
      if (!annot.createdByApp && annot.sourceKey) {
        removedSourceKeys.push(annot.sourceKey);
      }
    } else if (annot.type === 'image') {
      const pad = Math.min(6, eraserRadiusPdf * 0.5);
      const hit = eraserPointsPdf.some((pt) => hitTestImageAnnotation(pt, annot, pad));
      if (!hit) {
        nextPageAnnotations.push(annot);
        continue;
      }
      changed = true;
      if (!annot.createdByApp && annot.sourceKey) {
        removedSourceKeys.push(annot.sourceKey);
      }
    }
  }

  return { nextPageAnnotations, removedSourceKeys, changed };
}
