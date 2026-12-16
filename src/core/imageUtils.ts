import { bytesToBase64 } from './base64';
import type { PdfPoint } from './coords';

export interface PreparedImage {
  mimeType: 'image/png' | 'image/jpeg';
  dataBase64: string;
  naturalWidth: number;
  naturalHeight: number;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp)$/i;

export function isSupportedImageFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) {
    return file.type !== 'image/svg+xml';
  }
  return IMAGE_EXT_RE.test(file.name);
}

function loadImageDimensions(url: string): Promise<{ width: number; height: number; img: HTMLImageElement }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
        img,
      });
    };
    img.onerror = () => reject(new Error('Could not decode image file.'));
    img.src = url;
  });
}

/**
 * Normalizes a PNG/JPEG (lossless passthrough) or WebP/GIF/BMP image (converted to PNG via canvas)
 * into base64-encoded bytes plus natural dimensions.
 */
export async function prepareImageFile(file: Blob): Promise<PreparedImage> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const { width, height, img } = await loadImageDimensions(objectUrl);

    if (file.type === 'image/png' || file.type === 'image/jpeg') {
      const buf = new Uint8Array(await file.arrayBuffer());
      return {
        mimeType: file.type,
        dataBase64: bytesToBase64(buf),
        naturalWidth: width,
        naturalHeight: height,
      };
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize canvas for image conversion.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL('image/png');
    const comma = dataUrl.indexOf(',');
    if (comma < 0) {
      throw new Error('Failed to encode image as PNG.');
    }
    return {
      mimeType: 'image/png',
      dataBase64: dataUrl.slice(comma + 1),
      naturalWidth: width,
      naturalHeight: height,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Computes default placement `{ x, y, width, height }` in PDF 72-DPI coordinates (`x` left, `y` top),
 * scaling proportionally into `min(260, pageSize * 0.45)` and centering on `dropCenterPdf` or the page.
 */
export function computeDefaultImagePlacement(
  naturalWidth: number,
  naturalHeight: number,
  pageWidthPt: number,
  pageHeightPt: number,
  dropCenterPdf?: PdfPoint,
  horizontalMarginPt = 0
): { x: number; y: number; width: number; height: number } {
  const nw = Math.max(1, naturalWidth);
  const nh = Math.max(1, naturalHeight);
  const maxW = Math.max(48, Math.min(260, pageWidthPt * 0.45));
  const maxH = Math.max(48, Math.min(260, pageHeightPt * 0.45));

  const scale = Math.min(maxW / nw, maxH / nh, 1);
  let width = nw * scale;
  let height = nh * scale;

  // Ensure tiny icons/stamps start at a legible minimum of 40 pt unless constrained by page bounds
  const minSide = Math.min(width, height);
  if (minSide < 40) {
    const boost = Math.min(40 / Math.max(1, minSide), maxW / width, maxH / height);
    width *= boost;
    height *= boost;
  }

  const targetCx = dropCenterPdf ? dropCenterPdf.x : pageWidthPt / 2;
  const targetCy = dropCenterPdf ? dropCenterPdf.y : pageHeightPt / 2;

  const marginPad = dropCenterPdf ? horizontalMarginPt : 0;
  const minX = -marginPad + 4;
  const maxX = Math.max(minX, pageWidthPt + marginPad - width - 4);
  const x = Math.max(minX, Math.min(maxX, targetCx - width / 2));
  const y = Math.max(height + 4, Math.min(pageHeightPt - 4, targetCy + height / 2));

  return { x, y, width, height };
}
