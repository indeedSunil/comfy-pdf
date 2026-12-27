import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Bold, GripHorizontal, Italic, Trash2, Underline } from 'lucide-react';
import { pdfToScreen } from '../core/coords';
import { resolveMarginTextColor } from '../core/preferences';
import {
  INK_COLORS,
  TEXT_FONT_SIZES,
  TEXT_FONT_STACKS,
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
}: TextAnnotBoxProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState<{ dx: number; dy: number } | null>(null);
  const dragStartRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
  } | null>(null);

  const screenPos = pdfToScreen(annot.x, annot.y, pageHeightPt, zoom);
  const leftPx = screenPos.x + (dragOffsetPx?.dx ?? 0);
  const topPx = screenPos.y + (dragOffsetPx?.dy ?? 0);
  const widthPx = Math.max(60 * zoom, annot.width * zoom);

  useEffect(() => {
    if (isSelected && textareaRef.current) {
      const el = textareaRef.current;
      el.focus({ preventScroll: true });
      const len = el.value.length;
      el.setSelectionRange(len, len);
    }
  }, [isSelected]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(24, el.scrollHeight)}px`;
  }, [annot.text, annot.fontSize, annot.fontFamily, annot.bold, annot.italic, zoom, isSelected]);

  const handleDragPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
    };
    setDragOffsetPx({ dx: 0, dy: 0 });
  };

  const handleDragPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || dragStartRef.current.pointerId !== e.pointerId) return;
    setDragOffsetPx({
      dx: e.clientX - dragStartRef.current.startClientX,
      dy: e.clientY - dragStartRef.current.startClientY,
    });
  };

  const handleDragPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || dragStartRef.current.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const dxPt = (e.clientX - dragStartRef.current.startClientX) / zoom;
    const dyPt = (e.clientY - dragStartRef.current.startClientY) / zoom;
    dragStartRef.current = null;
    setDragOffsetPx(null);

    if (Math.abs(dxPt) > 0.25 || Math.abs(dyPt) > 0.25) {
      const nextX = Math.max(-marginPt, Math.min(pageWidthPt + marginPt - 40, annot.x + dxPt));
      const nextY = Math.max(20, Math.min(pageHeightPt, annot.y - dyPt));
      onUpdate(annot.id, { x: nextX, y: nextY });
    }
  };

  const handleTextareaKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!annot.text.trim()) {
        onDelete(annot.id);
      } else {
        onDeselect();
      }
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;

    const k = e.key.toLowerCase();
    if (k === 'b') {
      e.preventDefault();
      onUpdate(annot.id, { bold: !annot.bold });
    } else if (k === 'i') {
      e.preventDefault();
      onUpdate(annot.id, { italic: !annot.italic });
    } else if (k === 'u') {
      e.preventDefault();
      onUpdate(annot.id, { underline: !annot.underline });
    }
  };

  const isInMargin = annot.x < -1 || annot.x + annot.width > pageWidthPt + 1;
  const displayColor = isInMargin ? resolveMarginTextColor(annot.color, theme) : annot.color;

  const textStyle = {
    fontFamily: TEXT_FONT_STACKS[annot.fontFamily],
    fontSize: `${annot.fontSize * zoom}px`,
    lineHeight: '1.32',
    color: displayColor,
    fontWeight: annot.bold ? 700 : 400,
    fontStyle: annot.italic ? 'italic' : 'normal',
    textDecoration: annot.underline ? 'underline' : 'none',
  };

  const flipFormatBarBelow = topPx < 56;

  return (
    <div
      className={`text-annot-box ${isSelected ? 'selected' : ''} ${isInMargin ? 'in-margin' : ''}`}
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: `${widthPx}px`,
        pointerEvents: interactive ? 'auto' : 'none',
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (interactive && !isSelected) {
          onSelect(annot.id);
        }
      }}
    >
      {isSelected && (
        <>
          <div
            className={`text-format-bar ${flipFormatBarBelow ? 'below' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <button
              type="button"
              className={`fmt-btn ${annot.bold ? 'active' : ''}`}
              title="Bold (Ctrl+B)"
              onClick={() => onUpdate(annot.id, { bold: !annot.bold })}
            >
              <Bold size={13} />
            </button>
            <button
              type="button"
              className={`fmt-btn ${annot.italic ? 'active' : ''}`}
              title="Italic (Ctrl+I)"
              onClick={() => onUpdate(annot.id, { italic: !annot.italic })}
            >
              <Italic size={13} />
            </button>
            <button
              type="button"
              className={`fmt-btn ${annot.underline ? 'active' : ''}`}
              title="Underline (Ctrl+U)"
              onClick={() => onUpdate(annot.id, { underline: !annot.underline })}
            >
              <Underline size={13} />
            </button>

            <div className="popover-divider" />

            <select
              aria-label="Text font family"
              className="fmt-select"
              value={annot.fontFamily}
              onChange={(e) =>
                onUpdate(annot.id, { fontFamily: e.target.value as TextFontFamily })
              }
            >
              <option value="sans">Sans</option>
              <option value="serif">Serif</option>
              <option value="mono">Mono</option>
            </select>

            <select
              aria-label="Text font size"
              className="fmt-select"
              value={annot.fontSize}
              onChange={(e) =>
                onUpdate(annot.id, { fontSize: Number.parseFloat(e.target.value) })
              }
            >
              {!TEXT_FONT_SIZES.includes(annot.fontSize) && (
                <option value={annot.fontSize}>{annot.fontSize}pt</option>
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
                    annot.color.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''
                  }`}
                  style={{ backgroundColor: swatch.hex }}
                  title={swatch.name}
                  aria-label={swatch.name}
                  onClick={() => onUpdate(annot.id, { color: swatch.hex })}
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
          </div>

          <div
            className="text-annot-handle"
            title="Drag to move text"
            onPointerDown={handleDragPointerDown}
            onPointerMove={handleDragPointerMove}
            onPointerUp={handleDragPointerUp}
            onPointerCancel={handleDragPointerUp}
          >
            <GripHorizontal size={12} />
          </div>

          <textarea
            ref={textareaRef}
            className="text-annot-textarea"
            style={textStyle}
            placeholder="Type text…"
            value={annot.text}
            rows={1}
            onChange={(e) => onUpdate(annot.id, { text: e.target.value })}
            onKeyDown={handleTextareaKeyDown}
          />
        </>
      )}

      {!isSelected && (
        <div className="text-annot-display" style={textStyle}>
          {annot.text}
        </div>
      )}
    </div>
  );
}
