/* Goblockogle 追加機能（features.js）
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
  { label: 'ジェム3', short: 'ジェム3', kind: 'gem', amount: 3, weight: 14, color: '#26c6da' },
  { label: 'コイン500', short: '500', kind: 'coin', amount: 500, weight: 12, color: '#3ddc84' },
  { label: 'ハンマー1個', short: 'ハンマー', kind: 'item', itemId: 'item_hammer', amount: 1, weight: 12, color: '#ffb03a' },
  { label: 'ジェム5', short: 'ジェム5', kind: 'gem', amount: 5, weight: 9, color: '#ec407a' },
  { label: 'コイン1000', short: '1000', kind: 'coin', amount: 1000, weight: 8, color: '#ff8a3d' },
  { label: 'ジェム10', short: 'ジェム10', kind: 'gem', amount: 10, weight: 7, color: '#ffd83d' }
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
/* レートシーズン（月替わり） */
function seasonId(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
}
function seasonLabel(id) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(id || ''));
  if (!m) return 'シーズン';
  return m[1] + '年' + Number(m[2]) + '月シーズン';
}
function seasonReward(peak) {
  peak = Number(peak) || 1000;
  if (peak >= 1400) return { coin: 3000, gem: 30, rank: 'プラチナ級' };
  if (peak >= 1250) return { coin: 2000, gem: 20, rank: 'ゴールド級' };
  if (peak >= 1100) return { coin: 1200, gem: 12, rank: 'シルバー級' };
  if (peak >= 950) return { coin: 700, gem: 7, rank: 'ブロンズ級' };
  return { coin: 400, gem: 4, rank: 'ルーキー級' };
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
    { key: 'danger', name: '危険ルート', desc: 'ジェム' + (2 + Math.floor(f / 5)) + 'とコイン' + (300 + f * 30) + '。報酬は大きいが気を引き締めて。',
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
  seasonId: seasonId, seasonLabel: seasonLabel, seasonReward: seasonReward,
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
    season: { id: '', baseline: null, rating: 1000, peak: 1000, wins: 0, losses: 0, history: [] },
    replay: null,
    dungeon: { routeForFloor: 0, modifier: null },
    tourney: { rounds: null, updatedAt: 0 },
    lastResult: null, friendCodeSeen: ''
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
function saveState() {
  if (saveTimer) return;
  saveTimer = setTimeout(function () {
    saveTimer = null;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* 容量超過は無視 */ }
  }, 60);
}
function saveStateNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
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
function clickAct(act, arg) {
  var sel = '[data-act="' + act + '"]' + (arg != null ? '[data-arg="' + arg + '"]' : '');
  var btn = document.querySelector(sel);
  if (btn) { btn.click(); return true; }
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
    navigator.share({ title: title || 'Goblockogle', text: text }).catch(function () { /* キャンセルは無視 */ });
    return true;
  }
  copyText(text, '招待文');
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
var CATS = [
  { key: 'skin', label: 'スキン', data: 'SKINS' },
  { key: 'background', label: '背景', data: 'BACKGROUNDS' },
  { key: 'title', label: '称号', data: 'TITLES' },
  { key: 'font', label: 'フォント', data: 'FONTS' },
  { key: 'bgm', label: 'BGM', data: 'BGMS' },
  { key: 'icon', label: 'アイコン', data: 'ICONS' },
  { key: 'frame', label: 'フレーム', data: 'FRAMES' },
  { key: 'nameplate', label: 'ネームプレート', data: 'NAMEPLATES' },
  { key: 'effect', label: 'エフェクト', data: 'EFFECTS' },
  { key: 'boardframe', label: '盤面フレーム', data: 'BOARDFRAMES' }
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
  if (ev.key === 'Escape' && modalStack.length) closeFeatureModal();
});
function rewardText(r) {
  var parts = [];
  if (r.coin) parts.push('コイン' + fmt(r.coin));
  if (r.gem) parts.push('ジェム' + fmt(r.gem));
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
  if (q('.tn-bracket')) return 'tournament';
  if (q('.room-code') || q('.spinner')) return 'onlineWait';
  if (q('.gacha-layout') || q('.banner-hero')) return 'gacha';
  if (q('.versus-explain') || q('#versus-online') || q('.cpu-list')) return 'versus';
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
  var avail = rouletteAvailable();
  Array.prototype.forEach.call(document.querySelectorAll('[data-bbfeat="roulette"] .bbfeat-badge'), function (b) {
    if (avail) b.style.display = ''; else b.style.display = 'none';
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-bbfeat="roulette"]'), function (el) {
    el.classList.toggle('alert', avail);
  });
  var streak = currentStreak();
  Array.prototype.forEach.call(document.querySelectorAll('.bbfeat-nav-btn.calendar .bbfeat-nav-lbl, .bbfeat-mchip[data-bbfeat="calendar"] .bbfeat-chip-lbl'), function (el) {
    el.textContent = '連続' + streak + '日';
  });
}
function topNavShortcutsHTML() {
  var streak = currentStreak();
  var avail = rouletteAvailable();
  return '<div class="bbfeat-nav-shortcuts" data-bbfeat-panel="shortcuts">' +
    '<button type="button" class="bbfeat-nav-btn roulette' + (avail ? ' alert' : '') + '" data-bbfeat="roulette" aria-label="今日のルーレット" title="今日のルーレット">' +
     ico('dice', 19) + '<span class="bbfeat-nav-lbl">ルーレット</span>' + '<span class="bbfeat-badge"' + (avail ? '' : ' style="display:none"') + '>!</span></button>' +
    '<button type="button" class="bbfeat-nav-btn calendar" data-bbfeat="calendar" aria-label="ログインカレンダー" title="ログインカレンダー">' +
     ico('calendar', 19) + '<span class="bbfeat-nav-lbl">連続' + streak + '日</span></button>' +
   '</div>';
}
function homeChipsShortcutsHTML() {
  var streak = currentStreak();
  var avail = rouletteAvailable();
  return '<button type="button" class="mchip bbfeat-mchip roulette' + (avail ? ' alert' : '') + '" data-bbfeat="roulette">' +
   ico('dice', 18) + 'ルーレット' + '<span class="bbfeat-badge"' + (avail ? '' : ' style="display:none"') + '>!</span></button>' +
   '<button type="button" class="mchip bbfeat-mchip" data-bbfeat="calendar">' + ico('calendar', 18) + '<span class="bbfeat-chip-lbl">連続' + streak + '日</span></button>';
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
  var season = S.season;
  function btn(act, icon, label, sub, badge) {
    return '<button type="button" class="bbfeat-home-btn bbfeat-stat-btn" data-bbfeat="' + act + '">' +
      '<span class="bbfeat-home-ico">' + ico(icon, 22) + '</span>' +
      '<span class="bbfeat-home-txt"><b>' + label + '</b><small>' + sub + '</small></span>' +
      (badge ? '<span class="bbfeat-badge">' + badge + '</span>' : '') + '</button>';
  }
  return '<div class="bbfeat-panel bbfeat-stats-panel" data-bbfeat-panel="stats">' +
    '<div class="bbfeat-panel-head"><b>' + ico('sparkle', 18) + 'たのしみ・記録</b>' +
    '<span class="bbfeat-season-chip">' + esc(seasonLabel(season.id || seasonId())) + ' レート' + fmt(season.rating) + '</span></div>' +
    '<div class="bbfeat-home-grid bbfeat-stats-grid">' +
    btn('roulette', 'dice', '今日のルーレット', avail ? '1日1回まわせるよ' : '今日は回し済み', avail ? '!' : '') +
    btn('calendar', 'calendar', 'ログインカレンダー', streak + '日連続ログイン中', '') +
    btn('replay', 'play', 'リプレイ再生', S.replay ? '前回のソロを見返す' : 'ソロを遊ぶと記録されるよ', '') +
    btn('season', 'medal', 'レートシーズン', seasonLabel(season.id || seasonId()), '') +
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
function openCalendar(days) {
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
  Array.prototype.forEach.call(back.querySelectorAll('[data-bbfeat-close]'), function (b) { b.addEventListener('click', closeFeatureModal); });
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
      if (opts.reopen) { openCalendar(days); }
    });
  }
  var claimBtn = back.querySelector('#bbfCalClaim');
  if (claimBtn) claimBtn.addEventListener('click', function () {
    audioUnlock();
    var res = claimLoginBonusFromCalendar();
    if (res) showLoginResult(res, { reopen: true });
  });
  var replayBtn = back.querySelector('#bbfCalReplay');
  if (replayBtn) replayBtn.addEventListener('click', function () {
    var p2 = getProfile() || {};
    var st = Number(p2.bonusStreak || streak || 1);
    audioUnlock();
    showLoginResult({ already: true, streak: st, reward: loginBonusReward(st) }, { reopen: false });
  });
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
  render(0, { animate: false });
}

/* ================= 対戦: フレンドコード＋再戦／観戦／ブラケット／結果カード／シーズン ================= */
function roomCodeFromDOM() {
  var el = document.querySelector('.room-code');
  if (el) {
    var m = String(el.textContent || '').match(/[A-Za-z0-9]{6}/);
    if (m) return m[0].toUpperCase();
  }
  var input = document.getElementById('joinCode');
  if (input && /^[A-Za-z0-9]{6}$/.test(input.value.trim())) return input.value.trim().toUpperCase();
  return S.friendCodeSeen || '';
}
function inviteText(code) {
  var url = '';
  try { url = location.origin + location.pathname + '?code=' + encodeURIComponent(code); } catch (e) { url = ''; }
  return 'Goblockogleで対戦しよう！ルームコードは「' + code + '」だよ。' + (url ? '\n' + url : '');
}
function seasonCardHTML() {
  var s = S.season;
  var next = seasonReward(s.peak);
  return '<div class="bbfeat-season-card"><b>' + esc(seasonLabel(s.id || seasonId())) + '</b>' +
    '<span>シーズンレート <b>' + fmt(s.rating) + '</b>（最高 ' + fmt(s.peak) + '）</span>' +
    '<span>' + fmt(s.wins) + '勝 ' + fmt(s.losses) + '敗</span>' +
    '<small>月が変わるとリセット。今の最高なら報酬はコイン' + fmt(next.coin) + '＋ジェム' + fmt(next.gem) + '（' + next.rank + '）</small></div>';
}
function openSeason() {
  var hist = (S.season.history || []).slice(-6).reverse();
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('medal', 24) + 'レートシーズン</h2>' +
    seasonCardHTML() +
    (hist.length
      ? '<div class="bbfeat-list">' + hist.map(function (h) {
          return '<div class="bbfeat-list-row"><b>' + esc(seasonLabel(h.id)) + '</b>' +
            '<span>最高' + fmt(h.peak) + '・' + fmt(h.wins) + '勝' + fmt(h.losses) + '敗</span></div>';
        }).join('') + '</div>'
      : '<p class="bbfeat-note">過去のシーズンはまだないよ。今月が最初のシーズン！</p>') +
    '<p class="bbfeat-note">シーズンレートは本体レートの増減に連動するよ。月替わりで1000に戻って、最高レートに応じた報酬がもらえる。</p>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>わかった</button></div>');
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
}
function versusPanelHTML() {
  var code = roomCodeFromDOM();
  return '<div class="bbfeat-panel" data-bbfeat-panel="versus">' +
    '<div class="bbfeat-panel-head"><b>' + ico('people', 18) + 'フレンド対戦・観戦・シーズン</b></div>' +
    seasonCardHTML() +
    '<div class="bbfeat-versus-row">' +
    (code
      ? '<span class="bbfeat-code-chip">コード <b>' + esc(code) + '</b></span>' +
        '<button type="button" class="bbfeat-btn small" data-bbfeat="copy-code">コードをコピー</button>' +
        '<button type="button" class="bbfeat-btn small" data-bbfeat="share-invite">招待文を送る</button>'
      : '<span class="bbfeat-note-inline">ルームを作ると、ここにフレンドコードと招待ボタンが出るよ。</span>' +
        '<button type="button" class="bbfeat-btn small" data-bbfeat="create-room">ルーム作成</button>') +
    '</div>' +
    '<div class="bbfeat-versus-row">' +
    '<input type="text" class="bbfeat-input" id="bbfeatSpectateCode" maxlength="6" placeholder="観戦コード" autocomplete="off">' +
    '<button type="button" class="bbfeat-btn small" data-bbfeat="spectate">観戦する</button>' +
    '<button type="button" class="bbfeat-btn small ghost" data-bbfeat="bracket">ブラケット</button>' +
    '<button type="button" class="bbfeat-btn small ghost" data-bbfeat="result-card">結果カード</button>' +
    '</div></div>';
}
function injectVersusPanel() {
  var screen = currentScreen();
  if (screen !== 'versus' && screen !== 'onlineWait') return;
  if (document.querySelector('[data-bbfeat-panel="versus"]')) return;
  var anchor = document.querySelector('.versus-explain') ||
    document.querySelector('.card.center') || document.querySelector('#app .card');
  if (!anchor || !anchor.parentNode) return;
  var wrap = document.createElement('div');
  wrap.innerHTML = versusPanelHTML();
  anchor.parentNode.insertBefore(wrap.firstChild, anchor.nextSibling);
  var codeEl = document.querySelector('.room-code');
  if (codeEl) {
    var code = roomCodeFromDOM();
    if (code && S.friendCodeSeen !== code) { S.friendCodeSeen = code; saveState(); }
  }
}
/* 観戦: サーバーの spectator 対応を前提に、複数経路を順に試す */
var spectateTimer = null;
function playerId() {
  try { return localStorage.getItem(PLAYER_KEY) || ''; } catch (e) { return ''; }
}
function apiPost(path, body) {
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
      '<p class="bbfeat-note">6文字のルームコードを入力してね。対戦する友達にコードを教えてもらおう。</p>';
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
/* トーナメントブラケット */
function captureBracket() {
  var root = document.querySelector('.tn-bracket');
  if (!root) return null;
  var rounds = [];
  Array.prototype.forEach.call(root.querySelectorAll('.tn-round'), function (roundEl) {
    var head = roundEl.querySelector('.tn-round-head');
    var matches = [];
    Array.prototype.forEach.call(roundEl.querySelectorAll('.tn-match'), function (matchEl) {
      var slots = [];
      Array.prototype.forEach.call(matchEl.querySelectorAll('.tn-slot'), function (slot) {
        slots.push({
          text: String(slot.textContent || '').replace(/\s+/g, ' ').trim(),
          win: slot.classList.contains('win'),
          me: slot.classList.contains('me'),
          empty: slot.classList.contains('empty')
        });
      });
      matches.push(slots);
    });
    rounds.push({ name: head ? head.textContent.trim() : '', matches: matches });
  });
  if (rounds.length) {
    S.tourney = { rounds: rounds, updatedAt: Date.now() };
    saveState();
  }
  return rounds.length ? rounds : null;
}
function openBracket() {
  var rounds = captureBracket() || S.tourney.rounds;
  if (!rounds || !rounds.length) {
    var back0 = openFeatureModal(
      '<h2 class="bbfeat-h">' + ico('trophy', 24) + 'トーナメントブラケット</h2>' +
      '<p class="bbfeat-sub">まだトーナメントの記録がないよ。CPUトーナメントを始めると、ここに対戦表が残るよ。</p>' +
      '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" id="bbfeatBracketGo">トーナメントへ</button>' +
      '<button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>');
    back0.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
    back0.querySelector('#bbfeatBracketGo').addEventListener('click', function () {
      closeFeatureModal();
      if (!clickAct('tourney-start')) navigate('versus');
    });
    return;
  }
  var html = '<h2 class="bbfeat-h">' + ico('trophy', 24) + 'トーナメントブラケット</h2>' +
    '<div class="bbfeat-bracket">' + rounds.map(function (round) {
      return '<div class="bbfeat-bracket-round"><div class="bbfeat-bracket-head">' + esc(round.name) + '</div>' +
        round.matches.map(function (slots) {
          return '<div class="bbfeat-bracket-match">' + slots.map(function (s) {
            return '<div class="bbfeat-bracket-slot' + (s.win ? ' win' : '') + (s.me ? ' me' : '') +
              (s.empty ? ' empty' : '') + '">' + esc(s.text || '未定') + '</div>';
          }).join('') + '</div>';
        }).join('') + '</div>';
    }).join('') + '</div>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>閉じる</button></div>';
  var back = openFeatureModal(html, { wide: true });
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
}
function injectTournamentButton() {
  if (currentScreen() !== 'tournament') return;
  captureBracket();
  if (document.querySelector('[data-bbfeat-panel="bracket"]')) return;
  var bracket = document.querySelector('.tn-bracket');
  if (!bracket || !bracket.parentNode) return;
  var bar = document.createElement('div');
  bar.className = 'bbfeat-panel bbfeat-inline-bar';
  bar.setAttribute('data-bbfeat-panel', 'bracket');
  bar.innerHTML = '<b>対戦表を大きく見る</b>' +
    '<button type="button" class="bbfeat-btn small" data-bbfeat="bracket">ブラケット表示</button>' +
    '<button type="button" class="bbfeat-btn small ghost" data-bbfeat="result-card">結果カード</button>';
  bracket.parentNode.insertBefore(bar, bracket);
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
  ctx.fillText('Goblockogle', 450, 125);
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
        navigator.share({ title: 'Goblockogle 結果カード', text: inviteTextSafe(result), files: [file] })
          .catch(function () { /* キャンセル無視 */ });
      } else {
        shareText(inviteTextSafe(result), 'Goblockogle 結果');
      }
    }, 'image/png');
  });
}
function inviteTextSafe(result) {
  return 'Goblockogle ' + (result.mode || '') + 'で' + fmt(result.score) + '点！' + (result.title || '');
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
  if (actions && !actions.querySelector('[data-bbfeat="result-card"]')) {
    var cardBtn = document.createElement('button');
    cardBtn.type = 'button';
    cardBtn.className = 'btn ghost';
    cardBtn.setAttribute('data-bbfeat', 'result-card');
    cardBtn.textContent = '結果カード';
    actions.appendChild(cardBtn);
    var hasRematch = actions.querySelector('[data-act="cpu-rematch"], [data-act="online-rematch"], [data-act="local-rematch"], [data-act="solo-restart"]');
    if (!hasRematch && /勝利|敗北|勝ち/.test(title)) {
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
  /* シーズン勝敗（対戦結果のときだけ） */
  if (/勝利|の勝ち/.test(title) && !/トーナメント|ローカル/.test(title + mode)) { S.season.wins++; saveState(); }
  else if (/敗北/.test(title) && !/ローカル/.test(mode)) { S.season.losses++; saveState(); }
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
        '<span>コイン' + fmt(m.coin) + '＋ジェム' + fmt(m.gem) + '</span>' +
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

/* ================= 起動・訪問記録・シーズン進行 ================= */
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
function tickSeason() {
  var p = getProfile();
  if (!p) return;
  var id = seasonId();
  var rating = Number(p.rating != null ? p.rating : 1000);
  /* サーバー側シーズンフィールドがあれば優先 */
  var serverSeason = p.seasonRating != null ? Number(p.seasonRating)
    : (p.season && p.season.rating != null ? Number(p.season.rating) : null);
  if (!S.season.id) {
    S.season.id = id;
    S.season.baseline = rating;
    S.season.rating = serverSeason != null ? serverSeason : 1000;
    S.season.peak = S.season.rating;
    saveStateNow();
    return;
  }
  if (S.season.id !== id) {
    var reward = seasonReward(S.season.peak);
    S.season.history = (S.season.history || []).concat([{
      id: S.season.id, peak: S.season.peak, wins: S.season.wins, losses: S.season.losses
    }]).slice(-12);
    var prevLabel = seasonLabel(S.season.id);
    S.season.id = id;
    S.season.baseline = rating;
    S.season.rating = 1000;
    S.season.peak = 1000;
    S.season.wins = 0;
    S.season.losses = 0;
    saveStateNow();
    grantReward(reward);
    setTimeout(function () {
      toast(prevLabel + 'おつかれさま！シーズン報酬 ' + rewardText(reward) + 'を受け取ったよ', 4200);
    }, 1200);
    return;
  }
  var next = serverSeason != null ? serverSeason
    : 1000 + (rating - Number(S.season.baseline != null ? S.season.baseline : rating));
  if (next !== S.season.rating) {
    S.season.rating = next;
    S.season.peak = Math.max(S.season.peak || 1000, next);
    saveState();
  }
}

/* ================= クリック配線（注入UI共通） ================= */
document.addEventListener('click', function (ev) {
  var el = ev.target && ev.target.closest ? ev.target.closest('[data-bbfeat]') : null;
  if (!el) return;
  var act = el.getAttribute('data-bbfeat');
  safe(function () {
    switch (act) {
      case 'roulette': openRoulette(); break;
      case 'calendar': openCalendar(7); break;
      case 'replay': openReplay(); break;
      case 'season': openSeason(); break;
      case 'bracket': openBracket(); break;
      case 'result-card': openResultCard(); break;
      case 'collection-rewards': openCollectionRewards(); break;
      case 'outfits': openOutfits(); break;
      case 'branch': openBranchMap(dungeonFloor() + 1); break;
      case 'copy-code': {
        var code = roomCodeFromDOM();
        if (code) copyText(code, 'ルームコード');
        else toast('まだコードがないよ。ルームを作成してね');
        break;
      }
      case 'share-invite': {
        var code2 = roomCodeFromDOM();
        if (code2) shareText(inviteText(code2), 'Goblockogle 対戦招待');
        else toast('まだコードがないよ。ルームを作成してね');
        break;
      }
      case 'create-room':
        if (!clickAct('online-create')) toast('オンライン対戦のルーム作成を押してね');
        break;
      case 'spectate': {
        var input = document.getElementById('bbfeatSpectateCode');
        openSpectate(input ? input.value : '');
        break;
      }
      case 'rematch': {
        var existing = document.querySelector(
          '[data-act="cpu-rematch"], [data-act="online-rematch"], [data-act="local-rematch"]');
        if (existing) existing.click();
        else { navigate('versus'); toast('対戦メニューからもう一度相手を選んでね'); }
        break;
      }
    }
  }, 'click:' + act);
});

/* ================= 監視ループ ================= */
function refreshInjections() {
  safe(injectHomeShortcuts, 'home-shortcuts');
  safe(injectStatsPanel, 'stats-panel');
  safe(injectVersusPanel, 'versus');
  safe(injectTournamentButton, 'tournament');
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
  safe(tickSeason, 'season');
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
    safe(tickPlay, 'play');
    safe(tickSeason, 'season');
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
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
})();
