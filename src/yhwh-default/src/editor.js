import { EditorView, keymap, lineNumbers, highlightActiveLine, dropCursor, rectangularSelection } from '@codemirror/view';
import { EditorState, Compartment, Prec } from '@codemirror/state';
import { minimalSetup } from 'codemirror';
import { HighlightStyle, syntaxHighlighting, bracketMatching, indentUnit, foldGutter, foldKeymap } from '@codemirror/language';
import { markdownCommands } from '../../lib/markdown-edits.mjs';
import { formatText } from '../../lib/format-text.mjs';
export { formatText };
import { languages, description } from '../../lib/editor-language.mjs';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { indentWithTab, insertTab } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { liveMarkdown, wikiLinks } from './live-markdown.js';
import { dictionaryNote, headingID, wikiPattern, wikiReference } from '../../lib/wiki-link.mjs';
import { highlightTree, tags } from '@lezer/highlight';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import './editor.css';

const escapeAttribute = value => value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
const wikiAnchor = token => `<a class="internal-link" href="${escapeAttribute(token.href)}">${escapeAttribute(token.label)}</a>`;
marked.use({ renderer: {
  checkbox({ checked }) {
    return `<span class="reading-task" role="checkbox" aria-disabled="true" aria-checked="${checked}">${checked ? '☑' : '☐'}</span> `;
  },
}, extensions: [{
  name: 'wikilink', level: 'inline', start: text => text.indexOf('[['),
  tokenizer(text) {
    const match = wikiPattern.exec(text);
    const link = match && wikiReference(match[1]);
    if (link) return { type: 'wikilink', raw: match[0], ...link };
  },
  renderer: wikiAnchor,
}] });
export function renderDictionary(text) {
  const note = dictionaryNote(text);
  if (!note) return null;
  const senses = note.senses.map(({ words, primitive, scope }) => {
    const body = primitive ? '<span aria-label="Primitive">∎</span>' : words.map(wikiAnchor).join(' ');
    const badge = scope ? ` <span class="dictionary-scope" aria-label="Scope: ${escapeAttribute(scope)}">${escapeAttribute(scope)}</span>` : '';
    return `<p class="dictionary-sense">${body}${badge}</p>`;
  });
  const heading = escapeAttribute(note.heading);
  return `<h1 id="${escapeAttribute(headingID(note.heading))}">${heading}</h1>${senses.join('')}`;
}

export function renderMarkdown(text, filename, context) {
  if (context === 'document') text = text.slice(markdownProperties(text).length);
  const template = document.createElement('template');
  const forbidden = ['style', 'input', 'form'], attributes = ['style'];
  if (context === 'chat') {
    forbidden.push('button', 'img', 'picture', 'video', 'audio', 'source', 'svg', 'math');
    attributes.push('id', 'name', 'class', 'autofocus', 'tabindex', 'contenteditable', 'download', 'ping', 'target');
  }
  template.innerHTML = DOMPurify.sanitize(marked.parse(text), { FORBID_TAGS: forbidden, FORBID_ATTR: attributes, ALLOW_DATA_ATTR: context !== 'chat' });
  if (context === 'chat') return template.innerHTML;
  const ids = new Set();
  for (const heading of template.content.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const base = headingID(heading.textContent);
    let id = base, index = 1;
    while (ids.has(id)) id = base + '-' + index++;
    if (id) { heading.id = id; ids.add(id); }
  }
  for (const video of template.content.querySelectorAll('video')) video.tabIndex = 0;
  if (filename) {
    const normalized = filename.replace(/\\/g, '/');
    const base = window.yhwh?.fileURL?.(normalized) || `file://${normalized.startsWith('/') ? '' : '/'}${encodeURI(normalized).replace(/#/g, '%23').replace(/\?/g, '%3F')}`;
    for (const image of template.content.querySelectorAll('img[src]')) {
      const source = image.getAttribute('src');
      if (!/^[a-z][\w+.-]*:/i.test(source)) image.src = new URL(source, base).href;
    }
  }
  return template.innerHTML;
}

export function sectionTarget(container, fragments) {
  const [last] = fragments.slice(-1);
  if (fragments.length === 1) {
    for (const id of new Set([last, headingID(last)])) {
      if (!id) continue;
      const target = container.querySelector('#' + CSS.escape(id));
      if (target) return target;
    }
    return null;
  }
  const path = fragments.map(headingID);
  const parents = [];
  for (const heading of container.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const level = Number(heading.tagName[1]);
    while (parents.length && parents.at(-1).level >= level) parents.pop();
    parents.push({ name: headingID(heading.textContent), level });
    if (parents.length >= path.length
        && parents.slice(-path.length).every(({ name }, index) => name === path[index])) return heading;
  }
  return null;
}

function markdownProperties(text) {
  const block = /^---[ \t]*\r?\n((?:[\s\S]*?\n)?)---[ \t]*(?:\r?\n|$)/.exec(text.slice(0, 8192));
  return block && /^[\w-]+[ \t]*:/m.test(block[1]) ? block[0] : '';
}

export function applyDocumentStyle(element, text) {
  const properties = markdownProperties(text);
  const classes = /^cssclasses[ \t]*:([^\n]*(?:\n[ \t]*-[ \t]+[^\n]*)*)/m.exec(properties)?.[1] || '';
  const settings = new Set(classes.match(/[\w-]+/g));
  element.classList.toggle('font-serif', settings.has('font-serif'));
  element.classList.toggle('font-mono', settings.has('font-mono') || settings.has('monospace'));
  element.classList.toggle('large-text', settings.has('large-text'));
}

const language = new Compartment(), presentation = new Compartment();
const markdownHeadings = HighlightStyle.define([1, 2, 3, 4, 5, 6].map(level => ({
  tag: tags['heading' + level], class: 'cm-header-' + level,
})), { scope: markdownLanguage });
const syntax = HighlightStyle.define([
  { tag: tags.comment, class: 'syntax-comment' },
  { tag: [tags.meta, tags.documentMeta, tags.processingInstruction], class: 'syntax-meta' },
  { tag: tags.quote, class: 'syntax-quote' },
  { tag: [tags.punctuation, tags.separator, tags.bracket], class: 'syntax-punctuation' },
  { tag: [tags.keyword, tags.modifier, tags.operatorKeyword], class: 'syntax-keyword' },
  { tag: tags.operator, class: 'syntax-operator' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.color, tags.unit, tags.changed], class: 'syntax-value' },
  { tag: [tags.string, tags.character, tags.attributeValue, tags.inserted], class: 'syntax-string' },
  { tag: tags.propertyName, class: 'syntax-property' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName, tags.namespace], class: 'syntax-function' },
  { tag: [tags.special(tags.variableName), tags.macroName, tags.regexp, tags.escape], class: 'syntax-special' },
  { tag: [tags.typeName, tags.className, tags.attributeName, tags.annotation], class: 'syntax-type' },
  { tag: tags.tagName, class: 'syntax-tag' },
  { tag: [tags.deleted, tags.invalid], class: 'syntax-error' },
  { tag: [tags.link, tags.url], class: 'syntax-link' },
  { tag: tags.monospace, class: 'md-inline-code' },
  { tag: tags.strong, class: 'syntax-bold' },
  { tag: tags.emphasis, class: 'syntax-italic' },
  { tag: tags.strikethrough, class: 'syntax-strike' },
]);

const editorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--write-ink)', background: 'transparent', fontSize: 'var(--document-font-size)' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--document-font)', lineHeight: 'var(--document-leading)' },
  '.cm-content': { padding: 'var(--document-top) 0 84px', maxWidth: 'var(--document-width)', margin: '0 auto', minHeight: '100%', caretColor: 'var(--write-blue)' },
  '.cm-line': { padding: '0 var(--document-gutter)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 6px 0 10px' },
  '.cm-gutters': { background: 'var(--write-toolbar)', color: 'var(--write-muted)', border: 'none', fontSize: '.8em' },
  '.cm-activeLineGutter, .cm-activeLine': { background: 'var(--write-active)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--write-blue)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { background: 'var(--write-selection) !important' },
  '.cm-selectionMatch, .cm-searchMatch': { backgroundColor: 'var(--write-match)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--write-selected-match)' },
  '.cm-matchingBracket': { backgroundColor: 'var(--write-match)', outline: '1px solid var(--write-muted)' },
  '.cm-panels, .cm-tooltip': { background: 'var(--write-toolbar)', color: 'var(--write-ink)', borderColor: 'var(--write-line)' },
  '.cm-search input, .cm-search button': { background: 'var(--write-paper)', color: 'var(--write-ink)', border: '1px solid var(--write-line)', borderRadius: '4px' },
}, { dark: true });

const markdownKeys = Prec.high(keymap.of(markdownCommands));

const markdownSupport = markdown({ base: markdownLanguage, codeLanguages: languages, extensions: wikiLinks });
export async function loadEditorLanguage(name) {
  if (name === 'markdown') return markdownSupport;
  return description(name)?.load();
}

export function highlightMarkdownBlocks(container) {
  let budget = 250000;
  for (const block of container.querySelectorAll('pre > code[class]')) {
    const name = [...block.classList].find(value => value.startsWith('language-'))?.slice(9);
    if (!name) continue;
    const text = block.textContent;
    if (text.length > 50000 || text.length > budget) continue;
    budget -= text.length;
    loadEditorLanguage(name).then(support => {
      if (!support || !block.isConnected) return;
      const output = document.createDocumentFragment();
      let position = 0;
      highlightTree(support.language.parser.parse(text), syntax, (from, to, classes) => {
        if (position < from) output.append(text.slice(position, from));
        const token = document.createElement('span');
        token.className = classes;
        token.textContent = text.slice(from, to);
        output.append(token);
        position = to;
      });
      if (position < text.length) output.append(text.slice(position));
      block.replaceChildren(output);
    }).catch(() => {}); // The rendered code stays readable if a language fails to load.
  }
}

function languageExtensions(name, support) {
  const indentation = indentUnit.of(['markdown', 'makefile'].includes(name) ? '\t' : '    ');
  return [support || [], indentation, name === 'markdown' ? [syntaxHighlighting(markdownHeadings), markdownKeys] : []];
}

function presentationExtensions(name, mode, follow) {
  if (name === 'markdown') return liveMarkdown(follow, mode === 'live');
  return [lineNumbers(), name === 'plain' ? [] : foldGutter()];
}

export async function createEditor(parent, file, changed, cursor, follow) {
  const support = await loadEditorLanguage(file.language);
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc: file.content.replace(/\r\n/g, '\n'), extensions: [
      minimalSetup, editorTheme, syntaxHighlighting(syntax), EditorView.lineWrapping,
      EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(4),
      rectangularSelection(), dropCursor(), highlightActiveLine(), bracketMatching(), highlightSelectionMatches(),
      EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', 'aria-label': 'Document editor' }),
      keymap.of([{ ...indentWithTab, run: target => target.state.selection.ranges.every(range => range.empty)
        && target.state.facet(indentUnit) === '\t' ? insertTab(target) : indentWithTab.run(target) }, ...searchKeymap, ...foldKeymap]),
      language.of(languageExtensions(file.language, support)), presentation.of(presentationExtensions(file.language, file.mode, follow)),
      EditorView.updateListener.of(update => {
        if (update.docChanged) changed(view.state.doc.toString());
        if (update.selectionSet || update.docChanged) { const pos = view.state.selection.main.head; const line = view.state.doc.lineAt(pos); cursor(line.number, pos - line.from + 1); }
      }),
    ] }),
  });
  return view;
}

export function setEditorMode(view, name, mode, follow) {
  view.dispatch({ effects: presentation.reconfigure(presentationExtensions(name, mode, follow)) });
}

export function setLanguage(view, name, mode, follow, support) {
  view.dispatch({ effects: [
    language.reconfigure(languageExtensions(name, support)),
    presentation.reconfigure(presentationExtensions(name, mode, follow)),
  ] });
}
