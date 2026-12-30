import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib';
import { boardSubject, type Paper } from './paper';

// One vector tile per sheet, independent of page area and grid density.
export function drawPaper(doc: PDFDocument, page: PDFPage, paper: Paper) {
  if (paper.pattern === 'blank') return;
  const { width, height } = page.getSize();
  const step = paper.gap / paper.density;
  const color = [95, 124, 156]
    .map((c) => (1 - ((1 - c / 255) * paper.opacity) / 100).toFixed(4))
    .join(' ');
  const c = step / 2;
  const dot = `${c - 1} ${c} m ${c - 1} ${c + 1.33} ${c + 1} ${c + 1.33} ${c + 1} ${c} c ${c + 1} ${c - 1.33} ${c - 1} ${c - 1.33} ${c - 1} ${c} c f`;
  const lines =
    `0 ${step - 0.7} ${step} .7 re f` + (paper.pattern === 'grid' ? ` 0 0 .7 ${step} re f` : '');
  const tile = doc.context.flateStream(color + ' rg ' + (paper.pattern === 'dots' ? dot : lines), {
    Type: 'Pattern',
    PatternType: 1,
    PaintType: 1,
    TilingType: 1,
    BBox: [0, 0, step, step],
    XStep: step,
    YStep: step,
    Matrix: [1, 0, 0, 1, 0, height],
    Resources: {},
  });
  const resources = page.node.Resources()!;
  const key = PDFName.of('Pattern');
  const patterns = resources.lookupMaybe(key, PDFDict) ?? doc.context.obj({});
  patterns.set(PDFName.of('EFPaper'), doc.context.register(tile));
  resources.set(key, patterns);
  // Prepend a balanced graphics state without pdf-lib wrapping the previous
  // streams in another q/Q pair on every save.
  const background = doc.context.register(
    doc.context.flateStream(`q /Pattern cs /EFPaper scn 0 0 ${width} ${height} re f Q`, {
      EFBackground: 1,
    })
  );
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) contents.insert(0, background);
  else {
    const previous = page.node.get(PDFName.of('Contents'));
    page.node.set(
      PDFName.of('Contents'),
      doc.context.obj(previous ? [background, previous] : [background])
    );
  }
}

export function resizeBoard(
  doc: PDFDocument,
  page: PDFPage,
  width: number,
  height: number,
  paper: Paper,
  replaced: PDFObject[]
) {
  // Only replace our own generated background streams.
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) {
    for (let i = contents.size() - 1; i >= 0; --i) {
      const stream = contents.lookup(i);
      if (stream instanceof PDFRawStream && stream.dict.has(PDFName.of('EFBackground'))) {
        replaced.push(contents.get(i));
        contents.remove(i);
      }
    }
  }
  const patterns = page.node.Resources()?.lookupMaybe(PDFName.of('Pattern'), PDFDict);
  const key = PDFName.of('EFPaper');
  const oldPattern = patterns?.get(key);
  if (oldPattern) {
    replaced.push(oldPattern);
    patterns!.delete(key);
  }
  page.setSize(width, height);
  doc.setSubject(boardSubject + JSON.stringify(paper));
  drawPaper(doc, page, paper);
}

export async function createNotebook(paper: Paper, width: number, height: number, board: boolean) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([width, height]);
  if (board) doc.setSubject(boardSubject + JSON.stringify(paper));
  else drawPaper(doc, page, paper);
  return doc.save({ useObjectStreams: false });
}
