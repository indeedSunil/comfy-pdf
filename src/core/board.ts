import type { Annotation, PdfQuad } from '../types/annotations';
import type { Paper } from './paper';

// World coordinates are unbounded PDF points. Only the visible window is raster sized.
export function translate<T extends Annotation>(a: T, dx: number, dy: number): T {
  switch (a.type) {
    case 'ink':
      return { ...a, strokes: a.strokes.map((s) => s.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }))) };
    case 'shape':
      return { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy };
    case 'highlight':
      return { ...a, quads: a.quads.map((q) => q.map((v, i) => v + (i % 2 ? dy : dx)) as PdfQuad) };
    default:
      return { ...a, x: a.x + dx, y: a.y + dy };
  }
}

export function boardBounds(items: Annotation[], paper: Paper) {
  let left = Infinity,
    bottom = Infinity,
    right = -Infinity,
    top = -Infinity;
  function include(x: number, y: number) {
    left = Math.min(x, left);
    right = Math.max(x, right);
    bottom = Math.min(y, bottom);
    top = Math.max(y, top);
  }
  for (const a of items) {
    switch (a.type) {
      case 'ink':
        for (const stroke of a.strokes) for (const p of stroke) include(p.x, p.y);
        break;
      case 'shape':
        include(a.x1, a.y1);
        include(a.x2, a.y2);
        break;
      case 'highlight':
        for (const q of a.quads) for (let i = 0; i < 8; i += 2) include(q[i], q[i + 1]);
        break;
      case 'image':
        include(a.x, a.y);
        include(a.x + a.width, a.y - a.height);
        break;
      case 'note':
        include(a.x, a.y);
        include(a.x + 28, a.y - 28);
        break;
      case 'text': {
        const size = a.runs?.reduce((s, r) => Math.max(s, r.style.fontSize), a.fontSize) ?? a.fontSize;
        const columns = Math.max(1, Math.floor(a.width / (size * 0.75)));
        const lines = a.text
          .split('\n')
          .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / columns)), 0);
        include(a.x, a.y);
        include(a.x + a.width, a.y - 1.6 * lines * size);
      }
    }
  }
  if (!items.length) {
    include(0, 0);
    include(960, 600);
  }
  const g = paper.gap;
  const x = g * Math.floor((left - 48) / g);
  const y = g * Math.floor((bottom - 48) / g);
  return { x, y, width: g * Math.ceil((right + 48) / g) - x, height: g * Math.ceil((top + 48) / g) - y };
}
