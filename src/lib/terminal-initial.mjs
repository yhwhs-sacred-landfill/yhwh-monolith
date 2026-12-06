import fs from 'node:fs/promises';
import path from 'node:path';
import { createInitial } from './initial.mjs';
import files from './files.cjs';
import names from './names.cjs';
import trash from './trash.cjs';

export async function initial({ home, cwd, root, anchor, source, commands }) {
  const events = [];
  const add = (action, value) => events.push({ action, value });
  const host = {
    home, cwd: () => cwd, root: () => root,
    read: filename => files.read(filename), save: files.save, create: files.create,
    list: filename => files.list(filename),
    stat: async filename => ({ directory: (await fs.stat(filename)).isDirectory() }),
    copy: (from, to) => fs.cp(from, to, { recursive: true, errorOnExist: true, force: false }),
    move: async (from, to) => { await files.move(from, to); add('move', [from, to]); },
    trash: trash.trash,
    async createName(request) {
      const result = await names.createName(request.directory, request);
      if (result.directory) host.navigate(result.path);
      else host.open(result.path);
      return result.path;
    },
    navigate: filename => { cwd = filename; add('navigate', filename); },
    open: filename => add('open', filename), view: value => add('view', value),
    async anchor(filename) {
      if (filename === undefined) return anchor;
      if (!(await fs.stat(filename)).isDirectory()) throw new Error('Choose a directory for @.');
      anchor = filename;
      add('anchor', filename);
    },
    reloadShell: () => add('reload-shell'),
    builtins: () => commands.map(id => ({ id, name: id, run: () => add('command', id) })),
    chroot: filename => {
      root = filename;
      cwd = root || path.parse(cwd).root;
      add('root', root);
      return cwd;
    },
  };
  const interpreter = createInitial(host);
  if (source === undefined) {
    await interpreter.reload();
    return { catalog: interpreter.catalog() };
  }
  try { return { output: await interpreter.run(source, { collectOutput: true }), events }; }
  catch (error) { return { error: error.message, events }; }
}
