import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  House, GripVertical, Columns2, Timer, ArrowLeft,
  ChevronRight,
  SlidersHorizontal,
  HardDrive,
  CircleHelp,
  LockKeyholeOpen,
  ArrowUpRight,
  Bold,
  BookOpen,
  Bug,
  ChevronDown,
  Circle,
  Compass,
  Maximize,
  Minimize,
  Download,
  LayoutGrid,
  Trash2,
  RotateCcw,
  Eraser,
  EyeClosed,
  Github,
  Highlighter,
  Image,
  Italic,
  MessageSquareText,
  Star,
  Minus,
  MousePointer2,
  MoveHorizontal,
  PenLine,
  FilePlus2,
  Grid2X2,
  CodeXml,
  Redo2,
  Save,
  SaveAll,
  Search,
  Shrink,
  Square,
  Type,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import appIcon from '../favicon.svg';
import { TabBar, type TabBarProps } from './TabBar';
import reportLinks from '../bug-report.json';
import { openBugReport } from '../core/fileAdapter';
import { InstallApp } from './InstallApp';
import { FontControls } from './FontControls';
import { clampZoom } from '../core/coords';
import {
  ERASER_SIZES,
  HIGHLIGHT_COLORS,
  INK_COLORS,
  isLine,
  INK_WIDTHS,
  NOTE_COLORS,
  type EraserMode,
  type SaveStatus,
  type ShapeStyleConfig,
  type FontSettings,
  type TextStyleConfig,
  type ThemeMode,
  type ToolbarPosition,
  type ToolMode,
} from '../types/annotations';
import type { WebStorageConsent } from '../core/webStorage';

interface ToolbarProps {
  onHome:()=>void; onSplit:()=>void; split:boolean;
  tabs: Omit<TabBarProps, 'brand' | 'actions'>;
  protectedPdf: boolean;
  onUnlock: () => void;
  zen: boolean;
  onZen: () => void;
  onExport: () => void;
  onTools: () => void;
  onReset: (kind: 'clear' | 'reset') => void;
  hasDocument: boolean;
  canSaveInPlace: boolean;
  saveBackend?: 'disk' | 'fs-handle' | 'browser-idb';
  isWebRuntime?: boolean;
  webStorageConsent?: WebStorageConsent;
  webStoragePersisted?: boolean;
  savedWebPdfCount?: number;
  autosaveEnabled: boolean;
  saveStatus: SaveStatus;
  currentPage: number;
  pageCount: number;
  zoom: number;
  isFitWidth: boolean;
  toolbarPosition: ToolbarPosition;
  theme: ThemeMode;
  sideMarginsExpanded: boolean;
  whiteMargins: boolean;
  board: boolean;
  onBackground?:()=>void;
  onPaper: () => void;
  onToggleWhiteMargins: () => void;
  sidebarOpen: boolean;
  toolMode: ToolMode;
  highlightColor: string;
  inkColor: string;
  inkWidth: number;
  eraserMode: EraserMode;
  eraserSize: number;
  textStyle: TextStyleConfig;
  shapeStyle: ShapeStyleConfig;
  noteColor: string;
  noteFont: FontSettings;
  canUndo: boolean;
  canRedo: boolean;
  spoilerCount: number;
  spoilersVisible: boolean;
  onStartTour: () => void;
  onSaveInPlace: () => void;
  onSaveAs: () => void;
  onToggleAutosave: () => void;
  onToolbarPositionChange: (pos: ToolbarPosition) => void;
  onThemeChange: (theme: ThemeMode) => void;
  onToggleSideMargins: () => void;
  onToggleSidebar: () => void;
  onFind: () => void;
  onJumpToPage: (pageNumber: number) => void;
  onZoomChange: (nextZoom: number) => void;
  onFitWidth: (toggle: boolean) => void;
  onToolModeChange: (mode: ToolMode) => void;
  onHighlightColorChange: (hex: string) => void;
  onInkColorChange: (hex: string) => void;
  onInkWidthChange: (widthPt: number) => void;
  onEraserModeChange: (mode: EraserMode) => void;
  onEraserSizeChange: (radiusPx: number) => void;
  onTextStyleChange: (patch: Partial<TextStyleConfig>) => void;
  onShapeStyleChange: (patch: Partial<ShapeStyleConfig>) => void;
  onNoteColorChange: (hex: string) => void;
  onNoteFontChange: (patch: Partial<FontSettings>) => void;
  onInsertImage: () => void;
  onNewSpoilerCover: (curtain?: boolean) => void;
  onToggleSpoilersVisible: () => void;
  onDisableSpoilersClickThrough: () => void;
  onRemoveAllSpoilers: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRequestWebStorageToggle?: () => void;
  onClearWebStorage?: () => void;
}

const ZOOM_PRESETS = [0.5, 0.75, 1.0, 1.25, 1.5, 2.0, 3.0];

function formatSaveStatusText(
  saveStatus: SaveStatus,
  canSaveInPlace: boolean,
  saveBackend?: 'disk' | 'fs-handle' | 'browser-idb'
): string {
  if (!canSaveInPlace)
    return saveStatus === 'dirty' ? 'Unsaved changes · choose Save' : 'Save As available';
  const isBrowserIdb = saveBackend === 'browser-idb';
  switch (saveStatus) {
    case 'saving':
      return isBrowserIdb ? 'Saving to browser…' : 'Saving in-place…';
    case 'saved':
      return isBrowserIdb ? 'Saved in browser' : 'Saved in-place';
    case 'dirty':
      return 'Unsaved changes';
    case 'error':
      return 'Save failed';
    default:
      return isBrowserIdb ? 'Ready (browser storage)' : 'Ready (in-place)';
  }
}

export function Toolbar({
  onHome,onSplit,split,
  tabs,
  protectedPdf,
  onUnlock,
  zen,
  onZen,
  onExport,
  onTools,
  onReset,
  hasDocument,
  canSaveInPlace,
  saveBackend,
  isWebRuntime,
  webStorageConsent,
  webStoragePersisted,
  savedWebPdfCount = 0,
  autosaveEnabled,
  saveStatus,
  currentPage,
  pageCount,
  zoom,
  isFitWidth,
  toolbarPosition,
  theme,
  sideMarginsExpanded,
  whiteMargins,
  board,
  onBackground,onPaper,
  onToggleWhiteMargins,
  sidebarOpen,
  toolMode,
  highlightColor,
  inkColor,
  inkWidth,
  eraserMode,
  eraserSize,
  textStyle,
  shapeStyle,
  noteColor,
  noteFont,
  canUndo,
  canRedo,
  spoilerCount,
  spoilersVisible,
  onStartTour,
  onSaveInPlace,
  onSaveAs,
  onToggleAutosave,
  onToolbarPositionChange,
  onThemeChange,
  onToggleSideMargins,
  onToggleSidebar,
  onFind,
  onJumpToPage,
  onZoomChange,
  onFitWidth,
  onToolModeChange,
  onHighlightColorChange,
  onInkColorChange,
  onInkWidthChange,
  onEraserModeChange,
  onEraserSizeChange,
  onTextStyleChange,
  onShapeStyleChange,
  onNoteColorChange,
  onNoteFontChange,
  onInsertImage,
  onNewSpoilerCover,
  onToggleSpoilersVisible,
  onDisableSpoilersClickThrough,
  onRemoveAllSpoilers,
  onUndo,
  onRedo,
  onRequestWebStorageToggle,
  onClearWebStorage,
}: ToolbarProps) {
  const dock = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  function boundDock(x: number, y: number) {
    const rect = dock.current!.getBoundingClientRect();
    const top = document.querySelector('.tab-bar')?.getBoundingClientRect().bottom ?? 0;
    return { x: Math.max(0, Math.min(innerWidth - rect.width, x)),
      y: Math.max(top, Math.min(innerHeight - rect.height, y)) };
  }
  useEffect(() => setPosition(null), [toolbarPosition]);
  useEffect(() => {
    if (!position || !dock.current) return;
    const resize = () => setPosition(prev => prev && boundDock(prev.x, prev.y));
    const observer = new ResizeObserver(resize);
    observer.observe(dock.current);
    window.addEventListener('resize', resize);
    return () => { observer.disconnect(); window.removeEventListener('resize', resize); };
  }, [!!position, hasDocument, protectedPdf]);
  const [section, setSection] = useState<
    'View & layout' | 'Saving & storage' | 'Help & feedback' | 'Clear & reset' | null
  >(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState(String(currentPage));
  const [openFlyout, setOpenFlyout] = useState<
    'highlight' | 'ink' | 'text' | 'shape' | 'note' | 'eraser' | 'spoiler' | 'menu' | null
  >(null);

  const highlightFlyoutRef = useRef<HTMLDivElement | null>(null);
  const inkFlyoutRef = useRef<HTMLDivElement | null>(null);
  const textFlyoutRef = useRef<HTMLDivElement | null>(null);
  const shapeFlyoutRef = useRef<HTMLDivElement | null>(null);
  const noteFlyoutRef = useRef<HTMLDivElement | null>(null);
  const eraserFlyoutRef = useRef<HTMLDivElement | null>(null);
  const spoilerFlyoutRef = useRef<HTMLDivElement | null>(null);
  const menuFlyoutRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  useEffect(() => {
    if (!hasDocument && openFlyout === 'spoiler') setOpenFlyout(null);
  }, [hasDocument, openFlyout]);

  useEffect(() => {
    if (!openFlyout) return;
    const active = {
      highlight: highlightFlyoutRef,
      ink: inkFlyoutRef,
      text: textFlyoutRef,
      shape: shapeFlyoutRef,
      note: noteFlyoutRef,
      eraser: eraserFlyoutRef,
      spoiler: spoilerFlyoutRef,
      menu: menuFlyoutRef,
    }[openFlyout];
    // Page tools capture pointers and can suppress the following mouse event.
    const handleOutside = (event: PointerEvent) => {
      if (!active.current?.contains(event.target as Node)) setOpenFlyout(null);
    };
    window.addEventListener('pointerdown', handleOutside, true);
    return () => window.removeEventListener('pointerdown', handleOutside, true);
  }, [openFlyout]);

  const handleReport = (event: ReactMouseEvent<HTMLAnchorElement>, target: keyof typeof reportLinks) => {
    if (isWebRuntime) return;
    event.preventDefault();
    setReportError(null);
    void openBugReport(target).catch(() => {
      setReportError(
        target === 'email' ? 'Email app unavailable. Copy the address above.' : reportLinks[target]
      );
    });
  };

  const handlePageSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(pageInput, 10);
    if (!Number.isFinite(parsed) || pageCount <= 0) {
      setPageInput(String(currentPage));
      return;
    }
    const clamped = Math.min(pageCount, Math.max(1, parsed));
    setPageInput(String(clamped));
    onJumpToPage(clamped);
  };

  useEffect(() => {
    setOpenFlyout(null);
  }, [tabs.activeTabId, zen]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenFlyout(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);
  const zoomPercent = Math.round(zoom * 100);

  const navigation = (
    <div className="toolbar-group toolbar-nav" data-tour="navigation">
      {!board && !protectedPdf && (
        <button className="icon-btn paper-trigger" title="Insert page" onClick={onPaper}>
          <FilePlus2 size={16} />
        </button>
      )}
      {!board && (
        <form className="page-jump" onSubmit={handlePageSubmit}>
          <input
            aria-label="Current page"
            className="page-input"
            inputMode="numeric"
            enterKeyHint="go"
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={handlePageSubmit}
          />
          <span className="page-total">{`/\u00A0${pageCount}`}</span>
        </form>
      )}

      <div className="toolbar-divider" />

      <button
        type="button"
        className="icon-btn"
        onClick={() => onZoomChange(clampZoom(zoom / 1.15))}
        title="Zoom Out (Ctrl+-)"
      >
        <ZoomOut size={16} />
      </button>

      <select
        aria-label="Zoom level"
        className="zoom-select"
        value={
          ZOOM_PRESETS.includes(Number(zoom.toFixed(2))) ? String(Number(zoom.toFixed(2))) : 'custom'
        }
        onChange={(e) => {
          if (e.target.value === 'fit-width') {
            onFitWidth(false);
          } else if (e.target.value !== 'custom') {
            onZoomChange(Number.parseFloat(e.target.value));
          }
        }}
      >
        {!ZOOM_PRESETS.includes(Number(zoom.toFixed(2))) && (
          <option value="custom">{zoomPercent}%</option>
        )}
        {ZOOM_PRESETS.map((preset) => (
          <option key={preset} value={String(preset)}>
            {Math.round(preset * 100)}%
          </option>
        ))}
        <option value="fit-width">{board ? 'Fit drawing' : 'Fit Width'}</option>
      </select>

      <button
        type="button"
        className="icon-btn"
        onClick={() => onZoomChange(clampZoom(zoom * 1.15))}
        title="Zoom In (Ctrl+=)"
      >
        <ZoomIn size={16} />
      </button>

      {!board && (
        <button
          type="button"
          className={`icon-btn ${isFitWidth ? 'active' : ''}`}
          onClick={() => onFitWidth(true)}
          title={isFitWidth ? 'Restore original zoom size' : 'Enlarge to fit page width'}
          aria-label={isFitWidth ? 'Restore original zoom' : 'Enlarge to fit width'}
        >
          {isFitWidth ? <Shrink size={16} /> : <MoveHorizontal size={16} />}
        </button>
      )}
    </div>
  );
  const runAction = (action: () => void) => {
    setOpenFlyout(null);
    action();
  };
  const brand = (
    <div className="tool-split brand-slot" ref={menuFlyoutRef}>
      <button
        type="button"
        className="icon-btn menu-trigger-btn"
        data-tour="options"
        aria-label="ComfyPDF menu"
        aria-expanded={openFlyout === 'menu'}
        title="Save options, toolbar layout and appearance"
        onClick={() => {
          setReportError(null);
          setSection(null);
          setOpenFlyout((prev) => (prev === 'menu' ? null : 'menu'));
        }}
      >
        <img src={appIcon} width={24} height={24} alt="" draggable={false} />
        <span>ComfyPDF</span>
        <ChevronDown size={13} />
        {hasDocument && saveStatus !== 'idle' && <span className={`menu-status-dot ${saveStatus}`} />}
      </button>

      {openFlyout === 'menu' && (
        <div
          className="toolbar-flyout menu-popover"
          key={section ?? 'main'}
          onKeyDown={(e) => {
            if (section && e.key === 'Escape') {
              e.stopPropagation();
              setSection(null);
            }
          }}
        >
          {section && (
            <button
              className="menu-action-item menu-back"
              onClick={() => setSection(null)}
              aria-label={'Back from ' + section}
            >
              <ArrowLeft />
              {section}
            </button>
          )}
          {!section && (
            <>
              {hasDocument && (
                <>
                  <div className="menu-status-line">
                    <span className={'tab-dot ' + (saveStatus === 'idle' ? 'saved' : saveStatus)} />
                    {protectedPdf
                      ? 'Password protected · Read only'
                      : formatSaveStatusText(saveStatus, canSaveInPlace, saveBackend)}
                  </div>
                  <div className="compact-nav">{navigation}</div>
                </>
              )}
              {(!board || hasDocument) && (
                <div className="menu-group">
                {hasDocument && !protectedPdf && onBackground && <button className="menu-action-item" onClick={()=>runAction(onBackground)}><Grid2X2/>Paper color & texture</button>}
                <button className="menu-action-item" onClick={()=>runAction(onHome)}><House/>Home</button>
                  <h3>{board ? 'Whiteboard' : hasDocument ? 'Document' : 'Workspace'}</h3>
                  {protectedPdf && (
                    <button className="menu-action-item" onClick={() => runAction(onUnlock)}>
                      <LockKeyholeOpen />
                      Remove password
                    </button>
                  )}
                  {!board && !protectedPdf && (
                    <button className="menu-action-item" onClick={() => runAction(onTools)}>
                      <LayoutGrid />
                      PDF tools
                    </button>
                  )}
                  {hasDocument && !board && (
                    <>
                      <button className="menu-action-item" onClick={() => runAction(onFind)}>
                        <Search />
                        Find in PDF<span className="menu-shortcut">Ctrl+F</span>
                      </button>
                      <button
                        className="menu-action-item compact-sidebar"
                        onClick={() => runAction(onToggleSidebar)}
                      >
                        <BookOpen />
                        Chapters and info
                      </button>
                    </>
                  )}
                  {hasDocument && !protectedPdf && (
                    <>
                      <button className="menu-action-item" onClick={() => runAction(onPaper)}>
                        {board ? <Grid2X2 /> : <FilePlus2 />}
                        {board ? 'Board background' : 'Insert page'}
                      </button>
                      <button
                        className="menu-action-item"
                        disabled={saveStatus === 'saving'}
                        onClick={() => runAction(onSaveAs)}
                      >
                        <SaveAll />
                        Save As…<span className="menu-shortcut">Ctrl+Shift+S</span>
                      </button>
                      <button className="menu-action-item" onClick={() => runAction(onExport)}>
                        <Download />
                        Export
                      </button>
                    </>
                  )}
                </div>
              )}
              <div className="menu-group">
                <h3>Preferences</h3>
                {hasDocument && (
                  <button className="menu-action-item" onClick={() => runAction(onZen)}>
                    {zen ? <Minimize /> : <Maximize />}
                    {zen ? 'Exit Zen mode' : 'Zen mode'}
                  </button>
                )}
                <button className="menu-action-item" onClick={() => setSection('View & layout')}>
                  <SlidersHorizontal />
                  View &amp; layout
                  <ChevronRight />
                </button>
                {(isWebRuntime || (hasDocument && !protectedPdf)) && (
                  <button className="menu-action-item" onClick={() => setSection('Saving & storage')}>
                    <HardDrive />
                    Saving &amp; storage
                    <ChevronRight />
                  </button>
                )}
              </div>
              <div className="menu-group">
                <button className="menu-action-item" onClick={() => setSection('Help & feedback')}>
                  <CircleHelp />
                  Help &amp; feedback
                  <ChevronRight />
                </button>
                {hasDocument && !protectedPdf && (
                  <button className="menu-action-item" onClick={() => setSection('Clear & reset')}>
                    <RotateCcw />
                    Clear &amp; reset
                    <ChevronRight />
                  </button>
                )}
              </div>
            </>
          )}
          {section === 'Clear & reset' && (
            <div className="menu-group">
              <button
                className="menu-action-item danger"
                onClick={() => runAction(() => onReset('clear'))}
              >
                <Trash2 />
                Clear all annotations…
              </button>
              <button
                className="menu-action-item danger"
                onClick={() => runAction(() => onReset('reset'))}
              >
                <RotateCcw />
                {board ? 'Reset board…' : 'Reset PDF…'}
              </button>
            </div>
          )}
          {section === 'Saving & storage' && (
            <div className="menu-settings">
              {hasDocument && !protectedPdf && (
                <div className="flyout-section">
                  <div className="menu-row">
                    <span>Autosave</span>
                    <button
                      type="button"
                      className={`menu-toggle-pill ${autosaveEnabled ? 'on' : ''}`}
                      aria-label="Autosave"
                      aria-pressed={autosaveEnabled}
                      title={
                        !canSaveInPlace && isWebRuntime
                          ? 'Enable browser storage to use autosave'
                          : undefined
                      }
                      onClick={onToggleAutosave}
                    >
                      {autosaveEnabled ? 'On' : 'Off'}
                    </button>
                  </div>

                  <p>
                    {canSaveInPlace
                      ? 'Save edits after 1.5 seconds of inactivity.'
                      : 'Choose a writable destination with Save As to use autosave.'}
                  </p>
                </div>
              )}
              {isWebRuntime && (
                <div className="flyout-section">
                  <div className="flyout-label">Browser storage</div>
                  <div className="menu-row">
                    <span>
                      {webStorageConsent === 'granted'
                        ? webStoragePersisted
                          ? 'Persistent storage'
                          : 'Browser storage on'
                        : 'Session-only'}
                    </span>
                    <button
                      type="button"
                      className={`menu-toggle-pill ${webStorageConsent === 'granted' ? 'on' : ''}`}
                      onClick={() => {
                        setOpenFlyout(null);
                        onRequestWebStorageToggle?.();
                      }}
                    >
                      {webStorageConsent === 'granted' ? 'On' : 'Enable'}
                    </button>
                  </div>
                  {savedWebPdfCount > 0 && onClearWebStorage && (
                    <button
                      type="button"
                      className="menu-action-item danger"
                      onClick={() => {
                        setOpenFlyout(null);
                        onClearWebStorage();
                      }}
                    >
                      <span>Clear Saved PDFs ({savedWebPdfCount})</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {section === 'View & layout' && (
            <div className="menu-settings">
              <div className="flyout-section">
                <div className="flyout-label">Appearance</div>
                <div className="eraser-mode-row">
                  <button
                    type="button"
                    className={`eraser-mode-btn ${theme === 'dark' ? 'active' : ''}`}
                    aria-pressed={theme === 'dark'}
                    onClick={() => onThemeChange('dark')}
                  >
                    Dark
                  </button>
                  <button
                    type="button"
                    className={`eraser-mode-btn ${theme === 'light' ? 'active' : ''}`}
                    aria-pressed={theme === 'light'}
                    onClick={() => onThemeChange('light')}
                  >
                    Light
                  </button>
                </div>
              </div>

              <div className="flyout-section">
                <div className="flyout-label">Toolbar layout</div>
                <div className="eraser-mode-row">
                  <button
                    type="button"
                    className={`eraser-mode-btn ${toolbarPosition === 'top' ? 'active' : ''}`}
                    onClick={() => onToolbarPositionChange('top')}
                  >
                    Top Bar
                  </button>
                  <button
                    type="button"
                    className={`eraser-mode-btn ${toolbarPosition === 'bottom' ? 'active' : ''}`}
                    onClick={() => onToolbarPositionChange('bottom')}
                  >
                    Bottom Dock
                  </button>
                </div>

                {hasDocument && !board && !protectedPdf && (
                  <>
                    <div className="menu-row" style={{ marginTop: 8 }}>
                      <span>Wide margins</span>
                      <button
                        type="button"
                        className={`menu-toggle-pill ${sideMarginsExpanded ? 'on' : ''}`}
                        title="Expand left/right gutters for margin notes, drawings, and images"
                        onClick={onToggleSideMargins}
                      >
                        {sideMarginsExpanded ? 'On' : 'Auto'}
                      </button>
                    </div>
                    <div className="menu-row">
                      <span>White margins</span>
                      <button
                        className={`menu-toggle-pill ${whiteMargins ? 'on' : ''}`}
                        aria-pressed={whiteMargins}
                        aria-label="White margins"
                        onClick={onToggleWhiteMargins}
                      >
                        {whiteMargins ? 'On' : 'Off'}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
          {section === 'Help & feedback' && (
            <div className="menu-group">
              <div className="flyout-section">
                <button
                  type="button"
                  className="menu-action-item"
                  onClick={() => {
                    setOpenFlyout(null);
                    onStartTour();
                  }}
                >
                  <Compass size={16} />
                  Start tour
                </button>
                <InstallApp />
                <a
                  className="menu-action-item"
                  href={reportLinks.email}
                  onClick={(e) => handleReport(e, 'email')}
                >
                  <Bug size={16} />
                  Report a bug by email
                </a>
                <a
                  className="menu-action-item"
                  href={reportLinks.github}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => handleReport(e, 'github')}
                >
                  <Github size={16} />
                  Create a GitHub issue
                </a>
                <a
                  className="menu-action-item"
                  href={reportLinks.project}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => handleReport(event, 'project')}
                >
                  <Star size={16} />
                  Star on GitHub
                </a>
                <a
                  className="menu-action-item"
                  href={reportLinks.review}
                  title="Send a review by email"
                  onClick={(event) => handleReport(event, 'review')}
                >
                  <MessageSquareText size={16} />
                  Leave a review
                </a>
                {reportError && (
                  <div className="report-error" role="alert">
                    {reportError}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
  return (
    <>
      <TabBar
        {...tabs}
        brand={brand}
        actions={
          <div className="workspace-actions">
            {hasDocument && !board && <button className="icon-btn find-top" aria-label="Find in PDF" title="Find in PDF (Ctrl+F)" onClick={onFind}><Search size={16}/></button>}
            {hasDocument && !protectedPdf && <button className="icon-btn autosave-control" aria-pressed={autosaveEnabled} title={autosaveEnabled?'Disable autosave':'Enable autosave for writable files'} onClick={onToggleAutosave}><Timer size={15}/>{autosaveEnabled?'Disable autosave':'Enable autosave'}</button>}
            {hasDocument && tabs.tabs.length>1 && <button className="icon-btn" aria-pressed={split} title="Split view" onClick={onSplit}><Columns2 size={16}/></button>}
            {hasDocument && !zen && (
              <>
                <div className="desktop-nav">{navigation}</div>
                <div className="toolbar-group toolbar-files">
                  {!board && (
                    <button
                      type="button"
                      className={`icon-btn ${sidebarOpen ? 'active' : ''}`}
                      onClick={onToggleSidebar}
                      title="Chapters & Document Info Sidebar (Ctrl+B)"
                      aria-label="Toggle chapters and document info sidebar"
                    >
                      <BookOpen size={16} />
                    </button>
                  )}
                  {!protectedPdf && (
                    <button
                      type="button"
                      className="icon-btn"
                      onClick={onSaveInPlace}
                      disabled={saveStatus === 'saving'}
                      title={
                        canSaveInPlace
                          ? 'Save atomically in-place to original file (Ctrl+S)'
                          : 'Save PDF as… (Ctrl+S)'
                      }
                    >
                      <Save size={16} />
                      <span className="btn-label">Save</span>
                    </button>
                  )}
                </div>

                {protectedPdf ? (
                  <button className="icon-btn top-unlock" title="Remove password" onClick={onUnlock}>
                    <LockKeyholeOpen size={16} />
                    <span>Remove password</span>
                  </button>
                ) : (
                  <button className="icon-btn top-export" title="Export" onClick={onExport}>
                    <Download size={16} />
                    <span>Export</span>
                  </button>
                )}
              </>
            )}
            {hasDocument && (
              <button
                className="icon-btn top-zen"
                title={zen ? 'Exit Zen mode' : 'Zen mode'}
                aria-pressed={zen}
                onClick={onZen}
              >
                {zen ? <Minimize size={16} /> : <Maximize size={16} />}
                <span>{zen ? 'Exit Zen' : 'Zen'}</span>
              </button>
            )}
          </div>
        }
      />
      {hasDocument && !protectedPdf && (
        <div className="toolbar-host">
          <header ref={dock} className="toolbar"
            data-floating={!!position} data-rise={position && position.y > innerHeight / 2}
            style={position ? { position: 'fixed', left: position.x, top: position.y } : undefined}>
            <button type="button" className="dock-grip" aria-label="Move annotation dock"
              title="Drag to move · Arrow keys to adjust · Double-click to reset"
              onPointerDown={e => {
                if (e.button !== 0) return;
                const rect = dock.current!.getBoundingClientRect();
                drag.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={e => {
                if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId))
                  setPosition(boundDock(e.clientX - drag.current.x, e.clientY - drag.current.y));
              }}
              onLostPointerCapture={() => { drag.current = null; }}
              onDoubleClick={() => setPosition(null)}
              onKeyDown={e => {
                if (e.key === 'Home') setPosition(null);
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
                e.preventDefault();
                const rect = dock.current!.getBoundingClientRect();
                setPosition(boundDock(rect.left + (e.key === 'ArrowRight' ? 12 : e.key === 'ArrowLeft' ? -12 : 0),
                  rect.top + (e.key === 'ArrowDown' ? 12 : e.key === 'ArrowUp' ? -12 : 0)));
              }}><GripVertical size={15} /></button>
            <div className="toolbar-group toolbar-tools">
              <div className="tool-strip" role="group" aria-label="Annotation tools">
                <button
                  type="button"
                  className={`icon-btn ${toolMode === 'select' ? 'active' : ''}`}
                  onClick={() => {
                    setOpenFlyout(null);
                    onToolModeChange('select');
                  }}
                  title="Select Text (V)"
                >
                  <MousePointer2 size={16} fill="currentColor" />
                  <span className="btn-label">Select</span>
                </button>

                <div className="tool-split" ref={highlightFlyoutRef} data-tour="highlight">
                  <button
                    type="button"
                    className={`icon-btn ${toolMode === 'highlight' ? 'active' : ''}`}
                    onClick={() => {
                      setOpenFlyout(null);
                      onToolModeChange('highlight');
                    }}
                    title="Highlight (H) — select text or drag across a scan"
                  >
                    <span className="highlight-btn-inner">
                      <Highlighter size={16} />
                      <span
                        className="highlight-color-bar"
                        style={{ backgroundColor: highlightColor }}
                      />
                    </span>
                    <span className="btn-label">Highlight</span>
                  </button>

                  <button
                    type="button"
                    className="icon-btn flyout-trigger"
                    aria-label="Choose highlight color"
                    title="Highlight color"
                    onClick={() => setOpenFlyout((prev) => (prev === 'highlight' ? null : 'highlight'))}
                  >
                    <ChevronDown size={13} />
                  </button>

                  {openFlyout === 'highlight' && (
                    <div className="toolbar-flyout">
                      <div className="flyout-label">Highlight color</div>
                      <div className="popover-swatches">
                        {HIGHLIGHT_COLORS.map((swatch) => (
                          <button
                            key={swatch.hex}
                            type="button"
                            className={`color-swatch ${
                              highlightColor.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''
                            }`}
                            style={{ backgroundColor: swatch.hex }}
                            title={swatch.name}
                            aria-label={swatch.name}
                            onClick={() => {
                              onHighlightColorChange(swatch.hex);
                              onToolModeChange('highlight');
                              setOpenFlyout(null);
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="tool-split" ref={inkFlyoutRef}>
                  <button
                    type="button"
                    className={`icon-btn ${toolMode === 'ink' ? 'active' : ''}`}
                    onClick={() => {
                      setOpenFlyout(null);
                      onToolModeChange('ink');
                    }}
                    title="Draw Wet Ink (D)"
                  >
                    <span className="highlight-btn-inner">
                      <PenLine size={16} />
                      <span className="highlight-color-bar" style={{ backgroundColor: inkColor }} />
                    </span>
                    <span className="btn-label">Draw</span>
                  </button>

                  <button
                    type="button"
                    className="icon-btn flyout-trigger"
                    aria-label="Choose ink color and thickness"
                    title="Ink color & thickness"
                    onClick={() => setOpenFlyout((prev) => (prev === 'ink' ? null : 'ink'))}
                  >
                    <ChevronDown size={13} />
                  </button>

                  {openFlyout === 'ink' && (
                    <div className="toolbar-flyout">
                      <div className="flyout-section">
                        <div className="flyout-label">Ink color</div>
                        <div className="popover-swatches">
                          {INK_COLORS.map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`color-swatch ${
                                inkColor.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''
                              }`}
                              style={{ backgroundColor: swatch.hex }}
                              title={swatch.name}
                              aria-label={swatch.name}
                              onClick={() => {
                                onInkColorChange(swatch.hex);
                                onToolModeChange('ink');
                              }}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="flyout-section">
                        <label className="width-control">
                          Thickness
                          <input
                            key={inkWidth}
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="0.5"
                            max="24"
                            defaultValue={inkWidth}
                            aria-label="Draw thickness in points"
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                              if (e.key === 'Escape') {
                                e.currentTarget.value = String(inkWidth);
                                e.currentTarget.blur();
                              }
                            }}
                            onBlur={(e) => {
                              const value = e.currentTarget.valueAsNumber;
                              if (Number.isFinite(value)) {
                                const width = Math.max(0.5, Math.min(24, value));
                                e.currentTarget.value = String(width);
                                onInkWidthChange(width);
                                onToolModeChange('ink');
                              } else e.currentTarget.value = String(inkWidth);
                            }}
                          />{' '}
                          pt
                        </label>
                        <div className="ink-width-row">
                          {INK_WIDTHS.map((w) => (
                            <button
                              key={w}
                              type="button"
                              className={`ink-width-btn ${inkWidth === w ? 'active' : ''}`}
                              title={`${w} pt`}
                              aria-label={`Ink width ${w} pt`}
                              onClick={() => {
                                onInkWidthChange(w);
                                onToolModeChange('ink');
                              }}
                            >
                              <span
                                className="ink-width-dot"
                                style={{
                                  width: `${Math.max(4, Math.min(14, w * 1.4))}px`,
                                  height: `${Math.max(4, Math.min(14, w * 1.4))}px`,
                                }}
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="tool-split" ref={textFlyoutRef} data-tour="text">
                  <button
                    type="button"
                    className={`icon-btn ${toolMode === 'text' || toolMode === 'markdown' ? 'active' : ''}`}
                    onClick={() => {
                      setOpenFlyout(null);
                      onToolModeChange('text');
                    }}
                    title="Add Text (T)"
                  >
                    <span className="highlight-btn-inner">
                      <Type size={16} />
                      <span
                        className="highlight-color-bar"
                        style={{ backgroundColor: textStyle.color }}
                      />
                    </span>
                    <span className="btn-label">{toolMode === 'markdown' ? 'Markdown' : 'Text'}</span>
                  </button>

                  <button
                    type="button"
                    className="icon-btn flyout-trigger"
                    aria-label="Text font and formatting options"
                    title="Text style"
                    onClick={() => setOpenFlyout((prev) => (prev === 'text' ? null : 'text'))}
                  >
                    <ChevronDown size={13} />
                  </button>

                  {openFlyout === 'text' && (
                    <div className="toolbar-flyout">
                      <div className="flyout-section">
                        <button
                          type="button"
                          className="menu-action-item"
                          onClick={() => {
                            onToolModeChange('markdown');
                            setOpenFlyout(null);
                          }}
                        >
                          <CodeXml size={16} />
                          Add Markdown
                        </button>
                        <div className="flyout-label">Font &amp; Size</div>
                        <div className="text-flyout-controls">
                          <FontControls
                            familyLabel="Default text font"
                            sizeLabel="Default text size"
                            family={textStyle.fontFamily}
                            size={textStyle.fontSize}
                            onChange={(patch) => {
                              onTextStyleChange(patch);
                              onToolModeChange('text');
                            }}
                          />

                          <button
                            type="button"
                            className={`fmt-btn ${textStyle.bold ? 'active' : ''}`}
                            title="Bold"
                            onClick={() => {
                              onTextStyleChange({ bold: !textStyle.bold });
                              onToolModeChange('text');
                            }}
                          >
                            <Bold size={13} />
                          </button>
                          <button
                            type="button"
                            className={`fmt-btn ${textStyle.italic ? 'active' : ''}`}
                            title="Italic"
                            onClick={() => {
                              onTextStyleChange({ italic: !textStyle.italic });
                              onToolModeChange('text');
                            }}
                          >
                            <Italic size={13} />
                          </button>
                          <button
                            type="button"
                            className={`fmt-btn ${textStyle.underline ? 'active' : ''}`}
                            title="Underline"
                            onClick={() => {
                              onTextStyleChange({ underline: !textStyle.underline });
                              onToolModeChange('text');
                            }}
                          >
                            <Underline size={13} />
                          </button>
                        </div>
                      </div>

                      <div className="flyout-section">
                        <div className="flyout-label">Text color</div>
                        <div className="popover-swatches">
                          {INK_COLORS.map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`color-swatch ${
                                textStyle.color.toLowerCase() === swatch.hex.toLowerCase()
                                  ? 'active'
                                  : ''
                              }`}
                              style={{ backgroundColor: swatch.hex }}
                              title={swatch.name}
                              aria-label={swatch.name}
                              onClick={() => {
                                onTextStyleChange({ color: swatch.hex });
                                onToolModeChange('text');
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="tool-split" ref={shapeFlyoutRef} data-tour="shapes">
                  <button
                    type="button"
                    className={`icon-btn ${toolMode === 'shape' ? 'active' : ''}`}
                    onClick={() => {
                      setOpenFlyout(null);
                      onToolModeChange('shape');
                    }}
                    title="Draw Shape (S) — hold Shift for square/circle/45° line"
                  >
                    <span className="highlight-btn-inner">
                      {shapeStyle.kind === 'rect' ? (
                        <Square size={16} />
                      ) : shapeStyle.kind === 'circle' ? (
                        <Circle size={16} />
                      ) : shapeStyle.kind === 'arrow' ? (
                        <ArrowUpRight size={16} />
                      ) : (
                        <Minus size={16} />
                      )}
                      <span
                        className="highlight-color-bar"
                        style={{ backgroundColor: shapeStyle.color }}
                      />
                    </span>
                    <span className="btn-label">Shape</span>
                  </button>

                  <button
                    type="button"
                    className="icon-btn flyout-trigger"
                    aria-label="Choose shape kind and style"
                    title="Shape options"
                    onClick={() => setOpenFlyout((prev) => (prev === 'shape' ? null : 'shape'))}
                  >
                    <ChevronDown size={13} />
                  </button>

                  {openFlyout === 'shape' && (
                    <div className="toolbar-flyout">
                      <div className="flyout-section">
                        <div className="flyout-label">Shape</div>
                        <div className="shape-kind-row">
                          <button
                            type="button"
                            className={`eraser-mode-btn ${shapeStyle.kind === 'rect' ? 'active' : ''}`}
                            onClick={() => {
                              onShapeStyleChange({ kind: 'rect' });
                              onToolModeChange('shape');
                            }}
                          >
                            Rectangle
                          </button>
                          <button
                            type="button"
                            className={`eraser-mode-btn ${shapeStyle.kind === 'circle' ? 'active' : ''}`}
                            onClick={() => {
                              onShapeStyleChange({ kind: 'circle' });
                              onToolModeChange('shape');
                            }}
                          >
                            Circle
                          </button>
                          <button
                            type="button"
                            className={`eraser-mode-btn ${shapeStyle.kind === 'line' ? 'active' : ''}`}
                            onClick={() => {
                              onShapeStyleChange({ kind: 'line' });
                              onToolModeChange('shape');
                            }}
                          >
                            Line
                          </button>
                          <button
                            type="button"
                            className={`eraser-mode-btn ${shapeStyle.kind === 'arrow' ? 'active' : ''}`}
                            onClick={() => {
                              onShapeStyleChange({ kind: 'arrow' });
                              onToolModeChange('shape');
                            }}
                          >
                            Arrow
                          </button>
                        </div>
                      </div>

                      <div className="flyout-section">
                        <div className="flyout-label">
                          {isLine(shapeStyle.kind) ? 'Stroke' : 'Stroke & Fill'}
                        </div>
                        <div className="popover-swatches">
                          {INK_COLORS.map((swatch) => (
                            <button
                              key={swatch.hex}
                              type="button"
                              className={`color-swatch ${
                                shapeStyle.color.toLowerCase() === swatch.hex.toLowerCase()
                                  ? 'active'
                                  : ''
                              }`}
                              style={{ backgroundColor: swatch.hex }}
                              title={swatch.name}
                              aria-label={swatch.name}
                              onClick={() => {
                                onShapeStyleChange({
                                  color: swatch.hex,
                                  fillColor:
                                    shapeStyle.fillColor !== 'transparent' ? swatch.hex : 'transparent',
                                });
                                onToolModeChange('shape');
                              }}
                            />
                          ))}
                        </div>
                        {!isLine(shapeStyle.kind) && (
                          <div className="eraser-mode-row" style={{ marginTop: 8 }}>
                            <button
                              type="button"
                              className={`eraser-mode-btn ${
                                shapeStyle.fillColor === 'transparent' ? 'active' : ''
                              }`}
                              onClick={() => {
                                onShapeStyleChange({
                                  fillColor: 'transparent',
                                  ...(shapeStyle.strokeWidth === 0 ? { strokeWidth: 2.5 } : {}),
                                });
                                onToolModeChange('shape');
                              }}
                            >
                              Outline
                            </button>
                            <button
                              type="button"
                              className={`eraser-mode-btn ${
                                shapeStyle.fillColor !== 'transparent' ? 'active' : ''
                              }`}
                              onClick={() => {
                                onShapeStyleChange({ fillColor: shapeStyle.color });
                                onToolModeChange('shape');
                              }}
                            >
                              Tinted Fill
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flyout-section">
                        <div className="flyout-label">
                          Stroke (
                          {shapeStyle.strokeWidth === 0 ? 'none' : `${shapeStyle.strokeWidth} pt`})
                        </div>
                        <div className="ink-width-row">
                          {!isLine(shapeStyle.kind) && (
                            <button
                              type="button"
                              className={`eraser-mode-btn ${shapeStyle.strokeWidth === 0 ? 'active' : ''}`}
                              title="No border (fill only)"
                              onClick={() => {
                                onShapeStyleChange({
                                  strokeWidth: 0,
                                  fillColor:
                                    shapeStyle.fillColor === 'transparent'
                                      ? shapeStyle.color
                                      : shapeStyle.fillColor,
                                });
                                onToolModeChange('shape');
                              }}
                            >
                              No border
                            </button>
                          )}
                          {INK_WIDTHS.map((w) => (
                            <button
                              key={w}
                              type="button"
                              className={`ink-width-btn ${shapeStyle.strokeWidth === w ? 'active' : ''}`}
                              title={`${w} pt`}
                              onClick={() => {
                                onShapeStyleChange({ strokeWidth: w });
                                onToolModeChange('shape');
                              }}
                            >
                              <span
                                className="ink-width-dot"
                                style={{
                                  width: `${Math.max(4, Math.min(14, w * 1.4))}px`,
                                  height: `${Math.max(4, Math.min(14, w * 1.4))}px`,
                                }}
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="tool-split" ref={noteFlyoutRef} data-tour="note">
                  <button
                    type="button"
                    className={`icon-btn ${toolMode === 'note' ? 'active' : ''}`}
                    onClick={() => {
                      setOpenFlyout(null);
                      onToolModeChange('note');
                    }}
                    title="Add Sticky Note (N)"
                  >
                    <span className="highlight-btn-inner">
                      <MessageSquareText size={16} />
                      <span className="highlight-color-bar" style={{ backgroundColor: noteColor }} />
                    </span>
                    <span className="btn-label">Note</span>
                  </button>

                  <button
                    type="button"
                    className="icon-btn flyout-trigger"
                    aria-label="Sticky note font and color options"
                    title="Sticky note style"
                    onClick={() => setOpenFlyout((prev) => (prev === 'note' ? null : 'note'))}
                  >
                    <ChevronDown size={13} />
                  </button>

                  {openFlyout === 'note' && (
                    <div className="toolbar-flyout">
                      <div className="flyout-section">
                        <div className="flyout-label">Font &amp; Size</div>
                        <FontControls
                          familyLabel="Default note font"
                          sizeLabel="Default note size"
                          family={noteFont.fontFamily}
                          size={noteFont.fontSize}
                          onChange={(patch) => {
                            onNoteFontChange(patch);
                            onToolModeChange('note');
                          }}
                        />
                      </div>
                      <div className="flyout-label">Sticky note color</div>
                      <div className="popover-swatches">
                        {NOTE_COLORS.map((swatch) => (
                          <button
                            key={swatch.hex}
                            type="button"
                            className={`color-swatch ${
                              noteColor.toLowerCase() === swatch.hex.toLowerCase() ? 'active' : ''
                            }`}
                            style={{ backgroundColor: swatch.hex }}
                            title={swatch.name}
                            aria-label={swatch.name}
                            onClick={() => {
                              onNoteColorChange(swatch.hex);
                              onToolModeChange('note');
                              setOpenFlyout(null);
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {!zen && (
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      setOpenFlyout(null);
                      onInsertImage();
                    }}
                    disabled={!hasDocument}
                    title="Insert Image (I) — or paste (Ctrl+V) / drop an image"
                  >
                    <Image size={16} />
                    <span className="btn-label">Image</span>
                  </button>
                )}

                <div className="tool-split" ref={eraserFlyoutRef}>
                  <button
                    type="button"
                    className={`icon-btn ${toolMode === 'eraser' ? 'active' : ''}`}
                    onClick={() => {
                      setOpenFlyout(null);
                      onToolModeChange('eraser');
                    }}
                    title={
                      eraserMode === 'stroke'
                        ? 'Stroke Eraser — deletes whole strokes/highlights (E)'
                        : 'Partial Eraser — erases part-by-part (E)'
                    }
                  >
                    <Eraser size={16} />
                    <span className="btn-label">
                      {eraserMode === 'partial' ? 'Part Erase' : 'Erase'}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="icon-btn flyout-trigger"
                    aria-label="Choose eraser mode and size"
                    title="Eraser mode & size"
                    onClick={() => setOpenFlyout((prev) => (prev === 'eraser' ? null : 'eraser'))}
                  >
                    <ChevronDown size={13} />
                  </button>

                  {openFlyout === 'eraser' && (
                    <div className="toolbar-flyout">
                      <div className="flyout-section">
                        <div className="flyout-label">Eraser mode</div>
                        <div className="eraser-mode-row">
                          <button
                            type="button"
                            className={`eraser-mode-btn ${eraserMode === 'stroke' ? 'active' : ''}`}
                            onClick={() => {
                              onEraserModeChange('stroke');
                              onToolModeChange('eraser');
                            }}
                          >
                            Whole Stroke
                          </button>
                          <button
                            type="button"
                            className={`eraser-mode-btn ${eraserMode === 'partial' ? 'active' : ''}`}
                            onClick={() => {
                              onEraserModeChange('partial');
                              onToolModeChange('eraser');
                            }}
                          >
                            Part-by-Part
                          </button>
                        </div>
                      </div>

                      <div className="flyout-section">
                        <div className="flyout-label">Eraser size ({eraserSize} px)</div>
                        <div className="ink-width-row">
                          {ERASER_SIZES.map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              className={`ink-width-btn ${eraserSize === sz ? 'active' : ''}`}
                              title={`${sz} px radius`}
                              aria-label={`Eraser radius ${sz} px`}
                              onClick={() => {
                                onEraserSizeChange(sz);
                                onToolModeChange('eraser');
                              }}
                            >
                              <span
                                className="eraser-size-ring"
                                style={{
                                  width: `${Math.max(8, Math.min(20, sz * 0.65))}px`,
                                  height: `${Math.max(8, Math.min(20, sz * 0.65))}px`,
                                }}
                              />
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                <div className="toolbar-divider" />

                {!zen && (
                  <div className="tool-split" ref={spoilerFlyoutRef}>
                    <button
                      type="button"
                      className={`icon-btn ${spoilersVisible ? 'active' : ''}`}
                      onClick={() => {
                        setOpenFlyout(null);
                        if (spoilerCount === 0) {
                          onNewSpoilerCover(false);
                        } else {
                          onToggleSpoilersVisible();
                        }
                      }}
                      title={
                        spoilerCount === 0
                          ? 'Add Spoiler Cover to hide answers while studying (Ctrl+Alt+H toggles)'
                          : 'Show / Hide Spoiler Covers (Ctrl+Alt+H)'
                      }
                    >
                      <EyeClosed size={16} />
                      <span className="btn-label">Cover</span>
                    </button>

                    <button
                      type="button"
                      className="icon-btn flyout-trigger"
                      aria-label="Spoiler cover options"
                      title="Spoiler cover options"
                      onClick={() => setOpenFlyout((prev) => (prev === 'spoiler' ? null : 'spoiler'))}
                    >
                      <ChevronDown size={13} />
                    </button>

                    {openFlyout === 'spoiler' && (
                      <div className="toolbar-flyout">
                        <div className="flyout-label">Spoiler Cover (Recall Study)</div>
                        <button
                          type="button"
                          className="menu-action-item"
                          onClick={() => {
                            onNewSpoilerCover(false);
                            setOpenFlyout(null);
                          }}
                        >
                          <span>New Cover</span>
                        </button>
                        <button
                          type="button"
                          className="menu-action-item"
                          onClick={() => {
                            onNewSpoilerCover(true);
                            setOpenFlyout(null);
                          }}
                        >
                          <span>New Curtain Cover</span>
                        </button>
                        {spoilerCount > 0 && (
                          <>
                            <button
                              type="button"
                              className="menu-action-item"
                              onClick={() => {
                                onToggleSpoilersVisible();
                                setOpenFlyout(null);
                              }}
                            >
                              <span>{spoilersVisible ? 'Hide All' : 'Show All'}</span>
                              <span className="menu-shortcut">Ctrl+Alt+H</span>
                            </button>
                            <button
                              type="button"
                              className="menu-action-item"
                              onClick={() => {
                                onDisableSpoilersClickThrough();
                                setOpenFlyout(null);
                              }}
                            >
                              <span>Disable Click-Through</span>
                              <span className="menu-shortcut">Ctrl+Alt+U</span>
                            </button>
                            <button
                              type="button"
                              className="menu-action-item danger"
                              onClick={() => {
                                onRemoveAllSpoilers();
                                setOpenFlyout(null);
                              }}
                            >
                              <span>Remove All Covers</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="toolbar-divider" />

                <button
                  type="button"
                  className="icon-btn"
                  onClick={onUndo}
                  disabled={!canUndo}
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 size={16} />
                </button>

                <button
                  type="button"
                  className="icon-btn"
                  onClick={onRedo}
                  disabled={!canRedo}
                  title="Redo (Ctrl+Y)"
                >
                  <Redo2 size={16} />
                </button>
              </div>
            </div>
          </header>
        </div>
      )}
    </>
  );
}
