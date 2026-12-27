import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export class FileConflictError extends Error {
  readonly code = 'ECONFLICT';
  readonly expectedMtimeMs: number;
  readonly actualMtimeMs: number;

  constructor(filePath: string, expectedMtimeMs: number, actualMtimeMs: number) {
    super(
      `File "${filePath}" was modified on disk (expected mtime ${expectedMtimeMs}, found ${actualMtimeMs}).`
    );
    this.name = 'FileConflictError';
    this.expectedMtimeMs = expectedMtimeMs;
    this.actualMtimeMs = actualMtimeMs;
  }
}

export interface OpenedPdfFile {
  filePath: string;
  fileName: string;
  bytes: Uint8Array;
  mtimeMs: number;
  size: number;
}

export interface SaveResult {
  filePath: string;
  savedAt: number;
  mtimeMs: number;
  size: number;
}

export interface SaveOptions {
  expectedMtimeMs?: number;
  force?: boolean;
}

/**
 * Reads a PDF file from disk along with its mtime and byte size for conflict detection.
 */
export async function readPdfFile(filePath: string): Promise<OpenedPdfFile> {
  const absPath = path.resolve(filePath);
  const handle = await fs.open(absPath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Expected a regular file.');
    const buf = await handle.readFile();
    return {
      filePath: absPath,
      fileName: path.basename(absPath),
      bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    };
  } finally {
    await handle.close();
  }
}

/**
 * Atomically overwrites `filePath` in place without creating duplicate "(1).pdf" files:
 * writes to a hidden sibling temp file in the same directory, fsyncs, preserves POSIX mode,
 * and atomically renames over the target path.
 */
export async function atomicSavePdfInPlace(
  filePath: string,
  bytes: Uint8Array,
  options?: SaveOptions
): Promise<SaveResult> {
  const absPath = path.resolve(filePath);
  const dir = path.dirname(absPath);
  const base = path.basename(absPath);

  let targetMode = 0o600;
  try {
    const existingStat = await fs.stat(absPath);
    targetMode = existingStat.mode & 0o777;
    if (
      options?.expectedMtimeMs !== undefined &&
      !options?.force &&
      existingStat.mtimeMs !== options.expectedMtimeMs
    ) {
      throw new FileConflictError(absPath, options.expectedMtimeMs, existingStat.mtimeMs);
    }
  } catch (err) {
    if (err instanceof FileConflictError) throw err;
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'ENOENT' && options?.expectedMtimeMs !== undefined && !options.force) {
      throw new FileConflictError(absPath, options.expectedMtimeMs, 0);
    }
    if (nodeErr.code !== 'ENOENT') {
      throw err;
    }
  }

  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${base}.${process.pid}.${randomUUID()}.tmp`);

  const handle = await fs.open(tmpPath, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      await handle.chmod(targetMode);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (options?.expectedMtimeMs !== undefined && !options.force) {
      const current = await fs.stat(absPath);
      if (current.mtimeMs !== options.expectedMtimeMs) {
        throw new FileConflictError(absPath, options.expectedMtimeMs, current.mtimeMs);
      }
    }
    await fs.rename(tmpPath, absPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }

  const newStat = await fs.stat(absPath);
  return {
    filePath: absPath,
    savedAt: Date.now(),
    mtimeMs: newStat.mtimeMs,
    size: newStat.size,
  };
}
