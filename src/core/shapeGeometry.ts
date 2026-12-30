import type { PdfPoint } from './coords';
import { isLine, type ShapeAnnotation } from '../types/annotations';

export type ShapeHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'p1' | 'p2';

export interface ShapeBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export type ShapeGeometry = Pick<ShapeAnnotation, 'x1' | 'y1' | 'x2' | 'y2'>;

const MIN_SIZE_PT = 4;

/** Open arrowhead in the same coordinate space as its shaft. */
export function arrowWings({x1,y1,x2,y2}: ShapeGeometry, strokeWidth: number): PdfPoint[] {
  const length = Math.hypot(x2-x1, y2-y1);
  if (!length) return [];
  const scale = Math.min(length * .55, 7 + strokeWidth * 2.5) / length;
  const dx = (x2-x1)*scale, dy = (y2-y1)*scale;
  return [-.48,.48].map(side => ({x:x2-dx+side*dy, y:y2-dy-side*dx}));
}

export function getShapeBounds(shape: ShapeGeometry): ShapeBounds {
  return {
    minX: Math.min(shape.x1, shape.x2),
    maxX: Math.max(shape.x1, shape.x2),
    minY: Math.min(shape.y1, shape.y2),
    maxY: Math.max(shape.y1, shape.y2),
  };
}

function distToSegment(p: PdfPoint, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - ax, p.y - ay);
  const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / lenSq));
  return Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy));
}

/**
 * Hit-tests a point (PDF user-space) against a shape. Outline-only shapes only hit near their
 * border, filled shapes hit anywhere inside. `tolerancePt` widens the border hit zone.
 */
export function hitTestShape(
  shape: ShapeAnnotation,
  point: PdfPoint,
  tolerancePt: number
): boolean {
  if (isLine(shape.shapeKind)) {
    if (shape.shapeKind === 'arrow' && arrowWings(shape,shape.strokeWidth).some(p =>
      distToSegment(point, p.x,p.y,shape.x2,shape.y2) <= tolerancePt + shape.strokeWidth/2
    )) return true;
    return (
      distToSegment(point, shape.x1, shape.y1, shape.x2, shape.y2) <=
      tolerancePt + shape.strokeWidth / 2
    );
  }

  const b = getShapeBounds(shape);
  const filled = Boolean(shape.fillColor && shape.fillColor !== 'transparent');
  const tol = tolerancePt + shape.strokeWidth / 2;

  if (shape.shapeKind === 'rect') {
    const inside =
      point.x >= b.minX && point.x <= b.maxX && point.y >= b.minY && point.y <= b.maxY;
    if (inside && filled) return true;
    const outsideTol =
      point.x < b.minX - tol ||
      point.x > b.maxX + tol ||
      point.y < b.minY - tol ||
      point.y > b.maxY + tol;
    if (outsideTol) return false;
    const dEdge = Math.min(
      Math.abs(point.x - b.minX),
      Math.abs(point.x - b.maxX),
      Math.abs(point.y - b.minY),
      Math.abs(point.y - b.maxY)
    );
    return dEdge <= tol;
  }

  const rx = Math.max(0.5, (b.maxX - b.minX) / 2);
  const ry = Math.max(0.5, (b.maxY - b.minY) / 2);
  const cx = (b.minX + b.maxX) / 2;
  const cy = (b.minY + b.maxY) / 2;
  const r = Math.hypot((point.x - cx) / rx, (point.y - cy) / ry);
  if (filled && r <= 1) return true;
  return Math.abs(r - 1) * Math.min(rx, ry) <= tol;
}

/** Returns the id of the top-most shape under `point`, or null. */
export function findShapeAtPoint(
  shapes: ShapeAnnotation[],
  point: PdfPoint,
  tolerancePt: number
): string | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    if (hitTestShape(shapes[i], point, tolerancePt)) return shapes[i].id;
  }
  return null;
}

export function moveShape(
  shape: ShapeGeometry,
  dx: number,
  dy: number
): ShapeGeometry {
  return {
    x1: shape.x1 + dx,
    y1: shape.y1 + dy,
    x2: shape.x2 + dx,
    y2: shape.y2 + dy,
  };
}

/**
 * Resizes a rect/ellipse by dragging one of 8 bbox handles, or a line by dragging an endpoint.
 * `n` is the visual top (max PDF y). Result keeps (x1,y1) = min corner, (x2,y2) = max corner for
 * boxes, and original endpoint order for lines.
 */
export function resizeShape(
  original: ShapeGeometry,
  handle: ShapeHandleId,
  pointer: PdfPoint
): ShapeGeometry {
  if (handle === 'p1') {
    return { ...original, x1: pointer.x, y1: pointer.y };
  }
  if (handle === 'p2') {
    return { ...original, x2: pointer.x, y2: pointer.y };
  }

  const b = getShapeBounds(original);
  let { minX, maxX, minY, maxY } = b;
  if (handle.includes('n')) maxY = pointer.y;
  if (handle.includes('s')) minY = pointer.y;
  if (handle.includes('e')) maxX = pointer.x;
  if (handle.includes('w')) minX = pointer.x;

  // Prevent collapse / inversion past the opposite edge
  if (maxX - minX < MIN_SIZE_PT) {
    if (handle.includes('w')) minX = maxX - MIN_SIZE_PT;
    else maxX = minX + MIN_SIZE_PT;
  }
  if (maxY - minY < MIN_SIZE_PT) {
    if (handle.includes('s')) minY = maxY - MIN_SIZE_PT;
    else maxY = minY + MIN_SIZE_PT;
  }

  return { x1: minX, y1: minY, x2: maxX, y2: maxY };
}

/** Snaps `end` to the nearest 45° angle around `anchor` (used for Shift while editing lines). */
export function snapLineAngle(anchor: PdfPoint, end: PdfPoint): PdfPoint {
  const dx = end.x - anchor.x;
  const dy = end.y - anchor.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-3) return end;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: anchor.x + Math.cos(angle) * len, y: anchor.y + Math.sin(angle) * len };
}

/**
 * Evenly spaced points along a straight segment so a Shift+Pen line keeps a uniform width
 * through the variable-width ink ribbon.
 */
export function straightLinePoints(a: PdfPoint, b: PdfPoint, stepPt = 1.5): PdfPoint[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const count = Math.max(2, Math.ceil(len / stepPt) + 1);
  const pts: PdfPoint[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    pts.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, pressure: 0.5 });
  }
  return pts;
}
