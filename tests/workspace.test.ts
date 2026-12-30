import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFName, PDFArray } from 'pdf-lib';
import {
  getDefaultDocumentSettings,
  loadToolDefaults,
  rememberToolDefaults,
} from '../src/core/preferences';
import { toggleCovers, createDefaultCover } from '../src/core/spoilerCovers';
import { arrowWings, hitTestShape } from '../src/core/shapeGeometry';
import { readAnnotationsFromPdf, writeAnnotationsToPdf } from '../src/core/pdfSerializer';
import { parsePages, pagePlan, runPdfTool, imagesToPdf, type Operation } from '../src/core/pdfTools';
import type { ShapeAnnotation } from '../src/types/annotations';
const arrow: ShapeAnnotation = {
  id: 'shaft',
  type: 'shape',
  shapeKind: 'arrow',
  x1: 60,
  y1: 100,
  x2: 190,
  y2: 100,
  pageIndex: 0,
  createdByApp: true,
  strokeWidth: 4,
  opacity: 1,
  color: '#123456',
};
const left: ShapeAnnotation = { ...arrow, id: 'margin', x1: -170, x2: -50 };
const source = async () => {
  const d = await PDFDocument.create();
  for (const w of [400, 450, 500]) d.addPage([w, 600]);
  const bytes = await writeAnnotationsToPdf(await d.save(), [arrow, left]);
  return { name: 'example.pdf', bytes };
};
const run = async (op: Operation, pages: string) => {
  const file = await source();
  return runPdfTool(op, op === 'merge' ? [file, file] : [file], {
    pages,
    text: 'Draft',
    strength: 30,
    start: 1,
  });
};

describe('Workspace state', () => {
  it('shares tools independently of page, zoom and autosave', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => data.get(key),
        setItem: (k: string, v: string) => data.set(k, v),
      },
    });
    try {
      const prev = getDefaultDocumentSettings();
      const current = {
        ...prev,
        zoom: 2,
        currentPage: 8,
        inkWidth: 6.75,
        noteFont: { fontFamily: 'lora' as const, fontSize: 19 },
        shapeStyle: { ...prev.shapeStyle, kind: 'arrow' as const },
        textStyle: { ...prev.textStyle, fontSize: 31.5, color: '#123456' },
      };
      rememberToolDefaults(current, prev);
      const restored = loadToolDefaults();
      expect(restored).toMatchObject({
        inkWidth: 6.75,
        textStyle: current.textStyle,
        noteFont: current.noteFont,
        shapeStyle: current.shapeStyle,
      });
      expect(restored).not.toHaveProperty('currentPage');
      expect(restored).not.toHaveProperty('zoom');
      expect(restored).not.toHaveProperty('autosaveEnabled');
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('hides the visible covers in one step and restores hidden covers', () => {
    const cover = createDefaultCover(960, 700);
    const hidden = toggleCovers([cover]);
    expect(hidden[0].hidden).toBe(true);
    expect(cover.hidden).toBe(false);
    expect(toggleCovers(hidden)).toEqual([cover]);
  });
  it('keeps pale margin text readable in expanded exports without changing the original color', async () => {
    const d = await PDFDocument.create();
    d.addPage([400, 600]);
    const text = {
      ...getDefaultDocumentSettings().textStyle,
      id: 'side',
      type: 'text' as const,
      createdByApp: true,
      pageIndex: 0,
      x: -160,
      y: 200,
      width: 120,
      text: 'Side note',
      color: '#FFFFFF',
    };
    const bytes = await writeAnnotationsToPdf(await d.save(), [text], new Set(), {
      expandMargins: true,
    });
    expect(await readAnnotationsFromPdf(bytes)).toMatchObject([{ color: '#1A1A1A', x: 100 }]);
    expect(text.color).toBe('#FFFFFF');
  });
  it('clears annotations and restores opening data while retaining unrelated links', async () => {
    const d = await PDFDocument.create();
    const page = d.addPage([400, 600]);
    page.node.addAnnot(
      d.context.register(
        d.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [10, 10, 20, 20],
        })
      )
    );
    page.node.addAnnot(
      d.context.register(
        d.context.obj({
          Type: 'Annot',
          Subtype: 'Text',
          Rect: [20, 20, 40, 40],
        })
      )
    );
    const source = await writeAnnotationsToPdf(await d.save(), [arrow, left]);
    const opening = await readAnnotationsFromPdf(source);
    expect(opening).toHaveLength(3);
    const keys = new Set(opening.flatMap((a) => (!a.createdByApp && a.sourceKey ? [a.sourceKey] : [])));
    const cleared = await writeAnnotationsToPdf(source, [], keys);
    expect(await readAnnotationsFromPdf(cleared)).toHaveLength(0);
    const links = (await PDFDocument.load(cleared)).getPage(0).node.Annots()!;
    expect(links.size()).toBe(1);
    expect(links.lookup(0)?.toString()).toContain('/Link');
    const reset = await writeAnnotationsToPdf(source, opening);
    expect(await readAnnotationsFromPdf(reset)).toHaveLength(3);
  });
  it('hits both arrow wings, records standard line endings and retains private margins on normal save', async () => {
    for (const p of arrowWings(arrow, arrow.strokeWidth)) expect(hitTestShape(arrow, p, 0)).toBe(true);
    const file = await source();
    const d = await PDFDocument.load(file.bytes);
    const a = d.getPage(0).node.Annots()!;
    expect(a.size()).toBe(1);
    const entry = d.context.lookup(a.get(0));
    expect(entry?.toString()).toContain('/LE [ /None /OpenArrow ]');
    const items = await readAnnotationsFromPdf(file.bytes);
    expect(items).toMatchObject([arrow, left]);
    const exported = await writeAnnotationsToPdf(file.bytes, items, new Set(), { expandMargins: true });
    const expanded = await PDFDocument.load(exported);
    expect(expanded.getPage(0).getWidth()).toBe(920);
    expect(expanded.catalog.has(PDFName.of('EFMarginData'))).toBe(false);
    expect(expanded.getPage(0).node.Annots()?.size()).toBe(2);
    expect(await readAnnotationsFromPdf(exported)).toMatchObject([
      { x1: 320, x2: 450 },
      { x1: 90, x2: 210 },
    ]);
    expect(d.getPage(0).getWidth()).toBe(400);
  });
});

describe('Local PDF tools', () => {
  it('checks ranges and prevents accidental empty documents or dropped pages', () => {
    expect(parsePages('3-1, 4', 4)).toEqual([2, 1, 0, 3]);
    for (const input of ['4,4', '0', '1-5', 'abc', '', '1,'])
      expect(() => parsePages(input, 4)).toThrow();
    expect(() => pagePlan('remove', '1-3', 3)).toThrow();
    expect(() => pagePlan('order', '1-2', 3)).toThrow();
    expect(() => pagePlan('split', '3', 3)).toThrow();
  });
  it.each([
    ['merge', '', [[400, 450, 500, 400, 450, 500]]],
    ['remove', '2', [[400, 500]]],
    ['split', '1,2', [[400], [450], [500]]],
    ['order', '3-1', [[500, 450, 400]]],
    ['extract', '3,1', [[500, 400]]],
    ['duplicate', '1', [[400, 400, 450, 500]]],
  ] as const)('keeps annotations and edge data when running %s', async (op, pages, expected) => {
    const outputs = await run(op, pages);
    expect(outputs.length).toBe(expected.length);
    for (const [i, part] of outputs.entries()) {
      const doc = await PDFDocument.load(part.bytes);
      const widths = doc.getPages().map((p) => p.getWidth());
      expect(widths).toEqual(expected[i]);
      const annotations = await readAnnotationsFromPdf(part.bytes);
      expect(new Set(annotations.map((a) => a.id)).size).toBe(annotations.length);
      widths.forEach((w, index) =>
        expect(annotations.filter((a) => a.pageIndex === index)).toHaveLength(w === 400 ? 2 : 0)
      );
    }
  });
  it.each(['numbers', 'watermark'] as const)('places %s only on requested pages', async (op) => {
    const [result] = await run(op, '2');
    const d = await PDFDocument.load(result.bytes);
    expect(d.getPage(0).node.Contents()).toBeUndefined();
    expect(d.getPage(1).node.Contents()).toBeInstanceOf(PDFArray);
    expect(d.getPage(2).node.Contents()).toBeUndefined();
  });
  it('creates a PDF with one page per image', async () => {
    const img = {
      mimeType: 'image/png' as const,
      naturalWidth: 1,
      naturalHeight: 1,
      dataBase64:
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    };
    const d = await PDFDocument.load(await imagesToPdf([img, img]));
    expect(d.getPageCount()).toBe(2);
  });
  it('compacts structural data without removing private annotations', async () => {
    const [result] = await run('compress', '');
    expect(result.bytes.length).toBeLessThan((await source()).bytes.length);
    expect(await readAnnotationsFromPdf(result.bytes)).toMatchObject([arrow, left]);
  });
});
