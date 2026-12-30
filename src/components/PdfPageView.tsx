import {
  memo,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AnnotationMode,
  TextLayer,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from 'pdfjs-dist';
import {
  pdfQuadToScreenRect,
  pdfToScreen,
  pointInScreenRect,
  screenToPdf,
  type PdfPoint,
} from '../core/coords';
import {
  buildPenCursorCss,
  drawPolygonToCanvas,
  extractCoalescedPdfPoints,
  findErasedAnnotationIds,
  getStrokePolygonScreen,
  polygonToSvgPath,
} from '../core/inkMath';
import {
  arrowWings,
  findShapeAtPoint,
  getShapeBounds,
  moveShape,
  resizeShape,
  snapLineAngle,
  straightLinePoints,
  type ShapeGeometry,
  type ShapeHandleId,
} from '../core/shapeGeometry';
import { AreaHighlighter } from './AreaHighlighter';
import { isLine, type PdfQuad } from '../types/annotations';
import { bindTextLayerSelectionGuard } from '../core/textSelectionGuard';
import type {
  Annotation,
  EraserMode,
  HighlightAnnotation,
  ImageAnnotation,
  InkAnnotation,
  NoteAnnotation,
  ShapeAnnotation,
  ShapeKind,
  ShapeStyleConfig,
  TextAnnotation,
  TextStyleConfig,
  FontSettings,
  ThemeMode,
  ToolMode,
} from '../types/annotations';
import type { FindMatch } from '../core/pdfSearch';
import { paintFindHighlights, type RenderedPageText } from './pdfFindHighlights';
import { ImageAnnotBox } from './ImageAnnotBox';
import { StickyNotePin } from './StickyNotePin';
import { TextAnnotBox } from './TextAnnotBox';

// Per-stroke SVG path cache keyed by stroke array identity and scale parameters so adding stroke #100 doesn't recompute 1..99
const strokePathCache = new WeakMap<PdfPoint[], Map<string, string>>();

function getCachedStrokeSvgPath(
  stroke: PdfPoint[],
  heightPt: number,
  zoom: number,
  strokeWidth: number
): string {
  let byScale = strokePathCache.get(stroke);
  if (!byScale) {
    byScale = new Map<string, string>();
    strokePathCache.set(stroke, byScale);
  }
  const cacheKey = `${heightPt.toFixed(2)}|${zoom.toFixed(3)}|${strokeWidth.toFixed(2)}`;
  const cached = byScale.get(cacheKey);
  if (cached !== undefined) return cached;

  const computed = polygonToSvgPath(
    getStrokePolygonScreen(stroke, heightPt, zoom, strokeWidth, true)
  );
  // Keep cache bounded per stroke across zooms
  if (byScale.size > 6) {
    byScale.clear();
  }
  byScale.set(cacheKey, computed);
  return computed;
}

// Cap raster & wet-ink canvas dimensions to prevent WebKitGTK/Cairo surface OOM crashes at high zoom
const MAX_RENDER_DPR = 2;
const MIN_PDF_RENDER_SCALE = 2;
const MAX_PDF_RENDER_DPR = 2.5;
const MAX_CANVAS_PIXELS = 16_777_216; // 4096 x 4096 pixels (~64 MB RGBA upper bound)

function computeSafeCanvasDpr(cssW: number, cssH: number): number {
  const baseDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, MAX_RENDER_DPR);
  const rawArea = Math.max(1, cssW * baseDpr) * Math.max(1, cssH * baseDpr);
  if (rawArea <= MAX_CANVAS_PIXELS) return baseDpr;
  return baseDpr * Math.sqrt(MAX_CANVAS_PIXELS / rawArea);
}

/**
 * Supersamples PDF page rasterization to at least 2x (capped at 2.5x and 16.7M pixels)
 * so body text stays razor sharp on 1x displays even at 75%-125% zoom.
 */
function computePdfCanvasDpr(cssW: number, cssH: number): number {
  const nativeDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const baseScale = Math.min(Math.max(nativeDpr, MIN_PDF_RENDER_SCALE), MAX_PDF_RENDER_DPR);
  const rawArea = Math.max(1, cssW * baseScale) * Math.max(1, cssH * baseScale);
  if (rawArea <= MAX_CANVAS_PIXELS) return baseScale;
  return baseScale * Math.sqrt(MAX_CANVAS_PIXELS / rawArea);
}

function constrainShapeEndpoint(
  start: PdfPoint,
  rawEnd: PdfPoint,
  kind: ShapeKind,
  shiftKey: boolean
): PdfPoint {
  if (!shiftKey) return rawEnd;
  const dx = rawEnd.x - start.x;
  const dy = rawEnd.y - start.y;
  if (isLine(kind)) {
    const len = Math.hypot(dx, dy);
    if (len < 1e-3) return rawEnd;
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    return {
      x: start.x + Math.cos(angle) * len,
      y: start.y + Math.sin(angle) * len,
    };
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: start.x + (dx >= 0 ? side : -side),
    y: start.y + (dy >= 0 ? side : -side),
  };
}

interface PdfPageViewProps {
  sheetTint?:CSSProperties;
  gapAction?:(text:string)=>void;
  protectedPdf?: boolean;
  findQuery: string;
  activeMatch: FindMatch | null;
  onRevealMatch: (match: FindMatch, mark: HTMLElement) => void;
  pdfDoc: PDFDocumentProxy;
  sourceNumber?: number;
  paperBackground?: CSSProperties;
  whiteMargins?: boolean;
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  marginPt: number;
  showMarginGuides: boolean;
  zoom: number;
  theme: ThemeMode;
  isVisible: boolean;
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
  selectedHighlightId: string | null;
  selectedTextId: string | null;
  selectedImageId: string | null;
  openNoteId: string | null;
  onSelectHighlight: (
    highlight: HighlightAnnotation,
    anchorRect: { left: number; top: number; width: number; height: number }
  ) => void;
  onSelectText: (id: string | null) => void;
  onSelectImage: (id: string | null) => void;
  onUpdateImage: (id: string, patch: Partial<ImageAnnotation>) => void;
  onDeleteImage: (id: string) => void;
  onAddText: (annot: TextAnnotation) => void;
  onTextDefaults: (patch: Partial<TextStyleConfig>) => void;
  onUpdateText: (id: string, patch: Partial<TextAnnotation>) => void;
  onDeleteText: (id: string) => void;
  onOpenNote: (id: string | null) => void;
  onAddNote: (annot: NoteAnnotation) => void;
  onUpdateNote: (id: string, patch: Partial<NoteAnnotation>) => void;
  onDeleteNote: (id: string) => void;
  onAddShape: (annot: ShapeAnnotation) => void;
  onUpdateShape: (id: string, patch: Partial<ShapeAnnotation>) => void;
  onDeleteShape: (id: string) => void;
  selectedShapeId: string | null;
  onSelectShape: (id: string | null) => void;
  onAddInk: (ink: InkAnnotation) => void;
  onEraseIds: (ids: string[], gestureId: string) => void;
  onPartialErase: (
    pageIndex: number,
    pointsPdf: PdfPoint[],
    radiusPdf: number,
    gestureId: string
  ) => void;
  onAreaHighlight: (pageIndex: number, quad: PdfQuad) => void;
  onDrawingStateChange: (active: boolean) => void;
  registerPageElement: (pageNumber: number, el: HTMLDivElement | null) => void;
  onPageIntrinsicSize?: (pageNumber: number, widthPt: number, heightPt: number) => void;
}

export const PdfPageView = memo(function PdfPageView({
  sheetTint,gapAction,
  protectedPdf,
  findQuery,
  activeMatch,
  onRevealMatch,
  pdfDoc,
  sourceNumber,
  paperBackground,
  whiteMargins,
  pageNumber,
  widthPt,
  heightPt,
  marginPt,
  showMarginGuides,
  zoom,
  theme,
  isVisible,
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
  selectedHighlightId,
  selectedTextId,
  selectedImageId,
  openNoteId,
  onSelectHighlight,
  onSelectText,
  onSelectImage,
  onUpdateImage,
  onDeleteImage,
  onAddText,
  onUpdateText,
  onTextDefaults,
  onDeleteText,
  onOpenNote,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onAddShape,
  onUpdateShape,
  onDeleteShape,
  selectedShapeId,
  onSelectShape,
  onAddInk,
  onEraseIds,
  onPartialErase,
  onAreaHighlight,
  onDrawingStateChange,
  registerPageElement,
  onPageIntrinsicSize,
}: PdfPageViewProps) {
  const slotRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const findOverlayRef = useRef<HTMLDivElement>(null);
  const renderedTextRef = useRef<RenderedPageText | null>(null);
  const updateFindHighlights = useEffectEvent(() => {
    const overlay = findOverlayRef.current;
    const text = renderedTextRef.current;
    if (!overlay || !text) return;
    const mark = paintFindHighlights(overlay, text, findQuery, activeMatch?.index ?? -1);
    if (mark && activeMatch) onRevealMatch(activeMatch, mark);
  });

  useEffect(() => {
    updateFindHighlights();
  }, [findQuery, activeMatch]);

  const activeStrokeRef = useRef<PdfPoint[] | null>(null);
  const activeShapeStartRef = useRef<PdfPoint | null>(null);
  const activeShapeEndRef = useRef<PdfPoint | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const straightInkRef = useRef(false);
  const shapeDragRef = useRef<{
    mode: 'move' | ShapeHandleId;
    startPdf: PdfPoint;
    orig: ShapeGeometry;
    pointerId: number;
    moved: boolean;
  } | null>(null);
  const shapeDraftRef = useRef<{ id: string; geom: ShapeGeometry } | null>(null);
  const [shapeDraft, setShapeDraft] = useState<{ id: string; geom: ShapeGeometry } | null>(null);
  const isErasingRef = useRef(false);
  const eraseGestureIdRef = useRef<string>('');
  const [hasRenderedOnce, setHasRenderedOnce] = useState(false);
  const lastLoadedPageRef = useRef<PDFPageProxy | null>(null);
  const isVisibleRef = useRef(isVisible);
  isVisibleRef.current = isVisible;
  const onPageIntrinsicSizeRef = useRef(onPageIntrinsicSize);
  onPageIntrinsicSizeRef.current = onPageIntrinsicSize;
  const livePreviewRafRef = useRef<number | null>(null);
  const pendingShapePreviewRef = useRef<{ start: PdfPoint; end: PdfPoint } | null>(null);

  const cssWidth = Math.max(1, Math.round(widthPt * zoom));
  const cssHeight = Math.max(1, Math.round(heightPt * zoom));
  const marginPx = Math.round(marginPt * zoom);
  const totalCanvasWidth = cssWidth + 2 * marginPx;
  const isInteractiveOverlay =
    isVisible && (toolMode === 'ink' || toolMode === 'shape' || toolMode === 'eraser');

  const highlights = useMemo(
    () => annotations.filter((a): a is HighlightAnnotation => a.type === 'highlight'),
    [annotations]
  );

  const inks = useMemo(
    () => annotations.filter((a): a is InkAnnotation => a.type === 'ink'),
    [annotations]
  );

  const texts = useMemo(
    () => annotations.filter((a): a is TextAnnotation => a.type === 'text' && !a.gapNote),
    [annotations]
  );

  const shapes = useMemo(
    () => annotations.filter((a): a is ShapeAnnotation => a.type === 'shape'),
    [annotations]
  );

  // Shapes with the in-progress move/resize draft applied (committed once on pointer-up)
  const renderShapes = useMemo(
    () =>
      shapeDraft
        ? shapes.map((s) => (s.id === shapeDraft.id ? { ...s, ...shapeDraft.geom } : s))
        : shapes,
    [shapes, shapeDraft]
  );
  const selectedShape =
    toolMode === 'select' && isVisible
      ? (renderShapes.find((s) => s.id === selectedShapeId) ?? null)
      : null;

  // Delete / Escape for the selected shape on this page
  useEffect(() => {
    if (!selectedShape) return;
    const shapeId = selectedShape.id;
    const onKeyDown = (ev: KeyboardEvent) => {
      const t = ev.target;
      if (
        t instanceof HTMLElement &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      ) {
        return;
      }
      if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        onDeleteShape(shapeId);
      } else if (ev.key === 'Escape') {
        onSelectShape(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedShape?.id, onDeleteShape, onSelectShape]); // eslint-disable-line react-hooks/exhaustive-deps

  const notes = useMemo(
    () => annotations.filter((a): a is NoteAnnotation => a.type === 'note'),
    [annotations]
  );

  const images = useMemo(
    () => annotations.filter((a): a is ImageAnnotation => a.type === 'image'),
    [annotations]
  );

  const penCursorStyle = useMemo(
    () => (toolMode === 'ink' ? buildPenCursorCss(inkColor) : undefined),
    [toolMode, inkColor]
  );

  // Memoize SVG paths per stroke via WeakMap so adding stroke #N never recomputes 1..N-1
  const committedInkPaths = useMemo(() => {
    if (!isVisible) return [];
    return inks.map((ink) => ({
      ink,
      paths: ink.strokes.map((stroke) =>
        getCachedStrokeSvgPath(stroke, heightPt, zoom, ink.strokeWidth)
      ),
    }));
  }, [inks, heightPt, zoom, isVisible]);

  useEffect(() => {
    registerPageElement(pageNumber, slotRef.current);
    return () => {
      registerPageElement(pageNumber, null);
      if (livePreviewRafRef.current !== null) {
        cancelAnimationFrame(livePreviewRafRef.current);
        livePreviewRafRef.current = null;
      }
      if (lastLoadedPageRef.current) {
        try {
          lastLoadedPageRef.current.cleanup();
        } catch {
          // Ignore cleanup errors if document was already destroyed
        }
        lastLoadedPageRef.current = null;
      }
    };
  }, [pageNumber, registerPageElement]);

  // A tab switch, tool change or virtualized page unmount can remove the
  // captured element before pointerup. Do not leave autosave suspended.
  useEffect(() => () => {
    if (activePointerIdRef.current === null && !shapeDragRef.current) return;
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;
    activeShapeStartRef.current = null;
    activeShapeEndRef.current = null;
    shapeDragRef.current = null;
    shapeDraftRef.current = null;
    setShapeDraft(null);
    isErasingRef.current = false;
    onDrawingStateChange(false);
  }, [toolMode, onDrawingStateChange]);

  // Keep live wet-ink canvas backing store sized cleanly within safe VRAM limits
  useLayoutEffect(() => {
    const live = liveCanvasRef.current;
    if (!live || !isInteractiveOverlay) return;
    const dpr = computeSafeCanvasDpr(totalCanvasWidth, cssHeight);
    live.width = Math.max(1, Math.round(totalCanvasWidth * dpr));
    live.height = Math.max(1, Math.round(cssHeight * dpr));
    const ctx = live.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, marginPx * dpr, 0);
      ctx.clearRect(-marginPx, 0, totalCanvasWidth, cssHeight);
    }
    return () => {
      live.width = 0;
      live.height = 0;
    };
  }, [totalCanvasWidth, marginPx, cssHeight, isInteractiveOverlay]);

  useEffect(() => {
    if (!isVisible) {
      setHasRenderedOnce(false);
      if (lastLoadedPageRef.current) {
        try {
          lastLoadedPageRef.current.cleanup();
        } catch {
          // Ignore cleanup errors on closed documents
        }
        lastLoadedPageRef.current = null;
      }
      return;
    }

    if (paperBackground) return;
    const mountedCanvas = canvasRef.current;
    let cancelled = false;
    let renderTask: RenderTask | null = null;
    let textLayer: TextLayer | null = null;
    let textDelayTimer: number | null = null;
    let unbindSelectionGuard: (() => void) | null = null;

    async function renderPageAndText() {
      const page = await pdfDoc.getPage(sourceNumber ?? pageNumber);
      if (cancelled) {
        try {
          page.cleanup();
        } catch {
          // Ignore
        }
        return;
      }
      lastLoadedPageRef.current = page;

      // Lazily refine page dimensions for mixed-orientation pages without upfront 1000-page scans
      const unscaled = page.getViewport({ scale: 1 });
      if (
        Math.abs(unscaled.width - widthPt) > 0.5 ||
        Math.abs(unscaled.height - heightPt) > 0.5
      ) {
        onPageIntrinsicSizeRef.current?.(pageNumber, unscaled.width, unscaled.height);
      }

      const safeDpr = computePdfCanvasDpr(unscaled.width * zoom, unscaled.height * zoom);
      const textViewport = page.getViewport({ scale: zoom });

      // Offscreen rasterization eliminates zoom-settle white flicker
      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(1, Math.round(textViewport.width * safeDpr));
      offscreen.height = Math.max(1, Math.round(textViewport.height * safeDpr));
      const offCtx = offscreen.getContext('2d', { alpha: false });
      if (!offCtx) {
        offscreen.width = 0;
        offscreen.height = 0;
        return;
      }

      offCtx.fillStyle = '#ffffff';
      offCtx.fillRect(0, 0, offscreen.width, offscreen.height);

      // AnnotationMode.DISABLE suppresses baked-in /Annots so interactive SVG/HTML overlays never double-render
      renderTask = page.render({
        canvasContext: offCtx,
        viewport: textViewport,
        transform: safeDpr !== 1 ? [safeDpr, 0, 0, safeDpr, 0, 0] : undefined,
        annotationMode: protectedPdf ? AnnotationMode.ENABLE : AnnotationMode.DISABLE,
      });

      try {
        await renderTask.promise;
      } catch (err) {
        offscreen.width = 0;
        offscreen.height = 0;
        if ((err as { name?: string })?.name === 'RenderingCancelledException') {
          return;
        }
        throw err;
      }

      if (cancelled) {
        offscreen.width = 0;
        offscreen.height = 0;
        return;
      }

      const targetCanvas = canvasRef.current;
      if (targetCanvas) {
        targetCanvas.width = offscreen.width;
        targetCanvas.height = offscreen.height;
        const targetCtx = targetCanvas.getContext('2d', { alpha: false });
        if (targetCtx) {
          targetCtx.drawImage(offscreen, 0, 0);
          setHasRenderedOnce(true);
        }
      }
      // Immediately release temporary offscreen backing surface instead of waiting for GC
      offscreen.width = 0;
      offscreen.height = 0;

      // Defer heavy TextLayer span creation so flying past pages during fast scroll stays silky smooth
      textDelayTimer = window.setTimeout(() => {
        textDelayTimer = null;
        if (cancelled) return;
        void (async () => {
          const textContent = await page.getTextContent();
          if (cancelled) return;

          const textContainer = textLayerRef.current;
          if (!textContainer) return;
          textContainer.replaceChildren();

          textLayer = new TextLayer({
            textContentSource: textContent,
            container: textContainer,
            viewport: textViewport,
          });

          try {
            await textLayer.render();
          } catch (err) {
            if ((err as { name?: string })?.name === 'AbortException') {
              return;
            }
            throw err;
          }

          if (!cancelled && textContainer.isConnected) {
            unbindSelectionGuard = bindTextLayerSelectionGuard(textContainer);
            renderedTextRef.current = { items: textContent.items, divs: textLayer.textDivs };
            updateFindHighlights();
          }
        })().catch((err) => {
          if (!cancelled) {
            console.error(`Failed to build text layer for page ${pageNumber}:`, err);
          }
        });
      }, 140);
    }

    renderPageAndText().catch((err) => {
      if (!cancelled) {
        console.error(`Failed to render page ${pageNumber}:`, err);
      }
    });

    return () => {
      cancelled = true;
      if (textDelayTimer !== null) {
        window.clearTimeout(textDelayTimer);
        textDelayTimer = null;
      }
      renderedTextRef.current = null;
      findOverlayRef.current?.replaceChildren();
      unbindSelectionGuard?.();
      unbindSelectionGuard = null;
      if (renderTask) {
        renderTask.cancel();
      }
      if (textLayer) {
        textLayer.cancel();
      }
      // Release Cairo/Skia backing surface immediately when scrolling out of view (preserve during zoom on visible page)
      if (!isVisibleRef.current && mountedCanvas) {
        mountedCanvas.width = 0;
        mountedCanvas.height = 0;
      }
    };
  }, [pdfDoc, protectedPdf, pageNumber, sourceNumber, !!paperBackground, widthPt, heightPt, zoom, isVisible]);

  const clearLiveCanvas = () => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const ctx = live.getContext('2d');
    if (ctx) {
      ctx.clearRect(-marginPx, 0, totalCanvasWidth, cssHeight);
    }
  };

  const renderLiveStrokePreview = (pointsPdf: PdfPoint[]) => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const ctx = live.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(-marginPx, 0, totalCanvasWidth, cssHeight);
    const pts =
      straightInkRef.current && pointsPdf.length > 1
        ? straightLinePoints(pointsPdf[0], pointsPdf[pointsPdf.length - 1])
        : pointsPdf;
    const poly = getStrokePolygonScreen(pts, heightPt, zoom, inkWidth, false);
    drawPolygonToCanvas(ctx, poly, inkColor, 1.0);
  };

  const renderLiveShapePreview = (startPdf: PdfPoint, endPdf: PdfPoint) => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const ctx = live.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(-marginPx, 0, totalCanvasWidth, cssHeight);

    const p1 = pdfToScreen(startPdf.x, startPdf.y, heightPt, zoom);
    const p2 = pdfToScreen(endPdf.x, endPdf.y, heightPt, zoom);
    const minX = Math.min(p1.x, p2.x);
    const minY = Math.min(p1.y, p2.y);
    const w = Math.abs(p2.x - p1.x);
    const h = Math.abs(p2.y - p1.y);

    const hasStroke = shapeStyle.strokeWidth > 0 || isLine(shapeStyle.kind);
    ctx.save();
    ctx.strokeStyle = shapeStyle.color;
    ctx.lineWidth = Math.max(1, shapeStyle.strokeWidth * zoom);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const hasFill = shapeStyle.fillColor !== 'transparent';

    if (isLine(shapeStyle.kind)) {
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      if (shapeStyle.kind === 'arrow') {
        for (const wing of arrowWings({x1:startPdf.x,y1:startPdf.y,x2:endPdf.x,y2:endPdf.y},shapeStyle.strokeWidth)) {
          const p = pdfToScreen(wing.x, wing.y, heightPt, zoom);
          ctx.moveTo(p2.x,p2.y);
          ctx.lineTo(p.x,p.y);
        }
      }
      ctx.stroke();
    } else if (shapeStyle.kind === 'rect') {
      if (hasFill) {
        ctx.fillStyle = shapeStyle.fillColor;
        ctx.globalAlpha = 0.24;
        ctx.fillRect(minX, minY, w, h);
        ctx.globalAlpha = 1;
      }
      if (hasStroke) ctx.strokeRect(minX, minY, w, h);
    } else {
      ctx.beginPath();
      ctx.ellipse(minX + w / 2, minY + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
      if (hasFill) {
        ctx.fillStyle = shapeStyle.fillColor;
        ctx.globalAlpha = 0.24;
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (hasStroke) ctx.stroke();
    }
    ctx.restore();
  };

  const renderEraserCursor = (localX: number, localY: number) => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const ctx = live.getContext('2d');
    if (!ctx) return;
    const radiusPx = Math.max(4, eraserSize);
    ctx.clearRect(-marginPx, 0, totalCanvasWidth, cssHeight);
    ctx.save();
    ctx.beginPath();
    ctx.arc(localX, localY, radiusPx, 0, Math.PI * 2);
    if (eraserMode === 'partial') {
      ctx.fillStyle = isErasingRef.current
        ? 'rgba(76, 194, 255, 0.16)'
        : 'rgba(15, 23, 42, 0.06)';
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = isErasingRef.current ? '#0078d4' : '#334155';
      ctx.stroke();
    } else {
      ctx.fillStyle = isErasingRef.current
        ? 'rgba(239, 68, 68, 0.16)'
        : 'rgba(15, 23, 42, 0.08)';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = isErasingRef.current ? '#ef4444' : '#334155';
      ctx.stroke();
    }
    ctx.restore();
  };

  const runEraserAtEvent = (nativeEvent: PointerEvent, pageRect: DOMRect) => {
    const pts = extractCoalescedPdfPoints(nativeEvent, pageRect, heightPt, zoom, marginPx);
    if (pts.length === 0) return;

    const eraserRadiusPdf = Math.max(3, eraserSize / zoom);
    if (eraserMode === 'partial') {
      onPartialErase(pageNumber - 1, pts, eraserRadiusPdf, eraseGestureIdRef.current);
      return;
    }

    const hitSet = new Set<string>();
    for (const pt of pts) {
      for (const id of findErasedAnnotationIds(pt, annotations, eraserRadiusPdf)) {
        hitSet.add(id);
      }
    }
    if (hitSet.size > 0) {
      onEraseIds(Array.from(hitSet), eraseGestureIdRef.current);
    }
  };

  const handleLivePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || activePointerIdRef.current !== null) return;
    const live = liveCanvasRef.current;
    if (!live) return;

    e.preventDefault();
    live.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    const pageRect = slotRef.current?.getBoundingClientRect() ?? live.getBoundingClientRect();

    if (toolMode === 'ink') {
      const pts = extractCoalescedPdfPoints(e.nativeEvent, pageRect, heightPt, zoom, marginPx);
      if (pts.length === 0) return;
      straightInkRef.current = e.shiftKey;
      activeStrokeRef.current = pts;
      onDrawingStateChange(true);
      renderLiveStrokePreview(pts);
    } else if (toolMode === 'shape') {
      const localX = Math.max(-marginPx, Math.min(pageRect.width + marginPx, e.clientX - pageRect.left));
      const localY = Math.max(0, Math.min(pageRect.height, e.clientY - pageRect.top));
      const startPt = screenToPdf(localX, localY, heightPt, zoom);
      activeShapeStartRef.current = startPt;
      activeShapeEndRef.current = startPt;
      onDrawingStateChange(true);
      renderLiveShapePreview(startPt, startPt);
    } else if (toolMode === 'eraser') {
      isErasingRef.current = true;
      eraseGestureIdRef.current = crypto.randomUUID();
      onDrawingStateChange(true);
      renderEraserCursor(e.clientX - pageRect.left, e.clientY - pageRect.top);
      runEraserAtEvent(e.nativeEvent, pageRect);
    }
  };

  const handleLivePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const live = liveCanvasRef.current;
    if (!live) return;
    const pageRect = slotRef.current?.getBoundingClientRect() ?? live.getBoundingClientRect();

    if (toolMode === 'eraser') {
      renderEraserCursor(e.clientX - pageRect.left, e.clientY - pageRect.top);
      if (isErasingRef.current && activePointerIdRef.current === e.pointerId) {
        runEraserAtEvent(e.nativeEvent, pageRect);
      }
      return;
    }

    if (
      toolMode === 'ink' &&
      activeStrokeRef.current &&
      activePointerIdRef.current === e.pointerId
    ) {
      straightInkRef.current = e.shiftKey;
      const nextPts = extractCoalescedPdfPoints(e.nativeEvent, pageRect, heightPt, zoom, marginPx);
      if (nextPts.length > 0) {
        activeStrokeRef.current.push(...nextPts);
        if (livePreviewRafRef.current === null) {
          livePreviewRafRef.current = requestAnimationFrame(() => {
            livePreviewRafRef.current = null;
            if (activeStrokeRef.current) {
              renderLiveStrokePreview(activeStrokeRef.current);
            }
          });
        }
      }
    } else if (
      toolMode === 'shape' &&
      activeShapeStartRef.current &&
      activePointerIdRef.current === e.pointerId
    ) {
      const localX = Math.max(-marginPx, Math.min(pageRect.width + marginPx, e.clientX - pageRect.left));
      const localY = Math.max(0, Math.min(pageRect.height, e.clientY - pageRect.top));
      const rawEnd = screenToPdf(localX, localY, heightPt, zoom);
      const endPt = constrainShapeEndpoint(
        activeShapeStartRef.current,
        rawEnd,
        shapeStyle.kind,
        e.shiftKey
      );
      activeShapeEndRef.current = endPt;
      pendingShapePreviewRef.current = { start: activeShapeStartRef.current, end: endPt };
      if (livePreviewRafRef.current === null) {
        livePreviewRafRef.current = requestAnimationFrame(() => {
          livePreviewRafRef.current = null;
          const req = pendingShapePreviewRef.current;
          pendingShapePreviewRef.current = null;
          if (req) {
            renderLiveShapePreview(req.start, req.end);
          }
        });
      }
    }
  };

  const finishPointerGesture = (e: ReactPointerEvent<HTMLCanvasElement>, cancelled = false) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (livePreviewRafRef.current !== null) {
      cancelAnimationFrame(livePreviewRafRef.current);
      livePreviewRafRef.current = null;
    }
    pendingShapePreviewRef.current = null;
    const live = liveCanvasRef.current;
    if (live && live.hasPointerCapture(e.pointerId)) {
      live.releasePointerCapture(e.pointerId);
    }
    activePointerIdRef.current = null;

    if (toolMode === 'ink') {
      const rawPoints = activeStrokeRef.current;
      activeStrokeRef.current = null;
      clearLiveCanvas();
      onDrawingStateChange(false);

      // Shift held at release (or during the drag) => perfectly straight line
      const points =
        rawPoints && (e.shiftKey || straightInkRef.current) && rawPoints.length > 1
          ? straightLinePoints(rawPoints[0], rawPoints[rawPoints.length - 1])
          : rawPoints;
      straightInkRef.current = false;

      if (!cancelled && points && points.length > 0) {
        onAddInk({
          id: crypto.randomUUID(),
          type: 'ink',
          pageIndex: pageNumber - 1,
          strokes: [points],
          color: inkColor,
          opacity: 1.0,
          strokeWidth: inkWidth,
          createdByApp: true,
        });
      }
    } else if (toolMode === 'shape') {
      const start = activeShapeStartRef.current;
      const end = activeShapeEndRef.current;
      activeShapeStartRef.current = null;
      activeShapeEndRef.current = null;
      clearLiveCanvas();
      onDrawingStateChange(false);

      if (!cancelled && start && end && Math.hypot(end.x - start.x, end.y - start.y) >= 3) {
        onAddShape({
          id: crypto.randomUUID(),
          type: 'shape',
          shapeKind: shapeStyle.kind,
          pageIndex: pageNumber - 1,
          x1: start.x,
          y1: start.y,
          x2: end.x,
          y2: end.y,
          color: shapeStyle.color,
          fillColor: shapeStyle.fillColor,
          strokeWidth: shapeStyle.strokeWidth,
          opacity: 1.0,
          createdByApp: true,
        });
      }
    } else if (toolMode === 'eraser') {
      isErasingRef.current = false;
      onDrawingStateChange(false);
      if (live) {
        const pageRect = slotRef.current?.getBoundingClientRect() ?? live.getBoundingClientRect();
        renderEraserCursor(e.clientX - pageRect.left, e.clientY - pageRect.top);
      }
    }
  };

  const pagePdfPointFromClient = (clientX: number, clientY: number): PdfPoint => {
    const rect = slotRef.current?.getBoundingClientRect();
    return screenToPdf(
      clientX - (rect?.left ?? 0),
      clientY - (rect?.top ?? 0),
      heightPt,
      zoom
    );
  };

  const beginShapeDrag = (
    e: ReactPointerEvent<SVGElement>,
    mode: 'move' | ShapeHandleId,
    shape: ShapeAnnotation
  ) => {
    if (e.button !== 0 || shapeDragRef.current || shape.id !== selectedShapeId) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    shapeDragRef.current = {
      mode,
      startPdf: pagePdfPointFromClient(e.clientX, e.clientY),
      orig: { x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2 },
      pointerId: e.pointerId,
      moved: false,
    };
    onDrawingStateChange(true);
  };

  const moveShapeDrag = (e: ReactPointerEvent<SVGElement>, shape: ShapeAnnotation) => {
    const drag = shapeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const pt = pagePdfPointFromClient(e.clientX, e.clientY);
    let geom: ShapeGeometry;
    if (drag.mode === 'move') {
      const dx = pt.x - drag.startPdf.x;
      const dy = pt.y - drag.startPdf.y;
      if (!drag.moved && Math.hypot(dx, dy) * zoom < 3) return;
      geom = moveShape(drag.orig, dx, dy);
    } else {
      let target = pt;
      if (e.shiftKey && (drag.mode === 'p1' || drag.mode === 'p2')) {
        const anchor =
          drag.mode === 'p1'
            ? { x: drag.orig.x2, y: drag.orig.y2 }
            : { x: drag.orig.x1, y: drag.orig.y1 };
        target = snapLineAngle(anchor, pt);
      }
      geom = resizeShape(drag.orig, drag.mode, target);
    }
    drag.moved = true;
    const draft = { id: shape.id, geom };
    shapeDraftRef.current = draft;
    setShapeDraft(draft);
  };

  const endShapeDrag = (
    e: ReactPointerEvent<SVGElement>,
    shape: ShapeAnnotation,
    cancelled: boolean
  ) => {
    const drag = shapeDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    shapeDragRef.current = null;
    const draft = shapeDraftRef.current;
    shapeDraftRef.current = null;
    onDrawingStateChange(false);
    if (!cancelled && drag.moved && draft && draft.id === shape.id) {
      const { x1, y1, x2, y2 } = drag.orig;
      const next = draft.geom;
      if (x1 !== next.x1 || y1 !== next.y1 || x2 !== next.x2 || y2 !== next.y2) {
        onUpdateShape(shape.id, next);
      }
    }
    setShapeDraft(null);
  };

  const shapeDragProps = (shape: ShapeAnnotation) => ({
    onPointerMove: (e: ReactPointerEvent<SVGElement>) => moveShapeDrag(e, shape),
    onPointerUp: (e: ReactPointerEvent<SVGElement>) => endShapeDrag(e, shape, false),
    onPointerCancel: (e: ReactPointerEvent<SVGElement>) => endShapeDrag(e, shape, true),
    onLostPointerCapture: (e: ReactPointerEvent<SVGElement>) => endShapeDrag(e, shape, true),
    onClick: (e: MouseEvent<SVGElement>) => e.stopPropagation(),
    onDoubleClick: (e: MouseEvent<SVGElement>) => e.stopPropagation(),
  });

  const handlePageDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (toolMode !== 'select' || shapes.length === 0) return;
    const pt = pagePdfPointFromClient(e.clientX, e.clientY);
    const hitId = findShapeAtPoint(shapes, pt, 8 / zoom);
    if (hitId) {
      window.getSelection()?.removeAllRanges();
      onSelectShape(hitId);
    }
  };

  const handlePageClick = (e: MouseEvent<HTMLDivElement>) => {
    if (toolMode === 'ink' || toolMode === 'shape' || toolMode === 'eraser') return;
    if (selectedShapeId) onSelectShape(null);
    if (selectedImageId) onSelectImage(null);
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
      return;
    }

    const slotEl = slotRef.current;
    if (!slotEl) return;

    const slotRect = slotEl.getBoundingClientRect();
    const localX = e.clientX - slotRect.left;
    const localY = e.clientY - slotRect.top;

    if (toolMode === 'note') {
      if (openNoteId) {
        onOpenNote(null);
        return;
      }
      const pdfPt = screenToPdf(
        Math.max(-marginPx + 8, Math.min(slotRect.width + marginPx - 28 * zoom, localX)),
        Math.max(8, Math.min(slotRect.height - 28 * zoom, localY)),
        heightPt,
        zoom
      );
      const id = crypto.randomUUID();
      onAddNote({
        id,
        type: 'note',
        pageIndex: pageNumber - 1,
        x: pdfPt.x,
        y: pdfPt.y,
        color: noteColor,
        ...noteFont,
        text: '',
        createdByApp: true,
      });
      onOpenNote(id);
      return;
    }

    if (openNoteId) {
      onOpenNote(null);
    }

    if (toolMode === 'text' || toolMode === 'markdown') {
      if (selectedTextId) {
        onSelectText(null);
        return;
      }
      const pdfPt = screenToPdf(
        Math.max(-marginPx + 4, Math.min(slotRect.width + marginPx - 60 * zoom, localX)),
        Math.max(0, Math.min(slotRect.height - 24 * zoom, localY)),
        heightPt,
        zoom
      );
      const inMargin = localX < 0 || localX > slotRect.width;
      const rightEdge = inMargin ? (pdfPt.x < 0 ? 0 : widthPt + marginPt) : widthPt;
      const defaultWidth = Math.min(inMargin ? 200 : 260, Math.max(60, rightEdge - pdfPt.x - 8));
      const id = crypto.randomUUID();
      onAddText({
        id,
        type: 'text',
        pageIndex: pageNumber - 1,
        x: pdfPt.x,
        y: pdfPt.y,
        width: defaultWidth,
        text: '',
        fontFamily: textStyle.fontFamily,
        fontSize: textStyle.fontSize,
        color: textStyle.color,
        bold: textStyle.bold,
        italic: textStyle.italic,
        underline: textStyle.underline,
        createdByApp: true,
      });
      if (toolMode !== 'markdown') onSelectText(id);
      return;
    }

    if (selectedTextId) {
      onSelectText(null);
    }

    if (highlights.length === 0) return;

    for (let i = highlights.length - 1; i >= 0; i--) {
      const h = highlights[i];
      for (const quad of h.quads) {
        const screenRect = pdfQuadToScreenRect(quad, heightPt, zoom);
        if (pointInScreenRect(localX, localY, screenRect)) {
          onSelectHighlight(h, {
            left: slotRect.left + screenRect.x,
            top: slotRect.top + screenRect.y,
            width: screenRect.width,
            height: screenRect.height,
          });
          return;
        }
      }
    }
  };

  const textLayerStyle = {
    '--scale-factor': String(zoom),
    '--active-highlight-color': `${highlightColor}88`,
  } as CSSProperties;

  return (
    <div
      ref={slotRef}
      data-page-number={pageNumber}
      className="pdf-page-slot"
      style={{ width: `${cssWidth}px`, height: `${cssHeight}px` }}
      onClick={handlePageClick}
      onDoubleClick={handlePageDoubleClick}
    >
      {gapAction && <input className="gap-note" aria-label={'Note below page '+pageNumber} placeholder="Write in the gap…" value={(annotations.find(a=>a.type==='text'&&a.gapNote) as TextAnnotation|undefined)?.text??''} onClick={e=>e.stopPropagation()} onMouseDown={e=>e.stopPropagation()} onChange={e=>gapAction(e.target.value)}/>}
      <div
        className={`pdf-margin-surface ${whiteMargins ? "white-wings" : ""} ${showMarginGuides ? 'guides-visible' : ''}`}
        style={{
          left: `${-marginPx}px`,
          width: `${totalCanvasWidth}px`,
          height: `${cssHeight}px`,
        }}
      >
        <div
          className="pdf-margin-wing left"
          style={{ width: `${marginPx}px` }}
        />
        <div
          className="pdf-margin-wing right"
          style={{ width: `${marginPx}px` }}
        />
      </div>

      <div className="pdf-page-sheet" style={paperBackground}>
        {sheetTint && <div className="sheet-tint" style={sheetTint}/>}
        {isVisible && !paperBackground && <canvas ref={canvasRef} className="pdf-page-canvas" />}

        {isVisible && (
          <svg
            className="pdf-highlight-layer"
            style={{ left: -marginPx }}
            width={totalCanvasWidth}
            height={cssHeight}
            viewBox={`${-marginPx} 0 ${totalCanvasWidth} ${cssHeight}`}
            aria-hidden="true"
          >
            {highlights.map((h) => {
              const isSelected = h.id === selectedHighlightId;
              return h.quads.map((quad, idx) => {
                const rect = pdfQuadToScreenRect(quad, heightPt, zoom);
                return (
                  <g key={`${h.id}-${idx}`}>
                  <rect
                    x={rect.x}
                    y={rect.y}
                    width={rect.width}
                    height={rect.height}
                    rx={2.5}
                    ry={2.5}
                    fill={h.color}
                    fillOpacity={0.92}
                    stroke={isSelected ? 'var(--handle-ink)' : undefined}
                    strokeWidth={isSelected ? 1.5 : 0}
                  />
                  {h.comment && idx === 0 && <path transform={`translate(${rect.x + rect.width - 10} ${rect.y - 3})`}
                    d="M0 0h11v8H6l-4 3V8H0z" fill="#333" stroke="#fff" strokeWidth="1" />}
                  </g>
                );
              });
            })}
          </svg>
        )}

        {isVisible && findQuery && (
          <div className="pdf-find-highlights" ref={findOverlayRef} aria-hidden="true" />
        )}

        {isVisible && toolMode === 'highlight' && (
          <AreaHighlighter
            marginPt={marginPt}
            pageIndex={pageNumber - 1}
            widthPt={widthPt}
            heightPt={heightPt}
            color={highlightColor}
            onCommit={onAreaHighlight}
            onDrawingStateChange={onDrawingStateChange}
          />
        )}

        {isVisible && !paperBackground && (
          <div
            ref={textLayerRef}
            className="textLayer"
            data-tool-mode={toolMode}
            style={textLayerStyle}
          />
        )}

        {(!isVisible || (!paperBackground && !hasRenderedOnce)) && (
          <div className="pdf-page-placeholder">Page {pageNumber}</div>
        )}
      </div>

      {isVisible && images.length > 0 && (
        <div
          className={`pdf-image-annot-layer ${
            toolMode === 'ink' || toolMode === 'shape' || toolMode === 'eraser'
              ? 'behind-ink'
              : ''
          }`}
        >
          {images.map((img) => (
            <ImageAnnotBox
              key={img.id}
              annot={img}
              pageWidthPt={widthPt}
              pageHeightPt={heightPt}
              marginPt={marginPt}
              zoom={zoom}
              isSelected={img.id === selectedImageId}
              interactive={toolMode === 'select'}
              onSelect={(id) => onSelectImage(id)}
              onDeselect={() => onSelectImage(null)}
              onUpdate={onUpdateImage}
              onDelete={onDeleteImage}
              onDrawingStateChange={onDrawingStateChange}
            />
          ))}
        </div>
      )}

      {isVisible && (
        <svg
          className="pdf-ink-layer"
          style={{ left: `${-marginPx}px`, width: `${totalCanvasWidth}px`, height: `${cssHeight}px` }}
          width={totalCanvasWidth}
          height={cssHeight}
          viewBox={`${-marginPx} 0 ${totalCanvasWidth} ${cssHeight}`}
          aria-hidden="true"
        >
          {renderShapes.map((shape) => {
            const p1 = pdfToScreen(shape.x1, shape.y1, heightPt, zoom);
            const p2 = pdfToScreen(shape.x2, shape.y2, heightPt, zoom);
            const minX = Math.min(p1.x, p2.x);
            const minY = Math.min(p1.y, p2.y);
            const w = Math.abs(p2.x - p1.x);
            const h = Math.abs(p2.y - p1.y);
            const sw = shape.strokeWidth > 0 ? Math.max(1, shape.strokeWidth * zoom) : 0;
            const hasFill = Boolean(shape.fillColor && shape.fillColor !== 'transparent');

            const line = isLine(shape.shapeKind);
            const wings = shape.shapeKind === 'arrow'
              ? arrowWings(shape, shape.strokeWidth).map(pt => pdfToScreen(pt.x,pt.y,heightPt,zoom))
              : [];
            const Element = line ? 'path' : shape.shapeKind === 'rect' ? 'rect' : 'ellipse';
            const geometry = line
              ? { d: `M${p1.x} ${p1.y}L${p2.x} ${p2.y}` + wings.map(p => `M${p.x} ${p.y}L${p2.x} ${p2.y}`).join('') }
              : shape.shapeKind === 'rect'
                ? { x: minX, y: minY, width: w, height: h }
                : {
                    cx: minX + w / 2, cy: minY + h / 2,
                    rx: Math.max(0.5, w / 2), ry: Math.max(0.5, h / 2),
                  };
            return (
              <g key={shape.id}>
                <Element
                  {...geometry}
                  stroke={line || sw > 0 ? shape.color : 'none'}
                  strokeWidth={sw}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeOpacity={line ? shape.opacity : undefined}
                  fill={hasFill && !line ? shape.fillColor : 'none'}
                  fillOpacity={hasFill ? 0.24 : 0}
                />
                {/* Keep the same generous stroke target before and after unlocking. */}
                {toolMode === 'select' && (
                  <Element
                    {...geometry}
                    className={shape.id === selectedShapeId ? 'shape-move-target' : 'shape-select-target'}
                    fill="transparent"
                    stroke="transparent"
                    strokeWidth={sw + 12}
                    strokeLinecap="round"
                    pointerEvents={hasFill && !line ? 'all' : 'stroke'}
                    {...shapeDragProps(shape)}
                    onPointerDown={(ev) => beginShapeDrag(ev, 'move', shape)}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      if (shape.id === selectedShapeId) return;
                      window.getSelection()?.removeAllRanges();
                      onSelectShape(shape.id);
                    }}
                  />
                )}
              </g>
            );
          })}

          {committedInkPaths.map(({ ink, paths }) =>
            paths.map((d, idx) =>
              d ? (
                <path
                  key={`${ink.id}-${idx}`}
                  d={d}
                  fill={ink.color}
                  fillOpacity={ink.opacity}
                />
              ) : null
            )
          )}
        </svg>
      )}

      {selectedShape && (() => {
        const shape = selectedShape;
        const p1 = pdfToScreen(shape.x1, shape.y1, heightPt, zoom);
        const p2 = pdfToScreen(shape.x2, shape.y2, heightPt, zoom);
        const b = getShapeBounds(shape);
        const tl = pdfToScreen(b.minX, b.maxY, heightPt, zoom);
        const br = pdfToScreen(b.maxX, b.minY, heightPt, zoom);
        const left = tl.x;
        const top = tl.y;
        const right = br.x;
        const bottom = br.y;
        const midX = (left + right) / 2;
        const midY = (top + bottom) / 2;
        const HANDLE = 9;
        const dragProps = shapeDragProps(shape);
        const boxHandles: Array<{ id: ShapeHandleId; x: number; y: number; cursor: string }> = [
          { id: 'nw', x: left, y: top, cursor: 'nwse-resize' },
          { id: 'n', x: midX, y: top, cursor: 'ns-resize' },
          { id: 'ne', x: right, y: top, cursor: 'nesw-resize' },
          { id: 'e', x: right, y: midY, cursor: 'ew-resize' },
          { id: 'se', x: right, y: bottom, cursor: 'nwse-resize' },
          { id: 's', x: midX, y: bottom, cursor: 'ns-resize' },
          { id: 'sw', x: left, y: bottom, cursor: 'nesw-resize' },
          { id: 'w', x: left, y: midY, cursor: 'ew-resize' },
        ];
        const lineHandles: Array<{ id: ShapeHandleId; x: number; y: number }> = [
          { id: 'p1', x: p1.x, y: p1.y },
          { id: 'p2', x: p2.x, y: p2.y },
        ];
        const handles = isLine(shape.shapeKind) ? lineHandles : boxHandles;
        return (
          <svg
            className="pdf-shape-edit-layer"
            style={{
              left: `${-marginPx}px`,
              width: `${totalCanvasWidth}px`,
              height: `${cssHeight}px`,
            }}
            width={totalCanvasWidth}
            height={cssHeight}
            viewBox={`${-marginPx} 0 ${totalCanvasWidth} ${cssHeight}`}
          >
            {isLine(shape.shapeKind) ? (
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="transparent"
                strokeWidth={16}
                strokeLinecap="round"
                style={{ cursor: 'move', pointerEvents: 'stroke' }}
                onPointerDown={(ev) => beginShapeDrag(ev, 'move', shape)}
                {...dragProps}
              />
            ) : (
              <>
                <rect
                  x={left}
                  y={top}
                  width={Math.max(1, right - left)}
                  height={Math.max(1, bottom - top)}
                  fill="transparent"
                  stroke="var(--handle-ink)"
                  strokeWidth={1.2}
                  strokeDasharray="5 3"
                  style={{ cursor: 'move', pointerEvents: 'all' }}
                  onPointerDown={(ev) => beginShapeDrag(ev, 'move', shape)}
                  {...dragProps}
                />
              </>
            )}
            {handles.map((hd) => (
              <rect
                key={hd.id}
                className="shape-handle"
                x={hd.x - HANDLE / 2}
                y={hd.y - HANDLE / 2}
                width={HANDLE}
                height={HANDLE}
                rx={2}
                style={{
                  cursor: 'cursor' in hd ? (hd as { cursor: string }).cursor : 'crosshair',
                  pointerEvents: 'all',
                }}
                onPointerDown={(ev) => beginShapeDrag(ev, hd.id, shape)}
                {...dragProps}
              />
            ))}
          </svg>
        );
      })()}

      {isVisible && (texts.length > 0 || notes.length > 0) && (
        <div
          className={`pdf-text-annot-layer ${
            toolMode === 'ink' || toolMode === 'shape' || toolMode === 'eraser'
              ? 'behind-ink'
              : ''
          }`}
        >
          {texts.map((t) => (
            <TextAnnotBox
              key={t.id}
              annot={t}
              pageHeightPt={heightPt}
              pageWidthPt={widthPt}
              marginPt={marginPt}
              zoom={zoom}
              theme={whiteMargins ? 'light' : theme}
              isSelected={t.id === selectedTextId}
              interactive={toolMode === 'select' || toolMode === 'text'}
              onSelect={(id) => onSelectText(id)}
              onDeselect={() => onSelectText(null)}
              onTextDefaults={onTextDefaults}
              onUpdate={onUpdateText}
              onDelete={onDeleteText}
              onDrawingStateChange={onDrawingStateChange}
            />
          ))}
          {notes.map((n) => (
            <StickyNotePin
              key={n.id}
              annot={n}
              pageWidthPt={widthPt}
              pageHeightPt={heightPt}
              marginPt={marginPt}
              zoom={zoom}
              isOpen={n.id === openNoteId}
              interactive={toolMode === 'select' || toolMode === 'note'}
              onOpen={(id) => onOpenNote(id)}
              onClose={() => onOpenNote(null)}
              onUpdate={onUpdateNote}
              onDelete={onDeleteNote}
              onDrawingStateChange={onDrawingStateChange}
            />
          ))}
        </div>
      )}

      {isInteractiveOverlay && (
        <canvas
          ref={liveCanvasRef}
          className={`pdf-live-ink-canvas mode-${toolMode}`}
          style={{
            left: `${-marginPx}px`,
            width: `${totalCanvasWidth}px`,
            height: `${cssHeight}px`,
            ...(penCursorStyle ? { cursor: penCursorStyle } : {}),
          }}
          onPointerDown={handleLivePointerDown}
          onPointerMove={handleLivePointerMove}
          onPointerUp={(e) => finishPointerGesture(e, false)}
          onPointerCancel={(e) => finishPointerGesture(e, true)}
          onLostPointerCapture={(e) => finishPointerGesture(e, true)}
          onPointerLeave={() => {
            if (toolMode === 'eraser' && !isErasingRef.current) {
              clearLiveCanvas();
            }
          }}
        />
      )}
    </div>
  );
});
