import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { isTauriRuntime, openBugReport } from '../core/fileAdapter';

export function UpdateNotice() {
  const [notice, setNotice] = useState('');
  const desktop = isTauriRuntime();
  useEffect(() => {
    let active = true;
    async function check() {
      if (desktop) {
        const response = await fetch(
          'https://api.github.com/repos/indeedSunil/comfy-pdf/releases/latest',
          { credentials: 'omit' },
        );
        if (!response.ok) return;
        const tag = (await response.json()).tag_name;
        if (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag)) return;
        const current = (await getVersion()).split('.').map(Number);
        const delta = tag
          .slice(1)
          .split('.')
          .map((v, i) => Number(v) - current[i])
          .find((n) => n !== 0);
        if (active && delta && delta > 0) setNotice('ComfyPDF ' + tag + ' is available.');
      } else if (import.meta.env.PROD && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) return;
        await reg.update();
        const notify = () => {
          if (active && reg.waiting && navigator.serviceWorker.controller)
            setNotice('Update ready. Save your work, then close all ComfyPDF windows and reopen.');
        };
        notify();
        reg.installing?.addEventListener('statechange', notify);
      }
    }
    const refresh = () => void check().catch(() => {});
    refresh();
    const timer = setInterval(refresh, 3600000);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [desktop]);
  return notice ? (
    <div className="update-notice" role="status">
      {notice} {desktop && <button onClick={() => void openBugReport('releases')}>Downloads</button>}{' '}
      <button onClick={() => setNotice('')}>Dismiss</button>
    </div>
  ) : null;
}
