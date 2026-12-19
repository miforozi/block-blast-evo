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
/* 今日の盤面: 日付シードで全員同じ配牌列 */
var DAILY_SHAPE_IDS = [
  'single', 'domino_h', 'domino_v', 'line3_h', 'line3_v', 'line4_h', 'line4_v',
  'line5_h', 'line5_v', 'square2', 'rect3x2', 'rect2x3', 'square3',
  'corner_a', 'corner_b', 'corner_c', 'corner_d',
  'bigL_a', 'bigL_b', 'bigL_c', 'bigL_d',
  'midL_a', 'midL_b', 'midL_c', 'midL_d',
  'midJ_a', 'midJ_b', 'midJ_c', 'midJ_d',
  'tee_a', 'tee_b', 'tee_c', 'tee_d',
  'zig_h_a', 'zig_h_b', 'zig_v_a', 'zig_v_b', 'diag_a', 'diag_b'
];
/* 大物ほど出にくくする重み（詰みやすい配牌を減らす） */
function dailyShapeWeight(id) {
  if (id === 'square3') return 1;
  if (/^bigL/.test(id)) return 2;
  if (/^line5|^rect/.test(id)) return 3;
  if (id === 'single') return 2;
  return 5;
}
function dailySeed(day) { return hashStr('bbfeat-daily-board-' + day); }
function dailyTraySequence(day, trayCount) {
  var rng = mulberry(dailySeed(day));
  var weights = DAILY_SHAPE_IDS.map(dailyShapeWeight);
  var total = weights.reduce(function (a, b) { return a + b; }, 0);
  function pickShape() {
    var x = rng() * total;
    for (var i = 0; i < DAILY_SHAPE_IDS.length; i++) {
      x -= weights[i];
      if (x < 0) return DAILY_SHAPE_IDS[i];
    }
    return DAILY_SHAPE_IDS[0];
  }
  var out = [];
  var n = Math.max(1, trayCount || 60);
  for (var t = 0; t < n; t++) {
    var tray = [];
    for (var k = 0; k < 3; k++) tray.push({ shapeId: pickShape(), color: 1 + Math.floor(rng() * 9) });
    out.push(tray);
  }
  return out;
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
/* ダンジョンのボス（app.js の DUNGEON_BOSSES と同じ並び。5階ごとに登場） */
var DUNGEON_BOSSES = [
  { name: '深淵の王', quirk: 'おじゃま軽減・ピンチで反撃' },
  { name: 'アビスドレイク', quirk: '連続消しでおじゃま倍増' },
  { name: 'ゴールドゴーレム', quirk: '大きなブロックで複数ライン' },
  { name: 'ヘルウィッチ', quirk: 'ラインを消すたび余分におじゃま' },
  { name: '虚無の騎士', quirk: '数手ごとに下からせり上げる' }
];
function bossForFloor(floor) {
  var f = Math.max(1, Number(floor) || 1);
  if (f % 5 !== 0) return null;
  var bi = Math.floor((f - 1) / 5) % DUNGEON_BOSSES.length;
  return DUNGEON_BOSSES[bi];
}

var PURE = {
  hashStr: hashStr, mulberry: mulberry, dateStr: dateStr, addDaysStr: addDaysStr,
  daysBetween: daysBetween, calcStreak: calcStreak, calendarDays: calendarDays,
  ROULETTE_SEGMENTS: ROULETTE_SEGMENTS, roulettePick: roulettePick,
  seasonId: seasonId, seasonLabel: seasonLabel, seasonReward: seasonReward,
  dailySeed: dailySeed, dailyTraySequence: dailyTraySequence,
  comboTier: comboTier, COLLECTION_MILESTONES: COLLECTION_MILESTONES,
  branchRoutes: branchRoutes, DUNGEON_BOSSES: DUNGEON_BOSSES, bossForFloor: bossForFloor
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
    collectionClaimed: {}, outfits: [], inbox: [], knownOwned: null,
    season: { id: '', baseline: null, rating: 1000, peak: 1000, wins: 0, losses: 0, history: [] },
    replay: null,
    dailyBoard: { date: '', best: 0, plays: 0, rewardDate: '' },
    dungeon: { routeForFloor: 0, modifier: null, bosses: {} },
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
  back.innerHTML = '<div class="bbfeat-modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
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

/* ================= ホーム: パネル ================= */
function rouletteAvailable() { return S.roulette.date !== dateStr(); }
function inboxCount() { return (S.inbox || []).length; }
function homePanelHTML() {
  var today = dateStr();
  var p = getProfile() || {};
  var streak = Math.max(calcStreak(S.visitDays, today),
    (p.dailyBonusDate === today || p.dailyBonusDate === addDaysStr(today, -1)) ? Number(p.bonusStreak || 0) : 0);
  var claimable = missionClaimableCount();
  var season = S.season;
  function btn(act, icon, label, sub, badge) {
    return '<button type="button" class="bbfeat-home-btn" data-bbfeat="' + act + '">' +
      '<span class="bbfeat-home-ico">' + ico(icon, 22) + '</span>' +
      '<span class="bbfeat-home-txt"><b>' + label + '</b><small>' + sub + '</small></span>' +
      (badge ? '<span class="bbfeat-badge">' + badge + '</span>' : '') + '</button>';
  }
  return '<div class="bbfeat-panel bbfeat-home-panel" data-bbfeat-panel="home">' +
    '<div class="bbfeat-panel-head"><b>' + ico('sparkle', 18) + '今日のたのしみ</b>' +
    '<span class="bbfeat-season-chip">' + esc(seasonLabel(season.id || seasonId())) +
    ' レート' + fmt(season.rating) + '</span></div>' +
    '<div class="bbfeat-home-grid">' +
    btn('roulette', 'dice', '今日のルーレット', rouletteAvailable() ? '1日1回まわせるよ' : '今日は回し済み', rouletteAvailable() ? '!' : '') +
    btn('calendar', 'calendar', 'ログインカレンダー', streak + '日連続ログイン中', '') +
    btn('daily-board', 'board', '今日の盤面', '全員同じ配牌・ベスト' + fmt(S.dailyBoard.date === today ? S.dailyBoard.best : 0), '') +
    btn('replay', 'play', 'リプレイ再生', S.replay ? '前回のソロを見返す' : 'ソロを遊ぶと記録されるよ', '') +
    btn('missions', 'flag', 'ミッション', claimable > 0 ? '受け取り忘れがあるよ' : '報酬をチェック', claimable > 0 ? claimable : '') +
    btn('inbox', 'gift', '装備の受信箱', inboxCount() ? '新しい装備が待ってるよ' : '新しい装備はここに届くよ', inboxCount() || '') +
    btn('bosses', 'crown', 'ボス図鑑', 'ダンジョンのボスたち', '') +
    btn('season', 'medal', 'レートシーズン', seasonLabel(season.id || seasonId()), '') +
    '</div></div>';
}
function injectHomePanel() {
  if (currentScreen() !== 'home') return;
  if (document.querySelector('[data-bbfeat-panel="home"]')) return;
  var host = document.querySelector('.mhome') || document.querySelector('.home-mid') || document.querySelector('.home-grid');
  if (!host) return;
  var wrap = document.createElement('div');
  wrap.innerHTML = homePanelHTML();
  var panel = wrap.firstChild;
  var chips = host.querySelector('.mchips-wrap');
  if (chips && chips.parentNode === host) host.insertBefore(panel, chips.nextSibling);
  else if (host.classList.contains('home-mid')) host.insertBefore(panel, host.firstChild);
  else host.appendChild(panel);
}
function refreshHomePanel() {
  var panel = document.querySelector('[data-bbfeat-panel="home"]');
  if (!panel) return;
  var wrap = document.createElement('div');
  wrap.innerHTML = homePanelHTML();
  panel.parentNode.replaceChild(wrap.firstChild, panel);
}

/* ================= ホーム: 今日のルーレット ================= */
function openRoulette() {
  var today = dateStr();
  var seg = 360 / ROULETTE_SEGMENTS.length;
  var gradient = ROULETTE_SEGMENTS.map(function (s, i) {
    return s.color + ' ' + (i * seg) + 'deg ' + ((i + 1) * seg) + 'deg';
  }).join(',');
  var labels = ROULETTE_SEGMENTS.map(function (s, i) {
    return '<span class="bbfeat-wheel-label" style="transform:rotate(' + (i * seg + seg / 2) + 'deg)">' +
      '<b>' + esc(s.short) + '</b></span>';
  }).join('');
  var already = S.roulette.date === today;
  var pending = already && !S.roulette.granted && S.roulette.index >= 0;
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('dice', 24) + '今日のルーレット</h2>' +
    '<p class="bbfeat-sub">1日1回、はずれなし。何が出るかな？</p>' +
    '<div class="bbfeat-wheel-wrap"><div class="bbfeat-wheel-pointer"></div>' +
    '<div class="bbfeat-wheel" id="bbfeatWheel" style="background:conic-gradient(' + gradient + ')">' + labels +
    '<div class="bbfeat-wheel-center">GO</div></div></div>' +
    '<div class="bbfeat-wheel-result" id="bbfeatWheelResult">' +
    (pending ? '前回の結果：' + esc(ROULETTE_SEGMENTS[S.roulette.index].label) + '（未受取）'
      : already ? '今日はもう回したよ。また明日！' : '') + '</div>' +
    '<div class="bbfeat-actions">' +
    (pending
      ? '<button type="button" class="bbfeat-btn primary" id="bbfeatWheelClaim">受け取る</button>'
      : '<button type="button" class="bbfeat-btn primary" id="bbfeatWheelSpin"' + (already ? ' disabled' : '') + '>まわす！</button>') +
    '<button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>');
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  var claimBtn = back.querySelector('#bbfeatWheelClaim');
  if (claimBtn) claimBtn.addEventListener('click', function () { grantRouletteResult(); closeFeatureModal(); refreshHomePanel(); });
  var spinBtn = back.querySelector('#bbfeatWheelSpin');
  if (spinBtn && !already) {
    spinBtn.addEventListener('click', function () {
      spinBtn.disabled = true;
      var index = roulettePick(Math.random());
      /* 結果を先に保存して、リロードでの回し直しを防ぐ */
      S.roulette = { date: today, index: index, granted: false };
      saveStateNow();
      var wheel = back.querySelector('#bbfeatWheel');
      var target = 360 * 6 - (index * seg + seg / 2);
      var dur = reducedMotion() ? 60 : 3400;
      wheel.style.transition = 'transform ' + dur + 'ms cubic-bezier(.12,.72,.08,1)';
      wheel.style.transform = 'rotate(' + target + 'deg)';
      setTimeout(function () {
        grantRouletteResult();
        var res = back.querySelector('#bbfeatWheelResult');
        if (res) res.textContent = ROULETTE_SEGMENTS[index].label + ' が当たった！';
        confettiLite(back.querySelector('.bbfeat-modal'), 40);
        refreshHomePanel();
      }, dur + 80);
    });
  }
}
function grantRouletteResult() {
  if (S.roulette.granted || S.roulette.index < 0) return;
  var s = ROULETTE_SEGMENTS[S.roulette.index];
  S.roulette.granted = true;
  saveStateNow();
  grantReward({ coin: s.kind === 'coin' ? s.amount : 0, gem: s.kind === 'gem' ? s.amount : 0,
    itemId: s.kind === 'item' ? s.itemId : null, itemCount: s.kind === 'item' ? s.amount : 0 });
  toast('ルーレット：' + s.label + 'を受け取ったよ');
}

/* ================= ホーム: 連続ログインカレンダー ================= */
function openCalendar(days) {
  days = days === 30 ? 30 : 7;
  var today = dateStr();
  var p = getProfile() || {};
  var cells = calendarDays(S.visitDays, today, days, Number(p.bonusStreak || 0), p.dailyBonusDate || '');
  var streak = Math.max(calcStreak(S.visitDays, today),
    (p.dailyBonusDate === today || p.dailyBonusDate === addDaysStr(today, -1)) ? Number(p.bonusStreak || 0) : 0);
  var dow = ['日', '月', '火', '水', '木', '金', '土'];
  var html = '<h2 class="bbfeat-h">' + ico('calendar', 24) + '連続ログインカレンダー</h2>' +
    '<p class="bbfeat-sub">いま <b>' + streak + '日連続</b> ログイン中。この調子！</p>' +
    '<div class="bbfeat-cal-tabs">' +
    '<button type="button" class="bbfeat-chip' + (days === 7 ? ' active' : '') + '" data-cal="7">7日</button>' +
    '<button type="button" class="bbfeat-chip' + (days === 30 ? ' active' : '') + '" data-cal="30">30日</button></div>' +
    '<div class="bbfeat-cal' + (days === 30 ? ' cal30' : '') + '">' +
    cells.map(function (c) {
      return '<div class="bbfeat-cal-cell' + (c.visited ? ' visited' : '') + (c.isToday ? ' today' : '') + '">' +
        '<small>' + c.month + '/' + c.day + '（' + dow[c.dow] + '）</small>' +
        '<b>' + (c.visited ? '済' : '・') + '</b>' +
        (c.isToday ? '<span>今日</span>' : '') + '</div>';
    }).join('') + '</div>' +
    '<p class="bbfeat-note">7日・30日の節目を楽しみに、毎日ちょっとだけ顔を出してね。</p>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>わかった</button></div>';
  var back = openFeatureModal(html, { wide: days === 30 });
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  Array.prototype.forEach.call(back.querySelectorAll('[data-cal]'), function (b) {
    b.addEventListener('click', function () { openCalendar(Number(b.getAttribute('data-cal'))); });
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
    '[data-act="nav"][data-arg="missions"], [data-act="mtab"][data-arg="missions"], ' +
    '.mchip[data-arg="missions"], .drawer-item[data-arg="missions"]');
  Array.prototype.forEach.call(targets, function (el) {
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

/* ================= ソロ: コンボフレーム進化＋ベスト更新演出＋リプレイ記録 ================= */
var COLORS = ['#ef5350', '#ff9800', '#ffeb3b', '#66bb6a', '#26c6da', '#42a5f5', '#7e57c2', '#ec407a', '#8d6e63'];
function palette() {
  var c = data().COLORS;
  return Array.isArray(c) && c.length >= 9 ? c : COLORS;
}
var playRun = null; /* {wrapEl, mode, bestAtStart, celebrated, steps, lastBoardKey, startedAt, score, bestCombo} */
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
function startPlayRun(wrap, modeText) {
  var p = getProfile() || {};
  playRun = {
    wrapEl: wrap, mode: modeText, bestAtStart: Number(p.bestScore || 0),
    celebrated: false, steps: [], lastKey: '', startedAt: Date.now(),
    score: 0, bestCombo: 0, finished: false
  };
  var snap = boardSnapshot();
  if (snap) {
    playRun.lastKey = snap.join(',');
    playRun.steps.push({ t: 0, score: 0, board: snap });
  }
}
function finishPlayRun() {
  if (!playRun || playRun.finished) return;
  playRun.finished = true;
  if (isSoloLike(playRun.mode) && playRun.steps.length >= 3) {
    S.replay = {
      date: dateStr(), mode: playRun.mode, score: playRun.score,
      bestCombo: playRun.bestCombo, steps: playRun.steps.slice(-300)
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
  /* リプレイ記録（盤面スナップショットの差分） */
  if (isSoloLike(modeText)) {
    var snap = boardSnapshot();
    if (snap) {
      var key = snap.join(',');
      if (key !== playRun.lastKey) {
        var prev = playRun.steps.length ? playRun.steps[playRun.steps.length - 1].board : [];
        var added = [];
        for (var i = 0; i < 64; i++) if (snap[i] && !prev[i]) added.push(i);
        playRun.steps.push({
          t: Date.now() - playRun.startedAt, score: score, combo: combo,
          added: added, board: snap
        });
        if (playRun.steps.length > 320) playRun.steps.splice(1, playRun.steps.length - 320);
        playRun.lastKey = key;
      }
    }
  }
  safe(function () { tickDungeon(); }, 'dungeon');
}

/* ================= ソロ: リプレイ再生 ================= */
var replayTimer = null;
function miniBoardHTML(board, added) {
  var pal = palette();
  var addedSet = {};
  (added || []).forEach(function (i) { addedSet[i] = 1; });
  var html = '<div class="bbfeat-mini-board">';
  for (var i = 0; i < 64; i++) {
    var v = board ? Number(board[i] || 0) : 0;
    html += '<i class="' + (addedSet[i] ? 'added' : '') + '"' +
      (v ? ' style="background:' + esc(pal[(v - 1) % pal.length]) + '"' : '') + '></i>';
  }
  return html + '</div>';
}
function openReplay() {
  var rep = S.replay;
  if (!rep || !rep.steps || rep.steps.length < 2) {
    toast('まだリプレイがないよ。ソロを1回遊ぶと記録されるよ');
    return;
  }
  var idx = 0;
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('play', 24) + 'リプレイ再生</h2>' +
    '<p class="bbfeat-sub">' + esc(rep.date || '') + '・' + esc(rep.mode || 'ソロ') +
    '・スコア' + fmt(rep.score) + '・最大' + fmt(rep.bestCombo) + 'コンボ</p>' +
    '<div id="bbfeatReplayBoard"></div>' +
    '<div class="bbfeat-replay-meta" id="bbfeatReplayMeta"></div>' +
    '<input type="range" class="bbfeat-range" id="bbfeatReplayRange" min="0" max="' + (rep.steps.length - 1) + '" value="0">' +
    '<div class="bbfeat-actions">' +
    '<button type="button" class="bbfeat-btn ghost" id="bbfeatReplayPrev">前へ</button>' +
    '<button type="button" class="bbfeat-btn primary" id="bbfeatReplayPlay">再生</button>' +
    '<button type="button" class="bbfeat-btn ghost" id="bbfeatReplayNext">次へ</button>' +
    '<button type="button" class="bbfeat-btn ghost" data-bbfeat-close>閉じる</button></div>');
  var boardHost = back.querySelector('#bbfeatReplayBoard');
  var meta = back.querySelector('#bbfeatReplayMeta');
  var range = back.querySelector('#bbfeatReplayRange');
  var playBtn = back.querySelector('#bbfeatReplayPlay');
  function render() {
    var step = rep.steps[idx];
    boardHost.innerHTML = miniBoardHTML(step.board, step.added);
    meta.textContent = (idx + 1) + ' / ' + rep.steps.length + ' 手目・スコア ' + fmt(step.score) +
      (step.combo ? '・' + step.combo + 'コンボ' : '') +
      '・' + (Math.round((step.t || 0) / 100) / 10) + '秒';
    range.value = String(idx);
  }
  function stop() {
    if (replayTimer) { clearInterval(replayTimer); replayTimer = null; }
    playBtn.textContent = '再生';
  }
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  back.querySelector('#bbfeatReplayPrev').addEventListener('click', function () { stop(); idx = Math.max(0, idx - 1); render(); });
  back.querySelector('#bbfeatReplayNext').addEventListener('click', function () { stop(); idx = Math.min(rep.steps.length - 1, idx + 1); render(); });
  range.addEventListener('input', function () { stop(); idx = Number(range.value) || 0; render(); });
  playBtn.addEventListener('click', function () {
    if (replayTimer) { stop(); return; }
    if (idx >= rep.steps.length - 1) idx = 0;
    playBtn.textContent = '止める';
    replayTimer = setInterval(function () {
      idx++;
      if (idx >= rep.steps.length - 1) { idx = rep.steps.length - 1; render(); stop(); return; }
      render();
    }, reducedMotion() ? 700 : 420);
  });
  render();
}

/* ================= ソロ: 今日の盤面（全員同じ配牌・遊べるミニ盤面） ================= */
var FALLBACK_SHAPES = {
  single: [[0, 0]], domino_h: [[0, 0], [1, 0]], domino_v: [[0, 0], [0, 1]],
  line3_h: [[0, 0], [1, 0], [2, 0]], line3_v: [[0, 0], [0, 1], [0, 2]],
  line4_h: [[0, 0], [1, 0], [2, 0], [3, 0]], line4_v: [[0, 0], [0, 1], [0, 2], [0, 3]],
  line5_h: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]], line5_v: [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
  square2: [[0, 0], [1, 0], [0, 1], [1, 1]],
  rect3x2: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]],
  rect2x3: [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2]],
  square3: [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]],
  corner_a: [[0, 0], [0, 1], [1, 1]], corner_b: [[0, 0], [1, 0], [0, 1]],
  corner_c: [[0, 0], [1, 0], [1, 1]], corner_d: [[1, 0], [0, 1], [1, 1]],
  bigL_a: [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]], bigL_b: [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2]],
  bigL_c: [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], bigL_d: [[2, 0], [2, 1], [0, 2], [1, 2], [2, 2]],
  midL_a: [[0, 0], [0, 1], [0, 2], [1, 2]], midL_b: [[0, 1], [1, 1], [2, 0], [2, 1]],
  midL_c: [[0, 0], [1, 0], [1, 1], [1, 2]], midL_d: [[0, 0], [0, 1], [1, 0], [2, 0]],
  midJ_a: [[0, 0], [1, 0], [2, 0], [2, 1]], midJ_b: [[0, 0], [0, 1], [0, 2], [1, 0]],
  midJ_c: [[0, 0], [0, 1], [1, 1], [2, 1]], midJ_d: [[0, 2], [1, 0], [1, 1], [1, 2]],
  tee_a: [[0, 0], [1, 0], [2, 0], [1, 1]], tee_b: [[1, 0], [0, 1], [1, 1], [2, 1]],
  tee_c: [[0, 0], [0, 1], [1, 1], [0, 2]], tee_d: [[1, 0], [0, 1], [1, 1], [1, 2]],
  zig_h_a: [[1, 0], [2, 0], [0, 1], [1, 1]], zig_h_b: [[0, 0], [1, 0], [1, 1], [2, 1]],
  zig_v_a: [[0, 0], [0, 1], [1, 1], [1, 2]], zig_v_b: [[1, 0], [0, 1], [1, 1], [0, 2]],
  diag_a: [[0, 1], [1, 0]], diag_b: [[0, 0], [1, 1]]
};
function shapeCellsOf(shapeId) {
  var shapes = data().SHAPES || [];
  for (var i = 0; i < shapes.length; i++) {
    if (String(shapes[i].id) === String(shapeId) && Array.isArray(shapes[i].cells)) return shapes[i].cells;
  }
  return FALLBACK_SHAPES[shapeId] || [[0, 0]];
}
function openDailyBoard() {
  var today = dateStr();
  var sequence = dailyTraySequence(today, 120);
  var game = {
    board: new Array(64).fill(0), trayIndex: 0,
    tray: sequence[0].slice(), score: 0, combo: 0, grace: 3,
    lines: 0, over: false, selected: 0
  };
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('board', 24) + '今日の盤面</h2>' +
    '<p class="bbfeat-sub">' + today + ' の配牌は全員同じ。ピースを選んで、置きたい場所をタップしてね。</p>' +
    '<div class="bbfeat-daily-hud"><span>スコア <b id="bbfeatDailyScore">0</b></span>' +
    '<span id="bbfeatDailyCombo">ラインを消してコンボを繋ごう</span>' +
    '<span>今日のベスト <b>' + fmt(S.dailyBoard.date === today ? S.dailyBoard.best : 0) + '</b></span></div>' +
    '<div class="bbfeat-daily-board" id="bbfeatDailyBoard"></div>' +
    '<div class="bbfeat-daily-tray" id="bbfeatDailyTray"></div>' +
    '<div class="bbfeat-daily-msg" id="bbfeatDailyMsg"></div>' +
    '<div class="bbfeat-actions">' +
    '<button type="button" class="bbfeat-btn ghost" id="bbfeatDailyRetry">最初から</button>' +
    '<button type="button" class="bbfeat-btn primary" data-bbfeat-close>閉じる</button></div>',
    { wide: true });
  var boardEl = back.querySelector('#bbfeatDailyBoard');
  var trayEl = back.querySelector('#bbfeatDailyTray');
  var msgEl = back.querySelector('#bbfeatDailyMsg');
  var pal = palette();
  function canPlace(cells, ax, ay) {
    for (var i = 0; i < cells.length; i++) {
      var x = ax + cells[i][0], y = ay + cells[i][1];
      if (x < 0 || x > 7 || y < 0 || y > 7 || game.board[y * 8 + x]) return false;
    }
    return true;
  }
  function anyPlaceable(piece) {
    if (!piece) return false;
    var cells = shapeCellsOf(piece.shapeId);
    for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) if (canPlace(cells, x, y)) return true;
    return false;
  }
  function render() {
    boardEl.innerHTML = game.board.map(function (v, i) {
      return '<button type="button" class="bbfeat-daily-cell" data-cell="' + i + '"' +
        (v ? ' style="background:' + esc(pal[(v - 1) % pal.length]) + '"' : '') +
        ' aria-label="' + (i % 8 + 1) + '列' + (Math.floor(i / 8) + 1) + '行"></button>';
    }).join('');
    trayEl.innerHTML = game.tray.map(function (piece, idx) {
      if (!piece) return '<div class="bbfeat-daily-slot empty"></div>';
      var cells = shapeCellsOf(piece.shapeId);
      var maxX = 0, maxY = 0;
      cells.forEach(function (c) { maxX = Math.max(maxX, c[0]); maxY = Math.max(maxY, c[1]); });
      var dots = cells.map(function (c) {
        return '<i style="left:' + (c[0] * 18) + 'px;top:' + (c[1] * 18) + 'px;background:' +
          esc(pal[(piece.color - 1) % pal.length]) + '"></i>';
      }).join('');
      return '<button type="button" class="bbfeat-daily-slot' + (game.selected === idx ? ' selected' : '') +
        (anyPlaceable(piece) ? '' : ' unplaceable') + '" data-piece="' + idx + '">' +
        '<span class="bbfeat-daily-piece" style="width:' + ((maxX + 1) * 18) + 'px;height:' + ((maxY + 1) * 18) + 'px">' +
        dots + '</span></button>';
    }).join('');
    back.querySelector('#bbfeatDailyScore').textContent = fmt(game.score);
    back.querySelector('#bbfeatDailyCombo').textContent = game.combo > 0
      ? game.combo + 'コンボ・あと' + (game.grace + 1) + '回セーフ' : 'ラインを消してコンボを繋ごう';
    Array.prototype.forEach.call(trayEl.querySelectorAll('[data-piece]'), function (b) {
      b.addEventListener('click', function () {
        game.selected = Number(b.getAttribute('data-piece'));
        render();
      });
    });
    Array.prototype.forEach.call(boardEl.querySelectorAll('[data-cell]'), function (b) {
      b.addEventListener('click', function () { placeAt(Number(b.getAttribute('data-cell'))); });
    });
  }
  function finish() {
    game.over = true;
    var isBest = false;
    if (S.dailyBoard.date !== today) { S.dailyBoard.date = today; S.dailyBoard.best = 0; S.dailyBoard.plays = 0; }
    S.dailyBoard.plays++;
    if (game.score > S.dailyBoard.best) { S.dailyBoard.best = game.score; isBest = true; }
    var reward = null;
    if (S.dailyBoard.rewardDate !== today && game.score > 0) {
      S.dailyBoard.rewardDate = today;
      reward = { coin: Math.min(600, 100 + Math.floor(game.score / 50)), gem: game.score >= 8000 ? 3 : 1 };
      grantReward(reward);
    }
    saveStateNow();
    msgEl.innerHTML = '<b>終了！スコア ' + fmt(game.score) + '</b>' +
      (isBest ? '・今日のベスト更新！' : '') +
      (reward ? '<br>初回報酬：' + esc(rewardText(reward)) : '<br>また明日、同じ配牌で挑戦できるよ。');
    confettiLite(back.querySelector('.bbfeat-modal'), 36);
    refreshHomePanel();
  }
  function placeAt(cellIndex) {
    if (game.over) return;
    var piece = game.tray[game.selected];
    if (!piece) { msgEl.textContent = '先にピースを選んでね。'; return; }
    var cells = shapeCellsOf(piece.shapeId);
    var tx = cellIndex % 8, ty = Math.floor(cellIndex / 8);
    /* タップしたマスをピースのどこかで覆う置き方を優先して探す */
    var candidates = [];
    cells.forEach(function (c) { candidates.push([tx - c[0], ty - c[1]]); });
    candidates.push([tx, ty]);
    var anchor = null;
    for (var i = 0; i < candidates.length; i++) {
      if (canPlace(cells, candidates[i][0], candidates[i][1])) { anchor = candidates[i]; break; }
    }
    if (!anchor) { msgEl.textContent = 'そこには置けないよ。別の場所をタップしてね。'; return; }
    cells.forEach(function (c) {
      game.board[(anchor[1] + c[1]) * 8 + (anchor[0] + c[0])] = piece.color;
    });
    game.tray[game.selected] = null;
    /* ライン消去 */
    var rows = [], cols = [], x, y;
    for (y = 0; y < 8; y++) {
      var fullR = true;
      for (x = 0; x < 8; x++) if (!game.board[y * 8 + x]) fullR = false;
      if (fullR) rows.push(y);
    }
    for (x = 0; x < 8; x++) {
      var fullC = true;
      for (y = 0; y < 8; y++) if (!game.board[y * 8 + x]) fullC = false;
      if (fullC) cols.push(x);
    }
    var lines = rows.length + cols.length;
    rows.forEach(function (r) { for (var xx = 0; xx < 8; xx++) game.board[r * 8 + xx] = 0; });
    cols.forEach(function (c) { for (var yy = 0; yy < 8; yy++) game.board[yy * 8 + c] = 0; });
    var allClear = game.board.every(function (v) { return !v; });
    if (lines > 0) {
      game.combo++;
      game.grace = 3;
      game.lines += lines;
    } else if (game.combo > 0) {
      game.grace--;
      if (game.grace < 0) { game.combo = 0; game.grace = 3; }
    }
    var base = cells.length * 22 + 30 + lines * 110 + lines * lines * 52 + (allClear ? 1900 : 0);
    game.score += Math.round(base * (1 + game.combo * 0.4));
    msgEl.textContent = allClear ? '全消し！すごい！' : lines ? lines + 'ライン消去！' : '';
    if (game.tray.every(function (p) { return !p; })) {
      game.trayIndex++;
      game.tray = (sequence[game.trayIndex % sequence.length] || []).slice();
    }
    var nextSel = game.tray.findIndex(function (p) { return !!p; });
    if (nextSel >= 0) game.selected = nextSel;
    render();
    if (!game.tray.some(function (p) { return p && anyPlaceable(p); })) finish();
  }
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  back.querySelector('#bbfeatDailyRetry').addEventListener('click', function () { openDailyBoard(); });
  render();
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
/* 装備確認の受信箱: 所持品の差分で新規入手を拾う */
function ownedKeySet(p) {
  var set = {};
  CATS.forEach(function (c) {
    ((p && p.owned && p.owned[c.key]) || []).forEach(function (id) {
      set[c.key + ':' + id] = 1;
    });
  });
  return set;
}
function tickInbox() {
  var p = getProfile();
  if (!p || !p.owned) return;
  var now = ownedKeySet(p);
  if (!S.knownOwned) {
    /* 初回は今の所持品を基準にして、過去分で受信箱を埋めない */
    S.knownOwned = Object.keys(now);
    saveStateNow();
    return;
  }
  var known = {};
  S.knownOwned.forEach(function (k) { known[k] = 1; });
  var changed = false;
  Object.keys(now).forEach(function (key) {
    if (known[key]) return;
    var sep = key.indexOf(':');
    var cat = key.slice(0, sep), id = key.slice(sep + 1);
    var already = (S.inbox || []).some(function (e) { return e.cat === cat && String(e.id) === id; });
    if (!already) {
      S.inbox = (S.inbox || []).concat([{ cat: cat, id: id, at: Date.now() }]).slice(-60);
      changed = true;
    }
  });
  /* すでに装備している物は受信箱から外す（本体の「今すぐ使う？」で着た分） */
  var before = (S.inbox || []).length;
  S.inbox = (S.inbox || []).filter(function (e) {
    return !(p.equipped && String(p.equipped[e.cat]) === String(e.id));
  });
  if (S.inbox.length !== before) changed = true;
  var nowKeys = Object.keys(now);
  if (nowKeys.length !== S.knownOwned.length || changed) {
    S.knownOwned = nowKeys;
    saveState();
    if (changed) refreshHomePanel();
  }
}
function openInbox() {
  var list = S.inbox || [];
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('gift', 24) + '装備確認の受信箱</h2>' +
    '<p class="bbfeat-sub">新しく手に入れた装備だよ。今すぐ着るか、あとで決めるか選んでね。</p>' +
    '<div class="bbfeat-list">' + (list.length ? list.map(function (e, i) {
      var it = itemName(e.cat, e.id);
      var cat = CATS.filter(function (c) { return c.key === e.cat; })[0];
      return '<div class="bbfeat-list-row"><b>' + esc(it ? it.name : e.id) + '</b>' +
        '<span>' + esc(cat ? cat.label : e.cat) + (it && it.rarity ? '・' + esc(it.rarity) : '') + '</span>' +
        '<span class="bbfeat-row-btns">' +
        '<button type="button" class="bbfeat-btn small primary" data-equip="' + i + '">今すぐ使う</button>' +
        '<button type="button" class="bbfeat-btn small ghost" data-later="' + i + '">あとで</button></span></div>';
    }).join('') : '<p class="bbfeat-note">受信箱は空っぽだよ。ガチャやショップで新しい装備を手に入れると、ここに届くよ。</p>') +
    '</div>' +
    '<div class="bbfeat-actions">' +
    (list.length ? '<button type="button" class="bbfeat-btn ghost" id="bbfeatInboxClear">全部あとで</button>' : '') +
    '<button type="button" class="bbfeat-btn primary" data-bbfeat-close>閉じる</button></div>');
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
  var clear = back.querySelector('#bbfeatInboxClear');
  if (clear) clear.addEventListener('click', function () {
    S.inbox = [];
    saveStateNow();
    refreshHomePanel();
    closeFeatureModal();
  });
  Array.prototype.forEach.call(back.querySelectorAll('[data-equip]'), function (b) {
    b.addEventListener('click', function () {
      var e = S.inbox[Number(b.getAttribute('data-equip'))];
      if (!e) return;
      var set = {};
      set[e.cat] = e.id;
      if (applyEquippedSet(set)) toast('装備したよ');
      S.inbox = S.inbox.filter(function (x) { return x !== e; });
      saveStateNow();
      refreshHomePanel();
      openInbox();
    });
  });
  Array.prototype.forEach.call(back.querySelectorAll('[data-later]'), function (b) {
    b.addEventListener('click', function () {
      S.inbox.splice(Number(b.getAttribute('data-later')), 1);
      saveStateNow();
      refreshHomePanel();
      openInbox();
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
    '<button type="button" class="bbfeat-home-btn" data-bbfeat="inbox">' +
    '<span class="bbfeat-home-ico">' + ico('gift', 22) + '</span>' +
    '<span class="bbfeat-home-txt"><b>装備の受信箱</b><small>' +
    (inboxCount() ? inboxCount() + '件の新しい装備' : '新しい装備はここに届くよ') + '</small></span>' +
    (inboxCount() ? '<span class="bbfeat-badge">' + inboxCount() + '</span>' : '') + '</button>' +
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

/* ================= ダンジョン: 分岐マップ＋ボス図鑑 ================= */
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
function recordBossEncounter(floor, defeated) {
  var boss = bossForFloor(floor);
  if (!boss) return;
  var rec = S.dungeon.bosses[boss.name] || { seen: 0, defeated: 0, bestFloor: 0 };
  if (defeated) {
    if (rec._lastDefeatFloor !== floor || Date.now() - (rec._lastDefeatAt || 0) > 60000) {
      rec.defeated++;
      rec._lastDefeatFloor = floor;
      rec._lastDefeatAt = Date.now();
    }
  } else if (rec._lastSeenFloor !== floor || Date.now() - (rec._lastSeenAt || 0) > 60000) {
    rec.seen++;
    rec._lastSeenFloor = floor;
    rec._lastSeenAt = Date.now();
  }
  rec.bestFloor = Math.max(rec.bestFloor || 0, floor);
  S.dungeon.bosses[boss.name] = rec;
  saveState();
}
function openBossCatalog() {
  var p = getProfile() || {};
  var best = Math.max(Number(p.dungeonBest || 0),
    p.dungeonSave && p.dungeonSave.floor ? Number(p.dungeonSave.floor) : 0);
  var cards = DUNGEON_BOSSES.map(function (boss, i) {
    var firstFloor = (i + 1) * 5;
    var rec = S.dungeon.bosses[boss.name] || { seen: 0, defeated: 0 };
    var encountered = rec.seen > 0 || rec.defeated > 0 || best >= firstFloor;
    return '<div class="bbfeat-boss-card' + (encountered ? '' : ' unseen') + '">' +
      '<div class="bbfeat-boss-ico">' + (encountered ? ico('crown', 40) : '<span class="bbfeat-boss-q">?</span>') + '</div>' +
      '<b>' + (encountered ? esc(boss.name) : '？？？') + '</b>' +
      '<small>' + (encountered ? esc(boss.quirk) : '地下' + firstFloor + '階で出会えるかも') + '</small>' +
      '<span>' + (encountered
        ? '遭遇 ' + fmt(rec.seen) + '回・撃破 ' + fmt(rec.defeated) + '回'
        : '未遭遇') + '</span></div>';
  }).join('');
  var back = openFeatureModal(
    '<h2 class="bbfeat-h">' + ico('crown', 24) + 'ボス図鑑</h2>' +
    '<p class="bbfeat-sub">ダンジョンの5階ごとに現れるボスたち。全員に会えるかな？</p>' +
    '<div class="bbfeat-boss-grid">' + cards + '</div>' +
    '<div class="bbfeat-actions"><button type="button" class="bbfeat-btn primary" data-bbfeat-close>閉じる</button></div>',
    { wide: true });
  back.querySelector('[data-bbfeat-close]').addEventListener('click', closeFeatureModal);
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
  if (floor > 0) recordBossEncounter(floor, false);
  /* HUDの隣に常設バー（dgHud自体は本体が描き直すので外側に置く） */
  var hud = document.getElementById('dgHud');
  if (hud && !document.querySelector('[data-bbfeat-panel="dungeon"]')) {
    var bar = document.createElement('div');
    bar.className = 'bbfeat-panel bbfeat-inline-bar';
    bar.setAttribute('data-bbfeat-panel', 'dungeon');
    var mod = S.dungeon.modifier;
    bar.innerHTML = '<b>' + ico('map', 16) + '分岐マップ</b>' +
      (mod && mod.floor === floor ? '<span class="bbfeat-note-inline">' + esc(mod.name) + 'で進行中</span>' : '') +
      '<button type="button" class="bbfeat-btn small" data-bbfeat="branch">次の階のルートを選ぶ</button>' +
      '<button type="button" class="bbfeat-btn small ghost" data-bbfeat="bosses">ボス図鑑</button>';
    hud.parentNode.insertBefore(bar, hud.nextSibling);
  }
  /* 階クリアのモーダルに分岐カードを差し込む */
  var root = document.getElementById('modalRoot');
  if (root && root.querySelector('[data-act="dungeon-next"]') &&
      !root.querySelector('[data-bbfeat-panel="branch"]')) {
    var nextFloor = floor + 1;
    if (/ボス撃破/.test(root.textContent || '')) recordBossEncounter(floor, true);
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
      case 'daily-board': openDailyBoard(); break;
      case 'replay': openReplay(); break;
      case 'missions': navigate('missions'); break;
      case 'inbox': openInbox(); break;
      case 'bosses': openBossCatalog(); break;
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
  safe(injectHomePanel, 'home');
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
  safe(tickInbox, 'inbox');
  refreshInjections();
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
    safe(tickInbox, 'inbox');
    safe(tickSeason, 'season');
    safe(syncMissionBadges, 'mission-badge');
    safe(tickResultModal, 'result-modal');
    safe(maybeWelcomeBack, 'welcome');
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
