/* ブラストパズル 追加機能（features.js）
   既存ファイルには触れず、DOM注入＋window.BB_APP フック（あれば）＋
   localStorage の bbe_profile 読み取りで動く。Cloudflare版が本命で、
   GAS版でも壊れないよう、通信が要る機能は失敗時に静かに案内だけ出す。
   状態は bb_features_v1 の1キーに集約。報酬のみ・ペナルティなし。絵文字なし。 */
(function () {
'use strict';

/* ================= 純粋関数（テスト対象） ================= */
function hashStr(s) {
  var h = 2166136261;
  s = String(s == null ? '' : s);
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry(seed) {
  var a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function dateStr(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function parseDateStr(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function addDaysStr(s, n) {
  var d = parseDateStr(s); if (!d) return s;
  d.setDate(d.getDate() + n);
  return dateStr(d);
}
function daysBetween(a, b) {
  var da = parseDateStr(a), db = parseDateStr(b);
  if (!da || !db) return 0;
  return Math.round((db - da) / 86400000);
}
/* 訪問日リストから「今日（または昨日）まで続く連続日数」を数える */
function calcStreak(visitDays, today) {
  var set = {};
  (visitDays || []).forEach(function (d) { set[d] = 1; });
  var cursor = set[today] ? today : addDaysStr(today, -1);
  if (!set[cursor]) return 0;
  var n = 0;
  while (set[cursor]) { n++; cursor = addDaysStr(cursor, -1); }
  return n;
}
/* カレンダー表示用: 今日を末尾に days 日分のセル情報 */
function calendarDays(visitDays, today, days, bonusStreak, dailyBonusDate) {
  var set = {};
  (visitDays || []).forEach(function (d) { set[d] = 1; });
  /* 本体の連続ログイン（bonusStreak）からも訪問済みを補う */
  if (dailyBonusDate && bonusStreak > 0) {
    for (var k = 0; k < bonusStreak; k++) set[addDaysStr(dailyBonusDate, -k)] = 1;
  }
  var out = [];
  for (var i = days - 1; i >= 0; i--) {
    var ds = addDaysStr(today, -i);
    var d = parseDateStr(ds);
    out.push({
      date: ds, day: d ? d.getDate() : 0, month: d ? d.getMonth() + 1 : 0,
      dow: d ? d.getDay() : 0, visited: !!set[ds], isToday: ds === today
    });
  }
  return out;
}
/* 今日のルーレット: 8マス（重み付き）。報酬のみ、はずれなし */
var ROULETTE_SEGMENTS = [
  { label: 'コイン100', short: '100', kind: 'coin', amount: 100, weight: 22, color: '#42a5f5' },
  { label: 'コイン300', short: '300', kind: 'coin', amount: 300, weight: 16, color: '#7e57c2' },
  { label: 'エメラルド3', short: 'エメラルド3', kind: 'gem', amount: 3, weight: 14, color: '#26c6da' },
  { label: 'コイン500', short: '500', kind: 'coin', amount: 500, weight: 12, color: '#3ddc84' },
  { label: 'ハンマー1個', short: 'ハンマー', kind: 'item', itemId: 'item_hammer', amount: 1, weight: 12, color: '#ffb03a' },
  { label: 'エメラルド5', short: 'エメラルド5', kind: 'gem', amount: 5, weight: 9, color: '#ec407a' },
  { label: 'コイン1000', short: '1000', kind: 'coin', amount: 1000, weight: 8, color: '#ff8a3d' },
  { label: 'エメラルド10', short: 'エメラルド10', kind: 'gem', amount: 10, weight: 7, color: '#ffd83d' }
];
function roulettePick(r) {
  var total = 0, i;
  for (i = 0; i < ROULETTE_SEGMENTS.length; i++) total += ROULETTE_SEGMENTS[i].weight;
  var x = Math.max(0, Math.min(0.999999, Number(r) || 0)) * total;
  for (i = 0; i < ROULETTE_SEGMENTS.length; i++) {
    x -= ROULETTE_SEGMENTS[i].weight;
    if (x < 0) return i;
  }
  return ROULETTE_SEGMENTS.length - 1;
}
/* コンボ→盤面フレーム段階 */
function comboTier(combo) {
  combo = Number(combo) || 0;
  if (combo >= 25) return 5;
  if (combo >= 15) return 4;
  if (combo >= 10) return 3;
  if (combo >= 6) return 2;
  if (combo >= 3) return 1;
  return 0;
}
var COMBO_TIER_NAMES = ['', 'ブロンズフレーム', 'シルバーフレーム', 'ゴールドフレーム', 'プラチナフレーム', 'レインボーフレーム'];
/* 図鑑完成率の節目報酬 */
var COLLECTION_MILESTONES = [
  { pct: 10, coin: 500, gem: 3 }, { pct: 25, coin: 1000, gem: 5 },
  { pct: 50, coin: 2500, gem: 12 }, { pct: 75, coin: 5000, gem: 25 },
  { pct: 90, coin: 9000, gem: 45 }, { pct: 100, coin: 20000, gem: 100 }
];
/* ダンジョン分岐: 階ごとに決まる3ルート */
function branchRoutes(floor) {
  var f = Math.max(1, Number(floor) || 1);
  var rng = mulberry(hashStr('bbfeat-branch-' + f));
  var items = ['item_hammer', 'item_shuffle', 'item_bomb', 'item_junk_cleaner', 'item_combo_potion', 'item_rotate'];
  var itemId = items[Math.floor(rng() * items.length)];
  return [
    { key: 'safe', name: '安全ルート', desc: 'コイン' + (150 + f * 20) + 'とおじゃまクリーナー1個。落ち着いて進める道。',
      coin: 150 + f * 20, gem: 0, itemId: 'item_junk_cleaner', risk: '安全' },
    { key: 'treasure', name: '宝箱ルート', desc: 'アイテム1個とコイン' + (80 + f * 10) + '。何が出るかはお楽しみ。',
      coin: 80 + f * 10, gem: 0, itemId: itemId, risk: 'ふつう' },
    { key: 'danger', name: '危険ルート', desc: 'エメラルド' + (2 + Math.floor(f / 5)) + 'とコイン' + (300 + f * 30) + '。報酬は大きいが気を引き締めて。',
      coin: 300 + f * 30, gem: 2 + Math.floor(f / 5), itemId: null, risk: '危険' }
  ];
}
/* 連続ログインボーナス（app.js のデイリーボーナスと同じ式） */
function loginBonusReward(streak) {
  var n = Math.max(1, Number(streak) || 1);
  return { coin: 150 + Math.min(n - 1, 6) * 25, gem: 3 + (n % 3 === 0 ? 2 : 0) + (n % 7 === 0 ? 5 : 0) };
}
/* 次の節目（7日ごと） */
function nextLoginMilestone(streak) {
  var n = Math.max(0, Number(streak) || 0);
  return (Math.floor(n / 7) + 1) * 7;
}
function applyReplayChange(board, chg) {
  if (!Array.isArray(chg)) return board;
  for (var i = 0; i < chg.length; i++) {
    var p = chg[i];
    if (p && p[0] >= 0 && p[0] < 64) board[p[0]] = Number(p[1]) || 0;
  }
  return board;
}

var PURE = {
  hashStr: hashStr, mulberry: mulberry, dateStr: dateStr, addDaysStr: addDaysStr,
  daysBetween: daysBetween, calcStreak: calcStreak, calendarDays: calendarDays,
  ROULETTE_SEGMENTS: ROULETTE_SEGMENTS, roulettePick: roulettePick,
  comboTier: comboTier, COLLECTION_MILESTONES: COLLECTION_MILESTONES,
  branchRoutes: branchRoutes, loginBonusReward: loginBonusReward,
  nextLoginMilestone: nextLoginMilestone, applyReplayChange: applyReplayChange
};
if (typeof module !== 'undefined' && module.exports) module.exports = PURE;
if (typeof globalThis !== 'undefined') globalThis.BB_FEATURES = PURE;
if (typeof document === 'undefined') return;

/* ================= 状態 ================= */
var STORE_KEY = 'bb_features_v1';
var PROFILE_KEY = 'bbe_profile';
var PLAYER_KEY = 'bbe_player_id';
function defaultState() {
  return {
    v: 1, lastVisit: '', visitDays: [],
    roulette: { date: '', index: -1, granted: false },
    welcomeBack: { forDate: '', gap: 0, claimed: false },
    collectionClaimed: {}, outfits: [],
    replay: null,
    dungeon: { routeForFloor: 0, modifier: null },
    lastResult: null
  };
}
var S = defaultState();
function loadState() {
  try {
    var raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      var base = defaultState();
      Object.keys(base).forEach(function (k) { if (raw[k] !== undefined) base[k] = raw[k]; });
      S = base;
    }
  } catch (e) { /* 壊れていたら初期化して続行 */ }
}
var saveTimer = null;
function tabBlocked() { try { return !!(window.BB_TAB_LOCK && window.BB_TAB_LOCK.blocked && window.BB_TAB_LOCK.blocked()); } catch (e) { return false; } }
function saveState() {
  if (tabBlocked()) return;
  if (saveTimer) return;
  saveTimer = setTimeout(function () {
    saveTimer = null;
    if (tabBlocked()) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* 容量超過は無視 */ }
  }, 60);
}
function saveStateNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (tabBlocked()) return;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* noop */ }
}

/* ================= 本体との連携（フック優先・なければフォールバック） ================= */
function app() { return (typeof window !== 'undefined' && window.BB_APP) || null; }
function callHook(names, args) {
  var a = app(); if (!a) return { ok: false };
  for (var i = 0; i < names.length; i++) {
    if (typeof a[names[i]] === 'function') {
      try { return { ok: true, value: a[names[i]].apply(a, args || []) }; }
      catch (e) { return { ok: false, error: e }; }
    }
  }
  return { ok: false };
}
function readLocalProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null'); } catch (e) { return null; }
}
function getProfile() {
  var r = callHook(['getProfile', 'profile', 'getP']);
  if (r.ok && r.value && typeof r.value === 'object') return r.value;
  var a = app();
  if (a && a.P && typeof a.P === 'object') return a.P;
  if (a && a.profile && typeof a.profile === 'object') return a.profile;
  return readLocalProfile();
}
function hasLiveProfile() {
  var r = callHook(['getProfile', 'profile', 'getP']);
  if (r.ok && r.value && typeof r.value === 'object') return true;
  var a = app();
  return !!(a && ((a.P && typeof a.P === 'object') || (a.profile && typeof a.profile === 'object')));
}
function saveProfile(profile) {
  var r = callHook(['save', 'saveProfile', 'saveLocal']);
  if (r.ok) return true;
  if (profile && !hasLiveProfile()) {
    try {
      profile.updatedAt = Date.now();
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
      return true;
    } catch (e) { return false; }
  }
  return false;
}
function emit(name, detail) {
  try { document.dispatchEvent(new CustomEvent('bb-features:' + name, { detail: detail || {} })); } catch (e) { /* noop */ }
}
/* 通貨・アイテム付与。フックがあればそれを使い、なければプロフィールを直接書き換える */
function grantReward(reward) {
  reward = reward || {};
  var coin = Math.max(0, Math.floor(Number(reward.coin) || 0));
  var gem = Math.max(0, Math.floor(Number(reward.gem) || 0));
  var itemId = reward.itemId || null;
  var itemCount = Math.max(0, Math.floor(Number(reward.itemCount) || (itemId ? 1 : 0)));
  var done = false;
  var r = callHook(['addCurrency', 'grant', 'addReward', 'giveReward'],
    [{ coin: coin, gem: gem, itemId: itemId, itemCount: itemCount }]);
  if (r.ok) done = true;
  if (!done && (coin || gem)) {
    var r2 = callHook(['addCoins'], [coin]);
    var r3 = callHook(['addGems'], [gem]);
    if (r2.ok || r3.ok) done = true;
  }
  if (!done || itemId) {
    var p = getProfile();
    if (p) {
      if (!done) {
        p.coins = Number(p.coins || 0) + coin;
        p.gems = Number(p.gems || 0) + gem;
        if (p.stats) {
          p.stats.coinsEarned = Number(p.stats.coinsEarned || 0) + coin;
          p.stats.gemsEarned = Number(p.stats.gemsEarned || 0) + gem;
        }
      }
      if (itemId) {
        if (!p.items || typeof p.items !== 'object') p.items = {};
        /* フックで通貨だけ入った場合もアイテムはここで足す（二重付与を避けるため
           addCurrency が itemId を処理したかは分からないので、フック成功時は
           アイテムを足さない。フック側で処理してもらう前提） */
        if (!r.ok) p.items[itemId] = Number(p.items[itemId] || 0) + itemCount;
      }
      saveProfile(p);
      done = true;
    }
  }
  emit('grant', { coin: coin, gem: gem, itemId: itemId, itemCount: itemCount });
  return done;
}
function toast(msg, ms) {
  var r = callHook(['toast', 'showToast'], [msg, ms || 2800]);
  if (r.ok) return;
  var root = document.getElementById('bbfeatToasts');
  if (!root) {
    root = document.createElement('div');
    root.id = 'bbfeatToasts';
    root.className = 'bbfeat-toasts';
    document.body.appendChild(root);
  }
  var el = document.createElement('div');
  el.className = 'bbfeat-toast';
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(function () { el.classList.add('out'); }, ms || 2800);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, (ms || 2800) + 400);
  while (root.children.length > 3) root.removeChild(root.firstChild);
}
function navigate(screenName) {
  var r = callHook(['navigate', 'show', 'go', 'openScreen'], [screenName]);
  if (r.ok) return true;
  var btn = document.querySelector('[data-act="nav"][data-arg="' + screenName + '"]') ||
    document.querySelector('[data-act="mtab"][data-arg="' + screenName + '"]');
  if (btn) { btn.click(); return true; }
  emit('navigate', { screen: screenName });
  return false;
}
function copyText(text, label) {
  function done() { toast((label || 'テキスト') + 'をコピーしたよ'); }
  function fallback() {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      done();
    } catch (e) { toast((label || '') + '：' + text, 4200); }
  }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(fallback);
  } else fallback();
}
function shareText(text, title) {
  if (navigator.share) {
    navigator.share({ title: title || 'ブラストパズル', text: text }).catch(function () { /* キャンセルは無視 */ });
    return true;
  }
  copyText(text, '共有文');
  return false;
}
function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  catch (e) { return false; }
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function fmt(n) { return Math.floor(Number(n) || 0).toLocaleString('ja-JP'); }
function ico(name, size) {
  try { if (typeof window.ICO === 'function') return window.ICO(name, size || 20); } catch (e) { /* noop */ }
  return '';
}
function data() { return window.BB_DATA || {}; }
/* v45: 旧6カテゴリ（背景・称号・フォント・BGM・エフェクト・盤面フレーム）は概念ごと廃止 */
var CATS = [
  { key: 'skin', label: 'スキン', data: 'SKINS' },
  { key: 'icon', label: 'アイコン', data: 'ICONS' },
  { key: 'frame', label: 'フレーム', data: 'FRAMES' },
  { key: 'nameplate', label: 'ネームプレート', data: 'NAMEPLATES' }
];
function catItems(key) {
  var c = null;
  CATS.forEach(function (x) { if (x.key === key) c = x; });
  var list = c ? data()[c.data] : null;
  return Array.isArray(list) ? list : [];
}
function itemName(cat, id) {
  var list = cat === 'item' ? (data().ITEMS || []) : catItems(cat);
  for (var i = 0; i < list.length; i++) {
    if (String(list[i].id) === String(id)) return list[i];
  }
  return null;
}
function safe(fn, label) {
  try { return fn(); } catch (e) {
    try { console.warn('[bb-features] ' + (label || '') + ' failed', e); } catch (e2) { /* noop */ }
    return undefined;
  }
}

/* ================= 自前モーダル ================= */
var modalStack = [];
function openFeatureModal(html, opts) {
  opts = opts || {};
  closeFeatureModal();
  var back = document.createElement('div');
  back.className = 'bbfeat-modal-backdrop';
  back.innerHTML = '<div class="bbfeat-modal' + (opts.wide ? ' wide' : '') + (opts.cls ? ' ' + opts.cls : '') + '" role="dialog" aria-modal="true">' +
    '<button type="button" class="bbfeat-modal-close" aria-label="閉じる">×</button>' + html + '</div>';
  document.body.appendChild(back);
  modalStack.push(back);
  back.querySelector('.bbfeat-modal-close').addEventListener('click', function () { closeFeatureModal(); });
  back.addEventListener('pointerdown', function (ev) {
    if (ev.target === back && !opts.sticky) closeFeatureModal();
  });
  var first = back.querySelector('.bbfeat-btn.primary, .bbfeat-modal-close');
  if (first) { try { first.focus(); } catch (e) { /* noop */ } }
  return back;
}
function closeFeatureModal() {
  var back = modalStack.pop();
  if (back && back.parentNode) back.parentNode.removeChild(back);
  if (spectateTimer) { clearInterval(spectateTimer); spectateTimer = null; }
  if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
}
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape' && modalStack.length) {
    /* v41: デイリーハブが開いていたら状態も片付けて完了コールバックを呼ぶ */
    var hs = hubState;
    if (hs && hs.back && modalStack[modalStack.length - 1] === hs.back) {
      hubState = null;
      closeFeatureModal();
      if (typeof hs.onDone === 'function') { try { hs.onDone(); } catch (eHd) { /* noop */ } }
      try { updateRouletteBadges(); } catch (eRb) { /* noop */ }
      return;
    }
    closeFeatureModal();
  }
});
function rewardText(r) {
  var parts = [];
  if (r.coin) parts.push('コイン' + fmt(r.coin));
  if (r.gem) parts.push('エメラルド' + fmt(r.gem));
  if (r.itemId) {
    var it = itemName('item', r.itemId);
    parts.push((it ? it.name : r.itemId) + '×' + (r.itemCount || 1));
  }
  return parts.join('＋') || 'なし';
}
function confettiLite(host, n) {
  if (reducedMotion()) return;
  var colors = ['#ff5252', '#ffd83d', '#3ddc84', '#42a5f5', '#ec407a', '#7e57c2'];
  var layer = document.createElement('div');
  layer.className = 'bbfeat-confetti';
  for (var i = 0; i < (n || 36); i++) {
    var p = document.createElement('i');
    p.style.left = (Math.random() * 100) + '%';
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = (Math.random() * 0.35) + 's';
    p.style.transform = 'rotate(' + Math.floor(Math.random() * 360) + 'deg)';
    layer.appendChild(p);
  }
  (host || document.body).appendChild(layer);
  setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 2600);
}

/* ================= 画面判定 ================= */
function currentScreen() {
  var q = function (s) { return document.querySelector(s); };
  if (q('#boardWrap') && q('.play')) return 'play';
  if (q('.room-code') || q('.spinner')) return 'onlineWait';
  if (q('.gacha-layout') || q('.banner-hero')) return 'gacha';
  if (q('.versus-explain') || q('.cpu-list')) return 'versus';
  if (q('.mission-sec-head') || q('.mission-list')) return 'missions';
  if (q('.coll-layout') || q('.m-shop-wrap') || q('.m-cat-rail') || q('.coll-main')) return 'shop';
  if (q('.mhome') || q('.home-grid')) return 'home';
  if (q('.stats-extra') || q('.stat-tiles')) return 'stats';
  if (q('.daily-hero')) return 'daily';
  return '';
}
function hudModeText() {
  var el = document.getElementById('hudMode');
  return el ? el.textContent.trim() : '';
}
function parseNumberText(el) {
  if (!el) return 0;
  var m = String(el.textContent || '').replace(/,/g, '').match(/\d+/);
  return m ? Number(m[0]) : 0;
}

/* ================= ホーム導線・記録タブ: たのしみへの入口 ================= */
function rouletteAvailable() { return S.roulette.date !== dateStr(); }
function currentStreak(today) {
  today = today || dateStr();
  var p = getProfile() || {};
  return Math.max(calcStreak(S.visitDays, today),
    (p.dailyBonusDate === today || p.dailyBonusDate === addDaysStr(today, -1)) ? Number(p.bonusStreak || 0) : 0);
}
function audioUnlock() {
  try {
    var A = window.BB_AUDIO; if (!A) return;
    if (typeof A.init === 'function') A.init();
    if (typeof A.resume === 'function') A.resume();
  } catch (e) { /* noop */ }
}
function featureAudio(name) {
  try {
    var A = window.BB_AUDIO; if (!A || typeof A[name] !== 'function') return;
    var p = getProfile() || {};
    var cat = 'ui';
    if (/rainbow|gacha/.test(name)) cat = 'gacha';
    else if (name === 'winJingle' || name === 'allClear' || name === 'place' || name === 'clear') cat = 'game';
    if (p.settings && p.settings.se && p.settings.se[cat] === false) return;
    audioUnlock();
    A[name].apply(A, Array.prototype.slice.call(arguments, 1));
  } catch (e) { /* noop */ }
}
function updateRouletteBadges() {
  /* v43: ヘッダーのルーレットボタンは撤去した（ハブ内のルーレットはそのまま） */
  var streak = currentStreak();
  Array.prototype.forEach.call(document.querySelectorAll('.bbfeat-nav-btn.calendar .bbfeat-nav-lbl, .bbfeat-mchip[data-bbfeat="calendar"] .bbfeat-chip-lbl'), function (el) {
    el.textContent = '連続' + streak + '日';
  });
  var stTier = streakTierOf(streak);
  Array.prototype.forEach.call(document.querySelectorAll('.bbfeat-nav-btn.calendar, .bbfeat-mchip[data-bbfeat="calendar"]'), function (el) {
    el.classList.remove('tier-orange', 'tier-crimson', 'tier-gold');
    el.classList.add('tier-' + stTier);
  });
}
function streakTierOf(n) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  if (n >= 10 && n % 10 === 0) return 'gold';
  if (n >= 5 && n % 5 === 0) return 'crimson';
  return 'orange';
}
function topNavShortcutsHTML() {
  var streak = currentStreak();
  /* v43: ヘッダーの「ルーレット」ボタンは削除（ルーレットはログイン時のデイリーハブ内で回せる） */
  return '<div class="bbfeat-nav-shortcuts" data-bbfeat-panel="shortcuts">' +
    '<button type="button" class="bbfeat-nav-btn calendar tier-' + streakTierOf(streak) + '" data-bbfeat="calendar" aria-label="ログインカレンダー" title="ログインカレンダー">' +
     ico('flame', 19) + '<span class="bbfeat-nav-lbl">連続' + streak + '日</span></button>' +
   '</div>';
}
function homeChipsShortcutsHTML() {
  var streak = currentStreak();
  /* v43: ルーレットのチップは削除（連続日数チップだけ残す） */
  return '<button type="button" class="mchip bbfeat-mchip tier-' + streakTierOf(streak) + '" data-bbfeat="calendar">' + ico('flame', 18) + '<span class="bbfeat-chip-lbl">連続' + streak + '日</span></button>';
}
function injectHomeShortcuts() {
  if (currentScreen() !== 'home') return;
  /* PC: 上部ナビの右（通貨の手前）にコンパクトな専用ボタンを置く（高さを増やさない） */
  var nav = document.querySelector('.topnav');
  if (nav && !nav.querySelector('[data-bbfeat-panel="shortcuts"]')) {
    var wrap = document.createElement('div');
    wrap.innerHTML = topNavShortcutsHTML();
    var navCur = nav.querySelector('.nav-cur');
    if (navCur && navCur.parentNode === nav) nav.insertBefore(wrap.firstChild, navCur);
    else nav.appendChild(wrap.firstChild);
  }
  /* スマホ: 横スクロールのクイックチップ列に追加（縦の高さを取らない） */
  var chips = document.querySelector('.mhome .mchips');
  if (chips && !chips.querySelector('[data-bbfeat-panel="shortcuts"]')) {
    var holder = document.createElement('span');
    holder.className = 'bbfeat-chip-inline';
    holder.setAttribute('data-bbfeat-panel', 'shortcuts');
    holder.style.display = 'contents';
    holder.innerHTML = homeChipsShortcutsHTML();
    /* 横スクロール列の先頭に追加（最初から見えて、ホームの高さは増やさない） */
    if (chips.firstChild) chips.insertBefore(holder, chips.firstChild);
    else chips.appendChild(holder);
  }
}
function statsPanelHTML() {
  var streak = currentStreak();
  var avail = rouletteAvailable();
  function btn(act, icon, label, sub, badge) {
    return '<button type="button" class="bbfeat-home-btn bbfeat-stat-btn" data-bbfeat="' + act + '">' +
      '<span class="bbfeat-home-ico">' + ico(icon, 22) + '</span>' +
      '<span class="bbfeat-home-txt"><b>' + label + '</b><small>' + sub + '</small></span>' +
      (badge ? '<span class="bbfeat-badge">' + badge + '</span>' : '') + '</button>';
  }
  return '<div class="bbfeat-panel bbfeat-stats-panel" data-bbfeat-panel="stats">' +
    '<div class="bbfeat-panel-head"><b>' + ico('sparkle', 18) + 'たのしみ・記録</b></div>' +
    '<div class="bbfeat-home-grid bbfeat-stats-grid">' +
    btn('roulette', 'dice', '今日のルーレット', avail ? '1日1回まわせるよ' : '今日は回し済み', avail ? '!' : '') +
    btn('calendar', 'calendar', 'ログインカレンダー', streak + '日連続ログイン中', '') +
    btn('replay', 'play', 'リプレイ再生', S.replay ? '前回のソロを見返す' : 'ソロを遊ぶと記録されるよ', '') +
    '</div></div>';
}
function injectStatsPanel() {
  if (currentScreen() !== 'stats') return;
  if (document.querySelector('[data-bbfeat-panel="stats"]')) return;
  var wrap = document.createElement('div');
  wrap.innerHTML = statsPanelHTML();
  var isPhone = (window.matchMedia && window.matchMedia('(max-width:759px)').matches) || document.querySelector('.mhome');
  var mScroll = document.getElementById('mScroll');
  if (isPhone && mScroll) {
    /* スマホの記録タブは先頭に大きなランキングが来るので、いちばん上に置く */
    if (mScroll.firstChild) mScroll.insertBefore(wrap.firstChild, mScroll.firstChild);
    else mScroll.appendChild(wrap.firstChild);
    return;
  }
  var host = document.querySelector('.stats-extra') || document.querySelector('.stat-tiles') ||
    document.querySelector('#app .status-card');
  if (!host || !host.parentNode) return;
  host.parentNode.insertBefore(wrap.firstChild, host.nextSibling);
}
function rewardChipsHTML(r, big) {
  var cls = big ? 'bbf-reward-chip big' : 'bbf-reward-chip';
  var out = '';
  if (r && r.coin) out += '<span class="' + cls + ' coin">' + ico('coin', big ? 24 : 17) + '<b>+' + fmt(r.coin) + '</b></span>';
  if (r && r.gem) out += '<span class="' + cls + ' gem">' + ico('gem', big ? 24 : 17) + '<b>+' + fmt(r.gem) + '</b></span>';
  if (r && r.itemId) {
    var it = itemName('item', r.itemId);
    out += '<span class="' + cls + ' item">' + ico('hammer', big ? 24 : 17) + '<b>' + esc(it ? it.name : r.itemId) + '</b></span>';
  }
  return out;
}

/* ================= 今日のルーレット（v36 超豪華版） ================= */
function hexShade(hex, pct) {
  var m = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return hex;
  var n = parseInt(m[1], 16);
  var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  function mix(c) {
    var target = pct >= 0 ? 255 : 0;
    var t = Math.abs(pct) / 100;
    return Math.max(0, Math.min(255, Math.round(c + (target - c) * t)));
  }
  function h2(c) { return ('0' + c.toString(16)).slice(-2); }
  return '#' + h2(mix(r)) + h2(mix(g)) + h2(mix(b));
}
function rouletteSegGradient() {
  var n = ROULETTE_SEGMENTS.length, seg = 360 / n, stops = [];
  ROULETTE_SEGMENTS.forEach(function (s, i) {
    var a0 = i * seg, a1 = (i + 1) * seg;
    var light = hexShade(s.color, 26), dark = hexShade(s.color, -26);
    stops.push(light + ' ' + a0.toFixed(2) + 'deg');
    stops.push(s.color + ' ' + (a0 + seg * 0.26).toFixed(2) + 'deg');
    stops.push(dark + ' ' + (a0 + seg * 0.5).toFixed(2) + 'deg');
    stops.push(s.color + ' ' + (a0 + seg * 0.76).toFixed(2) + 'deg');
    stops.push(light + ' ' + a1.toFixed(2) + 'deg');
  });
  return 'conic-gradient(from 0deg,' + stops.join(',') + ')';
}
function rouletteItemIcon(seg) { return seg.kind === 'coin' ? 'coin' : (seg.kind === 'gem' ? 'gem' : 'hammer'); }
function wheelLabelsHTML() {
  var seg = 360 / ROULETTE_SEGMENTS.length;
  return ROULETTE_SEGMENTS.map(function (s, i) {
    return '<span class="bbf-seg-lbl" style="--a:' + (i * seg + seg / 2) + 'deg">' +
      '<span class="bbf-seg-in">' + ico(rouletteItemIcon(s), 20) + '<b>' + esc(s.short) + '</b></span></span>';
  }).join('');
}
function wheelBulbsHTML(n) {
  var out = '';
  for (var i = 0; i < n; i++) out += '<i class="bbf-bulb" style="--i:' + i + '"></i>';
  return out;
}
function wheelResultHTML(index) {
  var s = ROULETTE_SEGMENTS[index];
  var jackpot = s.kind === 'coin' ? s.amount >= 1000 : (s.kind === 'gem' ? s.amount >= 5 : false);
  return '<div class="bbf-result-card' + (jackpot ? ' jackpot' : '') + '">' +
    '<div class="bbf-res-rays" aria-hidden="true"></div>' +
    '<div class="bbf-res-kicker">' + (jackpot ? 'JACKPOT!!' : 'あたり！') + '</div>' +
    '<div class="bbf-res-ico">' + ico(rouletteItemIcon(s), 48) + '</div>' +
    '<div class="bbf-res-label">' + esc(s.label) + '</div>' +
    '<div class="bbf-res-sub">' + (s.kind === 'item' ? 'アイテムが当たったよ！' : 'をゲットしたよ！') + '</div>' +
    '<div class="bbf-res-note">' + ico('calendar', 14) + '次のルーレットは明日また回せるよ</div>' +
    '</div>';
}
function grantRouletteResult() {
  if (S.roulette.granted || S.roulette.index < 0) return;
  var s = ROULETTE_SEGMENTS[S.roulette.index];
  S.roulette.granted = true;
  saveStateNow();
  grantReward({ coin: s.kind === 'coin' ? s.amount : 0, gem: s.kind === 'gem' ? s.amount : 0,
    itemId: s.kind === 'item' ? s.itemId : null, itemCount: s.kind === 'item' ? s.amount : 0 });
  toast('ルーレット：' + s.label + 'を受け取ったよ');
  updateRouletteBadges();
}
function openRoulette() {
  var today = dateStr();
  var already = S.roulette.date === today;
  var pending = already && !S.roulette.granted && S.roulette.index >= 0;
  var done = already && S.roulette.granted && S.roulette.index >= 0;
  var segCount = ROULETTE_SEGMENTS.length;
  var seg = 360 / segCount;
  var initialRot = done ? ((360 - (S.roulette.index * seg + seg / 2)) % 360) : 0;
  var back = openFeatureModal(
    '<div class="bbf-roulette-modal">' +
    '<h2 class="bbfeat-h bbf-rl-title">' + ico('dice', 26) + '今日のルーレット</h2>' +
    '<p class="bbfeat-sub bbf-rl-sub">1日1回、はずれなし。何が出るかな？</p>' +
    '<div class="bbf-wheel-stage">' +
      '<div class="bbf-wheel-aura" aria-hidden="true"></div>' +
      '<div class="bbf-wheel-frame" id="bbfeatFrame">' +
        '<div class="bbf-bulbs" aria-hidden="true">' + wheelBulbsHTML(28) + '</div>' +
        '<div class="bbf-wheel" id="bbfeatWheel" style="background:' + rouletteSegGradient() + '">' +
          wheelLabelsHTML() +
          '<div class="bbf-wheel-sheen" aria-hidden="true"></div>' +
          '<div class="bbf-wheel-hub">' + ico('cube_classic', 30) + '<span>GO</span></div>' +
        '</div>' +
        '<div class="bbf-pointer" aria-hidden="true">' +
          '<svg viewBox="0 0 60 80"><defs><linearGradient id="bbfPtrG" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="#fff6c2"/><stop offset=".45" stop-color="#ffd83d"/><stop offset="1" stop-color="#e08a00"/></linearGradient></defs>' +
          '<path d="M30 78 4 30 14 8h32l10 22z" fill="url(#bbfPtrG)" stroke="#fff3b0" stroke-width="3"/>' +
          '<path d="M30 78 14 34h32z" fill="#b35a00" opacity=".5"/><circle cx="30" cy="24" r="7" fill="#fff6c2" opacity=".85"/></svg>' +
        '</div>' +
      '</div>' +
      '<div class="bbf-wheel-flash" id="bbfeatWheelFlash" aria-hidden="true"></div>' +
    '</div>' +
    '<div class="bbf-wheel-result" id="bbfeatWheelResult">' +
      (pending ? '前回の結果：' + esc(ROULETTE_SEGMENTS[S.roulette.index].label) + '（未受取）'
        : already ? (done ? '' : '今日はもう回したよ。また明日！') : '') +
    '</div>' +
    '<div class="bbfeat-actions bbf-rl-actions">' +
      (pending ? '<button type="button" class="bbfeat-btn primary bbf-spin-btn" id="bbfeatWheelClaim">' + ico('gift', 20) + '受け取る</button>'
        : !already ? '<button type="button" class="bbfeat-btn primary bbf-spin-btn" id="bbfeatWheelSpin">' + ico('dice', 20) + 'まわす！</button>'
        : '<button type="button" class="bbfeat-btn primary" id="bbfeatWheelDone2">' + ico('check', 20) + 'やった！</button>') +
      (pending ? '<button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button>' : '') +
    '</div>' +
    '</div>',
    { cls: 'bbf-roulette-dialog' });
  var modal = back.querySelector('.bbfeat-modal');
  var frameEl = back.querySelector('#bbfeatFrame');
  var wheel = back.querySelector('#bbfeatWheel');
  var resultEl = back.querySelector('#bbfeatWheelResult');
  var flashEl = back.querySelector('#bbfeatWheelFlash');
  wheel.style.transform = 'rotate(' + initialRot + 'deg)';
  Array.prototype.forEach.call(back.querySelectorAll('[data-bbfeat-close]'), function (b) { b.addEventListener('click', closeFeatureModal); });
  var done2 = back.querySelector('#bbfeatWheelDone2');
  if (done2) done2.addEventListener('click', closeFeatureModal);

  function showResult(index, opts) {
    opts = opts || {};
    modal.classList.add('landed');
    frameEl.classList.add('won');
    resultEl.innerHTML = wheelResultHTML(index);
    resultEl.classList.add('show');
    if (!opts.silent) {
      if (flashEl) { flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go'); }
      confettiLite(modal, 90);
      try { if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate([30, 40, 80, 40, 120]); } catch (eVib) { /* noop */ }
    }
    var actions = back.querySelector('.bbf-rl-actions');
    if (actions) {
      actions.innerHTML = '<button type="button" class="bbfeat-btn primary" id="bbfeatWheelDone">' + ico('check', 20) + 'やった！</button>';
      var doneBtn = back.querySelector('#bbfeatWheelDone');
      if (doneBtn) doneBtn.addEventListener('click', closeFeatureModal);
    }
    updateRouletteBadges();
  }
  if (done) showResult(S.roulette.index, { silent: true });
  var claimBtn0 = back.querySelector('#bbfeatWheelClaim');
  if (claimBtn0) claimBtn0.addEventListener('click', function () {
    grantRouletteResult();
    featureAudio('rouletteLand'); featureAudio('winJingle');
    showResult(S.roulette.index, { silent: false });
  });
  var spinBtn = back.querySelector('#bbfeatWheelSpin');
  if (spinBtn && !already) {
    spinBtn.addEventListener('click', function () {
      if (spinBtn.disabled) return;
      spinBtn.disabled = true;
      audioUnlock();
      var index = roulettePick(Math.random());
      S.roulette = { date: today, index: index, granted: false };
      saveStateNow();
      updateRouletteBadges();
      var targetCenter = index * seg + seg / 2;
      var startRot = 0;
      var delta = ((360 - targetCenter) - startRot) % 360;
      if (delta < 0) delta += 360;
      delta += 360 * (reducedMotion() ? 0 : 6);
      var dur = reducedMotion() ? 140 : 4900;
      var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
      frameEl.classList.add('spinning');
      modal.classList.add('spinning');
      resultEl.textContent = '回転中…';
      resultEl.classList.remove('show');
      var lastSeg = -1;
      var s0 = ROULETTE_SEGMENTS[index];
      var jack = (s0.kind === 'coin' && s0.amount >= 1000) || (s0.kind === 'gem' && s0.amount >= 5);
      function ease(t) { return 1 - Math.pow(1 - t, 5); }
      function step(now) {
        var p = Math.min(1, (now - t0) / dur);
        var e = ease(p);
        var ang = startRot + delta * e;
        wheel.style.transform = 'rotate(' + ang + 'deg)';
        var ptr = ((360 - (ang % 360)) % 360 + 360) % 360;
        var si = Math.floor(ptr / seg) % segCount;
        if (si !== lastSeg) {
          lastSeg = si;
          featureAudio('rouletteTick', Math.round((now - t0)));
          var bulbs = frameEl.querySelectorAll('.bbf-bulb');
          var bi = Math.round(ptr / seg) % Math.max(1, bulbs.length);
          Array.prototype.forEach.call(bulbs, function (b, k) { b.classList.toggle('hot', k === bi); });
        }
        if (p < 1) {
          if (window.requestAnimationFrame) requestAnimationFrame(step); else setTimeout(function () { step(getNow()); }, 16);
        } else {
          wheel.style.transform = 'rotate(' + ((360 - targetCenter) % 360) + 'deg)';
          frameEl.classList.remove('spinning');
          modal.classList.remove('spinning');
          grantRouletteResult();
          featureAudio('rouletteLand');
          if (jack) setTimeout(function () { featureAudio('rainbowFanfare'); }, 180);
          else setTimeout(function () { featureAudio('winJingle'); }, 220);
          showResult(index, { silent: false });
        }
      }
      function getNow() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
      if (window.requestAnimationFrame) requestAnimationFrame(step); else setTimeout(function () { step(t0); }, 16);
    });
  }
}

/* ================= ログインカレンダー（v36 豪華版） ================= */
function calendarDayRuns(visitDays) {
  var set = {};
  (visitDays || []).forEach(function (d) { set[d] = 1; });
  var p = getProfile() || {};
  if (p.dailyBonusDate && p.bonusStreak > 0) {
    for (var k = 0; k < Number(p.bonusStreak); k++) set[addDaysStr(p.dailyBonusDate, -k)] = 1;
  }
  var counts = {};
  Object.keys(set).sort().forEach(function (d) {
    var prev = addDaysStr(d, -1);
    counts[d] = (counts[prev] || 0) + 1;
  });
  return counts;
}
function claimLoginBonusFromCalendar() {
  var p = getProfile(); if (!p) { toast('プロフィールを読めなかったよ'); return null; }
  var today = dateStr();
  if (p.dailyBonusDate === today) {
    return { already: true, streak: Number(p.bonusStreak || 1), reward: loginBonusReward(Number(p.bonusStreak || 1)) };
  }
  var y = addDaysStr(today, -1);
  var streak = (p.dailyBonusDate === y) ? (Number(p.bonusStreak || 0) + 1) : 1;
  p.bonusStreak = streak;
  p.dailyBonusDate = today;
  if (!p.stats) p.stats = {};
  p.stats.loginDays = Number(p.stats.loginDays || 0) + 1;
  p.stats.dailyBonus = Number(p.stats.dailyBonus || 0) + 1;
  var r = loginBonusReward(streak);
  if (S.visitDays.indexOf(today) < 0) S.visitDays.push(today);
  S.lastVisit = today;
  saveStateNow();
  callHook(['save']);
  grantReward(r);
  return { already: false, streak: streak, reward: r };
}
function openCalendar(days, opts) {
  opts = opts || {};
  var arrival = opts.arrival || null;
  var arrivalDoneFired = false;
  function fireArrivalDone() {
    if (arrivalDoneFired) return;
    arrivalDoneFired = true;
    if (typeof opts.onDone === 'function') { try { opts.onDone(); } catch (eDone) { /* noop */ } }
  }
  days = days === 30 ? 30 : 7;
  var today = dateStr();
  var p = getProfile() || {};
  var todayClaimed = p.dailyBonusDate === today;
  var streak = currentStreak(today);
  var nextM = nextLoginMilestone(streak);
  var toNext = Math.max(0, nextM - streak);
  var cyclePos = streak % 7;
  var milestonePct = (streak > 0 && cyclePos === 0) ? 100 : Math.round(cyclePos / 7 * 100);
  var previewStreak = todayClaimed ? Number(p.bonusStreak || streak || 1)
    : ((p.dailyBonusDate === addDaysStr(today, -1)) ? Number(p.bonusStreak || 0) + 1 : 1);
  var preview = loginBonusReward(previewStreak);
  var runs = calendarDayRuns(S.visitDays);
  var cells = calendarDays(S.visitDays, today, days, Number(p.bonusStreak || 0), p.dailyBonusDate || '');
  var dow = ['日', '月', '火', '水', '木', '金', '土'];
  var cellsHTML = cells.map(function (c) {
    var run = runs[c.date] || 0;
    var milestone = c.visited && run > 0 && (run % 7 === 0);
    var isToday = c.isToday;
    var cls = 'bbf-cal-cell' + (c.visited ? ' visited' : '') + (isToday ? ' today' : '') +
      (milestone ? ' milestone' : '') + (isToday && todayClaimed ? ' claimed' : '') + (isToday && !todayClaimed ? ' claimable' : '');
    var body = '';
    if (isToday && !todayClaimed) body = '<span class="bc-gift">' + ico('gift', 22) + '</span><span class="bc-tag">受取る!</span>';
    else if (milestone) body = '<span class="bc-stamp rare">' + ico('crown', 18) + '</span><span class="bc-tag">' + run + '日目</span>';
    else if (c.visited) body = '<span class="bc-stamp">' + ico('check', 16) + '</span><span class="bc-tag">' + run + '日目</span>';
    else body = '<span class="bc-empty"></span>';
    return '<div class="' + cls + '">' +
      '<small class="bc-date">' + c.month + '/' + c.day + '<span>(' + dow[c.dow] + ')</span></small>' +
      body +
      (isToday ? '<span class="bc-today-tag">今日</span>' : '') + '</div>';
  }).join('');
  var claimHTML = !todayClaimed
    ? '<div class="bbf-cal-claim">' +
       '<div class="bcc-txt"><b>' + ico('gift', 20) + '今日のログインボーナス</b><small>連続' + previewStreak + '日目！受け取ろう</small></div>' +
       '<div class="bcc-chips">' + rewardChipsHTML(preview) + '</div>' +
       '<button type="button" class="bbfeat-btn primary bbf-cal-claim-btn" id="bbfCalClaim">' + ico('gift', 20) + '受け取る</button>' +
      '</div>'
    : '<div class="bbf-cal-claim claimed">' +
       '<div class="bcc-txt"><b>' + ico('check', 20) + '今日のログインボーナスは受け取り済み</b><small>連続' + Number(p.bonusStreak || streak) + '日ログイン中！</small></div>' +
       '<div class="bcc-chips">' + rewardChipsHTML(loginBonusReward(Number(p.bonusStreak || streak || 1))) + '</div>' +
       '<button type="button" class="bbfeat-btn small ghost" id="bbfCalReplay">' + ico('sparkle', 16) + '受け取り演出を見る</button>' +
      '</div>';
  var html = '<div class="bbf-calendar-modal">' +
    '<h2 class="bbfeat-h bbf-cal-title">' + ico('calendar', 26) + 'ログインカレンダー</h2>' +
    '<div class="bbf-cal-hero">' +
      '<div class="bbf-cal-aura" aria-hidden="true"></div>' +
      '<div class="bbf-cal-flame">' + ico('flame', 36) + '</div>' +
      '<div class="bbf-cal-hero-main">' +
        '<div class="bbf-cal-streak"><b>' + streak + '</b><span>日連続ログイン！</span></div>' +
        '<div class="bbf-cal-next">' + ico('gift', 15) + '次の節目ボーナス <b>' + nextM + '日目</b> まであと <b>' + toNext + '日</b></div>' +
        '<div class="bbf-cal-bar"><i style="width:' + milestonePct + '%"></i><span class="bbf-cal-bar-gem">' + ico('gem', 14) + '</span></div>' +
      '</div>' +
    '</div>' +
    claimHTML +
    '<div class="bbfeat-cal-tabs">' +
      '<button type="button" class="bbfeat-chip' + (days === 7 ? ' active' : '') + '" data-cal="7">7日</button>' +
      '<button type="button" class="bbfeat-chip' + (days === 30 ? ' active' : '') + '" data-cal="30">30日</button>' +
    '</div>' +
    '<div class="bbfeat-cal bbf-cal-grid bbf-cal-' + days + '">' + cellsHTML + '</div>' +
    '<div class="bbf-cal-legend"><span><i class="lg-stamp">' + ico('check', 12) + '</i>受け取り済み（ゴールド刻印）</span>' +
     '<span><i class="lg-rare">' + ico('crown', 12) + '</i>7日ごとの節目レア枠</span></div>' +
    '<p class="bbfeat-note">7日ごとに特別ボーナス。毎日顔を出して連続記録を伸ばそう！</p>' +
    '<div class="bbf-cal-result-layer" id="bbfCalResult" aria-hidden="true"></div>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>わかった</button></div>' +
    '</div>';
  var back = openFeatureModal(html, { wide: days === 30, cls: 'bbf-calendar-dialog' });
  var modal = back.querySelector('.bbfeat-modal');
  Array.prototype.forEach.call(back.querySelectorAll('[data-bbfeat-close]'), function (b) { b.addEventListener('click', function () { fireArrivalDone(); closeFeatureModal(); }); });
  Array.prototype.forEach.call(back.querySelectorAll('.bbfeat-modal-close'), function (b) { b.addEventListener('click', fireArrivalDone); });
  Array.prototype.forEach.call(back.querySelectorAll('[data-cal]'), function (b) {
    b.addEventListener('click', function () { openCalendar(Number(b.getAttribute('data-cal'))); });
  });
  function showLoginResult(res, opts) {
    opts = opts || {};
    var layer = back.querySelector('#bbfCalResult');
    if (!layer) return;
    var r = res.reward || {};
    layer.innerHTML = '<div class="bbf-cal-res-card">' +
      '<div class="bcr-rays" aria-hidden="true"></div>' +
      '<div class="bcr-flash" aria-hidden="true"></div>' +
      '<div class="bcr-stamp" id="bbfCalStamp"><span class="bcr-stamp-ring">' + ico('check', 34) + '</span><span class="bcr-stamp-txt">受取完了</span></div>' +
      '<div class="bcr-kicker">LOGIN BONUS</div>' +
      '<div class="bcr-title">' + esc(String(res.streak)) + '日連続ログイン！</div>' +
      '<div class="bcr-rewards">' + rewardChipsHTML(r, true) + '</div>' +
      '<div class="bcr-note">' + ico('flame', 15) + '連続記録が伸びたよ！' + (res.streak && res.streak % 7 === 0 ? ' 7日ごとの節目ボーナスも獲得！' : '') + '</div>' +
      '<div class="actions"><button type="button" class="btn big green" id="bbfCalResOk">やった！</button></div>' +
      '</div>';
    layer.classList.add('show');
    layer.setAttribute('aria-hidden', 'false');
    modal.classList.add('cal-fx');
    var stamp = layer.querySelector('#bbfCalStamp');
    if (stamp) { stamp.classList.remove('slam'); void stamp.offsetWidth; stamp.classList.add('slam'); }
    if (!opts.silent) {
      confettiLite(modal, 96);
      featureAudio('rouletteLand');
      setTimeout(function () { featureAudio('winJingle'); }, 170);
      if (res.streak && res.streak % 7 === 0) setTimeout(function () { featureAudio('rainbowFanfare'); }, 430);
    }
    setTimeout(function () { modal.classList.remove('cal-fx'); }, 950);
    var ok = layer.querySelector('#bbfCalResOk');
    if (ok) ok.addEventListener('click', function () {
      layer.classList.remove('show');
      layer.setAttribute('aria-hidden', 'true');
      if (opts.onOk) { try { opts.onOk(); } catch (eOk) { /* noop */ } }
      if (opts.reopen) { openCalendar(days); }
    });
  }
  /* v37: 実際の受け取りも「受け取り演出を見る」と同じクリーンな演出パスに統一。
     受け取り後は同じカレンダーモーダルを「受け取り済み」状態で作り直してから
     結果演出レイヤーを重ねるので、閉じたあとに再描画のチラつきが起きない。 */
  var claimBtn = back.querySelector('#bbfCalClaim');
  if (claimBtn) claimBtn.addEventListener('click', function () {
    audioUnlock();
    var res = claimLoginBonusFromCalendar();
    if (res) openCalendar(days, { arrival: { streak: res.streak, reward: res.reward } });
  });
  var replayBtn = back.querySelector('#bbfCalReplay');
  if (replayBtn) replayBtn.addEventListener('click', function () {
    var p2 = getProfile() || {};
    var st = Number(p2.bonusStreak || streak || 1);
    audioUnlock();
    showLoginResult({ already: true, streak: st, reward: loginBonusReward(st) }, { reopen: false });
  });
  /* ログイン時のデイリーボーナス到着演出（app.js の checkDailyBonus から呼ぶ） */
  if (arrival && arrival.reward) {
    showLoginResult({ already: false, streak: arrival.streak, reward: arrival.reward }, { reopen: false, onOk: fireArrivalDone });
  }
}

/* ================= ホーム: おかえりボーナス ================= */
function welcomeReward(gap) {
  return { coin: 300 + Math.min(gap, 10) * 100, gem: 5 + Math.min(gap, 7) };
}
var welcomeSnoozeUntil = 0;
function maybeWelcomeBack() {
  if (Date.now() < welcomeSnoozeUntil) return;
  var w = S.welcomeBack;
  if (!w || w.claimed || w.forDate !== dateStr() || w.gap < 2) return;
  if (modalStack.length) return;
  var modalRoot = document.getElementById('modalRoot');
  if (modalRoot && modalRoot.innerHTML.trim()) return; /* 本体のモーダル（デイリーボーナス等）を優先 */
  if (currentScreen() !== 'home') return;
  var r = welcomeReward(w.gap);
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('gift', 24) + 'おかえりボーナス</h2>' +
    '<p class="bbfeat-sub">' + w.gap + '日ぶりだね。待ってたよ！<br>復帰のお祝いをどうぞ。</p>' +
    '<div class="bbfeat-reward-big">' + esc(rewardText(r)) + '</div>' +
    '<div class="bbfeat-actions">' +
    '<button type="button" class="bbfeat-btn primary" id="bbfeatWelcomeClaim">受け取る</button>' +
    '<button type="button" class="bbfeat-btn ghost" data-bbfeat-close>あとで</button></div>');
  back.querySelector('[data-bbfeat-close]').addEventListener('click', function () {
    welcomeSnoozeUntil = Date.now() + 30 * 60 * 1000;
    closeFeatureModal();
  });
  back.querySelector('#bbfeatWelcomeClaim').addEventListener('click', function () {
    S.welcomeBack.claimed = true;
    saveStateNow();
    grantReward(r);
    confettiLite(back.querySelector('.bbfeat-modal'), 44);
    toast('おかえりボーナスを受け取ったよ');
    setTimeout(closeFeatureModal, reducedMotion() ? 60 : 650);
  });
}

/* ================= ホーム: ミッション受け取り忘れバッジ ================= */
function missionClaimableCount() {
  var best = 0;
  /* 本体が出しているバッジ・一括受け取り件数・受け取るボタンを数える */
  Array.prototype.forEach.call(document.querySelectorAll('.badge, .mtab-badge, .bbfeat-badge'), function (el) {
    if (el.classList.contains('bbfeat-badge')) return;
    var host = el.closest ? el.closest('[data-arg="missions"], .missions-card, .mchip') : null;
    if (!host) return;
    var n = parseNumberText(el);
    if (n > best) best = n;
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-act="claim-all-home"], .claim-all-btn'), function (el) {
    var m = String(el.textContent || '').match(/(\d+)\s*件/);
    if (m) best = Math.max(best, Number(m[1]));
  });
  var claimBtns = document.querySelectorAll('[data-act="claim-mission"]');
  if (claimBtns.length > best && currentScreen() === 'home') best = claimBtns.length;
  return best;
}
function syncMissionBadges() {
  var count = missionClaimableCount();
  var targets = document.querySelectorAll(
    '.nav-item[data-act="nav"][data-arg="missions"], .mtab-item[data-arg="missions"], ' +
    '.mchip[data-arg="missions"], .drawer-item[data-arg="missions"]');
  Array.prototype.forEach.call(targets, function (el) {
    if (el.classList.contains('all-btn') || el.classList.contains('btn')) return;
    var own = el.querySelector('.bbfeat-badge');
    var native = el.querySelector('.badge:not(.bbfeat-badge)');
    if (count > 0 && !native) {
      if (!own) {
        own = document.createElement('span');
        own.className = 'bbfeat-badge bbfeat-badge-pulse';
        el.appendChild(own);
      }
      if (own.textContent !== String(count)) own.textContent = String(count);
    } else if (own) {
      own.parentNode.removeChild(own);
    }
    if (native && count > 0) native.classList.add('bbfeat-badge-pulse');
  });
}

/* ================= ソロ: コンボフレーム進化＋ベスト更新演出＋高再現リプレイ記録 ================= */
var COLORS = ['#ef5350', '#ff9800', '#ffeb3b', '#66bb6a', '#26c6da', '#42a5f5', '#7e57c2', '#ec407a', '#8d6e63'];
function palette() {
  var c = data().COLORS;
  return Array.isArray(c) && c.length >= 9 ? c : COLORS;
}
var playRun = null; /* {wrapEl, mode, bestAtStart, celebrated, steps, lastKey, lastBoard, baseBoard, startedAt, score, bestCombo, lastCombo, finished} */
function boardSnapshot() {
  var board = document.getElementById('board');
  if (!board) return null;
  var cells = board.querySelectorAll('.bb-cell, .cell');
  if (cells.length < 64) return null;
  var pal = palette();
  var out = [];
  for (var i = 0; i < 64; i++) {
    var cell = cells[i];
    if (!cell.classList.contains('bb-cell-filled') && !cell.querySelector('svg, .blk')) { out.push(0); continue; }
    var hex = null;
    var m = String(cell.innerHTML || '').match(/#[0-9a-fA-F]{6}/);
    if (m) hex = m[0].toLowerCase();
    var idx = 1;
    if (hex) {
      for (var k = 0; k < pal.length; k++) {
        if (String(pal[k]).toLowerCase() === hex) { idx = k + 1; break; }
      }
    }
    out.push(idx);
  }
  return out;
}
function readCombo() {
  var st = document.getElementById('statusLine');
  if (st) {
    var m = String(st.textContent || '').match(/コンボ\s*(\d+)/);
    if (m) return Number(m[1]);
  }
  var chip = document.querySelector('.panel-chip.combo');
  if (chip) {
    var m2 = String(chip.textContent || '').match(/(\d+)\s*コンボ/);
    if (m2) return Number(m2[1]);
  }
  return 0;
}
function readScore() {
  var el = document.getElementById('scoreBig');
  if (el) return parseNumberText(el);
  var meta = document.querySelector('.panel-score');
  return meta ? parseNumberText(meta) : 0;
}
function isSoloLike(modeText) {
  return /ソロ|タイムアタック|カオス|ワンブロック/.test(modeText || '');
}
function isReplayMode(mode) {
  return mode === 'solo' || mode === 'time' || mode === 'chaos' || mode === 'oneblock';
}
function currentGameBoard() {
  var r = callHook(['getGameBoard']);
  if (r.ok && Array.isArray(r.value) && r.value.length >= 64) {
    return r.value.slice(0, 64).map(function (v) { return Number(v) || 0; });
  }
  var snap = boardSnapshot();
  return snap || new Array(64).fill(0);
}
function startPlayRun(wrap, modeText) {
  var p = getProfile() || {};
  var base = currentGameBoard();
  playRun = {
    wrapEl: wrap, mode: modeText, bestAtStart: Number(p.bestScore || 0),
    celebrated: false, steps: [], lastKey: base.join(','), lastBoard: base.slice(),
    baseBoard: base.slice(), startedAt: Date.now(),
    score: 0, bestCombo: 0, lastCombo: 0, finished: false
  };
}
function trimReplayRun(run) {
  var MAX = 400;
  while (run.steps.length > MAX) {
    var first = run.steps.shift();
    var nb = run.baseBoard.slice();
    applyReplayChange(nb, first.chg);
    run.baseBoard = nb;
  }
}
/* 1手ぶんの軽量差分（変化したマスだけ：[index, color] の配列）を記録する */
function pushReplayStep(run, detail) {
  if (!run || run.finished) return;
  detail = detail || {};
  var board = Array.isArray(detail.board) ? detail.board : null;
  if (!board) return;
  var prev = run.lastBoard || new Array(64).fill(0);
  var chg = [];
  for (var i = 0; i < 64; i++) {
    var nv = Number(board[i]) || 0, ov = Number(prev[i]) || 0;
    if (nv !== ov) chg.push([i, nv]);
  }
  var lines = Number(detail.lines) || 0;
  if (!chg.length && !lines) return;
  run.lastBoard = board.slice();
  run.lastKey = board.join(',');
  var score = Number(detail.score);
  if (!isFinite(score)) score = run.score;
  run.score = Math.max(run.score, score);
  var combo = detail.combo != null ? (Number(detail.combo) || 0) : (run.lastCombo || 0);
  run.lastCombo = combo;
  run.bestCombo = Math.max(run.bestCombo, combo);
  run.steps.push({
    t: Math.max(0, Date.now() - run.startedAt),
    score: score,
    combo: combo,
    pts: Math.max(0, Number(detail.points) || 0),
    lines: lines,
    rows: Array.isArray(detail.rows) ? detail.rows.map(Number) : [],
    cols: Array.isArray(detail.cols) ? detail.cols.map(Number) : [],
    allClear: !!detail.allClear,
    chg: chg
  });
  trimReplayRun(run);
}
/* app.js の doPlace が発火する正確な手番イベント（盤面・ライン・スコア・コンボ） */
document.addEventListener('bb:placed', function (ev) {
  var d = ev && ev.detail;
  if (!d || !playRun || playRun.finished) return;
  if (!isReplayMode(d.mode)) return;
  pushReplayStep(playRun, d);
});
function finishPlayRun() {
  if (!playRun || playRun.finished) return;
  var run = playRun;
  if (isSoloLike(run.mode)) {
    var finalBoard = currentGameBoard();
    if (finalBoard && finalBoard.join(',') !== run.lastKey) {
      pushReplayStep(run, { board: finalBoard, score: Math.max(run.score, readScore()), combo: run.lastCombo || 0 });
    }
  }
  run.finished = true;
  if (isSoloLike(run.mode) && run.steps.length >= 1) {
    trimReplayRun(run);
    S.replay = {
      v: 2, date: dateStr(), mode: run.mode,
      score: Math.max(run.score, readScore()),
      bestCombo: run.bestCombo,
      base: run.baseBoard.slice(0, 64),
      steps: run.steps.slice(-400)
    };
    saveStateNow();
  }
  playRun = null;
}
function celebrateBest(score) {
  var wrap = document.getElementById('boardWrap');
  if (!wrap) return;
  var old = wrap.querySelector('.bbfeat-best-banner');
  if (old) old.parentNode.removeChild(old);
  var el = document.createElement('div');
  el.className = 'bbfeat-best-banner';
  el.innerHTML = '<b>BEST更新！</b><span>' + fmt(score) + ' 点を突破</span>';
  wrap.appendChild(el);
  confettiLite(wrap, 42);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 2400);
}
function tickPlay() {
  var wrap = document.getElementById('boardWrap');
  if (!wrap || currentScreen() !== 'play') {
    if (playRun) finishPlayRun();
    return;
  }
  var modeText = hudModeText();
  var score = readScore();
  if (!playRun || playRun.wrapEl !== wrap) {
    if (playRun) finishPlayRun();
    startPlayRun(wrap, modeText);
  } else if (score === 0 && playRun.score > 0 && playRun.steps.length > 2) {
    /* 同じ画面で再スタートした */
    finishPlayRun();
    startPlayRun(wrap, modeText);
  }
  if (modeText && playRun.mode !== modeText && !/ダンジョン/.test(modeText)) playRun.mode = modeText;
  playRun.score = Math.max(playRun.score, score);
  var combo = readCombo();
  playRun.bestCombo = Math.max(playRun.bestCombo, combo);
  if (combo) playRun.lastCombo = combo;
  /* コンボフレーム進化 */
  var tier = comboTier(combo);
  for (var t = 1; t <= 5; t++) wrap.classList.toggle('bbfeat-combo-' + t, tier === t);
  var chip = wrap.querySelector('.bbfeat-combo-chip');
  if (tier > 0) {
    if (!chip) {
      chip = document.createElement('div');
      chip.className = 'bbfeat-combo-chip';
      wrap.appendChild(chip);
    }
    var label = combo + 'コンボ・' + COMBO_TIER_NAMES[tier];
    if (chip.textContent !== label) chip.textContent = label;
    chip.setAttribute('data-tier', String(tier));
  } else if (chip) {
    chip.parentNode.removeChild(chip);
  }
  /* ベスト更新の瞬間（1ラン1回） */
  if (isSoloLike(modeText) && !playRun.celebrated && playRun.bestAtStart > 0 && score > playRun.bestAtStart) {
    playRun.celebrated = true;
    celebrateBest(score);
    emit('best', { score: score, best: playRun.bestAtStart });
  }
  /* リプレイ記録のフォールバック（イベントが来ない変化も盤面差分で拾う） */
  if (isSoloLike(modeText) && playRun) {
    var snap = boardSnapshot();
    if (snap) {
      var key = snap.join(',');
      if (key !== playRun.lastKey) pushReplayStep(playRun, { board: snap, score: score, combo: combo });
    }
  }
  safe(function () { tickDungeon(); }, 'dungeon');
}

/* ================= ソロ: リプレイ再生（v36 高再現ビュー） ================= */
var replayTimer = null;
function arrNum(a) {
  if (!Array.isArray(a)) return [];
  return a.map(function (v) { return Number(v) || 0; });
}
function normalizeReplay(rep) {
  if (!rep || !Array.isArray(rep.steps) || !rep.steps.length) return null;
  if (Number(rep.v) === 2 && Array.isArray(rep.base)) {
    return {
      date: rep.date || '', mode: rep.mode || 'ソロ', score: Number(rep.score) || 0,
      bestCombo: Number(rep.bestCombo) || 0, base: arrNum(rep.base).slice(0, 64),
      steps: rep.steps.map(function (st) {
        return {
          t: Number(st.t) || 0, score: Number(st.score) || 0, combo: Number(st.combo) || 0,
          pts: Number(st.pts) || 0, lines: Number(st.lines) || 0,
          rows: arrNum(st.rows), cols: arrNum(st.cols), allClear: !!st.allClear,
          chg: Array.isArray(st.chg) ? st.chg.map(function (p) { return [Number(p[0]) || 0, Number(p[1]) || 0]; }) : []
        };
      })
    };
  }
  /* 旧形式（boardスナップショット）もそのまま再生できるように変換 */
  var base = null, prev = null, steps = [];
  (rep.steps || []).forEach(function (st) {
    var b = Array.isArray(st.board) ? arrNum(st.board).slice(0, 64) : null;
    if (!b) return;
    while (b.length < 64) b.push(0);
    if (!prev) { prev = b.slice(); base = b.slice(); return; }
    var chg = [];
    for (var i = 0; i < 64; i++) if (b[i] !== prev[i]) chg.push([i, b[i]]);
    var rows = [], cols = [];
    for (var y = 0; y < 8; y++) {
      var e = true, had = false;
      for (var x = 0; x < 8; x++) { if (b[y * 8 + x]) { e = false; break; } if (prev[y * 8 + x]) had = true; }
      if (e && had) rows.push(y);
    }
    for (var x2 = 0; x2 < 8; x2++) {
      var e2 = true, had2 = false;
      for (var y2 = 0; y2 < 8; y2++) { if (b[y2 * 8 + x2]) { e2 = false; break; } if (prev[y2 * 8 + x2]) had2 = true; }
      if (e2 && had2) cols.push(x2);
    }
    var allClear = b.every(function (v) { return !v; });
    if (chg.length || rows.length || cols.length) {
      steps.push({ t: Number(st.t) || 0, score: Number(st.score) || 0, combo: Number(st.combo) || 0, pts: 0,
        lines: rows.length + cols.length, rows: rows, cols: cols, allClear: allClear, chg: chg });
    }
    prev = b.slice();
  });
  if (!base) base = new Array(64).fill(0);
  return { date: rep.date || '', mode: rep.mode || 'ソロ', score: Number(rep.score) || 0,
    bestCombo: Number(rep.bestCombo) || 0, base: base, steps: steps };
}
function replayBoards(norm) {
  var boards = [norm.base.slice(0, 64)];
  for (var i = 0; i < norm.steps.length; i++) {
    var nb = boards[i].slice();
    applyReplayChange(nb, norm.steps[i].chg);
    boards.push(nb);
  }
  return boards;
}
/* ================= リプレイ: MP4書き出し（専用Canvas + MediaRecorder(MP4) / WebCodecs + 軽量MP4 muxer） ================= */
var RP_EX_W = 720, RP_EX_H = 1280, RP_EX_FPS = 30;
function replayExportPlan(norm) {
  var N = (norm && norm.steps) ? norm.steps.length : 0;
  var intro = 0.8, outro = 1.6;
  var stepDur = Math.max(0.085, Math.min(0.55, 32 / Math.max(1, N)));
  return { N: N, intro: intro, outro: outro, stepDur: stepDur, total: intro + N * stepDur + outro };
}
function rpExEase(t) { t = Math.max(0, Math.min(1, t)); return 1 - Math.pow(1 - t, 3); }
function rpExBack(t) { t = Math.max(0, Math.min(1, t)); var s = 1.70158; var u = t - 1; return 1 + (s + 1) * u * u * u + s * u * u; }
function rpExFont(size, weight) { return (weight || 900) + ' ' + size + 'px "M PLUS Rounded 1c","Hiragino Maru Gothic ProN","Yu Gothic",sans-serif'; }
function rpExRound(ctx, x, y, w, h, r) {
  var rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
function rpExMeta(norm, boards) {
  var out = [], cum = 0;
  for (var k = 0; k < norm.steps.length; k++) {
    var st = norm.steps[k], prev = boards[k], next = boards[k + 1];
    var added = [], cleared = [];
    for (var i = 0; i < 64; i++) {
      var a = Number(prev[i]) || 0, b = Number(next[i]) || 0;
      if (b && !a) added.push(i);
      if (a && !b) cleared.push(i);
    }
    var clr = {};
    cleared.forEach(function (i2) { clr[i2] = 1; });
    if (st.rows) st.rows.forEach(function (r) { for (var x = 0; x < 8; x++) clr[r * 8 + x] = 1; });
    if (st.cols) st.cols.forEach(function (c) { for (var y = 0; y < 8; y++) clr[y * 8 + c] = 1; });
    cum += Math.max(0, Number(st.lines) || 0);
    out.push({
      added: added, cleared: Object.keys(clr).map(Number), cumLines: cum,
      prevScore: k > 0 ? (Number(norm.steps[k - 1].score) || 0) : 0,
      prevCombo: k > 0 ? (Number(norm.steps[k - 1].combo) || 0) : 0
    });
  }
  return out;
}
function rpExDecor(norm) {
  var rng = mulberry(hashStr('rp-ex-' + (norm.date || '') + '-' + (norm.score || 0)));
  var pal = palette(), list = [];
  for (var i = 0; i < 26; i++) {
    list.push({ x: rng() * RP_EX_W, y: rng() * RP_EX_H, s: 26 + rng() * 78, c: pal[Math.floor(rng() * pal.length)], a: 0.05 + rng() * 0.10, r: rng() * Math.PI, rot: rng() * 0.8 - 0.4 });
  }
  return list;
}
function rpExCellColor(v, pal) {
  v = Number(v) || 0;
  if (!v) return '';
  if (v > 9) return '#8d97a8';
  return pal[(v - 1) % pal.length];
}
function drawReplayExportFrame(ctx, norm, boards, pal, meta, deco, t, plan) {
  var W = RP_EX_W, H = RP_EX_H, N = plan.N;
  var g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#061536'); g.addColorStop(0.5, '#0c2f69'); g.addColorStop(1, '#1a56b8');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  for (var di = 0; di < deco.length; di++) {
    var d = deco[di];
    ctx.save();
    ctx.globalAlpha = d.a;
    ctx.translate(d.x, d.y); ctx.rotate(d.r + t * d.rot * 0.15);
    ctx.fillStyle = d.c;
    rpExRound(ctx, -d.s / 2, -d.s / 2, d.s, d.s, d.s * 0.22); ctx.fill();
    ctx.restore();
  }
  var rg = ctx.createRadialGradient(W / 2, 610, 40, W / 2, 610, 470);
  rg.addColorStop(0, 'rgba(80,170,255,0.28)'); rg.addColorStop(1, 'rgba(80,170,255,0)');
  ctx.fillStyle = rg; ctx.fillRect(0, 180, W, 860);

  var mode = norm.mode || 'ソロ';
  var score = 0, combo = 0, stepNo = 0, board = boards[0], step = null, p = 0, k = -1;
  var cumLines = 0, banner = '', bannerAlpha = 0, clearedPulse = 0, addedP = 1, showFinal = false, introA = 0;
  if (t < plan.intro) {
    introA = t < 0.55 ? 1 : Math.max(0, (plan.intro - t) / (plan.intro - 0.55));
    board = boards[0];
    stepNo = 0;
  } else if (t >= plan.intro + N * plan.stepDur) {
    showFinal = true; board = boards[N]; stepNo = N;
    score = norm.score; combo = norm.bestCombo || 0;
    var lastStep = N > 0 ? norm.steps[N - 1] : null;
    if (lastStep) { score = Number(lastStep.score) || score; combo = Number(lastStep.combo) || combo; }
    for (var li = 0; li < N; li++) cumLines += Math.max(0, Number(norm.steps[li].lines) || 0);
  } else {
    k = Math.floor((t - plan.intro) / plan.stepDur);
    if (k < 0) k = 0; if (k > N - 1) k = N - 1;
    p = (t - plan.intro - k * plan.stepDur) / plan.stepDur;
    if (p < 0) p = 0; if (p > 1) p = 1;
    step = norm.steps[k]; stepNo = k + 1;
    var m = meta[k], prevB = boards[k], nextB = boards[k + 1];
    var sp = rpExEase(Math.min(1, p / 0.34));
    score = Math.round(m.prevScore + ((Number(step.score) || 0) - m.prevScore) * sp);
    combo = p < 0.34 ? m.prevCombo : (Number(step.combo) || 0);
    cumLines = m.cumLines;
    if (p < 0.42) {
      addedP = rpExEase(p / 0.42);
      board = prevB.slice();
      for (var ai = 0; ai < m.added.length; ai++) { var idxA = m.added[ai]; board[idxA] = nextB[idxA]; }
    } else if (p < 0.78) {
      board = prevB.slice();
      for (var ai2 = 0; ai2 < m.added.length; ai2++) { var idxA2 = m.added[ai2]; board[idxA2] = nextB[idxA2]; }
      clearedPulse = 0.55 + 0.45 * Math.abs(Math.sin((p - 0.42) / 0.36 * Math.PI * 2.5));
      if (step.allClear) banner = 'ALL CLEAR!!';
      else if (step.lines > 0) banner = step.lines + ' LINE' + (step.lines > 1 ? 'S' : '') + ' CLEAR!';
      bannerAlpha = Math.min(1, (p - 0.42) / 0.08);
    } else {
      board = nextB;
      var q = (p - 0.78) / 0.22;
      clearedPulse = Math.max(0, 1 - q) * 0.8;
      if (step.allClear) banner = 'ALL CLEAR!!';
      else if (step.lines > 0) banner = step.lines + ' LINE' + (step.lines > 1 ? 'S' : '') + ' CLEAR!';
      bannerAlpha = Math.max(0, 1 - Math.max(0, (q - 0.55) / 0.45));
    }
  }

  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#9adcff'; ctx.font = rpExFont(34, 800);
  ctx.fillText('ブラストパズル', 48, 76);
  ctx.textAlign = 'right'; ctx.fillStyle = '#ffd83d'; ctx.font = rpExFont(26, 900);
  ctx.fillText('REPLAY', W - 48, 76);
  ctx.textAlign = 'left'; ctx.fillStyle = '#dcefff'; ctx.font = rpExFont(24, 800);
  ctx.fillText(String(mode) + '  ' + String(norm.date || ''), 48, 116);

  ctx.fillStyle = 'rgba(4,20,52,0.62)';
  rpExRound(ctx, 40, 142, 420, 126, 26); ctx.fill();
  ctx.strokeStyle = 'rgba(154,220,255,0.32)'; ctx.lineWidth = 3; rpExRound(ctx, 40, 142, 420, 126, 26); ctx.stroke();
  ctx.fillStyle = 'rgba(4,20,52,0.62)';
  rpExRound(ctx, 476, 142, 204, 126, 26); ctx.fill();
  ctx.strokeStyle = combo >= 3 ? 'rgba(255,190,70,0.85)' : 'rgba(154,220,255,0.32)'; rpExRound(ctx, 476, 142, 204, 126, 26); ctx.stroke();
  ctx.fillStyle = '#a9cdec'; ctx.font = rpExFont(20, 800); ctx.fillText('SCORE', 64, 176);
  ctx.fillStyle = '#ffd83d'; ctx.font = rpExFont(74, 900);
  ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
  ctx.fillText(fmt(score), 62, 246);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.fillStyle = '#a9cdec'; ctx.font = rpExFont(20, 800); ctx.fillText('COMBO', 496, 176);
  ctx.fillStyle = combo >= 3 ? '#ffd83d' : '#7de8ff'; ctx.font = rpExFont(66, 900); ctx.fillText(String(combo), 494, 244);

  var bx = 40, by = 294, bw = 640, bh = 640;
  ctx.fillStyle = 'rgba(4,20,52,0.78)';
  rpExRound(ctx, bx, by, bw, bh, 30); ctx.fill();
  ctx.strokeStyle = 'rgba(154,220,255,0.42)'; ctx.lineWidth = 4; rpExRound(ctx, bx, by, bw, bh, 30); ctx.stroke();
  var pad = 18, gap = 5;
  var cell = (bw - pad * 2 - gap * 7) / 8;
  var ox = bx + pad, oy = by + pad;
  var addedMap = {}, clearedMap = {};
  if (step && k >= 0) {
    meta[k].added.forEach(function (i3) { addedMap[i3] = 1; });
    meta[k].cleared.forEach(function (i3) { clearedMap[i3] = 1; });
  }
  for (var cy = 0; cy < 8; cy++) {
    for (var cx = 0; cx < 8; cx++) {
      var i4 = cy * 8 + cx, v = Number(board[i4]) || 0;
      var x = ox + cx * (cell + gap), y = oy + cy * (cell + gap);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      rpExRound(ctx, x, y, cell, cell, 14); ctx.fill();
      if (v) {
        var col = rpExCellColor(v, pal);
        var isAdded = !!addedMap[i4];
        var isClr = !!clearedMap[i4];
        var sx = x, sy = y, sw2 = cell, sh2 = cell;
        ctx.save();
        if (isAdded && addedP < 1) {
          var sc = 0.55 + 0.45 * rpExBack(addedP);
          var dw = cell * (1 - sc);
          sx = x + dw / 2; sy = y + dw / 2; sw2 = cell * sc; sh2 = cell * sc;
          ctx.globalAlpha = Math.min(1, 0.3 + addedP * 0.7);
        }
        var cg = ctx.createLinearGradient(sx, sy, sx, sy + sh2);
        cg.addColorStop(0, hexShade(col, 26)); cg.addColorStop(1, hexShade(col, -16));
        ctx.fillStyle = cg;
        rpExRound(ctx, sx, sy, sw2, sh2, Math.max(4, sw2 * 0.2)); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2;
        rpExRound(ctx, sx + 1.5, sy + 1.5, sw2 - 3, sh2 - 3, Math.max(4, sw2 * 0.18)); ctx.stroke();
        ctx.restore();
        if (isClr && clearedPulse > 0) {
          ctx.save(); ctx.globalAlpha = clearedPulse;
          ctx.fillStyle = '#ffffff';
          rpExRound(ctx, x, y, cell, cell, 14); ctx.fill();
          ctx.restore();
        }
      } else if (clearedMap[i4] && clearedPulse > 0) {
        ctx.save(); ctx.globalAlpha = clearedPulse * 0.5;
        ctx.strokeStyle = '#ffe066'; ctx.lineWidth = 4;
        rpExRound(ctx, x + 2, y + 2, cell - 4, cell - 4, 14); ctx.stroke();
        ctx.restore();
      }
    }
  }
  if (clearedPulse > 0.05 && step) {
    ctx.save(); ctx.globalAlpha = Math.min(0.25, clearedPulse * 0.22);
    ctx.fillStyle = '#fff8c4'; rpExRound(ctx, bx, by, bw, bh, 30); ctx.fill(); ctx.restore();
  }

  if (banner && bannerAlpha > 0.02) {
    ctx.save(); ctx.globalAlpha = Math.min(1, bannerAlpha);
    ctx.font = rpExFont(54, 900); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var tw = ctx.measureText(banner).width;
    var pw = Math.max(280, tw + 90), ph = 92;
    var pxx = W / 2 - pw / 2, pyy = by + bh / 2 - ph / 2;
    ctx.fillStyle = 'rgba(4,18,48,0.88)'; rpExRound(ctx, pxx, pyy, pw, ph, 46); ctx.fill();
    ctx.strokeStyle = step && step.allClear ? '#ff8f3d' : '#ffd83d'; ctx.lineWidth = 4; rpExRound(ctx, pxx, pyy, pw, ph, 46); ctx.stroke();
    ctx.fillStyle = step && step.allClear ? '#ffd83d' : '#ffffff';
    ctx.fillText(banner, W / 2, pyy + ph / 2 + 3);
    ctx.restore();
  }

  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#dcefff'; ctx.font = rpExFont(28, 800);
  ctx.fillText('手番 ' + stepNo + ' / ' + N, 48, 996);
  ctx.textAlign = 'right'; ctx.fillStyle = '#9adcff'; ctx.font = rpExFont(26, 800);
  ctx.fillText('消したライン ' + cumLines, W - 48, 996);
  var barX = 48, barY = 1018, barW = W - 96, barH = 16;
  ctx.fillStyle = 'rgba(255,255,255,0.16)'; rpExRound(ctx, barX, barY, barW, barH, 8); ctx.fill();
  var prog = N ? stepNo / N : 1;
  var fillW = Math.max(barH, barW * Math.min(1, prog));
  var bg2 = ctx.createLinearGradient(barX, 0, barX + fillW, 0);
  bg2.addColorStop(0, '#26c6da'); bg2.addColorStop(0.6, '#ffd83d'); bg2.addColorStop(1, '#ff8f3d');
  ctx.fillStyle = bg2; rpExRound(ctx, barX, barY, fillW, barH, 8); ctx.fill();

  ctx.textAlign = 'center';
  if (showFinal) {
    ctx.fillStyle = '#ffd83d'; ctx.font = rpExFont(46, 900);
    ctx.fillText('最終スコア  ' + fmt(norm.score), W / 2, 1136);
    ctx.fillStyle = '#dcefff'; ctx.font = rpExFont(28, 800);
    ctx.fillText('最大コンボ ' + fmt(norm.bestCombo || 0) + ' ・ 消したライン ' + cumLines, W / 2, 1188);
    ctx.fillStyle = '#9adcff'; ctx.font = rpExFont(22, 800);
    ctx.fillText('ブラストパズル Replay', W / 2, 1236);
  } else {
    ctx.fillStyle = '#b9d6f5'; ctx.font = rpExFont(24, 800);
    ctx.fillText('最大コンボ ' + fmt(Math.max(norm.bestCombo || 0, combo)) + ' ・ ' + String(mode), W / 2, 1100);
    ctx.fillStyle = 'rgba(185,214,245,0.75)'; ctx.font = rpExFont(20, 800);
    ctx.fillText('ブラストパズル Replay', W / 2, 1150);
  }

  if (introA > 0.01) {
    ctx.save(); ctx.globalAlpha = Math.min(1, introA);
    ctx.fillStyle = 'rgba(3,14,40,0.55)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffd83d'; ctx.font = rpExFont(92, 900);
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 6;
    ctx.fillText('REPLAY', W / 2, 560);
    ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.fillStyle = '#ffffff'; ctx.font = rpExFont(34, 800);
    ctx.fillText(String(mode) + '  ' + String(norm.date || ''), W / 2, 650);
    ctx.fillStyle = '#9adcff'; ctx.font = rpExFont(26, 800);
    ctx.fillText('ブラストパズル', W / 2, 720);
    ctx.restore();
  }
}

/* ---- 軽量MP4 muxer（H.264/AVC1・外部ライブラリ不使用） ---- */
function rpExBuf() { this.a = []; }
rpExBuf.prototype.u8 = function (v) { this.a.push(v & 255); return this; };
rpExBuf.prototype.u16 = function (v) { this.a.push((v >>> 8) & 255, v & 255); return this; };
rpExBuf.prototype.u32 = function (v) { this.a.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255); return this; };
rpExBuf.prototype.str = function (s) { for (var i = 0; i < s.length; i++) this.a.push(s.charCodeAt(i) & 255); return this; };
rpExBuf.prototype.zeros = function (n) { for (var i = 0; i < n; i++) this.a.push(0); return this; };
rpExBuf.prototype.bytes = function (u8) { for (var i = 0; i < u8.length; i++) this.a.push(u8[i]); return this; };
rpExBuf.prototype.out = function () { return new Uint8Array(this.a); };
function rpExBox(type, payload) {
  var out = new Uint8Array(8 + payload.length);
  var len = out.length;
  out[0] = (len >>> 24) & 255; out[1] = (len >>> 16) & 255; out[2] = (len >>> 8) & 255; out[3] = len & 255;
  for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i) & 255;
  out.set(payload, 8);
  return out;
}
function rpExCat(parts) {
  var total = 0, i;
  for (i = 0; i < parts.length; i++) total += parts[i].length;
  var out = new Uint8Array(total), off = 0;
  for (i = 0; i < parts.length; i++) { out.set(parts[i], off); off += parts[i].length; }
  return out;
}
function rpExMuxMp4(samples, avcC, width, height, fps) {
  var n = samples.length;
  var timescale = 30000;
  var sampleDelta = Math.round(timescale / fps);
  var durationTs = n * sampleDelta;
  var durMs = Math.round(n * 1000 / fps);
  var matrix = new rpExBuf().u32(0x00010000).u32(0).u32(0).u32(0).u32(0x00010000).u32(0).u32(0).u32(0).u32(0x40000000).out();
  var ftyp = rpExBox('ftyp', new rpExBuf().str('isom').u32(512).str('isom').str('iso2').str('avc1').str('mp41').out());
  var mvhd = rpExBox('mvhd', new rpExBuf().u32(0x00000000).u32(0).u32(0).u32(1000).u32(durMs)
    .u32(0x00010000).u16(0x0100).u16(0).zeros(8).bytes(matrix).zeros(24).u32(2).out());
  var tkhd = rpExBox('tkhd', new rpExBuf().u32(0x00000003).u32(0).u32(0).u32(1).u32(0).u32(durMs).zeros(8)
    .u16(0).u16(0).u16(0).u16(0).bytes(matrix).u32(Math.round(width * 65536) >>> 0).u32(Math.round(height * 65536) >>> 0).out());
  var mdhd = rpExBox('mdhd', new rpExBuf().u32(0).u32(0).u32(0).u32(timescale).u32(durationTs).u16(0x55c4).u16(0).out());
  var hdlr = rpExBox('hdlr', new rpExBuf().u32(0).u32(0).str('vide').zeros(12).str('VideoHandler').u8(0).out());
  var vmhd = rpExBox('vmhd', new rpExBuf().u32(0x00000001).u16(0).u16(0).u16(0).u16(0).out());
  var urlBox = rpExBox('url ', new rpExBuf().u32(0x00000001).out());
  var dref = rpExBox('dref', rpExCat([new rpExBuf().u32(0).u32(1).out(), urlBox]));
  var dinf = rpExBox('dinf', dref);
  var avc1 = new rpExBuf().zeros(6).u16(1).u16(0).u16(0).zeros(12)
    .u16(width).u16(height).u32(0x00480000).u32(0x00480000).u32(0).u16(1).zeros(32).u16(0x0018).u16(0xFFFF)
    .bytes(rpExBox('avcC', avcC)).out();
  var stsd = rpExBox('stsd', rpExCat([new rpExBuf().u32(0).u32(1).out(), rpExBox('avc1', avc1)]));
  var stts = rpExBox('stts', new rpExBuf().u32(0).u32(1).u32(n).u32(sampleDelta).out());
  var keys = [];
  for (var ki = 0; ki < n; ki++) if (samples[ki].key) keys.push(ki + 1);
  if (!keys.length) keys.push(1);
  var stssBuf = new rpExBuf().u32(0).u32(keys.length);
  for (var ks = 0; ks < keys.length; ks++) stssBuf.u32(keys[ks]);
  var stss = rpExBox('stss', stssBuf.out());
  var stsc = rpExBox('stsc', new rpExBuf().u32(0).u32(1).u32(1).u32(n).u32(1).out());
  var stszBuf = new rpExBuf().u32(0).u32(0).u32(n);
  for (var si = 0; si < n; si++) stszBuf.u32(samples[si].data.length);
  var stsz = rpExBox('stsz', stszBuf.out());
  var dataStart = ftyp.length + 8;
  var stco = rpExBox('stco', new rpExBuf().u32(0).u32(1).u32(dataStart).out());
  var stbl = rpExBox('stbl', rpExCat([stsd, stts, stss, stsc, stsz, stco]));
  var minf = rpExBox('minf', rpExCat([vmhd, dinf, stbl]));
  var mdia = rpExBox('mdia', rpExCat([mdhd, hdlr, minf]));
  var trak = rpExBox('trak', rpExCat([tkhd, mdia]));
  var moov = rpExBox('moov', rpExCat([mvhd, trak]));
  var totalData = 0;
  for (var di = 0; di < n; di++) totalData += samples[di].data.length;
  var mdatPayload = new Uint8Array(totalData), off = 0;
  for (var dj = 0; dj < n; dj++) { mdatPayload.set(samples[dj].data, off); off += samples[dj].data.length; }
  var mdat = rpExBox('mdat', mdatPayload);
  return rpExCat([ftyp, mdat, moov]);
}
function rpExToU8(x) {
  if (x instanceof Uint8Array) return x;
  if (x && x.buffer) return new Uint8Array(x.buffer, x.byteOffset || 0, x.byteLength != null ? x.byteLength : x.buffer.byteLength);
  return new Uint8Array(x || []);
}
function rpExPickRecorderMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  var list = ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4'];
  for (var i = 0; i < list.length; i++) {
    try { if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(list[i])) return list[i]; } catch (e) { /* noop */ }
  }
  return '';
}
function rpExDownload(blob, filename) {
  try {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (e) { /* noop */ }
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 2500);
  } catch (e) { /* noop */ }
}
function rpExRecordRealtime(norm, boards, pal, plan, mime, alive, onProg, onDone) {
  var canvas = document.createElement('canvas'); canvas.width = RP_EX_W; canvas.height = RP_EX_H;
  var ctx = canvas.getContext('2d');
  var meta = rpExMeta(norm, boards), deco = rpExDecor(norm);
  function paint(t) { drawReplayExportFrame(ctx, norm, boards, pal, meta, deco, t, plan); }
  paint(0);
  var stream = null, rec = null, chunks = [];
  try {
    if (!canvas.captureStream) { onDone(null); return; }
    stream = canvas.captureStream(RP_EX_FPS);
    rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4500000 });
  } catch (e) { onDone(null); return; }
  var finished = false;
  function finish(okBlob) { if (finished) return; finished = true; onDone(okBlob); }
  rec.ondataavailable = function (ev) { if (ev.data && ev.data.size > 0) chunks.push(ev.data); };
  rec.onerror = function () { finish(null); };
  rec.onstop = function () {
    try { stream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) { /* noop */ }
    var type = String(rec.mimeType || mime || '').toLowerCase();
    if (chunks.length && type.indexOf('mp4') >= 0) finish(new Blob(chunks, { type: 'video/mp4' }));
    else finish(null);
  };
  try { rec.start(250); } catch (e2) { finish(null); return; }
  function now() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  var startAt = now();
  function loop() {
    if (!alive()) { try { rec.stop(); } catch (e3) { /* noop */ } return; }
    var el = (now() - startAt) / 1000;
    if (el >= plan.total) {
      paint(plan.total);
      onProg(97, 'MP4を生成中… ');
      setTimeout(function () { try { rec.stop(); } catch (e4) { finish(null); } }, 200);
      return;
    }
    paint(el);
    onProg(el / plan.total * 95, 'MP4を生成中… ');
    if (window.requestAnimationFrame) requestAnimationFrame(loop); else setTimeout(loop, Math.round(1000 / RP_EX_FPS));
  }
  if (window.requestAnimationFrame) requestAnimationFrame(loop); else setTimeout(loop, Math.round(1000 / RP_EX_FPS));
}
function rpExEncodeWebCodecs(norm, boards, pal, plan, alive, onProg, onDone, onFail) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    onFail('この端末はMP4書き出しに対応していないみたい。Safariか最新のChrome/Chromebookで開いて試してね。');
    return;
  }
  var canvas = document.createElement('canvas'); canvas.width = RP_EX_W; canvas.height = RP_EX_H;
  var ctx = canvas.getContext('2d');
  var meta = rpExMeta(norm, boards), deco = rpExDecor(norm);
  function paint(t) { drawReplayExportFrame(ctx, norm, boards, pal, meta, deco, t, plan); }
  var codecs = ['avc1.42001f', 'avc1.4D401F', 'avc1.640028', 'avc1.42E01E', 'avc1.64001F'];
  var idx = 0;
  function tryNext() {
    if (idx >= codecs.length) {
      onFail('この端末はH.264（MP4）の書き出しに対応していないみたい。Safariか最新のChrome/Chromebookで開いて試してね。');
      return;
    }
    var cfg = { codec: codecs[idx++], width: RP_EX_W, height: RP_EX_H, bitrate: 4500000, framerate: RP_EX_FPS, latencyMode: 'realtime', avc: { format: 'avc' } };
    Promise.resolve(VideoEncoder.isConfigSupported(cfg)).then(function (r) {
      if (r && r.supported) start(cfg); else tryNext();
    }).catch(function () { tryNext(); });
  }
  function start(config) {
    var samples = [], avcC = null, encErr = null;
    var enc;
    try {
      enc = new VideoEncoder({
        output: function (chunk, m) {
          if (m && m.decoderConfig && m.decoderConfig.description && !avcC) avcC = rpExToU8(m.decoderConfig.description).slice(0);
          var buf = new Uint8Array(chunk.byteLength);
          chunk.copyTo(buf);
          samples.push({ data: buf, key: chunk.type === 'key' });
        },
        error: function (e) { encErr = e || new Error('encoder'); }
      });
      enc.configure(config);
    } catch (e) { onFail('MP4のエンコードを開始できなかったよ。'); return; }
    var frames = Math.max(1, Math.round(plan.total * RP_EX_FPS));
    var i = 0;
    function step() {
      if (!alive()) { try { enc.close(); } catch (e0) { /* noop */ } return; }
      if (encErr) { try { enc.close(); } catch (e2) { /* noop */ } onFail('MP4のエンコード中にエラーが起きたよ。'); return; }
      if (i >= frames) {
        onProg(93, 'MP4を生成中… ');
        enc.flush().then(function () {
          try { enc.close(); } catch (e3) { /* noop */ }
          if (!alive()) return;
          if (!samples.length || !avcC) { onFail('MP4のエンコード結果が空だったよ。もう一度試してね。'); return; }
          onProg(97, 'MP4を生成中… ');
          var out;
          try { out = rpExMuxMp4(samples, avcC, RP_EX_W, RP_EX_H, RP_EX_FPS); }
          catch (eMux) { onFail('MP4ファイルを作れなかったよ。'); return; }
          onDone(new Blob([out], { type: 'video/mp4' }), 'WebCodecsで書き出したよ（' + Math.round(out.length / 1024) + ' KB）');
        }).catch(function () { onFail('MP4のエンコードを完了できなかったよ。'); });
        return;
      }
      var t = i / RP_EX_FPS;
      paint(t);
      try {
        var vf = new VideoFrame(canvas, { timestamp: Math.round(i * 1000000 / RP_EX_FPS), duration: Math.round(1000000 / RP_EX_FPS) });
        enc.encode(vf, { keyFrame: (i % RP_EX_FPS === 0) });
        vf.close();
      } catch (eVf) { onFail('動画フレームを作れなかったよ。'); return; }
      i++;
      if (i % 5 === 0) {
        onProg(i / frames * 92, 'MP4を生成中… ');
        var wait = enc.encodeQueueSize > 8 ? 12 : 0;
        setTimeout(step, wait);
      } else step();
    }
    step();
  }
  tryNext();
}

function openReplay() {
  var norm = normalizeReplay(S.replay);
  if (!norm || !norm.steps.length) {
    toast('まだリプレイがないよ。ソロを1回遊ぶと記録されるよ');
    return;
  }
  var pal = palette();
  var boards = replayBoards(norm);
  var N = norm.steps.length;
  var cur = 0, speed = 1, playing = false;
  var back = openFeatureModal(
    '<div class="bbf-rp-modal">' +
    '<div class="bbf-rp-head">' +
      '<div class="bbf-rp-titlewrap"><span class="bbf-rp-kicker">REPLAY</span><h2 class="bbfeat-h bbf-rp-title">' + ico('play', 24) + 'リプレイ再生</h2></div>' +
      '<div class="bbf-rp-meta"><span class="bbf-rp-mode">' + esc(norm.mode || 'ソロ') + '</span><span class="bbf-rp-date">' + ico('calendar', 13) + esc(norm.date || '') + '</span></div>' +
    '</div>' +
    '<div class="bbf-rp-stage">' +
      '<div class="bbf-rp-boardwrap">' +
        '<div class="bbf-rp-board" id="bbfRpBoard" role="img" aria-label="リプレイ盤面"></div>' +
        '<div class="bbf-rp-banner" id="bbfRpBanner"></div>' +
      '</div>' +
      '<div class="bbf-rp-side">' +
        '<div class="bbf-rp-stat score"><small>スコア</small><b id="bbfRpScore">0</b><span class="bbf-rp-pts" id="bbfRpPts"></span></div>' +
        '<div class="bbf-rp-stat combo"><small>コンボ</small><b id="bbfRpCombo">0</b><span class="bbf-rp-combo-x">COMBO</span></div>' +
        '<div class="bbf-rp-stat step"><small>手番</small><b id="bbfRpStep">0 / ' + N + '</b></div>' +
        '<div class="bbf-rp-stat lines"><small>消したライン</small><b id="bbfRpLines">0</b></div>' +
        '<div class="bbf-rp-final"><small>最終スコア</small><b>' + fmt(norm.score) + '</b><span>' + ico('trophy', 14) + 'ベスト</span></div>' +
      '</div>' +
    '</div>' +
    '<div class="bbf-rp-timeline">' +
      '<input type="range" class="bbf-rp-range" id="bbfRpRange" min="0" max="' + N + '" value="0" step="1" aria-label="手番シーク">' +
      '<div class="bbf-rp-ticks"><span>開始</span><span id="bbfRpTime">0.0秒</span><span id="bbfRpProgress">0 / ' + N + ' 手</span></div>' +
    '</div>' +
    '<div class="bbf-rp-controls">' +
      '<div class="bbf-rp-nav">' +
        '<button type="button" class="bbf-rp-btn" id="bbfRpHead" aria-label="最初へ">' + ico('back', 18) + '<span>最初へ</span></button>' +
        '<button type="button" class="bbf-rp-btn" id="bbfRpPrev" aria-label="前の手へ">' + ico('chev', 18) + '<span>前へ</span></button>' +
        '<button type="button" class="bbf-rp-btn primary" id="bbfRpPlay">' + ico('play', 20) + '<span>再生</span></button>' +
        '<button type="button" class="bbf-rp-btn" id="bbfRpNext" aria-label="次の手へ"><span>次へ</span>' + ico('chev', 18) + '</button>' +
      '</div>' +
      '<div class="bbf-rp-speedwrap"><span>速度</span>' +
        [1, 2, 4].map(function (v) { return '<button type="button" class="bbf-rp-speed' + (v === 1 ? ' active' : '') + '" data-speed="' + v + '">' + v + 'x</button>'; }).join('') +
      '</div>' +
    '</div>' +
    '<div class="bbf-rp-mp4row">' +
      '<button type="button" class="bbf-rp-mp4btn" id="bbfRpMp4">' + ico('save', 18) + '<span>MP4で保存（出力）</span></button>' +
      '<span class="bbf-rp-mp4hint">盤面・ブロック・ライン消去・スコア/コンボを動画に書き出すよ</span>' +
    '</div>' +
    '<div class="bbf-rp-export" id="bbfRpExport" aria-live="polite">' +
      '<div class="bbf-rp-export-row"><span id="bbfRpExportText">MP4を生成中… 0%</span></div>' +
      '<div class="bbf-rp-export-track"><i id="bbfRpExportBar"></i></div>' +
      '<div class="bbf-rp-export-note" id="bbfRpExportNote"></div>' +
    '</div>' +
    '<p class="bbfeat-note bbf-rp-note">' + ico('sparkle', 14) + '実際の手番・色・ライン消去・スコアをそのまま再現しているよ</p>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>' +
    '</div>',
    { wide: true, cls: 'bbf-replay-dialog' });
  var modal = back.querySelector('.bbfeat-modal');
  var boardEl = back.querySelector('#bbfRpBoard');
  var scoreEl = back.querySelector('#bbfRpScore');
  var comboEl = back.querySelector('#bbfRpCombo');
  var stepEl = back.querySelector('#bbfRpStep');
  var linesEl = back.querySelector('#bbfRpLines');
  var range = back.querySelector('#bbfRpRange');
  var timeEl = back.querySelector('#bbfRpTime');
  var progEl = back.querySelector('#bbfRpProgress');
  var ptsEl = back.querySelector('#bbfRpPts');
  var bannerEl = back.querySelector('#bbfRpBanner');
  var playBtn = back.querySelector('#bbfRpPlay');
  boardEl.innerHTML = new Array(65).join('<i class="bbf-rp-cell"></i>');
  var cellEls = Array.prototype.slice.call(boardEl.querySelectorAll('.bbf-rp-cell'));
  function cellColor(v) {
    v = Number(v) || 0;
    if (!v) return '';
    if (v > 9) return '#8d97a8';
    return pal[(v - 1) % pal.length];
  }
  function paint(idx, animate) {
    var board = boards[idx];
    var step = idx > 0 ? norm.steps[idx - 1] : null;
    var prev = idx > 0 ? boards[idx - 1] : null;
    var cleared = {}, added = {};
    if (step) {
      (step.rows || []).forEach(function (r) { for (var x = 0; x < 8; x++) cleared[r * 8 + x] = 1; });
      (step.cols || []).forEach(function (c) { for (var y = 0; y < 8; y++) cleared[y * 8 + c] = 1; });
      if (prev) for (var i = 64 - 1; i >= 0; i--) if (board[i] && !prev[i]) added[i] = 1;
    }
    for (var k = 0; k < 64; k++) {
      var el = cellEls[k], v = Number(board[k]) || 0;
      el.style.background = cellColor(v);
      var cls = 'bbf-rp-cell' + (v ? ' filled' : '');
      if (animate && added[k]) cls += ' just-added';
      if (animate && cleared[k]) cls += ' clearing';
      el.className = cls;
    }
  }
  function updatePlayBtn() {
    if (!playBtn) return;
    playBtn.innerHTML = playing ? ico('pause', 20) + '<span>一時停止</span>'
      : ico('play', 20) + '<span>' + (cur >= N ? 'もう一度再生' : '再生') + '</span>';
    playBtn.classList.toggle('playing', playing);
  }
  function render(idx, opts) {
    opts = opts || {};
    idx = Math.max(0, Math.min(N, idx));
    cur = idx;
    var step = idx > 0 ? norm.steps[idx - 1] : null;
    paint(idx, !!opts.animate);
    var sc = step ? (Number(step.score) || 0) : 0;
    var prevSc = idx > 1 ? (Number(norm.steps[idx - 2].score) || 0) : 0;
    scoreEl.textContent = fmt(sc);
    var combo = step ? (Number(step.combo) || 0) : 0;
    comboEl.textContent = String(combo);
    var comboBox = comboEl.parentNode;
    if (comboBox) comboBox.classList.toggle('hot', combo >= 3);
    stepEl.textContent = idx + ' / ' + N;
    var cumLines = 0;
    for (var i = 0; i < idx; i++) cumLines += Math.max(0, Number(norm.steps[i].lines) || 0);
    linesEl.textContent = String(cumLines);
    range.value = String(idx);
    timeEl.textContent = ((step ? (Number(step.t) || 0) : 0) / 1000).toFixed(1) + '秒';
    progEl.textContent = idx + ' / ' + N + ' 手';
    var dpts = step ? (Number(step.pts) || (sc - prevSc)) : 0;
    if (step && dpts > 0) {
      ptsEl.textContent = '+' + fmt(dpts);
      ptsEl.classList.remove('pop'); void ptsEl.offsetWidth; ptsEl.classList.add('pop');
    } else {
      ptsEl.textContent = '';
    }
    if (step && (step.lines > 0 || step.allClear)) {
      bannerEl.textContent = step.allClear ? 'ALL CLEAR!!' : (step.lines + ' LINE' + (step.lines > 1 ? 'S' : '') + ' CLEAR!');
      bannerEl.className = 'bbf-rp-banner show' + (step.allClear ? ' allclear' : '');
      void bannerEl.offsetWidth;
      if (opts.sound) featureAudio(step.allClear ? 'allClear' : 'clear', step.lines, combo);
    } else {
      bannerEl.className = 'bbf-rp-banner';
      if (opts.sound && step) featureAudio('place', 1);
    }
    updatePlayBtn();
  }
  function stopPlay() {
    playing = false;
    if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
    updatePlayBtn();
  }
  function stepOnce() {
    if (cur >= N) { stopPlay(); return; }
    render(cur + 1, { animate: true, sound: true });
    if (cur >= N) stopPlay();
  }
  function startPlay() {
    if (cur >= N) render(0, { animate: false, sound: false });
    playing = true;
    updatePlayBtn();
    if (replayTimer) clearInterval(replayTimer);
    replayTimer = setInterval(stepOnce, Math.round(820 / speed));
  }
  playBtn.addEventListener('click', function () { if (playing) stopPlay(); else startPlay(); });
  back.querySelector('#bbfRpHead').addEventListener('click', function () { stopPlay(); render(0, { animate: false }); });
  back.querySelector('#bbfRpPrev').addEventListener('click', function () { stopPlay(); render(cur - 1, { animate: true }); });
  back.querySelector('#bbfRpNext').addEventListener('click', function () { stopPlay(); render(cur + 1, { animate: true, sound: true }); });
  range.addEventListener('input', function () { stopPlay(); render(Number(range.value) || 0, { animate: false }); });
  Array.prototype.forEach.call(back.querySelectorAll('.bbf-rp-speed'), function (b) {
    b.addEventListener('click', function () {
      speed = Number(b.getAttribute('data-speed')) || 1;
      Array.prototype.forEach.call(back.querySelectorAll('.bbf-rp-speed'), function (x) { x.classList.toggle('active', x === b); });
      if (playing) { if (replayTimer) clearInterval(replayTimer); replayTimer = setInterval(stepOnce, Math.round(820 / speed)); }
    });
  });
  Array.prototype.forEach.call(back.querySelectorAll('[data-bbfeat-close]'), function (b) {
    b.addEventListener('click', function () { stopPlay(); closeFeatureModal(); });
  });
  /* v37: MP4で保存（出力） — 専用Canvasに8x8盤面・ブロック・ライン消去・スコア/コンボを描き、
     1) MediaRecorder が video/mp4 に対応（Safari など）なら実時間で録画
     2) 非対応なら WebCodecs(VideoEncoder H.264) + 軽量MP4 muxer でオフライン書き出し
     3) どちらも不可なら案内を表示。外部CDN・外部ライブラリは使わない。 */
  var mp4Btn = back.querySelector('#bbfRpMp4');
  var expWrap = back.querySelector('#bbfRpExport');
  var expText = back.querySelector('#bbfRpExportText');
  var expBar = back.querySelector('#bbfRpExportBar');
  var expNote = back.querySelector('#bbfRpExportNote');
  var exporting = false;
  function rpSetProgress(pct, label) {
    pct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    if (expText) expText.textContent = (label || 'MP4を生成中… ') + pct + '%';
    if (expBar) expBar.style.width = pct + '%';
  }
  if (mp4Btn) mp4Btn.addEventListener('click', function () {
    if (exporting) return;
    exporting = true;
    stopPlay();
    mp4Btn.disabled = true; mp4Btn.classList.add('busy');
    if (expWrap) expWrap.classList.add('show');
    if (expNote) expNote.textContent = '';
    rpSetProgress(0, 'MP4を生成中… ');
    var plan = replayExportPlan(norm);
    function alive() { return !!(back && back.parentNode && document.body.contains(back)); }
    function finishOk(blob, note) {
      exporting = false; mp4Btn.disabled = false; mp4Btn.classList.remove('busy');
      if (!alive()) return;
      rpSetProgress(100, 'MP4を生成中… ');
      if (expText) expText.textContent = 'MP4を保存したよ（' + Math.max(1, Math.round(blob.size / 1024)) + ' KB）';
      if (expNote) expNote.textContent = note || 'ダウンロードフォルダを確認してね';
      var fname = 'goblockogle-replay-' + String(norm.date || dateStr()).replace(/[^0-9A-Za-z_-]/g, '') + '.mp4';
      rpExDownload(blob, fname);
    }
    function finishNg(msg) {
      exporting = false; mp4Btn.disabled = false; mp4Btn.classList.remove('busy');
      if (!alive()) return;
      if (expText) expText.textContent = 'MP4を書き出せなかったよ';
      if (expNote) expNote.textContent = msg || 'この端末はMP4書き出しに対応していないみたい。Safariか最新のChrome/Chromebookで開いて試してね。';
    }
    var mime = rpExPickRecorderMime();
    function useWebCodecs() { rpExEncodeWebCodecs(norm, boards, pal, plan, alive, rpSetProgress, finishOk, finishNg); }
    if (mime) {
      rpExRecordRealtime(norm, boards, pal, plan, mime, alive, rpSetProgress, function (blob, note) {
        if (blob && blob.size > 0) finishOk(blob, note || '端末の標準MP4録画で書き出したよ（' + Math.round(blob.size / 1024) + ' KB）');
        else useWebCodecs();
      });
    } else useWebCodecs();
  });
  render(0, { animate: false });
}

/* ================= 対戦: 観戦（対戦画面のいちばん下の別セクション。再戦は結果モーダル側） ================= */
function spectatePanelHTML() {
  return '<div class="bbfeat-panel bbfeat-spectate-panel" data-bbfeat-panel="spectate">' +
    '<div class="bbfeat-panel-head"><b>' + ico('globe', 18) + '観戦モード</b>' +
    '<span class="bbfeat-note-inline">操作なしで対戦をのぞき見</span></div>' +
    '<p class="bbfeat-note bbfeat-spec-lead">対戦のルームコードを入れると、いまの盤面とスコアをリアルタイムで見られるよ。</p>' +
    '<div class="bbfeat-versus-row">' +
    '<input type="text" class="bbfeat-input" id="bbfeatSpectateCode" maxlength="6" placeholder="観戦コード" autocomplete="off">' +
    '<button type="button" class="bbfeat-btn small" data-bbfeat="spectate">観戦する</button>' +
    '</div></div>';
}
function injectSpectatePanel() {
  /* v43: CPU対戦画面にはオンライン要素を出さない。観戦はホームの「オンラインON」補助バーから開く。 */
  return;
}
/* 観戦: サーバーの spectator 対応を前提に、複数経路を順に試す */
var spectateTimer = null;
function playerId() {
  try { return localStorage.getItem(PLAYER_KEY) || ''; } catch (e) { return ''; }
}
function apiPost(path, body) {
  if (tabBlocked()) return Promise.reject(new Error('tab-blocked'));
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }).then(function (res) {
    return res.json().catch(function () { return { ok: false }; }).then(function (json) {
      if (!res.ok || json.ok === false) {
        var err = new Error(json.error || ('HTTP ' + res.status));
        err.status = res.status;
        throw err;
      }
      return json;
    });
  });
}
function spectateFetch(code) {
  var pid = playerId();
  var attempts = [
    ['/api/room/spectate', { playerId: pid, code: code, spectate: true }],
    ['/api/room/poll', { playerId: pid, code: code, spectate: true }],
    ['/api/room/poll', { playerId: pid, roomId: code, spectate: true }]
  ];
  function tryAt(i) {
    if (i >= attempts.length) return Promise.reject(new Error('spectate-unavailable'));
    return apiPost(attempts[i][0], attempts[i][1]).catch(function (err) {
      if (err && (err.status === 404 || err.status === 410)) throw err;
      return tryAt(i + 1);
    });
  }
  return tryAt(0);
}
function spectateBoardHTML(player, label) {
  if (!player) return '<div class="bbfeat-spec-side"><b>' + esc(label) + '</b><p class="bbfeat-note">まだ参加してないよ</p></div>';
  var board = Array.isArray(player.board) ? player.board : [];
  var flat = [];
  if (board.length === 8 && Array.isArray(board[0])) {
    board.forEach(function (row) { row.forEach(function (v) { flat.push(Number(v) || 0); }); });
  } else {
    flat = board.map(function (v) { return Number(v) || 0; });
  }
  while (flat.length < 64) flat.push(0);
  return '<div class="bbfeat-spec-side"><b>' + esc(player.name || label) + '</b>' +
    '<span>スコア ' + fmt(player.score) + (player.combo ? '・' + player.combo + 'コンボ' : '') + '</span>' +
    miniBoardHTML(flat.slice(0, 64), []) + '</div>';
}
function openSpectate(code) {
  code = String(code || '').trim().toUpperCase();
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('globe', 24) + '観戦モード</h2>' +
    '<p class="bbfeat-sub">コード <b>' + esc(code || '未入力') + '</b> の対戦をのぞき見するよ（操作はできないよ）。</p>' +
    '<div id="bbfeatSpecBody"><p class="bbfeat-note">接続中…</p></div>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>観戦をやめる</button></div>',
    { wide: true });
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    back.querySelector('#bbfeatSpecBody').innerHTML =
      '<p class="bbfeat-note">6文字のルームコードを入力してね。対戦する人にコードを教えてもらおう。</p>';
    return;
  }
  var body = back.querySelector('#bbfeatSpecBody');
  function poll() {
    spectateFetch(code).then(function (res) {
      var st = res.state || res.room || res;
      var players = st.players || {};
      var status = st.status === 'finished' ? '対戦終了'
        : st.status === 'playing' ? '対戦中' : '相手待ち';
      body.innerHTML = '<p class="bbfeat-note">' + status +
        (st.winner ? '・勝者：' + esc((players[st.winner] || {}).name || st.winner) : '') + '</p>' +
        '<div class="bbfeat-spec-grid">' +
        spectateBoardHTML(players.host, 'ホスト') +
        spectateBoardHTML(players.guest, 'ゲスト') + '</div>';
    }).catch(function (err) {
      body.innerHTML = '<p class="bbfeat-note">この部屋は観戦できなかったよ（' +
        esc(err && err.message ? err.message : '通信エラー') +
        '）。部屋が終わっているか、サーバーが観戦に未対応かもしれない。コードを確認してもう一度どうぞ。</p>';
      if (spectateTimer) { clearInterval(spectateTimer); spectateTimer = null; }
    });
  }
  poll();
  spectateTimer = setInterval(poll, 1500);
}
/* 結果カード画像 */
function currentResultData() {
  if (S.lastResult) return S.lastResult;
  var p = getProfile() || {};
  return {
    title: 'ベストスコア', mode: 'ソロ', score: Number(p.bestScore || 0),
    sub: '最大コンボ ' + fmt(p.bestCombo || (p.stats && p.stats.bestCombo) || 0),
    name: p.name || 'プレイヤー', date: dateStr()
  };
}
function drawResultCard(result) {
  var canvas = document.createElement('canvas');
  canvas.width = 900; canvas.height = 540;
  var ctx = canvas.getContext('2d');
  var grad = ctx.createLinearGradient(0, 0, 900, 540);
  grad.addColorStop(0, '#0d2a5c'); grad.addColorStop(0.55, '#1565c0'); grad.addColorStop(1, '#2f6fd6');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 900, 540);
  var rng = mulberry(hashStr('result-' + (result.date || '') + '-' + result.score));
  var pal = palette();
  for (var i = 0; i < 42; i++) {
    ctx.fillStyle = pal[Math.floor(rng() * pal.length)];
    ctx.globalAlpha = 0.16 + rng() * 0.3;
    var s = 22 + rng() * 46;
    var x = rng() * 900, y = rng() * 540;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, s, s, 8); else ctx.rect(x, y, s, s);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(4,24,58,0.72)';
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(70, 60, 760, 420, 36); else ctx.rect(70, 60, 760, 420);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#9adcff';
  ctx.font = '800 30px "M PLUS Rounded 1c", sans-serif';
  ctx.fillText('ブラストパズル', 450, 125);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 54px "M PLUS Rounded 1c", sans-serif';
  ctx.fillText(String(result.title || '結果'), 450, 195);
  ctx.font = '800 96px "M PLUS Rounded 1c", sans-serif';
  ctx.fillStyle = '#ffd83d';
  ctx.fillText(fmt(result.score), 450, 310);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 32px "M PLUS Rounded 1c", sans-serif';
  ctx.fillText(String(result.mode || '') + (result.sub ? '・' + result.sub : ''), 450, 375);
  ctx.font = '700 28px "M PLUS Rounded 1c", sans-serif';
  ctx.fillStyle = '#cfe8ff';
  ctx.fillText(String(result.name || 'プレイヤー') + '　' + String(result.date || ''), 450, 430);
  return canvas;
}
function openResultCard() {
  var result = currentResultData();
  var canvas = drawResultCard(result);
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('image', 24) + '結果カード</h2>' +
    '<p class="bbfeat-sub">画像で保存したり、友達に送ったりできるよ。</p>' +
    '<div class="bbfeat-result-preview"></div>' +
    '<div class="bbfeat-actions">' +
    '<button type="button" class="bbfeat-btn primary" id="bbfeatCardSave">PNGを保存</button>' +
    '<button type="button" class="bbfeat-btn" id="bbfeatCardShare">共有する</button>' +
    '<button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>',
    { wide: true });
  canvas.className = 'bbfeat-result-canvas';
  back.querySelector('.bbfeat-result-preview').appendChild(canvas);
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  back.querySelector('#bbfeatCardSave').addEventListener('click', function () {
    canvas.toBlob(function (blob) {
      if (!blob) { toast('画像を作れなかったよ'); return; }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'goblockogle-result-' + dateStr() + '.png';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
      toast('結果カードを保存したよ');
    }, 'image/png');
  });
  back.querySelector('#bbfeatCardShare').addEventListener('click', function () {
    canvas.toBlob(function (blob) {
      if (!blob) { toast('画像を作れなかったよ'); return; }
      var file = null;
      try { file = new File([blob], 'goblockogle-result.png', { type: 'image/png' }); } catch (e) { file = null; }
      if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ title: 'ブラストパズル 結果カード', text: resultShareText(result), files: [file] })
          .catch(function () { /* キャンセル無視 */ });
      } else {
        shareText(resultShareText(result), 'ブラストパズル 結果');
      }
    }, 'image/png');
  });
}
function resultShareText(result) {
  return 'ブラストパズル ' + (result.mode || '') + 'で' + fmt(result.score) + '点！' + (result.title || '');
}
/* 結果モーダルへの注入（再戦・結果カード・リプレイ）＋結果の記録 */
var lastModalSignature = '';
function tickResultModal() {
  var root = document.getElementById('modalRoot');
  if (!root || !root.innerHTML.trim()) { lastModalSignature = ''; return; }
  var scoreEl = root.querySelector('.result-score');
  if (!scoreEl) return;
  var titleEl = root.querySelector('h2');
  var title = titleEl ? titleEl.textContent.trim() : '結果';
  var score = parseNumberText(scoreEl);
  var signature = title + ':' + score;
  var actions = root.querySelector('.actions');
  /* 結果カードのボタンはゲームオーバー／リザルト画面にだけ出す（記録タブ・リプレイ・ホーム・対戦メニューには置かない） */
  var isResultScreen = /ゲームオーバー|タイムアップ|カオスモード終了|ワンブロック終了|目標達成|勝利|敗北|クリア/.test(title);
  if (actions && isResultScreen && !actions.querySelector('[data-bbfeat="result-card"]')) {
    var cardBtn = document.createElement('button');
    cardBtn.type = 'button';
    cardBtn.className = 'btn ghost';
    cardBtn.setAttribute('data-bbfeat', 'result-card');
    cardBtn.textContent = '結果カード';
    actions.appendChild(cardBtn);
    /* v45: ゴースト対戦にも「再戦する」ボタンがあるので、重複する「もう一度対戦」は追加しない */
    var hasRematch = actions.querySelector('[data-act="cpu-rematch"], [data-act="online-rematch"], [data-act="local-rematch"], [data-act="ghost-rematch"], [data-act="solo-restart"]');
    if (!hasRematch && /勝利|敗北|勝ち/.test(title) && !/ゴースト/.test(title)) {
      var rematchBtn = document.createElement('button');
      rematchBtn.type = 'button';
      rematchBtn.className = 'btn green';
      rematchBtn.setAttribute('data-bbfeat', 'rematch');
      rematchBtn.textContent = 'もう一度対戦';
      actions.insertBefore(rematchBtn, actions.firstChild);
    }
    if (S.replay && /ゲームオーバー|タイムアップ/.test(title)) {
      var replayBtn = document.createElement('button');
      replayBtn.type = 'button';
      replayBtn.className = 'btn ghost';
      replayBtn.setAttribute('data-bbfeat', 'replay');
      replayBtn.textContent = 'リプレイ';
      actions.appendChild(replayBtn);
    }
  }
  /* v45: 全モードのリザルト画面に「一番近いクエスト」カード（1〜2件）を差し込む。
     達成済みならその場で「受け取る」ボタン（受取確認なし・ヘッダー即時更新）。 */
  if (isResultScreen && !root.querySelector('#nearestQuests')) {
    var appMod = (typeof window !== 'undefined' && window.BB_APP) ? window.BB_APP : null;
    if (appMod && typeof appMod.nearestQuestsHTML === 'function') {
      var nqHtml = appMod.nearestQuestsHTML();
      if (nqHtml) {
        var nqHost = document.createElement('div');
        nqHost.className = 'nearq-host';
        nqHost.innerHTML = nqHtml;
        var firstAction = actions || null;
        var modalBox = root.querySelector('.modal') || root;
        if (firstAction && firstAction.parentNode) firstAction.parentNode.insertBefore(nqHost, firstAction);
        else modalBox.appendChild(nqHost);
      }
    }
  }
  if (signature === lastModalSignature) return;
  lastModalSignature = signature;
  var p = getProfile() || {};
  var mode = hudModeText() || (/勝利|敗北/.test(title) ? '対戦' : 'ソロ');
  var oppMatch = String(root.textContent || '').match(/相手\s*([\d,]+)/);
  S.lastResult = {
    title: title, mode: mode, score: score,
    sub: oppMatch ? '相手 ' + oppMatch[1] : '',
    name: p.name || 'プレイヤー', date: dateStr()
  };
  saveState();
  if (playRun) finishPlayRun();
}

/* ================= ガチャ: 天井バー可視化 ================= */
function injectPityBar() {
  if (currentScreen() !== 'gacha') return;
  var hero = document.querySelector('.banner-hero');
  if (!hero) return;
  var p = getProfile() || {};
  var pity = Math.max(0, Math.min(50, Number(p.gacha && p.gacha.pity || 0)));
  var existing = document.querySelector('[data-bbfeat-panel="pity"]');
  var pct = Math.round(pity / 50 * 100);
  var html = '<div class="bbfeat-panel bbfeat-pity" data-bbfeat-panel="pity">' +
    '<div class="bbfeat-pity-head"><b>' + ico('sparkle', 18) + '天井までの道のり</b>' +
    '<span>' + pity + ' / 50連</span></div>' +
    '<div class="bbfeat-pity-track"><i style="width:' + pct + '%"></i>' +
    [10, 25, 40, 50].map(function (m) {
      return '<span class="bbfeat-pity-mark' + (pity >= m ? ' reached' : '') +
        '" style="left:' + (m / 50 * 100) + '%"><b>' + m + '</b></span>';
    }).join('') + '</div>' +
    '<p class="bbfeat-note">' + (pity >= 45
      ? 'もうすぐSSR以上確定！あと' + (50 - pity) + '連だよ。'
      : 'あと' + (50 - pity) + '連でSSR以上が確定するよ（全ガチャ共通）。') + '</p></div>';
  if (existing) {
    if (existing.getAttribute('data-pity') !== String(pity)) {
      var wrap = document.createElement('div');
      wrap.innerHTML = html;
      var fresh = wrap.firstChild;
      fresh.setAttribute('data-pity', String(pity));
      existing.parentNode.replaceChild(fresh, existing);
    }
    return;
  }
  var wrap2 = document.createElement('div');
  wrap2.innerHTML = html;
  var panel = wrap2.firstChild;
  panel.setAttribute('data-pity', String(pity));
  hero.parentNode.insertBefore(panel, hero.nextSibling);
}

/* ================= コレクション: 完成率報酬／着せ替えセット／受信箱 ================= */
function collectionProgress() {
  var p = getProfile() || {};
  var owned = 0, total = 0;
  CATS.forEach(function (c) {
    var items = catItems(c.key);
    total += items.length;
    var mine = (p.owned && p.owned[c.key]) || [];
    var mineSet = {};
    mine.forEach(function (id) { mineSet[String(id)] = 1; });
    items.forEach(function (it) { if (mineSet[String(it.id)]) owned++; });
  });
  return { owned: owned, total: total, pct: total ? Math.floor(owned / total * 100) : 0 };
}
function claimableMilestones() {
  var prog = collectionProgress();
  return COLLECTION_MILESTONES.filter(function (m) {
    return prog.pct >= m.pct && !S.collectionClaimed[m.pct];
  });
}
function openCollectionRewards() {
  var prog = collectionProgress();
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('gift', 24) + '図鑑完成率報酬</h2>' +
    '<p class="bbfeat-sub">いまの完成率 <b>' + prog.pct + '%</b>（' + prog.owned + ' / ' + prog.total + '）</p>' +
    '<div class="bbfeat-progress"><i style="width:' + prog.pct + '%"></i></div>' +
    '<div class="bbfeat-list">' + COLLECTION_MILESTONES.map(function (m) {
      var claimed = !!S.collectionClaimed[m.pct];
      var ready = prog.pct >= m.pct && !claimed;
      return '<div class="bbfeat-list-row"><b>' + m.pct + '%達成</b>' +
        '<span>コイン' + fmt(m.coin) + '＋エメラルド' + fmt(m.gem) + '</span>' +
        (claimed ? '<span class="bbfeat-done">受取済</span>'
          : ready ? '<button type="button" class="bbfeat-btn small primary" data-claim="' + m.pct + '">受け取る</button>'
          : '<span class="bbfeat-note-inline">あと' + (m.pct - prog.pct) + '%</span>') + '</div>';
    }).join('') + '</div>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>');
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  Array.prototype.forEach.call(back.querySelectorAll('[data-claim]'), function (b) {
    b.addEventListener('click', function () {
      var pct = Number(b.getAttribute('data-claim'));
      var m = COLLECTION_MILESTONES.filter(function (x) { return x.pct === pct; })[0];
      if (!m || S.collectionClaimed[pct]) return;
      S.collectionClaimed[pct] = dateStr();
      saveStateNow();
      grantReward({ coin: m.coin, gem: m.gem });
      toast('図鑑' + pct + '%報酬を受け取ったよ');
      openCollectionRewards();
      refreshShopPanel();
    });
  });
}
function equippedSnapshot() {
  var p = getProfile() || {};
  var out = {};
  CATS.forEach(function (c) { out[c.key] = p.equipped ? p.equipped[c.key] : null; });
  return out;
}
function applyEquippedSet(set) {
  var p = getProfile();
  if (!p) { toast('プロフィールを読めなかったよ'); return false; }
  if (!p.equipped) p.equipped = {};
  var applied = 0;
  CATS.forEach(function (c) {
    var id = set && set[c.key];
    if (id == null) return;
    var mine = (p.owned && p.owned[c.key]) || [];
    var has = mine.map(String).indexOf(String(id)) >= 0;
    if (has) { p.equipped[c.key] = id; applied++; }
  });
  saveProfile(p);
  emit('equip-set', { applied: applied });
  var r = callHook(['applyEquipped', 'refresh', 'rerender']);
  if (!r.ok && hasLiveProfile()) {
    /* 本体が再描画すれば反映される。画面を切り替えて促す */
    var scr = currentScreen();
    if (scr === 'shop') navigate('shop');
  }
  return applied > 0;
}
function outfitSummary(set) {
  return CATS.map(function (c) {
    var it = itemName(c.key, set ? set[c.key] : null);
    return c.label + '：' + (it ? it.name : 'なし');
  }).join(' / ');
}
function openOutfits() {
  var slots = S.outfits || [];
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('frame', 24) + '着せ替えセット保存</h2>' +
    '<p class="bbfeat-sub">いまの装備を名前をつけて保存。ワンタップで着替えられるよ。</p>' +
    '<div class="bbfeat-versus-row">' +
    '<input type="text" class="bbfeat-input grow" id="bbfeatOutfitName" maxlength="16" placeholder="セット名（例：お気に入り）">' +
    '<button type="button" class="bbfeat-btn small primary" id="bbfeatOutfitSave">いまの装備を保存</button></div>' +
    '<div class="bbfeat-list">' + (slots.length ? slots.map(function (slot, i) {
      return '<div class="bbfeat-list-row column"><b>' + esc(slot.name) + '</b>' +
        '<small>' + esc(outfitSummary(slot.equipped)) + '</small>' +
        '<span class="bbfeat-row-btns">' +
        '<button type="button" class="bbfeat-btn small primary" data-apply="' + i + '">これを着る</button>' +
        '<button type="button" class="bbfeat-btn small ghost" data-delete="' + i + '">削除</button></span></div>';
    }).join('') : '<p class="bbfeat-note">まだセットがないよ。気に入った組み合わせを保存してみてね。</p>') +
    '</div>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>',
    { wide: true });
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  back.querySelector('#bbfeatOutfitSave').addEventListener('click', function () {
    if ((S.outfits || []).length >= 6) { toast('セットは6個までだよ。どれか削除してね'); return; }
    var name = back.querySelector('#bbfeatOutfitName').value.trim() ||
      'セット' + ((S.outfits || []).length + 1);
    S.outfits = (S.outfits || []).concat([{ name: name, equipped: equippedSnapshot(), at: Date.now() }]);
    saveStateNow();
    toast('「' + name + '」を保存したよ');
    openOutfits();
  });
  Array.prototype.forEach.call(back.querySelectorAll('[data-apply]'), function (b) {
    b.addEventListener('click', function () {
      var slot = S.outfits[Number(b.getAttribute('data-apply'))];
      if (slot && applyEquippedSet(slot.equipped)) {
        toast('「' + slot.name + '」に着替えたよ');
        closeFeatureModal();
      } else toast('着替えられなかったよ（未所持の物があるかも）');
    });
  });
  Array.prototype.forEach.call(back.querySelectorAll('[data-delete]'), function (b) {
    b.addEventListener('click', function () {
      S.outfits.splice(Number(b.getAttribute('data-delete')), 1);
      saveStateNow();
      openOutfits();
    });
  });
}
function shopPanelHTML() {
  var prog = collectionProgress();
  var ready = claimableMilestones().length;
  return '<div class="bbfeat-panel" data-bbfeat-panel="shop">' +
    '<div class="bbfeat-panel-head"><b>' + ico('sparkle', 18) + 'コレクションの楽しみ</b>' +
    '<span class="bbfeat-season-chip">完成率 ' + prog.pct + '%</span></div>' +
    '<div class="bbfeat-home-grid">' +
    '<button type="button" class="bbfeat-home-btn" data-bbfeat="collection-rewards">' +
    '<span class="bbfeat-home-ico">' + ico('gift', 22) + '</span>' +
    '<span class="bbfeat-home-txt"><b>図鑑完成率報酬</b><small>' +
    (ready ? ready + '件受け取れるよ' : '節目で報酬がもらえるよ') + '</small></span>' +
    (ready ? '<span class="bbfeat-badge">' + ready + '</span>' : '') + '</button>' +
    '<button type="button" class="bbfeat-home-btn" data-bbfeat="outfits">' +
    '<span class="bbfeat-home-ico">' + ico('frame', 22) + '</span>' +
    '<span class="bbfeat-home-txt"><b>着せ替えセット</b><small>保存 ' + (S.outfits || []).length + ' / 6</small></span></button>' +
    '</div></div>';
}
function injectShopPanel() {
  if (currentScreen() !== 'shop') return;
  if (document.querySelector('[data-bbfeat-panel="shop"]')) return;
  var host = document.querySelector('.m-shop-wrap') || document.querySelector('.coll-main') ||
    document.querySelector('.coll-layout');
  if (!host) return;
  var wrap = document.createElement('div');
  wrap.innerHTML = shopPanelHTML();
  if (host.classList.contains('coll-layout')) host.parentNode.insertBefore(wrap.firstChild, host);
  else host.insertBefore(wrap.firstChild, host.firstChild);
}
function refreshShopPanel() {
  var panel = document.querySelector('[data-bbfeat-panel="shop"]');
  if (!panel) return;
  var wrap = document.createElement('div');
  wrap.innerHTML = shopPanelHTML();
  panel.parentNode.replaceChild(wrap.firstChild, panel);
}

/* ================= ダンジョン: 分岐マップ ================= */
function dungeonFloor() {
  var m = hudModeText().match(/地下\s*(\d+)\s*階/);
  if (m) return Number(m[1]);
  var hud = document.getElementById('dgHud');
  if (hud) {
    var m2 = String(hud.textContent || '').match(/地下\s*(\d+)\s*階/);
    if (m2) return Number(m2[1]);
  }
  var p = getProfile() || {};
  return p.dungeonSave && p.dungeonSave.floor ? Number(p.dungeonSave.floor) : 0;
}
function chooseBranch(route, nextFloor) {
  S.dungeon.routeForFloor = nextFloor;
  S.dungeon.modifier = { floor: nextFloor, key: route.key, name: route.name, at: Date.now() };
  saveStateNow();
  grantReward({ coin: route.coin, gem: route.gem, itemId: route.itemId, itemCount: route.itemId ? 1 : 0 });
  callHook(['applyDungeonModifier', 'dungeonModifier'], [route, nextFloor]);
  emit('dungeon-branch', { route: route, floor: nextFloor });
  toast(route.name + 'を選んだよ：' + rewardText(route));
}
function branchCardsHTML(nextFloor) {
  var routes = branchRoutes(nextFloor);
  var chosen = S.dungeon.routeForFloor === nextFloor && S.dungeon.modifier;
  return '<div class="bbfeat-branch" data-bbfeat-panel="branch">' +
    '<div class="bbfeat-branch-head"><b>次の階への分岐マップ</b><span>地下' + nextFloor + '階へ・1つ選んでね（選ばず進んでもOK）</span></div>' +
    '<div class="bbfeat-branch-grid">' + routes.map(function (r, i) {
      var isChosen = chosen && S.dungeon.modifier.key === r.key;
      return '<button type="button" class="bbfeat-branch-card risk-' + r.key + (isChosen ? ' chosen' : '') +
        '" data-branch="' + i + '"' + (chosen ? ' disabled' : '') + '>' +
        '<span class="bbfeat-branch-risk">' + esc(r.risk) + '</span>' +
        '<b>' + esc(r.name) + '</b><small>' + esc(r.desc) + '</small>' +
        '<span class="bbfeat-branch-reward">' + esc(rewardText(r)) + '</span>' +
        (isChosen ? '<span class="bbfeat-done">選択済み</span>' : '') + '</button>';
    }).join('') + '</div></div>';
}
function bindBranchCards(root, nextFloor) {
  Array.prototype.forEach.call(root.querySelectorAll('[data-branch]'), function (b) {
    b.addEventListener('click', function () {
      var route = branchRoutes(nextFloor)[Number(b.getAttribute('data-branch'))];
      if (!route || S.dungeon.routeForFloor === nextFloor) return;
      chooseBranch(route, nextFloor);
      var host = b.closest ? b.closest('[data-bbfeat-panel="branch"]') : null;
      if (host) {
        var wrap = document.createElement('div');
        wrap.innerHTML = branchCardsHTML(nextFloor);
        host.parentNode.replaceChild(wrap.firstChild, host);
        bindBranchCards(document, nextFloor);
      }
    });
  });
}
function openBranchMap(nextFloor) {
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('map', 24) + '分岐マップ</h2>' +
    branchCardsHTML(nextFloor) +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>決めた・閉じる</button></div>',
    { wide: true });
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  bindBranchCards(back, nextFloor);
}
function tickDungeon() {
  var mode = hudModeText();
  var inDungeon = /ダンジョン/.test(mode) || !!document.getElementById('dgHud');
  if (!inDungeon) return;
  var floor = dungeonFloor();
  /* HUDの隣に常設バー（dgHud自体は本体が描き直すので外側に置く） */
  var hud = document.getElementById('dgHud');
  if (hud && !document.querySelector('[data-bbfeat-panel="dungeon"]')) {
    var bar = document.createElement('div');
    bar.className = 'bbfeat-panel bbfeat-inline-bar';
    bar.setAttribute('data-bbfeat-panel', 'dungeon');
    var mod = S.dungeon.modifier;
    bar.innerHTML = '<b>' + ico('map', 16) + '分岐マップ</b>' +
      (mod && mod.floor === floor ? '<span class="bbfeat-note-inline">' + esc(mod.name) + 'で進行中</span>' : '') +
      '<button type="button" class="bbfeat-btn small" data-bbfeat="branch">次の階のルートを選ぶ</button>';
    hud.parentNode.insertBefore(bar, hud.nextSibling);
  }
  /* 階クリアのモーダルに分岐カードを差し込む */
  var root = document.getElementById('modalRoot');
  if (root && root.querySelector('[data-act="dungeon-next"]') &&
      !root.querySelector('[data-bbfeat-panel="branch"]')) {
    var nextFloor = floor + 1;
    var actions = root.querySelector('.actions');
    if (actions) {
      var wrap = document.createElement('div');
      wrap.innerHTML = branchCardsHTML(nextFloor);
      actions.parentNode.insertBefore(wrap.firstChild, actions);
      bindBranchCards(root, nextFloor);
    }
  }
}

/* ================= 起動・訪問記録 ================= */
function trackVisit() {
  var today = dateStr();
  var prev = S.lastVisit;
  if (prev && prev !== today) {
    var gap = daysBetween(prev, today);
    if (gap >= 2) {
      S.welcomeBack = { forDate: today, gap: gap, claimed: false };
    }
  }
  if (S.visitDays.indexOf(today) < 0) S.visitDays.push(today);
  S.visitDays = S.visitDays.slice(-400);
  S.lastVisit = today;
  saveStateNow();
}
/* ================= v41: まとめてデイリーハブ =================
   「連続ログイン日数バッジ＋ログインカレンダー＋本日報酬」を1画面にまとめ、
   そのまま「今日のルーレット」→「今日のイベント報酬＋獲得まとめ」まで
   1つのモーダルで続けて楽しむドパドパ演出フロー。絵文字なし・SVG/CSS/WebAudioのみ。 */
var hubState = null;
var HUB_GOLD = ['#ffd83d', '#ffe98a', '#ffb03a', '#fff6c2', '#ff8a3d'];
var HUB_RAINBOW = ['#ff5f6d', '#ffb03a', '#ffe066', '#3ddc84', '#38bdf8', '#a78bfa', '#ff7ad9'];
var HUB_BLUE = ['#38bdf8', '#22d3ee', '#7dd3fc', '#0284c7', '#bae6fd'];
function hubColors(kind) { return kind === 'rainbow' ? HUB_RAINBOW : kind === 'blue' ? HUB_BLUE : HUB_GOLD; }

function hubDopaLayer(host) {
  if (!host) return null;
  var layer = host.querySelector('.bbf-hub-dopa');
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'bbf-hub-dopa';
    layer.setAttribute('aria-hidden', 'true');
    host.appendChild(layer);
  }
  return layer;
}
function hubBurst(host, opts) {
  opts = opts || {};
  if (!host || reducedMotion()) return;
  var layer = hubDopaLayer(host); if (!layer) return;
  var colors = opts.colors || HUB_GOLD;
  var n = opts.count || 26;
  var wrap = document.createElement('div');
  wrap.className = 'bbf-dopa-burst' + (opts.big ? ' big' : '');
  wrap.style.left = (opts.xPct == null ? 50 : opts.xPct) + '%';
  wrap.style.top = (opts.yPct == null ? 44 : opts.yPct) + '%';
  var html = '<span class="bbf-dopa-ring"></span><span class="bbf-dopa-ring d2"></span>';
  for (var i = 0; i < n; i++) {
    var ang = (Math.PI * 2 * i / n) + Math.random() * 0.5;
    var dist = (opts.dist || 96) + Math.random() * (opts.spread || 124);
    var sz = (opts.big ? 6 : 5) + Math.random() * 7;
    html += '<i style="--dx:' + (Math.cos(ang) * dist).toFixed(1) + 'px;--dy:' + (Math.sin(ang) * dist).toFixed(1) +
      'px;--c:' + colors[i % colors.length] + ';--sz:' + sz.toFixed(0) + 'px;--d:' + (Math.random() * 0.12).toFixed(2) + 's"></i>';
  }
  wrap.innerHTML = html;
  layer.appendChild(wrap);
  setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 1150);
}
function hubConfetti(host, n, colors) {
  if (!host || reducedMotion()) return;
  var layer = hubDopaLayer(host); if (!layer) return;
  var cols = colors || HUB_RAINBOW;
  var wrap = document.createElement('div');
  wrap.className = 'bbf-dopa-confetti';
  var html = '';
  for (var i = 0; i < (n || 48); i++) {
    var w = 6 + Math.random() * 6, h = 9 + Math.random() * 9;
    html += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;--c:' + cols[i % cols.length] +
      ';--d:' + (Math.random() * 0.4).toFixed(2) + 's;--dur:' + (1.5 + Math.random() * 0.9).toFixed(2) +
      's;--r:' + Math.floor(Math.random() * 360) + 'deg;width:' + w.toFixed(0) + 'px;height:' + h.toFixed(0) + 'px"></i>';
  }
  wrap.innerHTML = html;
  layer.appendChild(wrap);
  setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 2900);
}
function hubRays(host, tint, ms) {
  if (!host || reducedMotion()) return;
  var layer = hubDopaLayer(host); if (!layer) return;
  var el = document.createElement('div');
  el.className = 'bbf-dopa-rays ' + (tint || 'gold');
  layer.appendChild(el);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, ms || 1500);
}
function hubCelebrate(host, opts) {
  opts = opts || {};
  if (!host) return;
  hubBurst(host, opts);
  hubConfetti(host, opts.confetti == null ? 46 : opts.confetti, opts.colors);
  if (opts.rays !== false) hubRays(host, opts.tint || 'gold', opts.raysMs || 1500);
}
function hubCountUp(scope) {
  if (!scope || !scope.querySelectorAll) return;
  Array.prototype.forEach.call(scope.querySelectorAll('[data-countup]'), function (el) {
    var to = Number(el.getAttribute('data-countup')) || 0;
    if (reducedMotion() || to <= 0) { el.textContent = fmt(to); return; }
    var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    var dur = 560;
    function step(now) {
      if (!el.parentNode) return;
      var p = Math.min(1, (now - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(Math.round(to * e));
      if (p < 1) {
        if (window.requestAnimationFrame) requestAnimationFrame(step);
        else setTimeout(function () { step((window.performance && performance.now) ? performance.now() : Date.now()); }, 16);
      } else {
        el.textContent = fmt(to);
        el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
      }
    }
    if (window.requestAnimationFrame) requestAnimationFrame(step); else step(t0 + dur);
  });
}
function hubRewardChipsHTML(r, big) {
  var cls = big ? 'bbf-reward-chip big bbf-pop-in' : 'bbf-reward-chip bbf-pop-in';
  var out = '';
  if (r && r.coin) out += '<span class="' + cls + ' coin" style="--d:.05s">' + ico('coin', big ? 24 : 17) + '<b>+<span data-countup="' + r.coin + '">0</span></b></span>';
  if (r && r.gem) out += '<span class="' + cls + ' gem" style="--d:.18s">' + ico('gem', big ? 24 : 17) + '<b>+<span data-countup="' + r.gem + '">0</span></b></span>';
  return out;
}
function hubLoginInfo() {
  var today = dateStr();
  var p = getProfile() || {};
  var claimed = p.dailyBonusDate === today;
  var streak = currentStreak(today);
  if (claimed) streak = Math.max(streak, Number(p.bonusStreak || 0));
  var previewStreak = claimed ? Number(p.bonusStreak || streak || 1)
    : ((p.dailyBonusDate === addDaysStr(today, -1)) ? Number(p.bonusStreak || 0) + 1 : 1);
  if (!streak) streak = previewStreak;
  var reward = loginBonusReward(claimed ? Number(p.bonusStreak || streak || 1) : previewStreak);
  return { claimed: claimed, streak: streak, previewStreak: previewStreak, reward: reward };
}
function hubEventInfo() {
  var r = callHook(['getTodayEvent']);
  if (r.ok && r.value && typeof r.value === 'object') return r.value;
  var d = data();
  if (typeof d.eventSummaryForDate === 'function') {
    try {
      var sm = d.eventSummaryForDate(new Date());
      var ev = (sm.events && sm.events[0]) || {};
      return { name: ev.name || '今日のイベント', desc: ev.desc || '', scoreMul: Number(sm.scoreMultiplier || 1),
        coinMul: Number(sm.coinMultiplier || 1), gachaDiscount: Number(sm.gachaDiscount || 0), gemGift: Number(sm.gemGift || 0) };
    } catch (e) { /* noop */ }
  }
  return { name: '今日のイベント', desc: '', scoreMul: 1, coinMul: 1, gachaDiscount: 0, gemGift: 0 };
}
function hubCalCellsHTML(days) {
  var today = dateStr();
  var p = getProfile() || {};
  var todayClaimed = p.dailyBonusDate === today;
  var runs = calendarDayRuns(S.visitDays);
  var cells = calendarDays(S.visitDays, today, days, Number(p.bonusStreak || 0), p.dailyBonusDate || '');
  var dow = ['日', '月', '火', '水', '木', '金', '土'];
  return cells.map(function (c) {
    var run = runs[c.date] || 0;
    var milestone = c.visited && run > 0 && (run % 7 === 0);
    var isToday = c.isToday;
    var cls = 'bbf-cal-cell' + (c.visited ? ' visited' : '') + (isToday ? ' today' : '') +
      (milestone ? ' milestone' : '') + (isToday && todayClaimed ? ' claimed' : '') + (isToday && !todayClaimed ? ' claimable' : '');
    var body = '';
    if (isToday && !todayClaimed) body = '<span class="bc-gift">' + ico('gift', 22) + '</span><span class="bc-tag">受取る!</span>';
    else if (milestone) body = '<span class="bc-stamp rare">' + ico('crown', 18) + '</span><span class="bc-tag">' + run + '日目</span>';
    else if (c.visited) body = '<span class="bc-stamp">' + ico('check', 16) + '</span><span class="bc-tag">' + run + '日目</span>';
    else body = '<span class="bc-empty"></span>';
    return '<div class="' + cls + '">' +
      '<small class="bc-date">' + c.month + '/' + c.day + '<span>(' + dow[c.dow] + ')</span></small>' +
      body + (isToday ? '<span class="bc-today-tag">今日</span>' : '') + '</div>';
  }).join('');
}
function hubLoginHTML() {
  var st = hubState;
  var today = dateStr();
  var p = getProfile() || {};
  var lg = st.login;
  var claimed = lg.claimed || p.dailyBonusDate === today;
  var streak = Math.max(1, Number(lg.streak) || 1);
  var nextM = nextLoginMilestone(streak);
  var toNext = Math.max(0, nextM - streak);
  var cyclePos = streak % 7;
  var milestonePct = (streak > 0 && cyclePos === 0) ? 100 : Math.round(cyclePos / 7 * 100);
  var r = lg.reward || loginBonusReward(streak);
  var todayBtn = claimed
    ? '<span class="bbf-hub-stamp" id="bbfHubStamp"><span class="bbf-hub-stamp-ring">' + ico('check', 24) + '</span><span>受取完了</span></span>'
    : '<button type="button" class="bbfeat-btn primary big bbf-hub-claim-btn dopa" data-hub-act="claim-login">' + ico('gift', 20) + '<span>受け取る</span></button>';
  return '<div class="bbf-hub-stage bbf-hub-login">' +
    '<section class="bbf-hub-hero">' +
      '<div class="bbf-hub-hero-rays" aria-hidden="true"></div>' +
      '<div class="bbf-hub-streak-badge tier-' + streakTierOf(streak) + '">' +
        '<span class="bbf-hub-flame">' + ico('flame', 34) + '</span>' +
        '<span class="bbf-hub-streak-main"><b class="bbf-hub-streak-num">' + streak + '</b><span class="bbf-hub-streak-unit">日連続ログイン！</span></span>' +
        '<span class="bbf-hub-streak-rec">' + ico('sparkle', 13) + (streak > 1 ? '連続記録を更新中' : '今日からスタート！') + '</span>' +
      '</div>' +
      '<div class="bbf-hub-ms">' +
        '<span class="bbf-hub-ms-txt">' + ico('gift', 14) + '次の節目ボーナス <b>' + nextM + '日目</b> まであと <b>' + toNext + '日</b></span>' +
        '<div class="bbf-hub-bar"><i style="width:' + milestonePct + '%"></i><span class="bbf-hub-bar-gem">' + ico('gem', 14) + '</span></div>' +
      '</div>' +
    '</section>' +
    '<section class="bbf-hub-today' + (claimed ? ' claimed' : '') + '" id="bbfHubToday">' +
      '<div class="bbf-hub-today-kicker">' + ico('gift', 15) + '本日のログインボーナス' + (claimed ? '・受取済み' : '') + '</div>' +
      '<div class="bbf-hub-today-main">' +
        '<div class="bbf-hub-today-streak">' + streak + '<small>日目</small></div>' +
        '<div class="bbf-hub-today-chips">' + hubRewardChipsHTML(r, true) + '</div>' +
        todayBtn +
      '</div>' +
      (claimed && streak % 7 === 0 ? '<div class="bbf-hub-ms-hit">' + ico('crown', 15) + '7日ごとの節目ボーナスも獲得！</div>' : '') +
    '</section>' +
    '<section class="bbf-hub-cal-sec">' +
      '<div class="bbf-hub-cal-head"><span>' + ico('calendar', 16) + 'ログインカレンダー</span>' +
        '<span class="bbf-hub-cal-tabs">' +
          '<button type="button" class="bbfeat-chip' + (st.days === 7 ? ' active' : '') + '" data-hub-act="cal-days" data-hub-arg="7">7日</button>' +
          '<button type="button" class="bbfeat-chip' + (st.days === 30 ? ' active' : '') + '" data-hub-act="cal-days" data-hub-arg="30">30日</button>' +
        '</span></div>' +
      '<div class="bbfeat-cal bbf-cal-grid bbf-hub-cal bbf-cal-' + st.days + '">' + hubCalCellsHTML(st.days) + '</div>' +
      '<div class="bbf-cal-legend"><span><i class="lg-stamp">' + ico('check', 12) + '</i>受け取り済み</span>' +
        '<span><i class="lg-rare">' + ico('crown', 12) + '</i>7日ごとの節目レア枠</span></div>' +
    '</section>' +
  '</div>';
}
function wheelPointerHTML() {
  return '<div class="bbf-pointer" aria-hidden="true">' +
    '<svg viewBox="0 0 60 80"><defs><linearGradient id="bbfPtrG" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="#fff6c2"/><stop offset=".45" stop-color="#ffd83d"/><stop offset="1" stop-color="#e08a00"/></linearGradient></defs>' +
    '<path d="M30 78 4 30 14 8h32l10 22z" fill="url(#bbfPtrG)" stroke="#fff3b0" stroke-width="3"/>' +
    '<path d="M30 78 14 34h32z" fill="#b35a00" opacity=".5"/><circle cx="30" cy="24" r="7" fill="#fff6c2" opacity=".85"/></svg>' +
    '</div>';
}
function hubWheelStageHTML() {
  return '<div class="bbf-hub-roulette">' +
    '<div class="bbf-hub-rl-head"><span class="bbf-hub-rl-kicker">' + ico('dice', 15) + '1日1回・はずれなし</span>' +
      '<h3 class="bbf-hub-rl-title">今日のルーレット</h3></div>' +
    '<div class="bbf-wheel-stage">' +
      '<div class="bbf-wheel-aura" aria-hidden="true"></div>' +
      '<div class="bbf-wheel-frame" id="bbfeatFrame">' +
        '<div class="bbf-bulbs" aria-hidden="true">' + wheelBulbsHTML(28) + '</div>' +
        '<div class="bbf-wheel" id="bbfeatWheel" style="background:' + rouletteSegGradient() + '">' +
          wheelLabelsHTML() +
          '<div class="bbf-wheel-sheen" aria-hidden="true"></div>' +
          '<div class="bbf-wheel-hub">' + ico('cube_classic', 30) + '<span>GO</span></div>' +
        '</div>' +
        wheelPointerHTML() +
      '</div>' +
      '<div class="bbf-wheel-flash" id="bbfeatWheelFlash" aria-hidden="true"></div>' +
    '</div>' +
    '<div class="bbf-wheel-result" id="bbfeatWheelResult"></div>' +
  '</div>';
}
function hubRouletteResultInner(index) {
  var s = ROULETTE_SEGMENTS[index];
  if (!s) return '';
  var jackpot = s.kind === 'coin' ? s.amount >= 1000 : (s.kind === 'gem' ? s.amount >= 5 : false);
  var chip = s.kind === 'coin'
    ? '<span class="bbf-reward-chip big coin bbf-pop-in">' + ico('coin', 24) + '<b>+<span data-countup="' + s.amount + '">0</span></b></span>'
    : s.kind === 'gem'
    ? '<span class="bbf-reward-chip big gem bbf-pop-in">' + ico('gem', 24) + '<b>+<span data-countup="' + s.amount + '">0</span></b></span>'
    : '<span class="bbf-reward-chip big item bbf-pop-in">' + ico('hammer', 24) + '<b>' + esc(s.label) + '</b></span>';
  return '<div class="bbf-result-card' + (jackpot ? ' jackpot' : '') + '">' +
    '<div class="bbf-res-rays" aria-hidden="true"></div>' +
    '<div class="bbf-res-kicker">' + (jackpot ? 'JACKPOT!!' : 'あたり！') + '</div>' +
    '<div class="bbf-res-ico">' + ico(rouletteItemIcon(s), 48) + '</div>' +
    '<div class="bbf-res-label">' + esc(s.label) + '</div>' +
    '<div class="bbf-hub-res-chips">' + chip + '</div>' +
    '<div class="bbf-res-note">' + ico('calendar', 14) + '次のルーレットは明日また回せるよ</div>' +
    '</div>';
}
function hubSummaryHTML() {
  var st = hubState;
  var rows = [];
  var lg = st.login;
  var r = lg.reward || {};
  var totalCoin = Number(r.coin || 0), totalGem = Number(r.gem || 0);
  rows.push({ kind: 'login', label: 'ログインボーナス', sub: lg.streak + '日連続・' + (lg.claimed ? '受取済み' : '受け取り待ち'), coin: Number(r.coin || 0), gem: Number(r.gem || 0) });
  if (st.roulette && st.roulette.index >= 0) {
    var rs = ROULETTE_SEGMENTS[st.roulette.index];
    if (rs) {
      if (rs.kind === 'coin') totalCoin += rs.amount;
      if (rs.kind === 'gem') totalGem += rs.amount;
      rows.push({ kind: 'roulette', label: 'ルーレット：' + rs.label, sub: 'あたり！',
        coin: rs.kind === 'coin' ? rs.amount : 0, gem: rs.kind === 'gem' ? rs.amount : 0,
        item: rs.kind === 'item' ? rs.label : '' });
    }
  }
  var ev = st.event.info || hubEventInfo();
  if (ev.gemGift > 0) {
    if (st.event.gemClaimed) totalGem += ev.gemGift;
    rows.push({ kind: 'event', label: 'イベント報酬', sub: ev.name + '・' + (st.event.gemClaimed ? '受取済み' : '受け取り待ち'),
      coin: 0, gem: st.event.gemClaimed ? ev.gemGift : 0 });
  }
  if (st.login.streak % 7 === 0) {
    rows.push({ kind: 'milestone', label: '7日ごとの節目ボーナス', sub: '連続' + st.login.streak + '日達成！', note: '達成' });
  }
  var list = rows.map(function (row) {
    var iconName = row.kind === 'login' ? 'calendar' : row.kind === 'roulette' ? 'dice' : row.kind === 'event' ? 'gift' : 'crown';
    return '<div class="bbf-hub-sum-row ' + row.kind + '">' +
      '<span class="bbf-hub-sum-ico">' + ico(iconName, 18) + '</span>' +
      '<span class="bbf-hub-sum-main"><b>' + esc(row.label) + '</b><small>' + esc(row.sub || '') + '</small></span>' +
      '<span class="bbf-hub-sum-val">' +
        (row.coin ? '<span class="sv coin">' + ico('coin', 14) + '+' + fmt(row.coin) + '</span>' : '') +
        (row.gem ? '<span class="sv gem">' + ico('gem', 14) + '+' + fmt(row.gem) + '</span>' : '') +
        (row.item ? '<span class="sv item">' + ico('hammer', 14) + esc(row.item) + '</span>' : '') +
        (row.note ? '<span class="sv note">' + esc(row.note) + '</span>' : '') +
      '</span></div>';
  }).join('');
  return '<section class="bbf-hub-summary" id="bbfHubSummary">' +
    '<div class="bbf-hub-sum-head"><span class="bbf-hub-sum-title">' + ico('sparkle', 17) + '今日の獲得まとめ</span>' +
      '<span class="bbf-hub-sum-total">' +
        '<span class="coin">' + ico('coin', 15) + '+<b data-countup="' + totalCoin + '">0</b></span>' +
        '<span class="gem">' + ico('gem', 15) + '+<b data-countup="' + totalGem + '">0</b></span>' +
      '</span></div>' +
    '<div class="bbf-hub-sum-list">' + list + '</div>' +
  '</section>';
}
function hubEventHTML() {
  var st = hubState;
  var ev = st.event.info || hubEventInfo();
  function mulText(v) { return String(Math.round(Number(v) * 100) / 100); }
  var chips = '';
  if (ev.scoreMul > 1) chips += '<span class="bbf-hub-ev-chip score">' + ico('flame', 13) + 'スコア' + mulText(ev.scoreMul) + '倍</span>';
  if (ev.coinMul > 1) chips += '<span class="bbf-hub-ev-chip coin">' + ico('coin', 13) + 'コイン' + mulText(ev.coinMul) + '倍</span>';
  if (ev.gachaDiscount > 0) chips += '<span class="bbf-hub-ev-chip gacha">' + ico('dice', 13) + 'ガチャ' + Math.round(ev.gachaDiscount * 100) + '%OFF</span>';
  var giftHTML;
  if (ev.gemGift > 0) {
    giftHTML = '<div class="bbf-hub-ev-gift' + (st.event.gemClaimed ? ' claimed' : '') + '">' +
      '<div class="bbf-hub-ev-gift-ico">' + ico('gem', 34) + '</div>' +
      '<div class="bbf-hub-ev-gift-main"><b>今日のイベント報酬</b><small>' + (st.event.gemClaimed ? 'エメラルド+' + ev.gemGift + ' を受け取ったよ！' : 'エメラルド+' + ev.gemGift + ' をプレゼント！') + '</small></div>' +
      '<span class="bbf-reward-chip big gem bbf-pop-in">' + ico('gem', 24) + '<b>+<span data-countup="' + ev.gemGift + '">0</span></b></span>' +
    '</div>';
  } else {
    giftHTML = '<div class="bbf-hub-ev-gift bonus-only">' +
      '<div class="bbf-hub-ev-gift-ico">' + ico('sparkle', 32) + '</div>' +
      '<div class="bbf-hub-ev-gift-main"><b>今日のイベントはボーナスデー</b><small>上の倍率ボーナスを活かして遊ぼう！</small></div></div>';
  }
  return '<div class="bbf-hub-stage bbf-hub-event">' +
    '<section class="bbf-hub-ev-hero">' +
      '<div class="bbf-hub-ev-rays" aria-hidden="true"></div>' +
      '<div class="bbf-hub-ev-kicker">' + ico('calendar', 15) + '今日のイベント</div>' +
      '<h3 class="bbf-hub-ev-name">' + esc(ev.name) + '</h3>' +
      ((ev.names && ev.names.length > 1) ? '<div class="bbf-hub-ev-names">' + ico('sparkle', 12) + '同時開催：' + esc(ev.names.join('・')) + '</div>' : '') +
      '<p class="bbf-hub-ev-desc">' + esc(ev.desc || '') + '</p>' +
      '<div class="bbf-hub-ev-chips">' + chips + '</div>' +
    '</section>' +
    giftHTML + hubSummaryHTML() +
  '</div>';
}
function hubLoginActionsHTML() {
  var rAvail = rouletteAvailable();
  return '<button type="button" class="bbfeat-btn primary big bbf-hub-next dopa" id="bbfHubNext" data-hub-act="' + (rAvail ? 'next-roulette' : 'next-event') + '">' +
    ico(rAvail ? 'dice' : 'gift', 22) + '<span>' + (rAvail ? 'つぎへ：ルーレットをまわす！' : 'つぎへ：イベント報酬！') + '</span>' + ico('chev', 18) + '</button>' +
    '<button type="button" class="bbfeat-btn ghost bbf-hub-close" data-hub-act="close">あとで</button>';
}
function hubRouletteActionsHTML() {
  if (hubState && hubState.spinning) {
    return '<button type="button" class="bbfeat-btn primary big bbf-hub-next" disabled>' + ico('dice', 22) + '<span>ルーレット回転中…</span></button>';
  }
  return '<button type="button" class="bbfeat-btn primary big bbf-hub-next dopa" id="bbfHubNext" data-hub-act="next-event">' +
    ico('gift', 22) + '<span>つぎへ：イベント報酬！</span>' + ico('chev', 18) + '</button>' +
    '<button type="button" class="bbfeat-btn ghost bbf-hub-close" data-hub-act="close">閉じる</button>';
}
function hubEventActionsHTML() {
  return '<button type="button" class="bbfeat-btn primary big bbf-hub-next dopa" id="bbfHubDone" data-hub-act="close">' +
    ico('check', 22) + '<span>うけとって閉じる！</span></button>';
}
function hubShellHTML() {
  return '<div class="bbf-hub" data-hub-stage="login">' +
    '<div class="bbf-hub-head">' +
      '<h2 class="bbfeat-h bbf-hub-title">' + ico('gift', 25) + '今日のボーナス</h2>' +
      '<div class="bbf-hub-steps" aria-label="進行">' +
        '<span class="bbf-hub-step" data-step="login"><i>1</i><span>ログイン</span></span>' +
        '<span class="bbf-hub-step" data-step="roulette"><i>2</i><span>ルーレット</span></span>' +
        '<span class="bbf-hub-step" data-step="event"><i>3</i><span>イベント報酬</span></span>' +
      '</div>' +
    '</div>' +
    '<div class="bbf-hub-body" id="bbfHubBody"></div>' +
    '<div class="bbf-hub-actions" id="bbfHubActions"></div>' +
    '<div class="bbf-hub-dopa" aria-hidden="true"></div>' +
  '</div>';
}
function updateHubSteps() {
  var st = hubState; if (!st || !st.back) return;
  var order = { login: 0, roulette: 1, event: 2 };
  var cur = order[st.stage] == null ? 0 : order[st.stage];
  Array.prototype.forEach.call(st.back.querySelectorAll('.bbf-hub-step'), function (el) {
    var s = order[el.getAttribute('data-step')] == null ? 0 : order[el.getAttribute('data-step')];
    el.classList.toggle('active', s === cur);
    el.classList.toggle('done', s < cur);
  });
}
function renderHubActionsOnly() {
  var st = hubState; if (!st || !st.back) return;
  var acts = st.back.querySelector('#bbfHubActions');
  if (!acts) return;
  if (st.stage === 'roulette') acts.innerHTML = hubRouletteActionsHTML();
  else if (st.stage === 'event') acts.innerHTML = hubEventActionsHTML();
  else acts.innerHTML = hubLoginActionsHTML();
}
function renderHubStage() {
  var st = hubState; if (!st || !st.back) return;
  var body = st.back.querySelector('#bbfHubBody');
  var acts = st.back.querySelector('#bbfHubActions');
  var modal = st.modal;
  if (modal) {
    modal.setAttribute('data-hub-stage', st.stage);
    var wide = (st.days === 30) && (window.innerWidth || 1024) >= 760;
    modal.classList.toggle('wide', wide);
  }
  var hubEl = st.back.querySelector('.bbf-hub');
  if (hubEl) hubEl.setAttribute('data-hub-stage', st.stage);
  updateHubSteps();
  if (st.stage === 'roulette') { body.innerHTML = hubWheelStageHTML(); acts.innerHTML = hubRouletteActionsHTML(); }
  else if (st.stage === 'event') { body.innerHTML = hubEventHTML(); acts.innerHTML = hubEventActionsHTML(); }
  else { body.innerHTML = hubLoginHTML(); acts.innerHTML = hubLoginActionsHTML(); }
  hubCountUp(body);
  if (modal) { try { modal.scrollTop = 0; } catch (e) { /* noop */ } }
}
function paintHubRouletteResult(index, opts) {
  var st = hubState; if (!st || !st.back) return;
  var frameEl = st.back.querySelector('#bbfeatFrame');
  var resultEl = st.back.querySelector('#bbfeatWheelResult');
  if (resultEl) { resultEl.innerHTML = hubRouletteResultInner(index); resultEl.classList.add('show'); }
  if (frameEl) frameEl.classList.add('won');
  if (st.modal) st.modal.classList.add('landed');
  hubCountUp(resultEl);
  if (!opts || !opts.silent) {
    var flashEl = st.back.querySelector('#bbfeatWheelFlash');
    if (flashEl) { flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go'); }
    hubCelebrate(st.back.querySelector('.bbf-hub') || st.back, { colors: HUB_GOLD, count: 30, confetti: 68, tint: 'gold' });
    try { if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate([30, 40, 80, 40, 120]); } catch (eV) { /* noop */ }
  }
}
function hubRouletteFromIndex(index, granted) {
  var s = ROULETTE_SEGMENTS[index];
  return { index: index, granted: !!granted, label: s ? s.label : '' };
}
function startHubRouletteStage() {
  var st = hubState; if (!st || !st.back) return;
  var today = dateStr();
  var frameEl = st.back.querySelector('#bbfeatFrame');
  var wheel = st.back.querySelector('#bbfeatWheel');
  var resultEl = st.back.querySelector('#bbfeatWheelResult');
  var segCount = ROULETTE_SEGMENTS.length, seg = 360 / segCount;
  var done = S.roulette.date === today && S.roulette.granted && S.roulette.index >= 0;
  var pending = S.roulette.date === today && !S.roulette.granted && S.roulette.index >= 0;
  if (wheel) {
    var rot = done ? ((360 - (S.roulette.index * seg + seg / 2)) % 360) : 0;
    wheel.style.transform = 'rotate(' + rot + 'deg)';
  }
  if (done) {
    st.roulette = hubRouletteFromIndex(S.roulette.index, true);
    paintHubRouletteResult(S.roulette.index, { silent: true });
    var sub = st.back.querySelector('.bbf-hub-rl-head');
    if (sub) sub.classList.add('done');
    return;
  }
  if (pending) {
    grantRouletteResult();
    st.roulette = hubRouletteFromIndex(S.roulette.index, true);
    paintHubRouletteResult(S.roulette.index, { silent: false });
    featureAudio('rouletteLand');
    return;
  }
  if (st.spinning) return;
  st.spinning = true;
  var acts = st.back.querySelector('#bbfHubActions');
  if (acts) acts.innerHTML = hubRouletteActionsHTML();
  setTimeout(function () {
    if (hubState !== st) return;
    runHubSpin();
  }, 420);
}
function runHubSpin() {
  var st = hubState; if (!st || !st.back) return;
  var back = st.back, modal = st.modal;
  var frameEl = back.querySelector('#bbfeatFrame');
  var wheel = back.querySelector('#bbfeatWheel');
  var resultEl = back.querySelector('#bbfeatWheelResult');
  if (!wheel || !frameEl) return;
  audioUnlock();
  var today = dateStr();
  var segCount = ROULETTE_SEGMENTS.length, seg = 360 / segCount;
  var index = roulettePick(Math.random());
  S.roulette = { date: today, index: index, granted: false };
  saveStateNow();
  updateRouletteBadges();
  var targetCenter = index * seg + seg / 2;
  var startRot = 0;
  var delta = ((360 - targetCenter) - startRot) % 360;
  if (delta < 0) delta += 360;
  delta += 360 * (reducedMotion() ? 0 : 6);
  var dur = reducedMotion() ? 140 : 4300;
  var t0 = (window.performance && performance.now) ? performance.now() : Date.now();
  frameEl.classList.add('spinning');
  if (modal) modal.classList.add('spinning');
  if (resultEl) { resultEl.textContent = '回転中…'; resultEl.classList.remove('show'); }
  var lastSeg = -1;
  var s0 = ROULETTE_SEGMENTS[index];
  var jack = s0 && ((s0.kind === 'coin' && s0.amount >= 1000) || (s0.kind === 'gem' && s0.amount >= 5));
  function ease(t) { return 1 - Math.pow(1 - t, 5); }
  function getNow() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function step(now) {
    if (hubState !== st) return;
    var p = Math.min(1, (now - t0) / dur);
    var e = ease(p);
    var ang = startRot + delta * e;
    wheel.style.transform = 'rotate(' + ang + 'deg)';
    var ptr = ((360 - (ang % 360)) % 360 + 360) % 360;
    var si = Math.floor(ptr / seg) % segCount;
    if (si !== lastSeg) {
      lastSeg = si;
      featureAudio('rouletteTick', Math.round(now - t0));
      var bulbs = frameEl.querySelectorAll('.bbf-bulb');
      var bi = Math.round(ptr / seg) % Math.max(1, bulbs.length);
      Array.prototype.forEach.call(bulbs, function (b, k) { b.classList.toggle('hot', k === bi); });
    }
    if (p < 1) {
      if (window.requestAnimationFrame) requestAnimationFrame(step);
      else setTimeout(function () { step(getNow()); }, 16);
    } else {
      wheel.style.transform = 'rotate(' + ((360 - targetCenter) % 360) + 'deg)';
      frameEl.classList.remove('spinning');
      if (modal) modal.classList.remove('spinning');
      grantRouletteResult();
      st.spinning = false;
      st.roulette = hubRouletteFromIndex(index, true);
      featureAudio('rouletteLand');
      if (jack) setTimeout(function () { featureAudio('rainbowFanfare'); }, 180);
      else setTimeout(function () { featureAudio('winJingle'); }, 220);
      paintHubRouletteResult(index, { silent: false });
      renderHubActionsOnly();
    }
  }
  if (window.requestAnimationFrame) requestAnimationFrame(step);
  else setTimeout(function () { step(t0 + dur); }, 16);
}
function prepareHubEventStage() {
  var st = hubState; if (!st || st.event.fetched) return;
  st.event.fetched = true;
  var ev = hubEventInfo();
  st.event.info = ev;
  if (ev.gemGift > 0) {
    var r = callHook(['claimEventGift']);
    var res = (r.ok && r.value) ? r.value : null;
    if (!res) {
      var p = getProfile();
      if (p) {
        if (!p.eventClaimed) p.eventClaimed = {};
        var key = 'gemGift:' + dateStr();
        if (!p.eventClaimed[key]) {
          p.eventClaimed[key] = true;
          p.gems = Number(p.gems || 0) + ev.gemGift;
          if (p.stats) p.stats.gemsEarned = Number(p.stats.gemsEarned || 0) + ev.gemGift;
          saveProfile(p);
          res = { claimed: true, gem: ev.gemGift };
        } else res = { claimed: false, gem: 0 };
      }
    }
    if (res && res.claimed) { st.event.gemClaimed = true; st.event.gem = Number(res.gem) || ev.gemGift; }
    else if (ev.gemClaimed) { st.event.gemClaimed = true; st.event.gem = ev.gemGift; }
  } else if (ev.gemClaimed) {
    st.event.gemClaimed = true;
  }
}
function revealHubLoginFx() {
  var st = hubState; if (!st || !st.back) return;
  var host = st.back.querySelector('.bbf-hub') || st.back;
  audioUnlock();
  featureAudio('claimAll');
  var stamp = st.back.querySelector('#bbfHubStamp');
  if (stamp) { stamp.classList.remove('slam'); void stamp.offsetWidth; stamp.classList.add('slam'); }
  hubCountUp(st.back.querySelector('#bbfHubToday'));
  setTimeout(function () {
    if (hubState !== st) return;
    hubCelebrate(host, { colors: HUB_GOLD, count: 28, confetti: 54, tint: 'gold', yPct: 30 });
    featureAudio('winJingle');
  }, 130);
  /* v43: 連続ログインのドパドパ炎演出（3段階ティア） */
  var streakN = Math.max(1, Number(st.login.streak) || 1);
  setTimeout(function () {
    try {
      if (typeof window.BB_FLAME_CELEBRATE === 'function') {
        window.BB_FLAME_CELEBRATE({ kind: 'login', count: streakN, key: 'login-' + st.today + '-' + streakN });
      }
    } catch (eFl) { /* noop */ }
  }, 420);
  if (st.login.streak >= 7 && st.login.streak % 7 === 0) {
    setTimeout(function () { if (hubState === st) featureAudio('rainbowFanfare', 4); }, 560);
  }
}
function goHubStage(stage) {
  var st = hubState; if (!st) return;
  st.stage = stage === 'roulette' || stage === 'event' ? stage : 'login';
  if (st.stage === 'event') prepareHubEventStage();
  renderHubStage();
  if (st.stage === 'roulette') startHubRouletteStage();
  if (st.stage === 'event') {
    setTimeout(function () {
      if (hubState !== st || !st.back) return;
      var host = st.back.querySelector('.bbf-hub') || st.back;
      var ev = st.event.info || {};
      hubCelebrate(host, { colors: hubColors(ev.gemGift > 0 ? 'rainbow' : 'gold'), count: 36, confetti: 88, tint: 'rainbow', raysMs: 1900, big: true, yPct: 36 });
      featureAudio('rainbowFanfare', 5);
      setTimeout(function () { if (hubState === st) featureAudio('winJingle'); }, 420);
      try { if (navigator && typeof navigator.vibrate === 'function') navigator.vibrate([40, 40, 90, 40, 140]); } catch (eV) { /* noop */ }
    }, 240);
  }
}
function closeHub() {
  var st = hubState; if (!st) return;
  hubState = null;
  if (st.back && st.back.parentNode) { try { closeFeatureModal(); } catch (e) { /* noop */ } }
  if (typeof st.onDone === 'function') { try { st.onDone(); } catch (e2) { /* noop */ } }
  updateRouletteBadges();
  try {
    var scr = callHook(['getScreen']);
    if (scr.ok && scr.value === 'home') callHook(['navigate'], ['home']);
  } catch (e3) { /* noop */ }
}
function hubAct(act, el) {
  var st = hubState; if (!st) return;
  if (act === 'close') { closeHub(); return; }
  audioUnlock();
  if (act === 'cal-days') {
    st.days = Number(el.getAttribute('data-hub-arg')) === 30 ? 30 : 7;
    renderHubStage();
    return;
  }
  if (act === 'claim-login') {
    var res = claimLoginBonusFromCalendar();
    if (res && !res.already) {
      st.login.claimed = true;
      st.login.streak = res.streak;
      st.login.reward = res.reward;
      st.arrival = true;
      renderHubStage();
      revealHubLoginFx();
    } else if (res) {
      st.login.claimed = true;
      st.login.streak = res.streak;
      st.login.reward = res.reward;
      renderHubStage();
    }
    return;
  }
  if (act === 'next-roulette') { featureAudio('uiSwoosh'); goHubStage('roulette'); return; }
  if (act === 'next-event') { featureAudio('uiSwoosh'); goHubStage('event'); return; }
}
function openDailyHub(opts) {
  opts = opts || {};
  var li = hubLoginInfo();
  var startStage = opts.stage === 'roulette' || opts.stage === 'event' ? opts.stage : 'login';
  hubState = {
    today: dateStr(),
    stage: startStage,
    days: 7,
    arrival: !!opts.arrival,
    onDone: (typeof opts.onDone === 'function') ? opts.onDone : null,
    login: { streak: li.streak, previewStreak: li.previewStreak, reward: li.reward, claimed: li.claimed },
    roulette: { index: -1, granted: false, label: '' },
    event: { fetched: false, info: null, gemClaimed: false, gem: 0 },
    spinning: false
  };
  var back = openFeatureModal(hubShellHTML(), { cls: 'bbf-hub-dialog', sticky: true, wide: false });
  hubState.back = back;
  hubState.modal = back.querySelector('.bbfeat-modal');
  var modalEl = hubState.modal;
  if (modalEl) {
    modalEl.addEventListener('click', function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('[data-hub-act]') : null;
      if (!el) return;
      ev.preventDefault();
      var act = el.getAttribute('data-hub-act');
      safe(function () { hubAct(act, el); }, 'hub:' + act);
    });
  }
  var xBtn = back.querySelector('.bbfeat-modal-close');
  if (xBtn) xBtn.addEventListener('click', function () { if (hubState) { var s2 = hubState; hubState = null; if (typeof s2.onDone === 'function') { try { s2.onDone(); } catch (e0) { /* noop */ } } updateRouletteBadges(); } });
  if (startStage === 'event') prepareHubEventStage();
  renderHubStage();
  if (startStage === 'login' && opts.arrival) revealHubLoginFx();
  if (startStage === 'roulette') startHubRouletteStage();
  if (startStage === 'event') {
    setTimeout(function () {
      if (!hubState || !hubState.back) return;
      var host = hubState.back.querySelector('.bbf-hub') || hubState.back;
      hubCelebrate(host, { colors: HUB_RAINBOW, count: 36, confetti: 88, tint: 'rainbow', raysMs: 1900, big: true, yPct: 36 });
      featureAudio('rainbowFanfare', 5);
    }, 260);
  }
}

/* ================= クリック配線（注入UI共通） ================= */
document.addEventListener('click', function (ev) {
  var el = ev.target && ev.target.closest ? ev.target.closest('[data-bbfeat]') : null;
  if (!el) return;
  var act = el.getAttribute('data-bbfeat');
  safe(function () {
    switch (act) {
      case 'roulette': openDailyHub({ stage: 'roulette' }); break;
      case 'calendar': openDailyHub({ stage: 'login' }); break;
      case 'replay': openReplay(); break;
      case 'result-card': openResultCard(); break;
      case 'collection-rewards': openCollectionRewards(); break;
      case 'outfits': openOutfits(); break;
      case 'branch': openBranchMap(dungeonFloor() + 1); break;
      case 'spectate': {
        var input = document.getElementById('bbfeatSpectateCode');
        openSpectate(input ? input.value : '');
        break;
      }
      case 'rematch': {
        var existing = document.querySelector(
          '[data-act="cpu-rematch"], [data-act="online-rematch"], [data-act="local-rematch"], [data-act="ghost-rematch"]');
        if (existing) existing.click();
        else { navigate('versus'); toast('対戦メニューからもう一度相手を選んでね'); }
        break;
      }
    }
  }, 'click:' + act);
});

/* v45: データリセット時に features 側のローカル状態（連続記録・ルーレット等）も完全初期化する */
if (typeof window !== 'undefined') {
  window.BB_FEATURES_RESET = function () {
    try { S = defaultState(); saveStateNow(); } catch (e) { /* noop */ }
    try { closeFeatureModal(); } catch (e2) { /* noop */ }
  };
  window.BB_SYNC_BADGES = function () {
    try { updateRouletteBadges(); } catch (e3) { /* noop */ }
    try { syncMissionBadges(); } catch (e4) { /* noop */ }
  };
}

/* ================= 監視ループ ================= */
function refreshInjections() {
  if (tabBlocked()) return;
  safe(injectHomeShortcuts, 'home-shortcuts');
  safe(injectStatsPanel, 'stats-panel');
  safe(injectSpectatePanel, 'spectate');
  safe(injectPityBar, 'pity');
  safe(injectShopPanel, 'shop');
  safe(syncMissionBadges, 'mission-badge');
  safe(tickResultModal, 'result-modal');
}
var observerTimer = null;
function scheduleRefresh() {
  if (observerTimer) return;
  observerTimer = setTimeout(function () {
    observerTimer = null;
    refreshInjections();
  }, 140);
}
function boot() {
  loadState();
  safe(trackVisit, 'visit');
  refreshInjections();
  safe(updateRouletteBadges, 'roulette-badge');
  if (typeof MutationObserver !== 'undefined') {
    var observer = new MutationObserver(function (mutations) {
      var relevant = false;
      for (var i = 0; i < mutations.length; i++) {
        var target = mutations[i].target;
        if (target && target.closest && target.closest('.bbfeat-modal-backdrop, .bbfeat-toasts')) continue;
        relevant = true;
        break;
      }
      if (relevant) scheduleRefresh();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  setInterval(function () {
    if (tabBlocked()) return;
    safe(tickPlay, 'play');
    safe(syncMissionBadges, 'mission-badge');
    safe(tickResultModal, 'result-modal');
    safe(maybeWelcomeBack, 'welcome');
    safe(updateRouletteBadges, 'roulette-badge');
  }, 450);
  /* おかえりボーナスは本体のデイリーボーナスの後に */
  setTimeout(function () { safe(maybeWelcomeBack, 'welcome'); }, 1800);
  emit('ready', { version: 1 });
  if (window.BB_APP && typeof window.BB_APP === 'object') {
    window.BB_APP.features = PURE;
  }
}
/* v41: ログイン時のデイリーボーナス演出（本体の checkDailyBonus から呼ぶ）。
   連続ログイン＋カレンダー＋本日報酬 → ルーレット → イベント報酬まで
   まとめて楽しむデイリーハブを開く。 */
window.BB_CALENDAR_LOGIN_ANIM = function (res, onDone) {
  try { openDailyHub({ stage: 'login', arrival: res || {}, onDone: onDone }); } catch (eArr) { if (typeof onDone === 'function') { try { onDone(); } catch (e2) { /* noop */ } } }
};
/* テスト・外部から開ける窓口 */
window.BB_OPEN_DAILY_HUB = function (opts) { try { openDailyHub(opts || {}); return true; } catch (eH) { return false; } };
/* v43: ホームのオンライン補助バー「観戦」から開く */
window.BB_OPEN_SPECTATE = function (code) { try { openSpectate(code); return true; } catch (eSp) { return false; } };

function bbFeaturesStart() {
  if (window.BB_TAB_LOCK && typeof window.BB_TAB_LOCK.whenReady === 'function') {
    window.BB_TAB_LOCK.whenReady(function (active) { if (active) boot(); });
  } else boot();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bbFeaturesStart);
} else {
  bbFeaturesStart();
}
})();
