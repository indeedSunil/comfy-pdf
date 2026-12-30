import type { PdfPoint } from '../core/coords';

export type { PdfPoint };

export type ToolMode =
  | 'select'
  | 'highlight'
  | 'ink'
  | 'text'
  | 'markdown'
  | 'shape'
  | 'note'
  | 'eraser';

export type EraserMode = 'stroke' | 'partial';

export const FONT_LABELS = {
  sans: 'Sans',
  serif: 'Serif',
  mono: 'Mono',
  'dm-sans': 'DM Sans',
  lora: 'Lora',
  'playfair-display': 'Playfair Display',
  'ibm-plex-mono': 'IBM Plex Mono',
  caveat: 'Caveat',
};

export type TextFontFamily = keyof typeof FONT_LABELS;
export type FontSettings = { fontFamily: TextFontFamily; fontSize: number };
export const DEFAULT_NOTE_FONT: FontSettings = { fontFamily: 'sans', fontSize: 13 };
export const MIN_FONT_SIZE = 6;
export const MAX_FONT_SIZE = 144;

export function isFontFamily(value: unknown): value is TextFontFamily {
  return typeof value === 'string' && Object.hasOwn(FONT_LABELS, value);
}

export function isFontSize(value: unknown): value is number {
  return typeof value === 'number' && value >= MIN_FONT_SIZE && value <= MAX_FONT_SIZE;
}

export type ShapeKind = 'rect' | 'circle' | 'line' | 'arrow';

export function isLine(kind: ShapeKind) {
  return kind === 'line' || kind === 'arrow';
}

export type ToolbarPosition = 'top' | 'bottom';

export type ThemeMode = 'dark' | 'light';

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

/** Usable annotation gutter width (PDF 72-DPI points) on both left and right gray margins. */
export const SIDE_MARGIN_PT = 260;

export const ERASER_SIZES: number[] = [8, 14, 22, 32];

export const TEXT_FONT_SIZES: number[] = [8, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 36, 48, 60, 72];

export const TEXT_FONT_STACKS: Record<TextFontFamily, string> = {
  sans: "'Segoe UI Variable', 'Segoe UI', Inter, 'Helvetica Neue', Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', Times, serif",
  mono: "'JetBrains Mono', 'Cascadia Mono', 'Courier New', monospace",
  'dm-sans': "'DM Sans', sans-serif",
  lora: "'Lora', serif",
  'playfair-display': "'Playfair Display', serif",
  'ibm-plex-mono': "'IBM Plex Mono', monospace",
  caveat: "'Caveat', cursive",
};

export interface TextStyleConfig extends FontSettings {
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export interface ShapeStyleConfig {
  kind: ShapeKind;
  color: string;
  fillColor: string;
  strokeWidth: number;
}

export type PdfRect = [number, number, number, number];

/**
 * ISO 32000 QuadPoints 8-tuple in PDF user-space (72 DPI, bottom-left origin):
 * [TLx, TLy, TRx, TRy, BLx, BLy, BRx, BRy]
 */
export type PdfQuad = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export interface HighlightAnnotation {
  id: string;
  type: 'highlight';
  pageIndex: number;
  quads: PdfQuad[];
  color: string;
  opacity: number;
  text?: string;
  comment?: string;
  createdByApp: boolean;
  pdfName?: string;
  sourceKey?: string;
}

export interface InkAnnotation {
  id: string;
  type: 'ink';
  pageIndex: number;
  strokes: PdfPoint[][];
  color: string;
  opacity: number;
  strokeWidth: number;
  createdByApp: boolean;
  pdfName?: string;
  sourceKey?: string;
}

/** Consecutive styles ending at exclusive UTF-16 offsets in TextAnnotation.text. */
export interface TextRun {
  end: number;
  style: TextStyleConfig;
}

export interface TextAnnotation extends TextStyleConfig {
  gapNote?: boolean;
  id: string;
  type: 'text';
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  text: string;
  /** Omitted when the entire text uses the annotation's default style. */
  runs?: TextRun[];
  markdown?: string;
  createdByApp: boolean;
  pdfName?: string;
  sourceKey?: string;
}

export interface ShapeAnnotation {
  id: string;
  type: 'shape';
  shapeKind: ShapeKind;
  pageIndex: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  fillColor?: string;
  strokeWidth: number;
  opacity: number;
  createdByApp: boolean;
  pdfName?: string;
  sourceKey?: string;
}

export interface NoteAnnotation extends Partial<FontSettings> {
  id: string;
  type: 'note';
  pageIndex: number;
  x: number;
  y: number;
  color: string;
  text: string;
  createdByApp: boolean;
  pdfName?: string;
  sourceKey?: string;
}

export interface ImageAnnotation {
  id: string;
  type: 'image';
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
  mimeType: 'image/png' | 'image/jpeg';
  dataBase64: string;
  aspectRatio: number;
  opacity: number;
  createdByApp: boolean;
  pdfName?: string;
  sourceKey?: string;
}

export type Annotation =
  | HighlightAnnotation
  | InkAnnotation
  | TextAnnotation
  | ShapeAnnotation
  | NoteAnnotation
  | ImageAnnotation;

export interface ColorSwatch {
  name: string;
  hex: string;
}

export const HIGHLIGHT_COLORS: ColorSwatch[] = [
  { name: 'Yellow', hex: '#FFE666' },
  { name: 'Green', hex: '#A6F4A0' },
  { name: 'Cyan', hex: '#8CE8FF' },
  { name: 'Pink', hex: '#FFB3D9' },
  { name: 'Orange', hex: '#FFCC80' },
];

export const INK_COLORS: ColorSwatch[] = [
  { name: 'Black', hex: '#1A1A1A' },
  { name: 'Blue', hex: '#0078D4' },
  { name: 'Red', hex: '#D92B2B' },
  { name: 'Green', hex: '#16803C' },
  { name: 'Purple', hex: '#7C3AED' },
  { name: 'Amber', hex: '#D97706' },
  { name: 'White', hex: '#F8FAFC' },
];

export const NOTE_COLORS: ColorSwatch[] = [
  { name: 'Yellow', hex: '#FFF176' },
  { name: 'Blue', hex: '#90CAF9' },
  { name: 'Green', hex: '#A5D6A7' },
  { name: 'Pink', hex: '#F48FB1' },
  { name: 'Orange', hex: '#FFCC80' },
];

export const INK_WIDTHS: number[] = [1.5, 2.5, 4, 6.5, 10];
