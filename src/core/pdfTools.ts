import {
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  decodePDFRawStream,
  degrees,
  rgb,
} from 'pdf-lib';
import { recordSheets } from './pdfPaper';
import type { Annotation } from '../types/annotations';
import type { PreparedImage } from './imageUtils';
import { base64ToBytes } from './base64';

export type Operation =
  | 'merge'
  | 'split'
  | 'remove'
  | 'extract'
  | 'order'
  | 'duplicate'
  | 'compress'
  | 'numbers'
  | 'watermark';
export interface ToolInput {
  name: string;
  bytes: Uint8Array;
}
export interface ToolOptions {
  pages: string;
  text: string;
  strength: number;
  start: number;
}

// Parse human (one-based) ranges, including descending sequences for reordering.
export function parsePages(input: string, count: number): number[] {
  const results = new Set<number>();
  for (const chunk of input.split(',')) {
    const match = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(chunk);
    if (!match) throw Error('Use page numbers or ranges such as 1, 3-5.');
    const a = Number(match[1]),
      b = Number(match[2] ?? match[1]);
    if (Math.min(a, b) < 1 || Math.max(a, b) > count)
      throw Error('Enter page numbers between 1 and ' + count + '.');
    for (let n = a; ; n += a <= b ? 1 : -1) {
      if (results.has(n - 1)) throw Error('Page ' + n + ' is selected more than once.');
      results.add(n - 1);
      if (n === b) break;
    }
  }
  return [...results];
}

export function pagePlan(op: Operation, pages: string, count: number) {
  const all = Array.from({ length: count }, (_, i) => i);
  if (op === 'split') {
    const cuts = parsePages(pages, count)
      .map((i) => i + 1)
      .sort((a, b) => a - b);
    if (cuts.at(-1) === count) throw Error('Split after a page before the last page.');
    if (cuts.length > 19) throw Error('Choose up to 19 split points per operation.');
    return [...cuts, count].map((end, i) => all.slice(cuts[i - 1] ?? 0, end));
  }
  const selected = parsePages(pages, count);
  if (op === 'order' && selected.length !== count)
    throw Error('Include every page once in the new order.');
  const set = new Set(selected);
  if (op === 'duplicate') return [all.flatMap((i) => (set.has(i) ? [i, i] : [i]))];
  if (op === 'remove') {
    if (set.size === count) throw Error('Keep at least one page.');
    return [all.filter((i) => !set.has(i))];
  }
  return [selected];
}

function readMargins(doc: PDFDocument): Annotation[] {
  const stream = doc.catalog.lookup(PDFName.of('EFMarginData'));
  if (!(stream instanceof PDFRawStream)) return [];
  const obj = JSON.parse(new TextDecoder().decode(decodePDFRawStream(stream).decode()));
  if (obj.version !== 1 || !Array.isArray(obj.annotations))
    throw Error('Unsupported margin data. The original PDF is unchanged.');
  return obj.annotations;
}

// Keep page-local PDF annotations, including their appearance streams. Separate
// copy operations for repeats prevent a duplicate page sharing mutable annotations.
async function assemble(groups: { doc: PDFDocument; indices: number[] }[]) {
  const out = await PDFDocument.create();
  const margins: Annotation[] = [];
  const ids = new Set<string>();
  for (const { doc, indices } of groups) {
    if (doc.catalog.has(PDFName.of('AcroForm')) && doc.getForm().getFields().length) {
      throw Error(
        'This PDF contains form fields. Page assembly would break them, so the file was left unchanged.'
      );
    }
    const sourceMargins = readMargins(doc);
    const unique = [...new Set(indices)];
    const copies = await out.copyPages(doc, unique);
    const byIndex = new Map(unique.map((index, i) => [index, copies[i]]));
    for (const index of indices) {
      const page = byIndex.get(index) ?? (await out.copyPages(doc, [index]))[0];
      byIndex.delete(index);
      const pageIndex = out.getPageCount();
      out.addPage(page);
      if (page.node.has(PDFName.of('EFSheetID')))
        page.node.set(PDFName.of('EFSheetID'), PDFString.of(crypto.randomUUID()));
      const annots = page.node.Annots();
      for (let i = 0; annots && i < annots.size(); i++) {
        const entry = annots.lookup(i);
        if (!(entry instanceof PDFDict)) continue;
        entry.set(PDFName.of('P'), page.ref);
        const nm = entry.lookup(PDFName.of('NM'));
        if (nm && 'decodeText' in nm && typeof nm.decodeText === 'function') {
          const id = nm.decodeText();
          if (ids.has(id))
            entry.set(
              PDFName.of('NM'),
              PDFHexString.fromText((id.startsWith('ef-') ? 'ef-' : '') + crypto.randomUUID())
            );
          ids.add(id);
        }
      }
      for (const a of sourceMargins) {
        if (a.pageIndex === index) margins.push({ ...a, pageIndex, id: crypto.randomUUID() });
      }
    }
  }
  if (margins.length) {
    const stream = out.context.flateStream(
      new TextEncoder().encode(JSON.stringify({ version: 1, annotations: margins }))
    );
    out.catalog.set(PDFName.of('EFMarginData'), out.context.register(stream));
  }
  recordSheets(out);
  return out.save({ useObjectStreams: false });
}

export async function imagesToPdf(images: PreparedImage[]) {
  if (!images.length) throw Error('Choose one or more images.');
  const doc = await PDFDocument.create();
  for (const image of images) {
    const bytes = base64ToBytes(image.dataBase64);
    const img = image.mimeType === 'image/png' ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const { width, height } = img.scale(Math.min(0.75, 14400 / Math.max(img.width, img.height)));
    doc.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
  }
  return doc.save({ useObjectStreams: false });
}

export async function runPdfTool(
  op: Operation,
  inputs: ToolInput[],
  options: ToolOptions
): Promise<ToolInput[]> {
  if (!inputs.length) throw Error('Choose a PDF first.');
  const base = inputs[0].name.replace(/\.pdf$/i, '');
  const output = (suffix: string, bytes: Uint8Array) => ({ name: base + '-' + suffix + '.pdf', bytes });
  const docs = await Promise.all(
    inputs.map((input) => PDFDocument.load(input.bytes, { updateMetadata: false }))
  );
  const doc = docs[0],
    count = doc.getPageCount();
  if (op === 'merge') {
    if (docs.length < 2) throw Error('Select at least two PDFs to merge.');
    return [
      output('merged', await assemble(docs.map((d) => ({ doc: d, indices: d.getPageIndices() })))),
    ];
  }
  if (op === 'compress') {
    const bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: false });
    if (bytes.length >= inputs[0].bytes.length)
      throw Error('This file is already compact. Lossless compression did not make it smaller.');
    return [output('compressed', bytes)];
  }
  if (op === 'watermark' || op === 'numbers') {
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const selected = options.pages.trim() ? parsePages(options.pages, count) : doc.getPageIndices();
    const watermark = op === 'watermark';
    if (watermark && !options.text.trim()) throw Error('Enter the watermark text.');
    if (!watermark && (!Number.isSafeInteger(options.start) || options.start < 0))
      throw Error('Choose a valid starting number.');
    for (const [n, i] of selected.entries()) {
      const page = doc.getPage(i);
      const { width, height, x, y } = page.getCropBox();
      const value = watermark ? options.text.trim() : String(options.start + n);
      const size = watermark
        ? Math.min(72, (Math.min(width, height) * 0.78) / font.widthOfTextAtSize(value, 1))
        : 12;
      const length = font.widthOfTextAtSize(value, size);
      // Numbered and watermarked sheets now contain ordinary PDF content.
      page.node.delete(PDFName.of('EFSheetID'));
      page.node.delete(PDFName.of('EFSheetPaper'));
      page.drawText(value, {
        font,
        size,
        x: x + width / 2 - length * (watermark ? 0.433 : 0.5),
        y: y + (watermark ? height / 2 - length * 0.25 : 22),
        color: rgb(0.18, 0.21, 0.26),
        opacity: watermark ? options.strength / 100 : 1,
        rotate: degrees(watermark ? 30 : 0),
      });
    }
    recordSheets(doc);
    return [output(op, await doc.save({ useObjectStreams: false }))];
  }
  const plan = pagePlan(op, options.pages, count);
  const outputs: ToolInput[] = [];
  for (const [i, indices] of plan.entries()) {
    outputs.push(output(op === 'split' ? 'part-' + (i + 1) : op, await assemble([{ doc, indices }])));
  }
  return outputs;
}
