export function mountBinnamon({ sync, showWelcome, newTab }) {
  const appTabs = document.getElementById('tabs');
  const workspace = document.getElementById('workspace');
  const focusArea = document.getElementById('focus-area');
  const readingStack = document.getElementById('reading-stack');
  const tabList = document.createElement('nav');
  tabList.className = 'binnamon-tabs';
  tabList.setAttribute('aria-label', 'Native applications');
  tabList.setAttribute('role', 'tablist');
  tabList.hidden = true;
  appTabs.after(tabList);

  const actions = [];
  let state = { active: null, desktop: false };
  let signature;
  let requestSerial;
  let tabKeySerial = 0;
  let dialogOpen = false;

  appTabs.addEventListener('yhwh:activate-first-native-tab', () => {
    const first = state.windows?.[0];
    if (first && state.active === null && !state.desktop) actions.push({ action: 'activate', id: first.id });
  });
  appTabs.addEventListener('yhwh:desktop-action', event => actions.push({ action: event.detail }));
  document.addEventListener('click', event => {
    if (tabList.contains(event.target) || event.target.closest('#tabs [data-close-tab], #navigation-area, #terminal-panel, [data-command="toggle-files"], [data-command="toggle-terminal"]')) return;
    if (state.active !== null || state.desktop || event.target.closest('#tabs [data-tab]'))
      actions.push({ action: 'home', ifNative: document.hasFocus() });
  }, true);

  function makeTab(title, selected, activate, closeTab) {
    const tab = document.createElement('div');
    const label = document.createElement('span');
    const close = document.createElement('button');
    tab.className = 'tab';
    tab.tabIndex = 0;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(selected));
    label.textContent = title;
    label.title = title;
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', `Close ${title}`);
    close.addEventListener('click', event => {
      event.stopPropagation();
      closeTab();
    });
    tab.addEventListener('auxclick', event => {
      if (event.button === 1) { event.preventDefault(); closeTab(); }
    });
    if (activate) {
      tab.addEventListener('click', activate);
      tab.addEventListener('keydown', event => {
        if (event.target === tab && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          activate();
        }
      });
    }
    tab.append(label, close);
    return tab;
  }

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
      };
      const report = await sync(layout, actions[0]);
      if (report.sent) actions.shift();
      state = report.state;
      const nextSignature = JSON.stringify([state.active, state.desktop, state.windows]);
      if (nextSignature !== signature) {
        signature = nextSignature;
        appTabs.parentElement.classList.toggle('binnamon-native-active', state.active !== null || Boolean(state.desktop));
        const tabs = state.windows.map(({ id, title }) => makeTab(title, id === state.active,
          () => actions.push({ action: 'activate', id }), () => actions.push({ action: 'close', id })));
        if (state.desktop)
          tabs.unshift(makeTab('Desktop', true, null, () => actions.push({ action: 'welcome' })));
        tabList.replaceChildren(...tabs);
        tabList.hidden = tabs.length === 0;
        const ids = state.windows.map(window => window.id);
        if (state.desktop) ids.unshift('desktop');
        appTabs.dispatchEvent(new CustomEvent('yhwh:desktop-tab-state', {
          detail: JSON.stringify({ selected: state.desktop ? 'desktop' : state.active, tabs: ids }),
        }));
      }

      const open = Boolean(document.querySelector('dialog[open]'));
      if (open && !dialogOpen && (state.desktop || state.active !== null)) actions.push({ action: 'home' });
      dialogOpen = open;

      if (state.request && state.request.serial !== requestSerial) {
        requestSerial = state.request.serial;
        if (state.request.command === 'welcome') showWelcome();
        else if (state.request.command === 'new-tab') newTab();
        else if (state.request.command === 'last-tab' && state.active === null && !state.desktop)
          appTabs.dispatchEvent(new Event('yhwh:activate-last-workspace-tab'));
      }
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
