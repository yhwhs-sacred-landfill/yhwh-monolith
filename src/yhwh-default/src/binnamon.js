export function mountBinnamon(sync) {
  const appTabs = document.getElementById('tabs');
  const workspace = document.getElementById('workspace');
  const focusArea = document.getElementById('focus-area');
  const readingStack = document.getElementById('reading-stack');
  const actions = [];
  let state = { active: null, desktop: false };
  let signature;
  let tabKeySerial = 0;
  let dialogOpen = false;

  appTabs.addEventListener('yhwh:desktop-action', event => actions.push(JSON.parse(event.detail)));
  document.addEventListener('click', event => {
    if (event.target.closest('#tabs, #binnamon-tabs, #navigation-area, #terminal-panel, [data-command="toggle-files"], [data-command="toggle-terminal"]')) return;
    if (state.active !== null || state.desktop)
      actions.push({ action: 'home', ifNative: document.hasFocus() });
  }, true);

  async function update() {
    try {
      const externalTab = state.desktop ? 'desktop' : state.active;
      const surface = readingStack.getBoundingClientRect();
      const nativeVisible = externalTab === null || (surface.width > 0 && surface.height > 0);
      const pane = focusArea.getClientRects().length ? focusArea : workspace;
      const { x, y, width, height } = externalTab !== null && nativeVisible ? surface : pane.getBoundingClientRect();
      const layout = {
        x, y, width, height, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
        desktopShape: true, tabKeySerial, externalTab, nativeVisible,
        tabOrder: JSON.parse(appTabs.dataset.tabOrder || '[]'),
      };
      const report = await sync(layout, actions[0]);
      if (report.sent) actions.shift();
      state = report.state;
      const nextSignature = JSON.stringify([state.active, state.desktop, state.windows, state.request]);
      if (nextSignature !== signature) {
        signature = nextSignature;
        const windows = state.desktop ? [{ id: 'desktop', title: 'Desktop' }, ...state.windows] : state.windows;
        appTabs.dispatchEvent(new CustomEvent('yhwh:desktop-tab-state', {
          detail: JSON.stringify({ selected: state.desktop ? 'desktop' : state.active, windows, request: state.request }),
        }));
      }

      const open = Boolean(document.querySelector('dialog[open]'));
      if (open && !dialogOpen && (state.desktop || state.active !== null)) actions.push({ action: 'home' });
      dialogOpen = open;

      for (const { serial, combo } of state.tabKeys || []) {
        if (serial <= tabKeySerial) continue;
        tabKeySerial = serial;
        appTabs.dispatchEvent(new CustomEvent('yhwh:desktop-tab-key', { detail: combo }));
      }
    } catch (error) { console.error('Binnamon:', error.message); }
    setTimeout(update, 100);
  }
  void update();
}
