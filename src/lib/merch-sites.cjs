const stores = require('../../etc/default/merch.json');

const publicHostname = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const authHosts = {
  fourthwall: ['admin.fourthwall.com', 'auth.fourthwall.com', 'my-shop.fourthwall.com'],
  shopify: ['accounts.shopify.com', 'admin.shopify.com'],
  printify: ['printify.com', 'app.printify.com'],
};
const providerHosts = {
  fourthwall: [...authHosts.fourthwall, 'fourthwall.com', 'www.fourthwall.com', 'help.fourthwall.com', 'docs.fourthwall.com', 'products.fourthwall.com'],
  shopify: [...authHosts.shopify, 'shopify.com', 'www.shopify.com', 'apps.shopify.com', 'help.shopify.com', 'themes.shopify.com'],
  printify: [...authHosts.printify, 'www.printify.com', 'help.printify.com', 'printifyclassic.zendesk.com'],
};
const senderDomains = {
  fourthwall: ['fourthwall.com'],
  shopify: ['shopify.com', 'email.shopify.com', 'em.shopify.com'],
  printify: ['printify.com', 'email.printify.com'],
};

function httpsURL(value, permitPort = false) {
  if (typeof value !== 'string' || !/^https:\/\/[^\s\\]+$/i.test(value)) return null;
  try {
    const url = new URL(value);
    return (!permitPort && url.port) || url.username || url.password ? null : url;
  } catch { return null; }
}

function publicStoreUrl(value) {
  const url = httpsURL(typeof value === 'string' ? value.trim() : value, true);
  if (!url || !publicHostname.test(url.hostname.replace(/\.$/, '')) || url.search || url.hash) return '';
  if (Object.values(authHosts).flat().filter(host => host !== 'printify.com').includes(url.hostname.replace(/\.$/, '')) ||
      /^\/admin(?:\/|$)/i.test(url.pathname)) return '';
  return url.href;
}

function shopifyStoreAdmin(url) {
  return /^[a-z0-9-]+\.myshopify\.com$/.test(url.hostname) && /^\/admin(?:\/|$)/.test(url.pathname);
}

function providerFor(url) {
  return Object.keys(providerHosts).find(provider => providerHosts[provider].includes(url.hostname)) ||
    (shopifyStoreAdmin(url) ? 'shopify' : undefined);
}

function merchTarget(id, request) {
  if (!Object.hasOwn(stores, id)) throw new Error('Unknown merch store.');
  if (Object.hasOwn(request || {}, 'preview')) {
    const url = publicStoreUrl(request.preview);
    if (!url) throw new Error('Enter a public HTTPS storefront URL.');
    return { id, url, preview: true };
  }
  const step = stores[id].steps.find(item => item.id === request?.step);
  const link = request?.link;
  const entry = link === undefined ? step?.work : Number.isInteger(link) && step?.links[link];
  if (!entry) throw new Error('Unknown merch page.');
  const [label, url, assist] = entry;
  return { id, url, label, assist: link === undefined ? step.assist : assist, step: step.id };
}

function navigationAllowed(target, value) {
  const url = httpsURL(value, target.preview);
  if (!url) return false;
  if (target.preview) {
    const shop = new URL(target.url);
    return url.port === shop.port && url.hostname.replace(/^www\./, '') === shop.hostname.replace(/^www\./, '');
  }
  if (['payouts', 'payments'].includes(target.step) && ['connect.stripe.com', 'verify.stripe.com'].includes(url.hostname)) return true;
  const provider = providerFor(url);
  return target.id === 'fourthwall' ? provider === 'fourthwall' : ['shopify', 'printify'].includes(provider);
}

function automationProvider(target, value, action) {
  const url = httpsURL(value);
  if (target.preview || !url || !navigationAllowed(target, value)) return;
  if (action === 'address' && target.step === 'payouts' && url.hostname === 'connect.stripe.com') return 'fourthwall';
  const provider = providerFor(url);
  if (provider === 'printify' && url.hostname === 'printify.com' && !/^\/app(?:\/|$)/.test(url.pathname)) return;
  if (provider === 'shopify' && action === 'profile' && url.hostname === 'www.shopify.com' && url.pathname === '/free-trial') return provider;
  if (provider && (authHosts[provider].includes(url.hostname) || shopifyStoreAdmin(url))) return provider;
}

function verificationURL(provider, value) {
  const url = httpsURL(value);
  if (!url || !authHosts[provider]?.includes(url.hostname)) return '';
  const path = url.pathname.toLowerCase();
  if (/reset|forgot|unsubscribe|redirect/.test(path)) return '';
  if (/verif|confirmation|confirm[-_/]?email|activate/.test(path)) return url.href;
  if (provider === 'fourthwall' && url.hostname === 'auth.fourthwall.com' &&
      path === '/auth/realms/fourthwall/login-actions/action-token' && url.searchParams.has('key')) return url.href;
  return '';
}

module.exports = { publicStoreUrl, merchTarget, navigationAllowed, automationProvider, verificationURL, senderDomains };
