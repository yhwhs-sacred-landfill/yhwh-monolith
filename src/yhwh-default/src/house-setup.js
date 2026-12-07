import { houseDomains as domains } from '../../lib/house-setup.cjs';

const progressKey = 'yhwh:house-setup:v1';
const providers = {
  godaddy: {
    id: 'godaddy', name: 'GoDaddy', title: 'Authorize GoDaddy',
    body: 'Sign in to the GoDaddy account that manages the two domains and create a Personal Access Token with only domains.domain:read.',
    dashboard: 'https://developer.godaddy.com/personal-access-token',
    credential: 'GoDaddy Personal Access Token',
  },
  cloudflare: {
    id: 'cloudflare', name: 'Cloudflare', title: 'Authorize Cloudflare',
    body: 'Create a custom API token with Zone → Zone → Read. Under Zone Resources, include only thedynamiclinker.com and wethenameless.com. If you haven’t created the zones yet, do that when you choose a host.',
    dashboard: 'https://dash.cloudflare.com/profile/api-tokens',
    credential: 'Cloudflare API token',
  },
};
const domainSteps = domains.map(domain => ({
  id: domain, title: `Review ${domain}`, domain,
  body: `Look up ${domain} in GoDaddy’s domain portfolio and check its authoritative nameservers. Find the matching zone in Cloudflare if it’s there. For the move, make a copy of the current web, mail, and verification records at the authoritative DNS provider.`,
}));
const steps = [...Object.values(providers), ...domainSteps, { id: 'hosting', title: 'Pick a new home' }];
const hosts = {
  pages: 'Cloudflare Pages',
  github: 'GitHub Pages',
  server: 'My own server or another host',
  later: 'Decide later',
};

function loadProgress() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(progressKey)); } catch { /* Start at the first step. */ }
  const completed = Array.isArray(saved?.completed) ? saved.completed : [];
  return {
    index: Math.max(0, steps.findIndex(step => step.id === saved?.step)),
    completed: new Set(steps.filter(step => completed.includes(step.id)).map(step => step.id)),
    hosting: Object.fromEntries(domains.map(domain => {
      const host = saved?.hosting?.[domain];
      return [domain, Object.hasOwn(hosts, host) ? host : ''];
    })),
  };
}

export function createHouseSetup({ modal, escape, call, address }) {
  const credentials = (action, ...args) => call('house:credentials', action, ...args);
  const openPage = url => call('external', url);
  return function openHouseSetup() {
    let { completed, hosting, index } = loadProgress();
    let authorization;
    let statusMessage = '', failed = false;
    const dialog = modal('YHWH needs a house', '<div class="merch-guide house-guide"></div>');
    const guide = dialog.querySelector('.house-guide');
    const active = () => dialog.open && guide.isConnected;
    const save = ({ nextIndex = index, nextCompleted = completed, nextHosting = hosting } = {}) => {
      try {
        localStorage.setItem(progressKey, JSON.stringify({ step: steps[nextIndex].id, completed: [...nextCompleted], hosting: nextHosting }));
        return true;
      } catch {
        report('Couldn’t save this step on this installation.', true);
        return false;
      }
    };
    const report = (message, error = false) => {
      statusMessage = message;
      failed = error;
      const status = guide.querySelector('[data-house-status]');
      status.textContent = message;
      status.classList.toggle('warning', error);
    };
    function setComplete(id, checked) {
      const nextCompleted = new Set(completed);
      if (checked) nextCompleted.add(id);
      else nextCompleted.delete(id);
      if (!save({ nextCompleted })) return false;
      completed = nextCompleted;
      guide.querySelector('[data-house-count]').textContent = `${completed.size} complete`;
      return true;
    }

    function providerMarkup(step) {
      const saved = authorization?.providers?.[step.id];
      return `<p>${escape(step.body)}</p>
        <div class="merch-actions"><button type="button" data-house-page="${step.dashboard}">Open ${step.name} token settings</button></div>
        ${authorization === undefined ? '<p><small>Checking for a local credential store…</small></p>' : authorization.available ? `
          ${saved ? `<p><small>${step.name} credential saved after verifying access to both domains.</small></p>` : ''}
          <form data-house-auth autocomplete="off">
            <label class="field"><span>${step.credential}</span><input name="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required></label>
            <div class="merch-actions">
              <button type="submit" class="primary">Verify and save</button>
              ${saved ? '<button type="button" data-house-recheck>Check access again</button><button type="button" data-house-clear>Remove saved credential</button>' : ''}
            </div>
          </form>
          <p><small>YHWH checks access to both domains and stores the token with your system’s keyring. Enter your account password only on the provider site.</small></p>` : `
          <p><small>Use the provider dashboard to set up access. Keep the token in your password manager. This interface uses a checklist to track the setup.</small></p>`}`;
    }

    function hostingMarkup() {
      return `<p>${escape(address('All right, Abe. Let’s get my name out of Obsidian Publish.'))} Where should each site live?</p>
        <form data-house-hosting>
          ${domains.map((domain, index) => `<div class="field"><span><label for="house-host-${index}">${domain}</label></span><select name="${domain}" id="house-host-${index}" required>
            <option value="">Choose hosting</option>
            ${Object.entries(hosts).map(([id, label]) => `<option value="${id}"${id === hosting[domain] ? ' selected' : ''}>${label}</option>`).join('')}
          </select></div>`).join('')}
          <p><small>Save your plan here. When you’re ready to move, preview each site on its new host before changing DNS or disconnecting Obsidian Publish.</small></p>
          <div class="merch-actions"><button type="submit" class="primary">Save hosting plan</button></div>
        </form>`;
    }

    function render({ focus = false } = {}) {
      const step = steps[index], final = step.id === 'hosting';
      guide.innerHTML = `<p class="merch-progress"><small>Step ${index + 1} of ${steps.length} · <span data-house-count aria-live="polite">${completed.size} complete</span></small></p>
        <div class="setup-step">
          <h3 tabindex="-1">${step.title}</h3>
          ${index === 0 ? `<p>${escape(address('Abe, I need a house for my name to dwell in. I’ve got two addresses. Let’s see who has the keys.'))} <small><a href="https://www.sefaria.org/I_Kings.8.29?lang=bi">1 Kings 8:29</a></small></p>` : ''}
          ${step.dashboard ? providerMarkup(step) : final ? hostingMarkup() : `<p>${escape(step.body)}</p>
            <div class="merch-actions">
              <button type="button" data-house-page="https://dcc.godaddy.com/control/portfolio">Open GoDaddy domains</button>
              <button type="button" data-house-page="https://dash.cloudflare.com/">Open Cloudflare dashboard</button>
            </div>`}
          ${final ? '' : `<label class="merch-check"><input type="checkbox" data-house-check${completed.has(step.id) ? ' checked' : ''}> Mark step complete</label>`}
          <small data-house-status role="status" class="${failed ? 'warning' : ''}">${escape(statusMessage)}</small>
        </div>
        <div class="dialog-actions merch-actions">
          <button type="button" data-house-back${index === 0 ? ' disabled' : ''}>Back</button>
          ${final ? '<button type="button" data-house-done>Done</button>' : '<button type="button" class="primary" data-house-next>Next</button>'}
        </div>`;
      if (focus) {
        guide.closest('.dialog-body').scrollTop = 0;
        guide.querySelector('h3').focus({ preventScroll: true });
      }
    }

    function go(next) {
      if (!save({ nextIndex: next })) return;
      index = next;
      statusMessage = '';
      failed = false;
      render({ focus: true });
    }

    async function updateCredential(action, provider, token) {
      const controls = [...guide.querySelectorAll('input:enabled, button:enabled')];
      for (const control of controls) control.disabled = true;
      report(action === 'clear' ? 'Removing the local credential…' : 'Checking access to both domains…');
      try {
        authorization = await (action === 'connect' ? credentials(action, provider.id, token) : credentials(action, provider.id));
        if (!active()) return;
        report({
          connect: 'Verified and saved with your system’s keyring.',
          check: 'Verified access to both domains.',
          clear: 'Removed from this installation. Manage revocation on the provider site.',
        }[action]);
        if (action !== 'check') setComplete(provider.id, action === 'connect');
        render({ focus: true });
      } catch (error) {
        if (active()) report(error.message, true);
      } finally {
        for (const control of controls) control.disabled = false;
      }
    }

    guide.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.housePage) {
        Promise.resolve().then(() => openPage(button.dataset.housePage)).catch(error => { if (active()) report(error.message, true); });
      } else if (button.hasAttribute('data-house-back')) go(index - 1);
      else if (button.hasAttribute('data-house-next')) go(index + 1);
      else if (button.hasAttribute('data-house-done')) dialog.close();
      else if (button.hasAttribute('data-house-recheck')) void updateCredential('check', steps[index]);
      else if (button.hasAttribute('data-house-clear')) void updateCredential('clear', steps[index]);
    });
    guide.addEventListener('change', event => {
      if (!event.target.matches('[data-house-check]')) return;
      const { id } = steps[index];
      const checked = event.target.checked;
      if (!setComplete(id, checked)) event.target.checked = !checked;
    });
    guide.addEventListener('submit', event => {
      event.preventDefault();
      if (event.target.matches('[data-house-auth]')) {
        const input = event.target.elements.token, token = input.value.trim();
        input.value = '';
        if (token) void updateCredential('connect', steps[index], token);
        return;
      }
      const form = event.target;
      const nextHosting = Object.fromEntries(domains.map(domain => [domain, form.elements.namedItem(domain).value]));
      const nextCompleted = new Set([...completed, 'hosting']);
      if (save({ nextHosting, nextCompleted })) {
        hosting = nextHosting;
        completed = nextCompleted;
        guide.querySelector('[data-house-count]').textContent = `${completed.size} complete`;
        report('Hosting plan saved on this installation.');
      }
    });
    dialog.addEventListener('close', () => {
      const input = guide.querySelector('input[type="password"]');
      if (input) input.value = '';
    }, { once: true });

    render({ focus: true });
    Promise.resolve().then(() => credentials('status')).then(result => { authorization = result; }, () => { authorization = { available: false }; }).then(() => {
      if (active() && steps[index].dashboard) render({ focus: guide.querySelector('h3') === document.activeElement });
    });
  };
}
