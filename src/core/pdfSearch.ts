import type { PDFDocumentProxy } from 'pdfjs-dist';

type ContentItem = { str: string; hasEOL: boolean } | { type: string };

export interface FindMatch {
  query: string;
  page: number;
  index: number; // Zero-based within the page.
}

export interface SearchProgress {
  pages: { page: number; first: number }[];
  total: number;
  scanned: number;
  skipped: number;
}

// PDF.js can split a word into several items. Only an explicit line end adds a separator.
export function pageText(items: ContentItem[]): string {
  let text = '';
  for (const item of items) {
    if ('str' in item) text += item.str + (item.hasEOL ? '\n' : '');
  }
  return text;
}

function findPattern(query: string): RegExp | null {
  if (!query.trim()) return null;
  const words = query.trim().split(/\s+/).map(word => word.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'));
  return new RegExp(words.join('\\s+'), 'giu');
}

// Only the first result index of each matching page is needed for navigation.
export function moveMatch(progress: SearchProgress, current: number, step: number) {
  if (!progress.total) return null;
  const next = (current + step + progress.total) % progress.total;
  const target = progress.pages.findLast(item => item.first <= next);
  return target && { next, page: target.page, index: next - target.first };
}

// Reuse extracted text across query changes while Find is open.
export async function searchPdf(
  doc: Pick<PDFDocumentProxy, 'numPages' | 'getPage'>,
  query: string,
  cache: Map<number, string>,
  signal: AbortSignal,
  onProgress: (progress: SearchProgress) => void
) {
  const pattern = findPattern(query);
  if (!pattern) return;
  const pages: SearchProgress['pages'] = [];
  let total = 0;
  let skipped = 0;
  let lastUpdate = performance.now();
  for (let page = 1; page <= doc.numPages && !signal.aborted; page++) {
    let text = cache.get(page);
    if (text === undefined) {
      try {
        const pdfPage = await doc.getPage(page);
        if (signal.aborted) return;
        text = pageText((await pdfPage.getTextContent()).items);
        if (signal.aborted) return;
        cache.set(page, text);
      } catch {
        if (signal.aborted) return;
        skipped++;
      }
    }

    const first = total;
    if (text) {
      while (pattern.exec(text)) total++;
      if (total > first) pages.push({ page, first });
    }
    // Show the first match promptly and yield during long scans of already cached pages.
    if (page === doc.numPages || (first === 0 && total > 0) || performance.now() - lastUpdate >= 50) {
      onProgress({ pages: pages.slice(), total, scanned: page, skipped });
      if (page < doc.numPages) await new Promise(resolve => setTimeout(resolve, 0));
      lastUpdate = performance.now();
    }
  }
}

// Match offsets are UTF-16 positions, just like DOM Range offsets. Empty text items
// still have a corresponding PDF.js textDiv, but marked-content tokens do not.
export function* matchSegments(items: ContentItem[], query: string) {
  const pattern = findPattern(query);
  if (!pattern) return;
  const text = pageText(items);
  let match = pattern.exec(text);
  let index = 0;
  let div = 0;
  let offset = 0;
  for (const item of items) {
    if (!match) return;
    if (!('str' in item)) continue;
    const limit = offset + item.str.length;
    while (match && match.index < limit) {
      const end = match.index + match[0].length;
      const from = Math.max(match.index, offset);
      if (from < limit) {
        yield { index, div, start: from - offset, end: Math.min(end, limit) - offset };
      }
      if (end > limit) break;
      match = pattern.exec(text);
      index++;
    }
    offset = limit + (item.hasEOL ? 1 : 0);
    div++;
  }
}
