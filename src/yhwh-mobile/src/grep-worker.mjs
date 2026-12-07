import { createPCRE2, FLAGS } from 'pcre2-wasm';

const engine = createPCRE2();
const decoder = new TextDecoder('utf-8', { fatal: true });
const limits = { matchLimit: 200_000, depthLimit: 1000 };
let regex;

self.onmessage = async ({ data }) => {
  try {
    let matches;
    if (data.pattern != null) {
      regex = (await engine).compile(data.pattern, FLAGS.UCP | (data.ignoreCase ? FLAGS.CASELESS : 0));
      matches = [];
    } else if (data.paths) {
      matches = data.paths.flatMap((path, index) => regex.test(path, limits) ? [index] : []);
    } else matches = matchLines(data.bytes, data.limit);
    self.postMessage({ matches });
  } catch (error) { self.postMessage({ error: error.message }); }
};

function matchLines(bytes, limit) {
  if (bytes.includes(0)) return [];
  let source;
  try { source = decoder.decode(bytes); } catch { return []; }
  const matches = [];
  let start = 0, line = 1;
  while (start < source.length && matches.length <= limit) {
    const next = source.indexOf('\n', start);
    const stop = next === -1 ? source.length : next;
    const end = source[stop - 1] === '\r' ? stop - 1 : stop;
    const text = source.slice(start, end);
    if (regex.test(text, limits)) matches.push({ line, text: text.slice(0, 1000) });
    start = stop + 1;
    line++;
  }
  return matches;
}
