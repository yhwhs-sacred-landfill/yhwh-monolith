const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { root } = require('../../lib/paths.cjs');
const { senderDomains, verificationURL } = require('../../lib/merch-sites.cjs');

const engine = path.join(root, 'lib/yhwh/merch-mail.py').replace(
  `${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`,
);
const validEmail = value => typeof value === 'string' && value.length <= 254 && /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value);
const validServer = value => typeof value === 'string' && value.length <= 253 && /^(?:[a-z0-9]+(?:-[a-z0-9]+)*\.)+[a-z0-9]+$/i.test(value);

function runMail(request, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.YHWH_PYTHON || 'python3', ['-IB', engine], {
      stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
      signal: AbortSignal.any([signal, AbortSignal.timeout(48_000)]),
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      output += chunk;
      if (output.length > 256_000) child.kill();
    });
    child.on('error', error => reject(error.code === 'ENOENT' ? new Error('Mail verification requires Python 3 on this desktop.') : error));
    child.on('close', code => {
      if (code !== 0) return reject(new Error('The mailbox check stopped. Try again.'));
      try {
        const result = JSON.parse(output);
        if (result.error) return reject(new Error(result.error));
        resolve(result);
      } catch { reject(new Error('The mailbox returned an unreadable response.')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request));
  });
}

function createMerchMail(profile, safeStorage) {
  const filename = path.join(profile, 'merch-mail.enc');
  const canRemember = () => safeStorage.isEncryptionAvailable() && safeStorage.getSelectedStorageBackend?.() !== 'basic_text';
  let account, loading, connecting = false;
  async function load() {
    if (!loading) loading = (async () => {
      if (!canRemember()) return;
      try {
        const data = JSON.parse(safeStorage.decryptString(await fs.readFile(filename)));
        if (validEmail(data.email) && validServer(data.server) && typeof data.password === 'string') account = { ...data, remembered: true };
      } catch { /* The OS keyring may have changed. Reconnect in setup. */ }
    })();
    return loading;
  }
  const forgetFile = () => fs.unlink(filename).catch(error => { if (error.code !== 'ENOENT') throw error; });

  async function status() {
    await load();
    const { email, server, remembered } = account || {};
    return { email, server, remembered, canRemember: canRemember() };
  }

  async function connect(input) {
    if (connecting) throw new Error('A mailbox connection is already in progress.');
    const { email, server, password, remember } = input || {};
    if (!validEmail(email) || !validServer(server) || typeof password !== 'string' || !/^[ -~]{1,256}$/.test(password)) {
      throw new Error('Enter the mailbox email, IMAP hostname, and an app password.');
    }
    if (remember && !canRemember()) throw new Error('The OS keyring is unavailable. Connect for this session.');
    connecting = true;
    try {
      await load();
      const credentials = { email, server: server.toLowerCase(), password: server.toLowerCase() === 'imap.gmail.com' ? password.replaceAll(' ', '') : password };
      await runMail({ action: 'connect', ...credentials }, AbortSignal.timeout(15_000));
      if (remember) {
        const draft = `${filename}.${randomUUID()}.tmp`;
        await fs.mkdir(profile, { recursive: true, mode: 0o700 });
        try {
          await fs.writeFile(draft, safeStorage.encryptString(JSON.stringify(credentials)), { mode: 0o600, flag: 'wx' });
          await fs.rename(draft, filename);
        } finally {
          await fs.unlink(draft).catch(error => { if (error.code !== 'ENOENT') throw error; });
        }
      } else await forgetFile();
      account = { ...credentials, remembered: !!remember };
      return status();
    } finally { connecting = false; }
  }

  async function disconnect() {
    if (connecting) throw new Error('Wait for the mailbox connection to finish.');
    await load();
    await forgetFile();
    account = undefined;
    return status();
  }

  async function find(provider, requestedEmail, signal) {
    await load();
    if (!account) throw new Error('Connect a mailbox in the setup guide first.');
    const recipient = requestedEmail || account.email;
    if (!validEmail(recipient)) throw new Error('Enter the email address used for this shop.');
    const { email, server, password } = account;
    const result = await runMail({ action: 'find', email, server, password, recipient,
      domains: senderDomains[provider], since: Math.floor(Date.now() / 1000) - 900 }, signal);
    return result.messages.flatMap(message => {
      const links = [...new Set(message.links.map(link => verificationURL(provider, link)).filter(Boolean))];
      const code = /^[0-9]{4,8}$/.test(message.code || '') ? message.code : undefined;
      return code || links.length === 1 ? [{ code, link: links.length === 1 ? links[0] : undefined }] : [];
    });
  }

  return { status, connect, disconnect, find };
}

module.exports = { createMerchMail };
