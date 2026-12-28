import { readFile } from 'node:fs/promises';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import {
  APP_ANNOT_PREFIX,
  EF_MARGIN_CATALOG_KEY,
  extractAnnotationsAndDisplayPdf,
  isMarginAnnotation,
  readAnnotationsFromPdf,
  writeAnnotationsToPdf,
} from '../src/core/pdfSerializer';
import type {
  HighlightAnnotation,
  ImageAnnotation,
  InkAnnotation,
  NoteAnnotation,
  ShapeAnnotation,
  TextAnnotation,
} from '../src/types/annotations';

async function createThirdPartyAnnotatedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page1 = doc.addPage([612, 792]);
  const page2 = doc.addPage([612, 792]);
  doc.addPage([612, 792]);

  const hlRef = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Highlight',
      Rect: [54, 378, 480, 395],
      QuadPoints: [54, 395, 480, 395, 54, 378, 480, 378],
      C: [1, 0.92, 0.23],
      CA: 0.42,
      F: 4,
      NM: PDFString.of('sample-native-highlight-1'),
      P: page1.ref,
    })
  );
  page1.node.set(PDFName.of('Annots'), doc.context.obj([hlRef]));

  const inkRef = doc.context.register(
    doc.context.obj({
      Type: 'Annot',
      Subtype: 'Ink',
      Rect: [70, 232, 516, 288],
      InkList: [[80, 260, 120, 275, 160, 250]],
      C: [0, 0.47, 0.83],
      CA: 0.95,
      BS: { Type: 'Border', W: 3 },
      F: 4,
      NM: PDFString.of('sample-native-ink-1'),
      P: page2.ref,
    })
  );
  page2.node.set(PDFName.of('Annots'), doc.context.obj([inkRef]));

  return doc.save();
}

async function createPdfWithLink(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const linkDict = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [50, 700, 180, 720],
    A: {
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of('https://example.com'),
    },
  });
  const linkRef = doc.context.register(linkDict);
  page.node.set(PDFName.of('Annots'), doc.context.obj([linkRef]));
  return doc.save();
}

function getPageAnnotSubtypesAndNames(pdfDoc: PDFDocument, pageIndex: number) {
  const page = pdfDoc.getPages()[pageIndex];
  const raw = page.node.get(PDFName.of('Annots'));
  const arr = raw ? pdfDoc.context.lookup(raw) : undefined;
  if (!(arr instanceof PDFArray)) return [];
  const items: Array<{ subtype: string; nm: string | null; hasAp: boolean }> = [];
  for (let i = 0; i < arr.size(); i++) {
    const d = pdfDoc.context.lookup(arr.get(i));
    if (!(d instanceof PDFDict)) continue;
    const sub = d.get(PDFName.of('Subtype'));
    const nm = d.get(PDFName.of('NM'));
    const ap = pdfDoc.context.lookup(d.get(PDFName.of('AP')));
    let hasAp = false;
    if (ap instanceof PDFDict) {
      const n = pdfDoc.context.lookup(ap.get(PDFName.of('N')));
      hasAp = n instanceof PDFRawStream;
    }
    items.push({
      subtype: sub instanceof PDFName ? sub.decodeText() : 'Unknown',
      nm: nm instanceof PDFString ? nm.decodeText() : null,
      hasAp,
    });
  }
  return items;
}

describe('pdfSerializer', () => {
  it('round-trips Highlight & Ink annotations with /AP streams while preserving /Link objects', async () => {
    const baseBytes = await createPdfWithLink();

    const hl: HighlightAnnotation = {
      id: 'hl-uuid-1',
      type: 'highlight',
      pageIndex: 0,
      quads: [[60, 620, 220, 620, 60, 604, 220, 604]],
      color: '#FFE666',
      opacity: 0.42,
      text: 'Important phrase',
      createdByApp: true,
    };

    const ink: InkAnnotation = {
      id: 'ink-uuid-1',
      type: 'ink',
      pageIndex: 0,
      strokes: [
        [
          { x: 100, y: 400 },
          { x: 140, y: 425 },
          { x: 190, y: 410 },
        ],
      ],
      color: '#0078D4',
      opacity: 1,
      strokeWidth: 3,
      createdByApp: true,
    };

    const savedBytes = await writeAnnotationsToPdf(baseBytes, [hl, ink]);
    const reloadedDoc = await PDFDocument.load(savedBytes);
    const rawAnnots = getPageAnnotSubtypesAndNames(reloadedDoc, 0);

    expect(rawAnnots).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
      { subtype: 'Highlight', nm: `${APP_ANNOT_PREFIX}hl-uuid-1`, hasAp: true },
      { subtype: 'Ink', nm: `${APP_ANNOT_PREFIX}ink-uuid-1`, hasAp: true },
    ]);

    const hydrated = await readAnnotationsFromPdf(savedBytes);
    expect(hydrated).toHaveLength(2);
    expect(hydrated[0]).toMatchObject({
      id: 'hl-uuid-1',
      type: 'highlight',
      color: '#FFE666',
      createdByApp: true,
      text: 'Important phrase',
    });
    expect(hydrated[1]).toMatchObject({
      id: 'ink-uuid-1',
      type: 'ink',
      color: '#0078D4',
      strokeWidth: 3,
      createdByApp: true,
    });
  });

  it('remains idempotent across repeated autosaves without duplicating annotations', async () => {
    const baseBytes = await createPdfWithLink();
    const hl: HighlightAnnotation = {
      id: 'autosave-hl',
      type: 'highlight',
      pageIndex: 0,
      quads: [[80, 500, 200, 500, 80, 486, 200, 486]],
      color: '#A6F4A0',
      opacity: 0.42,
      createdByApp: true,
    };

    const save1 = await writeAnnotationsToPdf(baseBytes, [hl]);
    const save2 = await writeAnnotationsToPdf(save1, [hl]);
    const save3 = await writeAnnotationsToPdf(save2, [hl]);

    const doc = await PDFDocument.load(save3);
    const rawAnnots = getPageAnnotSubtypesAndNames(doc, 0);
    expect(rawAnnots).toHaveLength(2); // 1 Link + 1 Highlight (zero duplicates)
  });

  it('hydrates third-party annotations, deletes them cleanly, and keeps untouched ones', async () => {
    const sampleBytes = await createThirdPartyAnnotatedPdf();
    const hydrated = await readAnnotationsFromPdf(sampleBytes);
    expect(hydrated.map((a) => a.pdfName)).toEqual([
      'sample-native-highlight-1',
      'sample-native-ink-1',
    ]);

    const appInk: InkAnnotation = {
      id: 'new-app-ink',
      type: 'ink',
      pageIndex: 2,
      strokes: [
        [
          { x: 90, y: 300 },
          { x: 180, y: 340 },
        ],
      ],
      color: '#D92B2B',
      opacity: 1,
      strokeWidth: 4,
      createdByApp: true,
    };

    const updatedBytes = await writeAnnotationsToPdf(
      sampleBytes,
      [...hydrated.filter((a) => a.pdfName !== 'sample-native-ink-1'), appInk],
      new Set(['sample-native-ink-1'])
    );

    const after = await readAnnotationsFromPdf(updatedBytes);
    expect(after.map((a) => a.pdfName)).toEqual([
      'sample-native-highlight-1',
      `${APP_ANNOT_PREFIX}new-app-ink`,
    ]);
  });

  it('extractAnnotationsAndDisplayPdf strips only /Highlight and /Ink for display while keeping /Link', async () => {
    const baseBytes = await createPdfWithLink();
    const hl: HighlightAnnotation = {
      id: 'disp-hl',
      type: 'highlight',
      pageIndex: 0,
      quads: [[60, 620, 220, 620, 60, 604, 220, 604]],
      color: '#8CE8FF',
      opacity: 0.42,
      createdByApp: true,
    };
    const withAnnot = await writeAnnotationsToPdf(baseBytes, [hl]);

    const { annotations, displayPdfBytes } = await extractAnnotationsAndDisplayPdf(withAnnot);
    expect(annotations).toHaveLength(1);

    const displayDoc = await PDFDocument.load(displayPdfBytes);
    const remaining = getPageAnnotSubtypesAndNames(displayDoc, 0);
    expect(remaining).toEqual([{ subtype: 'Link', nm: null, hasAp: false }]);
  });

  it('round-trips /FreeText annotations with bold, italic, underline, serif font, /AP stream, and display stripping', async () => {
    const baseBytes = await createPdfWithLink();
    const textAnnot: TextAnnotation = {
      id: 'txt-uuid-1',
      type: 'text',
      pageIndex: 0,
      x: 72,
      y: 650,
      width: 220,
      text: 'Important clause\nSecond line',
      fontFamily: 'serif',
      fontSize: 16,
      color: '#D92B2B',
      bold: true,
      italic: true,
      underline: true,
      createdByApp: true,
    };

    const savedOnce = await writeAnnotationsToPdf(baseBytes, [textAnnot]);
    const savedTwice = await writeAnnotationsToPdf(savedOnce, [textAnnot]);

    const reloadedDoc = await PDFDocument.load(savedTwice);
    const rawAnnots = getPageAnnotSubtypesAndNames(reloadedDoc, 0);
    expect(rawAnnots).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
      { subtype: 'FreeText', nm: `${APP_ANNOT_PREFIX}txt-uuid-1`, hasAp: true },
    ]);

    const hydrated = await readAnnotationsFromPdf(savedTwice);
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0]).toMatchObject({
      id: 'txt-uuid-1',
      type: 'text',
      fontFamily: 'serif',
      fontSize: 16,
      color: '#D92B2B',
      bold: true,
      italic: true,
      underline: true,
      text: 'Important clause\nSecond line',
      createdByApp: true,
    });

    const { annotations: strippedAnnots, displayPdfBytes } =
      await extractAnnotationsAndDisplayPdf(savedTwice);
    expect(strippedAnnots).toHaveLength(1);
    const displayDoc = await PDFDocument.load(displayPdfBytes);
    expect(getPageAnnotSubtypesAndNames(displayDoc, 0)).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
    ]);
  });

  it('round-trips a no-border (strokeWidth 0) filled shape', async () => {
    const baseBytes = await createPdfWithLink();
    const noBorder: ShapeAnnotation = {
      id: 'shape-noborder-1',
      type: 'shape',
      shapeKind: 'rect',
      pageIndex: 0,
      x1: 60,
      y1: 540,
      x2: 180,
      y2: 460,
      color: '#0078D4',
      fillColor: '#0078D4',
      strokeWidth: 0,
      opacity: 1,
      createdByApp: true,
    };
    const saved = await writeAnnotationsToPdf(baseBytes, [noBorder]);
    const hydrated = await readAnnotationsFromPdf(saved);
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0]).toMatchObject({ type: 'shape', strokeWidth: 0, fillColor: '#0078D4' });
  });

  it('round-trips /Square, /Circle, /Line shapes and /Text sticky notes with /AP streams and idempotency', async () => {
    const baseBytes = await createPdfWithLink();
    const rectShape: ShapeAnnotation = {
      id: 'shape-rect-1',
      type: 'shape',
      shapeKind: 'rect',
      pageIndex: 0,
      x1: 60,
      y1: 540,
      x2: 180,
      y2: 460,
      color: '#D92B2B',
      fillColor: '#D92B2B',
      strokeWidth: 2.5,
      opacity: 1,
      createdByApp: true,
    };
    const circleShape: ShapeAnnotation = {
      id: 'shape-circle-1',
      type: 'shape',
      shapeKind: 'circle',
      pageIndex: 0,
      x1: 220,
      y1: 540,
      x2: 320,
      y2: 440,
      color: '#0078D4',
      fillColor: 'transparent',
      strokeWidth: 3,
      opacity: 1,
      createdByApp: true,
    };
    const lineShape: ShapeAnnotation = {
      id: 'shape-line-1',
      type: 'shape',
      shapeKind: 'line',
      pageIndex: 0,
      x1: 70,
      y1: 400,
      x2: 260,
      y2: 360,
      color: '#16803C',
      fillColor: 'transparent',
      strokeWidth: 2,
      opacity: 1,
      createdByApp: true,
    };
    const note: NoteAnnotation = {
      id: 'note-1',
      type: 'note',
      pageIndex: 0,
      x: 360,
      y: 520,
      color: '#FFF176',
      text: 'Double-check section 4',
      createdByApp: true,
    };

    const save1 = await writeAnnotationsToPdf(baseBytes, [
      rectShape,
      circleShape,
      lineShape,
      note,
    ]);
    const save2 = await writeAnnotationsToPdf(save1, [
      rectShape,
      circleShape,
      lineShape,
      note,
    ]);

    const reloaded = await PDFDocument.load(save2);
    expect(getPageAnnotSubtypesAndNames(reloaded, 0)).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
      { subtype: 'Square', nm: `${APP_ANNOT_PREFIX}shape-rect-1`, hasAp: true },
      { subtype: 'Circle', nm: `${APP_ANNOT_PREFIX}shape-circle-1`, hasAp: true },
      { subtype: 'Line', nm: `${APP_ANNOT_PREFIX}shape-line-1`, hasAp: true },
      { subtype: 'Text', nm: `${APP_ANNOT_PREFIX}note-1`, hasAp: true },
    ]);

    const hydrated = await readAnnotationsFromPdf(save2);
    expect(hydrated).toHaveLength(4);
    expect(hydrated[0]).toMatchObject({
      id: 'shape-rect-1',
      type: 'shape',
      shapeKind: 'rect',
      color: '#D92B2B',
      fillColor: '#D92B2B',
    });
    expect(hydrated[1]).toMatchObject({
      id: 'shape-circle-1',
      type: 'shape',
      shapeKind: 'circle',
      fillColor: 'transparent',
    });
    expect(hydrated[2]).toMatchObject({
      id: 'shape-line-1',
      type: 'shape',
      shapeKind: 'line',
      x1: 70,
      y1: 400,
      x2: 260,
      y2: 360,
    });
    expect(hydrated[3]).toMatchObject({
      id: 'note-1',
      type: 'note',
      color: '#FFF176',
      text: 'Double-check section 4',
    });

    const { annotations: stripped, displayPdfBytes } =
      await extractAnnotationsAndDisplayPdf(save2);
    expect(stripped).toHaveLength(4);
    const displayDoc = await PDFDocument.load(displayPdfBytes);
    expect(getPageAnnotSubtypesAndNames(displayDoc, 0)).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
    ]);
  });

  it('round-trips Image /Stamp annotations with /AP Form XObject and idempotency', async () => {
    // 1x1 red RGBA PNG
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const baseBytes = await createPdfWithLink();

    const imgAnnot: ImageAnnotation = {
      id: 'img-stamp-1',
      type: 'image',
      pageIndex: 0,
      x: 120,
      y: 620,
      width: 140,
      height: 90,
      mimeType: 'image/png',
      dataBase64: tinyPngBase64,
      aspectRatio: 140 / 90,
      opacity: 1,
      createdByApp: true,
    };

    const save1 = await writeAnnotationsToPdf(baseBytes, [imgAnnot]);
    const save2 = await writeAnnotationsToPdf(save1, [imgAnnot]);

    const reloaded = await PDFDocument.load(save2);
    expect(getPageAnnotSubtypesAndNames(reloaded, 0)).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
      { subtype: 'Stamp', nm: `${APP_ANNOT_PREFIX}img-stamp-1`, hasAp: true },
    ]);

    const hydrated = await readAnnotationsFromPdf(save2);
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0]).toMatchObject({
      id: 'img-stamp-1',
      type: 'image',
      x: 120,
      y: 620,
      width: 140,
      height: 90,
      mimeType: 'image/png',
      dataBase64: tinyPngBase64,
      createdByApp: true,
    });

    const { annotations: stripped, displayPdfBytes } =
      await extractAnnotationsAndDisplayPdf(save2);
    expect(stripped).toHaveLength(1);
    const displayDoc = await PDFDocument.load(displayPdfBytes);
    expect(getPageAnnotSubtypesAndNames(displayDoc, 0)).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
    ]);
  });

  it('stores side-margin ink, text, shapes, notes, and images privately in Catalog /EFMarginData without resizing page MediaBox', async () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
    const baseBytes = await createPdfWithLink(); // 612 x 792 page

    const onPageHighlight: HighlightAnnotation = {
      id: 'hl-onpage',
      type: 'highlight',
      pageIndex: 0,
      quads: [[60, 700, 180, 700, 60, 684, 180, 684]],
      color: '#FFE666',
      opacity: 0.42,
      createdByApp: true,
    };
    const leftInk: InkAnnotation = {
      id: 'margin-ink-left',
      type: 'ink',
      pageIndex: 0,
      strokes: [
        [
          { x: -160, y: 600, pressure: 0.5 },
          { x: -40, y: 560, pressure: 0.5 },
        ],
      ],
      color: '#F8FAFC',
      opacity: 1,
      strokeWidth: 3,
      createdByApp: true,
    };
    const leftText: TextAnnotation = {
      id: 'margin-text-left',
      type: 'text',
      pageIndex: 0,
      x: -200,
      y: 500,
      width: 170,
      text: 'Margin note — λ',
      fontFamily: 'sans',
      fontSize: 13,
      color: '#1A1A1A',
      bold: true,
      italic: false,
      underline: false,
      createdByApp: true,
    };
    const rightShape: ShapeAnnotation = {
      id: 'margin-shape-right',
      type: 'shape',
      shapeKind: 'rect',
      pageIndex: 0,
      x1: 635,
      y1: 520,
      x2: 745,
      y2: 440,
      color: '#0078D4',
      fillColor: 'transparent',
      strokeWidth: 2,
      opacity: 1,
      createdByApp: true,
    };
    const rightNote: NoteAnnotation = {
      id: 'margin-note-right',
      type: 'note',
      pageIndex: 0,
      x: 660,
      y: 380,
      color: '#FFF176',
      text: 'Follow up in margin',
      createdByApp: true,
    };
    const rightImage: ImageAnnotation = {
      id: 'margin-img-right',
      type: 'image',
      pageIndex: 0,
      x: 640,
      y: 300,
      width: 90,
      height: 60,
      mimeType: 'image/png',
      dataBase64: tinyPngBase64,
      aspectRatio: 1.5,
      opacity: 1,
      createdByApp: true,
    };

    expect(isMarginAnnotation(onPageHighlight, 612)).toBe(false);
    expect(isMarginAnnotation(leftInk, 612)).toBe(true);
    expect(isMarginAnnotation(leftText, 612)).toBe(true);
    expect(isMarginAnnotation(rightShape, 612)).toBe(true);
    expect(isMarginAnnotation(rightNote, 612)).toBe(true);
    expect(isMarginAnnotation(rightImage, 612)).toBe(true);

    const all = [onPageHighlight, leftInk, leftText, rightShape, rightNote, rightImage];
    const save1 = await writeAnnotationsToPdf(baseBytes, all);
    const save2 = await writeAnnotationsToPdf(save1, all);

    const reloaded = await PDFDocument.load(save2);
    // Page geometry must stay untouched
    const page0 = reloaded.getPages()[0];
    expect(page0.getWidth()).toBe(612);
    expect(page0.getHeight()).toBe(792);

    // Page /Annots contains only the original Link and on-page Highlight
    expect(getPageAnnotSubtypesAndNames(reloaded, 0)).toEqual([
      { subtype: 'Link', nm: null, hasAp: false },
      { subtype: 'Highlight', nm: `${APP_ANNOT_PREFIX}hl-onpage`, hasAp: true },
    ]);

    // Catalog holds EdgeFlow private margin stream
    expect(reloaded.catalog.get(PDFName.of(EF_MARGIN_CATALOG_KEY))).toBeDefined();

    // Round-trip hydration restores all 6 annotations identically
    const hydrated = await readAnnotationsFromPdf(save2);
    expect(hydrated).toHaveLength(6);
    expect(hydrated.find((a) => a.id === 'margin-text-left')).toMatchObject({
      type: 'text',
      x: -200,
      text: 'Margin note — λ',
      bold: true,
    });
    expect(hydrated.find((a) => a.id === 'margin-img-right')).toMatchObject({
      type: 'image',
      x: 640,
      width: 90,
      dataBase64: tinyPngBase64,
    });

    // Clearing all margin annotations deletes /EFMarginData cleanly from Catalog
    const cleaned = await writeAnnotationsToPdf(save2, [onPageHighlight]);
    const cleanedDoc = await PDFDocument.load(cleaned);
    expect(cleanedDoc.catalog.get(PDFName.of(EF_MARGIN_CATALOG_KEY))).toBeUndefined();
  });
});

describe('repeated saves', () => {
  const note: NoteAnnotation = {
    type: 'note', id: 'test', pageIndex: 0, x: 40, y: 200, color: '#FFE666',
    text: 'Review', createdByApp: true,
  };

  it('keeps the number of stored objects stable, including margin streams', async () => {
    const items = [note, { ...note, id: 'margin', x: -20 }];
    const first = await writeAnnotationsToPdf(await createPdfWithLink(), items);
    let bytes = first;
    for (let i = 0; i < 10; i++) bytes = await writeAnnotationsToPdf(bytes, items);
    const count = async (data: Uint8Array) =>
      (await PDFDocument.load(data)).context.enumerateIndirectObjects().length;
    expect(await count(bytes)).toBe(await count(first));
    expect(bytes.length).toBeLessThan(first.length + 128);
  });

  it('preserves note text with Unicode, backslashes and unmatched parentheses', async () => {
    const text = 'नमस्ते (page 4 \\notes';
    const bytes = await writeAnnotationsToPdf(await createPdfWithLink(), [{ ...note, text }]);
    expect(await readAnnotationsFromPdf(bytes)).toMatchObject([{ text }]);
  });

  it('preserves links and widgets even when annotation names collide', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const refs = ['Link', 'Widget'].map((Subtype) => doc.context.register(
      doc.context.obj({ Subtype, NM: PDFString.of('ef-test'), Rect: [0, 0, 40, 40] })
    ));
    page.node.set(PDFName.of('Annots'), doc.context.obj(refs));
    const bytes = await writeAnnotationsToPdf(await doc.save(), [], new Set(['ef-test']));
    expect(getPageAnnotSubtypesAndNames(await PDFDocument.load(bytes), 0).map(a => a.subtype))
      .toEqual(['Link', 'Widget']);
  });
});

it('ignores invalid private margin entries without dropping valid notes', async () => {
  const doc = await PDFDocument.create();
  doc.addPage();
  const items = [
    { type: 'ink', strokes: [null], color: '#fff000', opacity: 1, strokeWidth: 3 },
    { type: 'image', mimeType: 'text/html' },
    { type: 'note', x: -20, y: 120, color: '#FFE666', text: 'Good' },
  ].map((item, i) => ({ ...item, id: String(i), pageIndex: 0 }));
  const stream = doc.context.flateStream(JSON.stringify({ version: 1, annotations: items }));
  doc.catalog.set(PDFName.of(EF_MARGIN_CATALOG_KEY), doc.context.register(stream));
  expect(await readAnnotationsFromPdf(await doc.save())).toMatchObject([{ text: 'Good' }]);
});

it('retains appearance streams that are shared with a live page', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const shared = doc.context.register(doc.context.flateStream('q Q'));
  page.node.set(PDFName.of('Contents'), shared);
  const old = doc.context.register(doc.context.obj({
    Subtype: 'Text', NM: PDFString.of('ef-old'), AP: { N: shared }, P: page.ref,
  }));
  page.node.set(PDFName.of('Annots'), doc.context.obj([old]));
  const reloaded = await PDFDocument.load(await writeAnnotationsToPdf(await doc.save(), []));
  expect(reloaded.getPage(0).node.lookup(PDFName.of('Contents'))).toBeInstanceOf(PDFRawStream);
});

describe('custom font encodings', () => {
  async function fontFixture() {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const encoding = doc.context.obj({
      Type: 'Encoding',
      Differences: [1, 'one#232eoldstyle', 'S#232esc', 'T#235fh', 'f#235ff#235fi'],
    });
    const font = doc.context.obj({
      Type: 'Font', Subtype: 'Type1', BaseFont: 'ABCDEF#232bMinion#232dRegular',
      Encoding: doc.context.register(encoding),
    });
    page.node.set(PDFName.of('Resources'), doc.context.obj({
      Font: { F1: doc.context.register(font) },
    }));
    doc.catalog.set(PDFName.of('Unrelated'), PDFName.of('one#232eoldstyle'));
    doc.setTitle('Literal /one#232eoldstyle');
    return doc.save({ useObjectStreams: false });
  }

  async function checkNames(bytes: Uint8Array) {
    const doc = await PDFDocument.load(bytes);
    const fonts = doc.getPage(0).node.Resources()!.lookup(PDFName.of('Font'), PDFDict);
    const font = fonts.lookup(PDFName.of('F1'), PDFDict);
    const encoding = font.lookup(PDFName.of('Encoding'), PDFDict);
    expect(font.get(PDFName.of('BaseFont'))?.toString()).toBe('/ABCDEF+Minion-Regular');
    expect(encoding.lookup(PDFName.of('Differences'), PDFArray).asArray().map(String))
      .toEqual(['1', '/one.oldstyle', '/S.sc', '/T_h', '/f_f_i']);
    expect(doc.catalog.get(PDFName.of('Unrelated'))?.toString()).toBe('/one#232eoldstyle');
    expect(doc.getTitle()).toBe('Literal /one#232eoldstyle');
  }

  it('repairs damaged font names in the display copy and across repeated saves', async () => {
    const { prepareDisplayBytes } = await import('../src/core/pdfSerializerClient');
    const original = await fontFixture();
    const copy = original.slice();
    await checkNames(await prepareDisplayBytes(original));
    expect(original).toEqual(copy);
    const saved = await writeAnnotationsToPdf(original, []);
    await checkNames(saved);
    await checkNames(await writeAnnotationsToPdf(saved, []));
  });

  it('leaves healthy PDFs alone on open and protects lowercase escapes during save', async () => {
    const { prepareDisplayBytes } = await import('../src/core/pdfSerializerClient');
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.catalog.set(PDFName.of('Fixture'), doc.context.register(doc.context.obj({
      Type: 'Encoding', Differences: [31, 'T___h'],
    })));
    const raw = await doc.save({ useObjectStreams: false });
    // Equal-length substitution keeps the original xref offsets intact.
    const original = Uint8Array.from(Buffer.from(
      Buffer.from(raw).toString('latin1').replace('/T___h', '/T#5fh'), 'latin1'
    ));
    expect(await prepareDisplayBytes(original)).toBe(original);
    const saved = await PDFDocument.load(await writeAnnotationsToPdf(original, []));
    const encoding = saved.catalog.lookup(PDFName.of('Fixture'), PDFDict);
    expect(encoding.lookup(PDFName.of('Differences'), PDFArray).get(1).toString()).toBe('/T_h');
  });
});

it('keeps long rich text in one /FreeText, renders styled spans and wraps long tokens', async () => {
  const style = {
    fontFamily: 'sans' as const, fontSize: 14, color: '#000000',
    bold: false, italic: false, underline: false,
  };
  const text = 'Hello world\n' + 'x'.repeat(160000) + '\nनमस्ते 🌱';
  const annot: TextAnnotation = {
    id: 'rich', type: 'text', createdByApp: true, pageIndex: 0,
    x: 20, y: 600, width: 180, text, ...style,
    runs: [
      { end: 6, style },
      { end: 11, style: { ...style, bold: true, italic: true, underline: true, color: '#FF0000', fontSize: 18 } },
      { end: text.length, style },
    ],
  };
  const saved = await writeAnnotationsToPdf(await createPdfWithLink(), [annot]);
  const read = await readAnnotationsFromPdf(saved);
  expect(read).toMatchObject([annot]);
  const twice = await writeAnnotationsToPdf(saved, read);
  expect(await readAnnotationsFromPdf(twice)).toMatchObject([annot]);
  const pdf = await PDFDocument.load(twice);
  expect(getPageAnnotSubtypesAndNames(pdf, 0).map(a => a.subtype)).toEqual(['Link', 'FreeText']);
  const entry = pdf.getPage(0).node.Annots()!.lookup(1, PDFDict);
  const ap = entry.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'));
  if (!(ap instanceof PDFRawStream)) throw new Error('Expected appearance stream');
  const stream = new TextDecoder().decode(decodePDFRawStream(ap).decode());
  expect(stream).toContain('/F1 14 Tf 0 0 0 rg');
  expect(stream).toContain('/F2 18 Tf 1 0 0 rg');
  expect(stream).toContain('1 0 0 RG');
  expect(stream.match(/Tj ET/g)!.length).toBeGreaterThan(10);
  expect(stream.length).toBeLessThan(10000);
  expect(ap.dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('Font'), PDFDict).keys()).toHaveLength(2);

  const margin = { ...annot, x: -190 };
  expect(await readAnnotationsFromPdf(await writeAnnotationsToPdf(saved, [margin]))).toMatchObject([margin]);
});

it('embeds each offline face only once per save and preserves custom sizes across repeated saves', async () => {
  // Vitest resolves asset imports to local dev URLs. Read the real bundled font bytes.
  const loadFont = vi.fn(async (url: string) => {
    expect(url).toMatch(/^\/src\/fonts\/[a-z0-9-]+\.ttf$/);
    return new Response(await readFile(url.slice(1)));
  });
  vi.stubGlobal('fetch', loadFont);
  try {
    const families = ['dm-sans', 'lora', 'playfair-display', 'ibm-plex-mono', 'caveat'] as const;
    const boxes: TextAnnotation[] = families.map((fontFamily, i) => {
      const base = { fontFamily, fontSize: 12.375, color: '#292929', bold: false, italic: false, underline: false };
      return {
        ...base, id: 'font-' + i, type: 'text', createdByApp: true, pageIndex: 0,
        x: 20, y: 700 - 100 * i, width: 500, text: 'normal bold italic both repeat',
        runs: [
          { end: 7, style: base },
          { end: 12, style: { ...base, bold: true, fontSize: 17.5 } },
          { end: 19, style: { ...base, italic: true } },
          { end: 24, style: { ...base, bold: true, italic: true } },
          { end: 30, style: base },
        ],
      };
    });
    const first = await writeAnnotationsToPdf(await createPdfWithLink(), boxes);
    expect(loadFont).toHaveBeenCalledTimes(18);
    const restored = await readAnnotationsFromPdf(first);
    expect(restored).toMatchObject(boxes);
    const second = await writeAnnotationsToPdf(first, restored);
    expect(await readAnnotationsFromPdf(second)).toMatchObject(boxes);
    const pdf = await PDFDocument.load(second);
    const entries = pdf.getPage(0).node.Annots()!;
    expect(entries.size()).toBe(boxes.length + 1);
    for (const [i, family] of families.entries()) {
      const ap = entries.lookup(i + 1, PDFDict).lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'));
      if (!(ap instanceof PDFRawStream)) throw new Error('Expected appearance stream');
      const fonts = ap.dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('Font'), PDFDict);
      expect(fonts.keys()).toHaveLength(family === 'caveat' ? 2 : 4);
      for (const key of fonts.keys()) {
        const desc = fonts.lookup(key, PDFDict).lookup(PDFName.of('DescendantFonts'), PDFArray).lookup(0, PDFDict);
        expect(desc.lookup(PDFName.of('FontDescriptor'), PDFDict).lookup(PDFName.of('FontFile2'))).toBeInstanceOf(PDFRawStream);
      }
    }
    expect(pdf.context.enumerateIndirectObjects()).toHaveLength(
      (await PDFDocument.load(first)).context.enumerateIndirectObjects().length
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('preserves independent note fonts on pages and in margins and tolerates old notes', async () => {
  const note: NoteAnnotation = {
    id: 'plain', type: 'note', createdByApp: true, pageIndex: 0,
    x: 70, y: 660, color: '#FFE666', text: 'Old note',
  };
  const notes: NoteAnnotation[] = [
    note,
    { ...note, id: 'styled', x: 130, text: 'Read again', fontFamily: 'caveat', fontSize: 19.75 },
    { ...note, id: 'margin', x: -60, fontFamily: 'playfair-display', fontSize: 11.5 },
  ];
  const saved = await writeAnnotationsToPdf(await createPdfWithLink(), notes);
  expect(await readAnnotationsFromPdf(saved)).toMatchObject(notes);
  const malformed = await PDFDocument.load(saved);
  const entry = malformed.getPage(0).node.Annots()!.lookup(2, PDFDict);
  entry.set(PDFName.of('EFFontFamily'), PDFName.of('constructor'));
  entry.set(PDFName.of('EFFontSize'), malformed.context.obj(10000));
  const restored = await readAnnotationsFromPdf(await malformed.save());
  expect(restored[1]).toMatchObject({ text: 'Read again' });
  expect(restored[1]).not.toHaveProperty('fontFamily');
  expect(restored[1]).not.toHaveProperty('fontSize');
});
