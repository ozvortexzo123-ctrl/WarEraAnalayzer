const test = require('node:test'); const assert = require('node:assert/strict'); const http = require('node:http'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');

/* Mock WarEra upstream (MOCK-TESTED ONLY - not the real API). */
const GOOD = 'good-token'; const GOODSWAP = { v: GOOD };
const users = {
  u1: { _id: 'u1', username: '1ozVORTEXzo1', country: 'c1', avatarUrl: 'https://img/u1.png', leveling: { level: 42 } },
  u2: { _id: 'u2', username: '1ozVORTEXzo12', country: 'c1' },
  u3: { _id: 'u3', username: 'Normal_Guy', country: 'c2', avatarUrl: null },
  u4: { _id: 'u4', username: 'Benin_Guy', country: 'c3' },
  u5: { _id: 'u5', username: 'Admin_Guy', country: 'c3' }
};
const companyOf = {}; // userId -> company name (tests set this to the verification code)
let mode = 'normal'; let lastHeaders = null;
const upstream = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const proc = u.pathname.replace('/trpc/', ''); lastHeaders = req.headers;
  const input = u.searchParams.get('input') ? JSON.parse(u.searchParams.get('input')) : undefined;
  const out = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
  if (mode === 'rate') return out(429, { error: { message: 'slow down' } });
  if (mode === 'html') return out(200, '<html>nope</html>');
  if (mode === 'shape') return out(200, { weird: true });
  if (req.headers['x-api-key'] !== GOODSWAP.v) return out(401, { error: { message: 'bad key' } });
  const ok = (d) => out(200, { result: { data: d } });
  switch (proc) {
    case 'search.searchUsers': return ok(Object.values(users).filter((x) => x.username.toLowerCase().includes(input.searchText.toLowerCase())).map((x) => x._id).reverse());
    case 'user.getUserById': return users[input.userId] ? ok(Object.assign({ skills: { attack: { level: 5, value: 100 }, precision: 50 }, buffs: { pill: { endAt: new Date(Date.now() + 3600e3).toISOString() } } }, users[input.userId])) : out(404, { error: { message: 'nf' } });
    case 'user.getUserLite': return users[input.userId] ? ok(users[input.userId]) : out(404, { error: { message: 'nf' } });
    case 'company.getCompanies': return ok({ items: companyOf[input.userId] ? ['co_' + input.userId] : [] });
    case 'company.getById': return ok({ _id: input.companyId, user: input.companyId.slice(3), name: companyOf[input.companyId.slice(3)] });
    case 'country.getAllCountries': return ok([{ _id: 'c1', name: 'Egypt', code: 'eg' }, { _id: 'c2', name: 'France', code: 'fr' }, { _id: 'c3', name: 'Benin', code: 'bj' }, { _id: 'c4', name: 'South Sudan', code: 'ss' }]);
    case 'country.getStrategicResourceBonuses': return ok({ bonuses: { skills: { precision: 5, health: 10 } } });
    case 'mu.getManyPaginated': return ok({ items: [{ _id: 'a'.repeat(24) }] });
    case 'mu.getById': return ok({ _id: 'a'.repeat(24), name: 'Test Legion', leveling: { level: 3, monthlyDamages: 5000 } });
    case 'muMember.getByMu': return ok([{ user: 'u1', damages: 1200 }, { user: 'u3', damages: 300 }]);
    case 'inventory.fetchCurrentEquipment': return ok({ weapon: { _id: 'w', code: 'knife', skills: { attack: 40, criticalChance: 5 }, state: 85, maxState: 100 }, helmet: { _id: 'h', code: 'helmet2', skills: { criticalDamages: 29 } }, ammo: 'lightAmmo' });
    case 'gameConfig.getGameConfig': return ok({ items: { helmet3: { rarity: 'rare', image: 'https://img.example/h3.png' } } });
    case 'itemTrading.getPrices': return ok({ helmet3: 30, helmet2: 5, knife: 10, gun: 60, bread: 1.5 });
    case 'country.getCountryById': return ok({ _id: input.countryId, name: 'Egypt' });
    case 'gameStat.getEquipmentAvgByCode': return input.itemCode === 'helmet3' ? ok({ skills: { criticalDamages: 45 } }) : input.itemCode === 'gun' ? ok({ skills: { attack: 60, criticalChance: 10 } }) : out(404, { error: { message: 'nf' } });
    default: return out(404, { error: { message: 'no proc' } });
  }
});

let app, base, store;
test.before(async () => {
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  process.env.WARERA_SKIP_IMAGE_PROBE = '1'; process.env.WARERA_API_BASE = `http://127.0.0.1:${upstream.address().port}/trpc`;
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'warera-test-'));
  const m = require('../server.js'); app = m.server; store = m.store;
  await new Promise((r) => app.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${app.address().port}`;
});
test.after(() => { app.close(); upstream.close(); });

const post = (p, body, cookie) => fetch(base + p, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { Cookie: cookie } : {}), body: JSON.stringify(body || {}) }).then(async (r) => ({ status: r.status, body: await r.json(), raw: r }));
const get = (p, cookie) => fetch(base + p, { headers: cookie ? { Cookie: cookie } : {} }).then(async (r) => ({ status: r.status, body: await r.json() }));
const login = (username, token) => post('/api/login', { username, token });
/* full flow: login -> rename company to the code -> verify */
async function enter(username, id) {
  const l = await login(username, GOOD); assert.equal(l.status, 200, JSON.stringify(l.body)); const cookie = l.raw.headers.get('set-cookie').split(';')[0];
  companyOf[id] = l.body.code; const v = await post('/api/verify', {}, cookie); return { l, v, cookie };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('login resolves the exact username (not first search hit) and returns a 6-char code, no data yet', async () => {
  const r = await login('1ozVORTEXzo1', GOOD);
  assert.equal(r.status, 200); assert.equal(r.body.step, 'verify'); assert.match(r.body.code, /^[A-HJ-NP-Z2-9]{6}$/); assert.equal(r.body.data, undefined);
  assert.equal(lastHeaders['x-api-key'], GOOD);
});
test('username capitalization is ignored', async () => { assert.equal((await login('1OZvortexZO1', GOOD)).status, 200); });
test('verify fails without the company rename, with a helpful message', async () => {
  const l = await login('Normal_Guy', GOOD); const cookie = l.raw.headers.get('set-cookie').split(';')[0]; delete companyOf.u3;
  const v = await post('/api/verify', {}, cookie); assert.equal(v.status, 409); assert.equal(v.body.kind, 'verify_failed'); assert.match(v.body.message, /no companies/);
  await wait(2600); companyOf.u3 = 'WRONG1'; const v2 = await post('/api/verify', {}, cookie); assert.equal(v2.body.kind, 'verify_failed'); assert.ok(v2.body.message.includes(l.body.code));
});
test('verify is rate limited', async () => {
  const l = await login('Normal_Guy', GOOD); const cookie = l.raw.headers.get('set-cookie').split(';')[0];
  await post('/api/verify', {}, cookie); const again = await post('/api/verify', {}, cookie); assert.equal(again.status, 429);
});
test('codes are random per login', async () => { const a = (await login('1ozVORTEXzo1', GOOD)).body.code, b = (await login('1ozVORTEXzo1', GOOD)).body.code; assert.notEqual(a, b); });

test('founder: verified owner of 1ozVORTEXzo1 becomes founder automatically and gets full data', async () => {
  const { v } = await enter('1ozVORTEXzo1', 'u1');
  assert.equal(v.status, 200, JSON.stringify(v.body)); assert.equal(v.body.me.role, 'founder');
  assert.equal(v.body.data.user.username, '1ozVORTEXzo1'); assert.ok(v.body.data.candidates.find((c) => c.code === 'gun')); assert.equal(v.body.data.mu.name, 'Test Legion');
  assert.equal(await store.founderId(), 'u1'); assert.equal(await store.roleOf('u1'), 'founder');
  assert.equal(JSON.stringify(v.body).includes(GOOD), false);
});
test('a different account with a similar name is NOT founder', async () => {
  const { v } = await enter('1ozVORTEXzo12', 'u2'); assert.equal(v.status, 200); assert.equal(v.body.me.role, 'member');
});
test('founder cannot be banned or demoted by anyone', async () => {
  const f = await enter('1ozVORTEXzo1', 'u1'); await wait(100);
  const ban = await post('/api/admin/user', { userId: 'u1', action: 'ban' }, f.cookie); assert.equal(ban.status, 403);
  const un = await post('/api/admin/user', { userId: 'u1', action: 'unadmin' }, f.cookie); assert.equal(un.status, 403);
  assert.equal(await store.isBanned('u1'), false);
});

test('protected countries (Egypt, Benin) are enabled; other countries are blocked until unbanned', async () => {
  const eg = await enter('Benin_Guy', 'u4'); assert.equal(eg.v.status, 200, JSON.stringify(eg.v.body));
  const fr = await enter('Normal_Guy', 'u3'); assert.equal(fr.v.status, 403); assert.equal(fr.v.body.kind, 'country_blocked'); assert.match(fr.v.body.message, /France/);
});
test('members cannot open the admin panel', async () => {
  const m = await enter('Benin_Guy', 'u4'); assert.equal((await get('/api/admin/state', m.cookie)).status, 403);
  assert.equal((await post('/api/admin/country', { countryId: 'c2', action: 'unban' }, m.cookie)).status, 403);
});
test('founder grants Admin; admin sees ONLY countries, cannot ban members/countries', async () => {
  await enter('Admin_Guy', 'u5'); await wait(2600);
  const f = await enter('1ozVORTEXzo1', 'u1');
  const g = await post('/api/admin/user', { userId: 'u5', action: 'admin' }, f.cookie); assert.equal(g.status, 200); assert.equal(g.body.members.find((x) => x.userId === 'u5').role, 'admin');
  const a = await enter('Admin_Guy', 'u5'); assert.equal(a.v.body.me.role, 'admin');
  const st = await get('/api/admin/state', a.cookie); assert.equal(st.status, 200); assert.equal(st.body.members, null, 'admin must not see members'); assert.ok(st.body.countries.find((c) => c.name === 'France' && !c.allowed));
  assert.equal((await post('/api/admin/user', { userId: 'u4', action: 'ban' }, a.cookie)).status, 403, 'admin cannot ban members');
  assert.equal((await post('/api/admin/country', { countryId: 'c2', action: 'ban' }, a.cookie)).status, 403, 'admin cannot ban a country');
  assert.equal((await post('/api/admin/country', { countryId: 'c3', action: 'unban' }, a.cookie)).status, 403, 'admin cannot modify protected countries');
});
test('admin cannot touch protected countries; unban of France lets a French player in', async () => {
  const f = await enter('1ozVORTEXzo1', 'u1'); const a = await enter('Admin_Guy', 'u5');
  const prot = await post('/api/admin/country', { countryId: 'c1', action: 'unban' }, a.cookie); assert.equal(prot.status, 403);
  const un = await post('/api/admin/country', { countryId: 'c2', action: 'unban' }, a.cookie); assert.equal(un.status, 200); assert.equal(un.body.country.allowed, true);
  const fr = await enter('Normal_Guy', 'u3'); assert.equal(fr.v.status, 200, JSON.stringify(fr.v.body));
  const ban = await post('/api/admin/country', { countryId: 'c2', action: 'ban' }, f.cookie); assert.equal(ban.status, 200); assert.equal(ban.body.country.allowed, false);
});
test('founder bans and unbans a member; banned member is rejected at verify and kicked from an active session', async () => {
  const f = await enter('1ozVORTEXzo1', 'u1'); const m = await enter('Benin_Guy', 'u4');
  assert.equal((await get('/api/me', m.cookie)).status, 200);
  assert.equal((await post('/api/admin/user', { userId: 'u4', action: 'ban' }, f.cookie)).status, 200);
  const kicked = await get('/api/me', m.cookie); assert.equal(kicked.status, 403); assert.equal(kicked.body.kind, 'banned');
  const again = await enter('Benin_Guy', 'u4'); assert.equal(again.v.status, 403); assert.equal(again.v.body.kind, 'banned');
  assert.equal((await post('/api/admin/user', { userId: 'u4', action: 'unban' }, f.cookie)).status, 200);
  assert.equal((await enter('Benin_Guy', 'u4')).v.status, 200);
});
test('banning an admin removes admin rights', async () => {
  const f = await enter('1ozVORTEXzo1', 'u1'); await post('/api/admin/user', { userId: 'u5', action: 'admin' }, f.cookie);
  await post('/api/admin/user', { userId: 'u5', action: 'ban' }, f.cookie); assert.equal(await store.roleOf('u5'), 'member'); await post('/api/admin/user', { userId: 'u5', action: 'unban' }, f.cookie);
});
test('store persists to disk', async () => {
  const j = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'kv.json'), 'utf8'));
  assert.equal(j.kv.founder.v, 'u1'); assert.ok(j.kv['user:u4']); assert.equal(await store.countryAllowed('Egypt'), true);
  assert.equal(Object.keys(j.kv).some((k) => k.startsWith('s:')), false, 'sessions are never written to disk');
});

test('invalid token is NOT reported as user not found', async () => { const r = await login('1ozVORTEXzo1', 'wrong'); assert.equal(r.status, 401); assert.equal(r.body.kind, 'invalid_token'); });
test('genuinely missing username -> user_not_found', async () => { const r = await login('nobodyHere', GOOD); assert.equal(r.status, 404); assert.equal(r.body.kind, 'user_not_found'); });
test('rate limit surfaced', async () => { mode = 'rate'; const r = await login('x', GOOD); assert.equal(r.body.kind, 'rate_limit'); mode = 'normal'; });
test('non-JSON response -> unexpected', async () => { mode = 'html'; const r = await login('x', GOOD); assert.equal(r.body.kind, 'unexpected'); mode = 'normal'; });
test('unexpected tRPC shape -> unexpected', async () => { mode = 'shape'; const r = await login('x', GOOD); assert.equal(r.body.kind, 'unexpected'); mode = 'normal'; });
test('missing inputs -> bad_input', async () => { assert.equal((await login('', GOOD)).body.kind, 'bad_input'); assert.equal((await login('abc', '')).body.kind, 'bad_input'); });
test('network failure -> network', async () => {
  upstream.closeAllConnections(); const addr = upstream.address(); await new Promise((r) => upstream.close(r));
  const r = await login('x', GOOD); assert.equal(r.body.kind, 'network'); await new Promise((r2) => upstream.listen(addr.port, '127.0.0.1', r2));
});

test('/api/mu needs a verified session, validates id, returns members; token never leaks; logout kills session', async () => {
  assert.equal((await post('/api/mu', { muId: 'a'.repeat(24) })).status, 401);
  const pending = await login('Benin_Guy', GOOD); const pc = pending.raw.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('/api/mu', { muId: 'a'.repeat(24) }, pc)).status, 401, 'unverified session cannot use the site');
  const { cookie, v } = await enter('Benin_Guy', 'u4'); assert.equal(v.status, 200);
  assert.equal((await post('/api/mu', { muId: 'nope' }, cookie)).status, 400);
  const j = await post('/api/mu', { muId: 'a'.repeat(24) }, cookie); assert.equal(j.status, 200); assert.equal(j.body.data.members.length, 2); assert.equal(JSON.stringify(j.body).includes(GOOD), false);
  assert.ok(/HttpOnly/.test((await login('Benin_Guy', GOOD)).raw.headers.get('set-cookie')));
  await post('/api/logout', {}, cookie); assert.equal((await post('/api/mu', { muId: 'a'.repeat(24) }, cookie)).status, 401);
});
test('static files served, traversal blocked, CSP present, data dir not exposed', async () => {
  const i = await fetch(base + '/'); assert.equal(i.status, 200); assert.ok((await i.text()).includes('WarEra')); assert.ok(i.headers.get('content-security-policy'));
  const t = await fetch(base + '/..%2f..%2fserver.js'); assert.ok([403, 404].includes(t.status));
  assert.equal((await fetch(base + '/server.js')).status, 404); assert.equal((await fetch(base + '/data/kv.json')).status, 404); assert.equal((await fetch(base + '/store.js')).status, 404);
});

test('keep me signed in: device cookie resumes without username/token/verify; token never stored in plain text', async () => {
  const l = await post('/api/login', { username: 'Benin_Guy', token: GOOD, remember: true }); const sidc = l.raw.headers.get('set-cookie').split(';')[0];
  companyOf.u4 = l.body.code; const v = await post('/api/verify', {}, sidc); assert.equal(v.status, 200, JSON.stringify(v.body));
  const cookies = v.raw.headers.getSetCookie(); const rid = cookies.find((c) => c.startsWith('rid=')); assert.ok(rid, 'rid cookie issued'); assert.ok(/HttpOnly/.test(rid)); assert.equal(rid.includes(GOOD), false);
  const ridCookie = rid.split(';')[0];
  const r = await post('/api/resume', {}, ridCookie); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.me.username, 'Benin_Guy'); assert.ok(r.body.data.user);
  const newSid = r.raw.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
  assert.equal((await get('/api/me', newSid)).status, 200, 'resumed session works');
  const disk = fs.readFileSync(path.join(process.env.DATA_DIR, 'kv.json'), 'utf8'); assert.equal(disk.includes(GOOD), false, 'token is encrypted on disk');
  const fetched = JSON.stringify(r.body); assert.equal(fetched.includes(GOOD), false);
  // ban applies to remembered devices too
  const f = await enter('1ozVORTEXzo1', 'u1'); await post('/api/admin/user', { userId: 'u4', action: 'ban' }, f.cookie);
  const banned = await post('/api/resume', {}, ridCookie); assert.equal(banned.status, 403); assert.equal(banned.body.kind, 'banned');
  await post('/api/admin/user', { userId: 'u4', action: 'unban' }, f.cookie);
  assert.equal((await post('/api/resume', {}, ridCookie)).status, 200);
  // logout forgets the device
  await post('/api/logout', {}, ridCookie + '; ' + newSid); assert.equal((await post('/api/resume', {}, ridCookie)).status, 401);
});
test('device cookie is always issued; random/invalid rid is rejected', async () => {
  const l = await post('/api/login', { username: 'Benin_Guy', token: GOOD }); const sidc = l.raw.headers.get('set-cookie').split(';')[0]; companyOf.u4 = l.body.code;
  const v = await post('/api/verify', {}, sidc); assert.equal(v.raw.headers.getSetCookie().some((c) => c.startsWith('rid=')), true);
  assert.equal((await post('/api/resume', {}, 'rid=' + 'a'.repeat(64))).status, 401); assert.equal((await post('/api/resume', {})).status, 401);
});
test('remembered token that stops working is dropped', async () => {
  const l = await post('/api/login', { username: 'Benin_Guy', token: GOOD, remember: true }); const sidc = l.raw.headers.get('set-cookie').split(';')[0]; companyOf.u4 = l.body.code;
  const v = await post('/api/verify', {}, sidc); const ridCookie = v.raw.headers.getSetCookie().find((c) => c.startsWith('rid=')).split(';')[0];
  const old = GOODSWAP.v; GOODSWAP.v = 'rotated'; const r = await post('/api/resume', {}, ridCookie); GOODSWAP.v = old;
  assert.equal(r.status, 401); assert.equal(r.body.kind, 'invalid_token'); assert.equal((await post('/api/resume', {}, ridCookie)).status, 401);
});

test('founder can lock/unlock base countries; admin cannot; changes persist on disk', async () => {
  await wait(2600); const f = await enter('1ozVORTEXzo1', 'u1'); await post('/api/admin/user', { userId: 'u5', action: 'admin' }, f.cookie); const a = await enter('Admin_Guy', 'u5'); assert.equal(a.v.body.me.role, 'admin');
  assert.equal((await post('/api/admin/country', { countryId: 'c3', action: 'unlock' }, a.cookie)).status, 403);
  const r = await post('/api/admin/country', { countryId: 'c3', action: 'unlock' }, f.cookie); assert.equal(r.status, 200); assert.equal(r.body.country.protected, false);
  assert.equal(r.body.country.allowed, true, 'unlocking does not ban');
  { const q = await post('/api/admin/country', { countryId: 'c3', action: 'unban' }, a.cookie); assert.equal(q.status, 200, JSON.stringify(q.body)); }
  const j = JSON.parse(fs.readFileSync(path.join(process.env.DATA_DIR, 'kv.json'), 'utf8')); assert.equal(j.kv['prot:benin'].v, false);
  await post('/api/admin/country', { countryId: 'c3', action: 'lock' }, f.cookie); assert.equal(await store.isProtected('Benin'), true);
});
