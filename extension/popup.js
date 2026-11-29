'use strict';

const VAULT_URL = 'https://ryanwang688.github.io/private-vault/';
const VAULT_MATCH = 'https://ryanwang688.github.io/private-vault/*';

const $ = (id) => document.getElementById(id);

let activeTabId = null;
let activeHost = '';

function cleanTabTitle(title, url) {
  let t = (title || '').trim();
  t = t
    .replace(/^(?:登录|注册|登入|Sign\s*in|Sign\s*up|Log\s*in|Register)\s*[-|–—·:]\s*/i, '')
    .replace(/\s*[-|–—·:]\s*(?:登录|注册|登入|账号登录|用户注册|Sign\s*in|Sign\s*up|Log\s*in|Register)$/i, '')
    .trim();
  if (t) return t;
  try { return new URL(url).hostname; } catch { return ''; }
}

function genStrongPassword(len = 20) {
  const cs = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+?';
  const lim = Math.floor(0x100000000 / cs.length) * cs.length;
  const out = [];
  while (out.length < len) {
    const buf = new Uint32Array(len * 2);
    crypto.getRandomValues(buf);
    for (const x of buf) if (x < lim && out.length < len) out.push(cs[x % cs.length]);
  }
  return out.join('');
}

function queryPageCreds(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: 'PV_SCRAPE_PAGE' }, (res) => {
      void chrome.runtime.lastError;
      resolve(res || null);
    });
  });
}

function getTabCachedCred(tabId, host) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'PV_GET_TAB_CRED', tabId, host }, (res) => {
      void chrome.runtime.lastError;
      resolve((res && res.data) || null);
    });
  });
}

(async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    activeTabId = tab.id;
    const isHttp = /^https?:\/\//i.test(tab.url || '');
    if (isHttp && !tab.url.startsWith(VAULT_URL)) {
      try { activeHost = new URL(tab.url).hostname.toLowerCase(); } catch {}
      $('url').value = tab.url;
      $('title').value = cleanTabTitle(tab.title, tab.url);

      const [scraped, cached] = await Promise.all([
        queryPageCreds(tab.id),
        getTabCachedCred(tab.id, activeHost),
      ]);
      const pick = (a, b) => (a && String(a).trim() ? a : b) || '';
      const merged = {
        title: pick(scraped && scraped.title, cached && cached.title),
        url: pick(scraped && scraped.url, cached && cached.url),
        username: pick(scraped && scraped.username, cached && cached.username),
        password: pick(scraped && scraped.password, cached && cached.password),
        note: pick(scraped && scraped.note, cached && cached.note),
      };
      if (merged.title) $('title').value = merged.title;
      if (merged.url) $('url').value = merged.url;
      if (merged.username) $('username').value = merged.username;
      if (merged.password) $('password').value = merged.password;
      if (merged.note) $('note').value = merged.note;
    }
  }

  const settings = await chrome.storage.local.get({ autoPrompt: true, ignoredHosts: [] });
  $('auto-prompt').checked = settings.autoPrompt !== false;
  const ignored = Array.isArray(settings.ignoredHosts) ? settings.ignoredHosts : [];
  if (activeHost && ignored.includes(activeHost)) {
    $('unignore-btn').hidden = false;
  }

  $('auto-prompt').addEventListener('change', () => {
    chrome.storage.local.set({ autoPrompt: $('auto-prompt').checked });
  });

  $('unignore-btn').addEventListener('click', async () => {
    const cur = await chrome.storage.local.get({ ignoredHosts: [] });
    const next = (cur.ignoredHosts || []).filter((h) => h !== activeHost);
    await chrome.storage.local.set({ ignoredHosts: next });
    $('unignore-btn').hidden = true;
  });

  $('gen-pw').addEventListener('click', () => {
    const pw = genStrongPassword(20);
    const inp = $('password');
    inp.value = pw;
    inp.type = 'text';
    $('toggle-pw').textContent = '隐藏';
    if (activeTabId != null) {
      chrome.tabs.sendMessage(activeTabId, { type: 'PV_FILL_PASSWORD', password: pw }, (res) => {
        void chrome.runtime.lastError;
        if (res && res.ok) {
          $('sub').textContent = `已生成强密码并自动填入网页（${res.count} 个密码框）`;
        } else {
          $('sub').textContent = '已生成强密码（当前页面未检测到密码框）';
        }
      });
    }
  });

  $('toggle-pw').addEventListener('click', () => {
    const inp = $('password');
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    $('toggle-pw').textContent = show ? '隐藏' : '显示';
  });

  $('open-vault').addEventListener('click', async () => {
    const tabs = await chrome.tabs.query({ url: VAULT_MATCH });
    if (tabs.length > 0) {
      await chrome.windows.update(tabs[0].windowId, { focused: true }).catch(() => {});
      await chrome.tabs.update(tabs[0].id, { active: true }).catch(() => {});
    } else {
      await chrome.tabs.create({ url: VAULT_URL, active: true });
    }
    window.close();
  });

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('err').textContent = '';

    const title = $('title').value.trim();
    const username = $('username').value.trim();
    const password = $('password').value;
    const url = $('url').value.trim();
    const note = $('note').value.trim();

    if (!username && !password && !url) {
      $('err').textContent = '请至少填写账号、密码或网址中的一项';
      return;
    }

    $('save-btn').disabled = true;
    $('save-btn').textContent = '正在发送到密匣…';

    chrome.runtime.sendMessage({
      type: 'PV_SAVE_TO_VAULT',
      tabId: activeTabId,
      payload: { title, username, password, url, note },
    }, () => {
      void chrome.runtime.lastError;
      window.close();
    });
  });
})();
