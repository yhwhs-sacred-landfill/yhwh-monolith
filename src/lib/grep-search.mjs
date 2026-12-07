const day = 24 * 60 * 60 * 1000;
const positiveNumber = value => Number.isFinite(value) && value >= 0;
const validPath = value => typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0');

export function grepRequest(request, { cwd, resolve }) {
  const { mode, pattern, paths, time, extension, minBytes, maxBytes } = request;
  if (!['path', 'contents'].includes(mode)) throw new Error('Choose a search within paths or file contents.');
  if (typeof pattern !== 'string' || pattern.length > 4096 || /[\0\r\n]/.test(pattern)) throw new Error('Use a regular expression of up to 4,096 characters on one line.');
  if (mode === 'contents' && !pattern) throw new Error('Enter a regular expression to search file contents.');
  if (paths != null && (!Array.isArray(paths) || paths.length > 10_000 || paths.some(value => !validPath(value)))) throw new Error('Choose up to 10,000 valid starting paths.');
  if (request.cwd != null && !validPath(request.cwd)) throw new Error('Choose a valid working directory.');
  const base = request.cwd ? resolve(request.cwd, cwd) : cwd;
  const roots = [...new Set(paths?.length ? paths.map(value => resolve(value, base)) : [base])];
  const type = mode === 'contents' ? 'file' : request.type ?? 'all';
  if (!['all', 'file', 'directory'].includes(type)) throw new Error('Unknown file type.');
  if (extension != null && (typeof extension !== 'string' || extension.length > 255 || /[/\0]/.test(extension))) throw new Error('Enter a valid filename extension.');
  if ([minBytes, maxBytes].some(value => value != null && !positiveNumber(value)) || (minBytes != null && maxBytes != null && minBytes > maxBytes)) {
    throw new Error('Enter sizes in bytes with the smaller size first.');
  }
  let filterTime;
  if (time) {
    const { field, comparison, days, reference } = time;
    if (!['created', 'modified', 'accessed'].includes(field) || !['older', 'newer'].includes(comparison) ||
        (reference ? !validPath(reference) : !positiveNumber(days) || days > 1_000_000)) throw new Error('Choose a valid age or reference path.');
    filterTime = { field, comparison, ...(reference ? { reference: resolve(reference, base) } : { threshold: Date.now() - days * day }) };
  }
  return { mode, pattern, roots, cwd: base, type, time: filterTime, extension: extension?.replace(/^\./, ''), minBytes, maxBytes,
    recursive: request.recursive !== false, ignoreCase: request.ignoreCase === true, hidden: request.hidden === true };
}

export function createGrepJobs(timeout = 30_000) {
  const jobs = new Map();
  function cancel(id) { jobs.get(id)?.controller.abort(); }
  function cancelTab(tabId) {
    for (const [id, job] of jobs) if (job.tabId === tabId) cancel(id);
  }
  function cancelAll() { for (const id of jobs.keys()) cancel(id); }
  async function start(id, tabId, search) {
    if (typeof id !== 'string' || !id || id.length > 128) throw new Error('Invalid search ID.');
    cancelTab(tabId);
    cancel(id);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
    jobs.set(id, { controller, tabId });
    try {
      const result = await search(controller.signal);
      if (timedOut) return { ...result, truncated: true };
      if (controller.signal.aborted) return { matches: [], cancelled: true };
      return result;
    } catch (error) {
      if (timedOut) throw new Error('Search timed out. Narrow the starting paths or filters and try again.');
      if (controller.signal.aborted) return { matches: [], cancelled: true };
      throw error;
    } finally {
      clearTimeout(timer);
      if (jobs.get(id)?.controller === controller) jobs.delete(id);
    }
  }
  return { start, cancel, cancelTab, cancelAll };
}

// Apply the find stage before running the regular expression matcher. Directory
// predicates apply to the results, so filtering by file type still descends folders.
export async function findGrepCandidates(options, { stat, list, basename }, state, signal, maxEntries) {
  const { time, extension, type, minBytes, maxBytes } = options;
  let threshold = time?.threshold;
  if (time?.reference) {
    const reference = await stat(time.reference, true);
    threshold = reference?.[time.field];
    if (!Number.isFinite(threshold)) throw new Error('That timestamp is unavailable on the reference path.');
  }
  let visited = 0;
  let scanLimitReached = false;
  const listed = new Set();
  const roots = new Set(options.roots);
  function matches(entry) {
    if (type !== 'all' && entry.directory !== (type === 'directory')) return false;
    if (extension && !basename(entry.path).endsWith('.' + extension)) return false;
    if ((minBytes != null && entry.size < minBytes) || (maxBytes != null && entry.size > maxBytes)) return false;
    if (!time) return true;
    const stamp = entry[time.field];
    if (!Number.isFinite(stamp)) {
      state.skipped++;
      state.warning = `The ${time.field} timestamp is unavailable for some paths.`;
      return false;
    }
    return time.comparison === 'older' ? stamp < threshold : stamp > threshold;
  }
  async function* descend(filename, explicit, belowRoot) {
    if (signal.aborted || state.truncated || scanLimitReached) return;
    if (++visited > maxEntries) { scanLimitReached = true; return; }
    let entry;
    try { entry = await stat(filename, explicit); }
    catch (error) {
      if (explicit) throw error;
      state.skipped++;
      return;
    }
    if (!entry) {
      if (explicit) throw new Error(`Cannot open starting path: ${filename}`);
      state.skipped++;
      return;
    }
    // The current directory is the search scope. Other selected roots can also match.
    if ((belowRoot || filename !== options.cwd || !entry.directory) && matches(entry)) yield entry;
    if (!entry.directory || (belowRoot && !options.recursive) || !entry.descend || listed.has(filename)) return;
    listed.add(filename);
    try {
      for await (const child of list(filename, entry)) {
        if (signal.aborted || state.truncated || scanLimitReached) break;
        if (!options.hidden && basename(child).startsWith('.')) continue;
        yield* descend(child, roots.has(child), true);
      }
    } catch (error) {
      if (explicit) throw error;
      state.skipped++;
    }
  }
  return (async function* () {
    const emitted = new Set();
    for (const root of roots) {
      if (scanLimitReached) break;
      for await (const entry of descend(root, true, false)) {
        if (emitted.has(entry.path)) continue;
        emitted.add(entry.path);
        yield entry;
      }
    }
    state.scanLimitReached = scanLimitReached;
  })();
}
