/// <reference lib="webworker" />
import { readAnnotationsFromPdf, writeAnnotationsToPdf } from '../core/pdfSerializer';
import type { Annotation } from '../types/annotations';

export type SerializerWorkerRequest =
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
      kind: 'write';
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
      const annotations = await readAnnotationsFromPdf(new Uint8Array(msg.pdfBuffer));
      const res: SerializerWorkerResponse = {
        id: msg.id,
        ok: true,
        kind: 'read',
        annotations,
      };
      ctx.postMessage(res);
      return;
    }

    const saved = await writeAnnotationsToPdf(
      new Uint8Array(msg.pdfBuffer),
      msg.annotations,
      new Set(msg.deletedKeys)
    );
    // Slice to guarantee an unshared ArrayBuffer for zero-copy Transferable return
    const transferable = saved.slice();
    const res: SerializerWorkerResponse = {
      id: msg.id,
      ok: true,
      kind: 'write',
      pdfBuffer: transferable.buffer,
    };
    ctx.postMessage(res, [transferable.buffer]);
  } catch (err) {
    const res: SerializerWorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(res);
  }
};
