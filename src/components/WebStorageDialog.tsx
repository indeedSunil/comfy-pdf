import { useEffect } from 'react';
import { HardDriveDownload } from 'lucide-react';

interface WebStorageDialogProps {
  isRequesting: boolean;
  onAllow: () => void;
  onDecline: () => void;
}

export function WebStorageDialog({ isRequesting, onAllow, onDecline }: WebStorageDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isRequesting) {
        e.preventDefault();
        e.stopPropagation();
        onDecline();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isRequesting, onDecline]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isRequesting) {
          onDecline();
        }
      }}
    >
      <div
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="web-storage-title"
      >
        <div className="confirm-dialog-header">
          <span className="confirm-dialog-icon storage" aria-hidden="true">
            <HardDriveDownload size={18} />
          </span>
          <h2 id="web-storage-title" className="confirm-dialog-title">
            Enable Persistent Browser Autosave?
          </h2>
        </div>

        <p className="confirm-dialog-body">
          Do you want Folio PDF to autosave your annotated PDFs in this browser&apos;s local
          persistent storage (IndexedDB) so your work survives refreshes and restarts? Your files
          never leave your device.
        </p>
        <p className="confirm-dialog-body subtle">
          {isRequesting
            ? 'Requesting persistent storage permission from your browser…'
            : 'If you allow, your browser may ask for persistent storage permission so it will not evict saved PDFs. You can change or clear this anytime from the ⋮ menu.'}
        </p>

        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={isRequesting}
            onClick={onDecline}
          >
            No, Session-Only
          </button>
          <button
            type="button"
            className="icon-btn primary"
            disabled={isRequesting}
            autoFocus
            onClick={onAllow}
          >
            {isRequesting ? 'Requesting…' : 'Yes, Enable & Request Permission'}
          </button>
        </div>
      </div>
    </div>
  );
}
