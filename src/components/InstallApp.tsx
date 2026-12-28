import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { isTauriRuntime } from '../core/fileAdapter';

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

const web = typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol) && !isTauriRuntime();
let promptEvent: InstallPrompt | null = null;
let installed = false;

if (web) {
  // Listen at startup, before the user opens the More menu.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    promptEvent = event as InstallPrompt;
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    promptEvent = null;
  });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register('./sw.js').catch(error => {
      console.warn('ComfyPDF offline setup failed', error);
    });
  }
}

export function InstallApp() {
  const [showHelp, setShowHelp] = useState(false);
  const [hidden, setHidden] = useState(installed);
  useEffect(() => {
    const hide = () => setHidden(true);
    window.addEventListener('appinstalled', hide);
    return () => window.removeEventListener('appinstalled', hide);
  }, []);

  if (!web || hidden || window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone) return null;

  const install = async () => {
    if (!promptEvent) {
      setShowHelp(prev => !prev);
      return;
    }
    const event = promptEvent;
    promptEvent = null;
    setShowHelp(false);
    try {
      await event.prompt();
    } catch {
      setShowHelp(true);
    }
  };

  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return (
    <>
      <button type="button" className="menu-action-item" onClick={() => void install()}>
        <Download size={16} aria-hidden="true" />
        Install ComfyPDF
      </button>
      {showHelp && (
        <div className="install-help" role="status">
          {ios
            ? 'In Safari, tap Share, then Add to Home Screen. Choose Open as Web App if shown.'
            : 'Use Install app in your browser menu, or File → Add to Dock in Safari on Mac. If unavailable, try Chrome or Edge.'}
        </div>
      )}
    </>
  );
}
