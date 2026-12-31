import type { CSSProperties } from 'react';
import type { PageSizePt } from './pdfLoader';

export const patterns = {
  blank: 'Blank',
  lined: 'Lined',
  grid: 'Grid',
  dots: 'Dots',
  diagonal: 'Diagonal',
};
export type Pattern = keyof typeof patterns;
export interface Paper {
  color?: string;
  pattern: Pattern;
  gap: number;
  density: number;
  opacity: number;
}
export const defaultPaper: Paper = { pattern: 'blank', gap: 24, density: 1, opacity: 35 };
export const boardSubject = 'ComfyPDF Whiteboard v1 ';
export function readBoard(subject: unknown): Paper | undefined {
  if (typeof subject !== 'string' || !subject.startsWith(boardSubject)) return;
  try {
    const { pattern, gap, density, opacity, color } = JSON.parse(subject.slice(boardSubject.length));
    if (
      typeof pattern === 'string' &&
      Object.hasOwn(patterns, pattern) &&
      Number.isInteger(gap) &&
      gap >= 12 &&
      gap <= 60 &&
      [1, 2, 3].includes(density) &&
      Number.isInteger(opacity) &&
      opacity >= 5 &&
      opacity <= 100
    )
      return {
        pattern: pattern as Pattern,
        gap,
        density,
        opacity,
        ...(/^#[0-9a-f]{6}$/i.test(color) ? { color } : {}),
      };
  } catch {
    /* Ordinary document with unrelated metadata */
  }
}

export interface InsertedPage {
  sourceNumber?: number;
  index: number;
  matchIndex?: number;
  sheetId?: string;
  widthPt: number;
  heightPt: number;
  paper: Paper;
}
export interface PaperChanges {
  backgrounds?: { index: number; paper: Paper }[];
  expandMargins?: boolean;
  compact?: boolean;
  inserted?: InsertedPage[];
  board?: Paper;
}
/** Original PDF.js page numbers to current one-based document positions. */
export function pagePositions(sizes: PageSizePt[]) {
  const positions = new Map<number, number>();
  for (const page of sizes) {
    if (!page.paper || page.sourceNumber != null) positions.set(page.sourceNumber ?? page.pageNumber, page.pageNumber);
  }
  return positions;
}

export function insertedPages(sizes: PageSizePt[]): InsertedPage[] {
  return sizes.flatMap(({ widthPt, heightPt, paper, sheetId, originalPaper, sourceNumber }, index) =>
    paper && paper !== originalPaper ? [{ index, widthPt, heightPt, paper, sheetId, sourceNumber }] : [],
  );
}

export function insertSheet(sizes: PageSizePt[], page: InsertedPage): PageSizePt[] {
  const result = sizes.slice();
  result.splice(page.index, 0, {
    pageNumber: 0,
    sheetId: crypto.randomUUID(),
    widthPt: page.widthPt,
    heightPt: page.heightPt,
    paper: page.paper,
  });
  return result.map((item, i) => ({
    ...item,
    sourceNumber: item.sourceNumber ?? (item.paper ? undefined : item.pageNumber),
    pageNumber: i + 1,
  }));
}

export function paperStyle(paper: Paper, zoom: number, x = 0, y = 0): CSSProperties {
  const { pattern, gap, density, opacity } = paper;
  const step = (gap * zoom) / density;
  const color = 'rgb(95 124 156 / ' + opacity + '%)';
  const line = color + ' ' + Math.max(0.6, 0.7 * zoom) + 'px, transparent 0';
  const horizontal = 'linear-gradient(' + line + ')';
  const vertical = 'linear-gradient(90deg, ' + line + ')';
  return {
    backgroundColor: paper.color ?? '#fff',
    backgroundImage:
      pattern === 'blank'
        ? 'none'
        : pattern === 'diagonal'
          ? 'linear-gradient(45deg, transparent 48%, ' + color + ' 49% 51%, transparent 52%)'
          : pattern === 'grid'
            ? horizontal + ',' + vertical
            : pattern === 'lined'
              ? horizontal
              : 'radial-gradient(' + color + ' ' + Math.max(0.65, zoom) + 'px, transparent 0)',
    backgroundSize: step + 'px ' + step + 'px',
    backgroundPosition: (x % step) + 'px ' + (y % step) + 'px',
  };
}

export function restoreSheets(sizes: PageSizePt[], manifest: unknown) {
  if (typeof manifest !== 'string') return;
  try {
    const rows: unknown = JSON.parse(manifest);
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!row || !Number.isInteger(row.index) || !sizes[row.index] ||
          typeof row.id !== 'string' || !(row.width > 0 && row.height > 0) ||
          !Number.isFinite(row.width) || !Number.isFinite(row.height)) continue;
      const paper = readBoard(boardSubject + row.paper);
      if (paper) sizes[row.index] = { ...sizes[row.index], widthPt: row.width, heightPt: row.height,
        sourceNumber: row.index + 1, sheetId: row.id, paper, originalPaper: paper };
    }
  } catch { /* Ignore unrelated metadata. */ }
}
