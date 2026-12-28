import { useEffect, useState } from 'react';
import { Check, Copy, Trash2 } from 'lucide-react';
import { HIGHLIGHT_COLORS } from '../types/annotations';

export type PopoverState =
  | {
      mode: 'selection';
      anchorRect: { left: number; top: number; width: number; height: number };
      text: string;
    }
  | {
      mode: 'highlight';
      anchorRect: { left: number; top: number; width: number; height: number };
      highlightId: string;
      currentColor: string;
    };

interface SelectionPopoverProps {
  state: PopoverState;
  onHighlightSelection: (color: string) => void;
  onRecolorHighlight: (highlightId: string, color: string) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onClose: () => void;
}

export function SelectionPopover({
  state,
  onHighlightSelection,
  onRecolorHighlight,
  onDeleteHighlight,
  onClose,
}: SelectionPopoverProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [state]);

  const popoverWidth = state.mode === 'selection' ? 236 : 204;
  const popoverHeight = 40;
  const { anchorRect } = state;

  const centeredLeft = anchorRect.left + anchorRect.width / 2 - popoverWidth / 2;
  const clampedLeft = Math.max(
    12,
    Math.min(window.innerWidth - popoverWidth - 12, centeredLeft)
  );

  // Place above selection by default; flip below if near the top toolbar
  const preferredTop = anchorRect.top - popoverHeight - 10;
  const top =
    preferredTop >= 56
      ? preferredTop
      : Math.min(window.innerHeight - popoverHeight - 12, anchorRect.top + anchorRect.height + 10);

  const handleCopy = async () => {
    if (state.mode !== 'selection') return;
    try {
      await navigator.clipboard.writeText(state.text);
      setCopied(true);
      window.setTimeout(() => onClose(), 450);
    } catch {
      onClose();
    }
  };

  return (
    <div
      className="selection-popover"
      style={{ left: `${clampedLeft}px`, top: `${top}px` }}
      role="toolbar"
      aria-label="Selection actions"
      onMouseDown={(e) => {
        // Prevent clearing window.getSelection() before button click fires
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="popover-swatches">
        {HIGHLIGHT_COLORS.map((swatch) => {
          const isCurrent =
            state.mode === 'highlight' &&
            state.currentColor.toLowerCase() === swatch.hex.toLowerCase();
          return (
            <button
              key={swatch.hex}
              type="button"
              className={`color-swatch ${isCurrent ? 'active' : ''}`}
              style={{ backgroundColor: swatch.hex }}
              title={
                state.mode === 'selection'
                  ? `Highlight ${swatch.name}`
                  : `Change color to ${swatch.name}`
              }
              aria-label={`Highlight ${swatch.name}`}
              onClick={() => {
                if (state.mode === 'selection') {
                  onHighlightSelection(swatch.hex);
                } else {
                  onRecolorHighlight(state.highlightId, swatch.hex);
                }
              }}
            />
          );
        })}
      </div>

      <div className="popover-divider" />

      {state.mode === 'selection' ? (
        <button
          type="button"
          className="popover-action-btn"
          title="Copy selected text"
          onClick={() => void handleCopy()}
        >
          {copied ? <Check size={14} color="var(--saved)" /> : <Copy size={14} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      ) : (
        <button
          type="button"
          className="popover-action-btn danger"
          title="Remove highlight"
          onClick={() => onDeleteHighlight(state.highlightId)}
        >
          <Trash2 size={14} />
          <span>Remove</span>
        </button>
      )}
    </div>
  );
}
