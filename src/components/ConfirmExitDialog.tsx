import { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmExitDialogProps {
  mode: 'tab' | 'close-tab' | 'window';
  fileNames: string[];
  isSaving: boolean;
  onSaveAndExit: () => void;
  onDiscardAndExit: () => void;
  onCancel: () => void;
}

export function ConfirmExitDialog({
  mode,
  fileNames,
  isSaving,
  onSaveAndExit,
  onDiscardAndExit,
  onCancel,
}: ConfirmExitDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isSaving, onCancel]);

  const isSavedClose = mode === 'close-tab';
  const title =
    mode === 'window'
      ? 'Exit with unsaved changes?'
      : isSavedClose
        ? 'Close tab?'
        : 'Close unsaved PDF?';
  const primaryLabel = isSaving
    ? 'Saving…'
    : mode === 'window'
      ? 'Save & Exit'
      : 'Save & Close';

  const singleName = fileNames.length === 1 ? fileNames[0] : null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSaving) {
          onCancel();
        }
      }}
    >
      <div
        className="confirm-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-exit-title"
      >
        <div className="confirm-dialog-header">
          <span className="confirm-dialog-icon" aria-hidden="true">
            <AlertTriangle size={18} />
          </span>
          <h2 id="confirm-exit-title" className="confirm-dialog-title">
            {title}
          </h2>
        </div>

        <p className="confirm-dialog-body">
          {isSavedClose
            ? `Close "${singleName}"?`
            : singleName
              ? `"${singleName}" has unsaved changes. Do you want to save before closing?`
              : `${fileNames.length} open PDFs have unsaved changes. Do you want to save them before exiting?`}
        </p>

        {fileNames.length > 1 && (
          <ul className="confirm-dialog-files">
            {fileNames.map((name, idx) => (
              <li key={`${name}-${idx}`}>{name}</li>
            ))}
          </ul>
        )}

        <div className="confirm-dialog-actions">
          <button
            type="button"
            className="icon-btn"
            disabled={isSaving}
            onClick={onCancel}
          >
            Cancel
          </button>
          {isSavedClose ? (
            <button
              type="button"
              className="icon-btn primary"
              disabled={isSaving}
              autoFocus
              onClick={onDiscardAndExit}
            >
              Close Tab
            </button>
          ) : (
            <>
              <button
                type="button"
                className="icon-btn danger"
                disabled={isSaving}
                onClick={onDiscardAndExit}
              >
                Don&apos;t Save
              </button>
              <button
                type="button"
                className="icon-btn primary"
                disabled={isSaving}
                autoFocus
                onClick={onSaveAndExit}
              >
                {primaryLabel}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
