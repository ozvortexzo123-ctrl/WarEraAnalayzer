(function () {
  'use strict';
  const WE = window.WE;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const fmt = (n, d) => (n === null || n === undefined || !isFinite(n)) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d === undefined ? 1 : d, minimumFractionDigits: 0 });
  const KNOWN_RAR = new Set(WE.RARITIES);

  /* safe DOM builder: text only, never innerHTML with data */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const k in (attrs || {})) {
      const v = attrs[k]; if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
    return e;
  }

  const DEBUG = /[?&]debug\b/.test(location.search);
  if (!DEBUG) { const l = document.querySelector('#nav a[href="#sec-diag"]'); if (l) l.remove(); }
  const state = { me: null, imageTpl: null, data: null, skills: {}, current: {}, candidates: {}, result: null, assumptions: Object.assign({}, WE.DEFAULT_ASSUMPTIONS), filter: 'weapon' };

  /* ---------- background particles ---------- */
  (function particles() {
    const c = $('#bg'), x = c.getContext('2d'); let w, hh, pts = [];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    function size() { w = c.width = innerWidth; hh = c.height = innerHeight; pts = Array.from({ length: Math.min(70, Math.floor(w / 22)) }, () => ({ x: Math.random() * w, y: Math.random() * hh, vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25, r: Math.random() * 1.6 + .4 })); }
    function draw() {
      x.clearRect(0, 0, w, hh);
      for (const p of pts) {
        p.x += p.vx; p.y += p.vy; if (p.x < 0 || p.x > w) p.vx *= -1; if (p.y < 0 || p.y > hh) p.vy *= -1;
        x.fillStyle = 'rgba(251,191,36,.7)'; x.beginPath(); x.arc(p.x, p.y, p.r, 0, 7); x.fill();
      }
      for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
        const dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y, d = dx * dx + dy * dy;
        if (d < 14000) { x.strokeStyle = `rgba(251,191,36,${.14 * (1 - d / 14000)})`; x.beginPath(); x.moveTo(pts[i].x, pts[i].y); x.lineTo(pts[j].x, pts[j].y); x.stroke(); }
      }
      if (!reduce) requestAnimationFrame(draw);
    }
    addEventListener('resize', size); size(); draw();
  })();

  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }

  /* ---------- api helper / session ---------- */
  const KIND_TITLE = { user_not_found: 'Username not found', invalid_token: 'Invalid API token', forbidden: 'Missing permission', rate_limit: 'Rate limit', network: 'Network failure',
    server: 'WarEra server problem', not_found_endpoint: 'Endpoint not found', bad_request: 'Invalid request', unexpected: 'Unexpected API response', bad_input: 'Missing input', internal: 'Internal error',
    banned: 'You are banned', country_blocked: 'Country not enabled', verify_failed: 'Verification failed', code_expired: 'Code expired', session: 'Session expired' };
  const KICK = new Set(['banned', 'country_blocked', 'session']);
  async function api(path, body, method) {
    let r, j;
    try { r = await fetch(path, { method: method || 'POST', headers: { 'Content-Type': 'application/json', 'X-Route': path, 'X-Method': method || 'POST' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) }); }
    catch (e) { return { ok: false, kind: 'network', message: 'Cannot reach the WarEra Analyzer server. Is it still running?' }; }
    try { j = await r.json(); } catch (_) { return { ok: false, kind: 'unexpected', message: 'The server returned an unreadable response.' }; }
    if (!j.ok && j.detail) j.message = `${j.message} — ${j.detail}`;
    if (!j.ok && j.kind === 'session' && state.me && !api.retrying) { // session cookie expired: renew silently with the saved device, then repeat the request
      api.retrying = true;
      try { const rr = await fetch('/api/resume', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Route': '/api/resume', 'X-Method': 'POST' }, body: JSON.stringify({ light: true }) }).then((x) => x.json()).catch(() => null);
        if (rr && rr.ok) return await api(path, body, method); } finally { api.retrying = false; }
    }
    if (!j.ok && state.me && KICK.has(j.kind)) resetToLogin(j.kind, j.message);
    return j;
  }
  function show(id) { $('#resume').hidden = true; ['login', 'verify'].forEach((x) => ($('#' + x).hidden = x !== id)); $('#app').hidden = id !== 'app'; }
  function resetToLogin(kind, message) {
    clearInterval(vTimer); clearInterval(unitTimer); const m = $('#unitModal'); if (m) m.remove(); document.body.classList.remove('noscroll');
    delete document.body.dataset.role; state.me = null; state.data = null; $('#content').replaceChildren(); $('#adminView').hidden = true; $('#splash').hidden = true; show('login');
    if (kind) showLoginError(kind, message || '');
  }

  document.addEventListener('we-resume', (e) => {
    const j = e.detail; $('#resume').hidden = true;
    if (j && j.ok) { state.me = j.me; load(j.data); return; }
    show('login');
    if (j && j.kind === 'network') showLoginError('network', 'Could not reach the server to restore your sign-in. Your saved login is kept: refresh the page in a moment.');
    if (j && (j.kind === 'banned' || j.kind === 'country_blocked' || j.kind === 'invalid_token')) showLoginError(j.kind, j.message);
  });

  /* ---------- login (step 1) ---------- */
  $('#toggleToken').addEventListener('click', () => { const i = $('#token'); i.type = i.type === 'password' ? 'text' : 'password'; });
  function showLoginError(kind, message) {
    const b = $('#loginError'); b.hidden = false; b.replaceChildren(h('b', { text: KIND_TITLE[kind] || 'Error' }), message);
    b.style.animation = 'none'; void b.offsetWidth; b.style.animation = '';
  }
  $('#loginForm').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const username = $('#username').value.trim(), token = $('#token').value.trim();
    $('#loginError').hidden = true;
    if (!username || !token) return showLoginError('bad_input', 'Both the username and the API token are required.');
    setBusy(true);
    const j = await api('/api/login', { username, token, remember: true });
    setBusy(false);
    if (!j.ok) return showLoginError(j.kind, j.message);
    $('#token').value = '';
    enterVerify(j);
  });
  function setBusy(b) { const btn = $('#loginBtn'); btn.disabled = b; $('.spinner', btn).hidden = !b; $('.label', btn).textContent = b ? 'Checking your account…' : 'Continue'; }
  $('#logout').addEventListener('click', async () => { await api('/api/logout'); location.reload(); });

  /* ---------- verification (step 2): rename a company to a random 6-character code ---------- */
  let vTimer = null, vDeadline = 0;
  function setCode(code, secs) {
    $('#vCode').replaceChildren(...code.split('').map((c, i) => h('span', { class: 'ch', style: `animation-delay:${i * 70}ms`, text: c }))); $('#vCode').dataset.code = code;
    vDeadline = Date.now() + secs * 1000; clearInterval(vTimer);
    const tick = () => { const left = vDeadline - Date.now(); $('#vTime').textContent = left > 0 ? fmtDur(left) : 'expired'; $('#vTime').classList.toggle('neg', left <= 0); };
    tick(); vTimer = setInterval(tick, 1000);
  }
  function enterVerify(j) {
    $('#verifyError').hidden = true; show('verify'); $('#vName').textContent = j.user.username;
    const av = $('#vAvatar'); av.replaceChildren(j.user.username[0].toUpperCase());
    if (j.user.avatarUrl) { const i = h('img', { src: j.user.avatarUrl, alt: '', referrerpolicy: 'no-referrer' }); i.addEventListener('load', () => av.replaceChildren(i)); }
    setCode(j.code, j.expiresInSec);
  }
  function verifyError(kind, message) { const b = $('#verifyError'); b.hidden = false; b.replaceChildren(h('b', { text: KIND_TITLE[kind] || 'Error' }), message); b.style.animation = 'none'; void b.offsetWidth; b.style.animation = ''; }
  $('#copyCode').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#vCode').dataset.code); toast('Code copied'); } catch (_) { toast('Select the code and copy it manually'); } });
  $('#vBack').addEventListener('click', async () => { await api('/api/logout'); clearInterval(vTimer); show('login'); });
  $('#newCode').addEventListener('click', async () => { const j = await api('/api/code'); if (!j.ok) return j.kind === 'session' ? (show('login'), showLoginError('session', j.message)) : verifyError(j.kind, j.message); $('#verifyError').hidden = true; setCode(j.code, j.expiresInSec); toast('New code generated'); });
  $('#verifyBtn').addEventListener('click', async () => {
    const btn = $('#verifyBtn'); btn.disabled = true; $('.spinner', btn).hidden = false; $('.label', btn).textContent = 'Checking your companies…'; $('#verifyError').hidden = true;
    const j = await api('/api/verify');
    btn.disabled = false; $('.spinner', btn).hidden = true; $('.label', btn).textContent = 'Verify';
    if (!j.ok) { if (j.kind === 'session') { show('login'); return showLoginError('session', j.message); } if (j.kind === 'banned' || j.kind === 'country_blocked') { show('login'); return showLoginError(j.kind, j.message); } return verifyError(j.kind, j.message); }
    clearInterval(vTimer); state.me = j.me; load(j.data);
    if (j.me.role === 'founder') founderSplash(j.me);
  });
  function founderSplash(me) {
    const sp = $('#splash'); $('#splName').textContent = me.username; sp.hidden = false; sp.classList.remove('out'); void sp.offsetWidth; sp.classList.add('in');
    const done = () => { sp.classList.add('out'); setTimeout(() => { sp.hidden = true; sp.classList.remove('in', 'out'); }, 600); };
    sp.onclick = done; setTimeout(done, 3800);
  }

  /* ---------- data prep ---------- */
  function load(d) {
    state.data = d;
    state.skills = WE.extractSkills(d.user);
    state.current = {};
    for (const s of WE.SLOTS) {
      const raw = d.equipment && d.equipment[s];
      if (raw) { const it = WE.normalizeItem(raw, s, Object.assign({}, d.metaFor[raw.code], { price: d.prices && d.prices[raw.code] })); it.equipped = true; state.current[s] = it; }
    }
    state.candidates = {}; WE.SLOTS.forEach((s) => (state.candidates[s] = []));
    for (const c of d.candidates) {
      let slot = WE.slotForCode(c.code); if (!slot && c.skills.attack !== undefined) slot = 'weapon';
      if (!slot) continue;
      const it = WE.normalizeItem({ code: c.code, skills: c.skills }, slot, Object.assign({}, c.meta, { price: c.price }));
      it.average = true; state.candidates[slot].push(it);
    }
    state.imageTpl = d.imageTemplate || null;
    const sp = WE.skillParts(d.user); state.skillInfo = sp;
    const comb = {}; const bs = (d.bonuses && d.bonuses.bonuses && d.bonuses.bonuses.skills) || {};
    for (const k of Object.keys(bs)) if (typeof bs[k] === 'number') comb[k] = bs[k];
    state.countryBonusAll = comb;
    state.assumptions.countryBonus = comb;
    state.assumptions.countryIncludedInSkills = sp.hasStrategic;
    state.assumptions.equipmentIncludedInSkills = sp.hasEquipment;
    recompute();
    show('app'); scrollTo(0, 0); renderRole();
    render();
  }
  function recompute() {
    for (const s of WE.SLOTS) { if (state.current[s]) state.current[s].recommended = false; (state.candidates[s] || []).forEach((c) => (c.recommended = false)); }
    state.result = WE.optimize(state.skills, state.current, state.candidates, { assumptions: state.assumptions });
    for (const s of WE.SLOTS) { const it = state.result.build[s]; if (it) it.recommended = true; }
  }

  /* ---------- item cards ---------- */
  const rarCls = (r) => 'r-' + (KNOWN_RAR.has(r) ? r : 'unknown');
  function mainStat(it) {
    const order = it.slot === 'weapon' ? ['attack', 'criticalChance'] : ['criticalDamages', 'precision', 'armor', 'dodge', 'attack', 'criticalChance'];
    for (const k of order) if (it.skills[k] !== undefined) return `${WE.STAT_META[k] ? WE.STAT_META[k].label : k} ${fmt(it.skills[k])}${WE.STAT_META[k] ? WE.STAT_META[k].unit : ''}`;
    const k = Object.keys(it.skills)[0]; return k ? `${k} ${fmt(it.skills[k])}` : 'No stats';
  }
  const ICONS = {
    weapon: 'M4 19l9-9m0 0l3-6 4 4-6 3m-7 8l-2 2m4-4l2 2',
    helmet: 'M5 15v-3a7 7 0 0114 0v3M5 15h14v3H5zM12 5v4',
    chest: 'M8 4l4 2 4-2 4 3-2 4v9H6v-9L4 7zM12 6v14',
    pants: 'M7 3h10l1 18h-5l-1-9-1 9H6z',
    gloves: 'M8 20v-6l-2-4 1-1 2 2V5h2v6V4h2v7V5h2v7V7h2v8l-2 5z',
    boots: 'M9 3h5v9l5 3v5H5v-4l4-2z'
  };
  function genericIcon(it) {
    const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'gicon'); svg.setAttribute('aria-label', 'Generic ' + it.slot + ' icon');
    const path = document.createElementNS(ns, 'path'); path.setAttribute('d', ICONS[it.slot] || ICONS.weapon);
    path.setAttribute('fill', 'none'); path.setAttribute('stroke', 'currentColor'); path.setAttribute('stroke-width', '1.6'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
    svg.append(path);
    const wrap = h('div', { class: 'gwrap', title: 'Generic icon: WarEra did not provide an image for ' + (it.code || 'this item') }, svg);
    return wrap;
  }
  function imgNode(it) {
    const src = it.image || (state.imageTpl && it.code ? state.imageTpl.replace('{code}', encodeURIComponent(it.code)) : null);
    if (src) {
      const i = h('img', { src, alt: it.name, loading: 'lazy', referrerpolicy: 'no-referrer' });
      i.addEventListener('error', () => i.replaceWith(genericIcon(it)));
      return i;
    }
    return genericIcon(it);
  }

  function slotCard(slot, it, mode, compareTo) {
    if (!it) return h('div', { class: 'slot empty r-unknown' }, h('span', { class: 'sl', text: slot }), h('div', { class: 'img' }, h('div', { class: 'noimg' }, 'EMPTY')), h('div', { class: 'nm', text: 'Nothing equipped' }));
    const tag = mode === 'rec' ? (it.equipped ? 'KEEP' : 'BUY') : (it.equipped ? 'EQUIPPED' : (it.recommended ? 'PICK' : ''));
    const card = h('div', { class: `slot ${rarCls(it.rarity)} ${mode === 'rec' ? 'rec' : ''}`, tabindex: '0', role: 'button', 'aria-label': `${slot}: ${it.name}` },
      h('span', { class: 'sl', text: slot }), tag && h('span', { class: 'tag', text: tag }),
      h('div', { class: 'img' }, imgNode(it)),
      h('div', { class: 'nm', text: it.name }), h('div', { class: 'ms', text: mainStat(it) }),
      h('div', { class: 'pr', text: it.price !== null ? fmt(it.price, 2) + ' coins' : 'price n/a' }));
    bindTip(card, it, compareTo);
    return card;
  }

  /* ---------- tooltip ---------- */
  const tip = $('#tip'); let tipFor = null;
  function tipContent(it, cmp) {
    const rows = [];
    for (const k of Object.keys(WE.STAT_META)) {
      if (it.skills[k] === undefined) continue; const m = WE.STAT_META[k];
      let delta = null;
      if (cmp && cmp !== it) { const d = it.skills[k] - (cmp.skills[k] || 0); delta = d === 0 ? h('small', { class: 'neu', text: ' =' }) : h('small', { class: d > 0 ? 'pos' : 'neg', text: ` ${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}` }); }
      rows.push(h('div', { class: 'row' }, h('span', { class: 'l', text: `${m.icon} ${m.label}` }), h('span', { class: 'r' }, fmt(it.skills[k]) + m.unit, delta)));
    }
    for (const k of Object.keys(it.skills)) if (!WE.STAT_META[k]) rows.push(h('div', { class: 'row' }, h('span', { class: 'l', text: k }), h('span', { class: 'r', text: fmt(it.skills[k]) })));
    if (!rows.length) rows.push(h('div', { class: 'row neu', text: 'The API returned no stats for this item.' }));
    const extra = [];
    if (cmp && cmp !== it) {
      const c = WE.compareItems(cmp, it, state.skills, state.current, it.slot, state.assumptions);
      extra.push(h('hr'), h('div', { class: 'sub2', text: `vs. equipped ${cmp.name}` }),
        h('div', { class: 'row' }, h('span', { class: 'l', text: 'Expected damage (est.)' }), h('span', { class: `r ${c.expectedDiff > 0 ? 'pos' : c.expectedDiff < 0 ? 'neg' : 'neu'}`, text: (c.expectedDiff > 0 ? '+' : '') + fmt(c.expectedDiff) })),
        h('div', { class: 'row' }, h('span', { class: 'l', text: 'Price difference' }), h('span', { class: `r ${c.priceDiff === null ? 'neu' : c.priceDiff > 0 ? 'neg' : 'pos'}`, text: c.priceDiff === null ? 'n/a' : (c.priceDiff > 0 ? '+' : '') + fmt(c.priceDiff, 2) })));
    }
    const dur = it.state !== null && it.maxState ? h('div', { class: 'row' }, h('span', { class: 'l', text: '🔧 Durability' }), h('span', { class: 'r', text: `${it.state}/${it.maxState}` })) : null;
    return [
      h('div', { class: 'th' }, h('div', { class: 'ti' }, imgNode(it)), h('div', {}, h('h4', { text: it.name }), h('div', { class: 'meta' }, h('span', { class: 'rar', text: it.rarity }), ` · ${it.slot}`, it.code ? ` · ${it.code}` : ''))),
      h('hr'), h('div', { class: 'sub2', text: it.average ? 'Average rolled stats (real item may differ)' : 'Item stats' }), ...rows, dur,
      h('hr'),
      h('div', { class: 'row' }, h('span', { class: 'l', text: '💰 Market price (avg)' }), h('span', { class: 'r', text: it.price !== null ? fmt(it.price, 2) + ' coins' : 'unavailable' })),
      h('div', { class: 'row' }, h('span', { class: 'l', text: 'Lowest sell order' }), h('span', { class: 'r neu', text: 'not exposed by API' })),
      ...extra,
      h('div', { class: 'state' }, h('span', { class: 'pill' + (it.equipped ? ' on' : ''), text: it.equipped ? '✔ Equipped' : 'Not equipped' }), h('span', { class: 'pill' + (it.recommended ? ' on' : ''), text: it.recommended ? '★ In recommended build' : 'Not in build' }))
    ];
  }
  function place(card) {
    const r = card.getBoundingClientRect(), w = tip.offsetWidth, hgt = tip.offsetHeight, m = 12;
    let x = r.right + m; if (x + w > innerWidth - 8) x = r.left - w - m; if (x < 8) x = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    let y = r.top + r.height / 2 - hgt / 2;
    if (x < r.right && x + w > r.left) { y = r.bottom + m; if (y + hgt > innerHeight - 8) y = r.top - hgt - m; }
    y = Math.max(8, Math.min(innerHeight - hgt - 8, y));
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function showTip(card, it, cmp, pin) {
    tipFor = card; tip.style.setProperty('--rc', getComputedStyle(card).getPropertyValue('--rc') || '#64748b');
    tip.className = `tip ${rarCls(it.rarity)}`; tip.replaceChildren(...tipContent(it, cmp));
    tip.style.setProperty('--rc', `var(--r-${KNOWN_RAR.has(it.rarity) ? it.rarity : 'unknown'})`);
    place(card); tip.classList.add('show'); tip.setAttribute('aria-hidden', 'false'); if (pin) tip.classList.add('pin');
  }
  function hideTip() { tip.classList.remove('show', 'pin'); tip.setAttribute('aria-hidden', 'true'); tipFor = null; }
  function bindTip(card, it, cmp) {
    card.addEventListener('mouseenter', () => { if (!tip.classList.contains('pin')) showTip(card, it, cmp); });
    card.addEventListener('mouseleave', () => { if (!tip.classList.contains('pin')) hideTip(); });
    card.addEventListener('focus', () => { if (!tip.classList.contains('pin')) showTip(card, it, cmp); });
    card.addEventListener('blur', () => { if (!tip.classList.contains('pin')) hideTip(); });
    card.addEventListener('click', (e) => { e.stopPropagation(); if (tipFor === card && tip.classList.contains('pin')) hideTip(); else showTip(card, it, cmp, true); });
  }
  document.addEventListener('click', (e) => { if (!tip.contains(e.target)) hideTip(); });
  addEventListener('scroll', () => { if (tipFor && !tip.classList.contains('pin')) hideTip(); }, { passive: true });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });

  /* ---------- rankings / MU / country ---------- */
  const compact = (n) => { if (n === null || n === undefined || !isFinite(n)) return '—'; const a = Math.abs(n);
    if (a >= 1e9) return (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B'; if (a >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
    if (a >= 1e4) return (n / 1e3).toFixed(2).replace(/\.?0+$/, '') + 'k'; return fmt(n, 2); };
  const RANK_LABEL = { weeklyUserDamages: 'Weekly damages', userDamages: 'Total damages', userWealth: 'Wealth', userLevel: 'XP', userXp: 'XP', userSubscribers: 'Subscribers',
    userBounty: 'Bounty earned', userMercenaryEarnings: 'Mercenary earnings', userMissions: 'Missions claimed', userSkins: 'Skins owned', userCases: 'Cases opened', userTerrain: 'Ground', userGround: 'Ground' };
  const rankLabel = (k) => RANK_LABEL[k] || k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^user /i, '').replace(/^./, (c) => c.toUpperCase());
  const TIER = { bronze: '#c08457', silver: '#cbd5e1', gold: '#fbbf24', platinum: '#5eead4', diamond: '#60a5fa', master: '#c084fc', legend: '#f43f5e', legendary: '#f43f5e' };
  function rankingEntries(u) {
    const r = u.rankings || {}; return Object.keys(r).filter((k) => r[k] && typeof r[k] === 'object' && typeof r[k].value === 'number').map((k) => Object.assign({ key: k }, r[k]));
  }
  function damageStats(u) {
    const list = rankingEntries(u);
    const weekly = list.find((e) => /weekly/i.test(e.key) && /damage/i.test(e.key));
    const total = list.find((e) => /^(user)?damages?$/i.test(e.key) || /total.*damage/i.test(e.key));
    const fallback = u.stats && typeof u.stats.damagesCount === 'number' ? { key: 'stats.damagesCount', value: u.stats.damagesCount, rank: null, tier: null } : null;
    return { weekly: weekly || null, total: total || fallback, totalIsFallback: !total && !!fallback };
  }
  function findMember(list, uid) {
    return (list || []).find((m) => m && typeof m === 'object' && [m.user, m.userId, m._id].map((x) => x && (x._id || x)).includes(uid)) || null;
  }

  function rankingSection(u) {
    const ds = damageStats(u); const list = rankingEntries(u);
    const big = (label, e, note) => h('div', { class: 'stat dmg reveal' }, h('div', { class: 'k', text: label }),
      h('div', { class: 'v', text: e ? compact(e.value) : 'n/a' }),
      h('div', { class: 'd', text: e ? (e.rank ? `World rank #${fmt(e.rank, 0)}${e.tier ? ' · ' + e.tier : ''}` : (note || '')) : 'Not returned by the API' }));
    const tiles = list.map((e) => h('div', { class: 'rk reveal', style: `--tc:${TIER[String(e.tier || '').toLowerCase()] || '#64748b'}` },
      h('div', { class: 'rl', text: rankLabel(e.key) }), h('div', { class: 'rv', text: compact(e.value), title: fmt(e.value, 2) }),
      e.rank ? h('div', { class: 'rr', text: '#' + fmt(e.rank, 0) }) : null));
    return section('sec-rank', 'Damage & rankings',
      h('div', { class: 'grid g4' }, big('Weekly damages', ds.weekly), big('Total damages', ds.total, ds.totalIsFallback ? 'from profile stats' : '')),
      tiles.length ? h('div', { class: 'panel reveal', style: 'margin-top:14px' }, h('div', { class: 'sub2', text: 'Rankings (as returned by the game)' }), h('div', { class: 'rk-grid' }, tiles)) : h('div', { class: 'warn', text: 'The API returned no rankings object for this account.' }));
  }

  function muSection(d) {
    const mu = d.mu, uid = d.user._id;
    if (!mu) return section('sec-mu', 'Military unit', h('div', { class: 'panel reveal' }, h('p', { class: 'neu', text: 'No military unit was found for this account (or the API did not return it).' })));
    const members = d.muMembers || []; const me = findMember(members, uid);
    const dmgKey = members.length ? Object.keys(members[0]).find((k) => /damage/i.test(k) && typeof members[0][k] === 'number') : null;
    const muTotal = dmgKey ? members.reduce((t, m) => t + (typeof m[dmgKey] === 'number' ? m[dmgKey] : 0), 0) : null;
    const myDmg = me && dmgKey ? me[dmgKey] : null;
    const av = mu.avatarUrl ? Object.assign(h('img', { src: mu.avatarUrl, alt: '', referrerpolicy: 'no-referrer' }), {}) : null;
    if (av) av.addEventListener('error', () => av.replaceWith('🛡'));
    const stat = (k, v, sub) => h('div', { class: 'stat reveal' }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v }), sub && h('div', { class: 'd', text: sub }));
    const meFields = me ? Object.keys(me).filter((k) => typeof me[k] === 'number').map((k) => h('span', { class: 'chip' }, rankLabel(k) + ' ', h('b', { text: compact(me[k]) }))) : [];
    return section('sec-mu', 'Military unit',
      h('div', { class: 'panel hero reveal' }, h('div', { class: 'avatar mu clickable', onclick: () => openUnit(mu._id) }, av || '🛡'),
        h('div', {}, h('button', { class: 'linkish', type: 'button', title: 'Open the full unit page', onclick: () => openUnit(mu._id || d.mu._id) }, h('h3', { text: (mu.name || 'Military unit') + '  ↗' })), h('div', { class: 'chips' },
          mu.leveling && mu.leveling.level !== undefined && h('span', { class: 'chip' }, 'Level ', h('b', { text: mu.leveling.level })),
          h('span', { class: 'chip' }, 'Members ', h('b', { text: members.length || (mu.members && mu.members.length) || 'n/a' })),
          mu.rankings && mu.rankings.muWealth && h('span', { class: 'chip' }, 'Wealth rank ', h('b', { text: '#' + mu.rankings.muWealth.rank }))))),
      h('div', { class: 'grid g4', style: 'margin-top:14px' },
        stat('Unit damage (members total)', muTotal === null ? 'n/a' : compact(muTotal), dmgKey ? `sum of "${dmgKey}" over ${members.length} members` : 'member damage counters not returned'),
        stat('Unit damage this month', mu.leveling && mu.leveling.monthlyDamages !== undefined ? compact(mu.leveling.monthlyDamages) : 'n/a', 'mu.leveling.monthlyDamages'),
        stat('Your damage in the unit', myDmg === null ? 'n/a' : compact(myDmg), myDmg !== null && muTotal ? `${((myDmg / muTotal) * 100).toFixed(1)}% of the unit` : (me ? '' : 'you were not found in the member list'))),
      meFields.length ? h('div', { class: 'panel reveal', style: 'margin-top:14px' }, h('div', { class: 'sub2', text: 'Your counters in this unit' }), h('div', { class: 'chips' }, meFields)) : null);
  }

  const COMBAT_KEYS = ['attack', 'criticalChance', 'criticalDamages', 'precision'];
  function countrySection(d) {
    const cn = d.country; const all = state.countryBonusAll || {}; const keys = Object.keys(all).filter((k) => all[k]);
    const incl = state.assumptions.countryIncludedInSkills;
    const rows = keys.map((k) => {
      const combat = COMBAT_KEYS.includes(k);
      const cat = combat ? 'Combat' : /production|management/.test(k) ? 'Production' : /energy|health/.test(k) ? 'Resource' : /loot/.test(k) ? 'Economic' : 'Other';
      return h('tr', {}, h('td', { text: rankLabel(k) }), h('td', {}, h('span', { class: 'badge ' + (combat ? 'b-Partially' : 'b-Estimated'), text: cat })), h('td', { class: 'n', text: '+' + fmt(all[k]) }),
        h('td', { text: combat ? (incl ? 'already inside your skill values' : 'added to your damage') : 'does not change damage' }));
    });
    const combatTotal = COMBAT_KEYS.filter((k) => all[k]);
    return section('sec-country', `Country bonus${cn && cn.name ? ' — ' + cn.name : ''}`, h('div', { class: 'panel reveal' },
      rows.length ? h('div', { class: 'tablewrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['Bonus', 'Type', 'Value', 'Effect in damage calc'].map((t, i) => h('th', { class: i === 2 ? 'n' : '', text: t })))), h('tbody', {}, rows)))
        : h('p', { class: 'neu', text: 'No country/alliance strategic-resource bonus was returned for your country.' }),
      h('p', { class: 'neu', style: 'margin-bottom:0', text: combatTotal.length ? 'Combat bonuses are applied to every gear combination equally, so they raise your total damage but never change which gear ranks best.' : 'None of your bonuses affect combat damage, so the gear ranking is unaffected.' })));
  }

  /* ---------- unit page (modal) ---------- */
  const DAY = 864e5;
  const toTime = (v) => { if (typeof v === 'number' && v > 1e12) return v; if (typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)) { const t = Date.parse(v); return isNaN(t) ? null : t; } return null; };
  function fmtDur(ms) {
    if (ms === null || ms === undefined || !isFinite(ms)) return '—'; ms = Math.max(0, ms); const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
    if (d) return `${d}d ${hh}h`; if (hh) return `${hh}h ${m}m`; if (m) return `${m}m ${String(ss).padStart(2, '0')}s`; return `${ss}s`;
  }
  /* The buff structure is not documented: collect every date leaf, split cooldown-like paths from buff paths. */
  function analyzeBuffs(buffs, now) {
    if (buffs === null || buffs === undefined) return { status: 'unknown' };
    const buff = [], cd = [];
    (function walk(o, path, depth) {
      if (depth > 5 || o === null || o === undefined) return;
      const t = toTime(o); if (t !== null) { (/debuff|cooldown|withdraw|crash|nextAvailable|availableAt/i.test(path) ? cd : buff).push({ path, t }); return; }
      if (typeof o === 'object') for (const k of Object.keys(o)) walk(o[k], path ? path + '.' + k : k, depth + 1);
    })(buffs, '', 0);
    const futureBuff = buff.filter((x) => x.t > now).sort((a, b) => b.t - a.t)[0];
    const futureCd = cd.filter((x) => x.t > now).sort((a, b) => b.t - a.t)[0];
    const pastBuff = buff.filter((x) => x.t <= now).sort((a, b) => b.t - a.t)[0];
    return { status: futureBuff ? 'on' : 'off', endsAt: futureBuff ? futureBuff.t : null, cooldownUntil: futureCd ? futureCd.t : null, endedAt: pastBuff ? pastBuff.t : null, paths: buff.map((x) => x.path).concat(cd.map((x) => x.path)) };
  }
  function memberInfo(m, now) {
    const u = m.user || {}, rec = m.record || {};
    const dmgKey = Object.keys(rec).find((k) => /damage/i.test(k) && typeof rec[k] === 'number');
    const damage = dmgKey ? rec[dmgKey] : (typeof u.damagesCount === 'number' ? u.damagesCount : null);
    const hitKey = Object.keys(rec).find((k) => /last.*(hit|damage|attack|fight)/i.test(k) && toTime(rec[k]) !== null);
    const lastHit = hitKey ? toTime(rec[hitKey]) : null; const lastOnline = u.dates ? toTime(u.dates.lastConnectionAt) : null;
    const wk = rankingEntries({ rankings: u.rankings || {} }).find((e) => /weekly/i.test(e.key) && /damage/i.test(e.key));
    return { id: m.userId, name: u.username || 'Unknown player', avatar: u.avatarUrl, level: u.level, total: damage, weekly: wk ? wk.value : null, damage, buff: analyzeBuffs(u.buffs, now), lastHit, lastOnline, loaded: !!m.user };
  }
  function avatarNode(name, src, cls) {
    const box = h('div', { class: 'pav ' + (cls || '') }, (name || '?')[0].toUpperCase());
    if (src) { const i = h('img', { src, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }); i.addEventListener('load', () => box.replaceChildren(i)); }
    return box;
  }
  let unitTimer = null;
  function closeUnit() { const m = $('#unitModal'); if (!m) return; clearInterval(unitTimer); m.classList.remove('open'); document.body.classList.remove('noscroll'); setTimeout(() => m.remove(), 250); if (state.lastFocus) state.lastFocus.focus(); }
  async function openUnit(muId) {
    if (!muId || $('#unitModal')) return;
    state.lastFocus = document.activeElement; hideTip();
    const close = h('button', { class: 'close', type: 'button', 'aria-label': 'Close', onclick: closeUnit }, '✕');
    const body = h('div', { class: 'ubody' }, h('div', { class: 'skeleton', style: 'height:120px' }), h('div', { class: 'skeleton', style: 'height:260px;margin-top:14px' }));
    const modal = h('div', { id: 'unitModal', class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Military unit', onclick: (e) => { if (e.target === modal) closeUnit(); } }, h('div', { class: 'mcard' }, close, body));
    document.body.append(modal); document.body.classList.add('noscroll'); requestAnimationFrame(() => modal.classList.add('open')); close.focus();
    try {
      const j = await api('/api/mu', { muId }); if (!j.ok) throw new Error(j.message || 'Could not load the unit.');
      body.replaceChildren(...renderUnit(j.data));
      startTimers(modal);
    } catch (e) { body.replaceChildren(h('div', { class: 'error' }, h('b', { text: 'Could not load the unit' }), e.message === 'Failed to fetch' ? 'Cannot reach the local server.' : e.message)); }
  }
  function startTimers(root) {
    clearInterval(unitTimer);
    const tick = () => $$('[data-end]', root).forEach((el) => { const left = parseInt(el.dataset.end, 10) - Date.now(); el.textContent = left > 0 ? fmtDur(left) : (el.dataset.done || 'now'); });
    tick(); unitTimer = setInterval(tick, 1000);
  }
  function renderUnit(data) {
    const now = Date.now(), mu = data.mu || {};
    const list = data.members.map((m) => memberInfo(m, now));
    // Rankings are by WEEKLY damage. Falls back to total only if the API returned no weekly value for anyone.
    const useWeekly = list.some((x) => x.weekly !== null);
    list.forEach((x) => { x.damage = useWeekly ? x.weekly : x.total; });
    const byDmg = list.filter((x) => x.damage !== null).sort((a, b) => b.damage - a.damage);
    // If the API returns a buffs field for at least one member, a missing field means "no pill"; otherwise pill status is unknown.
    const anyBuffData = data.members.some((m) => m.user && m.user.buffs !== null && m.user.buffs !== undefined);
    if (anyBuffData) list.forEach((x) => { if (x.buff.status === 'unknown' && x.loaded) x.buff = { status: 'off', endsAt: null, cooldownUntil: null, endedAt: null, paths: [] }; });
    const on = list.filter((x) => x.buff.status === 'on').sort((a, b) => a.buff.endsAt - b.buff.endsAt);
    const off = list.filter((x) => x.buff.status === 'off');
    const unknown = list.filter((x) => x.buff.status === 'unknown');
    const activityOf = (x) => x.lastHit !== null ? x.lastHit : x.lastOnline;
    const usesHit = list.some((x) => x.lastHit !== null);
    const inactive = list.map((x) => ({ x, t: activityOf(x) })).filter((e) => e.t !== null && now - e.t > 3 * DAY).sort((a, b) => (a.t === null) - (b.t === null) || (a.t || 0) - (b.t || 0));
    const out = [];
    // header
    const ranks = rankingEntries(mu);
    out.push(h('div', { class: 'uhead' }, avatarNode(mu.name, mu.avatarUrl, 'lg'),
      h('div', {}, h('h2', { text: mu.name || 'Military unit' }), h('div', { class: 'chips' },
        mu.leveling && mu.leveling.level !== undefined && h('span', { class: 'chip' }, 'Level ', h('b', { text: mu.leveling.level })),
        h('span', { class: 'chip' }, 'Members ', h('b', { text: data.total })),
        mu.leveling && mu.leveling.monthlyDamages !== undefined && h('span', { class: 'chip' }, 'Damage this month ', h('b', { text: compact(mu.leveling.monthlyDamages) })))),
      ranks.length ? h('div', { class: 'rk-grid uranks' }, ranks.map((e) => h('div', { class: 'rk', style: `--tc:${TIER[String(e.tier || '').toLowerCase()] || '#64748b'}` }, h('div', { class: 'rl', text: rankLabel(e.key).replace(/^Mu /i, 'Unit ') }), h('div', { class: 'rv', text: compact(e.value), title: fmt(e.value, 2) }), e.rank ? h('div', { class: 'rr', text: '#' + fmt(e.rank, 0) }) : null))) : h('p', { class: 'neu', text: 'No ranking data returned for this unit.' })));
    // pill summary
    out.push(h('div', { class: 'usum' },
      h('div', { class: 'stat sg' }, h('div', { class: 'k', text: 'On a pill' }), h('div', { class: 'v', text: String(on.length) }), h('div', { class: 'd', text: `of ${list.length} members` })),
      h('div', { class: 'stat sb' }, h('div', { class: 'k', text: 'Not on a pill' }), h('div', { class: 'v', text: String(off.length) }), h('div', { class: 'd', text: 'should take one' })),
      unknown.length ? h('div', { class: 'stat' }, h('div', { class: 'k', text: 'Unknown' }), h('div', { class: 'v', text: String(unknown.length) }), h('div', { class: 'd', text: 'API gave no buff data' })) : null));
    // podium
    const pod = (rank, e) => h('div', { class: `pod p${rank}` }, e ? [h('div', { class: 'medal', text: ['🥇', '🥈', '🥉'][rank - 1] }), avatarNode(e.name, e.avatar, 'pb'), h('div', { class: 'pn', text: e.name }), h('div', { class: 'pd', text: compact(e.damage) + (useWeekly ? ' this week' : ' dmg') }), h('div', { class: 'step', text: String(rank) })] : [h('div', { class: 'medal', text: '—' }), h('div', { class: 'step', text: String(rank) })]);
    out.push(h('h3', { class: 'uh', text: useWeekly ? 'Top weekly damage' : 'Top damage dealers (total — weekly not returned by the API)' }));
    out.push(byDmg.length ? h('div', { class: 'podium' }, pod(2, byDmg[1]), pod(1, byDmg[0]), pod(3, byDmg[2])) : h('p', { class: 'neu', text: 'The API did not return damage counters for the members.' }));
    // pill groups
    const row = (x, kind) => {
      let line;
      if (kind === 'on') line = h('span', { class: 'pos' }, 'ends in ', h('b', { 'data-end': x.buff.endsAt, 'data-done': 'ended' }));
      else if (x.buff.cooldownUntil) line = h('span', { class: 'neg' }, 'can take again in ', h('b', { 'data-end': x.buff.cooldownUntil, 'data-done': 'now' }));
      else line = h('span', { class: 'neg' }, 'can take now', x.buff.endedAt ? ` · ended ${fmtDur(now - x.buff.endedAt)} ago` : '');
      return h('div', { class: 'mrow ' + (kind === 'on' ? 'good' : 'bad') }, avatarNode(x.name, x.avatar), h('div', { class: 'mi' }, h('div', { class: 'mn', text: x.name }), h('div', { class: 'ms2' }, line)), x.damage !== null ? h('div', { class: 'md', text: compact(x.damage) }) : null);
    };
    out.push(h('div', { class: 'two' },
      h('div', {}, h('h3', { class: 'uh', text: `✔ On a pill (${on.length})` }), on.length ? on.map((x) => row(x, 'on')) : h('p', { class: 'neu', text: 'Nobody is on a pill right now.' })),
      h('div', {}, h('h3', { class: 'uh', text: `✘ Not on a pill (${off.length})` }), off.length ? off.map((x) => row(x, 'off')) : h('p', { class: 'neu', text: 'Everyone is on a pill.' }))));
    if (unknown.length) out.push(h('p', { class: 'neu', text: `Pill status unknown for: ${unknown.map((x) => x.name).join(', ')}` }));
    // inactive
    out.push(h('h3', { class: 'uh', text: `😴 Not active for a while (${inactive.length})` }));
    out.push(h('p', { class: 'neu', style: 'margin-top:-6px', text: usesHit ? 'Based on each member\'s last hit. Shown if more than 3 days ago.' : 'WarEra does not publish a "last hit" time, so this uses each member\'s last time online (more than 3 days ago).' }));
    out.push(inactive.length ? h('div', { class: 'ina' }, inactive.map(({ x, t }) => h('div', { class: 'mrow bad' }, avatarNode(x.name, x.avatar), h('div', { class: 'mi' }, h('div', { class: 'mn', text: x.name }), h('div', { class: 'ms2 neg', text: `${fmtDur(now - t)} ago` })), x.damage !== null ? h('div', { class: 'md', text: compact(x.damage) }) : null))) : h('p', { class: 'pos', text: 'Everyone was active in the last 3 days. 🎉' }));
    (data.warnings || []).forEach((w) => out.push(h('div', { class: 'warn', text: '⚠ ' + w })));
    return out;
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeUnit(); });

  /* ---------- role badge + Admin Panel ---------- */
  const ROLE_LABEL = { founder: '👑 Founder', admin: '🛡 Admin', member: 'Member' };
  function renderRole() {
    const me = state.me; const badge = $('#roleBadge'); const btn = $('#adminBtn');
    document.body.dataset.role = me.role; badge.className = 'role ' + me.role; badge.textContent = ROLE_LABEL[me.role]; badge.hidden = me.role === 'member';
    btn.hidden = !(me.role === 'founder' || me.role === 'admin'); closeAdmin();
  }
  const flag = (code) => (code && /^[a-z]{2}$/i.test(code) ? String.fromCodePoint(...code.toUpperCase().split('').map((c) => 127397 + c.charCodeAt(0))) : '🏳');
  function openAdmin() { $('#adminView').hidden = false; $('#content').hidden = true; $('#nav').style.visibility = 'hidden'; $('#adminBtn').classList.add('on'); $('#adminBtn').textContent = '← Back to Analyzer'; loadAdmin(); scrollTo(0, 0); }
  function closeAdmin() { $('#adminView').hidden = true; $('#content').hidden = false; $('#nav').style.visibility = ''; const b = $('#adminBtn'); b.classList.remove('on'); b.textContent = '👑 Admin Panel'; }
  $('#adminBtn').addEventListener('click', () => ($('#adminView').hidden ? openAdmin() : closeAdmin()));

  const adm = { countries: [], members: null, role: null, cq: '', mq: '' };
  async function loadAdmin() {
    const host = $('#adminView'); host.replaceChildren(h('div', { class: 'skeleton', style: 'height:140px;margin-top:24px' }), h('div', { class: 'skeleton', style: 'height:320px;margin-top:14px' }));
    const j = await api('/api/admin/state', null, 'GET');
    if (!j.ok) { host.replaceChildren(h('div', { class: 'error', style: 'margin-top:24px' }, h('b', { text: 'Admin Panel unavailable' }), j.message)); return; }
    adm.countries = j.countries; adm.members = j.members; adm.role = j.role; drawAdmin();
  }
  function confirmBtn(label, cls, onGo) {
    const b = h('button', { class: 'abtn ' + cls, type: 'button', text: label });
    let t = null;
    b.addEventListener('click', () => {
      if (b.dataset.armed) { clearTimeout(t); onGo(b); return; }
      b.dataset.armed = '1'; b.textContent = 'Sure?'; b.classList.add('armed'); t = setTimeout(() => { delete b.dataset.armed; b.textContent = label; b.classList.remove('armed'); }, 3000);
    });
    return b;
  }
  async function setCountry(c, action, btn) {
    btn.disabled = true; const j = await api('/api/admin/country', { countryId: c.id, action });
    if (!j.ok) { toast(j.message || 'Failed'); btn.disabled = false; return; }
    c.allowed = j.country.allowed; c.protected = j.country.protected; toast(action === 'lock' ? `${c.name} is now a base country (🔒)` : action === 'unlock' ? `${c.name} is no longer a base country` : `${c.name}: ${c.allowed ? 'UnBanned — players from there can enter' : 'Banned'}`); drawCountries();
  }
  function drawCountries() {
    const host = $('#cList'); if (!host) return; const q = adm.cq.trim().toLowerCase(); const founder = adm.role === 'founder';
    const list = q ? adm.countries.filter((c) => c.name.toLowerCase().includes(q) || (c.code || '').toLowerCase() === q).slice(0, 30) : [];
    host.replaceChildren(...(q ? (list.length ? list.map((c) => h('div', { class: 'arow ' + (c.allowed ? 'good' : 'bad') },
      h('div', { class: 'flag', text: flag(c.code) }), h('div', { class: 'mi' }, h('div', { class: 'mn', text: c.name }), h('div', { class: 'ms2' }, c.allowed ? h('span', { class: 'pos', text: 'Enabled' }) : h('span', { class: 'neg', text: 'Banned' }), c.protected ? h('span', { class: 'neu', text: '  · 🔒 base country' }) : null)),
      !c.allowed ? confirmBtn('UnBan', 'ok', (b) => setCountry(c, 'unban', b)) : (founder ? h('div', { class: 'abtns' }, confirmBtn('Ban', 'danger', (b) => setCountry(c, 'ban', b)), confirmBtn(c.protected ? 'Remove lock' : 'Lock', c.protected ? 'warn on' : 'info', (b) => setCountry(c, c.protected ? 'unlock' : 'lock', b))) : (c.protected ? h('span', { class: 'lock', title: 'Only the founder can change base countries', text: '🔒' }) : null))))
      : [h('p', { class: 'neu', text: 'No country matches that search.' })]) : [h('p', { class: 'neu', text: 'Type a country name to find it, then press UnBan next to it.' })]));
    const en = adm.countries.filter((c) => c.allowed);
    $('#cEnabled').replaceChildren(...en.map((c) => h('span', { class: 'chip', title: c.protected ? 'Base country' : '' }, flag(c.code) + ' ' + c.name + (c.protected ? ' 🔒' : ''))));
    $('#cCount').textContent = `${en.length} of ${adm.countries.length} countries enabled`;
  }
  async function memberAction(m, action, btn) {
    btn.disabled = true; const j = await api('/api/admin/user', { userId: m.userId, action });
    if (!j.ok) { toast(j.message || 'Failed'); btn.disabled = false; return; }
    adm.members = j.members; toast({ admin: `${m.username} is now Admin`, unadmin: `${m.username} is no longer Admin`, ban: `${m.username} was banned`, unban: `${m.username} was unbanned` }[action]); drawMembers();
  }
  function drawMembers() {
    const host = $('#mList'); if (!host || !adm.members) return; const q = adm.mq.trim().toLowerCase();
    const list = adm.members.filter((m) => !q || m.username.toLowerCase().includes(q) || (m.countryName || '').toLowerCase().includes(q));
    $('#mCount').textContent = `${adm.members.length} registered · ${adm.members.filter((m) => m.banned).length} banned · ${adm.members.filter((m) => m.role === 'admin').length} admins`;
    host.replaceChildren(...(list.length ? list.map((m) => {
      const isF = m.role === 'founder';
      const adminBtn = !isF && !m.banned ? confirmBtn(m.role === 'admin' ? 'Remove Admin' : 'Admin', m.role === 'admin' ? 'warn on' : 'info', (b) => memberAction(m, m.role === 'admin' ? 'unadmin' : 'admin', b)) : null;
      const banBtn = !isF ? (m.banned ? confirmBtn('UnBan', 'ok', (b) => memberAction(m, 'unban', b)) : confirmBtn('Ban', 'danger', (b) => memberAction(m, 'ban', b))) : null;
      return h('div', { class: 'arow member ' + (m.banned ? 'bad' : isF ? 'gold' : m.role === 'admin' ? 'violet' : 'good') }, avatarNode(m.username, m.avatarUrl),
        h('div', { class: 'mi' }, h('div', { class: 'mn' }, m.username, ' ', h('span', { class: 'role ' + m.role, text: ROLE_LABEL[m.role] }), m.banned ? h('span', { class: 'role banned', text: 'BANNED' }) : null),
          h('div', { class: 'ms2 neu', text: `${m.countryName || 'unknown country'} · last seen ${fmtDur(Date.now() - Date.parse(m.lastSeen))} ago` })),
        h('div', { class: 'acts' }, isF ? h('span', { class: 'neu', text: 'Cannot be changed' }) : [adminBtn, banBtn]));
    }) : [h('p', { class: 'neu', text: 'No members match.' })]));
  }
  function drawAdmin() {
    adm.cq = ''; adm.mq = ''; const founder = adm.role === 'founder'; const host = $('#adminView');
    const cs = h('input', { type: 'search', placeholder: 'Search a country… (e.g. France)', 'aria-label': 'Search country', autocomplete: 'off' }); cs.addEventListener('input', () => { adm.cq = cs.value; drawCountries(); });
    const parts = [h('section', { class: 'adm-head' }, h('h2', { text: 'Admin Panel' }), h('span', { class: 'role ' + adm.role, text: ROLE_LABEL[adm.role] }),
      h('p', { class: 'neu', text: founder ? 'You are the Founder: the highest role. Nobody can ban or demote you.' : 'You can UnBan countries so their players can use the site.' })),
      h('section', {}, h('h2', { text: 'Countries' }), h('div', { class: 'panel' }, h('p', { class: 'neu', style: 'margin-top:0', text: 'Every country is banned except Benin, South Sudan and Egypt (🔒 base countries' + (founder ? ').' : ': only the founder can change them).') }),
        h('div', { class: 'search' }, cs), h('div', { id: 'cList', class: 'alist' }), h('div', { class: 'sub2', style: 'margin-top:18px', id: 'cCount' }), h('div', { id: 'cEnabled', class: 'chips' })))];
    if (founder) {
      const ms = h('input', { type: 'search', placeholder: 'Search members…', 'aria-label': 'Search members', autocomplete: 'off' }); ms.addEventListener('input', () => { adm.mq = ms.value; drawMembers(); });
      parts.push(h('section', {}, h('h2', { text: 'Members' }), h('div', { class: 'panel' }, h('div', { class: 'sub2', id: 'mCount' }), h('div', { class: 'search' }, ms), h('div', { id: 'mList', class: 'alist' }))));
    }
    host.replaceChildren(...parts); drawCountries(); drawMembers();
  }

  /* ---------- sections ---------- */

  function section(id, title, ...kids) { return h('section', { id }, h('h2', { text: title }), ...kids); }
  function countUp(el, to, d) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; if (reduce || !isFinite(to)) { el.textContent = fmt(to, d); return; }
    const t0 = performance.now(), dur = 900;
    (function step(t) { const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3); el.textContent = fmt(to * e, d); if (p < 1) requestAnimationFrame(step); })(t0);
  }
  function statCard(k, val, d, sub, conf) {
    const v = h('div', { class: 'v', text: '0' }); v.dataset.to = val; v.dataset.d = d;
    return h('div', { class: 'stat reveal' }, h('div', { class: 'k', text: k }), v, h('div', { class: 'd', text: sub }), conf && h('span', { class: `badge b-${conf}`, text: conf }));
  }

  function render() {
    const d = state.data, u = d.user, res = state.result, dm = res.before, content = $('#content'); content.replaceChildren();
    $('#warnings').replaceChildren(...d.warnings.map((w) => h('div', { class: 'warn', text: '⚠ ' + w })));

    // overview
    const lv = u.leveling || {}; const cn = d.country;
    content.append(section('sec-overview', 'Account overview', h('div', { class: 'panel hero reveal' },
      h('div', { class: 'avwrap' }, state.me && state.me.role !== 'member' ? h('div', { class: 'avcrown', text: state.me.role === 'founder' ? '👑' : '🛡' }) : null,
        h('div', { class: 'avatar' }, u.avatarUrl ? Object.assign(h('img', { src: u.avatarUrl, alt: '' }), {}) : (u.username || '?')[0].toUpperCase())),
      h('div', {}, h('h3', { class: 'uname', text: u.username }), state.me && state.me.role !== 'member' ? h('span', { class: 'role ' + state.me.role, text: ROLE_LABEL[state.me.role] }) : null,
        h('div', { class: 'chips' },
          h('span', { class: 'chip' }, 'Level ', h('b', { text: lv.level !== undefined ? lv.level : 'n/a' })),
          h('span', { class: 'chip' }, 'Country ', h('b', { text: cn && (cn.name || cn.code) ? (cn.name || cn.code) : (u.country || 'n/a') })),
          lv.totalSkillPoints !== undefined && h('span', { class: 'chip' }, 'Skill points ', h('b', { text: `${lv.spentSkillPoints}/${lv.totalSkillPoints}` })),
          u.militaryRank !== undefined && h('span', { class: 'chip' }, 'Military rank ', h('b', { text: u.militaryRank })),
          u.stats && u.stats.damagesCount !== undefined && h('span', { class: 'chip' }, 'Total damage ', h('b', { text: fmt(u.stats.damagesCount, 0) })),
          )))));

    content.append(rankingSection(u), muSection(d), countrySection(d));

    // combat
    const cards = [
      statCard('Total Attack', dm.attack, 0, `skills ${fmt(state.skills.attack || 0, 0)} + gear ${fmt(dm.totals.attack - (state.skills.attack || 0), 0)}`, 'Experimental'),
      statCard('Critical Chance', dm.critChance, 1, 'probability of a critical hit (%)', 'Experimental'),
      statCard('Critical Damage', dm.critDamagePct, 1, `bonus % on top of normal (×${fmt(state.assumptions.critMultiplierBase + dm.critDamagePct / 100, 2)})`, 'Experimental'),
      statCard('Precision', dm.totals.precision, 1, `hit chance assumed ${fmt(dm.hitChance, 1)}%`, 'Experimental'),
      statCard('Normal Hit Damage', dm.normalHit, 0, 'one successful non-critical hit', 'Estimated'),
      statCard('Critical Hit Damage', dm.critHit, 0, 'one successful critical hit', 'Estimated'),
      statCard('Max Critical Hit', dm.maxCrit, 0, 'no random roll range is documented', 'Estimated'),
      statCard('Expected Avg Damage', dm.expected, 1, 'per attack incl. hit/miss and crit odds', 'Experimental'),
      statCard('Armor', dm.totals.armor, 0, 'defence (no damage effect)', 'Estimated'),
      statCard('Dodge', dm.totals.dodge, 0, 'defence (no damage effect)', 'Estimated')
    ];
    const rawSkills = Object.keys(state.skills).length ? h('div', { class: 'panel reveal', style: 'margin-top:14px' }, h('div', { class: 'sub2', text: 'All skills returned by the API' }),
      h('div', { class: 'chips' }, Object.keys(state.skills).map((k) => h('span', { class: 'chip' }, k + ' ', h('b', { text: fmt(state.skills[k]) }))))) : h('div', { class: 'warn', text: 'The API returned no readable skill values for this account; damage uses gear only.' });
    content.append(section('sec-combat', 'Combat statistics (current gear)', h('div', { class: 'grid g4' }, cards), rawSkills));

    // gear
    const curGrid = h('div', { class: 'gear-grid' }, WE.SLOTS.map((s) => slotCard(s, state.current[s], 'cur')));
    const recGrid = h('div', { class: 'gear-grid' }, WE.SLOTS.map((s) => slotCard(s, res.build[s], 'rec', state.current[s])));
    content.append(section('sec-gear', 'Equipment', h('div', { class: 'gear-wrap' },
      h('div', { class: 'panel reveal' }, h('div', { class: 'gear-title' }, h('h3', { text: 'Current equipment' }), h('span', { class: 'chip', text: 'real data' })), curGrid),
      h('div', { class: 'panel reveal', style: 'border-color:rgba(251,191,36,.45)' }, h('div', { class: 'gear-title' }, h('h3', { text: '★ Recommended build' }), h('span', { class: 'chip' }, 'cost ', h('b', { text: fmt(res.buyCost, 2) }))), recGrid))));

    // compare
    const a = res.after, b = res.before;
    const rowsCmp = [['Attack', b.attack, a.attack, 0], ['Critical Chance %', b.critChance, a.critChance, 1], ['Critical Damage %', b.critDamagePct, a.critDamagePct, 1], ['Precision', b.totals.precision, a.totals.precision, 1],
      ['Normal hit', b.normalHit, a.normalHit, 0], ['Critical hit', b.critHit, a.critHit, 0], ['Expected damage / attack', b.expected, a.expected, 1]];
    const kpis = h('div', { class: 'big' },
      h('div', { class: 'panel kpi' }, h('div', { class: 'k', text: 'Extra damage / attack' }), h('div', { class: `v ${res.gain > 0 ? 'pos' : 'neu'}`, text: (res.gain > 0 ? '+' : '') + fmt(res.gain) })),
      h('div', { class: 'panel kpi' }, h('div', { class: 'k', text: 'Total upgrade cost' }), h('div', { class: 'v', text: fmt(res.buyCost, 2) + ' ¢' })),
      h('div', { class: 'panel kpi' }, h('div', { class: 'k', text: 'Damage per extra coin' }), h('div', { class: 'v', text: res.gainPerCoin === null ? '—' : fmt(res.gainPerCoin, 3) })),
      h('div', { class: 'panel kpi' }, h('div', { class: 'k', text: 'Current gear value' }), h('div', { class: 'v', text: fmt(WE.SLOTS.reduce((t, s) => t + ((state.current[s] && state.current[s].price) || 0), 0), 2) + ' ¢' })));
    const tbl = h('div', { class: 'panel tablewrap reveal', style: 'margin-top:14px' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { text: 'Metric' }), h('th', { class: 'n', text: 'Current' }), h('th', { class: 'n', text: 'Recommended' }), h('th', { class: 'n', text: 'Change' }))),
      h('tbody', {}, rowsCmp.map(([n, x, y, dd]) => { const df = y - x; return h('tr', {}, h('td', { text: n }), h('td', { class: 'n', text: fmt(x, dd) }), h('td', { class: 'n', text: fmt(y, dd) }), h('td', { class: `n ${df > 0.0001 ? 'pos' : df < -0.0001 ? 'neg' : 'neu'}`, text: Math.abs(df) < 0.0001 ? '=' : (df > 0 ? '▲ ' : '▼ ') + fmt(Math.abs(df), dd) })); }))));
    const buy = WE.SLOTS.map((s) => res.build[s]).filter((x) => x && !x.equipped);
    const cost = h('div', { class: 'panel tablewrap reveal', style: 'margin-top:14px' }, h('table', {}, h('thead', {}, h('tr', {}, ['Slot', 'Item', 'Action', 'Price'].map((t, i) => h('th', { class: i === 3 ? 'n' : '', text: t })))),
      h('tbody', {}, WE.SLOTS.map((s) => { const it = res.build[s]; return h('tr', {}, h('td', { text: s }), h('td', { text: it ? it.name : '—' }), h('td', { text: !it ? 'nothing available' : it.equipped ? 'keep current' : 'buy' }), h('td', { class: 'n', text: it && !it.equipped ? (it.price !== null ? fmt(it.price, 2) : 'n/a') : '0' })); }),
        h('tr', {}, h('td', { text: 'Total' }), h('td'), h('td'), h('td', { class: 'n', text: fmt(res.buyCost, 2) })))));
    content.append(section('sec-compare', 'Current vs recommended', kpis, tbl, cost,
      h('div', { class: 'panel reveal', style: 'margin-top:14px' }, h('div', { class: 'sub2', text: 'Why this build' }), h('ul', { class: 'notes' }, res.notes.map((n) => h('li', { text: n }))),
        !buy.length && h('p', { class: 'neu', text: 'No purchase improves your damage enough to be worth the cost — your current gear is already the recommendation.' }))));

    // catalog
    const catHost = h('div', { class: 'grid g4' });
    const tabs = h('div', { class: 'tabs' }, WE.SLOTS.map((s) => h('button', { class: 'tab' + (state.filter === s ? ' on' : ''), type: 'button', 'data-s': s, text: s, onclick: () => { state.filter = s; drawCatalog(); $$('.tab', tabs).forEach((t) => t.classList.toggle('on', t.dataset.s === s)); } })));
    function drawCatalog() {
      const list = (state.candidates[state.filter] || []).slice().sort((x, y) => (x.price === null) - (y.price === null) || x.price - y.price);
      catHost.replaceChildren(...(list.length ? list.map((it) => { const c = slotCard(state.filter, it, 'cat', state.current[state.filter]); return c; }) : [h('div', { class: 'warn', text: 'No market items could be resolved for this slot from the API.' })]));
    }
    drawCatalog();
    content.append(section('sec-catalog', 'Gear catalog (market)', h('div', { class: 'panel reveal' }, tabs, catHost)));

    // assumptions
    const A = state.assumptions; const mk = (key, title, desc, type) => {
      const inp = h('input', { type: type, id: 'as-' + key }); if (type === 'checkbox') inp.checked = !!A[key]; else inp.value = A[key];
      inp.addEventListener('change', () => { A[key] = type === 'checkbox' ? inp.checked : (parseFloat(inp.value) || 0); recompute(); render(); toast('Recalculated'); });
      return h('label', {}, h('span', {}, title, h('small', { text: desc })), inp);
    };
    content.append(section('sec-assume', 'Calculation assumptions', h('div', { class: 'panel reveal' },
      h('p', { class: 'neu', text: 'WarEra has no official public damage formula in the supplied documentation, so everything below is an editable assumption. Results are labeled Experimental/Estimated, never Verified.' }),
      h('div', { class: 'assume' },
        mk('critMultiplierBase', 'Critical hit multiplier base', 'Crit hit = Attack × (base + Critical Damage / 100)', 'number'),
        mk('precisionIsHitChance', 'Precision = hit chance', 'Treat total Precision as % chance to land a hit (cap 100)', 'checkbox'),
        mk('precisionBaseHit', 'Base hit chance %', 'Added to Precision when computing hit chance', 'number'),
        mk('equipmentIncludedInSkills', 'API skills already include gear', 'Turn on if your skill values already contain equipment bonuses (avoids double counting)', 'checkbox'),
        mk('countryAttackPercent', 'Extra attack bonus %', 'Manual percentage bonus if you know of one (default 0)', 'number'),
        mk('countryIncludedInSkills', 'API skills already include country bonus', 'Auto-detected from your skill data; turn on if combat bonuses would be counted twice', 'checkbox')))));

    // diagnostics (hidden unless the page is opened with ?debug)
    if (DEBUG) content.append(section('sec-diag', 'API diagnostics', h('div', { class: 'panel tablewrap reveal' }, h('table', {}, h('thead', {}, h('tr', {}, ['Request', 'Procedure', 'HTTP', 'Result', 'Parsed', 'Details'].map((t) => h('th', { text: t })))),
      h('tbody', {}, d.diagnostics.map((r) => h('tr', {}, h('td', { text: r.name }), h('td', {}, h('code', { text: r.procedure })), h('td', { text: r.status === null ? '—' : r.status }), h('td', { class: r.ok ? 'ok' : 'fail', text: r.ok ? '✔ OK' : '✘ Failed' }), h('td', { text: r.parsed ? 'yes' : 'no' }), h('td', { text: r.error || r.note || '' }))))),
      h('p', { class: 'neu', style: 'margin:12px 0 0', text: 'Tokens and headers are never shown. Item images and lowest sell orders are not exposed by the documented API, so they are marked unavailable instead of invented.' }))));

    // reveal + count-up
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); const v = $('.v[data-to]', e.target); if (v && !v.dataset.done) { v.dataset.done = 1; countUp(v, parseFloat(v.dataset.to), parseInt(v.dataset.d, 10)); } io.unobserve(e.target); } }), { threshold: .08 });
    $$('.reveal').forEach((el, i) => { el.style.transitionDelay = Math.min(i % 10, 9) * 45 + 'ms'; io.observe(el); });
    const links = $$('#nav a'), secs = links.map((a) => $(a.getAttribute('href')));
    const spy = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }), { rootMargin: '-40% 0px -55% 0px' });
    secs.filter(Boolean).forEach((s) => spy.observe(s));
  }
  window.addEventListener('error', (e) => toast('Unexpected UI error: ' + e.message));
})();

(function autoSignIn() {
  // Automatic sign-in with the saved device cookie (the browser never holds the token). Temporary failures are retried, never treated as "logged out".
  const TEMP = new Set(['network', 'server', 'internal', 'unexpected', 'rate_limit', 'bad_request', 'not_found_endpoint']);
  const fire = (detail) => document.dispatchEvent(new CustomEvent('we-resume', { detail }));
  async function attempt(n) {
    let j;
    try { j = await fetch('/api/resume', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Route': '/api/resume', 'X-Method': 'POST' }, body: '{}' }).then((r) => r.json()); }
    catch (_) { j = { ok: false, kind: 'network', message: 'Cannot reach the server.' }; }
    if (!j.ok && TEMP.has(j.kind) && n < 4) { await new Promise((r) => setTimeout(r, 1200 * (n + 1))); return attempt(n + 1); }
    fire(j);
  }
  attempt(0);
})();
