'use strict';
/* WarEra Analyzer server. Runs locally (node server.js) or on Vercel as a serverless function (api/index.js).
   All state (sessions, roles, bans, saved devices) lives in the KV layer, so it works with no local disk. */
const http = require('http');
const crypto = require('crypto');
const https = require('https');
const fs = require('fs');
const path = require('path');

const API_BASE = process.env.WARERA_API_BASE || 'https://api2.warera.io/trpc';
const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const HOST = process.env.HOST || '127.0.0.1';
const ON_VERCEL = !!process.env.VERCEL;
const COOKIE_FLAGS = 'HttpOnly; SameSite=Strict; Path=/' + (process.env.SECURE_COOKIES === '1' || ON_VERCEL ? '; Secure' : '');
const CODE_TTL = 15 * 60 * 1000;
const SESSION_TTL = 60 * 60 * 1000;
const REMEMBER_TTL = 365 * 24 * 3600 * 1000; // stays signed in until the user logs out (sliding: renewed on every visit)
const DATA_DIR = process.env.DATA_DIR || path.join(require('os').homedir(), '.warera-analyzer'); // outside the project folder so updating/replacing the site never wipes members or bans
const kv = require('./kv').createKV({ dir: DATA_DIR });
const { createStore, FOUNDER_USERNAME } = require('./store');
const store = createStore(kv);

/* ---- encryption of API tokens at rest (sessions and "keep me signed in") ---- */
let keyCache = null;
function getKey() {
  if (keyCache) return keyCache;
  if (process.env.SESSION_KEY) return (keyCache = crypto.createHash('sha256').update(process.env.SESSION_KEY).digest());
  if (ON_VERCEL) throw new Error('SESSION_KEY is not set');
  const f = path.join(DATA_DIR, '.key');
  try { keyCache = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex'); if (keyCache.length !== 32) throw new Error('bad key'); }
  catch (_) { keyCache = crypto.randomBytes(32); fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(f, keyCache.toString('hex'), { mode: 0o600 }); }
  return keyCache;
}
function encrypt(text) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', getKey(), iv); const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); }
function decrypt(b64) { const b = Buffer.from(b64, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', getKey(), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }

/* ---- sessions (cookie "sid") ---- */
function sid(req) { const m = /(?:^|;\s*)sid=([a-f0-9]{48})/.exec(req.headers.cookie || ''); return m ? m[1] : null; }
async function getSess(req) {
  const id = sid(req); if (!id) return null; const r = await kv.get('s:' + id); if (!r || r.expires < Date.now()) return null;
  return Object.assign({}, r, { id, token: decrypt(r.tok) });
}
async function saveSess(sess) { const { token, id, ...rest } = sess; rest.tok = encrypt(token); await kv.set('s:' + id, rest, SESSION_TTL / 1000); }
async function newSess(fields) { const sess = Object.assign({ id: crypto.randomBytes(24).toString('hex') }, fields); await saveSess(sess); return sess; }
const delSess = (id) => (id ? kv.del('s:' + id) : null);

/* ---- "Keep me signed in": browser holds only a random device id (cookie "rid"); the token is stored encrypted on the server ---- */
const hashRid = (rid) => crypto.createHash('sha256').update(rid).digest('hex');
function ridOf(req) { const m = /(?:^|;\s*)rid=([a-f0-9]{64})/.exec(req.headers.cookie || ''); return m ? m[1] : null; }
async function createRemember(sess) {
  const rid = crypto.randomBytes(32).toString('hex'); const h = hashRid(rid);
  await kv.set('r:' + h, { userId: sess.userId, tok: encrypt(sess.token), created: Date.now() }, REMEMBER_TTL / 1000);
  const list = (await kv.get('rd:' + sess.userId)) || []; list.push({ h, created: Date.now() });
  while (list.length > 5) { const old = list.shift(); await kv.del('r:' + old.h); }
  await kv.set('rd:' + sess.userId, list); return rid;
}
const getRemember = async (rid) => (rid ? kv.get('r:' + hashRid(rid)) : null);
const dropRemember = async (rid) => { if (rid) await kv.del('r:' + hashRid(rid)); };
const touchRemember = (rid, rec) => kv.set('r:' + hashRid(rid), rec, REMEMBER_TTL / 1000);

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

class ApiError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status || null; }
}

function classify(status, body) {
  const msg = (body && body.error && (body.error.message || (body.error.json && body.error.json.message))) || '';
  if (status === 401) return new ApiError('invalid_token', 'The API token was rejected (401). Check that you pasted the whole token.', status);
  if (status === 403) return new ApiError('forbidden', 'The API refused this request (403): the token lacks permission. ' + msg, status);
  if (status === 404) return new ApiError('not_found_endpoint', 'Endpoint or record not found (404). ' + msg, status);
  if (status === 429) return new ApiError('rate_limit', 'Rate limit reached (429). Wait a minute and try again.', status);
  if (status === 400) return new ApiError('bad_request', 'The API rejected the request shape (400): ' + msg, status);
  if (status >= 500) return new ApiError('server', `WarEra server failure (${status}).`, status);
  return new ApiError('unexpected', `Unexpected HTTP status ${status}. ${msg}`, status);
}

function httpGet(url, headers, family, timeoutMs) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'GET', headers, family, timeout: timeoutMs || 30000 }, (r) => {
      const chunks = []; r.on('data', (c) => chunks.push(c));
      r.on('end', () => resolve({ res: { status: r.statusCode, ok: r.statusCode >= 200 && r.statusCode < 300 }, text: Buffer.concat(chunks).toString('utf8') }));
      r.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    req.on('error', reject); req.end();
  });
}

/* diag collects one safe record per upstream call (no headers, no token). */
async function trpc(proc, input, token, diag, label) {
  let url = `${API_BASE}/${proc}`;
  if (input !== undefined) url += '?input=' + encodeURIComponent(JSON.stringify(input));
  const rec = { name: label || proc, procedure: proc, status: null, ok: false, parsed: false, error: null, missing: [] };
  diag.push(rec);
  let res, text;
  try {
    // IPv4 first (many networks time out on IPv6), then automatic. Long connect timeout, one retry each.
    let lastErr;
    for (const family of [4, 0, 4]) {
      try { ({ res, text } = await httpGet(url, { 'X-API-Key': token, 'Accept': 'application/json' }, family)); lastErr = null; break; }
      catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
  } catch (e) {
    const code = e.code || (e.cause && e.cause.code) || e.name || 'unknown';
    const err = new ApiError('network', `Network failure reaching WarEra (${code}). Check your internet, turn off VPN/proxy/firewall blocking, then try again.`);
    rec.error = err.message; throw err;
  }
  rec.status = res.status;
  let body = null;
  try { body = JSON.parse(text); } catch (_) { /* handled below */ }
  if (!res.ok) { const err = classify(res.status, body); rec.error = err.message; throw err; }
  if (!body || typeof body !== 'object') { const err = new ApiError('unexpected', 'Response was not valid JSON.', res.status); rec.error = err.message; throw err; }
  const data = body.result ? (body.result.data && body.result.data.json !== undefined ? body.result.data.json : body.result.data) : body;
  if (data === undefined) { const err = new ApiError('unexpected', 'tRPC response had no result.data.', res.status); rec.error = err.message; throw err; }
  rec.ok = true; rec.parsed = true;
  return data;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

function findMeta(config, code) { // defensive deep scan of gameConfig for an object describing this item code
  let hit = null;
  (function walk(o, depth) {
    if (hit || !o || typeof o !== 'object' || depth > 7) return;
    if ((o.code === code || o.key === code || o.itemCode === code) && (o.rarity || o.image || o.imageUrl || o.icon || o.name)) { hit = o; return; }
    if (!Array.isArray(o) && o[code] && typeof o[code] === 'object' && (o[code].rarity || o[code].image || o[code].imageUrl)) { hit = o[code]; return; }
    for (const k of Object.keys(o)) walk(o[k], depth + 1);
  })(config, 0);
  if (!hit) return {};
  return { rarity: hit.rarity, name: hit.name || hit.label, image: hit.image || hit.imageUrl || hit.icon };
}

const IMAGE_PATTERNS = [
  'https://app.warera.io/images/items/{code}.png', 'https://app.warera.io/images/items/{code}.webp', 'https://app.warera.io/assets/items/{code}.png',
  'https://media.warera.io/items/{code}.png', 'https://media.warera.io/images/items/{code}.png', 'https://media.warera.io/assets/items/{code}.png',
  'https://warera.io/images/items/{code}.png'
];
let imageProbe = { at: 0, tpl: null };
async function probeImages(code) { // all patterns in parallel, short timeout, cached for an hour
  if (imageProbe.at && Date.now() - imageProbe.at < 3600e3) return imageProbe.tpl;
  const results = await Promise.all(IMAGE_PATTERNS.map(async (tpl) => { try { const { res } = await httpGet(tpl.replace('{code}', encodeURIComponent(code)), { Accept: 'image/*' }, 4, 4000); return res.ok ? tpl : null; } catch (_) { return null; } }));
  imageProbe = { at: Date.now(), tpl: results.find(Boolean) || null }; return imageProbe.tpl;
}

const SLOT_RE = /^(helmet|chest|pants|gloves|boots)\d*$/i;

/* username -> account. search.searchUsers gives ids; user.getUserLite(userId) is matched on the exact name. */
async function resolveUser(username, token, diag) {
  const uname = String(username || '').trim();
  if (!uname) throw new ApiError('bad_input', 'Enter a username.');
  if (!token) throw new ApiError('bad_input', 'Enter your API token.');
  const found = await trpc('search.searchUsers', { searchText: uname }, token, diag, 'Username search');
  const ids = Array.isArray(found) ? found : (found && found.userIds) || null;
  if (!ids) throw new ApiError('unexpected', 'search.searchUsers returned an unexpected shape.');
  for (const id of ids.slice(0, 15)) {
    const lite = await trpc('user.getUserLite', { userId: id }, token, diag, 'Account lookup');
    if (lite && String(lite.username).toLowerCase() === uname.toLowerCase()) return lite;
  }
  throw new ApiError('user_not_found', `The search worked (HTTP OK, ${ids.length} partial matches) but no account is named exactly "${uname}".`);
}


/* Shape summary for diagnostics: keys and types only (short code-like strings shown), never tokens. */
function shapeOf(o, maxD, d) {
  d = d || 0; if (o === null || o === undefined) return String(o);
  if (typeof o === 'string') return /^[0-9a-f]{24}$/i.test(o) ? 'id' : (o.length <= 20 ? JSON.stringify(o) : 'str');
  if (typeof o !== 'object') return typeof o === 'number' ? 'num' : typeof o;
  if (Array.isArray(o)) return d >= maxD ? '[…]' : `[${o.length}${o.length ? ' of ' + shapeOf(o[0], maxD, d + 1) : ''}]`;
  const ks = Object.keys(o); if (d >= maxD) return '{…}';
  return '{' + ks.slice(0, 16).map((k) => k + ':' + shapeOf(o[k], maxD, d + 1)).join(',') + (ks.length > 16 ? ',…+' + (ks.length - 16) : '') + '}';
}
const EQ_SLOTS = ['weapon', 'helmet', 'chest', 'pants', 'gloves', 'boots'];
/* The equipment response shape is not documented: accept {slot:item}, {equipment:{...}}, {items:[...]}, or an array of items. */
function normalizeEquipment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  const slotOf = (it, hint) => {
    const cand = [hint, it.slot, it.slotName, it.type, it.itemType, it.equipmentType, it.category].filter((x) => typeof x === 'string').map((x) => x.toLowerCase());
    for (const c of cand) { const m = EQ_SLOTS.find((s) => c === s || c.startsWith(s)); if (m) return m; if (/glove/.test(c)) return 'gloves'; if (/boot/.test(c)) return 'boots'; if (/leg|pant/.test(c)) return 'pants'; if (/body|chest|armor|armour|vest/.test(c)) return 'chest'; if (/head|helm/.test(c)) return 'helmet'; }
    const code = typeof it.code === 'string' ? it.code : (typeof it.itemCode === 'string' ? it.itemCode : '');
    const m = /^(helmet|chest|pants|gloves|boots)/i.exec(code); if (m) return m[1].toLowerCase();
    if (it.skills && typeof it.skills === 'object' && it.skills.attack !== undefined) return 'weapon';
    return null;
  };
  const take = (it, hint) => {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return;
    const code = typeof it.code === 'string' ? it.code : (typeof it.itemCode === 'string' ? it.itemCode : null);
    if (!code) return; const slot = slotOf(it, hint); if (!slot || out[slot]) return;
    out[slot] = it.code ? it : Object.assign({}, it, { code });
  };
  (function walk(o, d, hint) {
    if (!o || typeof o !== 'object' || d > 4) return;
    if (Array.isArray(o)) { o.forEach((x) => { take(x, null); walk(x, d + 1, null); }); return; }
    for (const k of Object.keys(o)) {
      const v = o[k]; if (!v || typeof v !== 'object') continue;
      if (EQ_SLOTS.includes(k.toLowerCase()) && !Array.isArray(v)) { take(v, k.toLowerCase()); if (v.item && typeof v.item === 'object') take(v.item, k.toLowerCase()); }
      walk(v, d + 1, k);
    }
  })(raw, 0, null);
  return Object.keys(out).length ? out : null;
}

async function loadAccount(user, token, diag) {
  diag = diag || []; const warnings = [];

  const settle = async (p, label, fallback) => { try { return await p(); } catch (e) { warnings.push(`${label}: ${e.message}`); return fallback; } };
  const [full, equipmentRaw, config, prices] = await Promise.all([
    settle(() => trpc('user.getUserById', { userId: user._id }, token, diag, 'Skills / full profile'), 'Full profile', user),
    settle(() => trpc('inventory.fetchCurrentEquipment', { userId: user._id }, token, diag, 'Equipment'), 'Equipment', null),
    settle(() => trpc('gameConfig.getGameConfig', undefined, token, diag, 'Item catalog / config'), 'Game config', {}),
    settle(() => trpc('itemTrading.getPrices', undefined, token, diag, 'Market prices'), 'Prices', {})
  ]);
  const equipment = normalizeEquipment(equipmentRaw) || (equipmentRaw && typeof equipmentRaw === 'object' && EQ_SLOTS.some((k) => equipmentRaw[k]) ? equipmentRaw : null);
  diag.push({ name: 'Shape: equipment response', ok: true, status: 200, note: shapeOf(equipmentRaw, 4) + (equipment ? ' -> slots: ' + Object.keys(equipment).join(',') : ' -> no slots recognised') });
  diag.push({ name: 'Shape: user fields', ok: true, status: 200, note: Object.keys((full && typeof full === 'object' ? full : {})).filter((k) => !/token|password|email|secret/i.test(k)).slice(0, 40).join(',') + (full && full.equipment !== undefined ? ' | user.equipment=' + shapeOf(full.equipment, 3) : '') });
  diag.push({ name: 'Shape: game config', ok: true, status: 200, note: shapeOf(config, 2) });
  const country = user.country ? await settle(() => trpc('country.getCountryById', { countryId: user.country }, token, diag, 'Country information'), 'Country', null) : null;

  const bonuses = user.country ? await settle(() => trpc('country.getStrategicResourceBonuses', { countryId: user.country }, token, diag, 'Country combat bonuses'), 'Country bonuses', null) : null;

  // Military unit: user field if present, else look it up by membership. Shapes are not fully documented -> defensive.
  const listOf = (x) => Array.isArray(x) ? x : (x && (x.items || x.data || x.members || x.results)) || [];
  let muId = (full && (full.mu || full.muId)) || user.mu || null;
  if (muId && typeof muId === 'object') muId = muId._id || null;
  if (!muId) {
    const found = await settle(() => trpc('mu.getManyPaginated', { memberId: user._id, limit: 1 }, token, diag, 'Military unit search'), 'Military unit search', null);
    const first = listOf(found)[0]; muId = first ? (typeof first === 'string' ? first : first._id) : null;
  }
  let mu = null, muMembers = null;
  if (muId) {
    mu = await settle(() => trpc('mu.getById', { muId }, token, diag, 'Military unit'), 'Military unit', null);
    muMembers = await settle(() => trpc('muMember.getByMu', { muId }, token, diag, 'Military unit members'), 'Military unit members', null);
  }

  // Item images are not documented. Probe a few URL patterns once (server side) and tell the page which works.
  const sampleCode = (equipment && Object.values(equipment).find((x) => x && x.code) || {}).code || Object.keys(prices || {}).find((c) => SLOT_RE.test(c));
  const imageTemplate = sampleCode && !process.env.WARERA_SKIP_IMAGE_PROBE ? await probeImages(sampleCode) : null;
  diag.push({ name: 'Item images', procedure: 'image URL probe', status: imageTemplate ? 200 : null, ok: !!imageTemplate, parsed: true, error: imageTemplate ? null : 'No official image URL pattern responded; generic icons are shown.', missing: [], note: imageTemplate || '' });

  // candidates. itemTrading.getPrices only lists commodities (no equipment), so equipment codes come from the game
  // config + the player's own gear, stats from getEquipmentAvgByCode and the price from the cheapest sell order.
  const NAMEY = /^[a-z][A-Za-z0-9]{2,30}$/, EQ_HINT = /helmet|chest|pants|gloves|boots|knife|gun|rifle|sniper|tank|jet|pistol|sword|weapon|armor|vest|shield/i, COMMODITY = /ammo|case|fish|steak|bread|cocain|coca|oil|petrol|iron|lead|steel|wood|paper|grain|limestone|concrete|scraps|livestock|cooked|box|pill|food/i;
  const found = new Set();
  (function walk(o, d) {
    if (!o || typeof o !== 'object' || d > 6) return;
    if (Array.isArray(o)) { o.forEach((x) => walk(x, d + 1)); return; }
    if (typeof o.code === 'string' && NAMEY.test(o.code)) found.add(o.code);
    for (const k of Object.keys(o)) { const v = o[k]; if (NAMEY.test(k) && v && typeof v === 'object' && !Array.isArray(v) && (v.rarity || v.code || v.image || v.skills || v.type)) found.add(k); walk(v, d + 1); }
  })(config, 0);
  for (const it of Object.values(equipment || {})) if (it && typeof it.code === 'string') found.add(it.code);
  for (const c of Object.keys(prices || {})) if (EQ_HINT.test(c) || SLOT_RE.test(c)) found.add(c);
  const priceKeys = new Set(Object.keys(prices || {}).filter((c) => !EQ_HINT.test(c) && !SLOT_RE.test(c)));
  const own = new Set(Object.values(equipment || {}).map((it) => it && it.code).filter(Boolean));
  const universe = [...found].filter((c) => own.has(c) || (!priceKeys.has(c) && !COMMODITY.test(c)));
  universe.sort((x, y) => (own.has(y) - own.has(x)) || (EQ_HINT.test(y) - EQ_HINT.test(x)) || (x < y ? -1 : 1));
  const probeList = universe.slice(0, 60);
  const candidates = []; const failNote = {}; let probeErr = null; const deadline = Date.now() + 7000;
  await pool(probeList, 8, async (code) => {
    if (Date.now() > deadline) { failNote.timeout = (failNote.timeout || 0) + 1; return; }
    try {
      const avg = await trpc('gameStat.getEquipmentAvgByCode', { itemCode: code }, token, [], 'Candidate ' + code);
      const skills = (avg && (avg.skills || avg)) || {};
      const clean = {}; for (const k of Object.keys(skills)) if (typeof skills[k] === 'number') clean[k] = skills[k];
      if (!Object.keys(clean).length) { failNote.nostats = (failNote.nostats || 0) + 1; return; }
      candidates.push({ code, skills: clean, price: Number.isFinite(prices && prices[code]) ? prices[code] : null, meta: findMeta(config, code), estimated: true });
    } catch (e) { failNote.errors = (failNote.errors || 0) + 1; if (!probeErr) probeErr = String(e && e.message || e).slice(0, 120); }
  });
  // price = cheapest sell order (market is per item, not part of getPrices)
  let priced = 0;
  await pool(candidates.filter((c) => c.price == null), 8, async (c) => {
    if (Date.now() > deadline + 2500) return;
    try {
      const o = await trpc('tradingOrder.getTopOrders', { itemCode: c.code }, token, [], 'Orders ' + c.code);
      const sells = (o && Array.isArray(o.sellOrders) ? o.sellOrders : []).map((x) => x && x.price).filter((n) => Number.isFinite(n) && n > 0);
      if (sells.length) { c.price = Math.min(...sells); priced++; }
    } catch (_) { /* no orders for this item */ }
  });
  for (const c of candidates) if (c.price != null && prices && prices[c.code] === undefined) prices[c.code] = c.price;
  const note = `${candidates.length} of ${probeList.length} probed codes are equipment (${priced} priced from the market, ${universe.length} codes found in config)` + (probeErr ? `; first error: ${probeErr}` : '') + (failNote.nostats ? `; ${failNote.nostats} had no stats` : '') + (failNote.timeout ? `; ${failNote.timeout} skipped (time)` : '');
  diag.push({ name: 'Candidate stats', procedure: 'gameStat.getEquipmentAvgByCode', status: 200, ok: candidates.length > 0, parsed: true, error: candidates.length ? null : 'No equipment candidates resolved', missing: [], note });
  if (!candidates.length) warnings.push('No market candidates could be resolved, so the optimizer cannot suggest purchases.');
  else if (!candidates.some((c) => c.price != null)) warnings.push('Equipment stats were found but no market price for them, so purchases cannot be costed.');

  const metaFor = {};
  for (const slot of Object.keys(equipment || {})) { const it = equipment[slot]; if (it && it.code) { try { metaFor[it.code] = findMeta(config, it.code); } catch (_) { metaFor[it.code] = {}; } } }
  return { user: full || user, lite: user, equipment, prices, candidates, country, bonuses, mu, muMembers: listOf(muMembers), imageTemplate, metaFor, diagnostics: diag, warnings };
}


const listOfAny = (x) => Array.isArray(x) ? x : (x && (x.items || x.data || x.members || x.results)) || [];
const idOf = (x) => (x && typeof x === 'object' ? (x._id || x.id || null) : x || null);

/* Full military-unit view: unit + every member with profile (name, avatar, buffs, dates). Read-only. */
async function loadMu(muId, token) {
  const diag = [];
  const [mu, rawMembers] = await Promise.all([trpc('mu.getById', { muId }, token, diag, 'Military unit'), trpc('muMember.getByMu', { muId }, token, diag, 'Military unit members')]);
  const list = listOfAny(rawMembers);
  const MAX = 100;
  const entries = list.slice(0, MAX).map((m) => ({ record: m, userId: idOf(m && (m.user || m.userId)) || (m && typeof m === 'object' && m.username ? m._id : null) || (typeof m === 'string' ? m : null) })).filter((e) => e.userId);
  const warnings = [];
  const members = await pool(entries, 8, async (e) => {
    let u = null;
    try { u = await trpc('user.getUserById', { userId: e.userId }, token, [], 'Member'); }
    catch (_) { try { u = await trpc('user.getUserLite', { userId: e.userId }, token, [], 'Member lite'); } catch (err) { warnings.push(`Member ${e.userId}: ${err.message}`); } }
    return { userId: e.userId, record: typeof e.record === 'object' ? e.record : {}, user: u && {
      _id: u._id, username: u.username, avatarUrl: u.avatarUrl || null, buffs: u.buffs === undefined ? null : u.buffs,
      dates: u.dates ? { lastConnectionAt: u.dates.lastConnectionAt || null, lastWorkAt: u.dates.lastWorkAt || null } : null,
      level: u.leveling ? u.leveling.level : null, militaryRank: u.militaryRank === undefined ? null : u.militaryRank,
      damagesCount: u.stats ? u.stats.damagesCount : null, rankings: u.rankings || null } };
  });
  if (list.length > MAX) warnings.push(`Unit has ${list.length} members; only the first ${MAX} were loaded.`);
  return { mu, members, total: list.length, warnings, diagnostics: diag };
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no look-alike characters (0/O, 1/I)
function newCode() { let c = ''; for (const b of crypto.randomBytes(6)) c += CODE_CHARS[b % CODE_CHARS.length]; return c; }

let countryCache = { at: 0, list: [] };
async function getCountries(token) {
  if (Date.now() - countryCache.at < 3600e3 && countryCache.list.length) return countryCache.list;
  const list = await trpc('country.getAllCountries', undefined, token, [], 'Countries');
  if (!Array.isArray(list)) throw new ApiError('unexpected', 'country.getAllCountries returned an unexpected shape.');
  countryCache = { at: Date.now(), list: list.filter((c) => c && c._id && c.name).map((c) => ({ _id: c._id, name: c.name, code: c.code })) };
  return countryCache.list;
}

/* Names of the user's own companies (company.getCompanies -> ids -> company.getById). */
async function companyNames(userId, token, diag) {
  const res = await trpc('company.getCompanies', { userId, perPage: 100 }, token, diag, 'Companies');
  const ids = (Array.isArray(res) ? res : (res && res.items) || []).map((x) => (typeof x === 'string' ? x : x && x._id)).filter(Boolean).slice(0, 60);
  const out = await pool(ids, 8, async (id) => {
    try { const c = await trpc('company.getById', { companyId: id }, token, [], 'Company'); return c && (!c.user || c.user === userId) ? String(c.name || '').trim() : null; } catch (_) { return null; }
  });
  diag.push({ name: 'Company names', procedure: 'company.getById', status: 200, ok: true, parsed: true, error: null, missing: [], note: `${ids.length} companies read` });
  return out.filter((n) => n !== null);
}

/* Ban + country gates shared by verify and auto sign-in. Founder bypasses both. */
async function checkAccess(userId, username, countryId, token) {
  const countries = await getCountries(token); const cn = countries.find((c) => c._id === countryId); const countryName = cn ? cn.name : null;
  if (!(await store.mayBeFounder(userId, username))) {
    if (await store.isBanned(userId)) return { ok: false, kind: 'banned', message: 'You are banned from this site.' };
    if (!countryName || !(await store.countryAllowed(countryName))) return { ok: false, kind: 'country_blocked', message: `Access for ${countryName || 'your country'} is not enabled yet. Ask an admin to unban your country.` };
  }
  return { ok: true, countryName };
}

const me = async (sess) => ({ userId: sess.userId, username: sess.username, avatarUrl: sess.avatarUrl, country: sess.countryName, role: await store.roleOf(sess.userId) });

/* Every protected endpoint goes through here: live session + not banned + country enabled + required role. */
async function gate(req, res, roles) {
  const sess = await getSess(req);
  if (!sess || sess.stage !== 'verified') { send(res, 401, { ok: false, kind: 'session', message: 'Your session expired. Log in again.' }); return null; }
  const role = await store.roleOf(sess.userId);
  if (role !== 'founder') {
    if (await store.isBanned(sess.userId)) { await delSess(sess.id); send(res, 403, { ok: false, kind: 'banned', message: 'You are banned from this site.' }); return null; }
    if (!sess.countryName || !(await store.countryAllowed(sess.countryName))) { send(res, 403, { ok: false, kind: 'country_blocked', message: 'Access for your country is not enabled.' }); return null; }
  }
  if (roles && !roles.includes(role)) { send(res, 403, { ok: false, kind: 'forbidden', message: 'You do not have access to this.' }); return null; }
  return { sess, role };
}

function send(res, status, obj, headers) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, headers));
  res.end(body);
}

function readBody(req) {
  if (req.body !== undefined && req.body !== null) { // Vercel pre-parses JSON bodies
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
    try { return Promise.resolve(JSON.parse(String(req.body) || '{}')); } catch (e) { return Promise.reject(e); }
  }
  return new Promise((resolve, reject) => {
    let d = ''; req.on('data', (c) => { d += c; if (d.length > 20000) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'" };


/* ---- Discord notifications. The webhook URL is a secret: stored encrypted, never sent back to the browser or logged. ---- */
const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,25}\/[\w-]{20,120}$/;
const WH_KEY = 'cfg:webhook';
async function getWebhook() { const r = await kv.get(WH_KEY); if (!r || !r.enc) return null; try { return decrypt(r.enc); } catch (_) { return null; } }
const maskWebhook = (u) => { const m = /\/webhooks\/(\d+)\//.exec(u || ''); return m ? 'discord.com/api/webhooks/' + m[1] + '/••••••••' : null; };
const clip = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
let postWebhook = async (url, payload) => { // errors never include the URL
  let r; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000) }); } catch (_) { throw new Error('Could not reach Discord.'); }
  if (!r.ok) throw new Error('Discord rejected the webhook (HTTP ' + r.status + ').');
};
let nextDeployCheck = 0;
const optLoadAt = new Map(); // per-user cooldown for /api/optimizer/load
/* Runs on the first request after each production deployment: posts "Website updated" once per deployment (setnx guards against duplicates). */
async function notifyDeployOnce() {
  const id = process.env.VERCEL_DEPLOYMENT_ID || process.env.DEPLOY_ID_FOR_TESTS;
  if (!id || Date.now() < nextDeployCheck) return;
  if (process.env.VERCEL && process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') { nextDeployCheck = Infinity; return; }
  try {
    const url = await getWebhook();
    if (!url) { nextDeployCheck = Date.now() + 60000; return; } // not configured yet: look again in a minute
    nextDeployCheck = Infinity;
    if (!(await kv.setnx('deploy:' + id, Date.now()))) return;
    const e = process.env, sha = String(e.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7);
    await postWebhook(url, { username: 'WarEra Analyzer', allowed_mentions: { parse: [] }, embeds: [{ title: '🚀 Website updated', color: 0xF5A000,
      description: clip(e.VERCEL_GIT_COMMIT_MESSAGE || 'A new version was deployed.', 300),
      fields: [sha ? { name: 'Commit', value: '`' + sha + '`', inline: true } : null, e.VERCEL_GIT_COMMIT_REF ? { name: 'Branch', value: clip(e.VERCEL_GIT_COMMIT_REF, 60), inline: true } : null, { name: 'Status', value: 'Live ✅', inline: true }].filter(Boolean),
      timestamp: new Date().toISOString() }] });
  } catch (err) { nextDeployCheck = Date.now() + 300000; console.error('Deploy notification failed:', err && err.message); }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  { // Vercel/proxies can change the path or turn POST into GET: the page states the real route and method in headers
    const hr = String(req.headers['x-route'] || ''), hm = String(req.headers['x-method'] || '').toUpperCase();
    if (/^\/api\/[a-z0-9\/-]+$/i.test(hr)) { url.pathname = hr; if (hm === 'GET' || hm === 'POST') req.method = hm; }
  }
  for (const k of Object.keys(SECURITY_HEADERS)) res.setHeader(k, SECURITY_HEADERS[k]);
  if (kv.remote || process.env.DEPLOY_ID_FOR_TESTS) await notifyDeployOnce();
  try {
    const fail = (e) => {
      if (e instanceof ApiError) return send(res, e.kind === 'user_not_found' ? 404 : (e.status && e.status < 600 ? e.status : (e.kind === 'network' ? 502 : 400)), { ok: false, kind: e.kind, message: e.message });
      console.error('Unhandled error:', e && e.stack);
      const where = String((e && e.stack) || '').split('\n').slice(1, 3).map((x) => x.trim().replace(/\(?\/?[^ ]*\/(?=[^/]+:\d+:\d+)/, '')).join(' <- ');
      return send(res, 500, { ok: false, kind: 'internal', message: 'Internal error.', detail: `${(e && e.name) || 'Error'}: ${String((e && e.message) || e).slice(0, 300)}${where ? ' @ ' + where : ''}` });
    };
    const bothCookiesOff = { 'Set-Cookie': [`sid=; ${COOKIE_FLAGS}; Max-Age=0`, `rid=; ${COOKIE_FLAGS}; Max-Age=0`] };

    if (url.pathname.startsWith('/api/') && url.pathname !== '/api/health' && ON_VERCEL && (!kv.remote || !process.env.SESSION_KEY)) {
      return send(res, 500, { ok: false, kind: 'config', message: 'The server is not configured yet: add the SESSION_KEY environment variable and connect an Upstash Redis database in Vercel (see README).' });
    }

    if (req.method === 'POST' && url.pathname === '/api/login') {
      const b = await readBody(req); const token = String(b.token || '').trim();
      try {
        const diag = []; const lite = await resolveUser(b.username, token, diag);
        await delSess(sid(req));
        const sess = await newSess({ token, stage: 'pending', userId: lite._id, username: lite.username, avatarUrl: lite.avatarUrl || null, countryId: lite.country || null, lite, code: newCode(), codeExpires: Date.now() + CODE_TTL, lastVerifyAt: 0, remember: true, expires: Date.now() + SESSION_TTL });
        return send(res, 200, { ok: true, step: 'verify', code: sess.code, expiresInSec: CODE_TTL / 1000, user: { username: sess.username, avatarUrl: sess.avatarUrl } }, { 'Set-Cookie': `sid=${sess.id}; ${COOKIE_FLAGS}; Max-Age=3600` });
      } catch (e) { return fail(e); }
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      await delSess(sid(req)); await dropRemember(ridOf(req));
      return send(res, 200, { ok: true }, bothCookiesOff);
    }
    if (req.method === 'POST' && url.pathname === '/api/resume') {
      const rb = await readBody(req).catch(() => ({})); const light = rb.light === true;
      const rid = ridOf(req); const rec = await getRemember(rid);
      const dead = { 'Set-Cookie': `rid=; ${COOKIE_FLAGS}; Max-Age=0` };
      if (!rec) return send(res, 401, { ok: false, kind: 'session', message: 'No saved sign-in.' }, rid ? dead : undefined);
      try {
        const token = decrypt(rec.tok); const diag = [];
        const lite = await trpc('user.getUserLite', { userId: rec.userId }, token, diag, 'Account lookup');
        if (!lite || lite._id !== rec.userId) throw new ApiError('unexpected', 'Saved account could not be loaded.');
        const acc = await checkAccess(lite._id, lite.username, lite.country, token);
        if (!acc.ok) return send(res, 403, { ok: false, kind: acc.kind, message: acc.message });
        await store.register({ userId: lite._id, username: lite.username, avatarUrl: lite.avatarUrl || null, countryId: lite.country || null, countryName: acc.countryName });
        const sess = await newSess({ token, stage: 'verified', userId: lite._id, username: lite.username, avatarUrl: lite.avatarUrl || null, countryId: lite.country || null, countryName: acc.countryName, lite, expires: Date.now() + SESSION_TTL });
        await touchRemember(rid, rec);
        const data = light ? null : await loadAccount(lite, token, diag);
        return send(res, 200, { ok: true, data, me: await me(sess) }, { 'Set-Cookie': [`sid=${sess.id}; ${COOKIE_FLAGS}; Max-Age=3600`, `rid=${rid}; ${COOKIE_FLAGS}; Max-Age=${REMEMBER_TTL / 1000}`] });
      } catch (e) {
        if (e instanceof ApiError && e.kind === 'invalid_token') { await dropRemember(rid); return send(res, 401, { ok: false, kind: 'invalid_token', message: 'Your saved API token no longer works. Please sign in again.' }, dead); }
        return fail(e);
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/code') {
      const sess = await getSess(req); if (!sess || sess.stage !== 'pending') return send(res, 401, { ok: false, kind: 'session', message: 'Your session expired. Log in again.' });
      sess.code = newCode(); sess.codeExpires = Date.now() + CODE_TTL; await saveSess(sess);
      return send(res, 200, { ok: true, code: sess.code, expiresInSec: CODE_TTL / 1000 });
    }
    if (req.method === 'POST' && url.pathname === '/api/verify') {
      const sess = await getSess(req); if (!sess || sess.stage !== 'pending') return send(res, 401, { ok: false, kind: 'session', message: 'Your session expired. Log in again.' });
      if (Date.now() - sess.lastVerifyAt < 2500) return send(res, 429, { ok: false, kind: 'rate_limit', message: 'Please wait a few seconds between verification attempts.' });
      sess.lastVerifyAt = Date.now(); await saveSess(sess);
      if (Date.now() > sess.codeExpires) return send(res, 410, { ok: false, kind: 'code_expired', message: 'This code expired. Press "New code" and rename your company again.' });
      try {
        const diag = [];
        const names = await companyNames(sess.userId, sess.token, diag);
        if (!names.length) return send(res, 409, { ok: false, kind: 'verify_failed', message: 'Your account has no companies, so ownership cannot be verified. Create or buy a company, rename it to the code, then verify.' });
        if (!names.some((n) => n === sess.code)) return send(res, 409, { ok: false, kind: 'verify_failed', message: `None of your companies is named exactly "${sess.code}". Rename one company to that code (capital letters), wait a few seconds, then press Verify again.` });
        // Ownership proven. Country + ban gates.
        const acc = await checkAccess(sess.userId, sess.username, sess.countryId, sess.token);
        if (!acc.ok) return send(res, 403, { ok: false, kind: acc.kind, message: acc.message });
        await store.register({ userId: sess.userId, username: sess.username, avatarUrl: sess.avatarUrl, countryId: sess.countryId, countryName: acc.countryName });
        sess.stage = 'verified'; sess.countryName = acc.countryName; sess.code = null; await saveSess(sess);
        const data = await loadAccount(sess.lite, sess.token, diag);
        const extra = sess.remember ? { 'Set-Cookie': [`sid=${sess.id}; ${COOKIE_FLAGS}; Max-Age=3600`, `rid=${await createRemember(sess)}; ${COOKIE_FLAGS}; Max-Age=${REMEMBER_TTL / 1000}`] } : undefined;
        return send(res, 200, { ok: true, data, me: await me(sess) }, extra);
      } catch (e) { return fail(e); }
    }
    if (req.method === 'GET' && url.pathname === '/api/me') {
      const g = await gate(req, res); if (!g) return; return send(res, 200, { ok: true, me: await me(g.sess) });
    }
    if (req.method === 'POST' && url.pathname === '/api/stats') { // own daily snapshots + record today's (read-only toward WarEra)
      const g = await gate(req, res); if (!g) return;
      let warning = null, list;
      try { const full = await trpc('user.getUserById', { userId: g.sess.userId }, g.sess.token, [], 'Profile'); list = (await store.recordSnapshot(g.sess.userId, full)).list; }
      catch (e) { if (e && e.kind === 'invalid_token') return fail(e); warning = 'Could not refresh today\'s snapshot: ' + (e && e.message ? e.message : 'unknown error'); list = await store.getSnapshots(g.sess.userId); }
      return send(res, 200, { ok: true, today: new Date().toISOString().slice(0, 10), snapshots: list, warning });
    }
    if (req.method === 'POST' && url.pathname === '/api/optimizer/load') { // read-only: public game data of one player, for the Combat Optimizer
      const g = await gate(req, res); if (!g) return;
      const last = optLoadAt.get(g.sess.userId) || 0; if (Date.now() - last < 3000) return send(res, 429, { ok: false, kind: 'rate_limited', message: 'Wait a few seconds before loading again.' });
      optLoadAt.set(g.sess.userId, Date.now()); if (optLoadAt.size > 2000) optLoadAt.clear();
      const b = await readBody(req); const uname = String(b.username || '').trim() || g.sess.username;
      try {
        const full = await resolveUser(uname, g.sess.token, []);
        const d = await loadAccount(full, g.sess.token, []);
        return send(res, 200, { ok: true, data: { user: d.user, equipment: d.equipment, prices: d.prices, candidates: d.candidates, bonuses: d.bonuses, mu: d.mu, metaFor: d.metaFor, warnings: d.warnings, diag: (d.diagnostics || []).map((x) => ({ name: x.name, ok: !!x.ok, status: x.status === undefined ? null : x.status, error: x.error ? String(x.error).slice(0, 200) : null, note: x.note ? String(x.note).slice(0, /^Shape/.test(x.name) ? 600 : 160) : null })) } });
      } catch (e) { return fail(e); }
    }
    if (req.method === 'POST' && url.pathname === '/api/mu') {
      const g = await gate(req, res); if (!g) return;
      const b = await readBody(req);
      if (!/^[a-f0-9]{24}$/i.test(String(b.muId || ''))) return send(res, 400, { ok: false, kind: 'bad_input', message: 'Invalid unit id.' });
      try { return send(res, 200, { ok: true, data: await loadMu(b.muId, g.sess.token) }); } catch (e) { return fail(e); }
    }

    // ---- Admin panel (founder: members + countries, admin: country unban only) ----
    if (url.pathname.startsWith('/api/admin/')) {
      const g = await gate(req, res, ['founder', 'admin']); if (!g) return;
      const founder = g.role === 'founder';
      try {
        if (req.method === 'GET' && url.pathname === '/api/admin/state') {
          const list = await getCountries(g.sess.token);
          const countries = await Promise.all(list.map(async (c) => ({ id: c._id, name: c.name, code: c.code, allowed: await store.countryAllowed(c.name), protected: await store.isProtected(c.name) })));
          countries.sort((a, b) => a.name.localeCompare(b.name));
          return send(res, 200, { ok: true, role: g.role, countries, members: founder ? await store.listUsers() : null });
        }
        if (req.method === 'POST' && url.pathname === '/api/admin/country') {
          const b = await readBody(req); const list = await getCountries(g.sess.token);
          const c = list.find((x) => x._id === b.countryId); if (!c) return send(res, 404, { ok: false, kind: 'not_found', message: 'Country not found.' });
          if (b.action === 'unban') { if ((await store.isProtected(c.name)) && !founder) return send(res, 403, { ok: false, kind: 'forbidden', message: 'Only the founder can change this country.' }); await store.setCountry(c.name, true); }
          else if (b.action === 'ban') { if (!founder) return send(res, 403, { ok: false, kind: 'forbidden', message: 'Only the founder can ban a country.' }); await store.setCountry(c.name, false); }
          else if (b.action === 'unlock' || b.action === 'lock') { if (!founder) return send(res, 403, { ok: false, kind: 'forbidden', message: 'Only the founder can lock or unlock a country.' }); await store.setProtected(c.name, b.action === 'lock'); }
          else return send(res, 400, { ok: false, kind: 'bad_input', message: 'Unknown action.' });
          return send(res, 200, { ok: true, country: { id: c._id, name: c.name, allowed: await store.countryAllowed(c.name), protected: await store.isProtected(c.name) } });
        }
        if (req.method === 'POST' && url.pathname === '/api/admin/user') {
          if (!founder) return send(res, 403, { ok: false, kind: 'forbidden', message: 'Only the founder can manage members.' });
          const b = await readBody(req);
          try {
            if (b.action === 'admin') await store.setAdmin(b.userId, true); else if (b.action === 'unadmin') await store.setAdmin(b.userId, false);
            else if (b.action === 'ban') await store.setBan(b.userId, true); else if (b.action === 'unban') await store.setBan(b.userId, false);
            else return send(res, 400, { ok: false, kind: 'bad_input', message: 'Unknown action.' });
          } catch (e) { return send(res, e.code === 'missing' ? 404 : 403, { ok: false, kind: 'forbidden', message: e.message }); }
          return send(res, 200, { ok: true, members: await store.listUsers() });
        }
        if (url.pathname === '/api/admin/webhook') {
          if (!founder) return send(res, 403, { ok: false, kind: 'forbidden', message: 'Only the founder can manage the Discord webhook.' });
          const cur = await getWebhook();
          if (req.method === 'GET') return send(res, 200, { ok: true, configured: !!cur, hint: cur ? maskWebhook(cur) : null });
          if (req.method === 'POST') {
            const b = await readBody(req);
            if (b.action === 'set') {
              const u = String(b.url || '').trim();
              if (!WEBHOOK_RE.test(u)) return send(res, 400, { ok: false, kind: 'bad_input', message: 'That is not a valid Discord webhook link (https://discord.com/api/webhooks/…).' });
              await kv.set(WH_KEY, { enc: encrypt(u), at: Date.now() }); nextDeployCheck = 0;
              return send(res, 200, { ok: true, configured: true, hint: maskWebhook(u) });
            }
            if (b.action === 'clear') { await kv.del(WH_KEY); return send(res, 200, { ok: true, configured: false, hint: null }); }
            if (b.action === 'test') {
              if (!cur) return send(res, 400, { ok: false, kind: 'bad_input', message: 'Save a webhook link first.' });
              try { await postWebhook(cur, { username: 'WarEra Analyzer', allowed_mentions: { parse: [] }, embeds: [{ title: '✅ Webhook connected', description: 'Update notifications will be posted here automatically.', color: 0x3DDC97, timestamp: new Date().toISOString() }] }); }
              catch (e) { return send(res, 502, { ok: false, kind: 'network', message: e.message }); }
              return send(res, 200, { ok: true, configured: true, hint: maskWebhook(cur) });
            }
            return send(res, 400, { ok: false, kind: 'bad_input', message: 'Unknown action.' });
          }
        }
        return send(res, 404, { ok: false, kind: 'not_found', message: 'Unknown admin endpoint.' });
      } catch (e) { return fail(e); }
    }
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/') || req.method !== 'GET') return send(res, 405, { ok: false, kind: 'bad_request', message: 'Method not allowed', detail: `server received ${req.method} ${url.pathname}` });

    let rel = decodeURIComponent(url.pathname); if (rel === '/') rel = '/index.html';
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      res.end(buf);
    });
  } catch (e) {
    console.error('Request error:', e && e.message);
    send(res, 400, { ok: false, kind: 'bad_request', message: 'Bad request.' });
  }
}

const server = http.createServer(handle);

if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`WarEra Analyzer running at http://localhost:${PORT}`));
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}
module.exports = { _normalizeEquipment: normalizeEquipment, _setWebhookPoster: (f) => { postWebhook = f; }, _resetDeployCheck: () => { nextDeployCheck = 0; }, server, handle, loadAccount, resolveUser, trpc, ApiError, classify, store, kv };
