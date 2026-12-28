import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Bold, GripVertical, Italic, Trash2, Underline } from 'lucide-react';
import { useAnnotationPopover } from './useAnnotationPopover';
import { pdfToScreen } from '../core/coords';
import type { EditorView } from 'prosemirror-view';
import { TextSelection } from 'prosemirror-state';
import { textRuns, textStyle } from '../core/textRuns';
import {
  applyFormat, createTextEditor, editorContent, editorState, runStyle, selectionStyle,
  type SelectionStyle,
} from './textEditor';
import {
  INK_COLORS,
  TEXT_FONT_SIZES,
  type TextStyleConfig,
  type TextAnnotation,
  type TextFontFamily,
  type ThemeMode,
} from '../types/annotations';

interface TextAnnotBoxProps {
  annot: TextAnnotation;
  pageHeightPt: number;
  pageWidthPt: number;
  marginPt?: number;
  zoom: number;
  theme: ThemeMode;
  isSelected: boolean;
  interactive: boolean;
  onSelect: (id: string) => void;
  onDeselect: () => void;
  onUpdate: (id: string, patch: Partial<TextAnnotation>) => void;
  onDelete: (id: string) => void;
  onDrawingStateChange: (active: boolean) => void;
}

export function TextAnnotBox({
  annot,
  pageHeightPt,
  pageWidthPt,
  marginPt = 0,
  zoom,
  theme,
  isSelected,
  interactive,
  onSelect,
  onDeselect,
  onUpdate,
  onDelete,
  onDrawingStateChange,
}: TextAnnotBoxProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const clickRef = useRef<{ left: number; top: number } | null>(null);
  const latest = useRef(annot);
  latest.current = annot;
  const synced = useRef<Pick<TextAnnotation, 'text' | 'runs'>>(annot);
  const [overflows, setOverflows] = useState(false);
  const [active, setActive] = useState<SelectionStyle>(() => textStyle(annot));
  const [dragOffsetPx, setDragOffsetPx] = useState<{ dx: number; dy: number } | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    resize: boolean;
  } | null>(null);

  const resize = dragStartRef.current?.resize;
  const screenPos = pdfToScreen(annot.x, annot.y, pageHeightPt, zoom);
  const leftPx = screenPos.x + (resize ? 0 : dragOffsetPx?.dx ?? 0);
  const topPx = screenPos.y + (resize ? 0 : dragOffsetPx?.dy ?? 0);
  const rightEdge = annot.x < 0 ? 0 : annot.x >= pageWidthPt ? pageWidthPt + marginPt : pageWidthPt;
  const resizedWidth = (dx: number) => Math.max(60, Math.min(rightEdge - annot.x, annot.width + dx / zoom));
  const widthPx = (resize ? resizedWidth(dragOffsetPx?.dx ?? 0) : Math.max(60, annot.width)) * zoom;

  const format = (patch: Partial<TextStyleConfig>) => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch(applyFormat(view.state, textStyle(latest.current), patch));
    view.focus();
  };

  useLayoutEffect(() => {
    if (!isSelected || !hostRef.current) return;
    const initial = latest.current;
    synced.current = initial;
    const view = createTextEditor(hostRef.current, initial, (editor, tr) => {
      const state = editor.state.apply(tr);
      editor.updateState(state);
      const fallback = textStyle(latest.current);
      setActive(selectionStyle(state, fallback));
      if (tr.docChanged) {
        const patch = editorContent(state, fallback);
        synced.current = patch;
        onUpdate(initial.id, patch);
      }
    }, key => {
      const state = viewRef.current!.state;
      format({ [key]: !selectionStyle(state, latest.current)[key] });
    });
    viewRef.current = view;
    setActive(selectionStyle(view.state, textStyle(initial)));
    const click = clickRef.current;
    clickRef.current = null;
    if (click) {
      // The locked preview can be taller than the scrollable editing area.
      const host = hostRef.current;
      const bounds = host.getBoundingClientRect();
      if (click.top > bounds.bottom) {
        host.scrollTop = click.top - bounds.top - bounds.height / 2;
        click.top -= host.scrollTop;
      }
      const pos = view.posAtCoords(click)?.pos;
      if (pos) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)).scrollIntoView());
    }
    view.focus();
    return () => {
      viewRef.current = null;
      view.destroy();
    };
  }, [isSelected, onUpdate]);

  useLayoutEffect(() => {
    const editor = viewRef.current?.dom;
    if (!isSelected || !editor) return;
    const observer = new ResizeObserver(() => {
      setOverflows(editor.offsetHeight > Math.ceil((annot.y - 6) * zoom));
    });
    observer.observe(editor);
    return () => observer.disconnect();
  }, [isSelected, annot.y, zoom, onUpdate]);

  // Toolbar undo/redo may replace this annotation while the editor is open.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || (synced.current.text === annot.text && synced.current.runs === annot.runs)) return;
    synced.current = annot;
    view.updateState(editorState(annot));
    setActive(selectionStyle(view.state, textStyle(annot)));
  }, [annot]);

  useEffect(() => () => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setDragOffsetPx(null);
    onDrawingStateChange(false);
  }, [isSelected, interactive, onDrawingStateChange]);

  const handleDragPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !interactive || dragStartRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      resize: e.currentTarget.classList.contains('text-width-handle'),
    };
    onDrawingStateChange(true);
    setDragOffsetPx({ dx: 0, dy: 0 });
  };

  const handleDragPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || dragStartRef.current.pointerId !== e.pointerId) return;
    setDragOffsetPx({
      dx: e.clientX - dragStartRef.current.startClientX,
      dy: e.clientY - dragStartRef.current.startClientY,
    });
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!dragStartRef.current || dragStartRef.current.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const { resize, startClientX } = dragStartRef.current;
    const dxPx = e.clientX - startClientX;
    const dxPt = dxPx / zoom;
    const dyPt = (e.clientY - dragStartRef.current.startClientY) / zoom;
    dragStartRef.current = null;
    setDragOffsetPx(null);

    onDrawingStateChange(false);
    if (cancelled) return;
    if (resize) {
      const width = resizedWidth(dxPx);
      if (Math.abs(width - annot.width) > 0.25) onUpdate(annot.id, { width });
    } else if (Math.abs(dxPt) > 0.25 || Math.abs(dyPt) > 0.25) {
      const nextX = Math.max(-marginPt, Math.min(pageWidthPt + marginPt - annot.width, annot.x + dxPt));
      const nextY = Math.max(20, Math.min(pageHeightPt, annot.y - dyPt));
      onUpdate(annot.id, { x: nextX, y: nextY });
    }
  };

  const isInMargin = annot.x < -1 || annot.x + annot.width > pageWidthPt + 1;
  const dragProps = {
    onPointerDown: handleDragPointerDown,
    onPointerMove: handleDragPointerMove,
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => finishDrag(e, false),
    onPointerCancel: (e: ReactPointerEvent<HTMLDivElement>) => finishDrag(e, true),
    onLostPointerCapture: (e: ReactPointerEvent<HTMLDivElement>) => finishDrag(e, true),
  };
  const barRef = useAnnotationPopover(isSelected, true, dragOffsetPx !== null);

  return (
    <div
      data-theme={theme}
      className={`text-annot-box ${isSelected ? 'selected' : ''} ${isInMargin ? 'in-margin' : ''}`}
      style={{
        '--text-zoom': zoom,
        '--text-room': `${Math.max(annot.fontSize * 1.32, annot.y - 6) * zoom}px`,
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: `${widthPx}px`,
        pointerEvents: interactive ? 'auto' : 'none',
      } as CSSProperties}
      onMouseDown={e => e.stopPropagation()}
      onMouseUp={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onKeyDown={e => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onDeselect();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (interactive && !isSelected) {
          clickRef.current = { left: e.clientX, top: e.clientY };
          onSelect(annot.id);
        }
      }}
    >
      {isSelected && (
        <>
          <div
            ref={barRef}
            className="text-format-bar"
            role="group"
            aria-label="Format text"
            onMouseDown={(e) => {
              // Buttons keep the caret in the editor. Native selects need their default action.
              if (!(e.target as Element).closest('select')) e.preventDefault();
            }}
          >
            <div className="text-annot-handle" title="Drag to move text" {...dragProps}>
              <GripVertical size={16} />
            </div>
            <button
              type="button"
              className={`fmt-btn ${active.bold ? 'active' : ''}`}
              aria-label="Bold"
              aria-pressed={active.bold}
              title="Bold (Ctrl+B)"
              onClick={() => format({ bold: !active.bold })}
            >
              <Bold size={13} />
            </button>
            <button
              type="button"
              className={`fmt-btn ${active.italic ? 'active' : ''}`}
              aria-label="Italic"
              aria-pressed={active.italic}
              title="Italic (Ctrl+I)"
              onClick={() => format({ italic: !active.italic })}
            >
              <Italic size={13} />
            </button>
            <button
              type="button"
              className={`fmt-btn ${active.underline ? 'active' : ''}`}
              aria-label="Underline"
              aria-pressed={active.underline}
              title="Underline (Ctrl+U)"
              onClick={() => format({ underline: !active.underline })}
            >
              <Underline size={13} />
            </button>

            <div className="popover-divider" />

            <select
              aria-label="Text font family"
              className="fmt-select"
              value={active.mixedFamily ? '' : active.fontFamily}
              onChange={(e) =>
                format({ fontFamily: e.target.value as TextFontFamily })
              }
            >
              {active.mixedFamily && <option disabled value="">Mixed</option>}
              <option value="sans">Sans</option>
              <option value="serif">Serif</option>
              <option value="mono">Mono</option>
            </select>

            <select
              aria-label="Text font size"
              className="fmt-select"
              value={active.mixedSize ? '' : active.fontSize}
              onChange={(e) =>
                format({ fontSize: Number.parseFloat(e.target.value) })
              }
            >
              {active.mixedSize && <option disabled value="">Mixed</option>}
              {!TEXT_FONT_SIZES.includes(active.fontSize) && (
                <option value={active.mixedSize ? '' : active.fontSize}>{active.fontSize}pt</option>
              )}
              {TEXT_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}pt
                </option>
              ))}
            </select>

            <div className="popover-divider" />

            <div className="fmt-swatches">
              {INK_COLORS.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`color-swatch small ${
                    !active.mixedColor && active.color.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                  title={swatch.name}
                  aria-label={swatch.name}
                  onClick={() => format({ color: swatch.hex })}
                />
              ))}
            </div>

            <div className="popover-divider" />

            <button
              type="button"
              className="fmt-btn danger"
              title="Delete text box"
              onClick={() => onDelete(annot.id)}
            >
              <Trash2 size={13} />
            </button>
            {overflows && (
              <span className="text-overflow-notice" role="status">
                Text extends past the page. Move the box up or widen it.
              </span>
            )}
          </div>

          <div
            ref={hostRef}
            className={`text-annot-content ${annot.text ? '' : 'empty'}`}
            style={{ ...runStyle(annot), textDecoration: 'none' }}
          />
          <div className="text-width-handle" title="Drag to resize text width" {...dragProps} />
        </>
      )}

      {!isSelected && (
        <div className="text-annot-content text-annot-display" style={{ ...runStyle(annot), textDecoration: 'none' }}>
          {textRuns(annot).map(({ end, style }, i) => (
            <span className="text-run" style={runStyle(style)} key={end}>
              {annot.text.slice(annot.runs?.[i - 1]?.end ?? 0, end)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
