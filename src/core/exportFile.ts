import { AnnotationMode } from 'pdfjs-dist';
import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime, savePdfAs } from './fileAdapter';
import { destroyPdfDocument, loadPdfDocument } from './pdfLoader';

export type ExportFormat = 'pdf' | 'png' | 'jpeg';
export async function exportFile(
  bytes: Uint8Array,
  name: string,
  format: ExportFormat,
  pageNumber: number,
  scale: number
) {
  const base = name.replace(/\.pdf$/i, '');
  if (format === 'pdf') return !!(await savePdfAs(base + '-export.pdf', bytes));
  const doc = await loadPdfDocument(bytes);
  const canvas = document.createElement('canvas');
  try {
    const page = await doc.getPage(pageNumber);
    const view = page.getViewport({ scale });
    if (view.width * view.height > 32_000_000 || Math.max(view.width, view.height) > 16000)
      throw Error('This image is too large. Choose a lower resolution.');
    canvas.width = Math.ceil(view.width);
    canvas.height = Math.ceil(view.height);
    const canvasContext = canvas.getContext('2d', { alpha: false });
    if (!canvasContext) throw Error('Canvas unavailable.');
    await page.render({
      canvasContext,
      viewport: view,
      annotationMode: AnnotationMode.ENABLE,
      background: 'white',
    }).promise;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(Error('Could not encode the image.'))),
        'image/' + format,
        0.94
      )
    );
    const fileName = base + '-page-' + pageNumber + '.' + (format === 'png' ? 'png' : 'jpg');
    if (isTauriRuntime())
      return invoke<boolean>('export_page_image', new Uint8Array(await blob.arrayBuffer()), {
        headers: { 'x-ef-meta': encodeURIComponent(JSON.stringify({ defaultPath: fileName })) },
      });
    const link = document.createElement('a');
    link.download = fileName;
    link.href = URL.createObjectURL(blob);
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    return true;
  } finally {
    canvas.width = canvas.height = 0;
    await destroyPdfDocument(doc);
  }
}
