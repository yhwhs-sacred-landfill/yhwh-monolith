const guide = require('../../etc/nsh.json');

function termLabel(id) {
  return guide.terms[id].label;
}

function termLookup(word) {
  if (Object.hasOwn(guide.terms, word)) return word;
  return Object.keys(guide.terms).find(id => termLabel(id).toLowerCase() === word.toLowerCase());
}

const termSenses = term => term.definitions?.length ? term.definitions : [{ body: term.body }];

function guideText(word) {
  const line = ids => ids.map(termLabel).join(' ');
  if (word !== undefined) {
    const id = termLookup(word);
    if (!id) throw new Error('Unknown NSH word: ' + word);
    const term = guide.terms[id];
    const senses = termSenses(term);
    const definitions = senses.map(({ body, scope }) => (body.length ? line(body) : 'Primitive') + (scope ? ` @ [${scope}]` : ''));
    const dependencies = senses.flatMap(({ body }) => body);
    const uses = dependencies.length ? '\n\n' + [...new Set(dependencies)]
      .map(dependency => `${termLabel(dependency)} [${dependency}]`).join('\n') : '';
    return `${termLabel(id)} [${id}]\n${definitions.join('\n')}${uses}`;
  }
  return guide.chapters.map(chapter => [chapter.title, ...chapter.lines.map(line)].join('\n')).join('\n\n');
}

function mountGuide(container, openChapter = guide.chapters[0].title) {
  const document = container.ownerDocument;
  const element = (tag, text = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  };
  const reading = element('div');
  const definition = element('section');
  definition.hidden = true;
  definition.setAttribute('aria-label', 'Word meaning');
  container.classList.add('nsh-guide');
  container.append(reading, definition);

  const trail = [];
  let origin;
  const lookup = (id, button) => {
    if (!trail.length) origin = button;
    trail.push(id);
    reading.hidden = true;
    definition.hidden = false;
    showTerm(id);
  };
  const writeLine = ids => {
    const paragraph = element('p');
    ids.forEach((id, index) => {
      if (index) paragraph.append(' ');
      const button = element('button', termLabel(id));
      button.type = 'button';
      button.className = 'nsh-word';
      button.onclick = () => lookup(id, button);
      paragraph.append(button);
    });
    return paragraph;
  };
  const showTerm = id => {
    const heading = element('h3', termLabel(id));
    heading.tabIndex = -1;
    const back = element('button', 'Back');
    back.type = 'button';
    back.onclick = () => {
      trail.pop();
      if (trail.length) showTerm(trail.at(-1));
      else {
        definition.replaceChildren();
        definition.hidden = true;
        reading.hidden = false;
        origin.focus();
      }
    };
    const senses = termSenses(guide.terms[id]).map(({ body, scope }) => {
      const paragraph = body.length ? writeLine(body) : element('p', 'Primitive');
      if (scope) paragraph.append(element('code', ` @ [${scope}]`));
      return paragraph;
    });
    definition.replaceChildren(back, heading, ...senses);
    heading.focus();
  };

  for (const chapter of guide.chapters) {
    const details = element('details');
    details.open = chapter.title === openChapter;
    details.append(element('summary', chapter.title), ...chapter.lines.map(writeLine));
    reading.append(details);
  }
  return reading.querySelector('details[open] summary');
}

module.exports = { guideText, mountGuide };
