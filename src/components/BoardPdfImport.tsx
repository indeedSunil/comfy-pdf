import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { EditorDialog } from './PaperDialog';
import { destroyPdfDocument, loadPdfDocument } from '../core/pdfLoader';
import { bytesToBase64 } from '../core/base64';
import { parsePages } from '../core/pdfTools';
import type { ImageAnnotation } from '../types/annotations';
import type { PdfPoint } from '../core/coords';

export function BoardPdfImport({ center, onClose, onImport }: {
  center: PdfPoint;
  onClose: () => void;
  onImport: (pages: ImageAnnotation[]) => void;
}) {
  const [file, setFile] = useState<File>();
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [range, setRange] = useState('1');
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const current = useRef<AbortSignal | null>(null);
  useEffect(() => {
    setDoc(undefined);
    setError('');
    if (!file) return;
    const controller = new AbortController();
    current.current = controller.signal;
    let owned: PDFDocumentProxy | undefined;
    void loadPdfDocument(file, { signal: controller.signal }).then(next => {
      if (controller.signal.aborted) void destroyPdfDocument(next);
      else { owned = next; setDoc(next); }
    }).catch(reason => {
      if (!controller.signal.aborted) setError(String(reason));
    });
    return () => { controller.abort(); if (owned) void destroyPdfDocument(owned); };
  }, [file]);

  async function placePages() {
    if (!doc || progress || !current.current) return;
    const signal = current.current;
    const canvas = document.createElement('canvas');
    setError('');
    try {
      const selected = parsePages(range, doc.numPages);
      const pixelBudget = 32_000_000 / selected.length;
      const columns = Math.ceil(Math.sqrt(selected.length));
      const result: ImageAnnotation[] = [];
      let left = center.x, top = center.y, start = left, rowHeight = 0, encoded = 0;
      for (const index of selected) {
        signal.throwIfAborted();
        setProgress('Preparing page ' + (result.length + 1) + ' of ' + selected.length);
        const page = await doc.getPage(index + 1);
        try {
          const size = page.getViewport({ scale: 1 });
          const scale = Math.min(2, 1600 / Math.max(size.width, size.height),
            Math.sqrt(pixelBudget / (size.width * size.height)));
          const viewport = page.getViewport({ scale });
          canvas.width = Math.max(1, Math.ceil(viewport.width));
          canvas.height = Math.max(1, Math.ceil(viewport.height));
          await page.render({ viewport, canvasContext: canvas.getContext('2d')!, background: '#fff' }).promise;
          const blob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob(value => value ? resolve(value) : reject(Error('Could not render page.')), 'image/jpeg', 0.86));
          encoded += blob.size;
          if (encoded > 24 * 1024 * 1024) throw Error('Choose a smaller page range. This import exceeds 24 MiB of page images.');
          if (!result.length) {
            start = left = center.x - size.width / 2;
            top += size.height / 2;
          }
          result.push({ type: 'image', id: crypto.randomUUID(), pageIndex: 0, createdByApp: true,
            x: left, y: top, width: size.width, height: size.height, aspectRatio: size.width / size.height,
            opacity: 1, mimeType: 'image/jpeg', dataBase64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())) });
          left += size.width + 32;
          rowHeight = Math.max(rowHeight, size.height);
          if (result.length % columns === 0) { left = start; top -= rowHeight + 32; rowHeight = 0; }
        } finally {
          canvas.width = canvas.height = 0;
          page.cleanup();
        }
        if (result.length % 16 === 0) await doc.cleanup();
      }
      if (!signal.aborted) onImport(result);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!signal.aborted) setProgress('');
    }
  }

  return <EditorDialog title="Import PDF pages" onClose={onClose}>
    <label>PDF file <input type="file" accept=".pdf,application/pdf" disabled={!!progress}
      onChange={e => { setDoc(undefined); setFile(e.target.files?.[0]); setRange('1'); }} /></label>
    {doc && <label>Pages (1–{doc.numPages}) <input value={range} disabled={!!progress}
      placeholder="1, 3-5" onChange={e => setRange(e.target.value)} /></label>}
    {doc && doc.numPages > 1 && <button className="icon-btn" disabled={!!progress}
      onClick={() => setRange('1-' + doc.numPages)}>Select all {doc.numPages} pages</button>}
    <p>Each page becomes a movable image. Smaller selections retain more detail.</p>
    {progress && <p role="status">{progress}</p>}
    {error && <p role="alert">{error}</p>}
    <footer><button onClick={onClose}>Cancel</button>
      <button disabled={!doc || !!progress} onClick={() => void placePages()}>Place pages</button></footer>
  </EditorDialog>;
}
