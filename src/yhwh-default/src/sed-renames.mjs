// This also runs as a standalone function in the preview worker.
export function substituteNames(names, pattern, replacement, flags) {
  const regex = new RegExp(pattern, `u${flags}`);
  return names.map(name => name.replace(regex, (match, ...captures) => {
    const hasNamedGroups = typeof captures.at(-1) === 'object';
    const groupCount = captures.length - (hasNamedGroups ? 3 : 2);
    return replacement.replace(/\\([\s\S])|&/g, (_, escaped) => {
      if (escaped === undefined || escaped === '0') return match;
      if (/[1-9]/.test(escaped)) {
        if (Number(escaped) > groupCount) throw new Error(`The regex has no capture group ${escaped}.`);
        return captures[Number(escaped) - 1] ?? '';
      }
      return escaped;
    });
  }));
}

export function renameKey(value, platform) {
  if (platform === 'win32') return value.replaceAll('\\', '/').toLowerCase();
  if (platform === 'darwin') return value.normalize('NFC').toLowerCase();
  return value;
}

export function checkFilename(name, platform) {
  if (!name.trim() || /[/\\\0]/.test(name) || name === '.' || name === '..') {
    throw new Error('Each result needs a filename without slashes.');
  }
  if (platform === 'win32' && (/[<>:"|?*\x00-\x1f]|[. ]$/.test(name)
    || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name))) {
    throw new Error(`Windows cannot use the name ${name}.`);
  }
}

export async function checkRenames(items, { list, basename, parent, join, within, platform }) {
  const key = value => renameKey(value, platform);
  const sources = new Map(items.map(item => [key(item.source), item]));
  if (sources.size !== items.length) throw new Error('Some selected paths differ only in spelling. Select them separately.');
  const destinations = new Set();
  const directories = new Map();
  for (const { source, destination } of items) {
    const name = basename(destination);
    checkFilename(name, platform);
    const directory = parent(source);
    if (key(parent(destination)) !== key(directory)) throw new Error('Each name must stay in its current folder.');
    for (let child = source, ancestor = directory; ancestor !== child && within(child, ancestor); ancestor = parent(child)) {
      if (sources.has(key(ancestor))) throw new Error('Choose either a folder or items inside it for this rename.');
      child = ancestor;
    }
    if (destinations.has(key(destination))) throw new Error(`More than one item would become ${name} in the same folder.`);
    destinations.add(key(destination));
    directories.set(key(directory), directory);
  }
  const entries = new Set();
  await Promise.all([...directories.values()].map(async directory => {
    for (const entry of await list(directory)) entries.add(join(directory, entry.name));
  }));
  const occupied = new Map();
  for (const filename of entries) {
    const matching = occupied.get(key(filename)) || [];
    matching.push(filename);
    occupied.set(key(filename), matching);
  }
  for (const { source, destination } of items) {
    if (!occupied.get(key(source))?.some(existing => basename(existing) === basename(source))) {
      throw new Error(`${basename(source)} is no longer in its original folder.`);
    }
    const existing = occupied.get(key(destination))?.find(filename => basename(sources.get(key(filename))?.source || '') !== basename(filename));
    if (existing) {
      throw new Error(`A file or folder named ${basename(existing)} already exists.`);
    }
  }
}

export async function applyRenames(items, { move, temporaryPath, platform }) {
  const key = value => renameKey(value, platform);
  const pending = new Map(items.map(item => [key(item.source), { ...item, current: item.source }]));
  const waiting = new Map([...pending.values()].map(item => [key(item.destination), item]));
  const ready = [...pending.values()].filter(item => !pending.has(key(item.destination)));
  const completed = [];
  const recovery = new Map();
  const reserved = new Set(items.flatMap(item => [key(item.source), key(item.destination)]));
  async function step(item, destination) {
    const source = item.current;
    await move(source, destination);
    completed.push({ item, source, destination });
    pending.delete(key(source));
    item.current = destination;
    recovery.set(item.source, destination);
    const next = waiting.get(key(source));
    if (next && (next !== item || key(item.destination) !== key(destination))) ready.push(next);
  }
  try {
    while (pending.size) {
      const next = ready.pop();
      if (next) {
        await step(next, next.destination);
      } else {
        const [cycle] = pending.values();
        let temporary;
        do { temporary = temporaryPath(cycle.source); } while (reserved.has(key(temporary)));
        reserved.add(key(temporary));
        await step(cycle, temporary);
        pending.set(key(temporary), cycle);
      }
    }
  } catch (error) {
    for (const { item, source, destination } of completed.reverse()) {
      if (recovery.get(item.source) !== destination) continue;
      try {
        await move(destination, source);
        if (source === item.source) recovery.delete(item.source);
        else recovery.set(item.source, source);
      } catch {
        // Continue restoring independent items and report every path still moved.
      }
    }
    if (recovery.size) {
      throw Object.assign(new Error(`${error.message} Some items could not be restored. Current paths: ${[...recovery.values()].join(', ')}`), { recovery });
    }
    throw error;
  }
}
