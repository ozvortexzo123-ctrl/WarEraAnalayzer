/* Player statistics dashboard (Wealth / Bounty / Damage / Build focus).
   Data = the player's own daily snapshots kept by the server (the WarEra API has no history endpoint).
   Nothing here is invented: days without a snapshot are simply not drawn. Pure SVG, no libraries. */
(function (root, factory) {
  const calc = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = calc; else root.StatsCalc = calc;
  if (typeof document !== 'undefined') root.Stats = calc.ui(root);
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /* ------------------------------ calculations (pure, unit-tested) ------------------------------ */
  const DAY = 86400000;
  const ts = (d) => Date.parse(d + 'T00:00:00Z');
  const daysBetween = (a, b) => Math.round((ts(b) - ts(a)) / DAY);
  const addDays = (d, n) => new Date(ts(d) + n * DAY).toISOString().slice(0, 10);
  const num = (x) => typeof x === 'number' && isFinite(x);

  /* value gained between consecutive snapshots of a cumulative counter (damage, bounty). gap = days the delta spans. */
  function deltas(snaps, key) {
    const out = []; let prev = null;
    for (const s of snaps || []) {
      if (!num(s[key])) continue;
      if (prev) out.push({ d: s.d, v: Math.max(0, s[key] - prev[key]), gap: Math.max(1, daysBetween(prev.d, s.d)) });
      prev = s;
    }
    return out;
  }
  const series = (snaps, key) => (snaps || []).filter((s) => num(s[key])).map((s) => ({ d: s.d, v: s[key] }));
  const lastDays = (items, n, today) => { const from = addDays(today, -(n - 1)); return items.filter((x) => x.d >= from && x.d <= today); };
  const mondayOf = (d) => { const w = new Date(ts(d)).getUTCDay(); return addDays(d, -((w + 6) % 7)); };
  function weekly(items, nWeeks, today) {
    const map = new Map();
    for (const it of items) { const k = mondayOf(it.d); const e = map.get(k) || { d: k, v: 0, gap: 0 }; e.v += it.v; e.gap += it.gap; map.set(k, e); }
    const from = addDays(mondayOf(today), -7 * (nWeeks - 1));
    return [...map.values()].filter((e) => e.d >= from).sort((a, b) => (a.d < b.d ? -1 : 1));
  }
  const sum = (a) => a.reduce((t, x) => t + x.v, 0);
  const average = (a) => (a.length ? sum(a) / a.length : null);
  const pctChange = (a) => (a.length >= 2 && a[0].v !== 0 ? ((a[a.length - 1].v - a[0].v) / Math.abs(a[0].v)) * 100 : null);

  /* ECO vs DAMAGE is inferred, never guessed: only consecutive-day snapshots (gap = 1) are classified.
     A day counts as DAMAGE when damage was dealt that day, otherwise ECO. */
  function buildFocus(snaps) {
    const dd = deltas(snaps, 'dmg').filter((x) => x.gap === 1);
    const damage = dd.filter((x) => x.v > 0).length, eco = dd.length - damage;
    const last = dd[dd.length - 1] || null;
    return { days: dd.length, damage, eco, now: last ? (last.v > 0 ? 'DAMAGE' : 'ECO') : null, since: snaps && snaps.length ? snaps[0].d : null };
  }

  const compact = (n) => { if (!num(n)) return '—'; const a = Math.abs(n);
    const t = (x, s) => x.toFixed(2).replace(/\.?0+$/, '') + s;
    if (a >= 1e9) return t(n / 1e9, 'B'); if (a >= 1e6) return t(n / 1e6, 'M'); if (a >= 1e3) return t(n / 1e3, 'K');
    return Number(n.toFixed(2)).toLocaleString('en-US'); };
  const exact = (n) => (num(n) ? Number(n.toFixed(2)).toLocaleString('en-US') : '—');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dlabel = (d) => MON[parseInt(d.slice(5, 7), 10) - 1] + ' ' + parseInt(d.slice(8, 10), 10);

  /* ------------------------------ UI ------------------------------ */
  function ui(win) {
    const doc = win.document, NS = 'http://www.w3.org/2000/svg';
    const COL = { wealth: '#A58BFF', bounty: '#FFC400', bar: '#701D36', barHi: '#B52C55', avg: '#FFC400', eco: '#F5A000', dmg: '#B52C55', grid: '#303030', mut: '#929292' };
    const reduce = () => win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function h(tag, attrs) {
      const e = doc.createElement(tag);
      for (const k in (attrs || {})) { const v = attrs[k]; if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v); }
      for (let i = 2; i < arguments.length; i++) for (const c of [].concat(arguments[i])) if (c !== null && c !== undefined && c !== false) e.append(c.nodeType ? c : doc.createTextNode(String(c)));
      return e;
    }
    function s(tag, attrs, parent) {
      const e = doc.createElementNS(NS, tag); for (const k in (attrs || {})) e.setAttribute(k, attrs[k]); if (parent) parent.append(e); return e;
    }

    /* tooltip that lives inside the chart wrapper */
    function tipper(wrap) {
      const tip = h('div', { class: 'sd-tip', role: 'tooltip' }); wrap.append(tip);
      return {
        show(x, y, title, value) {
          tip.replaceChildren(h('div', { class: 'tt', text: title }), h('div', { class: 'tv', text: value })); tip.classList.add('on');
          const w = wrap.clientWidth, tw = tip.offsetWidth; tip.style.left = Math.max(4, Math.min(w - tw - 4, x - tw / 2)) + 'px'; tip.style.top = Math.max(0, y - tip.offsetHeight - 12) + 'px';
        },
        hide() { tip.classList.remove('on'); }
      };
    }

    let W = 640; const H = 230, PL = 50, PR = 14, PT = 14, PB = 28;
    const narrow = () => (win.innerWidth || 1000) < 640; const setW = () => { W = narrow() ? 360 : 640; };
    function frame(svg, yMin, yMax, yFmt, ticks) {
      const ih = H - PT - PB; const y = (v) => PT + ih - ((v - yMin) / (yMax - yMin)) * ih;
      for (let i = 0; i <= ticks; i++) { const v = yMin + ((yMax - yMin) * i) / ticks, yy = y(v);
        s('line', { x1: PL, x2: W - PR, y1: yy, y2: yy, stroke: COL.grid, 'stroke-width': 1, 'stroke-dasharray': i === 0 ? '' : '2 4', opacity: i === 0 ? 0.9 : 0.7 }, svg);
        const t = s('text', { x: PL - 8, y: yy + 4, 'text-anchor': 'end', fill: COL.mut, 'font-size': 11 }, svg); t.textContent = yFmt(v); }
      return y;
    }
    function xLabels(svg, items, x, anchorFn) {
      const n = items.length, maxLabels = Math.max(2, Math.floor((W - PL - PR) / 62)), step = Math.max(1, Math.ceil(n / maxLabels));
      items.forEach((it, i) => { if (i % step && i !== n - 1) return; if (i !== n - 1 && n - 1 - i < step * 0.6) return;
        const t = s('text', { x: x(i), y: H - 8, 'text-anchor': anchorFn ? anchorFn(i) : 'middle', fill: COL.mut, 'font-size': 11 }, svg); t.textContent = dlabel(it.d); });
    }

    /* smooth line (horizontal-tangent bezier: no overshoot, so the curve never invents a peak) */
    function lineChart(host, pts, color, yFmt, tipFmt) {
      setW(); host.replaceChildren(); const wrap = h('div', { class: 'sd-chart' }); host.append(wrap);
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sd-svg', role: 'img', preserveAspectRatio: 'none', style: `aspect-ratio:${W}/${H}` }); wrap.append(svg);
      const tp = tipper(wrap);
      let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
      if (lo === hi) { const pad = Math.abs(lo) * 0.05 || 1; lo -= pad; hi += pad; } else { const pad = (hi - lo) * 0.12; lo -= pad; hi += pad; if (pts.every((p) => p.v >= 0) && lo < 0) lo = 0; }
      const y = frame(svg, lo, hi, yFmt, 4), n = pts.length, x = (i) => PL + (n === 1 ? (W - PL - PR) / 2 : ((W - PL - PR) * i) / (n - 1));
      xLabels(svg, pts, x, (i) => (i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'));
      let d = `M${x(0)},${y(pts[0].v)}`; for (let i = 1; i < n; i++) { const mx = (x(i - 1) + x(i)) / 2; d += ` C${mx},${y(pts[i - 1].v)} ${mx},${y(pts[i].v)} ${x(i)},${y(pts[i].v)}`; }
      const gid = 'g' + Math.random().toString(36).slice(2, 8);
      const defs = s('defs', {}, svg), lg = s('linearGradient', { id: gid, x1: 0, x2: 0, y1: 0, y2: 1 }, defs);
      s('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.28 }, lg); s('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }, lg);
      if (n > 1) s('path', { d: d + ` L${x(n - 1)},${H - PB} L${x(0)},${H - PB} Z`, fill: `url(#${gid})`, class: 'sd-area' }, svg);
      const path = s('path', { d, fill: 'none', stroke: color, 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'sd-line' }, svg);
      if (n === 1) s('circle', { cx: x(0), cy: y(pts[0].v), r: 4, fill: color }, svg);
      if (!reduce() && path.getTotalLength) { try { const L = path.getTotalLength(); path.style.strokeDasharray = L; path.style.strokeDashoffset = L; path.getBoundingClientRect(); path.style.transition = 'stroke-dashoffset .9s cubic-bezier(.2,.8,.2,1)'; path.style.strokeDashoffset = 0; } catch (_) { /* jsdom etc. */ } }
      const dot = s('circle', { r: 5, fill: '#141414', stroke: color, 'stroke-width': 2.5, class: 'sd-dot', opacity: 0 }, svg);
      const guide = s('line', { y1: PT, y2: H - PB, stroke: color, 'stroke-width': 1, opacity: 0, 'stroke-dasharray': '3 3' }, svg);
      const hit = s('rect', { x: PL, y: PT, width: W - PL - PR, height: H - PT - PB, fill: 'transparent', class: 'sd-hit' }, svg);
      function move(ev) {
        const r = svg.getBoundingClientRect(); if (!r.width) return;
        const px = ((ev.clientX - r.left) / r.width) * W; let best = 0, bd = Infinity;
        for (let i = 0; i < n; i++) { const dd = Math.abs(x(i) - px); if (dd < bd) { bd = dd; best = i; } }
        const p = pts[best]; dot.setAttribute('cx', x(best)); dot.setAttribute('cy', y(p.v)); dot.setAttribute('opacity', 1); guide.setAttribute('x1', x(best)); guide.setAttribute('x2', x(best)); guide.setAttribute('opacity', 0.5);
        tp.show((x(best) / W) * r.width, (y(p.v) / H) * r.height, dlabel(p.d) + (p.gap > 1 ? ` · covers ${p.gap} days` : ''), tipFmt(p.v));
      }
      hit.addEventListener('pointermove', move); hit.addEventListener('pointerdown', move);
      hit.addEventListener('pointerleave', () => { dot.setAttribute('opacity', 0); guide.setAttribute('opacity', 0); tp.hide(); });
    }

    /* bars + dashed average line; every bar is clickable / keyboard focusable */
    function barChart(host, items, avg, onPick, picked) {
      setW(); host.replaceChildren(); const wrap = h('div', { class: 'sd-chart' }); host.append(wrap);
      const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sd-svg', role: 'group', 'aria-label': 'Damage per day', preserveAspectRatio: 'none', style: `aspect-ratio:${W}/${H}` }); wrap.append(svg);
      const tp = tipper(wrap), n = items.length, max = Math.max(1, ...items.map((i) => i.v), avg || 0) * 1.12;
      const y = frame(svg, 0, max, compact, 4), slot = (W - PL - PR) / n, bw = Math.max(4, Math.min(46, slot * 0.66));
      const cx = (i) => PL + slot * i + slot / 2; xLabels(svg, items, cx);
      items.forEach((it, i) => {
        const bh = Math.max(it.v > 0 ? 2 : 0, H - PB - y(it.v)), x0 = cx(i) - bw / 2, y0 = H - PB - bh, r = Math.min(4, bw / 2, bh);
        const sel = picked && picked === it.d;
        const g = s('g', { class: 'sd-bar' + (sel ? ' sel' : '') + (it.gap > 1 ? ' multi' : ''), tabindex: 0, role: 'button', 'aria-label': `${dlabel(it.d)}: ${exact(it.v)} damage`, style: `animation-delay:${Math.min(i, 30) * 18}ms` }, svg);
        s('rect', { x: cx(i) - slot / 2, y: PT, width: slot, height: H - PT - PB, fill: 'transparent' }, g);
        if (bh > 0) s('path', { d: `M${x0},${H - PB} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + bw - r} Q${x0 + bw},${y0} ${x0 + bw},${y0 + r} V${H - PB} Z`, fill: sel ? COL.barHi : COL.bar, class: 'sd-barfill' }, g);
        const show = () => tp.show(cx(i) / W * svg.getBoundingClientRect().width, y(it.v) / H * svg.getBoundingClientRect().height, dlabel(it.d) + (it.gap > 1 ? ` · covers ${it.gap} days` : ''), exact(it.v) + ' damage');
        g.addEventListener('pointerenter', show); g.addEventListener('pointermove', show); g.addEventListener('pointerleave', () => tp.hide());
        g.addEventListener('click', () => onPick(it)); g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(it); } });
      });
      if (num(avg) && avg > 0) {
        s('line', { x1: PL, x2: W - PR, y1: y(avg), y2: y(avg), stroke: COL.avg, 'stroke-width': 1.5, 'stroke-dasharray': '6 4', class: 'sd-avg' }, svg);
        const t = s('text', { x: W - PR - 2, y: y(avg) - 5, 'text-anchor': 'end', fill: COL.avg, 'font-size': 11, 'font-weight': 700 }, svg); t.textContent = 'avg ' + compact(avg);
      }
    }

    function donut(host, parts, centerTop, centerBottom) {
      host.replaceChildren(); const size = 176, r = 66, sw = 26, C = 2 * Math.PI * r, total = parts.reduce((t, p) => t + p.v, 0) || 1;
      const svg = s('svg', { viewBox: `0 0 ${size} ${size}`, class: 'sd-donut', role: 'img', 'aria-label': 'Eco versus damage share' }); host.append(svg);
      s('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: '#1f1f1f', 'stroke-width': sw }, svg);
      let off = 0; const segs = [];
      parts.forEach((p) => { const len = (p.v / total) * C, gap = parts.filter((q) => q.v > 0).length > 1 && p.v > 0 ? 2.5 : 0;
        const c = s('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: p.color, 'stroke-width': sw, 'stroke-dasharray': `0 ${C}`, 'stroke-dashoffset': -off, transform: `rotate(-90 ${size / 2} ${size / 2})`, class: 'sd-seg' }, svg);
        segs.push([c, Math.max(0, len - gap)]); off += len; });
      const apply = () => segs.forEach(([c, len]) => c.setAttribute('stroke-dasharray', `${len} ${C}`));
      if (reduce()) apply(); else win.requestAnimationFrame(() => win.requestAnimationFrame(apply));
      const t1 = s('text', { x: size / 2, y: size / 2 + 2, 'text-anchor': 'middle', fill: '#F5F5F5', 'font-size': 30, 'font-weight': 800 }, svg); t1.textContent = centerTop;
      const t2 = s('text', { x: size / 2, y: size / 2 + 22, 'text-anchor': 'middle', fill: COL.mut, 'font-size': 11, 'letter-spacing': 2 }, svg); t2.textContent = centerBottom;
    }

    /* ------------------------------ cards ------------------------------ */
    function chips(opts, get, set) {
      const box = h('div', { class: 'sd-seg-btns', role: 'group' });
      const draw = () => { box.replaceChildren(...opts.map((o) => h('button', { type: 'button', class: 'sd-chip' + (get() === o.id ? ' on' : '') + (o.off ? ' off' : ''), 'aria-pressed': get() === o.id ? 'true' : 'false', 'aria-disabled': o.off ? 'true' : null, title: o.off ? o.title : null,
        onclick: () => { if (o.off) return; set(o.id); draw(); } }, o.label))); };
      draw(); return box;
    }
    const card = (cls, title, right) => h('article', { class: 'sd-card ' + cls }, h('header', { class: 'sd-head' }, h('div', { class: 'sd-title', text: title }), right || null));
    const empty = (msg, hint) => h('div', { class: 'sd-empty' }, h('div', { class: 'sd-empty-t', text: msg }), hint ? h('div', { class: 'sd-empty-h', text: hint }) : null);
    const fade = (el) => { el.classList.remove('sd-swap'); void el.offsetWidth; el.classList.add('sd-swap'); };

    function wealthCard(snaps, today) {
      const st = { range: 30 }, all = series(snaps, 'wealth');
      const c = card('sd-wealth', 'WEALTH'); const sub = h('div', { class: 'sd-sub' }), big = h('div', { class: 'sd-big' }), chart = h('div', { class: 'sd-plot' });
      const na = 'The game API does not expose the wealth breakdown, so only the Total is real data.';
      c.append(sub, big, chips([{ id: 7, label: '7d' }, { id: 14, label: '14d' }, { id: 30, label: '30d' }], () => st.range, (v) => { st.range = v; draw(); }),
        chips([{ id: 'total', label: 'Total' }, { id: 'tp', label: 'T&P', off: true, title: na }, { id: 'parts', label: 'Parts', off: true, title: na }], () => 'total', () => {}),
        h('div', { class: 'sd-legend' }, [['Companies', '#FFC400'], ['Equipments', '#4DA3FF'], ['Weapons', '#FF7AB6'], ['Items', '#3DDC97'], ['Money', '#FFC400']].map(([n, col]) => h('span', { class: 'sd-key off', title: na }, h('i', { style: `background:${col}` }), n))),
        chart, h('div', { class: 'sd-note', text: na }));
      function draw() {
        const pts = lastDays(all, st.range, today); sub.textContent = `Last ${st.range} days – Total net worth.`;
        const cur = all.length ? all[all.length - 1].v : null; big.replaceChildren(...[h('span', { text: compact(cur) }), (() => { const p = pctChange(pts); return p === null ? null : h('span', { class: 'sd-delta ' + (p >= 0 ? 'up' : 'dn'), text: (p >= 0 ? '+' : '') + p.toFixed(1) + '%' }); })()].filter(Boolean));
        fade(chart);
        if (!all.length) chart.replaceChildren(empty('Wealth data not available', 'The game did not return a wealth value for this account.'));
        else if (pts.length < 2) chart.replaceChildren(empty('Not enough history yet', `Only ${all.length} snapshot${all.length === 1 ? '' : 's'} so far (since ${dlabel(all[0].d)}). The chart appears once there are two or more days.`));
        else lineChart(chart, pts, COL.wealth, compact, exact);
      }
      draw(); return c;
    }

    function bountyCard(snaps, today) {
      const st = { range: '7d' }, daily = deltas(snaps, 'bounty'), haveAny = series(snaps, 'bounty').length > 0;
      const c = card('sd-bounty', 'BOUNTY'); const sub = h('div', { class: 'sd-sub' }), kp = h('div', { class: 'sd-kpis' }), chart = h('div', { class: 'sd-plot' });
      c.append(sub, kp, chips([{ id: '7d', label: '7d' }, { id: '30d', label: '30d' }, { id: 'wk', label: 'Weekly' }], () => st.range, (v) => { st.range = v; draw(); }), chart);
      function draw() {
        sub.textContent = st.range === '30d' ? 'Last 30 days – Battle rewards.' : st.range === 'wk' ? 'Last 12 weeks – Battle rewards.' : 'Last 7 days – Battle rewards.';
        const t = daily.find((x) => x.d === today), wk = lastDays(daily, 7, today);
        const kpi = (k, v, extra) => h('div', { class: 'sd-kpi' }, h('div', { class: 'k', text: k }), h('div', { class: 'v', text: v }), extra || null);
        kp.replaceChildren(kpi('TODAY', t ? compact(t.v) : '—', t && t.gap > 1 ? h('div', { class: 'sd-mini', text: `covers ${t.gap} days` }) : null), kpi('7-DAY TOTAL', wk.length ? compact(sum(wk)) : '—'));
        fade(chart);
        if (!haveAny) { chart.replaceChildren(empty('Bounty data not available', 'The game did not return a bounty value for this account.')); return; }
        const items = st.range === 'wk' ? weekly(daily, 12, today) : lastDays(daily, st.range === '30d' ? 30 : 7, today);
        if (items.length < 2) chart.replaceChildren(empty(items.length ? 'Only one day recorded' : 'No daily bounty yet', 'Daily values need two consecutive snapshots. Open the site again on another day.'));
        else lineChart(chart, items, COL.bounty, compact, (v) => exact(v) + ' bounty');
      }
      draw(); return c;
    }

    function damageCard(snaps, today) {
      const st = { range: '7d', picked: null }, daily = deltas(snaps, 'dmg');
      const c = card('sd-damage', 'DAMAGE'); const sub = h('div', { class: 'sd-sub' }), big = h('div', { class: 'sd-big' }), ind = h('div', { class: 'sd-ind' }), chart = h('div', { class: 'sd-plot' }), detail = h('div', { class: 'sd-detail', 'aria-live': 'polite' });
      c.append(sub, big, chips([{ id: '7d', label: '7d' }, { id: '30d', label: '30d' }, { id: '4w', label: '4w' }, { id: '12w', label: '12w' }], () => st.range, (v) => { st.range = v; st.picked = null; draw(); }), ind, chart, detail);
      const META = { '7d': ['Last 7 days.', '7-DAY TOTAL'], '30d': ['Last 30 days.', '30-DAY TOTAL'], '4w': ['Last 4 weeks.', '4-WEEK TOTAL'], '12w': ['Last 12 weeks.', '12-WEEK TOTAL'] };
      function items() { return st.range === '4w' ? weekly(daily, 4, today) : st.range === '12w' ? weekly(daily, 12, today) : lastDays(daily, st.range === '30d' ? 30 : 7, today); }
      const unit = () => (st.range.endsWith('w') ? 'week' : 'day');
      function pick(it) { st.picked = st.picked === it.d ? null : it.d; draw(true); }
      function showDetail(list, avg) {
        const it = list.find((x) => x.d === st.picked); detail.classList.toggle('on', !!it); if (!it) { detail.replaceChildren(); return; }
        const total = sum(list), row = (k, v) => h('div', { class: 'row' }, h('span', { class: 'l', text: k }), h('b', { text: v }));
        detail.replaceChildren(h('div', { class: 'dt', text: (unit() === 'week' ? 'Week of ' : '') + dlabel(it.d) }), row('Damage', exact(it.v)),
          row('vs average', avg ? (it.v >= avg ? '+' : '') + (((it.v - avg) / avg) * 100).toFixed(0) + '%' : '—'), row('Share of period', total ? ((it.v / total) * 100).toFixed(1) + '%' : '—'),
          it.gap > (unit() === 'week' ? 7 : 1) || (unit() === 'day' && it.gap > 1) ? h('div', { class: 'sd-mini', text: `Includes days without a snapshot (${it.gap} days covered).` }) : null);
      }
      function draw(keep) {
        const m = META[st.range]; sub.textContent = m[0]; const list = items(), avg = average(list);
        big.replaceChildren(h('span', { text: list.length ? compact(sum(list)) : '—' }), h('span', { class: 'sd-big-l', text: m[1] }));
        const last = list.find((x) => x.d === (unit() === 'week' ? mondayOf(today) : today));
        ind.replaceChildren(h('i', { class: 'dot' }), h('span', { text: `${last ? exact(last.v) : '0'} damage on ${unit() === 'week' ? 'this week' : 'Today'}${last ? '' : ' (no snapshot yet)'} – tap any bar for that ${unit()}.` }));
        if (!keep) fade(chart);
        if (!snaps.some((x) => num(x.dmg))) chart.replaceChildren(empty('Damage data not available', 'The game did not return a damage counter for this account.'));
        else if (!list.length) chart.replaceChildren(empty('No daily damage yet', snaps.length ? `Tracking started ${dlabel(snaps[0].d)}. Daily damage appears from the second snapshot.` : 'No snapshots yet.'));
        else barChart(chart, list, avg, pick, st.picked);
        showDetail(list, avg);
      }
      draw(); return c;
    }

    function focusCard(snaps) {
      const f = buildFocus(snaps), c = card('sd-focus', 'BUILD FOCUS', h('span', { class: 'sd-now' + (f.now ? ' ' + f.now.toLowerCase() : ''), text: f.now ? 'NOW: ' + f.now : 'NOW: —' }));
      c.append(h('div', { class: 'sd-sub', text: 'Share of tracked days spent on each activity.' }));
      if (!f.days) { c.append(empty('Not enough history yet', 'Needs snapshots from at least two consecutive days.')); return c; }
      const pe = Math.round((f.eco / f.days) * 100), pd = 100 - pe, host = h('div', { class: 'sd-donut-wrap' });
      c.append(h('div', { class: 'sd-focus-body' }, host, h('div', { class: 'sd-fkeys' },
        h('div', { class: 'fk' }, h('i', { style: `background:${COL.eco}` }), h('div', {}, h('b', { text: `Eco – ${pe}%` }), h('span', { text: `${f.eco} day${f.eco === 1 ? '' : 's'}` }))),
        h('div', { class: 'fk' }, h('i', { style: `background:${COL.dmg}` }), h('div', {}, h('b', { text: `Damage – ${pd}%` }), h('span', { text: `${f.damage} day${f.damage === 1 ? '' : 's'}` }))))),
        h('div', { class: 'sd-note', text: 'Inferred from daily snapshots: a day counts as DAMAGE if damage was dealt, otherwise ECO. The game API gives no hour-level activity.' }),
        h('div', { class: 'sd-since', text: 'Tracking since ' + f.since }));
      donut(host, [{ v: f.eco, color: COL.eco }, { v: f.damage, color: COL.dmg }], String(f.days), f.days === 1 ? 'DAY' : 'DAYS');
      return c;
    }

    /* ------------------------------ entry ------------------------------ */
    function section(api) {
      const sec = h('section', { id: 'sec-stats', class: 'sd' }, h('h2', { text: 'Player statistics' }));
      const body = h('div', { class: 'sd-grid' }); sec.append(body);
      const skel = () => [1, 2, 3, 4].map(() => h('div', { class: 'sd-card sd-skel', 'aria-busy': 'true' }, h('div', { class: 'sk a' }), h('div', { class: 'sk b' }), h('div', { class: 'sk c' })));
      let snaps = [], today = '', warning = null, bucket = narrow();
      function build() {
        body.replaceChildren(wealthCard(snaps, today), bountyCard(snaps, today), damageCard(snaps, today), focusCard(snaps));
        const foot = h('div', { class: 'sd-foot' }, h('b', { text: snaps.length ? `${snaps.length} snapshot${snaps.length === 1 ? '' : 's'} saved · tracking since ${snaps[0].d}` : 'No snapshots yet' }),
          h('span', { text: ' The WarEra API has no history, so one snapshot of your stats is saved each day you open the site. Days you skip are merged into the next snapshot and marked as covering several days.' }));
        if (warning) foot.append(h('div', { class: 'warn', text: '⚠ ' + warning })); body.append(foot);
      }
      async function load() {
        body.replaceChildren(...skel());
        const r = await api('/api/stats', {});
        if (!r || !r.ok) { body.replaceChildren(h('div', { class: 'sd-card sd-err' }, h('b', { text: 'Could not load statistics' }), h('p', { text: (r && r.message) || 'Unknown error.' }), h('button', { class: 'sd-chip on', type: 'button', onclick: load, text: 'Try again' }))); return; }
        snaps = r.snapshots || []; today = r.today; warning = r.warning || null; build();
      }
      let rt = null; win.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (today && narrow() !== bucket) { bucket = narrow(); build(); } }, 250); });
      load(); return sec;
    }
    /* standalone request helper (the page's own helper lives inside app.js); renews the saved sign-in once if the cookie session ran out */
    async function call(path, body) {
      const post = async (p, b) => { let r; try { r = await win.fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Route': p, 'X-Method': 'POST' }, body: JSON.stringify(b || {}) }); } catch (_) { return { ok: false, message: 'Cannot reach the WarEra Analyzer server.' }; }
        try { return await r.json(); } catch (_) { return { ok: false, message: 'The server returned an unreadable response.' }; } };
      let j = await post(path, body); if (!j.ok && j.kind === 'session') { await post('/api/resume', { light: true }); j = await post(path, body); } return j;
    }
    /* mounts itself under "Account overview" whenever the page renders (the page rebuilds #content on recalculation; the same node is re-inserted, no refetch) */
    function autoMount() {
      const content = doc.getElementById('content'); if (!content) return; let sec = null;
      const place = () => { const ov = content.querySelector('#sec-overview'); if (!ov) return; if (!sec) sec = section(call); if (!sec.isConnected) ov.after(sec); };
      new win.MutationObserver(place).observe(content, { childList: true }); place();
    }
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', autoMount); else autoMount();
    return { section };
  }

  return { deltas, series, lastDays, weekly, mondayOf, addDays, daysBetween, sum, average, pctChange, buildFocus, compact, exact, dlabel, ui };
});
