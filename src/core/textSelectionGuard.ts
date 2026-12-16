/**
 * Prevents WebKit2GTK / Chromium DOM text selection from jumping to select the entire PDF
 * when the pointer crosses empty whitespace inside `.textLayer` or between pages.
 *
 * Clean-room adaptation of PDF.js's `.endOfContent` selection boundary guard:
 * dynamically keeps a `user-select: none` `.endOfContent` backdrop element adjacent to the
 * active selection anchor node in DOM order while a pointer drag is active.
 */

const activeTextLayers = new Map<HTMLDivElement, HTMLDivElement>();
let globalAbortController: AbortController | null = null;

function resetTextLayerEnd(textLayer: HTMLDivElement, endDiv: HTMLDivElement): void {
  if (endDiv.parentElement !== textLayer || textLayer.lastElementChild !== endDiv) {
    textLayer.appendChild(endDiv);
  }
  endDiv.style.width = '';
  endDiv.style.height = '';
  textLayer.classList.remove('selecting');
}

function resetAllTextLayers(): void {
  for (const [textLayer, endDiv] of activeTextLayers.entries()) {
    resetTextLayerEnd(textLayer, endDiv);
  }
}

function ensureGlobalSelectionListeners(): void {
  if (globalAbortController || typeof document === 'undefined') return;
  globalAbortController = new AbortController();
  const { signal } = globalAbortController;

  let isPointerDown = false;
  let prevRange: Range | null = null;

  document.addEventListener(
    'pointerdown',
    () => {
      isPointerDown = true;
    },
    { signal, passive: true }
  );

  document.addEventListener(
    'pointerup',
    () => {
      isPointerDown = false;
      prevRange = null;
      resetAllTextLayers();
    },
    { signal, passive: true }
  );

  window.addEventListener(
    'blur',
    () => {
      isPointerDown = false;
      prevRange = null;
      resetAllTextLayers();
    },
    { signal }
  );

  document.addEventListener(
    'keyup',
    () => {
      if (!isPointerDown) {
        resetAllTextLayers();
      }
    },
    { signal }
  );

  document.addEventListener(
    'selectionchange',
    () => {
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        if (!isPointerDown) {
          prevRange = null;
          resetAllTextLayers();
        }
        return;
      }

      const intersecting = new Set<HTMLDivElement>();
      for (let i = 0; i < selection.rangeCount; i++) {
        const range = selection.getRangeAt(i);
        for (const layer of activeTextLayers.keys()) {
          try {
            if (!intersecting.has(layer) && range.intersectsNode(layer)) {
              intersecting.add(layer);
            }
          } catch {
            // Ignore detached node races
          }
        }
      }

      for (const [layer, endDiv] of activeTextLayers.entries()) {
        if (intersecting.has(layer)) {
          layer.classList.add('selecting');
        } else {
          resetTextLayerEnd(layer, endDiv);
        }
      }

      const range = selection.getRangeAt(0);
      let modifyStart = false;
      if (prevRange) {
        try {
          modifyStart =
            range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
            range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0;
        } catch {
          modifyStart = false;
        }
      }

      let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
      if (anchor && anchor.nodeType === Node.TEXT_NODE) {
        anchor = anchor.parentNode;
      }

      if (anchor instanceof HTMLElement) {
        const parentTextLayer = anchor.closest('.textLayer') as HTMLDivElement | null;
        const endDiv = parentTextLayer ? activeTextLayers.get(parentTextLayer) : undefined;
        if (parentTextLayer && endDiv && anchor.parentElement) {
          endDiv.style.width = parentTextLayer.style.width || '100%';
          endDiv.style.height = parentTextLayer.style.height || '100%';
          if (anchor !== endDiv) {
            anchor.parentElement.insertBefore(
              endDiv,
              modifyStart ? anchor : anchor.nextSibling
            );
          }
        }
      }

      prevRange = range.cloneRange();
    },
    { signal }
  );
}

export function bindTextLayerSelectionGuard(textLayerDiv: HTMLDivElement): () => void {
  const endDiv = document.createElement('div');
  endDiv.className = 'endOfContent';
  textLayerDiv.appendChild(endDiv);

  const onMouseDown = (e: MouseEvent) => {
    if (e.button === 0) {
      textLayerDiv.classList.add('selecting');
    }
  };

  const onCopy = (e: ClipboardEvent) => {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !e.clipboardData) return;
    // Strip embedded NUL bytes that some LaTeX/scanned PDF font CMap tables emit
    const cleaned = sel.toString().replace(/\0/g, '');
    e.clipboardData.setData('text/plain', cleaned);
    e.preventDefault();
  };

  textLayerDiv.addEventListener('mousedown', onMouseDown);
  textLayerDiv.addEventListener('copy', onCopy);

  activeTextLayers.set(textLayerDiv, endDiv);
  ensureGlobalSelectionListeners();

  return () => {
    textLayerDiv.removeEventListener('mousedown', onMouseDown);
    textLayerDiv.removeEventListener('copy', onCopy);
    activeTextLayers.delete(textLayerDiv);
    endDiv.remove();

    if (activeTextLayers.size === 0 && globalAbortController) {
      globalAbortController.abort();
      globalAbortController = null;
    }
  };
}
