import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ActivePdfDocumentHandle } from '../core/fileAdapter';
import type { PageSizePt } from '../core/pdfLoader';
import type { PdfDocumentMetadata, PdfOutlineItem } from '../core/pdfMetadata';
import type { DocumentSettings } from '../core/preferences';
import type { Annotation, SaveStatus } from './annotations';

export interface HistorySnapshot {
  annotations: Annotation[];
  deletedKeys: string[];
}

export interface PdfTabState {
  tabId: string;
  docHandle: ActivePdfDocumentHandle;
  pdfDoc: PDFDocumentProxy;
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
