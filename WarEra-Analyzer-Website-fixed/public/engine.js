/* WarEra engine: parsing, damage model, optimizer. Works in browser (window.WE) and Node (module.exports). */
(function (root) {
  'use strict';

  const SLOTS = ['weapon', 'helmet', 'chest', 'pants', 'gloves', 'boots'];
  const STAT_META = {
    attack:         { label: 'Attack',          unit: '',  icon: '⚔️', good: 'high' },
    criticalChance: { label: 'Critical Chance', unit: '%', icon: '🎯', good: 'high' },
    criticalDamages:{ label: 'Critical Damage', unit: '%', icon: '💥', good: 'high' },
    precision:      { label: 'Precision',       unit: '',  icon: '🔭', good: 'high' },
    armor:          { label: 'Armor',           unit: '',  icon: '🛡️', good: 'high' },
    dodge:          { label: 'Dodge',           unit: '',  icon: '💨', good: 'high' }
  };
  const RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

  /* Every assumption here is NOT confirmed by official docs; the UI shows them. */
  const DEFAULT_ASSUMPTIONS = {
    critMultiplierBase: 1,      // crit hit = attack * (critMultiplierBase + critDamage/100)   [Experimental]
    precisionIsHitChance: true, // precision % = chance to hit, capped at 100                   [Experimental]
    precisionBaseHit: 0,        // hit chance % when precision = 0                              [Experimental]
    equipmentIncludedInSkills: false, // API skill values assumed NOT to include gear           [Estimated]
    countryAttackPercent: 0,    // only used if API exposes a combat bonus                      [Estimated]
    countryBonus: {},           // flat skill bonuses from the country/alliance (strategic resources) [Partially verified]
    countryIncludedInSkills: false // true when API skills already contain the strategic bonus     [Partially verified]
  };

  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- parsing ---------- */
  function skillValue(s) {
    if (num(s) !== null) return s;
    if (s && typeof s === 'object') {
      for (const k of ['total', 'value', 'currentValue', 'level']) if (num(s[k]) !== null) return s[k];
    }
    return null;
  }

  /* Describes how the API structures skills so the UI can avoid double counting.
     A skill object may carry parts such as `strategic` (country bonus) or `equipment`. */
  function skillParts(user) {
    const raw = (user && user.skills) || {}; const parts = {}; let hasStrategic = false, hasEquipment = false;
    for (const k of Object.keys(raw)) {
      const o = raw[k]; if (!o || typeof o !== 'object') continue;
      parts[k] = {}; for (const pk of Object.keys(o)) if (num(o[pk]) !== null) parts[k][pk] = o[pk];
      if (num(o.strategic) !== null) hasStrategic = true; if (num(o.equipment) !== null) hasEquipment = true;
    }
    return { parts, hasStrategic, hasEquipment };
  }

  function strategicFromSkills(user) {
    const raw = (user && user.skills) || {}; const out = {};
    for (const k of Object.keys(raw)) if (raw[k] && typeof raw[k] === 'object' && num(raw[k].strategic) !== null) out[k] = raw[k].strategic;
    return out;
  }

  function extractSkills(user) {
    const out = {}; const raw = (user && user.skills) || {};
    for (const k of Object.keys(raw)) { const v = skillValue(raw[k]); if (v !== null) out[k] = v; }
    return out;
  }

  function normalizeItem(raw, slot, meta) {
    if (!raw || typeof raw !== 'object') return null;
    const skills = {};
    for (const k of Object.keys(raw.skills || {})) if (num(raw.skills[k]) !== null) skills[k] = raw.skills[k];
    const m = meta || {};
    return {
      id: raw._id || null, code: raw.code || null, slot,
      skills, state: num(raw.state), maxState: num(raw.maxState),
      rarity: (m.rarity || raw.rarity || 'unknown').toString().toLowerCase(),
      name: m.name || prettyName(raw.code),
      image: m.image || null,
      price: num(m.price)
    };
  }

  function prettyName(code) {
    if (!code) return 'Unknown item';
    return String(code).replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  }

  function slotForCode(code) {
    if (!code) return null;
    const c = String(code).toLowerCase();
    for (const s of ['helmet', 'chest', 'pants', 'gloves', 'boots']) if (c.startsWith(s)) return s;
    return null; // weapons have free-form codes (gun, knife...) -> resolved by catalog only
  }

  /* ---------- damage ---------- */
  function totalStats(skills, gear, A) {
    A = Object.assign({}, DEFAULT_ASSUMPTIONS, A || {});
    const t = { attack: 0, criticalChance: 0, criticalDamages: 0, precision: 0, armor: 0, dodge: 0 };
    for (const k of Object.keys(t)) t[k] += skills[k] || 0;
    if (!A.countryIncludedInSkills) for (const k of Object.keys(t)) t[k] += (A.countryBonus && A.countryBonus[k]) || 0;
    if (!A.equipmentIncludedInSkills) {
      for (const s of SLOTS) {
        const it = gear[s]; if (!it) continue;
        for (const k of Object.keys(t)) t[k] += it.skills[k] || 0;
      }
    }
    return t;
  }

  function computeDamage(skills, gear, assumptions) {
    const A = Object.assign({}, DEFAULT_ASSUMPTIONS, assumptions || {});
    const t = totalStats(skills, gear, A);
    const attack = t.attack * (1 + A.countryAttackPercent / 100);
    const cc = clamp(t.criticalChance, 0, 100) / 100;
    const hit = A.precisionIsHitChance ? clamp(A.precisionBaseHit + t.precision, 0, 100) / 100 : 1;
    const normal = attack;
    const crit = attack * (A.critMultiplierBase + t.criticalDamages / 100);
    const perAttack = hit * ((1 - cc) * normal + cc * crit);
    return {
      totals: t, attack, critChance: cc * 100, critDamagePct: t.criticalDamages, hitChance: hit * 100,
      normalHit: normal, critHit: crit, maxCrit: crit, expected: perAttack, perAttack,
      overflow: { critChance: t.criticalChance > 100, precision: A.precisionIsHitChance && (A.precisionBaseHit + t.precision) > 100 },
      confidence: 'Experimental', assumptions: A
    };
  }

  /* ---------- optimizer ---------- */
  function priceOf(it) { return it && num(it.price) !== null ? it.price : null; }

  /* Picks ONE build. Method (transparent): for the damage slots (weapon/helmet/gloves) enumerate all
     combinations after Pareto pruning and maximise  expectedDamage - lambda * cost  where lambda is
     valueFactor x the average damage-per-coin of the all-in build. Non-damage slots
     (chest/pants/boots) are chosen by cheapest item that meets the equipped defence value. */
  function optimize(skills, current, candidatesBySlot, opts) {
    opts = Object.assign({ valueFactor: 0.5, maxPerSlot: 12, assumptions: null }, opts || {});
    const notes = []; const chosen = {};
    const priced = (c) => c.filter((x) => priceOf(x) !== null);
    const dmgSlots = ['weapon', 'helmet', 'gloves'];
    const defSlots = ['chest', 'pants', 'boots'];

    const pool = {};
    for (const s of dmgSlots) {
      let c = priced(candidatesBySlot[s] || []).slice();
      if (current[s]) c.push(Object.assign({}, current[s], { owned: true, price: 0 }));
      // Pareto prune: drop items that are both costlier and not better in any damage stat
      c = c.filter((a, i) => !c.some((b, j) => j !== i && b.price <= a.price &&
        ['attack', 'criticalChance', 'criticalDamages', 'precision'].every((k) => (b.skills[k] || 0) >= (a.skills[k] || 0)) &&
        (b.price < a.price || ['attack', 'criticalChance', 'criticalDamages', 'precision'].some((k) => (b.skills[k] || 0) > (a.skills[k] || 0)) || j < i)));
      c.sort((a, b) => a.price - b.price);
      if (c.length > opts.maxPerSlot) { const n = opts.maxPerSlot; c = Array.from({ length: n }, (_, i) => c[Math.round(i * (c.length - 1) / (n - 1))]); c = c.filter((x, i) => c.indexOf(x) === i); }
      pool[s] = c;
      if (!pool[s].length) { pool[s] = [null]; notes.push(`No priced candidate for ${s}; keeping current item.`); }
    }

    const all = [];
    for (const w of pool.weapon) for (const h of pool.helmet) for (const g of pool.gloves) {
      const gear = Object.assign({}, current, { weapon: w, helmet: h, gloves: g });
      all.push({ w, h, g, d: computeDamage(skills, gear, opts.assumptions).expected, cost: [w, h, g].reduce((a, x) => a + (x ? x.price : 0), 0) });
    }
    const maxD = all.reduce((m, x) => (x.d > m.d ? x : m), all[0]);
    const base = all.reduce((m, x) => (x.cost < m.cost || (x.cost === m.cost && x.d > m.d) ? x : m), all[0]);
    // lambda = price we are willing to pay per damage point = valueFactor * average damage-per-coin of the all-in build.
    const slope = maxD.cost > base.cost ? (maxD.d - base.d) / (maxD.cost - base.cost) : 0;
    const lambda = opts.valueFactor * slope;
    let pick = all[0], pickScore = -Infinity;
    for (const x of all) { const sc = x.d - lambda * x.cost; if (sc > pickScore + 1e-9 || (Math.abs(sc - pickScore) <= 1e-9 && x.cost < pick.cost)) { pick = x; pickScore = sc; } }
    notes.push(`Searched ${all.length} weapon/helmet/gloves combinations. Maximum damage ${maxD.d.toFixed(1)} would cost ${maxD.cost.toFixed(2)} coins. ` +
      `Each extra coin must buy at least ${lambda.toFixed(4)} damage (${(opts.valueFactor * 100).toFixed(0)}% of the all-in average), so the build with the best damage-minus-cost score was chosen: ` +
      `damage ${pick.d.toFixed(1)} for ${pick.cost.toFixed(2)} coins.`);
    chosen.weapon = pick.w; chosen.helmet = pick.h; chosen.gloves = pick.g;
    const orig = (x, s) => (x && x.owned ? current[s] : x);
    for (const s of dmgSlots) chosen[s] = orig(chosen[s], s);

    for (const s of defSlots) {
      const cur = current[s]; const stat = s === 'boots' ? 'dodge' : 'armor';
      const curVal = cur ? (cur.skills[stat] || 0) : 0;
      const c = priced(candidatesBySlot[s] || []).filter((x) => (x.skills[stat] || 0) >= curVal).sort((a, b) => a.price - b.price);
      if (cur) { chosen[s] = cur; notes.push(`${s}: kept your current item (no damage effect; cheaper than buying).`); }
      else if (c.length) { chosen[s] = c[0]; notes.push(`${s}: cheapest priced option (no damage effect).`); }
      else { chosen[s] = null; notes.push(`${s}: no equipped item and no priced candidate.`); }
    }

    const before = computeDamage(skills, current, opts.assumptions);
    const after = computeDamage(skills, chosen, opts.assumptions);
    const buyCost = SLOTS.reduce((a, s) => a + (chosen[s] && chosen[s] !== current[s] ? (priceOf(chosen[s]) || 0) : 0), 0);
    const gain = after.expected - before.expected;
    return { build: chosen, before, after, buyCost, gain, gainPerCoin: buyCost > 0 ? gain / buyCost : null, notes };
  }

  function compareItems(a, b, skills, gear, slot, assumptions) {
    const rows = [];
    for (const k of Object.keys(STAT_META)) {
      const x = (a && a.skills[k]) || 0, y = (b && b.skills[k]) || 0;
      if (x === 0 && y === 0) continue;
      rows.push({ stat: k, from: x, to: y, diff: y - x });
    }
    const before = computeDamage(skills, gear, assumptions).expected;
    const after = computeDamage(skills, Object.assign({}, gear, { [slot]: b }), assumptions).expected;
    const pa = a ? priceOf(a) : null, pb = b ? priceOf(b) : null;
    return { rows, expectedDiff: after - before, priceDiff: pa !== null && pb !== null ? pb - pa : null };
  }

  const WE = { skillParts, strategicFromSkills, SLOTS, STAT_META, RARITIES, DEFAULT_ASSUMPTIONS, extractSkills, normalizeItem, prettyName, slotForCode,
    computeDamage, totalStats, optimize, compareItems, skillValue };
  if (typeof module !== 'undefined' && module.exports) module.exports = WE; else root.WE = WE;
})(typeof window !== 'undefined' ? window : globalThis);
