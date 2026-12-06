import { EditorSelection } from '@codemirror/state';
import { syntaxTree } from '@codemirror/language';

function toggleMarkdownEmphasis(view, marker, nodeName) {
  const { state } = view, tree = syntaxTree(state), removed = new Set();
  const edit = state.changeByRange(range => {
    const { from, to } = range;
    for (let node = tree.resolveInner(from, 1); node; node = node.parent) {
      if (node.name !== nodeName || node.to < to) continue;
      const [open, close] = node.getChildren('EmphasisMark');
      if (!open || !close) continue;
      const whole = from === node.from && to === node.to;
      let contents = from === open.to && to === close.from;
      const nested = node.getChild(nodeName === 'Emphasis' ? 'StrongEmphasis' : 'Emphasis');
      if (nested?.from === open.to && nested.to === close.from) {
        const [innerOpen, innerClose] = nested.getChildren('EmphasisMark');
        contents ||= from === innerOpen?.to && to === innerClose?.from;
      }
      const inside = range.empty && from >= open.to && to <= close.from;
      if (!whole && !contents && !inside) continue;
      if (removed.has(node.from)) return { range };
      removed.add(node.from);
      const changes = state.changes([{ from: open.from, to: open.to }, { from: close.from, to: close.to }]);
      return { changes, range: range.map(changes) };
    }
    const left = from - marker.length, right = to + marker.length;
    if (range.empty && left >= 0 && state.sliceDoc(left, right) === marker + marker) {
      return { changes: { from: left, to: right }, range: EditorSelection.cursor(left) };
    }
    const span = EditorSelection.range(range.anchor + marker.length, range.head + marker.length);
    return {
      changes: { from, to, insert: marker + state.sliceDoc(from, to) + marker },
      range: span,
    };
  });
  view.dispatch({ ...edit, scrollIntoView: true, userEvent: 'input' });
  return true;
}

export function insertMarkdownLink(view) {
  const { state } = view;
  view.dispatch({ ...state.changeByRange(({ from, to }) => {
    const label = state.sliceDoc(from, to);
    const insert = '[' + label + ']()';
    return { changes: { from, to, insert }, range: EditorSelection.cursor(label ? from + insert.length - 1 : from + 1) };
  }), scrollIntoView: true, userEvent: 'input' });
  return true;
}

function toggleMarkdownQuote(view) {
  const { state } = view, lines = new Set();
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number;
    const last = state.doc.lineAt(range.empty ? range.to : range.to - 1).number;
    for (let line = first; line <= last; line++) lines.add(line);
  }
  const quote = /^([ \t]{0,3})> ?/;
  const selected = [...lines].sort((a, b) => a - b).map(number => state.doc.line(number));
  const unwrap = selected.every(line => quote.test(line.text));
  const changes = selected.map(({ from, text }) => {
    const existing = quote.exec(text);
    return unwrap ? { from: from + existing[1].length, to: from + existing[0].length } : { from, insert: '> ' };
  });
  view.dispatch({ changes, scrollIntoView: true, userEvent: 'input' });
  return true;
}

export const markdownCommands = [
  { key: 'Mod-b', run: view => toggleMarkdownEmphasis(view, '**', 'StrongEmphasis') },
  { key: 'Mod-i', run: view => toggleMarkdownEmphasis(view, '*', 'Emphasis') },
  { key: 'Mod-k', run: insertMarkdownLink },
  { key: 'Mod-Shift-c', run: view => {
    // Keep fences on their own lines even when a selection starts mid-line.
    const { state } = view;
    view.dispatch({ ...state.changeByRange(({ from, to }) => {
      const before = (state.doc.lineAt(from).from === from ? '' : '\n') + '```\n';
      const after = '\n```' + (state.doc.lineAt(to).to === to ? '' : '\n');
      return { changes: { from, to, insert: before + state.sliceDoc(from, to) + after }, range: EditorSelection.range(from + before.length, to + before.length) };
    }), scrollIntoView: true, userEvent: 'input' });
    return true;
  } },
  { key: 'Mod-Shift-q', run: toggleMarkdownQuote },
];

