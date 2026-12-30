/// <reference lib="webworker" />
import { repairDisplayFonts } from '../core/pdfFontNames';
import { hasPotentialEditableAnnotations } from '../core/annotationData';
import { readAnnotationsFromPdf, writeAnnotationsToPdf } from '../core/pdfSerializer';
import type { Annotation } from '../types/annotations';

export type SerializerWorkerRequest =
  | { id: number; kind: 'fonts'; pdfBuffer: ArrayBuffer }
  | {
      id: number;
      kind: 'read';
      pdfBuffer: ArrayBuffer;
    }
  | {
      id: number;
      kind: 'write';
      pdfBuffer: ArrayBuffer;
      annotations: Annotation[];
      changes?: import('../core/paper').PaperChanges;
      deletedKeys: string[];
    };

export type SerializerWorkerResponse =
  | {
      id: number;
      ok: true;
      kind: 'read';
      annotations: Annotation[];
    }
  | {
      id: number;
      ok: true;
      kind: 'write' | 'fonts';
      pdfBuffer: ArrayBuffer;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

const ctx: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (event: MessageEvent<SerializerWorkerRequest>) => {
  const msg = event.data;
  try {
    if (msg.kind === 'read') {
      const bytes = new Uint8Array(msg.pdfBuffer);
      const annotations = hasPotentialEditableAnnotations(bytes)
        ? await readAnnotationsFromPdf(bytes) : [];
      const res: SerializerWorkerResponse = {
        id: msg.id,
        ok: true,
        kind: 'read',
        annotations,
      };
      ctx.postMessage(res);
      return;
    }

    const bytes = new Uint8Array(msg.pdfBuffer);
    const saved = msg.kind === 'fonts'
      ? await repairDisplayFonts(bytes)
      : await writeAnnotationsToPdf(bytes, msg.annotations, new Set(msg.deletedKeys), msg.changes);
    const buffer = saved.buffer instanceof ArrayBuffer && saved.byteLength === saved.buffer.byteLength
      ? saved.buffer : saved.slice().buffer;
    const res: SerializerWorkerResponse = {
      id: msg.id,
      ok: true,
      kind: msg.kind,
      pdfBuffer: buffer,
    };
    ctx.postMessage(res, [buffer]);
  } catch (err) {
    const res: SerializerWorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(res);
  }
};
