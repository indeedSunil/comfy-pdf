import type { Annotation } from '../types/annotations';

/**
 * Returns true if any part of `annot` extends into the left/right gray side gutters
 * outside the physical PDF page width `[0, pageWidthPt]`.
 */
export function isMarginAnnotation(annot: Annotation, pageWidthPt: number): boolean {
  switch (annot.type) {
    case 'highlight':
      return annot.quads.some(q => q[0] < 0 || q[2] > pageWidthPt || q[4] < 0 || q[6] > pageWidthPt);
    case 'note':
      return annot.x < -1 || annot.x > pageWidthPt + 1;
    case 'text':
      return (
        annot.x < -1 ||
        annot.x >= pageWidthPt - 2 ||
        annot.x + annot.width / 2 < 0 ||
        annot.x + annot.width / 2 > pageWidthPt
      );
    case 'image':
      return annot.x < -1 || annot.x + annot.width > pageWidthPt + 1;
    case 'shape':
      return Math.min(annot.x1, annot.x2) < -1 || Math.max(annot.x1, annot.x2) > pageWidthPt + 1;
    case 'ink':
      return annot.strokes.some((stroke) =>
        stroke.some((pt) => pt.x < -1 || pt.x > pageWidthPt + 1)
      );
  }
}

const ASCII_EF_MARGIN = [47, 69, 70, 77, 97, 114, 103, 105, 110, 68, 97, 116, 97]; // "/EFMarginData"

const ANNOTATION_SCAN_TOKENS: number[][] = [
  ASCII_EF_MARGIN,
  [47, 79, 98, 106, 83, 116, 109], // "/ObjStm" (compressed object stream — must inspect via pdf-lib)
  [47, 72, 105, 103, 104, 108, 105, 103, 104, 116], // "/Highlight"
  [47, 73, 110, 107], // "/Ink"
  [47, 70, 114, 101, 101, 84, 101, 120, 116], // "/FreeText"
  [47, 83, 113, 117, 97, 114, 101], // "/Square"
  [47, 67, 105, 114, 99, 108, 101], // "/Circle"
  [47, 76, 105, 110, 101], // "/Line"
  [47, 83, 116, 97, 109, 112], // "/Stamp"
  [47, 65, 110, 110, 111, 116, 115], // "/Annots"
];

// All tokens start with '/'. Visit each slash once instead of rescanning
// the entire document for every subtype.
export function hasPotentialEditableAnnotations(bytes: Uint8Array): boolean {
  for (let i = bytes.indexOf(47); i !== -1; i = bytes.indexOf(47, i + 1)) {
    token: for (const needle of ANNOTATION_SCAN_TOKENS) {
      if (bytes[i + 1] !== needle[1]) continue;
      for (let j = 2; j < needle.length; j++) {
        if (bytes[i + j] !== needle[j]) continue token;
      }
      return true;
    }
  }
  return false;
}
