import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { atomicSavePdfInPlace, readPdfFile } from './fileService';

let mainWindow: BrowserWindow | null = null;
let initialPdfPath: string | null = resolveCliPdfArg(process.argv.slice(app.isPackaged ? 1 : 2));
let isDocumentDirty = false;
let allowForceClose = false;

const rendererPath = path.resolve(__dirname, '../dist/index.html');
const devUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL === 'http://localhost:5173'
  ? 'http://localhost:5173/' : null;
const allowedFiles = new Set<string>();

function trusted(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  const contents = mainWindow?.webContents;
  return !!contents && event.sender === contents && event.senderFrame === contents.mainFrame &&
    event.senderFrame.url === (devUrl ?? pathToFileURL(rendererPath).href);
}

function requireRenderer(event: Electron.IpcMainInvokeEvent) {
  if (!trusted(event)) throw new Error('Untrusted window.');
}

async function selectedPdf(filePath: string) {
  const target = await fs.promises.realpath(filePath);
  if (path.extname(target).toLowerCase() !== '.pdf') throw new Error('Select a PDF file.');
  const opened = await readPdfFile(target);
  allowedFiles.add(target);
  return opened;
}

async function requireSelected(filePath: string) {
  if (!allowedFiles.has(filePath) || await fs.promises.realpath(filePath) !== filePath) {
    throw new Error('Select the PDF in the file picker or drop it into the editor first.');
  }
}

function resolveCliPdfArg(args: string[]): string | null {
  for (const arg of args) {
    if (!arg || arg.startsWith('-')) continue;
    const resolved = path.resolve(arg);
    if (resolved.toLowerCase().endsWith('.pdf') && fs.existsSync(resolved)) {
      return resolved;
    }
  }
  return null;
}

function pdfBytes(data: Uint8Array | ArrayBuffer | number[]): Uint8Array {
  const bytes = data instanceof Uint8Array ? data
    : data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
  if (bytes.length < 5 || Buffer.from(bytes.buffer, bytes.byteOffset, 5).toString('latin1') !== '%PDF-') {
    throw new Error('Invalid PDF output.');
  }
  return bytes;
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 800,
    minHeight: 560,
    backgroundColor: '#1f2023',
    title: 'Folio PDF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;
  allowForceClose = false;

  allowedFiles.clear();
  isDocumentDirty = false;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(rendererPath);
  }

  win.on('close', (event) => {
    if (!isDocumentDirty || allowForceClose) return;
    event.preventDefault();
    win.webContents.send('pdf:request-flush-save');
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('pdf:open-dialog', async (event) => {
    requireRenderer(event);
    const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Open PDF',
          properties: ['openFile'],
          filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
        })
      : await dialog.showOpenDialog({
          title: 'Open PDF',
          properties: ['openFile'],
          filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
        });

    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return selectedPdf(result.filePaths[0]);
  });

  ipcMain.handle('pdf:open-drop', async (event, filePath: string) => {
    requireRenderer(event);
    return selectedPdf(filePath);
  });

  ipcMain.handle('pdf:read-path', async (event, filePath: string) => {
    requireRenderer(event);
    await requireSelected(filePath);
    return readPdfFile(filePath);
  });

  ipcMain.handle('pdf:read-sample', async (event) => {
    requireRenderer(event);
    const candidates = [
      path.join(app.getAppPath(), 'samples', 'welcome.pdf'),
      path.join(process.resourcesPath, 'samples', 'welcome.pdf'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return readPdfFile(candidate);
      }
    }
    throw new Error('Sample PDF (samples/welcome.pdf) was not found. Run "npm run gen-sample".');
  });

  ipcMain.handle(
    'pdf:save-in-place',
    async (
      event,
      req: {
        filePath: string;
        bytes: Uint8Array | ArrayBuffer | number[];
        expectedMtimeMs?: number;
        force?: boolean;
      }
    ) => {
      requireRenderer(event);
      await requireSelected(req.filePath);
      const bytes = pdfBytes(req.bytes);
      const result = await atomicSavePdfInPlace(req.filePath, bytes, {
        expectedMtimeMs: req.expectedMtimeMs,
        force: req.force,
      });
      return result;
    }
  );

  ipcMain.handle(
    'pdf:save-as-dialog',
    async (
      event,
      req: { defaultPath?: string; bytes: Uint8Array | ArrayBuffer | number[] }
    ) => {
      requireRenderer(event);
      const win = BrowserWindow.getFocusedWindow() ?? mainWindow;
      const dialogOpts: Electron.SaveDialogOptions = {
        title: 'Save PDF As',
        defaultPath: req.defaultPath,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      };
      const result = win
        ? await dialog.showSaveDialog(win, dialogOpts)
        : await dialog.showSaveDialog(dialogOpts);

      if (result.canceled || !result.filePath) {
        return null;
      }
      if (path.extname(result.filePath).toLowerCase() !== '.pdf') {
        throw new Error('Use a .pdf filename.');
      }
      const bytes = pdfBytes(req.bytes);
      const saved = await atomicSavePdfInPlace(result.filePath, bytes, { force: true });
      allowedFiles.add(saved.filePath);
      return {
        ...saved,
        fileName: path.basename(saved.filePath),
      };
    }
  );

  ipcMain.handle('pdf:get-initial-file', async (event) => {
    requireRenderer(event);
    if (!initialPdfPath) return null;
    const target = initialPdfPath;
    initialPdfPath = null;
    return selectedPdf(target);
  });

  ipcMain.on('pdf:set-dirty', (event, dirty: boolean) => {
    if (!trusted(event)) return;
    isDocumentDirty = Boolean(dirty);
  });

  ipcMain.on('pdf:flush-complete', (event) => {
    if (!trusted(event)) return;
    allowForceClose = true;
    isDocumentDirty = false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
