import { grepRequest, findGrepCandidates } from '../../lib/grep-search.mjs';

const resultLimit = 500;
const byteLimit = 4 * 1024 * 1024;
const basename = filename => filename.split('/').at(-1);

export async function searchDevice(storage, request, cwd, resolve, signal) {
  const options = grepRequest(request, { cwd, resolve });
  const state = { matches: [], skipped: 0, truncated: false, engine: options.pattern ? 'PCRE2 (device)' : 'find' };
  if (signal.aborted) return state;
  const worker = options.pattern ? new Worker(new URL('./grep-worker.js', import.meta.url), { type: 'module' }) : null;
  let receive;
  function cancel() { worker?.terminate(); receive?.reject(signal.reason); }
  signal.addEventListener('abort', cancel, { once: true });
  function match(data, transfer = []) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      receive = { reject };
      worker.onmessage = ({ data }) => { receive = null; if (data.error) reject(new Error(data.error)); else resolve(data.matches); };
      worker.onerror = event => { receive = null; reject(new Error(event.message || 'The device could not start PCRE2.')); };
      worker.postMessage(data, transfer);
    });
  }
  const cached = new Map();
  const adapter = {
    basename,
    async stat(filename, explicit) {
      const existing = cached.get(filename);
      cached.delete(filename);
      const stat = !explicit && existing ? existing : await storage.stat(filename);
      return stat && { ...stat, path: filename, descend: true };
    },
    async *list(filename) {
      for (const child of await storage.list(filename)) {
        cached.set(child.path, child);
        yield child.path;
      }
    },
  };
  function add(entry, details) {
    if (state.matches.length >= resultLimit) { state.truncated = true; return; }
    state.matches.push({ path: entry.path, directory: entry.directory, ...details });
  }
  const pathFromCwd = filename => {
    const a = options.cwd.split('/').filter(Boolean);
    const b = filename.split('/').filter(Boolean);
    let start = 0;
    while (start < a.length && a[start] === b[start]) start++;
    return [...Array(a.length - start).fill('..'), ...b.slice(start)].join('/') || '.';
  };
  async function filterPaths(batch) {
    if (!options.pattern) {
      for (const entry of batch) add(entry);
      return;
    }
    for (const index of await match({ paths: batch.map(entry => pathFromCwd(entry.path)) })) add(batch[index]);
  }
  try {
    if (worker) await match({ pattern: options.pattern, ignoreCase: options.ignoreCase });
    const candidates = await findGrepCandidates(options, adapter, state, signal, 10_000);
    let batch = [];
    for await (const entry of candidates) {
      if (options.mode === 'contents') {
        if (entry.size > byteLimit) { state.skipped++; continue; }
        let bytes;
        try { bytes = await storage.read(entry.path); } catch { state.skipped++; continue; }
        if (bytes.length > byteLimit) { state.skipped++; continue; }
        for (const row of await match({ bytes, limit: resultLimit - state.matches.length }, [bytes.buffer])) add(entry, row);
      } else {
        batch.push(entry);
        if (batch.length === 64) { await filterPaths(batch); batch = []; }
      }
    }
    if (!signal.aborted && batch.length) await filterPaths(batch);
    const { scanLimitReached, ...result } = state;
    return { ...result, truncated: result.truncated || scanLimitReached };
  } finally {
    signal.removeEventListener('abort', cancel);
    worker?.terminate();
  }
}
