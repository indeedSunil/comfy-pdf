import PdfSerializerWorker from '../workers/pdfSerializer.worker?worker';
import type {
  SerializerWorkerRequest,
  SerializerWorkerResponse,
} from '../workers/pdfSerializer.worker';
import type { Annotation } from '../types/annotations';
import { hasPotentialEditableAnnotations } from './annotationData';

interface PendingJob {
  resolve: (res: SerializerWorkerResponse) => void;
  reject: (err: Error) => void;
}

const IDLE_WORKER_TTL_MS = 4000;

let workerInstance: Worker | null = null;
let idleTerminateTimer: ReturnType<typeof setTimeout> | null = null;
let nextJobId = 1;
const pendingJobs = new Map<number, PendingJob>();

function clearIdleTimer(): void {
  if (idleTerminateTimer !== null) {
    clearTimeout(idleTerminateTimer);
    idleTerminateTimer = null;
  }
}

function scheduleIdleWorkerRelease(): void {
  clearIdleTimer();
  if (!workerInstance || pendingJobs.size > 0) return;
  // Reclaim pdf-lib's temporary multi-hundred-MB JSC heap inside WebKit2GTK once idle
  idleTerminateTimer = setTimeout(() => {
    idleTerminateTimer = null;
    if (workerInstance && pendingJobs.size === 0) {
      workerInstance.terminate();
      workerInstance = null;
    }
  }, IDLE_WORKER_TTL_MS);
}

function getOrCreateWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  clearIdleTimer();
  if (workerInstance) return workerInstance;

  try {
    const w = new PdfSerializerWorker();
    w.onmessage = (event: MessageEvent<SerializerWorkerResponse>) => {
      const msg = event.data;
      const job = pendingJobs.get(msg.id);
      if (!job) return;
      pendingJobs.delete(msg.id);
      scheduleIdleWorkerRelease();
      if (msg.ok) {
        job.resolve(msg);
      } else {
        job.reject(new Error(msg.error));
      }
    };
    w.onerror = (err) => {
      const error = new Error(err.message || 'PDF serializer worker crashed.');
      for (const job of pendingJobs.values()) {
        job.reject(error);
      }
      pendingJobs.clear();
      clearIdleTimer();
      w.terminate();
      if (workerInstance === w) {
        workerInstance = null;
      }
    };
    workerInstance = w;
    return w;
  } catch {
    return null;
  }
}

function toDetachedTransferBuffer(bytes: Uint8Array, allowDetachSource: boolean): ArrayBuffer {
  if (
    allowDetachSource &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength &&
    bytes.buffer instanceof ArrayBuffer
  ) {
    return bytes.buffer;
  }
  return bytes.slice().buffer;
}

function dispatchJob(worker: Worker, req: SerializerWorkerRequest): Promise<SerializerWorkerResponse> {
  return new Promise((resolve, reject) => {
    pendingJobs.set(req.id, { resolve, reject });
    try {
      worker.postMessage(req, [req.pdfBuffer]);
    } catch (error) {
      pendingJobs.delete(req.id);
      scheduleIdleWorkerRelease();
      reject(error);
    }
  });
}

// Match the distinctive double escapes left in uncompressed font dictionaries.
// A normal PDF (including valid lowercase escapes) needs no rewrite on open.
export function mayNeedFontRepair(bytes: Uint8Array): boolean {
  for (let i = bytes.indexOf(35); i !== -1; i = bytes.indexOf(35, i + 1)) {
    if (bytes[i + 1] !== 50 || bytes[i + 2] !== 51) continue; // #23
    const code = String.fromCharCode(bytes[i + 3], bytes[i + 4]);
    if (code === '2e' || code === '5f' || code === '2b' || code === '2d') return true;
  }
  return false;
}

export async function prepareDisplayBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (!mayNeedFontRepair(bytes)) return bytes;
  try {
    const worker = getOrCreateWorker();
    if (!worker) {
      const { repairDisplayFonts } = await import('./pdfFontNames');
      return await repairDisplayFonts(bytes);
    }
    const res = await dispatchJob(worker, {
      id: nextJobId++, kind: 'fonts', pdfBuffer: bytes.slice().buffer,
    });
    if (res.ok && res.kind === 'fonts') return new Uint8Array(res.pdfBuffer);
  } catch (error) {
    // PDF.js can still display some documents that pdf-lib cannot parse.
    console.warn('Unable to normalize embedded fonts', error);
  }
  return bytes;
}

export { hasPotentialEditableAnnotations };

/**
 * Hydrates PDF `/Annots` and `/EFMarginData` off the main UI thread.
 * Pass `allowDetachSource = true` when the caller is releasing its own buffer anyway
 * (e.g. >16 MB desktop files backed by disk) to save an extra multi-hundred-MB copy.
 */
export async function readAnnotationsOffThread(
  pdfBytes: Uint8Array,
  allowDetachSource = false
): Promise<Annotation[]> {
  // Avoid copying unannotated small files. Large scans run exclusively in the worker.
  if (pdfBytes.length < 4 * 1024 * 1024 && !hasPotentialEditableAnnotations(pdfBytes)) return [];
  const worker = getOrCreateWorker();
  if (!worker) {
    const { readAnnotationsFromPdf } = await import('./pdfSerializer');
    return readAnnotationsFromPdf(pdfBytes);
  }

  const res = await dispatchJob(worker, {
    id: nextJobId++,
    kind: 'read',
    pdfBuffer: toDetachedTransferBuffer(pdfBytes, allowDetachSource),
  });

  if (res.ok && res.kind === 'read') {
    return res.annotations;
  }
  throw new Error('Unexpected worker response for readAnnotationsOffThread.');
}

/**
 * Serializes annotations into PDF bytes off the main UI thread so 1.5s autosaves
 * on large textbooks never block scrolling, zooming, or drawing.
 */
export async function writeAnnotationsOffThread(
  pdfBytes: Uint8Array,
  annotations: Annotation[],
  deletedKeys: Set<string>,
  allowDetachSource = false,
  changes?: import('./paper').PaperChanges
): Promise<Uint8Array> {
  const worker = getOrCreateWorker();
  if (!worker) {
    const { writeAnnotationsToPdf } = await import('./pdfSerializer');
    return writeAnnotationsToPdf(pdfBytes, annotations, deletedKeys, changes);
  }

  const res = await dispatchJob(worker, {
    id: nextJobId++,
    kind: 'write',
    pdfBuffer: toDetachedTransferBuffer(pdfBytes, allowDetachSource),
    annotations,
    changes,
    deletedKeys: Array.from(deletedKeys),
  });

  if (res.ok && res.kind === 'write') {
    return new Uint8Array(res.pdfBuffer);
  }
  throw new Error('Unexpected worker response for writeAnnotationsOffThread.');
}
