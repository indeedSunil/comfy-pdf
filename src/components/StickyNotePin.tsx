import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { StickyNote, Trash2, X } from 'lucide-react';
import { pdfToScreen } from '../core/coords';
import { NOTE_COLORS, type NoteAnnotation } from '../types/annotations';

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
}: StickyNotePinProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState<{ dx: number; dy: number } | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
  } | null>(null);

  const screenPos = pdfToScreen(annot.x, annot.y, pageHeightPt, zoom);
  const leftPx = screenPos.x + (dragOffsetPx?.dx ?? 0);
  const topPx = screenPos.y + (dragOffsetPx?.dy ?? 0);
  const pageRightPx = (pageWidthPt + marginPt) * zoom;
  const openLeft = leftPx > pageRightPx - 245;

  useEffect(() => {
    if (isOpen && textareaRef.current) {
      textareaRef.current.focus({ preventScroll: true });
    }
  }, [isOpen]);

  const handlePinPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !interactive) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
    };
    setDragOffsetPx({ dx: 0, dy: 0 });
  };

  const handlePinPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    const dx = e.clientX - start.startClientX;
    const dy = e.clientY - start.startClientY;
    if (Math.hypot(dx, dy) > 4) {
      start.moved = true;
    }
    setDragOffsetPx({ dx, dy });
  };

  const handlePinPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const dxPt = (e.clientX - start.startClientX) / zoom;
    const dyPt = (e.clientY - start.startClientY) / zoom;
    const wasMoved = start.moved;
    dragStartRef.current = null;
    setDragOffsetPx(null);

    if (wasMoved) {
      const nextX = Math.max(-marginPt + 4, Math.min(pageWidthPt + marginPt - 28, annot.x + dxPt));
      const nextY = Math.max(28, Math.min(pageHeightPt - 4, annot.y - dyPt));
      onUpdate(annot.id, { x: nextX, y: nextY });
    } else if (isOpen) {
      onClose();
    } else {
      onOpen(annot.id);
    }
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
        onPointerDown={handlePinPointerDown}
        onPointerMove={handlePinPointerMove}
        onPointerUp={handlePinPointerUp}
        onPointerCancel={handlePinPointerUp}
      >
        <StickyNote size={14} color="#1f2328" />
      </button>

      {isOpen && (
        <div
          className={`sticky-note-card ${openLeft ? 'align-left' : ''}`}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="sticky-note-header" style={{ backgroundColor: annot.color }}>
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
                className="sticky-icon-btn"
                title="Delete note"
                onClick={() => onDelete(annot.id)}
              >
                <Trash2 size={13} />
              </button>
              <button
                type="button"
                className="sticky-icon-btn"
                title="Close note"
                onClick={onClose}
              >
                <X size={14} />
              </button>
            </div>
          </div>

          <textarea
            ref={textareaRef}
            className="sticky-note-textarea"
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
