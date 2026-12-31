import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import { createNotebook } from '../src/core/pdfPaper';
import {
  boardSubject,
  defaultPaper,
  insertSheet,
  insertedPages,
  pagePositions,
  readBoard,
  restoreSheets,
  type Paper,
} from '../src/core/paper';
import { readAnnotationsFromPdf, writeAnnotationsToPdf } from '../src/core/pdfSerializer';
import { markdownContent } from '../src/core/markdown';
import { getDefaultDocumentSettings } from '../src/core/preferences';
import { boardBounds, translate } from '../src/core/board';
import type { Annotation, HighlightAnnotation, TextAnnotation } from '../src/types/annotations';

const paper: Paper = { ...defaultPaper, pattern: 'grid', gap: 32, density: 3, opacity: 52 };
const quote: HighlightAnnotation = {
  type: 'highlight',
  id: 'quote',
  createdByApp: true,
  pageIndex: 0,
  color: '#FFFF00',
  opacity: 0.4,
  quads: [[12, 210, 124, 210, 12, 195, 124, 195]],
  text: 'Quoted words',
  comment: 'Look this up ✓',
};
const style = getDefaultDocumentSettings().textStyle;

describe('Notebook paper and page history', () => {
  it.each(['blank', 'lined', 'grid', 'dots'] as const)(
    'creates %s paper with the requested dimensions',
    async (pattern) => {
      const bytes = await createNotebook({ ...paper, pattern }, 610, 750, false);
      const doc = await PDFDocument.load(bytes);
      const page = doc.getPage(0);
      expect(page.getSize()).toEqual({ width: 610, height: 750 });
      expect(!!page.node.Resources()?.has(PDFName.of('Pattern'))).toBe(pattern !== 'blank');
      expect(bytes.length).toBeLessThan(3000);
    }
  );

  it('inserts before, between and after originals without shifting links or duplicating sheets on save', async () => {
    const doc = await PDFDocument.create();
    const first = doc.addPage([550, 700]);
    const last = doc.addPage([710, 600]);
    const link = doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [0, 0, 10, 10],
      Dest: [first.ref, 'Fit'],
    });
    last.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(link)]));
    const initial = doc
      .getPages()
      .map((page, i) => ({ pageNumber: i + 1, widthPt: page.getWidth(), heightPt: page.getHeight() }));
    const middle = insertSheet(initial, { index: 1, widthPt: 420, heightPt: 500, paper });
    const start = insertSheet(middle, { index: 0, widthPt: 400, heightPt: 500, paper });
    const end = insertSheet(start, { index: 4, widthPt: 430, heightPt: 500, paper });
    expect(middle.map((p) => p.sourceNumber)).toEqual([1, undefined, 2]);
    expect(end.map((p) => p.sourceNumber)).toEqual([undefined, 1, undefined, 2, undefined]);
    expect([...pagePositions(end)]).toEqual([
      [1, 2],
      [2, 4],
    ]);
    const changes = { inserted: insertedPages(end) };
    const items = [{ ...quote, pageIndex: 2 }];
    let bytes = await doc.save();
    for (let i = 0; i < 3; i++) bytes = await writeAnnotationsToPdf(bytes, items, new Set(), changes);
    const reopened = await PDFDocument.load(bytes);
    expect(reopened.getPages().map((p) => p.getWidth())).toEqual([400, 550, 420, 710, 430]);
    const annots = reopened.getPage(3).node.Annots()!;
    const dest = annots.lookup(0, PDFDict).lookup(PDFName.of('Dest'), PDFArray);
    expect(dest.get(0)).toEqual(reopened.getPage(1).ref);
    expect(await readAnnotationsFromPdf(bytes)).toMatchObject([{ ...quote, pageIndex: 2 }]);
  });

  it('retains original inline deletion keys after inserting a sheet', async () => {
    const doc = await PDFDocument.create();
    doc.addPage().node.set(
      PDFName.of('Annots'),
      doc.context.obj([
        {
          Type: 'Annot',
          Subtype: 'Highlight',
          Rect: [12, 195, 124, 210],
          QuadPoints: quote.quads.flat(),
        },
        { Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10] },
      ])
    );
    const bytes = await doc.save();
    const [native] = await readAnnotationsFromPdf(bytes);
    expect(native.sourceKey).toBe('idx:0:0');
    const result = await writeAnnotationsToPdf(bytes, [], new Set([native.sourceKey!]), {
      inserted: [{ index: 0, widthPt: 595, heightPt: 842, paper }],
    });
    expect(await readAnnotationsFromPdf(result)).toEqual([]);
    expect((await PDFDocument.load(result)).getPage(1).node.Annots()?.size()).toBe(1);
  });
});

describe('Rich text and margin highlights', () => {
  it('keeps quote and note separate, including left and right gutters, through repeated saves', async () => {
    const items = [
      quote,
      { ...translate(quote, -145, 0), id: 'left' },
      { ...translate(quote, 600, 0), id: 'right' },
    ];
    let bytes = await createNotebook(defaultPaper, 595, 842, false);
    for (let i = 0; i < 3; i++) bytes = await writeAnnotationsToPdf(bytes, items);
    const page = (await PDFDocument.load(bytes)).getPage(0);
    expect(page.node.Annots()?.size()).toBe(1);
    expect(await readAnnotationsFromPdf(bytes)).toMatchObject(items);
    const removed = await writeAnnotationsToPdf(bytes, [{ ...quote, comment: undefined }]);
    expect(await readAnnotationsFromPdf(removed)).toMatchObject([
      { text: quote.text, comment: undefined },
    ]);
  });
  it('converts Markdown into editable PDF runs, preserving literal unsafe HTML and source', async () => {
    const source = '# Heading\n\n- **bold** *italic* `code`\n- <img src="never-fetch">';
    const content = markdownContent(source, style);
    expect(content.text).toContain('• bold italic code');
    expect(content.text).toContain('<img src="never-fetch">');
    expect(content.runs[0].style.fontSize).toBeGreaterThan(style.fontSize);
    expect(content.runs.some((r) => r.style.italic)).toBe(true);
    expect(content.runs.some((r) => r.style.fontFamily === 'mono')).toBe(true);
    const text: TextAnnotation = {
      ...style,
      ...content,
      id: 'md',
      type: 'text',
      pageIndex: 0,
      createdByApp: true,
      x: 24,
      y: 500,
      width: 350,
    };
    const bytes = await writeAnnotationsToPdf(await createNotebook(paper, 600, 720, false), [text]);
    expect(await readAnnotationsFromPdf(bytes)).toMatchObject([content]);
  });
});

describe('Infinite whiteboard', () => {
  it('fits negative coordinates and preserves item offsets, decimal ink width and one background after reopening', async () => {
    const items: Annotation[] = [
      translate(quote, -3500, -800),
      {
        type: 'ink',
        pageIndex: 0,
        createdByApp: true,
        id: 'pen',
        color: '#000000',
        opacity: 1,
        strokeWidth: 7.25,
        strokes: [
          [
            { x: 100, y: 90 },
            { x: 220, y: 180 },
          ],
        ],
      },
    ];
    const bounds = boardBounds(items, paper);
    let bytes = await createNotebook(paper, 960, 600, true);
    for (let i = 0; i < 3; i++) {
      bytes = await writeAnnotationsToPdf(bytes, items, new Set(), { board: paper });
      const doc = await PDFDocument.load(bytes);
      expect(readBoard(doc.getSubject())).toEqual(paper);
      expect(doc.getPage(0).getWidth()).toBe(bounds.width);
      expect(doc.getPage(0).node.lookup(PDFName.of('Contents'), PDFArray).size()).toBe(1);
      const saved = await readAnnotationsFromPdf(bytes);
      expect(saved).toMatchObject(items.map((a) => translate(a, -bounds.x, -bounds.y)));
    }
  });
  it('rejects unrelated or unsupported board metadata', () => {
    expect(readBoard('abc')).toBeUndefined();
    expect(readBoard(boardSubject + '{')).toBeUndefined();
    expect(readBoard(boardSubject + JSON.stringify({ ...paper, density: 0 }))).toBeUndefined();
  });
});

it('reopens generated sheets and changes their paper in place beside ordinary pages', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([420, 600]);
  const mixed = await writeAnnotationsToPdf(await doc.save(), [], new Set(), {
    inserted: [{ index: 1, widthPt: 300, heightPt: 400, sheetId: 'inserted', paper }],
  });
  const reopened = await PDFDocument.load(mixed);
  const info = reopened.context.lookup(reopened.context.trailerInfo.Info, PDFDict);
  const sizes = reopened.getPages().map((page, i) => ({
    pageNumber: i + 1, widthPt: page.getWidth(), heightPt: page.getHeight(),
  }));
  restoreSheets(sizes, info.lookup(PDFName.of('EFSheets'), PDFHexString).decodeText());
  expect(sizes[0]).not.toHaveProperty('paper');
  expect(sizes[1]).toMatchObject({ paper, sheetId: 'inserted', sourceNumber: 2 });
  expect(insertedPages(sizes)).toEqual([]);
  const recolored = { ...paper, color: '#aaccff' };
  const edits = insertedPages([sizes[0], { ...sizes[1], paper: recolored }]);
  const saved = await PDFDocument.load(await writeAnnotationsToPdf(mixed, [], new Set(), { inserted: edits }));
  expect(saved.getPageCount()).toBe(2);
  expect(saved.getPage(0).node.get(PDFName.of('EFSheetPaper'))).toBeUndefined();
  expect(saved.getPage(1).node.lookup(PDFName.of('EFSheetPaper'), PDFString).decodeText()).toBe(JSON.stringify(recolored));
});

it('shares one JPEG stream between the board stamp and its saved appearance', async () => {
  const dataBase64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAACAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
  const image: Annotation = { id: 'board-page', type: 'image', pageIndex: 0, x: -25, y: 50,
    width: 240, height: 240, aspectRatio: 1, opacity: 1, mimeType: 'image/jpeg', dataBase64, createdByApp: true };
  let bytes = await createNotebook(paper, 600, 800, true);
  for (let i = 0; i < 2; i++) {
    bytes = await writeAnnotationsToPdf(bytes, [image], new Set(), { board: paper });
    const items = await readAnnotationsFromPdf(bytes);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ type: 'image', dataBase64, width: 240, height: 240 });
    const pdf = await PDFDocument.load(bytes);
    const stamp = pdf.getPage(0).node.Annots()!.lookup(0, PDFDict);
    const stream = stamp.lookup(PDFName.of('EFImageData'));
    expect(stream instanceof PDFRawStream && stream.dict.lookup(PDFName.of('Filter'))).toEqual(PDFName.of('DCTDecode'));
  }
});
