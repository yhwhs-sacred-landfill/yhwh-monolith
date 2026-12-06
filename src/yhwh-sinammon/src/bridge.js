import { callChannels, eventChannels } from '../../lib/bridge-contract.cjs';

export function install(token, page) {
  if (location.href !== page) return;
  const listeners = new Map(eventChannels.map(channel => [channel, new Set()]));
  const allowed = new Set(callChannels);
  async function request(type, args) {
    const response = JSON.parse(await window.webkit.messageHandlers.sinammon.postMessage(JSON.stringify({ token, type, args })));
    if (response.error) throw new Error(response.error);
    const { value } = response;
    if (response.pdfBytes) value.bytes = Uint8Array.from(atob(response.pdfBytes), character => character.charCodeAt(0));
    return value;
  }
  function notify(type, ...args) { request(type, args).catch(error => console.error(error)); }
  Object.defineProperties(window, {
    yhwh: { value: Object.freeze({
      call(channel, ...args) {
        if (!allowed.has(channel)) throw new Error('Unknown operation.');
        return request('call', [channel, ...args]);
      },
      on(channel, callback) {
        const subscribers = listeners.get(channel);
        if (!subscribers) throw new Error('Unknown event.');
        subscribers.add(callback);
        return () => subscribers.delete(callback);
      },
      terminal(type, message) { if (['write', 'resize'].includes(type)) notify('terminal', type, message); },
      setInterfaceZoom(factor) { notify('zoom', factor); },
      setDeveloperMode(enabled) { notify('developer', enabled); },
      readClipboard() { return request('clipboard', []); },
    }) },
    sinammonEvent: { value(channel, value) {
      for (const callback of listeners.get(channel) || []) callback(value);
    } },
  });
}
