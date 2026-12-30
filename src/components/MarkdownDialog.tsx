import { useMemo, useState } from 'react';
import { markdownContent } from '../core/markdown';
import type { TextAnnotation } from '../types/annotations';
import { EditorDialog } from './PaperDialog';
import { runStyle } from './textEditor';

export function MarkdownDialog({
  annot,
  onApply,
  onClose,
}: {
  annot: TextAnnotation;
  onApply: (patch: ReturnType<typeof markdownContent>) => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState(annot.markdown ?? annot.text);
  const content = useMemo(() => markdownContent(source, annot), [source, annot]);
  return (
    <EditorDialog title="Markdown" onClose={onClose}>
      <textarea
        className="markdown-input"
        aria-label="Markdown source"
        autoFocus
        value={source}
        placeholder={'# Heading\nAdd **bold**, *italic* or `code`\n- List item'}
        onChange={(e) => setSource(e.target.value)}
      />
      <div className="flyout-label">Preview</div>
      <div className="markdown-preview">
        {content.runs.map(({ style, end }, i) => (
          <span key={end} style={{ ...runStyle(style), color: style.color }}>
            {content.text.slice(content.runs[i - 1]?.end ?? 0, end)}
          </span>
        ))}
      </div>
      <footer>
        <button className="icon-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          disabled={!content.text.trim()}
          className="icon-btn primary"
          onClick={() => onApply(content)}
        >
          {annot.markdown ? 'Update text' : 'Insert text'}
        </button>
      </footer>
    </EditorDialog>
  );
}
