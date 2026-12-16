import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { atomicSavePdfInPlace, readPdfFile } from './fileService';

let mainWindow: BrowserWindow | null = null;
let initialPdfPath: string | null = resolveCliPdfArg(process.argv.slice(app.isPackaged ? 1 : 2));
let isDocumentDirty = false;
let allowForceClose = false;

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

function toUint8Array(data: Uint8Array | ArrayBuffer | number[]): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data);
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
      sandbox: false,
    },
  });

  mainWindow = win;
  allowForceClose = false;

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.resolve(__dirname, '../dist/index.html'));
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
  ipcMain.handle('pdf:open-dialog', async () => {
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
    return readPdfFile(result.filePaths[0]);
  });

  ipcMain.handle('pdf:read-path', async (_event, filePath: string) => {
    return readPdfFile(filePath);
  });

  ipcMain.handle('pdf:read-sample', async () => {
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
      _event,
      req: {
        filePath: string;
        bytes: Uint8Array | ArrayBuffer | number[];
        expectedMtimeMs?: number;
        force?: boolean;
      }
    ) => {
      const bytes = toUint8Array(req.bytes);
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
      _event,
      req: { defaultPath?: string; bytes: Uint8Array | ArrayBuffer | number[] }
    ) => {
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
      const bytes = toUint8Array(req.bytes);
      const saved = await atomicSavePdfInPlace(result.filePath, bytes, { force: true });
      return {
        ...saved,
        fileName: path.basename(saved.filePath),
      };
    }
  );

  ipcMain.handle('pdf:get-initial-file', async () => {
    if (!initialPdfPath) return null;
    const target = initialPdfPath;
    initialPdfPath = null;
    return readPdfFile(target);
  });

  ipcMain.on('pdf:set-dirty', (_event, dirty: boolean) => {
    isDocumentDirty = Boolean(dirty);
  });

  ipcMain.on('pdf:flush-complete', () => {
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
