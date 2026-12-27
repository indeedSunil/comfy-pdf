import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  terminate: vi.fn(), destroy: vi.fn(), load: vi.fn(),
}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?worker', () => ({
  default: class { terminate = mocks.terminate; },
}));
vi.mock('pdfjs-dist', () => ({
  PDFWorker: { fromPort: () => ({ destroy: mocks.destroy }) },
  getDocument: mocks.load,
}));
import { destroyPdfDocument, loadPdfDocument } from '../src/core/pdfLoader';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('terminates the caller-owned port on close and preserves the source bytes', async () => {
  vi.stubGlobal('Worker', class {});
  const bytes = new Uint8Array([1, 2]);
  mocks.load.mockImplementationOnce(({ data }) => {
    structuredClone(data, { transfer: [data.buffer] });
    return { promise: Promise.resolve({ destroy: vi.fn() }) };
  });
  const doc = await loadPdfDocument(bytes);
  expect([...bytes]).toEqual([1, 2]);
  await destroyPdfDocument(doc);
  expect(mocks.destroy).toHaveBeenCalledOnce();
  expect(mocks.terminate).toHaveBeenCalledOnce();
});

it('terminates the worker if loading fails', async () => {
  vi.stubGlobal('Worker', class {});
  mocks.load.mockImplementationOnce(() => ({ promise: Promise.reject(new Error('bad PDF')) }));
  await expect(loadPdfDocument(new Uint8Array())).rejects.toThrow('bad PDF');
  expect(mocks.terminate).toHaveBeenCalledOnce();
});
