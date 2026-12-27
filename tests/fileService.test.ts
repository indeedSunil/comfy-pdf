import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FileConflictError,
  atomicSavePdfInPlace,
  readPdfFile,
} from '../electron/fileService';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'edgeflow-fs-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true }))
  );
});

describe('atomicSavePdfInPlace', () => {
  it('overwrites the exact original file in place with zero duplicates or leftover temp files', async () => {
    const dir = await makeTempDir();
    const target = path.join(dir, 'contract.pdf');
    await fs.writeFile(target, Buffer.from('%PDF-1.4\ninitial'), { mode: 0o640 });

    const opened = await readPdfFile(target);
    expect(opened.fileName).toBe('contract.pdf');

    const updatedBytes1 = new TextEncoder().encode('%PDF-1.4\nrevision-1');
    const save1 = await atomicSavePdfInPlace(target, updatedBytes1, {
      expectedMtimeMs: opened.mtimeMs,
    });

    const updatedBytes2 = new TextEncoder().encode('%PDF-1.4\nrevision-2');
    const save2 = await atomicSavePdfInPlace(target, updatedBytes2, {
      expectedMtimeMs: save1.mtimeMs,
    });

    expect(save2.filePath).toBe(target);
    const entries = await fs.readdir(dir);
    expect(entries).toEqual(['contract.pdf']);

    const finalRead = await readPdfFile(target);
    expect(new TextDecoder().decode(finalRead.bytes)).toBe('%PDF-1.4\nrevision-2');

    const stat = await fs.stat(target);
    expect(stat.mode & 0o777).toBe(0o640);
  });

  it('throws FileConflictError when the file changed externally unless force is true', async () => {
    const dir = await makeTempDir();
    const target = path.join(dir, 'notes.pdf');
    await fs.writeFile(target, Buffer.from('v1'));

    const opened = await readPdfFile(target);

    // Simulate external edit with a future mtime
    await fs.writeFile(target, Buffer.from('v2-external'));
    const bumpedTime = new Date(opened.mtimeMs + 5000);
    await fs.utimes(target, bumpedTime, bumpedTime);

    await expect(
      atomicSavePdfInPlace(target, new TextEncoder().encode('v3-ours'), {
        expectedMtimeMs: opened.mtimeMs,
      })
    ).rejects.toBeInstanceOf(FileConflictError);

    const forced = await atomicSavePdfInPlace(target, new TextEncoder().encode('v3-ours'), {
      expectedMtimeMs: opened.mtimeMs,
      force: true,
    });
    expect(forced.size).toBe(7);

    const after = await fs.readFile(target, 'utf8');
    expect(after).toBe('v3-ours');
  });
});

describe('in-place conflict handling', () => {
  it('does not recreate a deleted document or leave temporary files', async () => {
    const dir = await makeTempDir();
    const file = path.join(dir, 'deleted.pdf');
    await expect(atomicSavePdfInPlace(file, new Uint8Array([1]), {
      expectedMtimeMs: Date.now(),
    })).rejects.toBeInstanceOf(FileConflictError);
    expect(await fs.readdir(dir)).toEqual([]);
  });

  it('detects a sub-millisecond timestamp change', async () => {
    const file = path.join(await makeTempDir(), 'edited.pdf');
    await fs.writeFile(file, 'original');
    const { mtimeMs } = await fs.stat(file);
    await expect(atomicSavePdfInPlace(file, new Uint8Array([1]), {
      expectedMtimeMs: mtimeMs - 0.5,
    })).rejects.toBeInstanceOf(FileConflictError);
    expect(await fs.readFile(file, 'utf8')).toBe('original');
  });
});
