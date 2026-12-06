const fields = {
  profile: [
    ['email', 'Shop account email', 'email'], ['firstName', 'First name'], ['lastName', 'Last name'],
    ['shopName', 'Shop name'], ['phone', 'Contact phone', 'tel'],
  ],
  address: [
    ['organization', 'Business name'], ['line1', 'Street address'], ['line2', 'Unit or suite'], ['city', 'City'],
    ['region', 'State or region'], ['postal', 'Postal code'], ['country', 'Country code (e.g. US)'], ['phone', 'Contact phone', 'tel'],
  ],
};

export function setupDetailsMarkup(kind, values, escape) {
  return `<details class="merch-details" ${kind === 'profile' && !values.email ? 'open' : ''}>
    <summary>${kind === 'address' ? 'Address for this form' : 'Signup details'}</summary>
    <p>${kind === 'address' ? 'I made the heavens and the earth, Abe. They still want a street address.' : 'I’ll use these details on the provider’s page. They stay in this app session.'}</p>
    <div class="merch-form-grid">${fields[kind].map(([name, label, type = 'text']) =>
      `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${escape(values[name])}" maxlength="${name === 'country' ? 2 : 254}" autocomplete="off"></label>`,
    ).join('')}</div>
  </details>`;
}

export function bindMerchMailbox(section, { service, escape, signupEmail }) {
  section.textContent = 'Checking mailbox connection…';
  async function render(state) {
    if (!section.isConnected) return;
    if (state.email) {
      section.innerHTML = `<p>Connected to ${escape(state.email)}${state.remembered ? ' using the OS keyring' : ' for this session'}.</p>
        <button type="button">Disconnect mailbox</button><small role="status"></small>`;
      const disconnect = section.querySelector('button');
      disconnect.onclick = async () => {
        disconnect.disabled = true;
        try { await render(await service('mailbox:disconnect')); }
        catch (error) { section.querySelector('[role="status"]').textContent = error.message; }
        finally { disconnect.disabled = false; }
      };
      return;
    }
    const email = signupEmail();
    section.innerHTML = `<p>Connect the inbox that receives shop verification. Use its IMAP app password.</p>
      <form autocomplete="off">
        <div class="merch-form-grid">
          <label class="field"><span>Mailbox email</span><input name="email" type="email" value="${escape(email)}" required></label>
          <label class="field"><span>IMAP server</span><input name="server" value="${/@gmail\.com$/i.test(email) ? 'imap.gmail.com' : ''}" placeholder="imap.gmail.com" required></label>
          <label class="field"><span>Mail app password</span><input name="password" type="password" autocomplete="off" required></label>
        </div>
        ${state.canRemember ? '<label class="merch-check"><input type="checkbox" name="remember"> Remember with the OS keyring</label>' : ''}
        <button type="submit">Connect mailbox</button>
        <small role="status"></small>
      </form>`;
    const form = section.querySelector('form');
    const status = section.querySelector('[role="status"]');
    form.elements.email.onchange = () => {
      if (!form.elements.server.value && /@gmail\.com$/i.test(form.elements.email.value)) form.elements.server.value = 'imap.gmail.com';
    };
    form.onsubmit = async event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form));
      const controls = [...form.elements];
      controls.forEach(control => { control.disabled = true; });
      status.textContent = 'Connecting…';
      status.classList.remove('warning');
      try {
        const connected = await service('mailbox:connect', { ...data, email: data.email.trim(), server: data.server.trim(), remember: !!data.remember });
        form.elements.password.value = '';
        await render(connected);
      } catch (error) { status.textContent = error.message; status.classList.add('warning'); }
      finally { controls.forEach(control => { control.disabled = false; }); }
    };
  }
  service('mailbox:status').then(render).catch(error => { section.textContent = error.message; });
}
