#!/usr/bin/env node
/**
 * Legal clean-room PDF annotation inspector.
 * Inspects ISO 32000 /Annots dictionaries on any PDF (e.g., saved by Microsoft Edge or EdgeFlow)
 * so we can verify 100% standard-compliant interoperability.
 *
 * Usage:
 *   node scripts/inspect-pdf-annots.mjs <path-to-pdf> [--json]
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib';

function readTextValue(val) {
  if (!val) return undefined;
  if (val instanceof PDFString || val instanceof PDFHexString) {
    return val.decodeText();
  }
  if (val instanceof PDFName) {
    return val.decodeText();
  }
  return String(val);
}

function readNumberArray(context, val) {
  if (!val) return undefined;
  const resolved = val instanceof PDFRef ? context.lookup(val) : val;
  if (!(resolved instanceof PDFArray)) return undefined;
  const out = [];
  for (let i = 0; i < resolved.size(); i++) {
    const item = context.lookup(resolved.get(i));
    if (item instanceof PDFNumber) {
      out.push(Number(item.asNumber().toFixed(2)));
    }
  }
  return out;
}

function readNestedNumberArrays(context, val) {
  if (!val) return undefined;
  const resolved = val instanceof PDFRef ? context.lookup(val) : val;
  if (!(resolved instanceof PDFArray)) return undefined;
  const strokes = [];
  for (let i = 0; i < resolved.size(); i++) {
    const arr = readNumberArray(context, resolved.get(i));
    if (arr) strokes.push(arr);
  }
  return strokes;
}

async function inspectPdf(filePath, asJson) {
  const absPath = path.resolve(filePath);
  const bytes = await fs.readFile(absPath);
  const pdfDoc = await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false,
  });

  const pages = pdfDoc.getPages();
  const report = {
    file: absPath,
    sizeBytes: bytes.byteLength,
    pageCount: pages.length,
    title: pdfDoc.getTitle() ?? null,
    producer: pdfDoc.getProducer() ?? null,
    creator: pdfDoc.getCreator() ?? null,
    pages: [],
  };

  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const { width, height } = page.getSize();
    const annotsRaw = page.node.get(PDFName.of('Annots'));
    const annotsArr = annotsRaw ? pdfDoc.context.lookup(annotsRaw) : undefined;

    const annotations = [];
    if (annotsArr instanceof PDFArray) {
      for (let i = 0; i < annotsArr.size(); i++) {
        const entry = pdfDoc.context.lookup(annotsArr.get(i));
        if (!(entry instanceof PDFDict)) continue;

        const subtype = readTextValue(entry.get(PDFName.of('Subtype'))) ?? 'Unknown';
        const nm = readTextValue(entry.get(PDFName.of('NM'))) ?? null;
        const rect = readNumberArray(pdfDoc.context, entry.get(PDFName.of('Rect'))) ?? null;
        const color = readNumberArray(pdfDoc.context, entry.get(PDFName.of('C'))) ?? null;
        const caObj = pdfDoc.context.lookup(entry.get(PDFName.of('CA')));
        const opacity = caObj instanceof PDFNumber ? Number(caObj.asNumber().toFixed(3)) : null;

        const flagsObj = pdfDoc.context.lookup(entry.get(PDFName.of('F')));
        const flags = flagsObj instanceof PDFNumber ? flagsObj.asNumber() : null;

        const bsObj = pdfDoc.context.lookup(entry.get(PDFName.of('BS')));
        let borderWidth = null;
        if (bsObj instanceof PDFDict) {
          const wObj = pdfDoc.context.lookup(bsObj.get(PDFName.of('W')));
          if (wObj instanceof PDFNumber) borderWidth = wObj.asNumber();
        }

        const quadPoints = readNumberArray(pdfDoc.context, entry.get(PDFName.of('QuadPoints')));
        const inkList = readNestedNumberArrays(pdfDoc.context, entry.get(PDFName.of('InkList')));
        const contents = readTextValue(entry.get(PDFName.of('Contents'))) ?? null;
        const author = readTextValue(entry.get(PDFName.of('T'))) ?? null;
        const modified = readTextValue(entry.get(PDFName.of('M'))) ?? null;

        const apObj = pdfDoc.context.lookup(entry.get(PDFName.of('AP')));
        let hasAppearanceStream = false;
        if (apObj instanceof PDFDict) {
          const normalAp = pdfDoc.context.lookup(apObj.get(PDFName.of('N')));
          hasAppearanceStream =
            normalAp instanceof PDFRawStream || normalAp instanceof PDFDict;
        }

        annotations.push({
          index: i,
          subtype,
          nm,
          rect,
          color,
          opacity,
          borderWidth,
          flags,
          quadCount: quadPoints ? Math.floor(quadPoints.length / 8) : 0,
          quadPointsPreview: quadPoints ? quadPoints.slice(0, 8) : null,
          inkStrokeCount: inkList ? inkList.length : 0,
          inkPointCounts: inkList ? inkList.map((s) => Math.floor(s.length / 2)) : null,
          contents,
          author,
          modified,
          hasAppearanceStream,
        });
      }
    }

    report.pages.push({
      pageNumber: pageIndex + 1,
      widthPt: Number(width.toFixed(2)),
      heightPt: Number(height.toFixed(2)),
      annotationCount: annotations.length,
      annotations,
    });
  }

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  console.log(`PDF: ${report.file}`);
  console.log(
    `Size: ${report.sizeBytes} bytes | Pages: ${report.pageCount} | Producer: ${report.producer ?? 'n/a'}`
  );
  console.log('='.repeat(72));

  let totalAnnots = 0;
  for (const p of report.pages) {
    totalAnnots += p.annotationCount;
    console.log(
      `Page ${p.pageNumber} (${p.widthPt} x ${p.heightPt} pt) — ${p.annotationCount} annotation(s)`
    );
    for (const a of p.annotations) {
      console.log(
        `  [${a.index}] /${a.subtype} | NM=${a.nm ?? 'none'} | AP=${a.hasAppearanceStream ? 'yes' : 'no'} | F=${a.flags ?? 'n/a'}`
      );
      console.log(
        `      Rect=${JSON.stringify(a.rect)} | C=${JSON.stringify(a.color)} | CA=${a.opacity ?? 'n/a'} | W=${a.borderWidth ?? 'n/a'}`
      );
      if (a.quadCount > 0) {
        console.log(
          `      QuadPoints: ${a.quadCount} quad(s), first=${JSON.stringify(a.quadPointsPreview)}`
        );
      }
      if (a.inkStrokeCount > 0) {
        console.log(
          `      InkList: ${a.inkStrokeCount} stroke(s), points/stroke=${JSON.stringify(a.inkPointCounts)}`
        );
      }
      if (a.contents) {
        console.log(`      Contents: ${JSON.stringify(a.contents)}`);
      }
    }
  }
  console.log('='.repeat(72));
  console.log(`Total annotations across document: ${totalAnnots}`);
}

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const target = args.find((a) => !a.startsWith('--'));

if (!target) {
  console.error('Usage: node scripts/inspect-pdf-annots.mjs <path-to-pdf> [--json]');
  process.exit(1);
}

inspectPdf(target, asJson).catch((err) => {
  console.error('Failed to inspect PDF:', err);
  process.exit(1);
});
