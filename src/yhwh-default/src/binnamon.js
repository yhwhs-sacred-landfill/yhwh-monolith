export function mountBinnamon(sync, onChange) {
  const appTabs = document.getElementById('tabs');
  const workspace = document.getElementById('workspace');
  const focusArea = document.getElementById('focus-area');
  const readingStack = document.getElementById('reading-stack');
  const actions = [];
  let state = { active: null, desktop: false };
  let signature;
  let requestSerial = 0;
  let tabKeySerial = 0;
  let dialogOpen = false;
  let scheduled = false;
  let running = false;
  let dirty = false;

  function schedule() {
    dirty = true;
    if (running || scheduled) return;
    scheduled = true;
    setTimeout(update, 0);
  }
  function enqueue(action) {
    actions.push(action);
    schedule();
  }
  appTabs.addEventListener('yhwh:desktop-action', event => enqueue(JSON.parse(event.detail)));
  document.addEventListener('click', event => {
    if (event.target.closest('#tabs, #binnamon-tabs, #navigation-area, #terminal-panel, [data-command="toggle-files"], [data-command="toggle-terminal"]')) return;
    if (state.active !== null || state.desktop)
      enqueue({ action: 'home', ifNative: document.hasFocus() });
  }, true);

  async function update() {
    scheduled = false;
    running = true;
    dirty = false;
    try {
      const externalTab = state.desktop ? 'desktop' : state.active;
      const surface = readingStack.getBoundingClientRect();
      const nativeVisible = externalTab === null || (surface.width > 0 && surface.height > 0);
      const pane = focusArea.getClientRects().length ? focusArea : workspace;
      const { x, y, width, height } = externalTab !== null && nativeVisible ? surface : pane.getBoundingClientRect();
      const layout = {
        x, y, width, height, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
        desktopShape: true, requestSerial, tabKeySerial, externalTab, nativeVisible,
        tabOrder: JSON.parse(appTabs.dataset.tabOrder || '[]'),
      };
      const report = await sync(layout, actions[0]);
      if (report.sent) {
        actions.shift();
        if (actions.length) schedule();
      }
      state = report.state;
      const nextSignature = JSON.stringify([state.active, state.desktop, state.windows, state.request]);
      if (nextSignature !== signature) {
        signature = nextSignature;
        const windows = state.desktop ? [{ id: 'desktop', title: 'Desktop' }, ...state.windows] : state.windows;
        appTabs.dispatchEvent(new CustomEvent('yhwh:desktop-tab-state', {
          detail: JSON.stringify({ selected: state.desktop ? 'desktop' : state.active, windows, request: state.request }),
        }));
        const serial = state.request?.serial;
        const acknowledgeRequest = Number.isSafeInteger(serial) && serial !== requestSerial;
        if (acknowledgeRequest) requestSerial = serial;
        if (acknowledgeRequest || externalTab !== (state.desktop ? 'desktop' : state.active)) schedule();
      }

      const open = Boolean(document.querySelector('dialog[open]'));
      if (open && !dialogOpen && (state.desktop || state.active !== null)) enqueue({ action: 'home' });
      dialogOpen = open;

      const previousTabKey = tabKeySerial;
      for (const { serial, combo } of state.tabKeys || []) {
        if (serial <= tabKeySerial) continue;
        tabKeySerial = serial;
        appTabs.dispatchEvent(new CustomEvent('yhwh:desktop-tab-key', { detail: combo }));
      }
      if (previousTabKey !== tabKeySerial) schedule();
    } catch (error) { console.error('Binnamon:', error.message); }
    finally { running = false; if (dirty) schedule(); }
  }
  onChange(schedule);
  const resize = new ResizeObserver(schedule);
  for (const element of [workspace, focusArea, readingStack]) resize.observe(element);
  const mutation = new MutationObserver(schedule);
  mutation.observe(appTabs, { attributes: true, attributeFilter: ['data-tab-order'] });
  mutation.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
  // Reconnect if the compositor replaces its bridge or a file event is lost.
  setInterval(schedule, 2000);
  schedule();
}
