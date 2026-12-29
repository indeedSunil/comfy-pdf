import type { TextContent } from 'pdfjs-dist/types/src/display/api';
import { matchSegments } from '../core/pdfSearch';

export interface RenderedPageText {
  items: TextContent['items'];
  divs: HTMLElement[];
}

// Paint behind the selectable text without changing PDF.js nodes, selection or annotations.
export function paintFindHighlights(
  overlay: HTMLElement,
  text: RenderedPageText,
  query: string,
  activeIndex: number
): HTMLElement | null {
  const bounds = overlay.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  const fragment = document.createDocumentFragment();
  const range = document.createRange();
  let active: HTMLElement | null = null;
  for (const part of matchSegments(text.items, query)) {
    const node = text.divs[part.div]?.firstChild;
    if (!node) continue;
    range.setStart(node, part.start);
    range.setEnd(node, part.end);
    for (const rect of range.getClientRects()) {
      const mark = document.createElement('div');
      mark.style.left = ((rect.left - bounds.left) / bounds.width) * 100 + '%';
      mark.style.top = ((rect.top - bounds.top) / bounds.height) * 100 + '%';
      mark.style.width = (rect.width / bounds.width) * 100 + '%';
      mark.style.height = (rect.height / bounds.height) * 100 + '%';
      if (part.index === activeIndex) {
        mark.className = 'current';
        active ??= mark;
      }
      fragment.append(mark);
    }
  }
  overlay.replaceChildren(fragment);
  return active;
}
