import { formatFileSize } from '../core/pdfMetadata';

export interface LoadingProgressState {
  fileName: string;
  stage: string;
  sizeBytes?: number;
  percent?: number;
}

interface LoadingOverlayProps {
  state: LoadingProgressState;
}

export function LoadingOverlay({ state }: LoadingOverlayProps) {
  const percent =
    typeof state.percent === 'number' && Number.isFinite(state.percent) && state.percent > 0
      ? Math.min(100, Math.round(state.percent))
      : null;

  return (
    <div className="loading-overlay" role="status" aria-live="polite">
      <div className="loading-card">
        <div className="loading-book" aria-hidden="true">
          <span className="book-leaf" />
          <span className="book-leaf" />
          <span className="book-leaf" />
        </div>
        <div className="loading-info">
          <div className="loading-filename" title={state.fileName}>
            {state.fileName}
          </div>
          <div className="loading-stage">
            <span>{state.stage}</span>
            {state.sizeBytes !== undefined && state.sizeBytes > 0 && (
              <span className="loading-size">{formatFileSize(state.sizeBytes)}</span>
            )}
            {percent !== null && <span className="loading-percent">{percent}%</span>}
          </div>
          <div className="loading-bar-track">
            <div
              className={`loading-bar-fill ${percent !== null ? 'determinate' : 'indeterminate'}`}
              style={percent !== null ? { width: `${percent}%` } : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
