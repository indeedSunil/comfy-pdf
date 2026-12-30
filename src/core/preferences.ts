import {
  isLine,
  HIGHLIGHT_COLORS,
  INK_COLORS,
  NOTE_COLORS,
  type EraserMode,
  type ShapeKind,
  type ShapeStyleConfig,
  DEFAULT_NOTE_FONT,
  isFontFamily,
  isFontSize,
  type FontSettings,
  type TextStyleConfig,
  type ThemeMode,
  type ToolbarPosition,
  type ToolMode,
} from '../types/annotations';
import type { SidebarTab } from '../components/PdfSidebar';
import { MAX_ZOOM, MIN_ZOOM } from './coords';

export const PREFERENCES_STORAGE_KEY = 'edgeflow.preferences.v1';
export const DOCUMENT_SETTINGS_STORAGE_KEY = 'edgeflow.docSettings.v1';
export const MAX_DOCUMENT_SETTINGS_ENTRIES = 200;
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
  theme: ThemeMode;
  sideMarginsExpanded: boolean;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
}

export interface DocumentSettings {
  whiteMargins: boolean;
  zoom?: number;
  currentPage?: number;
  scrollLeft?: number;
  scrollTop?: number;
  sideMarginsExpanded: boolean;
  sidebarOpen: boolean;
  sidebarTab: SidebarTab;
  highlightColor: string;
  inkColor: string;
  inkWidth: number;
  eraserMode: EraserMode;
  eraserSize: number;
  textStyle: TextStyleConfig;
  shapeStyle: ShapeStyleConfig;
  noteColor: string;
  noteFont: FontSettings;
  updatedAt?: number;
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
const VALID_SHAPES = new Set<ShapeKind>(['rect', 'circle', 'line', 'arrow']);

function isHexColor(val: unknown): val is string {
  return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val);
}

export function getDefaultDocumentSettings(): DocumentSettings {
  return {
    sideMarginsExpanded: false,
    whiteMargins: false,
    sidebarOpen: false,
    sidebarTab: 'chapters',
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
    noteFont: { ...DEFAULT_NOTE_FONT },
  };
}

const STYLE_KEY = 'comfypdf.annotationDefaults.v1';
const styleKeys = [
  'inkColor',
  'inkWidth',
  'highlightColor',
  'eraserMode',
  'eraserSize',
  'textStyle',
  'shapeStyle',
  'noteFont',
  'noteColor',
] as const;

export type ToolDefaults = Pick<DocumentSettings, (typeof styleKeys)[number]>;

export function toolDefaults(settings: DocumentSettings): ToolDefaults {
  return Object.fromEntries(styleKeys.map((key) => [key, settings[key]])) as ToolDefaults;
}

export function loadToolDefaults(): ToolDefaults | null {
  try {
    const raw = window.localStorage.getItem(STYLE_KEY);
    if (raw) return toolDefaults(sanitizeDocumentFields(JSON.parse(raw), getDefaultDocumentSettings()));
  } catch {
    /* Disabled storage or malformed data. */
  }
  return null;
}

export function rememberToolDefaults(settings: DocumentSettings, previous: DocumentSettings) {
  if (!styleKeys.some((key) => settings[key] !== previous[key])) return null;
  const styles = toolDefaults(settings);
  try {
    window.localStorage.setItem(STYLE_KEY, JSON.stringify(styles));
  } catch {
    /* Keep session defaults. */
  }
  return styles;
}

export function getDocumentSettingsKey(filePath: string | null, fileName: string): string {
  return filePath ? `path:${filePath}` : `name:${fileName}`;
}

function sanitizeDocumentFields(
  parsed: Record<string, unknown>,
  defaults: DocumentSettings
): DocumentSettings {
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
    fontFamily: isFontFamily(rawText.fontFamily) ? rawText.fontFamily : defaults.textStyle.fontFamily,
    fontSize: isFontSize(rawText.fontSize) ? rawText.fontSize : defaults.textStyle.fontSize,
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
      shapeStrokeWidth === 0 && !isLine(shapeKind) && shapeFill === 'transparent'
        ? shapeColor
        : shapeFill,
    strokeWidth: isLine(shapeKind) && shapeStrokeWidth === 0 ? 2.5 : shapeStrokeWidth,
  };

  const rawNote = parsed.noteFont && typeof parsed.noteFont === 'object'
    ? parsed.noteFont as Record<string, unknown> : {};
  const noteFont = {
    fontFamily: isFontFamily(rawNote.fontFamily) ? rawNote.fontFamily : defaults.noteFont.fontFamily,
    fontSize: isFontSize(rawNote.fontSize) ? rawNote.fontSize : defaults.noteFont.fontSize,
  };
  const noteColor = isHexColor(parsed.noteColor) ? parsed.noteColor : defaults.noteColor;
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

  const result: DocumentSettings = {
    sideMarginsExpanded,
    whiteMargins: parsed.whiteMargins === true,
    sidebarOpen,
    sidebarTab,
    highlightColor,
    inkColor,
    inkWidth,
    eraserMode,
    eraserSize,
    textStyle,
    shapeStyle,
    noteColor,
    noteFont,
  };

  if (typeof parsed.zoom === 'number' && Number.isFinite(parsed.zoom)) {
    result.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, parsed.zoom));
  }
  if (typeof parsed.currentPage === 'number' && Number.isFinite(parsed.currentPage) && parsed.currentPage >= 1) {
    result.currentPage = Math.round(parsed.currentPage);
  }
  if (typeof parsed.scrollLeft === 'number' && Number.isFinite(parsed.scrollLeft) && parsed.scrollLeft >= 0) {
    result.scrollLeft = parsed.scrollLeft;
  }
  if (typeof parsed.scrollTop === 'number' && Number.isFinite(parsed.scrollTop) && parsed.scrollTop >= 0) {
    result.scrollTop = parsed.scrollTop;
  }
  if (typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)) {
    result.updatedAt = parsed.updatedAt;
  }

  return result;
}

export function getDefaultPreferences(): UserPreferences {
  const docDefaults = getDefaultDocumentSettings();
  return {
    toolMode: 'select',
    highlightColor: docDefaults.highlightColor,
    inkColor: docDefaults.inkColor,
    inkWidth: docDefaults.inkWidth,
    eraserMode: docDefaults.eraserMode,
    eraserSize: docDefaults.eraserSize,
    textStyle: docDefaults.textStyle,
    shapeStyle: docDefaults.shapeStyle,
    noteColor: docDefaults.noteColor,
    autosaveEnabled: false,
    toolbarPosition: 'top',
    theme: 'dark',
    sideMarginsExpanded: docDefaults.sideMarginsExpanded,
    sidebarOpen: docDefaults.sidebarOpen,
    sidebarTab: docDefaults.sidebarTab,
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

    const doc = sanitizeDocumentFields(parsed, {
      whiteMargins: false,
      highlightColor: defaults.highlightColor,
      inkColor: defaults.inkColor,
      inkWidth: defaults.inkWidth,
      eraserMode: defaults.eraserMode,
      eraserSize: defaults.eraserSize,
      textStyle: defaults.textStyle,
      shapeStyle: defaults.shapeStyle,
      noteColor: defaults.noteColor,
      noteFont: DEFAULT_NOTE_FONT,
      sideMarginsExpanded: defaults.sideMarginsExpanded,
      sidebarOpen: defaults.sidebarOpen,
      sidebarTab: defaults.sidebarTab,
    });

    // Older builds persisted autosaveEnabled: true even without a user choice.
    const autosaveEnabled = parsed.autosaveOptIn === true;
    const toolbarPosition: ToolbarPosition =
      parsed.toolbarPosition === 'bottom' || parsed.toolbarPosition === 'top'
        ? parsed.toolbarPosition
        : defaults.toolbarPosition;
    const theme: ThemeMode =
      parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : defaults.theme;

    return {
      toolMode,
      highlightColor: doc.highlightColor,
      inkColor: doc.inkColor,
      inkWidth: doc.inkWidth,
      eraserMode: doc.eraserMode,
      eraserSize: doc.eraserSize,
      textStyle: doc.textStyle,
      shapeStyle: doc.shapeStyle,
      noteColor: doc.noteColor,
      autosaveEnabled,
      toolbarPosition,
      theme,
      sideMarginsExpanded: doc.sideMarginsExpanded,
      sidebarOpen: doc.sidebarOpen,
      sidebarTab: doc.sidebarTab,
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
    const { autosaveEnabled, ...other } = prefs;
    store.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ ...other, autosaveOptIn: autosaveEnabled }));
  } catch {
    // Ignore quota or disabled-storage errors
  }
}

export function loadDocumentSettings(
  docKey: string,
  storage?: Pick<Storage, 'getItem'> | null
): DocumentSettings | null {
  if (!docKey) return null;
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

  if (!store) return null;

  let rawJson: string | null = null;
  try {
    rawJson = store.getItem(DOCUMENT_SETTINGS_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!rawJson) return null;

  try {
    const map = JSON.parse(rawJson) as Record<string, unknown>;
    if (!map || typeof map !== 'object' || Array.isArray(map)) return null;
    const entry = map[docKey];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    return sanitizeDocumentFields(entry as Record<string, unknown>, getDefaultDocumentSettings());
  } catch {
    return null;
  }
}

export function saveDocumentSettings(
  docKey: string,
  settings: DocumentSettings,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): void {
  if (!docKey) return;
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

  let map: Record<string, DocumentSettings> = {};
  try {
    const raw = store.getItem(DOCUMENT_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = parsed as Record<string, DocumentSettings>;
      }
    }
  } catch {
    map = {};
  }

  map[docKey] = {
    ...settings,
    updatedAt: typeof settings.updatedAt === 'number' && Number.isFinite(settings.updatedAt)
      ? settings.updatedAt
      : Date.now(),
  };

  const keys = Object.keys(map);
  if (keys.length > MAX_DOCUMENT_SETTINGS_ENTRIES) {
    keys.sort((a, b) => (map[a]?.updatedAt ?? 0) - (map[b]?.updatedAt ?? 0));
    const excess = keys.length - MAX_DOCUMENT_SETTINGS_ENTRIES;
    for (let i = 0; i < excess; i += 1) {
      delete map[keys[i]];
    }
  }

  try {
    store.setItem(DOCUMENT_SETTINGS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota or disabled-storage errors
  }
}

/**
 * Automatically adapts dark/light monochrome text placed on the outer workspace margin
 * gutters so black text reads cleanly on Dark Mode and white text reads cleanly on Light Mode,
 * without altering the underlying annotation color saved inside the PDF.
 */
export function resolveMarginTextColor(hexColor: string, theme: ThemeMode): string {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hexColor);
  if (!match) return hexColor;
  const num = Number.parseInt(match[1], 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (theme === 'dark' && luminance < 0.28) return '#F1F3F5';
  if (theme === 'light' && luminance > 0.78) return '#1A1A1A';
  return hexColor;
}
