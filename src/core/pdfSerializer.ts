import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFFont,
  pdfDocEncodingDecode,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFStream,
  PDFRawStream,
  PDFRef,
  PDFString,
  StandardFonts,
} from 'pdf-lib';
import type {
  Annotation,
  HighlightAnnotation,
  ImageAnnotation,
  InkAnnotation,
  NoteAnnotation,
  PdfPoint,
  PdfQuad,
  PdfRect,
  ShapeAnnotation,
  ShapeKind,
  TextAnnotation,
  TextFontFamily,
  TextStyleConfig,
} from '../types/annotations';
import { resolveMarginTextColor } from './preferences';
import { arrowWings } from './shapeGeometry';
import { SIDE_MARGIN_PT, isLine, FONT_LABELS, isFontFamily, isFontSize, MIN_FONT_SIZE, MAX_FONT_SIZE } from '../types/annotations';
import { readTextRuns, textRuns } from './textRuns';
import { boardBounds, translate } from './board';
import { drawPaper, resizeBoard, recordSheets, setSheetPaper } from './pdfPaper';
import type { PaperChanges } from './paper';
import { normalizeFontNames } from './pdfFontNames';
import { isMarginAnnotation } from './annotationData';
import { base64ToBytes, bytesToBase64 } from './base64';

export { isMarginAnnotation } from './annotationData';

export const APP_ANNOT_PREFIX = 'ef-';
export const EF_MARGIN_CATALOG_KEY = 'EFMarginData';

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function fmtNum(n: number): number {
  return Number(n.toFixed(3));
}

function formatPdfDate(date = new Date()): string {
  const pad = (v: number) => String(v).padStart(2, '0');
  return (
    `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

export function hexToPdfRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return [1, 0.9, 0.4];
  }
  const r = Number.parseInt(normalized.slice(0, 2), 16) / 255;
  const g = Number.parseInt(normalized.slice(2, 4), 16) / 255;
  const b = Number.parseInt(normalized.slice(4, 6), 16) / 255;
  return [fmtNum(r), fmtNum(g), fmtNum(b)];
}

export function pdfRgbToHex(rgb: number[]): string {
  if (rgb.length === 0) return '#FFE666';
  const [r, g, b] =
    rgb.length >= 3
      ? [rgb[0], rgb[1], rgb[2]]
      : [rgb[0], rgb[0], rgb[0]];
  const toByte = (v: number) =>
    Math.round(clamp01(v) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function readTextValue(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof PDFString || val instanceof PDFHexString) {
    // pdf-lib spreads the entire decoded string onto the JS call stack.
    if (val.asString().length < 16384) return val.decodeText();
    const bytes = val.asBytes();
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    const parts: string[] = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      parts.push(pdfDocEncodingDecode(bytes.subarray(i, i + 8192)));
    }
    return parts.join('');
  }
  if (val instanceof PDFName) {
    return val.decodeText();
  }
  return undefined;
}

function readNumberArray(pdfDoc: PDFDocument, val: unknown): number[] | undefined {
  if (!val) return undefined;
  const resolved = val instanceof PDFRef ? pdfDoc.context.lookup(val) : val;
  if (!(resolved instanceof PDFArray)) return undefined;
  const out: number[] = [];
  for (let i = 0; i < resolved.size(); i++) {
    const item = pdfDoc.context.lookup(resolved.get(i));
    if (item instanceof PDFNumber) {
      out.push(item.asNumber());
    }
  }
  return out;
}

function readNestedNumberArrays(pdfDoc: PDFDocument, val: unknown): number[][] | undefined {
  if (!val) return undefined;
  const resolved = val instanceof PDFRef ? pdfDoc.context.lookup(val) : val;
  if (!(resolved instanceof PDFArray)) return undefined;
  const out: number[][] = [];
  for (let i = 0; i < resolved.size(); i++) {
    const inner = readNumberArray(pdfDoc, resolved.get(i));
    if (inner && inner.length >= 2) {
      out.push(inner);
    }
  }
  return out;
}

function rectToQuad(rect: number[]): PdfQuad | null {
  if (rect.length < 4) return null;
  const minX = Math.min(rect[0], rect[2]);
  const maxX = Math.max(rect[0], rect[2]);
  const minY = Math.min(rect[1], rect[3]);
  const maxY = Math.max(rect[1], rect[3]);
  return [minX, maxY, maxX, maxY, minX, minY, maxX, minY];
}

function computeHighlightRect(quads: PdfQuad[]): PdfRect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const q of quads) {
    for (let i = 0; i < 8; i += 2) {
      if (q[i] < minX) minX = q[i];
      if (q[i] > maxX) maxX = q[i];
      if (q[i + 1] < minY) minY = q[i + 1];
      if (q[i + 1] > maxY) maxY = q[i + 1];
    }
  }

  if (!Number.isFinite(minX)) return [0, 0, 0, 0];
  return [fmtNum(minX), fmtNum(minY), fmtNum(maxX), fmtNum(maxY)];
}

function computeInkRect(strokes: PdfPoint[][], strokeWidth: number): PdfRect {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const stroke of strokes) {
    for (const pt of stroke) {
      if (pt.x < minX) minX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y > maxY) maxY = pt.y;
    }
  }

  if (!Number.isFinite(minX)) return [0, 0, 0, 0];
  const pad = Math.max(2, strokeWidth + 2);
  return [fmtNum(minX - pad), fmtNum(minY - pad), fmtNum(maxX + pad), fmtNum(maxY + pad)];
}

const editableSubtypes = new Set(['Highlight', 'Ink', 'FreeText', 'Square', 'Circle', 'Line', 'Text']);

function isEditableEntry(doc: PDFDocument, entry: PDFDict, subtype?: string, nm?: string): boolean {
  return editableSubtypes.has(subtype ?? '') || (
    subtype === 'Stamp' && !!nm?.startsWith(APP_ANNOT_PREFIX) &&
    doc.context.lookup(entry.get(PDFName.of('EFImageData'))) instanceof PDFRawStream
  );
}

// pdf-lib writes every registered object, even detached annotation appearances and images.
// Only reclaim objects reached from replaced entries, stopping at any shared live object.
function releaseReplacedObjects(doc: PDFDocument, replaced: PDFObject[]): void {
  if (!replaced.length) return;
  const seen = new Set<PDFObject>();
  function walk(stack: PDFObject[], remove: boolean) {
    while (stack.length) {
      const item = stack.pop()!;
      if (seen.has(item)) continue;
      seen.add(item);
      if (item instanceof PDFRef) {
        const resolved = doc.context.lookup(item);
        if (resolved) stack.push(resolved);
        if (remove) doc.context.delete(item);
      } else if (item instanceof PDFStream) {
        stack.push(item.dict);
      } else if (item instanceof PDFDict) {
        for (const value of item.values()) stack.push(value);
      } else if (item instanceof PDFArray) {
        for (let i = 0; i < item.size(); i++) stack.push(item.get(i));
      }
    }
  }
  walk(Object.values(doc.context.trailerInfo).filter((v): v is PDFObject => !!v), false);
  walk(replaced, true);
}

// Private margin JSON comes from the file. Validate nested geometry and content
// before passing it to React, ink generation or the image decoder.
function validMarginItem(item: Annotation, pages: number): boolean {
  if (!item || typeof item.id !== 'string' || !item.id || !Number.isInteger(item.pageIndex) ||
      item.pageIndex < 0 || item.pageIndex >= pages) return false;
  const color = (value: unknown) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
  const point = (p: PdfPoint) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
  switch (item.type) {
    case 'highlight':
      return color(item.color) && Number.isFinite(item.opacity) && Array.isArray(item.quads) &&
        item.quads.length > 0 && item.quads.every(q => Array.isArray(q) && q.length === 8 && q.every(Number.isFinite)) &&
        (item.comment === undefined || typeof item.comment === 'string') &&
        (item.text === undefined || typeof item.text === 'string');
    case 'text':
      return (item.markdown === undefined || typeof item.markdown === 'string') && point(item) && color(item.color) && typeof item.text === 'string' &&
        Number.isFinite(item.width) && isFontSize(item.fontSize) && isFontFamily(item.fontFamily) &&
        [item.bold, item.italic, item.underline].every(v => typeof v === 'boolean');
    case 'note':
      return point(item) && color(item.color) && typeof item.text === 'string';
    case 'shape':
      return ['line', 'arrow', 'rect', 'circle'].includes(item.shapeKind) && color(item.color) &&
        (!item.fillColor || item.fillColor === 'transparent' || color(item.fillColor)) &&
        [item.x1, item.x2, item.y1, item.y2, item.strokeWidth, item.opacity].every(Number.isFinite);
    case 'image':
      return point(item) && ['image/png', 'image/jpeg'].includes(item.mimeType) &&
        typeof item.dataBase64 === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(item.dataBase64) &&
        [item.width, item.height, item.aspectRatio, item.opacity].every(Number.isFinite);
    case 'ink':
      return color(item.color) && Number.isFinite(item.strokeWidth) && Number.isFinite(item.opacity) &&
        Array.isArray(item.strokes) && item.strokes.every(stroke =>
          Array.isArray(stroke) && stroke.length > 0 && stroke.every(p =>
            point(p) && (p.pressure === undefined || Number.isFinite(p.pressure))));
    default:
      return false;
  }
}

function parseAnnotationsFromLoadedDoc(pdfDoc: PDFDocument): {
  annotations: Annotation[];
  managedIndicesByPage: Map<number, Set<number>>;
} {
  const annotations: Annotation[] = [];
  const managedIndicesByPage = new Map<number, Set<number>>();
  const pages = pdfDoc.getPages();

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const annotsArr = annotsRaw ? pdfDoc.context.lookup(annotsRaw) : undefined;
    if (!(annotsArr instanceof PDFArray)) continue;

    for (let annotIndex = 0; annotIndex < annotsArr.size(); annotIndex++) {
      const entry = pdfDoc.context.lookup(annotsArr.get(annotIndex));
      if (!(entry instanceof PDFDict)) continue;

      const subtype = readTextValue(entry.get(PDFName.of('Subtype')));
      const nm = readTextValue(entry.get(PDFName.of('NM')));
      const createdByApp = Boolean(nm && nm.startsWith(APP_ANNOT_PREFIX));
      if (!isEditableEntry(pdfDoc, entry, subtype, nm)) continue;

      const stableId = createdByApp && nm ? nm.slice(APP_ANNOT_PREFIX.length) : `${pageIndex}-${annotIndex}-${nm ?? 'ext'}`;
      const original = annotsArr.get(annotIndex);
      const sourceKey = nm ?? (original instanceof PDFRef
        ? `ref:${original.tag}`
        : `idx:${pageIndex}:${annotIndex}`);

      const colorArr = readNumberArray(pdfDoc, entry.get(PDFName.of('C')));
      const color = colorArr
        ? pdfRgbToHex(colorArr)
        : subtype === 'Highlight'
          ? '#FFE666'
          : subtype === 'Text'
            ? '#FFF176'
            : subtype === 'FreeText'
              ? '#1A1A1A'
              : '#0078D4';
      const caRaw = pdfDoc.context.lookup(entry.get(PDFName.of('CA')));
      const opacity =
        caRaw instanceof PDFNumber
          ? clamp01(caRaw.asNumber())
          : subtype === 'Highlight'
            ? 0.42
            : 1.0;

      if (subtype === 'Highlight') {
        const qp = readNumberArray(pdfDoc, entry.get(PDFName.of('QuadPoints')));
        const quads: PdfQuad[] = [];
        if (qp && qp.length >= 8) {
          for (let i = 0; i + 7 < qp.length; i += 8) {
            quads.push([
              qp[i],
              qp[i + 1],
              qp[i + 2],
              qp[i + 3],
              qp[i + 4],
              qp[i + 5],
              qp[i + 6],
              qp[i + 7],
            ]);
          }
        } else {
          const rect = readNumberArray(pdfDoc, entry.get(PDFName.of('Rect')));
          const fallback = rect ? rectToQuad(rect) : null;
          if (fallback) quads.push(fallback);
        }

        if (quads.length === 0) continue;
        const contents = readTextValue(entry.get(PDFName.of('Contents')));

        const hl: HighlightAnnotation = {
          id: stableId,
          type: 'highlight',
          pageIndex,
          quads,
          color,
          opacity,
          text: readTextValue(entry.get(PDFName.of('EFQuote'))) ?? contents,
          comment: entry.has(PDFName.of('EFQuote')) || !createdByApp ? contents : undefined,
          createdByApp,
          pdfName: nm,
          sourceKey,
        };
        annotations.push(hl);
      } else if (subtype === 'FreeText') {
        const rect = readNumberArray(pdfDoc, entry.get(PDFName.of('Rect')));
        const contents = readTextValue(entry.get(PDFName.of('Contents'))) ?? '';
        if (!rect || rect.length < 4) continue;

        const minX = Math.min(rect[0], rect[2]);
        const maxX = Math.max(rect[0], rect[2]);
        const maxY = Math.max(rect[1], rect[3]);
        const ds = readTextValue(entry.get(PDFName.of('DS'))) ?? '';
        const da = readTextValue(entry.get(PDFName.of('DA'))) ?? '';

        let fontFamily: TextFontFamily = 'sans';
        const familyId = readTextValue(entry.get(PDFName.of('EFFontFamily')));
        if (createdByApp && isFontFamily(familyId)) fontFamily = familyId;
        else if (/times/i.test(ds) || /times/i.test(da)) fontFamily = 'serif';
        else if (/courier/i.test(ds) || /courier/i.test(da)) fontFamily = 'mono';

        let fontSize = 14;
        const dsSizeMatch = ds.match(/font-size:\s*(\d+(?:\.\d+)?)pt/i);
        const daSizeMatch = da.match(/(\d+(?:\.\d+)?)\s+Tf/);
        if (dsSizeMatch) fontSize = Number.parseFloat(dsSizeMatch[1]);
        else if (daSizeMatch) fontSize = Number.parseFloat(daSizeMatch[1]);

        let textColor = color;
        const dsHexMatch = ds.match(/color:\s*(#[0-9a-fA-F]{3,6})/i);
        const daRgbMatch = da.match(/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/);
        if (dsHexMatch) {
          textColor = dsHexMatch[1].toUpperCase();
        } else if (daRgbMatch) {
          textColor = pdfRgbToHex([
            Number.parseFloat(daRgbMatch[1]),
            Number.parseFloat(daRgbMatch[2]),
            Number.parseFloat(daRgbMatch[3]),
          ]);
        }

        const bold = /font-weight:\s*(bold|[6-9]00)/i.test(ds) || /Bold/i.test(da);
        const italic = /font-style:\s*italic/i.test(ds) || /(Oblique|Italic)/i.test(da);
        const underline = /text-decoration:\s*[^;]*underline/i.test(ds);

        const textAnnot: TextAnnotation = {
          id: stableId,
          type: 'text',
          markdown: readTextValue(entry.get(PDFName.of('EFMarkdown'))),
          pageIndex,
          x: minX,
          y: maxY,
          width: Math.max(60, maxX - minX),
          text: contents,
          fontFamily,
          fontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, fontSize)),
          color: textColor,
          bold,
          italic,
          underline,
          createdByApp,
          pdfName: nm,
          sourceKey,
        };
        const formatting = pdfDoc.context.lookup(entry.get(PDFName.of('EFTextRuns')));
        if (createdByApp && formatting instanceof PDFRawStream) {
          try {
            const bytes = decodePDFRawStream(formatting).decode();
            textAnnot.runs = readTextRuns(contents, JSON.parse(new TextDecoder().decode(bytes)));
          } catch {
            // Fall back to the standard /DS and /Contents on malformed private data.
          }
        }
        annotations.push(textAnnot);
      } else if (subtype === 'Square' || subtype === 'Circle' || subtype === 'Line') {
        const rect = readNumberArray(pdfDoc, entry.get(PDFName.of('Rect')));
        const lineArr =
          subtype === 'Line' ? readNumberArray(pdfDoc, entry.get(PDFName.of('L'))) : undefined;
        if (!rect || rect.length < 4) continue;

        const endings = pdfDoc.context.lookup(entry.get(PDFName.of('LE')));
        const arrow = endings instanceof PDFArray && ['OpenArrow','ClosedArrow'].includes(readTextValue(endings.get(1)) ?? '');
        const shapeKind: ShapeKind =
          subtype === 'Square' ? 'rect' : subtype === 'Circle' ? 'circle' : arrow ? 'arrow' : 'line';

        let strokeWidth = 2.5;
        const bsObj = pdfDoc.context.lookup(entry.get(PDFName.of('BS')));
        if (bsObj instanceof PDFDict) {
          const wObj = pdfDoc.context.lookup(bsObj.get(PDFName.of('W')));
          if (wObj instanceof PDFNumber && wObj.asNumber() >= 0) {
            // W 0 = intentional "no border" shape
            strokeWidth = wObj.asNumber();
          }
        }

        const icArr = readNumberArray(pdfDoc, entry.get(PDFName.of('IC')));
        const fillColor = icArr && icArr.length >= 3 ? pdfRgbToHex(icArr) : 'transparent';

        const x1 = lineArr && lineArr.length >= 4 ? lineArr[0] : Math.min(rect[0], rect[2]);
        const y1 = lineArr && lineArr.length >= 4 ? lineArr[1] : Math.max(rect[1], rect[3]);
        const x2 = lineArr && lineArr.length >= 4 ? lineArr[2] : Math.max(rect[0], rect[2]);
        const y2 = lineArr && lineArr.length >= 4 ? lineArr[3] : Math.min(rect[1], rect[3]);

        const shapeAnnot: ShapeAnnotation = {
          id: stableId,
          type: 'shape',
          shapeKind,
          pageIndex,
          x1,
          y1,
          x2,
          y2,
          color,
          fillColor,
          strokeWidth,
          opacity,
          createdByApp,
          pdfName: nm,
          sourceKey,
        };
        annotations.push(shapeAnnot);
      } else if (subtype === 'Text') {
        const rect = readNumberArray(pdfDoc, entry.get(PDFName.of('Rect')));
        if (!rect || rect.length < 4) continue;
        const contents = readTextValue(entry.get(PDFName.of('Contents'))) ?? '';
        const noteAnnot: NoteAnnotation = {
          id: stableId,
          type: 'note',
          pageIndex,
          x: Math.min(rect[0], rect[2]),
          y: Math.max(rect[1], rect[3]),
          color,
          text: contents,
          createdByApp,
          pdfName: nm,
          sourceKey,
        };
        if (createdByApp) {
          const family = readTextValue(entry.get(PDFName.of('EFFontFamily')));
          const size = entry.get(PDFName.of('EFFontSize'));
          if (isFontFamily(family)) noteAnnot.fontFamily = family;
          if (size instanceof PDFNumber && isFontSize(size.asNumber())) noteAnnot.fontSize = size.asNumber();
        }
        annotations.push(noteAnnot);
      } else if (subtype === 'Stamp') {
        const rect = readNumberArray(pdfDoc, entry.get(PDFName.of('Rect')));
        const rawStream = pdfDoc.context.lookup(entry.get(PDFName.of('EFImageData')));
        if (!rect || rect.length < 4 || !(rawStream instanceof PDFRawStream)) continue;

        const minX = Math.min(rect[0], rect[2]);
        const maxX = Math.max(rect[0], rect[2]);
        const minY = Math.min(rect[1], rect[3]);
        const maxY = Math.max(rect[1], rect[3]);
        const width = Math.max(8, maxX - minX);
        const height = Math.max(8, maxY - minY);
        const mimeType =
          readTextValue(entry.get(PDFName.of('EFMime'))) === 'image/jpeg'
            ? 'image/jpeg'
            : 'image/png';

        const imgAnnot: ImageAnnotation = {
          id: stableId,
          type: 'image',
          pageIndex,
          x: minX,
          y: maxY,
          width,
          height,
          mimeType,
          dataBase64: bytesToBase64(rawStream.contents),
          aspectRatio: width / Math.max(1, height),
          opacity,
          createdByApp,
          pdfName: nm,
          sourceKey,
        };
        annotations.push(imgAnnot);
      } else {
        const inkList = readNestedNumberArrays(pdfDoc, entry.get(PDFName.of('InkList')));
        if (!inkList || inkList.length === 0) continue;

        const strokes: PdfPoint[][] = inkList
          .map((flat) => {
            const pts: PdfPoint[] = [];
            for (let i = 0; i + 1 < flat.length; i += 2) {
              pts.push({ x: flat[i], y: flat[i + 1] });
            }
            return pts;
          })
          .filter((s) => s.length > 0);

        if (strokes.length === 0) continue;

        let strokeWidth = 2.5;
        const bsObj = pdfDoc.context.lookup(entry.get(PDFName.of('BS')));
        if (bsObj instanceof PDFDict) {
          const wObj = pdfDoc.context.lookup(bsObj.get(PDFName.of('W')));
          if (wObj instanceof PDFNumber && wObj.asNumber() > 0) {
            strokeWidth = wObj.asNumber();
          }
        }

        const ink: InkAnnotation = {
          id: stableId,
          type: 'ink',
          pageIndex,
          strokes,
          color,
          opacity,
          strokeWidth,
          createdByApp,
          pdfName: nm,
          sourceKey,
        };
        annotations.push(ink);
      }

      let idxSet = managedIndicesByPage.get(pageIndex);
      if (!idxSet) {
        idxSet = new Set<number>();
        managedIndicesByPage.set(pageIndex, idxSet);
      }
      idxSet.add(annotIndex);
    }
  }

  // Hydrate ComfyPDF private gray-margin annotations from Catalog /EFMarginData stream
  const marginRaw = pdfDoc.catalog.get(PDFName.of(EF_MARGIN_CATALOG_KEY));
  if (marginRaw) {
    const lookedUp = pdfDoc.context.lookup(marginRaw);
    if (lookedUp instanceof PDFRawStream) {
      try {
        const decodedBytes = decodePDFRawStream(lookedUp).decode();
        const jsonText = new TextDecoder().decode(decodedBytes);
        const parsed = JSON.parse(jsonText) as {
          version?: number;
          annotations?: Annotation[];
        };
        if (parsed?.version === 1 && Array.isArray(parsed.annotations)) {
          for (const item of parsed.annotations) {
            if (validMarginItem(item, pages.length)) {
              if (item.type === 'note') {
                if (!isFontFamily(item.fontFamily)) delete item.fontFamily;
                if (!isFontSize(item.fontSize)) delete item.fontSize;
              }
              if (item.type === 'text') item.runs = readTextRuns(item.text, item.runs);
              annotations.push({ ...item, createdByApp: true });
            }
          }
        }
      } catch {
        // Ignore malformed private margin stream rather than failing PDF load
      }
    }
  }

  return { annotations, managedIndicesByPage };
}

/**
 * Hydrates all /Highlight and /Ink annotations from a PDF into the editor's canonical model.
 */
export async function readAnnotationsFromPdf(pdfBytes: Uint8Array): Promise<Annotation[]> {
  const pdfDoc = await PDFDocument.load(pdfBytes, {
    updateMetadata: false,
  });
  return parseAnnotationsFromLoadedDoc(pdfDoc).annotations;
}

/**
 * Hydrates existing /Highlight and /Ink annotations AND produces `displayPdfBytes`
 * with only those hydrated /Highlight and /Ink entries stripped so pdf.js does not
 * double-render them underneath our interactive SVG layers (while preserving /Link, /Widget, etc.).
 */
export async function extractAnnotationsAndDisplayPdf(pdfBytes: Uint8Array): Promise<{
  annotations: Annotation[];
  displayPdfBytes: Uint8Array;
}> {
  const pdfDoc = await PDFDocument.load(pdfBytes, {
    updateMetadata: false,
  });
  const fontsChanged = normalizeFontNames(pdfDoc);
  const { annotations, managedIndicesByPage } = parseAnnotationsFromLoadedDoc(pdfDoc);

  if (annotations.length === 0 || managedIndicesByPage.size === 0) {
    const displayPdfBytes = fontsChanged ? await pdfDoc.save({ updateFieldAppearances: false }) : pdfBytes;
    return { annotations, displayPdfBytes };
  }

  const pages = pdfDoc.getPages();
  for (const [pageIndex, idxSet] of managedIndicesByPage.entries()) {
    const page = pages[pageIndex];
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const annotsArr = annotsRaw ? pdfDoc.context.lookup(annotsRaw) : undefined;
    if (!(annotsArr instanceof PDFArray)) continue;

    const kept = [];
    for (let i = 0; i < annotsArr.size(); i++) {
      if (!idxSet.has(i)) {
        kept.push(annotsArr.get(i));
      }
    }

    if (kept.length === 0) {
      page.node.delete(PDFName.of('Annots'));
    } else {
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj(kept));
    }
  }

  const displayPdfBytes = await pdfDoc.save();
  return { annotations, displayPdfBytes };
}

function createHighlightAppearanceRef(
  pdfDoc: PDFDocument,
  rect: PdfRect,
  quads: PdfQuad[],
  rgb: [number, number, number],
  opacity: number
): PDFRef {
  const cmds: string[] = ['q', '/GS0 gs', `${rgb[0]} ${rgb[1]} ${rgb[2]} rg`];

  for (const q of quads) {
    const xs = [q[0], q[2], q[4], q[6]];
    const ys = [q[1], q[3], q[5], q[7]];
    const qx = fmtNum(Math.min(...xs));
    const qy = fmtNum(Math.min(...ys));
    const qw = fmtNum(Math.max(0.5, Math.max(...xs) - qx));
    const qh = fmtNum(Math.max(0.5, Math.max(...ys) - qy));
    cmds.push(`${qx} ${qy} ${qw} ${qh} re f`);
  }
  cmds.push('Q');

  const apStream = pdfDoc.context.flateStream(cmds.join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: rect,
    Resources: {
      ExtGState: {
        GS0: {
          Type: 'ExtGState',
          BM: 'Multiply',
          ca: fmtNum(opacity),
          CA: fmtNum(opacity),
        },
      },
    },
  });

  return pdfDoc.context.register(apStream);
}

function createInkAppearanceRef(
  pdfDoc: PDFDocument,
  rect: PdfRect,
  strokes: PdfPoint[][],
  rgb: [number, number, number],
  opacity: number,
  strokeWidth: number
): PDFRef {
  const cmds: string[] = [
    'q',
    '/GS0 gs',
    '1 J',
    '1 j',
    `${fmtNum(strokeWidth)} w`,
    `${rgb[0]} ${rgb[1]} ${rgb[2]} RG`,
    `${rgb[0]} ${rgb[1]} ${rgb[2]} rg`,
  ];

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    if (stroke.length === 1) {
      const x = fmtNum(stroke[0].x);
      const y = fmtNum(stroke[0].y);
      const r = fmtNum(Math.max(0.5, strokeWidth / 2));
      cmds.push(`${x - r} ${y - r} ${r * 2} ${r * 2} re f`);
      continue;
    }

    cmds.push(`${fmtNum(stroke[0].x)} ${fmtNum(stroke[0].y)} m`);
    for (let i = 1; i < stroke.length; i++) {
      cmds.push(`${fmtNum(stroke[i].x)} ${fmtNum(stroke[i].y)} l`);
    }
    cmds.push('S');
  }
  cmds.push('Q');

  const apStream = pdfDoc.context.flateStream(cmds.join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: rect,
    Resources: {
      ExtGState: {
        GS0: {
          Type: 'ExtGState',
          ca: fmtNum(opacity),
          CA: fmtNum(opacity),
        },
      },
    },
  });

  return pdfDoc.context.register(apStream);
}

function pickStandardFont(
  family: TextFontFamily,
  bold: boolean,
  italic: boolean
): StandardFonts {
  if (family === 'serif') {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (family === 'mono') {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

// The CSS and the serializer use the same offline files. Vite resolves their
// URLs relative to the worker or fallback bundle, including on GitHub Pages.
const fontFiles = import.meta.glob<string>('../fonts/*.ttf', {
  eager: true, query: '?url', import: 'default',
});

function makeFontLoader(pdfDoc: PDFDocument) {
  const cache = new Map<string, PDFFont>();
  return async ({ fontFamily, bold, italic }: TextStyleConfig) => {
    const standard = fontFamily === 'sans' || fontFamily === 'serif' || fontFamily === 'mono'
      ? pickStandardFont(fontFamily, bold, italic) : null;
    const slant = italic && fontFamily !== 'caveat' ? 'italic' : 'normal';
    const key = standard ?? `../fonts/${fontFamily}-${bold ? 700 : 400}-${slant}.ttf`;
    const cached = cache.get(key);
    if (cached) return cached;

    let font: PDFFont;
    if (standard) {
      font = await pdfDoc.embedFont(standard);
    } else {
      const url = fontFiles[key];
      if (!url) throw new Error(`Missing font file for ${fontFamily}`);
      const [fontkit, response] = await Promise.all([import('@pdf-lib/fontkit'), fetch(url)]);
      if (!response.ok) throw new Error(`Could not load ${FONT_LABELS[fontFamily]} for saving`);
      pdfDoc.registerFontkit(fontkit.default);
      font = await pdfDoc.embedFont(await response.arrayBuffer(), { subset: true });
    }
    cache.set(key, font);
    return font;
  };
}

async function createTextAppearanceRef(
  pdfDoc: PDFDocument,
  annot: TextAnnotation,
  getFont: ReturnType<typeof makeFontLoader>
): Promise<{ rect: PdfRect; apRef: PDFRef }> {
  const minX = fmtNum(annot.x);
  const maxY = fmtNum(annot.y);
  const boxWidth = Math.max(60, annot.width);
  const maxWidth = boxWidth - 8;
  const cmds = ['q'];
  const fonts: Record<string, PDFRef> = {};
  const faces = new Map<PDFFont, { name: string; supported: Set<number> }>();
  let top = maxY - 3;

  // Only lay out visible lines. /Contents and /EFTextRuns keep all overflow
  // editable, even for a paste much longer than the page.
  type Glyph = { char: string; width: number; style: TextStyleConfig; font: PDFFont; name: string };
  let line: Glyph[] = [];
  let width = 0;
  let lastBreak = 0;
  function flush(count = line.length) {
    const visible = line.splice(0, count);
    let size = annot.fontSize;
    for (const glyph of visible) size = Math.max(size, glyph.style.fontSize);
    const baseline = top - size;
    top -= size * 1.32;
    if (baseline < 0) return;

    let x = minX + 4;
    for (let i = 0; i < visible.length;) {
      const { font, style, name } = visible[i];
      const { fontSize } = style;
      const color = hexToPdfRgb(style.color).join(' ');
      const start = x;
      let text = '';
      while (i < visible.length && visible[i].style === style) {
        const glyph = visible[i++];
        text += glyph.char;
        x += glyph.width;
      }
      const encoded = font.encodeText(text).toString();
      // Caveat has no italic file. Match the editor's synthetic italic.
      const shear = style.fontFamily === 'caveat' && style.italic ? 0.21 : 0;
      cmds.push(`BT /${name} ${fmtNum(fontSize)} Tf ${color} rg 1 0 ${shear} 1 ${fmtNum(start)} ${fmtNum(baseline)} Tm ${encoded} Tj ET`);
      if (style.underline) {
        const y = fmtNum(baseline - Math.max(1.2, fontSize * 0.12));
        const stroke = fmtNum(Math.max(0.7, fontSize * 0.06));
        cmds.push(`${color} RG ${stroke} w ${fmtNum(start)} ${y} m ${fmtNum(x)} ${y} l S`);
      }
    }
    width = line.reduce((sum, glyph) => sum + glyph.width, 0);
    lastBreak = 0;
  }

  let start = 0;
  for (const { end, style } of textRuns(annot)) {
    if (top <= 0) break;
    const font = await getFont(style);
    let face = faces.get(font);
    if (!face) {
      face = { name: `F${faces.size + 1}`, supported: new Set(font.getCharacterSet()) };
      faces.set(font, face);
      fonts[face.name] = font.ref;
    }
    const { name, supported } = face;
    const widths = new Map<string, number>();
    for (let i = start; i < end && top > 0; i++) {
      const raw = annot.text[i];
      if (raw === '\r' || raw === '\n') {
        if (raw !== '\n' || annot.text[i - 1] !== '\r') flush();
        continue;
      }
      const cp = annot.text.codePointAt(i)!;
      if (cp > 0xffff) i++;
      const char = raw === '\t' ? '    ' : supported.has(cp) ? raw : '?';
      const w = widths.get(char) ?? font.widthOfTextAtSize(char, style.fontSize);
      widths.set(char, w);
      if (width + w > maxWidth && line.length) {
        flush(lastBreak || line.length);
        if (width + w > maxWidth && line.length) flush();
      }
      line.push({ char, width: w, style, font, name });
      width += w;
      if (raw === ' ' || raw === '\t') lastBreak = line.length;
    }
    start = end;
  }
  if (top > 0) flush();
  cmds.push('Q');

  const rect: PdfRect = [minX, fmtNum(Math.max(0, top - 3)), fmtNum(minX + boxWidth), maxY];
  const apStream = pdfDoc.context.flateStream(cmds.join('\n'), {
    Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: rect,
    Resources: { Font: fonts },
  });
  return { rect, apRef: pdfDoc.context.register(apStream) };
}

function createShapeAppearanceRef(
  pdfDoc: PDFDocument,
  shape: ShapeAnnotation,
  rect: PdfRect,
  strokeRgb: [number, number, number]
): PDFRef {
  const hasFill = Boolean(shape.fillColor && shape.fillColor !== 'transparent');
  const fillRgb = hasFill && shape.fillColor ? hexToPdfRgb(shape.fillColor) : null;
  const hasStroke = shape.strokeWidth > 0 || isLine(shape.shapeKind);
  const strokeW = shape.strokeWidth > 0 ? shape.strokeWidth : 1;
  const cmds: string[] = [
    'q',
    '/GS0 gs',
    '1 J',
    '1 j',
    `${fmtNum(strokeW)} w`,
    `${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG`,
  ];
  if (fillRgb) {
    cmds.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
  }
  // Paint operator: stroke+fill (B), fill only for no-border (f), stroke only (S)
  const paintOp = fillRgb ? (hasStroke ? 'B' : 'f') : 'S';

  if (isLine(shape.shapeKind)) {
    cmds.push(
      `${fmtNum(shape.x1)} ${fmtNum(shape.y1)} m ${fmtNum(shape.x2)} ${fmtNum(shape.y2)} l S`
    );
    if (shape.shapeKind === 'arrow') {
      for (const wing of arrowWings(shape, strokeW)) {
        cmds.push(`${fmtNum(wing.x)} ${fmtNum(wing.y)} m ${fmtNum(shape.x2)} ${fmtNum(shape.y2)} l S`);
      }
    }
  } else if (!hasStroke && !fillRgb) {
    // Nothing visible to paint (no border and no fill)
  } else {
    const minX = fmtNum(Math.min(shape.x1, shape.x2));
    const maxX = fmtNum(Math.max(shape.x1, shape.x2));
    const minY = fmtNum(Math.min(shape.y1, shape.y2));
    const maxY = fmtNum(Math.max(shape.y1, shape.y2));
    const w = fmtNum(Math.max(1, maxX - minX));
    const h = fmtNum(Math.max(1, maxY - minY));

    if (shape.shapeKind === 'rect') {
      cmds.push(`${minX} ${minY} ${w} ${h} re ${paintOp}`);
    } else {
      const k = 0.55228475;
      const rx = w / 2;
      const ry = h / 2;
      const cx = minX + rx;
      const cy = minY + ry;
      cmds.push(`${fmtNum(cx + rx)} ${fmtNum(cy)} m`);
      cmds.push(
        `${fmtNum(cx + rx)} ${fmtNum(cy + ry * k)} ${fmtNum(cx + rx * k)} ${fmtNum(cy + ry)} ${fmtNum(cx)} ${fmtNum(cy + ry)} c`
      );
      cmds.push(
        `${fmtNum(cx - rx * k)} ${fmtNum(cy + ry)} ${fmtNum(cx - rx)} ${fmtNum(cy + ry * k)} ${fmtNum(cx - rx)} ${fmtNum(cy)} c`
      );
      cmds.push(
        `${fmtNum(cx - rx)} ${fmtNum(cy - ry * k)} ${fmtNum(cx - rx * k)} ${fmtNum(cy - ry)} ${fmtNum(cx)} ${fmtNum(cy - ry)} c`
      );
      cmds.push(
        `${fmtNum(cx + rx * k)} ${fmtNum(cy - ry)} ${fmtNum(cx + rx)} ${fmtNum(cy - ry * k)} ${fmtNum(cx + rx)} ${fmtNum(cy)} c`
      );
      cmds.push(paintOp);
    }
  }
  cmds.push('Q');

  const apStream = pdfDoc.context.flateStream(cmds.join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: rect,
    Resources: {
      ExtGState: {
        GS0: {
          Type: 'ExtGState',
          ca: fmtNum(hasFill ? Math.min(0.28, shape.opacity) : shape.opacity),
          CA: fmtNum(shape.opacity),
        },
      },
    },
  });

  return pdfDoc.context.register(apStream);
}

function createNoteAppearanceRef(
  pdfDoc: PDFDocument,
  rect: PdfRect,
  rgb: [number, number, number]
): PDFRef {
  const [x1, y1, x2, y2] = rect;
  const w = fmtNum(x2 - x1);
  const h = fmtNum(y2 - y1);
  const cmds = [
    'q',
    `${rgb[0]} ${rgb[1]} ${rgb[2]} rg`,
    '0.22 0.24 0.28 RG',
    '1 w',
    `${fmtNum(x1 + 1)} ${fmtNum(y1 + 1)} ${fmtNum(w - 2)} ${fmtNum(h - 2)} re B`,
    `${fmtNum(x1 + 4)} ${fmtNum(y2 - 6)} m ${fmtNum(x2 - 4)} ${fmtNum(y2 - 6)} l S`,
    `${fmtNum(x1 + 4)} ${fmtNum(y2 - 10)} m ${fmtNum(x2 - 4)} ${fmtNum(y2 - 10)} l S`,
    `${fmtNum(x1 + 4)} ${fmtNum(y2 - 14)} m ${fmtNum(x2 - 7)} ${fmtNum(y2 - 14)} l S`,
    'Q',
  ];

  const apStream = pdfDoc.context.flateStream(cmds.join('\n'), {
    Type: 'XObject',
    Subtype: 'Form',
    FormType: 1,
    BBox: rect,
  });

  return pdfDoc.context.register(apStream);
}

/**
 * Idempotently writes ComfyPDF-managed annotations into `pdfBytes` while preserving
 * all unrelated PDF objects (hyperlinks, forms, signatures) and untouched third-party annotations.
 * Any existing `ef-*` annotations or keys listed in `deletedKeys` are stripped before writing.
 */
export async function writeAnnotationsToPdf(
  pdfBytes: Uint8Array,
  annotations: Annotation[],
  deletedKeys: Set<string> = new Set(),
  changes: PaperChanges = {}
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(pdfBytes, {
    updateMetadata: false,
  });

  normalizeFontNames(pdfDoc);
  const replaced: PDFObject[] = [];
  const sourceIndices = new Map<PDFRef, number>();
  if (changes.inserted?.length) {
    const sheetKey = PDFName.of('EFSheetID');
    const existing = new Map<string, typeof pages[number]>();
    pdfDoc.getPages().forEach((page, i) => {
      sourceIndices.set(page.ref, i);
      const id = readTextValue(page.node.get(sheetKey));
      if (id) existing.set(id, page);
    });
    for (const { index, widthPt, heightPt, paper, sheetId, sourceNumber } of changes.inserted) {
      const saved = sheetId && existing.get(sheetId);
      if (sourceNumber != null && !saved)
        throw Error('The generated sheet no longer matches the original PDF.');
      const page = saved || pdfDoc.insertPage(index, [widthPt, heightPt]);
      if (saved && readTextValue(page.node.get(PDFName.of('EFSheetPaper'))) === JSON.stringify(paper)) continue;
      setSheetPaper(pdfDoc, page, sheetId ?? crypto.randomUUID(), paper);
    }
    recordSheets(pdfDoc);
  }
  for(const {index,paper} of changes.backgrounds??[]) drawPaper(pdfDoc,pdfDoc.getPage(index),paper,true);
  if (changes.board) {
    const bounds = boardBounds(annotations, changes.board);
    resizeBoard(pdfDoc, pdfDoc.getPage(0), bounds.width, bounds.height, changes.board, replaced);
    annotations = annotations.map(a => translate(a, -bounds.x, -bounds.y));
  }
  const pages = pdfDoc.getPages();
  if (changes.expandMargins && !changes.board) {
    const offset = SIDE_MARGIN_PT;
    for (const page of pages) {
      const media = page.getMediaBox(),
        crop = page.getCropBox();
      if (
        page.getRotation().angle % 360 ||
        crop.x ||
        crop.y ||
        media.x ||
        media.y ||
        crop.width !== media.width ||
        crop.height !== media.height
      ) {
        throw Error(
          'Expanded margins require uncropped, unrotated pages. Choose original page size to export this document.'
        );
      }
      page.setSize(media.width + 2 * offset, media.height);
      page.translateContent(offset, 0);
      const entries = page.node.Annots();
      for (let i = 0; entries && i < entries.size(); i++) {
        const entry = entries.lookup(i);
        if (!(entry instanceof PDFDict)) continue;
        for (const key of ['Rect', 'L', 'QuadPoints', 'Vertices', 'CL']) {
          const coords = readNumberArray(pdfDoc, entry.get(PDFName.of(key)));
          if (coords)
            entry.set(
              PDFName.of(key),
              pdfDoc.context.obj(coords.map((v, j) => (j % 2 ? v : v + offset)))
            );
        }
        const strokes = readNestedNumberArrays(pdfDoc, entry.get(PDFName.of('InkList')));
        if (strokes)
          entry.set(
            PDFName.of('InkList'),
            pdfDoc.context.obj(strokes.map((s) => s.map((v, j) => (j % 2 ? v : v + offset))))
          );
      }
    }
    // Margin text can adapt to a dark editor background. The exported paper
    // is white, so use the same contrast as the editor's white margins.
    annotations = annotations.map((a) => {
      const page = pages[a.pageIndex];
      if (a.type === 'text' && page && isMarginAnnotation(a, page.getWidth() - 2 * offset)) {
        const runs = a.runs?.map(({ end, style }) => ({
          end,
          style: { ...style, color: resolveMarginTextColor(style.color, 'light') },
        }));
        return translate({ ...a, runs, color: resolveMarginTextColor(a.color, 'light') }, offset, 0);
      }
      return translate(a, offset, 0);
    });
  }
  const oldMargin = pdfDoc.catalog.get(PDFName.of(EF_MARGIN_CATALOG_KEY));
  if (oldMargin) replaced.push(oldMargin);
  const appAnnotationsByPage = new Map<number, Annotation[]>();
  const marginAnnotations: Annotation[] = [];

  for (const annot of annotations) {
    if (!annot.createdByApp) continue;
    const page = pages[annot.pageIndex];
    if (!page) continue;

    if ((annot.type==="text" && annot.gapNote) || (!changes.expandMargins && isMarginAnnotation(annot, page.getWidth()))) {
      marginAnnotations.push(annot);
      continue;
    }

    const list = appAnnotationsByPage.get(annot.pageIndex);
    if (list) {
      list.push(annot);
    } else {
      appAnnotationsByPage.set(annot.pageIndex, [annot]);
    }
  }

  const modDateStr = formatPdfDate();
  const getEmbeddedFont = makeFontLoader(pdfDoc);

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const existingArr = annotsRaw ? pdfDoc.context.lookup(annotsRaw) : undefined;

    const keptRefs = [];
    if (existingArr instanceof PDFArray) {
      for (let i = 0; i < existingArr.size(); i++) {
        const rawRef = existingArr.get(i);
        const dict = pdfDoc.context.lookup(rawRef);
        if (dict instanceof PDFDict) {
          const nm = readTextValue(dict.get(PDFName.of('NM')));
          const subtype = readTextValue(dict.get(PDFName.of('Subtype')));
          const sourceKey = nm ?? (rawRef instanceof PDFRef ? `ref:${rawRef.tag}` : `idx:${sourceIndices.get(page.ref) ?? pageIndex}:${i}`);
          if (
            isEditableEntry(pdfDoc, dict, subtype, nm) &&
            (nm?.startsWith(APP_ANNOT_PREFIX) || deletedKeys.has(sourceKey))
          ) {
            replaced.push(rawRef);
            continue;
          }
        }
        keptRefs.push(rawRef);
      }
    }

    const pageAppAnnots = appAnnotationsByPage.get(pageIndex) ?? [];
    for (const annot of pageAppAnnots) {
      const nmValue = `${APP_ANNOT_PREFIX}${annot.id}`;
      const name = /^[a-zA-Z0-9_.:-]+$/.test(nmValue)
        ? PDFString.of(nmValue) : PDFHexString.fromText(nmValue);
      const rgb = hexToPdfRgb('color' in annot ? annot.color : '#0078D4');

      if (annot.type === 'highlight') {
        if (annot.quads.length === 0) continue;
        const rect = computeHighlightRect(annot.quads);
        const flatQuads = annot.quads.flatMap((q) => q.map(fmtNum));
        const apRef = createHighlightAppearanceRef(pdfDoc, rect, annot.quads, rgb, annot.opacity);

        const hlDict = pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'Highlight',
          Rect: rect,
          QuadPoints: flatQuads,
          C: rgb,
          CA: fmtNum(annot.opacity),
          F: 4,
          NM: name,
          M: PDFString.of(modDateStr),
          P: page.ref,
          AP: { N: apRef },
        });
        if (annot.comment) {
          hlDict.set(PDFName.of('EFQuote'), PDFHexString.fromText(annot.text ?? ''));
          hlDict.set(PDFName.of('Contents'), PDFHexString.fromText(annot.comment));
        } else if (annot.text) {
          hlDict.set(PDFName.of('Contents'), PDFHexString.fromText(annot.text));
        }

        const ref = pdfDoc.context.register(hlDict);
        keptRefs.push(ref);
      } else if (annot.type === 'text') {
        if (!annot.text.trim()) continue;
        const { rect, apRef } = await createTextAppearanceRef(pdfDoc, annot, getEmbeddedFont);

        const dsFamily =
          annot.fontFamily === 'serif'
            ? 'Times'
            : annot.fontFamily === 'mono'
              ? 'Courier'
              : annot.fontFamily === 'sans' ? 'Helvetica' : FONT_LABELS[annot.fontFamily];
        const dsParts = [
          `font-family: ${dsFamily}`,
          `font-size: ${fmtNum(annot.fontSize)}pt`,
          `color: ${annot.color}`,
          `font-weight: ${annot.bold ? 'bold' : 'normal'}`,
          `font-style: ${annot.italic ? 'italic' : 'normal'}`,
        ];
        if (annot.underline) dsParts.push('text-decoration: underline');

        const daStr = `${rgb[0]} ${rgb[1]} ${rgb[2]} rg /${dsFamily.replaceAll(' ', '')} ${fmtNum(annot.fontSize)} Tf`;

        const textDict = pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'FreeText',
          Rect: rect,
          Contents: PDFHexString.fromText(annot.text),
          DA: PDFString.of(daStr),
          DS: PDFHexString.fromText(dsParts.join('; ')),
          EFFontFamily: PDFName.of(annot.fontFamily),
          C: rgb,
          F: 4,
          NM: name,
          M: PDFString.of(modDateStr),
          P: page.ref,
          AP: { N: apRef },
        });

        if (annot.markdown) textDict.set(PDFName.of('EFMarkdown'), PDFHexString.fromText(annot.markdown));
        if (annot.runs?.length) {
          const bytes = new TextEncoder().encode(JSON.stringify(annot.runs));
          textDict.set(PDFName.of('EFTextRuns'), pdfDoc.context.register(pdfDoc.context.flateStream(bytes)));
        }
        const ref = pdfDoc.context.register(textDict);
        keptRefs.push(ref);
      } else if (annot.type === 'shape') {
        const pad = annot.shapeKind === 'arrow' ? 9 + annot.strokeWidth * 4 : Math.max(2, annot.strokeWidth + 1);
        const minX = fmtNum(Math.min(annot.x1, annot.x2));
        const maxX = fmtNum(Math.max(annot.x1, annot.x2));
        const minY = fmtNum(Math.min(annot.y1, annot.y2));
        const maxY = fmtNum(Math.max(annot.y1, annot.y2));
        const rect: PdfRect =
          isLine(annot.shapeKind)
            ? [fmtNum(minX - pad), fmtNum(minY - pad), fmtNum(maxX + pad), fmtNum(maxY + pad)]
            : [minX, minY, maxX, maxY];

        const apRef = createShapeAppearanceRef(pdfDoc, annot, rect, rgb);
        const subtypeName =
          annot.shapeKind === 'rect'
            ? 'Square'
            : annot.shapeKind === 'circle'
              ? 'Circle'
              : 'Line';

        const shapeDict = pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: subtypeName,
          Rect: rect,
          C: rgb,
          CA: fmtNum(annot.opacity),
          BS: {
            Type: 'Border',
            W: fmtNum(annot.strokeWidth),
          },
          F: 4,
          NM: name,
          M: PDFString.of(modDateStr),
          P: page.ref,
          AP: { N: apRef },
        });
        if (annot.shapeKind === 'arrow') {
          shapeDict.set(PDFName.of('LE'), pdfDoc.context.obj(['None', 'OpenArrow']));
        }
        if (isLine(annot.shapeKind)) {
          shapeDict.set(
            PDFName.of('L'),
            pdfDoc.context.obj([
              fmtNum(annot.x1),
              fmtNum(annot.y1),
              fmtNum(annot.x2),
              fmtNum(annot.y2),
            ])
          );
        }
        if (annot.fillColor && annot.fillColor !== 'transparent') {
          shapeDict.set(PDFName.of('IC'), pdfDoc.context.obj(hexToPdfRgb(annot.fillColor)));
        }

        const ref = pdfDoc.context.register(shapeDict);
        keptRefs.push(ref);
      } else if (annot.type === 'note') {
        const size = 20;
        const rect: PdfRect = [
          fmtNum(annot.x),
          fmtNum(Math.max(0, annot.y - size)),
          fmtNum(annot.x + size),
          fmtNum(annot.y),
        ];
        const apRef = createNoteAppearanceRef(pdfDoc, rect, rgb);

        const noteDict = pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'Text',
          Name: 'Comment',
          Rect: rect,
          Contents: PDFHexString.fromText(annot.text),
          C: rgb,
          F: 4,
          NM: name,
          M: PDFString.of(modDateStr),
          P: page.ref,
          AP: { N: apRef },
        });

        if (isFontFamily(annot.fontFamily)) noteDict.set(PDFName.of('EFFontFamily'), PDFName.of(annot.fontFamily));
        if (isFontSize(annot.fontSize)) noteDict.set(PDFName.of('EFFontSize'), PDFNumber.of(annot.fontSize));
        const ref = pdfDoc.context.register(noteDict);
        keptRefs.push(ref);
      } else if (annot.type === 'image') {
        const rawBytes = base64ToBytes(annot.dataBase64);
        if (rawBytes.byteLength === 0) continue;

        const embeddedImg =
          annot.mimeType === 'image/jpeg'
            ? await pdfDoc.embedJpg(rawBytes)
            : await pdfDoc.embedPng(rawBytes);

        const w = fmtNum(Math.max(4, annot.width));
        const h = fmtNum(Math.max(4, annot.height));
        const rect: PdfRect = [
          fmtNum(annot.x),
          fmtNum(annot.y - h),
          fmtNum(annot.x + w),
          fmtNum(annot.y),
        ];

        const apStream = pdfDoc.context.flateStream(
          `q\n/GS0 gs\n${w} 0 0 ${h} 0 0 cm\n/Im0 Do\nQ`,
          {
            Type: 'XObject',
            Subtype: 'Form',
            FormType: 1,
            BBox: [0, 0, w, h],
            Resources: {
              XObject: {
                Im0: embeddedImg.ref,
              },
              ExtGState: {
                GS0: {
                  Type: 'ExtGState',
                  ca: fmtNum(annot.opacity),
                  CA: fmtNum(annot.opacity),
                },
              },
            },
          }
        );
        const apRef = pdfDoc.context.register(apStream);
        // PDF embeds the original JPEG bytes directly in the DCT image stream.
        const imgDataRef = annot.mimeType === 'image/jpeg'
          ? embeddedImg.ref
          : pdfDoc.context.register(pdfDoc.context.stream(rawBytes));

        const stampDict = pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'Stamp',
          Name: PDFName.of('EFImage'),
          Rect: rect,
          CA: fmtNum(annot.opacity),
          F: 4,
          NM: name,
          M: PDFString.of(modDateStr),
          P: page.ref,
          AP: { N: apRef },
          EFMime: PDFString.of(annot.mimeType),
          EFImageData: imgDataRef,
        });

        const ref = pdfDoc.context.register(stampDict);
        keptRefs.push(ref);
      } else {
        if (annot.strokes.length === 0) continue;
        const rect = computeInkRect(annot.strokes, annot.strokeWidth);
        const inkList = annot.strokes.map((stroke) =>
          stroke.flatMap((pt) => [fmtNum(pt.x), fmtNum(pt.y)])
        );
        const apRef = createInkAppearanceRef(
          pdfDoc,
          rect,
          annot.strokes,
          rgb,
          annot.opacity,
          annot.strokeWidth
        );

        const dict = pdfDoc.context.obj({
          Type: 'Annot',
          Subtype: 'Ink',
          Rect: rect,
          InkList: inkList,
          C: rgb,
          CA: fmtNum(annot.opacity),
          BS: {
            Type: 'Border',
            W: fmtNum(annot.strokeWidth),
          },
          F: 4,
          NM: name,
          M: PDFString.of(modDateStr),
          P: page.ref,
          AP: { N: apRef },
        });

        const ref = pdfDoc.context.register(dict);
        keptRefs.push(ref);
      }
    }

    if (keptRefs.length === 0) {
      page.node.delete(PDFName.of('Annots'));
    } else {
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj(keptRefs));
    }
  }

  if (marginAnnotations.length > 0) {
    const payload = JSON.stringify({
      version: 1,
      annotations: marginAnnotations,
    });
    const payloadBytes = new TextEncoder().encode(payload);
    const marginStream = pdfDoc.context.flateStream(payloadBytes, {
      Type: EF_MARGIN_CATALOG_KEY,
      Version: 1,
    });
    const marginRef = pdfDoc.context.register(marginStream);
    pdfDoc.catalog.set(PDFName.of(EF_MARGIN_CATALOG_KEY), marginRef);
  } else {
    pdfDoc.catalog.delete(PDFName.of(EF_MARGIN_CATALOG_KEY));
  }

  releaseReplacedObjects(pdfDoc, replaced);
  return pdfDoc.save({ useObjectStreams: changes.compact ?? false });
}
