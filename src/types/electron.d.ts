export interface OpenedPdfFile {
  filePath: string;
  fileName: string;
  bytes: Uint8Array;
  mtimeMs: number;
  size: number;
}

export interface SaveInPlaceRequest {
  filePath: string;
  bytes: Uint8Array;
  expectedMtimeMs?: number;
  force?: boolean;
}

export interface SaveInPlaceResult {
  filePath: string;
  savedAt: number;
  mtimeMs: number;
  size: number;
}

export interface SaveAsResult extends SaveInPlaceResult {
  fileName: string;
}

export interface EdgePdfBridge {
  openDialog: () => Promise<OpenedPdfFile | null>;
  readPath: (filePath: string) => Promise<OpenedPdfFile>;
  readSample: () => Promise<OpenedPdfFile>;
  saveInPlace: (req: SaveInPlaceRequest) => Promise<SaveInPlaceResult>;
  saveAsDialog: (req: { defaultPath?: string; bytes: Uint8Array }) => Promise<SaveAsResult | null>;
  getInitialFile: () => Promise<OpenedPdfFile | null>;
  setDirty: (dirty: boolean) => void;
  openDrop: (file: File) => Promise<OpenedPdfFile | null>;
  onRequestFlushSave: (callback: () => void) => () => void;
  confirmFlushComplete: () => void;
}

declare global {
  interface Window {
    edgePdf?: EdgePdfBridge;
  }
}

export {};
