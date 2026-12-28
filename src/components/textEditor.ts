import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { Schema, type Mark, type Node } from 'prosemirror-model';
import { EditorState, Plugin, TextSelection, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { resolveMarginTextColor } from '../core/preferences';
import { textRuns, textStyle } from '../core/textRuns';
import { TEXT_FONT_STACKS, type TextAnnotation, type TextRun, type TextStyleConfig } from '../types/annotations';

export function runStyle(style: TextStyleConfig) {
  return {
    fontFamily: TEXT_FONT_STACKS[style.fontFamily],
    fontSize: `calc(${style.fontSize}px * var(--text-zoom))`,
    fontWeight: style.bold ? '700' : '400',
    fontStyle: style.italic ? 'italic' : 'normal',
    textDecoration: style.underline ? 'underline' : 'none',
    '--ink': style.color,
    '--dark-margin-ink': resolveMarginTextColor(style.color, 'dark'),
    '--light-margin-ink': resolveMarginTextColor(style.color, 'light'),
  };
}

// One pre-wrapped block keeps all offsets in the same units as /Contents.
// Only a style mark is allowed, even when the clipboard contains rich HTML.
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph' },
    paragraph: { content: 'text*', whitespace: 'pre', toDOM: () => ['div', 0] },
    text: { inline: true },
  },
  marks: {
    format: {
      attrs: { style: {} },
      toDOM(mark) {
        const span = document.createElement('span');
        span.className = 'text-run';
        for (const [key, value] of Object.entries(runStyle(mark.attrs.style))) {
          if (key.startsWith('--')) span.style.setProperty(key, value);
          else Object.assign(span.style, { [key]: value });
        }
        return span;
      },
    },
  },
});

function formatMark(style: TextStyleConfig) {
  return schema.mark('format', { style });
}

function markStyle(marks: readonly Mark[], fallback: TextStyleConfig): TextStyleConfig {
  return marks[0]?.attrs.style ?? fallback;
}

export function editorState(annot: TextAnnotation) {
  const nodes: Node[] = [];
  let start = 0;
  for (const { end, style } of textRuns(annot)) {
    if (end > start) nodes.push(schema.text(annot.text.slice(start, end), [formatMark(style)]));
    start = end;
  }
  const doc = schema.node('doc', null, schema.node('paragraph', null, nodes));
  // A newly created or cleared paragraph has no marks to inherit on input.
  const defaultMark = formatMark(textStyle(annot));
  const ensureStyle = new Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some(tr => tr.docChanged)) return;
      const tr = state.tr;
      state.doc.firstChild!.forEach((node, offset) => {
        if (!node.marks.length) tr.addMark(offset + 1, offset + 1 + node.nodeSize, defaultMark);
      });
      return tr.docChanged ? tr : undefined;
    },
  });
  return EditorState.create({
    doc, selection: TextSelection.create(doc, 1), plugins: [history(), ensureStyle],
  });
}

export function editorContent(state: EditorState, fallback: TextStyleConfig) {
  const runs: TextRun[] = [];
  const parts: string[] = [];
  state.doc.firstChild!.forEach((node, offset) => {
    parts.push(node.text!);
    runs.push({ end: offset + node.nodeSize, style: markStyle(node.marks, fallback) });
  });
  return {
    ...textStyle(runs.length === 1 ? runs[0].style : fallback),
    text: parts.join(''),
    runs: runs.length > 1 ? runs : undefined,
  };
}

export type SelectionStyle = TextStyleConfig & {
  mixedFamily?: boolean;
  mixedSize?: boolean;
  mixedColor?: boolean;
};

export function selectionStyle(state: EditorState, fallback: TextStyleConfig): SelectionStyle {
  const { $from, from, to, empty } = state.selection;
  if (empty) return markStyle(state.storedMarks ?? $from.marks(), fallback);
  let value: SelectionStyle | undefined;
  state.doc.nodesBetween(from, to, node => {
    if (!node.isText) return;
    const style = markStyle(node.marks, fallback);
    if (!value) value = textStyle(style);
    if (style.fontFamily !== value.fontFamily) value.mixedFamily = true;
    if (style.fontSize !== value.fontSize) value.mixedSize = true;
    if (style.color !== value.color) value.mixedColor = true;
    value.bold &&= style.bold;
    value.italic &&= style.italic;
    value.underline &&= style.underline;
  });
  return value ?? fallback;
}

export function applyFormat(state: EditorState, fallback: TextStyleConfig, patch: Partial<TextStyleConfig>) {
  const { from, to, empty } = state.selection;
  const tr = closeHistory(state.tr);
  if (empty) {
    return tr.setStoredMarks([formatMark({ ...selectionStyle(state, fallback), ...patch })]);
  }
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    const mark = formatMark({ ...markStyle(node.marks, fallback), ...patch });
    tr.addMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), mark);
  });
  return tr;
}

export function createTextEditor(
  host: HTMLElement,
  annot: TextAnnotation,
  dispatch: (view: EditorView, transaction: Transaction) => void,
  format: (key: 'bold' | 'italic' | 'underline') => void
) {
  return new EditorView(host, {
    state: editorState(annot),
    attributes: {
      class: 'text-annot-editor', role: 'textbox', 'aria-label': 'Annotation text',
      'aria-multiline': 'true', 'aria-placeholder': 'Type text…',
    },
    dispatchTransaction(this: EditorView, tr) { dispatch(this, tr); },
    handleDOMEvents: {
      paste(view, event) {
        if (!event.clipboardData) return false;
        event.preventDefault();
        const text = event.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\0/g, '');
        if (text) view.dispatch(closeHistory(view.state.tr).insertText(text).scrollIntoView());
        return true;
      },
      drop(_view, event) {
        // Never import arbitrary HTML or embedded objects into a PDF text box.
        event.preventDefault();
        return true;
      },
    },
    handleKeyDown(view, event) {
      if (event.isComposing) return false;
      if (event.key === 'Enter') {
        view.dispatch(view.state.tr.insertText('\n').scrollIntoView());
        return true;
      }
      if (!event.ctrlKey && !event.metaKey) return false;
      const key = event.key.toLowerCase();
      if (key === 'b' || key === 'i' || key === 'u') {
        format(key === 'b' ? 'bold' : key === 'i' ? 'italic' : 'underline');
        return true;
      }
      if (key === 'z' || key === 'y') {
        const command = key === 'y' || event.shiftKey ? redo : undo;
        command(view.state, view.dispatch);
        return true;
      }
      return false;
    },
  });
}
