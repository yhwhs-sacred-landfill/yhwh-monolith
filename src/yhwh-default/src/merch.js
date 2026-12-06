import stores from '../../../etc/default/merch.json';
import { publicStoreUrl } from '../../lib/merch-sites.cjs';
import { showMerchPage } from './merch-page.js';
import { bindMerchMailbox, setupDetailsMarkup } from './merch-details.js';

const progressKey = 'yhwh:merch-setup:v1';
const connect = {
  id: 'connect',
  title: 'Connect the public storefront',
  body: 'Paste the public HTTPS shop address and preview what visitors see before saving.',
};

export function createMerch({ modal, escape, call, on, notice, settings, saveSettings }) {
  const entries = Object.entries(stores);
  const urlFor = store => publicStoreUrl(settings()[store.setting]);
  const labelFor = store => urlFor(store) ? `${store.label} storefront` : `${store.label} setup`;
  const service = (action, ...args) => call('merch', action, ...args);
  const details = { profile: { shopName: 'We — The Nameless' }, address: {} };
  const getDetails = kind => kind === 'address' ? { phone: details.profile.phone, ...details.address } : details.profile;
  let browserMode;
  const mode = () => browserMode ||= service('mode').catch(error => { browserMode = undefined; throw error; });
  async function openPage(id, request, onReturn) {
    const support = await mode();
    if (support === 'embedded') showMerchPage({ modal, escape, service, on, id, request, getDetails, onReturn });
    else if (support === 'sheet') await service('open', id, request);
    else throw new Error('The merch service browser is available in YHWH desktop and mobile.');
  }
  let progress;
  try { progress = JSON.parse(localStorage.getItem(progressKey)); } catch {}
  progress ||= {};
  function saveProgress(id, state) {
    const next = { ...progress, [id]: state };
    localStorage.setItem(progressKey, JSON.stringify(next));
    progress = next;
  }

  async function guide(id, editedUrl) {
    const support = await mode();
    const store = stores[id], steps = [...store.steps, connect];
    const previous = progress[id];
    let index = Math.max(0, steps.findIndex(step => step.id === previous?.step));
    let completed = new Set(Array.isArray(previous?.completed) ? previous.completed : []);
    let draft = editedUrl ?? (settings()[store.setting] || '');
    const dialog = modal(`${store.label} setup`, `<div class="merch-guide"></div>`);
    const host = dialog.querySelector('.merch-guide');
    const render = () => {
      const step = steps[index], final = step === connect;
      const count = steps.filter(item => completed.has(item.id)).length;
      const assisted = support === 'embedded' && step.assist;
      host.innerHTML = `${index === 0 ? `<p class="merch-intro">${escape(store.intro)}</p>` : ''}
        <p class="merch-progress"><small>Step ${index + 1} of ${steps.length} · <span data-merch-count aria-live="polite">${count} complete</span></small></p>
        <div class="setup-step">
          <h3 tabindex="-1">${escape(step.title)}</h3>
          <p>${escape(final && store.launch ? `${store.launch} ${step.body}` : step.body)}</p>
          ${final ? `<form data-merch-form novalidate>
            <label class="field"><span>Public storefront URL</span><input name="storefront" type="url" inputmode="url" autocomplete="off" spellcheck="false" aria-describedby="merch-status" value="${escape(draft)}"></label>
            <div class="merch-actions"><button type="button" data-merch-test>Preview storefront</button><button type="submit" class="primary">Save URL</button><button type="button" data-merch-clear ${settings()[store.setting] ? '' : 'disabled'}>Clear saved URL</button></div>
          </form>` : `
            ${assisted ? setupDetailsMarkup(step.assist, getDetails(step.assist), escape) : ''}
            <div class="merch-actions">
              ${step.work ? `<button type="button" class="primary" data-merch-visit="">${escape(step.work[0])}</button>` : ''}
              ${step.links.map(([label], link) => `<button type="button" data-merch-visit="${link}">${escape(label)}</button>`).join('')}
            </div>
            ${step.assist && support === 'sheet' ? '<p><small>You can use the provider’s own forms here. YHWH’s form filling and mailbox access use the desktop service browser.</small></p>' : ''}
            ${support === 'unavailable' ? '<p><small>Open this setup in Electron or YHWH mobile to use provider pages.</small></p>' : ''}
            ${support === 'embedded' && step.assist ? '<details class="merch-details"><summary>Verification mailbox</summary><div data-merch-mailbox></div></details>' : ''}`}
          <label class="merch-check"><input type="checkbox" ${completed.has(step.id) ? 'checked' : ''}> Mark step complete</label>
          <small id="merch-status" data-merch-status role="status"></small>
        </div>
        <div class="dialog-actions merch-actions">
          <button type="button" data-merch-step="${index - 1}" ${index === 0 ? 'disabled' : ''}>Back</button>
          ${final ? '<button type="button" data-merch-done>Done</button>' : `<button type="button" data-merch-step="${steps.length - 1}">Storefront URL</button><button type="button" class="primary" data-merch-step="${index + 1}">Next</button>`}
        </div>`;
      const status = host.querySelector('[data-merch-status]');
      const report = (message, error = false) => { status.textContent = message; status.classList.toggle('warning', error); };
      const returnToGuide = () => guide(id, draft).catch(noticeError);
      const page = request => openPage(id, request, returnToGuide).catch(error => report(error.message, true));
      const heading = host.querySelector('h3');
      for (const field of host.querySelectorAll('.merch-form-grid input')) field.oninput = () => { details[step.assist][field.name] = field.value; };
      for (const button of host.querySelectorAll('[data-merch-visit]')) button.onclick = () => {
        const link = button.dataset.merchVisit;
        void page({ step: step.id, ...(link !== '' && { link: Number(link) }) });
      };
      const mailbox = host.querySelector('[data-merch-mailbox]');
      if (mailbox) mailbox.closest('details').addEventListener('toggle', () => {
        if (mailbox.closest('details').open && !mailbox.hasChildNodes()) bindMerchMailbox(mailbox, {
          service, escape, signupEmail: () => details.profile.email || '',
        });
      });
      const check = host.querySelector('.merch-check input');
      check.onchange = () => {
        const next = new Set(completed);
        if (check.checked) next.add(step.id);
        else next.delete(step.id);
        try {
          saveProgress(id, { step: step.id, completed: [...next] });
          completed = next;
          host.querySelector('[data-merch-count]').textContent = `${steps.filter(item => completed.has(item.id)).length} complete`;
        } catch (error) { check.checked = completed.has(step.id); report(error.message, true); }
      };
      for (const button of host.querySelectorAll('[data-merch-step]')) button.onclick = () => {
        const next = Number(button.dataset.merchStep);
        try { saveProgress(id, { step: steps[next].id, completed: [...completed] }); }
        catch (error) { report(error.message, true); return; }
        index = next;
        render();
      };
      if (final) {
        const form = host.querySelector('form'), input = form.elements.storefront;
        const clear = form.querySelector('[data-merch-clear]');
        input.oninput = () => { draft = input.value; input.removeAttribute('aria-invalid'); report(''); };
        const validated = () => {
          const url = publicStoreUrl(draft);
          if (url) return url;
          input.setAttribute('aria-invalid', 'true');
          report('Enter a public HTTPS storefront URL without sign-in details, query parameters, or a fragment.', true);
          input.focus();
        };
        form.querySelector('[data-merch-test]').onclick = () => {
          const url = validated();
          if (url) void page({ preview: url });
        };
        const save = async url => {
          const controls = host.querySelectorAll('input:not(:disabled), button:not(:disabled)');
          controls.forEach(control => { control.disabled = true; });
          try {
            if (url !== (settings()[store.setting] || '')) await saveSettings(store.setting, url);
            draft = input.value = settings()[store.setting] || '';
            input.removeAttribute('aria-invalid');
            if (draft !== url) report('Saved the default URL. This workspace has a configuration override.', true);
            else report(url ? `URL saved. “${store.word}” now opens it here.` : 'Storefront URL cleared.');
          } catch (error) { report(error.message, true); }
          finally {
            controls.forEach(control => { control.disabled = false; });
            clear.disabled = !settings()[store.setting];
          }
        };
        form.onsubmit = event => { event.preventDefault(); const url = validated(); if (url) void save(url); };
        clear.onclick = () => { void save(''); };
        host.querySelector('[data-merch-done]').onclick = () => dialog.close();
      }
      host.closest('.dialog-body').scrollTop = 0;
      heading.focus({ preventScroll: true });
    };
    render();
  }

  const noticeError = error => notice(error.message);
  return {
    links: () => `<p class="merch-links">${entries.map(([id, store]) => `<button type="button" data-merch-store="${id}" title="${escape(labelFor(store))}" aria-label="${escape(store.word + ' · ' + labelFor(store))}">${store.word}</button>`).join(' ')}!</p>`,
    configured: () => entries.some(([, store]) => urlFor(store)),
    async open(id) {
      if (!Object.hasOwn(stores, id)) return;
      const url = urlFor(stores[id]);
      if (url) await openPage(id, { preview: url });
      else await guide(id);
    },
    setup: () => modal('Merch store setup', `<div class="menu-list">${entries.map(([id, store]) => `<button type="button" data-merch-guide="${id}">${escape(store.label)} <span>Setup guide${urlFor(store) ? ' · Edit URL' : ''}</span></button>`).join('')}</div>`, dialog => {
      for (const button of dialog.querySelectorAll('[data-merch-guide]')) button.onclick = () => guide(button.dataset.merchGuide).catch(noticeError);
    }),
  };
}
