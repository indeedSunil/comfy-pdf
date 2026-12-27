import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument, PDFName, StandardFonts } from 'pdf-lib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyPartialEraseToAnnotations,
  findErasedAnnotationIds,
} from '../src/core/inkMath';
import {
  EF_MARGIN_CATALOG_KEY,
  extractAnnotationsAndDisplayPdf,
  readAnnotationsFromPdf,
  writeAnnotationsToPdf,
} from '../src/core/pdfSerializer';
import type { Annotation, InkAnnotation } from '../src/types/annotations';

async function readPdfFile(filePath: string) {
  const bytes = new Uint8Array(await fs.readFile(filePath));
  const stat = await fs.stat(filePath);
  return { filePath, fileName: path.basename(filePath), bytes, mtimeMs: stat.mtimeMs, size: stat.size };
}

async function atomicSavePdfInPlace(
  filePath: string,
  bytes: Uint8Array,
  opts: { expectedMtimeMs?: number; force?: boolean } = {}
) {
  if (!opts.force && opts.expectedMtimeMs !== undefined) {
    const stat = await fs.stat(filePath);
    if (Math.abs(stat.mtimeMs - opts.expectedMtimeMs) > 0.001) {
      throw new Error(`File "${filePath}" was modified on disk.`);
    }
  }
  const tmpPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${crypto.randomUUID()}.tmp`);
  const fh = await fs.open(tmpPath, 'w', 0o600);
  try {
    await fh.writeFile(bytes);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await fs.rename(tmpPath, filePath);
  const after = await fs.stat(filePath);
  return { filePath, savedAt: Date.now(), mtimeMs: after.mtimeMs, size: after.size };
}

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'edgeflow-stress-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  );
});

async function buildLargeStudyPdf(docIndex: number, pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  for (let p = 0; p < pageCount; p++) {
    const page = doc.addPage([612, 792]);
    page.drawText(
      `Study Textbook #${docIndex + 1} — Chapter ${p + 1} of ${pageCount}: Cellular & Distributed Systems Notes`,
      { x: 48, y: 740, size: 12, font }
    );
    page.drawText(
      'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore.',
      { x: 48, y: 700, size: 10, font }
    );

    if (p === 0) {
      const linkDict = doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [48, 735, 220, 755],
        Border: [0, 0, 0],
        Dest: [page.ref, 'Fit'],
      });
      page.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(linkDict)]));
    }
  }

  return doc.save();
}

function buildHeavyAnnotations(docIndex: number, pageCount: number): Annotation[] {
  const list: Annotation[] = [];

  for (let p = 0; p < Math.min(8, pageCount); p++) {
    // 60-point dense ink stroke on page
    const denseStroke = Array.from({ length: 60 }, (_, k) => ({
      x: 60 + k * 7,
      y: 520 + Math.sin(k * 0.35 + docIndex) * 35,
      pressure: 0.35 + (k % 5) * 0.1,
    }));
    list.push({
      id: `d${docIndex}-ink-${p}`,
      type: 'ink',
      pageIndex: p,
      strokes: [denseStroke],
      color: '#0078D4',
      opacity: 1,
      strokeWidth: 2.5,
      createdByApp: true,
    });

    // Multi-quad highlight
    list.push({
      id: `d${docIndex}-hl-${p}`,
      type: 'highlight',
      pageIndex: p,
      quads: [
        [48, 712, 340, 712, 48, 696, 340, 696],
        [48, 690, 260, 690, 48, 674, 260, 674],
      ],
      color: '#FFE666',
      opacity: 0.42,
      createdByApp: true,
    });

    // Rect, circle, line, and no-border filled shape
    list.push({
      id: `d${docIndex}-shape-${p}`,
      type: 'shape',
      shapeKind: p % 3 === 0 ? 'rect' : p % 3 === 1 ? 'circle' : 'line',
      pageIndex: p,
      x1: 80,
      y1: 420,
      x2: 220,
      y2: 330,
      color: '#D92B2B',
      fillColor: p % 2 === 0 ? '#D92B2B' : 'transparent',
      strokeWidth: p === 0 ? 0 : 2.5,
      opacity: 1,
      createdByApp: true,
    });

    // Styled /FreeText box
    list.push({
      id: `d${docIndex}-txt-${p}`,
      type: 'text',
      pageIndex: p,
      x: 260,
      y: 440,
      width: 190,
      text: `Key formula #${docIndex}.${p}: E = mc^2`,
      fontFamily: p % 2 === 0 ? 'sans' : 'serif',
      fontSize: 13,
      color: '#1A1A1A',
      bold: true,
      italic: p % 2 === 1,
      underline: true,
      createdByApp: true,
    });

    // Sticky note
    list.push({
      id: `d${docIndex}-note-${p}`,
      type: 'note',
      pageIndex: p,
      x: 490,
      y: 460,
      color: '#FFF176',
      text: `Review before exam (${docIndex}/${p})`,
      createdByApp: true,
    });
  }

  // On-page Stamp image + ink layered over it
  list.push({
    id: `d${docIndex}-img-page`,
    type: 'image',
    pageIndex: 0,
    x: 100,
    y: 300,
    width: 160,
    height: 110,
    mimeType: 'image/png',
    dataBase64: TINY_PNG_BASE64,
    aspectRatio: 160 / 110,
    opacity: 1,
    createdByApp: true,
  });

  // Left & right gray side-margin annotations (ink, text, shape, note, image)
  list.push(
    {
      id: `d${docIndex}-m-ink`,
      type: 'ink',
      pageIndex: 0,
      strokes: [
        [
          { x: -180, y: 600, pressure: 0.5 },
          { x: -30, y: 540, pressure: 0.5 },
        ],
      ],
      color: '#F8FAFC',
      opacity: 1,
      strokeWidth: 3,
      createdByApp: true,
    },
    {
      id: `d${docIndex}-m-text`,
      type: 'text',
      pageIndex: 1,
      x: -210,
      y: 520,
      width: 180,
      text: `Margin summary doc ${docIndex + 1}`,
      fontFamily: 'sans',
      fontSize: 13,
      color: '#1A1A1A',
      bold: false,
      italic: true,
      underline: false,
      createdByApp: true,
    },
    {
      id: `d${docIndex}-m-shape`,
      type: 'shape',
      shapeKind: 'circle',
      pageIndex: 2,
      x1: 636,
      y1: 540,
      x2: 760,
      y2: 430,
      color: '#0078D4',
      fillColor: '#0078D4',
      strokeWidth: 2,
      opacity: 1,
      createdByApp: true,
    },
    {
      id: `d${docIndex}-m-note`,
      type: 'note',
      pageIndex: 3,
      x: 650,
      y: 360,
      color: '#90CAF9',
      text: 'Side-margin question',
      createdByApp: true,
    },
    {
      id: `d${docIndex}-m-img`,
      type: 'image',
      pageIndex: 4,
      x: 640,
      y: 620,
      width: 110,
      height: 80,
      mimeType: 'image/png',
      dataBase64: TINY_PNG_BASE64,
      aspectRatio: 1.375,
      opacity: 1,
      createdByApp: true,
    }
  );

  return list;
}

describe('study-session heavy multi-PDF resilience', () => {
  it(
    'handles 7 large heavily-annotated PDFs concurrently through atomic save + idempotent reload cycles',
    { timeout: 30000 },
    async () => {
      const dir = await makeTempDir();
      const DOC_COUNT = 7;
      const PAGE_COUNT = 24;

      const results = await Promise.all(
        Array.from({ length: DOC_COUNT }, async (_, idx) => {
          const filePath = path.join(dir, `study-book-${idx + 1}.pdf`);
          const initialBytes = await buildLargeStudyPdf(idx, PAGE_COUNT);
          await fs.writeFile(filePath, initialBytes);

          const opened = await readPdfFile(filePath);
          const annots = buildHeavyAnnotations(idx, PAGE_COUNT);

          // First save pass
          const bytes1 = await writeAnnotationsToPdf(opened.bytes, annots);
          const save1 = await atomicSavePdfInPlace(filePath, bytes1, {
            expectedMtimeMs: opened.mtimeMs,
          });

          // Simulate reopening for display (hydration + on-page strip) & second idempotent autosave
          const reopened = await readPdfFile(filePath);
          const extracted = await extractAnnotationsAndDisplayPdf(reopened.bytes);
          expect(extracted.annotations).toHaveLength(annots.length);

          const bytes2 = await writeAnnotationsToPdf(reopened.bytes, extracted.annotations);
          const save2 = await atomicSavePdfInPlace(filePath, bytes2, {
            expectedMtimeMs: save1.mtimeMs,
          });

          const finalRead = await readPdfFile(filePath);
          const finalAnnots = await readAnnotationsFromPdf(finalRead.bytes);
          const reloadedDoc = await PDFDocument.load(finalRead.bytes);

          // Ensure media box untouched, link preserved, and Catalog /EFMarginData present
          const p0 = reloadedDoc.getPages()[0];
          expect(p0.getWidth()).toBe(612);
          expect(p0.getHeight()).toBe(792);
          expect(reloadedDoc.getPageCount()).toBe(PAGE_COUNT);
          expect(reloadedDoc.catalog.get(PDFName.of(EF_MARGIN_CATALOG_KEY))).toBeDefined();
          expect(finalAnnots).toHaveLength(annots.length);
          expect(save2.size).toBeGreaterThan(initialBytes.byteLength);

          return save2.filePath;
        })
      );

      expect(results).toHaveLength(DOC_COUNT);
      const dirEntries = await fs.readdir(dir);
      expect(dirEntries.filter((name) => name.endsWith('.tmp'))).toEqual([]);
      expect(dirEntries).toHaveLength(DOC_COUNT);
    }
  );

  it('erases across 120 dense strokes cleanly in both stroke and partial modes', () => {
    const strokes: InkAnnotation[] = Array.from({ length: 120 }, (_, i) => ({
      id: `heavy-ink-${i}`,
      type: 'ink',
      pageIndex: 0,
      strokes: [
        Array.from({ length: 50 }, (__, j) => ({
          x: 40 + j * 10,
          y: 50 + i * 5,
          pressure: 0.5,
        })),
      ],
      color: '#1A1A1A',
      opacity: 1,
      strokeWidth: 2,
      createdByApp: true,
    }));

    const wholeHits = findErasedAnnotationIds({ x: 200, y: 100 }, strokes, 12);
    expect(wholeHits.length).toBeGreaterThan(0);

    const sweep = Array.from({ length: 20 }, (_, k) => ({ x: 180 + k * 4, y: 200 }));
    const partial = applyPartialEraseToAnnotations(sweep, strokes, 12);
    expect(partial.changed).toBe(true);
    expect(partial.nextPageAnnotations.length).toBeGreaterThanOrEqual(strokes.length);
  });
});
