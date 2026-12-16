import { describe, expect, it } from 'vitest';
import {
  findShapeAtPoint,
  hitTestShape,
  moveShape,
  resizeShape,
  snapLineAngle,
  straightLinePoints,
} from '../src/core/shapeGeometry';
import type { ShapeAnnotation } from '../src/types/annotations';

function shape(over: Partial<ShapeAnnotation>): ShapeAnnotation {
  return {
    id: 's1',
    type: 'shape',
    shapeKind: 'rect',
    pageIndex: 0,
    x1: 100,
    y1: 100,
    x2: 200,
    y2: 180,
    color: '#ff0000',
    fillColor: 'transparent',
    strokeWidth: 2,
    opacity: 1,
    createdByApp: true,
    ...over,
  };
}

describe('shapeGeometry', () => {
  it('hit-tests outline rect on border only, filled rect anywhere inside', () => {
    const outline = shape({});
    expect(hitTestShape(outline, { x: 150, y: 140 }, 4)).toBe(false);
    expect(hitTestShape(outline, { x: 100, y: 140 }, 4)).toBe(true);
    expect(hitTestShape(outline, { x: 50, y: 50 }, 4)).toBe(false);

    const filled = shape({ fillColor: '#ff0000' });
    expect(hitTestShape(filled, { x: 150, y: 140 }, 4)).toBe(true);
  });

  it('hit-tests ellipse and line', () => {
    const ell = shape({ shapeKind: 'circle' });
    expect(hitTestShape(ell, { x: 200, y: 140 }, 4)).toBe(true);
    expect(hitTestShape(ell, { x: 150, y: 140 }, 4)).toBe(false);

    const line = shape({ shapeKind: 'line', x1: 0, y1: 0, x2: 100, y2: 0 });
    expect(hitTestShape(line, { x: 50, y: 3 }, 4)).toBe(true);
    expect(hitTestShape(line, { x: 50, y: 30 }, 4)).toBe(false);
  });

  it('findShapeAtPoint returns top-most match', () => {
    const a = shape({ id: 'a', fillColor: '#00f' });
    const b = shape({ id: 'b', fillColor: '#0f0' });
    expect(findShapeAtPoint([a, b], { x: 150, y: 140 }, 4)).toBe('b');
    expect(findShapeAtPoint([a, b], { x: 0, y: 0 }, 4)).toBeNull();
  });

  it('moves and resizes boxes via handles', () => {
    const base = shape({});
    expect(moveShape(base, 10, -5)).toEqual({ x1: 110, y1: 95, x2: 210, y2: 175 });

    expect(resizeShape(base, 'e', { x: 260, y: 999 })).toEqual({
      x1: 100,
      y1: 100,
      x2: 260,
      y2: 180,
    });
    // visual top (n) edits max PDF y
    expect(resizeShape(base, 'n', { x: 0, y: 220 })).toEqual({
      x1: 100,
      y1: 100,
      x2: 200,
      y2: 220,
    });
    const nw = resizeShape(base, 'nw', { x: 80, y: 200 });
    expect(nw).toEqual({ x1: 80, y1: 100, x2: 200, y2: 200 });
    // cannot invert past opposite edge
    const clamped = resizeShape(base, 'e', { x: 50, y: 0 });
    expect(clamped.x2 - clamped.x1).toBeGreaterThanOrEqual(4);
  });

  it('moves line endpoints independently and snaps 45°', () => {
    const base = { x1: 0, y1: 0, x2: 100, y2: 0 };
    expect(resizeShape(base, 'p2', { x: 50, y: 50 })).toEqual({ x1: 0, y1: 0, x2: 50, y2: 50 });
    const snapped = snapLineAngle({ x: 0, y: 0 }, { x: 100, y: 12 });
    expect(snapped.y).toBeCloseTo(0, 5);
    expect(snapped.x).toBeCloseTo(Math.hypot(100, 12), 5);
  });

  it('builds evenly spaced straight-line points including both endpoints', () => {
    const pts = straightLinePoints({ x: 0, y: 0 }, { x: 30, y: 0 }, 1.5);
    expect(pts[0]).toMatchObject({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toMatchObject({ x: 30, y: 0 });
    expect(pts.length).toBeGreaterThanOrEqual(20);
  });
});
