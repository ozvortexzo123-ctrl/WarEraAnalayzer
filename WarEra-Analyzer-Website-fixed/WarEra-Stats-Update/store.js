'use strict';
/* Site data on top of the KV layer: registered users, roles, bans and country access.
   One key per user / country so concurrent logins can never overwrite a ban. */
const FOUNDER_USERNAME = '1ozvortexzo1'; // compared lower-case; ownership is proven by the company-rename verification
const PROTECTED_COUNTRIES = ['benin', 'southsudan', 'egypt']; // enabled by default; only the founder can disable them
const norm = (n) => String(n || '').toLowerCase().replace(/[^a-z]/g, '');

function createStore(kv) {
  const U = (id) => 'user:' + id;
  const getUser = (id) => (id ? kv.get(U(id)) : null);
  const founderId = () => kv.get('founder');
  const isFounder = async (id) => !!id && (await founderId()) === id;
  async function roleOf(id) { if (await isFounder(id)) return 'founder'; const u = await getUser(id); return u && u.role === 'admin' ? 'admin' : 'member'; }
  async function mayBeFounder(id, username) { return (await isFounder(id)) || (!(await founderId()) && String(username).toLowerCase() === FOUNDER_USERNAME); }

  /* Called only AFTER the user proved they own the account. */
  async function register(p) {
    if (String(p.username).toLowerCase() === FOUNDER_USERNAME) await kv.setnx('founder', p.userId); // first verified owner is pinned
    const now = new Date().toISOString(); const prev = (await getUser(p.userId)) || {};
    const rec = { userId: p.userId, username: p.username, avatarUrl: p.avatarUrl || null, countryId: p.countryId || null, countryName: p.countryName || null,
      firstSeen: prev.firstSeen || now, lastSeen: now, role: prev.role === 'admin' ? 'admin' : 'member', banned: !!prev.banned };
    await kv.set(U(p.userId), rec); await kv.sadd('users', p.userId); return rec;
  }
  async function isBanned(id) { if (await isFounder(id)) return false; const u = await getUser(id); return !!(u && u.banned); }
  async function countryAllowed(name) { const v = await kv.get('country:' + norm(name)); return v === null ? PROTECTED_COUNTRIES.includes(norm(name)) : v === true; }
  async function isProtected(name) { const v = await kv.get('prot:' + norm(name)); return v === null ? PROTECTED_COUNTRIES.includes(norm(name)) : v === true; } // founder can lock/unlock any country
  const setProtected = (name, on) => kv.set('prot:' + norm(name), !!on);

  async function mutate(id, fn) {
    if (await isFounder(id)) throw Object.assign(new Error('The founder cannot be banned or changed.'), { code: 'founder' });
    const u = await getUser(id); if (!u) throw Object.assign(new Error('User not found.'), { code: 'missing' });
    fn(u); await kv.set(U(id), u);
  }
  const setBan = (id, banned) => mutate(id, (u) => { u.banned = !!banned; if (banned) u.role = 'member'; });
  const setAdmin = (id, on) => mutate(id, (u) => { u.role = on ? 'admin' : 'member'; });
  const setCountry = (name, allowed) => kv.set('country:' + norm(name), !!allowed);

  async function listUsers() {
    const ids = await kv.smembers('users'); const fid = await founderId(); const users = (await kv.mget(ids.map(U))).filter(Boolean);
    const rank = { founder: 0, admin: 1, member: 2 };
    return users.map((u) => ({ userId: u.userId, username: u.username, avatarUrl: u.avatarUrl, countryName: u.countryName, role: u.userId === fid ? 'founder' : (u.role === 'admin' ? 'admin' : 'member'), banned: u.userId !== fid && !!u.banned, firstSeen: u.firstSeen, lastSeen: u.lastSeen }))
      .sort((a, b) => rank[a.role] - rank[b.role] || a.username.localeCompare(b.username));
  }
  /* ---- daily snapshots of a player's own stats (the game API has no history, so we keep one point per UTC day) ---- */
  const SNAP_MAX = 400;
  const dayOf = (d) => d.toISOString().slice(0, 10);
  function snapshotPoint(full, now) {
    now = now || new Date(); const r = (full && full.rankings) || {};
    const rv = (k) => (r[k] && typeof r[k].value === 'number' && isFinite(r[k].value) ? r[k].value : null);
    const sc = full && full.stats && typeof full.stats.damagesCount === 'number' ? full.stats.damagesCount : null;
    return { d: dayOf(now), t: now.toISOString(), dmg: sc !== null ? sc : rv('userDamages'), wk: rv('weeklyUserDamages'), wealth: rv('userWealth'), bounty: rv('userBounty') };
  }
  const getSnapshots = async (id) => { const a = await kv.get('snap:' + id); return Array.isArray(a) ? a : []; };
  async function recordSnapshot(id, full, now) {
    const p = snapshotPoint(full, now);
    if (p.dmg === null && p.wealth === null && p.bounty === null && p.wk === null) return { list: await getSnapshots(id), recorded: false };
    let list = await getSnapshots(id); const i = list.findIndex((x) => x.d === p.d);
    if (i >= 0) list[i] = p; else list.push(p); // same day -> replace (no duplicates)
    list.sort((a, b) => (a.d < b.d ? -1 : 1)); if (list.length > SNAP_MAX) list = list.slice(-SNAP_MAX);
    await kv.set('snap:' + id, list); return { list, recorded: true };
  }
  return { snapshotPoint, getSnapshots, recordSnapshot, register, roleOf, isFounder, mayBeFounder, isBanned, countryAllowed, isProtected, setProtected, setBan, setAdmin, setCountry, listUsers, founderId, getUser, norm };
}
module.exports = { createStore, FOUNDER_USERNAME, PROTECTED_COUNTRIES, norm };
