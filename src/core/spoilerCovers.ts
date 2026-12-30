export const DEFAULT_COVER_COLOR = '#303030';
export const DEFAULT_COVER_WIDTH = 480;
export const DEFAULT_COVER_HEIGHT = 240;
export const MIN_COVER_SIZE = 40;

export const SPOILER_COLOR_PRESETS = [
  { name: 'Charcoal (Default)', hex: '#303030' },
  { name: 'Obsidian', hex: '#18181B' },
  { name: 'Slate', hex: '#1E293B' },
  { name: 'Navy', hex: '#0F172A' },
  { name: 'Sepia Ink', hex: '#3B2F2F' },
  { name: 'Paper Light', hex: '#E5E7EB' },
] as const;

export type SpoilerResizeEdge =
  | 'n'
  | 's'
  | 'e'
  | 'w'
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se';

export interface SpoilerCoverItem {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  opacity: number;
  locked: boolean;
  clickThrough: boolean;
  curtain: boolean;
  hidden: boolean;
}

export function toggleCovers(covers: SpoilerCoverItem[]): SpoilerCoverItem[] {
  const hide = covers.some(c => !c.hidden);
  return covers.map(c => ({...c, hidden:hide}));
}

export interface SpoilerBounds {
  width: number;
  height: number;
}

export function clampCoverGeometry(
  cover: Pick<SpoilerCoverItem, 'x' | 'y' | 'width' | 'height' | 'curtain'>,
  bounds: SpoilerBounds
): Pick<SpoilerCoverItem, 'x' | 'y' | 'width' | 'height'> {
  const maxW = Math.max(MIN_COVER_SIZE, bounds.width);
  const maxH = Math.max(MIN_COVER_SIZE, bounds.height);
  const width = cover.curtain
    ? maxW
    : Math.min(maxW, Math.max(MIN_COVER_SIZE, Math.round(cover.width)));
  const height = Math.min(maxH, Math.max(MIN_COVER_SIZE, Math.round(cover.height)));
  const x = cover.curtain ? 0 : Math.min(Math.max(0, maxW - width), Math.max(0, Math.round(cover.x)));
  const y = Math.min(Math.max(0, maxH - height), Math.max(0, Math.round(cover.y)));
  return { x, y, width, height };
}

export function createDefaultCover(
  viewportW: number,
  viewportH: number,
  options?: { curtain?: boolean; offsetIndex?: number; id?: string }
): SpoilerCoverItem {
  const safeW = Math.max(MIN_COVER_SIZE, viewportW || 960);
  const safeH = Math.max(MIN_COVER_SIZE, viewportH || 640);
  const curtain = Boolean(options?.curtain);
  const width = curtain ? safeW : Math.min(DEFAULT_COVER_WIDTH, Math.max(MIN_COVER_SIZE, safeW - 32));
  const height = Math.min(DEFAULT_COVER_HEIGHT, Math.max(MIN_COVER_SIZE, safeH - 32));
  const stagger = ((options?.offsetIndex ?? 0) % 6) * 24;
  const rawX = curtain ? 0 : Math.round((safeW - width) / 2) + stagger;
  const rawY = Math.round((safeH - height) / 2) + stagger;
  const clamped = clampCoverGeometry(
    { x: rawX, y: rawY, width, height, curtain },
    { width: safeW, height: safeH }
  );

  return {
    id: options?.id ?? (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `cover-${Date.now()}-${Math.random()}`),
    ...clamped,
    color: DEFAULT_COVER_COLOR,
    opacity: 1,
    locked: false,
    clickThrough: false,
    curtain,
    hidden: false,
  };
}

export function moveCoverBy(
  cover: SpoilerCoverItem,
  dx: number,
  dy: number,
  bounds: SpoilerBounds
): SpoilerCoverItem {
  if (cover.locked) return cover;
  const clamped = clampCoverGeometry(
    {
      x: cover.x + dx,
      y: cover.y + dy,
      width: cover.width,
      height: cover.height,
      curtain: cover.curtain,
    },
    bounds
  );
  return { ...cover, ...clamped };
}

export function resizeCoverByDelta(
  cover: SpoilerCoverItem,
  dw: number,
  dh: number,
  bounds: SpoilerBounds
): SpoilerCoverItem {
  if (cover.locked) return cover;
  const clamped = clampCoverGeometry(
    {
      x: cover.x,
      y: cover.y,
      width: cover.curtain ? cover.width : cover.width + dw,
      height: cover.height + dh,
      curtain: cover.curtain,
    },
    bounds
  );
  return { ...cover, ...clamped };
}

export function resizeCoverFromEdge(
  orig: SpoilerCoverItem,
  edge: SpoilerResizeEdge,
  dx: number,
  dy: number,
  bounds: SpoilerBounds
): SpoilerCoverItem {
  if (orig.locked) return orig;
  const maxW = Math.max(MIN_COVER_SIZE, bounds.width);
  const maxH = Math.max(MIN_COVER_SIZE, bounds.height);

  let x = orig.x;
  let y = orig.y;
  let width = orig.width;
  let height = orig.height;

  if (!orig.curtain) {
    if (edge.includes('e')) {
      width = Math.min(maxW - x, Math.max(MIN_COVER_SIZE, orig.width + dx));
    }
    if (edge.includes('w')) {
      const right = orig.x + orig.width;
      const nextX = Math.max(0, Math.min(right - MIN_COVER_SIZE, orig.x + dx));
      x = nextX;
      width = right - nextX;
    }
  } else {
    x = 0;
    width = maxW;
  }

  if (edge.includes('s')) {
    height = Math.min(maxH - y, Math.max(MIN_COVER_SIZE, orig.height + dy));
  }
  if (edge.includes('n')) {
    const bottom = orig.y + orig.height;
    const nextY = Math.max(0, Math.min(bottom - MIN_COVER_SIZE, orig.y + dy));
    y = nextY;
    height = bottom - nextY;
  }

  return {
    ...orig,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}
