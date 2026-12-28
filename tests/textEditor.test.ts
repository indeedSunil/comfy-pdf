import { describe, expect, it } from 'vitest';
import { TextSelection, type EditorState } from 'prosemirror-state';
import { undo } from 'prosemirror-history';
import { applyFormat, editorContent, editorState, selectionStyle } from '../src/components/textEditor';
import { readTextRuns, textStyle } from '../src/core/textRuns';
import type { TextAnnotation } from '../src/types/annotations';

const annot: TextAnnotation = {
  id: 'a', type: 'text', pageIndex: 0, createdByApp: true, x: 72, y: 700, width: 220,
  fontSize: 14, fontFamily: 'sans', color: '#121212', bold: false, italic: false, underline: false,
  text: 'one two three',
};
const base = textStyle(annot);
function select(state: EditorState, start: number, end = start) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, start + 1, end + 1)));
}

describe('Text formatting', () => {
  it('preserves overlapping styles and selections across operations, undo and reopen', () => {
    let state = select(editorState(annot), 4, 7);
    state = state.apply(applyFormat(state, base, { bold: true, fontSize: 22 }));
    state = select(state, 4, 13);
    state = state.apply(applyFormat(state, base, { italic: true, color: '#AA2222' }));
    const change = editorContent(state, base);
    expect(change.runs).toEqual([
      { end: 4, style: base },
      { end: 7, style: { ...base, bold: true, fontSize: 22, italic: true, color: '#AA2222' } },
      { end: 13, style: { ...base, italic: true, color: '#AA2222' } },
    ]);
    expect(selectionStyle(state, base)).toMatchObject({ bold: false, italic: true, mixedSize: true });
    expect(editorContent(editorState({ ...annot, ...change }), base)).toEqual(change);
    undo(state, tr => { state = state.apply(tr); });
    expect(editorContent(state, base).runs?.[1].style).toEqual({ ...base, bold: true, fontSize: 22 });
  });

  it('only changes future typing at a caret and merges equal runs on deletion', () => {
    let state = select(editorState(annot), 3);
    state = state.apply(applyFormat(state, base, { underline: true, fontFamily: 'mono' }));
    expect(editorContent(state, base).runs).toBeUndefined();
    state = state.apply(state.tr.insertText(' 🌱\n'));
    expect(editorContent(state, base).runs).toEqual([
      { end: 3, style: base },
      { end: 7, style: { ...base, underline: true, fontFamily: 'mono' } },
      { end: 17, style: base },
    ]);
    state = select(state, 3, 7);
    state = state.apply(state.tr.deleteSelection());
    expect(editorContent(state, base)).toEqual({ ...base, text: annot.text, runs: undefined });
  });

  it('keeps a large multiline paste and styles precisely the selected range', () => {
    const pasted = 'long line\n\n'.repeat(20000) + 'x'.repeat(10000);
    let state = editorState({ ...annot, text: '' });
    state = state.apply(state.tr.insertText(pasted));
    state = select(state, 3000, 150000);
    state = state.apply(applyFormat(state, base, { bold: true }));
    const content = editorContent(state, base);
    expect(content.text).toEqual(pasted);
    expect(content.runs?.map(({ end, style }) => [end, style.bold])).toEqual([
      [3000, false], [150000, true], [pasted.length, false],
    ]);
  });

  it('ignores invalid file styles and incomplete or split Unicode ranges', () => {
    for (const value of [
      [null], [{ end: 1, style: base }], [{ end: 3, style: base }],
      [{ end: 2, style: { ...base, color: 'url(x)' } }],
      [{ end: 2, style: { ...base, fontSize: 0 } }],
      [{ end: 2, style: { ...base, fontFamily: 'inherited' } }],
    ]) expect(readTextRuns('🌱', value)).toBeUndefined();
  });
});
