const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { houseDomains, houseProviders, unavailableCredentials } = require('../../lib/house-setup.cjs');

const providers = {
  godaddy: {
    name: 'GoDaddy',
    url: domain => `https://api.godaddy.com/v3/domains/domain-names/${domain}`,
    contains: (data, domain) => data?.domain === domain,
  },
  cloudflare: {
    name: 'Cloudflare',
    url: domain => `https://api.cloudflare.com/client/v4/zones?name=${domain}`,
    contains: (data, domain) => data?.success === true && Array.isArray(data.result) && data.result.some(zone => zone?.name === domain),
  },
};

const validToken = token => typeof token === 'string' && token.length <= 4096 && /^[A-Za-z0-9._~+/-]+=*$/.test(token);

async function verifyDomain(fetch, provider, domain, token) {
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  const signal = AbortSignal.timeout(10_000);
  let response;
  try { response = await fetch(provider.url(domain), { method: 'GET', headers, signal, redirect: 'error', cache: 'no-store' }); }
  catch { throw new Error(`Could not reach ${provider.name} to check ${domain}. Try again.`); }
  if (response.status === 401) throw new Error(`${provider.name} did not accept this token. Check its expiration and try again.`);
  if (response.status === 403 || response.status === 404) {
    throw new Error(`${provider.name} did not grant access to ${domain}. Check the account, token permissions, and domain.`);
  }
  if (response.status === 429) throw new Error(`${provider.name} is limiting requests. Wait a moment and try again.`);
  if (!response.ok) throw new Error(`${provider.name} could not check ${domain}. Try again.`);
  let data;
  try { data = await response.json(); }
  catch { throw new Error(`${provider.name} returned an unreadable response for ${domain}. Try again.`); }
  if (!provider.contains(data, domain)) throw new Error(`${provider.name} could not verify ${domain}. Check the account, token permissions, and domain.`);
}

function createHouseCredentials(profile, safeStorage, { fetch = globalThis.fetch } = {}) {
  const pending = new Set();
  const available = () => safeStorage.isEncryptionAvailable()
    && !['basic_text', 'unknown'].includes(safeStorage.getSelectedStorageBackend?.());
  const filename = provider => path.join(profile, `house-${provider}.enc`);

  async function status() {
    if (!available()) return unavailableCredentials('status');
    try {
      const saved = await Promise.all(houseProviders.map(async provider => {
        const file = await fs.stat(filename(provider), { throwIfNoEntry: false });
        return [provider, Boolean(file?.isFile())];
      }));
      return { available: true, providers: Object.fromEntries(saved) };
    } catch { throw new Error('Could not read the saved hosting credentials.'); }
  }

  async function save(provider, token) {
    const destination = filename(provider);
    const draft = `${destination}.${randomUUID()}.tmp`;
    try {
      if (!available()) throw new Error();
      const ciphertext = safeStorage.encryptString(token);
      await fs.mkdir(profile, { recursive: true, mode: 0o700 });
      await fs.writeFile(draft, ciphertext, { mode: 0o600, flag: 'wx' });
      await fs.rename(draft, destination);
    } catch { throw new Error('Could not save the token in the OS credential store.'); }
    finally { await fs.rm(draft, { force: true }).catch(() => {}); }
  }

  async function read(provider) {
    try { return safeStorage.decryptString(await fs.readFile(filename(provider))); }
    catch { throw new Error('Could not read the saved token from the OS credential store. Re-enter it to check access.'); }
  }

  return async function call(action, provider, token) {
    if (action === 'status') return status();
    if (!houseProviders.includes(provider) || !['connect', 'check', 'clear'].includes(action)) throw new Error('Unknown hosting credential operation.');
    if (action !== 'clear' && !available()) return unavailableCredentials(action);
    if (pending.has(provider)) throw new Error('A credential check for this provider is already in progress.');
    pending.add(provider);
    try {
      if (action === 'clear') {
        try { await fs.rm(filename(provider), { force: true }); }
        catch { throw new Error('Could not remove the saved hosting token.'); }
      } else {
        const credential = action === 'check' ? await read(provider) : token;
        if (!validToken(credential)) throw new Error('Enter the API token supplied by the provider.');
        const results = await Promise.allSettled(houseDomains.map(domain => verifyDomain(fetch, providers[provider], domain, credential)));
        const failure = results.find(result => result.status === 'rejected');
        if (failure) throw failure.reason;
        if (action === 'connect') await save(provider, credential);
      }
      return status();
    } finally { pending.delete(provider); }
  };
}

module.exports = { createHouseCredentials };
