import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PageSizePt } from './pdfLoader';

export interface PdfOutlineItem {
  id: string;
  title: string;
  pageNumber: number | null;
  children: PdfOutlineItem[];
}

export interface PdfDocumentMetadata {
  fileName: string;
  filePath: string | null;
  fileSizeBytes: number;
  pageCount: number;
  pageSizeLabel: string;
  title: string | null;
  author: string | null;
  subject: string | null;
  keywords: string | null;
  creator: string | null;
  producer: string | null;
  pdfVersion: string | null;
  creationDate: string | null;
  modificationDate: string | null;
}

interface RawOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: RawOutlineNode[];
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Parses PDF ISO 32000 date strings like `D:20261206213000+05'45'` into readable local/ISO text.
 */
export function formatPdfInfoDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const cleaned = raw.trim().replace(/^D:/, '');
  const m = cleaned.match(/^(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return raw.trim();

  const year = m[1];
  const month = m[2] ?? '01';
  const day = m[3] ?? '01';
  const hour = m[4];
  const minute = m[5];
  if (hour && minute) {
    return `${year}-${month}-${day} ${hour}:${minute}`;
  }
  return `${year}-${month}-${day}`;
}

export function formatPageDimensions(size?: PageSizePt): string {
  if (!size) return '—';
  const wPt = Math.round(size.widthPt);
  const hPt = Math.round(size.heightPt);
  const wIn = (size.widthPt / 72).toFixed(2);
  const hIn = (size.heightPt / 72).toFixed(2);
  const wMm = Math.round((size.widthPt / 72) * 25.4);
  const hMm = Math.round((size.heightPt / 72) * 25.4);

  let paperName = '';
  if (Math.abs(wMm - 210) <= 3 && Math.abs(hMm - 297) <= 3) paperName = 'A4 • ';
  else if (Math.abs(wMm - 297) <= 3 && Math.abs(hMm - 210) <= 3) paperName = 'A4 Landscape • ';
  else if (Math.abs(wPt - 612) <= 3 && Math.abs(hPt - 792) <= 3) paperName = 'US Letter • ';
  else if (Math.abs(wPt - 792) <= 3 && Math.abs(hPt - 612) <= 3) paperName = 'US Letter Landscape • ';

  return `${paperName}${wMm} × ${hMm} mm (${wIn} × ${hIn} in)`;
}

function cleanMetaString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function extractPdfMetadata(
  pdfDoc: PDFDocumentProxy,
  docInfo: { fileName: string; filePath: string | null; sizeBytes: number },
  firstPageSize?: PageSizePt
): Promise<PdfDocumentMetadata> {
  let infoRecord: Record<string, unknown> = {};
  try {
    const meta = await pdfDoc.getMetadata();
    if (meta?.info && typeof meta.info === 'object') {
      infoRecord = meta.info as Record<string, unknown>;
    }
  } catch {
    // Some malformed PDFs fail metadata dictionary parsing; continue gracefully
  }

  return {
    fileName: docInfo.fileName,
    filePath: docInfo.filePath,
    fileSizeBytes: docInfo.sizeBytes,
    pageCount: pdfDoc.numPages,
    pageSizeLabel: formatPageDimensions(firstPageSize),
    title: cleanMetaString(infoRecord.Title),
    author: cleanMetaString(infoRecord.Author),
    subject: cleanMetaString(infoRecord.Subject),
    keywords: cleanMetaString(infoRecord.Keywords),
    creator: cleanMetaString(infoRecord.Creator),
    producer: cleanMetaString(infoRecord.Producer),
    pdfVersion: cleanMetaString(infoRecord.PDFFormatVersion),
    creationDate: formatPdfInfoDate(infoRecord.CreationDate),
    modificationDate: formatPdfInfoDate(infoRecord.ModDate),
  };
}

async function resolveDestToPageNumber(
  pdfDoc: PDFDocumentProxy,
  dest: string | unknown[] | null | undefined
): Promise<number | null> {
  if (!dest) return null;
  try {
    const explicit = typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const ref = explicit[0];
    if (typeof ref === 'number' && Number.isFinite(ref)) {
      return Math.max(1, Math.min(pdfDoc.numPages, ref + 1));
    }
    if (ref && typeof ref === 'object') {
      const pageIdx = await pdfDoc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      return Math.max(1, Math.min(pdfDoc.numPages, pageIdx + 1));
    }
    return null;
  } catch {
    return null;
  }
}

export async function extractPdfOutline(
  pdfDoc: PDFDocumentProxy,
  isCancelled?: () => boolean
): Promise<PdfOutlineItem[]> {
  let rawOutline: RawOutlineNode[] | null = null;
  try {
    rawOutline = (await pdfDoc.getOutline()) as RawOutlineNode[] | null;
  } catch {
    return [];
  }
  if (!Array.isArray(rawOutline) || rawOutline.length === 0) return [];

  let counter = 0;
  const convertNodes = async (nodes: RawOutlineNode[], depth: number): Promise<PdfOutlineItem[]> => {
    if (depth > 8 || isCancelled?.()) return [];
    const out: PdfOutlineItem[] = [];
    for (const node of nodes) {
      if (isCancelled?.()) return out;
      const title = (node.title ?? '').replace(/\s+/g, ' ').trim() || 'Untitled section';
      const pageNumber = await resolveDestToPageNumber(pdfDoc, node.dest);
      const children =
        Array.isArray(node.items) && node.items.length > 0
          ? await convertNodes(node.items, depth + 1)
          : [];
      out.push({
        id: `toc-${++counter}`,
        title,
        pageNumber,
        children,
      });
    }
    return out;
  };

  return convertNodes(rawOutline, 0);
}
