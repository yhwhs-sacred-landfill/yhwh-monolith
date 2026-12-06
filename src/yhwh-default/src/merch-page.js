import { merchTarget } from '../../lib/merch-sites.cjs';
import { randomUUID } from '../../lib/random-uuid.mjs';

export function showMerchPage({ modal, escape, service, on, id, request, getDetails, onReturn }) {
  const target = merchTarget(id, request);
  const token = randomUUID();
  const dialog = modal(target.preview ? 'Storefront preview' : target.label, `<section class="merch-browser">
    <div class="merch-browser-bar">
      <div class="merch-actions">
        <button type="button" data-shop-return>${onReturn ? 'Return to setup' : 'Return to YHWH'}</button>
        <button type="button" data-shop-back disabled>Page back</button>
        <button type="button" data-shop-reload>Reload</button>
        <button type="button" data-shop-focus title="Shift+Escape returns to YHWH">Focus page</button>
        ${target.assist ? `<button type="button" class="primary" data-shop-fill>${target.assist === 'address' ? 'Fill address' : 'Fill signup details'}</button>` : ''}
        ${!target.preview ? '<button type="button" data-shop-verify disabled>Use verification email</button>' : ''}
        <span class="merch-site" data-shop-site>${escape(new URL(target.url).hostname)}</span>
      </div>
      <small data-shop-status role="status">Loading provider page…</small>
      ${!target.preview ? '<button type="button" data-shop-code hidden>Show code</button><output data-shop-code-value aria-label="Verification code" hidden></output>' : ''}
    </div>
    <div class="merch-site-slot" aria-label="Provider page"></div>
  </section>`);
  const slot = dialog.querySelector('.merch-site-slot');
  const bar = dialog.querySelector('.merch-browser-bar');
  const status = bar.querySelector('[data-shop-status]');
  const back = bar.querySelector('[data-shop-back]');
  const verify = bar.querySelector('[data-shop-verify]');
  const reveal = bar.querySelector('[data-shop-code]');
  const code = bar.querySelector('[data-shop-code-value]');
  const fill = bar.querySelector('[data-shop-fill]');
  let closed = false, ready = false, waiting = false, retryFill, expireCode, canVerify = false;
  const action = (name, input) => service(name, token, input);
  const report = (text, error = false) => { status.textContent = text; status.classList.toggle('warning', error); };
  const point = () => {
    const { x, y, width, height } = slot.getBoundingClientRect();
    return { x, y, width, height };
  };
  const resize = new ResizeObserver(() => { if (!closed) action('bounds', point()).catch(() => {}); });

  function hideCode() {
    clearTimeout(expireCode);
    if (!code) return;
    reveal.hidden = code.hidden = true;
    code.value = '';
  }

  async function fillForm(automatic = false) {
    const details = getDetails(target.assist);
    if (!Object.values(details).some(Boolean)) {
      if (!automatic) report('Add your details in setup before asking me to fill the form.', true);
      return;
    }
    const fields = await action('fill', details);
    if (closed) return;
    if (fields?.length) report(`Filled ${fields.length} ${fields.length === 1 ? 'field' : 'fields'}. Review and continue on the page.`);
    else if (!automatic) report('I couldn’t match the form. Open the relevant fields on the provider page or enter the details there.', true);
  }

  function onPage(state) {
    if (closed || state.token !== token) return;
    if (state.returnToSetup) { leave(); return; }
    bar.querySelector('[data-shop-site]').textContent = state.hostname;
    back.disabled = !state.back;
    canVerify = state.canVerify;
    if (verify) verify.disabled = waiting || !canVerify;
    if (state.error) report(state.error, true);
    if (!state.ready) return;
    hideCode();
    if (!ready && !waiting && !status.classList.contains('warning')) {
      report(target.preview ? 'Visitor preview' : target.assist === 'profile' ? 'Use the provider page for passwords and phone or authenticator prompts.' : '');
    }
    ready = true;
    if (target.assist === 'profile') {
      clearTimeout(retryFill);
      retryFill = setTimeout(() => { if (!closed && !waiting) fillForm(true).catch(() => {}); }, 450);
    }
  }
  const unsubscribe = on('merch:page', onPage);

  function dispose() {
    if (closed) return;
    closed = true;
    clearTimeout(retryFill);
    hideCode();
    unsubscribe();
    resize.disconnect();
    dialog.removeEventListener('close', onClose);
    dialog.removeEventListener('cancel', cancel);
    action('close').catch(() => {});
  }

  function onClose() {
    if (!slot.isConnected || !dialog.open) dispose();
  }
  function leave() {
    dispose();
    if (onReturn) onReturn();
    else dialog.close();
  }
  function cancel(event) { event.preventDefault(); leave(); }
  const reportError = error => { if (!closed) report(error.message, true); };
  dialog.addEventListener('close', onClose);
  dialog.addEventListener('cancel', cancel);
  dialog.querySelector('[data-close]').onclick = leave;
  bar.querySelector('[data-shop-return]').onclick = leave;
  bar.querySelector('[data-shop-reload]').onclick = () => { report('Loading provider page…'); ready = false; action('reload').catch(reportError); };
  bar.querySelector('[data-shop-focus]').onclick = () => action('focus').catch(reportError);
  back.onclick = () => { report(''); action('back').catch(reportError); };
  if (fill) fill.onclick = () => fillForm().catch(reportError);
  if (reveal) reveal.onclick = async () => {
    try {
      const value = await action('show-code');
      if (closed) return;
      code.value = value;
      code.hidden = false;
      reveal.hidden = true;
      expireCode = setTimeout(hideCode, 30_000);
    } catch (error) { hideCode(); reportError(error); }
  };
  if (verify) verify.onclick = async () => {
    waiting = verify.disabled = true;
    hideCode();
    report('Checking the connected inbox for recent verification mail…');
    try {
      const result = await action('verify', getDetails('profile').email || '');
      if (closed) return;
      if (result === 'filled') report('Verification code filled. Continue on the provider page.');
      else if (result === 'opened') report('Opened the verification link here. Check the provider’s confirmation.');
      else if (result === 'link-failed') report('The verification page could not open. Request a fresh verification message or try again.', true);
      else if (result === 'missing') report('I didn’t find recent verification mail. Request a fresh email and try again.', true);
      else if (result === 'manual') {
        report('I found a code. Show it here and type it in the provider’s verification form.');
        reveal.hidden = false;
      }
      else report('Mailbox check ended when the provider page changed.');
    } catch (error) { reportError(error); }
    finally { waiting = false; verify.disabled = !canVerify; }
  };
  service('open', id, { token, request, rect: point() }).catch(reportError);
  resize.observe(slot);
  resize.observe(bar);
}
