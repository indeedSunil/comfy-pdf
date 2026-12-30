import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { destroyPdfDocument, loadPdfDocument } from '../core/pdfLoader';
import { parsePages } from '../core/pdfTools';

function Thumbnail({ doc, number }: { doc: PDFDocumentProxy; number: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    async function draw() {
      const page = await doc.getPage(number);
      const el = canvas.current;
      if (cancelled || !el) return;
      const box = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 110 / Math.max(box.width, box.height) });
      el.width = Math.ceil(viewport.width);
      el.height = Math.ceil(viewport.height);
      task = page.render({ viewport, canvasContext: el.getContext('2d')! });
      await task.promise;
    }
    void draw().catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, number]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

export function PageChoices({
  count,
  pages,
  setPages,
  source,
  label,
}: {
  count: number;
  pages: string;
  setPages: (value: string) => void;
  source: () => Promise<Uint8Array>;
  label: string;
}) {
  const [offset, setOffset] = useState(0);
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const sourceRef = useRef(source);
  sourceRef.current = source;
  useEffect(() => {
    let disposed = false,
      owned: PDFDocumentProxy | undefined;
    void sourceRef
      .current()
      .then((bytes) => loadPdfDocument(bytes))
      .then((next) => {
        if (disposed) void destroyPdfDocument(next);
        else {
          owned = next;
          setDoc(next);
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      if (owned) void destroyPdfDocument(owned);
    };
  }, []);
  let selected: number[] = [];
  try {
    if (pages.trim()) selected = parsePages(pages, count).map((n) => n + 1);
  } catch {
    /* Keep partial input editable. */
  }
  return (
    <section className="page-choices">
      <strong>{label}</strong>
      <div className="page-picker">
        {Array.from({ length: Math.min(8, count - offset) }, (_, i) => offset + i + 1).map((n) => (
          <button
            key={n}
            type="button"
            aria-label={'Page ' + n}
            aria-pressed={selected.includes(n)}
            onClick={() =>
              setPages(
                (selected.includes(n) ? selected.filter((v) => v !== n) : [...selected, n]).join(', '),
              )
            }
          >
            {doc && <Thumbnail doc={doc} number={n} />} {n}
          </button>
        ))}
      </div>
      {count > 8 && (
        <div>
          <button disabled={!offset} onClick={() => setOffset(offset - 8)}>
            Previous
          </button>{' '}
          {offset + 1}–{Math.min(count, offset + 8)} of {count}{' '}
          <button disabled={offset + 8 >= count} onClick={() => setOffset(offset + 8)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}
