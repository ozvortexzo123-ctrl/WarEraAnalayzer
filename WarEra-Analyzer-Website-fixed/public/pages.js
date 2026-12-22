/* Page mode: every nav item opens its own page (only that section is shown). Self-mounting, does not touch app.js. */
(function () {
  'use strict';
  var doc = document;
  var st = doc.createElement('style');
  st.textContent = '.pg-off{display:none!important}#content>section{animation:pgin .35s ease both}@keyframes pgin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}@media (prefers-reduced-motion:reduce){#content>section{animation:none}}';
  doc.head.appendChild(st);
  var EXTRA = { 'sec-compare': ['sec-assume'] }; // sections shown together with a page
  function ids() { return Array.prototype.map.call(doc.querySelectorAll('#nav a[href^="#sec-"]'), function (a) { return a.getAttribute('href').slice(1); }); }
  function current() {
    var h = (location.hash || '').slice(1), list = ids();
    return list.indexOf(h) >= 0 ? h : 'sec-overview';
  }
  var busy = false;
  function apply(scroll) {
    var content = doc.getElementById('content'); if (!content || busy) return;
    busy = true;
    var cur = current(), show = [cur].concat(EXTRA[cur] || []);
    Array.prototype.forEach.call(content.children, function (s) {
      if (s.tagName !== 'SECTION') return;
      var off = show.indexOf(s.id) < 0;
      if (s.classList.contains('pg-off') !== off) s.classList.toggle('pg-off', off);
    });
    Array.prototype.forEach.call(doc.querySelectorAll('#nav a'), function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + cur); });
    if (scroll) window.scrollTo(0, 0);
    busy = false;
  }
  function init() {
    var content = doc.getElementById('content'), nav = doc.getElementById('nav'); if (!content || !nav) return;
    new MutationObserver(function () { apply(false); }).observe(content, { childList: true });
    nav.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[href^="#sec-"]'); if (!a) return;
      e.preventDefault();
      try { history.pushState(null, '', a.getAttribute('href')); } catch (x) { location.hash = a.getAttribute('href'); }
      apply(true);
    }, true);
    window.addEventListener('popstate', function () { apply(true); });
    window.addEventListener('hashchange', function () { apply(true); });
    apply(false);
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init); else init();
})();
