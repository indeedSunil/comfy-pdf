import { describe, expect, it, vi } from 'vitest';
import type { PDFPageProxy } from 'pdfjs-dist';
import { matchSegments, moveMatch, pageText, searchPdf, type SearchProgress } from '../src/core/pdfSearch';

const run = (str: string, hasEOL = false) => ({ str, hasEOL });

describe('PDF text matching', () => {
  it('preserves PDF.js text boundaries across split words, empty lines and marked content', () => {
    const items = [
      { type: 'beginMarkedContent' }, run('An of'), run('fline'), run('', true),
      run('  reader.'), { type: 'endMarkedContent' },
    ];
    expect(pageText(items)).toBe('An offline\n  reader.');
    expect([...matchSegments(items, '  OFFLINE reader  ')]).toEqual([
      { index: 0, div: 0, start: 3, end: 5 },
      { index: 0, div: 1, start: 0, end: 5 },
      { index: 0, div: 3, start: 0, end: 8 },
    ]);
  });

  it('uses literal, case-insensitive matches with DOM-compatible UTF-16 offsets', () => {
    expect([...matchSegments([run('📖 [A+B]? [a+b]?')], '[a+b]?')]).toEqual([
      { index: 0, div: 0, start: 3, end: 9 },
      { index: 1, div: 0, start: 10, end: 16 },
    ]);
  });

  it('does not match empty queries or join words through a line break', () => {
    expect([...matchSegments([run('text')], '   ')]).toEqual([]);
    expect([...matchSegments([run('text', true), run('book')], 'textbook')]).toEqual([]);
  });
});

function documentWith(...pages: string[]) {
  const getPage = vi.fn(async (page: number) => ({
    getTextContent: async () => ({ items: [run(pages[page - 1])] }),
  }) as unknown as PDFPageProxy);
  return { numPages: pages.length, getPage };
}

describe('PDF document search', () => {
  it('reports the first hit early, counts pages in order, and reuses text on query changes', async () => {
    const doc = documentWith('Intro', 'PDF pdf', '', 'Read PDF');
    const cache = new Map<number, string>();
    const updates: SearchProgress[] = [];
    const signal = new AbortController().signal;
    await searchPdf(doc, 'pdf', cache, signal, update => updates.push(update));
    expect(updates.find(update => update.total)).toMatchObject({ pages: [{ page: 2, first: 0 }], total: 2, scanned: 2 });
    expect(updates.at(-1)).toEqual({
      pages: [{ page: 2, first: 0 }, { page: 4, first: 2 }],
      total: 3, scanned: 4, skipped: 0,
    });
    await searchPdf(doc, 'not found', cache, signal, update => updates.push(update));
    expect(updates.at(-1)).toEqual({ pages: [], total: 0, scanned: 4, skipped: 0 });
    expect(doc.getPage).toHaveBeenCalledTimes(4);
  });

  it('moves between hits on one page and wraps across distant pages in both directions', () => {
    const result = {
      pages: [{ page: 1, first: 0 }, { page: 23, first: 1 }],
      total: 3, scanned: 25, skipped: 0,
    };
    expect(moveMatch(result, 0, 1)).toEqual({ next: 1, page: 23, index: 0 });
    expect(moveMatch(result, 1, 1)).toEqual({ next: 2, page: 23, index: 1 });
    expect(moveMatch(result, 2, 1)).toEqual({ next: 0, page: 1, index: 0 });
    expect(moveMatch(result, 0, -1)).toEqual({ next: 2, page: 23, index: 1 });
    expect(moveMatch({ ...result, total: 0, pages: [] }, 0, 1)).toBeNull();
  });

  it('continues past a broken page and reports partial results', async () => {
    const doc = documentWith('', 'needle');
    doc.getPage.mockRejectedValueOnce(new Error('unreadable'));
    const update = vi.fn();
    await searchPdf(doc, 'needle', new Map(), new AbortController().signal, update);
    expect(update).toHaveBeenLastCalledWith({
      pages: [{ page: 2, first: 0 }], total: 1, scanned: 2, skipped: 1,
    });
  });

  it('discards in-flight results and stops requesting pages when cancelled', async () => {
    const controller = new AbortController();
    const doc = documentWith('old', 'old');
    const update = vi.fn();
    const pending = searchPdf(doc, 'old', new Map(), controller.signal, update);
    controller.abort();
    await pending;
    expect(update).not.toHaveBeenCalled();
    expect(doc.getPage).toHaveBeenCalledOnce();
  });
});
