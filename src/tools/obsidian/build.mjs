import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import paths from '../../lib/paths.cjs';
import { verseCSS } from './verse-css.mjs';
const root = join(paths.root, 'src/yhwh-obsidian'), out = paths.output('obsidian');
await mkdir(out, { recursive: true });
await build({ absWorkingDir: root, entryPoints: ['src/main.ts'], outfile: join(out, 'main.js'), bundle: true, format: 'cjs', target: 'es2020', external: ['obsidian', 'node:*'], loader: { '.md': 'text', '.jpg': 'dataurl', '.png': 'dataurl', '.mp4': 'binary' } });
const font = await readFile(paths.share('assets/Phoenician.ttf'));
const css = await readFile(paths.etc('obsidian/styles.css'), 'utf8');
const inscriptionsCSS = (await Promise.all(['wadi-el-hol.css', 'genesis-cuneiform.css'].map(file =>
  readFile(paths.share('assets', file), 'utf8')))).join('\n');
const schoolCSS = await readFile(join(paths.root, 'src/lib/nhs/view.css'), 'utf8');
const guideCSS = await readFile(join(paths.root, 'src/lib/nsh.css'), 'utf8');
const license = await readFile(paths.share('assets/OFL.txt'), 'utf8');
const han = await readFile(paths.share('fonts/yhwh-han.woff2'));
const hanLicense = await readFile(paths.share('fonts/OFL-yhwh-han.txt'), 'utf8');
const mono = await readFile(paths.share('fonts/mono-for-yhwh.woff2'));
const monoLicense = await readFile(paths.share('fonts/OFL-mono-for-yhwh.txt'), 'utf8');
const sourceCSS = await verseCSS(paths.etc('default/verse-source.css'));
await writeFile(join(out, 'styles.css'), `/* ${license.replaceAll('*/','* /')} */\n@font-face{font-family:YHWH-Phoenician;src:url(data:font/ttf;base64,${font.toString('base64')}) format('truetype');font-display:swap}
/* ${hanLicense.replaceAll('*/','* /')} */\n@font-face{font-family:"YHWH Han";src:url(data:font/woff2;base64,${han.toString('base64')}) format('woff2');font-display:swap}
/* ${monoLicense.replaceAll('*/','* /')} */\n@font-face{font-family:"Mono for YHWH";src:url(data:font/woff2;base64,${mono.toString('base64')}) format('woff2');font-display:swap}\n${css}\n${inscriptionsCSS}\n${schoolCSS}\n${sourceCSS}\n${guideCSS}`);
console.log('Built Obsidian plugin:', out);
