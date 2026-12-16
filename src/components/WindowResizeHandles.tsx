import {
  hasDesktopWindowControls,
  startWindowResize,
  type ResizeDirection,
} from '../core/windowControls';

interface WindowResizeHandlesProps {
  disabled?: boolean;
}

const RESIZE_ZONES: Array<{ dir: ResizeDirection; className: string }> = [
  { dir: 'North', className: 'win-resize-edge win-resize-n' },
  { dir: 'South', className: 'win-resize-edge win-resize-s' },
  { dir: 'East', className: 'win-resize-edge win-resize-e' },
  { dir: 'West', className: 'win-resize-edge win-resize-w' },
  { dir: 'NorthWest', className: 'win-resize-corner win-resize-nw' },
  { dir: 'NorthEast', className: 'win-resize-corner win-resize-ne' },
  { dir: 'SouthWest', className: 'win-resize-corner win-resize-sw' },
  { dir: 'SouthEast', className: 'win-resize-corner win-resize-se' },
];

export function WindowResizeHandles({ disabled = false }: WindowResizeHandlesProps) {
  if (disabled || !hasDesktopWindowControls()) return null;

  return (
    <>
      {RESIZE_ZONES.map((zone) => (
        <div
          key={zone.dir}
          aria-hidden="true"
          className={zone.className}
          onMouseDown={(e) => {
            if (e.button === 0) {
              e.preventDefault();
              e.stopPropagation();
              void startWindowResize(zone.dir);
            }
          }}
        />
      ))}
    </>
  );
}
