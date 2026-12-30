import { Lexer, type MarkedToken, type Token } from 'marked';
import { textStyle } from './textRuns';
import type { TextStyleConfig, TextRun } from '../types/annotations';

// Never parse HTML into the DOM or fetch external assets. Translate the supported
// Markdown styles to the same selectable text runs used by the PDF appearance.
export function markdownContent(markdown: string, base: TextStyleConfig) {
  const runs: TextRun[] = [];
  let text = '';
  function add(value: string, style: TextStyleConfig) {
    if (!value) return;
    text += value;
    if (runs.at(-1)?.style === style) runs[runs.length - 1].end = text.length;
    else runs.push({ end: text.length, style });
  }
  function walk(tokens: Token[], style: TextStyleConfig, block = false) {
    let first = true;
    for (const token of tokens as MarkedToken[]) {
      if (token.type === 'def' || token.type === 'space') continue;
      if (!first && block) add('\n', style);
      first = false;
      switch (token.type) {
        case 'heading':
          walk(token.tokens, {
            ...style,
            bold: true,
            fontSize: Math.min(
              144,
              Math.round(style.fontSize * [1, 2, 1.6, 1.35, 1.2, 1.1, 1][token.depth])
            ),
          });
          break;
        case 'strong':
          walk(token.tokens, { ...style, bold: true });
          break;
        case 'em':
          walk(token.tokens, { ...style, italic: true });
          break;
        case 'link':
          walk(token.tokens, { ...style, underline: true });
          break;
        case 'code':
        case 'codespan':
          add(token.text, { ...style, fontFamily: 'mono' });
          break;
        case 'blockquote':
          add('> ', style);
          walk(token.tokens, { ...style, italic: true }, true);
          break;
        case 'list':
          token.items.forEach((item, i) => {
            if (i) add('\n', style);
            add(token.ordered ? Number(token.start) + i + '. ' : '• ', style);
            walk(item.tokens, style, true);
          });
          break;
        case 'br':
          add('\n', style);
          break;
        case 'paragraph':
        case 'del':
          walk(token.tokens, style);
          break;
        case 'text':
          if (token.tokens) walk(token.tokens, style);
          else add(token.text, style);
          break;
        case 'escape':
        case 'image':
          add(token.text, style);
          break;
        default:
          add(token.raw, style);
      }
    }
  }
  walk(Lexer.lex(markdown), textStyle(base), true);
  return { markdown, text, runs };
}
