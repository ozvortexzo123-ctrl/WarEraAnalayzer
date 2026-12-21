/* Combat Optimizer. Pure calculation part (OptCalc, unit-tested in Node) + UI (self-mounting, app.js untouched).
   Nothing here invents game data: values come from the player's API data; every formula the game does not publish is an
   editable, labelled assumption in the "Rules & assumptions" box. */
(function (root, factory) {
  const WE = root.WE || (typeof require !== 'undefined' ? require('./engine.js') : null);
  const calc = factory(WE);
  if (typeof module !== 'undefined' && module.exports) module.exports = calc; else root.OptCalc = calc;
  if (typeof document !== 'undefined' && root.document) root.Optimizer = calc.ui(root, calc);
})(typeof window !== 'undefined' ? window : globalThis, function (WE) {
  'use strict';
  const DMG = ['attack', 'criticalChance', 'criticalDamages', 'precision'];
  const SKILL_LABEL = { attack: 'Attack', criticalChance: 'Crit chance', criticalDamages: 'Crit damage', precision: 'Precision' };
  const TIERS = [{ id: 'green', label: 'Green', rarity: 'uncommon', col: '#3DDC97' }, { id: 'blue', label: 'Blue', rarity: 'rare', col: '#4DA3FF' }, { id: 'purple', label: 'Purple', rarity: 'epic', col: '#B678FF' }, { id: 'gold', label: 'Gold', rarity: 'legendary', col: '#FFC400' }];
  const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const n0 = (x, d) => { const v = parseFloat(x); return isFinite(v) ? v : (d === undefined ? 0 : d); };
  const nOrNull = (x) => { if (x === '' || x === null || x === undefined) return null; const v = parseFloat(x); return isFinite(v) ? v : null; };

  function defaults() {
    return { useSkills: true, fightCurrent: false, rankPct: 0, countryPct: 0, unitPct: 0, unit: '', food: '', autoFood: false, pill: '', autoPill: false, pillEffects: {}, debuffOn: false, debuffPct: 0,
      objective: 'damage', minProfit: 0, moneyLimit: '', inclPill: false, inclAmmo: false, inclFood: false, maxPer1K: '', maxSets: 3,
      attacks: 100, ratePer1K: '', ammoPerAttack: 1, hpPct: 100, spPerLevel: '', levelsAhead: 5, ecoLevels: 0, spAvailable: '', level: '',
      econ: { company: '', workers: '', salary: '', ppBonus: '', ppProfit: '' },
      tiers: { green: { on: true, max: '' }, blue: { on: true, max: '' }, purple: { on: true, max: '' }, gold: { on: true, max: '' }, unknown: { on: true, max: '' } },
      fine: { perSlot: 6, includeMgmt: true, costBase: 1, perLevel: {}, maxLevel: {} } };
  }

  /* ---------- reading the API payload (defensive: shapes are not fully documented) ---------- */
  function findNum(obj, re, depth) {
    depth = depth || 0; if (!obj || typeof obj !== 'object' || depth > 4) return null;
    for (const k of Object.keys(obj)) { const v = obj[k]; if (re.test(k) && num(v) !== null) return v; }
    for (const k of Object.keys(obj)) { if (v_isObj(obj[k])) { const r = findNum(obj[k], re, depth + 1); if (r !== null) return r; } }
    return null;
  }
  const v_isObj = (v) => v && typeof v === 'object';
  function countryRows(bonuses) {
    const b = bonuses && (bonuses.bonuses || bonuses); const rows = [];
    for (const [label, re] of [['Loot Chance', /loot/i], ['Health', /health/i], ['Precision', /precision/i], ['Energy', /energy/i], ['Production', /production/i]]) rows.push({ label, value: findNum(b, re) });
    return rows;
  }
  function prepare(d) {
    const skills = WE.extractSkills(d.user), raw = (d.user && d.user.skills) || {}, levels = {};
    for (const k of Object.keys(raw)) if (raw[k] && typeof raw[k] === 'object' && num(raw[k].level) !== null) levels[k] = raw[k].level;
    const current = {};
    for (const s of WE.SLOTS) { const r = d.equipment && d.equipment[s]; if (r) { const it = WE.normalizeItem(r, s, Object.assign({}, d.metaFor && d.metaFor[r.code], { price: d.prices && d.prices[r.code] })); it.equipped = true; current[s] = it; } }
    const cands = {}; WE.SLOTS.forEach((s) => (cands[s] = []));
    for (const c of d.candidates || []) {
      let slot = WE.slotForCode(c.code); if (!slot && c.skills.attack !== undefined) slot = 'weapon'; if (!slot) continue;
      cands[slot].push(WE.normalizeItem({ code: c.code, skills: c.skills }, slot, Object.assign({}, c.meta, { price: c.price })));
    }
    const sp = WE.skillParts(d.user), comb = {}; const bs = (d.bonuses && d.bonuses.bonuses && d.bonuses.bonuses.skills) || {};
    for (const k of Object.keys(bs)) if (num(bs[k]) !== null) comb[k] = bs[k];
    const A = Object.assign({}, WE.DEFAULT_ASSUMPTIONS, { countryBonus: comb, countryIncludedInSkills: sp.hasStrategic, equipmentIncludedInSkills: sp.hasEquipment });
    const prices = d.prices || {}, codes = Object.keys(prices);
    const price = (re) => codes.filter((c) => re.test(c)).map((c) => ({ code: c, price: prices[c] })).filter((x) => num(x.price) !== null);
    const lv = d.user && d.user.leveling || {};
    const mgmt = Object.keys(raw).find((k) => /manag/i.test(k)) || null;
    return { skills, levels, current, cands, A, prices, user: d.user, mgmt,
      foods: price(/fish|steak|bread|cooked/i), pills: price(/cocain|coca|pill/i), ammo: price(/ammo/i), cases: price(/case/i), scans: price(/scan/i),
      level: num(lv.level) !== null ? lv.level : findNum(d.user, /^level$/i), sp: findNum(lv, /(skill|free|available).*(point|sp)|^sp$/i), rank: findNum(d.user, /rank.*(bonus|percent)/i),
      countryRows: countryRows(d.bonuses), units: [...new Set([d.mu && d.mu.type, d.mu && d.mu.unitType].filter(Boolean).map(String))], buffs: (d.user && d.user.buffs) || {},
      hpPct: (() => { const h = raw.health; if (h && num(h.currentBarValue) !== null && num(h.total) > 0) return clamp(h.currentBarValue / h.total * 100, 0, 100); return null; })() };
  }

  /* ---------- damage (same formulas as WE.computeDamage, but multiplier-aware and allocation-free) ---------- */
  function multiplier(s) { return (1 + n0(s.rankPct) / 100) * (1 + n0(s.countryPct) / 100) * (1 + n0(s.unitPct) / 100) * (1 + n0(s.pillPct) / 100) * (1 - (s.debuffOn ? clamp(n0(s.debuffPct), 0, 100) : 0) / 100); }
  function expectedDamage(t, A, mult) {
    const attack = t.attack * (1 + A.countryAttackPercent / 100) * mult, cc = clamp(t.criticalChance, 0, 100) / 100;
    const hit = A.precisionIsHitChance ? clamp(A.precisionBaseHit + t.precision, 0, 100) / 100 : 1;
    return hit * ((1 - cc) * attack + cc * attack * (A.critMultiplierBase + t.criticalDamages / 100));
  }
  const gearSum = (g) => { const t = { attack: 0, criticalChance: 0, criticalDamages: 0, precision: 0 }; for (const s of WE.SLOTS) { const it = g[s]; if (!it) continue; for (const k of DMG) t[k] += it.skills[k] || 0; } return t; };

  /* ---------- skills model: value(L) = value_now + perLevel * (L - L_now); cost to reach L = costBase * L(L+1)/2 (editable assumption) ---------- */
  const cum = (L, cb) => cb * L * (L + 1) / 2;
  const levelFor = (floor, extra, cb, max) => { const T = cum(floor, cb) + extra + 1e-9; let L = Math.max(floor, Math.floor((-1 + Math.sqrt(1 + 8 * T / cb)) / 2)); while (L < max && cum(L + 1, cb) <= T) L++; while (L > floor && cum(L, cb) > T) L--; return Math.min(L, max); };
  function skillSetup(P, S) {
    const out = []; const cb = Math.max(1e-9, n0(S.fine.costBase, 1));
    for (const k of DMG) {
      const L = P.levels[k], v = P.skills[k]; const ov = nOrNull(S.fine.perLevel[k]);
      const per = ov !== null ? ov : (num(L) !== null && L > 0 && num(v) !== null ? v / L : null);
      if (num(L) === null || per === null) { out.push({ k, fixed: true, now: L, value: v || 0 }); continue; }
      out.push({ k, fixed: false, now: L, value: v || 0, per, max: nOrNull(S.fine.maxLevel[k]) !== null ? S.fine.maxLevel[k] : Infinity, cb });
    }
    return out;
  }
  /* Spread extra skill points over the damage skills. Exhaustive over three skills with the last one filled from the remainder
     (damage never falls when a level is added, so spending everything is optimal); greedy + swap refinement if too large. */
  function allocate(setup, floors, extra, score, cap) {
    const free = setup.filter((x) => !x.fixed); const base = {}; for (const x of setup) base[x.k] = x.fixed ? x.now : (floors === 'zero' ? 0 : x.now);
    const fl = (x) => base[x.k]; let best = null, evals = 0;
    const levelsToTotals = (lv) => { const t = {}; for (const x of setup) t[x.k] = x.fixed ? x.value : x.value + x.per * (lv[x.k] - x.now); return t; };
    const cost = (x, L) => cum(L, x.cb) - cum(fl(x), x.cb);
    const maxL = (x, rem) => levelFor(fl(x), rem, x.cb, x.max);
    let size = 1; for (const x of free) size *= (maxL(x, extra) - fl(x) + 1);
    const consider = (lv) => { evals++; const sc = score(levelsToTotals(lv)); if (!best || sc > best.score + 1e-12) best = { score: sc, levels: Object.assign({}, lv) }; };
    const lv0 = Object.assign({}, base);
    if (!free.length) { consider(lv0); return { best, method: 'fixed', evals, base }; }
    if (size <= (cap || 400000)) {
      (function rec(i, rem, lv) {
        const x = free[i];
        if (i === free.length - 1) { lv[x.k] = maxL(x, rem); consider(lv); return; }
        const top = maxL(x, rem);
        for (let L = fl(x); L <= top; L++) { lv[x.k] = L; rec(i + 1, rem - cost(x, L), lv); }
      })(0, extra, Object.assign({}, lv0));
      return { best, method: 'exhaustive', evals, base };
    }
    // heuristic fallback
    let lv = Object.assign({}, lv0), rem = extra, cur = score(levelsToTotals(lv));
    for (;;) { let pick = null; for (const x of free) { const c = cum(lv[x.k] + 1, x.cb) - cum(lv[x.k], x.cb); if (lv[x.k] + 1 > x.max || c > rem + 1e-9) continue; const t = Object.assign({}, lv, { [x.k]: lv[x.k] + 1 }); const g = (score(levelsToTotals(t)) - cur) / c; if (!pick || g > pick.g) pick = { x, g, c }; } if (!pick || pick.g <= 0) break; lv[pick.x.k]++; rem -= pick.c; cur = score(levelsToTotals(lv)); evals++; }
    for (let it = 0; it < 60; it++) { let improved = false; for (const a of free) for (const b of free) { if (a === b || lv[a.k] <= fl(a)) continue; const t = Object.assign({}, lv, { [a.k]: lv[a.k] - 1 }); let r2 = rem + (cum(lv[a.k], a.cb) - cum(lv[a.k] - 1, a.cb)); const c2 = cum(t[b.k] + 1, b.cb) - cum(t[b.k], b.cb); if (t[b.k] + 1 > b.max || c2 > r2 + 1e-9) continue; t[b.k]++; r2 -= c2; const s2 = score(levelsToTotals(t)); evals++; if (s2 > cur + 1e-12) { lv = t; rem = r2; cur = s2; improved = true; } } if (!improved) break; }
    consider(lv); return { best, method: 'heuristic (greedy + swap refinement)', evals, base };
  }

  /* ---------- gear candidates (tier filters, Pareto pruning, owned items first) ---------- */
  function rarityTier(r) { const t = TIERS.find((x) => x.rarity === r); return t ? t.id : 'unknown'; }
  function gearPool(P, S) {
    const pool = {}, notes = [];
    for (const s of ['weapon', 'helmet', 'gloves']) {
      let c = (P.cands[s] || []).filter((x) => num(x.price) !== null).filter((x) => { const t = S.tiers[rarityTier(x.rarity)] || S.tiers.unknown; if (!t.on) return false; const mx = nOrNull(t.max); return mx === null || x.price <= mx; }).map((x) => Object.assign({}, x));
      const cur = P.current[s]; if (cur) c.push(Object.assign({}, cur, { owned: true, price: 0 }));
      c = c.filter((a, i) => !c.some((b, j) => j !== i && b.price <= a.price && DMG.every((k) => (b.skills[k] || 0) >= (a.skills[k] || 0)) && (b.price < a.price || DMG.some((k) => (b.skills[k] || 0) > (a.skills[k] || 0)) || j < i)));
      c.sort((a, b) => a.price - b.price); const n = Math.max(2, Math.round(n0(S.fine.perSlot, 6)));
      if (c.length > n) { const keep = new Set(); for (let i = 0; i < n; i++) keep.add(Math.round(i * (c.length - 1) / (n - 1))); const own = c.findIndex((x) => x.owned); if (own >= 0) keep.add(own); c = c.filter((_, i) => keep.has(i)); }
      if (!cur) { c.unshift(null); if (c.length === 1) notes.push(`No usable ${s} candidate after the filters; nothing is bought for it.`); }
      pool[s] = c;
    }
    return { pool, notes };
  }

  /* ---------- the search ---------- */
  function objectiveInfo(S) {
    const loot = false;
    return { damage: { ok: true }, value: { ok: true }, profit: { ok: nOrNull(S.ratePer1K) !== null, why: 'Enter "Reward per 1K damage (€)" in Spend Config.' }, loot: { ok: loot, why: 'The API data has no loot stat on gear or skills, so loot cannot be optimised.' } };
  }
  function sessionCosts(P, S, pillItem, foodItem) {
    const N = Math.max(0, n0(S.attacks, 100)); const ammoP = P.ammo.length ? Math.min(...P.ammo.map((x) => x.price)) : null;
    return { N, ammo: ammoP === null ? 0 : ammoP * n0(S.ammoPerAttack, 1) * N, ammoKnown: ammoP !== null, pill: pillItem ? pillItem.price : 0, food: foodItem ? foodItem.price : 0 };
  }
  function findBest(P, S, opts) {
    opts = opts || {}; const t0 = Date.now(); const info = objectiveInfo(S);
    if (!info[S.objective] || !info[S.objective].ok) return { ok: false, message: (info[S.objective] && info[S.objective].why) || 'Unknown objective.' };
    if (P.current.weapon === undefined && !(P.cands.weapon || []).length) return { ok: false, message: 'No weapon or weapon candidates are available in the player data, so damage cannot be calculated.' };
    const { pool, notes } = gearPool(P, S);
    const hpScale = S.fightCurrent ? clamp(n0(S.hpPct, 100), 0, 100) / 100 : 1;
    // pill / food choice
    const pillOpts = S.autoPill ? [null].concat(P.pills) : [P.pills.find((x) => x.code === S.pill) || null];
    const foodOpts = S.autoFood ? (P.foods.length ? [P.foods.slice().sort((a, b) => a.price - b.price)[0]] : [null]) : [P.foods.find((x) => x.code === S.food) || null];
    const food = foodOpts[0];
    const limit = nOrNull(S.moneyLimit), cap1k = nOrNull(S.maxPer1K), rate = nOrNull(S.ratePer1K), minProfit = n0(S.minProfit, 0), maxSets = Math.max(0, Math.round(n0(S.maxSets, 3)));
    const base = Object.assign({}, S); const unitPct = n0(S.unitPct, 0);
    const setup = skillSetup(P, S); const useSkills = S.useSkills; const freeSkills = setup.filter((x) => !x.fixed);
    let pointsPool = 0; if (!useSkills) { for (const x of freeSkills) pointsPool += cum(x.now, x.cb); if (S.fine.includeMgmt && P.mgmt && num(P.levels[P.mgmt]) !== null) pointsPool += cum(P.levels[P.mgmt], Math.max(1e-9, n0(S.fine.costBase, 1))); }
    pointsPool += Math.max(0, n0(S.extraSp, 0));
    const curG = P.A.equipmentIncludedInSkills ? gearSum(P.current) : null; const cb = P.A.countryIncludedInSkills ? {} : (P.A.countryBonus || {});
    const rej = { money: 0, per1k: 0, profit: 0, sets: 0 }; const results = []; let combos = 0, evals = 0, method = 'fixed';
    const tot = (sk, g) => { const t = {}; for (const k of DMG) t[k] = (sk[k] || 0) + (curG ? g[k] - curG[k] : g[k]) + (cb[k] || 0); return t; };
    for (const pill of pillOpts) {
      const pillPct = pill ? n0(S.pillEffects[pill.code] !== undefined ? S.pillEffects[pill.code] : (S.pill === pill.code ? S.pillEffects['*'] : 0), 0) : 0;
      const mult = multiplier(Object.assign({}, base, { pillPct, unitPct })) ;
      const sc = sessionCosts(P, S, pill, food); const N = sc.N * hpScale;
      const runCost = (S.inclAmmo ? sc.ammo : 0) + (S.inclPill ? sc.pill : 0) + (S.inclFood ? sc.food : 0);
      const allCost = sc.ammo + sc.pill + sc.food;
      for (const w of pool.weapon) for (const h of pool.helmet) for (const g of pool.gloves) {
        combos++; const gear = Object.assign({}, P.current, { weapon: w && w.owned ? P.current.weapon : w, helmet: h && h.owned ? P.current.helmet : h, gloves: g && g.owned ? P.current.gloves : g });
        const buys = [w, h, g].filter((x) => x && !x.owned); const buyCost = buys.reduce((a, x) => a + x.price, 0);
        if (buys.length > maxSets) { rej.sets++; continue; }
        if (limit !== null && buyCost + runCost > limit + 1e-9) { rej.money++; continue; }
        const gs = gearSum(gear);
        const scoreFor = (t) => {
          const D = expectedDamage(tot(t, gs), P.A, mult), sessionDmg = D * N;
          const profit = rate === null ? null : sessionDmg * rate / 1000 - allCost - buyCost;
          const per1k = sessionDmg > 0 ? (buyCost + allCost) / sessionDmg * 1000 : Infinity;
          return { D, sessionDmg, profit, per1k };
        };
        const objScore = (m) => (S.objective === 'damage' ? m.D : S.objective === 'profit' ? m.profit : m.D);
        const sel = allocate(setup, useSkills ? 'now' : 'zero', useSkills ? 0 : pointsPool, (t) => objScore(scoreFor(t)), opts.cap); evals += sel.evals; method = sel.method;
        const m = scoreFor(((lv) => { const t = {}; for (const x of setup) t[x.k] = x.fixed ? x.value : x.value + x.per * (lv[x.k] - x.now); return t; })(sel.best.levels));
        if (cap1k !== null && m.per1k > cap1k + 1e-9) { rej.per1k++; continue; }
        if (rate !== null && m.profit < minProfit - 1e-9) { rej.profit++; continue; }
        results.push({ gear, buys, buyCost, m, levels: sel.best.levels, pill, runCost, allCost, N });
      }
    }
    if (!results.length) return { ok: false, message: 'No build satisfies your limits.', rejected: rej, combos };
    const d0 = (() => { const t = {}; for (const x of setup) t[x.k] = x.value; return expectedDamage(tot(t, gearSum(P.current)), P.A, multiplier(Object.assign({}, base, { pillPct: 0, unitPct }))); })();
    const val = (r) => (S.objective === 'damage' ? r.m.D : S.objective === 'profit' ? r.m.profit : (r.buyCost > 0 ? (r.m.D - d0) / r.buyCost : (r.m.D > d0 + 1e-9 ? Infinity : -Infinity)));
    results.sort((a, b) => val(b) - val(a) || a.buyCost - b.buyCost); const top = results[0];
    if (S.objective === 'value' && !(val(top) > 0)) { top.noUpgrade = true; }
    return { ok: true, best: top, runners: results.slice(1, 4), d0, setup, combos, evals, method, rejected: rej, notes, objective: S.objective, ms: Date.now() - t0, pointsPool };
  }

  /* level-up plan: extra SP only added on top of the current levels */
  function planLevels(P, S) {
    const spPer = nOrNull(S.spPerLevel); if (spPer === null) return { ok: false, message: 'Enter "SP per level" (the game does not tell the API how many points a level-up gives).' };
    const extra = Math.max(0, (nOrNull(S.spAvailable) || 0) + spPer * Math.max(0, n0(S.levelsAhead, 0)) - spPer * Math.max(0, n0(S.ecoLevels, 0)));
    const setup = skillSetup(P, S); if (setup.every((x) => x.fixed)) return { ok: false, message: 'Skill levels are not in the player data, so a plan cannot be made.' };
    const mult = multiplier(Object.assign({}, S, { pillPct: 0 })); const gs = gearSum(P.current), cbn = P.A.countryIncludedInSkills ? {} : (P.A.countryBonus || {}); const curG = P.A.equipmentIncludedInSkills ? gs : null;
    const tot = (sk) => { const t = {}; for (const k of DMG) t[k] = (sk[k] || 0) + (curG ? 0 : gs[k]) + (cbn[k] || 0); return t; };
    const before = {}; for (const x of setup) before[x.k] = x.value; const sel = allocate(setup, 'now', extra, (t) => expectedDamage(tot(t), P.A, mult));
    const after = {}; for (const x of setup) after[x.k] = x.fixed ? x.value : x.value + x.per * (sel.best.levels[x.k] - x.now);
    return { ok: true, extra, levels: sel.best.levels, setup, damageBefore: expectedDamage(tot(before), P.A, mult), damageAfter: expectedDamage(tot(after), P.A, mult), method: sel.method };
  }

  /* ============================== UI ============================== */
  function ui(win) {
    const doc = win.document; const KEY = 'we_opt_build_v1';
    function h(tag, attrs) {
      const e = doc.createElement(tag);
      for (const k in (attrs || {})) { const v = attrs[k]; if (v === null || v === undefined || v === false) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
      for (let i = 2; i < arguments.length; i++) for (const c of [].concat(arguments[i])) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : doc.createTextNode(String(c)));
      return e;
    }
    const fmt = (n, d) => (num(n) === null ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d === undefined ? 1 : d }));
    async function call(path, body) {
      const post = async (p, b) => { let r; try { r = await win.fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Route': p, 'X-Method': 'POST' }, body: JSON.stringify(b || {}) }); } catch (_) { return { ok: false, message: 'Cannot reach the WarEra Analyzer server.' }; }
        try { return await r.json(); } catch (_) { return { ok: false, message: 'The server returned an unreadable response.' }; } };
      let j = await post(path, body); if (!j.ok && j.kind === 'session') { await post('/api/resume', { light: true }); j = await post(path, body); } return j;
    }
    const getPath = (o, p) => p.split('.').reduce((a, k) => (a ? a[k] : undefined), o);
    const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => a[k], o); t[last] = v; };

    function section() {
      let S = calc_defaults(), P = null, loadedName = '', lastResult = null, selfData = null;
      function calc_defaults() { return defaults(); }
      const sec = h('section', { id: 'sec-optimizer', class: 'co' });
      const status = h('div', { class: 'co-status', 'aria-live': 'polite' });
      const say = (t, cls) => { status.className = 'co-status ' + (cls || ''); status.textContent = t; };

      function input(label, path, o) {
        o = o || {}; const id = 'co-' + path.replace(/\./g, '-');
        const cur = getPath(S, path);
        const el = o.type === 'checkbox' ? h('input', { type: 'checkbox', id }) : h('input', { type: 'number', step: o.step || 'any', min: o.min, id, placeholder: o.ph || '', inputmode: 'decimal' });
        if (o.type === 'checkbox') el.checked = !!cur; else el.value = cur === null || cur === undefined ? '' : cur;
        el.addEventListener('change', () => { setPath(S, path, o.type === 'checkbox' ? el.checked : el.value); if (o.onchange) o.onchange(); });
        const wrap = o.type === 'checkbox' ? h('label', { class: 'co-check', for: id }, el, h('span', {}, h('b', { text: label }), o.hint ? h('small', { text: o.hint }) : null)) : h('label', { class: 'co-field', for: id }, h('span', { class: 'co-l', text: label }), el, o.hint ? h('small', { text: o.hint }) : null);
        wrap._el = el; return wrap;
      }
      function select(label, path, options, o) {
        o = o || {}; const el = h('select', { id: 'co-' + path.replace(/\./g, '-') }, options.map(([v, t, dis]) => h('option', { value: v, text: t, disabled: dis ? true : null })));
        el.value = getPath(S, path) || ''; el.addEventListener('change', () => { setPath(S, path, el.value); if (o.onchange) o.onchange(); });
        return h('label', { class: 'co-field', for: el.id }, h('span', { class: 'co-l', text: label }), el, o.hint ? h('small', { text: o.hint }) : null);
      }
      const panel = (title, ...kids) => h('div', { class: 'co-panel' }, h('h3', { text: title }), ...kids);

      /* ----- pieces that depend on loaded data ----- */
      const costsLine = h('div', { class: 'co-costs' }), bonusBox = h('div', { class: 'co-bonus' }), planBox = h('div', { class: 'co-plan' }), resultBox = h('div', { class: 'co-result' });
      const optionsBox = h('div'), damageBox = h('div'), spendBox = h('div'), econBox = h('div'), fineBox = h('div');
      function paintCosts() {
        const it = (n, l) => h('span', { class: 'co-cost' }, n + ': ', h('b', { text: l && l.length ? fmt(Math.min(...l.map((x) => x.price)), 2) + ' €' : 'n/a' }));
        const caseL = P ? P.cases.filter((x) => !/red/i.test(x.code)) : [], red = P ? P.cases.filter((x) => /red/i.test(x.code)) : [];
        costsLine.replaceChildren(it('Scans', P && P.scans), it('Case', caseL), it('Red case', red), P ? null : h('small', { text: ' load a player to read market prices' }));
      }
      function paintBonus() {
        bonusBox.replaceChildren(h('div', { class: 'co-sub', text: 'Country bonus' }), h('div', { class: 'co-bonus-row' }, (P ? P.countryRows : countryRows(null)).map((r) => h('span', { class: 'co-chip' + (r.value !== null ? ' ok' : ''), title: r.value === null ? 'Not provided by the API for this country' : '' }, r.label + ' ', h('b', { text: r.value === null ? '—' : (r.value > 0 ? '+' : '') + fmt(r.value, 2) })))));
      }
      function buildForms() {
        optionsBox.replaceChildren(h('div', { class: 'co-grid' },
          input('Use player skills', 'useSkills', { type: 'checkbox', hint: 'ON: keep your skill levels and optimise gear only. OFF: also redistribute your skill points (see Fine-tuning).' }),
          input('Fight from my current HP, hunger and pill', 'fightCurrent', { type: 'checkbox', hint: 'Experimental: scales the number of attacks by your current HP %. Pill % is the one you enter below.' }),
          input('Current HP %', 'hpPct', { hint: P && P.hpPct !== null ? 'read from your profile' : 'not exposed by the API: enter it', min: 0 })));
        damageBox.replaceChildren(h('div', { class: 'co-grid' },
          input('Level', 'level', { hint: P && P.level !== null ? 'from player data' : 'not in the API data: enter it' }),
          input('Rank Bonus (%)', 'rankPct', { hint: P && P.rank !== null ? 'from player data' : 'not in the API data: enter it' }),
          input('Country Bonus (%)', 'countryPct', { hint: 'extra % on damage. Flat skill bonuses of your country are already applied automatically.' }),
          select('Unit Type', 'unit', [['', 'Not set']].concat(((P && P.units) || []).map((u) => [u, u]))),
          input('Unit bonus (%)', 'unitPct', { hint: 'the API does not publish unit-type bonuses: enter it' }),
          select('Food', 'food', [['', 'None']].concat(((P && P.foods) || []).map((f) => [f.code, `${WE.prettyName(f.code)} (${fmt(f.price, 2)} €)`]))),
          input('Auto Food', 'autoFood', { type: 'checkbox', hint: 'picks the cheapest food (food effects are not exposed)' }),
          select('Pill', 'pill', [['', 'None']].concat(((P && P.pills) || []).map((f) => [f.code, `${WE.prettyName(f.code)} (${fmt(f.price, 2)} €)`]))),
          input('Pill damage bonus (%)', 'pillEffects.*', { hint: 'effect of the selected pill (not exposed by the API). Auto Pill tries every pill with its own entered effect.' }),
          input('Auto Pill', 'autoPill', { type: 'checkbox' }),
          input('Debuff', 'debuffOn', { type: 'checkbox', hint: 'applies a negative effect to your damage' }), input('Debuff (%)', 'debuffPct', { min: 0 })),
          h('div', { class: 'co-obj' }, h('div', { class: 'co-sub', text: 'Objective' }), h('div', { class: 'co-obj-row', id: 'co-objrow' }, objButtons())));
        spendBox.replaceChildren(h('div', { class: 'co-grid' },
          input('Profit / Cost (€)', 'minProfit', { hint: 'minimum profit a build must reach (needs the reward rate)' }),
          input('Reward per 1K damage (€)', 'ratePer1K', { hint: 'what 1,000 damage earns you; required for Max Profit' }),
          input('Money Limit (€)', 'moneyLimit', { hint: 'empty = no limit' }),
          input('Attacks in the session', 'attacks', { hint: 'used for ammo/pill/food cost and session damage' }),
          input('Ammo per attack', 'ammoPerAttack'),
          input('Include pill in limit', 'inclPill', { type: 'checkbox' }), input('Include ammo in limit', 'inclAmmo', { type: 'checkbox' }), input('Include food in limit', 'inclFood', { type: 'checkbox' }),
          input('Max Cost Per 1K Damage (€)', 'maxPer1K', { hint: 'empty = no limit. Counts gear bought + ammo, pill and food for the session' }),
          input('Max Equipment Sets', 'maxSets', { min: 0, step: 1, hint: 'max number of new gear pieces the build may buy (weapon, helmet, gloves)' })));
        econBox.replaceChildren(h('div', { class: 'co-grid' }, ...[['Company Profit', 'company'], ['Workers Profit', 'workers'], ['Salary', 'salary'], ['PP Self Work Bonus', 'ppBonus'], ['PP Self Work Profit', 'ppProfit']].map(([l, k]) => input(l, 'econ.' + k, { hint: 'not exposed by the API: enter per day' }))),
          h('p', { class: 'co-note', text: 'Your daily income is used in the result to show how many days of income the build costs.' }));
        fineBox.replaceChildren(h('div', { class: 'co-tiers' }, TIERS.concat([{ id: 'unknown', label: 'Unknown rarity', col: '#929292' }]).map((t) => h('div', { class: 'co-tier', style: `--tc:${t.col}` }, h('b', { text: t.label }), input('Search this tier', 'tiers.' + t.id + '.on', { type: 'checkbox' }), input('Max price per piece (€)', 'tiers.' + t.id + '.max', { ph: 'no limit' })))),
          h('div', { class: 'co-grid' }, input('Candidates per slot', 'fine.perSlot', { step: 1, min: 2, hint: 'higher = slower but more thorough' }), input('Include Management points', 'fine.includeMgmt', { type: 'checkbox', hint: 'points in Management are freed when skills are redistributed' }),
            input('Skill point cost factor', 'fine.costBase', { hint: 'ASSUMPTION: reaching level L costs factor × L(L+1)/2 points. Change it if the game differs.' })),
          h('div', { class: 'co-sub', text: 'Skill rules (value per level; max level)' }), h('div', { class: 'co-grid' }, DMG.map((k) => h('div', { class: 'co-skillrule' }, h('b', { text: SKILL_LABEL[k] }), input('Value per level', 'fine.perLevel.' + k, { ph: P && num(P.levels[k]) && P.levels[k] > 0 && num(P.skills[k]) !== null ? fmt(P.skills[k] / P.levels[k], 3) + ' (value ÷ level)' : 'needed' }), input('Max level', 'fine.maxLevel.' + k, { ph: 'no cap' })))));
        planBox.replaceChildren(h('div', { class: 'co-grid' }, h('div', { class: 'co-kv' }, h('span', { text: 'Current level' }), h('b', { text: P && P.level !== null ? String(P.level) : '—' })), h('div', { class: 'co-kv' }, h('span', { text: 'Skill points left' }), h('b', { text: P && P.sp !== null ? String(P.sp) : '—' })),
          input('Skill points available', 'spAvailable', { hint: P && P.sp !== null ? 'from player data' : 'not in the API data: enter it' }), input('SP per level-up', 'spPerLevel', { hint: 'the game rule; not exposed by the API' }),
          input('Levels to plan ahead', 'levelsAhead', { step: 1, min: 0 }), input('Eco Skills Levels Ahead', 'ecoLevels', { step: 1, min: 0, hint: 'level-ups whose points you keep for eco skills (not given to damage)' })),
          h('div', { class: 'co-actions' }, h('button', { type: 'button', class: 'co-btn', text: 'PLAN', onclick: runPlan })), h('div', { id: 'co-planout' }));
      }
      function objButtons() {
        const info = objectiveInfo(S);
        return [['damage', 'Max Damage'], ['profit', 'Max Profit'], ['value', 'Max Value'], ['loot', 'Max Loot']].map(([id, t]) => h('button', { type: 'button', class: 'co-chip btn' + (S.objective === id ? ' on' : '') + (info[id].ok ? '' : ' off'), title: info[id].ok ? '' : info[id].why, 'aria-pressed': S.objective === id ? 'true' : 'false',
          onclick: () => { S.objective = id; $('#co-objrow').replaceChildren(...objButtons()); if (!info[id].ok) say(info[id].why, 'warn'); } }, t));
      }
      const $ = (sel) => sec.querySelector(sel);

      /* ----- load / reset / save ----- */
      const userIn = h('input', { type: 'text', placeholder: 'Username (empty = your own account)', 'aria-label': 'Player username', autocomplete: 'off', spellcheck: 'false' });
      const loadBtn = h('button', { type: 'button', class: 'co-btn', text: 'LOAD', onclick: async () => {
        loadBtn.disabled = true; say('Loading player…'); const j = await call('/api/optimizer/load', { username: userIn.value.trim() }); loadBtn.disabled = false;
        if (!j.ok) return say(j.message || 'Could not load the player.', 'bad');
        P = prepare(j.data); loadedName = j.data.user && j.data.user.username || userIn.value.trim();
        if (P.level !== null) S.level = P.level; if (P.rank !== null) S.rankPct = P.rank; if (P.sp !== null) S.spAvailable = P.sp; if (P.hpPct !== null) S.hpPct = Math.round(P.hpPct);
        const have = ['weapon', 'helmet', 'gloves'].filter((s) => P.current[s]).length; paintCosts(); paintBonus(); buildForms();
        say(`Player loaded: ${loadedName}. Skills: ${Object.keys(P.skills).length}, equipment slots: ${Object.keys(P.current).length}, market candidates: ${WE.SLOTS.reduce((a, s) => a + P.cands[s].length, 0)}.` + (j.data.warnings && j.data.warnings.length ? ' Warnings: ' + j.data.warnings.slice(0, 2).join(' · ') : ''), 'ok');
      } });
      const resetBtn = h('button', { type: 'button', class: 'co-btn ghost', text: 'RESET', onclick: () => { S = defaults(); P = null; loadedName = ''; lastResult = null; userIn.value = ''; paintCosts(); paintBonus(); buildForms(); resultBox.replaceChildren(); say('Reset. Load a player to begin.'); } });
      const saveBtn = h('button', { type: 'button', class: 'co-btn ghost', text: 'SAVE BUILD', onclick: () => { try { win.localStorage.setItem(KEY, JSON.stringify({ S, username: loadedName || userIn.value.trim(), result: lastResult && lastResult.summary, at: Date.now() })); say('Build saved on this browser.', 'ok'); } catch (_) { say('This browser blocked saving.', 'bad'); } } });
      const reloadBtn = h('button', { type: 'button', class: 'co-btn ghost', text: 'RELOAD LAST BUILD', onclick: async () => {
        let raw = null; try { raw = JSON.parse(win.localStorage.getItem(KEY) || 'null'); } catch (_) { /* ignore */ }
        if (!raw || !raw.S) return say('No saved build found on this browser.', 'warn');
        S = Object.assign(defaults(), raw.S); S.econ = Object.assign(defaults().econ, raw.S.econ); S.tiers = Object.assign(defaults().tiers, raw.S.tiers); S.fine = Object.assign(defaults().fine, raw.S.fine);
        userIn.value = raw.username || ''; buildForms(); say('Settings restored. Press LOAD to refresh the player data, then FIND BEST BUILD.', 'ok');
        if (raw.result) resultBox.replaceChildren(h('div', { class: 'co-note', text: 'Last saved result: ' + raw.result }));
      } });

      function runPlan() {
        const out = $('#co-planout'); if (!P) return out.replaceChildren(h('div', { class: 'co-status bad', text: 'Load a player first.' }));
        const r = planLevels(P, S); if (!r.ok) return out.replaceChildren(h('div', { class: 'co-status warn', text: r.message }));
        out.replaceChildren(h('div', { class: 'co-sub', text: `Points to distribute: ${fmt(r.extra, 0)} · damage ${fmt(r.damageBefore)} → ${fmt(r.damageAfter)} per attack (${r.damageBefore > 0 ? ((r.damageAfter / r.damageBefore - 1) * 100).toFixed(1) : '0'}%)` }),
          h('table', { class: 'co-table' }, h('thead', {}, h('tr', {}, ['Skill', 'Level now', 'Level after', 'Added'].map((t) => h('th', { text: t })))), h('tbody', {}, r.setup.map((x) => h('tr', {}, h('td', { text: SKILL_LABEL[x.k] }), h('td', { text: x.fixed ? (num(x.now) === null ? '—' : String(x.now)) : String(x.now) }), h('td', { text: x.fixed ? 'fixed' : String(r.levels[x.k]) }), h('td', { class: !x.fixed && r.levels[x.k] > x.now ? 'pos' : '', text: x.fixed ? '—' : '+' + (r.levels[x.k] - x.now) }))))), h('p', { class: 'co-note', text: 'Search: ' + r.method + '. Uses the skill-point cost factor and value-per-level in Fine-tuning (assumptions).' }));
      }

      const findBtn = h('button', { type: 'button', class: 'co-find', text: 'FIND BEST BUILD', onclick: () => {
        if (!P) return say('Load a player first.', 'bad');
        findBtn.disabled = true; say('Searching…'); resultBox.replaceChildren(h('div', { class: 'co-skel' }));
        win.setTimeout(() => { // let the "searching" state paint first
          let r; try { r = findBest(P, S); } catch (e) { r = { ok: false, message: 'Search failed: ' + e.message }; }
          findBtn.disabled = false; renderResult(r);
        }, 30);
      } });

      function renderResult(r) {
        if (!r.ok) { say(r.message, 'bad'); const rj = r.rejected ? Object.entries(r.rejected).filter(([, v]) => v).map(([k, v]) => `${v} builds blocked by ${({ money: 'Money Limit', per1k: 'Max Cost Per 1K', profit: 'Profit / Cost', sets: 'Max Equipment Sets' })[k]}`) : []; resultBox.replaceChildren(h('div', { class: 'co-panel bad' }, h('b', { text: r.message }), rj.length ? h('p', { text: rj.join(' · ') + ' (of ' + r.combos + ' gear combinations).' }) : null)); return; }
        const b = r.best, m = b.m; say('Search finished.', 'ok');
        const OBJ = { damage: 'Max Damage', profit: 'Max Profit', value: 'Max Value', loot: 'Max Loot' };
        const income = ['company', 'workers', 'salary', 'ppBonus', 'ppProfit'].reduce((a, k) => a + n0(S.econ[k], 0), 0);
        const gearRows = ['weapon', 'helmet', 'gloves'].map((s) => { const it = b.gear[s], cur = P.current[s]; const tag = !it ? 'EMPTY' : (it === cur ? 'KEEP' : 'BUY'); return h('div', { class: 'co-gear ' + (tag === 'BUY' ? 'buy' : '') }, h('span', { class: 'co-gs', text: s.toUpperCase() }), h('b', { text: it ? it.name : 'Nothing' }), h('span', { class: 'co-gt', text: tag + (tag === 'BUY' ? ' · ' + fmt(it.price, 2) + ' €' : '') }), h('small', { text: it ? DMG.filter((k) => it.skills[k]).map((k) => SKILL_LABEL[k] + ' ' + fmt(it.skills[k])).join(' · ') : '' })); });
        const skillRows = r.setup.map((x) => h('tr', {}, h('td', { text: SKILL_LABEL[x.k] }), h('td', { text: num(x.now) === null ? '—' : String(x.now) }), h('td', { text: x.fixed ? 'fixed' : String(b.levels[x.k]) }), h('td', { class: !x.fixed && b.levels[x.k] !== x.now ? (b.levels[x.k] > x.now ? 'pos' : 'neg') : '', text: x.fixed ? '—' : (b.levels[x.k] - x.now > 0 ? '+' : '') + (b.levels[x.k] - x.now) })));
        const gain = r.d0 > 0 ? (m.D / r.d0 - 1) * 100 : null;
        lastResult = { summary: `${OBJ[S.objective]}: ${fmt(m.D)} damage per attack, cost ${fmt(b.buyCost, 2)} €` };
        resultBox.replaceChildren(h('div', { class: 'co-panel gold' }, h('h3', { text: 'BEST BUILD · ' + OBJ[r.objective] }),
          r.best.noUpgrade ? h('div', { class: 'co-status warn', text: 'No purchase improves your damage per €; the best option is your current setup.' }) : null,
          h('div', { class: 'co-kpis' }, [['Damage / attack', fmt(m.D), gain === null ? '' : (gain >= 0 ? '+' : '') + gain.toFixed(1) + '% vs now'], ['Session damage', fmt(m.sessionDmg, 0), fmt(b.N, 0) + ' attacks'], ['Gear to buy', fmt(b.buyCost, 2) + ' €', b.buys.length + ' piece(s)'],
            ['Cost / 1K damage', m.per1k === Infinity ? '—' : fmt(m.per1k, 3) + ' €', 'gear + ammo/pill/food'], ['Profit', m.profit === null ? '—' : fmt(m.profit, 2) + ' €', S.ratePer1K === '' ? 'enter reward rate' : 'at ' + S.ratePer1K + ' €/1K'], ['Days of income', income > 0 ? fmt(b.buyCost / income, 1) : '—', income > 0 ? 'income ' + fmt(income, 2) + ' €/day' : 'enter Economy']].map(([k, v, s]) => h('div', { class: 'co-kpi' }, h('span', { text: k }), h('b', { text: v }), h('small', { text: s })))),
          h('div', { class: 'co-gears' }, gearRows), b.pill ? h('p', { class: 'co-note', text: `Pill: ${WE.prettyName(b.pill.code)} (${fmt(b.pill.price, 2)} €)` }) : null,
          h('table', { class: 'co-table' }, h('thead', {}, h('tr', {}, ['Skill', 'Level now', 'Level in build', 'Change'].map((t) => h('th', { text: t })))), h('tbody', {}, skillRows)),
          r.setup.some((x) => x.fixed) ? h('p', { class: 'co-note', text: 'Skills shown as "fixed" have no level (or value per level) in the API data, so they are kept as they are. Enter a value per level in Fine-tuning to include them.' }) : null,
          h('p', { class: 'co-note', text: `Compared ${r.combos} gear combinations (${r.evals.toLocaleString('en-US')} evaluations, ${r.ms} ms). Skill search: ${r.method}.` + (S.useSkills ? '' : ` Redistributed ${fmt(r.pointsPool, 0)} skill points.`) }),
          r.notes.length ? h('p', { class: 'co-note', text: r.notes.join(' ') }) : null,
          r.runners.length ? h('details', {}, h('summary', { text: 'Next best builds' }), r.runners.map((x) => h('div', { class: 'co-runner', text: `${['weapon', 'helmet', 'gloves'].map((s) => (x.gear[s] ? x.gear[s].name : '—')).join(' / ')} — ${fmt(x.m.D)} dmg, ${fmt(x.buyCost, 2)} €` }))) : null,
          h('p', { class: 'co-note warn', text: 'Damage model: see "Estimated/Experimental" assumptions in the Equipment section. Skill-point cost, pill effect and reward rate are values you control.' })));
        resultBox.scrollIntoView && resultBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }

      const abbr = h('details', { class: 'co-abbr' }, h('summary', { text: 'Abbreviations' }), h('dl', {}, [['PP', 'Production Points'], ['€/pp', 'euros per production point'], ['SP', 'Skill Points'], ['CC', 'Critical Chance'], ['HP', 'Health Points'], ['DMG', 'Damage'], ['MU', 'Military Unit'], ['T4', 'Tier 4 (gold) equipment']].flatMap(([a, b]) => [h('dt', { text: a }), h('dd', { text: b })])));
      sec.append(h('h2', { text: 'Combat Optimizer' }), h('p', { class: 'co-sub', text: 'Find the best gear + skill build for maximum damage within your budget.' }), abbr, costsLine,
        panel('Load Player', h('div', { class: 'co-load' }, userIn, loadBtn, resetBtn), status, bonusBox, h('div', { class: 'co-actions' }, saveBtn, reloadBtn)),
        panel('Player Options', optionsBox), panel('Level-up Plan', planBox), panel('Damage Config', damageBox), panel('Spend Config', spendBox), panel('Economy', econBox),
        h('details', { class: 'co-panel co-fine' }, h('summary', { text: 'Show fine-tuning' }), fineBox), h('div', { class: 'co-actions center' }, findBtn), resultBox);
      paintCosts(); paintBonus(); buildForms(); say('Load a player to begin.');
      return sec;
    }

    function autoMount() {
      const content = doc.getElementById('content'); if (!content) return; let sec = null;
      const place = () => { const gear = content.querySelector('#sec-gear'); if (!gear) return; if (!sec) sec = section(); if (!sec.isConnected) gear.after(sec); };
      new win.MutationObserver(place).observe(content, { childList: true }); place();
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', autoMount); else autoMount();
    return { section };
  }

  return { defaults, prepare, multiplier, expectedDamage, gearSum, cum, levelFor, skillSetup, allocate, gearPool, findBest, planLevels, objectiveInfo, countryRows, findNum, TIERS, DMG, SKILL_LABEL, nOrNull, n0, ui };
});
