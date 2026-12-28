import type { TextAnnotation, TextRun, TextStyleConfig } from '../types/annotations';

export function textStyle({ fontFamily, fontSize, color, bold, italic, underline }: TextStyleConfig): TextStyleConfig {
  return { fontFamily, fontSize, color, bold, italic, underline };
}

export function textRuns(annot: TextAnnotation): TextRun[] {
  return annot.runs ?? [{ end: annot.text.length, style: textStyle(annot) }];
}

/** Ignore corrupt formatting without losing the underlying /Contents. */
export function readTextRuns(text: string, value: unknown): TextRun[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > text.length) return;
  const runs: TextRun[] = [];
  let start = 0;
  for (const run of value) {
    const style = run?.style;
    const end = run?.end;
    if (!Number.isInteger(end) || end <= start || end > text.length ||
        (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) ||
        !style || !['sans', 'serif', 'mono'].includes(style.fontFamily) ||
        !Number.isFinite(style.fontSize) || style.fontSize < 8 || style.fontSize > 72 ||
        typeof style.color !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(style.color) ||
        ![style.bold, style.italic, style.underline].every(v => typeof v === 'boolean')) return;
    runs.push({ end, style: textStyle(style) });
    start = end;
  }
  return start === text.length ? runs : undefined;
}
