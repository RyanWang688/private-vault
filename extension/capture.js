'use strict';

(() => {
  if (location.href.startsWith('https://ryanwang688.github.io/private-vault/')) return;

  const isTop = window === window.top;
  let lastCaptureSig = '';
  let lastCaptureAt = 0;
  let lastTypedUser = '';
  let lastTypedUserAt = 0;
  let promptHostEl = null;

  function isVisible(el) {
    if (!el || el.disabled || el.type === 'hidden') return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function cleanTitle() {
    const metaSelectors = [
      'meta[property="og:site_name"]',
      'meta[name="application-name"]',
      'meta[name="apple-mobile-web-app-title"]',
    ];
    for (const sel of metaSelectors) {
      const m = document.querySelector(sel);
      const v = m && m.content ? m.content.trim() : '';
      if (v && v.length <= 40) return v;
    }
    let t = (document.title || '').trim();
    t = t
      .replace(/^(?:登录|注册|登入|首页|欢迎|Sign\s*in|Sign\s*up|Log\s*in|Register)\s*[-|–—·:]\s*/i, '')
      .replace(/\s*[-|–—·:]\s*(?:登录|注册|登入|账号登录|用户注册|首页|官网|Sign\s*in|Sign\s*up|Log\s*in|Register)$/i, '')
      .trim();
    if (t.length > 40) {
      const parts = t.split(/\s*(?:-|\||–|—|·)\s*/).map((s) => s.trim()).filter(Boolean);
      if (parts.length > 1) {
        const shortest = parts.reduce((a, b) => (a.length <= b.length ? a : b));
        if (shortest.length >= 2 && shortest.length <= 40) t = shortest;
      }
    }
    return t || location.hostname.replace(/^www\./i, '');
  }

  function extractDescription() {
    const selectors = [
      'meta[name="description"]',
      'meta[property="og:description"]',
      'meta[name="twitter:description"]',
    ];
    for (const sel of selectors) {
      const m = document.querySelector(sel);
      const v = m && m.content ? m.content.replace(/\s+/g, ' ').trim() : '';
      if (v) return v.slice(0, 240);
    }
    return '';
  }

  function cleanUrl() {
    const q = location.search || '';
    if (q.length > 100 || /redirect|return|next|callback|state|token|code=/i.test(q)) {
      return location.origin + location.pathname;
    }
    return location.href;
  }

  function looksLikeUsernameField(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    const tp = (el.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel'].includes(tp)) return false;
    if (tp === 'email') return true;
    const ac = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (/\b(username|email)\b/.test(ac)) return true;
    const hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].filter(Boolean).join(' ');
    return /user|mail|account|login|phone|mobile|tel|identifier|账号|邮箱|手机|用户/i.test(hint);
  }

  function findUsernameNear(pwInput, scope) {
    const root = scope || document;
    const allInputs = [...root.querySelectorAll('input')].filter((el) => isVisible(el));
    const candidates = allInputs.filter((el) => ['text', 'email', 'tel'].includes((el.type || 'text').toLowerCase()));

    const strong = candidates.find((el) => el.value.trim() && looksLikeUsernameField(el));
    if (strong) return strong.value.trim();

    if (pwInput) {
      const beforePw = candidates.filter(
        (el) => el.value.trim() && (el.compareDocumentPosition(pwInput) & Node.DOCUMENT_POSITION_FOLLOWING)
      );
      if (beforePw.length > 0) return beforePw[beforePw.length - 1].value.trim();
    }

    const anyText = candidates.find((el) => el.value.trim());
    if (anyText) return anyText.value.trim();

    if (lastTypedUser && Date.now() - lastTypedUserAt < 300000) {
      return lastTypedUser;
    }
    return '';
  }

  function extractCreds(preferredScope) {
    const scopes = [];
    if (preferredScope && preferredScope !== document) scopes.push(preferredScope);
    scopes.push(document);

    for (const scope of scopes) {
      const pws = [...scope.querySelectorAll('input[type="password"]')].filter((el) => el.value && isVisible(el));
      if (pws.length > 0) {
        const pwInput = pws[0];
        const formScope = pwInput.form || preferredScope || document;
        return {
          title: cleanTitle(),
          url: cleanUrl(),
          host: location.hostname.toLowerCase(),
          username: findUsernameNear(pwInput, formScope),
          password: pwInput.value,
          note: extractDescription(),
        };
      }
    }
    return null;
  }

  function sendSafe(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          void chrome.runtime.lastError;
          resolve(res || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function captureFrom(scope) {
    const creds = extractCreds(scope);
    if (!creds || !creds.password) return;
    const sig = creds.host + '\0' + creds.username + '\0' + creds.password;
    const now = Date.now();
    if (sig === lastCaptureSig && now - lastCaptureAt < 800) return;
    lastCaptureSig = sig;
    lastCaptureAt = now;
    lastTypedUser = '';
    sendSafe({ type: 'PV_CAPTURED_CRED', data: creds });
  }

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (looksLikeUsernameField(t) && t.value.trim()) {
      lastTypedUser = t.value.trim();
      lastTypedUserAt = Date.now();
    }
  }, true);

  document.addEventListener('submit', (e) => {
    const form = e.target && e.target.tagName === 'FORM' ? e.target : null;
    captureFrom(form || document);
  }, true);

  const SUBMIT_RE = /注册|登录|登入|继续|完成|提交|下一步|sign\s*up|sign\s*in|log\s*in|register|create\s*account|continue|submit|next/i;
  document.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('button, input[type="submit"], input[type="button"], [role="button"]') : null;
    if (!btn) return;
    const isSubmitType = btn.type === 'submit';
    const label = (btn.innerText || btn.value || btn.getAttribute('aria-label') || '').trim();
    if (!isSubmitType && !SUBMIT_RE.test(label)) return;
    captureFrom(btn.closest('form') || document);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const t = e.target;
    if (t && t.tagName === 'INPUT' && t.type === 'password' && t.value) {
      captureFrom(t.form || document);
    }
  }, true);

  // ---------------- 顶部提示条（仅顶层窗口） ----------------
  const PROMPT_CSS = `
    :host {
      all: initial;
      position: fixed;
      top: 16px;
      right: 16px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    * { box-sizing: border-box; }
    .card {
      width: 332px;
      background: #ffffff;
      color: #1a1b26;
      border: 1px solid rgba(26, 27, 38, 0.12);
      border-radius: 14px;
      box-shadow: 0 18px 44px rgba(15, 18, 36, 0.18), 0 2px 8px rgba(15, 18, 36, 0.08);
      padding: 14px 15px 13px;
      font-size: 13px;
      line-height: 1.45;
      animation: pv-in 0.22s cubic-bezier(0.22, 1, 0.36, 1);
    }
    @keyframes pv-in {
      from { opacity: 0; transform: translateY(-10px) scale(0.98); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }
    .head {
      display: flex;
      align-items: center;
      gap: 9px;
      margin-bottom: 11px;
    }
    .logo {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      background: #5a54e0;
      display: grid;
      place-items: center;
      flex: none;
    }
    .logo svg { width: 15px; height: 15px; }
    .title {
      font-size: 14px;
      font-weight: 600;
      flex: 1;
    }
    .close {
      appearance: none;
      border: none;
      background: transparent;
      color: #6b7280;
      width: 26px;
      height: 26px;
      border-radius: 7px;
      cursor: pointer;
      display: grid;
      place-items: center;
      font-size: 16px;
      line-height: 1;
    }
    .close:hover { background: rgba(0, 0, 0, 0.06); color: #111827; }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 9px;
    }
    .field label {
      font-size: 11.5px;
      color: #6b7280;
      font-weight: 500;
    }
    .inp-wrap {
      display: flex;
      align-items: center;
      border: 1px solid rgba(26, 27, 38, 0.14);
      border-radius: 9px;
      background: #f8f9fc;
      transition: border-color 0.15s, background 0.15s;
    }
    .inp-wrap:focus-within {
      border-color: #5a54e0;
      background: #ffffff;
    }
    .inp-wrap input {
      flex: 1;
      min-width: 0;
      border: none;
      outline: none;
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 13px;
      padding: 7px 10px;
    }
    .eye {
      appearance: none;
      border: none;
      background: transparent;
      color: #6b7280;
      cursor: pointer;
      padding: 0 9px;
      height: 30px;
      font-size: 12px;
      flex: none;
    }
    .eye:hover { color: #1a1b26; }
    .foot {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-top: 12px;
    }
    .spacer { flex: 1; }
    button.btn {
      appearance: none;
      border: 1px solid rgba(26, 27, 38, 0.14);
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 12.5px;
      font-weight: 500;
      padding: 6px 11px;
      border-radius: 8px;
      cursor: pointer;
    }
    button.btn:hover { background: rgba(0, 0, 0, 0.05); }
    button.btn.ghost {
      border-color: transparent;
      color: #6b7280;
      padding: 6px 6px;
      font-size: 12px;
    }
    button.btn.ghost:hover { color: #1a1b26; background: rgba(0, 0, 0, 0.04); }
    button.btn.primary {
      border-color: #5a54e0;
      background: #5a54e0;
      color: #ffffff;
      padding: 6px 14px;
    }
    button.btn.primary:hover { background: #4c46cf; }
    @media (prefers-color-scheme: dark) {
      .card {
        background: #1b1d28;
        color: #eceef7;
        border-color: rgba(255, 255, 255, 0.12);
        box-shadow: 0 20px 48px rgba(0, 0, 0, 0.5);
      }
      .close, .field label, .eye, button.btn.ghost { color: #9ca3af; }
      .close:hover { background: rgba(255, 255, 255, 0.08); color: #ffffff; }
      .inp-wrap {
        background: #13151e;
        border-color: rgba(255, 255, 255, 0.14);
      }
      .inp-wrap:focus-within { background: #0f1118; border-color: #7c77f2; }
      .eye:hover, button.btn.ghost:hover { color: #ffffff; }
      button.btn { border-color: rgba(255, 255, 255, 0.16); }
      button.btn:hover { background: rgba(255, 255, 255, 0.08); }
    }
  `;

  function removePrompt() {
    if (promptHostEl) {
      promptHostEl.remove();
      promptHostEl = null;
    }
  }

  function showPromptBar(data) {
    if (!isTop || !data || !data.password) return;
    removePrompt();

    const host = document.createElement('div');
    host.setAttribute('data-pv-ext', '1');
    const shadow = host.attachShadow({ mode: 'closed' });

    if (typeof CSSStyleSheet !== 'undefined' && shadow.adoptedStyleSheets) {
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(PROMPT_CSS);
        shadow.adoptedStyleSheets = [sheet];
      } catch {
        const st = document.createElement('style');
        st.textContent = PROMPT_CSS;
        shadow.appendChild(st);
      }
    } else {
      const st = document.createElement('style');
      st.textContent = PROMPT_CSS;
      shadow.appendChild(st);
    }

    const card = document.createElement('div');
    card.className = 'card';

    const head = document.createElement('div');
    head.className = 'head';
    const logo = document.createElement('div');
    logo.className = 'logo';
    logo.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="4" stroke="#fff" stroke-width="2"/><line x1="8" y1="12" x2="16" y2="12" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="12" r="2.2" fill="#fff"/></svg>';
    const titleEl = document.createElement('div');
    titleEl.className = 'title';
    titleEl.textContent = '保存到密匣？';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close';
    closeBtn.title = '关闭';
    closeBtn.textContent = '×';
    head.append(logo, titleEl, closeBtn);

    function makeField(label, value, isPw) {
      const f = document.createElement('div');
      f.className = 'field';
      const lb = document.createElement('label');
      lb.textContent = label;
      const wrap = document.createElement('div');
      wrap.className = 'inp-wrap';
      const inp = document.createElement('input');
      inp.type = isPw ? 'password' : 'text';
      inp.value = value || '';
      inp.autocomplete = 'off';
      wrap.append(inp);
      if (isPw) {
        const eye = document.createElement('button');
        eye.type = 'button';
        eye.className = 'eye';
        eye.textContent = '显示';
        eye.addEventListener('click', () => {
          const show = inp.type === 'password';
          inp.type = show ? 'text' : 'password';
          eye.textContent = show ? '隐藏' : '显示';
        });
        wrap.append(eye);
      }
      f.append(lb, wrap);
      return { f, inp };
    }

    const titleField = makeField('名称', data.title || location.hostname, false);
    const userField = makeField('账号 / 邮箱', data.username || '', false);
    const passField = makeField('密码', data.password || '', true);
    const noteField = makeField('备注 / 网站描述', data.note || '', false);

    const foot = document.createElement('div');
    foot.className = 'foot';
    const neverBtn = document.createElement('button');
    neverBtn.type = 'button';
    neverBtn.className = 'btn ghost';
    neverBtn.textContent = '此网站不再提示';
    const spacer = document.createElement('span');
    spacer.className = 'spacer';
    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'btn';
    skipBtn.textContent = '忽略';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn primary';
    saveBtn.textContent = '保存到密匣';
    foot.append(neverBtn, spacer, skipBtn, saveBtn);

    card.append(head, titleField.f, userField.f, passField.f, noteField.f, foot);
    shadow.appendChild(card);

    const dismiss = () => {
      removePrompt();
      sendSafe({ type: 'PV_DISMISS_PROMPT' });
    };
    closeBtn.addEventListener('click', dismiss);
    skipBtn.addEventListener('click', dismiss);
    neverBtn.addEventListener('click', () => {
      removePrompt();
      sendSafe({ type: 'PV_IGNORE_HOST', host: data.host || location.hostname.toLowerCase() });
    });
    saveBtn.addEventListener('click', () => {
      const payload = {
        title: titleField.inp.value.trim() || location.hostname,
        username: userField.inp.value.trim(),
        password: passField.inp.value,
        url: data.url || cleanUrl(),
        note: noteField.inp.value.trim(),
      };
      removePrompt();
      sendSafe({ type: 'PV_SAVE_TO_VAULT', payload });
    });

    (document.documentElement || document.body).appendChild(host);
    promptHostEl = host;
  }

  function setNativeValue(el, val) {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc && desc.set) desc.set.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === 'PV_SHOW_PROMPT' && isTop) {
      showPromptBar(msg.data);
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'PV_FILL_PASSWORD' && typeof msg.password === 'string') {
      const pws = [...document.querySelectorAll('input[type="password"]')].filter((el) => isVisible(el));
      pws.forEach((el) => setNativeValue(el, msg.password));
      sendResponse({ ok: pws.length > 0, count: pws.length });
      return;
    }
    if (msg.type === 'PV_SCRAPE_PAGE') {
      const creds = extractCreds(document);
      if (creds) {
        sendResponse(creds);
      } else if (isTop) {
        const anyUser = findUsernameNear(null, document);
        sendResponse({
          title: cleanTitle(),
          url: cleanUrl(),
          host: location.hostname.toLowerCase(),
          username: anyUser,
          password: '',
          note: extractDescription(),
        });
      }
      return;
    }
  });

  if (isTop) {
    sendSafe({ type: 'PV_GET_PENDING_PROMPT', host: location.hostname.toLowerCase() }).then((res) => {
      if (res && res.data) showPromptBar(res.data);
    });
  }
})();
