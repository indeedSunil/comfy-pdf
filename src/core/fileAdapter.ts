import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import type { SaveInPlaceResult } from '../types/electron';
import { base64ToBytes, bytesToBase64 } from './base64';

export { base64ToBytes, bytesToBase64 };

export interface ActivePdfDocumentHandle {
  fileName: string;
  filePath: string | null;
  mtimeMs?: number;
  sizeBytes?: number;
  fsHandle?: FileSystemFileHandle;
  bytes: Uint8Array;
  canSaveInPlace: boolean;
}

interface TauriPdfFileMeta {
  filePath: string;
  fileName: string;
  mtimeMs: number;
  size: number;
}

interface TauriSaveAsPayload {
  filePath: string;
  fileName: string;
  savedAt: number;
  mtimeMs: number;
  size: number;
}

interface FilePickerWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description?: string; accept: Record<string, string[]> }>;
  }) => Promise<FileSystemFileHandle>;
}

export type FileSelectedLoadingCallback = (info: {
  fileName: string;
  sizeBytes?: number;
}) => void;

export function isElectronRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.edgePdf);
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Parses `text/uri-list` payloads from Linux file managers (Dolphin, Nautilus, Thunar, Nemo)
 * into decoded local filesystem paths.
 */
export function decodeFileUriList(uriList: string): string[] {
  if (!uriList) return [];
  const paths: string[] = [];
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.toLowerCase().startsWith('file://')) {
      let rest = line.slice('file://'.length);
      if (rest.toLowerCase().startsWith('localhost/')) {
        rest = rest.slice('localhost'.length);
      }
      try {
        const decoded = decodeURIComponent(rest);
        // Handle Windows file:///C:/... if ever encountered
        if (/^\/[a-zA-Z]:\//.test(decoded)) {
          paths.push(decoded.slice(1));
        } else {
          paths.push(decoded);
        }
      } catch {
        paths.push(rest);
      }
    }
  }
  return paths;
}

async function readTauriHandleFromMeta(
  meta: TauriPdfFileMeta,
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle> {
  onSelected?.({ fileName: meta.fileName, sizeBytes: meta.size });
  const rawBuf = await invoke<ArrayBuffer>('read_binary_file', {
    filePath: meta.filePath,
  });
  return {
    fileName: meta.fileName,
    filePath: meta.filePath,
    mtimeMs: meta.mtimeMs,
    sizeBytes: meta.size,
    bytes: new Uint8Array(rawBuf),
    canSaveInPlace: true,
  };
}

export async function readBinaryFileByPath(filePath: string): Promise<Uint8Array> {
  if (window.edgePdf) {
    const opened = await window.edgePdf.readPath(filePath);
    return opened.bytes;
  }
  if (isTauriRuntime()) {
    const rawBuf = await invoke<ArrayBuffer>('read_binary_file', { filePath });
    return new Uint8Array(rawBuf);
  }
  throw new Error('Filesystem binary read is only available in desktop runtimes.');
}

export async function openPdfFile(
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle | null> {
  if (window.edgePdf) {
    const opened = await window.edgePdf.openDialog();
    if (!opened) return null;
    onSelected?.({ fileName: opened.fileName, sizeBytes: opened.size });
    return {
      fileName: opened.fileName,
      filePath: opened.filePath,
      mtimeMs: opened.mtimeMs,
      sizeBytes: opened.size,
      bytes: opened.bytes,
      canSaveInPlace: true,
    };
  }

  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta | null>('pick_pdf_dialog');
    if (!meta) return null;
    return readTauriHandleFromMeta(meta, onSelected);
  }

  const pickerWin = window as FilePickerWindow;
  if (pickerWin.showOpenFilePicker) {
    try {
      const [handle] = await pickerWin.showOpenFilePicker({
        multiple: false,
        types: [{ description: 'PDF Documents', accept: { 'application/pdf': ['.pdf'] } }],
      });
      if (!handle) return null;
      const file = await handle.getFile();
      onSelected?.({ fileName: file.name, sizeBytes: file.size });
      const bytes = new Uint8Array(await file.arrayBuffer());
      return {
        fileName: file.name,
        filePath: null,
        mtimeMs: file.lastModified,
        sizeBytes: file.size,
        fsHandle: handle,
        bytes,
        canSaveInPlace: true,
      };
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return null;
      throw err;
    }
  }

  // Fallback for browsers without File System Access API
  return new Promise<ActivePdfDocumentHandle | null>((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,application/pdf';
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        onSelected?.({ fileName: file.name, sizeBytes: file.size });
        const bytes = new Uint8Array(await file.arrayBuffer());
        resolve({
          fileName: file.name,
          filePath: null,
          mtimeMs: file.lastModified,
          sizeBytes: file.size,
          bytes,
          canSaveInPlace: false,
        });
      } catch (error) {
        reject(error);
      }
    };
    input.click();
  });
}

export async function openPdfByPath(
  filePath: string,
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle> {
  if (window.edgePdf) {
    const fileNameGuess = filePath.split(/[\\/]/).pop() || 'document.pdf';
    onSelected?.({ fileName: fileNameGuess });
    const opened = await window.edgePdf.readPath(filePath);
    return {
      fileName: opened.fileName,
      filePath: opened.filePath,
      mtimeMs: opened.mtimeMs,
      sizeBytes: opened.size,
      bytes: opened.bytes,
      canSaveInPlace: true,
    };
  }

  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta>('stat_pdf_path', { filePath });
    return readTauriHandleFromMeta(meta, onSelected);
  }

  throw new Error('Opening a PDF by filesystem path is only supported in desktop runtimes.');
}

export async function openInitialPdfIfPresent(
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle | null> {
  if (window.edgePdf) {
    const opened = await window.edgePdf.getInitialFile();
    if (!opened) return null;
    onSelected?.({ fileName: opened.fileName, sizeBytes: opened.size });
    return {
      fileName: opened.fileName,
      filePath: opened.filePath,
      mtimeMs: opened.mtimeMs,
      sizeBytes: opened.size,
      bytes: opened.bytes,
      canSaveInPlace: true,
    };
  }

  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta | null>('take_initial_pdf_stat');
    if (!meta) return null;
    return readTauriHandleFromMeta(meta, onSelected);
  }

  return null;
}

export async function openSamplePdf(
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle> {
  if (window.edgePdf) {
    onSelected?.({ fileName: 'welcome.pdf' });
    const opened = await window.edgePdf.readSample();
    return {
      fileName: opened.fileName,
      filePath: opened.filePath,
      mtimeMs: opened.mtimeMs,
      sizeBytes: opened.size,
      bytes: opened.bytes,
      canSaveInPlace: false,
    };
  }

  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta>('stat_sample_pdf');
    return { ...await readTauriHandleFromMeta(meta, onSelected), canSaveInPlace: false };
  }

  onSelected?.({ fileName: 'welcome.pdf' });
  const res = await fetch('./samples/welcome.pdf');
  if (!res.ok) {
    throw new Error('Could not load samples/welcome.pdf (run "npm run gen-sample" first).');
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  return {
    fileName: 'welcome.pdf',
    filePath: null,
    sizeBytes: bytes.byteLength,
    bytes,
    canSaveInPlace: false,
  };
}

export async function openPdfFromDrop(
  file: File,
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle> {
  if (window.edgePdf) {
    onSelected?.({ fileName: file.name, sizeBytes: file.size });
    const opened = await window.edgePdf.openDrop(file);
    if (opened) {
      return {
        fileName: opened.fileName, filePath: opened.filePath, mtimeMs: opened.mtimeMs,
        sizeBytes: opened.size, bytes: opened.bytes, canSaveInPlace: true,
      };
    }
  }

  onSelected?.({ fileName: file.name, sizeBytes: file.size });
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    fileName: file.name,
    filePath: null,
    mtimeMs: file.lastModified,
    sizeBytes: file.size,
    bytes,
    canSaveInPlace: false,
  };
}

export async function savePdfInPlace(
  doc: ActivePdfDocumentHandle,
  bytes: Uint8Array,
  force = false
): Promise<SaveInPlaceResult> {
  if (window.edgePdf && doc.filePath) {
    return window.edgePdf.saveInPlace({
      filePath: doc.filePath,
      bytes,
      expectedMtimeMs: doc.mtimeMs,
      force,
    });
  }

  if (isTauriRuntime() && doc.filePath) {
    const metaHeader = encodeURIComponent(
      JSON.stringify({
        filePath: doc.filePath,
        expectedMtimeMs: doc.mtimeMs,
        force,
      })
    );
    return invoke<SaveInPlaceResult>('save_pdf_in_place_raw', bytes, {
      headers: {
        'x-ef-meta': metaHeader,
      },
    });
  }

  if (doc.fsHandle) {
    if (!force && doc.mtimeMs !== undefined) {
      const current = await doc.fsHandle.getFile();
      if (current.lastModified !== doc.mtimeMs ||
          (doc.sizeBytes !== undefined && current.size !== doc.sizeBytes)) {
        throw new Error('The PDF was modified on disk (ECONFLICT).');
      }
    }
    const writable = await doc.fsHandle.createWritable();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    await writable.write(copy);
    await writable.close();
    const updated = await doc.fsHandle.getFile();
    return {
      filePath: doc.fileName,
      savedAt: Date.now(),
      mtimeMs: updated.lastModified,
      size: updated.size,
    };
  }

  throw new Error('No writable original file handle available. Use Save As.');
}

export async function savePdfAs(
  suggestedName: string,
  bytes: Uint8Array
): Promise<{
  fileName: string;
  filePath: string | null;
  mtimeMs?: number;
  sizeBytes?: number;
  fsHandle?: FileSystemFileHandle;
  canSaveInPlace: boolean;
} | null> {
  if (window.edgePdf) {
    const res = await window.edgePdf.saveAsDialog({
      defaultPath: suggestedName,
      bytes,
    });
    if (!res) return null;
    return {
      fileName: res.fileName,
      filePath: res.filePath,
      mtimeMs: res.mtimeMs,
      sizeBytes: res.size,
      canSaveInPlace: true,
    };
  }

  if (isTauriRuntime()) {
    const metaHeader = encodeURIComponent(
      JSON.stringify({
        defaultPath: suggestedName,
      })
    );
    const res = await invoke<TauriSaveAsPayload | null>('save_pdf_as_raw', bytes, {
      headers: {
        'x-ef-meta': metaHeader,
      },
    });
    if (!res) return null;
    return {
      fileName: res.fileName,
      filePath: res.filePath,
      mtimeMs: res.mtimeMs,
      sizeBytes: res.size,
      canSaveInPlace: true,
    };
  }

  const pickerWin = window as FilePickerWindow;
  if (pickerWin.showSaveFilePicker) {
    try {
      const handle = await pickerWin.showSaveFilePicker({
        suggestedName,
        types: [{ description: 'PDF Documents', accept: { 'application/pdf': ['.pdf'] } }],
      });
      const writable = await handle.createWritable();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await writable.write(copy);
      await writable.close();
      const file = await handle.getFile();
      return {
        fileName: file.name,
        filePath: null,
        mtimeMs: file.lastModified,
        sizeBytes: file.size,
        fsHandle: handle,
        canSaveInPlace: true,
      };
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return null;
      throw err;
    }
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  URL.revokeObjectURL(url);
  return {
    fileName: suggestedName,
    filePath: null,
    sizeBytes: bytes.byteLength,
    canSaveInPlace: false,
  };
}

export function setHostDirtyFlag(dirty: boolean): void {
  if (window.edgePdf) {
    window.edgePdf.setDirty(dirty);
    return;
  }
  if (isTauriRuntime()) {
    void invoke('set_dirty', { dirty }).catch(() => {});
  }
}

export function confirmHostWindowClose(): void {
  if (window.edgePdf) {
    window.edgePdf.confirmFlushComplete();
    return;
  }
  if (isTauriRuntime()) {
    void invoke('confirm_flush_complete').catch(() => {});
  }
}

export function subscribeHostCloseRequest(handler: () => void): () => void {
  if (window.edgePdf) {
    return window.edgePdf.onRequestFlushSave(handler);
  }

  if (isTauriRuntime()) {
    let active = true;
    let unlistenFn: UnlistenFn | null = null;
    void listen('pdf:request-flush-save', handler).then((unlisten) => {
      if (active) {
        unlistenFn = unlisten;
      } else {
        unlisten();
      }
    });

    return () => {
      active = false;
      unlistenFn?.();
    };
  }

  return () => {};
}

export interface HostFileDropHandlers {
  onDropPaths: (paths: string[], position?: { x: number; y: number }) => void;
  onHoverChange?: (hovering: boolean) => void;
}

export function subscribeHostFileDrops(
  handlersOrCallback: HostFileDropHandlers | ((paths: string[]) => void)
): () => void {
  if (!isTauriRuntime()) {
    return () => {};
  }

  const handlers: HostFileDropHandlers =
    typeof handlersOrCallback === 'function'
      ? { onDropPaths: (paths) => handlersOrCallback(paths) }
      : handlersOrCallback;

  let active = true;
  const unlisteners: UnlistenFn[] = [];
  let lastSig = '';
  let lastSigAt = 0;

  const deliverOnce = (paths: string[], position?: { x: number; y: number }) => {
    const clean = paths.filter((p) => typeof p === 'string' && p.length > 0);
    if (clean.length === 0) return;
    const sig = clean.slice().sort().join('\0');
    const now = Date.now();
    if (sig === lastSig && now - lastSigAt < 650) {
      return;
    }
    lastSig = sig;
    lastSigAt = now;
    handlers.onDropPaths(clean, position);
  };

  // Primary Tauri v2 Webview drag-drop listener (receives Enter/Over/Drop/Leave + cursor position)
  void getCurrentWebview()
    .onDragDropEvent((event) => {
      const payload = event.payload;
      if (payload.type === 'enter' || payload.type === 'over') {
        handlers.onHoverChange?.(true);
      } else if (payload.type === 'leave') {
        handlers.onHoverChange?.(false);
      } else if (payload.type === 'drop') {
        handlers.onHoverChange?.(false);
        deliverOnce(payload.paths, payload.position);
      }
    })
    .then((unlisten) => {
      if (active) unlisteners.push(unlisten);
      else unlisten();
    })
    .catch(() => {});

  // Secondary broadcast listener from Rust WindowEvent::DragDrop
  void listen<string[]>('pdf:files-dropped', (event) => {
    if (Array.isArray(event.payload) && event.payload.length > 0) {
      deliverOnce(event.payload);
    }
  })
    .then((unlisten) => {
      if (active) unlisteners.push(unlisten);
      else unlisten();
    })
    .catch(() => {});

  void listen<boolean>('pdf:drag-hover', (event) => {
    handlers.onHoverChange?.(Boolean(event.payload));
  })
    .then((unlisten) => {
      if (active) unlisteners.push(unlisten);
      else unlisten();
    })
    .catch(() => {});

  return () => {
    active = false;
    for (const fn of unlisteners) {
      fn();
    }
  };
}
