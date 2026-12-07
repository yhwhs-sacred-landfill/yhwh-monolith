const houseDomains = ['thedynamiclinker.com', 'wethenameless.com'];
const houseProviders = ['godaddy', 'cloudflare'];

function unavailableCredentials(action) {
  if (action === 'status') return { available: false, providers: { godaddy: false, cloudflare: false } };
  throw new Error('Saving or checking API tokens requires YHWH desktop with an available OS credential store.');
}

module.exports = { houseDomains, houseProviders, unavailableCredentials };
