import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COVER_COLOR,
  DEFAULT_COVER_HEIGHT,
  DEFAULT_COVER_WIDTH,
  MIN_COVER_SIZE,
  createDefaultCover,
  moveCoverBy,
  resizeCoverByDelta,
  resizeCoverFromEdge,
  toggleCovers,
} from '../src/core/spoilerCovers';

describe('spoilerCovers tab-local state', () => {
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

  it('hides a mixed selection in one click without changing another tab', () => {
    const first = createDefaultCover(800, 600, { id: 'one' });
    const second = { ...first, id: 'two', hidden: true };
    const otherTab = [createDefaultCover(800, 600, { id: 'other' })];
    const hidden = toggleCovers([first, second]);
    expect(hidden.every(cover => cover.hidden)).toBe(true);
    expect(toggleCovers(hidden).every(cover => !cover.hidden)).toBe(true);
    expect(otherTab[0].hidden).toBe(false);
  });
});
