import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from '../core/fileAdapter';

export function useZenMode(hasDocument: boolean) {
  const [zen, setZen] = useState(false);
  const owned = useRef(false);
  const exit = useCallback(() => {
    setZen(false);
    if (!owned.current) return;
    owned.current = false;
    if (isTauriRuntime())
      void getCurrentWindow()
        .setFullscreen(false)
        .catch(() => {});
    else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);
  async function toggle() {
    if (zen) return exit();
    setZen(true);
    try {
      if (isTauriRuntime()) {
        const win = getCurrentWindow();
        if (!(await win.isFullscreen())) {
          await win.setFullscreen(true);
          owned.current = true;
        }
      } else if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
        owned.current = true;
      }
    } catch {
      /* Keep the compact workspace when fullscreen is unavailable. */
    }
  }
  useEffect(() => {
    if (!hasDocument) exit();
    if (!zen) return;
    function changed() {
      if (!document.fullscreenElement && owned.current) exit();
    }
    function key(e: KeyboardEvent) {
      if (
        e.key === 'Escape' &&
        !e.defaultPrevented &&
        !document.querySelector('dialog[open], .modal-backdrop, .toolbar-flyout, .pdf-find')
      )
        exit();
    }
    document.addEventListener('fullscreenchange', changed);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('fullscreenchange', changed);
      window.removeEventListener('keydown', key);
    };
  }, [zen, exit, hasDocument]);
  useEffect(()=>{
    function shortcut(event:KeyboardEvent){
      if(event.key==='F11' && hasDocument){event.preventDefault();if(!event.repeat)void toggle();}
    }
    window.addEventListener('keydown',shortcut,true);
    return ()=>window.removeEventListener('keydown',shortcut,true);
  });
  return { zen, toggle };
}
