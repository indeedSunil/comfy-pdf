import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Check,
  CopyPlus,
  EyeOff,
  Lock,
  MousePointerClick,
  PanelTopClose,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  DEFAULT_COVER_HEIGHT,
  DEFAULT_COVER_WIDTH,
  SPOILER_COLOR_PRESETS,
  clampCoverGeometry,
  moveCoverBy,
  resizeCoverByDelta,
  resizeCoverFromEdge,
  type SpoilerCoverItem,
  type SpoilerResizeEdge,
} from '../core/spoilerCovers';

interface SpoilerCoverLayerProps {
  covers: SpoilerCoverItem[];
  onUpdateCover: (id: string, updater: (prev: SpoilerCoverItem) => SpoilerCoverItem) => void;
  onDuplicateCover: (cover: SpoilerCoverItem) => void;
  onNewCover: (curtain?: boolean) => void;
  onRemoveCover: (id: string) => void;
}

interface CoverContextMenuState {
  coverId: string;
  x: number;
  y: number;
}

const EDGE_HANDLES: Array<{ edge: SpoilerResizeEdge; className: string; curtainAllowed: boolean }> = [
  { edge: 'n', className: 'spoiler-edge spoiler-edge-n', curtainAllowed: true },
  { edge: 's', className: 'spoiler-edge spoiler-edge-s', curtainAllowed: true },
  { edge: 'e', className: 'spoiler-edge spoiler-edge-e', curtainAllowed: false },
  { edge: 'w', className: 'spoiler-edge spoiler-edge-w', curtainAllowed: false },
  { edge: 'nw', className: 'spoiler-corner spoiler-corner-nw', curtainAllowed: false },
  { edge: 'ne', className: 'spoiler-corner spoiler-corner-ne', curtainAllowed: false },
  { edge: 'sw', className: 'spoiler-corner spoiler-corner-sw', curtainAllowed: false },
  { edge: 'se', className: 'spoiler-corner spoiler-corner-se', curtainAllowed: false },
];

export function SpoilerCoverLayer({
  covers,
  onUpdateCover,
  onDuplicateCover,
  onNewCover,
  onRemoveCover,
}: SpoilerCoverLayerProps) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<CoverContextMenuState | null>(null);
  const dragRef = useRef<{
    coverId: string;
    mode: 'move' | SpoilerResizeEdge;
    startX: number;
    startY: number;
    orig: SpoilerCoverItem;
    pointerId: number;
  } | null>(null);

  const getBounds = () => {
    const el = layerRef.current;
    return {
      width: el?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 960),
      height: el?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight - 90 : 640),
    };
  };

  useEffect(() => {
    if (!contextMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      setContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  const visibleCovers = covers.filter((c) => !c.hidden);
  const activeMenuCover = contextMenu
    ? visibleCovers.find((c) => c.id === contextMenu.coverId) ?? null
    : null;

  if (visibleCovers.length === 0 && !activeMenuCover) {
    return null;
  }

  const startDrag = (
    e: ReactPointerEvent<HTMLDivElement>,
    cover: SpoilerCoverItem,
    mode: 'move' | SpoilerResizeEdge
  ) => {
    if (e.button !== 0 || cover.locked || cover.clickThrough) return;
    e.preventDefault();
    e.stopPropagation();
    setContextMenu(null);
    setFocusedId(cover.id);
    (e.currentTarget.closest('.spoiler-cover-box') as HTMLElement | null)?.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      coverId: cover.id,
      mode,
      startX: e.clientX,
      startY: e.clientY,
      orig: cover,
      pointerId: e.pointerId,
    };
  };

  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const bounds = getBounds();
    onUpdateCover(drag.coverId, () =>
      drag.mode === 'move'
        ? moveCoverBy(drag.orig, dx, dy, bounds)
        : resizeCoverFromEdge(drag.orig, drag.mode, dx, dy, bounds)
    );
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    if (e.type === 'pointerup' && drag.mode === 'move' &&
        Math.hypot(e.clientX-drag.startX, e.clientY-drag.startY) < 4) {
      onUpdateCover(drag.coverId, prev=>({...prev, hidden:true}));
    }
  };

  const handleCoverKeyDown = (
    e: ReactKeyboardEvent<HTMLDivElement>,
    cover: SpoilerCoverItem
  ) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setContextMenu(null);
      onUpdateCover(cover.id, (prev) => ({ ...prev, hidden: true }));
      return;
    }

    if (cover.locked) return;
    const bounds = getBounds();
    const isArrow =
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown';
    if (!isArrow) return;

    e.preventDefault();
    e.stopPropagation();

    if (e.ctrlKey || e.metaKey) {
      const step = 10;
      const dw = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
      const dh = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
      onUpdateCover(cover.id, (prev) => resizeCoverByDelta(prev, dw, dh, bounds));
    } else {
      const step = e.shiftKey ? 20 : 3;
      const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
      const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
      onUpdateCover(cover.id, (prev) => moveCoverBy(prev, dx, dy, bounds));
    }
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement>, cover: SpoilerCoverItem) => {
    e.preventDefault();
    e.stopPropagation();
    setFocusedId(cover.id);
    const x = Math.min(window.innerWidth - 236, Math.max(8, e.clientX));
    const y = Math.min(window.innerHeight - 360, Math.max(44, e.clientY));
    setContextMenu({ coverId: cover.id, x, y });
  };

  return (
    <div ref={layerRef} className="spoiler-cover-layer" aria-label="Study spoiler covers">
      {visibleCovers.map((cover) => {
        const bounds = getBounds();
        const geom = cover.curtain
          ? clampCoverGeometry(cover, bounds)
          : { x: cover.x, y: cover.y, width: cover.width, height: cover.height };

        return (
          <div
            key={cover.id}
            title={cover.locked ? 'Right-click for cover options' : 'Tap to hide · Drag to move · Right-click for options'}
            tabIndex={cover.clickThrough ? -1 : 0}
            className={`spoiler-cover-box ${focusedId === cover.id ? 'focused' : ''} ${
              cover.locked ? 'locked' : ''
            } ${cover.clickThrough ? 'click-through' : ''}`}
            style={{
              left: `${geom.x}px`,
              top: `${geom.y}px`,
              width: cover.curtain ? '100%' : `${geom.width}px`,
              height: `${geom.height}px`,
              backgroundColor: cover.color,
              opacity: cover.opacity,
              pointerEvents: cover.clickThrough ? 'none' : 'auto',
            }}
            onPointerDown={(e) => startDrag(e, cover, 'move')}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onFocus={() => setFocusedId(cover.id)}
            onKeyDown={(e) => handleCoverKeyDown(e, cover)}
            onContextMenu={(e) => handleContextMenu(e, cover)}
          >
            {!cover.locked &&
              !cover.clickThrough &&
              EDGE_HANDLES.filter((h) => !cover.curtain || h.curtainAllowed).map((h) => (
                <div
                  key={h.edge}
                  aria-hidden="true"
                  className={h.className}
                  onPointerDown={(e) => startDrag(e, cover, h.edge)}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              ))}
          </div>
        );
      })}

      {activeMenuCover && contextMenu && (
        <div
          ref={menuRef}
          className="spoiler-context-menu"
          role="menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
        >
          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              onUpdateCover(activeMenuCover.id, (prev) => ({ ...prev, locked: !prev.locked }));
              setContextMenu(null);
            }}
          >
            {activeMenuCover.locked ? <Unlock size={13} /> : <Lock size={13} />}
            <span>{activeMenuCover.locked ? 'Unlock' : 'Lock'}</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              onUpdateCover(activeMenuCover.id, (prev) => ({
                ...prev,
                clickThrough: !prev.clickThrough,
              }));
              setContextMenu(null);
            }}
          >
            <MousePointerClick size={13} />
            <span>
              {activeMenuCover.clickThrough ? 'Disable Click-Through' : 'Enable Click-Through'}
            </span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            disabled={activeMenuCover.locked}
            onClick={() => {
              const bounds = getBounds();
              onUpdateCover(activeMenuCover.id, (prev) => {
                const nextCurtain = !prev.curtain;
                const clamped = clampCoverGeometry(
                  {
                    x: nextCurtain ? 0 : Math.round((bounds.width - DEFAULT_COVER_WIDTH) / 2),
                    y: prev.y,
                    width: nextCurtain ? bounds.width : DEFAULT_COVER_WIDTH,
                    height: prev.height,
                    curtain: nextCurtain,
                  },
                  bounds
                );
                return { ...prev, ...clamped, curtain: nextCurtain };
              });
              setContextMenu(null);
            }}
          >
            <PanelTopClose size={13} />
            <span>Curtain Mode</span>
            {activeMenuCover.curtain && <Check size={13} className="win-menu-check" />}
          </button>

          <div className="win-menu-divider" />

          <div className="spoiler-menu-section">
            <div className="win-menu-section-label">Cover Color</div>
            <div className="spoiler-menu-swatches">
              {SPOILER_COLOR_PRESETS.map((preset) => (
                <button
                  key={preset.hex}
                  type="button"
                  className={`color-swatch small ${
                    activeMenuCover.color.toLowerCase() === preset.hex.toLowerCase() ? 'active' : ''
                  }`}
                  style={{ backgroundColor: preset.hex }}
                  title={preset.name}
                  aria-label={preset.name}
                  onClick={() => {
                    onUpdateCover(activeMenuCover.id, (prev) => ({ ...prev, color: preset.hex }));
                  }}
                />
              ))}
              <input
                type="color"
                aria-label="Custom cover color"
                title="Custom color"
                className="spoiler-color-picker"
                value={activeMenuCover.color}
                onChange={(e) => {
                  const hex = e.target.value;
                  onUpdateCover(activeMenuCover.id, (prev) => ({ ...prev, color: hex }));
                }}
              />
            </div>
          </div>

          <div className="spoiler-menu-section">
            <div className="win-menu-section-label">
              Opacity ({Math.round(activeMenuCover.opacity * 100)}%)
            </div>
            <input
              type="range"
              min={10}
              max={100}
              step={5}
              className="spoiler-opacity-slider"
              value={Math.round(activeMenuCover.opacity * 100)}
              onChange={(e) => {
                const pct = Number.parseInt(e.target.value, 10);
                onUpdateCover(activeMenuCover.id, (prev) => ({
                  ...prev,
                  opacity: Math.min(1, Math.max(0.1, pct / 100)),
                }));
              }}
            />
          </div>

          <div className="win-menu-divider" />

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              onNewCover(false);
              setContextMenu(null);
            }}
          >
            <Plus size={13} />
            <span>New Cover</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              onDuplicateCover(activeMenuCover);
              setContextMenu(null);
            }}
          >
            <CopyPlus size={13} />
            <span>Duplicate Cover</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            disabled={activeMenuCover.locked}
            onClick={() => {
              const bounds = getBounds();
              onUpdateCover(activeMenuCover.id, (prev) => {
                const clamped = clampCoverGeometry(
                  {
                    x: prev.x,
                    y: prev.y,
                    width: prev.curtain ? bounds.width : DEFAULT_COVER_WIDTH,
                    height: DEFAULT_COVER_HEIGHT,
                    curtain: prev.curtain,
                  },
                  bounds
                );
                return { ...prev, ...clamped };
              });
              setContextMenu(null);
            }}
          >
            <RotateCcw size={13} />
            <span>Reset Size</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              onUpdateCover(activeMenuCover.id, (prev) => ({ ...prev, hidden: true }));
              setContextMenu(null);
            }}
          >
            <EyeOff size={13} />
            <span>Hide (Esc)</span>
          </button>

          <button
            type="button"
            className="win-menu-item danger"
            role="menuitem"
            onClick={() => {
              onRemoveCover(activeMenuCover.id);
              setContextMenu(null);
            }}
          >
            <Trash2 size={13} />
            <span>Remove Cover</span>
          </button>
        </div>
      )}
    </div>
  );
}
