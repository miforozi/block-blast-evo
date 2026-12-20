/* ============================================================
   gacha-fx.js — ガチャ演出強化＋配置/消去/コンボVFX・SFX層
   ------------------------------------------------------------
   本体（app.js）には触れず、DOM観察だけで重ねる。絵文字なし。
   見た目は polish.css の .bbfx-* を使う（両方読み込む前提）。

   フックポイント（観察対象。app.js v37 で確認済み）:
   1. ガチャ溜め演出: document.body 直下に .chaos-fx が追加される。
      進行は data-stage="0..4"（N→UR相当）と .burst / .out クラス。
      既存スキップは .cd-skip ボタン。最高レア度はこの時点では
      DOMに出ない（意図的な隠し）ため、溜めは stage 色で段階演出する。
   2. ガチャ結果: #modalRoot 内に .gacha-results と
      .gacha-result-title.{n,r,sr,ssr,ur}、各カードに
      .result-card .rarity.{N,R,SR,SSR,UR} が出る。ここで最高レア度を
      読み取り、粒子・カットイン・シェイク・ファンファーレを重ねる。
      結果モーダル自体は一切止めない（レイヤーは pointer-events:none、
      受け取り・再ガチャ・閉じる操作に干渉しない）。
   3. プレイ: #board 内 .cell.filled の増減＝配置/消去、
      #scoreBig の変化＝スコア、window.BB_APP.getGameInfo() の
      {score, combo} を併用。通貨は .currency-chip / .m-cur-chip。
   4. 設定: BB_APP.getProfile().settings（無ければ localStorage
      bbe_profile）から se.gacha / se.game / seVolume / effects /
      screenShake / flashLevel / gachaSkip を読む。
      gachaSkip=ON のときは溜め・結果の重ね演出を出さない。
      effects=off は視覚演出なし（SFXは se 設定に従う）。
      prefers-reduced-motion は視覚演出なし。
   SFXは自前WebAudioシンセ（audio.js の既存SFXに薄く重ねる音量）。
   ============================================================ */
(function () {
'use strict';

/* ================= 純粋関数（テスト対象） ================= */
var RARITIES = ['N', 'R', 'SR', 'SSR', 'UR'];
var RARITY_COLORS = {
  N: ['#8fa3ba', '#dfeaff', '#5d718c'],
  R: ['#42a5f5', '#9adcff', '#1565c0'],
  SR: ['#c07bff', '#f4dcff', '#7b2fbf'],
  SSR: ['#ffd83d', '#ffb03a', '#fff4bd'],
  UR: ['#ff5f6d', '#ffd83d', '#7be495', '#4cc9f0', '#b388ff', '#ff7ad9']
};
function normalizeRarity(r) {
  var s = String(r == null ? '' : r).trim().toUpperCase();
  return RARITIES.indexOf(s) >= 0 ? s : 'N';
}
function rarityRank(r) { return RARITIES.indexOf(normalizeRarity(r)); }
function bestRarity(list) {
  var best = 'N';
  (list || []).forEach(function (r) {
    if (rarityRank(r) > rarityRank(best)) best = normalizeRarity(r);
  });
  return best;
}
/* 溜め演出の色段階: 最高レア度まで N→R→SR→SSR→UR と昇格していく列 */
function escalationStages(best) {
  return RARITIES.slice(0, rarityRank(best) + 1);
}
function stageRarity(stage) {
  var i = Math.max(0, Math.min(RARITIES.length - 1, Math.floor(Number(stage) || 0)));
  return RARITIES[i];
}
function effectScaleOf(effects) {
  return effects === 'off' ? 0 : effects === 'low' ? 0.45 : effects === 'high' ? 1.6 : 1;
}
function particleCount(rarity, scale) {
  var base = { N: 14, R: 26, SR: 48, SSR: 84, UR: 140 }[normalizeRarity(rarity)];
  var s = scale == null ? 1 : Math.max(0, Number(scale) || 0);
  return Math.round(base * s);
}
function confettiCount(rarity, scale) {
  var base = { N: 0, R: 18, SR: 42, SSR: 80, UR: 130 }[normalizeRarity(rarity)];
  var s = scale == null ? 1 : Math.max(0, Number(scale) || 0);
  return Math.round(base * s);
}
function cutinFor(rarity) {
  var r = normalizeRarity(rarity);
  if (r === 'UR') return { text: 'UR 降臨', sub: 'ULTRA RARE' };
  if (r === 'SSR') return { text: 'SSR 降臨', sub: 'SUPER SUPER RARE' };
  if (r === 'SR') return { text: 'SR ゲット', sub: 'SUPER RARE' };
  return null;
}
function shakeFor(rarity) {
  var r = normalizeRarity(rarity);
  return r === 'UR' ? 1 : r === 'SSR' ? 0.55 : 0;
}
function flashAlpha(rarity, flashLevel) {
  var lv = flashLevel == null ? 70 : Math.max(0, Math.min(100, Number(flashLevel) || 0));
  var base = { N: 0.12, R: 0.2, SR: 0.34, SSR: 0.55, UR: 0.8 }[normalizeRarity(rarity)];
  return Math.round(base * (lv / 100) * 1000) / 1000;
}
/* 消去チャイム: コンボが上がるほど音程も音数も上がる（ペンタトニック） */
function comboNotes(combo) {
  var c = Math.max(0, Math.floor(Number(combo) || 0));
  var steps = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  var count = Math.min(steps.length, 3 + Math.min(c, 6));
  var base = 523.25 * Math.pow(2, Math.min(c, 12) / 24);
  var out = [];
  for (var i = 0; i < count; i++) out.push(Math.round(base * Math.pow(2, steps[i] / 12) * 10) / 10);
  return out;
}
function placeThumpFreq(cells) {
  var n = Math.max(1, Math.min(9, Math.floor(Number(cells) || 1)));
  return Math.round(170 - n * 9); /* 大きいピースほど低く重い */
}
function scoreGainTier(delta) {
  var d = Number(delta) || 0;
  if (d >= 300) return 3;
  if (d >= 120) return 2;
  if (d >= 40) return 1;
  return 0;
}
function shouldCelebrateBest(prevBest, score, already) {
  return !already && Number(prevBest) > 0 && Number(score) > Number(prevBest);
}

var PURE = {
  RARITIES: RARITIES, RARITY_COLORS: RARITY_COLORS,
  normalizeRarity: normalizeRarity, rarityRank: rarityRank,
  bestRarity: bestRarity, escalationStages: escalationStages,
  stageRarity: stageRarity, effectScaleOf: effectScaleOf,
  particleCount: particleCount, confettiCount: confettiCount,
  cutinFor: cutinFor, shakeFor: shakeFor, flashAlpha: flashAlpha,
  comboNotes: comboNotes, placeThumpFreq: placeThumpFreq,
  scoreGainTier: scoreGainTier, shouldCelebrateBest: shouldCelebrateBest
};
if (typeof module !== 'undefined' && module.exports) module.exports = PURE;
if (typeof globalThis !== 'undefined') globalThis.BB_GACHA_FX_PURE = PURE;
if (typeof document === 'undefined') return;

/* ================= 設定 ================= */
var settingsCache = null, settingsAt = 0;
function settings() {
  var now = Date.now();
  if (settingsCache && now - settingsAt < 600) return settingsCache;
  var st = {};
  try {
    var p = window.BB_APP && window.BB_APP.getProfile && window.BB_APP.getProfile();
    if (!p) p = JSON.parse(localStorage.getItem('bbe_profile') || 'null');
    if (p && p.settings) st = p.settings;
  } catch (e) { st = {}; }
  settingsCache = st; settingsAt = now;
  return st;
}
function profile() {
  try {
    var p = window.BB_APP && window.BB_APP.getProfile && window.BB_APP.getProfile();
    if (p) return p;
    return JSON.parse(localStorage.getItem('bbe_profile') || 'null');
  } catch (e) { return null; }
}
function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  catch (e) { return false; }
}
function fxScale() { return reducedMotion() ? 0 : effectScaleOf(settings().effects); }
function seOn(kind) {
  var st = settings();
  if (st.se && st.se[kind] === false) return false;
  if (Number(st.seVolume) === 0) return false;
  return true;
}
function seVolume() {
  var st = settings();
  var v = st.seVolume == null ? 100 : Number(st.seVolume);
  if (!(v >= 0)) v = 100;
  return Math.max(0, Math.min(1, v / 100));
}

/* ================= 自前シンセSFX ================= */
var actx = null, master = null, noiseBuf = null;
function audio() {
  if (actx) {
    if (actx.state === 'suspended' && actx.resume) { try { actx.resume(); } catch (e) { /* noop */ } }
    return actx;
  }
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    actx = new AC();
    var comp = actx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.ratio.value = 8;
    master = actx.createGain();
    master.gain.value = 0.55;
    master.connect(comp); comp.connect(actx.destination);
    var len = Math.floor(actx.sampleRate * 0.5);
    noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  } catch (e) { actx = null; return null; }
  return actx;
}
function tone(freq, dur, type, peak, delay, slideTo) {
  var ctx = audio(); if (!ctx || !master) return;
  var t = ctx.currentTime + (delay || 0);
  var osc = ctx.createOscillator(), g = ctx.createGain();
  osc.type = type || 'sine';
  osc.frequency.setValueAtTime(Math.max(30, freq), t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * seVolume()), t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g); g.connect(master);
  osc.start(t); osc.stop(t + dur + 0.05);
}
function noiseHit(dur, peak, delay, filterFreq) {
  var ctx = audio(); if (!ctx || !master || !noiseBuf) return;
  var t = ctx.currentTime + (delay || 0);
  var src = ctx.createBufferSource(); src.buffer = noiseBuf;
  var f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq || 900;
  var g = ctx.createGain();
  g.gain.setValueAtTime(Math.max(0.0002, peak * seVolume()), t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t); src.stop(t + dur + 0.05);
}
function sfxRiser(stage) {
  if (!seOn('gacha')) return;
  var base = 196 * Math.pow(2, stage / 3);
  tone(base, 0.5, 'sawtooth', 0.045, 0, base * 3.2);
  tone(base * 2, 0.34, 'triangle', 0.06, 0.05, base * 4);
  tone(base * 6, 0.22, 'sine', 0.05, 0.16);
}
function sfxFanfare(rarity) {
  if (!seOn('gacha')) return;
  var rank = rarityRank(rarity);
  var scaleNotes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51];
  var count = [2, 3, 4, 6, 8][rank];
  var peak = [0.07, 0.09, 0.11, 0.13, 0.15][rank];
  for (var i = 0; i < count; i++) {
    tone(scaleNotes[i], 0.42, i % 2 ? 'triangle' : 'sine', peak, i * 0.085);
    if (rank >= 3) tone(scaleNotes[i] * 2, 0.3, 'sine', peak * 0.4, i * 0.085 + 0.02);
  }
  var at = count * 0.085 + 0.05;
  [523.25, 659.25, 783.99].forEach(function (f) { tone(f, 0.9, 'triangle', peak * 0.75, at); });
  if (rank >= 3) {
    tone(1046.5, 1.1, 'sine', peak * 0.8, at);
    noiseHit(0.5, 0.1, 0, 2400);
  }
  if (rank >= 4) {
    tone(65.4, 1.2, 'sine', 0.2, 0, 49);
    tone(1567.98, 1.2, 'sine', 0.1, at + 0.08);
    tone(2093, 1.3, 'sine', 0.08, at + 0.16);
    noiseHit(0.8, 0.14, 0, 1200);
  }
}
function sfxPlace(cells) {
  if (!seOn('game')) return;
  var f = placeThumpFreq(cells);
  tone(f, 0.16, 'sine', 0.16, 0, Math.max(42, f * 0.45));
  tone(f * 2.4, 0.07, 'triangle', 0.05, 0);
  noiseHit(0.06, 0.035, 0, 700);
}
function sfxClear(combo, cleared) {
  if (!seOn('game')) return;
  var notes = comboNotes(combo);
  var peak = Math.min(0.16, 0.09 + (Number(cleared) || 1) * 0.012 + Math.min(combo || 0, 10) * 0.004);
  notes.forEach(function (f, i) {
    tone(f, 0.34, 'triangle', peak, i * 0.055);
    tone(f * 2, 0.22, 'sine', peak * 0.35, i * 0.055 + 0.015);
  });
  if ((combo || 0) >= 5) tone(1567.98, 0.5, 'sine', 0.09, notes.length * 0.055);
}
function sfxBest() {
  if (!seOn('game')) return;
  [659.25, 783.99, 1046.5, 1318.51].forEach(function (f, i) {
    tone(f, 0.55, 'triangle', 0.12, i * 0.1);
  });
  [523.25, 659.25, 783.99, 1046.5].forEach(function (f) { tone(f, 1, 'sine', 0.07, 0.45); });
}

/* ================= 視覚レイヤー ================= */
var layer = null;
function ensureLayer() {
  if (layer && layer.parentNode) return layer;
  layer = document.createElement('div');
  layer.className = 'bbfx-layer';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  return layer;
}
function liveNodes() { return layer && layer.parentNode ? layer.childNodes.length : 0; }
function addNode(cls, cssText, ttl) {
  if (liveNodes() > 240) return null;
  var el = document.createElement('div');
  el.className = cls;
  if (cssText) el.style.cssText = cssText;
  ensureLayer().appendChild(el);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, ttl || 1600);
  return el;
}
function burstParticles(rarity, count, cxPct, cyPct) {
  var scale = fxScale();
  if (!scale || count <= 0) return;
  var cols = RARITY_COLORS[normalizeRarity(rarity)];
  var n = Math.min(160, Math.round(count * scale));
  for (var i = 0; i < n; i++) {
    var ang = Math.random() * Math.PI * 2;
    var dist = 90 + Math.random() * 300;
    var dx = Math.round(Math.cos(ang) * dist);
    var dy = Math.round(Math.sin(ang) * dist - 90);
    var size = 5 + Math.round(Math.random() * 9);
    addNode('bbfx-particle' + (Math.random() < 0.4 ? ' round' : ''),
      'left:' + (cxPct == null ? 50 : cxPct) + '%;top:' + (cyPct == null ? 44 : cyPct) + '%;' +
      '--bbfx-dx:' + dx + 'px;--bbfx-dy:' + dy + 'px;' +
      '--bbfx-rot:' + Math.round(Math.random() * 540 - 270) + 'deg;' +
      '--bbfx-size:' + size + 'px;--bbfx-color:' + cols[i % cols.length] + ';' +
      '--bbfx-dur:' + (0.7 + Math.random() * 0.7).toFixed(2) + 's;' +
      'animation-delay:' + (Math.random() * 0.12).toFixed(2) + 's',
      1700);
  }
}
function confettiRain(rarity, count) {
  var scale = fxScale();
  if (!scale || count <= 0) return;
  var cols = RARITY_COLORS[normalizeRarity(rarity)];
  var n = Math.min(150, Math.round(count * scale));
  for (var i = 0; i < n; i++) {
    addNode('bbfx-confetti',
      'left:' + (Math.random() * 100).toFixed(1) + '%;' +
      '--bbfx-sway:' + Math.round(Math.random() * 220 - 110) + 'px;' +
      '--bbfx-rot:' + Math.round(360 + Math.random() * 720) + 'deg;' +
      '--bbfx-size:' + (6 + Math.round(Math.random() * 7)) + 'px;' +
      '--bbfx-color:' + cols[i % cols.length] + ';' +
      '--bbfx-dur:' + (1.8 + Math.random() * 1.4).toFixed(2) + 's;' +
      'animation-delay:' + (Math.random() * 0.45).toFixed(2) + 's',
      3800);
  }
}
function flash(rarity) {
  if (!fxScale()) return;
  var a = flashAlpha(rarity, settings().flashLevel);
  if (a <= 0.01) return;
  addNode('bbfx-flash', '--bbfx-flash:' + a, 450);
}
function ring(rarity, delayMs) {
  if (!fxScale()) return;
  var cols = RARITY_COLORS[normalizeRarity(rarity)];
  setTimeout(function () {
    addNode('bbfx-ring', '--bbfx-color:' + cols[0], 950);
  }, delayMs || 0);
}
function shakeScreen(rarity) {
  if (!fxScale() || !shakeFor(rarity)) return;
  if (settings().screenShake === false) return;
  var root = document.documentElement;
  root.classList.remove('bbfx-shaking');
  void root.offsetWidth;
  root.classList.add('bbfx-shaking');
  setTimeout(function () { root.classList.remove('bbfx-shaking'); }, 560);
}
function cutin(rarity) {
  var c = cutinFor(rarity);
  if (!c || !fxScale()) return;
  var cols = RARITY_COLORS[normalizeRarity(rarity)];
  var el = addNode('bbfx-cutin', '--bbfx-color:' + cols[0], 1600);
  if (el) el.innerHTML = c.text + '<small>' + c.sub + '</small>';
}

/* ================= ガチャ溜め演出の重ね ================= */
var chaosSeen = typeof WeakSet !== 'undefined' ? new WeakSet() : null;
function watchChaos(root) {
  if (chaosSeen) {
    if (chaosSeen.has(root)) return;
    chaosSeen.add(root);
  } else if (root.dataset.bbfxSeen) return;
  else root.dataset.bbfxSeen = '1';

  if (settings().gachaSkip) return; /* スキップ設定を尊重して何も重ねない */
  var scale = fxScale();
  var darken = null, skipBtn = null, done = false, lastStage = -1, bursted = false;

  function cleanup() {
    if (done) return;
    done = true;
    if (darken) { darken.classList.add('out'); setTimeout(function () {
      if (darken.parentNode) darken.parentNode.removeChild(darken);
    }, 320); }
    if (skipBtn && skipBtn.parentNode) skipBtn.parentNode.removeChild(skipBtn);
    if (mo) mo.disconnect();
  }
  function speedLines(rarity, n) {
    if (!scale) return;
    var cols = RARITY_COLORS[rarity];
    for (var i = 0; i < n; i++) {
      addNode('bbfx-speedline',
        'top:' + (4 + Math.random() * 88).toFixed(1) + '%;' +
        '--bbfx-color:' + cols[i % cols.length] + ';' +
        'animation-delay:' + (Math.random() * 0.3).toFixed(2) + 's',
        1000);
    }
  }
  function onStage(stage) {
    if (stage === lastStage || done) return;
    lastStage = stage;
    var rarity = stageRarity(stage);
    sfxRiser(stage);
    if (!scale) return;
    var cols = RARITY_COLORS[rarity];
    addNode('bbfx-stage-flash', '--bbfx-color:' + cols[0], 700);
    speedLines(rarity, 4 + stage * 4);
    burstParticles(rarity, 6 + stage * 7, 50, 42);
    if (stage >= 3) ring(rarity, 0);
  }
  function onBurst() {
    if (bursted || done) return;
    bursted = true;
    var rarity = stageRarity(Math.max(lastStage, 2));
    flash(rarity);
    ring(rarity, 0); ring(rarity, 160);
    burstParticles('UR', 70, 50, 42);
    confettiRain(rarity, 50);
    speedLines(rarity, 18);
    setTimeout(cleanup, 700);
  }

  if (scale) {
    darken = addNode('bbfx-darken', '', 30000);
    speedLines('R', 8);
    /* 早送りボタン: 既存 .cd-skip を押すだけ。本体の進行は変えない */
    skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'bbfx-skip';
    skipBtn.textContent = '演出をスキップ';
    skipBtn.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    skipBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      var orig = root.querySelector('.cd-skip');
      cleanup();
      if (orig) orig.click();
    });
    ensureLayer().appendChild(skipBtn);
  }
  onStage(Number(root.getAttribute('data-stage') || 0));

  var mo = null;
  if (typeof MutationObserver !== 'undefined') {
    mo = new MutationObserver(function () {
      if (!root.parentNode || root.classList.contains('out')) { cleanup(); return; }
      onStage(Number(root.getAttribute('data-stage') || 0));
      if (root.classList.contains('burst')) onBurst();
    });
    mo.observe(root, { attributes: true, attributeFilter: ['data-stage', 'class'] });
  }
  /* 取りこぼし防止の自己終了（本体の演出は最長でもこれより短い） */
  setTimeout(cleanup, 25000);
}

/* ================= ガチャ結果の重ね ================= */
function celebrateGachaResults(resultsEl) {
  if (!resultsEl || resultsEl.dataset.bbfxDone) return;
  resultsEl.dataset.bbfxDone = '1';
  var rarities = [];
  var badges = resultsEl.querySelectorAll('.rarity');
  for (var i = 0; i < badges.length; i++) rarities.push(badges[i].textContent);
  var best = bestRarity(rarities);
  sfxFanfare(best);
  if (settings().gachaSkip) return; /* 音だけ。画面は止めない・重ねない */
  if (!fxScale()) return;
  var rank = rarityRank(best);
  burstParticles(best, particleCount(best, 1), 50, 42);
  confettiRain(best, confettiCount(best, 1));
  flash(best);
  ring(best, 60);
  if (rank >= 3) {
    ring(best, 240);
    setTimeout(function () { burstParticles(best, 60, 22, 30); }, 260);
    setTimeout(function () { burstParticles(best, 60, 78, 30); }, 420);
  }
  if (rank >= 2) cutin(best);
  shakeScreen(best);
  if (rank >= 4) {
    setTimeout(function () { confettiRain('UR', 70); flash('SSR'); }, 650);
  }
}

/* ================= 配置・消去・コンボ ================= */
var lastFilled = null, lastFilledSet = {}, lastScore = null, lastCombo = 0;
var bestAtStart = 0, bestCelebrated = false, boardElSeen = null;
var lastPlaceSfx = 0, lastClearSfx = 0, lastPopAt = 0;
var lastCurrencyText = {};

function popClass(el, cls) {
  if (!el || !fxScale()) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(function () { el.classList.remove(cls); }, 500);
}
function boardCenterPct() {
  var wrap = document.getElementById('boardWrap');
  if (!wrap || !wrap.getBoundingClientRect) return { x: 50, y: 50 };
  var r = wrap.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(100, (r.left + r.width / 2) / window.innerWidth * 100)),
    y: Math.max(0, Math.min(100, (r.top + r.height / 2) / window.innerHeight * 100))
  };
}
function checkBoard() {
  var board = document.getElementById('board');
  if (!board) { lastFilled = null; boardElSeen = null; return; }
  if (boardElSeen !== board) {
    boardElSeen = board;
    lastFilled = null; lastScore = null; bestCelebrated = false;
    var p = profile();
    bestAtStart = p ? Number(p.bestScore || 0) : 0;
  }
  var filledEls = board.querySelectorAll('.cell.filled');
  var set = {}, i, idx;
  for (i = 0; i < filledEls.length; i++) {
    idx = filledEls[i].getAttribute('data-i');
    if (idx != null) set[idx] = filledEls[i];
  }
  var count = filledEls.length;
  var info = null;
  try { info = window.BB_APP && window.BB_APP.getGameInfo && window.BB_APP.getGameInfo(); }
  catch (e) { info = null; }
  var score = info ? Number(info.score || 0) : null;
  var combo = info ? Number(info.combo || 0) : lastCombo;
  var now = Date.now();

  var addedKeys = Object.keys(set).filter(function (k) { return !lastFilledSet[k]; });
  var removedCount = Object.keys(lastFilledSet).filter(function (k) { return !set[k]; }).length;
  if (lastFilled != null && (addedKeys.length || removedCount)) {
    if (!removedCount) {
      /* 配置 */
      var added = count - lastFilled;
      if (now - lastPlaceSfx > 45) { sfxPlace(added); lastPlaceSfx = now; }
      if (fxScale()) {
        addedKeys.forEach(function (k) { popClass(set[k], 'bbfx-cell-hit'); });
        popClass(document.getElementById('boardWrap'), 'bbfx-board-pulse');
      }
    } else {
      /* 消去（ライン消しで埋まったマスが減る） */
      var clearedCells = Math.max(removedCount, lastFilled - count);
      if (now - lastClearSfx > 90) { sfxClear(combo, Math.max(1, Math.round(clearedCells / 8))); lastClearSfx = now; }
      if (fxScale()) {
        var c = boardCenterPct();
        var rarity = combo >= 8 ? 'UR' : combo >= 5 ? 'SSR' : combo >= 3 ? 'SR' : 'R';
        burstParticles(rarity, Math.min(90, 18 + clearedCells * 3 + combo * 4), c.x, c.y);
        popClass(document.getElementById('boardWrap'),
          combo >= 6 ? 'bbfx-board-shake' : 'bbfx-board-pulse');
        if (combo >= 3) {
          popClass(document.getElementById('comboBest'), 'bbfx-combo-pop');
          popClass(document.getElementById('statusLine'), 'bbfx-combo-pop');
        }
        if (combo >= 5) ring(rarity, 0);
      }
    }
  }
  if (score != null && lastScore != null && score > lastScore) {
    var tier = scoreGainTier(score - lastScore);
    if (now - lastPopAt > 120) {
      popClass(document.getElementById('scoreBig'), 'bbfx-count-pop');
      lastPopAt = now;
    }
    if (tier >= 2 && fxScale()) {
      var cc = boardCenterPct();
      burstParticles(tier >= 3 ? 'SSR' : 'SR', 26, cc.x, Math.max(8, cc.y - 18));
    }
    if (shouldCelebrateBest(bestAtStart, score, bestCelebrated)) {
      bestCelebrated = true;
      sfxBest();
      if (fxScale()) {
        var el = addNode('bbfx-best', '', 2000);
        if (el) el.textContent = 'ベストスコア更新！';
        confettiRain('SSR', 70);
        burstParticles('SSR', 70, 50, 36);
      }
    }
  }
  if (score != null && score === 0) bestCelebrated = false;
  lastFilled = count;
  lastFilledSet = set;
  if (score != null) lastScore = score;
  lastCombo = combo;
}
function checkCurrency() {
  var chips = document.querySelectorAll('.currency-chip,.m-cur-chip');
  for (var i = 0; i < chips.length; i++) {
    var key = chips[i].className + ':' + i;
    var txt = chips[i].textContent;
    if (lastCurrencyText[key] != null && lastCurrencyText[key] !== txt) {
      popClass(chips[i], 'bbfx-count-pop');
    }
    lastCurrencyText[key] = txt;
  }
}

/* ================= 全体監視 ================= */
var rafPending = false;
function scheduleCheck() {
  if (rafPending) return;
  rafPending = true;
  var run = function () {
    rafPending = false;
    try { checkBoard(); } catch (e) { /* 演出層は本体を止めない */ }
    try { checkCurrency(); } catch (e2) { /* noop */ }
  };
  if (window.requestAnimationFrame) window.requestAnimationFrame(run);
  else setTimeout(run, 16);
}
function scanAdded(node) {
  if (!node || node.nodeType !== 1) return;
  if (node.classList && node.classList.contains('chaos-fx')) watchChaos(node);
  if (node.querySelectorAll) {
    var chaos = node.querySelectorAll('.chaos-fx');
    for (var i = 0; i < chaos.length; i++) watchChaos(chaos[i]);
    var results = node.querySelectorAll('.gacha-results');
    for (var j = 0; j < results.length; j++) celebrateGachaResults(results[j]);
  }
  if (node.classList && node.classList.contains('gacha-results')) celebrateGachaResults(node);
}
function boot() {
  /* 最初の操作でAudioContextを用意（自動再生ポリシー対策） */
  document.addEventListener('pointerdown', function () { audio(); }, { passive: true });
  scanAdded(document.body);
  scheduleCheck();
  if (typeof MutationObserver === 'undefined') return;
  var mo = new MutationObserver(function (mutations) {
    var needCheck = false;
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      for (var j = 0; j < m.addedNodes.length; j++) scanAdded(m.addedNodes[j]);
      var t = m.target;
      if (t && t.closest && (t.closest('#board') || t.closest('#scoreBig') ||
          t.closest('.currency-chip') || t.closest('.m-cur-chip') || t.id === 'app')) {
        needCheck = true;
      }
    }
    if (needCheck) scheduleCheck();
  });
  mo.observe(document.body, { childList: true, subtree: true });
}
window.BB_GACHA_FX = {
  version: 1,
  pure: PURE,
  celebrate: function (rarity) {
    var r = normalizeRarity(rarity);
    sfxFanfare(r);
    burstParticles(r, particleCount(r, 1), 50, 42);
    confettiRain(r, confettiCount(r, 1));
    cutin(r); flash(r); ring(r, 60); shakeScreen(r);
  }
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
})();
