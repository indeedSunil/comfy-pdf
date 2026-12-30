import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ActivePdfDocumentHandle } from '../core/fileAdapter';
import type { PageSizePt } from '../core/pdfLoader';
import type { PdfDocumentMetadata, PdfOutlineItem } from '../core/pdfMetadata';
import type { DocumentSettings } from '../core/preferences';
import type { Annotation, SaveStatus } from './annotations';

export interface HistorySnapshot {
  pageSizes: PageSizePt[];
  board?: import('../core/paper').Paper;
  annotations: Annotation[];
  deletedKeys: string[];
}

export interface PdfTabState {
  protectedPdf: boolean;
  tabId: string;
  covers: import('../core/spoilerCovers').SpoilerCoverItem[];
  docHandle: ActivePdfDocumentHandle;
  pdfDoc: PDFDocumentProxy;
  board?: import('../core/paper').Paper;
  camera?: { x: number; y: number };
  pageSizes: PageSizePt[];
  annotations: Annotation[];
  deletedKeys: string[];
  undoStack: HistorySnapshot[];
  redoStack: HistorySnapshot[];
  zoom: number;
  preFitZoom: number | null;
  currentPage: number;
  scrollLeft: number;
  scrollTop: number;
  settings: DocumentSettings;
  saveStatus: SaveStatus;
  editVersion: number;
  errorMessage: string | null;
  conflictError: boolean;
  outline: PdfOutlineItem[];
  outlineLoaded: boolean;
  metadata: PdfDocumentMetadata | null;
}
