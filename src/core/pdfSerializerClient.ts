import PdfSerializerWorker from '../workers/pdfSerializer.worker?worker';
import type {
  SerializerWorkerRequest,
  SerializerWorkerResponse,
} from '../workers/pdfSerializer.worker';
import type { Annotation } from '../types/annotations';
import { readAnnotationsFromPdf, writeAnnotationsToPdf } from './pdfSerializer';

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

const ASCII_EF_MARGIN = [47, 69, 70, 77, 97, 114, 103, 105, 110, 68, 97, 116, 97]; // "/EFMarginData"

const ANNOTATION_SCAN_TOKENS: number[][] = [
  ASCII_EF_MARGIN,
  [47, 79, 98, 106, 83, 116, 109], // "/ObjStm" (compressed object stream — must inspect via pdf-lib)
  [47, 72, 105, 103, 104, 108, 105, 103, 104, 116], // "/Highlight"
  [47, 73, 110, 107], // "/Ink"
  [47, 70, 114, 101, 101, 84, 101, 120, 116], // "/FreeText"
  [47, 83, 113, 117, 97, 114, 101], // "/Square"
  [47, 67, 105, 114, 99, 108, 101], // "/Circle"
  [47, 76, 105, 110, 101], // "/Line"
  [47, 83, 116, 97, 109, 112], // "/Stamp"
  [47, 65, 110, 110, 111, 116, 115], // "/Annots"
];

function containsByteSubsequence(haystack: Uint8Array, needle: number[]): boolean {
  const nLen = needle.length;
  const limit = haystack.byteLength - nLen;
  if (limit < 0) return false;
  const first = needle[0];
  outer: for (let i = 0; i <= limit; i++) {
    if (haystack[i] !== first) continue;
    for (let j = 1; j < nLen; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}

/**
 * Fast O(N) zero-allocation pre-check: if a PDF contains no `/Annots`, no `/EFMarginData`,
 * and no compressed `/ObjStm` streams, it cannot contain any editable annotations — allowing
 * 100-400 MB scanned books and slides to skip spawning `pdf-lib` completely on open.
 */
export function hasPotentialEditableAnnotations(bytes: Uint8Array): boolean {
  for (const token of ANNOTATION_SCAN_TOKENS) {
    if (containsByteSubsequence(bytes, token)) {
      return true;
    }
  }
  return false;
}

/**
 * Hydrates PDF `/Annots` and `/EFMarginData` off the main UI thread.
 * Pass `allowDetachSource = true` when the caller is releasing its own buffer anyway
 * (e.g. >16 MB desktop files backed by disk) to save an extra multi-hundred-MB copy.
 */
export async function readAnnotationsOffThread(
  pdfBytes: Uint8Array,
  allowDetachSource = false
): Promise<Annotation[]> {
  const worker = getOrCreateWorker();
  if (!worker) {
    return readAnnotationsFromPdf(pdfBytes);
  }

  const id = nextJobId++;
  const buf = toDetachedTransferBuffer(pdfBytes, allowDetachSource);

  const res = await new Promise<SerializerWorkerResponse>((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    const req: SerializerWorkerRequest = {
      id,
      kind: 'read',
      pdfBuffer: buf,
    };
    worker.postMessage(req, [buf]);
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
  allowDetachSource = false
): Promise<Uint8Array> {
  const worker = getOrCreateWorker();
  if (!worker) {
    return writeAnnotationsToPdf(pdfBytes, annotations, deletedKeys);
  }

  const id = nextJobId++;
  const buf = toDetachedTransferBuffer(pdfBytes, allowDetachSource);

  const res = await new Promise<SerializerWorkerResponse>((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject });
    const req: SerializerWorkerRequest = {
      id,
      kind: 'write',
      pdfBuffer: buf,
      annotations,
      deletedKeys: Array.from(deletedKeys),
    };
    worker.postMessage(req, [buf]);
  });

  if (res.ok && res.kind === 'write') {
    return new Uint8Array(res.pdfBuffer);
  }
  throw new Error('Unexpected worker response for writeAnnotationsOffThread.');
}
