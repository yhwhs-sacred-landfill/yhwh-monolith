const { WebContentsView, safeStorage, session } = require('electron');
const { setTimeout: delay } = require('node:timers/promises');
const { merchTarget, navigationAllowed, automationProvider } = require('../../lib/merch-sites.cjs');
const { createMerchMail } = require('./merch-mail.cjs');
const { fillProviderFields } = require('./merch-fields.cjs');

const fields = {
  profile: ['email', 'firstName', 'lastName', 'shopName', 'phone'],
  address: ['country', 'organization', 'line1', 'line2', 'city', 'region', 'postal', 'phone'],
  code: ['code'],
};

function details(kind, input) {
  const values = {};
  for (const key of fields[kind]) {
    const value = input?.[key];
    if (typeof value === 'string' && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value)) values[key] = value.trim();
  }
  if (kind === 'profile') values.name = [values.firstName, values.lastName].filter(Boolean).join(' ');
  return values;
}

function createMerchBrowser({ window, profile }) {
  const mailbox = createMerchMail(profile, safeStorage);
  const configured = new WeakSet();
  let current;

  function publish(page, report = {}) {
    if (current !== page || page.owner.isDestroyed()) return;
    const url = page.web.getURL() || page.target.url;
    const hostname = new URL(url).hostname;
    page.owner.webContents.send('merch:page', { token: page.token, hostname,
      back: page.web.navigationHistory.canGoBack(), canVerify: !!automationProvider(page.target, url, 'code'), ...report });
  }

  function close() {
    if (!current) return;
    const page = current;
    current = undefined;
    page.waiting?.abort();
    if (!page.owner.isDestroyed()) page.owner.contentView.removeChildView(page.view);
    if (!page.web.isDestroyed()) page.web.close();
  }

  function placement(page, rect) {
    if (!rect || !['x', 'y', 'width', 'height'].every(key => Number.isFinite(rect[key]))) return;
    const [width, height] = page.owner.getContentSize();
    const zoom = page.owner.webContents.getZoomFactor();
    const x = Math.max(0, Math.min(width, Math.round(rect.x * zoom)));
    const y = Math.max(0, Math.min(height, Math.round(rect.y * zoom)));
    page.view.setBounds({ x, y,
      width: Math.max(0, Math.min(width - x, Math.floor(rect.width * zoom))),
      height: Math.max(0, Math.min(height - y, Math.floor(rect.height * zoom))),
    });
  }

  async function visit(page, url) {
    if (!navigationAllowed(page.target, url)) throw new Error('This page is outside the merch session.');
    try { await page.web.loadURL(url); return true; }
    catch (error) {
      if (current !== page || error.code === 'ERR_ABORTED') return;
      publish(page, { error: 'The page could not load. Check the connection and try Reload.' });
    }
  }

  async function fill(page, kind, input) {
    const frame = page.web.mainFrame;
    const url = frame.url;
    if (!automationProvider(page.target, url, kind)) return [];
    const code = `(${fillProviderFields})(${JSON.stringify(url)},${JSON.stringify(kind)},${JSON.stringify(details(kind, input))})`;
    const apply = async () => {
      const result = await frame.executeJavaScriptInIsolatedWorld(729, [{ code }]);
      return Array.isArray(result) ? result : [];
    };
    const filled = await apply();
    if (kind === 'address' && filled.includes('country')) {
      await delay(200);
      if (current === page && page.web.mainFrame.url === url) return [...new Set([...filled, ...await apply()])];
    }
    return filled;
  }

  async function verify(page, email) {
    const url = page.web.getURL();
    const provider = automationProvider(page.target, url, 'code');
    if (!provider) throw new Error('Open the provider’s verification page or dashboard first.');
    if (page.waiting) throw new Error('YHWH is already checking your mail.');
    page.manualCode = undefined;
    const waiting = new AbortController();
    page.waiting = waiting;
    try {
      const messages = await mailbox.find(provider, email, waiting.signal);
      if (current !== page || waiting.signal.aborted || page.web.getURL() !== url) return 'cancelled';
      const message = messages[0];
      if (!message) return 'missing';
      if (message.code && (await fill(page, 'code', message)).length) return 'filled';
      if (message.link) {
        return await visit(page, message.link) ? 'opened' : 'link-failed';
      }
      if (message.code) page.manualCode = { value: message.code, url, expires: Date.now() + 60_000 };
      return 'manual';
    } catch (error) {
      if (waiting.signal.aborted) return 'cancelled';
      throw error;
    } finally { page.waiting = undefined; }
  }

  async function open(id, requested) {
    const { token, request, rect } = requested || {};
    if (typeof token !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(token)) throw new Error('Invalid merch session.');
    const target = merchTarget(id, request);
    close();
    const owner = window();
    const webSession = session.fromPartition(target.preview ? 'yhwh-merch-preview' : `persist:yhwh-merch-${id}`);
    if (!configured.has(webSession)) {
      webSession.setPermissionCheckHandler(() => false);
      webSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
      webSession.on('will-download', event => event.preventDefault());
      configured.add(webSession);
    }
    const view = new WebContentsView({ webPreferences: {
      session: webSession, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
    } });
    const page = { owner, target, view, web: view.webContents, token };
    current = page;
    owner.contentView.addChildView(view);
    placement(page, rect);

    function blocked(url) {
      if (navigationAllowed(target, url)) return false;
      const advice = /^https:\/\/accounts\.google\.com\//.test(url) ? ' Choose the provider’s email sign-in to stay here.' : '';
      publish(page, { error: 'That link leads outside this merch session.' + advice });
      return true;
    }
    function check(event) {
      if (event.isMainFrame ? blocked(event.url) : !/^(https:|about:blank$)/i.test(event.url)) event.preventDefault();
    }
    const { web } = page;
    web.on('will-frame-navigate', check);
    web.on('will-redirect', check);
    web.setWindowOpenHandler(({ url }) => {
      if (!blocked(url)) void visit(page, url);
      return { action: 'deny' };
    });
    web.on('did-start-navigation', event => {
      if (event.isMainFrame) { page.waiting?.abort(); page.manualCode = undefined; }
    });
    web.on('did-navigate-in-page', event => { if (event.isMainFrame) publish(page, { ready: true }); });
    web.on('dom-ready', () => publish(page, { ready: true }));
    web.on('did-stop-loading', () => publish(page));
    web.on('render-process-gone', () => publish(page, { error: 'The provider page closed unexpectedly. Try Reload.' }));
    web.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape' && input.shift) {
        event.preventDefault();
        publish(page, { returnToSetup: true });
      }
    });

    if (target.preview) await webSession.clearStorageData();
    if (current === page) await visit(page, target.url);
  }

  async function call(action, ...args) {
    if (action === 'mode') return 'embedded';
    if (action === 'mailbox:status') return mailbox.status();
    if (action === 'mailbox:connect') return mailbox.connect(args[0]);
    if (action === 'mailbox:disconnect') {
      current?.waiting?.abort();
      return mailbox.disconnect();
    }
    if (action === 'open') return open(...args);
    const [token, input] = args;
    const page = current;
    if (!page || token !== page.token) return;
    if (action === 'close') return close();
    if (action === 'bounds') return placement(page, input);
    if (action === 'focus') return page.web.focus();
    if (action === 'back') {
      if (page.web.navigationHistory.canGoBack()) page.web.navigationHistory.goBack();
      return;
    }
    if (action === 'reload') return visit(page, navigationAllowed(page.target, page.web.getURL()) ? page.web.getURL() : page.target.url);
    if (action === 'fill' && page.target.assist) return fill(page, page.target.assist, input);
    if (action === 'verify' && !page.target.preview) return verify(page, input);
    if (action === 'show-code') {
      const code = page.manualCode;
      if (code?.url === page.web.getURL() && code.expires > Date.now()) return code.value;
      throw new Error('Request a fresh verification email and try again.');
    }
    throw new Error('Unknown merch operation.');
  }

  return { call, close };
}

module.exports = { createMerchBrowser };
