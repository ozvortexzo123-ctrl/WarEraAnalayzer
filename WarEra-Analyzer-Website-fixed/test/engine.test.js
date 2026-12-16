const test = require('node:test'); const assert = require('node:assert/strict');
const WE = require('../public/engine.js');
const it = (slot, code, skills, price, extra) => WE.normalizeItem({ _id: code, code, skills }, slot, Object.assign({ price, rarity: 'rare' }, extra));
const skills = { attack: 100, criticalChance: 10, criticalDamages: 50, precision: 80 };
const cur = { weapon: it('weapon', 'knife', { attack: 40, criticalChance: 5 }, 10), helmet: it('helmet', 'helmet2', { criticalDamages: 29 }, 5),
  gloves: it('gloves', 'gloves2', { precision: 10 }, 5), chest: it('chest', 'chest2', { armor: 10 }, 3), pants: it('pants', 'pants2', { armor: 10 }, 3), boots: it('boots', 'boots2', { dodge: 10 }, 3) };

test('totals add skills + gear once; stats not mixed', () => {
  const t = WE.totalStats(skills, cur);
  assert.equal(t.attack, 140); assert.equal(t.criticalChance, 15); assert.equal(t.criticalDamages, 79); assert.equal(t.precision, 90); assert.equal(t.armor, 20); assert.equal(t.dodge, 10);
});
test('double-counting protection when skills already include gear', () => {
  const t = WE.totalStats(skills, cur, { equipmentIncludedInSkills: true });
  assert.equal(t.attack, 100); assert.equal(t.criticalDamages, 50);
});
test('damage formulas', () => {
  const d = WE.computeDamage(skills, cur);
  assert.equal(d.normalHit, 140); assert.ok(Math.abs(d.critHit - 140 * 1.79) < 1e-9);
  const exp = 0.9 * (0.85 * 140 + 0.15 * 140 * 1.79); assert.ok(Math.abs(d.expected - exp) < 1e-9);
  assert.equal(d.confidence, 'Experimental');
});
test('overflow clamps crit chance and hit chance to 100', () => {
  const d = WE.computeDamage({ criticalChance: 300, precision: 500, attack: 10 }, {});
  assert.equal(d.critChance, 100); assert.equal(d.hitChance, 100); assert.ok(d.overflow.critChance && d.overflow.precision);
});
test('country modifier scales attack', () => {
  assert.ok(Math.abs(WE.computeDamage({ attack: 100 }, {}, { precisionIsHitChance: false, countryAttackPercent: 10 }).normalHit - 110) < 1e-9);
});
test('missing attributes are not invented', () => {
  const d = WE.computeDamage({}, {}); assert.equal(d.expected, 0);
  assert.equal(WE.normalizeItem(null, 'weapon'), null);
});
test('slot detection from real item codes', () => {
  assert.equal(WE.slotForCode('helmet4'), 'helmet'); assert.equal(WE.slotForCode('gloves2'), 'gloves'); assert.equal(WE.slotForCode('gun'), null);
});
test('skill value parser handles numbers and objects', () => {
  assert.deepEqual(WE.extractSkills({ skills: { attack: 5, precision: { level: 3 }, junk: 'x', crit: { value: 7, level: 2 } } }), { attack: 5, precision: 3, crit: 7 });
});
test('optimizer: cheap rare beats expensive legendary of near-equal damage', () => {
  const cands = { weapon: [it('weapon', 'rareGun', { attack: 59 }, 20), it('weapon', 'legGun', { attack: 60 }, 5000, { rarity: 'legendary' })], helmet: [], gloves: [], chest: [], pants: [], boots: [] };
  const r = WE.optimize(skills, cur, cands);
  assert.equal(r.build.weapon.code, 'rareGun'); assert.ok(r.buyCost < 100);
});
test('optimizer: worthwhile big upgrade is taken', () => {
  const cands = { weapon: [it('weapon', 'big', { attack: 400 }, 300)], helmet: [], gloves: [], chest: [], pants: [], boots: [] };
  const r = WE.optimize(skills, cur, cands); assert.equal(r.build.weapon.code, 'big'); assert.ok(r.gain > 0); assert.ok(r.gainPerCoin > 0);
});
test('optimizer: missing prices are ignored, current gear kept', () => {
  const cands = { weapon: [it('weapon', 'noPrice', { attack: 999 }, undefined)], helmet: [], gloves: [], chest: [], pants: [], boots: [] };
  const r = WE.optimize(skills, cur, cands); assert.equal(r.build.weapon, cur.weapon); assert.equal(r.buyCost, 0);
});
test('optimizer: rarity does not influence choice; full six slots returned', () => {
  const cands = { weapon: [], helmet: [it('helmet', 'h9', { criticalDamages: 29 }, 1, { rarity: 'mythic' })], gloves: [], chest: [], pants: [], boots: [] };
  const r = WE.optimize(skills, cur, cands); assert.equal(Object.keys(r.build).length, 6); assert.equal(r.build.helmet, cur.helmet);
});
test('optimizer: empty slots get cheapest priced defensive item', () => {
  const c2 = { weapon: cur.weapon, helmet: cur.helmet, gloves: cur.gloves };
  const cands = { weapon: [], helmet: [], gloves: [], chest: [it('chest', 'c1', { armor: 5 }, 9), it('chest', 'c2', { armor: 8 }, 4)], pants: [], boots: [] };
  assert.equal(WE.optimize(skills, c2, cands).build.chest.code, 'c2');
});
test('compareItems reports stat, damage and price differences', () => {
  const better = it('weapon', 'k2', { attack: 80, criticalChance: 5 }, 25);
  const c = WE.compareItems(cur.weapon, better, skills, cur, 'weapon');
  assert.equal(c.rows.find((r) => r.stat === 'attack').diff, 40); assert.ok(c.expectedDiff > 0); assert.equal(c.priceDiff, 15);
});

test('optimizer: expensive upgrade with poor marginal value is rejected', () => {
  const cands = { weapon: [it('weapon', 'good', { attack: 90 }, 50), it('weapon', 'pricey', { attack: 95 }, 5000, { rarity: 'legendary' })], helmet: [], gloves: [], chest: [], pants: [], boots: [] };
  const r = WE.optimize(skills, cur, cands); assert.equal(r.build.weapon.code, 'good'); assert.equal(r.buyCost, 50);
});
test('optimizer: owned price is not charged and flags survive', () => {
  const r = WE.optimize(skills, cur, { weapon: [], helmet: [], gloves: [], chest: [], pants: [], boots: [] });
  assert.equal(r.buyCost, 0); assert.equal(r.gain, 0); assert.equal(r.build.weapon.price, 10);
});

test('country flat bonus is added once, and skipped when API skills already include it', () => {
  const a = WE.totalStats(skills, cur, { countryBonus: { precision: 5 } }); assert.equal(a.precision, 95);
  const b = WE.totalStats(skills, cur, { countryBonus: { precision: 5 }, countryIncludedInSkills: true }); assert.equal(b.precision, 90);
});
test('country bonus changes damage but never the relative ranking of two items', () => {
  const A = { countryBonus: { attack: 20 } };
  const w1 = it('weapon', 'a', { attack: 50 }, 1), w2 = it('weapon', 'b', { attack: 70 }, 1);
  const d = (A2) => [w1, w2].map((w) => WE.computeDamage(skills, Object.assign({}, cur, { weapon: w }), A2).expected);
  assert.ok(d(A)[1] > d(A)[0]); assert.ok(d(undefined)[1] > d(undefined)[0]);
});
test('skillParts detects strategic/equipment components', () => {
  const r = WE.skillParts({ skills: { precision: { value: 10, strategic: 5 }, attack: { value: 3, equipment: 60 }, x: 4 } });
  assert.ok(r.hasStrategic && r.hasEquipment); assert.deepEqual(WE.strategicFromSkills({ skills: { precision: { strategic: 5 } } }), { precision: 5 });
});
