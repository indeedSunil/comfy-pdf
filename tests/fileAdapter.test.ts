import { describe, expect, it, vi } from 'vitest';
import { base64ToBytes, bytesToBase64, decodeFileUriList, savePdfInPlace } from '../src/core/fileAdapter';

describe('fileAdapter base64 helpers', () => {
  it('round-trips empty and small unaligned buffers cleanly', () => {
    expect(bytesToBase64(new Uint8Array(0))).toBe('');
    expect(base64ToBytes('')).toEqual(new Uint8Array(0));

    for (const len of [1, 2, 3, 4, 7, 15, 255]) {
      const sample = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        sample[i] = (i * 37 + 13) & 0xff;
      }
      const b64 = bytesToBase64(sample);
      const restored = base64ToBytes(b64);
      expect(restored).toEqual(sample);
    }
  });

  it('round-trips multi-chunk (>64 KB) binary buffers without stack overflow', () => {
    const size = 96 * 1024 + 5;
    const sample = new Uint8Array(size);
    for (let i = 0; i < size; i++) {
      sample[i] = (i * 19 + (i >> 8)) & 0xff;
    }

    const b64 = bytesToBase64(sample);
    const restored = base64ToBytes(b64);
    expect(restored.byteLength).toBe(size);
    expect(restored).toEqual(sample);
  });
});

describe('decodeFileUriList (Linux X11/Wayland file-manager drag-and-drop)', () => {
  it('decodes percent-encoded spaces, Unicode characters, and multiple file:// URIs while ignoring comments', () => {
    const uriList = [
      '# Linux XDND uri-list comment',
      'file:///home/linus/Study%20Notes/Chapter%201%20%E2%80%94%20Calculus.pdf',
      'file://localhost/home/linus/Books/Linear_Algebra.pdf',
      'https://example.com/ignored.pdf',
      '',
    ].join('\r\n');

    expect(decodeFileUriList(uriList)).toEqual([
      '/home/linus/Study Notes/Chapter 1 — Calculus.pdf',
      '/home/linus/Books/Linear_Algebra.pdf',
    ]);
  });
});

it('checks browser file conflicts before opening a writable stream', async () => {
  vi.stubGlobal('window', {});
  const createWritable = vi.fn();
  const fsHandle = {
    createWritable, getFile: async () => ({ lastModified: 12, size: 10 }),
  } as unknown as FileSystemFileHandle;
  try {
    for (const [mtimeMs, sizeBytes] of [[10, 10], [12, 11]]) {
      await expect(savePdfInPlace({
        fileName: 'test.pdf', filePath: null, bytes: new Uint8Array(),
        mtimeMs, sizeBytes, fsHandle, canSaveInPlace: true,
      }, new Uint8Array())).rejects.toThrow('ECONFLICT');
    }
    expect(createWritable).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
