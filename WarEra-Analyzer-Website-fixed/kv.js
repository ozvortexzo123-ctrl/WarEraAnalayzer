'use strict';
/* Tiny key-value layer. On Vercel it talks to Upstash Redis over REST (Vercel Marketplace integration).
   Locally it is an in-memory map persisted to data/kv.json (sessions "s:*" stay in memory only). */
const fs = require('fs');
const path = require('path');

function createKV(opts) {
  opts = opts || {};
  const url = opts.url || process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = opts.token || process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return remoteKV(url.replace(/\/$/, ''), token);
  return localKV(opts.dir || path.join(__dirname, 'data'));
}

function remoteKV(url, token) {
  async function cmd(args) {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(8000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error('Storage error: ' + (j.error || r.status));
    return j.result;
  }
  const parse = (s) => { if (s === null || s === undefined) return null; try { return JSON.parse(s); } catch (_) { return null; } };
  return {
    remote: true,
    get: async (k) => parse(await cmd(['GET', k])),
    set: async (k, v, ttlSec) => { await cmd(ttlSec ? ['SET', k, JSON.stringify(v), 'EX', String(Math.ceil(ttlSec))] : ['SET', k, JSON.stringify(v)]); },
    setnx: async (k, v) => (await cmd(['SET', k, JSON.stringify(v), 'NX'])) === 'OK',
    del: async (k) => { await cmd(['DEL', k]); },
    sadd: async (k, m) => { await cmd(['SADD', k, m]); },
    smembers: async (k) => (await cmd(['SMEMBERS', k])) || [],
    mget: async (keys) => (keys.length ? ((await cmd(['MGET', ...keys])) || []).map(parse) : [])
  };
}

function localKV(dir) {
  const file = path.join(dir, 'kv.json'); const map = new Map(); const sets = new Map();
  try { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); for (const [k, e] of Object.entries(raw.kv || {})) map.set(k, e); for (const [k, a] of Object.entries(raw.sets || {})) sets.set(k, new Set(a)); } catch (_) { /* first run */ }
  const persist = () => {
    fs.mkdirSync(dir, { recursive: true });
    const kvObj = {}; for (const [k, e] of map) if (!k.startsWith('s:')) kvObj[k] = e; const setObj = {}; for (const [k, s] of sets) setObj[k] = [...s];
    const t = file + '.tmp'; fs.writeFileSync(t, JSON.stringify({ kv: kvObj, sets: setObj }), { mode: 0o600 }); fs.renameSync(t, file);
  };
  const live = (k) => { const e = map.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { map.delete(k); return null; } return e; };
  return {
    remote: false,
    get: async (k) => { const e = live(k); return e ? JSON.parse(JSON.stringify(e.v)) : null; },
    set: async (k, v, ttlSec) => { map.set(k, { v: JSON.parse(JSON.stringify(v)), exp: ttlSec ? Date.now() + ttlSec * 1000 : 0 }); if (!k.startsWith('s:')) persist(); },
    setnx: async (k, v) => { if (live(k)) return false; map.set(k, { v, exp: 0 }); persist(); return true; },
    del: async (k) => { map.delete(k); if (!k.startsWith('s:')) persist(); },
    sadd: async (k, m) => { if (!sets.has(k)) sets.set(k, new Set()); sets.get(k).add(m); persist(); },
    smembers: async (k) => [...(sets.get(k) || [])],
    mget: async (keys) => Promise.all(keys.map((k) => (async () => { const e = live(k); return e ? JSON.parse(JSON.stringify(e.v)) : null; })()))
  };
}
module.exports = { createKV };
