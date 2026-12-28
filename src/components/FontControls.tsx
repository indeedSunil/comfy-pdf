import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  FONT_LABELS, TEXT_FONT_SIZES, TEXT_FONT_STACKS, MIN_FONT_SIZE, MAX_FONT_SIZE,
  isFontFamily, isFontSize, type FontSettings, type TextFontFamily,
} from '../types/annotations';

interface FontControlsProps {
  familyLabel: string;
  sizeLabel: string;
  family?: TextFontFamily;
  size?: number;
  onChange: (patch: Partial<FontSettings>) => void;
  focusEditor?: () => void;
}

export function FontControls({ familyLabel, sizeLabel, family, size, onChange, focusEditor }: FontControlsProps) {
  const sizeInput = useRef<HTMLInputElement>(null);
  const cancel = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? (size === undefined ? '' : String(size));
  const parsed = /^\d*(?:[.,]\d*)?$/.test(value.trim()) ? Number(value.trim().replace(',', '.')) : NaN;
  const valid = isFontSize(parsed);
  const range = `Enter a size from ${MIN_FONT_SIZE} to ${MAX_FONT_SIZE} pt`;

  // Page pointer handlers can unmount the editor before the native blur event.
  useEffect(() => {
    const input = sizeInput.current;
    const commitBeforeDismiss = (event: PointerEvent) => {
      if (input === document.activeElement && event.target !== input) input?.blur();
    };
    window.addEventListener('pointerdown', commitBeforeDismiss, true);
    return () => window.removeEventListener('pointerdown', commitBeforeDismiss, true);
  }, []);

  return (
    <div className="font-controls">
      <select
        className="fmt-select font-family"
        aria-label={familyLabel}
        value={family ?? ''}
        onChange={e => {
          const fontFamily = e.target.value;
          if (isFontFamily(fontFamily)) onChange({ fontFamily });
          focusEditor?.();
        }}
      >
        {!family && <option disabled value="">Mixed</option>}
        {(Object.keys(FONT_LABELS) as TextFontFamily[]).map(key => (
          <option key={key} value={key} style={{ fontFamily: TEXT_FONT_STACKS[key] }}>
            {FONT_LABELS[key]}
          </option>
        ))}
      </select>
      <div className="font-size-field" title={range}>
        <input
          ref={sizeInput}
          aria-label={sizeLabel}
          aria-invalid={draft !== null && !valid}
          inputMode="decimal"
          autoComplete="off"
          placeholder="Mixed"
          value={value}
          onFocus={e => e.currentTarget.select()}
          onChange={e => setDraft(e.target.value)}
          onBlur={() => {
            if (!cancel.current && draft !== null && valid && parsed !== size) {
              onChange({ fontSize: Number(parsed.toFixed(3)) });
            }
            cancel.current = false;
            setDraft(null);
          }}
          onKeyDown={e => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
              e.currentTarget.blur();
              return;
            }
            if (e.key !== 'Enter' && e.key !== 'Escape') return;
            e.preventDefault();
            e.stopPropagation();
            cancel.current = e.key === 'Escape';
            if (!valid && !cancel.current) {
              e.currentTarget.select();
              return;
            }
            e.currentTarget.blur();
            focusEditor?.();
          }}
        />
        <span aria-hidden="true">pt</span>
        <label className="font-presets">
          <ChevronDown size={12} aria-hidden="true" />
          <select
            aria-label={`${sizeLabel} presets`}
            title="Choose a preset size"
            value={size && TEXT_FONT_SIZES.includes(size) ? size : ''}
            onChange={e => {
              onChange({ fontSize: Number(e.target.value) });
              focusEditor?.();
            }}
          >
            <option disabled value="">Size</option>
            {TEXT_FONT_SIZES.map(n => <option key={n} value={n}>{n} pt</option>)}
          </select>
        </label>
      </div>
    </div>
  );
}
