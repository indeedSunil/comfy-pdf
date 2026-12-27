export const WEB_STORAGE_CONSENT_KEY = 'folio.webStorageConsent.v1';
const DB_NAME = 'folio-pdf-web-storage';
const DB_VERSION = 1;
const STORE_NAME = 'documents';

export type WebStorageConsent = 'unset' | 'granted' | 'denied';

export interface StoredWebPdfMeta {
  id: string;
  fileName: string;
  sizeBytes: number;
  updatedAt: number;
}

export interface StoredWebPdfRecord extends StoredWebPdfMeta {
  bytes: Uint8Array;
}

export interface PersistentStorageStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes?: number;
  quotaBytes?: number;
}

interface PermissionCapableFileHandle extends FileSystemFileHandle {
  queryPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

function resolveLocalStorage(storage?: Pick<Storage, 'getItem' | 'setItem'> | null): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getWebStorageConsent(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): WebStorageConsent {
  const store = resolveLocalStorage(storage);
  if (!store) return 'unset';
  try {
    const val = store.getItem(WEB_STORAGE_CONSENT_KEY);
    if (val === 'granted' || val === 'denied') return val;
  } catch {
    // Ignore storage access errors
  }
  return 'unset';
}

export function setWebStorageConsent(
  consent: WebStorageConsent,
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null
): void {
  const store = resolveLocalStorage(storage);
  if (!store) return;
  try {
    store.setItem(WEB_STORAGE_CONSENT_KEY, consent);
  } catch {
    // Ignore quota or privacy-mode storage errors
  }
}

export async function getPersistentStorageStatus(): Promise<PersistentStorageStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  let persisted = false;
  let usageBytes: number | undefined;
  let quotaBytes: number | undefined;
  try {
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage;
      quotaBytes = est.quota;
    }
  } catch {
    // Ignore restricted contexts
  }
  return {
    supported: typeof navigator.storage.persist === 'function',
    persisted,
    usageBytes,
    quotaBytes,
  };
}

export async function requestPersistentStoragePermission(): Promise<PersistentStorageStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  const supported = typeof navigator.storage.persist === 'function';
  let persisted = false;
  let usageBytes: number | undefined;
  let quotaBytes: number | undefined;

  try {
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && supported) {
      persisted = await navigator.storage.persist();
    }
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage;
      quotaBytes = est.quota;
    }
  } catch {
    // Browser denied or restricted StorageManager API
  }

  return { supported, persisted, usageBytes, quotaBytes };
}

export async function verifyFileHandleWritePermission(
  handle: FileSystemFileHandle,
  requestIfNeeded: boolean
): Promise<boolean> {
  const permHandle = handle as PermissionCapableFileHandle;
  try {
    if (typeof permHandle.queryPermission === 'function') {
      const state = await permHandle.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') return true;
      if (state === 'denied') return false;
    } else {
      return true;
    }
    if (!requestIfNeeded || typeof permHandle.requestPermission !== 'function') {
      return false;
    }
    const next = await permHandle.requestPermission({ mode: 'readwrite' });
    return next === 'granted';
  } catch {
    return false;
  }
}

function openWebStorageDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this browser context.'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open browser storage database.'));
  });
}

function withStore<T>(
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openWebStorageDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let req: IDBRequest<T>;
        try {
          req = fn(store);
        } catch (err) {
          db.close();
          reject(err);
          return;
        }
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB operation failed.'));
        tx.oncomplete = () => db.close();
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('IndexedDB transaction aborted.'));
        };
      })
  );
}

export async function saveWebPdfToStorage(
  id: string,
  fileName: string,
  bytes: Uint8Array
): Promise<StoredWebPdfMeta> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const record: StoredWebPdfRecord = {
    id,
    fileName,
    bytes: copy,
    sizeBytes: copy.byteLength,
    updatedAt: Date.now(),
  };
  await withStore('readwrite', (store) => store.put(record));
  return {
    id: record.id,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    updatedAt: record.updatedAt,
  };
}

export async function loadWebPdfFromStorage(id: string): Promise<StoredWebPdfRecord | null> {
  const record = await withStore<StoredWebPdfRecord | undefined>('readonly', (store) =>
    store.get(id)
  );
  if (!record || !record.bytes) return null;
  const bytes =
    record.bytes instanceof Uint8Array
      ? record.bytes
      : new Uint8Array(record.bytes as unknown as ArrayBuffer);
  return {
    id: record.id,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes ?? bytes.byteLength,
    updatedAt: record.updatedAt ?? Date.now(),
    bytes,
  };
}

export async function listWebPdfsInStorage(): Promise<StoredWebPdfMeta[]> {
  if (typeof indexedDB === 'undefined') return [];
  try {
    const records = await withStore<StoredWebPdfRecord[]>('readonly', (store) => store.getAll());
    return records
      .map((r) => ({
        id: r.id,
        fileName: r.fileName,
        sizeBytes: r.sizeBytes ?? r.bytes?.byteLength ?? 0,
        updatedAt: r.updatedAt ?? 0,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function deleteWebPdfFromStorage(id: string): Promise<void> {
  await withStore('readwrite', (store) => store.delete(id));
}

export async function clearAllWebPdfsInStorage(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  await withStore('readwrite', (store) => store.clear());
}
