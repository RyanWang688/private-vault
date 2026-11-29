'use strict';

(() => {
  function deliver(reqId, payload) {
    window.postMessage({ type: 'PV_EXT_ADD_LOGIN', reqId, payload }, location.origin);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'PV_DELIVER_TO_VAULT' && msg.reqId) {
      deliver(msg.reqId, msg.payload);
      sendResponse({ ok: true });
    }
  });

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    if (!e.data || e.data.type !== 'PV_EXT_ACK' || !e.data.reqId) return;
    try {
      chrome.runtime.sendMessage({
        type: 'PV_VAULT_ACK',
        reqId: e.data.reqId,
        status: e.data.status,
      }, () => { void chrome.runtime.lastError; });
    } catch {}
  });

  try {
    chrome.runtime.sendMessage({ type: 'PV_VAULT_READY' }, (res) => {
      void chrome.runtime.lastError;
      if (res && res.transfer && res.transfer.reqId) {
        deliver(res.transfer.reqId, res.transfer.payload);
      }
    });
  } catch {}
})();
