import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, X } from 'lucide-react';

const TOUR_KEY = 'folio.tour.seen.v1';

export function shouldOfferTour() {
  try {
    return localStorage.getItem(TOUR_KEY) !== 'yes';
  } catch {
    return true;
  }
}

const steps = [
  {
    target: 'navigation',
    title: 'Find your page',
    description: 'Use the page and zoom controls beside the tabs. On small screens, open the ComfyPDF menu to find them.',
  },
  {
    target: 'highlight',
    title: 'Highlight a passage',
    description: 'Choose Highlight and select a passage. Choose Select and tap a highlight to add a note. Use the arrow beside the highlighter to pick a color.',
  },
  {
    target: 'text',
    title: 'Type on the page',
    description: 'Choose Text and tap the page to type. Select words to format them. Drag the toolbar grip to move the box or the right edge to widen it.',
  },
  {
    target: 'shapes',
    title: 'Draw and move shapes',
    description: 'Choose Shapes and drag to draw. In Select mode, tap the outline or fill to unlock the shape. Drag to move or resize it. Tap away to lock it again.',
  },
  {
    target: 'note',
    title: 'Leave a note',
    description: 'Choose Note and tap the page to write. Tap its pin to reopen it. Drag the pin or the note header to move it.',
  },
  {
    target: 'options',
    title: 'Check how edits are saved',
    description: 'Autosave starts off. Use Save or Save As to keep your edits. In the ComfyPDF menu, choose Saving & storage for autosave or View & layout to move the dock.',
  },
];

export function StartTour({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLDivElement>(null);
  const step = steps[index];
  const last = index === steps.length - 1;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    try {
      localStorage.setItem(TOUR_KEY, 'yes');
    } catch {
      // The tour is still available without persistent storage.
    }
    const tools = document.querySelector('.tool-strip');
    const scrollLeft = tools?.scrollLeft ?? 0;
    return () => {
      el.close();
      if (tools) tools.scrollLeft = scrollLeft;
    };
  }, []);

  useLayoutEffect(() => {
    const target = document.querySelector(`[data-tour="${step.target}"]`);
    const panel = card.current!;
    const ring = focus.current!;
    const position = () => {
      // The tools scroll horizontally on phones. Keep the current step in view.
      if (target?.closest('.tool-strip')) {
        target.scrollIntoView({ block: 'nearest', inline: 'center' });
      }
      const rect = target?.getBoundingClientRect();
      const { innerWidth: width, innerHeight: height } = window;
      const left = rect ? rect.left + rect.width / 2 : width / 2;
      const top = !rect ? (height - panel.offsetHeight) / 2
        : rect.top < height / 2 ? rect.bottom + 20 : rect.top - panel.offsetHeight - 20;
      panel.style.left = `${Math.max(12, Math.min(left - panel.offsetWidth / 2, width - panel.offsetWidth - 12))}px`;
      panel.style.top = `${Math.max(12, Math.min(top, height - panel.offsetHeight - 12))}px`;
      if (rect) {
        ring.style.left = `${rect.left - 4}px`;
        ring.style.top = `${rect.top - 4}px`;
        ring.style.width = `${rect.width + 8}px`;
        ring.style.height = `${rect.height + 8}px`;
      }
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    if (target) observer.observe(target);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
    };
  }, [step]);

  return (
    <dialog
      className="tour"
      aria-labelledby="tour-title"
      aria-describedby="tour-description"
      ref={dialog}
      onCancel={onClose}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'ArrowLeft' && index > 0) setIndex(index - 1);
        if (e.key === 'ArrowRight' && !last) setIndex(index + 1);
      }}
    >
      <div ref={focus} className="tour-focus" aria-hidden="true" />
      <div ref={card} className="tour-card">
        <div className="tour-header">
          <span>ComfyPDF · {index + 1} of {steps.length}</span>
          <button type="button" className="icon-btn" aria-label="Close tour" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div aria-live="polite">
          <h2 id="tour-title">{step.title}</h2>
          <p id="tour-description">{step.description}</p>
        </div>
        <div className="tour-actions">
          <button type="button" className="icon-btn" onClick={index ? () => setIndex(index - 1) : onClose}>
            {index ? <><ArrowLeft size={14} /> Back</> : 'Skip tour'}
          </button>
          <button type="button" className="icon-btn primary" onClick={last ? onClose : () => setIndex(index + 1)}>
            {last ? 'Finish' : <>Next <ArrowRight size={14} /></>}
          </button>
        </div>
      </div>
    </dialog>
  );
}
