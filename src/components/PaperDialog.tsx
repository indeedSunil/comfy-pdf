import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FilePlus2, FolderOpen, Presentation, X } from 'lucide-react';
import {
  defaultPaper,
  paperStyle,
  patterns,
  type Paper,
  type Pattern,
  type InsertedPage,
} from '../core/paper';
import type { PageSizePt } from '../core/pdfLoader';

export function EditorDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="editor-dialog"
      aria-label={title}
      ref={ref}
      onCancel={event => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section>
        <header>
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        {children}
      </section>
    </dialog>
  );
}

export function NewTabDialog({
  onOpen,
  onPaper,
  onBoard,
  onClose,
}: {
  onOpen: () => void;
  onPaper: () => void;
  onBoard: () => void;
  onClose: () => void;
}) {
  return (
    <EditorDialog title="New tab" onClose={onClose}>
      <div className="new-tab-choices">
        <button onClick={onOpen}>
          <FolderOpen size={19} />
          Open PDF…
        </button>
        <button onClick={onPaper}>
          <FilePlus2 size={19} />
          New PDF
        </button>
        <button onClick={onBoard}>
          <Presentation size={19} />
          Infinite whiteboard
        </button>
      </div>
    </EditorDialog>
  );
}

const sizes = { A4: [595.28, 841.89], Letter: [612, 792], A5: [419.53, 595.28] };
export function PaperDialog({
  pages,
  current, background,
  board,
  onApply,
  onClose,
}: {
  background?:Paper;
  pages?: PageSizePt[];
  current: number;
  board?: Paper;
  onApply: (page: InsertedPage) => void;
  onClose: () => void;
}) {
  const [paper, setPaper] = useState(background ?? board ?? defaultPaper);
  const [size, setSize] = useState(pages ? 'Match page' : 'A4');
  const [landscape, setLandscape] = useState(false);
  const [position, setPosition] = useState(String(current));
  const [before, setBefore] = useState(false);
  const number = Number(position);
  const page = pages?.[number - 1];
  const [w, h] =
    size === 'Match page'
      ? [page?.widthPt ?? 595, page?.heightPt ?? 842]
      : sizes[size as keyof typeof sizes];
  const title = background?'Page background':board ? 'Board background' : pages ? 'Insert page' : 'New PDF';
  const valid = !pages || (Number.isInteger(number) && !!page);
  return (
    <EditorDialog title={title} onClose={onClose}>
      <label>Paper color<input type="color" value={paper.color??'#ffffff'} onChange={e=>setPaper({...paper,color:e.target.value})}/></label>
      <div className="paper-options">
        {(Object.keys(patterns) as Pattern[]).map((pattern) => (
          <button
            key={pattern}
            aria-pressed={paper.pattern === pattern}
            onClick={() => setPaper({ ...paper, pattern })}
          >
            <span style={paperStyle({ ...paper, pattern }, 0.58)} />
            {patterns[pattern]}
          </button>
        ))}
      </div>
      {paper.pattern !== 'blank' && (
        <>
          <label>
            Spacing{' '}
            <input
              type="range"
              min="12"
              max="60"
              value={paper.gap}
              onChange={(e) => setPaper({ ...paper, gap: +e.target.value })}
            />
            <output>{paper.gap} pt</output>
          </label>
          <label>
            Density{' '}
            <select
              value={paper.density}
              onChange={(e) => setPaper({ ...paper, density: +e.target.value })}
            >
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>
          </label>
          <label>
            Opacity{' '}
            <input
              type="range"
              min="5"
              max="100"
              value={paper.opacity}
              onChange={(e) => setPaper({ ...paper, opacity: +e.target.value })}
            />
            <output>{paper.opacity}%</output>
          </label>
        </>
      )}
      {!board && !background && (
        <>
          <label>
            Page size{' '}
            <select
              value={size}
              onChange={(e) => {
                setSize(e.target.value);
                setLandscape(false);
              }}
            >
              {pages && <option>Match page</option>}
              {Object.keys(sizes).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {size !== 'Match page' && (
            <label>
              Orientation{' '}
              <select
                value={landscape ? 'Landscape' : 'Portrait'}
                onChange={(e) => setLandscape(e.target.value === 'Landscape')}
              >
                <option>Portrait</option>
                <option>Landscape</option>
              </select>
            </label>
          )}
          {pages && (
            <div className="paper-location">
              <select
                aria-label="Insert position"
                onChange={(e) => setBefore(e.target.value === 'Before')}
              >
                <option>After</option>
                <option>Before</option>
              </select>
              <label>
                page{' '}
                <input
                  type="number"
                  min={1}
                  max={pages.length}
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                />
              </label>{' '}
              of {pages.length}
            </div>
          )}
        </>
      )}
      <footer>
        <button className="icon-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          className="icon-btn primary"
          disabled={!valid}
          onClick={() =>
            onApply({
              paper,
              matchIndex: size === 'Match page' ? number - 1 : undefined,
              index: pages ? number - Number(before) : 0,
              widthPt: landscape ? h : w,
              heightPt: landscape ? w : h,
            })
          }
        >
          {board || background ? 'Apply' : pages ? 'Insert page' : 'Create PDF'}
        </button>
      </footer>
    </EditorDialog>
  );
}
