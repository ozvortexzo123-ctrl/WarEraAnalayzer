/* Admin Panel: "Discord notifications" box (founder only). The webhook link is a secret: it is sent to the server once,
   stored encrypted there, and never shown again (only a masked hint comes back). Self-mounts; app.js is untouched. */
(function () {
  'use strict';
  const view = document.getElementById('adminView'); if (!view) return;
  function h(tag, attrs) {
    const e = document.createElement(tag);
    for (const k in (attrs || {})) { const v = attrs[k]; if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
    for (let i = 2; i < arguments.length; i++) for (const c of [].concat(arguments[i])) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }
  async function call(path, method, body) {
    let r; try { r = await fetch(path, { method, headers: Object.assign({ 'X-Route': path, 'X-Method': method }, method === 'POST' ? { 'Content-Type': 'application/json' } : {}), body: method === 'POST' ? JSON.stringify(body || {}) : undefined }); } catch (_) { return { ok: false, message: 'Cannot reach the server.' }; }
    try { return await r.json(); } catch (_) { return { ok: false, message: 'The server returned an unreadable response.' }; }
  }
  function build() {
    const sec = h('section', { id: 'sec-webhook' }); const status = h('p', { class: 'neu', 'aria-live': 'polite' }); const hint = h('div', { class: 'sub2' });
    const input = h('input', { type: 'password', placeholder: 'https://discord.com/api/webhooks/…', 'aria-label': 'Discord webhook link', autocomplete: 'off', spellcheck: 'false' });
    const say = (t, cls) => { status.className = cls || 'neu'; status.textContent = t; };
    const busy = (b, on) => { b.disabled = on; };
    function paint(st) {
      hint.textContent = st.configured ? 'Connected: ' + (st.hint || 'webhook saved') : 'Not connected yet.';
      clearBtn.hidden = testBtn.hidden = !st.configured;
    }
    const saveBtn = h('button', { class: 'abtn ok', type: 'button', text: 'Save', onclick: async () => {
      const url = input.value.trim(); if (!url) return say('Paste the webhook link first.', 'neg');
      busy(saveBtn, true); const j = await call('/api/admin/webhook', 'POST', { action: 'set', url }); busy(saveBtn, false);
      if (!j.ok) return say(j.message || 'Failed.', 'neg'); input.value = ''; paint(j); say('Saved. Press "Send test" to check it.', 'pos');
    } });
    const testBtn = h('button', { class: 'abtn info', type: 'button', text: 'Send test', hidden: true, onclick: async () => {
      busy(testBtn, true); const j = await call('/api/admin/webhook', 'POST', { action: 'test' }); busy(testBtn, false);
      say(j.ok ? 'Test message sent to Discord ✅' : (j.message || 'Failed.'), j.ok ? 'pos' : 'neg');
    } });
    const clearBtn = h('button', { class: 'abtn danger', type: 'button', text: 'Remove', hidden: true, onclick: async () => {
      if (!clearBtn.dataset.armed) { clearBtn.dataset.armed = '1'; clearBtn.textContent = 'Sure?'; setTimeout(() => { delete clearBtn.dataset.armed; clearBtn.textContent = 'Remove'; }, 3000); return; }
      const j = await call('/api/admin/webhook', 'POST', { action: 'clear' }); delete clearBtn.dataset.armed; clearBtn.textContent = 'Remove';
      if (!j.ok) return say(j.message || 'Failed.', 'neg'); paint(j); say('Webhook removed. No more notifications.', 'neu');
    } });
    sec.append(h('h2', { text: 'Discord notifications' }), h('div', { class: 'panel' },
      h('p', { class: 'neu', style: 'margin-top:0', text: 'Paste a Discord webhook link. After every update you publish, the site posts "Website updated" to that channel by itself (on the first visit after the update goes live). The link is stored encrypted on the server and is never shown again.' }),
      hint, h('div', { class: 'search', style: 'margin-top:10px' }, input), h('div', { class: 'abtns', style: 'margin-top:10px' }, saveBtn, testBtn, clearBtn), status));
    call('/api/admin/webhook', 'GET').then((j) => { if (j.ok) paint(j); else say(j.message || 'Could not load the webhook status.', 'neg'); });
    return sec;
  }
  new MutationObserver(() => { if (view.querySelector('.adm-head .role.founder') && !view.querySelector('#sec-webhook')) view.append(build()); }).observe(view, { childList: true });
})();
