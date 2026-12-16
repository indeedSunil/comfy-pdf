import { LogicalSize } from '@tauri-apps/api/dpi';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from './fileAdapter';

export type ResizeDirection = Parameters<
  ReturnType<typeof getCurrentWindow>['startResizeDragging']
>[0];

export function hasDesktopWindowControls(): boolean {
  return isTauriRuntime();
}

export async function startWindowDrag(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().startDragging();
  } catch {
    // Ignore if compositor denies drag while tiled/fullscreen
  }
}

export async function startWindowResize(direction: ResizeDirection): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().startResizeDragging(direction);
  } catch {
    // Ignore if compositor denies interactive resize while tiled
  }
}

export async function minimizeWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().minimize();
  } catch {
    // Ignore
  }
}

export async function toggleMaximizeWindow(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    return await win.isMaximized();
  } catch {
    return false;
  }
}

export async function isWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    return await getCurrentWindow().isMaximized();
  } catch {
    return false;
  }
}

export async function isWindowAlwaysOnTop(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    return await getCurrentWindow().isAlwaysOnTop();
  } catch {
    return false;
  }
}

export async function setWindowAlwaysOnTop(alwaysOnTop: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  try {
    const win = getCurrentWindow();
    await win.setAlwaysOnTop(alwaysOnTop);
    return alwaysOnTop;
  } catch {
    return false;
  }
}

export async function resizeWindowPreset(width: number, height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    const win = getCurrentWindow();
    if (await win.isMaximized()) {
      await win.unmaximize();
    }
    await win.setSize(new LogicalSize(width, height));
  } catch {
    // Ignore
  }
}

export async function centerWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await getCurrentWindow().center();
  } catch {
    // Ignore on Wayland compositors that disallow client-initiated positioning
  }
}

export async function closeWindow(): Promise<void> {
  if (isTauriRuntime()) {
    try {
      await getCurrentWindow().close();
      return;
    } catch {
      // Fall through
    }
  }
  window.close();
}

export function subscribeWindowStateChange(onResizeOrMaxChange: () => void): () => void {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  let unlisten: (() => void) | null = null;
  void getCurrentWindow()
    .onResized(() => {
      if (active) onResizeOrMaxChange();
    })
    .then((fn) => {
      if (active) unlisten = fn;
      else fn();
    })
    .catch(() => {});

  return () => {
    active = false;
    unlisten?.();
  };
}
