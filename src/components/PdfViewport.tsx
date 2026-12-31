import { paperStyle } from '../core/paper';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MutableRefObject,
} from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  clampZoom,
  stageGutter,
  computeCenteredPageFocalScroll,
  computeZoomPreviewTransform,
  mergeLineRects,
  screenRectToPdfQuad,
  screenToPdf,
  type PdfPoint,
  type ScreenRect,
} from '../core/coords';
import { decodeFileUriList, isTauriRuntime } from '../core/fileAdapter';
import { isSupportedImageFile } from '../core/imageUtils';
import type { FindMatch } from '../core/pdfSearch';
import type { PageSizePt } from '../core/pdfLoader';
import { isMarginAnnotation } from '../core/annotationData';
import {
  SIDE_MARGIN_PT,
  type Annotation,
  type EraserMode,
  type HighlightAnnotation,
  type ImageAnnotation,
  type InkAnnotation,
  type NoteAnnotation,
  type PdfQuad,
  type ShapeAnnotation,
  type ShapeStyleConfig,
  type TextAnnotation,
  type TextStyleConfig,
  type FontSettings,
  type ThemeMode,
  type ToolMode,
} from '../types/annotations';
import { PdfPageView } from './PdfPageView';
import { SelectionPopover, type PopoverState } from './SelectionPopover';

interface PendingSelectionPayload {
  text: string;
  perPage: Array<{ pageIndex: number; quads: PdfQuad[] }>;
}

export interface PdfViewportProps {
  onGapNote?:(page:number,text:string)=>void;
  protectedPdf?: boolean;
  tabKey: string;
  pdfDoc: PDFDocumentProxy;
  pageSizes: PageSizePt[];
  zoom: number;
  theme: ThemeMode;
  sideMarginsExpanded: boolean;
  whiteMargins: boolean;
  onComment: (id: string, comment: string) => void;
  initialScroll: { scrollLeft: number; scrollTop: number };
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
  annotations: Annotation[];
  findMatch: FindMatch | null;
  jumpRequest: { tabId: string; page: number; seq: number } | null;
  imageSelectionRequest?: { id: string; seq: number } | null;
  onZoomChange: (nextZoom: number) => void;
  onCurrentPageChange: (page: number) => void;
  onScrollPositionChange: (pos: { scrollLeft: number; scrollTop: number }) => void;
  onDropPdfFile: (file: File) => void;
  onDropImageFile: (file: File, pageIndex: number, dropCenterPdf?: PdfPoint) => void;
  dropTargetResolverRef?: MutableRefObject<
    ((clientX: number, clientY: number) => { pageIndex: number; dropCenterPdf?: PdfPoint }) | null
  >;
  onViewportWidthMeasure: (widthPx: number) => void;
  onPageIntrinsicSize?: (pageNumber: number, widthPt: number, heightPt: number) => void;
  onAddHighlights: (items: HighlightAnnotation[]) => void;
  onRecolorHighlight: (highlightId: string, color: string) => void;
  onDeleteHighlight: (highlightId: string) => void;
  onAddText: (annot: TextAnnotation) => void;
  onTextDefaults: (patch: Partial<TextStyleConfig>) => void;
  onUpdateText: (id: string, patch: Partial<TextAnnotation>) => void;
  onDeleteText: (id: string) => void;
  onAddNote: (annot: NoteAnnotation) => void;
  onUpdateNote: (id: string, patch: Partial<NoteAnnotation>) => void;
  onDeleteNote: (id: string) => void;
  onAddShape: (annot: ShapeAnnotation) => void;
  onUpdateShape: (id: string, patch: Partial<ShapeAnnotation>) => void;
  onDeleteShape: (id: string) => void;
  onUpdateImage: (id: string, patch: Partial<ImageAnnotation>) => void;
  onDeleteImage: (id: string) => void;
  onAddInk: (ink: InkAnnotation) => void;
  onEraseIds: (ids: string[], gestureId: string) => void;
  onPartialErase: (
    pageIndex: number,
    pointsPdf: PdfPoint[],
    radiusPdf: number,
    gestureId: string
  ) => void;
  onDrawingStateChange: (active: boolean) => void;
}

interface VirtualWindowRange {
  mountStart: number;
  mountEnd: number;
  renderStart: number;
  renderEnd: number;
}

const MOUNT_OVERSCAN_PX = 1800;
const RENDER_OVERSCAN_PX = 1200;
const EMPTY_ANNOTATIONS: Annotation[] = [];

function findFirstPageEndingAfter(
  relTops: Float64Array,
  heights: Float64Array,
  relY: number
): number {
  const n = relTops.length;
  if (n <= 1 || relY <= 0) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (relTops[mid] + heights[mid] < relY) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function findLastPageStartingBefore(relTops: Float64Array, relY: number): number {
  const n = relTops.length;
  if (n <= 1) return 0;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (relTops[mid] <= relY) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo;
}

export function PdfViewport({
  onGapNote,
  protectedPdf,
  tabKey,
  pdfDoc,
  pageSizes,
  zoom,
  theme,
  sideMarginsExpanded,
  whiteMargins,
  onComment,
  initialScroll,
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
  annotations,
  findMatch,
  jumpRequest,
  imageSelectionRequest,
  onZoomChange,
  onCurrentPageChange,
  onScrollPositionChange,
  onDropPdfFile,
  onDropImageFile,
  dropTargetResolverRef,
  onViewportWidthMeasure,
  onPageIntrinsicSize,
  onAddHighlights,
  onRecolorHighlight,
  onDeleteHighlight,
  onAddText,
  onUpdateText,
  onTextDefaults,
  onDeleteText,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onAddShape,
  onUpdateShape,
  onDeleteShape,
  onUpdateImage,
  onDeleteImage,
  onAddInk,
  onEraseIds,
  onPartialErase,
  onDrawingStateChange,
}: PdfViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());

  const [virtualRange, setVirtualRange] = useState<VirtualWindowRange>(() => ({
    mountStart: 0,
    mountEnd: Math.min(Math.max(0, pageSizes.length - 1), 3),
    renderStart: 0,
    renderEnd: Math.min(Math.max(0, pageSizes.length - 1), 1),
  }));
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const hasPopoverRef = useRef(false);
  hasPopoverRef.current = popover !== null;
  const lastReportedPageRef = useRef(-1);
  const [isCompactStage, setIsCompactStage] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 640
  );
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const pendingSelectionRef = useRef<PendingSelectionPayload | null>(null);

  const committedZoomRef = useRef(zoom);
  committedZoomRef.current = zoom;

  const liveZoomRef = useRef(zoom);
  const zoomTimeoutRef = useRef<number | null>(null);
  const zoomPreviewRafRef = useRef<number | null>(null);
  const pendingPreviewStyleRef = useRef<{ scale: number; tx: number; ty: number } | null>(null);
  const pendingScrollRef = useRef<{ scrollLeft: number; scrollTop: number } | null>(null);
  const lastCursorRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const clearStagePreviewTransform = useCallback(() => {
    if (zoomPreviewRafRef.current !== null) {
      cancelAnimationFrame(zoomPreviewRafRef.current);
      zoomPreviewRafRef.current = null;
    }
    pendingPreviewStyleRef.current = null;
    const stage = stageRef.current;
    if (stage) {
      stage.style.transform = '';
      stage.style.transformOrigin = '';
    }
  }, []);

  const initialScrollRef = useRef(initialScroll);
  initialScrollRef.current = initialScroll;

  const annotationsRef = useRef(annotations);
  annotationsRef.current = annotations;
  const pageSizesRef = useRef(pageSizes);
  pageSizesRef.current = pageSizes;
  const selectedTextIdRef = useRef(selectedTextId);
  selectedTextIdRef.current = selectedTextId;
  const selectedImageIdRef = useRef(selectedImageId);
  selectedImageIdRef.current = selectedImageId;
  const selectedShapeIdRef = useRef(selectedShapeId);
  selectedShapeIdRef.current = selectedShapeId;
  const openNoteIdRef = useRef(openNoteId);
  openNoteIdRef.current = openNoteId;

  const handleSelectText = useCallback(
    (id: string | null) => {
      const prevId = selectedTextIdRef.current;
      if (prevId && prevId !== id) {
        const prevText = annotationsRef.current.find((a) => a.id === prevId);
        if (prevText && prevText.type === 'text' && !prevText.text.trim()) {
          onDeleteText(prevText.id);
        }
      }
      if (id) {
        setSelectedShapeId(null);
        setSelectedImageId(null);
        setOpenNoteId(null);
        setPopover(null);
      }
      setSelectedTextId(id);
    },
    [onDeleteText]
  );

  useEffect(() => {
    if (!selectedTextId && !selectedShapeId) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || containerRef.current?.contains(target) ||
          target.closest('.modal-backdrop')) return;
      handleSelectText(null);
      setSelectedShapeId(null);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [selectedTextId, selectedShapeId, handleSelectText]);

  const handleDeleteTextById = useCallback(
    (id: string) => {
      onDeleteText(id);
      if (selectedTextIdRef.current === id) setSelectedTextId(null);
    },
    [onDeleteText]
  );

  const handleSelectImage = useCallback((id: string | null) => {
    if (id) {
      setSelectedShapeId(null);
      setSelectedTextId(null);
      setPopover(null);
    }
    setSelectedImageId(id);
  }, []);

  const handleDeleteImageById = useCallback(
    (id: string) => {
      onDeleteImage(id);
      if (selectedImageIdRef.current === id) setSelectedImageId(null);
    },
    [onDeleteImage]
  );

  const handleOpenNoteById = useCallback((id: string | null) => {
    if (id) {
      setSelectedShapeId(null);
      setSelectedImageId(null);
      handleSelectText(null);
      setPopover(null);
    }
    setOpenNoteId(id);
  }, [handleSelectText]);

  const handleDeleteNoteById = useCallback(
    (id: string) => {
      onDeleteNote(id);
      if (openNoteIdRef.current === id) setOpenNoteId(null);
    },
    [onDeleteNote]
  );

  const handleSelectShapeById = useCallback((id: string | null) => {
    if (id) {
      setSelectedImageId(null);
      handleSelectText(null);
      setOpenNoteId(null);
      setPopover(null);
    }
    setSelectedShapeId(id);
  }, [handleSelectText]);

  const handleDeleteShapeById = useCallback(
    (id: string) => {
      onDeleteShape(id);
      if (selectedShapeIdRef.current === id) setSelectedShapeId(null);
    },
    [onDeleteShape]
  );

  useEffect(() => {
    liveZoomRef.current = zoom;
    setPopover(null);
  }, [zoom, pdfDoc]);

  // Restore saved scroll position and reset zoom preview when switching tabs
  useLayoutEffect(() => {
    if (zoomTimeoutRef.current !== null) {
      window.clearTimeout(zoomTimeoutRef.current);
      zoomTimeoutRef.current = null;
    }
    clearStagePreviewTransform();
    setPopover(null);
    setSelectedTextId(null);
    setSelectedShapeId(null);
    setSelectedImageId(null);
    setOpenNoteId(null);
    pendingSelectionRef.current = null;

    const el = containerRef.current;
    if (el) {
      el.scrollLeft = initialScrollRef.current.scrollLeft;
      el.scrollTop = initialScrollRef.current.scrollTop;
    }
  }, [tabKey, clearStagePreviewTransform]);

  useEffect(() => {
    if (toolMode !== 'select') {
      setSelectedShapeId(null);
      setSelectedImageId(null);
    }
    if (toolMode !== 'select' && toolMode !== 'text') handleSelectText(null);
    if (toolMode === 'ink' || toolMode === 'shape' || toolMode === 'eraser') {
      setPopover(null);
      setOpenNoteId(null);
      window.getSelection()?.removeAllRanges();
    }
  }, [toolMode, handleSelectText]);

  useEffect(() => {
    if (imageSelectionRequest) {
      setSelectedImageId(imageSelectionRequest.id);
      setSelectedShapeId(null);
      setSelectedTextId(null);
      setPopover(null);
    }
  }, [imageSelectionRequest]);

  const annotationsByPage = useMemo(() => {
    const map = new Map<number, Annotation[]>();
    for (const a of annotations) {
      const list = map.get(a.pageIndex);
      if (list) {
        list.push(a);
      } else {
        map.set(a.pageIndex, [a]);
      }
    }
    return map;
  }, [annotations]);

  const marginPx = Math.round(SIDE_MARGIN_PT * zoom);
  const hasMarginAnnotations = useMemo(
    () =>
      annotations.some((a) => {
        const page = pageSizes[a.pageIndex];
        return page ? isMarginAnnotation(a, page.widthPt) : false;
      }),
    [annotations, pageSizes]
  );
  const expandStagePadding = sideMarginsExpanded || hasMarginAnnotations;
  const stagePadding = useCallback((scale: number) =>
    stageGutter(isCompactStage) + (expandStagePadding ? Math.round(SIDE_MARGIN_PT * scale) : 0),
  [isCompactStage, expandStagePadding]);

  const registerPageElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(pageNumber, el);
    } else {
      pageElementsRef.current.delete(pageNumber);
    }
  }, []);

  // Precompute cumulative vertical page coordinates in scroll space so virtualization & scroll tracking run in O(log N) with zero DOM reflows
  const pageLayout = useMemo(() => {
    const padTop = isCompactStage ? 12 : 20;
    const gap = isCompactStage ? 10 : 16;
    const count = pageSizes.length;
    const relTops = new Float64Array(count);
    const heights = new Float64Array(count);
    const centers = new Float64Array(count);
    let cursorRelY = 0;
    let maxWidthPx = 1;
    for (let i = 0; i < count; i++) {
      const w = Math.max(1, Math.round(pageSizes[i].widthPt * zoom));
      const h = Math.max(1, Math.round(pageSizes[i].heightPt * zoom));
      if (w > maxWidthPx) maxWidthPx = w;
      relTops[i] = cursorRelY;
      heights[i] = h;
      centers[i] = padTop + cursorRelY + h * 0.5;
      cursorRelY += h + gap;
    }
    const totalContentHeight = count > 0 ? cursorRelY - gap : 0;
    return {
      padTop,
      gap,
      count,
      relTops,
      heights,
      centers,
      maxWidthPx,
      totalContentHeight,
    };
  }, [pageSizes, zoom, isCompactStage]);

  const pageLayoutRef = useRef(pageLayout);
  pageLayoutRef.current = pageLayout;
  const prevZoomStateRef = useRef<{
    tabKey: string;
    zoom: number;
    padLeft: number;
    layout: typeof pageLayout;
  } | null>(null);

  const computeRangeForScroll = useCallback(
    (scrollTop: number, clientHeight: number): VirtualWindowRange => {
      const { count, padTop, relTops, heights } = pageLayout;
      if (count === 0) {
        return { mountStart: 0, mountEnd: -1, renderStart: 0, renderEnd: -1 };
      }
      const viewH = Math.max(480, clientHeight);
      const relTop = Math.max(0, scrollTop - padTop);
      const relBottom = relTop + viewH;

      const mountStart = findFirstPageEndingAfter(relTops, heights, relTop - MOUNT_OVERSCAN_PX);
      const mountEnd = Math.max(
        mountStart,
        findLastPageStartingBefore(relTops, relBottom + MOUNT_OVERSCAN_PX)
      );
      const renderStart = findFirstPageEndingAfter(relTops, heights, relTop - RENDER_OVERSCAN_PX);
      const renderEnd = Math.max(
        renderStart,
        findLastPageStartingBefore(relTops, relBottom + RENDER_OVERSCAN_PX)
      );

      return { mountStart, mountEnd, renderStart, renderEnd };
    },
    [pageLayout]
  );

  const syncVirtualWindow = useCallback(
    (scrollTop: number, clientHeight: number) => {
      const next = computeRangeForScroll(scrollTop, clientHeight);
      setVirtualRange((prev) =>
        prev.mountStart === next.mountStart &&
        prev.mountEnd === next.mountEnd &&
        prev.renderStart === next.renderStart &&
        prev.renderEnd === next.renderEnd
          ? prev
          : next
      );
    },
    [computeRangeForScroll]
  );
  const syncVirtualWindowRef = useRef(syncVirtualWindow);
  syncVirtualWindowRef.current = syncVirtualWindow;
  const lastHandledJumpSeqRef = useRef(-1);

  const resolveDropTargetAtClientPoint = useCallback(
    (clientX: number, clientY: number): { pageIndex: number; dropCenterPdf?: PdfPoint } => {
      let bestPage = 1;
      let bestDist = Number.POSITIVE_INFINITY;
      let bestRect: DOMRect | null = null;
      for (const [pageNumber, el] of pageElementsRef.current.entries()) {
        const rect = el.getBoundingClientRect();
        const dist =
          clientY >= rect.top && clientY <= rect.bottom
            ? 0
            : Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom));
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = pageNumber;
          bestRect = rect;
        }
      }
      const pageMeta = pageSizes[bestPage - 1];
      let dropCenterPdf: PdfPoint | undefined;
      if (bestRect && pageMeta) {
        const localX = Math.max(
          -marginPx,
          Math.min(bestRect.width + marginPx, clientX - bestRect.left)
        );
        const localY = Math.max(0, Math.min(bestRect.height, clientY - bestRect.top));
        dropCenterPdf = screenToPdf(localX, localY, pageMeta.heightPt, zoom);
      }
      return { pageIndex: Math.max(0, bestPage - 1), dropCenterPdf };
    },
    [marginPx, pageSizes, zoom]
  );

  useEffect(() => {
    if (!dropTargetResolverRef) return;
    dropTargetResolverRef.current = resolveDropTargetAtClientPoint;
    return () => {
      dropTargetResolverRef.current = null;
    };
  }, [dropTargetResolverRef, resolveDropTargetAtClientPoint]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let lastWidth = -1;
    const reportSize = (width: number, height: number) => {
      const compact = typeof window !== 'undefined' && window.innerWidth <= 640;
      setIsCompactStage((prev) => (prev === compact ? prev : compact));
      if (Math.abs(width - lastWidth) >= 1) {
        lastWidth = width;
        onViewportWidthMeasure(width);
      }
      syncVirtualWindow(el.scrollTop, height);
    };
    reportSize(el.clientWidth, el.clientHeight);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        reportSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [tabKey, onViewportWidthMeasure, syncVirtualWindow]);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    // Clear the live GPU preview transform atomically with the scroll commit so there is zero 1-frame snap
    clearStagePreviewTransform();
    const currentPadLeft = stagePadding(zoom);
    if (pendingScrollRef.current) {
      el.scrollLeft = pendingScrollRef.current.scrollLeft;
      el.scrollTop = pendingScrollRef.current.scrollTop;
      pendingScrollRef.current = null;
    } else if (
      prevZoomStateRef.current &&
      prevZoomStateRef.current.tabKey === tabKey &&
      Math.abs(prevZoomStateRef.current.zoom - zoom) > 0.0005
    ) {
      const prev = prevZoomStateRef.current;
      const sizes = pageSizesRef.current;
      const centered = computeCenteredPageFocalScroll({
        scrollLeft: el.scrollLeft,
        scrollTop: el.scrollTop,
        cursorX: el.clientWidth / 2,
        cursorY: el.clientHeight / 2,
        viewportWidth: el.clientWidth,
        oldZoom: prev.zoom,
        newZoom: zoom,
        pageWidthPt: prev.layout.maxWidthPx / Math.max(0.01, prev.zoom),
        oldPadLeft: prev.padLeft,
        padLeft: currentPadLeft,
        padTop: prev.layout.padTop,
        gap: prev.layout.gap,
        oldRelTops: prev.layout.relTops,
        oldHeights: prev.layout.heights,
        pageHeightsPt: sizes.map((p) => p.heightPt),
      });
      el.scrollLeft = centered.scrollLeft;
      el.scrollTop = centered.scrollTop;
    } else if (prevZoomStateRef.current?.tabKey === tabKey) {
      // Extra margin space can appear after annotation hydration. Keep the page
      // in view when the stage grows beyond the phone's screen.
      const previous = prevZoomStateRef.current;
      if (previous.padLeft !== currentPadLeft || previous.layout.maxWidthPx !== pageLayout.maxWidthPx) {
        const oldOverflow = Math.max(0, previous.layout.maxWidthPx + previous.padLeft * 2 - el.clientWidth);
        const newOverflow = Math.max(0, pageLayout.maxWidthPx + currentPadLeft * 2 - el.clientWidth);
        el.scrollLeft += (newOverflow - oldOverflow) / 2;
      }
    }
    prevZoomStateRef.current = {
      tabKey,
      zoom,
      padLeft: currentPadLeft,
      layout: pageLayout,
    };
    syncVirtualWindow(el.scrollTop, el.clientHeight);
  }, [zoom, tabKey, pageLayout, syncVirtualWindow, clearStagePreviewTransform, stagePadding]);

  // Bring distant pages into the virtual window first. Only scroll to the precise
  // match once, even if zoom or scrolling later rebuilds the same text layer.
  const pendingMatch = useRef<FindMatch | null>(null);
  const revealMatch = useCallback((match: FindMatch, mark: HTMLElement) => {
    const root = containerRef.current;
    if (!root || pendingMatch.current !== match) return;
    pendingMatch.current = null;
    // scrollIntoView can also scroll the app shell, clipping the tab bar.
    const viewport = root.getBoundingClientRect();
    const rect = mark.getBoundingClientRect();
    root.scrollTop += rect.top - viewport.top + (rect.height - root.clientHeight) / 2;
    if (rect.left < viewport.left || rect.right > viewport.left + root.clientWidth) {
      root.scrollLeft += rect.left - viewport.left + (rect.width - root.clientWidth) / 2;
    }
  }, []);

  useLayoutEffect(() => {
    pendingMatch.current = findMatch;
    const root = containerRef.current;
    if (!root || !findMatch) return;
    if (pageElementsRef.current.get(findMatch.page)?.querySelector('.textLayer')) return;
    const layout = pageLayoutRef.current;
    root.scrollTop = layout.padTop + layout.relTops[findMatch.page - 1];
    syncVirtualWindowRef.current(root.scrollTop, root.clientHeight);
  }, [findMatch]);

  useEffect(() => {
    if (!jumpRequest || jumpRequest.tabId !== tabKey) return;
    if (jumpRequest.seq === lastHandledJumpSeqRef.current) return;
    const root = containerRef.current;
    const layout = pageLayoutRef.current;
    if (!root || layout.count === 0) return;
    lastHandledJumpSeqRef.current = jumpRequest.seq;
    const targetIdx = Math.max(0, Math.min(layout.count - 1, jumpRequest.page - 1));
    const targetScrollTop = Math.max(0, layout.padTop + layout.relTops[targetIdx] - 12);
    const current = lastReportedPageRef.current > 0 ? lastReportedPageRef.current : 1;
    // Instant jump for distances > 3 pages avoids rasterizing intermediate pages
    const behavior: ScrollBehavior = Math.abs(jumpRequest.page - current) <= 3 ? 'smooth' : 'auto';
    root.scrollTo({ top: targetScrollTop, behavior });
    syncVirtualWindowRef.current(targetScrollTop, root.clientHeight);
  }, [jumpRequest, tabKey]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    lastReportedPageRef.current = -1;

    let rafId: number | null = null;
    const updateOnScrollFrame = () => {
      rafId = null;
      const scrollTop = root.scrollTop;
      const clientHeight = root.clientHeight;
      onScrollPositionChange({
        scrollLeft: root.scrollLeft,
        scrollTop,
      });

      syncVirtualWindow(scrollTop, clientHeight);

      const { count, centers } = pageLayout;
      if (count === 0) return;

      const focalY = scrollTop + clientHeight * 0.45;
      let lo = 0;
      let hi = count - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (centers[mid] < focalY) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      let bestIdx = lo;
      if (
        lo > 0 &&
        Math.abs(centers[lo - 1] - focalY) <= Math.abs(centers[lo] - focalY)
      ) {
        bestIdx = lo - 1;
      }
      const bestPage = bestIdx + 1;
      if (bestPage !== lastReportedPageRef.current) {
        lastReportedPageRef.current = bestPage;
        onCurrentPageChange(bestPage);
      }
    };

    const handleScroll = () => {
      if (hasPopoverRef.current) {
        setPopover(null);
      }
      if (rafId === null) {
        rafId = requestAnimationFrame(updateOnScrollFrame);
      }
    };

    root.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      root.removeEventListener('scroll', handleScroll);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [onCurrentPageChange, onScrollPositionChange, pageLayout, syncVirtualWindow, tabKey]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setPopover(null);

      const rect = root.getBoundingClientRect();
      // Always anchor horizontally at the viewport center so zooming never drifts left or right
      const anchorX = root.clientWidth / 2;
      const cursorY = e.clientY - rect.top;
      lastCursorRef.current = { x: anchorX, y: cursorY };

      const rawDelta =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;
      const clampedDelta = Math.max(-140, Math.min(140, rawDelta));

      const oldZoom = committedZoomRef.current;
      const nextLive = clampZoom(liveZoomRef.current * Math.exp(-clampedDelta * 0.0018));
      liveZoomRef.current = nextLive;

      const layout = pageLayoutRef.current;
      const sizes = pageSizesRef.current;
      const oldPadLeft = stagePadding(oldZoom);
      const newPadLeft = stagePadding(nextLive);
      const pageWidthPt = layout.maxWidthPx / Math.max(0.01, oldZoom);
      const heightsPt = sizes.map((p) => p.heightPt);

      const preview = computeZoomPreviewTransform({
        scrollLeft: root.scrollLeft,
        scrollTop: root.scrollTop,
        cursorX: anchorX,
        cursorY,
        viewportWidth: root.clientWidth,
        oldZoom,
        newZoom: nextLive,
        pageWidthPt,
        oldPadLeft,
        padLeft: newPadLeft,
        padTop: layout.padTop,
        gap: layout.gap,
        oldRelTops: layout.relTops,
        oldHeights: layout.heights,
        pageHeightsPt: heightsPt,
      });

      pendingPreviewStyleRef.current = {
        scale: preview.scale,
        tx: preview.tx,
        ty: preview.ty,
      };
      if (zoomPreviewRafRef.current === null) {
        zoomPreviewRafRef.current = requestAnimationFrame(() => {
          zoomPreviewRafRef.current = null;
          const style = pendingPreviewStyleRef.current;
          const stage = stageRef.current;
          if (style && stage) {
            stage.style.transformOrigin = '0 0';
            stage.style.transform = `translate3d(${style.tx.toFixed(2)}px, ${style.ty.toFixed(2)}px, 0) scale(${style.scale.toFixed(5)})`;
          }
        });
      }

      if (zoomTimeoutRef.current !== null) {
        window.clearTimeout(zoomTimeoutRef.current);
      }

      zoomTimeoutRef.current = window.setTimeout(() => {
        zoomTimeoutRef.current = null;
        const baseZoom = committedZoomRef.current;
        const finalZoom = Number(liveZoomRef.current.toFixed(3));
        if (Math.abs(finalZoom - baseZoom) < 0.0005) {
          clearStagePreviewTransform();
          return;
        }
        const { x, y } = lastCursorRef.current;
        const commitLayout = pageLayoutRef.current;
        const commitSizes = pageSizesRef.current;
        const commitOldPadLeft = stagePadding(baseZoom);
        const commitNewPadLeft = stagePadding(finalZoom);

        pendingScrollRef.current = computeCenteredPageFocalScroll({
          scrollLeft: root.scrollLeft,
          scrollTop: root.scrollTop,
          cursorX: x,
          cursorY: y,
          viewportWidth: root.clientWidth,
          oldZoom: baseZoom,
          newZoom: finalZoom,
          pageWidthPt: commitLayout.maxWidthPx / Math.max(0.01, baseZoom),
          oldPadLeft: commitOldPadLeft,
          padLeft: commitNewPadLeft,
          padTop: commitLayout.padTop,
          gap: commitLayout.gap,
          oldRelTops: commitLayout.relTops,
          oldHeights: commitLayout.heights,
          pageHeightsPt: commitSizes.map((p) => p.heightPt),
        });
        onZoomChange(finalZoom);
      }, 120);
    };

    root.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      root.removeEventListener('wheel', handleWheel);
      if (zoomTimeoutRef.current !== null) {
        window.clearTimeout(zoomTimeoutRef.current);
      }
      clearStagePreviewTransform();
    };
  }, [onZoomChange, clearStagePreviewTransform, stagePadding]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopover(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const extractSelectionPayload = useCallback((): {
    payload: PendingSelectionPayload;
    boundingRect: DOMRect;
  } | null => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;

    if (sel.anchorNode?.parentElement?.closest('.text-annot-box')) return null;
    const text = sel.toString().trim();
    if (!text) return null;

    const container = containerRef.current;
    if (!container) return null;
    if (sel.anchorNode && !container.contains(sel.anchorNode)) return null;
    if (sel.focusNode && !container.contains(sel.focusNode)) return null;

    const range = sel.getRangeAt(0);
    const rawRects = Array.from(range.getClientRects()).filter(
      (r) => r.width >= 0.5 && r.height >= 0.5
    );
    if (rawRects.length === 0) return null;

    const pageRectEntries: Array<{ pageNumber: number; rect: DOMRect; el: HTMLDivElement }> = [];
    for (const [pageNumber, el] of pageElementsRef.current.entries()) {
      pageRectEntries.push({ pageNumber, rect: el.getBoundingClientRect(), el });
    }

    const perPageScreenRects = new Map<number, ScreenRect[]>();
    for (const clientRect of rawRects) {
      const midX = clientRect.left + clientRect.width / 2;
      const midY = clientRect.top + clientRect.height / 2;

      const owner = pageRectEntries.find(
        (entry) =>
          midX >= entry.rect.left - 2 &&
          midX <= entry.rect.right + 2 &&
          midY >= entry.rect.top - 2 &&
          midY <= entry.rect.bottom + 2
      );
      if (!owner) continue;

      const x = Math.max(0, clientRect.left - owner.rect.left);
      const y = Math.max(0, clientRect.top - owner.rect.top);
      const maxWidth = Math.max(0, owner.rect.width - x);
      const maxHeight = Math.max(0, owner.rect.height - y);
      const localRect: ScreenRect = {
        x,
        y,
        width: Math.min(clientRect.width, maxWidth),
        height: Math.min(clientRect.height, maxHeight),
      };

      const existing = perPageScreenRects.get(owner.pageNumber);
      if (existing) {
        existing.push(localRect);
      } else {
        perPageScreenRects.set(owner.pageNumber, [localRect]);
      }
    }

    const perPage: Array<{ pageIndex: number; quads: PdfQuad[] }> = [];
    for (const [pageNumber, rects] of perPageScreenRects.entries()) {
      const size = pageSizes[pageNumber - 1];
      if (!size) continue;
      const merged = mergeLineRects(rects);
      if (merged.length === 0) continue;
      const quads = merged.map((r) => screenRectToPdfQuad(r, size.heightPt, zoom));
      perPage.push({ pageIndex: pageNumber - 1, quads });
    }

    if (perPage.length === 0) return null;
    return {
      payload: { text, perPage },
      boundingRect: range.getBoundingClientRect(),
    };
  }, [pageSizes, zoom]);

  const commitSelectionHighlights = useCallback(
    (payload: PendingSelectionPayload, color: string) => {
      const created: HighlightAnnotation[] = payload.perPage.map((entry) => ({
        id: crypto.randomUUID(),
        type: 'highlight',
        pageIndex: entry.pageIndex,
        quads: entry.quads,
        color,
        opacity: 0.42,
        text: payload.text,
        createdByApp: true,
      }));
      onAddHighlights(created);
      window.getSelection()?.removeAllRanges();
      pendingSelectionRef.current = null;
      setPopover(null);
    },
    [onAddHighlights]
  );

  const commitAreaHighlight = useCallback((pageIndex: number, quad: PdfQuad) => {
    commitSelectionHighlights({
      text: '',
      perPage: [{ pageIndex, quads: [quad] }],
    }, highlightColor);
  }, [commitSelectionHighlights, highlightColor]);

  const finishSelection = () => {
    if (toolMode === 'ink' || toolMode === 'shape' || toolMode === 'eraser' || toolMode === 'text' || toolMode === 'note') return;

    requestAnimationFrame(() => {
      const extracted = extractSelectionPayload();
      if (!extracted) {
        pendingSelectionRef.current = null;
        return;
      }

      if (toolMode === 'highlight') {
        commitSelectionHighlights(extracted.payload, highlightColor);
        return;
      }

      pendingSelectionRef.current = extracted.payload;
      setPopover({
        mode: 'selection',
        anchorRect: {
          left: extracted.boundingRect.left,
          top: extracted.boundingRect.top,
          width: extracted.boundingRect.width,
          height: extracted.boundingRect.height,
        },
        text: extracted.payload.text,
      });
    });
  };

  const handleMouseDown = () => {
    setSelectedShapeId(null);
    setPopover(null);
    setOpenNoteId(null);
    setSelectedImageId(null);
    handleSelectText(null);
  };

  const handleSelectExistingHighlight = useCallback(
    (
      highlight: HighlightAnnotation,
      anchorRect: { left: number; top: number; width: number; height: number }
    ) => {
      pendingSelectionRef.current = null;
      setPopover({
        mode: 'highlight',
        anchorRect,
        highlightId: highlight.id,
        currentColor: highlight.color,
        comment: highlight.comment,
      });
    },
    []
  );

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isDraggingOver) setIsDraggingOver(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDraggingOver(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    // In desktop runtimes, let file:// URI drops bubble to App.tsx so openPdfByPath preserves in-place saving
    if (isTauriRuntime()) {
      const uriPaths = decodeFileUriList(e.dataTransfer.getData('text/uri-list') ?? '');
      if (uriPaths.length > 0) {
        return;
      }
    }
    const files = Array.from(e.dataTransfer.files ?? []);
    const pdfFiles = files.filter(
      (f) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (pdfFiles.length > 0) {
      e.stopPropagation();
      for (const pdfFile of pdfFiles) {
        onDropPdfFile(pdfFile);
      }
      return;
    }
    const imageFile = files.find((f) => isSupportedImageFile(f));
    if (imageFile) {
      e.stopPropagation();
      const { pageIndex, dropCenterPdf } = resolveDropTargetAtClientPoint(e.clientX, e.clientY);
      onDropImageFile(imageFile, pageIndex, dropCenterPdf);
    }
  };

  const clampedMountStart =
    pageLayout.count > 0
      ? Math.max(0, Math.min(pageLayout.count - 1, virtualRange.mountStart))
      : 0;
  const clampedMountEnd =
    pageLayout.count > 0
      ? Math.max(clampedMountStart, Math.min(pageLayout.count - 1, virtualRange.mountEnd))
      : -1;

  const topSpacerHeightPx =
    clampedMountStart > 0
      ? Math.max(0, pageLayout.relTops[clampedMountStart] - pageLayout.gap)
      : 0;

  const bottomSpacerHeightPx =
    clampedMountEnd >= 0 && clampedMountEnd < pageLayout.count - 1
      ? Math.max(
          0,
          pageLayout.totalContentHeight -
            (pageLayout.relTops[clampedMountEnd] + pageLayout.heights[clampedMountEnd]) -
            pageLayout.gap
        )
      : 0;

  const mountedPages =
    clampedMountEnd >= clampedMountStart
      ? pageSizes.slice(clampedMountStart, clampedMountEnd + 1)
      : [];

  return (
    <div
      ref={containerRef}
      className="viewport"
      tabIndex={0}
      onMouseDown={handleMouseDown}
      onMouseUp={finishSelection}
      onTouchEnd={(event) => {
        // A native long-press selection need not produce a mouseup.
        if ((event.target as Element).closest('.textLayer')) finishSelection();
      }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDraggingOver && (
        <div className="drop-overlay">
          <span>Drop PDF to open or image to insert</span>
        </div>
      )}

      {!protectedPdf && popover && (
        <SelectionPopover
          key={popover.mode === 'highlight' ? popover.highlightId : 'selection'}
          onComment={onComment}
          state={popover}
          onHighlightSelection={(color) => {
            if (pendingSelectionRef.current) {
              commitSelectionHighlights(pendingSelectionRef.current, color);
            }
          }}
          onRecolorHighlight={(highlightId, color) => {
            onRecolorHighlight(highlightId, color);
            setPopover((prev) =>
              prev && prev.mode === 'highlight' ? { ...prev, currentColor: color } : prev
            );
          }}
          onDeleteHighlight={(highlightId) => {
            onDeleteHighlight(highlightId);
            setPopover(null);
          }}
          onClose={() => setPopover(null)}
        />
      )}

      <div
        ref={stageRef}
        className="pdf-pages-stage"
        style={{ paddingInline: stagePadding(zoom) }}
      >
        {clampedMountStart > 0 && (
          <div
            className="pdf-virtual-spacer"
            aria-hidden="true"
            style={{
              width: `${pageLayout.maxWidthPx}px`,
              height: `${topSpacerHeightPx}px`,
            }}
          />
        )}

        {mountedPages.map((page) => {
          const pageIdx = page.pageNumber - 1;
          const isPageVisible =
            pageIdx >= virtualRange.renderStart && pageIdx <= virtualRange.renderEnd;
          return (
            <PdfPageView
              key={`${tabKey}-${page.pageNumber}-${page.sheetId ?? page.sourceNumber ?? page.pageNumber}`}
              pdfDoc={pdfDoc}
              gapAction={!protectedPdf && page.pageNumber<pageSizes.length ? text=>onGapNote?.(page.pageNumber,text):undefined}
              protectedPdf={protectedPdf}
              whiteMargins={whiteMargins}
              sourceNumber={page.sourceNumber}
              sheetTint={page.background ? paperStyle(page.background,zoom):undefined}
              paperBackground={page.paper && page.paper !== page.originalPaper ? paperStyle(page.paper, zoom) : undefined}
              findQuery={findMatch?.query ?? ''}
              activeMatch={findMatch?.page === page.pageNumber ? findMatch : null}
              onRevealMatch={revealMatch}
              pageNumber={page.pageNumber}
              widthPt={page.widthPt}
              heightPt={page.heightPt}
              marginPt={SIDE_MARGIN_PT}
              showMarginGuides={expandStagePadding}
              zoom={zoom}
              theme={theme}
              isVisible={isPageVisible}
              toolMode={toolMode}
              highlightColor={highlightColor}
              inkColor={inkColor}
              inkWidth={inkWidth}
              eraserMode={eraserMode}
              eraserSize={eraserSize}
              textStyle={textStyle}
              shapeStyle={shapeStyle}
              noteColor={noteColor}
              noteFont={noteFont}
              annotations={annotationsByPage.get(pageIdx) ?? EMPTY_ANNOTATIONS}
              selectedHighlightId={popover?.mode === 'highlight' ? popover.highlightId : null}
              selectedTextId={selectedTextId}
              selectedImageId={selectedImageId}
              openNoteId={openNoteId}
              onSelectHighlight={handleSelectExistingHighlight}
              onSelectText={handleSelectText}
              onSelectImage={handleSelectImage}
              onUpdateImage={onUpdateImage}
              onDeleteImage={handleDeleteImageById}
              onAddText={onAddText}
              onTextDefaults={onTextDefaults}
              onUpdateText={onUpdateText}
              onDeleteText={handleDeleteTextById}
              onOpenNote={handleOpenNoteById}
              onAddNote={onAddNote}
              onUpdateNote={onUpdateNote}
              onDeleteNote={handleDeleteNoteById}
              onAddShape={onAddShape}
              onUpdateShape={onUpdateShape}
              onDeleteShape={handleDeleteShapeById}
              selectedShapeId={selectedShapeId}
              onSelectShape={handleSelectShapeById}
              onAddInk={onAddInk}
              onEraseIds={onEraseIds}
              onPartialErase={onPartialErase}
              onAreaHighlight={commitAreaHighlight}
              onDrawingStateChange={onDrawingStateChange}
              registerPageElement={registerPageElement}
              onPageIntrinsicSize={onPageIntrinsicSize}
            />
          );
        })}

        {clampedMountEnd >= 0 && clampedMountEnd < pageLayout.count - 1 && (
          <div
            className="pdf-virtual-spacer"
            aria-hidden="true"
            style={{
              width: `${pageLayout.maxWidthPx}px`,
              height: `${bottomSpacerHeightPx}px`,
            }}
          />
        )}
      </div>
    </div>
  );
}
