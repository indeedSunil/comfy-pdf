import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Grid2X2, Hand, Scan, FileInput } from 'lucide-react';
import { clampZoom, type PdfPoint } from '../core/coords';
import { translate } from '../core/board';
import { paperStyle, type Paper } from '../core/paper';
import type { Annotation, TextAnnotation } from '../types/annotations';
import { PdfPageView } from './PdfPageView';
import type { PdfViewportProps } from './PdfViewport';
import { SelectionPopover, type PopoverState } from './SelectionPopover';

type Props = PdfViewportProps & {
  board?: Paper;
  camera?: PdfPoint;
  onCamera: (point: PdfPoint) => void;
  onImportPdf: () => void;
  onPaper: () => void;
  onFitBoard: () => void;
};
const noop = () => {};
const padding = 256;

// Slide a viewport-sized sheet through unbounded world coordinates. Rebase only
// after a half-window of overscan so ordinary pans can reuse the ink SVG cache.
export function Whiteboard(props: Props) {
  const { board, camera, onCamera, zoom, onZoomChange, toolMode, onUpdateText, dropTargetResolverRef } =
    props;
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [hand, setHand] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [shape, setShape] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const pointers = useRef(new Map<number, PdfPoint>());
  const moved = useRef(false);
  const drawing = useRef(false);
  const setDrawing = useCallback(
    (active: boolean) => {
      drawing.current = active;
      props.onDrawingStateChange(active);
    },
    [props.onDrawingStateChange]
  );

  const cx = camera?.x ?? 0,
    cy = camera?.y ?? 0;
  const w = size.w + padding * 2,
    h = size.h + padding * 2;
  const ax = Math.round((cx * zoom) / padding) * padding;
  const ay = Math.round((cy * zoom) / padding) * padding;
  const x = (ax - w / 2) / zoom,
    y = (ay - h / 2) / zoom;
  const projection = useMemo(() => {
    const cache = new WeakMap<Annotation, Annotation>();
    return (item: Annotation) => {
      let local = cache.get(item);
      if (!local) {
        local = translate(item, -x, -y);
        cache.set(item, local);
      }
      return local;
    };
  }, [x, y]);
  const fromWorld = useMemo(() => props.annotations.filter(a => a.type !== 'image' || a.id === image ||
    (a.x <= x + w / zoom && a.x + a.width >= x && a.y >= y && a.y - a.height <= y + h / zoom)).map(projection), [props.annotations, projection, image, x, y, w, h, zoom]);
  const updateText = useCallback(
    (id: string, patch: Partial<TextAnnotation>) => {
      onUpdateText(id, {
        ...patch,
        ...(patch.x == null ? {} : { x: patch.x + x }),
        ...(patch.y == null ? {} : { y: patch.y + y }),
      });
    },
    [onUpdateText, x, y]
  );
  const selectText = (id: string | null) => {
    const previous = props.annotations.find((a) => a.id === text);
    if (previous?.type === 'text' && previous.id !== id && !previous.text.trim())
      props.onDeleteText(previous.id);
    setText(id);
  };
  const clear = () => {
    selectText(null);
    setNote(null);
    setShape(null);
    setImage(null);
    setPopover(null);
  };
  useEffect(() => {
    setHand(false);
    if (toolMode !== 'select') clear();
  }, [toolMode]);
  useEffect(() => {
    if (props.imageSelectionRequest) setImage(props.imageSelectionRequest.id);
  }, [props.imageSelectionRequest]);
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = root.current!;
    const at = (clientX: number, clientY: number, scale: number) => {
      const rect = el.getBoundingClientRect();
      return {
        x: (clientX - rect.left - rect.width / 2) / scale,
        y: (rect.height / 2 - clientY + rect.top) / scale,
      };
    };
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest('textarea,.text-annot-box,.sticky-note-card,dialog')) return;
      e.preventDefault();
      if (drawing.current) return;
      setPopover(null);
      if (e.ctrlKey || e.metaKey) {
        const next = clampZoom(zoom * Math.exp(-e.deltaY * 0.005));
        const before = at(e.clientX, e.clientY, zoom),
          after = at(e.clientX, e.clientY, next);
        onCamera({ x: cx + before.x - after.x, y: cy + before.y - after.y });
        onZoomChange(next);
      } else {
        onCamera({
          x: cx + (e.shiftKey ? e.deltaY : e.deltaX) / zoom,
          y: cy - (e.shiftKey ? 0 : e.deltaY) / zoom,
        });
      }
    };
    if (dropTargetResolverRef)
      dropTargetResolverRef.current = (clientX, clientY) => {
        const p = at(clientX, clientY, zoom);
        return { pageIndex: 0, dropCenterPdf: { x: cx + p.x, y: cy + p.y } };
      };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      if (dropTargetResolverRef) dropTargetResolverRef.current = null;
    };
  }, [zoom, cx, cy, onCamera, onZoomChange, dropTargetResolverRef]);

  if (!board) return null;
  return (
    <div
      className="viewport board"
      ref={root}
      tabIndex={0}
      onPointerDownCapture={(e) => {
        moved.current = false;
        const target = e.target as Element;
        if (target.closest('button,textarea,input,select,dialog,.selection-popover,.board-tools'))
          return;
        if (
          !hand &&
          e.button !== 1 &&
          (toolMode !== 'select' ||
            target.closest('.text-annot-box,.sticky-note-anchor,.image-annot-box,svg *'))
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        clear();
        target.setPointerCapture(e.pointerId);
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerMove={(e) => {
        const active = pointers.current;
        const prev = active.get(e.pointerId);
        if (!prev) return;
        const dx = e.clientX - prev.x,
          dy = e.clientY - prev.y;
        if (!dx && !dy) return;
        moved.current = true;
        const other = [...active.entries()].find(([id]) => id !== e.pointerId)?.[1];
        if (other) {
          const before = Math.hypot(prev.x - other.x, prev.y - other.y);
          const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
          if (before > 0 && after > 0) onZoomChange(clampZoom((zoom * after) / before));
        }
        onCamera({ x: cx - dx / zoom / active.size, y: cy + dy / zoom / active.size });
        active.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerUp={(e) => {
        pointers.current.delete(e.pointerId);
      }}
      onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
      onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
      onClickCapture={(e) => {
        if (moved.current || (hand && !(e.target as Element).closest('.board-tools'))) {
          moved.current = false;
          e.stopPropagation();
        }
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          clear();
          setHand(false);
        }
      }}
    >
      <div className="board-tools">
        <button className="icon-btn" title="Import PDF pages" aria-label="Import PDF pages" onClick={props.onImportPdf}>
          <FileInput size={16} />
        </button>
        <button
          className={'icon-btn ' + (hand ? 'active' : '')}
          aria-pressed={hand}
          title="Pan board"
          onClick={() => {
            clear();
            setHand(!hand);
          }}
        >
          <Hand size={16} />
        </button>
        <button className="icon-btn" title="Fit drawing" onClick={props.onFitBoard}>
          <Scan size={16} />
        </button>
        <button className="icon-btn" title="Change background" onClick={props.onPaper}>
          <Grid2X2 size={16} />
        </button>
      </div>
      {popover && (
        <SelectionPopover
          state={popover}
          onClose={() => setPopover(null)}
          onComment={props.onComment}
          onHighlightSelection={noop}
          onRecolorHighlight={(id, color) => {
            props.onRecolorHighlight(id, color);
            setPopover(null);
          }}
          onDeleteHighlight={(id) => {
            props.onDeleteHighlight(id);
            setPopover(null);
          }}
        />
      )}
      <div
        className={hand ? 'board-window hand' : 'board-window'}
        style={{ left: ax - cx * zoom - padding, top: cy * zoom - ay - padding }}
      >
        <PdfPageView
          {...props}
          pageNumber={1}
          widthPt={w / zoom}
          heightPt={h / zoom}
          marginPt={0}
          toolMode={hand ? 'select' : toolMode}
          showMarginGuides={false}
          theme="light"
          isVisible
          paperBackground={paperStyle(board, zoom, -x * zoom, (y + h / zoom) * zoom)}
          registerPageElement={noop}
          findQuery=""
          activeMatch={null}
          onRevealMatch={noop}
          annotations={fromWorld}
          onDrawingStateChange={setDrawing}
          openNoteId={note}
          onOpenNote={setNote}
          selectedShapeId={shape}
          onSelectShape={setShape}
          selectedTextId={text}
          onSelectText={selectText}
          selectedImageId={image}
          onSelectImage={setImage}
          selectedHighlightId={popover?.mode === 'highlight' ? popover.highlightId : null}
          onSelectHighlight={(a, anchorRect) =>
            setPopover({
              mode: 'highlight',
              highlightId: a.id,
              anchorRect,
              currentColor: a.color,
              comment: a.comment,
            })
          }
          onAddInk={(a) => props.onAddInk(translate(a, x, y))}
          onAddText={(a) => props.onAddText(translate(a, x, y))}
          onAddNote={(a) => props.onAddNote(translate(a, x, y))}
          onAddShape={(a) => props.onAddShape(translate(a, x, y))}
          onUpdateText={updateText}
          onUpdateNote={(id, patch) =>
            props.onUpdateNote(id, {
              ...patch,
              ...(patch.x == null ? {} : { x: patch.x + x }),
              ...(patch.y == null ? {} : { y: patch.y + y }),
            })
          }
          onUpdateImage={(id, patch) =>
            props.onUpdateImage(id, {
              ...patch,
              ...(patch.x == null ? {} : { x: patch.x + x }),
              ...(patch.y == null ? {} : { y: patch.y + y }),
            })
          }
          onUpdateShape={(id, patch) => {
            const a = fromWorld.find((a) => a.id === id);
            if (a?.type === 'shape') props.onUpdateShape(id, translate({ ...a, ...patch }, x, y));
          }}
          onPartialErase={(page, points, radius, gesture) =>
            props.onPartialErase(
              page,
              points.map((p) => ({ ...p, x: p.x + x, y: p.y + y })),
              radius,
              gesture
            )
          }
          onAreaHighlight={(pageIndex, quad) =>
            props.onAddHighlights([
              translate(
                {
                  id: crypto.randomUUID(),
                  type: 'highlight',
                  pageIndex,
                  quads: [quad],
                  color: props.highlightColor,
                  opacity: 0.42,
                  createdByApp: true,
                },
                x,
                y
              ),
            ])
          }
        />
      </div>
    </div>
  );
}
