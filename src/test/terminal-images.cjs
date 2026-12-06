const fs = require('node:fs/promises');
const path = require('node:path');
const { share } = require('../lib/paths.cjs');
const { quote } = require('../lib/shell.cjs');

module.exports = async function checkTerminalImage(page, temp) {
  const payload = (await fs.readFile(share('assets', 'icon.png'))).toString('base64');
  const kitty = (control, chunk = '') => `\x1b_G${control};${chunk}\x1b\\`;
  const place = (x, y, image) => `\x1b7\x1b[${y};${x}H${image}\x1b8`;
  const upload = payload.match(/.{1,4096}/g).map((chunk, index, chunks) => {
    const control = index === 0 ? 'a=T,t=d,f=100,c=2,r=2,i=7,C=1,q=2,' : '';
    return kitty(`${control}m=${Number(index < chunks.length - 1)}`, chunk);
  }).join('');
  const print = sequence => 'printf %s ' + quote(sequence);
  const fixture = path.join(temp, 'terminal-image.sh');
  await fs.writeFile(fixture, [
    '[[ $TERM_PROGRAM == yhwh-kitty-graphics ]] || exit 1',
    print('\x1b[?1049h' + place(2, 2, upload)),
    'read -rs',
    print(place(8, 4, kitty('a=d,d=i,i=7,q=2') + kitty('a=p,i=7,c=2,r=2,C=1,q=2'))),
    'read -rs',
    print(kitty('a=d,d=I,i=7,q=2')),
    'read -rs',
    print('\x1b[?1049l'),
  ].join('\n'));

  const expectImage = (first, moved) => page.waitForFunction(({ first, moved }) => {
    const tab = window.YHWH.active();
    const canvas = tab.terminal.element.querySelector('.xterm-image-layer-top');
    if (tab.terminal.buffer.active.type !== 'alternate') return false;
    if (!canvas) return !first && !moved;
    const width = canvas.width / tab.terminal.cols, height = canvas.height / tab.terminal.rows;
    const context = canvas.getContext('2d');
    const drawn = (x, y) => context.getImageData(x * width, y * height, 2 * width, 2 * height)
      .data.some((byte, index) => index % 4 === 3 && byte > 0);
    return drawn(1, 1) === first && drawn(7, 3) === moved;
  }, { first, moved });

  await page.keyboard.type(`bash ${quote(fixture)}`);
  await page.keyboard.press('Enter');
  await expectImage(true, false);
  await page.keyboard.press('Enter');
  await expectImage(false, true);
  await page.keyboard.press('Enter');
  await expectImage(false, false);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.YHWH.active().terminal.buffer.active.type === 'normal');
};
