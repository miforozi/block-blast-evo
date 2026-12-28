/* anim.js — v55 アニメーション補助
   - IntersectionObserver で画面外要素の無限アニメを止める（.anim-offscreen）
   - MutationObserver は rAF で集約し、新しく出た要素だけ監視対象に足す
   - ドラッグ中は監視処理をしない（重い処理を避ける） */
(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var reduced = false;
  try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* noop */ }
  if (reduced || typeof IntersectionObserver === 'undefined') return;

  var SELECTOR = '.banner-hero,.gacha-banner,.bp-reward,.badge,.notif-badge,.claim-badge,' +
    '.crane-mascot,.home-mascot,.hero-char,.card,.banner-card,.mode-card';
  var io = new IntersectionObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      var en = entries[i];
      en.target.classList.toggle('anim-offscreen', !en.isIntersecting);
    }
  }, { rootMargin: '80px 0px' });

  var seen = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
  function observeAll(root) {
    if (!root || !root.querySelectorAll) return;
    var els = root.querySelectorAll(SELECTOR);
    for (var i = 0; i < els.length; i++) {
      if (seen) { if (seen.has(els[i])) continue; seen.add(els[i]); }
      io.observe(els[i]);
    }
  }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    if (document.body && document.body.classList.contains('dragging')) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      observeAll(document.getElementById('app') || document.body);
    });
  }

  function boot() {
    observeAll(document.body);
    var app = document.getElementById('app');
    if (app && typeof MutationObserver !== 'undefined') {
      new MutationObserver(schedule).observe(app, { childList: true, subtree: false });
    }
    document.addEventListener('visibilitychange', function () {
      document.documentElement.classList.toggle('anim-offscreen', document.hidden);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
