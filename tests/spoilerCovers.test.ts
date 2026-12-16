import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COVER_COLOR,
  DEFAULT_COVER_HEIGHT,
  DEFAULT_COVER_WIDTH,
  MIN_COVER_SIZE,
  SPOILER_STORAGE_KEY,
  createDefaultCover,
  loadSpoilerCovers,
  moveCoverBy,
  resizeCoverByDelta,
  resizeCoverFromEdge,
  saveSpoilerCovers,
} from '../src/core/spoilerCovers';

class MemoryStorage {
  private map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('spoilerCovers core logic & persistence', () => {
  it('creates centered default and full-width curtain covers with #303030 opaque defaults', () => {
    const regular = createDefaultCover(1200, 800, { id: 'c1' });
    expect(regular.color).toBe(DEFAULT_COVER_COLOR);
    expect(regular.opacity).toBe(1);
    expect(regular.width).toBe(DEFAULT_COVER_WIDTH);
    expect(regular.height).toBe(DEFAULT_COVER_HEIGHT);
    expect(regular.curtain).toBe(false);
    expect(regular.locked).toBe(false);
    expect(regular.clickThrough).toBe(false);
    expect(regular.hidden).toBe(false);
    expect(regular.x).toBe(Math.round((1200 - DEFAULT_COVER_WIDTH) / 2));

    const curtain = createDefaultCover(1200, 800, { curtain: true, id: 'c2' });
    expect(curtain.curtain).toBe(true);
    expect(curtain.x).toBe(0);
    expect(curtain.width).toBe(1200);
  });

  it('moves and resizes unlocked covers within viewport bounds while freezing locked covers', () => {
    const bounds = { width: 1000, height: 700 };
    const cover = createDefaultCover(bounds.width, bounds.height, { id: 'c1' });

    const moved = moveCoverBy(cover, 120, -60, bounds);
    expect(moved.x).toBe(cover.x + 120);
    expect(moved.y).toBe(cover.y - 60);

    // Clamps to edges when pushed past viewport bounds
    const pushedFar = moveCoverBy(cover, 5000, 5000, bounds);
    expect(pushedFar.x).toBe(bounds.width - cover.width);
    expect(pushedFar.y).toBe(bounds.height - cover.height);

    // Resizes from NW corner and delta
    const resizedNw = resizeCoverFromEdge(cover, 'nw', -40, -30, bounds);
    expect(resizedNw.x).toBe(cover.x - 40);
    expect(resizedNw.width).toBe(cover.width + 40);
    expect(resizedNw.y).toBe(cover.y - 30);
    expect(resizedNw.height).toBe(cover.height + 30);

    const shrunk = resizeCoverByDelta(cover, -1000, -1000, bounds);
    expect(shrunk.width).toBe(MIN_COVER_SIZE);
    expect(shrunk.height).toBe(MIN_COVER_SIZE);

    // Locked covers ignore move and resize
    const locked = { ...cover, locked: true };
    expect(moveCoverBy(locked, 50, 50, bounds)).toEqual(locked);
    expect(resizeCoverByDelta(locked, 50, 50, bounds)).toEqual(locked);
    expect(resizeCoverFromEdge(locked, 'se', 80, 80, bounds)).toEqual(locked);
  });

  it('round-trips covers in storage and handles malformed JSON gracefully', () => {
    const store = new MemoryStorage();
    const cover = {
      ...createDefaultCover(1200, 800, { id: 'saved-1' }),
      color: '#1E293B',
      opacity: 0.75,
      locked: true,
      clickThrough: true,
    };

    saveSpoilerCovers([cover], true, store);
    const loaded = loadSpoilerCovers(store);
    expect(loaded.globalHidden).toBe(true);
    expect(loaded.covers).toEqual([cover]);

    store.setItem(SPOILER_STORAGE_KEY, '{not-valid-json');
    expect(loadSpoilerCovers(store)).toEqual({ covers: [], globalHidden: false });
  });
});
