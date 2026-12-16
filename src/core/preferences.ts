import {
  HIGHLIGHT_COLORS,
  INK_COLORS,
  NOTE_COLORS,
  type EraserMode,
  type ShapeKind,
  type ShapeStyleConfig,
  type TextFontFamily,
  type TextStyleConfig,
  type ToolbarPosition,
  type ToolMode,
} from '../types/annotations';
import type { SidebarTab } from '../components/PdfSidebar';

export const PREFERENCES_STORAGE_KEY = 'edgeflow.preferences.v1';
const LEGACY_TOOLBAR_POS_KEY = 'edgeflow.toolbarPosition';
const LEGACY_SIDE_MARGINS_KEY = 'edgeflow.sideMargins';

export interface UserPreferences {
  toolMode: ToolMode;
  highlightColor: string;
  inkColor: string;
  inkWidth: number;
  eraserMode: EraserMode;
  eraserSize: number;
  textStyle: TextStyleConfig;
  shapeStyle: ShapeStyleConfig;
  noteColor: string;
  autosaveEnabled: boolean;
  toolbarPosition: ToolbarPosition;
  sideMarginsExpanded: boolean;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
}

const VALID_TOOLS = new Set<ToolMode>([
  'select',
  'highlight',
  'ink',
  'text',
  'shape',
  'note',
  'eraser',
]);
const VALID_FONTS = new Set<TextFontFamily>(['sans', 'serif', 'mono']);
const VALID_SHAPES = new Set<ShapeKind>(['rect', 'circle', 'line']);

function isHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val);
}

export function getDefaultPreferences(): UserPreferences {
  return {
    toolMode: 'select',
    highlightColor: HIGHLIGHT_COLORS[0].hex,
    inkColor: INK_COLORS[1].hex,
    inkWidth: 2.5,
    eraserMode: 'stroke',
    eraserSize: 14,
    textStyle: {
      fontFamily: 'sans',
      fontSize: 14,
      color: '#1A1A1A',
      bold: false,
      italic: false,
      underline: false,
    },
    shapeStyle: {
      kind: 'rect',
      color: '#D92B2B',
      fillColor: 'transparent',
      strokeWidth: 2.5,
    },
    noteColor: NOTE_COLORS[0].hex,
    autosaveEnabled: true,
    toolbarPosition: 'top',
    sideMarginsExpanded: false,
    sidebarOpen: false,
    sidebarTab: 'chapters',
  };
}

export function loadPreferences(storage?: Pick<Storage, 'getItem'> | null): UserPreferences {
  const defaults = getDefaultPreferences();
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;

  if (!store) return defaults;

  // Check legacy keys first so existing user dock/margin choices carry forward seamlessly
  try {
    const legacyPos = store.getItem(LEGACY_TOOLBAR_POS_KEY);
    if (legacyPos === 'bottom' || legacyPos === 'top') {
      defaults.toolbarPosition = legacyPos;
    }
    const legacyMargins = store.getItem(LEGACY_SIDE_MARGINS_KEY);
    if (legacyMargins === 'true' || legacyMargins === 'false') {
      defaults.sideMarginsExpanded = legacyMargins === 'true';
    }
  } catch {
    return defaults;
  }

  let rawJson: string | null = null;
  try {
    rawJson = store.getItem(PREFERENCES_STORAGE_KEY);
  } catch {
    return defaults;
  }
  if (!rawJson) return defaults;

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const toolMode = VALID_TOOLS.has(parsed.toolMode as ToolMode)
      ? (parsed.toolMode as ToolMode)
      : defaults.toolMode;

    const highlightColor = isHexColor(parsed.highlightColor)
      ? parsed.highlightColor
      : defaults.highlightColor;

    const inkColor = isHexColor(parsed.inkColor) ? parsed.inkColor : defaults.inkColor;

    const inkWidth =
      typeof parsed.inkWidth === 'number' &&
      Number.isFinite(parsed.inkWidth) &&
      parsed.inkWidth >= 0.5 &&
      parsed.inkWidth <= 24
        ? parsed.inkWidth
        : defaults.inkWidth;

    const eraserMode: EraserMode =
      parsed.eraserMode === 'partial' || parsed.eraserMode === 'stroke'
        ? parsed.eraserMode
        : defaults.eraserMode;

    const eraserSize =
      typeof parsed.eraserSize === 'number' &&
      Number.isFinite(parsed.eraserSize) &&
      parsed.eraserSize >= 4 &&
      parsed.eraserSize <= 64
        ? parsed.eraserSize
        : defaults.eraserSize;

    const rawText =
      parsed.textStyle && typeof parsed.textStyle === 'object'
        ? (parsed.textStyle as Record<string, unknown>)
        : {};
    const textStyle: TextStyleConfig = {
      fontFamily: VALID_FONTS.has(rawText.fontFamily as TextFontFamily)
        ? (rawText.fontFamily as TextFontFamily)
        : defaults.textStyle.fontFamily,
      fontSize:
        typeof rawText.fontSize === 'number' &&
        Number.isFinite(rawText.fontSize) &&
        rawText.fontSize >= 8 &&
        rawText.fontSize <= 72
          ? rawText.fontSize
          : defaults.textStyle.fontSize,
      color: isHexColor(rawText.color) ? rawText.color : defaults.textStyle.color,
      bold: typeof rawText.bold === 'boolean' ? rawText.bold : defaults.textStyle.bold,
      italic: typeof rawText.italic === 'boolean' ? rawText.italic : defaults.textStyle.italic,
      underline:
        typeof rawText.underline === 'boolean' ? rawText.underline : defaults.textStyle.underline,
    };

    const rawShape =
      parsed.shapeStyle && typeof parsed.shapeStyle === 'object'
        ? (parsed.shapeStyle as Record<string, unknown>)
        : {};
    const shapeKind = VALID_SHAPES.has(rawShape.kind as ShapeKind)
      ? (rawShape.kind as ShapeKind)
      : defaults.shapeStyle.kind;
    const shapeColor = isHexColor(rawShape.color) ? rawShape.color : defaults.shapeStyle.color;
    const shapeFill =
      rawShape.fillColor === 'transparent' || isHexColor(rawShape.fillColor)
        ? (rawShape.fillColor as string)
        : defaults.shapeStyle.fillColor;
    const shapeStrokeWidth =
      typeof rawShape.strokeWidth === 'number' &&
      Number.isFinite(rawShape.strokeWidth) &&
      rawShape.strokeWidth >= 0 &&
      rawShape.strokeWidth <= 24
        ? rawShape.strokeWidth
        : defaults.shapeStyle.strokeWidth;
    const shapeStyle: ShapeStyleConfig = {
      kind: shapeKind,
      color: shapeColor,
      fillColor:
        shapeStrokeWidth === 0 && shapeKind !== 'line' && shapeFill === 'transparent'
          ? shapeColor
          : shapeFill,
      strokeWidth: shapeKind === 'line' && shapeStrokeWidth === 0 ? 2.5 : shapeStrokeWidth,
    };

    const noteColor = isHexColor(parsed.noteColor) ? parsed.noteColor : defaults.noteColor;
    const autosaveEnabled =
      typeof parsed.autosaveEnabled === 'boolean'
        ? parsed.autosaveEnabled
        : defaults.autosaveEnabled;
    const toolbarPosition: ToolbarPosition =
      parsed.toolbarPosition === 'bottom' || parsed.toolbarPosition === 'top'
        ? parsed.toolbarPosition
        : defaults.toolbarPosition;
    const sideMarginsExpanded =
      typeof parsed.sideMarginsExpanded === 'boolean'
        ? parsed.sideMarginsExpanded
        : defaults.sideMarginsExpanded;
    const sidebarOpen =
      typeof parsed.sidebarOpen === 'boolean' ? parsed.sidebarOpen : defaults.sidebarOpen;
    const sidebarTab: SidebarTab =
      parsed.sidebarTab === 'info' || parsed.sidebarTab === 'chapters'
        ? parsed.sidebarTab
        : defaults.sidebarTab;

    return {
      toolMode,
      highlightColor,
      inkColor,
      inkWidth,
      eraserMode,
      eraserSize,
      textStyle,
      shapeStyle,
      noteColor,
      autosaveEnabled,
      toolbarPosition,
      sideMarginsExpanded,
      sidebarOpen,
      sidebarTab,
    };
  } catch {
    return defaults;
  }
}

export function savePreferences(
  prefs: UserPreferences,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
        ? (() => {
            try {
              return window.localStorage;
            } catch {
              return null;
            }
          })()
        : null;

  if (!store) return;

  try {
    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore quota or disabled-storage errors
  }
}
