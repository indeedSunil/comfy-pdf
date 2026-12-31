import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { ReactNode } from 'react';
import { Check, Ellipsis, Copy, FileText, Maximize2, Minus, Pin, Plus, Square, X } from 'lucide-react';
import {
  centerWindow,
  closeWindow,
  hasDesktopWindowControls,
  isWindowAlwaysOnTop,
  isWindowMaximized,
  minimizeWindow,
  resizeWindowPreset,
  setWindowAlwaysOnTop,
  startWindowDrag,
  subscribeWindowStateChange,
  toggleMaximizeWindow,
} from '../core/windowControls';
import type { PdfTabState } from '../types/tabs';

export interface TabBarProps {
  pairedTabs?: [string, string] | null;
  onPair?: (id: string) => void;
  brand: ReactNode;
  actions: ReactNode;
  tabs: PdfTabState[];
  activeTabId: string | null;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onNewTab: () => void;
}

interface WindowMenuPos {
  x: number;
  y: number;
}

export function TabBar({
  brand,
  actions,
  pairedTabs,
  onPair,
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
}: TabBarProps) {
  const showDesktopChrome = hasDesktopWindowControls();
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [activeTabId]);
  const [overflow, setOverflow] = useState(false);
  const [context, setContext] = useState<{ id: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const el = strip.current!;
    const measure = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [tabs.length]);
  useEffect(() => {
    if (!context) return;
    const dismiss = (e: Event) => {
      if (!(e.target as Element).closest('.tab-context')) setContext(null);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContext(null);
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', key);
    };
  }, [context]);
  const cycle = (direction: number) =>
    onSelectTab(
      tabs[(tabs.findIndex((t) => t.tabId === activeTabId) + direction + tabs.length) % tabs.length]
        .tabId,
    );
  const [isMaximized, setIsMaximized] = useState(false);
  const [alwaysOnTop, setAlwaysOnTop] = useState(false);
  const [windowMenu, setWindowMenu] = useState<WindowMenuPos | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!showDesktopChrome) return;
    let active = true;
    const refresh = () => {
      void isWindowMaximized().then((m) => {
        if (active) setIsMaximized(m);
      });
    };
    refresh();
    void isWindowAlwaysOnTop().then((p) => {
      if (active) setAlwaysOnTop(p);
    });
    const unsub = subscribeWindowStateChange(refresh);
    return () => {
      active = false;
      unsub();
    };
  }, [showDesktopChrome]);

  useEffect(() => {
    if (!windowMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || menuBtnRef.current?.contains(target)) {
        return;
      }
      setWindowMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setWindowMenu(null);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [windowMenu]);

  const isDragSurfaceTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false;
    return !target.closest('button, input, select, a, .tool-split, [role="tab"], .window-context-menu');
  };

  const handleTitleBarMouseDown = (e: ReactMouseEvent<HTMLElement>) => {
    if (!showDesktopChrome || e.button !== 0) return;
    if (!isDragSurfaceTarget(e.target)) return;
    setWindowMenu(null);
    if (e.detail === 2) {
      e.preventDefault();
      void toggleMaximizeWindow().then(setIsMaximized);
      return;
    }
    void startWindowDrag();
  };

  const handleTitleBarContextMenu = (e: ReactMouseEvent<HTMLElement>) => {
    if (!showDesktopChrome) return;
    if ((e.target as HTMLElement)?.closest('[role="tab"]')) return;
    e.preventDefault();
    const x = Math.min(window.innerWidth - 220, Math.max(6, e.clientX));
    const y = Math.min(window.innerHeight - 260, Math.max(6, e.clientY));
    setWindowMenu({ x, y });
  };

  const handleToggleAppMenuBtn = () => {
    if (windowMenu) {
      setWindowMenu(null);
      return;
    }
    const rect = menuBtnRef.current?.getBoundingClientRect();
    setWindowMenu({
      x: rect ? Math.max(6, rect.left) : 8,
      y: rect ? rect.bottom + 4 : 38,
    });
  };

  const paired: string[] = pairedTabs ?? [];
  const pairStart = tabs.find(tab => paired.includes(tab.tabId));
  const displayTabs = pairedTabs ? tabs.flatMap(tab => {
    if (!paired.includes(tab.tabId)) return [tab];
    if (tab !== pairStart) return [];
    return paired.flatMap(id => tabs.filter(item => item.tabId === id));
  }) : tabs;
  return (
    <nav
      className="tab-bar"
      aria-label="Window title bar and open PDF tabs"
      data-tauri-drag-region={showDesktopChrome ? true : undefined}
      onMouseDown={handleTitleBarMouseDown}
      onContextMenu={handleTitleBarContextMenu}
    >
      {brand}
      {context && (
        <div className="tab-context" style={{ left: context.x, top: context.y }}>
          <button
            disabled={tabs.length < 2}
            onClick={() => {
              onPair?.(context.id);
              setContext(null);
            }}
          >
            {paired.includes(context.id) ? 'Leave split view' : 'Open in split view'}
          </button>
          <button
            onClick={() => {
              onCloseTab(context.id);
              setContext(null);
            }}
          >
            Close tab
          </button>
        </div>
      )}
      {overflow && (
        <button className="icon-btn" aria-label="Previous tab" onClick={() => cycle(-1)}>
          ‹
        </button>
      )}
      {showDesktopChrome && (
        <button
          ref={menuBtnRef}
          type="button"
          className={`window-menu-trigger ${windowMenu ? 'active' : ''}`}
          onClick={handleToggleAppMenuBtn}
          title="Window Menu (or right-click top bar)"
          aria-label="Window Menu"
        >
          <Ellipsis size={16} />
        </button>
      )}

      <div
        ref={strip}
        className="tab-list"
        role="tablist"
        data-tauri-drag-region={showDesktopChrome ? true : undefined}
      >
        {displayTabs.map((tab) => {
          const isActive = tab.tabId === activeTabId;
          return (
            <div
              key={tab.tabId}
              data-side={paired.includes(tab.tabId) ? paired.indexOf(tab.tabId) === 0 ? 'left' : 'right' : undefined}
              data-paired={paired.includes(tab.tabId)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setContext({
                  id: tab.tabId,
                  x: Math.max(0, Math.min(innerWidth - 180, e.clientX)),
                  y: Math.min(innerHeight - 90, e.clientY),
                });
              }}
              role="tab"
              aria-selected={isActive}
              tabIndex={0}
              className={`tab-item ${isActive ? 'active' : ''}`}
              title={tab.docHandle.filePath ?? tab.docHandle.fileName}
              onClick={() => onSelectTab(tab.tabId)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onCloseTab(tab.tabId);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectTab(tab.tabId);
                }
              }}
            >
              <FileText size={13} className="tab-icon" />
              <span className="tab-title">{tab.docHandle.fileName}</span>
              {tab.saveStatus !== 'idle' && (
                <span className={`tab-dot ${tab.saveStatus}`} aria-label={`Status: ${tab.saveStatus}`} />
              )}
              <button
                type="button"
                className="tab-close"
                aria-label={`Close ${tab.docHandle.fileName}`}
                title="Close tab (Ctrl+W)"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.tabId);
                }}
              >
                <X size={13} />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          className="tab-add"
          onClick={onNewTab}
          title="New tab"
          aria-label="New tab"
        >
          <Plus size={15} />
        </button>

        {showDesktopChrome && (
          <div className="tab-drag-spacer" data-tauri-drag-region aria-hidden="true" />
        )}
      </div>

      {overflow && (
        <button className="icon-btn" aria-label="Next tab" onClick={() => cycle(1)}>
          ›
        </button>
      )}
      {actions}
      {showDesktopChrome && (
        <div className="window-controls" role="group" aria-label="Window controls">
          <button
            type="button"
            className="win-ctrl-btn"
            onClick={() => void minimizeWindow()}
            title="Minimize"
            aria-label="Minimize window"
          >
            <Minus size={14} />
          </button>

          <button
            type="button"
            className="win-ctrl-btn"
            onClick={() => void toggleMaximizeWindow().then(setIsMaximized)}
            title={isMaximized ? 'Restore Down' : 'Maximize'}
            aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
          >
            {isMaximized ? <Copy size={12} /> : <Square size={12} />}
          </button>

          <button
            type="button"
            className="win-ctrl-btn win-close-btn"
            onClick={() => void closeWindow()}
            title="Close Window"
            aria-label="Close window"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {windowMenu && showDesktopChrome && (
        <div
          ref={menuRef}
          className="window-context-menu"
          role="menu"
          style={{ left: `${windowMenu.x}px`, top: `${windowMenu.y}px` }}
        >
          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              void toggleMaximizeWindow().then(setIsMaximized);
            }}
          >
            <Maximize2 size={13} />
            <span>{isMaximized ? 'Restore Window' : 'Maximize Window'}</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              void minimizeWindow();
            }}
          >
            <Minus size={13} />
            <span>Minimize</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              const next = !alwaysOnTop;
              setWindowMenu(null);
              void setWindowAlwaysOnTop(next).then(setAlwaysOnTop);
            }}
          >
            <Pin size={13} />
            <span>Always on Top</span>
            {alwaysOnTop && <Check size={13} className="win-menu-check" />}
          </button>

          <div className="win-menu-divider" />
          <div className="win-menu-section-label">Resize Window</div>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              setIsMaximized(false);
              void resizeWindowPreset(980, 700);
            }}
          >
            <span>Compact (980 × 700)</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              setIsMaximized(false);
              void resizeWindowPreset(1280, 840);
            }}
          >
            <span>Default (1280 × 840)</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              setIsMaximized(false);
              void resizeWindowPreset(1600, 960);
            }}
          >
            <span>Large (1600 × 960)</span>
          </button>

          <button
            type="button"
            className="win-menu-item"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              void centerWindow();
            }}
          >
            <span>Center on Screen</span>
          </button>

          <div className="win-menu-divider" />

          <button
            type="button"
            className="win-menu-item danger"
            role="menuitem"
            onClick={() => {
              setWindowMenu(null);
              void closeWindow();
            }}
          >
            <X size={13} />
            <span>Close Window</span>
          </button>
        </div>
      )}
    </nav>
  );
}
