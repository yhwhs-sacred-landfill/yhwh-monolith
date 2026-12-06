import topics from '../../etc/default/unix-basics.json' with { type: 'json' };

export function mountUnixBasics(parent, { practice, canPractice = () => true, runTerminal, terminalSettings, report }) {
  const doc = parent.ownerDocument;
  function add(container, tag, text) {
    const node = doc.createElement(tag);
    if (text) node.textContent = text;
    container.append(node);
    return node;
  }
  function button(container, title, action) {
    const node = add(container, 'button', title);
    node.type = 'button';
    node.onclick = () => Promise.resolve().then(action).catch(report);
  }

  for (const topic of topics) {
    const lesson = add(parent, 'details');
    lesson.className = 'unix-lesson';
    add(lesson, 'summary', topic.title);
    add(lesson, 'p', topic.description);
    if (topic.example) add(add(lesson, 'pre'), 'code', topic.example);
    add(lesson, 'p', 'Ask Eternal “' + topic.agent + '”');
    const actions = add(lesson, 'div');
    actions.className = 'shell-settings-actions';
    if (topic.initial && practice && canPractice(topic)) button(actions, 'Try in Initial', () => practice(topic.example));
    if (topic.example && runTerminal) button(actions, 'Run in Terminal', () => runTerminal(topic.example));
    if (!topic.example && terminalSettings) button(actions, 'Terminal settings', terminalSettings);
  }
}
