import { useLayoutEffect, useRef } from 'react';

/** Position the editor within the visible PDF viewport, independently of the annotation. */
export function useAnnotationPopover(open: boolean, above: boolean, dragging: boolean) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = ref.current;
    const anchor = panel?.parentElement;
    const viewport = anchor?.closest('.viewport');
    if (!open || dragging || !panel || !anchor || !viewport) return;

    const place = () => {
      const bounds = viewport.getBoundingClientRect();
      const box = anchor.getBoundingClientRect();
      const gap = above ? 10 : 8;
      panel.style.maxWidth = `${Math.max(0, bounds.width - gap * 2)}px`;
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const left = Math.max(bounds.left + gap, Math.min(box.left, bounds.right - gap - width));
      const roomAbove = box.top - bounds.top;
      const dock = viewport.closest('.dock-bottom')?.querySelector('.toolbar')?.getBoundingClientRect();
      const lowerEdge = dock && left < dock.right && left + width > dock.left ? dock.top : bounds.bottom;
      const roomBelow = lowerEdge - box.bottom;
      const fits = height + gap * 2;
      const useAbove = above
        ? roomAbove >= fits || roomAbove > roomBelow
        : roomBelow < fits && roomAbove > roomBelow;
      panel.style.left = `${left - box.left - anchor.clientLeft}px`;
      const preferred = useAbove ? box.top - gap - height : box.bottom + gap;
      const visible = box.bottom > bounds.top && box.top < lowerEdge;
      const top = visible ? Math.max(bounds.top + gap, Math.min(preferred, lowerEdge - gap - height)) : preferred;
      panel.style.top = `${top - box.top - anchor.clientTop}px`;
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(panel);
    observer.observe(anchor);
    observer.observe(viewport);
    viewport.addEventListener('scroll', place, { passive: true });
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', place);
    };
  }, [open, above, dragging]);

  return ref;
}
