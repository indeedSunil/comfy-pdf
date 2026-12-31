import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { defaultPaper, insertedPages, insertSheet, pagePositions, readBoard, restoreSheets, type InsertedPage, type Paper } from './core/paper';
import { boardBounds } from './core/board';
import { Whiteboard } from './components/Whiteboard';
import { NewTabDialog, PaperDialog } from './components/PaperDialog';
import { BoardPdfImport } from './components/BoardPdfImport';
import { UpdateNotice } from './components/UpdateNotice';
import { PasswordDialog, type PasswordRequest } from './components/PasswordDialog';
import { MarkdownDialog } from './components/MarkdownDialog';
import { Compass, FilePlus2, FolderOpen, Presentation } from 'lucide-react';
import { shouldOfferTour, StartTour } from './components/StartTour';
import appIcon from './favicon.svg';
import { clampZoom, fitPageZoom, type PdfPoint } from './core/coords';
import {
  confirmHostWindowClose,
  decodeFileUriList,
  isTauriRuntime,
  openInitialPdfIfPresent,
  openPdfByPath,
  openPdfFile,
  openPdfFromDrop,
  openSamplePdf,
  readBinaryFileByPath,
  savePdfAs,
  savePdfInPlace,
  setHostDirtyFlag,
  subscribeHostCloseRequest,
  subscribeHostFileDrops,
  type ActivePdfDocumentHandle,
} from './core/fileAdapter';
import {
  clearAllWebPdfsInStorage,
  deleteWebPdfFromStorage,
  getPersistentStorageStatus,
  getWebStorageConsent,
  listWebPdfsInStorage,
  loadWebPdfFromStorage,
  requestPersistentStoragePermission,
  setWebStorageConsent,
  type StoredWebPdfMeta,
  type WebStorageConsent,
} from './core/webStorage';
import { applyPartialEraseToAnnotations } from './core/inkMath';
import {
  computeDefaultImagePlacement,
  isSupportedImageFile,
  prepareImageFile,
} from './core/imageUtils';
import {
  destroyPdfDocument,
  getInitialPageSizes,
  loadPdfDocument,
} from './core/pdfLoader';
import { extractPdfMetadata, extractPdfOutline, formatFileSize } from './core/pdfMetadata';
import {
  readAnnotationsOffThread,
  writeAnnotationsOffThread,
} from './core/pdfSerializerClient';
import {
  loadToolDefaults,
  rememberToolDefaults,
  getDefaultDocumentSettings,
  getDefaultPreferences,
  getDocumentSettingsKey,
  loadDocumentSettings,
  loadPreferences,
  saveDocumentSettings,
  savePreferences,
  type DocumentSettings,
} from './core/preferences';
import {
  createDefaultCover,
  toggleCovers,
  type SpoilerCoverItem,
} from './core/spoilerCovers';
import { ConfirmExitDialog } from './components/ConfirmExitDialog';
import { LoadingOverlay, type LoadingProgressState } from './components/LoadingOverlay';
import { WebStorageDialog } from './components/WebStorageDialog';
import { PdfFindBar } from './components/PdfFindBar';
import type { FindMatch } from './core/pdfSearch';
import { PdfSidebar, type SidebarTab } from './components/PdfSidebar';
import { PdfViewport } from './components/PdfViewport';
import { SpoilerCoverLayer } from './components/SpoilerCoverLayer';
import { useZenMode } from './components/useZenMode';
import { PdfTools,ToolGrid,type Panel,type Tool } from './components/PdfTools';
import { isMarginAnnotation } from './core/annotationData';
import { Toolbar } from './components/Toolbar';
import { WindowResizeHandles } from './components/WindowResizeHandles';
import {
  isLine,
  SIDE_MARGIN_PT,
  type EraserMode,
  type HighlightAnnotation,
  type ImageAnnotation,
  type InkAnnotation,
  type NoteAnnotation,
  type ShapeAnnotation,
  type ShapeStyleConfig,
  type TextAnnotation,
  type TextStyleConfig,
  type FontSettings,
  type ThemeMode,
  type ToolbarPosition,
  type ToolMode,
} from './types/annotations';
import type { HistorySnapshot, PdfTabState } from './types/tabs';

const AUTOSAVE_DEBOUNCE_MS = 1500;
const SETTINGS_SAVE_DEBOUNCE_MS = 350;
const MAX_UNDO_HISTORY = 100;
const DEFAULT_DOC_SETTINGS: DocumentSettings = getDefaultDocumentSettings();
// Reuse the original PDF.js worker data for large desktop files instead of pinning two copies.
const LARGE_DISK_STREAM_THRESHOLD_BYTES = 64 * 1024 * 1024;

function canStreamHandleFromDisk(filePath: string | null, sizeBytes: number): boolean {
  return (
    Boolean(filePath) &&
    isTauriRuntime() &&
    sizeBytes >= LARGE_DISK_STREAM_THRESHOLD_BYTES
  );
}

function inferImageMimeFromPath(filePath: string): string | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return null;
}

interface TabRuntime {
  original?: HistorySnapshot;
  compact?: boolean;
  detached?: boolean;
  viewportWidth: number;
  splitView: boolean;
  hydration: Promise<Error | null>;
  inFlightPromise: Promise<boolean> | null;
  autosaveTimer: number | null;
  settingsSaveTimer: number | null;
  pendingAutosaveAfterDraw: boolean;
}

type ExitPromptState =
  | { mode: 'tab'; tabId: string; fileNames: string[] }
  | { mode: 'close-tab'; tabId: string; fileNames: string[] }
  | { mode: 'window'; fileNames: string[] };

function isTabUnsaved(tab: PdfTabState): boolean {
  return tab.saveStatus === 'dirty' || tab.saveStatus === 'saving' || tab.saveStatus === 'error';
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

function snapshot(tab: PdfTabState): HistorySnapshot {
  const { annotations, deletedKeys, board, pageSizes } = tab;
  return { annotations, deletedKeys, board, pageSizes };
}

const noop = () => {};

export default function App() {
  const [leftPercent, setLeftPercent] = useState(50);
  const [splitPair, setSplitPair] = useState<[string, string] | null>(null);
  const [passwordRequests, setPasswordRequests] = useState<PasswordRequest[]>([]);
  const [panel,setPanel] = useState<Panel|null>(null);
  const [dialog, setDialog] = useState<'background' | 'tab' | 'new' | 'insert' | 'board' | null>(null);
  const [markdown, setMarkdown] = useState<TextAnnotation | null>(null);
  const [tabs, setTabs] = useState<PdfTabState[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [findRequest, setFindRequest] = useState<{ tabId: string; seq: number } | null>(null);
  const [findMatch, setFindMatch] = useState<FindMatch | null>(null);
  const [jumpRequest, setJumpRequest] = useState<{ tabId: string; page: number; seq: number } | null>(null);
  const [imageSelectionRequest, setImageSelectionRequest] = useState<{
    id: string;
    seq: number;
  } | null>(null);
  const [offerTour, setOfferTour] = useState(shouldOfferTour);
  const [tourOpen, setTourOpen] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [exitPrompt, setExitPrompt] = useState<ExitPromptState | null>(null);
  const [exitSaving, setExitSaving] = useState(false);
  const isWebRuntime = !isTauriRuntime();
  const [webStorageConsent, setWebStorageConsentState] = useState<WebStorageConsent>(() =>
    isTauriRuntime() ? 'denied' : getWebStorageConsent()
  );
  const [webStoragePersisted, setWebStoragePersisted] = useState(false);
  const [savedWebPdfs, setSavedWebPdfs] = useState<StoredWebPdfMeta[]>([]);
  const [webStoragePromptOpen, setWebStoragePromptOpen] = useState(false);
  const [webStorageRequesting, setWebStorageRequesting] = useState(false);
  const webStorageConsentRef = useRef(webStorageConsent);
  webStorageConsentRef.current = webStorageConsent;
  const [loadingState, setLoadingState] = useState<LoadingProgressState | null>(null);
  const [hostDragHover, setHostDragHover] = useState(false);
  const [windowDragHover, setWindowDragHover] = useState(false);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const dropTargetResolverRef = useRef<
    ((clientX: number, clientY: number) => { pageIndex: number; dropCenterPdf?: PdfPoint }) | null
  >(null);
  const recentDropRef = useRef<{ sig: string; at: number }>({ sig: '', at: 0 });

  // Global app-chrome preferences (dock layout, theme & autosave toggle)
  const [initialPrefs] = useState(loadPreferences);
  const [autosaveEnabled, setAutosaveEnabled] = useState<boolean>(initialPrefs.autosaveEnabled);
  const [toolbarPosition, setToolbarPosition] = useState<ToolbarPosition>(
    initialPrefs.toolbarPosition
  );
  const [theme, setTheme] = useState<ThemeMode>(initialPrefs.theme);
  // Active interaction mode always starts in Select/Scroll rather than getting stuck on a tool
  const [toolMode, setToolMode] = useState<ToolMode>('select');

  const [initialTools] = useState(loadToolDefaults);
  const toolDefaultsRef = useRef(initialTools);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      'content', getComputedStyle(document.documentElement).getPropertyValue('--bg-app').trim()
    );
  }, [theme]);

  useEffect(() => {
    savePreferences({
      ...getDefaultPreferences(),
      autosaveEnabled,
      toolbarPosition,
      theme,
    });
  }, [autosaveEnabled, toolbarPosition, theme]);

  // Synchronous per-tab state & runtime maps (never overwritten in render body)
  const tabsRef = useRef<Map<string, PdfTabState>>(new Map());
  const tabRuntimeRef = useRef<Map<string, TabRuntime>>(new Map());
  const activeTabIdRef = useRef<string | null>(null);
  const autosaveEnabledRef = useRef(autosaveEnabled);
  // Leave the discard choice meaningful even if the dialog stays open past the debounce.
  autosaveEnabledRef.current = autosaveEnabled && !exitPrompt;

  const viewportWidthRef = useRef(window.innerWidth);
  const isDrawingRef = useRef(false);
  const lastEraseGestureIdRef = useRef<string | null>(null);

  const activeTab = tabs.find((t) => t.tabId === activeTabId) ?? null;
  useEffect(() => {
    if (splitPair?.some(id => !tabs.some(tab => tab.tabId === id))) setSplitPair(null);
  }, [splitPair, tabs]);
  const {zen,toggle:toggleZen} = useZenMode(!!activeTab);
  const referenceTab = activeTab && splitPair?.includes(activeTab.tabId)
    ? tabs.find(tab => splitPair.includes(tab.tabId) && tab !== activeTab) : undefined;
  const [importBoardId, setImportBoardId] = useState<string | null>(null);
  // PDF.js searches and resolves chapter destinations against the immutable source.
  const pageNumbers = useMemo(() => activeTab && activeTab.pageSizes.length !== activeTab.pdfDoc.numPages
    ? pagePositions(activeTab.pageSizes) : null, [activeTab?.pageSizes, activeTab?.pdfDoc]);
  const outline = useMemo(() => {
    if (!pageNumbers) return activeTab?.outline ?? [];
    const mapChapters = (nodes: PdfTabState['outline']): PdfTabState['outline'] =>
      nodes.map(n => ({...n, pageNumber: n.pageNumber ? pageNumbers.get(n.pageNumber) ?? null : null, children: mapChapters(n.children)}));
    return mapChapters(activeTab?.outline ?? []);
  }, [activeTab?.outline, pageNumbers]);
  const displayedMatch = useMemo(() => findMatch && pageNumbers ? {
    ...findMatch, page: pageNumbers.get(findMatch.page) ?? findMatch.page,
  } : findMatch, [findMatch, pageNumbers]);
  const activeDocSettings = activeTab?.settings ?? DEFAULT_DOC_SETTINGS;

  const getOrCreateRuntime = (tabId: string): TabRuntime => {
    let rt = tabRuntimeRef.current.get(tabId);
    if (!rt) {
      rt = {
        viewportWidth: window.innerWidth,
        splitView: false,
        hydration: Promise.resolve(null),
        inFlightPromise: null,
        autosaveTimer: null,
        settingsSaveTimer: null,
        pendingAutosaveAfterDraw: false,
      };
      tabRuntimeRef.current.set(tabId, rt);
    }
    return rt;
  };

  const lastHostDirty = useRef<boolean | null>(null);
  const syncDirtyFlagToHost = useCallback(() => {
    let anyDirty = false;
    for (const tab of tabsRef.current.values()) {
      if (isTabUnsaved(tab)) {
        anyDirty = true;
        break;
      }
    }
    if (lastHostDirty.current !== anyDirty) {
      lastHostDirty.current = anyDirty;
      setHostDirtyFlag(anyDirty);
    }
  }, []);

  const commitTabState = useCallback(
    (tabId: string, updater: (prev: PdfTabState) => PdfTabState): PdfTabState | null => {
      const prev = tabsRef.current.get(tabId);
      if (!prev) return null;
      const next = updater(prev);
      if (next === prev) return prev;
      tabsRef.current.set(tabId, next);
      setTabs(Array.from(tabsRef.current.values()));
      syncDirtyFlagToHost();
      return next;
    },
    [syncDirtyFlagToHost]
  );

  const clearTabAutosaveTimer = useCallback((tabId: string) => {
    const rt = tabRuntimeRef.current.get(tabId);
    if (rt && rt.autosaveTimer !== null) {
      window.clearTimeout(rt.autosaveTimer);
      rt.autosaveTimer = null;
    }
  }, []);

  const clearTabSettingsTimer = useCallback((tabId: string) => {
    const rt = tabRuntimeRef.current.get(tabId);
    if (rt && rt.settingsSaveTimer !== null) {
      window.clearTimeout(rt.settingsSaveTimer);
      rt.settingsSaveTimer = null;
    }
  }, []);

  const persistTabSettingsNow = useCallback(
    (tabId: string) => {
      clearTabSettingsTimer(tabId);
      const tab = tabsRef.current.get(tabId);
      if (!tab) return;
      const docKey = getDocumentSettingsKey(tab.docHandle.filePath, tab.docHandle.fileName);
      saveDocumentSettings(docKey, {
        ...tab.settings,
        zoom: tab.zoom,
        currentPage: tab.currentPage,
        scrollLeft: tab.scrollLeft,
        scrollTop: tab.scrollTop,
      });
    },
    [clearTabSettingsTimer]
  );

  const schedulePersistTabSettings = useCallback(
    (tabId: string) => {
      const rt = getOrCreateRuntime(tabId);
      clearTabSettingsTimer(tabId);
      rt.settingsSaveTimer = window.setTimeout(() => {
        rt.settingsSaveTimer = null;
        persistTabSettingsNow(tabId);
      }, SETTINGS_SAVE_DEBOUNCE_MS);
    },
    [clearTabSettingsTimer, persistTabSettingsNow]
  );

  const updateActiveTabSettings = useCallback(
    (updater: (prev: DocumentSettings) => DocumentSettings) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      const tab = tabsRef.current.get(tabId);
      if (!tab) return;
      const settings = updater(tab.settings);
      if (tab.settings === settings) return;
      const defaults = rememberToolDefaults(settings, tab.settings);
      if (defaults) {
        toolDefaultsRef.current = defaults;
        for (const [id, other] of tabsRef.current) {
          if (id !== tabId) tabsRef.current.set(id, {...other, settings:{...other.settings,...defaults}});
        }
      }
      const updated = commitTabState(tabId, prev => ({ ...prev, settings }));
      if (updated) {
        persistTabSettingsNow(tabId);
      }
    },
    [commitTabState, persistTabSettingsNow]
  );

  // A tab has a single writer, shared by Save, Save As, autosave and close.
  const saveTab = useCallback(
    async (tabId: string, mode: 'auto' | 'save' | 'as' | 'force'): Promise<boolean> => {
      const rt = tabRuntimeRef.current.get(tabId);
      if (!rt) return false;
      while (rt.inFlightPromise) {
        const ok = await rt.inFlightPromise;
        if (!ok && mode !== 'as' && mode !== 'force' &&
            tabsRef.current.get(tabId)?.saveStatus !== 'dirty') return false;
        if (mode !== 'as' && tabsRef.current.get(tabId)?.saveStatus === 'saved') return true;
      }

      const run = async () => {
        const hydrationError = await rt.hydration;
        const tab = tabsRef.current.get(tabId);
        if (!tab || tab.protectedPdf) return false;
        if (mode === 'auto') {
          if (!autosaveEnabledRef.current || tab.saveStatus !== 'dirty') return false;
          if (isDrawingRef.current) {
            rt.pendingAutosaveAfterDraw = true;
            return false;
          }
        }
        const doc = tab.docHandle;
        const saveAs = mode === 'as' || !doc.canSaveInPlace;
        if (saveAs && mode === 'auto') return false;
        clearTabAutosaveTimer(tabId);
        rt.pendingAutosaveAfterDraw = false;
        commitTabState(tabId, (prev) => ({
          ...prev, saveStatus: 'saving', errorMessage: null, conflictError: false,
        }));
        try {
          if (hydrationError) throw hydrationError;
          // Always start from the opened revision. Undo can then restore deleted
          // third-party objects, and synthetic annotation indices remain stable.
          const evicted = doc.bytes.byteLength === 0;
          const source = evicted ? await tab.pdfDoc.getData() : doc.bytes;
          const bytes = await writeAnnotationsOffThread(
            source, tab.annotations, new Set(tab.deletedKeys), evicted,
            { backgrounds:tab.pageSizes.flatMap((p,index)=>p.background?[{index,paper:p.background}]:[]), inserted: insertedPages(tab.pageSizes), board: tab.board, compact:rt.compact }
          );
          if (!tabsRef.current.has(tabId)) return false;
          if (mode === 'auto' && (!autosaveEnabledRef.current || isDrawingRef.current)) {
            rt.pendingAutosaveAfterDraw = autosaveEnabledRef.current;
            commitTabState(tabId, (prev) => ({ ...prev, saveStatus: 'dirty' }));
            return false;
          }

          const result = saveAs
            ? await savePdfAs(doc.filePath ?? doc.fileName, bytes)
            : await savePdfInPlace(doc, bytes, mode === 'force').then(({ mtimeMs }) => ({
                fileName: doc.fileName,
                filePath: doc.filePath,
                fsHandle: doc.fsHandle,
                storageBackend: doc.storageBackend,
                canSaveInPlace: true,
                mtimeMs,
              }));
          if (!result) {
            commitTabState(tabId, (prev) => prev.editVersion !== tab.editVersion ? prev : {
              ...prev, saveStatus: tab.saveStatus, conflictError: tab.conflictError,
              errorMessage: tab.errorMessage,
            });
            return false;
          }
          commitTabState(tabId, (prev) => ({
            ...prev,
            docHandle: { ...doc, ...result, sizeBytes: bytes.byteLength },
            metadata: prev.metadata ? {
              ...prev.metadata, fileName: result.fileName, filePath: result.filePath,
              fileSizeBytes: bytes.byteLength,
            } : null,
            saveStatus: prev.editVersion === tab.editVersion ? 'saved' : 'dirty',
          }));
          if (saveAs) persistTabSettingsNow(tabId);
          if (isWebRuntime && (doc.storageBackend === 'browser-idb' || result.storageBackend === 'browser-idb')) {
            void listWebPdfsInStorage().then(setSavedWebPdfs);
          }
          return true;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          commitTabState(tabId, (prev) => ({
            ...prev, saveStatus: 'error',
            conflictError: msg.includes('modified on disk') || msg.includes('ECONFLICT'),
            errorMessage: msg,
          }));
          return false;
        }
      };
      rt.inFlightPromise = run().finally(() => { rt.inFlightPromise = null; });
      return rt.inFlightPromise;
    },
    [clearTabAutosaveTimer, commitTabState, persistTabSettingsNow]
  );

  const scheduleTabAutosave = useCallback(
    (tabId: string) => {
      const tab = tabsRef.current.get(tabId);
      if (!tab || !tab.docHandle.canSaveInPlace || !autosaveEnabledRef.current) return;

      const rt = getOrCreateRuntime(tabId);
      clearTabAutosaveTimer(tabId);
      rt.autosaveTimer = window.setTimeout(() => {
        rt.autosaveTimer = null;
        void saveTab(tabId, 'auto');
      }, AUTOSAVE_DEBOUNCE_MS);
    },
    [clearTabAutosaveTimer, saveTab]
  );

  useEffect(() => {
    for (const [id, rt] of tabRuntimeRef.current) {
      rt.pendingAutosaveAfterDraw = false;
      clearTabAutosaveTimer(id);
      if (autosaveEnabled && !exitPrompt && tabsRef.current.get(id)?.saveStatus === 'dirty') {
        scheduleTabAutosave(id);
      }
    }
  }, [autosaveEnabled, exitPrompt, clearTabAutosaveTimer, scheduleTabAutosave]);

  // Host close-window confirmation guard across all open tabs (Electron & Tauri)
  useEffect(() => {
    return subscribeHostCloseRequest(() => {
      for (const tabId of tabsRef.current.keys()) {
        persistTabSettingsNow(tabId);
      }
      const unsaved = Array.from(tabsRef.current.values()).filter(isTabUnsaved);
      if (unsaved.length === 0) {
        confirmHostWindowClose();
        return;
      }
      setExitPrompt({
        mode: 'window',
        fileNames: unsaved.map((t) => t.docHandle.fileName),
      });
    });
  }, [persistTabSettingsNow]);

  // Load web persistent storage state and saved browser PDFs (web & extension modes only)
  useEffect(() => {
    if (!isWebRuntime) return;
    void listWebPdfsInStorage().then(setSavedWebPdfs);
    void getPersistentStorageStatus().then((status) => {
      setWebStoragePersisted(status.persisted);
    });
  }, [isWebRuntime]);

  // Browser fallback unload confirmation when running in a standard browser tab
  useEffect(() => {
    if (isTauriRuntime()) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      for (const tabId of tabsRef.current.keys()) {
        persistTabSettingsNow(tabId);
      }
      for (const tab of tabsRef.current.values()) {
        if (isTabUnsaved(tab)) {
          e.preventDefault();
          e.returnValue = '';
          return;
        }
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [persistTabSettingsNow]);

  // Cleanup all PDFDocumentProxies, dedicated workers, and timers on unmount
  useEffect(() => {
    return () => {
      for (const [tabId, tab] of tabsRef.current.entries()) {
        clearTabAutosaveTimer(tabId);
        persistTabSettingsNow(tabId);
        void destroyPdfDocument(tab.pdfDoc);
      }
      tabsRef.current.clear();
      tabRuntimeRef.current.clear();
    };
  }, [clearTabAutosaveTimer, persistTabSettingsNow]);

  const beginFileReadProgress = useCallback(
    (info: { fileName: string; sizeBytes?: number }) => {
      setLoadingState({
        fileName: info.fileName,
        sizeBytes: info.sizeBytes,
        stage: 'Reading PDF from disk…',
      });
    },
    []
  );

  const openDocumentInTab = useCallback(
    async (handle: ActivePdfDocumentHandle, created = false, compact = false, detached = false) => {
      setGlobalError(null);

      // Focus existing tab if this exact file path is already open
      if (handle.filePath) {
        for (const existing of tabsRef.current.values()) {
          if (existing.docHandle.filePath === handle.filePath) {
            activeTabIdRef.current = existing.tabId;
            setActiveTabId(existing.tabId);
            setLoadingState(null);
            return;
          }
        }
      }

      const sizeBytes = handle.sizeBytes ?? handle.bytes.byteLength;
      setLoadingState({
        fileName: handle.fileName,
        sizeBytes,
        stage: 'Parsing PDF structure…',
      });
      // Yield one animation frame so the loading screen paints immediately before heavy worker transfers
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

      let protectedPdf = false;
      let cancelled = false;
      let nextPdfDoc;
      let sizes;
      try {
        nextPdfDoc = await loadPdfDocument(handle.bytes, {
          onPassword: (incorrect) => {
            protectedPdf = true;
            setLoadingState(null);
            return new Promise<string | null>(resolve => {
              const request: PasswordRequest = {
                name: handle.fileName,
                incorrect,
                respond: (password) => {
                  cancelled = password === null;
                  setPasswordRequests(queue => queue.filter(item => item !== request));
                  resolve(password);
                },
              };
              setPasswordRequests(queue => [...queue, request]);
            });
          },
          onProgress: (loaded, total) => {
            if (total > 0) {
              setLoadingState({
                fileName: handle.fileName,
                sizeBytes,
                stage: 'Loading PDF pages…',
                percent: Math.round((loaded / total) * 100),
              });
            }
          },
        });
        setLoadingState({
          fileName: handle.fileName,
          sizeBytes,
          stage: 'Preparing first page…',
          percent: 96,
        });
        sizes = await getInitialPageSizes(nextPdfDoc);
      } catch (err) {
        if (nextPdfDoc) void destroyPdfDocument(nextPdfDoc);
        setLoadingState(null);
        if (cancelled) return;
        throw err;
      }

      const info = await nextPdfDoc.getMetadata().then(m => m.info as {
        EncryptFilterName?: string; Subject?: unknown; Custom?: { EFSheets?: unknown };
      }).catch(() => undefined);
      // Some files permit reading without a password but require one to edit.
      protectedPdf ||= Boolean(info?.EncryptFilterName);
      const board = !protectedPdf && sizes.length === 1 ? readBoard(info?.Subject) : undefined;
      if (!protectedPdf && !board) restoreSheets(sizes, info?.Custom?.EFSheets);
      const viewWidth = window.innerWidth;
      const fit = sizes.length
        ? fitPageZoom(viewWidth, sizes[0].widthPt, viewWidth <= 640)
        : 1.2;
      const defaultZoom = Math.min(1.25, fit);

      const docKey = getDocumentSettingsKey(handle.filePath, handle.fileName);
      const savedSettings = created ? null : loadDocumentSettings(docKey);
      const initialDocSettings: DocumentSettings = savedSettings
        ? { ...savedSettings }
        : getDefaultDocumentSettings();
      const savedZoom = savedSettings?.zoom !== undefined ? clampZoom(savedSettings.zoom) : defaultZoom;
      const restoredZoom = viewWidth <= 1024 ? Math.min(savedZoom, fit) : savedZoom;
      const restoredPage =
        savedSettings?.currentPage !== undefined
          ? Math.max(1, Math.min(Math.max(1, sizes.length), Math.round(savedSettings.currentPage)))
          : 1;
      const restoredScrollLeft =
        savedSettings?.scrollLeft !== undefined ? Math.max(0, savedSettings.scrollLeft) : 0;
      const restoredScrollTop =
        savedSettings?.scrollTop !== undefined ? Math.max(0, savedSettings.scrollTop * restoredZoom / savedZoom) : 0;

      const rawBytes = handle.bytes;
      const evictIdleBuffer = !protectedPdf && canStreamHandleFromDisk(handle.filePath, sizeBytes);
      const attachBrowserIdb =
        !protectedPdf && !detached && isWebRuntime &&
        !handle.fsHandle &&
        !handle.storageId &&
        webStorageConsentRef.current === 'granted';
      const resolvedHandle: ActivePdfDocumentHandle = attachBrowserIdb
        ? {
            ...handle,
            storageId: `web-${crypto.randomUUID()}`,
            storageBackend: 'browser-idb',
            canSaveInPlace: true,
            bytes: evictIdleBuffer ? new Uint8Array(0) : rawBytes,
            sizeBytes,
          }
        : {
            ...handle,
            bytes: evictIdleBuffer ? new Uint8Array(0) : rawBytes,
            sizeBytes,
          };

      const tabId = crypto.randomUUID();
      const newTab: PdfTabState = {
        tabId,
        protectedPdf,
        covers: [],
        docHandle: resolvedHandle,
        pdfDoc: nextPdfDoc,
        pageSizes: sizes,
        board,
        camera: board ? {x:sizes[0].widthPt/2,y:sizes[0].heightPt/2} : undefined,
        annotations: [],
        deletedKeys: [],
        undoStack: [],
        redoStack: [],
        zoom: board && created ? 1 : restoredZoom,
        preFitZoom: null,
        currentPage: restoredPage,
        scrollLeft: restoredScrollLeft,
        scrollTop: restoredScrollTop,
        settings: {...initialDocSettings, ...toolDefaultsRef.current},
        saveStatus: created ? 'dirty' : 'idle',
        editVersion: 0,
        errorMessage: null,
        conflictError: false,
        outline: [],
        outlineLoaded: false,
        metadata: null,
      };

      tabsRef.current.set(tabId, newTab);
      const runtime = getOrCreateRuntime(tabId);
      runtime.compact = compact;
      runtime.detached = detached;
      activeTabIdRef.current = tabId;
      setToolMode('select');
      setTabs(Array.from(tabsRef.current.values()));
      setActiveTabId(tabId);
      setLoadingState(null);
      syncDirtyFlagToHost();
      if (created) scheduleTabAutosave(tabId);

      // Let Page 1 paint first, but never serialize before hydration completes.
      // Early edits have already captured history, so merge the original data there too.
      getOrCreateRuntime(tabId).hydration = (async () => {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 200));
        if (!tabsRef.current.has(tabId)) return null;
        try {
          if (protectedPdf) return null;
          const original = await readAnnotationsOffThread(rawBytes, evictIdleBuffer);
          const rt = tabRuntimeRef.current.get(tabId);
          if (!rt) return null;
          rt.original = {annotations:original,pageSizes:sizes,board,deletedKeys:[]};
          if (original.length) {
            const merge = <T extends HistorySnapshot>(snapshot: T): T => {
              const positions = snapshot.pageSizes.length === nextPdfDoc.numPages
                ? null : pagePositions(snapshot.pageSizes);
              const items = positions ? original.map(a => ({
                ...a, pageIndex: (positions.get(a.pageIndex + 1) ?? a.pageIndex + 1) - 1,
              })) : original;
              return { ...snapshot, annotations: [...items, ...snapshot.annotations] };
            };
            commitTabState(tabId, (prev) => ({
              ...merge(prev),
              undoStack: prev.undoStack.map(merge),
              redoStack: prev.redoStack.map(merge),
            }));
          }
          return null;
        } catch (error) {
          const message = 'Cannot save safely because existing annotations could not be loaded. ' +
            (error instanceof Error ? error.message : String(error));
          commitTabState(tabId, (prev) => ({ ...prev, errorMessage: message }));
          return new Error(message);
        }
      })();

      // 2. Extract document chapters (TOC) and metadata without blocking Page 1 rendering
      window.setTimeout(() => {
        if (!tabsRef.current.has(tabId)) return;
        void Promise.all([
          extractPdfOutline(nextPdfDoc, () => !tabsRef.current.has(tabId)),
          extractPdfMetadata(
            nextPdfDoc,
            {
              fileName: handle.fileName,
              filePath: handle.filePath,
              sizeBytes,
            },
            sizes[0]
          ),
        ])
          .then(([outline, metadata]) => {
            if (!tabsRef.current.has(tabId)) return;
            commitTabState(tabId, (prev) => ({
              ...prev,
              outline,
              outlineLoaded: true,
              metadata,
            }));
          })
          .catch(() => {
            if (!tabsRef.current.has(tabId)) return;
            commitTabState(tabId, (prev) => ({
              ...prev,
              outlineLoaded: true,
            }));
          });
      }, 120);
    },
    [commitTabState, syncDirtyFlagToHost, scheduleTabAutosave]
  );

  useEffect(() => {
    let active = true;
    // StrictMode replays effects. Only consume the one-shot CLI path on the live mount.
    Promise.resolve().then(() => active ? openInitialPdfIfPresent(beginFileReadProgress) : null)
      .then((initial) => {
        if (active && initial) {
          return openDocumentInTab(initial);
        }
      })
      .catch((err) => {
        if (active) {
          setLoadingState(null);
          setGlobalError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, [beginFileReadProgress, openDocumentInTab]);

  const applyActiveTabMutation = useCallback(
    (
      mutator: (curr: HistorySnapshot) => (Omit<HistorySnapshot, 'pageSizes'> & {
        pageSizes?: HistorySnapshot['pageSizes'];
      }) | null,
      recordUndo = true
    ) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      const tab = tabsRef.current.get(tabId);
      if (!tab || tab.protectedPdf) return;

      const curr = snapshot(tab);
      const next = mutator(curr);
      if (!next) return;

      commitTabState(tabId, (prev) => ({
        ...prev,
        ...next,
        undoStack: recordUndo
          ? [...prev.undoStack, curr].slice(-MAX_UNDO_HISTORY)
          : prev.undoStack,
        redoStack: recordUndo ? [] : prev.redoStack,
        saveStatus: 'dirty',
        editVersion: prev.editVersion + 1,
      }));
      scheduleTabAutosave(tabId);
    },
    [commitTabState, scheduleTabAutosave]
  );

  const handleAddHighlights = useCallback(
    (items: HighlightAnnotation[]) => {
      if (items.length === 0) return;
      updateActiveTabSettings((prev) =>
        prev.highlightColor === items[0].color ? prev : { ...prev, highlightColor: items[0].color }
      );
      applyActiveTabMutation((curr) => ({
        annotations: [...curr.annotations, ...items],
        deletedKeys: curr.deletedKeys,
      }));
    },
    [applyActiveTabMutation, updateActiveTabSettings]
  );

  const updateHighlight = useCallback(
    (
      highlightId: string,
      patch: Pick<HighlightAnnotation, 'color'> | Pick<HighlightAnnotation, 'comment'>
    ) => {
      applyActiveTabMutation((curr) => {
        let changed = false;
        const addedDeleted: string[] = [];
        const nextAnnotations = curr.annotations.map((a) => {
          if (
            a.type === 'highlight' &&
            a.id === highlightId &&
            ('color' in patch ? patch.color !== a.color : patch.comment !== a.comment)
          ) {
            changed = true;
            if (!a.createdByApp && a.sourceKey) {
              addedDeleted.push(a.sourceKey);
            }
            return { ...a, ...patch, createdByApp: true };
          }
          return a;
        });
        if (!changed) return null;
        return {
          annotations: nextAnnotations,
          deletedKeys:
            addedDeleted.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...addedDeleted]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleRecolorHighlight = useCallback(
    (id: string, color: string) => {
      updateHighlight(id, { color });
      updateActiveTabSettings((prev) => ({ ...prev, highlightColor: color }));
    },
    [updateHighlight, updateActiveTabSettings]
  );
  const handleComment = useCallback(
    (id: string, comment: string) => updateHighlight(id, { comment: comment || undefined }),
    [updateHighlight]
  );

  const handleDeleteHighlight = useCallback(
    (highlightId: string) => {
      applyActiveTabMutation((curr) => {
        const target = curr.annotations.find((a) => a.id === highlightId);
        if (!target) return null;
        return {
          annotations: curr.annotations.filter((a) => a.id !== highlightId),
          deletedKeys:
            !target.createdByApp && target.sourceKey
              ? Array.from(new Set([...curr.deletedKeys, target.sourceKey]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleAddInk = useCallback(
    (ink: InkAnnotation) => {
      applyActiveTabMutation((curr) => ({
        annotations: [...curr.annotations, ink],
        deletedKeys: curr.deletedKeys,
      }));
    },
    [applyActiveTabMutation]
  );

  const handleAddText = useCallback(
    (annot: TextAnnotation) => {
      applyActiveTabMutation((curr) => ({
        annotations: [...curr.annotations, annot],
        deletedKeys: curr.deletedKeys,
      }));
      setToolMode('select');
    },
    [applyActiveTabMutation]
  );

  const handleUpdateText = useCallback(
    (id: string, patch: Partial<TextAnnotation>) => {
      applyActiveTabMutation((curr) => {
        let changed = false;
        const addedDeleted: string[] = [];
        const nextAnnotations = curr.annotations.map((a) => {
          if (a.type === 'text' && a.id === id) {
            changed = true;
            if (!a.createdByApp && a.sourceKey) {
              addedDeleted.push(a.sourceKey);
            }
            return { ...a, ...patch, createdByApp: true };
          }
          return a;
        });
        if (!changed) return null;
        return {
          annotations: nextAnnotations,
          deletedKeys:
            addedDeleted.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...addedDeleted]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleDeleteText = useCallback(
    (id: string) => {
      applyActiveTabMutation((curr) => {
        const target = curr.annotations.find((a) => a.id === id);
        if (!target) return null;
        return {
          annotations: curr.annotations.filter((a) => a.id !== id),
          deletedKeys:
            !target.createdByApp && target.sourceKey
              ? Array.from(new Set([...curr.deletedKeys, target.sourceKey]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleAddShape = useCallback(
    (annot: ShapeAnnotation) => {
      applyActiveTabMutation((curr) => ({
        annotations: [...curr.annotations, annot],
        deletedKeys: curr.deletedKeys,
      }));
      setToolMode('select');
    },
    [applyActiveTabMutation]
  );

  const handleUpdateShape = useCallback(
    (id: string, patch: Partial<ShapeAnnotation>) => {
      applyActiveTabMutation((curr) => {
        let changed = false;
        const addedDeleted: string[] = [];
        const nextAnnotations = curr.annotations.map((a) => {
          if (a.type === 'shape' && a.id === id) {
            changed = true;
            if (!a.createdByApp && a.sourceKey) {
              addedDeleted.push(a.sourceKey);
            }
            return { ...a, ...patch, createdByApp: true };
          }
          return a;
        });
        if (!changed) return null;
        return {
          annotations: nextAnnotations,
          deletedKeys:
            addedDeleted.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...addedDeleted]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleDeleteShape = useCallback(
    (id: string) => {
      applyActiveTabMutation((curr) => {
        const target = curr.annotations.find((a) => a.id === id);
        if (!target) return null;
        return {
          annotations: curr.annotations.filter((a) => a.id !== id),
          deletedKeys:
            !target.createdByApp && target.sourceKey
              ? Array.from(new Set([...curr.deletedKeys, target.sourceKey]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleAddNote = useCallback(
    (annot: NoteAnnotation) => {
      applyActiveTabMutation((curr) => ({
        annotations: [...curr.annotations, annot],
        deletedKeys: curr.deletedKeys,
      }));
      setToolMode('select');
    },
    [applyActiveTabMutation]
  );

  const handleUpdateNote = useCallback(
    (id: string, patch: Partial<NoteAnnotation>) => {
      if (patch.color || patch.fontFamily || patch.fontSize) {
        updateActiveTabSettings((prev) => ({
          ...prev,
          noteColor: patch.color ?? prev.noteColor,
          noteFont: {
            fontFamily: patch.fontFamily ?? prev.noteFont.fontFamily,
            fontSize: patch.fontSize ?? prev.noteFont.fontSize,
          },
        }));
      }
      applyActiveTabMutation((curr) => {
        let changed = false;
        const addedDeleted: string[] = [];
        const nextAnnotations = curr.annotations.map((a) => {
          if (a.type === 'note' && a.id === id) {
            changed = true;
            if (!a.createdByApp && a.sourceKey) {
              addedDeleted.push(a.sourceKey);
            }
            return { ...a, ...patch, createdByApp: true };
          }
          return a;
        });
        if (!changed) return null;
        return {
          annotations: nextAnnotations,
          deletedKeys:
            addedDeleted.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...addedDeleted]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation, updateActiveTabSettings]
  );

  const handleDeleteNote = useCallback(
    (id: string) => {
      applyActiveTabMutation((curr) => {
        const target = curr.annotations.find((a) => a.id === id);
        if (!target) return null;
        return {
          annotations: curr.annotations.filter((a) => a.id !== id),
          deletedKeys:
            !target.createdByApp && target.sourceKey
              ? Array.from(new Set([...curr.deletedKeys, target.sourceKey]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleAddImage = useCallback(
    (annot: ImageAnnotation) => {
      applyActiveTabMutation((curr) => ({
        annotations: [...curr.annotations, annot],
        deletedKeys: curr.deletedKeys,
      }));
    },
    [applyActiveTabMutation]
  );

  const handleUpdateImage = useCallback(
    (id: string, patch: Partial<ImageAnnotation>) => {
      applyActiveTabMutation((curr) => {
        let changed = false;
        const addedDeleted: string[] = [];
        const nextAnnotations = curr.annotations.map((a) => {
          if (a.type === 'image' && a.id === id) {
            changed = true;
            if (!a.createdByApp && a.sourceKey) {
              addedDeleted.push(a.sourceKey);
            }
            return { ...a, ...patch, createdByApp: true };
          }
          return a;
        });
        if (!changed) return null;
        return {
          annotations: nextAnnotations,
          deletedKeys:
            addedDeleted.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...addedDeleted]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const handleDeleteImage = useCallback(
    (id: string) => {
      applyActiveTabMutation((curr) => {
        const target = curr.annotations.find((a) => a.id === id);
        if (!target) return null;
        return {
          annotations: curr.annotations.filter((a) => a.id !== id),
          deletedKeys:
            !target.createdByApp && target.sourceKey
              ? Array.from(new Set([...curr.deletedKeys, target.sourceKey]))
              : curr.deletedKeys,
        };
      });
    },
    [applyActiveTabMutation]
  );

  const insertImageBlob = useCallback(
    async (blob: Blob, targetPageIndex?: number, dropCenterPdf?: PdfPoint) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      const tab = tabsRef.current.get(tabId);
      if (!tab || tab.pageSizes.length === 0) return;

      const pageIndex = Math.max(
        0,
        Math.min(tab.pageSizes.length - 1, targetPageIndex ?? tab.currentPage - 1)
      );
      const pageSize = tab.pageSizes[pageIndex];

      try {
        const prepared = await prepareImageFile(blob);
        const placement = computeDefaultImagePlacement(
          prepared.naturalWidth,
          prepared.naturalHeight,
          pageSize.widthPt,
          pageSize.heightPt,
          tab.board ? undefined : dropCenterPdf,
          tab.board ? 0 : SIDE_MARGIN_PT
        );
        const center = dropCenterPdf ?? tab.camera;
        if (tab.board && center) {
          placement.x = center.x - placement.width / 2;
          placement.y = center.y + placement.height / 2;
        }
        const id = crypto.randomUUID();
        handleAddImage({
          id,
          type: 'image',
          pageIndex,
          x: placement.x,
          y: placement.y,
          width: placement.width,
          height: placement.height,
          mimeType: prepared.mimeType,
          dataBase64: prepared.dataBase64,
          aspectRatio: placement.width / Math.max(1, placement.height),
          opacity: 1.0,
          createdByApp: true,
        });
        setToolMode('select');
        setImageSelectionRequest((prev) => ({ id, seq: (prev?.seq ?? 0) + 1 }));
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [handleAddImage]
  );

  const triggerInsertImagePicker = useCallback(() => {
    if (!activeTabIdRef.current) return;
    imageInputRef.current?.click();
  }, []);

  const handleEraseIds = useCallback(
    (ids: string[], gestureId: string) => {
      if (ids.length === 0) return;
      const idSet = new Set(ids);
      const isFirstHitInGesture = lastEraseGestureIdRef.current !== gestureId;

      applyActiveTabMutation((curr) => {
        const removed = curr.annotations.filter((a) => idSet.has(a.id));
        if (removed.length === 0) return null;
        const removedThirdPartyKeys = removed
          .filter((a) => !a.createdByApp && a.sourceKey)
          .map((a) => a.sourceKey as string);

        if (isFirstHitInGesture) {
          lastEraseGestureIdRef.current = gestureId;
        }

        return {
          annotations: curr.annotations.filter((a) => !idSet.has(a.id)),
          deletedKeys:
            removedThirdPartyKeys.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...removedThirdPartyKeys]))
              : curr.deletedKeys,
        };
      }, isFirstHitInGesture);
    },
    [applyActiveTabMutation]
  );

  const handlePartialErase = useCallback(
    (pageIndex: number, pointsPdf: PdfPoint[], radiusPdf: number, gestureId: string) => {
      const isFirstHitInGesture = lastEraseGestureIdRef.current !== gestureId;

      applyActiveTabMutation((curr) => {
        const pageAnnots = curr.annotations.filter((a) => a.pageIndex === pageIndex);
        if (pageAnnots.length === 0) return null;

        const { nextPageAnnotations, removedSourceKeys, changed } =
          applyPartialEraseToAnnotations(pointsPdf, pageAnnots, radiusPdf);
        if (!changed) return null;

        if (isFirstHitInGesture) {
          lastEraseGestureIdRef.current = gestureId;
        }

        const otherPageAnnots = curr.annotations.filter((a) => a.pageIndex !== pageIndex);
        return {
          annotations: [...otherPageAnnots, ...nextPageAnnotations],
          deletedKeys:
            removedSourceKeys.length > 0
              ? Array.from(new Set([...curr.deletedKeys, ...removedSourceKeys]))
              : curr.deletedKeys,
        };
      }, isFirstHitInGesture);
    },
    [applyActiveTabMutation]
  );

  const handleDrawingStateChange = useCallback(
    (active: boolean) => {
      isDrawingRef.current = active;
      if (!active) {
        lastEraseGestureIdRef.current = null;
        for (const [id, rt] of tabRuntimeRef.current) {
          if (rt.pendingAutosaveAfterDraw) {
            rt.pendingAutosaveAfterDraw = false;
            scheduleTabAutosave(id);
          }
        }
      }
    },
    [scheduleTabAutosave]
  );

  const handleUndo = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const tab = tabsRef.current.get(tabId);
    if (!tab || tab.undoStack.length === 0) return;

    const previous = tab.undoStack[tab.undoStack.length - 1];
    const currentSnapshot = snapshot(tab);
    commitTabState(tabId, (prev) => ({
      ...prev,
      ...previous,
      currentPage: Math.min(prev.currentPage, previous.pageSizes.length),
      undoStack: prev.undoStack.slice(0, -1),
      redoStack: [...prev.redoStack, currentSnapshot].slice(-MAX_UNDO_HISTORY),
      saveStatus: 'dirty',
      editVersion: prev.editVersion + 1,
    }));
    scheduleTabAutosave(tabId);
  }, [commitTabState, scheduleTabAutosave]);

  const handleRedo = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const tab = tabsRef.current.get(tabId);
    if (!tab || tab.redoStack.length === 0) return;

    const next = tab.redoStack[tab.redoStack.length - 1];
    const currentSnapshot = snapshot(tab);
    commitTabState(tabId, (prev) => ({
      ...prev,
      ...next,
      currentPage: Math.min(prev.currentPage, next.pageSizes.length),
      undoStack: [...prev.undoStack, currentSnapshot].slice(-MAX_UNDO_HISTORY),
      redoStack: prev.redoStack.slice(0, -1),
      saveStatus: 'dirty',
      editVersion: prev.editVersion + 1,
    }));
    scheduleTabAutosave(tabId);
  }, [commitTabState, scheduleTabAutosave]);

  const handleOpen = useCallback(async () => {
    try {
      const opened = await openPdfFile(beginFileReadProgress);
      if (opened) {
        await openDocumentInTab(opened);
      }
    } catch (err) {
      setLoadingState(null);
      setGlobalError(err instanceof Error ? err.message : String(err));
    }
  }, [beginFileReadProgress, openDocumentInTab]);

  const handleAllowWebStorage = useCallback(async () => {
    setWebStorageRequesting(true);
    try {
      const status = await requestPersistentStoragePermission();
      setWebStoragePersisted(status.persisted);
      setWebStorageConsent('granted');
      setWebStorageConsentState('granted');
      webStorageConsentRef.current = 'granted';
      setWebStoragePromptOpen(false);

      // Upgrade any open browser tabs without a local FileSystemFileHandle to manual or opt-in automatic saves in IndexedDB
      for (const [id, tab] of tabsRef.current.entries()) {
        if (!tab.protectedPdf && !tabRuntimeRef.current.get(id)?.detached &&
            !tab.docHandle.fsHandle && tab.docHandle.storageBackend !== 'browser-idb') {
          const storageId = tab.docHandle.storageId ?? `web-${crypto.randomUUID()}`;
          commitTabState(id, (prev) => ({
            ...prev,
            docHandle: {
              ...prev.docHandle,
              storageId,
              storageBackend: 'browser-idb',
              canSaveInPlace: true,
            },
          }));
          if (tab.saveStatus === 'dirty') {
            scheduleTabAutosave(id);
          }
        }
      }
      void listWebPdfsInStorage().then(setSavedWebPdfs);
    } finally {
      setWebStorageRequesting(false);
    }
  }, [commitTabState, scheduleTabAutosave]);

  const handleDeclineWebStorage = useCallback(() => {
    setWebStorageConsent('denied');
    setWebStorageConsentState('denied');
    webStorageConsentRef.current = 'denied';
    setWebStoragePromptOpen(false);
  }, []);

  const handleRequestWebStorageToggle = useCallback(() => {
    if (webStorageConsentRef.current === 'granted') {
      setWebStorageConsent('denied');
      setWebStorageConsentState('denied');
      webStorageConsentRef.current = 'denied';
      for (const [id, tab] of tabsRef.current.entries()) {
        if (tab.docHandle.storageBackend === 'browser-idb') {
          clearTabAutosaveTimer(id);
          commitTabState(id, (prev) => ({
            ...prev,
            docHandle: {
              ...prev.docHandle,
              storageBackend: undefined,
              canSaveInPlace: false,
            },
          }));
        }
      }
      return;
    }
    setWebStoragePromptOpen(true);
  }, [clearTabAutosaveTimer, commitTabState]);

  const handleOpenSavedWebPdf = useCallback(
    async (id: string) => {
      try {
        const record = await loadWebPdfFromStorage(id);
        if (!record) return;
        await openDocumentInTab({
          fileName: record.fileName,
          filePath: null,
          mtimeMs: record.updatedAt,
          sizeBytes: record.sizeBytes,
          storageId: record.id,
          storageBackend: 'browser-idb',
          bytes: record.bytes,
          canSaveInPlace: true,
        });
      } catch (err) {
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [openDocumentInTab]
  );

  const handleDeleteSavedWebPdf = useCallback(async (id: string) => {
    try {
      await deleteWebPdfFromStorage(id);
      setSavedWebPdfs(await listWebPdfsInStorage());
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleClearWebStorage = useCallback(async () => {
    try {
      await clearAllWebPdfsInStorage();
      setSavedWebPdfs([]);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleOpenSample = useCallback(async (startTour = false) => {
    try {
      const sample = await openSamplePdf(beginFileReadProgress);
      await openDocumentInTab(sample);
      if (startTour) setTourOpen(true);
    } catch (err) {
      setLoadingState(null);
      setGlobalError(err instanceof Error ? err.message : String(err));
    }
  }, [beginFileReadProgress, openDocumentInTab]);

  const handleStartTour = () => {
    if (activeTab) setTourOpen(true);
    else void handleOpenSample(true);
  };

  const handleDropFile = useCallback(
    async (file: File) => {
      try {
        const opened = await openPdfFromDrop(file, beginFileReadProgress);
        await openDocumentInTab(opened);
      } catch (err) {
        setLoadingState(null);
        setGlobalError(err instanceof Error ? err.message : String(err));
      }
    },
    [beginFileReadProgress, openDocumentInTab]
  );

  const openDroppedPaths = useCallback(
    async (paths: string[], clientPos?: { x: number; y: number }) => {
      const clean = paths.filter((p) => typeof p === 'string' && p.length > 0);
      if (clean.length === 0) return;

      const sig = clean.slice().sort().join('\0');
      const now = Date.now();
      if (sig === recentDropRef.current.sig && now - recentDropRef.current.at < 800) {
        return;
      }
      recentDropRef.current = { sig, at: now };

      for (const filePath of clean) {
        if (filePath.toLowerCase().endsWith('.pdf')) {
          try {
            const handle = await openPdfByPath(filePath, beginFileReadProgress);
            await openDocumentInTab(handle);
          } catch (err) {
            setLoadingState(null);
            setGlobalError(err instanceof Error ? err.message : String(err));
          }
          continue;
        }

        const imageMime = inferImageMimeFromPath(filePath);
        if (imageMime && activeTabIdRef.current) {
          try {
            const raw = await readBinaryFileByPath(filePath);
            const copy = new Uint8Array(raw.byteLength);
            copy.set(raw);
            const blob = new Blob([copy], { type: imageMime });
            const target =
              clientPos && dropTargetResolverRef.current
                ? dropTargetResolverRef.current(clientPos.x, clientPos.y)
                : null;
            await insertImageBlob(blob, target?.pageIndex, target?.dropCenterPdf);
          } catch (err) {
            setGlobalError(err instanceof Error ? err.message : String(err));
          }
        }
      }
    },
    [beginFileReadProgress, insertImageBlob, openDocumentInTab]
  );

  // Native OS file-drop listener for Tauri desktop window (Webview + Window events)
  useEffect(() => {
    return subscribeHostFileDrops({
      onHoverChange: (hovering) => setHostDragHover(hovering),
      onDropPaths: (paths, physicalPos) => {
        const dpr = window.devicePixelRatio || 1;
        const clientPos = physicalPos
          ? { x: physicalPos.x / dpr, y: physicalPos.y / dpr }
          : undefined;
        void openDroppedPaths(paths, clientPos);
      },
    });
  }, [openDroppedPaths]);

  // Global window-level HTML5 drag-drop guard: opens dropped PDFs anywhere on the window and prevents WebView navigation crashes
  useEffect(() => {
    const hasFileTransfer = (dt: DataTransfer | null): boolean => {
      if (!dt) return false;
      const types = Array.from(dt.types ?? []);
      return types.includes('Files') || types.includes('text/uri-list');
    };

    const onWindowDragOver = (e: globalThis.DragEvent) => {
      if (!hasFileTransfer(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      setWindowDragHover(true);
    };

    const onWindowDragLeave = (e: globalThis.DragEvent) => {
      if (e.relatedTarget === null || !document.documentElement.contains(e.relatedTarget as Node)) {
        setWindowDragHover(false);
      }
    };

    const onWindowDrop = (e: globalThis.DragEvent) => {
      if (!hasFileTransfer(e.dataTransfer)) return;
      e.preventDefault();
      setWindowDragHover(false);
      setHostDragHover(false);

      const uriPaths = decodeFileUriList(e.dataTransfer?.getData('text/uri-list') ?? '');
      if (isTauriRuntime() && uriPaths.length > 0) {
        void openDroppedPaths(uriPaths, { x: e.clientX, y: e.clientY });
        return;
      }

      const files = Array.from(e.dataTransfer?.files ?? []);
      const pdfFiles = files.filter(
        (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
      );
      if (pdfFiles.length > 0) {
        void (async () => {
          for (const pdfFile of pdfFiles) {
            await handleDropFile(pdfFile);
          }
        })();
        return;
      }

      const imageFile = files.find((f) => isSupportedImageFile(f));
      if (imageFile && activeTabIdRef.current) {
        const target = dropTargetResolverRef.current?.(e.clientX, e.clientY);
        void insertImageBlob(imageFile, target?.pageIndex, target?.dropCenterPdf);
      }
    };

    window.addEventListener('dragover', onWindowDragOver);
    window.addEventListener('dragleave', onWindowDragLeave);
    window.addEventListener('drop', onWindowDrop);
    return () => {
      window.removeEventListener('dragover', onWindowDragOver);
      window.removeEventListener('dragleave', onWindowDragLeave);
      window.removeEventListener('drop', onWindowDrop);
    };
  }, [handleDropFile, insertImageBlob, openDroppedPaths]);

  const handleSaveAs = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    if (tabId) await saveTab(tabId, 'as');
  }, [saveTab]);

  const handleSelectTab = useCallback((tabId: string) => {
    if (!tabsRef.current.has(tabId)) return;
    activeTabIdRef.current = tabId;
    setActiveTabId(tabId);
  }, []);

  const pairTab = (id: string) => {
    const other = activeTabId && activeTabId !== id ? activeTabId : tabs.find(tab => tab.tabId !== id)?.tabId;
    if (!other) return;
    const left = id === activeTabId ? id : other;
    setSplitPair([left, left === id ? other : id]);
    setLeftPercent(50);
    handleSelectTab(left);
  };

  const finalizeCloseTab = useCallback(
    (tabId: string) => {
      clearTabAutosaveTimer(tabId);
      persistTabSettingsNow(tabId);
      const allIds = Array.from(tabsRef.current.keys());
      const idx = allIds.indexOf(tabId);

      const currentTab = tabsRef.current.get(tabId);
      if (currentTab) {
        void destroyPdfDocument(currentTab.pdfDoc);
      }
      tabsRef.current.delete(tabId);
      tabRuntimeRef.current.delete(tabId);

      const remaining = Array.from(tabsRef.current.values());
      setTabs(remaining);

      if (activeTabIdRef.current === tabId) {
        const nextTab = remaining[Math.min(idx, remaining.length - 1)] ?? null;
        const nextId = nextTab ? nextTab.tabId : null;
        activeTabIdRef.current = nextId;
        setActiveTabId(nextId);
      }
      syncDirtyFlagToHost();
    },
    [clearTabAutosaveTimer, persistTabSettingsNow, syncDirtyFlagToHost]
  );

  const exitPromptRef = useRef<ExitPromptState | null>(null);
  exitPromptRef.current = exitPrompt;

  const handleCloseTab = useCallback(
    (tabId: string, requireConfirm = false) => {
      const tab = tabsRef.current.get(tabId);
      if (!tab) return;

      if (isTabUnsaved(tab)) {
        setExitPrompt({
          mode: 'tab',
          tabId,
          fileNames: [tab.docHandle.fileName],
        });
        return;
      }

      if (requireConfirm) {
        setExitPrompt({
          mode: 'close-tab',
          tabId,
          fileNames: [tab.docHandle.fileName],
        });
        return;
      }

      finalizeCloseTab(tabId);
    },
    [finalizeCloseTab]
  );

  const handleConfirmSaveAndExit = useCallback(async () => {
    if (!exitPrompt || exitSaving) return;
    setExitSaving(true);

    const targets =
      exitPrompt.mode === 'tab'
        ? ([tabsRef.current.get(exitPrompt.tabId)].filter(Boolean) as PdfTabState[])
        : Array.from(tabsRef.current.values()).filter(isTabUnsaved);

    let failedTabId: string | null = null;
    for (const target of targets) {
      clearTabAutosaveTimer(target.tabId);
      const ok = await saveTab(target.tabId, 'save');
      if (!ok && !failedTabId) failedTabId = target.tabId;
    }

    // A concurrent edit or another queued save must never be lost on exit.
    for (const tab of tabsRef.current.values()) {
      if (exitPrompt.mode === 'tab' && exitPrompt.tabId !== tab.tabId) continue;
      if (isTabUnsaved(tab)) failedTabId ??= tab.tabId;
    }

    setExitSaving(false);

    if (failedTabId) {
      setExitPrompt(null);
      activeTabIdRef.current = failedTabId;
      setActiveTabId(failedTabId);
      return;
    }

    const closingMode = exitPrompt;
    setExitPrompt(null);
    if (closingMode.mode === 'tab') {
      finalizeCloseTab(closingMode.tabId);
    } else {
      for (const tabId of tabsRef.current.keys()) {
        persistTabSettingsNow(tabId);
      }
      confirmHostWindowClose();
    }
  }, [
    clearTabAutosaveTimer,
    exitPrompt,
    exitSaving,
    finalizeCloseTab,
    saveTab,
    persistTabSettingsNow,
  ]);

  const handleConfirmDiscardAndExit = useCallback(() => {
    if (!exitPrompt || exitSaving) return;
    const closingMode = exitPrompt;
    setExitPrompt(null);

    if (closingMode.mode === 'tab' || closingMode.mode === 'close-tab') {
      finalizeCloseTab(closingMode.tabId);
      return;
    }

    for (const tabId of tabsRef.current.keys()) {
      clearTabAutosaveTimer(tabId);
      persistTabSettingsNow(tabId);
    }
    confirmHostWindowClose();
  }, [clearTabAutosaveTimer, exitPrompt, exitSaving, finalizeCloseTab, persistTabSettingsNow]);

  const handleCancelExit = useCallback(() => {
    if (exitSaving) return;
    setExitPrompt(null);
  }, [exitSaving]);

  const handleZoomChange = useCallback(
    (nextZoom: number) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      commitTabState(tabId, (prev) => ({
        ...prev,
        zoom: clampZoom(nextZoom),
        preFitZoom: null,
      }));
      schedulePersistTabSettings(tabId);
    },
    [commitTabState, schedulePersistTabSettings]
  );

  const handleCurrentPageChange = useCallback(
    (page: number) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      commitTabState(tabId, (prev) =>
        prev.currentPage === page ? prev : { ...prev, currentPage: page }
      );
      schedulePersistTabSettings(tabId);
    },
    [commitTabState, schedulePersistTabSettings]
  );

  const handleScrollPositionChange = useCallback(
    (pos: { scrollLeft: number; scrollTop: number }) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      const existing = tabsRef.current.get(tabId);
      if (!existing) return;
      // Update scroll coordinates silently in ref without re-rendering all components on every scroll frame
      tabsRef.current.set(tabId, {
        ...existing,
        scrollLeft: pos.scrollLeft,
        scrollTop: pos.scrollTop,
      });
      schedulePersistTabSettings(tabId);
    },
    [schedulePersistTabSettings]
  );

  const handleFitWidth = useCallback((toggle: boolean) => {
    const tabId = activeTabIdRef.current;
    if (!tabId) return;
    const tab = tabsRef.current.get(tabId);
    if (!tab || tab.pageSizes.length === 0) return;

    if (tab.board) {
      const b = boardBounds(tab.annotations, tab.board);
      commitTabState(tabId, prev => ({...prev, camera:{x:b.x+b.width/2, y:b.y+b.height/2},
        zoom: clampZoom(Math.min((window.innerWidth-32)/b.width, (window.innerHeight-150)/b.height))}));
      return;
    }
    if (toggle && tab.preFitZoom !== null) {
      const restoreZoom = tab.preFitZoom;
      commitTabState(tabId, (prev) => ({
        ...prev,
        zoom: restoreZoom,
        preFitZoom: null,
      }));
      schedulePersistTabSettings(tabId);
      return;
    }

    const maxPt = Math.max(...tab.pageSizes.map((p) => p.widthPt));
    const fitZoom = fitPageZoom(viewportWidthRef.current, maxPt, window.innerWidth <= 640);

    if (toggle && Math.abs(tab.zoom - fitZoom) < 0.02) {
      commitTabState(tabId, (prev) => ({
        ...prev,
        zoom: 1.0,
        preFitZoom: null,
      }));
      schedulePersistTabSettings(tabId);
      return;
    }

    commitTabState(tabId, (prev) => ({
      ...prev,
      preFitZoom: prev.preFitZoom ?? prev.zoom,
      zoom: fitZoom,
    }));
    schedulePersistTabSettings(tabId);
  }, [commitTabState, schedulePersistTabSettings]);

  const handleToolbarPositionChange = useCallback((pos: ToolbarPosition) => {
    setToolbarPosition(pos);
  }, []);

  const handleToggleSideMargins = useCallback(() => {
    updateActiveTabSettings((prev) => ({ ...prev, sideMarginsExpanded: !prev.sideMarginsExpanded }));
  }, [updateActiveTabSettings]);

  const handleToggleSidebar = useCallback(() => {
    updateActiveTabSettings((prev) => ({ ...prev, sidebarOpen: !prev.sidebarOpen }));
  }, [updateActiveTabSettings]);

  const handleSelectSidebarTab = useCallback(
    (tab: SidebarTab) => {
      updateActiveTabSettings((prev) => ({ ...prev, sidebarTab: tab }));
    },
    [updateActiveTabSettings]
  );

  const handleCloseSidebar = useCallback(() => {
    updateActiveTabSettings((prev) => ({ ...prev, sidebarOpen: false }));
  }, [updateActiveTabSettings]);

  const handleHighlightColorChange = useCallback(
    (color: string) => {
      updateActiveTabSettings((prev) => ({ ...prev, highlightColor: color }));
    },
    [updateActiveTabSettings]
  );

  const handleInkColorChange = useCallback(
    (color: string) => {
      updateActiveTabSettings((prev) => ({ ...prev, inkColor: color }));
    },
    [updateActiveTabSettings]
  );

  const handleInkWidthChange = useCallback(
    (width: number) => {
      updateActiveTabSettings((prev) => ({ ...prev, inkWidth: width }));
    },
    [updateActiveTabSettings]
  );

  const handleEraserModeChange = useCallback(
    (mode: EraserMode) => {
      updateActiveTabSettings((prev) => ({ ...prev, eraserMode: mode }));
    },
    [updateActiveTabSettings]
  );

  const handleEraserSizeChange = useCallback(
    (size: number) => {
      updateActiveTabSettings((prev) => ({ ...prev, eraserSize: size }));
    },
    [updateActiveTabSettings]
  );

  const handleNoteFontChange = useCallback(
    (patch: Partial<FontSettings>) => {
      updateActiveTabSettings(prev => ({ ...prev, noteFont: { ...prev.noteFont, ...patch } }));
    },
    [updateActiveTabSettings]
  );

  const handleNoteColorChange = useCallback(
    (color: string) => {
      updateActiveTabSettings((prev) => ({ ...prev, noteColor: color }));
    },
    [updateActiveTabSettings]
  );

  // Covers belong to a tab's study session. They never dirty or serialize the PDF.
  const changeCovers = useCallback(
    (change: (items: SpoilerCoverItem[]) => SpoilerCoverItem[]) => {
      const id = activeTabIdRef.current;
      if (id) commitTabState(id, (tab) => ({ ...tab, covers: change(tab.covers) }));
    },
    [commitTabState]
  );

  const handleNewSpoilerCover = useCallback(
    (curtain = false) => {
      changeCovers((items) => [
        ...items,
        createDefaultCover(
          viewportWidthRef.current || window.innerWidth,
          Math.max(360, window.innerHeight - 100),
          { curtain, offsetIndex: items.length }
        ),
      ]);
    },
    [changeCovers]
  );

  const handleUpdateSpoilerCover = useCallback(
    (id: string, updater: (prev: SpoilerCoverItem) => SpoilerCoverItem) =>
      changeCovers((items) => items.map((c) => (c.id === id ? updater(c) : c))),
    [changeCovers]
  );

  const handleDuplicateSpoilerCover = useCallback(
    (source: SpoilerCoverItem) => {
      changeCovers((items) => [
        ...items,
        {
          ...source,
          id: crypto.randomUUID(),
          x: source.curtain
            ? 0
            : Math.min(Math.max(0, viewportWidthRef.current - source.width), source.x + 24),
          y: Math.min(Math.max(0, window.innerHeight - 100 - source.height), source.y + 24),
          hidden: false,
        },
      ]);
    },
    [changeCovers]
  );

  const handleRemoveSpoilerCover = useCallback(
    (id: string) => {
      changeCovers((items) => items.filter((c) => c.id !== id));
    },
    [changeCovers]
  );

  const handleToggleSpoilersVisible = useCallback(() => changeCovers(toggleCovers), [changeCovers]);

  const handleDisableSpoilersClickThrough = useCallback(() => {
    changeCovers((items) => items.map((c) => (c.clickThrough ? { ...c, clickThrough: false } : c)));
  }, [changeCovers]);

  const handleRemoveAllSpoilers = useCallback(() => changeCovers(() => []), [changeCovers]);

  const handleTextStyleChange = useCallback(
    (patch: Partial<TextStyleConfig>) => {
      updateActiveTabSettings((prev) => ({ ...prev, textStyle: { ...prev.textStyle, ...patch } }));
    },
    [updateActiveTabSettings]
  );

  const handleShapeStyleChange = useCallback(
    (patch: Partial<ShapeStyleConfig>) => {
      updateActiveTabSettings((prev) => {
        const shapeStyle = { ...prev.shapeStyle, ...patch };
        if (isLine(shapeStyle.kind) && !shapeStyle.strokeWidth) shapeStyle.strokeWidth = 2.5;
        return { ...prev, shapeStyle };
      });
    },
    [updateActiveTabSettings]
  );

  const handleJumpToPage = useCallback(
    (page: number) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      handleCurrentPageChange(page);
      setJumpRequest((prev) => ({ tabId, page, seq: (prev?.seq ?? 0) + 1 }));
    },
    [handleCurrentPageChange]
  );

  const splitView = !!referenceTab;
  const handleViewportWidthMeasure = useCallback((widthPx: number) => {
    const tabId = activeTabIdRef.current;
    if (!tabId || widthPx <= 0) return;
    viewportWidthRef.current = widthPx;
    const runtime = getOrCreateRuntime(tabId);
    const previousWidth = runtime.viewportWidth;
    runtime.viewportWidth = widthPx;
    const wasSplit = runtime.splitView;
    runtime.splitView = splitView;
    if (splitView || wasSplit || Math.abs(previousWidth - widthPx) < 1) return;
    commitTabState(tabId, (tab) => {
      if (!tab.pageSizes.length || (window.innerWidth > 1024 && tab.preFitZoom === null)) return tab;
      const widest = tab.pageSizes.reduce((max, page) => Math.max(max, page.widthPt), 0);
      const zoom = fitPageZoom(widthPx, widest, window.innerWidth <= 640);
      return tab.zoom === zoom ? tab : { ...tab, zoom };
    });
  }, [commitTabState, splitView]);

  const handlePageIntrinsicSize = useCallback(
    (pageNumber: number, widthPt: number, heightPt: number) => {
      const tabId = activeTabIdRef.current;
      if (!tabId) return;
      commitTabState(tabId, (prev) => {
        const idx = pageNumber - 1;
        const existing = prev.pageSizes[idx];
        if (
          !existing ||
          (Math.abs(existing.widthPt - widthPt) <= 0.5 &&
            Math.abs(existing.heightPt - heightPt) <= 0.5)
        ) {
          return prev;
        }
        const nextSizes = prev.pageSizes.slice();
        nextSizes[idx] = { ...existing, widthPt, heightPt };
        return { ...prev, pageSizes: nextSizes };
      });
    },
    [commitTabState]
  );

  const openFind = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (tabId && !tabsRef.current.get(tabId)?.board) setFindRequest(prev => ({ tabId, seq: (prev?.seq ?? 0) + 1 }));
  }, []);

  const closeFind = useCallback(() => {
    setFindRequest(null);
    setFindMatch(null);
    document.querySelector<HTMLElement>('.viewport')?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    setFindRequest(null);
    setFindMatch(null);
  }, [activeTabId]);

  // Global keyboard shortcuts (including Ctrl+W close tab, Ctrl+Tab cycle tabs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (exitPromptRef.current || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') setToolMode(mode => mode === 'markdown' ? 'select' : mode);
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const inFind = e.target instanceof HTMLElement && e.target.closest('.pdf-find');
      if (mod && !e.altKey && !e.shiftKey && key === 'f' && activeTabIdRef.current &&
          !tourOpen && !webStoragePromptOpen && (inFind || !isEditableTarget(e.target))) {
        e.preventDefault();
        openFind();
        return;
      }
      if (key === 'escape' && findRequest && !tourOpen && !webStoragePromptOpen &&
          e.target instanceof HTMLElement && e.target.closest('.viewport') && !isEditableTarget(e.target)) {
        closeFind();
        return;
      }
      const saveFromText = mod && key === 's' && e.target instanceof HTMLElement &&
        e.target.closest('.text-annot-box, .sticky-note-card');
      if (isEditableTarget(e.target) && !saveFromText) return;

      if (!mod && !e.altKey) {
        if (activeTabIdRef.current && tabsRef.current.get(activeTabIdRef.current)?.protectedPdf) return;
        if (key === 'v') {
          setToolMode('select');
          return;
        }
        if (key === 'h') {
          setToolMode('highlight');
          return;
        }
        if (key === 'd') {
          setToolMode('ink');
          return;
        }
        if (key === 't') {
          setToolMode('text');
          return;
        }
        if (key === 's') {
          setToolMode('shape');
          return;
        }
        if (key === 'n') {
          setToolMode('note');
          return;
        }
        if (key === 'i') {
          triggerInsertImagePicker();
          return;
        }
        if (key === 'e') {
          setToolMode('eraser');
          return;
        }
      }

      if (!mod) return;

      // Global Spoiler Cover shortcuts matching github.com/indeedSunil/spoiler-cover
      if (activeTabIdRef.current && e.altKey && key === 'h') {
        e.preventDefault();
        handleToggleSpoilersVisible();
        return;
      }
      if (activeTabIdRef.current && e.altKey && key === 'u') {
        e.preventDefault();
        handleDisableSpoilersClickThrough();
        return;
      }

      if (key === 'o') {
        e.preventDefault();
        void handleOpen();
      } else if (key === 'w') {
        if (activeTabIdRef.current && !exitPromptRef.current) {
          e.preventDefault();
          void handleCloseTab(activeTabIdRef.current, true);
        }
      } else if (key === 'tab') {
        const list = Array.from(tabsRef.current.values());
        if (list.length > 1 && activeTabIdRef.current) {
          e.preventDefault();
          const curIdx = list.findIndex((t) => t.tabId === activeTabIdRef.current);
          const offset = e.shiftKey ? -1 : 1;
          const next = list[(curIdx + offset + list.length) % list.length];
          handleSelectTab(next.tabId);
        }
      } else if (key === 's' && e.shiftKey) {
        e.preventDefault();
        void handleSaveAs();
      } else if (key === 's') {
        e.preventDefault();
        if (activeTabIdRef.current) {
          void saveTab(activeTabIdRef.current, 'save');
        }
      } else if (key === 'z' && e.shiftKey) {
        e.preventDefault();
        handleRedo();
      } else if (key === 'z') {
        e.preventDefault();
        handleUndo();
      } else if (key === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (key === '=' || key === '+') {
        e.preventDefault();
        const cur = activeTabIdRef.current ? tabsRef.current.get(activeTabIdRef.current) : null;
        if (cur) handleZoomChange(Number((cur.zoom * 1.15).toFixed(3)));
      } else if (key === '-') {
        e.preventDefault();
        const cur = activeTabIdRef.current ? tabsRef.current.get(activeTabIdRef.current) : null;
        if (cur) handleZoomChange(Number((cur.zoom / 1.15).toFixed(3)));
      } else if (key === 'b') {
        if (activeTabIdRef.current) {
          e.preventDefault();
          handleToggleSidebar();
        }
      } else if (key === '0') {
        e.preventDefault();
        handleZoomChange(1.0);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    closeFind,
    findRequest,
    openFind,
    tourOpen,
    webStoragePromptOpen,
    handleCloseTab,
    handleDisableSpoilersClickThrough,
    handleOpen,
    handleRedo,
    handleSaveAs,
    handleSelectTab,
    handleToggleSidebar,
    handleToggleSpoilersVisible,
    handleUndo,
    handleZoomChange,
    saveTab,
    triggerInsertImagePicker,
  ]);

  // Clipboard image paste (Ctrl+V with an image in the system clipboard)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isEditableTarget(e.target) || !activeTabIdRef.current) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/') && item.type !== 'image/svg+xml') {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            void insertImageBlob(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [insertImageBlob]);

  const createDocument = async (paper: Paper, widthPt: number, heightPt: number, board = false) => {
    setDialog(null);
    try {
      const { createNotebook } = await import('./core/pdfPaper');
      const bytes = await createNotebook(paper, widthPt, heightPt, board);
      const base = board ? 'Whiteboard' : 'Untitled';
      let name = base + '.pdf';
      for (let n = 2; tabs.some((t) => t.docHandle.fileName === name); n++)
        name = base + ' ' + n + '.pdf';
      await openDocumentInTab({ bytes, fileName: name, filePath: null, canSaveInPlace: false }, true);
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : String(error));
    }
  };
  const newBoard = () => void createDocument({ ...defaultPaper, pattern: 'dots' }, 960, 600, true);
  const applyPaper = async (sheet: InsertedPage) => {
    if (dialog === 'new') return createDocument(sheet.paper, sheet.widthPt, sheet.heightPt);
    if (!activeTab) return;
    setDialog(null);
    if(dialog==='background'){
      const index = activeTab.currentPage - 1;
      applyActiveTabMutation(curr => curr.pageSizes[index]?.paper ? {
        ...curr, pageSizes: curr.pageSizes.map((page, i) => i === index ? { ...page, paper: sheet.paper } : page),
      } : null);
      return;
    }
    if (activeTab.board) {
      applyActiveTabMutation((curr) => ({ ...curr, board: sheet.paper }));
      return;
    }
    // Match the actual target dimensions, including mixed sizes on unmounted pages.
    const target = activeTab.pageSizes[sheet.matchIndex ?? -1];
    if (target && !target.paper) {
      try {
        const page = await activeTab.pdfDoc.getPage(target.sourceNumber ?? target.pageNumber);
        const view = page.getViewport({ scale: 1 });
        sheet = { ...sheet, widthPt: view.width, heightPt: view.height };
      } catch {
        setGlobalError('Could not read the target page size.');
        return;
      }
    }
    if (activeTabIdRef.current !== activeTab.tabId) return;
    const { index } = sheet;
    applyActiveTabMutation((curr) => ({
      ...curr,
      pageSizes: insertSheet(curr.pageSizes, sheet),
      annotations: curr.annotations.map((a) =>
        a.pageIndex < index ? a : { ...a, pageIndex: a.pageIndex + 1 }
      ),
    }));
    handleJumpToPage(index + 1);
  };

  const chooseTool = async (tool: Tool) => {
    if (tool !== 'insert') {
      setPanel(tool);
      return;
    }
    setPanel(null);
    if (!activeTab) await handleOpen();
    const id = activeTabIdRef.current;
    if (id && !tabsRef.current.get(id)?.protectedPdf) setDialog('insert');
  };

  const readyTab = async () => {
    if (!activeTab) throw Error('Choose an open document.');
    const rt = tabRuntimeRef.current.get(activeTab.tabId);
    const error = await rt?.hydration;
    if (error) throw error;
    const tab = tabsRef.current.get(activeTab.tabId);
    if (!rt?.original || !tab || activeTabIdRef.current !== tab.tabId)
      throw Error('The active document changed.');
    return { tab, original: rt.original, compact: rt.compact };
  };
  const resetDocument = async (kind: 'clear' | 'reset') => {
    const { tab, original } = await readyTab();
    applyActiveTabMutation((curr) =>
      kind === 'reset'
        ? original
        : {
            ...curr,
            annotations: [],
            deletedKeys: Array.from(
              new Set([
                ...curr.deletedKeys,
                ...curr.annotations.flatMap((a) =>
                  !a.createdByApp && a.sourceKey ? [a.sourceKey] : []
                ),
              ])
            ),
          }
    );
    if (kind === 'reset' && !tab.board)
      handleJumpToPage(Math.min(original.pageSizes.length, tab.currentPage));
    setToolMode('select');
    setFindRequest(null);
  };
  const getCurrentBytes = async (expandMargins: boolean) => {
    const { tab, compact } = await readyTab();
    const evicted = !tab.docHandle.bytes.length;
    const source = evicted ? await tab.pdfDoc.getData() : tab.docHandle.bytes;
    if (tab.editVersion === 0 && !expandMargins && !tab.board) return source;
    return writeAnnotationsOffThread(source, tab.annotations, new Set(tab.deletedKeys), evicted, {
      backgrounds:tab.pageSizes.flatMap((p,index)=>p.background?[{index,paper:p.background}]:[]), inserted: insertedPages(tab.pageSizes),
      board: tab.board,
      expandMargins,
      compact,
    });
  };

  const bannerError = activeTab?.errorMessage ?? globalError;
  const isGlobalDragActive = hostDragHover || windowDragHover;
  const spoilerCovers = activeTab?.covers ?? [];
  const anySpoilerVisible = spoilerCovers.some(c=>!c.hidden);

  return (
    <div
      className={`app-shell ${zen ? 'zen' : ''} ${toolbarPosition === 'bottom' ? 'dock-bottom' : ''}`}
    >
      {activeTab?.board && importBoardId === activeTab.tabId && <BoardPdfImport
        center={activeTab.camera ?? { x: 0, y: 0 }}
        onClose={() => setImportBoardId(null)}
        onImport={items => {
          if (activeTabIdRef.current !== importBoardId) return;
          applyActiveTabMutation(curr => ({ ...curr, annotations: [...curr.annotations, ...items] }));
          setToolMode('select');
          setImportBoardId(null);
        }} />}
      <WindowResizeHandles /><UpdateNotice/>
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            void insertImageBlob(file);
          }
        }}
      />
      {dialog === 'tab' && (
        <NewTabDialog
          onClose={() => setDialog(null)}
          onOpen={() => {
            setDialog(null);
            void handleOpen();
          }}
          onPaper={() => setDialog('new')}
          onBoard={newBoard}
        />
      )}
      {dialog && dialog !== 'tab' && (
        <PaperDialog
          current={activeTab?.currentPage ?? 1}
          pages={dialog === 'insert' ? activeTab?.pageSizes : undefined}
          background={dialog==='background'?activeTab?.pageSizes[(activeTab?.currentPage??1)-1]?.background??activeTab?.pageSizes[(activeTab?.currentPage??1)-1]?.paper??defaultPaper:undefined}
          board={dialog === 'board' ? activeTab?.board : undefined}
          onApply={applyPaper}
          onClose={() => setDialog(null)}
        />
      )}
      {markdown && (
        <MarkdownDialog
          annot={markdown}
          onClose={() => setMarkdown(null)}
          onApply={(patch) => {
            handleAddText({ ...markdown, ...patch });
            setMarkdown(null);
          }}
        />
      )}

      {passwordRequests[0] && (
        <PasswordDialog mode="open" request={passwordRequests[0]} />
      )}
      {panel === 'unlock' ? (
        <PasswordDialog mode="remove"
          current={activeTab?.protectedPdf ? { name: activeTab.docHandle.fileName, bytes: activeTab.docHandle.bytes } : undefined}
          onClose={() => setPanel(null)}
          onResult={file => openDocumentInTab(
            { fileName: file.name, bytes: file.bytes, filePath: null, canSaveInPlace: false },
            true, false, true
          )}
        />
      ) : panel && (
        <PdfTools
          key={panel}
          panel={panel}
          onChoose={chooseTool}
          onClose={() => setPanel(null)}
          current={
            activeTab
              ? {
                  name: activeTab.docHandle.fileName,
                  count: activeTab.pageSizes.length,
                  page: activeTab.currentPage,
                  board: !!activeTab.board,
                  autosave: autosaveEnabled && activeTab.docHandle.canSaveInPlace,
                  margins:
                    !activeTab.board &&
                    (activeDocSettings.sideMarginsExpanded ||
                      activeTab.annotations.some((a) =>
                        isMarginAnnotation(a, activeTab.pageSizes[a.pageIndex]?.widthPt ?? 0)
                      )),
                }
              : undefined
          }
          onConfirm={resetDocument}
          getBytes={getCurrentBytes}
          onResult={(file, compact) =>
            openDocumentInTab(
              { fileName: file.name, bytes: file.bytes, filePath: null, canSaveInPlace: false },
              true,
              compact
            )
          }
        />
      )}

      <Toolbar
        split={splitView} onSplit={() => {
          if (splitView) setSplitPair(null);
          else if (activeTabId) pairTab(activeTabId);
        }}
        onBackground={activeTab?.board || activeTab?.pageSizes[activeTab.currentPage - 1]?.paper
          ? () => setDialog(activeTab.board ? "board" : "background") : undefined}
        onHome={()=>{activeTabIdRef.current=null;setActiveTabId(null);}}
        tabs={{
          tabs,
          activeTabId,
          pairedTabs: splitPair,
          onPair: id => splitPair?.includes(id) ? setSplitPair(null) : pairTab(id),
          onSelectTab: handleSelectTab,
          onCloseTab: (id) => void handleCloseTab(id),
          onNewTab: () => setDialog('tab'),
        }}
        zen={zen}
        onZen={toggleZen}
        protectedPdf={!!activeTab?.protectedPdf}
        onUnlock={() => setPanel('unlock')}
        onTools={() => setPanel('tools')}
        onExport={() => setPanel('export')}
        onReset={setPanel}
        hasDocument={Boolean(activeTab)}
        canSaveInPlace={Boolean(activeTab?.docHandle.canSaveInPlace)}
        saveBackend={activeTab?.docHandle.storageBackend}
        isWebRuntime={isWebRuntime}
        webStorageConsent={webStorageConsent}
        webStoragePersisted={webStoragePersisted}
        savedWebPdfCount={savedWebPdfs.length}
        autosaveEnabled={autosaveEnabled}
        saveStatus={activeTab?.saveStatus ?? 'idle'}
        currentPage={activeTab?.currentPage ?? 1}
        pageCount={activeTab?.pageSizes.length ?? 0}
        zoom={activeTab?.zoom ?? 1.2}
        isFitWidth={Boolean(activeTab && activeTab.preFitZoom !== null)}
        toolbarPosition={toolbarPosition}
        theme={theme}
        board={!!activeTab?.board}
        onPaper={() => setDialog(activeTab?.board ? 'board' : 'insert')}
        whiteMargins={!!activeDocSettings.whiteMargins}
        onToggleWhiteMargins={() =>
          updateActiveTabSettings((s) => ({
            ...s,
            whiteMargins: !s.whiteMargins,
            sideMarginsExpanded: !s.whiteMargins || s.sideMarginsExpanded,
          }))
        }
        sideMarginsExpanded={activeDocSettings.sideMarginsExpanded}
        sidebarOpen={activeDocSettings.sidebarOpen}
        toolMode={toolMode}
        highlightColor={activeDocSettings.highlightColor}
        inkColor={activeDocSettings.inkColor}
        inkWidth={activeDocSettings.inkWidth}
        eraserMode={activeDocSettings.eraserMode}
        eraserSize={activeDocSettings.eraserSize}
        textStyle={activeDocSettings.textStyle}
        shapeStyle={activeDocSettings.shapeStyle}
        noteColor={activeDocSettings.noteColor}
        noteFont={activeDocSettings.noteFont}
        canUndo={(activeTab?.undoStack.length ?? 0) > 0}
        canRedo={(activeTab?.redoStack.length ?? 0) > 0}
        spoilerCount={spoilerCovers.length}
        spoilersVisible={anySpoilerVisible}
        onStartTour={handleStartTour}
        onSaveInPlace={() => {
          if (activeTab) void saveTab(activeTab.tabId, 'save');
        }}
        onSaveAs={() => void handleSaveAs()}
        onToggleAutosave={() => setAutosaveEnabled((prev) => !prev)}
        onToolbarPositionChange={handleToolbarPositionChange}
        onThemeChange={setTheme}
        onToggleSideMargins={handleToggleSideMargins}
        onToggleSidebar={handleToggleSidebar}
        onFind={openFind}
        onJumpToPage={handleJumpToPage}
        onZoomChange={handleZoomChange}
        onFitWidth={handleFitWidth}
        onToolModeChange={setToolMode}
        onHighlightColorChange={handleHighlightColorChange}
        onInkColorChange={handleInkColorChange}
        onInkWidthChange={handleInkWidthChange}
        onEraserModeChange={handleEraserModeChange}
        onEraserSizeChange={handleEraserSizeChange}
        onTextStyleChange={handleTextStyleChange}
        onShapeStyleChange={handleShapeStyleChange}
        onNoteColorChange={handleNoteColorChange}
        onNoteFontChange={handleNoteFontChange}
        onInsertImage={triggerInsertImagePicker}
        onNewSpoilerCover={handleNewSpoilerCover}
        onToggleSpoilersVisible={handleToggleSpoilersVisible}
        onDisableSpoilersClickThrough={handleDisableSpoilersClickThrough}
        onRemoveAllSpoilers={handleRemoveAllSpoilers}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onRequestWebStorageToggle={handleRequestWebStorageToggle}
        onClearWebStorage={() => void handleClearWebStorage()}
      />

      {bannerError && (
        <div className="error-banner" role="alert">
          <span>{bannerError}</span>
          <div className="error-actions">
            {activeTab?.conflictError && (
              <button
                type="button"
                className="error-action-btn"
                onClick={() => void saveTab(activeTab.tabId, 'force')}
              >
                Force Overwrite
              </button>
            )}
            <button
              type="button"
              className="error-dismiss"
              onClick={() => {
                setGlobalError(null);
                if (activeTab) {
                  commitTabState(activeTab.tabId, (prev) => ({
                    ...prev,
                    errorMessage: null,
                    conflictError: false,
                  }));
                }
              }}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {activeTab && findRequest?.tabId === activeTab.tabId && (
        <PdfFindBar
          key={activeTab.tabId}
          pdfDoc={activeTab.pdfDoc}
          focusRequest={findRequest.seq}
          onMatch={setFindMatch}
          onClose={closeFind}
        />
      )}

      {toolMode === 'markdown' && activeTab && !activeTab.protectedPdf && !markdown && (
        <div className="placement-hint" role="status">
          Tap where you want to add Markdown
          <button type="button" onClick={() => setToolMode('select')}>
            Cancel
          </button>
        </div>
      )}
      <div className="workspace-body">
        {activeTab && !activeTab.board && (
          <PdfSidebar
            tabKey={activeTab.tabId}
            isOpen={!zen && activeDocSettings.sidebarOpen}
            activeTab={activeDocSettings.sidebarTab}
            onSelectTab={handleSelectSidebarTab}
            onClose={handleCloseSidebar}
            outline={outline}
            outlineLoaded={activeTab.outlineLoaded}
            metadata={
              activeTab.metadata && { ...activeTab.metadata, pageCount: activeTab.pageSizes.length }
            }
            currentPage={activeTab.currentPage}
            onJumpToPage={handleJumpToPage}
          />
        )}

        {activeTab ? [activeTab, ...(referenceTab ? [referenceTab] : [])].map(tab => {
          const focused = tab.tabId === activeTabId;
          const left = splitPair?.[0] === tab.tabId;
          const View = tab.board ? Whiteboard : PdfViewport;
          return <div key={tab.tabId} className={focused ? 'document-pane' : 'document-pane reference-pane'}
            style={referenceTab ? { order: left ? 0 : 2,
              flex: (left ? leftPercent : 100 - leftPercent) + ' 1 0%' } : undefined}>
            <div className="pane-content" inert={!focused}>
              <View
                key={`document-${tab.tabId}-${focused}`}
                onGapNote={(page,text)=>applyActiveTabMutation(curr=>{
                  const previous=curr.annotations.find(a=>a.pageIndex===page-1 && a.type==='text' && a.gapNote);
                  const others=curr.annotations.filter(a=>a!==previous);
                  return {...curr,annotations:text?[...others,{...tab.settings.textStyle,id:previous?.id??crypto.randomUUID(),type:'text',gapNote:true,createdByApp:true,pageIndex:page-1,x:0,y:0,width:tab.pageSizes[page-1].widthPt,text}]:others};
                })}
                protectedPdf={tab.protectedPdf}
                board={tab.board}
                camera={tab.camera}
                onCamera={(camera) => commitTabState(tab.tabId, (prev) => ({ ...prev, camera }))}
                onImportPdf={() => setImportBoardId(tab.tabId)}
                onPaper={() => setDialog('board')}
                onFitBoard={() => handleFitWidth(false)}
                whiteMargins={!!tab.settings.whiteMargins}
                onComment={handleComment}
                tabKey={tab.tabId}
                pdfDoc={tab.pdfDoc}
                pageSizes={tab.pageSizes}
                zoom={tab.zoom}
                theme={theme}
                sideMarginsExpanded={tab.settings.sideMarginsExpanded}
                initialScroll={{
                  scrollLeft: tab.scrollLeft,
                  scrollTop: tab.scrollTop,
                }}
                toolMode={tab.protectedPdf ? 'select' : toolMode}
                highlightColor={tab.settings.highlightColor}
                inkColor={tab.settings.inkColor}
                inkWidth={tab.settings.inkWidth}
                eraserMode={tab.settings.eraserMode}
                eraserSize={tab.settings.eraserSize}
                textStyle={tab.settings.textStyle}
                shapeStyle={tab.settings.shapeStyle}
                noteColor={tab.settings.noteColor}
                noteFont={tab.settings.noteFont}
                annotations={tab.annotations}
                findMatch={findRequest?.tabId === tab.tabId ? displayedMatch : null}
                jumpRequest={jumpRequest}
                imageSelectionRequest={focused ? imageSelectionRequest : null}
                dropTargetResolverRef={focused ? dropTargetResolverRef : undefined}
                onZoomChange={focused ? handleZoomChange : noop}
                onCurrentPageChange={focused ? handleCurrentPageChange : noop}
                onScrollPositionChange={focused ? handleScrollPositionChange : noop}
                onDropPdfFile={(file) => void handleDropFile(file)}
                onDropImageFile={(file, pageIdx, dropPt) => void insertImageBlob(file, pageIdx, dropPt)}
                onViewportWidthMeasure={focused ? handleViewportWidthMeasure : noop}
                onPageIntrinsicSize={focused ? handlePageIntrinsicSize : undefined}
                onAddHighlights={handleAddHighlights}
                onRecolorHighlight={handleRecolorHighlight}
                onDeleteHighlight={handleDeleteHighlight}
                onAddText={toolMode === 'markdown' ? setMarkdown : handleAddText}
                onUpdateText={handleUpdateText}
                onTextDefaults={handleTextStyleChange}
                onDeleteText={handleDeleteText}
                onAddNote={handleAddNote}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
                onAddShape={handleAddShape}
                onUpdateShape={handleUpdateShape}
                onDeleteShape={handleDeleteShape}
                onUpdateImage={handleUpdateImage}
                onDeleteImage={handleDeleteImage}
                onAddInk={handleAddInk}
                onEraseIds={handleEraseIds}
                onPartialErase={handlePartialErase}
                onDrawingStateChange={focused ? handleDrawingStateChange : noop}
              />
            </div>
            {!focused && <button className="pane-activate" aria-label={'Focus ' + tab.docHandle.fileName}
              onClick={() => handleSelectTab(tab.tabId)} />}
          </div>;
        }) : (
          <div className="empty-state home">
            <div className="home-content">
              <header className="home-heading">
                <h1 className="empty-title">Your workspace</h1>
                {offerTour && (
                  <button className="icon-btn" onClick={handleStartTour}>
                    <Compass size={16} />
                    Start tour
                  </button>
                )}
              </header>
              <div className="start-grid">
                <button className="open-document" onClick={() => void handleOpen()}>
                  <span className="home-paper" aria-hidden="true">
                    <span className="paper-behind" />
                    <span className="paper-front">
                      <img src={appIcon} alt="" />
                    </span>
                  </span>
                  <span className="open-copy">
                    <strong>Open PDF</strong>
                    <small>Or drop a PDF here</small>
                  </span>
                  <FolderOpen size={24} />
                </button>
                <div className="start-secondary">
                  <button onClick={() => setDialog('new')}>
                    <FilePlus2 size={23} />
                    <span>
                      <strong>New PDF</strong>
                      <small>Blank, lined, grid or dotted paper</small>
                    </span>
                  </button>
                  <button onClick={newBoard}>
                    <Presentation size={23} />
                    <span>
                      <strong>Whiteboard</strong>
                      <small>Draw on an infinite canvas</small>
                    </span>
                  </button>
                </div>
              </div>
              <h2>PDF tools</h2>
              <ToolGrid onChoose={chooseTool} />
              {isWebRuntime && (
                <div className="web-storage-section">
                  <div className="web-storage-header">
                    <span>
                      {savedWebPdfs.length > 0
                        ? `Saved in Browser (${savedWebPdfs.length})`
                        : 'Browser Persistent Storage'}
                    </span>
                    <button
                      type="button"
                      className={`web-storage-pill ${webStorageConsent === 'granted' ? 'granted' : ''}`}
                      onClick={handleRequestWebStorageToggle}
                    >
                      {webStorageConsent === 'granted'
                        ? webStoragePersisted
                          ? 'Persistent: Active'
                          : 'IndexedDB: On'
                        : 'Enable storage'}
                    </button>
                  </div>
                  {savedWebPdfs.length > 0 && (
                    <div className="saved-browser-list">
                      {savedWebPdfs.map((item) => (
                        <div key={item.id} className="saved-browser-item">
                          <div className="saved-browser-meta">
                            <span className="saved-browser-name">{item.fileName}</span>
                            <span className="saved-browser-size">{formatFileSize(item.sizeBytes)}</span>
                          </div>
                          <div className="saved-browser-actions">
                            <button
                              type="button"
                              className="icon-btn"
                              onClick={() => void handleOpenSavedWebPdf(item.id)}
                            >
                              Open
                            </button>
                            <button
                              type="button"
                              className="icon-btn danger"
                              onClick={() => void handleDeleteSavedWebPdf(item.id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab && referenceTab && (
          <div className="split-divider" role="separator" tabIndex={0}
            aria-label="Resize split panes" aria-orientation="vertical"
            aria-valuemin={22} aria-valuemax={78} aria-valuenow={Math.round(leftPercent)}
            onKeyDown={e => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault();
              const step = e.key === 'ArrowRight' ? 5 : -5;
              setLeftPercent(value => Math.max(22, Math.min(78, value + step)));
            }}
            onPointerDown={e => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={e => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              const panes = e.currentTarget.parentElement!.querySelectorAll('.document-pane');
              const [a, b] = Array.from(panes, pane => pane.getBoundingClientRect());
              if (!a || !b) return;
              const left = 100 * (e.clientX - Math.min(a.left, b.left)) / (a.width + b.width);
              setLeftPercent(Math.max(22, Math.min(78, left)));
            }}
          />
        )}
        {isGlobalDragActive && (
          <div className="drop-overlay global-drop-overlay">
            <span>
              {activeTab
                ? 'Drop PDF to open in new tab or image to insert'
                : 'Drop PDF to open in new tab'}
            </span>
          </div>
        )}

        {activeTab && !zen && (
          <SpoilerCoverLayer
            covers={spoilerCovers}
            key={`covers-${activeTab.tabId}`}
            onUpdateCover={handleUpdateSpoilerCover}
            onDuplicateCover={handleDuplicateSpoilerCover}
            onNewCover={handleNewSpoilerCover}
            onRemoveCover={handleRemoveSpoilerCover}
          />
        )}
      </div>

      {tourOpen && activeTab && (
        <StartTour
          onClose={() => {
            setOfferTour(false);
            setTourOpen(false);
          }}
        />
      )}

      {loadingState && <LoadingOverlay state={loadingState} />}

      {webStoragePromptOpen && (
        <WebStorageDialog
          isRequesting={webStorageRequesting}
          onAllow={() => void handleAllowWebStorage()}
          onDecline={handleDeclineWebStorage}
        />
      )}

      {exitPrompt && (
        <ConfirmExitDialog
          mode={exitPrompt.mode}
          fileNames={exitPrompt.fileNames}
          isSaving={exitSaving}
          onSaveAndExit={() => void handleConfirmSaveAndExit()}
          onDiscardAndExit={handleConfirmDiscardAndExit}
          onCancel={handleCancelExit}
        />
      )}
    </div>
  );
}
