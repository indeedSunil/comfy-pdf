import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Trash2 } from 'lucide-react';
import { pdfToScreen } from '../core/coords';
import type { ImageAnnotation } from '../types/annotations';

type ImageHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface ImageGeom {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ImageAnnotBoxProps {
  annot: ImageAnnotation;
  pageWidthPt: number;
  pageHeightPt: number;
  marginPt?: number;
  zoom: number;
  isSelected: boolean;
  interactive: boolean;
  onSelect: (id: string) => void;
  onDeselect: () => void;
  onUpdate: (id: string, patch: Partial<ImageAnnotation>) => void;
  onDelete: (id: string) => void;
  onDrawingStateChange: (active: boolean) => void;
}

const MIN_IMAGE_PT = 20;

const IMAGE_HANDLES: Array<{ id: ImageHandleId; cursor: string }> = [
  { id: 'nw', cursor: 'nwse-resize' },
  { id: 'n', cursor: 'ns-resize' },
  { id: 'ne', cursor: 'nesw-resize' },
  { id: 'e', cursor: 'ew-resize' },
  { id: 'se', cursor: 'nwse-resize' },
  { id: 's', cursor: 'ns-resize' },
  { id: 'sw', cursor: 'nesw-resize' },
  { id: 'w', cursor: 'ew-resize' },
];

export function ImageAnnotBox({
  annot,
  pageWidthPt,
  pageHeightPt,
  marginPt = 0,
  zoom,
  isSelected,
  interactive,
  onSelect,
  onDeselect,
  onUpdate,
  onDelete,
  onDrawingStateChange,
}: ImageAnnotBoxProps) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<ImageGeom | null>(null);
  const draftRef = useRef<ImageGeom | null>(null);

  const dragRef = useRef<{
    mode: 'move' | ImageHandleId;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    orig: ImageGeom;
    moved: boolean;
  } | null>(null);

  useEffect(() => () => {
    if (dragRef.current) {
      dragRef.current = null;
      onDrawingStateChange(false);
    }
  }, [onDrawingStateChange]);

  const dataUrl = useMemo(
    () => `data:${annot.mimeType};base64,${annot.dataBase64}`,
    [annot.mimeType, annot.dataBase64]
  );

  useEffect(() => {
    if (!isSelected || !interactive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onDelete(annot.id);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onDeselect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSelected, interactive, annot.id, onDelete, onDeselect]);

  const geom: ImageGeom = draft ?? {
    x: annot.x,
    y: annot.y,
    width: annot.width,
    height: annot.height,
  };

  const screenPos = pdfToScreen(geom.x, geom.y, pageHeightPt, zoom);
  const widthPx = Math.max(8, geom.width * zoom);
  const heightPx = Math.max(8, geom.height * zoom);

  const computeResizedGeom = (
    orig: ImageGeom,
    handle: ImageHandleId,
    dxPt: number,
    dyScreenPt: number,
    shiftKey: boolean
  ): ImageGeom => {
    const isCorner =
      handle === 'nw' || handle === 'ne' || handle === 'se' || handle === 'sw';
    const anchorX = handle.includes('w') ? orig.x + orig.width : orig.x;
    const anchorY = handle.includes('n') ? orig.y - orig.height : orig.y;

    let rawW = orig.width;
    let rawH = orig.height;

    if (handle.includes('w')) rawW = orig.width - dxPt;
    else if (handle.includes('e')) rawW = orig.width + dxPt;

    if (handle.includes('n')) rawH = orig.height - dyScreenPt;
    else if (handle.includes('s')) rawH = orig.height + dyScreenPt;

    let nextW = Math.max(MIN_IMAGE_PT, rawW);
    let nextH = Math.max(MIN_IMAGE_PT, rawH);

    if (isCorner && !shiftKey) {
      const ratio = annot.aspectRatio > 0 ? annot.aspectRatio : orig.width / Math.max(1, orig.height);
      if (nextW / ratio >= nextH) {
        nextH = nextW / ratio;
        if (nextH < MIN_IMAGE_PT) {
          nextH = MIN_IMAGE_PT;
          nextW = nextH * ratio;
        }
      } else {
        nextW = nextH * ratio;
        if (nextW < MIN_IMAGE_PT) {
          nextW = MIN_IMAGE_PT;
          nextH = nextW / ratio;
        }
      }
    }

    const nextX = handle.includes('w') ? anchorX - nextW : orig.x;
    const nextY = handle.includes('n') ? anchorY + nextH : orig.y;

    return {
      x: Math.max(-marginPt, Math.min(pageWidthPt + marginPt - 16, nextX)),
      y: Math.max(16, Math.min(pageHeightPt + nextH - 16, nextY)),
      width: nextW,
      height: nextH,
    };
  };

  const beginDrag = (e: ReactPointerEvent<HTMLElement>, mode: 'move' | ImageHandleId) => {
    if (!interactive || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onSelect(annot.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      mode,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      orig: { x: annot.x, y: annot.y, width: annot.width, height: annot.height },
      moved: false,
    };
    onDrawingStateChange(true);
  };

  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dxPt = (e.clientX - drag.startClientX) / zoom;
    const dyScreenPt = (e.clientY - drag.startClientY) / zoom;
    if (Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) > 2) {
      drag.moved = true;
    }

    let next: ImageGeom;
    if (drag.mode === 'move') {
      const clampedX = Math.max(
        -marginPt,
        Math.min(pageWidthPt + marginPt - 16, drag.orig.x + dxPt)
      );
      const clampedY = Math.max(
        16,
        Math.min(pageHeightPt + drag.orig.height - 16, drag.orig.y - dyScreenPt)
      );
      next = { ...drag.orig, x: clampedX, y: clampedY };
    } else {
      next = computeResizedGeom(drag.orig, drag.mode, dxPt, dyScreenPt, e.shiftKey);
    }

    draftRef.current = next;
    setDraft(next);
  };

  const endDrag = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    const finalDraft = draftRef.current;
    draftRef.current = null;
    onDrawingStateChange(false);

    if (!cancelled && drag.moved && finalDraft) {
      onUpdate(annot.id, finalDraft);
    }
    setDraft(null);
  };

  const stopBubble = (e: ReactMouseEvent<HTMLElement>) => {
    if (interactive) e.stopPropagation();
  };

  return (
    <div
      ref={boxRef}
      className={`image-annot-box ${isSelected ? 'selected' : ''}`}
      style={{
        left: `${screenPos.x}px`,
        top: `${screenPos.y}px`,
        width: `${widthPx}px`,
        height: `${heightPx}px`,
        pointerEvents: interactive ? 'auto' : 'none',
        cursor: interactive ? 'move' : 'default',
      }}
      onMouseDown={(e) => {
        if (!interactive) return;
        e.stopPropagation();
        onSelect(annot.id);
      }}
      onClick={stopBubble}
      onPointerDown={(e) => beginDrag(e, 'move')}
      onPointerMove={moveDrag}
      onPointerUp={(e) => endDrag(e, false)}
      onPointerCancel={(e) => endDrag(e, true)}
    >
      <img
        src={dataUrl}
        alt="Inserted PDF image"
        className="image-annot-img"
        draggable={false}
        style={{ opacity: annot.opacity }}
      />

      {isSelected && interactive && (
        <>
          {IMAGE_HANDLES.map((h) => (
            <div
              key={h.id}
              className={`image-annot-handle handle-${h.id}`}
              style={{ cursor: h.cursor }}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={stopBubble}
              onPointerDown={(e) => beginDrag(e, h.id)}
              onPointerMove={moveDrag}
              onPointerUp={(e) => endDrag(e, false)}
              onPointerCancel={(e) => endDrag(e, true)}
            />
          ))}

          <button
            type="button"
            className="image-annot-delete"
            title="Remove image (Delete)"
            aria-label="Remove image"
            onMouseDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onDelete(annot.id);
            }}
          >
            <Trash2 size={13} />
          </button>
        </>
      )}
    </div>
  );
}
