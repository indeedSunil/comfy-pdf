import { describe, expect, it } from 'vitest';
import { PDF } from '@libpdf/core';
import { PDFDocument } from 'pdf-lib';
import { removePdfPassword } from '../src/core/pdfPassword';

async function fixture(modify = true) {
  const source = await PDFDocument.create();
  source.addPage([360, 510]);
  source.addPage([490, 320]);
  source.setTitle('Field notes');
  const pdf = await PDF.load(await source.save({ useObjectStreams: false }));
  pdf.setProtection({ userPassword: 'open-me', ownerPassword: 'owner-test', permissions: { modify } });
  return { name: 'notes.PDF', bytes: await pdf.save() };
}

describe('Remove password', () => {
  it('requires authentication even when modification is otherwise allowed', async () => {
    await expect(removePdfPassword(await fixture(), 'incorrect')).rejects.toThrow(/Incorrect password/);
  });
  it('keeps the source protected and produces editable pages with the supplied password', async () => {
    const source = await fixture();
    const original = source.bytes.slice();
    const result = await removePdfPassword(source, 'open-me');
    expect(result.name).toBe('notes-unlocked.pdf');
    expect(source.bytes).toEqual(original);
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.isEncrypted).toBe(false);
    expect(doc.getTitle()).toBe('Field notes');
    expect(doc.getPages().map((page) => page.getWidth())).toEqual([360, 490]);
    expect((await PDF.load(source.bytes)).isEncrypted).toBe(true);
  });
  it('respects owner restrictions and permits the owner to remove protection', async () => {
    const source = await fixture(false);
    await expect(removePdfPassword(source, 'open-me')).rejects.toThrow(/owner password/);
    const result = await removePdfPassword(source, 'owner-test');
    expect((await PDFDocument.load(result.bytes)).isEncrypted).toBe(false);
  });
  it('reports a file that has no password', async () => {
    const bytes = await (await PDFDocument.create()).save();
    await expect(removePdfPassword({ name: 'plain.pdf', bytes }, 'test')).rejects.toThrow(
      /already unprotected/
    );
  });
});
