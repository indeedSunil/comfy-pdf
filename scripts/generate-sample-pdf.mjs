#!/usr/bin/env node
/**
 * Generates samples/welcome.pdf: a 3-page test PDF containing readable documentation
 * plus 1 pre-existing native /Highlight annotation and 1 pre-existing native /Ink annotation.
 *
 * Usage:
 *   node scripts/generate-sample-pdf.mjs
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  PDFDocument,
  PDFName,
  PDFString,
  StandardFonts,
  rgb,
} from 'pdf-lib';

async function main() {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('ComfyPDF — Interactive Sample Document');
  pdfDoc.setProducer('ComfyPDF Sample Generator');
  pdfDoc.setCreator('ComfyPDF');

  const icon = await pdfDoc.embedPng(await fs.readFile('src-tauri/icons/128x128.png'));
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pagesContent = [
    {
      heading: 'ComfyPDF — Interactive Study Workspace',
      subtitle: 'Page 1 of 3 • Smooth Zoom, Text-Snap Highlights & In-Place Autosave',
      paragraphs: [
        'Welcome to ComfyPDF! This sample PDF lets you test text selection, snapped highlighting, low-latency wet ink, shapes, inserted images, side-margin notes, and atomic in-place autosaving.',
        'Unlike browser PDF viewers that spawn "document (1).pdf" duplicates in your Downloads folder on every save, ComfyPDF writes standard ISO 32000 /Annots back into the original file atomically via temp-file + fsync + rename.',
        'Try selecting any sentence on this page to reveal the floating mini-toolbar, or hold Ctrl + Mouse Wheel (or trackpad pinch) to experience smooth cursor-anchored zooming.',
        'Pre-existing native Highlight (below) and Ink (on Page 2) were written as standard PDF objects so you can also inspect them with: npm run inspect-pdf -- samples/welcome.pdf',
      ],
    },
    {
      heading: 'How ComfyPDF Keeps Annotation Fluid',
      subtitle: 'Page 2 of 3 • Wet Ink, Coalesced Pointer Events & Dual Vector Eraser',
      paragraphs: [
        '1. Compositor-First Zoom: During active pinch or Ctrl+Wheel gestures, cached page layers scale via GPU CSS transforms anchored at the cursor. Crisp hi-DPI rasterization happens only after zoom settles.',
        '2. Coalesced Pointer Input: Standard pointermove events fire at display vsync (60 Hz), dropping intermediate pen/trackpad samples. Calling getCoalescedEvents() recovers 120-240 Hz input fidelity.',
        '3. Variable-Width Splines: Raw points pass through pressure- and velocity-aware ribbon fitting so handwriting tapers smoothly instead of looking like jagged straight-line segments.',
        '4. Dual Vector Eraser: Switch between whole-stroke erase and part-by-part vector clipping cleanly without rasterizing pixels, or hold Shift while drawing for straight lines.',
      ],
    },
    {
      heading: 'Keyboard Shortcuts & Study Workflow',
      subtitle: 'Page 3 of 3 • Productive Controls, Side Margins & Standard PDF Storage',
      paragraphs: [
        'Tools: V Select, H Highlight, D Draw Ink (Shift for straight line), T Text Box, S Shapes, N Sticky Note, I Insert Image (or Ctrl+V paste), and E Eraser.',
        'Shapes & Images: Double-click any shape in Select mode to move or resize it. Draw, type, or drop images even into the left and right gray side margins for deep study notes.',
        'File & History: Ctrl+O opens a PDF, Ctrl+S saves immediately in-place, Ctrl+Shift+S opens Save As, Ctrl+Tab switches tabs, and Ctrl+Z / Ctrl+Y undo or redo edits.',
        'All on-page annotations created by ComfyPDF include standard /AP appearance streams and /NM identifiers prefixed with "ef-" so repeated autosaves never duplicate objects or alter hyperlinks and forms.',
      ],
    },
  ];

  const pageWidth = 612;
  const pageHeight = 792;
  const marginX = 56;
  const maxWidth = pageWidth - marginX * 2;

  function wrapLines(text, font, fontSize, widthLimit) {
    const words = text.split(' ');
    const lines = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= widthLimit) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  const createdPages = [];
  for (const spec of pagesContent) {
    const page = pdfDoc.addPage([pageWidth, pageHeight]);
    createdPages.push(page);

    page.drawRectangle({
      x: marginX,
      y: pageHeight - 76,
      width: maxWidth,
      height: 2,
      color: rgb(0.855, 0.286, 0.22),
    });

    page.drawImage(icon, { x: pageWidth - marginX - 32, y: pageHeight - 65, width: 32, height: 32 });
    page.drawText(spec.heading, {
      x: marginX,
      y: pageHeight - 58,
      size: 20,
      font: fontBold,
      color: rgb(0.08, 0.1, 0.14),
    });

    page.drawText(spec.subtitle, {
      x: marginX,
      y: pageHeight - 98,
      size: 11,
      font: fontRegular,
      color: rgb(0.35, 0.4, 0.48),
    });

    let cursorY = pageHeight - 142;
    for (const para of spec.paragraphs) {
      const lines = wrapLines(para, fontRegular, 12.5, maxWidth);
      for (const line of lines) {
        page.drawText(line, {
          x: marginX,
          y: cursorY,
          size: 12.5,
          font: fontRegular,
          color: rgb(0.12, 0.14, 0.18),
        });
        cursorY -= 20;
      }
      cursorY -= 14;
    }

    // Add a highlighted callout line on Page 1 that matches our native Highlight annotation
    if (createdPages.length === 1) {
      const calloutText = 'Pre-existing native Highlight annotation: try erasing or adding more!';
      const calloutY = cursorY - 12;
      const calloutSize = 13;
      const calloutWidth = fontBold.widthOfTextAtSize(calloutText, calloutSize);

      page.drawText(calloutText, {
        x: marginX,
        y: calloutY,
        size: calloutSize,
        font: fontBold,
        color: rgb(0.1, 0.12, 0.16),
      });

      const rect = [marginX - 2, calloutY - 4, marginX + calloutWidth + 2, calloutY + 13];
      const quadPoints = [
        rect[0], rect[3],
        rect[2], rect[3],
        rect[0], rect[1],
        rect[2], rect[1],
      ];

      const highlightDict = pdfDoc.context.obj({
        Type: 'Annot',
        Subtype: 'Highlight',
        Rect: rect,
        QuadPoints: quadPoints,
        C: [1, 0.92, 0.23],
        CA: 0.42,
        F: 4,
        NM: PDFString.of('sample-native-highlight-1'),
        Contents: PDFString.of('Sample pre-existing highlight'),
        P: page.ref,
      });
      const highlightRef = pdfDoc.context.register(highlightDict);
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj([highlightRef]));
    }

    // Add a pre-existing native Ink wave on Page 2
    if (createdPages.length === 2) {
      const wavePoints = [];
      for (let i = 0; i <= 24; i++) {
        const x = marginX + 20 + i * 18;
        const y = 260 + Math.sin(i * 0.45) * 22;
        wavePoints.push(Number(x.toFixed(2)), Number(y.toFixed(2)));
      }
      const inkDict = pdfDoc.context.obj({
        Type: 'Annot',
        Subtype: 'Ink',
        Rect: [marginX + 14, 232, marginX + 460, 288],
        InkList: [wavePoints],
        C: [0.855, 0.286, 0.22],
        CA: 0.95,
        BS: {
          Type: 'Border',
          W: 3,
        },
        F: 4,
        NM: PDFString.of('sample-native-ink-1'),
        Contents: PDFString.of('Sample pre-existing ink stroke'),
        P: page.ref,
      });
      const inkRef = pdfDoc.context.register(inkDict);
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj([inkRef]));
    }
  }

  const outDir = path.resolve('samples');
  await fs.mkdir(outDir, { recursive: true });
  const outPath = path.join(outDir, 'welcome.pdf');
  const pdfBytes = await pdfDoc.save();
  await fs.writeFile(outPath, pdfBytes);
  console.log(`Generated ${outPath} (${pdfBytes.byteLength} bytes, ${createdPages.length} pages).`);
}

main().catch((err) => {
  console.error('Failed to generate sample PDF:', err);
  process.exit(1);
});
