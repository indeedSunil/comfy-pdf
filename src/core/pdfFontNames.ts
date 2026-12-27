import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';

// pdf-lib 1.17.1 only decodes uppercase hex in names. A lowercase escape
// such as /T#5fh is therefore written back as /T#235fh. Repair the parsed
// font entries only, never text strings, content streams or arbitrary names.
export function normalizeFontNames(doc: PDFDocument): boolean {
  let changed = false;
  function normalize(value: unknown): PDFName | undefined {
    if (!(value instanceof PDFName)) return;
    const name = value.asString().slice(1);
    const fixed = name.replace(/#23(2[bde]|5f)/g, (_, code: string) =>
      String.fromCharCode(parseInt(code, 16))
    );
    if (fixed === name) return;
    changed = true;
    return PDFName.of(fixed);
  }

  function fixEntry(dict: PDFDict, key: string) {
    const k = PDFName.of(key);
    const fixed = normalize(dict.get(k));
    if (fixed) dict.set(k, fixed);
  }

  function fixEncoding(dict: PDFDict) {
    const differences = dict.lookup(PDFName.of('Differences'));
    if (!(differences instanceof PDFArray)) return;
    for (let i = 0; i < differences.size(); i++) {
      const fixed = normalize(differences.get(i));
      if (fixed) differences.set(i, fixed);
    }
  }

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const type = obj.get(PDFName.of('Type'));
    if (type === PDFName.of('FontDescriptor')) fixEntry(obj, 'FontName');
    if (type === PDFName.of('Encoding')) fixEncoding(obj);
    if (type !== PDFName.of('Font')) continue;
    fixEntry(obj, 'BaseFont');
    fixEntry(obj, 'Encoding');
    const encoding = obj.lookup(PDFName.of('Encoding'));
    if (encoding instanceof PDFDict) fixEncoding(encoding);
    const descriptor = obj.lookup(PDFName.of('FontDescriptor'));
    if (descriptor instanceof PDFDict) fixEntry(descriptor, 'FontName');
  }
  return changed;
}

export async function repairDisplayFonts(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (!normalizeFontNames(doc)) return bytes;
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}
