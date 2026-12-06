const defaults = require('../../etc/default/defaults.json');

function eternalMode({ uid, confined = false, permissions = defaults.backend_permissions } = {}) {
  if (confined || permissions !== 'yolo') return 'samuel';
  return uid === 0 ? 'exodus' : 'genesis';
}

function eternalSession({
  uid, confined = false, agent = defaults.backend_agent,
  permissions = defaults.backend_permissions, reasoning = defaults.backend_reasoning,
} = {}) {
  const mode = eternalMode({ uid, confined, permissions });
  return {
    mode, uid: uid ?? null,
    agent: mode === 'samuel' ? 'codex' : agent,
    permissions: confined ? 'read-only' : permissions,
    reasoning,
  };
}

module.exports = { eternalMode, eternalSession };
