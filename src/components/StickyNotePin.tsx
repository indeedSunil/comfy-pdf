import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { GripVertical, MessageSquareText, Trash2, X } from 'lucide-react';
import { FontControls } from './FontControls';
import { useAnnotationPopover } from './useAnnotationPopover';
import { pdfToScreen } from '../core/coords';
import { DEFAULT_NOTE_FONT, NOTE_COLORS, TEXT_FONT_STACKS, type NoteAnnotation } from '../types/annotations';

interface StickyNotePinProps {
  annot: NoteAnnotation;
  pageWidthPt: number;
  pageHeightPt: number;
  marginPt?: number;
  zoom: number;
  isOpen: boolean;
  interactive: boolean;
  onOpen: (id: string) => void;
  onClose: () => void;
  onUpdate: (id: string, patch: Partial<NoteAnnotation>) => void;
  onDelete: (id: string) => void;
  onDrawingStateChange: (active: boolean) => void;
}

export function StickyNotePin({
  annot,
  pageWidthPt,
  pageHeightPt,
  marginPt = 0,
  zoom,
  isOpen,
  interactive,
  onOpen,
  onClose,
  onUpdate,
  onDelete,
  onDrawingStateChange,
}: StickyNotePinProps) {
  const fontFamily = annot.fontFamily ?? DEFAULT_NOTE_FONT.fontFamily;
  const fontSize = annot.fontSize ?? DEFAULT_NOTE_FONT.fontSize;
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState<{ dx: number; dy: number } | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    toggleOnClick: boolean;
  } | null>(null);

  const screenPos = pdfToScreen(annot.x, annot.y, pageHeightPt, zoom);
  const leftPx = screenPos.x + (dragOffsetPx?.dx ?? 0);
  const topPx = screenPos.y + (dragOffsetPx?.dy ?? 0);
  const cardRef = useAnnotationPopover(isOpen, false, dragOffsetPx !== null);

  useEffect(() => () => {
    if (!dragStartRef.current) return;
    dragStartRef.current = null;
    setDragOffsetPx(null);
    onDrawingStateChange(false);
  }, [interactive, isOpen, onDrawingStateChange]);

  useEffect(() => {
    if (isOpen && textareaRef.current) {
      textareaRef.current.focus({ preventScroll: true });
    }
  }, [isOpen]);

  const beginDrag = (e: ReactPointerEvent<HTMLElement>, toggleOnClick: boolean) => {
    if (e.button !== 0 || !interactive || dragStartRef.current) return;
    if (!toggleOnClick && (e.target as Element).closest('button')) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      toggleOnClick,
    };
    onDrawingStateChange(true);
  };

  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.startClientX;
    const dy = e.clientY - start.startClientY;
    if (!start.moved && Math.hypot(dx, dy) <= 4) return;
    start.moved = true;
    setDragOffsetPx({ dx, dy });
  };

  const endDrag = (e: ReactPointerEvent<HTMLElement>, cancelled = false) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    dragStartRef.current = null;
    setDragOffsetPx(null);
    onDrawingStateChange(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (cancelled) return;
    const dxPt = (e.clientX - start.startClientX) / zoom;
    const dyPt = (e.clientY - start.startClientY) / zoom;
    if (start.moved || Math.hypot(dxPt, dyPt) * zoom > 4) {
      const nextX = Math.max(-marginPt + 4, Math.min(pageWidthPt + marginPt - 28, annot.x + dxPt));
      const nextY = Math.max(28, Math.min(pageHeightPt - 4, annot.y - dyPt));
      if (nextX !== annot.x || nextY !== annot.y) onUpdate(annot.id, { x: nextX, y: nextY });
    } else if (start.toggleOnClick) {
      if (isOpen) onClose();
      else onOpen(annot.id);
    }
  };

  const dragEvents = {
    onPointerMove: moveDrag,
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => endDrag(e),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => endDrag(e, true),
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => endDrag(e, true),
  };

  return (
    <div
      className={`sticky-note-anchor ${isOpen ? 'open' : ''}`}
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        pointerEvents: interactive ? 'auto' : 'none',
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className="sticky-note-pin"
        style={{ backgroundColor: annot.color }}
        title={annot.text ? annot.text : 'Sticky Note (click to edit, drag to move)'}
        aria-label="Sticky note"
        aria-expanded={isOpen}
        onPointerDown={(e) => beginDrag(e, true)}
        {...dragEvents}
        onClick={(e) => {
          if (e.detail === 0) {
            if (isOpen) onClose();
            else onOpen(annot.id);
          }
        }}
      >
        <MessageSquareText size={16} />
      </button>

      {isOpen && (
        <div ref={cardRef} className="sticky-note-card">
          <div
            className="sticky-note-header"
            title="Drag to move note"
            onPointerDown={(e) => beginDrag(e, false)}
            {...dragEvents}
          >
            <GripVertical size={16} aria-hidden="true" />
            <div className="fmt-swatches">
              {NOTE_COLORS.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  className={`color-swatch small ${
                    annot.color.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                  title={swatch.name}
                  aria-label={`Note color ${swatch.name}`}
                  onClick={() => onUpdate(annot.id, { color: swatch.hex })}
                />
              ))}
            </div>

            <div className="sticky-note-actions">
              <button
                type="button"
                className="sticky-icon-btn danger"
                title="Delete note"
                onClick={() => onDelete(annot.id)}
              >
                <Trash2 size={15} />
              </button>
              <button
                type="button"
                className="sticky-icon-btn"
                title="Close note"
                onClick={onClose}
              >
                <X size={16} />
              </button>
            </div>
          </div>

          <FontControls
            familyLabel="Note font family"
            sizeLabel="Note font size"
            family={fontFamily}
            size={fontSize}
            onChange={patch => onUpdate(annot.id, patch)}
            focusEditor={() => textareaRef.current?.focus({ preventScroll: true })}
          />
          <textarea
            ref={textareaRef}
            style={{ fontFamily: TEXT_FONT_STACKS[fontFamily], fontSize: `${fontSize}pt` }}
            className="sticky-note-textarea"
            aria-label="Note text"
            placeholder="Write a sticky note…"
            value={annot.text}
            rows={4}
            onChange={(e) => onUpdate(annot.id, { text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose();
              }
            }}
          />
        </div>
      )}
    </div>
  );
}
