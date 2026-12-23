/* WarEra FX: intro, spotlight, 3D tilt, ripples, embers, scroll bar. Self-contained. */
(function () {
  'use strict';
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var add = function (tag, id) { var e = document.createElement(tag); e.id = id; document.body.appendChild(e); return e; };

  var intro = add('div', 'fxintro'), sword = document.createElement('b');
  sword.textContent = '⚔'; intro.appendChild(sword);
  setTimeout(function () { intro.remove(); }, 1700);

  var bar = add('div', 'fxbar');
  addEventListener('scroll', function () {
    var max = document.documentElement.scrollHeight - innerHeight;
    bar.style.transform = 'scaleX(' + (max > 0 ? scrollY / max : 0) + ')';
  }, { passive: true });

  var cv = add('canvas', 'fxc'), x = cv.getContext('2d'), parts = [], running = false, last = 0;
  function size() { cv.width = innerWidth; cv.height = innerHeight; }
  size(); addEventListener('resize', size);
  function spark(px, py, n, power) {
    for (var i = 0; i < n && parts.length < 220; i++) {
      var a = Math.random() * Math.PI * 2, s = Math.random() * power;
      parts.push({ x: px, y: py, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.6, life: 1, hue: 15 + Math.random() * 35 });
    }
    if (!running) { running = true; requestAnimationFrame(frame); }
  }
  function frame() {
    x.clearRect(0, 0, cv.width, cv.height);
    parts = parts.filter(function (p) { return p.life > 0; });
    parts.forEach(function (p) {
      p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.life -= 0.025;
      x.fillStyle = 'hsla(' + p.hue + ',100%,60%,' + Math.max(p.life, 0) + ')';
      x.beginPath(); x.arc(p.x, p.y, 2.8 * Math.max(p.life, 0), 0, 7); x.fill();
    });
    if (parts.length) requestAnimationFrame(frame); else running = false;
  }

  var tilted = null;
  function reset() { if (tilted) { tilted.style.rotate = ''; tilted.style.scale = ''; tilted = null; } }
  document.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse') return;
    var now = performance.now();
    if (now - last > 35) { last = now; spark(e.clientX, e.clientY, 1, 0.8); }
    var t = e.target.closest ? e.target : null; if (!t) return;
    var card = t.closest('.panel,.stat,.rk,.sd-card');
    if (card) {
      var c = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - c.left) + 'px');
      card.style.setProperty('--my', (e.clientY - c.top) + 'px');
    }
    var el = t.closest('.stat,.rk,.slot,.pod,.login-card');
    if (el !== tilted) reset();
    if (!el) return;
    var r = el.getBoundingClientRect(), dx = (e.clientX - r.left) / r.width - 0.5, dy = (e.clientY - r.top) / r.height - 0.5;
    var deg = Math.hypot(dx, dy) * (el.classList.contains('login-card') ? 8 : 16);
    el.style.rotate = (-dy) + ' ' + dx + ' 0 ' + deg + 'deg';
    el.style.scale = el.classList.contains('login-card') ? '1' : '1.04';
    tilted = el;
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', reset);

  document.addEventListener('pointerdown', function (e) {
    spark(e.clientX, e.clientY, 28, 4);
    var b = e.target.closest && e.target.closest('.primary'); if (!b || b.disabled) return;
    var r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2, s = document.createElement('i');
    s.className = 'fxrip';
    s.style.cssText = 'width:' + d + 'px;height:' + d + 'px;left:' + (e.clientX - r.left - d / 2) + 'px;top:' + (e.clientY - r.top - d / 2) + 'px';
    b.appendChild(s); setTimeout(function () { s.remove(); }, 650);
  });
})();
