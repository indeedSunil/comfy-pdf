import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import type { PdfTabState } from '../types/tabs';
import { loadPdfDocument, destroyPdfDocument } from '../core/pdfLoader';
import { writeAnnotationsOffThread } from '../core/pdfSerializerClient';
import { insertedPages } from '../core/paper';

export function ReferencePane({
  tabs,
  activate,
  width,
  selected,
  select,
  close,
}: {
  width: number;
  activate: (id: string, page: number) => void;
  tabs: PdfTabState[];
  selected: string;
  select: (id: string) => void;
  close: () => void;
}) {
  const tab = tabs.find((t) => t.tabId === selected) ?? tabs[0];
  const [page, setPage] = useState(1);
  const [error, setError] = useState('');
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let stale = false,
      owned: PDFDocumentProxy | undefined;
    setPage(tab.currentPage);
    setDoc(undefined);
    setError('');
    async function open() {
      if (!tab.editVersion && !tab.board) {
        setDoc(tab.pdfDoc);
        return;
      }
      const bytes = tab.docHandle.bytes.length ? tab.docHandle.bytes : await tab.pdfDoc.getData();
      const out = await writeAnnotationsOffThread(
        bytes,
        tab.annotations,
        new Set(tab.deletedKeys),
        false,
        {
          board: tab.board,
          backgrounds: tab.pageSizes.flatMap((p, index) =>
            p.background ? [{ index, paper: p.background }] : [],
          ),
          inserted: insertedPages(tab.pageSizes),
        },
      );
      if (stale) return;
      owned = await loadPdfDocument(out);
      if (stale) void destroyPdfDocument(owned);
      else setDoc(owned);
    }
    void open().catch((e) => {
      if (!stale) setError(String(e));
    });
    return () => {
      stale = true;
      if (owned) void destroyPdfDocument(owned);
    };
  }, [tab.tabId, tab.editVersion, tab.annotations]);
  useEffect(() => {
    if (!doc || !holder.current) return;
    const canvas = document.createElement('canvas');
    holder.current.replaceChildren(canvas);
    let stale = false,
      task: RenderTask | undefined;
    void doc
      .getPage(Math.min(doc.numPages, page))
      .then((p) => {
        if (stale) return;
        const size = p.getViewport({ scale: 1 });
        const view = p.getViewport({ scale: Math.min(2, 1600 / size.width, 3000 / size.height) });
        canvas.width = view.width;
        canvas.height = view.height;
        task = p.render({ canvasContext: canvas.getContext('2d')!, viewport: view });
        return task.promise;
      })
      .catch((e) => {
        if (!stale) setError(String(e));
      });
    return () => {
      stale = true;
      task?.cancel();
      canvas.remove();
      canvas.width = canvas.height = 0;
    };
  }, [doc, page]);
  return (
    <aside className="reference-pane" style={{ width: width + '%' }}>
      <header>
        <select
          aria-label="Reference document"
          value={tab.tabId}
          onChange={(e) => select(e.target.value)}
        >
          {tabs.map((t) => (
            <option key={t.tabId} value={t.tabId}>
              {t.docHandle.fileName}
            </option>
          ))}
        </select>
        <button
          disabled={page <= 1}
          aria-label="Previous reference page"
          onClick={() => setPage(page - 1)}
        >
          ‹
        </button>
        {page}/{doc?.numPages ?? '…'}
        <button
          aria-label="Next reference page"
          disabled={!doc || page >= doc.numPages}
          onClick={() => setPage(page + 1)}
        >
          ›
        </button>
        <button aria-label="Close split view" onClick={close}>
          ×
        </button>
      </header>
      {error && <p role="alert">{error}</p>}
      <div
        ref={holder}
        role="button"
        aria-label="Focus this pane for editing"
        tabIndex={0}
        onClick={() => activate(tab.tabId, page)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') activate(tab.tabId, page);
        }}
      />
    </aside>
  );
}
