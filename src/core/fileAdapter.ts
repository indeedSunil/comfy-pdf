import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { base64ToBytes, bytesToBase64 } from './base64';
import {
  saveWebPdfToStorage,
  verifyFileHandleWritePermission,
} from './webStorage';

export { base64ToBytes, bytesToBase64 };

export function openBugReport(target: 'email' | 'github' | 'project' | 'review' | 'releases'): Promise<void> {
  return invoke<void>('open_bug_report', { target });
}

export interface SaveInPlaceResult {
  filePath: string;
  savedAt: number;
  mtimeMs: number;
  size: number;
}

export interface ActivePdfDocumentHandle {
  fileName: string;
  filePath: string | null;
  mtimeMs?: number;
  sizeBytes?: number;
  fsHandle?: FileSystemFileHandle;
  storageId?: string;
  storageBackend?: 'disk' | 'fs-handle' | 'browser-idb';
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
    storageBackend: 'disk',
    bytes: new Uint8Array(rawBuf),
    canSaveInPlace: true,
  };
}

export async function readBinaryFileByPath(filePath: string): Promise<Uint8Array> {
  if (isTauriRuntime()) {
    const rawBuf = await invoke<ArrayBuffer>('read_binary_file', { filePath });
    return new Uint8Array(rawBuf);
  }
  throw new Error('Filesystem binary read is only available in the desktop app.');
}

export async function openPdfFile(
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle | null> {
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
        storageBackend: 'fs-handle',
        bytes,
        canSaveInPlace: true,
      };
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return null;
      throw err;
    }
  }

  // Fallback for browsers without File System Access API (e.g., Firefox, Safari)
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
  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta>('stat_pdf_path', { filePath });
    return readTauriHandleFromMeta(meta, onSelected);
  }

  throw new Error('Opening a PDF by filesystem path is only supported in the desktop app.');
}

function fileNameFromUrl(url: URL): string {
  const seg = url.pathname.split('/').pop() || 'document.pdf';
  try {
    const decoded = decodeURIComponent(seg);
    return decoded.toLowerCase().endsWith('.pdf') ? decoded : `${decoded}.pdf`;
  } catch {
    return seg.toLowerCase().endsWith('.pdf') ? seg : `${seg}.pdf`;
  }
}

export async function openInitialPdfIfPresent(
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle | null> {
  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta | null>('take_initial_pdf_stat');
    if (!meta) return null;
    return readTauriHandleFromMeta(meta, onSelected);
  }

  // Support `?src=https://...` for the browser extension's "Open in ComfyPDF" context menu
  if (typeof window !== 'undefined') {
    const srcParam = new URLSearchParams(window.location.search).get('src');
    if (srcParam) {
      let target: URL;
      try {
        target = new URL(srcParam);
      } catch {
        throw new Error('Invalid PDF URL passed to ComfyPDF.');
      }
      if (target.protocol !== 'http:' && target.protocol !== 'https:') {
        throw new Error('Only http:// and https:// PDF URLs can be opened via link.');
      }
      const fileName = fileNameFromUrl(target);
      onSelected?.({ fileName });
      const res = await fetch(target.href);
      if (!res.ok) {
        throw new Error(`Could not fetch PDF (${res.status} ${res.statusText}).`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      return {
        fileName,
        filePath: null,
        sizeBytes: bytes.byteLength,
        bytes,
        canSaveInPlace: false,
      };
    }
  }

  return null;
}

export async function openSamplePdf(
  onSelected?: FileSelectedLoadingCallback
): Promise<ActivePdfDocumentHandle> {
  if (isTauriRuntime()) {
    const meta = await invoke<TauriPdfFileMeta>('stat_sample_pdf');
    return { ...(await readTauriHandleFromMeta(meta, onSelected)), canSaveInPlace: false };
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
    const allowed = await verifyFileHandleWritePermission(doc.fsHandle, true);
    if (!allowed) {
      throw new Error('Write permission was denied for the local file. Use Save As instead.');
    }
    if (!force && doc.mtimeMs !== undefined) {
      const current = await doc.fsHandle.getFile();
      if (
        current.lastModified !== doc.mtimeMs ||
        (doc.sizeBytes !== undefined && current.size !== doc.sizeBytes)
      ) {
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

  if (doc.storageBackend === 'browser-idb' && doc.storageId) {
    const meta = await saveWebPdfToStorage(doc.storageId, doc.fileName, bytes);
    return {
      filePath: doc.fileName,
      savedAt: meta.updatedAt,
      mtimeMs: meta.updatedAt,
      size: meta.sizeBytes,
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
  storageBackend?: 'disk' | 'fs-handle' | 'browser-idb';
  canSaveInPlace: boolean;
} | null> {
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
      storageBackend: 'disk',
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
        storageBackend: 'fs-handle',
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
  if (isTauriRuntime()) {
    void invoke('set_dirty', { dirty }).catch(() => {});
  }
}

export function confirmHostWindowClose(): void {
  if (isTauriRuntime()) {
    void invoke('confirm_flush_complete').catch(() => {});
  }
}

export function subscribeHostCloseRequest(handler: () => void): () => void {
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
