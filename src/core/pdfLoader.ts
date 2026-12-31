import * as pdfjsLib from 'pdfjs-dist';
import PdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { prepareDisplayBytes } from './pdfSerializerClient';
import { isTauriRuntime } from './fileAdapter';

interface OwnedWorker {
  wrapper: pdfjsLib.PDFWorker;
  port: Worker;
}

const dedicatedWorkers = new WeakMap<PDFDocumentProxy, OwnedWorker>();

function releaseWorker(worker?: OwnedWorker) {
  if (!worker) return;
  // PDFWorker.fromPort treats the supplied Worker as caller-owned.
  try {
    worker.wrapper.destroy();
  } finally {
    worker.port.terminate();
  }
}

/**
 * Linux WebKit2GTK/Skia can drop PUA-mapped ligatures, oldstyle figures, and small caps
 * inside PDF.js dynamically injected `FontFace` subsets to `.notdef` tofu boxes (`☒`).
 * Enabling vector font paths compiles exact Bezier `Path2D` glyph outlines directly from
 * the embedded TrueType/CFF programs while keeping `TextLayer` selection untouched.
 */
export function shouldUseVectorFontPaths(): boolean {
  if (isTauriRuntime()) return true;
  if (typeof navigator !== 'undefined') {
    const ua = navigator.userAgent;
    if (/AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua)) {
      return true;
    }
  }
  return false;
}

export interface PageSizePt {
  originalPaper?: import('./paper').Paper;
  background?: import('./paper').Paper;
  sourceNumber?: number;
  sheetId?: string;
  paper?: import('./paper').Paper;
  pageNumber: number;
  widthPt: number;
  heightPt: number;
}

export interface LoadPdfOptions {
  signal?: AbortSignal;
  onPassword?: (incorrect: boolean) => Promise<string | null>;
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
    releaseWorker(dedicated);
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
  pdfBytes: Uint8Array | File,
  options?: LoadPdfOptions
): Promise<PDFDocumentProxy> {
  let rejectRead!: (reason: unknown) => void;
  const readFailure = new Promise<never>((_, reject) => { rejectRead = reject; });
  const cancelled = () => rejectRead(new DOMException('PDF import cancelled', 'AbortError'));
  let source: import('pdfjs-dist/types/src/display/api').DocumentInitParameters;
  if (pdfBytes instanceof Uint8Array) {
    source = { data: (await prepareDisplayBytes(pdfBytes)).slice() };
  } else {
    const file = pdfBytes;
    const range = new pdfjsLib.PDFDataRangeTransport(file.size, null);
    let closed = false;
    range.abort = () => { closed = true; };
    range.requestDataRange = (begin, end) => {
      void file.slice(begin, end).arrayBuffer().then(chunk => {
        if (!closed) range.onDataRange(begin, new Uint8Array(chunk));
      }).catch(rejectRead);
    };
    source = { range, rangeChunkSize: 256 * 1024, disableAutoFetch: true, disableStream: true };
  }
  options?.signal?.throwIfAborted();
  const preferVectorFonts = shouldUseVectorFontPaths();
  let cMapUrl: string | undefined;
  let standardFontDataUrl: string | undefined;
  if (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    window.location.href &&
    !window.location.href.startsWith('about:')
  ) {
    try {
      cMapUrl = new URL('./pdfjs/cmaps/', window.location.href).href;
      standardFontDataUrl = new URL('./pdfjs/standard_fonts/', window.location.href).href;
    } catch {
      // Ignore invalid base URLs in non-browser contexts
    }
  }

  let owned: OwnedWorker | undefined;
  const port = typeof Worker !== 'undefined' ? new PdfWorker() : undefined;
  try {
    if (port) owned = { port, wrapper: pdfjsLib.PDFWorker.fromPort({ port }) };
    const loadingTask = pdfjsLib.getDocument({
      ...source,
      ...(owned ? { worker: owned.wrapper } : {}),
      // CRITICAL: pdf.js asserts !disableFontFace whenever loadSystemFont runs, so keep these mutually exclusive
      disableFontFace: preferVectorFonts,
      useSystemFonts: !preferVectorFonts,
      ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
      ...(standardFontDataUrl ? { standardFontDataUrl } : {}),
      isEvalSupported: false,
      // Prevent WebKit2GTK worker OffscreenCanvas/ImageDecoder crashes and bound giant embedded scans
      isOffscreenCanvasSupported: false,
      isImageDecoderSupported: false,
      maxImageSize: 16_777_216,
    });

    if (options?.onPassword) {
      const ask = options.onPassword;
      loadingTask.onPassword = (respond: (value: string | Error) => void, reason: number) => {
        void ask(reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD)
          .then(value => respond(value ?? new Error('Password entry cancelled.')), respond);
      };
    }

    if (options?.onProgress) {
      loadingTask.onProgress = (prog: { loaded: number; total: number }) => {
        options.onProgress?.(prog.loaded, prog.total);
      };
    }

    options?.signal?.addEventListener('abort', cancelled, { once: true });
    const doc = await Promise.race([loadingTask.promise, readFailure]).catch(error => {
      void loadingTask.destroy?.().catch(() => {});
      throw error;
    });
    if (owned) {
      dedicatedWorkers.set(doc, owned);
    }
    return doc;
  } catch (err) {
    if (owned) releaseWorker(owned);
    else port?.terminate();
    throw err;
  } finally {
    options?.signal?.removeEventListener('abort', cancelled);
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
