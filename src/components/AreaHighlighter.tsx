import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { screenRectToPdfQuad, type ScreenPoint, type ScreenRect } from '../core/coords';
import type { PdfQuad } from '../types/annotations';

interface Props {
  pageIndex: number;
  widthPt: number;
  marginPt: number;
  heightPt: number;
  color: string;
  onCommit: (pageIndex: number, quad: PdfQuad) => void;
  onDrawingStateChange: (active: boolean) => void;
}

// Work in page-sized units so a horizontal stroke stays one line tall at any zoom.
export function AreaHighlighter({
  pageIndex, widthPt, marginPt, heightPt, color, onCommit, onDrawingStateChange,
}: Props) {
  const drag = useRef<(ScreenPoint & { id: number }) | null>(null);
  const [preview, setPreview] = useState<ScreenRect | null>(null);

  useEffect(() => () => {
    if (drag.current) onDrawingStateChange(false);
    drag.current = null;
  }, [onDrawingStateChange]);

  function point(event: PointerEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(-marginPt, Math.min(widthPt + marginPt,
        (event.clientX - bounds.left) * (widthPt + 2 * marginPt) / bounds.width - marginPt)),
      y: Math.max(0, Math.min(heightPt, (event.clientY - bounds.top) * heightPt / bounds.height)),
    };
  }

  function area(event: PointerEvent<SVGSVGElement>): ScreenRect | null {
    const start = drag.current;
    if (!start || event.pointerId !== start.id) return null;
    const end = point(event);
    const width = Math.abs(end.x - start.x);
    if (width < 3) return null;
    const height = Math.min(heightPt, Math.max(14, Math.abs(end.y - start.y)));
    return {
      x: Math.min(start.x, end.x),
      y: Math.max(0, Math.min(heightPt - height, (start.y + end.y - height) / 2)),
      width,
      height,
    };
  }

  function cancel(event: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setPreview(null);
    onDrawingStateChange(false);
  }

  return (
    <svg
      className="area-highlighter"
      style={{ left: `${-100 * marginPt / widthPt}%`, width: `${100 + 200 * marginPt / widthPt}%` }}
      height="100%" viewBox={`${-marginPt} 0 ${widthPt + 2 * marginPt} ${heightPt}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        window.getSelection()?.removeAllRanges();
        drag.current = { ...point(event), id: event.pointerId };
        onDrawingStateChange(true);
      }}
      onPointerMove={(event) => {
        if (drag.current?.id === event.pointerId) setPreview(area(event));
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onPointerUp={(event) => {
        const rect = area(event);
        cancel(event);
        if (rect) onCommit(pageIndex, screenRectToPdfQuad(rect, heightPt, 1, 0));
      }}
    >
      {preview && <rect {...preview} fill={color} fillOpacity={0.92} rx={2} />}
    </svg>
  );
}
