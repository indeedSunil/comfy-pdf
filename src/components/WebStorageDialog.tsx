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
            Enable browser storage?
          </h2>
        </div>

        <p className="confirm-dialog-body">
          Save PDFs in this browser and reopen them from the welcome screen.
          Your files stay on this device. You can control autosave separately in More (…).
        </p>
        <p className="confirm-dialog-body subtle">
          {isRequesting
            ? 'Requesting persistent storage permission from your browser…'
            : 'Your browser may ask for permission to keep saved PDFs. You can clear them from More (…).'}
        </p>

        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={isRequesting}
            onClick={onDecline}
          >
            Cancel
          </button>
          <button
            type="button"
            className="icon-btn primary"
            disabled={isRequesting}
            autoFocus
            onClick={onAllow}
          >
            {isRequesting ? 'Requesting…' : 'Enable storage'}
          </button>
        </div>
      </div>
    </div>
  );
}
