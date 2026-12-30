import type { ToolInput } from './pdfTools';

// Only used on an explicit request. Keep the protected source and its save handle separate.
export async function removePdfPassword(input: ToolInput, password: string): Promise<ToolInput> {
  const { PDF } = await import('@libpdf/core');
  const doc = await PDF.load(input.bytes.slice(), { credentials: password });
  if (!doc.isEncrypted) throw Error('This PDF is already unprotected.');
  if (!doc.isAuthenticated) throw Error('Incorrect password. Try again.');
  if (!doc.hasOwnerAccess() && !doc.getPermissions().modify)
    throw Error('This document requires the owner password to remove protection.');
  doc.removeProtection();
  return { name: input.name.replace(/\.pdf$/i, '') + '-unlocked.pdf', bytes: await doc.save() };
}
