'use strict';

const VAULT_URL = 'https://ryanwang688.github.io/private-vault/';
const VAULT_MATCH = 'https://ryanwang688.github.io/private-vault/*';
const PROMPT_TTL_MS = 120000;
const TRANSFER_TTL_MS = 180000;

const SECOND_LEVEL_TLDS = new Set([
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'co.uk', 'org.uk', 'co.jp', 'ne.jp', 'com.au', 'com.hk', 'com.tw',
]);

function baseDomain(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '');
  const parts = h.split('.').filter(Boolean);
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  if (SECOND_LEVEL_TLDS.has(last2) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return last2;
}

async function getSettings() {
  const res = await chrome.storage.local.get({ autoPrompt: true, ignoredHosts: [] });
  return {
    autoPrompt: res.autoPrompt !== false,
    ignoredHosts: Array.isArray(res.ignoredHosts) ? res.ignoredHosts : [],
  };
}

async function getPrompts() {
  const res = await chrome.storage.session.get({ prompts: {} });
  return res.prompts && typeof res.prompts === 'object' ? res.prompts : {};
}

async function setPrompts(prompts) {
  await chrome.storage.session.set({ prompts });
}

async function clearPromptForTab(tabId) {
  if (tabId == null) return;
  const prompts = await getPrompts();
  if (prompts[tabId]) {
    delete prompts[tabId];
    await setPrompts(prompts);
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  clearPromptForTab(tabId).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return;

  (async () => {
    switch (msg.type) {
      case 'PV_CAPTURED_CRED': {
        const tabId = sender.tab && sender.tab.id;
        if (tabId == null || !msg.data || !msg.data.password) {
          sendResponse({ ok: false });
          return;
        }
        const { autoPrompt, ignoredHosts } = await getSettings();
        const host = String(msg.data.host || '').toLowerCase();
        if (!autoPrompt || (host && ignoredHosts.includes(host))) {
          sendResponse({ ok: false, ignored: true });
          return;
        }
        const entry = {
          title: String(msg.data.title || '').slice(0, 200),
          url: String(msg.data.url || '').slice(0, 2000),
          host,
          username: String(msg.data.username || '').slice(0, 300),
          password: String(msg.data.password || '').slice(0, 500),
          note: String(msg.data.note || '').slice(0, 500),
          ts: Date.now(),
        };
        const prompts = await getPrompts();
        prompts[tabId] = entry;
        await setPrompts(prompts);
        chrome.tabs.sendMessage(tabId, { type: 'PV_SHOW_PROMPT', data: entry }, { frameId: 0 }).catch(() => {});
        sendResponse({ ok: true });
        return;
      }

      case 'PV_GET_TAB_CRED': {
        const tabId = msg.tabId;
        if (tabId == null) {
          sendResponse({ data: null });
          return;
        }
        const prompts = await getPrompts();
        const entry = prompts[tabId];
        const host = String(msg.host || '').toLowerCase();
        if (!entry || Date.now() - entry.ts > PROMPT_TTL_MS || (host && entry.host && baseDomain(entry.host) !== baseDomain(host))) {
          sendResponse({ data: null });
          return;
        }
        sendResponse({ data: entry });
        return;
      }

      case 'PV_GET_PENDING_PROMPT': {
        const tabId = sender.tab && sender.tab.id;
        if (tabId == null) {
          sendResponse({ data: null });
          return;
        }
        const { autoPrompt, ignoredHosts } = await getSettings();
        const host = String(msg.host || '').toLowerCase();
        if (!autoPrompt || (host && ignoredHosts.includes(host))) {
          sendResponse({ data: null });
          return;
        }
        const prompts = await getPrompts();
        const entry = prompts[tabId];
        if (!entry) {
          sendResponse({ data: null });
          return;
        }
        const fresh = Date.now() - entry.ts <= PROMPT_TTL_MS;
        const sameSite = !host || !entry.host || baseDomain(entry.host) === baseDomain(host);
        if (!fresh || !sameSite) {
          if (!fresh) {
            delete prompts[tabId];
            await setPrompts(prompts);
          }
          sendResponse({ data: null });
          return;
        }
        sendResponse({ data: entry });
        return;
      }

      case 'PV_DISMISS_PROMPT': {
        const tabId = sender.tab && sender.tab.id;
        await clearPromptForTab(tabId);
        sendResponse({ ok: true });
        return;
      }

      case 'PV_IGNORE_HOST': {
        const tabId = sender.tab && sender.tab.id;
        const host = String(msg.host || '').toLowerCase().trim();
        if (host) {
          const { ignoredHosts } = await getSettings();
          if (!ignoredHosts.includes(host)) {
            ignoredHosts.push(host);
            await chrome.storage.local.set({ ignoredHosts });
          }
        }
        await clearPromptForTab(tabId);
        sendResponse({ ok: true });
        return;
      }

      case 'PV_SAVE_TO_VAULT': {
        const tabId = (sender.tab && sender.tab.id != null) ? sender.tab.id : msg.tabId;
        await clearPromptForTab(tabId);
        const reqId = crypto.randomUUID();
        const transfer = { reqId, payload: msg.payload || {}, ts: Date.now() };
        await chrome.storage.session.set({ transfer });

        const tabs = await chrome.tabs.query({ url: VAULT_MATCH });
        if (tabs.length > 0) {
          const target = tabs[0];
          await chrome.windows.update(target.windowId, { focused: true }).catch(() => {});
          await chrome.tabs.update(target.id, { active: true }).catch(() => {});
          chrome.tabs.sendMessage(target.id, {
            type: 'PV_DELIVER_TO_VAULT',
            reqId,
            payload: transfer.payload,
          }).catch(() => {});
        } else {
          await chrome.tabs.create({ url: VAULT_URL, active: true });
        }
        sendResponse({ ok: true });
        return;
      }

      case 'PV_VAULT_READY': {
        const res = await chrome.storage.session.get({ transfer: null });
        const transfer = res.transfer;
        if (!transfer || Date.now() - transfer.ts > TRANSFER_TTL_MS) {
          if (transfer) await chrome.storage.session.remove('transfer');
          sendResponse({ transfer: null });
          return;
        }
        sendResponse({ transfer });
        return;
      }

      case 'PV_VAULT_ACK': {
        const res = await chrome.storage.session.get({ transfer: null });
        if (res.transfer && res.transfer.reqId === msg.reqId) {
          await chrome.storage.session.remove('transfer');
        }
        sendResponse({ ok: true });
        return;
      }

      default:
        sendResponse({ ok: false });
    }
  })().catch(() => {
    try { sendResponse({ ok: false }); } catch {}
  });

  return true;
});
