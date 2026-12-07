import { checkFilename, checkRenames, substituteNames } from './sed-renames.mjs';
import './sed-panel.css';

function previewNames(names, pattern, replacement, flags) {
  const url = URL.createObjectURL(new Blob([
    `self.onmessage = ({data}) => {
      try { self.postMessage({names: (${substituteNames.toString()})(...data)}); }
      catch (error) { self.postMessage({error: error.message}); }
    };`,
  ], { type: 'text/javascript' }));
  let worker;
  try { worker = new Worker(url); } catch (error) { URL.revokeObjectURL(url); throw error; }
  let timer, finish;
  const result = new Promise((resolve, reject) => {
    finish = (message, output) => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      if (message) reject(new Error(message));
      else resolve(output);
    };
    worker.onmessage = ({ data }) => finish(data.error, data.names);
    worker.onerror = () => finish('Could not start the regex preview.');
    timer = setTimeout(() => finish('This regex took too long. Try a simpler pattern.'), 1200);
    worker.postMessage([names, pattern, replacement, flags]);
  });
  return { result, cancel: () => finish('Preview cancelled.') };
}

export function showSed({ panel, paths, list, move, basename, parent, join, within, displayPath, platform, notice = () => {} }) {
  panel.innerHTML = `<form class="sed-form">
    <div class="file-tool-fields">
      <label>Regex<input name="pattern" placeholder="e.g. ^draft-" autocomplete="off" spellcheck="false"></label>
      <label>Replace with<input name="replacement" placeholder="Leave empty to remove the match" autocomplete="off" spellcheck="false"></label>
    </div>
    <div class="file-tool-options">
      <label><input name="global" type="checkbox"> Replace all <code>g</code></label>
      <label><input name="ignoreCase" type="checkbox"> Ignore case <code>I</code></label>
    </div>
    <details class="sed-options"><summary>Substitution syntax</summary>
      <p>Use a JavaScript regex. In the replacement, <code>&amp;</code> inserts the match and <code>\\1</code> through <code>\\9</code> insert capture groups.</p>
    </details>
    <div class="sed-preview" hidden>
      <table><thead><tr><th scope="col">Before</th><th scope="col">After</th></tr></thead><tbody></tbody></table>
    </div>
    <div class="file-tool-footer">
      <p role="status"></p><button type="button" data-check hidden>Refresh preview</button>
      <button class="primary" type="submit" disabled>Rename</button>
    </div>
  </form>`;
  const form = panel.querySelector('form');
  const fields = form.elements;
  const preview = form.querySelector('.sed-preview');
  const tbody = preview.querySelector('tbody');
  const report = form.querySelector('[role="status"]');
  const apply = form.querySelector('[type="submit"]');
  const check = form.querySelector('[data-check]');
  const inputs = [...form.querySelectorAll('input')];
  let scope = [], items = [], timer, revision = 0, cancel, committing = false, disposed = false;
  const messageFor = error => error.message.replace(/^Error invoking remote method '[^']+': Error: /, '');

  function drawRows(rows) {
    const multiFolder = new Set(rows.map(row => parent(row.source))).size > 1;
    const fragment = document.createDocumentFragment();
    for (const { source, before, after } of rows) {
      const row = document.createElement('tr');
      if (before === after) row.className = 'sed-unchanged';
      for (const name of [before, after]) {
        const cell = row.insertCell();
        if (multiFolder && row.cells.length === 1) {
          const folder = document.createElement('small');
          folder.textContent = displayPath(parent(source));
          folder.title = parent(source);
          cell.append(folder);
        }
        const filename = document.createElement('code');
        filename.textContent = name;
        cell.append(filename);
      }
      fragment.append(row);
    }
    tbody.replaceChildren(fragment);
    preview.hidden = rows.length === 0;
  }

  function invalidate() {
    revision++;
    clearTimeout(timer);
    cancel?.();
    cancel = null;
    items = [];
    apply.disabled = true;
  }

  function queuePreview() {
    invalidate();
    check.hidden = true;
    const version = revision;
    drawRows([]);
    if (!scope.length || !fields.pattern.value) {
      report.textContent = scope.length ? 'Enter a regex to preview names.' : 'Select files or folders to rename.';
      return;
    }
    report.textContent = 'Checking preview…';
    timer = setTimeout(async () => {
      try {
        const names = scope.map(basename);
        const flags = (fields.global.checked ? 'g' : '') + (fields.ignoreCase.checked ? 'i' : '');
        const work = previewNames(names, fields.pattern.value, fields.replacement.value, flags);
        cancel = work.cancel;
        const after = await work.result;
        if (version !== revision) return;
        cancel = null;
        const rows = scope.map((source, index) => ({ source, before: names[index], after: after[index] }));
        drawRows(rows);
        const changed = rows.filter(row => row.before !== row.after).map(({ source, after }) => {
          checkFilename(after, platform);
          return { source, destination: join(parent(source), after) };
        });
        if (changed.length) await checkRenames(changed, { list, basename, parent, join, within, platform });
        if (version !== revision) return;
        items = changed;
        apply.disabled = !items.length;
        report.textContent = items.length ? `${items.length} of ${scope.length} will be renamed.` : 'No names would change.';
      } catch (error) {
        if (version === revision) {
          cancel = null;
          report.textContent = messageFor(error);
        }
      }
    }, 100);
  }
  function updatePaths(next) {
    const unique = [...new Set(next)];
    if (unique.length === scope.length && unique.every((path, index) => scope[index] === path)) return;
    scope = unique;
    if (!committing && !disposed) queuePreview();
  }
  form.addEventListener('input', queuePreview);
  form.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('input')) event.preventDefault();
  });
  check.addEventListener('click', queuePreview);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (committing || !items.length) return;
    const confirmed = items;
    committing = true;
    invalidate();
    for (const input of inputs) input.disabled = true;
    report.textContent = 'Renaming…';
    try {
      await move(confirmed);
      if (disposed) return;
      fields.pattern.value = '';
      drawRows([]);
      report.textContent = confirmed.length === 1 ? 'Renamed 1 item.' : `Renamed ${confirmed.length} items.`;
    } catch (error) {
      if (disposed) notice(messageFor(error));
      else {
        report.textContent = messageFor(error);
        check.hidden = false;
      }
    } finally {
      committing = false;
      for (const input of inputs) input.disabled = false;
    }
  });
  updatePaths(paths);
  if (!scope.length) queuePreview();
  return { updatePaths, dispose() { disposed = true; invalidate(); } };
}
