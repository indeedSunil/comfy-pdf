import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { moveMatch, searchPdf, type FindMatch, type SearchProgress } from '../core/pdfSearch';

interface PdfFindBarProps {
  pdfDoc: PDFDocumentProxy;
  focusRequest: number;
  onMatch: (match: FindMatch | null) => void;
  onClose: () => void;
}

export function PdfFindBar({ pdfDoc, focusRequest, onMatch, onClose }: PdfFindBarProps) {
  const input = useRef<HTMLInputElement>(null);
  const cache = useRef(new Map<number, string>());
  const [value, setValue] = useState('');
  const [progress, setProgress] = useState<SearchProgress | null>(null);
  const [current, setCurrent] = useState(0);
  const query = value.trim();

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    onMatch(null);
    setProgress(null);
    setCurrent(0);
    if (!query) return;
    const controller = new AbortController();
    let found = false;
    const timer = window.setTimeout(() => {
      void searchPdf(pdfDoc, query, cache.current, controller.signal, result => {
        setProgress(result);
        if (!found && result.total) {
          found = true;
          onMatch({ query, page: result.pages[0].page, index: 0 });
        }
      });
    }, 180);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [pdfDoc, query, onMatch]);

  const total = progress?.total ?? 0;
  const busy = query && progress?.scanned !== pdfDoc.numPages;
  const status = total ? `${current + 1} of ${total}${busy ? '+' : ''}`
    : !query ? '' : busy ? 'Searching…' : 'No matches';

  function move(step: number) {
    const target = progress && moveMatch(progress, current, step);
    if (!target) return;
    setCurrent(target.next);
    onMatch({ query, page: target.page, index: target.index });
  }

  return (
    <div
      className="pdf-find"
      role="search"
      aria-label="Find in PDF"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <Search size={16} aria-hidden="true" />
      <input
        ref={input}
        aria-label="Find in PDF"
        placeholder="Find in PDF"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint="search"
        value={value}
        onChange={event => setValue(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            move(event.shiftKey ? -1 : 1);
          }
        }}
      />
      <span role="status">
        {status}
        {!!progress?.skipped && ` · ${progress.skipped} skipped`}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        disabled={!total}
        onClick={() => move(-1)}
      >
        <ChevronUp size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Next match"
        title="Next match (Enter)"
        disabled={!total}
        onClick={() => move(1)}
      >
        <ChevronDown size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Close find"
        title="Close find (Esc)"
        onClick={onClose}
      >
        <X size={16} />
      </button>
    </div>
  );
}
