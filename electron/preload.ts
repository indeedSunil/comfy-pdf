import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('edgePdf', {
  openDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  readPath: (filePath: string) => ipcRenderer.invoke('pdf:read-path', filePath),
  readSample: () => ipcRenderer.invoke('pdf:read-sample'),
  saveInPlace: (req: {
    filePath: string;
    bytes: Uint8Array;
    expectedMtimeMs?: number;
    force?: boolean;
  }) => ipcRenderer.invoke('pdf:save-in-place', req),
  saveAsDialog: (req: { defaultPath?: string; bytes: Uint8Array }) =>
    ipcRenderer.invoke('pdf:save-as-dialog', req),
  getInitialFile: () => ipcRenderer.invoke('pdf:get-initial-file'),
  setDirty: (dirty: boolean) => ipcRenderer.send('pdf:set-dirty', dirty),
  openDrop: (file: File) => {
    const path = webUtils.getPathForFile(file);
    return path ? ipcRenderer.invoke('pdf:open-drop', path) : Promise.resolve(null);
  },
  onRequestFlushSave: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on('pdf:request-flush-save', listener);
    return () => {
      ipcRenderer.removeListener('pdf:request-flush-save', listener);
    };
  },
  confirmFlushComplete: () => ipcRenderer.send('pdf:flush-complete'),
});
