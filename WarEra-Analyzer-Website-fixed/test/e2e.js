/* Browser check against a MOCK upstream. Run: node test/e2e.js */
const http = require('node:http'); const path = require('node:path');
const { chromium } = require('playwright');
const GOOD = 'SECRET-TOKEN-9f3a7c';
const eq = (code, skills) => ({ _id: code + 'id', type: 'equipment', code, skills, state: 76, maxState: 100 });
const AVG = { knife: { attack: 40, criticalChance: 5 }, gun: { attack: 60, criticalChance: 10 }, sniper: { attack: 120, criticalChance: 15 }, helmet2: { criticalDamages: 29 }, helmet3: { criticalDamages: 45 }, helmet4: { criticalDamages: 76 },
  gloves2: { precision: 10 }, gloves3: { precision: 18 }, chest2: { armor: 10 }, chest3: { armor: 20 }, pants2: { armor: 10 }, boots2: { dodge: 10 }, boots3: { dodge: 18 } };
const PRICES = { knife: 10, gun: 60, sniper: 900, helmet2: 5, helmet3: 30, helmet4: 700, gloves2: 5, gloves3: 25, chest2: 3, chest3: 20, pants2: 3, boots2: 3, boots3: 18, bread: 1.5 };
const IDS = { '1ozvortexzo1': 'u1', tester: 'ut', frenchguy: 'uf' }; const companyOf = {};
const LITE = { u1: { _id: 'u1', username: '1ozVORTEXzo1', country: 'c1' }, ut: { _id: 'ut', username: 'Tester', country: 'c1' }, uf: { _id: 'uf', username: 'FrenchGuy', country: 'c2' } };
const up = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x'); const proc = u.pathname.replace('/trpc/', ''); const input = u.searchParams.get('input') ? JSON.parse(u.searchParams.get('input')) : {};
  const ok = (d) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ result: { data: d } })); };
  const no = (s, m) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: m } })); };
  if (req.headers['x-api-key'] !== GOOD) return no(401, 'bad');
  switch (proc) {
    case 'search.searchUsers': return ok(IDS[input.searchText.toLowerCase()] ? [IDS[input.searchText.toLowerCase()]] : []);
    case 'user.getUserLite': return LITE[input.userId] ? ok(LITE[input.userId]) : no(404, 'nf');
    case 'company.getCompanies': return ok({ items: companyOf[input.userId] ? ['co_' + input.userId] : [] });
    case 'company.getById': return ok({ _id: input.companyId, user: input.companyId.slice(3), name: companyOf[input.companyId.slice(3)] });
    case 'country.getAllCountries': return ok([{ _id: 'c1', name: 'Egypt', code: 'eg' }, { _id: 'c2', name: 'France', code: 'fr' }, { _id: 'c3', name: 'Benin', code: 'bj' }, { _id: 'c4', name: 'South Sudan', code: 'ss' }, { _id: 'c5', name: 'Germany', code: 'de' }]);
    case 'user.getUserById': if (input.userId === 'uf') return ok({ _id: 'uf', username: 'FrenchGuy', country: 'c2', skills: {}, rankings: {} });
      if (!['u1', 'ut'].includes(input.userId)) { const H = 3600e3; const M = { u2: { b: Date.now() + 5 * H, seen: 1 }, u3: { b: null, seen: 10 }, u4: { b: Date.now() + 1 * H, seen: 0.2 }, u5: { b: null, seen: 0.5 } }[input.userId]; return ok({ _id: input.userId, username: 'Player_' + input.userId, rankings: { weeklyUserDamages: { value: { u2: 5e6, u3: 9e6, u4: 7e6, u5: 1e3 }[input.userId], rank: 1, tier: 'gold' } }, buffs: M.b ? { pill: { endAt: new Date(M.b).toISOString() } } : {}, dates: { lastConnectionAt: new Date(Date.now() - M.seen * 864e5).toISOString() } }); }
      return ok({ _id: input.userId, username: '<img src=x onerror=alert(1)>Tester', country: 'c1', leveling: { level: 42, spentSkillPoints: 168, totalSkillPoints: 168 }, militaryRank: 12, stats: { damagesCount: 280308573 }, rankings: { weeklyUserDamages: { value: 18150000, rank: 2028, tier: 'gold' }, userDamages: { value: 103880000, rank: 3321, tier: 'platinum' }, userWealth: { value: 13370, rank: 9439, tier: 'silver' } }, skills: { attack: { level: 30, value: 300 }, criticalChance: 8, criticalDamages: 20, precision: 40 } });
    case 'inventory.fetchCurrentEquipment': return ok({ weapon: eq('gun', { attack: 60, criticalChance: 10 }), helmet: eq('helmet2', { criticalDamages: 29 }), chest: eq('chest2', { armor: 10 }), pants: eq('pants2', { armor: 10 }), gloves: eq('gloves2', { precision: 10 }), boots: eq('boots2', { dodge: 10 }), ammo: 'lightAmmo' });
    case 'gameConfig.getGameConfig': return ok({ items: { helmet3: { code: 'helmet3', rarity: 'rare' }, helmet4: { code: 'helmet4', rarity: 'legendary' }, sniper: { code: 'sniper', rarity: 'epic' }, gun: { code: 'gun', rarity: 'uncommon' } } });
    case 'itemTrading.getPrices': return ok(PRICES);
    case 'country.getStrategicResourceBonuses': return ok({ bonuses: { skills: { precision: 5, health: 10, production: 3 } } });
    case 'mu.getManyPaginated': return ok({ items: [{ _id: 'b'.repeat(24) }] });
    case 'mu.getById': return ok({ _id: 'b'.repeat(24), name: 'Test Legion', leveling: { level: 3, monthlyDamages: 5000000 }, rankings: { muWealth: { value: 1, rank: 959, tier: 'silver' } } });
    case 'muMember.getByMu': return ok([{ user: 'ut', damages: 1200000 }, { user: 'u2', damages: 3000000 }, { user: 'u3', damages: 2000000 }, { user: 'u4', damages: 500000 }, { user: 'u5', damages: 100 }]);
    case 'country.getCountryById': return ok({ _id: 'c1', name: 'Egypt' });
    case 'gameStat.getEquipmentAvgByCode': return AVG[input.itemCode] ? ok({ skills: AVG[input.itemCode] }) : no(404, 'nf');
    default: return no(404, 'x');
  }
});
(async () => {
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  process.env.WARERA_API_BASE = `http://127.0.0.1:${up.address().port}/trpc`; process.env.PORT = '0'; process.env.WARERA_SKIP_IMAGE_PROBE = '1'; process.env.DATA_DIR = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'warera-e2e-'));
  const { server } = require('../server.js'); await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const out = process.env.SHOTS || '/tmp';
  const b = await chromium.launch(); const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 1 }); const p = await ctx.newPage();
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/status of 40[0-9]/.test(m.text())) errs.push('console.' + m.type() + ': ' + m.text()); }); // deliberate 4xx responses are logged by Chrome; they are expected here
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); p.on('dialog', (d) => { errs.push('DIALOG (XSS!) ' + d.message()); d.dismiss(); });
  p.on('requestfailed', (r) => errs.push('requestfailed: ' + r.url()));
  const fail = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const newPage = async (ctxx) => { const pg = await ctxx.newPage(); pg.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); pg.on('dialog', (d) => { errs.push('DIALOG ' + d.message()); d.dismiss(); }); pg.on('console', (m) => { if (['warning'].includes(m.type()) || (m.type() === 'error' && !/status of (40[0-9])/.test(m.text()))) errs.push('console.' + m.type() + ': ' + m.text()); }); return pg; };
  /* returns 'app' | 'login' | 'verify-error' after going through login + verification */
  async function enter(pg, name, id, opts) {
    opts = opts || {}; await pg.goto(base); await pg.fill('#username', name); await pg.fill('#token', GOOD); await pg.click('#loginBtn'); await pg.waitForSelector('#verify:not([hidden])');
    const code = await pg.getAttribute('#vCode', 'data-code'); if (opts.rename !== false) companyOf[id] = code; await pg.click('#verifyBtn');
    await pg.waitForFunction(() => !document.querySelector('#app').hidden || !document.querySelector('#login').hidden || !document.querySelector('#verifyError').hidden, null, { timeout: 15000 });
    return (await pg.locator('#app:not([hidden])').count()) ? 'app' : (await pg.locator('#login:not([hidden])').count()) ? 'login' : 'verify-error';
  }
  const check = (c, m) => { if (!c) fail.push(m); console.log(c ? 'PASS' : 'FAIL', m); };

  await p.goto(base); await p.screenshot({ path: out + '/01-login.png' });
  await p.fill('#username', 'nobody'); await p.fill('#token', GOOD); await p.click('#loginBtn'); await p.waitForSelector('#loginError:not([hidden])');
  check((await p.textContent('#loginError')).includes('Username not found'), 'not-found message shown');
  await p.fill('#username', 'Tester'); await p.fill('#token', 'bad'); await p.click('#loginBtn'); await p.waitForFunction(() => /Invalid API token/.test(document.querySelector('#loginError').textContent));
  check(true, 'invalid-token message shown (distinct from not found)'); errs.length = 0; // the two deliberate 404/401 above are expected network logs
  // verification: wrong first, then right
  await p.fill('#token', GOOD); await p.click('#loginBtn'); await p.waitForSelector('#verify:not([hidden])'); await p.screenshot({ path: out + '/10-verify.png' });
  const code1 = await p.getAttribute('#vCode', 'data-code'); check(/^[A-HJ-NP-Z2-9]{6}$/.test(code1), 'verification code is 6 random characters: ' + code1);
  await p.click('#verifyBtn'); await p.waitForSelector('#verifyError:not([hidden])'); check(/no companies/.test(await p.textContent('#verifyError')), 'verify rejects when no company was renamed');
  await wait(2700); companyOf.ut = 'WRONG9'; await p.click('#verifyBtn'); await p.waitForFunction(() => /None of your companies/.test(document.querySelector('#verifyError').textContent)); check(true, 'verify rejects a wrong company name');
  await wait(2700); await p.click('#newCode'); await p.waitForFunction((c) => document.querySelector('#vCode').dataset.code !== c, code1); const code2 = await p.getAttribute('#vCode', 'data-code'); check(code2 !== code1, 'new code generated');
  companyOf.ut = code2; await p.click('#verifyBtn'); await p.waitForSelector('#app:not([hidden])'); check((await p.locator('#splash:not([hidden])').count()) === 0, 'normal member sees no founder splash'); check((await p.locator('#roleBadge:not([hidden])').count()) === 0 && (await p.locator('#adminBtn:not([hidden])').count()) === 0, 'normal member has no role badge / admin panel button');
  await p.waitForTimeout(1200);
  check((await p.inputValue('#token')) === '', 'token field cleared after login');
  check(!(await p.content()).includes(GOOD), 'token not present anywhere in DOM');
  const ls = await p.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.cookie); check(!ls.includes(GOOD), 'token not in browser storage/cookies');
  check((await p.locator('.slot').count()) >= 12, 'twelve gear cards rendered (6 current + 6 recommended)');
  check((await p.locator('#sec-overview .hero h3').textContent()).includes('<img'), 'username with HTML rendered as text (XSS-safe)');
  check(/18\.15M/.test(await p.textContent('#sec-rank')) && /103\.88M/.test(await p.textContent('#sec-rank')), 'weekly + total damage shown');
  check(/Wealth/.test(await p.textContent('#sec-rank')), 'ranking tiles shown');
  check(/Test Legion/.test(await p.textContent('#sec-mu')) && /17\.9%/.test(await p.textContent('#sec-mu')), 'MU name and your share of unit damage shown');
  check(/Precision/.test(await p.textContent('#sec-country')) && /does not change damage/.test(await p.textContent('#sec-country')), 'country bonus classified');
  check((await p.locator('#sec-gear .slot svg.gicon').count()) >= 12, 'every gear card has an image or generic icon');
  check(!/\bID\b/.test(await p.textContent('#sec-overview')) && !(await p.textContent('#sec-overview')).includes('u1'), 'account ID hidden');
  check((await p.locator('#sec-diag').count()) === 0 && (await p.locator('#nav a[href="#sec-diag"]').count()) === 0, 'API diagnostics hidden');
  // unit page
  await p.locator('#sec-mu .linkish').scrollIntoViewIfNeeded(); await p.waitForTimeout(300); await p.locator('#sec-mu .linkish').click(); await p.waitForTimeout(1500); await p.waitForSelector('#unitModal .podium', { timeout: 5000 }); await p.waitForTimeout(900);
  const um = await p.textContent('#unitModal');
  check(/On a pill \(2\)/.test(um) && /Not on a pill \(3\)/.test(um), 'pill counts: 2 on, 3 off');
  check(/Player_u2/.test(um) && /Player_u3/.test(um), 'members shown by name');
  check(/ends in/.test(um) && /can take now/.test(um), 'time left for pill takers and non-takers');
  const names = await p.locator('#unitModal .pod .pn').allTextContents(); check(names[0] === 'Player_u3' && names[2] === 'Player_u4' && names[1].includes('Tester'), 'podium by WEEKLY damage (2nd,1st,3rd): ' + names.join(' | '));
  check(/Not active for a while \(1\)/.test(um) && /Player_u3/.test(await p.locator('#unitModal .ina').textContent()), 'inactive member listed');
  check(/Unit wealth/i.test(um) || /Wealth/.test(um), 'unit ranking shown');
  await p.screenshot({ path: out + '/09-unit.png' });
  const t0 = await p.locator('#unitModal [data-end]').first().textContent(); await p.waitForTimeout(2100); const t1 = await p.locator('#unitModal [data-end]').first().textContent(); check(t0 !== t1, 'countdown ticks live');
  await p.keyboard.press('Escape'); await p.waitForTimeout(500); check((await p.locator('#unitModal').count()) === 0, 'Escape closes unit page');
  for (const id of ['sec-overview', 'sec-rank', 'sec-mu', 'sec-country', 'sec-combat', 'sec-gear', 'sec-compare', 'sec-catalog', 'sec-assume']) check(await p.locator('#' + id).count() === 1, 'section ' + id);
  await p.locator('#sec-rank').scrollIntoViewIfNeeded(); await p.waitForTimeout(1500); await p.screenshot({ path: out + '/02-dashboard.png' });
  await p.locator('#sec-gear').scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
  await p.waitForTimeout(1200); const card = p.locator('#sec-gear .slot').first(); await card.hover(); await p.waitForTimeout(400);
  check(await p.locator('#tip.show').count() === 1, 'hover tooltip appears'); const tt = await p.textContent('#tip');
  check(/Attack/.test(tt) && /Critical Chance/.test(tt) && /Market price/.test(tt), 'tooltip shows Attack, Crit Chance, price');
  const box = await p.locator('#tip').boundingBox(); check(box.x >= 0 && box.y >= 0 && box.x + box.width <= 1360 && box.y + box.height <= 900, 'tooltip inside viewport');
  await p.screenshot({ path: out + '/03-hover.png' });
  await p.mouse.move(5, 5); await p.waitForTimeout(300); check(await p.locator('#tip.show').count() === 0, 'tooltip hides');
  await p.locator('#sec-gear .slot').nth(1).focus(); await p.waitForTimeout(300); check(await p.locator('#tip.show').count() === 1, 'keyboard focus shows tooltip');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.locator('#sec-compare').scrollIntoViewIfNeeded(); await p.waitForTimeout(600); await p.screenshot({ path: out + '/04-compare.png' });
  await p.locator('#sec-catalog').scrollIntoViewIfNeeded(); await p.click('.tab[data-s="helmet"]'); await p.waitForTimeout(500);
  const cat = p.locator('#sec-catalog .slot').first(); await cat.hover(); await p.waitForTimeout(400);
  check(/vs\. equipped/.test(await p.textContent('#tip')), 'catalog hover compares with equipped item'); await p.screenshot({ path: out + '/05-catalog.png' });
  await p.mouse.move(5, 5);
  await p.locator('#as-precisionBaseHit').fill('10'); await p.locator('#as-precisionBaseHit').dispatchEvent('change'); await p.waitForTimeout(500);
  check(await p.locator('#toast.show').count() === 1, 'assumption edit recalculates');
  // mobile
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const mp = await m.newPage();
  mp.on('pageerror', (e) => errs.push('mobile pageerror: ' + e.message));
  check((await enter(mp, 'Tester', 'ut')) === 'app', 'mobile login + verify'); await mp.waitForTimeout(800);
  check(await mp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no horizontal scroll on mobile');
  await mp.locator('#sec-gear .slot').first().scrollIntoViewIfNeeded(); await mp.waitForTimeout(1200); await mp.locator('#sec-gear .slot').first().tap(); await mp.waitForTimeout(400);
  check(await mp.locator('#tip.show.pin').count() === 1, 'tap opens details panel on touch'); await mp.screenshot({ path: out + '/07-mobile.png' });

  // ================= founder / admin / ban / country flows =================
  const fctx = await b.newContext({ viewport: { width: 1360, height: 900 } }); const fp = await newPage(fctx);
  const fres = await enter(fp, '1ozVORTEXzo1', 'u1');
  check(fres === 'app', 'founder 1ozVORTEXzo1 verified and entered');
  await fp.waitForSelector('#splash.in'); check(/FOUNDER/.test(await fp.textContent('#splash')), 'founder splash screen shown'); await fp.waitForTimeout(1600); await fp.screenshot({ path: out + '/11-founder-splash.png' });
  await fp.click('#splash'); await fp.waitForSelector('#splash', { state: 'hidden' });
  check(/Founder/.test(await fp.textContent('#roleBadge')), 'Founder badge in header'); await fp.waitForTimeout(1200); await fp.screenshot({ path: out + '/14-founder-dash.png' });
  await fp.click('#adminBtn'); await fp.waitForSelector('#mList .arow'); await fp.waitForTimeout(500);
  check((await fp.locator('#mList .arow', { hasText: 'Tester' }).count()) === 1, 'registered member Tester listed in Admin Panel');
  const frow = fp.locator('#mList .arow', { hasText: '1ozVORTEXzo1' }); check(/Founder/.test(await frow.textContent()) && (await frow.locator('button').count()) === 0, 'founder row has no Admin/Ban buttons');
  const trow = fp.locator('#mList .arow', { hasText: 'Tester' }); check((await trow.locator('button', { hasText: 'Admin' }).count()) === 1 && (await trow.locator('button', { hasText: /^Ban$/ }).count()) === 1 && (await trow.locator('button', { hasText: 'UnBan' }).count()) === 0, 'member row: Admin + Ban visible, UnBan hidden');
  await fp.screenshot({ path: out + '/12-admin-panel.png' });
  // country gate
  const frctx = await b.newContext(); const frp = await newPage(frctx);
  check((await enter(frp, 'FrenchGuy', 'uf')) === 'login' && /Country not enabled/.test(await frp.textContent('#loginError')) && /France/.test(await frp.textContent('#loginError')), 'player from a banned country (France) is blocked');
  await fp.fill('#cList ~ * input, .search input >> nth=0', 'fra').catch(() => {}); await fp.locator('input[aria-label="Search country"]').fill('fra'); await fp.waitForSelector('#cList .arow');
  const crow = fp.locator('#cList .arow', { hasText: 'France' }); check((await crow.locator('button', { hasText: 'UnBan' }).count()) === 1, 'country search shows France with an UnBan button');
  await fp.locator('input[aria-label="Search country"]').fill('egy'); check((await fp.locator('#cList .arow', { hasText: 'Egypt' }).textContent()).includes('base country'), 'Egypt is a protected base country');
  await fp.locator('input[aria-label="Search country"]').fill('fra'); await crow.locator('button', { hasText: 'UnBan' }).click(); await crow.locator('button', { hasText: 'Sure?' }).click(); await fp.waitForSelector('#toast.show'); await fp.waitForTimeout(400);
  check((await fp.locator('#cEnabled').textContent()).includes('France'), 'France now enabled after UnBan');
  check((await enter(frp, 'FrenchGuy', 'uf')) === 'app', 'French player can enter after UnBan');
  await fp.locator('input[aria-label="Search members"]').fill('French'); await fp.waitForTimeout(300);
  // make FrenchGuy an Admin (reload members list first)
  await fp.click('#adminBtn'); await fp.click('#adminBtn'); await fp.waitForSelector('#mList .arow'); await fp.locator('input[aria-label="Search members"]').fill('French');
  const frr = fp.locator('#mList .arow', { hasText: 'FrenchGuy' }); await frr.locator('button', { hasText: /^Admin$/ }).click(); await frr.locator('button', { hasText: 'Sure?' }).click(); await fp.waitForSelector('#toast.show'); await fp.waitForTimeout(400);
  check(/Admin/.test(await fp.locator('#mList .arow', { hasText: 'FrenchGuy' }).textContent()) && (await fp.locator('#mList .arow', { hasText: 'FrenchGuy' }).locator('button', { hasText: 'Remove Admin' }).count()) === 1, 'founder made FrenchGuy an Admin');
  const actx = await b.newContext({ viewport: { width: 1360, height: 900 } }); const ap = await newPage(actx);
  check((await enter(ap, 'FrenchGuy', 'uf')) === 'app', 'admin logs in'); check(/Admin/.test(await ap.textContent('#roleBadge')) && (await ap.locator('#splash:not([hidden])').count()) === 0, 'admin badge, no founder splash');
  await ap.click('#adminBtn'); await ap.waitForSelector('#cList'); check((await ap.locator('#mList').count()) === 0, 'admin panel shows ONLY countries (no members section)');
  await ap.locator('input[aria-label="Search country"]').fill('germ'); const grow = ap.locator('#cList .arow', { hasText: 'Germany' }); check((await grow.locator('button', { hasText: 'UnBan' }).count()) === 1, 'admin can UnBan Germany'); await ap.screenshot({ path: out + '/13-admin-view.png' }); await ap.click('#adminBtn'); await ap.waitForTimeout(1200); await ap.screenshot({ path: out + '/15-admin-dash.png' }); await ap.click('#adminBtn'); await ap.waitForSelector('#cList');
  await ap.locator('input[aria-label="Search country"]').fill('egy'); check((await ap.locator('#cList .arow', { hasText: 'Egypt' }).locator('button').count()) === 0, 'admin cannot ban/change protected Egypt');
  const forb = await ap.evaluate(async () => (await fetch('/api/admin/user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: 'ut', action: 'ban' }) })).status); check(forb === 403, 'admin cannot ban members via the API');
  // ban Tester (still logged in in page p)
  await fp.locator('input[aria-label="Search members"]').fill(''); await fp.waitForTimeout(300);
  await trow.locator('button', { hasText: /^Ban$/ }).click(); await trow.locator('button', { hasText: 'Sure?' }).click(); await fp.waitForSelector('#toast.show'); await fp.waitForTimeout(500);
  const trow2 = fp.locator('#mList .arow', { hasText: 'Tester' }); check((await trow2.locator('button', { hasText: 'UnBan' }).count()) === 1 && /BANNED/.test(await trow2.textContent()), 'banned member now shows UnBan + BANNED tag');
  await p.locator('#sec-mu .linkish').scrollIntoViewIfNeeded(); await p.locator('#sec-mu .linkish').click(); await p.waitForSelector('#login:not([hidden])'); check(/banned/i.test(await p.textContent('#loginError')), 'banned user is kicked out of an active session');
  const bctx = await b.newContext(); const bp = await newPage(bctx); check((await enter(bp, 'Tester', 'ut')) === 'login' && /banned/i.test(await bp.textContent('#loginError')), 'banned user cannot verify/log in again');
  await trow2.locator('button', { hasText: 'UnBan' }).click(); await trow2.locator('button', { hasText: 'Sure?' }).click(); await fp.waitForSelector('#toast.show'); await fp.waitForTimeout(500);
  const cctx = await b.newContext(); const cp = await newPage(cctx); check((await enter(cp, 'Tester', 'ut')) === 'app', 'UnBanned member can enter again');

  // ===== keep me signed in =====
  const rctx = await b.newContext({ viewport: { width: 1200, height: 800 } }); const rp = await newPage(rctx);
  check((await enter(rp, 'Tester', 'ut')) === 'app', 'login with "keep me signed in" (default on)');
  await rp.reload(); await rp.waitForSelector('#app:not([hidden])', { timeout: 15000 }); check((await rp.locator('#login:not([hidden])').count()) === 0, 'reload: signed in automatically, no username/token asked');
  check(/Tester/.test(await rp.textContent('#sec-overview')), 'auto sign-in shows the account data');
  const st = await rp.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.cookie + document.documentElement.outerHTML); check(!st.includes(GOOD), 'token still absent from page, storage and readable cookies');
  await rp.click('#logout'); await rp.waitForSelector('#login:not([hidden])'); await rp.reload(); await rp.waitForSelector('#login:not([hidden])', { timeout: 15000 }); check((await rp.locator('#app:not([hidden])').count()) === 0, 'after Log out the device is forgotten');
  const octx = await b.newContext(); const op = await newPage(octx); await op.goto(base); await op.fill('#username', 'Tester'); await op.fill('#token', GOOD); await op.click('#loginBtn'); await op.waitForSelector('#verify:not([hidden])');
  companyOf.ut = await op.getAttribute('#vCode', 'data-code'); await op.click('#verifyBtn'); await op.waitForSelector('#app:not([hidden])'); await op.reload(); await op.waitForSelector('#app:not([hidden])', { timeout: 15000 }); check(true, 'stays signed in after reload without re-entering anything');
  check(!errs.some((e) => /DIALOG/.test(e)), 'no unexpected dialogs');
  check(errs.length === 0, 'no console errors/warnings/page errors/failed requests' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close(); server.close(); up.close();
  console.log(fail.length ? `\n${fail.length} FAILED` : '\nALL E2E CHECKS PASSED'); process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
