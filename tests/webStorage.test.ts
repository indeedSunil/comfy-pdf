import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getWebStorageConsent,
  requestPersistentStoragePermission,
  setWebStorageConsent,
  verifyFileHandleWritePermission,
  WEB_STORAGE_CONSENT_KEY,
} from '../src/core/webStorage';

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('web persistent storage consent & permissions', () => {
  it('defaults to unset and round-trips granted/denied consent', () => {
    const store = new MemoryStorage();
    expect(getWebStorageConsent(store)).toBe('unset');

    setWebStorageConsent('granted', store);
    expect(getWebStorageConsent(store)).toBe('granted');

    setWebStorageConsent('denied', store);
    expect(getWebStorageConsent(store)).toBe('denied');

    store.setItem(WEB_STORAGE_CONSENT_KEY, 'invalid-value');
    expect(getWebStorageConsent(store)).toBe('unset');
  });

  it('requests browser persistent storage permission and handles unsupported environments', async () => {
    vi.stubGlobal('navigator', {});
    expect(await requestPersistentStoragePermission()).toEqual({
      supported: false,
      persisted: false,
    });

    const persist = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('navigator', {
      storage: {
        persisted: vi.fn().mockResolvedValue(false),
        persist,
        estimate: vi.fn().mockResolvedValue({ usage: 1024, quota: 1024 * 1024 }),
      },
    });
    const res = await requestPersistentStoragePermission();
    expect(persist).toHaveBeenCalledOnce();
    expect(res).toEqual({
      supported: true,
      persisted: true,
      usageBytes: 1024,
      quotaBytes: 1024 * 1024,
    });

    const persistDenied = vi.fn().mockResolvedValue(false);
    vi.stubGlobal('navigator', {
      storage: {
        persisted: vi.fn().mockResolvedValue(false),
        persist: persistDenied,
      },
    });
    expect(await requestPersistentStoragePermission()).toEqual({
      supported: true,
      persisted: false,
      usageBytes: undefined,
      quotaBytes: undefined,
    });
  });

  it('checks and requests FileSystemFileHandle readwrite permission safely', async () => {
    const grantedHandle = {
      queryPermission: vi.fn().mockResolvedValue('granted'),
      requestPermission: vi.fn(),
    } as unknown as FileSystemFileHandle;
    expect(await verifyFileHandleWritePermission(grantedHandle, true)).toBe(true);

    const promptGranted = {
      queryPermission: vi.fn().mockResolvedValue('prompt'),
      requestPermission: vi.fn().mockResolvedValue('granted'),
    } as unknown as FileSystemFileHandle;
    expect(await verifyFileHandleWritePermission(promptGranted, true)).toBe(true);
    expect(await verifyFileHandleWritePermission(promptGranted, false)).toBe(false);

    const deniedHandle = {
      queryPermission: vi.fn().mockResolvedValue('denied'),
      requestPermission: vi.fn(),
    } as unknown as FileSystemFileHandle;
    expect(await verifyFileHandleWritePermission(deniedHandle, true)).toBe(false);
  });
});
