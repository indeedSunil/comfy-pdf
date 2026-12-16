import * as pdfjsLib from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const dedicatedWorkers = new WeakMap<PDFDocumentProxy, pdfjsLib.PDFWorker>();

export interface PageSizePt {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
}

export interface LoadPdfOptions {
  onProgress?: (loaded: number, total: number) => void;
}

/**
 * Safely destroys a PDFDocumentProxy AND terminates its dedicated per-tab Web Worker
 * so closing one tab immediately frees 100% of its worker heap without affecting other tabs.
 */
export async function destroyPdfDocument(pdfDoc: PDFDocumentProxy): Promise<void> {
  const dedicated = dedicatedWorkers.get(pdfDoc);
  dedicatedWorkers.delete(pdfDoc);
  try {
    await pdfDoc.destroy();
  } catch {
    // Ignore errors on already-destroyed transport
  }
  try {
    dedicated?.destroy();
  } catch {
    // Ignore errors on already-terminated worker
  }
}

/**
 * Loads a PDFDocumentProxy from raw bytes using an isolated per-document Web Worker.
 * Always passes `pdfBytes.slice()` because pdf.js transfers/detaches the underlying ArrayBuffer
 * to its Web Worker, which would otherwise neuter the caller's buffer needed for in-place saves.
 */
export async function loadPdfDocument(
  pdfBytes: Uint8Array,
  options?: LoadPdfOptions
): Promise<PDFDocumentProxy> {
  let dedicatedWorker: pdfjsLib.PDFWorker | undefined;
  if (typeof Worker !== 'undefined') {
    const rawPort = new PdfWorker();
    dedicatedWorker = pdfjsLib.PDFWorker.fromPort({ port: rawPort });
  }

  const loadingTask = pdfjsLib.getDocument({
    data: pdfBytes.slice(),
    ...(dedicatedWorker ? { worker: dedicatedWorker } : {}),
    useSystemFonts: true,
    isEvalSupported: false,
    // Prevent WebKit2GTK worker OffscreenCanvas/ImageDecoder crashes and bound giant embedded scans
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    maxImageSize: 16_777_216,
  });

  if (options?.onProgress) {
    loadingTask.onProgress = (prog: { loaded: number; total: number }) => {
      options.onProgress?.(prog.loaded, prog.total);
    };
  }

  try {
    const doc = await loadingTask.promise;
    if (dedicatedWorker) {
      dedicatedWorkers.set(doc, dedicatedWorker);
    }
    return doc;
  } catch (err) {
    dedicatedWorker?.destroy();
    throw err;
  }
}

/**
 * Fast O(1) initial page sizing: fetches ONLY Page 1 and seeds all `numPages` entries
 * immediately so 1,000-page textbooks open in <200 ms instead of waiting on 1,000 worker RPCs.
 * Any mixed-orientation pages update lazily when scrolled into view.
 */
export async function getInitialPageSizes(pdfDoc: PDFDocumentProxy): Promise<PageSizePt[]> {
  if (pdfDoc.numPages <= 0) return [];
  const firstPage = await pdfDoc.getPage(1);
  const vp = firstPage.getViewport({ scale: 1 });
  const defaultW = vp.width;
  const defaultH = vp.height;

  const sizes: PageSizePt[] = new Array(pdfDoc.numPages);
  for (let i = 0; i < pdfDoc.numPages; i++) {
    sizes[i] = {
      pageNumber: i + 1,
      widthPt: defaultW,
      heightPt: defaultH,
    };
  }
  return sizes;
}

export async function getDocumentPageSizes(pdfDoc: PDFDocumentProxy): Promise<PageSizePt[]> {
  return getInitialPageSizes(pdfDoc);
}
