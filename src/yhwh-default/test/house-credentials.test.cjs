const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createHouseCredentials } = require('../app/house-credentials.cjs');

const empty = { godaddy: false, cloudflare: false };
const godaddyToken = 'fixture-godaddy-token';
const cloudflareToken = 'fixture-cloudflare-token';

async function fixture(t, { backend = 'gnome_libsecret', fetch } = {}) {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'yhwh-house-'));
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  const ciphertexts = new Map();
  const safeStorage = {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => backend,
    encryptString(token) {
      const id = randomUUID();
      ciphertexts.set(id, token);
      return Buffer.from(id);
    },
    decryptString: encrypted => ciphertexts.get(encrypted.toString()),
  };
  const requests = [];
  const adapter = { fetch: async (url, options) => {
    requests.push({ url, options });
    if (fetch) return fetch(url, options);
    if (url.startsWith('https://api.godaddy.com/')) return Response.json({ domain: url.split('/').at(-1) });
    const name = new URL(url).searchParams.get('name');
    return Response.json({ success: true, result: [{ name }] });
  } };
  return { profile, requests, call: createHouseCredentials(profile, safeStorage, adapter), reopen: () => createHouseCredentials(profile, safeStorage, adapter) };
}

test('house tokens are scoped to two read-only provider lookups and stay encrypted on disk', async t => {
  const { profile, requests, call, reopen } = await fixture(t);
  assert.deepEqual(await call('status'), { available: true, providers: empty });
  assert.deepEqual(await call('connect', 'godaddy', godaddyToken), { available: true, providers: { ...empty, godaddy: true } });
  const connected = await call('connect', 'cloudflare', cloudflareToken);
  assert.deepEqual(connected, { available: true, providers: { godaddy: true, cloudflare: true } });
  assert.deepEqual(requests.map(({ url }) => url), [
    'https://api.godaddy.com/v3/domains/domain-names/thedynamiclinker.com',
    'https://api.godaddy.com/v3/domains/domain-names/wethenameless.com',
    'https://api.cloudflare.com/client/v4/zones?name=thedynamiclinker.com',
    'https://api.cloudflare.com/client/v4/zones?name=wethenameless.com',
  ]);
  for (const [index, { options }] of requests.entries()) {
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.Authorization, `Bearer ${index < 2 ? godaddyToken : cloudflareToken}`);
  }
  assert.deepEqual((await fs.readdir(profile)).sort(), ['house-cloudflare.enc', 'house-godaddy.enc']);
  for (const provider of ['godaddy', 'cloudflare']) {
    const file = path.join(profile, `house-${provider}.enc`);
    assert.doesNotMatch(await fs.readFile(file, 'utf8'), /fixture-/);
    if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  }
  const restarted = reopen();
  assert.deepEqual(await restarted('check', 'godaddy'), connected);
  assert.deepEqual(requests.slice(-2).map(({ options }) => options.headers.Authorization), [`Bearer ${godaddyToken}`, `Bearer ${godaddyToken}`]);
  assert.deepEqual(await restarted('clear', 'godaddy'), { available: true, providers: { ...empty, cloudflare: true } });
  assert.deepEqual(await fs.readdir(profile), ['house-cloudflare.enc']);
});

test('one inaccessible domain rejects a replacement without leaking provider responses or discarding earlier access', async t => {
  const replacement = 'fixture-replacement-token';
  const { call, profile } = await fixture(t, { fetch: (url, { headers }) => {
    const name = new URL(url).searchParams.get('name');
    if (name === 'wethenameless.com' && headers.Authorization === `Bearer ${replacement}`) {
      return Response.json({ message: replacement }, { status: 403 });
    }
    return Response.json({ success: true, result: [{ name }] });
  } });
  await call('connect', 'cloudflare', cloudflareToken);
  const file = path.join(profile, 'house-cloudflare.enc');
  const before = await fs.readFile(file);
  await assert.rejects(call('connect', 'cloudflare', replacement), error => {
    assert.match(error.message, /Cloudflare.*wethenameless\.com/);
    assert.ok(!error.message.includes(replacement));
    return true;
  });
  assert.deepEqual(await fs.readFile(file), before);
  await call('check', 'cloudflare');
});

test('invalid, missing, or insecure credentials never reach a provider or disk', async t => {
  const blocked = await fixture(t, { backend: 'basic_text' });
  assert.deepEqual(await blocked.call('status'), { available: false, providers: empty });
  await assert.rejects(blocked.call('connect', 'godaddy', godaddyToken), /available OS credential store/);
  assert.deepEqual(blocked.requests, []);
  assert.deepEqual(await fs.readdir(blocked.profile), []);

  const allowed = await fixture(t);
  await assert.rejects(allowed.call('connect', '../../secrets', godaddyToken), /Unknown hosting credential operation/);
  await assert.rejects(allowed.call('connect', 'godaddy', `${godaddyToken}\r\nBad: yes`), /Enter the API token/);
  await assert.rejects(allowed.call('check', 'godaddy'), /Could not read the saved token/);
  assert.deepEqual(allowed.requests, []);
  assert.deepEqual(await fs.readdir(allowed.profile), []);
});
