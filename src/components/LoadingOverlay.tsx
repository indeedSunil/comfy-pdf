import { Loader2 } from 'lucide-react';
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
  const hasPercent =
    typeof state.percent === 'number' && Number.isFinite(state.percent) && state.percent > 0;

  return (
    <div className="loading-overlay" role="status" aria-live="polite">
      <div className="loading-card">
        <div className="loading-spinner-wrap" aria-hidden="true">
          <Loader2 size={22} className="loading-spinner" />
        </div>
        <div className="loading-info">
          <div className="loading-filename" title={state.fileName}>
            {state.fileName}
          </div>
          <div className="loading-stage">
            <span>{state.stage}</span>
            {state.sizeBytes !== undefined && state.sizeBytes > 0 && (
              <span className="loading-size">• {formatFileSize(state.sizeBytes)}</span>
            )}
          </div>
          <div className="loading-bar-track">
            <div
              className={`loading-bar-fill ${hasPercent ? 'determinate' : 'indeterminate'}`}
              style={hasPercent ? { width: `${Math.min(100, Math.max(6, state.percent!))}%` } : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
