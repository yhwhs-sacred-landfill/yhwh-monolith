import { addGenesisBackdrop } from './genesis-inscription.mjs';

export const genesisBackgrounds = {
  'wadi-el-hol': 'Wadi el-Hol',
  cuneiform: 'Cuneiform',
};

export function addWelcomeBackground(container, level, genesisBackground, wadiImage, exodusImage) {
  if (level === 'genesis' && genesisBackground === 'cuneiform') {
    addGenesisBackdrop(container);
    return;
  }

  const doc = container.ownerDocument;
  if (level === 'genesis' || level === 'exodus') {
    const tracings = doc.createElement('div');
    tracings.className = level === 'exodus' ? 'exodus-sinai' : 'wadi-el-hol';
    tracings.setAttribute('aria-hidden', 'true');
    const artwork = level === 'exodus' ? exodusImage : wadiImage;
    if (artwork) tracings.style.setProperty(level === 'exodus' ? '--exodus-image' : '--wadi-image', `url("${artwork}")`);
    container.prepend(tracings);
  } else if (level === 'nietzsche') {
    const backdrop = doc.createElement('div');
    backdrop.className = 'zarathustra-background';
    const quote = doc.createElement('blockquote');
    quote.textContent = 'When Zarathustra was thirty years old, he left his home and the lake of his home, and went into the mountains.';
    const mark = doc.createElement('span');
    mark.className = 'zarathustra-mountain';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '山';
    quote.append(' ', mark);
    backdrop.append(quote);
    container.append(backdrop);
  }
}
