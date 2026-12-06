// Runs in an isolated world in the provider's top frame. It receives values
// only for the requested fields, and never submits a form or reads its values.
function fillProviderFields(expectedURL, kind, values) {
  if (location.href !== expectedURL) return [];

  const normalize = value => String(value || '').trim().replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
  const fields = [...document.querySelectorAll('input, select')].filter(field =>
    !field.disabled && !field.readOnly && !field.closest('[inert], [aria-hidden="true"]') && field.getClientRects().length &&
    getComputedStyle(field).visibility === 'visible' &&
    (field instanceof HTMLSelectElement || ['text', 'email', 'tel', 'number', 'search'].includes(field.type)));
  const names = field => [field.name, field.id, field.placeholder, field.getAttribute('aria-label'),
    ...(field.getAttribute('aria-labelledby') || '').split(' ').map(id => document.getElementById(id)?.textContent),
    ...Array.from(field.labels || [], label => label.textContent),
  ].map(normalize);
  const rules = kind === 'address' ? {
    country: ['country', 'countryName', 'countryCode', 'country region'],
    organization: ['organization', 'company', 'companyName', 'businessName'],
    line1: ['address-line1', 'street-address', 'address', 'address1', 'address line 1', 'street', 'address line one', 'street address 1'],
    line2: ['address-line2', 'address2', 'address line 2', 'address line two', 'apt suite etc', 'apartment suite etc optional'],
    city: ['address-level2', 'city', 'town', 'locality', 'city town'],
    region: ['address-level1', 'state', 'province', 'region', 'provinceCode', 'stateCode', 'state province', 'state province region'],
    postal: ['postal-code', 'postalCode', 'zip', 'zipCode', 'zip postal code', 'postal zip code', 'postcode'],
    phone: ['tel', 'phone', 'phoneNumber'],
  } : kind === 'profile' ? {
    email: ['email', 'email address', 'your email', 'your email address', 'email required', 'shop email'],
    firstName: ['given-name', 'firstName', 'given name', 'your first name'],
    lastName: ['family-name', 'lastName', 'surname', 'your last name'],
    name: ['name', 'fullName', 'your name', 'legal name', 'full legal name'],
    shopName: ['shopName', 'storeName', 'shop title', 'your shop name', 'your store name', 'shop name optional'],
    phone: ['tel', 'phone', 'phoneNumber'],
  } : {
    code: ['one-time-code', 'otp', 'totp', 'code', 'verificationCode', 'securityCode', 'confirmationCode', 'deviceCode', 'six digit code'],
  };

  function supported(field, key) {
    const hints = rules[key].map(normalize);
    const autocomplete = normalize(field.autocomplete.split(/\s+/).at(-1));
    if (/^cc /.test(autocomplete)) return false;
    if (autocomplete && hints.includes(autocomplete)) return true;
    if (key === 'email' && field.type === 'email') return true;
    if (key === 'code' && !/auth|verif|confirm|challenge/.test(location.hostname + location.pathname)) {
      return names(field).some(name => /^(?:one time|verification|device|confirmation) code$/.test(name));
    }
    return names(field).some(name => hints.includes(name));
  }

  function set(field, value) {
    if (field instanceof HTMLSelectElement) {
      const variants = [value];
      if (kind === 'address' && supported(field, 'country')) {
        try { variants.push(new Intl.DisplayNames([document.documentElement.lang || 'en'], { type: 'region' }).of(value)); } catch {}
        try { variants.push(new Intl.DisplayNames(['en'], { type: 'region' }).of(value)); } catch {}
      }
      const choices = variants.map(normalize);
      const option = Array.from(field.options).find(item => !item.disabled &&
        [normalize(item.value), normalize(item.label)].some(choice => choices.includes(choice)));
      if (!option) return false;
      value = option.value;
    } else if (field.maxLength >= 0 && value.length > field.maxLength) return false;
    if (field.value === value) return true;
    if (kind === 'profile' && field.value && field instanceof HTMLInputElement) return false;
    const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    return field.value === value;
  }

  const matches = Object.fromEntries(Object.keys(rules).map(key => [key, fields.filter(field => supported(field, key))]));
  if (kind === 'address' && !matches.line1.length) return [];
  if (kind === 'code') {
    const single = matches.code.filter(field => field instanceof HTMLInputElement && field.maxLength !== 1);
    if (single.length === 1 && set(single[0], values.code)) return ['code'];
    const digits = fields.filter(field => field instanceof HTMLInputElement && field.maxLength === 1 &&
      (field.inputMode === 'numeric' || /otp|verification|code/.test(names(field).join(' '))));
    if (digits.length === values.code.length && digits.every(field => field.parentElement === digits[0].parentElement || field.form && field.form === digits[0].form) &&
        digits.every((field, index) => !field.value || field.value === values.code[index])) {
      return digits.every((field, index) => set(field, values.code[index])) ? ['code'] : [];
    }
    return [];
  }

  const filled = [];
  const used = new Set();
  for (const [key, candidates] of Object.entries(matches)) {
    if (!values[key] || candidates.length !== 1 || used.has(candidates[0])) continue;
    if (kind === 'address' && candidates[0].form && !matches.line1.some(field => !field.form || field.form === candidates[0].form)) continue;
    if (set(candidates[0], values[key])) { used.add(candidates[0]); filled.push(key); }
  }
  return filled;
}

module.exports = { fillProviderFields };
