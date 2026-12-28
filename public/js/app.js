/* ブラストパズル — app.js（全画面UI・状態管理・オンラインクライアント）
  契約: docs/DEPLOY.md。BB_DATA / BB_ENGINE / BB_AUDIO は別ファイルが提供する。 */
(function () {
'use strict';

/* ================= 基本ユーティリティ ================= */
var D = window.BB_DATA || {};
var E = window.BB_ENGINE || {};
var A = window.BB_AUDIO || {};
var $ = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
/* ================= v37: 同じ端末での複数タブ同時オープンを防ぐロック =================
   ・localStorage のハートビート（約1秒ごと）＋ BroadcastChannel で別タブの生存を確認する。
   ・tabId は sessionStorage に持つので、同じタブのリロード・強制更新では自己ロックしない。
   ・pagehide / beforeunload で自分のロックを解放し、PING には即座に PONG を返す。
   ・2つ目のタブはゲーム初期化・保存・API通信・ポーリングを止め、全画面オーバーレイを出す。
   ・オーバーレイには「状態を再確認」と「前のタブを閉じてこちらを使う」を用意する。 */
var TABLOCK_KEY = 'bb_tab_lock_v1';
var TABLOCK_CH = 'bb_tab_lock_v1';
var TABLOCK_STALE_MS = 5000;
var BB_TAB_LOCK = (function () {
 var id = '';
 try {
  id = sessionStorage.getItem('bb_tab_id') || '';
  if (!id) { id = 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('bb_tab_id', id); }
 } catch (e0) { id = 'tab-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
 var state = 'checking'; /* checking | active | blocked */
 var waiters = [], blockedCbs = [], pongCbs = [];
 var ch = null, hbTimer = null, releaseDone = false;
 var epoch = 1, owner = '';
 function now() { return Date.now(); }
 function readLock() {
  try { var raw = localStorage.getItem(TABLOCK_KEY); if (!raw) return null; var o = JSON.parse(raw); return (o && o.id) ? o : null; } catch (e) { return null; }
 }
 function writeLock(ep) {
  try { localStorage.setItem(TABLOCK_KEY, JSON.stringify({ id: id, ts: now(), epoch: ep || 1 })); } catch (e) { /* noop */ }
 }
 function removeLock() {
  try { var cur = readLock(); if (cur && cur.id === id) localStorage.removeItem(TABLOCK_KEY); } catch (e) { /* noop */ }
 }
 function post(m) { try { if (ch) ch.postMessage(m); } catch (e) { /* noop */ } }
 function openChannel() {
  if (ch || typeof BroadcastChannel === 'undefined') return;
  try {
   ch = new BroadcastChannel(TABLOCK_CH);
   ch.onmessage = function (ev) {
    var m = ev && ev.data; if (!m || !m.type || m.from === id) return;
    if (m.type === 'PING') {
     if (state === 'active') post({ type: 'PONG', from: id, ts: now() });
    } else if (m.type === 'PONG') {
     if (state === 'blocked') { owner = m.from || owner; }
     var cbs = pongCbs.slice(); pongCbs = [];
     for (var i = 0; i < cbs.length; i++) { try { cbs[i](m.from || ''); } catch (e) { /* noop */ } }
    } else if (m.type === 'TAKEOVER') {
     if (state === 'active') yieldToOther();
    } else if (m.type === 'RELEASE') {
     if (state === 'blocked' && owner === m.from) owner = '';
    }
   };
  } catch (e1) { ch = null; }
 }
 function waitPong(ms, cb) {
  var done = false;
  function finish(from) {
   if (done) return; done = true;
   try { cb(from || ''); } catch (e) { /* noop */ }
  }
  pongCbs.push(finish);
  post({ type: 'PING', from: id });
  setTimeout(function () { finish(''); }, ms);
 }
 function stopHeartbeat() { if (hbTimer) { clearInterval(hbTimer); hbTimer = null; } }
 function startHeartbeat() {
  stopHeartbeat();
  writeLock(epoch);
  hbTimer = setInterval(function () {
   if (state !== 'active') { stopHeartbeat(); return; }
   var cur = readLock();
   if (cur && cur.id !== id && Number(cur.epoch || 0) > epoch) { yieldToOther(); return; }
   writeLock(epoch);
   post({ type: 'BEAT', from: id, epoch: epoch });
  }, 1000);
 }
 function notifyBlocked() {
  for (var i = 0; i < blockedCbs.length; i++) { try { blockedCbs[i](); } catch (e) { /* noop */ } }
  showOverlay('');
 }
 function activate(claim) {
  state = 'active';
  releaseDone = false;
  openChannel();
  if (claim) writeLock(epoch);
  startHeartbeat();
  var w = waiters.slice(); waiters = [];
  for (var i = 0; i < w.length; i++) { try { w[i](true); } catch (e) { /* noop */ } }
 }
 function becomeBlocked(byId) {
  if (state === 'blocked') return;
  state = 'blocked';
  stopHeartbeat();
  openChannel();
  owner = byId || '';
  notifyBlocked();
  var w = waiters.slice(); waiters = [];
  for (var i = 0; i < w.length; i++) { try { w[i](false); } catch (e) { /* noop */ } }
 }
 function yieldToOther() {
  if (state !== 'active') return;
  state = 'blocked';
  stopHeartbeat();
  var cur = readLock();
  owner = (cur && cur.id !== id) ? cur.id : '';
  notifyBlocked();
 }
 function overlayHTML() {
  return '<div class="bb-tablock-card" role="alertdialog" aria-modal="true" aria-labelledby="bbTabLockTitle">' +
   '<div class="bb-tablock-ico" aria-hidden="true"><svg viewBox="0 0 64 64" width="60" height="60" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="6" y="11" width="33" height="25" rx="5"/><path d="M12 18h13M12 24h9"/>' +
    '<rect x="25" y="25" width="33" height="27" rx="5" fill="rgba(6,30,70,.95)"/><path d="M32 34h13M32 41h10"/>' +
    '<circle cx="51" cy="13" r="7" fill="rgba(255,216,61,.22)" stroke="#ffd83d"/><path d="M51 9.5v4.5M51 16.6v.4" stroke="#ffd83d" stroke-width="3.6"/></svg></div>' +
   '<div class="bb-tablock-kicker">SINGLE TAB ONLY</div>' +
   '<h2 id="bbTabLockTitle">すでに別のタブでブラストパズルが開かれています</h2>' +
   '<p class="bb-tablock-lead">同じ端末で複数のタブを同時に開くと、セーブがぶつかって消えたり壊れたりすることがあります。<br>いま開いているタブでそのまま遊んでね。</p>' +
   '<div class="bb-tablock-actions">' +
    '<button type="button" class="bb-tablock-btn ghost" id="bbTabLockRecheck">状態を再確認</button>' +
    '<button type="button" class="bb-tablock-btn primary" id="bbTabLockTakeover">前のタブを閉じてこちらを使う</button>' +
   '</div>' +
   '<div class="bb-tablock-note" id="bbTabLockNote"></div>' +
   '</div>';
 }
 function ensureOverlay() {
  var el = document.getElementById('bbTabLockOverlay');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'bbTabLockOverlay'; el.className = 'bb-tablock';
  el.innerHTML = overlayHTML();
  (document.body || document.documentElement).appendChild(el);
  var rc = el.querySelector('#bbTabLockRecheck'), tk = el.querySelector('#bbTabLockTakeover');
  if (rc) rc.addEventListener('click', function () { recheck(); });
  if (tk) tk.addEventListener('click', function () { takeOver(); });
  return el;
 }
 function showOverlay(reason) {
  try {
   var el = ensureOverlay();
   el.classList.add('show');
   document.documentElement.classList.add('bb-tab-locked');
   var note = el.querySelector('#bbTabLockNote');
   if (note) note.textContent = reason === 'takeover'
     ? '別のタブに切り替わったので、このタブの操作は止めました。こちらを使いたいときは下のボタンを押してね。'
     : '';
   var btn = el.querySelector('#bbTabLockRecheck');
   if (btn && btn.focus) { try { btn.focus({ preventScroll: true }); } catch (ef) { /* noop */ } }
  } catch (e) { /* noop */ }
 }
 function recheck() {
  var note = document.getElementById('bbTabLockNote');
  if (note) note.textContent = '状態を確認しています…';
  var cur = readLock();
  if (!cur || cur.id === id) {
   try { location.reload(); } catch (e0) { location.href = location.href; }
   return;
  }
  openChannel();
  waitPong(420, function (from) {
   if (from) {
    if (note) note.textContent = 'まだ別のタブで開かれています。そちらを閉じてから、もう一度「状態を再確認」を押してね。';
    return;
   }
   var cur2 = readLock();
   if (cur2 && cur2.id !== id && cur2.id === cur.id && (now() - Number(cur2.ts || 0)) < 1500) {
    if (note) note.textContent = 'まだ別のタブが開いているみたい。少し待ってからもう一度確認してね。';
    return;
   }
   if (note) note.textContent = '別のタブが閉じていたので、このタブを使えるようにするね…';
   try { location.reload(); } catch (e1) { location.href = location.href; }
  });
 }
 function takeOver() {
  var note = document.getElementById('bbTabLockNote');
  if (note) note.textContent = '前のタブを閉じて、こちらに切り替えています…';
  var cur = readLock();
  epoch = Math.max(Number(cur && cur.epoch) || 0, 0) + 1;
  openChannel();
  post({ type: 'TAKEOVER', from: id });
  writeLock(epoch);
  try { location.reload(); } catch (e) { location.href = location.href; }
 }
 function onPageHide() {
  if (state === 'active' && !releaseDone) {
   releaseDone = true;
   removeLock();
   post({ type: 'RELEASE', from: id });
   stopHeartbeat();
  }
  try { if (ch) { ch.close(); ch = null; } } catch (e) { /* noop */ }
 }
 window.addEventListener('pagehide', onPageHide);
 window.addEventListener('beforeunload', onPageHide);
 window.addEventListener('pageshow', function (ev) {
  if (!ev || !ev.persisted) return;
  releaseDone = false;
  openChannel();
  if (state === 'active') {
   var cur = readLock();
   if (cur && cur.id !== id && Number(cur.epoch || 0) >= epoch) { yieldToOther(); return; }
   epoch = Math.max(epoch, Number(cur && cur.epoch) || 0) + 1;
   writeLock(epoch);
   startHeartbeat();
  }
 });
 window.addEventListener('storage', function (ev) {
  if (ev.key !== TABLOCK_KEY || !ev.newValue) return;
  try {
   var o = JSON.parse(ev.newValue);
   if (o && o.id && o.id !== id && state === 'active' && Number(o.epoch || 0) >= epoch) yieldToOther();
  } catch (e) { /* noop */ }
 });
 function start() {
  openChannel();
  var cur = readLock();
  if (cur && cur.id === id) { epoch = Number(cur.epoch) || 1; activate(false); return; }
  waitPong(300, function (from) {
   if (state !== 'checking') return;
   if (from) { becomeBlocked(from); return; }
   var cur2 = readLock();
   if (cur2 && cur2.id === id) { epoch = Number(cur2.epoch) || 1; activate(false); return; }
   if (!ch && cur2 && cur2.id !== id && (now() - Number(cur2.ts || 0)) < TABLOCK_STALE_MS) { becomeBlocked(cur2.id); return; }
   epoch = Math.max(Number(cur2 && cur2.epoch) || 0, 0) + 1;
   activate(true);
  });
 }
 setTimeout(start, 0);
 return {
  whenReady: function (cb) {
   if (state === 'active') { try { cb(true); } catch (e1) { /* noop */ } return; }
   if (state === 'blocked') { try { cb(false); } catch (e2) { /* noop */ } return; }
   waiters.push(cb);
  },
  blocked: function () { return state === 'blocked'; },
  state: function () { return state; },
  id: function () { return id; },
  onBlocked: function (cb) { if (typeof cb === 'function') blockedCbs.push(cb); },
  recheck: recheck,
  takeOver: takeOver
 };
})();
window.BB_TAB_LOCK = BB_TAB_LOCK;
BB_TAB_LOCK.onBlocked(function () {
 try { var mr = document.getElementById('modalRoot'); if (mr) mr.innerHTML = ''; } catch (e) { /* noop */ }
 try { if (typeof stopDrag === 'function') stopDrag(); } catch (e2) { /* noop */ }
 try { var tr = document.getElementById('toastRoot'); if (tr) tr.innerHTML = ''; } catch (e3) { /* noop */ }
});
function tabLockBlocked() { try { return !!(window.BB_TAB_LOCK && window.BB_TAB_LOCK.blocked && window.BB_TAB_LOCK.blocked()); } catch (e) { return false; } }
function arr(x) { return Array.isArray(x) ? x : []; }
/* 招待リンク（?code=XXXXXX）から来たときの参加コード */
function inviteCodeFromURL() {
 try {
  var m = /[?&]code=([A-Za-z0-9]{6})/.exec(location.search || '');
  return m ? m[1].toUpperCase() : '';
 } catch (e) { return ''; }
}
var inviteCode = inviteCodeFromURL();
/* v44: アイコン・フレーム・称号などのコスメティック効果（ガジェット等）を一旦オフにして見た目だけにする。
   スキンの特殊効果は従来どおり（スキンは手を付けない）。 */
function isChromebookDevice() {
 try { return /CrOS/i.test(String(navigator.userAgent || '')); } catch (e) { return false; }
}
function isDefaultPlayerName(n) { return String(n == null ? '' : n).trim() === '\u30d7\u30ec\u30a4\u30e4\u30fc'; }

/* ================= 季節（四季） ================= */
/* 季節ガチャの見た目・パーティクル用。
   ?season=spring|summer|autumn|winter で強制でき、設定画面からも切り替えられる。 */
var SEASON_IDS = ['spring', 'summer', 'autumn', 'winter'];
var SEASON_LABELS = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
function seasonFromURL() {
 try {
  var m = /[?&]season=(spring|summer|autumn|winter)/i.exec(String(location.search || ''));
  return m ? m[1].toLowerCase() : '';
 } catch (e) { return ''; }
}
function isDebugMode() {
 try { return /[?&](debug=1|season=(spring|summer|autumn|winter))/i.test(String(location.search || '')); } catch (e) { return false; }
}
var seasonOverride = seasonFromURL();
function activeSeason() {
 if (seasonOverride && SEASON_LABELS[seasonOverride]) return seasonOverride;
 try {
  if (D && typeof D.seasonForDate === 'function') {
   var s = D.seasonForDate(new Date());
   if (SEASON_LABELS[s]) return s;
  }
 } catch (e) { /* データ未読込 */ }
 return 'winter';
}
function applySeasonData() {
 try {
  if (D && typeof D.applySeasonalSeason === 'function') D.applySeasonalSeason(activeSeason());
 } catch (e) { /* noop */ }
}
function setSeasonOverride(s) {
 seasonOverride = SEASON_LABELS[s] ? s : '';
 if (P && P.settings) { P.settings.seasonPreview = seasonOverride; save(); }
 applySeasonData();
 if (screen === 'gacha') show(screen);
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function fmt(n) { return Math.floor(Number(n) || 0).toLocaleString('ja-JP'); }
function esc(s) {
 return String(s == null ? '': s).replace(/[&<>"']/g, function (c) {
  return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
 });
}
function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>>0; }
function mulberry(seed) { var a = seed >>>0; return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>>15), 1 | a); t = (t + Math.imul(t ^ (t >>>7), 61 | t)) ^ t; return ((t ^ (t >>>14)) >>>0) / 4294967296; }; }
function shuffle(a, rng) { rng = rng || Math.random; for (var i = a.length - 1; i >0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
function pick(a) { return a[Math.floor(Math.random() * a.length)]; }
function pad2(n) { return (n < 10 ? '0': '') + n; }
function dateStr(d) { d = d || new Date(); return d.getFullYear() + '-'+ pad2(d.getMonth() + 1) + '-'+ pad2(d.getDate()); }
function todayStr() { return dateStr(new Date()); }
function addDays(d, n) { var x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); return x; }
function weekKey(d) { /* 月曜始まりの週キー = その週の月曜の日付 */
 d = d || new Date();
 var day = (d.getDay() + 6) % 7;
 return dateStr(addDays(d, -day));
}
function vibrate(pattern) {
 try { if (P && P.settings.vibration && navigator.vibrate) navigator.vibrate(pattern); } catch (e) { /* noop */ }
}

/* ================= カタログ正規化 ================= */
var FALLBACK_COLORS = ['#ff5252', '#ff9800', '#ffd83d', '#3ddc84', '#26c6da', '#42a5f5', '#7e57c2', '#ec407a', '#8d6e63'];
var COLORS = arr(D.COLORS).length >= 3 ? D.COLORS : FALLBACK_COLORS;
/* v45: 背景・称号・エフェクト・BGM・盤面フレーム・フォントの6カテゴリは概念ごと廃止。
   v51: アイコン・フレーム・ネームプレートも廃止し、スキン（キャラ）100%一本化。 */
var REMOVED_CATS_V45 = ['background', 'title', 'font', 'bgm', 'effect', 'boardframe', 'icon', 'frame', 'nameplate'];
var CATS = [
 { key: 'skin', label: 'キャラ', data: 'SKINS', ico: 'brick'}
];
function ico(name, size) { return (typeof ICO === 'function') ? ICO(name, size || 22) : ''; }
function coinIco(size) { return ico('coin', size || 21); }
function gemIco(size) { return ico('gem', size || 21); }
var CAT_BY_KEY = {};
CATS.forEach(function (c) { CAT_BY_KEY[c.key] = c; });
/* kind 文字列（単複・日本語）→ カテゴリkey */
var KIND_ALIAS = {
 skin: 'skin', skins: 'skin', 'スキン': 'skin', 'キャラ': 'skin'
};
function catItems(key) { var c = CAT_BY_KEY[key]; return c ? arr(D[c.data]) : []; }
/* アイテム索引: 起動時に Map を作り、ショップ描画・購入の線形探索をなくす。
   カタログは静的（季節切替でも差し替わらない）。boot で D が差し替わった場合だけ作り直す。 */
var ITEM_MAP = {};      /* cat -> Map(id文字列 -> item) */
var ANY_ITEM_MAP = null; /* id文字列 -> {cat, item}（先勝ち=旧線形探索と同じ順序） */
function buildItemMaps() {
 ITEM_MAP = {};
 ANY_ITEM_MAP = (typeof Map !== 'undefined') ? new Map() : null;
 CATS.forEach(function (c) {
  var m = (typeof Map !== 'undefined') ? new Map() : null;
  catItems(c.key).forEach(function (it) {
   if (m) m.set(String(it.id), it);
   if (ANY_ITEM_MAP && !ANY_ITEM_MAP.has(String(it.id))) ANY_ITEM_MAP.set(String(it.id), { cat: c.key, item: it });
  });
  ITEM_MAP[c.key] = m;
 });
 var im = (typeof Map !== 'undefined') ? new Map() : null;
 arr(D.ITEMS).forEach(function (it) {
  if (im) im.set(String(it.id), it);
  if (ANY_ITEM_MAP && !ANY_ITEM_MAP.has(String(it.id))) ANY_ITEM_MAP.set(String(it.id), { cat: 'item', item: it });
 });
 ITEM_MAP.item = im;
}
buildItemMaps();
function itemById(key, id) {
 var m = ITEM_MAP[key];
 if (m) return m.get(String(id)) || null;
 var list = key === 'item' ? arr(D.ITEMS) : catItems(key);
 for (var i = 0; i < list.length; i++) if (String(list[i].id) === String(id)) return list[i];
 return null;
}
function consumableById(id) { return itemById('item', id); }
function findAnyItem(id) { /* id からカテゴリ横断検索（ガチャpickup・セット用） */
 if (ANY_ITEM_MAP) return ANY_ITEM_MAP.get(String(id)) || null;
 for (var i = 0; i < CATS.length; i++) {
  var it = itemById(CATS[i].key, id);
  if (it) return { cat: CATS[i].key, item: it };
 }
 var it2 = consumableById(id);
 return it2 ? { cat: 'item', item: it2 } : null;
}
function rarityOf(item) { var r = String((item && item.rarity) || 'N').toUpperCase(); return ['N', 'R', 'SR', 'SSR', 'UR'].indexOf(r) >= 0 ? r : 'N'; }
function rarityBadge(item) { var r = rarityOf(item); return '<span class="rarity '+ r + '">'+ r + '</span>'; }
var RARITY_COIN = { N: 30, R: 80, SR: 200, SSR: 500, UR: 1500 };
var RARITY_GRAD = {
 N: 'linear-gradient(150deg,#8fa3ba,#5d718c)', R: 'linear-gradient(150deg,#42a5f5,#1565c0)',
 SR: 'linear-gradient(150deg,#b388ff,#6a1fb8)', SSR: 'linear-gradient(150deg,#ffd83d,#f2762e)',
 UR: 'linear-gradient(130deg,#ff5f6d,#ffc371,#7be495,#4cc9f0,#b388ff)'
};
/* price 正規化: {coin:n}|{gem:n}|数値|null → {coin:n,gem:n}|null */
function priceOf(item) {
 if (!item) return null;
 var p = item.price;
 if (p == null) return null;
 if (typeof p === 'number') return p >0 ? { coin: p, gem: 0 } : null;
 var coin = Number(p.coin != null ? p.coin : (p.coins || 0)) || 0;
 var gem = Number(p.gem != null ? p.gem : (p.gems || 0)) || 0;
 if (coin <= 0 && gem <= 0) return null;
 return { coin: coin, gem: gem };
}
function isGachaOnly(item) { return !!(item && (item.gachaOnly || priceOf(item) == null)); }
function priceHTML(price) {
 if (!price) return '<span class="price">ガチャ限定</span>';
 var parts = [];
 if (price.coin) parts.push(coinIco(19) + '<span class="'+ (P.coins < price.coin ? 'lack': '') + '">'+ fmt(price.coin) + '</span>');
 if (price.gem) parts.push(gemIco(19) + '<span class="'+ (P.gems < price.gem ? 'lack': '') + '">'+ fmt(price.gem) + '</span>');
 return '<span class="price">'+ parts.join('＋ ') + '</span>';
}
function canAfford(price) { return !!price && P.coins >= (price.coin || 0) && P.gems >= (price.gem || 0); }
function lackMessage(price) {
 if (price && price.gem && P.gems < price.gem) return '購入できません：エメラルドが足りないよ';
 return '購入できません：コインが足りないよ';
}
function spend(price) {
 if (!canAfford(price)) return false;
 P.coins -= price.coin || 0; P.gems -= price.gem || 0;
 updateCurrencyUI();
 return true;
}

/* ================= プロフィール ================= */
var playerId = null;
var P = null;
var onlineSessionId = 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);

function defaultProfile() {
 var owned = {}, equipped = {};
 var defaults = (D.DEFAULT_EQUIPMENT && typeof D.DEFAULT_EQUIPMENT === 'object') ? D.DEFAULT_EQUIPMENT : {};
 CATS.forEach(function (c) {
  var list = catItems(c.key);
  var defId = defaults[c.key] && itemById(c.key, defaults[c.key]) ? defaults[c.key]
   : (list.length ? list[0].id : null);
  owned[c.key] = defId != null ? [defId] : [];
  equipped[c.key] = defId;
 });
 var items = {};
 arr(D.ITEMS).forEach(function (it, i) { items[it.id] = i < 3 ? 3 : 1; });
 return {
  v: 1, name: 'プレイヤー', coins: 1000, gems: 30, level: 1, exp: 0,
  owned: owned, equipped: equipped, items: items,
  bestScore: 0, bestCombo: 0,
  stats: {
   games: 0, placements: 0, lines: 0, clears: 0, allClears: 0, totalScore: 0, maxScore: 0,
   bestCombo: 0, wins: 0, losses: 0, draws: 0, cpuWins: 0, cpuLosses: 0,
   onlineWins: 0, onlineLosses: 0, localGames: 0, stageClears: 0, gachaPulls: 0,
   coinsEarned: 0, gemsEarned: 0, itemsUsed: 0, timeBest: 0, damage: 0, junk: 0,
   purchases: 0, revives: 0, dailyBonus: 0, winStreak: 0, bestWinStreak: 0, soloGames: 0, timeGames: 0,
   onlineWinStreak: 0, bestOnlineWinStreak: 0, chaosGames: 0, chaosBest: 0, oneBlockGames: 0, oneBlockBest: 0,
   giantBest: 0, giantGames: 0, reversalBestMoves: 0, reversalGames: 0,
   scoreHistory: []
  },
  missions: {
   date: '', dailyIds: [], dailyCounters: {}, dailyClaimed: [],
   week: '', weeklyIds: [], weeklyCounters: {}, weeklyClaimed: [], achClaimed: [],
   /* v52: 月間ミッション（JST YYYY-MM 更新・monthlyCounters は毎月0スタート） */
   month: '', monthlyIds: [], monthlyCounters: {}, monthlyClaimed: []
  },
  stageProgress: { cleared: {}, best: {} },
  gacha: { pity: 0, lastPull: {}, lastPullWeek: {}, totalPulls: 0, goalSkin: '' },
  dailyBonusDate: '', bonusStreak: 0, eventClaimed: {},
  daily: { lastDate: '', lastCleared: '', streak: 0, total: 0, bestScore: 0 },
  settings: { volume: 0.8, dragLift: 64, bgm: true, vibration: true, effects: 'normal',
   seVolume: 100, bgmVolume: 80, comboCutin: true, screenShake: true, flashLevel: 70,
   ghostOpacity: 55, tapConfirm: false, gimmickHints: true,
   gachaSkip: false,
   se: { game: true, ui: true, gacha: true } },
  rating: 1000, soloSave: null, stageResume: null, dungeonSave: null, oneblockSave: null, chaosSave: null, timeSave: null, giantSave: null, reversalSave: null, tourDone: false, updatedAt: 0,
  seenGimmicks: {},
  /* v21: コレクション強化・アイテム初回サービス */
  upgrades: {}, itemFirstBonus: {},
  /* v46: 順位報酬の受取済み記録（JST日付。7日間=week / 今日=day） */
  rankRewardClaims: { week: '', day: '' },
  dungeonBest: 0, buropasu: null,
  tickets: { normal: 0, rare: 0 },
  /* v45: キャラクター（スキン）育成: キャラ別パワー・ギア・ガジェット・スタパ・ハイパー */
  chars: {}, charGears: {},
  /* v46: バフィー（入手したら自動で永久装着）とクレーンゲーム初回無料フラグ */
  buffies: [], buffyCraneFreeUsed: false,
  /* v50: クレーン先払い（プレイ中フラグ・その回が初回無料だったか） */
  cranePaid: false, cranePaidFree: false,
  /* v51: キャラ別マスタリー熟練度・初プレイボーナス済み・新規入手キャラ（図鑑の色つき演出用） */
  charMastery: {}, charPlayed: {}, newChars: []
 };
}
/* 廃止したアイテム（チェンジ）を持っていたセーブは、コインに交換して片付ける */
function migrateRemovedItems(profile) {
 if (!profile || !profile.items) return;
 var gone = { item_paint: 200 };
 Object.keys(gone).forEach(function (id) {
  var n = Number(profile.items[id] || 0);
  if (n > 0) {
   profile.coins = Number(profile.coins || 0) + n * gone[id];
   delete profile.items[id];
  }
 });
}
function mergeProfile(raw) {
 var base = defaultProfile();
 if (!raw || typeof raw !== 'object') return base;
 Object.keys(base).forEach(function (k) {
  if (raw[k] === undefined) return;
  if (base[k] && typeof base[k] === 'object'&& !Array.isArray(base[k]) && raw[k] && typeof raw[k] === 'object') {
   Object.keys(base[k]).forEach(function (k2) { if (raw[k][k2] !== undefined) base[k][k2] = raw[k][k2]; });
   Object.keys(raw[k]).forEach(function (k2) { if (base[k][k2] === undefined) base[k][k2] = raw[k][k2]; });
  } else {
   base[k] = raw[k];
  }
 });
 /* v45: 廃止した6カテゴリのIDが旧セーブに残っていても安全に無視して片付ける */
 if (base.owned && typeof base.owned === 'object') REMOVED_CATS_V45.forEach(function (k) { delete base.owned[k]; });
 if (base.equipped && typeof base.equipped === 'object') REMOVED_CATS_V45.forEach(function (k) { delete base.equipped[k]; });
 if (!base.chars || typeof base.chars !== 'object' || Array.isArray(base.chars)) base.chars = {};
 if (!base.charGears || typeof base.charGears !== 'object' || Array.isArray(base.charGears)) base.charGears = {};
 /* v52: マンスリーミッション（旧セーブでも欠損なく安全に初期化） */
 if (!base.missions || typeof base.missions !== 'object') base.missions = defaultProfile().missions;
 if (typeof base.missions.month !== 'string') base.missions.month = '';
 if (!Array.isArray(base.missions.monthlyIds)) base.missions.monthlyIds = [];
 if (!base.missions.monthlyCounters || typeof base.missions.monthlyCounters !== 'object' || Array.isArray(base.missions.monthlyCounters)) base.missions.monthlyCounters = {};
 if (!Array.isArray(base.missions.monthlyClaimed)) base.missions.monthlyClaimed = [];
 /* v46: バフィー所持リストとクレーン初回無料フラグ（古いセーブでは空・未使用で初期化） */
 if (!Array.isArray(base.buffies)) base.buffies = [];
 base.buffies = base.buffies.map(String).filter(function (id, i, a) { return !!id && a.indexOf(id) === i; });
 if (typeof base.buffyCraneFreeUsed !== 'boolean') base.buffyCraneFreeUsed = !!base.buffyCraneFreeUsed;
 /* v50: 先払い済みプレイのフラグ（古いセーブでは未払い扱い） */
 if (typeof base.cranePaid !== 'boolean') base.cranePaid = !!base.cranePaid;
 if (typeof base.cranePaidFree !== 'boolean') base.cranePaidFree = !!base.cranePaidFree;
 /* v51: マスタリー・初プレイボーナス・新規入手キャラ（古いセーブでは空で初期化・不正値は整理） */
 if (!base.charMastery || typeof base.charMastery !== 'object' || Array.isArray(base.charMastery)) base.charMastery = {};
 else Object.keys(base.charMastery).forEach(function (sid) {
  var mv = base.charMastery[sid];
  var xp = (mv && typeof mv === 'object') ? Number(mv.xp) : Number(mv);
  if (!isFinite(xp) || xp < 0) delete base.charMastery[sid];
  else base.charMastery[sid] = { xp: Math.floor(xp) };
 });
 if (!base.charPlayed || typeof base.charPlayed !== 'object' || Array.isArray(base.charPlayed)) base.charPlayed = {};
 if (!Array.isArray(base.newChars)) base.newChars = [];
 base.newChars = base.newChars.map(String).filter(function (id, i, a) { return !!id && a.indexOf(id) === i; });
 /* v51: 廃止したアイコン・フレーム・ネームプレートの強化Lvが旧セーブに残っていても片付ける */
 if (base.upgrades && typeof base.upgrades === 'object') { delete base.upgrades.icon; delete base.upgrades.frame; delete base.upgrades.nameplate; }
 /* v45以前に個別解放ボタンで買ったバフィーがあれば、所持リストへ安全に引き継ぐ */
 if (raw && raw.chars && typeof raw.chars === 'object') {
  Object.keys(raw.chars).forEach(function (sid) {
   var cs = raw.chars[sid] || {};
   ['gadget', 'star', 'hyper'].forEach(function (k) {
    var flag = k === 'gadget' ? cs.buffyGadgetOwn : (k === 'star' ? cs.buffyStarOwn : cs.buffyHyperOwn);
    if (flag) { var bid = 'bfy_' + sid + '_' + k; if (base.buffies.indexOf(bid) < 0) base.buffies.push(bid); }
   });
  });
 }
 /* 装備が未所持・存在しない場合は先頭に寄せる */
 CATS.forEach(function (c) {
  if (!Array.isArray(base.owned[c.key])) base.owned[c.key] = [];
  var list = catItems(c.key);
  if (list.length && !itemById(c.key, base.equipped[c.key])) base.equipped[c.key] = list[0].id;
  if (base.equipped[c.key] != null && base.owned[c.key].map(String).indexOf(String(base.equipped[c.key])) < 0) {
   base.owned[c.key].push(base.equipped[c.key]);
  }
 });
 migrateRemovedItems(base);
 if (!base.items) base.items = {};
 arr(D.ITEMS).forEach(function (it, i) { if (base.items[it.id] == null) base.items[it.id] = i < 3 ? 3 : 1; });
 if (!base.seenGimmicks || typeof base.seenGimmicks !== 'object') base.seenGimmicks = {};
 if (!base.rankRewardClaims || typeof base.rankRewardClaims !== 'object' || Array.isArray(base.rankRewardClaims)) base.rankRewardClaims = { week: '', day: '' };
 if (typeof base.rankRewardClaims.week !== 'string') base.rankRewardClaims.week = '';
 if (typeof base.rankRewardClaims.day !== 'string') base.rankRewardClaims.day = '';
 if (base.settings && typeof base.settings === 'object') {
  Object.keys(base.settings).forEach(function (sk0) { if (sk0.indexOf('panic') === 0 || sk0 === 'sharedSync') delete base.settings[sk0]; });
 }
 /* v41: チケット残高（古いセーブでは未定義 → 0で補う） */
 if (!base.tickets || typeof base.tickets !== 'object') base.tickets = { normal: 0, rare: 0 };
 base.tickets.normal = Math.max(0, Math.floor(Number(base.tickets.normal) || 0));
 base.tickets.rare = Math.max(0, Math.floor(Number(base.tickets.rare) || 0));
 return base;
}
/* 所持判定: 配列の同一性＋長さで Set をキャッシュ（push で長さが変われば作り直す） */
var ownedSetCache = {};
function isOwned(cat, id) {
 var list = arr(P.owned[cat]);
 var cache = ownedSetCache[cat];
 if (!cache || cache.list !== list || cache.len !== list.length) {
  var set = (typeof Set !== 'undefined') ? new Set(list.map(String)) : null;
  cache = ownedSetCache[cat] = { list: list, len: list.length, set: set };
 }
 if (cache.set) return cache.set.has(String(id));
 return list.map(String).indexOf(String(id)) >= 0;
}
function equippedItem(cat) { return itemById(cat, P.equipped[cat]); }
function expForLevel(lv) { return 100 + (lv - 1) * 60; }
function rankOf(rating) {
 var tiers = [[2400, 'レジェンド'], [2000, 'マスター'], [1700, 'ダイヤ'], [1450, 'プラチナ'], [1250, 'ゴールド'], [1100, 'シルバー'], [950, 'ブロンズ'], [0, 'ルーキー']];
 for (var i = 0; i < tiers.length; i++) if (rating >= tiers[i][0]) return tiers[i][1];
 return 'ルーキー';
}

/* v45: データリセット時に、セーブ本体だけでなく連続記録・炎演出・lastLogin・
   日替わりカップ/ゴースト関連のローカル状態（各モジュールの localStorage を含む）まで完全初期化する。 */
function fullResetLocalState() {
 try { if (G) { G.over = true; G.finished = true; G = null; } } catch (e0) { /* noop */ }
 try { if (ON) { ON = null; } } catch (e1) { /* noop */ }
 try { flameFxLastKey = ''; flameFxShowing = false; var ff = document.getElementById('flameFxOverlay'); if (ff && ff.parentNode) ff.parentNode.removeChild(ff); } catch (e2) { /* noop */ }
 try { if (typeof closeModal === 'function') closeModal(true); } catch (e3) { /* noop */ }
 try { clearOnlineSession(); } catch (e4) { /* noop */ }
 try { localStorage.removeItem('bbe_online_board'); } catch (e5) { /* noop */ }
 try { rankRewardState.loading = false; rankRewardState.claiming = false; rankRewardState.claimed = { week: false, day: false }; } catch (e5r) { /* noop */ }
 try { if (typeof craneResetState === 'function') craneResetState(); } catch (e5c) { /* noop */ }
 /* 日替わりカップ・ゴーストのメモリ/ローカル状態 */
 try { cupState.loaded = false; cupState.loading = false; cupState.error = ''; cupState.fetchedAt = 0; cupState.date = ''; cupState.mode = ''; cupState.ranking = []; cupState.me = null; cupState.rewards = null; cupState.claiming = false; } catch (e6) { /* noop */ }
 try { ghostPicker.loading = false; ghostPicker.loaded = false; ghostPicker.list = []; ghostPicker.error = ''; } catch (e7) { /* noop */ }
 try { ghostRec = null; } catch (e8) { /* noop */ }
 try { if (typeof window !== 'undefined' && typeof window.BB_FEATURES_RESET === 'function') window.BB_FEATURES_RESET(); } catch (e9) { /* noop */ }
 try { if (typeof window !== 'undefined' && typeof window.BB_BUROPASU_RESET === 'function') window.BB_BUROPASU_RESET(); } catch (e10) { /* noop */ }
 try { if (typeof window !== 'undefined' && typeof window.BB_MODES2_RESET === 'function') window.BB_MODES2_RESET(); } catch (e11) { /* noop */ }
 /* 各モジュールの localStorage キー＋連続記録系の残骸を消す */
 ['bb_features_v1', 'bb_buropasu_v1', 'bb_modes2_v1', 'bbe_online_session', 'bbe_online_board', 'bbe_ghost_local', 'bbe_cup_local', 'bbe_streak_flame', 'bbe_streak_flame_v1', 'bbe_last_login', 'bbe_win_streak'].forEach(function (k) {
  try { localStorage.removeItem(k); } catch (e12) { /* noop */ }
 });
}
/* v47: ホーム最下部の「セーブデータ削除」から実行する完全初期化（確認モーダルの削除ボタン長押しのあと） */
function doFullSaveDelete() {
 var keepId = playerId;
 fullResetLocalState();
 P = defaultProfile();
 playerId = keepId;
 ensureMissions();
 applyEquipped();
 save();
 try { syncProfile(); } catch (e0) { /* noop */ }
 try { audioCall('uiBack'); } catch (e1) { /* noop */ }
 toast('セーブデータを削除したよ');
 show('home');
 setTimeout(function () { if (nameNeedsSetup()) openNameModal(true); }, 150);
}

/* ---- 保存・同期 ----
   ローカル書込はここ1か所（writeProfileLocal）に集約し、400msデバウンスする。
   配置ごとの二重save・連続saveでも stringify+setItem は最後の1回だけ。
   タブ非表示・pagehide・beforeunload で必ずフラッシュする（下のリスナー参照）。
   容量超過は握り潰さず、1回だけトースト＋console で知らせる。 */
var saveTimer = null;        /* サーバー同期（2秒デバウンス） */
var saveLocalTimer = null;   /* ローカル書込（400msデバウンス） */
var saveLocalPending = false;
var saveQuotaWarned = false;
function writeProfileLocal() {
 saveLocalPending = false;
 if (saveLocalTimer) { clearTimeout(saveLocalTimer); saveLocalTimer = null; }
 if (!P) return;
 if (tabLockBlocked()) return;
 try {
  localStorage.setItem('bbe_profile', JSON.stringify(P));
 } catch (e) {
  try { console.error('[ブラストパズル] セーブを保存できなかった（容量超過の可能性）', e); } catch (e2) { /* noop */ }
  if (!saveQuotaWarned) {
   saveQuotaWarned = true;
   try { toast('保存できなかったよ。端末の空き容量を確認してね', 4200); } catch (e3) { /* 起動直後はトースト不可 */ }
  }
 }
}
function scheduleSaveLocal() {
 saveLocalPending = true;
 if (saveLocalTimer) clearTimeout(saveLocalTimer);
 saveLocalTimer = setTimeout(writeProfileLocal, 400);
}
/* 保留中のローカル書込を今すぐ書く（画面遷移・終了・引き継ぎの直前用） */
function flushSaveLocal() { if (saveLocalPending) writeProfileLocal(); }
function saveLocal() {
 P.updatedAt = Date.now();
 scheduleSaveLocal();
}
/* v27: サーバーから取り込んだときは更新時刻を変えずに保存だけする。
   取り込み直後は保留中タイマーに上書きされないよう即時書込する。 */
function saveLocalNoTouch() { writeProfileLocal(); }
function scheduleSyncProfile() {
 if (saveTimer) clearTimeout(saveTimer);
 saveTimer = setTimeout(syncProfile, 2000);
}
/* 更新時刻を進めずに保存＋同期予約（ミッション日替わり等の事務処理用。
   起動時のローカル先行描画で updatedAt が進むと、他端末の新しいセーブを取り込めなくなるため） */
function saveNoTouch() {
 scheduleSaveLocal();
 scheduleSyncProfile();
}
function save() {
 if (tabLockBlocked()) return;
 if (G && G.mode === 'dungeon' && !G.over && !G.finished && G.dungeon && G.dungeon.floor && G.dungeon.phase !== 'cleared') {
  try { var dsnap = dungeonSnapshot(); if (dsnap) P.dungeonSave = dsnap; } catch (e) { /* noop */ }
 }
 saveLocal();
 scheduleSyncProfile();
}
function api(path, body, timeoutMs) {
 if (typeof window !== 'undefined' && tabLockBlocked()) return Promise.reject(new Error('tab-blocked'));
 if (location.protocol === 'file:') return Promise.reject(new Error('offline'));
 var sentAt = Date.now();
 var waitMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : 8000; /* v53: 第3引数でタイムアウト(ms)を指定可能（既定は従来どおり8000） */
 var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
 var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, waitMs) : null;
 return fetch(path, {
  method: body === undefined ? 'GET': 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
  signal: ctrl ? ctrl.signal : undefined
 }).then(function (res) {
  if (timer) clearTimeout(timer);
  return res.json().catch(function () { return { ok: false, error: 'bad json'}; }).then(function (json) {
   if (!res.ok || json.ok === false) {
    var err = new Error(json.error || ('HTTP '+ res.status));
    err.status = res.status; err.json = json;
    throw err;
   }
   if (json && json.serverNow) noteServerTime(json.serverNow, sentAt, json.serverRecvAt);
   return json;
  });
 }, function (e) { if (timer) clearTimeout(timer); throw e; });
}
function syncProfile() {
 api('/api/profile', { playerId: playerId, data: P, chromebook: isChromebookDevice() }).then(function (res) {
  if (res.nameTaken) { try { toast('その名前はほかの人が使ってるみたい。名前を変えてね', 4200); } catch (e) { /* noop */ } }
  /* v27: ほかの端末のほうが新しいセーブなら、上書きせずそちらに合わせる（同期モード） */
  if (res && res.conflict && res.profile && Number(res.profile.updatedAt || 0) > Number(P.updatedAt || 0)) {
   adoptServerProfile(res.profile, { toastMsg: 'ほかの端末の最新データに合わせたよ' });
  }
  }).catch(function (err) {
  if (err && err.status === 409) { try { toast('その名前はほかの人が使ってるみたい。名前を変えてね', 4200); } catch (e) { /* noop */ } }
  /* オフラインでもローカルで続行 */
 });
}
/* ローカルのセーブを同期的に読み込む（起動時のローカル先行描画用） */
function loadLocalProfile() {
 try { playerId = localStorage.getItem('bbe_player_id'); } catch (e) { /* noop */ }
 if (!playerId) {
  playerId = (window.crypto && crypto.randomUUID) ? crypto.randomUUID()
   : 'p-'+ Date.now().toString(36) + '-'+ Math.random().toString(36).slice(2, 12);
  try { localStorage.setItem('bbe_player_id', playerId); } catch (e) { /* noop */ }
 }
 var local = null;
 try { local = JSON.parse(localStorage.getItem('bbe_profile') || 'null'); } catch (e) { local = null; }
 /* v48: 既存プレイヤー（保存済みセーブがある）かどうかを起動時に控えておく */
 hadSavedProfileAtBoot = !!local;
 P = mergeProfile(local);
 return P;
}
/* サーバー側プロフィールとの照合（バックグラウンド）。ローカル描画の後で呼ぶ。 */
function loadProfile() {
 if (!P) loadLocalProfile();
 return api('/api/profile?id='+ encodeURIComponent(playerId)).then(function (res) {
  var server = res.profile;
  if (server && Number(server.updatedAt || 0) >Number(P.updatedAt || 0)) {
   P = mergeProfile(server);
   saveLocalNoTouch();
  } else if (!server || Number(P.updatedAt || 0) >Number(server.updatedAt || 0)) {
   syncProfile();
  }
 }).catch(function () { /* オフライン起動 */ });
}
/* ================= v27: サーバー側の新しいセーブの取り込み ================= */
function adoptServerProfile(prof, opts) {
 if (!prof || typeof prof !== 'object') return false;
 if (Number(prof.updatedAt || 0) <= Number(P.updatedAt || 0)) return false;
 P = mergeProfile(prof);
 saveLocalNoTouch();
 try { ensureMissions(); applyEquipped(); applyVisualSettings(); } catch (e) { /* noop */ }
 if (opts && opts.toastMsg) { try { toast(opts.toastMsg, 2600); } catch (eT) { /* noop */ } }
 if (screen === 'home' || screen === 'shop' || screen === 'missions') {
  try { show(screen); } catch (e2) { /* noop */ }
 }
 return true;
}
/* ================= 音 ================= */
var audioReady = false;
var currentBgmScene = null;
var bgmPauseHold = false; /* ポーズ画面を開いている間はBGMを止めておく */
var SFX_CATEGORY = {
 grab: 'game', place: 'game', clear: 'game', allClear: 'game', newTray: 'game', dryFire: 'game',
 gachaStar: 'gacha', gachaBuild: 'gacha', gachaBurst: 'gacha', gachaCardFlip: 'gacha',
 gachaImpact: 'gacha', gachaCrack: 'gacha', gachaPromote: 'gacha', gachaShine: 'gacha',
 buy: 'ui', error: 'ui', uiTap: 'ui',
 uiNav: 'ui', uiConfirm: 'ui', uiBack: 'ui', uiToggle: 'ui',
 verdictWin: 'game', verdictLose: 'game', verdictDraw: 'game',
 rainbowCharge: 'gacha', rainbowAccel: 'gacha', rainbowBurst: 'gacha', rainbowFanfare: 'gacha', prismSparkle: 'gacha',
 comboCut: 'game', gimmickBreak: 'game', bombTick: 'game',
 comboUp: 'game', countTick: 'game', expGauge: 'game',
 reviveAsk: 'ui', vsStart: 'game', vsClash: 'game', winJingle: 'game', loseSting: 'game',
 chaosOpen: 'gacha', chaosHit: 'gacha', chaosSting: 'gacha', chaosBurst: 'gacha',
 urKakuteiCharge: 'gacha', urKakuteiBurst: 'gacha', urKakuteiReveal: 'gacha', urKakuteiFinale: 'gacha',
 rouletteTick: 'ui', rouletteLand: 'ui',
 uiSwoosh: 'ui', claim: 'ui', claimAll: 'ui',
 rematchEnd: 'ui', coinGain: 'ui', coinInsert: 'ui', recordNew: 'game'
};
function audioCall(name) {
 var fn = A[name];
 if (typeof fn !== 'function') return;
 var cat = SFX_CATEGORY[name];
 if (cat && P && P.settings && P.settings.se && P.settings.se[cat] === false) return;
 try { fn.apply(A, Array.prototype.slice.call(arguments, 1)); } catch (e) { /* noop */ }
}
function initAudio() {
 if (!audioReady) {
  var actx = null;
  try { actx = (typeof A.init === 'function') ? A.init() : null; } catch (e) { actx = null; }
  if (!actx) return; /* 解錠失敗: 次の操作で再試行（リスナーは残る） */
  applyAudioSettings();
  audioReady = true;
 }
 /* ブラウザの自動再生ポリシーで AudioContext が suspended のまま始まることがある。
    ユーザー操作のたびに resume し、BGMがONなのに鳴っていなければ鳴らし直す。 */
 audioCall('resume');
 if (bgmPauseHold) return;
 if (!currentBgmScene) return;
 var playing = false;
 try { playing = (typeof A.isBgmPlaying === 'function') && A.isBgmPlaying(); } catch (e) { playing = false; }
 if (!playing) audioCall('playBgm', currentBgmScene);
}
function applyAudioSettings() {
 if (!P || !P.settings) return;
 audioCall('setVolume', P.settings.volume);
 audioCall('setSfxVolume', P.settings.seVolume != null ? P.settings.seVolume : 1);
 audioCall('setBgmVolume', P.settings.bgmVolume != null ? P.settings.bgmVolume : 1);
 audioCall('setBgmEnabled', !!P.settings.bgm);
 audioCall('setVibrationEnabled', !!P.settings.vibration);
 /* v45: BGMカテゴリは廃止。常にデフォルトBGMで動く */
 /* v21: 効果音はスキンとセット。装備中のスキンに合うSEパックへ自動で切り替える。
    （コレクションの効果音は個別装備をやめ、スキン連動に統合した） */
 var skinSe = '';
 try { skinSe = (D && typeof D.skinSeOf === 'function') ? D.skinSeOf(equippedSkinId()) : ''; } catch (eSe) { skinSe = ''; }
 audioCall('setSfxPack', skinSe || 'default');
}
/* 画面ごとのBGM。装備中のBGMパック（コレクション）があるときは、
   プレイ中の曲だけパックの曲に差し替える（メニューは画面ごとの曲のまま）。 */
var PLAY_BGM_SCENES = { game: 1, versus: 1, strongCpu: 1, boss: 1, pinch: 1, chaos: 1, oneblock: 1, daily: 1, versusIntro: 1 };
var shopBgmSel = '';
function resolveBgmScene(scene) {
 return scene;
}
function setBgmScene(scene) {
 if (!scene) return;
 var actual = resolveBgmScene(scene);
 if (currentBgmScene === actual) return;
 currentBgmScene = actual;
 if (!audioReady || bgmPauseHold) return;
 audioCall('playBgm', actual);
}
/* ポーズ画面を開いている間はBGMを止める（「つづける」や画面移動で再開） */
function holdBgmForPause() {
 if (bgmPauseHold) return;
 bgmPauseHold = true;
 try { audioCall('stopBgm'); } catch (e) { /* noop */ }
}
function releaseBgmHold() {
 if (!bgmPauseHold) return;
 bgmPauseHold = false;
 if (audioReady && currentBgmScene) audioCall('playBgm', currentBgmScene);
}
/* 最初の操作（クリック・タップ・キー入力）で音を解錠してBGMを開始する。
   解錠に成功したらリスナーを全部外す（全タップで initAudio を呼び続けない）。
   失敗（AudioContext生成不可）したときだけ次の操作で再試行できるよう残す。
   以後の resume は各操作ハンドラ側の initAudio() 呼び出しと visibilitychange が担う。 */
var audioUnlockEvents = ['pointerdown', 'touchstart', 'keydown', 'click'];
function audioUnlockOnce() {
 initAudio();
 if (!audioReady) return;
 audioUnlockEvents.forEach(function (evt) {
  document.removeEventListener(evt, audioUnlockOnce, { passive: true });
 });
}
audioUnlockEvents.forEach(function (evt) {
 document.addEventListener(evt, audioUnlockOnce, { passive: true });
});
/* タブに戻ったとき、suspended になっていたら resume してBGMを鳴らし直す */
document.addEventListener('visibilitychange', function () {
 if (!document.hidden && audioReady) initAudio();
});

/* ================= トースト・モーダル ================= */
/* v37: トーストは画面上部のヘッダー（PCの上部ナビ＋ページタイトル／スマホの固定ヘッダー／プレイ画面のHUD上段）に
   被らないよう、いちばん下にあるヘッダーの下端＋余白へ位置を合わせる。
   CSSの既定値は calc(ヘッダー高さ + セーフエリア + 余白)。JSが実測できたときは --toast-top で上書きする。 */
function syncToastPosition(root) {
 root = root || document.getElementById('toastRoot');
 if (!root) return;
 try {
  var maxB = 0;
  var els = document.querySelectorAll('.m-topbar, .mobile-header, .topnav, .page-title, .play .hud-top');
  for (var i = 0; i < els.length; i++) {
   var el = els[i];
   var cs = window.getComputedStyle ? window.getComputedStyle(el) : null;
   if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)) continue;
   var r = el.getBoundingClientRect();
   if (r.width > 0 && r.height > 0 && r.bottom > maxB) maxB = r.bottom;
  }
  var top = Math.max(12, Math.ceil(maxB + 10));
  root.style.setProperty('--toast-top', top + 'px');
 } catch (e) { /* noop */ }
}
function toast(msg, ms) {
 var root = $('#toastRoot');
 if (!root) return;
 syncToastPosition(root);
 var el = document.createElement('div');
 el.className = 'toast';
 el.innerHTML = msg;
 root.appendChild(el);
 setTimeout(function () { el.classList.add('out'); setTimeout(function () { el.remove(); }, 320); }, ms || 2600);
 while (root.children.length >4 && root.firstChild) root.firstChild.remove();
}
var modalOnClose = null;
function openModal(html, opts) {
 opts = opts || {};
 closeModal(true);
 var root = $('#modalRoot');
 root.innerHTML = '<div class="modal-backdrop" data-modal-backdrop><div class="modal'+ (opts.wide ? ' wide': '') + (opts.cls ? ' ' + opts.cls : '') + '" role="dialog">'+ html + '</div></div>';
 modalOnClose = opts.onClose || null;
 try { if (typeof cupPaintResultLine === 'function') cupPaintResultLine(); } catch (eCupPaint) { /* noop */ }
 if (!opts.sticky) {
  $('.modal-backdrop', root).addEventListener('pointerdown', function (ev) {
   if (ev.target === ev.currentTarget) closeModal();
  });
 }
}
function closeModal(silent) {
 var root = $('#modalRoot');
 if (!root.innerHTML) return;
 root.innerHTML = '';
 var cb = modalOnClose; modalOnClose = null;
 if (cb && !silent) cb();
}
/* holdMs を渡すと、OKボタンが「その秒数だけ押し続けないと実行されない」ボタンになる */
function confirmModal(title, bodyHTML, okLabel, onOk, okClass, holdMs) {
 var okBtn = holdMs
  ? holdButtonHTML('confirm-ok', '', okLabel || 'OK', okClass || '', holdMs)
  : '<button class="btn '+ (okClass || '') + '" data-act="confirm-ok">'+ esc(okLabel || 'OK') + '</button>';
 openModal('<h2>'+ esc(title) + '</h2><div class="center" style="line-height:1.7;font-weight:700">'+ bodyHTML + '</div>'+
  '<div class="actions"><button class="btn ghost" data-act="modal-close">やめる</button>'+ okBtn +'</div>');
 confirmModal._cb = onOk;
}

/* ---- 長押しで実行するボタン（引き継ぎ・データリセットの誤操作防止） ---- */
var HOLD_DEFAULT_MS = 5000;
function holdButtonHTML(act, arg, label, cls, holdMs) {
 var ms = Number(holdMs) > 0 ? Number(holdMs) : HOLD_DEFAULT_MS;
 return '<button type="button" class="btn hold-btn '+ (cls || '') +'" data-hold-act="'+ esc(act) +'"'+
  (arg ? ' data-hold-arg="'+ esc(arg) +'"' : '') +' data-hold-ms="'+ ms +'"'+
  ' aria-label="'+ esc(String(label || '').indexOf('長押し') >= 0 ? (label || '') : (label || '') + '（' + (ms / 1000).toFixed(1).replace(/\.0$/, '') + '秒長押し）') +'">'+
  '<span class="hold-fill" aria-hidden="true"></span>'+
  '<span class="hold-label" data-hold-label>'+ esc(label || '') + '</span></button>';
}
var holdState = null;
function rafCall(fn) {
 return (window.requestAnimationFrame ? window.requestAnimationFrame(fn) : setTimeout(fn, 16));
}
function rafCancel(id) {
 if (window.cancelAnimationFrame) window.cancelAnimationFrame(id); else clearTimeout(id);
}
function beginHold(el) {
 if (holdState) cancelHold();
 var ms = Number(el.getAttribute('data-hold-ms')) > 0 ? Number(el.getAttribute('data-hold-ms')) : HOLD_DEFAULT_MS;
 var label = el.querySelector('[data-hold-label]');
 var st = {
  el: el, act: el.getAttribute('data-hold-act') || '', arg: el.getAttribute('data-hold-arg') || '',
  label: label, baseText: label ? label.textContent : '', raf: 0, done: false
 };
 holdState = st;
 el.classList.add('holding');
 el.setAttribute('aria-pressed', 'true');
 var startAt = Date.now();
 function tick() {
  if (holdState !== st || st.done) return;
  var p = Math.min(1, (Date.now() - startAt) / ms);
  st.el.style.setProperty('--hold-p', (p * 100).toFixed(1) + '%');
  if (st.label) st.label.textContent = '長押し中… あと'+ ((ms * (1 - p)) / 1000).toFixed(1) + '秒';
  if (p >= 1) { finishHold(); return; }
  st.raf = rafCall(tick);
 }
 tick();
}
function finishHold() {
 if (!holdState) return;
 var st = holdState;
 holdState = null;
 st.done = true;
 rafCancel(st.raf);
 st.el.classList.remove('holding');
 st.el.classList.add('hold-done');
 st.el.style.setProperty('--hold-p', '100%');
 if (st.label) st.label.textContent = st.baseText;
 st.el.setAttribute('aria-pressed', 'false');
 if (st.act) {
  st.el.setAttribute('data-act', st.act);
  if (st.arg) st.el.setAttribute('data-arg', st.arg);
  st.el.click();
  st.el.removeAttribute('data-act');
  st.el.removeAttribute('data-arg');
 }
}
function cancelHold() {
 if (!holdState) return;
 var st = holdState;
 holdState = null;
 rafCancel(st.raf);
 st.el.classList.remove('holding');
 st.el.style.setProperty('--hold-p', '0%');
 st.el.setAttribute('aria-pressed', 'false');
 if (st.label) st.label.textContent = st.baseText;
}
document.addEventListener('pointerdown', function (ev) {
 var el = ev.target && ev.target.closest ? ev.target.closest('.hold-btn') : null;
 if (!el) return;
 if (ev.button != null && ev.button !== 0) return;
 ev.preventDefault();
 beginHold(el);
}, true);
document.addEventListener('pointerup', function () { cancelHold(); }, true);
document.addEventListener('pointercancel', function () { cancelHold(); }, true);
document.addEventListener('pointermove', function (ev) {
 if (!holdState) return;
 var r = holdState.el.getBoundingClientRect();
 if (ev.clientX < r.left - 6 || ev.clientX > r.right + 6 || ev.clientY < r.top - 6 || ev.clientY > r.bottom + 6) cancelHold();
}, true);
window.addEventListener('blur', function () { cancelHold(); });

/* ================= 装備の適用（フォント・背景・パック） ================= */
var loadedFonts = {};
function loadGoogleFont(item) {
 if (!item) return;
 var g = item.google || item.googleFont || null;
 if (!g && item.family && /^[A-Za-z0-9 ]+$/.test(item.family)) g = item.family.replace(/ /g, '+');
 if (!g) return;
 var param = String(g).replace(/^family=/, '').replace(/ /g, '+');
 if (loadedFonts[param]) return;
 loadedFonts[param] = true;
 var link = document.createElement('link');
 link.rel = 'stylesheet';
 link.href = 'https://fonts.googleapis.com/css2?family='+ param + '&display=swap';
 document.head.appendChild(link);
}
function fontFamilyOf(item) {
 if (!item) return null;
 return item.family || item.fontFamily || (item.google ? String(item.google).replace(/\+/g, '').split(':')[0] : null);
}
function applyFont() {
 /* v45: フォントカテゴリ廃止。常にデフォルトの丸ゴシックで固定 */
 var value = '"M PLUS Rounded 1c","Hiragino Maru Gothic ProN","Hiragino Sans","Noto Sans JP",sans-serif';
 document.documentElement.style.setProperty('--font', value);
 document.body.style.fontFamily = value;
}
function applyBackground() {
 /* v45: 背景カテゴリ廃止。常にデフォルトの標準背景で固定 */
 var body = document.body;
 body.style.background = '';
 body.style.backgroundAttachment = 'fixed';
 var deco = $('#bgDeco');
 if (deco) deco.innerHTML = '';
}
/* ================= 設定・見た目の反映 ================= */
function applyEquipped() {
 applyFont();
 applyBackground();
 applyFavicon();
 applyAudioSettings();
 applyVisualSettings();
 syncSkinEngine();
}
/* ---- スキンの質感（画像効果）まわり ---- */
var SKIN_FX_LABELS = {
 classic: '本家フラット', crystal: 'クリスタルファセット', neon: 'ネオン回路',
 gold: 'メタリックゴールド', jelly: 'ゼリーグロス', cosmic: '星雲・星屑',
 washi: '和紙マット', obsidian: '黒曜エッジ発光', holo: 'ホログラムシマー',
 aqua: '水面コースティック', soft: 'しっとりマット', arcane: '魔法のルーン',
 scale: '竜鑑スケイル', radiant: '光輪の輝き', ember: '炎の残り火', aurora: 'オーロラ光帯'
};
function equippedSkinId() {
 var s = (typeof P !== 'undefined' && P) ? equippedItem('skin') : null;
 return s ? String(s.id) : 'skin_classic';
}
function skinFxOfItem(item) {
 var map = D.SKIN_FX || {};
 return (item && map[item.id]) || (item && item.fx) || map.skin_classic || { fam: 'classic', glow: 'rgba(120,190,255,.35)' };
}
function equippedSkinFx() { var s = (typeof P !== 'undefined' && P) ? equippedItem('skin') : null; return skinFxOfItem(s); }
function skinFxLabel(item) { var f = skinFxOfItem(item); return SKIN_FX_LABELS[f.fam] || ''; }
function skinEffectClass(item) {
 var id = typeof item === 'string' ? item : (item && item.id);
 var f = skinFxOfItem(typeof item === 'string' ? { id: item } : item);
 return ' skin-effect-'+ id +' skin-fx-'+ f.fam;
}
function syncSkinEngine() {
 var id = equippedSkinId();
 var fx = equippedSkinFx();
 if (E && typeof E.setSkin === 'function') E.setSkin(id);
 try {
  document.body.setAttribute('data-skin', id);
  document.body.setAttribute('data-fx', fx.fam);
  document.body.style.setProperty('--skin-glow', fx.glow || 'rgba(120,190,255,.35)');
 } catch (e) { /* noop */ }
}
/* スキンの見た目（パレット）と特殊効果 */
function hexToRgb(hex) {
 var h = String(hex || '').replace('#', '');
 if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
 if (!/^[0-9a-f]{6}$/i.test(h)) return null;
 var n = parseInt(h, 16);
 return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHsl(r, g, b) {
 r /= 255; g /= 255; b /= 255;
 var max = Math.max(r, g, b), min = Math.min(r, g, b);
 var h = 0, s = 0, l = (max + min) / 2;
 if (max !== min) {
  var d = max - min;
  s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
 }
 return [h * 360, s, l];
}
function hslToHex(h, s, l) {
 h = ((h % 360) + 360) % 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
 function fn(n) {
  var k = (n + h / 30) % 12;
  var a = s * Math.min(l, 1 - l);
  var c = l - a * Math.max(-1, Math.min(Math.min(k - 3, 9 - k), 1));
  var v = Math.round(clamp(c, 0, 1) * 255);
  return ('0' + v.toString(16)).slice(-2);
 }
 return '#' + fn(0) + fn(8) + fn(4);
}
/* 2〜数色のスキンカラーから、HSL補間で9色のパレットを作る */
function skinPalette9(item) {
 /* クラシックだけは本家の9色をそのまま見せる（盤面と同じ色） */
 if (item && String(item.id) === 'skin_classic') return COLORS.slice(0, 9);
 var cols = item && (item.colors || item.palette);
 var base = arr(cols).filter(function (c) { return hexToRgb(c); });
 if (!base.length) return COLORS.slice(0, 9);
 if (base.length >= 9) {
  var out = [];
  for (var i0 = 0; i0 < 9; i0++) out.push(base[i0 % base.length]);
  return out;
 }
 var hsl = base.map(function (c) {
  var rgb = hexToRgb(c);
  return rgbToHsl(rgb[0], rgb[1], rgb[2]);
 });
 /* 色相は近いほう回りでつなぐ */
 function hueLerp(a, b, t) {
  var d = b - a;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return a + d * t;
 }
 var out2 = [];
 for (var i = 0; i < 9; i++) {
  if (hsl.length === 1) {
   var sw = hsl[0];
   var lt = clamp(sw[2] + (i - 4) * 0.055, 0.24, 0.8);
   out2.push(hslToHex(sw[0], clamp(sw[1] + ((i % 3) - 1) * 0.06, 0.32, 0.95), lt));
   continue;
  }
  var pos = (i / 8) * (hsl.length - 1);
  var gi = Math.min(hsl.length - 2, Math.floor(pos));
  var fr = pos - gi;
  var h = hueLerp(hsl[gi][0], hsl[gi + 1][0], fr);
  var s = hsl[gi][1] + (hsl[gi + 1][1] - hsl[gi][1]) * fr;
  var l = hsl[gi][2] + (hsl[gi + 1][2] - hsl[gi][2]) * fr;
  /* 同じ色ばかりに見えないよう明度・彩度を少し揺らす */
  if (i % 3 === 1) s = clamp(s + 0.08, 0.3, 0.95);
  if (i % 3 === 2) s = clamp(s - 0.05, 0.3, 0.95);
  l = clamp(l + (i % 2 === 0 ? 0.045 : -0.045), 0.26, 0.8);
  out2.push(hslToHex(h, s, l));
 }
 return out2;
}
function skinPalette() {
 syncSkinEngine();
 var skin = equippedItem('skin');
 /* クラシックは「本家そのままのカラフルブロック」なので既定の9色のまま */
 if (skin && String(skin.id) === 'skin_classic') return COLORS.slice(0, 9);
 return skinPalette9(skin);
}
/* 盤面用: 0〜8がスキン9色、9がおじゃまの灰色（JUNK=10 → index 9） */
var JUNK_COLOR = '#6b7686';
function boardPalette() {
 return skinPalette().concat([JUNK_COLOR]);
}
/* ================= v45: キャラクター（スキン）システム =================
   スキン＝ブロスタ風キャラクター。パワーLv.1〜11・ギア×2・ガジェット・スターパワー・
   ハイパーチャージ・バフィーの効果を実際のプレイに反映する。ガチモード（fair）では全部OFF。 */
function defaultCharState() {
 return { power: 1, trophies: 0, gears: ['', ''], gadget: -1, gadgetOwn: [0, 0], star: -1, starOwn: [0, 0],
  hyper: 0, hyperOwn: 0 };
}
function charStateOf(skinId) {
 if (!P) return defaultCharState();
 if (!P.chars || typeof P.chars !== 'object') P.chars = {};
 var base = defaultCharState();
 var raw = P.chars[skinId];
 if (!raw || typeof raw !== 'object') { P.chars[skinId] = base; return base; }
 Object.keys(base).forEach(function (k) { if (raw[k] === undefined) raw[k] = base[k]; });
 if (!Array.isArray(raw.gears)) raw.gears = ['', ''];
 if (!Array.isArray(raw.gadgetOwn)) raw.gadgetOwn = [0, 0];
 if (!Array.isArray(raw.starOwn)) raw.starOwn = [0, 0];
 raw.power = Math.max(1, Math.min(11, Number(raw.power) || 1));
 raw.trophies = Math.max(0, Number(raw.trophies) || 0);
 return raw;
}
/* ================= v51: キャラ別マスタリー（熟練度） =================
   装備して遊ぶ／勝つ／高スコアを出すと熟練度XPが貯まる。ランク4段階：ブロンズ→シルバー→ゴールド→虹。
   進捗バーと専用SVGバッジ（角丸太線・絵文字0）。キャラ一覧・キャラ詳細・リザルト・VSカードに表示。 */
var CHAR_MASTERY_RANKS = [
 { key: 'bronze', name: 'ブロンズ', min: 0, c1: '#e0a46a', c2: '#9a5a24' },
 { key: 'silver', name: 'シルバー', min: 120, c1: '#eef3fa', c2: '#8fa0b8' },
 { key: 'gold', name: 'ゴールド', min: 360, c1: '#ffe15a', c2: '#d98a00' },
 { key: 'rainbow', name: '虹', min: 840, c1: '#ff7ad9', c2: '#5b6bff' }
];
function charMasteryOf(skinId) {
 if (!P) return { xp: 0 };
 if (!P.charMastery || typeof P.charMastery !== 'object' || Array.isArray(P.charMastery)) P.charMastery = {};
 var raw = P.charMastery[skinId];
 var xp = (raw && typeof raw === 'object') ? Number(raw.xp) : Number(raw);
 if (!isFinite(xp) || xp < 0) xp = 0;
 xp = Math.floor(xp);
 if (!raw || typeof raw !== 'object' || raw.xp !== xp) P.charMastery[skinId] = { xp: xp };
 return P.charMastery[skinId];
}
function charMasteryInfo(xp) {
 xp = Math.max(0, Math.floor(Number(xp) || 0));
 var idx = 0;
 for (var i = 0; i < CHAR_MASTERY_RANKS.length; i++) if (xp >= CHAR_MASTERY_RANKS[i].min) idx = i;
 var cur = CHAR_MASTERY_RANKS[idx];
 var next = CHAR_MASTERY_RANKS[idx + 1] || null;
 var span = next ? (next.min - cur.min) : 1;
 var into = next ? (xp - cur.min) : span;
 return { xp: xp, index: idx, key: cur.key, name: cur.name, color: cur.c1, color2: cur.c2, min: cur.min, next: next ? next.min : 0, nextName: next ? next.name : '', pct: next ? clamp(Math.round(into / span * 100), 0, 100) : 100, max: !next };
}
function charMasteryBadgeSVG(rank, size) {
 var r = typeof rank === 'string' ? (CHAR_MASTERY_RANKS.filter(function (x) { return x.key === rank; })[0] || CHAR_MASTERY_RANKS[0]) : (rank || CHAR_MASTERY_RANKS[0]);
 size = size || 28;
 var gid = 'mg' + (++craneSkullCapSeq);
 return '<svg class="mst-svg mst-' + r.key + '" viewBox="0 0 48 48" width="' + size + '" height="' + size + '" aria-hidden="true">' +
  '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + r.c1 + '"/><stop offset="1" stop-color="' + r.c2 + '"/></linearGradient></defs>' +
  '<path d="M24 3 L41 10 V24 C41 34 33 41 24 45 C15 41 7 34 7 24 V10 Z" fill="url(#' + gid + ')" stroke="#12203c" stroke-width="4" stroke-linejoin="round"/>' +
  (r.key === 'rainbow' ? '<path d="M13 20 Q24 10 35 20 M13 28 Q24 18 35 28 M15 36 Q24 27 33 36" fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" opacity=".92"/>' :
   r.key === 'gold' ? '<path d="M24 11 L28 20 L38 21 L30 28 L32 38 L24 33 L16 38 L18 28 L10 21 L20 20 Z" fill="#fff" opacity=".95"/>' :
   r.key === 'silver' ? '<path d="M14 25 L22 33 L35 17" fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/>' :
   '<path d="M15 24 L24 14 L33 24 L24 34 Z" fill="#fff" opacity=".9"/>') +
  '</svg>';
}
function charMasteryBadgeHTML(skinId, opts) {
 opts = opts || {};
 var st = charMasteryOf(skinId);
 var info = charMasteryInfo(st.xp);
 var compact = !!opts.compact;
 if (compact) return '<span class="mst-badge compact mst-' + info.key + '" title="マスタリー ' + esc(info.name) + '（' + fmt(info.xp) + 'XP）">' + charMasteryBadgeSVG(CHAR_MASTERY_RANKS[info.index], 18) + '<b>' + esc(info.name) + '</b></span>';
 return '<span class="mst-badge mst-' + info.key + '">' + charMasteryBadgeSVG(CHAR_MASTERY_RANKS[info.index], opts.size || 26) +
  '<span class="mst-txt"><b>' + esc(info.name) + '</b><small>' + fmt(info.xp) + 'XP' + (info.max ? '・MAX' : ' / ' + fmt(info.next) + 'XP') + '</small>' +
  '<i class="mst-bar"><em style="width:' + info.pct + '%"></em></i></span></span>';
}
function addCharMastery(skinId, gain) {
 gain = Math.max(0, Math.floor(Number(gain) || 0));
 if (!skinId || !gain) return null;
 var st = charMasteryOf(skinId);
 var before = charMasteryInfo(st.xp);
 st.xp += gain;
 var after = charMasteryInfo(st.xp);
 return { skinId: skinId, gain: gain, before: before, after: after, rankUp: after.index > before.index };
}
function markNewChar(skinId) {
 if (!skinId || !P) return;
 if (!Array.isArray(P.newChars)) P.newChars = [];
 var id = String(skinId);
 if (P.newChars.indexOf(id) < 0 && P.newChars.length < 40) P.newChars.push(id);
}
function charKitData(skinId) { return (D && typeof D.charKitOf === 'function') ? D.charKitOf(skinId) : null; }
/* ================= v46: バフィー（キャラの相棒） =================
   ・1キャラにつき ガジェット用／スタパ用／ハイパー用 の3種。
   ・一度入手したら自動でそのキャラに永久装着される（設定・着脱UIなし）。
   ・入手方法はショップの「バフィー用クレーンゲーム」だけ（初回無料→1回1,000コイン・重複なし）。 */
var BUFFY_KINDS = ['gadget', 'star', 'hyper'];
var BUFFY_KIND_LABEL = { gadget: 'ガジェット用', star: 'スタパ用', hyper: 'ハイパー用' };
var BUFFY_KIND_COLOR = { gadget: '#39c85a', star: '#ffb21f', hyper: '#a35bff' };
/* v46: 装備スロットはブロスタ本家と同じパワーレベル解放制 */
var CHAR_SLOT_LV = { gadget: 7, gear0: 8, star: 9, gear1: 10, hyper: 11 };
function charSlotUnlockLv(slot) { return CHAR_SLOT_LV[slot] || 1; }
function charSlotUnlocked(st, slot) { return (Number(st && st.power) || 1) >= charSlotUnlockLv(slot); }
function charSlotLockText(slot) { return 'Lv.' + charSlotUnlockLv(slot) + 'で解放'; }
function buffyId(skinId, kind) { return 'bfy_' + String(skinId) + '_' + String(kind); }
function charBuffyDef(skinId, kind) {
 var s = (D && D.CHAR_BY_ID) ? D.CHAR_BY_ID[String(skinId)] : null;
 if (!s || !s.kit) return null;
 var base = null;
 if (kind === 'gadget') { var gd = D.CHAR_GADGETS[s.kit.gadgets[0]]; base = gd ? gd.buffy : null; }
 else if (kind === 'star') { var sd = D.CHAR_STARS[s.kit.stars[0]]; base = sd ? sd.buffy : null; }
 else { var hd = D.CHAR_HYPERS[s.kit.hyper]; base = hd ? hd.buffy : null; }
 if (!base) return null;
 return { id: buffyId(s.id, kind), skinId: String(s.id), kind: kind, name: base.name, icon: base.icon, desc: base.desc, mod: base.mod };
}
function buffyList() {
 if (!P) return [];
 if (!Array.isArray(P.buffies)) P.buffies = [];
 return P.buffies;
}
function hasBuffy(skinId, kind) { return buffyList().indexOf(buffyId(skinId, kind)) >= 0; }
function ownBuffyId(id) {
 var list = buffyList();
 if (list.indexOf(String(id)) >= 0) return false;
 list.push(String(id));
 return true;
}
function buffyOwnedCount(skinId) {
 var n = 0;
 BUFFY_KINDS.forEach(function (k) { if (hasBuffy(skinId, k)) n++; });
 return n;
}
/* クレーンゲームの抽選対象: 所持しているキャラの未所持バフィー（3種×キャラ） */
function craneBuffyPool() {
 var ownedChar = {};
 arr(D && D.SKINS).forEach(function (sk) { if (isOwned('skin', sk.id)) ownedChar[sk.id] = true; });
 buffyList().forEach(function (id) {
  var m = /^bfy_(.+)_(gadget|star|hyper)$/.exec(String(id));
  if (m) ownedChar[m[1]] = true;
 });
 var pool = [];
 arr(D && D.SKINS).forEach(function (sk) {
  if (!ownedChar[sk.id]) return;
  BUFFY_KINDS.forEach(function (k) {
   var def = charBuffyDef(sk.id, k);
   if (def && !hasBuffy(sk.id, k)) pool.push(def);
  });
 });
 return pool;
}
/* キャラごとに色味・顔・小物を変えたオリジナルのぬいぐるみバフィーSVG（キーチェーン付き） */
function buffyHash(skinId) {
 var h = 2166136261, str = String(skinId || '');
 for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
 return h >>> 0;
}
function buffySvg(skinId, kind, opts) {
 opts = opts || {};
 var item = itemById('skin', skinId) || {};
 var cols = item.colors || ['#5a8cff', '#243a80'];
 var body = cols[0] || '#5a8cff', accent = cols[1] || '#243a80';
 var kc = BUFFY_KIND_COLOR[kind] || '#39c85a';
 var h = buffyHash(skinId + '|' + kind);
 var earStyle = h % 3;                 /* 0: 猫耳 1: 丸耳 2: つの */
 var eyeStyle = Math.floor(h / 3) % 3; /* 0: まる目 1: ねむねむ 2: きらきら */
 var emblem = '';
 try { var full = ico(item.icon || 'cube_classic', 24); emblem = full.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, ''); } catch (eE) { emblem = ''; }
 var ink = '#17203c';
 var ears = '';
 if (earStyle === 0) {
  ears = '<path d="M30 74 L25 44 L48 60 Z" fill="' + body + '" stroke="' + ink + '" stroke-width="4.5" stroke-linejoin="round"/>' +
   '<path d="M90 74 L95 44 L72 60 Z" fill="' + body + '" stroke="' + ink + '" stroke-width="4.5" stroke-linejoin="round"/>' +
   '<path d="M31 66 L29 52 L40 60 Z" fill="#ffb6d0"/><path d="M89 66 L91 52 L80 60 Z" fill="#ffb6d0"/>';
 } else if (earStyle === 1) {
  ears = '<circle cx="31" cy="68" r="13" fill="' + body + '" stroke="' + ink + '" stroke-width="4.5"/>' +
   '<circle cx="89" cy="68" r="13" fill="' + body + '" stroke="' + ink + '" stroke-width="4.5"/>' +
   '<circle cx="31" cy="68" r="6" fill="#ffb6d0"/><circle cx="89" cy="68" r="6" fill="#ffb6d0"/>';
 } else {
  ears = '<path d="M34 70 C25 60 25 48 32 42 C33 52 38 60 45 64 Z" fill="' + accent + '" stroke="' + ink + '" stroke-width="4" stroke-linejoin="round"/>' +
   '<path d="M86 70 C95 60 95 48 88 42 C87 52 82 60 75 64 Z" fill="' + accent + '" stroke="' + ink + '" stroke-width="4" stroke-linejoin="round"/>';
 }
 var eyes = '';
 if (eyeStyle === 0) {
  eyes = '<circle cx="45" cy="98" r="10" fill="#fff" stroke="' + ink + '" stroke-width="3"/><circle cx="75" cy="98" r="10" fill="#fff" stroke="' + ink + '" stroke-width="3"/>' +
   '<circle cx="47" cy="100" r="5" fill="' + ink + '"/><circle cx="73" cy="100" r="5" fill="' + ink + '"/>' +
   '<circle cx="45" cy="97" r="1.8" fill="#fff"/><circle cx="71" cy="97" r="1.8" fill="#fff"/>';
 } else if (eyeStyle === 1) {
  eyes = '<circle cx="45" cy="99" r="9.5" fill="#fff" stroke="' + ink + '" stroke-width="3"/><circle cx="75" cy="99" r="9.5" fill="#fff" stroke="' + ink + '" stroke-width="3"/>' +
   '<circle cx="46" cy="102" r="4.8" fill="' + ink + '"/><circle cx="74" cy="102" r="4.8" fill="' + ink + '"/>' +
   '<path d="M35.5 95 H54.5" stroke="' + body + '" stroke-width="6" stroke-linecap="round"/><path d="M65.5 95 H84.5" stroke="' + body + '" stroke-width="6" stroke-linecap="round"/>' +
   '<path d="M36 93.5 H54M66 93.5 H84" stroke="' + ink + '" stroke-width="3" stroke-linecap="round"/>';
 } else {
  eyes = '<ellipse cx="45" cy="99" rx="8.5" ry="10" fill="' + ink + '"/><ellipse cx="75" cy="99" rx="8.5" ry="10" fill="' + ink + '"/>' +
   '<circle cx="42" cy="95" r="3" fill="#fff"/><circle cx="72" cy="95" r="3" fill="#fff"/><circle cx="48" cy="102" r="1.5" fill="#fff" opacity=".8"/><circle cx="78" cy="102" r="1.5" fill="#fff" opacity=".8"/>';
 }
 var mouth = h % 2 === 0
  ? '<path d="M53 115 Q60 122 67 115" fill="none" stroke="' + ink + '" stroke-width="3.2" stroke-linecap="round"/>'
  : '<path d="M54 114 Q60 119 66 114 Q60 122 54 114 Z" fill="#7a2338" stroke="' + ink + '" stroke-width="2.4" stroke-linejoin="round"/>';
 var acc = '';
 if (kind === 'gadget') {
  acc = '<g transform="translate(82,58)"><circle cx="0" cy="0" r="11" fill="' + kc + '" stroke="' + ink + '" stroke-width="3"/>' +
   '<path d="M1.5 -6 -4 1 H0 L-1.5 6 4 -1 H0 Z" fill="#fff"/></g>';
 } else if (kind === 'star') {
  acc = '<g transform="translate(34,60)"><path d="M0 -12 3.4 -3.6 12.4 -3 5.6 2.6 7.8 11.2 0 6.4 -7.8 11.2 -5.6 2.6 -12.4 -3 -3.4 -3.6 Z" fill="' + kc + '" stroke="' + ink + '" stroke-width="2.6" stroke-linejoin="round"/><circle cx="0" cy="0" r="3" fill="#fff8c8"/></g>';
 } else {
  acc = '<path d="M60 58 C49 43 54 32 61 24 C62 35 70 41 68 51 C73 47 74 41 73 36 C82 48 78 58 68 60 Z" fill="' + kc + '" stroke="' + ink + '" stroke-width="3" stroke-linejoin="round"/>' +
   '<path d="M60 55 C54 47 57 40 60 34 C62 41 66 45 64 52 Z" fill="#ffd0ff" opacity=".85"/>';
 }
 var svg = '<svg class="buffy-svg' + (opts.dim ? ' dim' : '') + '" viewBox="0 0 120 200" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<rect x="55" y="0" width="10" height="6" rx="3" fill="#dfe9f7" stroke="#263450" stroke-width="2"/>' +
  '<circle cx="60" cy="15" r="9" fill="none" stroke="#263450" stroke-width="5.2"/>' +
  '<circle cx="60" cy="15" r="9" fill="none" stroke="#e8f1ff" stroke-width="2.4"/>' +
  '<ellipse cx="60" cy="31" rx="4.2" ry="6.2" fill="none" stroke="#263450" stroke-width="3.4"/>' +
  '<ellipse cx="60" cy="31" rx="4.2" ry="6.2" fill="none" stroke="#e8f1ff" stroke-width="1.4"/>' +
  '<path d="M60 40 L69 49 L60 58 L51 49 Z" fill="' + kc + '" stroke="#263450" stroke-width="2.6" stroke-linejoin="round"/>' +
  '<path d="M60 44 L65 49 L60 54 L55 49 Z" fill="#fff" opacity=".45"/>' +
  '<ellipse cx="60" cy="65" rx="4.4" ry="6" fill="none" stroke="#263450" stroke-width="3"/>' +
  ears +
  '<ellipse cx="30" cy="148" rx="8" ry="12" fill="' + body + '" stroke="' + ink + '" stroke-width="4" transform="rotate(22 30 148)"/>' +
  '<ellipse cx="90" cy="148" rx="8" ry="12" fill="' + body + '" stroke="' + ink + '" stroke-width="4" transform="rotate(-22 90 148)"/>' +
  '<ellipse cx="46" cy="182" rx="12.5" ry="8" fill="' + accent + '" stroke="' + ink + '" stroke-width="4"/>' +
  '<ellipse cx="74" cy="182" rx="12.5" ry="8" fill="' + accent + '" stroke="' + ink + '" stroke-width="4"/>' +
  '<path d="M34 132 Q60 122 86 132 L86 158 Q86 172 72 172 L48 172 Q34 172 34 158 Z" fill="' + body + '" stroke="' + ink + '" stroke-width="4.5" stroke-linejoin="round"/>' +
  '<path d="M22 99 C22 71 40 57 60 57 C80 57 98 71 98 99 C98 123 82 136 60 136 C38 136 22 123 22 99 Z" fill="' + body + '" stroke="' + ink + '" stroke-width="4.5"/>' +
  '<ellipse cx="60" cy="104" rx="27" ry="21" fill="#fff" opacity=".16"/>' +
  eyes + mouth +
  '<circle cx="60" cy="152" r="15" fill="rgba(8,18,44,.55)" stroke="' + ink + '" stroke-width="2.4"/>' +
  '<g transform="translate(48,140)" style="color:#ffffff">' + emblem + '</g>' +
  acc +
  '</svg>';
 return svg;
}

function charPowerMul(st) { return 1 + 0.08 * ((Number(st && st.power) || 1) - 1); }
/* mod オブジェクトの数値を倍率 mul で加算していく（フラグ系はそのまま） */
function addCharMod(out, mod, mul) {
 if (!mod) return;
 mul = (mul == null) ? 1 : mul;
 Object.keys(mod).forEach(function (k) {
  var v = mod[k];
  if (typeof v !== 'number' || !isFinite(v) || v === 0) return;
  if (k === 'junkCut') { out.junkCut += v; return; }
  if (k === 'allClearJunk') { out.allClearJunk += v; return; }
  if (k === 'gadgetCharges') { out.gadgetCharges += v; return; }
  if (k === 'randomClearEvery') { var e = Math.round(v); if (!out.randomClearEvery || e < out.randomClearEvery) out.randomClearEvery = e; return; }
  if (k === 'randomClearCells') { out.randomClearCells = Math.max(out.randomClearCells || 0, Math.round(v)); return; }
  if (k === 'scoreMul' || k === 'lineScoreMul' || k === 'junkSendMul' || k === 'coinMul' || k === 'expMul' || k === 'allClearMul' || k === 'gaugeMul' || k === 'gadgetPower' || k === 'hyperBoost' || k === 'damageMul') {
   out[k] += v * mul; return;
  }
  if (k === 'comboStepAdd' || k === 'smallRate') { out[k] += v * mul; return; }
  out[k] = (Number(out[k]) || 0) + v * mul;
 });
}
function charBuildMods(skinId, st) {
 var out = { scoreMul: 0, lineScoreMul: 0, comboStepAdd: 0, junkCut: 0, junkSendMul: 0, smallRate: 0, gaugeMul: 0,
  coinMul: 0, expMul: 0, allClearMul: 0, allClearJunk: 0, randomClearEvery: 0, randomClearCells: 3,
  gadgetCharges: 0, gadgetPower: 0, hyperBoost: 0, damageMul: 0, graceBonus: 0, revive: 0 };
 var kit = charKitData(skinId); if (!kit || !kit.kit) return out;
 var ks = kit.kit, pm = charPowerMul(st);
 var pv = Number(st.power) || 1;
 /* スターパワー（選択中・解放済み・パワーLv.9以上で有効）＋スタパ用バフィー */
 if (st.star >= 0 && st.starOwn[st.star] && pv >= CHAR_SLOT_LV.star) {
  var sd = D.CHAR_STARS[ks.stars[st.star]];
  if (sd) addCharMod(out, sd.mod, pm);
 }
 /* スタパ用バフィー（自動装着・所持＋スロット解放で効果） */
 if (hasBuffy(skinId, 'star') && pv >= CHAR_SLOT_LV.star) {
  var sb = charBuffyDef(skinId, 'star');
  if (sb && sb.mod) addCharMod(out, sb.mod, pm);
 }
 /* ギア×2（解放済みのもの・ギア1はLv.8以上、ギア2はLv.10以上で有効） */
 for (var gi = 0; gi < 2; gi++) {
  if (gi === 0 && pv < CHAR_SLOT_LV.gear0) continue;
  if (gi === 1 && pv < CHAR_SLOT_LV.gear1) continue;
  var gid = st.gears[gi];
  if (!gid) continue;
  if (!P.charGears || !P.charGears[gid]) continue;
  for (var gj = 0; gj < D.CHAR_GEARS.length; gj++) if (D.CHAR_GEARS[gj].id === gid) addCharMod(out, D.CHAR_GEARS[gj].mod, pm);
 }
 /* ガジェット用バフィー（自動装着・所持＋ガジェット解放Lv.7以上で効果） */
 if (hasBuffy(skinId, 'gadget') && pv >= CHAR_SLOT_LV.gadget) {
  var gb = charBuffyDef(skinId, 'gadget');
  if (gb && gb.mod) addCharMod(out, gb.mod, pm);
 }
 /* ハイパー用バフィーはハイパー発動中のみ（hyperActiveModsで加算） */
 return out;
}
function charGadgetDef(skinId) {
 var kit = charKitData(skinId); if (!kit || !kit.kit) return null;
 var st = charStateOf(skinId);
 if (!charSlotUnlocked(st, 'gadget')) return null; /* v46: ガジェットはLv.7で解放 */
 if (st.gadget < 0 || !st.gadgetOwn[st.gadget]) return null;
 var gid = kit.kit.gadgets[st.gadget];
 return D.CHAR_GADGETS[gid] || null;
}
function charHyperDef(skinId) {
 var kit = charKitData(skinId); if (!kit || !kit.kit) return null;
 var st = charStateOf(skinId);
 if (!charSlotUnlocked(st, 'hyper')) return null; /* v46: ハイパーはLv.11で解放 */
 if (!st.hyperOwn) return null;
 return D.CHAR_HYPERS[kit.kit.hyper] || null;
}
/* ハイパーチャージ発動中の追加効果 */
function hyperActiveMods() {
 var out = { scoreMul: 1, lineScoreMul: 1, comboStepAdd: 0, junkCut: 0, junkSendMul: 1, allClearMul: 1, allClearJunk: 0,
  coinMul: 1, expMul: 1, gaugeMul: 1, randomClearEvery: 0, randomClearCells: 3, active: false };
 if (!G || G.fair || !G.hyper || !(G.hyper.turns > 0)) return out;
 var sid = equippedSkinId();
 var hd = charHyperDef(sid); if (!hd) return out;
 var st = charStateOf(sid), pm = charPowerMul(st);
 var boost = 1 + ((G.mods && G.mods.hyperBoost) || 0) + ((hd.mod && hd.mod.hyperBoost) || 0) * pm;
 function mulOf(base, v) { return base * (1 + v * pm * boost); }
 var m = hd.mod || {};
 out.active = true;
 out.scoreMul = mulOf(1, m.scoreMul || 0);
 out.lineScoreMul = mulOf(1, m.lineScoreMul || 0);
 out.junkSendMul = mulOf(1, m.junkSendMul || 0);
 out.allClearMul = mulOf(1, m.allClearMul || 0);
 out.coinMul = mulOf(1, m.coinMul || 0);
 out.expMul = mulOf(1, m.expMul || 0);
 out.gaugeMul = mulOf(1, m.gaugeMul || 0);
 out.comboStepAdd = (m.comboStepAdd || 0) * pm * boost;
 out.junkCut = Math.round((m.junkCut || 0) * Math.min(2, pm));
 out.allClearJunk = Math.round((m.allClearJunk || 0) * pm);
 if (m.randomClearEvery) { out.randomClearEvery = Math.round(m.randomClearEvery); out.randomClearCells = Math.round(m.randomClearCells || 3); }
 /* ハイパー用バフィー（自動装着・ハイパー発動中のみ効果） */
 if (hasBuffy(sid, 'hyper') && (Number(st.power) || 1) >= CHAR_SLOT_LV.hyper) {
  var hbf = charBuffyDef(sid, 'hyper');
  var bm = hbf && hbf.mod;
  if (bm) {
   if (bm.scoreMul) out.scoreMul *= (1 + bm.scoreMul * pm);
   if (bm.lineScoreMul) out.lineScoreMul *= (1 + bm.lineScoreMul * pm);
   if (bm.junkSendMul) out.junkSendMul *= (1 + bm.junkSendMul * pm);
   if (bm.allClearMul) out.allClearMul *= (1 + bm.allClearMul * pm);
   if (bm.expMul) out.expMul *= (1 + bm.expMul * pm);
   if (bm.junkCut) out.junkCut += Math.round(bm.junkCut * Math.min(2, pm));
   if (bm.comboStepAdd) out.comboStepAdd += bm.comboStepAdd * pm;
  }
 }
 return out;
}
function skinMods(fair) {
 var mods = {
  maxHpBonus: 0, guard: 0, junkCut: 0, damageMul: 1, healPerClear: 0,
  scoreMul: 1, coinMul: 1, expMul: 1, graceBonus: 0,
  itemDiscount: 0, gachaDiscount: 0, revive: 0,
  /* v45 キャラ能力 */
  lineScoreMul: 1, comboStepAdd: 0, junkSendMul: 1, smallRate: 0, gaugeMul: 1,
  allClearMul: 1, allClearJunk: 0, randomClearEvery: 0, randomClearCells: 3,
  gadgetCharges: 0, gadgetPower: 1, hyperBoost: 1
 };
 if (fair) return mods;
 var skin = equippedItem('skin');
 if (!skin) return mods;
 var st = charStateOf(skin.id);
 var pm = charPowerMul(st);
 var upMul = upgradeEffectMul('skin', skin.id); /* v21: アップグレードLvで効果値アップ */
 /* --- 旧スキン効果（effectKey）をキャラの基礎能力として安全に引き継ぐ（価格割引は絶対に作らない） --- */
 var effect = skin.effect;
 if (effect) {
  var key = String(effect.key || ''), value = Number(effect.value) || 0, ratio = effect.unit === 'ratio' || value <= 1;
  var v = value;
  if (key === 'score_up') mods.scoreMul += v * pm * upMul;
  else if (key === 'coin_up') mods.coinMul += v * pm * upMul;
  else if (key === 'exp_up') mods.expMul += v * pm * upMul;
  else if (key === 'clear_bonus') mods.lineScoreMul += v * pm * upMul;
  else if (key === 'junk_cut') mods.junkCut += Math.round(v * Math.min(2, pm));
  else if (key === 'damage_up') mods.junkSendMul += v * pm * upMul;
  else if (key === 'combo_grace') mods.graceBonus += Math.max(1, Math.round(v));
  else if (key === 'revive') mods.revive += Math.max(1, Math.round(v));
  /* item_discount / gacha_discount は v45 で完全廃止（どんな形でも作らない） */
 }
 /* --- v45 キャラキット（スタパ・ギア・バフィー） --- */
 var cm = charBuildMods(skin.id, st);
 mods.scoreMul *= (1 + cm.scoreMul);
 mods.lineScoreMul *= (1 + cm.lineScoreMul);
 mods.comboStepAdd += cm.comboStepAdd;
 mods.junkCut += cm.junkCut;
 mods.junkSendMul *= (1 + cm.junkSendMul);
 mods.damageMul *= (1 + cm.junkSendMul);
 mods.smallRate += cm.smallRate;
 mods.gaugeMul *= (1 + cm.gaugeMul);
 mods.coinMul *= (1 + cm.coinMul);
 mods.expMul *= (1 + cm.expMul);
 mods.allClearMul *= (1 + cm.allClearMul);
 mods.allClearJunk += cm.allClearJunk;
 mods.randomClearEvery = cm.randomClearEvery || 0;
 mods.randomClearCells = cm.randomClearCells || 3;
 mods.gadgetCharges += cm.gadgetCharges;
 mods.gadgetPower *= (1 + cm.gadgetPower);
 mods.hyperBoost = 1 + cm.hyperBoost;
 mods.graceBonus += cm.graceBonus;
 mods.revive += cm.revive;
 /* 安全上限 */
 mods.scoreMul = Math.min(mods.scoreMul, 3.5);
 mods.lineScoreMul = Math.min(mods.lineScoreMul, 3);
 mods.junkCut = clamp(mods.junkCut, 0, 5);
 mods.smallRate = clamp(mods.smallRate, 0, 0.6);
 mods.itemDiscount = 0; mods.gachaDiscount = 0; /* v45: 割引効果は禁止 */
 return mods;
}
function skinEffectText(item) {
 if (!item) return '';
 if (item.effectDesc) return item.effectDesc;
 var effects = Array.isArray(item.effect) ? item.effect : (item.effect ? [item.effect] : []);
 var texts = effects.map(function (ef) {
  if (typeof ef === 'string') return ef;
  return (ef && (ef.desc || ef.description || ef.key)) || '';
 }).filter(Boolean);
 return texts.join('/ ');
}

/* ================= イベント ================= */
function holidayName(d) {
 d = d || new Date();
 var md = pad2(d.getMonth() + 1) + '-'+ pad2(d.getDate());
 var list = D.HOLIDAYS_JP;
 if (Array.isArray(list)) {
  for (var i = 0; i < list.length; i++) {
   var h = list[i];
   if (typeof h === 'string'&& (h === md || h.slice(-5) === md)) return '祝日';
   if (h && typeof h === 'object') {
    var hmd = h.date || h.md || ((h.month && h.day) ? pad2(h.month) + '-'+ pad2(h.day) : null);
    if (hmd === md || (hmd && hmd.slice(-5) === md)) return h.name || '祝日';
   }
  }
 } else if (list && typeof list === 'object'&& list[md]) {
  return typeof list[md] === 'string'? list[md] : (list[md].name || '祝日');
 }
 return null;
}
function isHolidayToday() { return !!holidayName(new Date()); }
function normalizeEvent(ev) {
 if (!ev || typeof ev !== 'object') return null;
 var list = Array.isArray(ev) ? ev.filter(function (e) { return e && typeof e === 'object'; }) : [ev];
 if (!list.length) return null;
 /* 複数イベント同時開催: 倍率は掛け算、割引は最大。報酬にスキンは出さない。 */
 var scoreMul = 1, coinMul = 1, discount = 0, gemGift = 0;
 var names = [], descs = [], ids = [], themes = [], themeLabels = [];
 list.forEach(function (e) {
  var fx = (e.effects && typeof e.effects === 'object') ? e.effects : e;
  scoreMul *= Number(fx.scoreMul || fx.scoreMultiplier || fx.multiplier || 1) || 1;
  coinMul *= Number(fx.coinMul || fx.coinMultiplier || 1) || 1;
  var d = fx.gachaDiscount != null ? Number(fx.gachaDiscount) : (fx.discount != null ? Number(fx.discount) : 0);
  if (d >1) d = d / 100;
  discount = Math.max(discount, d || 0);
  gemGift = Math.max(gemGift, Number(fx.gemGift || e.gemGift || 0) || 0);
  names.push(e.name || e.title || 'イベント');
  if (e.desc || e.description) descs.push(e.desc || e.description);
  ids.push(String(e.id || e.name || 'event'));
  if (e.theme) themes.push(String(e.theme));
  if (e.themeLabel) themeLabels.push(String(e.themeLabel));
 });
 var primary = 0;
 list.forEach(function (e, i) { if (e.type !== 'season' && list[primary].type === 'season') primary = i; });
 return {
  id: ids.join('+'),
  name: names[primary] || names.join('＋ '),
  names: names,
  desc: descs[primary] || descs.join(''),
  theme: themes[primary] || '',
  themeLabel: themeLabels[primary] || '',
  scoreMul: scoreMul,
  coinMul: coinMul,
  gachaDiscount: 0, /* v46: 価格割引は廃止 */
  gemGift: gemGift
 };
}
var _eventCache = null, _eventCacheDate = '';
function todaysEvent() {
 var today = todayStr();
 if (_eventCacheDate === today) return _eventCache;
 var ev = null;
 if (typeof D.eventForDate === 'function') {
  try { ev = normalizeEvent(D.eventForDate(new Date())); } catch (e) { ev = null; }
  if (!ev) { try { ev = normalizeEvent(D.eventForDate(today)); } catch (e) { ev = null; } }
 }
 if (!ev) ev = fallbackEvent();
 _eventCache = ev; _eventCacheDate = today;
 return ev;
}
/* その日のテーマに合わせたスコア倍率。
   theme:'line'（麺の日など）は細長い直線ピースのときだけ倍率がかかる。 */
function eventScoreMulFor(piece) {
 var ev = todaysEvent();
 if (!ev) return 1;
 if (ev.theme === 'line') {
  var cells = (piece && piece.cells) || [];
  if (cells.length > 1) {
   var sameCol = true, sameRow = true;
   for (var i = 1; i < cells.length; i++) {
    if (cells[i][0] !== cells[0][0]) sameCol = false;
    if (cells[i][1] !== cells[0][1]) sameRow = false;
   }
   if (!sameCol && !sameRow) return 1;
  }
 }
 return ev.scoreMul || 1;
}
function fallbackEvent() {
 /* イベントデータが読めなかったときの保険。曜日から作る。 */
 var DAY_NAMES = ['日曜', '月曜', '火曜', '水曜', '木曜', '金曜', '土曜'];
 var now = new Date();
 var wd = now.getDay();
 return { id: 'weekday-'+ wd, name: DAY_NAMES[wd] + 'イベント', themeLabel: DAY_NAMES[wd] + 'ボーナス',
  desc: DAY_NAMES[wd] + 'はコイン1.2倍でプレイしよう！',
  scoreMul: 1.1, coinMul: 1.2, gachaDiscount: 0, gemGift: 0 };
}

/* ================= 報酬・記録・レベル ================= */
function track(key, amount, isMax) {
 amount = amount == null ? 1 : amount;
 function bump(obj) {
  if (!obj) return;
  if (isMax) obj[key] = Math.max(Number(obj[key] || 0), amount);
  else obj[key] = Number(obj[key] || 0) + amount;
 }
 bump(P.stats);
 bump(P.missions.dailyCounters);
 bump(P.missions.weeklyCounters);
 bump(P.missions.monthlyCounters);
 bump(P.missions.charCounters);
 /* v45: 装備中キャラクターの専用クエスト用カウンタ（〇〇でプレイ／ライン消去／勝利） */
 try {
  if (key === 'soloGames' || key === 'chaosGames' || key === 'oneBlockGames' || key === 'timeGames' || key === 'giantGames' || key === 'reversalGames' || key === 'ghostGames' || key === 'dungeonGames') {
   bumpSkinCounter('play');
  }
  if (key === 'lines') bumpSkinCounter('lines', amount);
  if (key === 'wins') bumpSkinCounter('wins', amount);
 } catch (eSc) { /* noop */ }
}
function bumpSkinCounter(kind, amount) {
 if (!P || !P.missions) return;
 var sid = equippedSkinId();
 if (!sid) return;
 if (!P.missions.charCounters || typeof P.missions.charCounters !== 'object') P.missions.charCounters = {};
 var k = 'char_' + kind + '_' + sid;
 P.missions.charCounters[k] = Number(P.missions.charCounters[k] || 0) + (amount == null ? 1 : amount);
 bumpCounterEverywhere(k, amount == null ? 1 : amount);
}
function bumpCounterEverywhere(key, amount) {
 [P.missions.dailyCounters, P.missions.weeklyCounters, P.missions.monthlyCounters, P.missions.charCounters].forEach(function (o) {
  if (!o) return;
  o[key] = Number(o[key] || 0) + amount;
 });
 if (P.stats) P.stats[key] = Number(P.stats[key] || 0) + amount;
}
function grant(reward, opts) {
 opts = opts || {};
 if (!reward) return;
 var coin = Math.floor(reward.coin || reward.coins || 0);
 var gem = Math.floor(reward.gem || reward.gems || 0);
 if (coin >0 && !opts.noMul) coin = Math.floor(coin * skinMods(opts.fair).coinMul * (opts.fair ? 1 : todaysEvent().coinMul));
 if (coin) { P.coins += coin; track('coinsEarned', coin); }
 if (gem) { P.gems += gem; track('gemsEarned', gem); }
 if (reward.exp) gainExp(reward.exp, opts.fair);
 if (coin || gem) { updateCurrencyUI(); flashCurrency(); if (!opts.silent) audioCall('coinGain'); }
 if (!opts.silent && (coin || gem)) {
  toast([coin ? 'コイン+'+ fmt(coin) : '', gem ? 'エメラルド+'+ fmt(gem) : ''].filter(Boolean).join('　'));
 }
}
/* 通貨ピルをキラッと光らせる（増えたことが目で分かるように） */
function flashCurrency() {
 ['cur-coin', 'cur-gem', 'hud-coin-chip', 'nav-cur'].forEach(function () { /* 予約 */ });
 var els = document.querySelectorAll('.currency-chip, .hud-coin, .nav-cur');
 Array.prototype.slice.call(els).forEach(function (el) {
  el.classList.remove('cur-flash');
  void el.offsetWidth;
  el.classList.add('cur-flash');
 });
 setTimeout(function () {
  Array.prototype.slice.call(document.querySelectorAll('.cur-flash')).forEach(function (el) {
   el.classList.remove('cur-flash');
  });
 }, 700);
}
var levelUpQueue = [];
function gainExp(amount, fair) {
 var exp = Math.floor(amount * skinMods(fair).expMul);
 if (exp <= 0) return;
 P.exp += exp;
 while (P.exp >= expForLevel(P.level)) {
  P.exp -= expForLevel(P.level);
  P.level++;
  var coinReward = 50 + P.level * 10;
  var gemReward = 5; /* v21: エメラルドを貯まりやすく（3→5） */
  P.coins += coinReward;
  P.gems += gemReward;
  track('levelUps', 1);
  levelUpQueue.push({ level: P.level, coin: coinReward, gem: gemReward });
 }
 if (levelUpQueue.length) setTimeout(showLevelUp, 400);
}
function showLevelUp() {
 if (!levelUpQueue.length) return;
 if ($('#modalRoot').innerHTML) { setTimeout(showLevelUp, 700); return; }
 var lu = levelUpQueue.shift();
 levelUpBand();
 confetti(70);
 audioCall('buy');
 var unlocked = featuresUnlockedAt(lu.level);
 var unlockHtml = unlocked.length
  ? '<div class="levelup-unlock"><div class="lu-u-title">' + ico('sparkle', 18) + '新しく解放された機能！</div>' +
    unlocked.map(function (k) { return '<span class="lu-u-chip">' + ico('check', 14) + esc(FEATURE_NAMES[k] || k) + '</span>'; }).join('') + '</div>'
  : '';
 openModal('<h2>レベルアップ！</h2>'+
  '<div class="levelup-lv">Lv.'+ lu.level + '</div>'+
  '<p class="center" style="font-weight:800;font-size:16px">報酬：コイン'+ fmt(lu.coin) + '＋エメラルド'+ fmt(lu.gem) + '</p>'+
  unlockHtml +
  '<div class="actions"><button class="btn green big" data-act="levelup-ok">やった！</button></div>',
  { sticky: true });
}
/* ================= ミッション・実績 ================= */
var METRIC_ALIAS = {
 placements: 'placements', place: 'placements', placed: 'placements', '配置': 'placements',
 lines: 'lines', line: 'lines', 'ライン': 'lines',
 clears: 'clears', clear: 'clears', '消去': 'clears',
 allclears: 'allClears', allclear: 'allClears', '全消し': 'allClears',
 score: 'totalScore', totalscore: 'totalScore', 'スコア': 'totalScore',
 maxscore: 'maxScore', bestscore: 'maxScore', 'ベストスコア': 'maxScore',
 combo: 'bestCombo', maxcombo: 'bestCombo', bestcombo: 'bestCombo', 'コンボ': 'bestCombo',
 games: 'games', game: 'games', play: 'games', plays: 'games', 'プレイ': 'games',
 wins: 'wins', win: 'wins', '勝利': 'wins', '勝ち': 'wins',
 cpuwins: 'cpuWins', onlinewins: 'onlineWins',
 gacha: 'gachaPulls', gachapulls: 'gachaPulls', pulls: 'gachaPulls', 'ガチャ': 'gachaPulls',
 coins: 'coinsEarned', coinsearned: 'coinsEarned', 'コイン': 'coinsEarned',
 gems: 'gemsEarned', gemsearned: 'gemsEarned', 'エメラルド': 'gemsEarned',
 stages: 'stageClears', stageclears: 'stageClears', stage: 'stageClears', 'ステージ': 'stageClears',
 items: 'itemsUsed', itemsused: 'itemsUsed', 'アイテム': 'itemsUsed',
 localgames: 'localGames', timebest: 'timeBest', timeattack: 'timeBest',
 damage: 'damage', junk: 'junk', purchases: 'purchases', revives: 'revives',
 combomax: 'bestCombo', scoretotal: 'totalScore', sologames: 'soloGames',
 logindays: 'loginDays', level: 'level', timeattackgames: 'timeGames',
 junksent: 'junk', damagedealt: 'damage'
};
var MAX_METRICS = { maxScore: true, bestCombo: true, timeBest: true };
function metricKey(mission) {
 var m = String(mission.metric || mission.type || mission.key || '').toLowerCase().replace(/[\s_-]/g, '');
 return METRIC_ALIAS[m] || String(mission.metric || mission.type || mission.key || '');
}
function missionTarget(m) { return Number(m.target != null ? m.target : (m.goal != null ? m.goal : (m.count != null ? m.count : m.value))) || 1; }
function missionReward(m) {
 var r = m.reward || {};
 return { coin: Number(r.coin || r.coins || 0) || 0, gem: Number(r.gem || r.gems || 0) || 0, exp: Number(r.exp || 0) || 0 };
}
/* v52: マンスリーミッション（通常ミッションの月間枠。JST YYYY-MM 更新・毎月0スタート） */
var MONTHLY_MISSION_POOL = [
 { id: 'mm_games', name: '今月30回あそぼう', metric: 'games', target: 30, bpXp: 100, reward: { coin: 1200, gem: 8, exp: 150 } },
 { id: 'mm_lines', name: '今月ラインを150本消そう', metric: 'lines', target: 150, bpXp: 120, reward: { coin: 1500, gem: 10, exp: 200 } },
 { id: 'mm_wins', name: '今月10回勝とう', metric: 'wins', target: 10, bpXp: 120, reward: { coin: 1500, gem: 12, exp: 200 } },
 { id: 'mm_place', name: '今月ブロックを1000個置こう', metric: 'placements', target: 1000, bpXp: 100, reward: { coin: 1200, gem: 8, exp: 150 } },
 { id: 'mm_cup', name: '今月デイリーカップに5回挑戦しよう', metric: 'cupGames', target: 5, bpXp: 120, reward: { coin: 1000, gem: 10, exp: 180 } }
];
function missionPools() {
 var daily = [], weekly = [], ach = [];
 var M = D.MISSIONS;
 if (Array.isArray(M)) {
  M.forEach(function (m) {
   var t = String(m.period || m.kind || m.category || '').toLowerCase();
   if (/week|ウィーク|週間/.test(t)) weekly.push(m);
   else if (/ach|実績/.test(t)) ach.push(m);
   else daily.push(m);
  });
 } else if (M && typeof M === 'object') {
  daily = arr(M.daily || M.dailies || M.day);
  weekly = arr(M.weekly || M.weeklies || M.week);
  ach = arr(M.achievements || M.achievement || M.ach);
 }
 if (!daily.length) daily = arr(D.DAILY_MISSIONS || D.MISSIONS_DAILY);
 if (!weekly.length) weekly = arr(D.WEEKLY_MISSIONS || D.MISSIONS_WEEKLY);
 if (!ach.length) ach = arr(D.ACHIEVEMENTS);
 daily = daily.concat(arr(D.MODE_MISSIONS_DAILY || []));
 weekly = weekly.concat(arr(D.MODE_MISSIONS_WEEKLY || []));
 return { daily: daily, weekly: weekly, ach: ach };
}
function pickSeeded(pool, count, seedStr) {
 if (pool.length <= count) return pool.slice();
 var rng = mulberry(hashStr(seedStr));
 return shuffle(pool.slice(), rng).slice(0, count);
}
/* セーブ済みのミッションIDのうち、プールに存在しないもの（目標値の変更など）を
   今日・今週の抽選で補充する。既存の進捗カウンタ・受取済みはそのまま残す。 */
function reconcileMissionIds(ids, pool, count, seedStr) {
 var byId = {};
 pool.forEach(function (m) { byId[String(m.id)] = m; });
 var out = [];
 (Array.isArray(ids) ? ids : []).forEach(function (id) {
  var s = String(id);
  if (out.length < count && byId[s] && out.indexOf(s) < 0) out.push(s);
 });
 if (out.length < count) {
  pickSeeded(pool, count, seedStr).forEach(function (m) {
   var s = String(m.id);
   if (out.length < count && out.indexOf(s) < 0) out.push(s);
  });
  pool.forEach(function (m) {
   var s = String(m.id);
   if (out.length < count && out.indexOf(s) < 0) out.push(s);
  });
 }
 return out;
}
function sameMissionIds(a, b) {
 a = Array.isArray(a) ? a.map(String) : [];
 b = Array.isArray(b) ? b.map(String) : [];
 if (a.length !== b.length) return false;
 for (var i = 0; i < a.length; i++) { if (a[i] !== b[i]) return false; }
 return true;
}
/* v45: 日替わり・週替わりの抽選。モード指定クエストを必ず混ぜる（デイリー7件中2件・
   ウィークリー15件中3件）。残りは通常プール＋特別ミッションから日付/週シードで抽選。 */
function pickModeMix(kind, total, modeCount, seedStr) {
 var modePool = kind === 'daily' ? arr(D.MODE_MISSIONS_DAILY) : arr(D.MODE_MISSIONS_WEEKLY);
 var mainPool = kind === 'daily' ? arr(D.DAILY_MISSIONS || D.MISSIONS_DAILY) : arr(D.WEEKLY_MISSIONS || D.MISSIONS_WEEKLY);
 var rng = mulberry(hashStr('mix|' + seedStr));
 var pickedModes = shuffle(modePool.slice(), rng).slice(0, Math.min(modeCount, modePool.length));
 var pickedIds = pickedModes.map(function (m) { return String(m.id); });
 var rest = shuffle(mainPool.slice(), rng);
 for (var i = 0; i < rest.length && pickedIds.length < total; i++) {
  var id = String(rest[i].id);
  if (pickedIds.indexOf(id) < 0) pickedIds.push(id);
 }
 return pickedIds;
}
/* v45: キャラクター（スキン）専用クエスト。新しいキャラを入手すると自動で追加される */
var CHAR_QUEST_VARIANTS = [
 { key: 'play',  target: 3,  suffix: '回遊ぶ',   title: function (n) { return n + 'で3回遊ぶ'; },      desc: function (n) { return 'キャラ「' + n + '」を装備して3回遊ぼう'; }, reward: { coin: 400, gem: 3 } },
 { key: 'lines', target: 20, suffix: 'ライン消去', title: function (n) { return n + 'で20ライン消去'; }, desc: function (n) { return 'キャラ「' + n + '」を装備してラインを20本消そう'; }, reward: { coin: 450, gem: 4 } },
 { key: 'wins',  target: 3,  suffix: '回勝利',   title: function (n) { return n + 'で3連勝'; },        desc: function (n) { return 'キャラ「' + n + '」を装備して対戦に3回勝とう'; }, reward: { coin: 500, gem: 5 } }
];
function charQuestDefFor(skinId) {
 var item = itemById('skin', skinId);
 if (!item) return null;
 var h = hashStr('charquest|' + skinId);
 var v = CHAR_QUEST_VARIANTS[h % CHAR_QUEST_VARIANTS.length];
 var ck = 'char_' + v.key + '_' + skinId;
 return {
  id: 'charq_' + skinId + '_' + v.key, kind: 'char', skinId: skinId, skinName: item.name,
  name: v.title(item.name), desc: v.desc(item.name), metric: ck, counterKey: ck,
  target: v.target, reward: v.reward
 };
}
function addCharQuest(skinId) {
 try {
  if (!P || !P.missions) return false;
  if (!Array.isArray(P.missions.charQuests)) P.missions.charQuests = [];
  if (!P.missions.charCounters || typeof P.missions.charCounters !== 'object') P.missions.charCounters = {};
  if (!Array.isArray(P.missions.charClaimed)) P.missions.charClaimed = [];
  var exists = false;
  P.missions.charQuests.forEach(function (q) { if (q && String(q.skinId) === String(skinId)) exists = true; });
  if (exists) return false;
  var def = charQuestDefFor(skinId);
  if (!def) return false;
  P.missions.charQuests.push(def);
  saveNoTouch();
  return true;
 } catch (eCq0) { return false; }
}
function ensureCharQuests() {
 if (!P || !P.missions) return;
 if (!Array.isArray(P.missions.charQuests)) P.missions.charQuests = [];
 if (!P.missions.charCounters || typeof P.missions.charCounters !== 'object') P.missions.charCounters = {};
 if (!Array.isArray(P.missions.charClaimed)) P.missions.charClaimed = [];
 var ownedSkins = arr(P.owned && P.owned.skin);
 var added = 0;
 ownedSkins.forEach(function (sid) {
  if (sid === 'skin_classic') return; /* 初期キャラは対象外（あとから解放してもOK） */
  var has = false;
  P.missions.charQuests.forEach(function (q) { if (q && String(q.skinId) === String(sid)) has = true; });
  if (!has) {
   var def = charQuestDefFor(sid);
   if (def) { P.missions.charQuests.push(def); added++; }
  }
 });
 /* 所持済みキャラのクエストが多すぎる場合は古い受取済みから整理（最大40件） */
 if (P.missions.charQuests.length > 40) {
  P.missions.charQuests = P.missions.charQuests.filter(function (q) { return !missionClaimed(q, 'char'); }).slice(-40);
 }
 return added;
}
function ensureMissions() {
 var pools = missionPools();
 var today = todayStr(), wk = weekKey();
 var changed = false;
 if (P.missions.date !== today) {
  P.missions.date = today;
  P.missions.dailyIds = pickModeMix('daily', 7, 2, 'daily-' + today);
  P.missions.dailyCounters = {};
  P.missions.dailyClaimed = [];
  changed = true;
 } else {
  /* 今日の保存済みリストを検証し、不足・廃止されたIDだけ補充する
     （既存の進捗・受取済みはそのまま。目標値変更でIDが変わった分もここで差し替わる） */
  var dAll = pools.daily.concat(arr(D.MODE_MISSIONS_DAILY));
  var dIds = reconcileMissionIds(P.missions.dailyIds, dAll, 7, 'daily-'+ today);
  if (!sameMissionIds(dIds, P.missions.dailyIds)) { P.missions.dailyIds = dIds; changed = true; }
 }
 if (P.missions.week !== wk) {
  P.missions.week = wk;
  P.missions.weeklyIds = pickModeMix('weekly', 15, 3, 'weekly-' + wk);
  P.missions.weeklyCounters = {};
  P.missions.weeklyClaimed = [];
  changed = true;
 } else {
  var wAll = pools.weekly.concat(arr(D.MODE_MISSIONS_WEEKLY));
  var wIds = reconcileMissionIds(P.missions.weeklyIds, wAll, 15, 'weekly-' + wk);
  if (!sameMissionIds(wIds, P.missions.weeklyIds)) { P.missions.weeklyIds = wIds; changed = true; }
 }
 /* v52: マンスリーミッション（毎月1日 JST リセット・カウンタ0スタート） */
 var monthKey = today.slice(0, 7);
 if (P.missions.month !== monthKey) {
  P.missions.month = monthKey;
  P.missions.monthlyIds = MONTHLY_MISSION_POOL.map(function (m) { return String(m.id); });
  P.missions.monthlyCounters = {};
  P.missions.monthlyClaimed = [];
  changed = true;
 } else {
  if (!Array.isArray(P.missions.monthlyIds)) P.missions.monthlyIds = [];
  if (!P.missions.monthlyCounters || typeof P.missions.monthlyCounters !== 'object') P.missions.monthlyCounters = {};
  if (!Array.isArray(P.missions.monthlyClaimed)) P.missions.monthlyClaimed = [];
  var mIds = reconcileMissionIds(P.missions.monthlyIds, MONTHLY_MISSION_POOL, MONTHLY_MISSION_POOL.length, 'monthly-' + monthKey);
  if (!sameMissionIds(mIds, P.missions.monthlyIds)) { P.missions.monthlyIds = mIds; changed = true; }
 }
 try { if (ensureCharQuests() > 0) changed = true; } catch (eCq) { /* noop */ }
 if (changed) saveNoTouch();
 return pools;
}
function currentMissions(kind) {
 var pools = ensureMissions();
 if (kind === 'ach') return pools.ach;
 if (kind === 'char') return arr(P.missions && P.missions.charQuests);
 if (kind === 'monthly') {
  var byM = {};
  MONTHLY_MISSION_POOL.forEach(function (m) { byM[String(m.id)] = m; });
  var mIds = arr(P.missions && P.missions.monthlyIds);
  var mList = mIds.map(function (id) { return byM[String(id)]; }).filter(Boolean);
  return mList.length ? mList : MONTHLY_MISSION_POOL.slice();
 }
 var pool = kind === 'daily'? pools.daily : pools.weekly;
 var ids = kind === 'daily'? P.missions.dailyIds : P.missions.weeklyIds;
 var byId = {};
 pool.forEach(function (m) { byId[String(m.id)] = m; });
 var list = ids.map(function (id) { return byId[String(id)]; }).filter(Boolean);
 return list.length ? list : pool.slice(0, kind === 'daily'? 7 : 15);
}
function missionProgress(m, kind) {
 var ck = (m && m.counterKey) ? String(m.counterKey) : '';
 if (ck) {
  if (ck === 'level') return P.level;
  if (ck === 'timeBest') return Math.max(Number(P.stats.timeBest || 0), Number(P.missions.dailyCounters.timeBest || 0), Number(P.missions.weeklyCounters.timeBest || 0));
  if (ck === 'maxScore') return Math.max(Number(P.stats.maxScore || 0), Number(P.missions.dailyCounters.maxScore || 0), Number(P.missions.weeklyCounters.maxScore || 0), Number(P.missions.charCounters.maxScore || 0));
  var cAll = kind === 'daily' ? P.missions.dailyCounters : kind === 'weekly' ? P.missions.weeklyCounters : kind === 'monthly' ? P.missions.monthlyCounters : (kind === 'char' ? P.missions.charCounters : P.stats);
  var val = Number(cAll && cAll[ck] || 0);
  if (kind === 'char' && P.missions.charCounters && P.missions.charCounters[ck] != null) val = Number(P.missions.charCounters[ck] || 0);
  return val;
 }
 var key = metricKey(m);
 if (key === 'level') return P.level;
 var counters = kind === 'daily'? P.missions.dailyCounters
  : kind === 'weekly'? P.missions.weeklyCounters
  : kind === 'monthly'? P.missions.monthlyCounters : P.stats;
 return Number(counters[key] || 0);
}
function missionClaimed(m, kind) {
 var list = kind === 'daily'? P.missions.dailyClaimed
  : kind === 'weekly'? P.missions.weeklyClaimed
  : kind === 'monthly'? P.missions.monthlyClaimed
  : kind === 'char'? (P.missions.charClaimed || []) : P.missions.achClaimed;
 return arr(list).map(String).indexOf(String(m.id)) >= 0;
}
function missionDone(m, kind) { return missionProgress(m, kind) >= missionTarget(m); }
function claimMission(m, kind, silent) {
 if (!featureUnlocked('missions')) return false;
 if (missionClaimed(m, kind) || !missionDone(m, kind)) return false;
 var list = kind === 'daily'? P.missions.dailyClaimed
  : kind === 'weekly'? P.missions.weeklyClaimed
  : kind === 'monthly'? P.missions.monthlyClaimed
  : kind === 'char'? (P.missions.charClaimed = P.missions.charClaimed || []) : P.missions.achClaimed;
 list.push(m.id);
 grant(missionReward(m), { silent: silent, noMul: true });
 if (kind === 'monthly' && m.bpXp) { try { if (window.BB_BUROPASU && typeof window.BB_BUROPASU.grantXp === 'function') window.BB_BUROPASU.grantXp(Number(m.bpXp) || 0, 'マンスリーミッション'); } catch (eMx) { /* noop */ } }
 syncHeaderHUD();
 audioCall('claim');
 vibrate(25);
 return true;
}
function claimableCount() {
 var n = 0;
 ['daily', 'weekly', 'monthly', 'char'].forEach(function (kind) {
  currentMissions(kind).forEach(function (m) {
   if (!missionClaimed(m, kind) && missionDone(m, kind)) n++;
  });
 });
 return n;
}
function claimableAchievementCount() {
 var n = 0;
 currentMissions('ach').forEach(function (m) {
  if (!missionClaimed(m, 'ach') && missionDone(m, 'ach')) n++;
 });
 return n;
}
function missionBadgeCount() {
 if (!featureUnlocked('missions')) return 0;
 var n = claimableCount() + claimableAchievementCount();
 try { if (typeof window.BB_BUROPASU !== 'undefined' && typeof window.BB_BUROPASU.seasonMissionBadgeCount === 'function') n += Math.max(0, Number(window.BB_BUROPASU.seasonMissionBadgeCount()) || 0); } catch (eBpB) { /* noop */ }
 return n;
}
/* v45: リザルト画面に出す「一番近いクエスト」候補（未受取のデイリー/ウィークリー/キャラクターから上位2件） */
function nearestQuests(limit) {
 var out = [];
 if (!P || !P.missions) return out;
 ['daily', 'weekly', 'char'].forEach(function (kind) {
  currentMissions(kind).forEach(function (m) {
   if (missionClaimed(m, kind)) return;
   var target = missionTarget(m), prog = Math.min(missionProgress(m, kind), target);
   var ratio = target > 0 ? prog / target : 0;
   var done = prog >= target;
   out.push({ m: m, kind: kind, target: target, prog: prog, remain: Math.max(0, target - prog), ratio: ratio, done: done });
  });
 });
 /* 達成済み（すぐ受け取れる）を最優先、そのあと進捗率の高い順 */
 out.sort(function (a, b) {
  if (a.done !== b.done) return a.done ? -1 : 1;
  return b.ratio - a.ratio;
 });
 return out.slice(0, limit || 2);
}
function nearestQuestCardsHTML() {
 var list = nearestQuests(2);
 if (!list.length) return '';
 var html = '<div class="nearq-wrap" id="nearestQuests"><div class="nearq-head">' + ico('flag', 16) + '<span>一番近いクエスト</span></div>';
 list.forEach(function (e) {
  var r = missionReward(e.m);
  var pct = Math.round(clamp(e.ratio, 0, 1) * 100);
  html += '<div class="nearq-card' + (e.done ? ' done' : '') + '" data-nearq-kind="' + e.kind + '" data-nearq-id="' + esc(e.m.id) + '">' +
   '<div class="nearq-top"><b class="nearq-name">' + esc(e.m.name || e.m.desc) + '</b>' +
   (e.done ? '<span class="nearq-now">達成！</span>' : '<span class="nearq-left">あと' + fmt(e.remain) + '！</span>') + '</div>' +
   '<div class="nearq-bar"><i style="width:' + pct + '%"></i></div>' +
   '<div class="nearq-bot"><span class="nearq-prog">' + fmt(e.prog) + ' / ' + fmt(e.target) + '</span>' +
   '<span class="nearq-reward">' + (r.coin ? coinIco(14) + '<b>' + fmt(r.coin) + '</b>' : '') + (r.gem ? gemIco(14) + '<b>' + fmt(r.gem) + '</b>' : '') + (r.exp ? ico('chart', 13) + '<b>' + fmt(r.exp) + '</b>' : '') + '</span>' +
   (e.done ? '<button class="nearq-claim" data-act="nearq-claim" data-arg="' + e.kind + ':' + esc(e.m.id) + '">受け取る</button>' : '') +
   '</div></div>';
 });
 html += '</div>';
 return html;
}
function claimAllMissions(kinds) {
 try { setTimeout(syncHeaderHUD, 0); } catch (eSh) { /* noop */ }
 var total = { coin: 0, gem: 0, exp: 0 }, count = 0;
 if (!featureUnlocked('missions')) return 0;
 var bpXpTotal = 0;
 (kinds || ['daily', 'weekly', 'monthly', 'char', 'ach']).forEach(function (kind) {
  currentMissions(kind).forEach(function (m) {
   if (!missionClaimed(m, kind) && missionDone(m, kind)) {
    var r = missionReward(m);
    total.coin += r.coin; total.gem += r.gem; total.exp += r.exp;
    var list = kind === 'daily'? P.missions.dailyClaimed
     : kind === 'weekly'? P.missions.weeklyClaimed
     : kind === 'monthly'? P.missions.monthlyClaimed : P.missions.achClaimed;
    list.push(m.id);
    if (kind === 'monthly') bpXpTotal += Number(m.bpXp) || 0;
    count++;
   }
  });
 });
 if (count >0) {
  grant(total, { noMul: true, silent: true });
  if (bpXpTotal > 0) { try { if (window.BB_BUROPASU && typeof window.BB_BUROPASU.grantXp === 'function') window.BB_BUROPASU.grantXp(bpXpTotal, 'マンスリーミッション'); } catch (eMx2) { /* noop */ } }
  toast(count + '件まとめて受け取った！コイン'+ fmt(total.coin) + '＋エメラルド'+ fmt(total.gem));
  confetti(45);
  audioCall('claimAll');
  claimBurst(document.querySelector('.claim-all-btn, .btn.green'));
  save();
 }
 return count;
}

/* 受取ボタンの上でキラッと弾ける（絵文字なし・CSSの光だけ） */
function claimBurst(el) {
 if (!el || effectScale() === 0) return;
 try {
  var r = el.getBoundingClientRect();
  var b = document.createElement('div');
  b.className = 'claim-burst';
  b.style.left = (r.left + r.width / 2) + 'px';
  b.style.top = (r.top + r.height / 2) + 'px';
  b.innerHTML = '<i></i><i></i><i></i><i></i><i></i><i></i>';
  document.body.appendChild(b);
  setTimeout(function () { if (b.remove) b.remove(); }, 720);
 } catch (e) { /* noop */ }
}
/* ミッション受け取り時の気持ちいい演出（光の輪＋浮かぶ報酬表示＋紙吹雪） */
function missionClaimFx(el, m, kind) {
 if (!el || effectScale() === 0) return;
 try {
  var r = el.getBoundingClientRect();
  var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  var fx = document.createElement('div');
  fx.className = 'mission-claim-fx';
  fx.style.left = cx + 'px';
  fx.style.top = cy + 'px';
  var rw = missionReward(m);
  var txt = [rw.coin ? 'コイン +' + fmt(rw.coin) : '', rw.gem ? 'エメラルド +' + fmt(rw.gem) : '', rw.exp ? '経験値 +' + fmt(rw.exp) : ''].filter(Boolean).join('　');
  fx.innerHTML = '<span class="mcf-ring"></span><span class="mcf-ring r2"></span><span class="mcf-pop">' + ico('sparkle', 18) + esc(txt || '受け取った！') + '</span>';
  document.body.appendChild(fx);
  claimBurst(el);
  confetti(28);
  vibrate([18, 30, 40]);
  setTimeout(function () { if (fx.parentNode) fx.parentNode.removeChild(fx); }, 1050);
 } catch (e) { /* noop */ }
}
var ITEM_DISPLAY = {
 item_hammer: ['hammer', 'ハンマー'], item_bomb: ['bomb', 'ボム'],
 item_laser: ['bolt', 'ラインブラスター'], item_shuffle: ['shuffle', 'シャッフル'],
 item_rotate: ['rotate', '回転'], item_laser_v: ['bolt', 'たてレーザー'],
 item_score_drink: ['star', 'スコア2倍'], item_golden_shield: ['shield', 'ガード'],
 item_clear_all: ['bomb', 'オールブレイカー'], item_revive_feather: ['feather', '復活の羽'],
 item_time_bonus: ['hourglass', 'タイムブースター'], item_junk_cleaner: ['broom', 'おじゃまクリーナー'],
 item_combo_potion: ['flame', 'コンボポーション'], item_mega_bomb: ['bomb', 'メガボム']
};
function itemIconName(item) {
 if (!item) return 'gift';
 if (ITEM_DISPLAY[item.id]) return ITEM_DISPLAY[item.id][0];
 if (item.icon && ICO_NAMES.indexOf(item.icon) >= 0) return item.icon;
 var s = (String(item.id) + ' '+ String(item.name)).toLowerCase();
 if (/hammer|ハンマー/.test(s)) return 'hammer';
 if (/bomb|ボム|爆弾/.test(s)) return 'bomb';
 if (/shuffle|シャッフル/.test(s)) return 'shuffle';
 if (/rotate|回転/.test(s)) return 'rotate';
 if (/feather|revive|羽|復活/.test(s)) return 'feather';
 if (/laser|ライン/.test(s)) return 'bolt';
 if (/score|スコア/.test(s)) return 'star';
 if (/guard|shield|ガード|盾/.test(s)) return 'shield';
 if (/paint|色/.test(s)) return 'palette';
 return 'gift';
}
function itemIcon(item, size) { return ico(itemIconName(item), size || 30); }
function itemDisplayName(item) {
 return (item && ITEM_DISPLAY[item.id]) ? ITEM_DISPLAY[item.id][1] : (item ? item.name : '');
}
/* ================= エフェクト（紙吹雪・粒子など） ================= */
function effectScale() {
 var s = P.settings.effects;
 return s === 'off'? 0 : s === 'low'? 0.45 : s === 'high'? 1.6 : 1;
}
/* 見た目の設定（光の強さ・ゴーストの濃さ・揺れ・カットイン）をCSS変数と class に反映する。
   設定画面から変更してもすぐ効くように、切り替えの度に呼ぶ。 */
function applyVisualSettings() {
 var st = (P && P.settings) ? P.settings : {};
 var root = document.documentElement;
 if (!root || !root.style) return;
 var flash = (st.flashLevel != null ? Number(st.flashLevel) : 70) / 100;
 var ghost = (st.ghostOpacity != null ? Number(st.ghostOpacity) : 55) / 100;
 root.style.setProperty('--flash-scale', String(clamp(flash, 0, 1)));
 root.style.setProperty('--ghost-opacity', String(clamp(ghost, 0.1, 1)));
 var cls = root.classList;
 if (!cls) return;
 if (st.screenShake === false) cls.add('no-shake'); else cls.remove('no-shake');
 if (st.comboCutin === false) cls.add('no-cutin'); else cls.remove('no-cutin');
}
function confetti(count, colors) {
 var scale = effectScale();
 if (scale === 0) return;
 var n = Math.round(count * scale);
 var root = $('#fxRoot');
 var palette = colors || ['#ff5252', '#ffb703', '#ffd83d', '#3ddc84', '#42a5f5', '#b388ff', '#ec407a'];
 for (var i = 0; i < n; i++) {
  var el = document.createElement('div');
  el.className = 'confetti';
  var size = 6 + Math.random() * 8;
  el.style.left = (Math.random() * 100) + 'vw';
  el.style.width = size + 'px';
  el.style.height = (size * (0.45 + Math.random() * 0.8)) + 'px';
  el.style.background = palette[i % palette.length];
  el.style.setProperty('--sway', ((Math.random() - 0.5) * 240) + 'px');
  el.style.setProperty('--rot', (360 + Math.random() * 720) + 'deg');
  el.style.animationDuration = (1.7 + Math.random() * 1.6) + 's';
  el.style.animationDelay = (Math.random() * 0.35) + 's';
  if (Math.random() < 0.3) el.style.borderRadius = '50%';
  root.appendChild(el);
  (function (node) { setTimeout(function () { node.remove(); }, 3800); })(el);
 }
}
function bigPop(text, rainbow) {
 var el = document.createElement('div');
 el.className = 'big-pop'+ (rainbow ? ' rainbow': '');
 el.textContent = text;
 document.body.appendChild(el);
 setTimeout(function () { el.remove(); }, 1600);
}
function turnCutin(text, variant) {
 var el = document.createElement('div');
 el.className = 'turn-cutin'+ (variant ? ' '+ variant : '');
 el.innerHTML = '<span class="tc-text">'+ esc(text) + '</span>';
 document.body.appendChild(el);
 var done = false;
 function close() {
  if (done) return;
  done = true;
  el.classList.add('out');
  document.removeEventListener('pointerdown', close, true);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
 }
 document.addEventListener('pointerdown', close, true);
 setTimeout(close, 1800);
}
function flashScreen() {
 var st = (P && P.settings) ? P.settings : {};
 var lv = (st.flashLevel != null ? Number(st.flashLevel) : 70) / 100;
 if (effectScale() === 0 || lv <= 0) return;
 var el = document.createElement('div');
 el.className = 'flash-overlay';
 el.style.opacity = String(clamp(lv * 0.85, 0, 0.9));
 $('#fxRoot').appendChild(el);
 setTimeout(function () { el.remove(); }, 360);
}

/* ================= 決着の大演出（WIN / LOSE → リザルトの2段階） ================= */
var verdictShowing = false;
function verdictLabelOf(kind) {
 if (kind === 'win') return { lbl: 'WIN!!', sub: '勝利！', cls: 'win' };
 if (kind === 'lose') return { lbl: 'LOSE...', sub: '敗北…', cls: 'lose' };
 if (kind === 'draw') return { lbl: 'DRAW', sub: '引き分け', cls: 'draw' };
 if (kind === 'clear') return { lbl: 'CLEAR!!', sub: 'クリア！', cls: 'win' };
 if (kind === 'fail') return { lbl: 'FAIL...', sub: '失敗…', cls: 'lose' };
 if (kind === 'finish') return { lbl: 'GAME OVER', sub: 'おつかれさま！', cls: 'lose' };
 return { lbl: String(kind || '').toUpperCase(), sub: '', cls: 'draw' };
}
/* フルスクリーンで WIN / LOSE をバーンと見せてから、タップか約2秒後に onDone（リザルト）を呼ぶ。 */
function showVerdict(kind, opts) {
 opts = opts || {};
 var info = verdictLabelOf(kind);
 var label = opts.label || info.lbl;
 var sub = opts.sub || info.sub;
 var cls = info.cls;
 function start() {
  verdictShowing = true;
  var el = document.createElement('div');
  el.className = 'verdict v-' + cls + (effectScale() >= 1.6 ? ' max' : '');
  var chars = '';
  String(label).split('').forEach(function (c, i) {
   chars += c === ' ' ? '<span class="vd-sp"></span>'
    : '<b style="animation-delay:' + (70 + i * 58) + 'ms">' + esc(c) + '</b>';
  });
  var parts = '';
  var pn = Math.round(26 * Math.max(0.6, effectScale()));
  for (var i = 0; i < pn; i++) {
   var a = (i / pn) * 360 + Math.random() * 10;
   var dist = 120 + Math.random() * 240;
   var hue = Math.round(Math.random() * 360);
   var delay = Math.round(180 + Math.random() * 420);
   var size = 5 + Math.round(Math.random() * 9);
   parts += '<i style="--a:' + a.toFixed(0) + 'deg;--d:' + dist.toFixed(0) + 'px;--h:' + hue +
    ';--dl:' + delay + 'ms;--sz:' + size + 'px;animation-delay:' + delay + 'ms"></i>';
  }
  el.innerHTML = '<div class="vd-bg"></div><div class="vd-rays"></div>' +
   '<div class="vd-shock s1"></div><div class="vd-shock s2"></div><div class="vd-shock s3"></div>' +
   '<div class="vd-parts">' + parts + '</div>' +
   '<div class="vd-band"></div>' +
   '<div class="vd-text">' + chars + '</div>' +
   (sub ? '<div class="vd-sub">' + esc(sub) + '</div>' : '') +
   (opts.detail ? '<div class="vd-detail">' + esc(opts.detail) + '</div>' : '') +
   '<div class="vd-tap">まもなくつぎへ…</div>';
  document.body.appendChild(el);
  if (kind === 'win' || kind === 'clear') { audioCall('verdictWin'); confetti(60); }
  else if (kind === 'lose' || kind === 'fail' || kind === 'finish') { audioCall('verdictLose'); }
  else audioCall('verdictDraw');
  vibrate(kind === 'win' || kind === 'clear' ? [40, 50, 120] : [120, 60, 160]);
  var done = false;
  function finish() {
   if (done) return;
   done = true;
   el.classList.add('out');
   setTimeout(function () {
    if (el.parentNode) el.parentNode.removeChild(el);
    verdictShowing = false;
    if (opts.onDone) opts.onDone();
   }, 260);
  }
  /* 強制演出: 一定時間（既定2.3秒）はタップでもスキップできない */
  setTimeout(finish, Math.max(1400, opts.hold || 2300));
 }
 start();
}

/* ================= 画面上のボタンを押したときのSE ================= */
function installUiSounds() {
 function pick(elm) {
  var hit = elm.closest ? elm.closest('button, [data-act], .switch, .nav-item, .play-btn, .play-sub-btn, .segment, .card-tap') : null;
  if (!hit) return null;
  if (hit.disabled) return null;
  if (hit.getAttribute && hit.getAttribute('data-silent') === '1') return null;
  var act = (hit.getAttribute && hit.getAttribute('data-act')) || '';
  var cls = hit.className || '';
  if (/modal-close|close|back|やめる/.test(act)) return 'uiBack';
  if (/^nav$|nav-/.test(act) || /nav-item/.test(cls)) return 'uiNav';
  if (act === 'toggle-setting' || act === 'toggle-se' || act === 'effects-setting' || act === 'season-preview') return 'uiToggle';
  if (/btn\s+big|play-btn|play-sub-btn|gacha-pull-btn|btn big/.test(cls)) return 'uiConfirm';
  return 'uiTap';
 }
 document.addEventListener('pointerdown', function (ev) {
  var t = ev.target;
  if (!t || t.nodeType !== 1) return;
  var kind = pick(t);
  if (kind) audioCall(kind);
 }, { passive: true, capture: true });
}

/* ================= 画面遷移・シェル ================= */
var screen = 'home';
var screenParams = {};
var cleanupFns = [];
function onCleanup(fn) { cleanupFns.push(fn); }
function runCleanup() {
 cleanupFns.forEach(function (fn) { try { fn(); } catch (e) { /* noop */ } });
 cleanupFns = [];
 stopDrag();
 if (typeof reviveTimer !== 'undefined' && reviveTimer) { clearInterval(reviveTimer); reviveTimer = null; }
 var rc = document.querySelector('.revive-count');
 if (rc && rc.remove) rc.remove();
 var qi = document.getElementById('quirkIntro');
 if (qi && qi.parentNode) qi.parentNode.removeChild(qi);
}
/* 画面を切り替えたとき、中身のカードを順番にポンポン出す */
function staggerIn(root) {
 if (!root || !root.children) return;
 var kids = root.children;
 var n = Math.min(kids.length, 14);
 for (var i = 0; i < n; i++) {
  var el = kids[i];
  if (!el || !el.style) continue;
  el.style.setProperty('--i', String(i));
  if (el.classList) el.classList.add('stagger-in');
 }
}
/* 画面 → BGM。すべて別の曲にしてある（同じ曲を2画面で使い回さない） */
var BGM_BY_SCREEN = {
 home: 'home', shop: 'collection', missions: 'mission',
 stages: 'stage', cpuSelect: 'versus', onlineMenu: 'versus',
 versus: 'versusMenu', gacha: 'gacha', daily: 'daily', tournament: 'tournament',
 buropasu: 'tournament', chara: 'collection', crane: 'collection',
 onlineWait: 'onlineWait', play: 'game'
};
function show(next, params) {
 runCleanup();
 try { flushSaveLocal(); } catch (eFl) { /* noop */ }
 closeDrawer();
 params = params || {};
 var prevScreen = screen;
 var versusAnchors = { cpuSelect: 'versus-cpu', onlineMenu: 'versus-cpu' };
 if (versusAnchors[next]) { params.anchor = versusAnchors[next]; next = 'versus'; }
 screen = next;
 screenParams = params;
 if (bgmPauseHold) {
  /* ポーズ画面から別画面・別ゲームへ移るときは、その画面のBGMを必ず鳴らし直す */
  bgmPauseHold = false;
  currentBgmScene = null;
 }
 if (BGM_BY_SCREEN[next]) setBgmScene(BGM_BY_SCREEN[next]);
 var lockKey0 = screenFeatureKey(next, params);
 if (lockKey0 && !featureUnlocked(lockKey0)) {
  var appLock = $('#app');
  appLock.innerHTML = topbar('') + lockCardHTML(lockKey0);
  appLock.classList.remove('screen-in', 'screen-in-pop');
  void appLock.offsetWidth;
  appLock.classList.add('screen-in');
  v33ApplyMobileShell(appLock, 0);
  v33ForceTop = false;
  syncMobileTabbar();
  return;
 }
 var app = $('#app');
 var renderers = {
  home: renderHome, shop: renderShop, gacha: renderGacha, missions: renderMissions,
  buropasu: renderBuropasu, chara: renderCharaScreen, crane: renderCraneScreen,
  stages: renderStages, cpuSelect: renderCpuSelect, onlineMenu: renderOnlineMenu, versus: renderVersusMenu,
  play: renderPlayScreen, onlineWait: renderOnlineWait,
  daily: renderDaily, tournament: renderTournament
 };
 var prevInnerScroll = 0;
 if (next === prevScreen) {
  var bl = document.querySelector('#app .banner-list');
  if (bl) prevInnerScroll = bl.scrollTop;
 }
 /* v33: スマホ固定シェルの真ん中スクロール位置（同じ画面の描き直しで保つ） */
 var v33PrevScroll = 0;
 var v33OldScroll = document.getElementById('mScroll');
 if (v33OldScroll) v33PrevScroll = v33OldScroll.scrollTop || 0;
 app.innerHTML = (renderers[next] || renderHome)();
 /* 同じ画面の描き直し（ミッション受取・ガチャのバナー切替・ショップ購入など）では
    画面遷移アニメーションを再発火させず、スクロール位置も保つ。
    白っぽいチカつきを出さないための大切な条件。 */
 if (next !== prevScreen) {
  /* 画面の切り替えは毎回アニメーション（同じ画面の描き直しでは出さない）。
     play は盤面がズームで入り、ほかの画面は中身のカードが順番にポップする。 */
  app.classList.remove('screen-in', 'screen-in-pop');
  void app.offsetWidth;
  app.classList.add(next === 'play' ? 'screen-in-pop' : 'screen-in');
  if (next !== 'play' && next !== 'crane') staggerIn(app);
  audioCall('uiSwoosh');
  window.scrollTo(0, 0);
 } else {
  app.classList.remove('screen-in');
  if (prevInnerScroll) {
   var bl2 = document.querySelector('#app .banner-list');
   if (bl2) bl2.scrollTop = prevInnerScroll;
  }
 }
 /* v33: スマホ非プレイ画面は「ヘッダー固定＋ボトムタブ固定＋真ん中だけスクロール」のシェルへ。
    画面を切り替えたとき・ボトムタブで切り替えたときは真ん中のスクロール位置を先頭（0）に戻す。 */
 v33ApplyMobileShell(app, (next === prevScreen && !v33ForceTop) ? v33PrevScroll : 0);
 v33ForceTop = false;
 if (screenParams.anchor) {
  setTimeout(function () {
   var target = document.getElementById(screenParams.anchor);
   if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, 60);
 }
 syncSkinEngine();
 if (next === 'home') afterRenderHome();
 if (next === 'play') afterRenderPlay();
 if (next === 'crane') afterRenderCrane();
 syncMobileTabbar();
 if (next === 'buropasu') afterRenderBuropasu();
}

/* v42: ブロパスは通常画面として #app 内に描画する（ヘッダー・ナビは本体のものを表示） */
function renderBuropasu() {
 var inner = '';
 try { inner = (window.BB_BUROPASU && typeof window.BB_BUROPASU.viewHTML === 'function') ? window.BB_BUROPASU.viewHTML() : ''; } catch (eBp) { inner = ''; }
 return topbar(ico('crown', 26) + 'ブロパス') + '<div id="bpScreen" class="bp-screen-inner" role="main" aria-label="ブロパス（ブラストパズル）">' + inner + '</div>';
}
function afterRenderBuropasu() {
 try { if (window.BB_BUROPASU && typeof window.BB_BUROPASU.onShow === 'function') window.BB_BUROPASU.onShow(); } catch (eBpShow) { /* noop */ }
}

/* 画面上部の横並びナビゲーション（旧ドロワーのメニューを整理して1列に） */
var NAV_ITEMS = [
 { key: 'home', icon: 'home', label: 'ホーム', arg: 'home' },
 { key: 'versus', icon: 'swords', label: '対戦', arg: 'versus' },
 { key: 'stages', icon: 'map', label: 'ステージ', arg: 'stages' },
 { key: 'gacha', icon: 'dice', label: 'ガチャ', arg: 'gacha', badge: 'gacha' },
 { key: 'missions', icon: 'flag', label: 'ミッション', arg: 'missions', badge: 'missions' },
 { key: 'shop', icon: 'cart', label: 'コレクション', arg: 'shop' }
];
function navActiveKey() {
 if (screen === 'home') return 'home';
 if (screen === 'versus' || screen === 'onlineWait' || screen === 'play') return 'versus';
 if (screen === 'shop' || screen === 'chara') return 'shop';
 return screen;
}
function navBadgeCount(key) {
 try {
  if (key === 'missions') return missionBadgeCount();
  if (key === 'gacha') return gachaFreeAvailable() ? 1 : 0;
 } catch (e) { /* データ読み込み前はバッジなし */ }
 return 0;
}
/* ================= v30: スマホ専用UI（ボトムタブ・専用トップバー） =================
   PC横画面（(orientation:portrait), (max-width:759px) に一致しない画面）では
   isMobileUI() が false になり、これまでのPC版の画面・部品がそのまま使われる。 */
function isMobileUI() {
 try {
  if (window.matchMedia) return !!window.matchMedia('(orientation:portrait), (max-width:759px)').matches;
 } catch (e) { /* fallback */ }
 try { return (Number(window.innerWidth) || 0) <= 759; } catch (e2) { return false; }
}
/* v52: スマホ下タブは4つ（あそぶ／コレクション／ガチャ／ブロパス）。
   コレクションにショップ（クレーン・アイテム・両替）を統合し、ガチャを下タブへ追加。
   ブロパスは buropasu.js が4つめのタブとして自動で差し込む。 */
var MOBILE_TABS = [
 { key: 'home', icon: 'play', label: 'あそぶ', arg: 'home' },
 { key: 'shop', icon: 'brick', label: 'コレクション', arg: 'shop' },
 { key: 'gacha', icon: 'dice', label: 'ガチャ', arg: 'gacha' }
];
function mobileActiveTab() {
 if (screen === 'home') return 'home';
 if (screen === 'gacha') return 'gacha';
 if (screen === 'shop' || screen === 'chara') return 'shop';
 if (screen === 'crane') return 'shop';
 if (screen === 'buropasu') return 'buropasu';
 return 'home';
}
function mobileTabBadge(key) {
 try {
  if (key === 'gacha') return gachaFreeAvailable() ? 1 : 0;
 } catch (e) { /* データ読み込み前はバッジなし */ }
 return 0;
}
function mobileTabbarHTML() {
 var active = mobileActiveTab();
 return MOBILE_TABS.map(function (t) {
  var b = mobileTabBadge(t.key);
  return '<button type="button" class="mtab-item' + (active === t.key ? ' active' : '') + '" data-act="mtab" data-arg="' + t.key + '"' +
   (active === t.key ? ' aria-current="page"' : '') + '>' +
   '<span class="mtab-ico">' + ico(t.icon, 25) + '</span><span class="mtab-label">' + t.label + '</span>' +
   (b ? '<span class="mtab-badge">' + b + '</span>' : '') + '</button>';
 }).join('');
}
function syncMobileTabbar() {
 try {
  var el = document.getElementById('mobileTabbar');
  if (!el) {
   el = document.createElement('nav');
   el.id = 'mobileTabbar';
   el.className = 'mtab-bar';
   el.setAttribute('aria-label', 'メインメニュー');
   document.body.appendChild(el);
  }
  el.innerHTML = mobileTabbarHTML();
  document.body.classList.toggle('in-play', screen === 'play');
  document.body.classList.toggle('in-crane', screen === 'crane');
  v33SyncTabbarHeight();
 } catch (e) { /* noop */ }
}

/* ================= v33: スマホ固定シェル（ヘッダー完全固定・ボトムタブ完全固定・真ん中だけスクロール） =================
   ・スマホ非プレイ画面では #app を 100dvh 固定の flex シェル（#app.m-shell）にし、
     トップバー（.m-topbar）の後ろの中身をすべて #mScroll（.m-scroll）へ移す。
   → ヘッダーはシェルの上端（flex:0 0 auto）に置かれ、ボトムタブは position:fixed のまま画面下端。
     スクロールするのは #mScroll だけなので、スクロールしてもバウンスしてもバーは1pxも動かない。
   ・html/body には v33-shell クラスを付けて文書スクロールを止める（プレイ画面・PCでは外す）。
   ・プレイ画面（screen === 'play'）とPC横画面（isMobileUI() === false）では何もしない（v32までと同じ）。 */
function v33ApplyMobileShell(app, keepTop) {
 try {
  var isShell = isMobileUI() && screen !== 'play';
  var de = document.documentElement;
  if (!app) return;
  app.classList.remove('m-shell');
  if (!isShell) {
   de.classList.remove('v33-shell');
   document.body.classList.remove('v33-shell');
   return;
  }
  var top = null;
  var kids = app.children;
  for (var i = 0; i < kids.length; i++) {
   if (kids[i].classList && kids[i].classList.contains('m-topbar')) { top = kids[i]; break; }
  }
  if (!top) {
   de.classList.remove('v33-shell');
   document.body.classList.remove('v33-shell');
   return;
  }
  var sc = document.createElement('div');
  sc.className = 'm-scroll';
  sc.id = 'mScroll';
  var n = top.nextSibling;
  while (n) { var nx = n.nextSibling; sc.appendChild(n); n = nx; }
  app.appendChild(sc);
  app.classList.add('m-shell');
  de.classList.add('v33-shell');
  document.body.classList.add('v33-shell');
  if (keepTop > 0) sc.scrollTop = keepTop;
  v33SyncTabbarHeight();
 } catch (e) { /* noop */ }
}
/* ボトムタブバーの実測高さを --mtab-h に反映（.m-scroll の下パディングに使う） */
function v33SyncTabbarHeight() {
 try {
  var el = document.getElementById('mobileTabbar');
  if (!el) return;
  var h = el.getBoundingClientRect().height;
  if (h > 10) document.documentElement.style.setProperty('--mtab-h', Math.ceil(h) + 'px');
 } catch (e) { /* noop */ }
}
/* 真ん中スクロール領域（無ければ文書）を先頭へ戻す */
var v33ForceTop = false;
function v33ScrollTopSmooth() {
 var sc = document.getElementById('mScroll');
 if (sc) {
  try { sc.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e1) { sc.scrollTop = 0; }
  return;
 }
 try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (eT) { window.scrollTo(0, 0); }
}
function mobilePlayerChipHTML() {
 var need = expForLevel(P.level);
 var pct = clamp(P.exp / need * 100, 0, 100);
 return '<div class="m-player" data-tour="player">' +
  '<div class="m-pl">' +
   '<button type="button" class="m-pl-name m-pl-name-btn" data-act="open-rename" aria-label="プレイヤー名を変更" title="タップして名前を変更"><span class="m-pl-name-txt">' + esc(P.name) + '</span><span class="m-name-edit" aria-hidden="true">' + ico('tag', 12) + '</span></button>' +
   '<div class="m-pl-row"><span class="lv-badge">Lv.' + P.level + '</span>' +
    '<div class="progress"><i style="width:' + pct + '%"></i></div></div>' +
  '</div></div>';
}
/* v47: ヘッダーの「引換コード」ボタン（PC上部ナビ右側・スマホ上部ヘッダー共通の入口） */
function headerRedeemBtnHTML(kind) {
 if (kind === 'pc') {
  return '<button type="button" class="nav-redeem-btn" data-act="open-redeem" aria-label="引換コードを入力">' +
   ico('ticket', 18) + '<span class="nr-label">引換コード</span></button>';
 }
 return '<button type="button" class="m-cur-chip redeem" data-act="open-redeem" aria-label="引換コードを入力">' +
  ico('ticket', 16) + '<span class="m-redeem-lbl">引換</span></button>';
}
function mobileCurrencyHTML() {
 return headerRedeemBtnHTML('m') +
  '<button type="button" class="m-cur-chip coin" data-act="mtab" data-arg="shop" aria-label="コレクション・ショップへ">' + coinIco(17) + '<span class="amt-coin">' + fmt(P.coins) + '</span></button>' +
  '<button type="button" class="m-cur-chip gem" data-act="mtab" data-arg="shop" aria-label="コレクション・ショップへ">' + gemIco(17) + '<span class="amt-gem">' + fmt(P.gems) + '</span></button>';
}
/* v47: ホーム画面の最下部に小さく置く「セーブデータ削除」（グレー下線の控えめなテキストリンク） */
function homeSaveDeleteHTML() {
 return '<div class="home-danger-row"><button type="button" class="home-save-del" data-act="open-delete-save">セーブデータ削除</button></div>';
}
function mobileTopBarHTML(titleHtml, opts) {
 opts = opts || {};
 var cur = opts.currencies === false ? '' : '<div class="m-cur">' + mobileCurrencyHTML() + '</div>';
 if (screen === 'home' && !titleHtml) {
  return '<header class="m-topbar home" data-tour="mobile-header">' + mobilePlayerChipHTML() + cur + '</header>';
 }
 var primary = (screen === 'home' || screen === 'shop');
 var back = '';
 if (!primary && opts.back !== false) {
  back = '<button type="button" class="m-back" data-act="' + (opts.backAct || 'nav') + '" data-arg="' + esc(opts.backArg != null ? opts.backArg : 'home') + '" aria-label="もどる">' + ico('back', 22) + '</button>';
 }
 var title = titleHtml || 'ブラストパズル';
 /* v32: 長い画面タイトル（デイリーチャレンジ等）は少し詰めて省略されないようにする */
 var longTitle = String(title).replace(/<[^>]*>/g, '').length >= 7 ? ' long' : '';
 return '<header class="m-topbar' + (back ? ' has-back' : '') + longTitle + '" data-tour="mobile-header">' + back +
  '<div class="m-topbar-title">' + title + '</div>' + cur + '</header>';
}
function topNavHTML(opts) {
 opts = opts || {};
 var active = navActiveKey();
 var items = NAV_ITEMS.map(function (it) {
  var n = navBadgeCount(it.key);
  var lockLv = navLockLevel(it.key);
  var locked = lockLv > 0;
  return '<button class="nav-item'+ (active === it.key ? ' active': '') + (locked ? ' locked' : '') + '" data-act="'+ (locked ? 'locked-feature' : 'nav') + '" data-arg="'+ (locked ? it.key : it.arg) + '"'+
   (active === it.key ? ' aria-current="page"': '') + '>'+
   ico(locked ? 'lock' : it.icon, 18) + '<span class="nav-label">'+ it.label +
   (locked ? '<small class="nav-lock-lv">Lv.'+ lockLv + '</small>' : '') + '</span>'+
   (n ? '<span class="badge">'+ n + '</span>': '') + '</button>';
 }).join('');
 var cbBar = '';
 try {
  if (isChromebookDevice()) {
   cbBar = '<button type="button" class="cb-notice" data-act="pwa-guide">'+ ico('globe', 18) +
    '<span>スマホでも遊べる！PWA版の案内を見る</span>'+ ico('play', 14) + '</button>';
  }
 } catch (eCb) { cbBar = ''; }
 var mobileHead = '<header class="mobile-header" data-tour="mobile-header">'+
  '<button type="button" class="mh-menu" data-act="drawer" aria-label="メニューを開く">'+ ico('menu', 26) + '</button>'+
  '<div class="mh-logo"><span class="mh-logo-ico">'+ ico('cube_classic', 26) + '</span><span class="mh-logo-txt">ブラストパズル</span></div>'+
  (opts.currencies === false ? '<span class="mh-spacer"></span>' : '<div class="mh-cur">'+ currencyChips() + '</div>') +
  '</header>';
 return cbBar + mobileHead + '<div class="topnav" data-tour="nav">'+
  '<div class="nav-items">'+ items + '</div>' +
  (opts.currencies === false ? '': '<div class="nav-cur">'+ headerRedeemBtnHTML('pc') + currencyChips() +'</div>') +
  '</div>';
}
function topbar(title, opts) {
 opts = opts || {};
 if (isMobileUI()) return mobileTopBarHTML(title, opts);
 return topNavHTML(opts) +
  (title ? '<div class="page-title">'+ title + '</div>' : '');
}
function currencyChips() {
 return '<div class="currency-row" data-tour="currency">'+
  '<button class="chip currency-chip" type="button">'+ coinIco(22) + '<span class="amt-coin">'+ fmt(P.coins) + '</span></button>'+
  '<button class="chip currency-chip" type="button">'+ gemIco(22) + '<span class="amt-gem">'+ fmt(P.gems) + '</span></button>'+
  '</div>';
}
/* ---- 部分描画ヘルパー ----
   購入・受取・両替などで画面全体を innerHTML 差し替えせず、
   通貨表示と該当カードだけを更新する。 */
/* v45: ヘッダー内の通貨・通知バッジ・HUDコインだけをDOM直接更新する共通ヘルパー（画面全体の再描画なし） */
function syncHeaderHUD() {
 if (!P) return;
 try {
  $$('.amt-coin').forEach(function (el) { if (el.textContent !== fmt(P.coins)) el.textContent = fmt(P.coins); });
  $$('.amt-gem').forEach(function (el) { if (el.textContent !== fmt(P.gems)) el.textContent = fmt(P.gems); });
  var hc = document.querySelector('.hud-coin');
  if (hc) {
   var icoEl = hc.querySelector('svg');
   var txt = fmt(P.coins);
   if (icoEl) { if (hc._lastCoin !== txt) { hc.innerHTML = ''; hc.appendChild(icoEl); hc.appendChild(document.createTextNode(txt)); hc._lastCoin = txt; } }
   else if (hc.textContent !== txt) hc.textContent = txt;
  }
  /* 通知バッジ（ミッション・ガチャ・デイリーなど） */
  try { updateNavBadges(); } catch (eN) { /* noop */ }
  try { if (typeof window !== 'undefined' && typeof window.BB_SYNC_BADGES === 'function') window.BB_SYNC_BADGES(); } catch (eB) { /* noop */ }
 } catch (e) { /* noop */ }
}
function updateCurrencyUI() {
 if (!P) return;
 $$('.amt-coin').forEach(function (el) { el.textContent = fmt(P.coins); });
 $$('.amt-gem').forEach(function (el) { el.textContent = fmt(P.gems); });
 syncHeaderHUD();
}
function updateNavBadges() {
 var n = 0;
 try { n = missionBadgeCount(); } catch (e) { n = 0; }
 $$('.nav-item[data-arg="missions"]').forEach(function (btn) {
  var badge = btn.querySelector('.badge');
  if (n > 0) {
   if (!badge) {
    badge = document.createElement('span');
    badge.className = 'badge';
    btn.appendChild(badge);
   }
   badge.textContent = n;
  } else if (badge) badge.remove();
 });
}
function updateCollectionCounts(catKey) {
 if (catKey !== 'skin') return;
 var items = catItems(catKey);
 var owned = items.filter(function (it) { return isOwned(catKey, it.id); }).length;
 $$('.coll-owned-count').forEach(function (el) { el.textContent = '所持 ' + owned + '/ ' + items.length; });
}
function refreshCollectionCard(catKey, id) {
 var item = itemById(catKey, id);
 var card = document.querySelector('[data-item-card="' + catKey + ':' + id + '"]');
 if (card && item) card.outerHTML = collectionCardHTML(catKey, item);
 updateCollectionCounts(catKey);
 updateCurrencyUI();
}
function refreshShopItemCard(id) {
 var item = consumableById(id);
 var card = document.querySelector('[data-shop-item="' + id + '"]');
 if (card && item) card.outerHTML = itemShopCardHTML(item);
 updateCurrencyUI();
 updateExchangeButtons();
}
function updateExchangeButtons() {
 var exchanges = renderShopBuy._exchanges || [];
 $$('.exchange-btn').forEach(function (btn) {
  var ex = exchanges[Number(btn.dataset.arg)];
  if (ex) btn.disabled = !canAfford({ coin: ex.from.coin || 0, gem: ex.from.gem || 0 });
 });
}
function markMissionClaimedUI(btn) {
 if (!btn) return;
 btn.disabled = true;
 btn.textContent = '受取済';
 btn.classList.remove('ready', 'green');
 btn.classList.add('claim-btn');
 var item = (btn.closest) ? btn.closest('.mission-item,.mission-mini-item') : null;
 if (item) item.classList.add('claimed');
}
function updateClaimAllUI() {
 var n = 0, homeN = 0;
 try { n = claimableCount() + claimableAchievementCount(); homeN = claimableCount(); } catch (e) { /* noop */ }
 var band = $('.claim-all-band');
 if (band) {
  if (!n) band.remove();
  else {
   var b = band.querySelector('.claim-all-btn b');
   if (b) b.textContent = n + '件';
  }
 }
 var mhB = document.querySelector('.mh-claim-btn b');
 if (mhB) mhB.textContent = n + '件';
 $$('[data-act="claim-all-home"]').forEach(function (btn) {
  if (!homeN) btn.remove();
  else btn.textContent = '一括受け取り！（' + homeN + '件）';
 });
 updateNavBadges();
 updateCurrencyUI();
}
/* ホームと統計/ランキングで同じ見た目の「ステータスカード」。
   中身は 最高スコア・最高コンボ・オンラインランク（レート）・対戦勝率・オンライン連勝。 */
function statusCardHTML(opts) {
 opts = opts || {};
 var s = P.stats || {};
 var plateStyle = ''; var plateTxt = { color: '#fff', shadow: '0 2px 5px rgba(0,10,40,.6)' }; var plateCls = '';
 var need = expForLevel(P.level);
 var vsWins = Number(s.wins || 0);
 var vsTotal = vsWins + Number(s.losses || 0);
 var winRate = vsTotal ? Math.round(vsWins / vsTotal * 100) : 0;
 var streak = Number(s.onlineWinStreak || 0);
 function stat(iconName, value, label, cls) {
  return '<span class="sc-stat' + (cls ? ' ' + cls : '') + '"><i>' + ico(iconName, 17) + '</i>' +
   '<b>' + value + '</b><small>' + label + '</small></span>';
 }
 return '<div class="status-card' + (opts.big ? ' big' : '') + (opts.cls ? ' ' + opts.cls : '') + '" data-tour="player">' +
  '<div class="sc-main">' +
   '<div class="sc-head">' +
    '<button type="button" class="sc-name sc-name-btn'+ plateCls +'" data-act="open-rename" aria-label="プレイヤー名を変更" title="タップして名前を変更" style="' + esc(plateStyle + ';color:' + plateTxt.color + ';text-shadow:' + plateTxt.shadow) + '"><span class="sc-name-txt">' + esc(P.name) + '</span><span class="sc-name-edit" aria-hidden="true">' + ico('tag', 13) + '</span></button>' +
    '<span class="lv-badge">Lv.' + P.level + '</span>' +
   '</div>' +
   '<div class="sc-exp"><div class="progress"><i style="width:' + clamp(P.exp / need * 100, 0, 100) + '%"></i></div>' +
    '<span>' + fmt(P.exp) + '/' + fmt(need) + '</span></div>' +
   '<div class="sc-stats">' +
    stat('crown', fmt(P.bestScore), '最高スコア') +
    stat('flame', fmt(Math.max(P.bestCombo || 0, s.bestCombo || 0)), '最高コンボ') +
    stat('trophy', winRate + '%', '対戦勝率') +
    stat('swords', streak + '連勝', 'オンライン', (streak > 0 ? 'hot ' : '') + 'tier-' + streakFlameTier(streak)) +
    /* ランクは最長「レジェンド」＋4桁レートでも収まるよう、最後の広いマス（2列ぶん）に置く */
    stat('medal', '<span class="sc-rank-txt">' + esc(rankOf(P.rating)) + ' ' + fmt(P.rating) + '</span>', 'ランク', 'rank') +
   '</div>' +
  '</div></div>';
}
/* VS演出の相手カード。自分のカード（statusCardHTML）とまったく同じ形に
   相手のデータを入れて作る（CPUもオンライン相手もこの1種類）。 */
/* ドロワー */
function openDrawer() {
 var badge = missionBadgeCount();
 var gachaBadge = gachaFreeAvailable() ? 1 : 0;
 var items = [
  ['home', 'home', 'ホーム', 'ソロ・タイムアタック…', 'c-home', 0],
  ['versus', 'swords', '対戦', 'CPU対戦・オンライン対戦', 'c-versus', 0],
  ['gacha', 'dice', 'ガチャ', '全11種類！限定・無料・UR…', 'c-gacha', gachaBadge],
  ['shop', 'cart', 'コレクション', 'アイテム・着せ替え全部', 'c-shop', 0],
  ['missions', 'flag', 'ミッション・実績', '報酬を受け取ろう', 'c-mission', badge],
  ['stages', 'map', 'ステージ', 'クリア '+ Object.keys(P.stageProgress.cleared || {}).length + '/300', 'c-stage', 0]
 ];
 $('#drawerRoot').innerHTML =
  '<div class="drawer-backdrop" data-act="drawer-close"></div>'+
  '<nav class="drawer" aria-label="メニュー">'+
  '<div class="drawer-head"><div><div class="drawer-name">'+ esc(P.name) + '</div>'+
  '<div class="drawer-lv">Lv.'+ P.level + '</div>'+
  '<div class="currency-row">'+
  '<button class="chip currency-chip" data-act="currency-guide">'+ coinIco(21) + '<span class="amt-coin">'+ fmt(P.coins) + '</span><span class="plus">+</span></button>'+
  '<button class="chip currency-chip" data-act="currency-guide">'+ gemIco(21) + '<span class="amt-gem">'+ fmt(P.gems) + '</span><span class="plus">+</span></button>'+
  '</div></div>'+
  '<button class="drawer-close" data-act="drawer-close" aria-label="閉じる">'+ ico('close', 26) + '</button></div>'+
  '<div class="drawer-items">'+
  items.map(function (it) {
   var act = it[0] === 'versus'? 'nav-versus': 'nav';
   return '<button class="drawer-item '+ it[4] + '" data-act="'+ act + '" data-arg="'+ it[0] + '">'+
    '<span class="d-ico">'+ ico(it[1], 30) + '</span>'+
    '<span class="d-txt"><span class="d-title">'+ it[2] + '</span><span class="d-sub" style="display:block">'+ it[3] + '</span></span>'+
    (it[5] ? '<span class="badge">'+ it[5] + '</span>': '') + (screen === it[0] ? '<span class="here">いまここ</span>': '') +
    '</button>';
  }).join('') +
  '<button class="drawer-item c-redeem" data-act="open-redeem">'+
   '<span class="d-ico">'+ ico('gift', 30) + '</span>'+
   '<span class="d-txt"><span class="d-title">引換コード</span><span class="d-sub" style="display:block">コードを入力して報酬をもらう</span></span></button>'+
  '</div>'+
  '<div class="drawer-foot">ブラストパズル<br>セーブデータは自動で保存されるよ</div>'+
  '</nav>';
}
function closeDrawer() { $('#drawerRoot').innerHTML = ''; }

/* css フィールドが「3px solid #fff」のような border 値の場合は宣言に変換 */
function cssDecl(css) {
 if (!css) return '';
 return css.indexOf(':') >= 0 ? css : 'border:'+ css;
}
/* ================= 装備品プレビュー ================= */
function previewHTML(cat, item, big) {
 if (!item) return '<div class="'+ (big ? 'preview-big': 'preview') + '">？</div>';
 var cls = big ? 'preview-big': 'preview';
 var grad = RARITY_GRAD[rarityOf(item)];
 if (cat === 'skin') {
  var cols = skinPalette9(item);
  var fxd = skinFxOfItem(item);
  var cells = '';
  var shapeCells = [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]];
  shapeCells.forEach(function (c, i) {
   var svg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(i, 28, cols, item.id) : '';
   cells += '<span class="blk-svg" style="position:absolute;left:'+ (c[0] * 30) + 'px;top:'+ (c[1] * 30) + 'px;width:29px;height:29px">'+ svg + '</span>';
  });
  var strip = cols.slice(0, 9).map(function (c) { return '<i style="background:'+ esc(c) + '"></i>'; }).join('');
  var evoBadge = '';
  try {
   var cst = (P && P.chars && P.chars[item.id]) || null;
   var cHyper = !!(cst && cst.hyperOwn && cst.hyper >= 0);
   var cPow = Math.max(1, Math.min(11, Number(cst && cst.power) || 1));
   /* v52: バフィー所持の白っぽい虹色進化はパワーLv.11以上（ハイパーチャージ解放Lv）から */
   var cBuffy = buffyOwnedCount(item.id) > 0 && cPow >= CHAR_SLOT_LV.hyper;
   if (cHyper || cBuffy) {
    evoBadge = '<span class="skin-evo-badge' + (cHyper ? ' flame' : '') + (cBuffy ? ' irid' : '') + '" data-evo="' + (cHyper ? (cBuffy ? 'irid-flame' : 'flame') : 'irid') + '"><span class="seb-num">' + cPow + '</span></span>';
   }
  } catch (eEv) { evoBadge = ''; }
  return '<div class="'+ cls + ' skin-preview'+ skinEffectClass(item) +'" data-fx="'+ fxd.fam +'" style="background:'+ grad +';--skin-glow:'+ esc(fxd.glow) + '"><span class="skin-blocks" style="position:relative;width:90px;height:60px;display:block">'+ cells + '</span><span class="skin-strip">'+ strip + '</span>' + evoBadge + '</div>';
 }
 if (cat === 'item') {
  return '<div class="'+ cls + '" style="background:'+ grad + '">'+ itemIcon(item, big ? 60 : 44) + '</div>';
 }
 return '<div class="'+ cls + '" style="background:'+ grad + '">'+ ico(CAT_BY_KEY[cat] ? CAT_BY_KEY[cat].ico : 'gift', big ? 60 : 44) + '</div>';
}
/* 装備確認キュー: 新規入手品を1個ずつ「今すぐ使う？／あとで」 */
var equipQueue = [];
var equipQueueTotal = 0;
function queueEquipAsk(list, onDone) {
 /* v45: アイテム受取時の「今すぐ使う？」確認ポップアップは廃止。
    受け取ったアイテムは所持数に加算されるだけ（装備はコレクションからいつでも変更可）。 */
 equipQueue = []; equipQueueTotal = 0;
 try { syncHeaderHUD(); } catch (eH) { /* noop */ }
 if (onDone) { try { onDone(); } catch (eD) { /* noop */ } }
}
function nextEquipAsk() {
 if (!equipQueue.length) {
  equipQueueTotal = 0;
  closeModal(true);
  var done = equipQueue._onDone; equipQueue._onDone = null;
  if (done) done();
  return;
 }
 var entry = equipQueue[0];
 var cat = CAT_BY_KEY[entry.cat];
 var cur = equippedItem(entry.cat);
 var idx = equipQueueTotal - equipQueue.length + 1;
 openModal(
  '<div class="equip-ask-head"><h2>今すぐ使う？ ('+ idx + '/'+ equipQueueTotal + ')</h2>'+
  '<button class="modal-x" data-act="equip-ask-all-later" aria-label="閉じる">'+ ico('close', 20) + '</button></div>'+
  previewHTML(entry.cat, entry.item, true) +
  '<div class="center equip-ask-name"><span class="cat-chip">'+ esc(cat.label) + '</span> '+ esc(entry.item.name) + '　'+ rarityBadge(entry.item) + '</div>'+
  (entry.item.desc ? '<p class="center muted" style="margin-top:7px;line-height:1.6">'+ esc(entry.item.desc) + '</p>': '') +
  (entry.cat === 'skin'&& skinEffectText(entry.item) ? '<p class="center" style="margin-top:6px;font-weight:800;color:#ffe9a8">'+ esc(skinEffectText(entry.item)) + '</p>': '') +
  '<p class="center muted" style="margin-top:9px">いま使ってるのは「'+ esc(cur ? cur.name : 'なし') + '」</p>'+
  '<div class="actions">'+
   '<button class="btn ghost" data-act="equip-ask-later">あとで</button>'+
   '<button class="btn green" data-act="equip-ask-yes">今すぐ使う！</button>'+
  '</div>'+
  (equipQueue.length >1 ? '<div class="center" style="margin-top:10px"><button class="btn ghost small" data-act="equip-ask-all-later">残り'+ (equipQueue.length - 1) + '個は全部あとで</button></div>': ''),
  { sticky: true });
}
function equipItem(cat, id) {
 P.equipped[cat] = id;
 applyEquipped();
 save();
}

/* ================= ホーム ================= */
function nearCompleteMissions() {
 var list = [];
 ['daily', 'weekly'].forEach(function (kind) {
  currentMissions(kind).forEach(function (m) {
   if (missionClaimed(m, kind)) return;
   list.push({ m: m, kind: kind, ratio: missionProgress(m, kind) / missionTarget(m), done: missionDone(m, kind) });
  });
 });
 list.sort(function (a, b) { return (b.done - a.done) || (b.ratio - a.ratio); });
 return list.slice(0, 3);
}
function versusSectionHead(id, icon, title, chips, sub) {
 return '<div class="versus-sec-head" id="'+ id + '"><span class="vs-ico">'+ ico(icon, 25) + '</span>'+
  '<span class="vs-title">'+ title + '</span>'+ (chips || '') +
  (sub ? '<span class="vs-sub">'+ sub + '</span>' : '') + '</div>';
}
function cpuRowHTML(c) {
 var reward = c.reward || { coin: 0, gem: 0 };
 var speed = c.speedSec != null ? Number(c.speedSec).toFixed(2) : (cpuInterval(c) / 1000).toFixed(2);
 var ps = c.personaInfo || { name: 'バランス型', short: 'バランス', icon: 'sword', desc: '' };
 return '<div class="cpu-row' + ' persona-' + esc(c.persona || 'standard') + '"><div class="cpu-row-ico">'+ ico(c.icon || 'robot', 38) + '</div>'+
  '<div class="cpu-row-main"><div class="cpu-row-name">No.'+ c.no + ' '+ esc(c.name) +
  '<span class="tier-chip" style="background:'+ (TIER_COLOR[c.tier] || '#54657c') + '">'+ esc(c.tier) + '</span>' +
  '<span class="persona-chip p-' + esc(c.persona || 'standard') + '">' + ico(ps.icon || 'sword', 13) + esc(ps.name) + '</span></div>'+
  '<div class="cpu-quote">「'+ esc(c.quote || '勝負だ！') + '」<span class="cpu-persona-desc">個性：'+ esc(ps.desc || '') + '</span></div>'+
  '<div class="cpu-strength"><i style="width:'+ clamp(c.no, 3, 100) + '%"></i></div>'+
  '<div class="cpu-meta"><span>'+ ico('clock', 16) + speed + '秒/手</span>'+
  '<span>'+ coinIco(17) + 'コイン'+ fmt(reward.coin) + (reward.gem ? '＋'+ gemIco(17) + 'エメラルド'+ fmt(reward.gem) : '') + '</span></div></div>'+
  '<button class="cpu-fight-btn" data-act="cpu-play" data-arg="'+ esc(c.id) + '">対戦</button></div>';
}
function renderVersusMenu() {
 var chars = cpuChars();
 var cpuOk = featureUnlocked('cpu'), tourneyOk = featureUnlocked('tournament');
 var tiers = ['全部'].concat(arr(D.CPU_TIERS).length ? D.CPU_TIERS : ['かんたん', 'ふつう', 'つよい', '鬼', '不可能']);
 if (tiers.indexOf(cpuTierFilter) < 0) cpuTierFilter = '全部';
 var counts = { '全部': chars.length };
 chars.forEach(function (c) { counts[c.tier] = (counts[c.tier] || 0) + 1; });
 var html = topbar(ico('swords', 26) + '対戦');
 html += '<div class="versus-explain">ライン消去やコンボで相手におじゃまブロックを送り合うサバイバルバトル！'+
  '盤面にブロックを置けなくなったらその場で負け。先に相手の盤面をふさぐか、自分が長く生き残った方が勝ち！'+
  'CPU対戦はターンなしの同時進行だよ。オンライン対戦はホームの「オンライン」切替から！</div>';
 if (!cpuOk) {
  html += featureLockRowHTML('cpu');
 } else {
  html += versusSectionHead('versus-cpu', 'robot', 'CPU対戦',
   '<span class="vs-chip red">同時進行</span>', '全'+ chars.length + '人・全員個性が違う');
  if (!tourneyOk) {
   html += featureLockRowHTML('tournament');
  } else {
   html += '<div class="versus-card tourney-card"><div class="vc-head"><span class="vc-title">CPUトーナメント</span>' +
    '<span class="vs-chip purple">難易度を選んで8人トーナメント</span></div>' +
    '<div class="vc-desc">かんたん〜鬼まで、難易度を選んで挑戦！1回戦・準決勝・決勝の3連勝で優勝ボーナス！</div>' +
    '<div class="versus-actions"><button class="btn purple" data-act="tourney-start">トーナメントに挑戦</button></div></div>';
  }
  html += '<div class="cpu-filters">'+ tiers.map(function (t) {
   return '<button class="cpu-filter'+ (t === cpuTierFilter ? ' active' : '') + '" data-act="cpu-tier" data-arg="'+ esc(t) + '">'+
    esc(t) + '（'+ (counts[t] || 0) + '）</button>';
  }).join('') + '</div>';
  html += '<div class="cpu-list-hint">'+ ico('swords', 15) + '一覧はこの枠の中でスクロールできるよ（'+ chars.filter(function (c) {
   return cpuTierFilter === '全部' || c.tier === cpuTierFilter;
  }).length + '人）</div>';
  html += '<div class="cpu-list">'+ chars.filter(function (c) {
   return cpuTierFilter === '全部' || c.tier === cpuTierFilter;
  }).map(cpuRowHTML).join('') + '</div>';
 }
 return html;
}

/* ホーム右カラムのミッション表示
   ・今日のデイリーミッション7件をそのまま全部並べる
   ・7件とも受け取り済みになったら「もうすぐ達成できそうなミッション」を進捗率の高い順に7件 */
function missionEntryOf(m, kind) {
 var target = missionTarget(m), raw = missionProgress(m, kind);
 return {
  m: m, kind: kind, target: target,
  prog: Math.min(raw, target), ratio: target ? raw / target : 0,
  done: missionDone(m, kind),
  claimed: missionClaimed(m, kind)
 };
}
function homeMissionEntries() {
 var daily = currentMissions('daily');
 var claimedN = daily.filter(function (m) { return missionClaimed(m, 'daily'); }).length;
 var allClaimed = daily.length > 0 && claimedN === daily.length;
 if (!allClaimed) {
  return {
   mode: 'daily', title: '今日のデイリーミッション',
   sub: '受取済み'+ claimedN + '/'+ daily.length,
   list: daily.map(function (m) { return missionEntryOf(m, 'daily'); })
  };
 }
 var pool = [];
 ['weekly', 'ach'].forEach(function (kind) {
  currentMissions(kind).forEach(function (m) {
   if (missionClaimed(m, kind)) return;
   pool.push(missionEntryOf(m, kind));
  });
 });
 pool.sort(function (a, b) { return (b.ratio - a.ratio) || (b.done - a.done); });
 return {
  mode: 'near', title: 'もうすぐ達成できそうなミッション', sub: '進捗率が高い順',
  list: pool.slice(0, 7)
 };
}
/* v43: ホームの「オンライン」「ガチモード」切替ボタン（PC・スマホ共通） */
function onlineSwitchRowHTML() {
 var on = !!onlineToggle.on, gachi = !!onlineToggle.gachi;
 if (!featureUnlocked('online')) {
  return '<div class="ol-switch-row locked">' +
   '<button type="button" class="ol-switch online locked" data-act="locked-feature" data-arg="online">' +
    '<span class="ols-ico">' + ico('lock', 22) + '</span>' +
    '<span class="ols-txt"><b>オンライン</b><small>Lv.' + featureLevel('online') + 'で解放</small></span></button>' +
   '<button type="button" class="ol-switch gachi locked" data-act="locked-feature" data-arg="online">' +
    '<span class="ols-ico">' + ico('lock', 22) + '</span>' +
    '<span class="ols-txt"><b>ガチモード</b><small>Lv.' + featureLevel('online') + 'で解放</small></span></button></div>';
 }
 return '<div class="ol-switch-row' + (on ? ' on' : '') + (gachi ? ' gachi' : '') + '" data-online-on="' + (on ? '1' : '0') + '">' +
  '<button type="button" class="ol-switch online' + (on ? ' on' : '') + '" data-act="online-toggle" aria-pressed="' + (on ? 'true' : 'false') + '">' +
   '<span class="ols-ico">' + ico('globe', 22) + '</span>' +
   '<span class="ols-txt"><b>オンライン</b><small>' + (on ? 'ON・押すと対戦' : 'OFF・通常プレイ') + '</small></span>' +
   '<span class="ols-state">' + (on ? 'ON' : 'OFF') + '</span></button>' +
  '<button type="button" class="ol-switch gachi' + (gachi ? ' on' : '') + '" data-act="online-gachi-toggle" aria-pressed="' + (gachi ? 'true' : 'false') + '">' +
   '<span class="ols-ico">' + ico('shield', 22) + '</span>' +
   '<span class="ols-txt"><b>ガチモード</b><small>' + (gachi ? 'ON・公平ルール' : 'OFF・公平ルール') + '</small></span>' +
   '<span class="ols-state">' + (gachi ? 'ON' : 'OFF') + '</span></button>' +
 '</div>';
}
/* オンラインON時だけ出す小さなコード対戦バー（コード作成・コード参加・観戦） */
function onlineHelperBarHTML() {
 return '<div class="ol-helper" id="homeOnlineHelp">' +
  '<span class="ol-helper-tag">' + ico('key', 14) + 'コード対戦</span>' +
  '<button type="button" class="ol-help-btn" data-act="online-create">' + ico('globe', 15) + 'コード作成</button>' +
  '<span class="ol-help-join"><input type="text" id="joinCode" maxlength="6" placeholder="コード入力" autocomplete="off" value="' + esc(inviteCode) + '">' +
  '<button type="button" class="ol-help-btn" data-act="online-join">' + ico('play', 15) + 'コード参加</button></span>' +
  '<button type="button" class="ol-help-btn" data-act="online-spectate-prompt">' + ico('globe', 15) + '観戦</button>' +
 '</div>';
}
/* v45: 切替ボタン押下時のチラつきなし部分更新。render()全置換をせず、対象DOMだけ差し替える：
   ・.ol-switch-row（切替ボタン状態） ・[data-tour="play"]（モードカード）
   ・.mhome-sec（ラベル） ・#homeOnlineHelp（コード対戦補助バー）
   ・モバイルのヒーロー/つづきバナー、PCのつづきバナー群 */
function homeModeGridNormalHTML(mobile) {
 if (mobile) {
  return '<div class="play-buttons mode-grid mhome-modes" data-tour="play">' +
   modeButton('solo', 'play-solo', 'play', 'ソロ', 'ベスト ' + fmt(P.bestScore || 0)) +
   modeButton('chaos', 'play-chaos', 'sparkle', 'カオス', '30秒ごとに異変') +
   modeButton('oneblock', 'play-oneblock', 'brick', 'ワンブロック', '目標 ' + fmt(ONE_BLOCK_GOAL)) +
   modeButton('time', 'play-time', 'clock', 'タイムアタック', '30秒・消すと延長') +
   modeButton('stage', 'nav', 'map', 'ステージ', 'クリア' + Object.keys(P.stageProgress.cleared || {}).length, 'stages') +
   modeButton('cpu', 'nav', 'robot', 'CPU対戦', cpuChars().length + '人とバトル', 'cpuSelect') +
   modeButton('dungeon', 'play-dungeon', 'castle', 'ダンジョン', '敵とおじゃまバトル') +
   modeButton('giant', 'play-giant', 'board', '巨大盤面', '16×16の特大盤面') +
   modeButton('reversal', 'play-reversal', 'swap', '逆転モード', '満タンを置いて消す') +
   modeButton('daily', 'nav', 'calendar', 'デイリー', (dailyClearedToday() ? '今日はクリア済み' : '今日の1問'), 'daily',
    dailyClearedToday() ? '' : '<span class="badge dot">!</span>') +
   modeButton('ghost', 'ghost-open', 'ghost', 'ゴースト対戦', 'ランキングの相手に挑戦') +
   '</div>';
 }
 return '<div class="play-buttons mode-grid" data-tour="play">' +
  modeButton('solo', 'play-solo', 'play', 'ソロ', 'いつもの') +
  modeButton('chaos', 'play-chaos', 'sparkle', 'カオス', '30秒ごとに異変') +
  modeButton('oneblock', 'play-oneblock', 'brick', 'ワンブロック', '目標 ' + fmt(ONE_BLOCK_GOAL)) +
  modeButton('time', 'play-time', 'clock', 'タイムアタック', '30秒・消すと延長') +
  modeButton('stage', 'nav', 'map', 'ステージ', 'クリア' + Object.keys(P.stageProgress.cleared || {}).length, 'stages') +
  modeButton('cpu', 'nav', 'robot', 'CPU対戦', cpuChars().length + '人とバトル', 'cpuSelect') +
  modeButton('dungeon', 'play-dungeon', 'castle', 'ダンジョン', '敵とおじゃま対戦・無限のぼり') +
  modeButton('giant', 'play-giant', 'board', '巨大盤面', '16×16の特大盤面') +
  modeButton('reversal', 'play-reversal', 'swap', '逆転モード', '満タンを置いて消す') +
  modeButton('daily', 'nav', 'calendar', 'デイリー', (dailyClearedToday() ? '今日はクリア済み' : '今日の1問'), 'daily',
   dailyClearedToday() ? '' : '<span class="badge dot">!</span>') +
  '</div>';
}
function refreshOnlineToggleDOM() {
 try {
  if (screen !== 'home') { show('home'); return; }
  var mobile = isMobileUI();
  var on = !!(onlineToggle.on && featureUnlocked('online'));
  var row = document.querySelector('.ol-switch-row');
  if (row) { var rw = document.createElement('div'); rw.innerHTML = onlineSwitchRowHTML(); row.parentNode.replaceChild(rw.firstChild, row); }
  var grid = document.querySelector('[data-tour="play"]');
  if (grid) {
   var gh = document.createElement('div');
   gh.innerHTML = on ? ('<div class="play-buttons mode-grid' + (mobile ? ' mhome-modes' : '') + ' online-on" data-tour="play">' + onlineModeButtonsHTML(mobile) + '</div>') : homeModeGridNormalHTML(mobile);
   grid.parentNode.replaceChild(gh.firstChild, grid);
  }
  var sec = document.querySelector('.mhome-sec');
  if (sec && mobile) sec.textContent = on ? 'オンラインモード（押すと即対戦）' : 'ほかのモード';
  var oldHelp = document.getElementById('homeOnlineHelp');
  if (on) {
   if (!oldHelp) { var g2 = document.querySelector('[data-tour="play"]'); if (g2 && g2.parentNode) { var hw = document.createElement('div'); hw.innerHTML = onlineHelperBarHTML(); g2.parentNode.insertBefore(hw.firstChild, g2.nextSibling); } }
  } else if (oldHelp && oldHelp.parentNode) { oldHelp.parentNode.removeChild(oldHelp); }
  /* モバイルのヒーロー/つづきバナーはオンラインON中は隠す（再描画せず表示だけ切り替え）
     v52: オフラインに戻したときはメインモード位置を「今日のカップ」に戻す */
  var heroBox = document.querySelector('.m-hero-box');
  var resumeWrap = document.getElementById('mobileResumeWrap');
  if (mobile && heroBox) {
   if (on) heroBox.style.display = 'none';
   else if (document.getElementById('mCupCard')) heroBox.style.display = '';
   else {
    var cupTmp = document.createElement('div');
    cupTmp.innerHTML = mobileCupHeroHTML();
    if (heroBox.parentNode && cupTmp.firstChild) heroBox.parentNode.replaceChild(cupTmp.firstChild, heroBox);
   }
  }
  if (mobile && resumeWrap) resumeWrap.style.display = on ? 'none' : '';
  /* PCのつづきバナーもオンラインON中は隠す */
  if (!mobile) {
   var rw2 = document.getElementById('homeResumeWrap');
   if (rw2) rw2.style.display = on ? 'none' : '';
  }
 } catch (e) { show('home'); }
}
/* オンラインON時の7モードボタン群（押すと即マッチング） */
function onlineModeButtonsHTML(excludeSolo) {
 return ONLINE_MODES.filter(function (gm) { return !excludeSolo || gm !== 'solo'; }).map(function (gm) {
  var tag = onlineToggle.gachi ? 'ガチ' : 'オンライン';
  return modeButton(ONLINE_MODE_CLS[gm] + ' ol-mode', 'online-mode', ONLINE_MODE_ICON[gm], ONLINE_MODE_LABEL[gm], ONLINE_MODE_SUB[gm], gm,
   '<span class="ol-mode-tag' + (onlineToggle.gachi ? ' gachi' : '') + '">' + tag + '</span>');
 }).join('');
}
/* ホームのモードボタン（横長カード）。左にアイコン、右に名前とひとこと。 */
function modeButton(cls, act, iconName, label, sub, arg, extra) {
 var key = modeFeatureKey(cls, act, arg);
 if (key && !featureUnlocked(key)) {
  return '<button class="play-btn ' + cls + ' locked" data-act="locked-feature" data-arg="' + esc(key) + '">' +
   '<span class="ico">' + ico('lock', 30) + '</span>' +
   '<span class="mtxt"><b>' + esc(label) + '</b><span class="sub">Lv.' + featureLevel(key) + 'で解放</span></span>' +
   '<span class="lock-badge">' + ico('lock', 13) + 'Lv.' + featureLevel(key) + '</span></button>';
 }
 return '<button class="play-btn ' + cls + '" data-act="' + act + '"' +
  (arg ? ' data-arg="' + esc(arg) + '"' : '') + '>' +
  '<span class="ico">' + ico(iconName, 30) + '</span>' +
  '<span class="mtxt"><b>' + esc(label) + '</b><span class="sub">' + esc(sub) + '</span></span>' +
  (extra || '') + '</button>';
}
/* ホーム中央カラムの下部に置く「今までの成績」ミニカード。
   ・総プレイ／消したライン／全消し／ステージクリアをまとめて見せる
   ・最近やったモードとスコア・日時を新しい順に3件（高さが足りないときは対戦成績グラフを隠してでも3件を残す）
   ・v42: 「記録を見る」ボタンと記録画面は削除 */
var HS_MODE_COLS = { solo: '#3ddc84', time: '#ffb03a', stage: '#b388ff', cpu: '#ff5252', online: '#42a5f5', chaos: '#ff5fc8', oneblock: '#2fd6c3', dungeon: '#b388ff' };
function homeStatsCardHTML() {
 var s = P.stats || {};
 var cleared = Object.keys((P.stageProgress && P.stageProgress.cleared) || {}).length;
 var maxCombo = Math.max(Number(P.bestCombo || 0), Number(s.bestCombo || 0));
 var streak = Number(P.bonusStreak || 0);
 var streakTierH = streakFlameTier(streak);
 var comboTierH = streakFlameTier(maxCombo);
 var tiles = [
  ['medal', '<span class="hs-rank-main">' + esc(rankOf(P.rating)) + '</span><small class="hs-unit hs-rank-rate">' + fmt(P.rating) + '</small>', '今のレート', ''],
  ['flame', fmt(maxCombo), '最大コンボ数', 'tier-' + comboTierH],
  ['calendar', streak + '<small class="hs-unit">日</small>', '連続ログイン', 'tier-' + streakTierH],
  ['crown', fmt(Math.max(Number(P.bestScore || 0), Number(s.maxScore || 0))), '最大スコア', ''],
  ['coin', fmt(s.coinsEarned || 0) + '<small class="hs-unit hs-coin-rate">/' + fmt(s.gemsEarned || 0) + gemIco(11) + '</small>', '累計報酬', ''],
  ['map', fmt(cleared) + '<small class="hs-unit">/300</small>', 'ステージ到達', '']
 ];
 var html = '<div class="home-stats-card hs-compact" data-tour="home-stats"><div class="hs-head">' +
  '<span class="hs-flag">' + ico('chart', 30) + '</span>' +
  '<div class="hs-head-txt"><div class="hs-title">今までの成績</div></div>' +
  '</div>' +
  '<div class="hs-tiles hs-tiles6">' + tiles.map(function (t) {
   return '<div class="hs-tile' + (t[3] ? ' ' + t[3] : '') + '"><span class="hs-tile-ico">' + ico(t[0], 22) + '</span>' +
    '<b>' + t[1] + '</b><small>' + t[2] + '</small></div>';
  }).join('') + '</div>';
 /* 余白に合わせて対戦成績のグラフを出す（CPU・オンライン・合計の勝率バー） */
 var cw = Number(s.cpuWins || 0), cl = Number(s.cpuLosses || 0);
 var ow = Number(s.onlineWins || 0), ol = Number(s.onlineLosses || 0);
 var rows = [
  ['CPU対戦', cw, cl, '#ff8a3d'],
  ['オンライン', ow, ol, '#42a5f5'],
  ['合計', cw + ow, cl + ol, '#3ddc84']
 ];
 html += '<div class="hs-vs-graph"><div class="hs-vs-title">' + ico('swords', 14) + '対戦成績</div>' + rows.map(function (r) {
  var total = r[1] + r[2];
  var pct = total ? Math.round(r[1] / total * 100) : 0;
  return '<div class="hs-vs-row"><span class="hs-vs-lbl">' + r[0] + '</span>' +
   '<div class="hs-vs-bar"><i style="width:' + pct + '%;background:' + r[3] + '"></i></div>' +
   '<span class="hs-vs-num">' + (total ? pct + '%・' + r[1] + '勝' + r[2] + '敗' : 'まだ対戦なし') + '</span></div>';
 }).join('') + '</div>';
 /* 最近やったモードとスコア（新しい順に3件）。モード名・スコア・日時を1行ずつ */
 var hist = Array.isArray(s.scoreHistory) ? s.scoreHistory.slice(-3).reverse() : [];
 html += '<div class="hs-recent"><div class="hs-recent-head">' + ico('clock', 13) + '最近のプレイ</div>';
 if (!hist.length) {
  html += '<div class="hs-empty">まだ記録がないよ。1回プレイすると、ここに直近の結果が出るよ。</div>';
 } else {
  hist.forEach(function (h) {
   var mkey = String((h && h.mode) || '');
   var col = HS_MODE_COLS[mkey] || '#ffd83d';
   var label = MODE_LABEL[mkey] || mkey || 'プレイ';
   html += '<div class="hs-recent-row"><span class="hs-mode" style="background:' + col + '">' + esc(label) + '</span>' +
    '<b class="hs-score">' + fmt((h && h.score) || 0) + '</b>' +
    '<span class="hs-date">' + esc(chartDateStr(h && h.at)) + '</span></div>';
  });
 }
 html += '</div></div>';
 return html;
}
/* 「今までの成績」カードが入りきらない高さのとき（横画面でソロ／ステージの
   つづきカードが2枚出ているときなど）は、まず全体を詰め（hs-tight）、
   それでも足りなければ余白用の対戦成績グラフを隠して（hs-hide-vs）
   「最近のプレイ」3件を必ず残す。 */
function fitHomeStats() {
 var card = document.querySelector('.home-stats-card');
 if (!card) return;
 var boxH = card.clientHeight;
 if (!boxH) return;
 var ph = card.style.height, pf = card.style.flex, pm = card.style.minHeight;
 function naturalHeight() {
  card.style.height = 'auto'; card.style.flex = '0 0 auto'; card.style.minHeight = '0';
  var h = card.offsetHeight;
  card.style.height = ph; card.style.flex = pf; card.style.minHeight = pm;
  return h;
 }
 card.className = card.className.replace(/\s*hs-tight/g, '').replace(/\s*hs-hide-vs/g, '');
 function tooTall() {
  /* レイアウト側の !important で高さが固定されている場合もあるため、
     実測の naturalHeight に加えて scrollHeight（はみ出した中身の高さ）でも判定する */
  return naturalHeight() > boxH + 1 || card.scrollHeight > boxH + 2;
 }
 if (tooTall()) {
  card.className += ' hs-tight';
  if (tooTall()) card.className += ' hs-hide-vs';
 }
}
/* プレイヤーカードのランク表示（「ブロンズ」〜最長「レジェンド」＋レート）を
   枠の幅に合わせて自動フィットさせる。切れ・省略（…）・はみ出しをなくす。 */
function fitRankStats() {
 var list = document.querySelectorAll ? document.querySelectorAll('.sc-stat.rank b') : [];
 for (var i = 0; i < list.length; i++) {
  var el = list[i], box = el.parentNode;
  if (!el || !box) continue;
  el.style.fontSize = '';
  var avail = box.clientWidth - 4;
  if (!avail || avail <= 0) continue;
  var cur = 12.5;
  try { cur = parseFloat(window.getComputedStyle(el).fontSize) || 12.5; } catch (e0) { cur = 12.5; }
  var textW = 0;
  try {
   if (document.createRange) {
    var rng = document.createRange();
    rng.selectNodeContents(el);
    textW = rng.getBoundingClientRect().width;
   }
  } catch (e1) { textW = 0; }
  if (!textW) textW = el.scrollWidth || 0;
  if (textW > avail) {
   var next = Math.floor(cur * avail / textW * 10) / 10;
   if (next < 8) next = 8;
   el.style.fontSize = next + 'px';
  }
 }
}
function afterRenderHome() {
 fitHomeStats();
 /* Webフォント読み込み後に文字の高さが変わっても自動で収め直す */
 try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (screen === 'home') fitHomeStats(); }); } catch (eFont) { /* noop */ }
 fitRankStats();
 paintRanking();
 refreshRankings();
 paintCupUI();
 refreshCupStatus();
}
/* ================= v30: スマホ専用ホーム =================
   ・トップバーはプレイヤー情報＋コイン/エメラルドだけの1行
   ・クイックチップ（ミッション / ガチャ / イベント受取）
   ・つづきバナー（ダンジョン・ステージ）
   ・大きな「あそぶ」ヒーロー（ソロ）
   ・ほかのモードは2列カード
   ・イベントはコンパクトな帯に整理（v42: 今日のセットは削除） */
function mobileResumeCardsHTML() {
 var html = '';
 /* v52: メインモード位置に「今日のカップ」を置いたので、ソロのつづきはここへ */
 if (P.soloSave) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="solo-resume">' +
    '<span class="m-resume-ico">' + ico('play', 23) + '</span>' +
    '<span class="m-resume-txt"><b>ソロのつづき</b><small>スコア ' + fmt(P.soloSave.score) + '・コンボ ' + (P.soloSave.combo || 0) + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="play-solo">最初から</button></div>';
 }
 if (P.dungeonSave && P.dungeonSave.floor && featureUnlocked('dungeon')) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="dungeon-resume">' +
    '<span class="m-resume-ico">' + ico('castle', 23) + '</span>' +
    '<span class="m-resume-txt"><b>ダンジョンのつづき</b><small>地下' + esc(String(P.dungeonSave.floor)) + '階・スコア ' + fmt(P.dungeonSave.score || 0) + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="dungeon-fresh">最初から</button></div>';
 }
 if (P.oneblockSave && featureUnlocked('oneblock')) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="oneblock-resume">' +
    '<span class="m-resume-ico">' + ico('brick', 23) + '</span>' +
    '<span class="m-resume-txt"><b>ワンブロックのつづき</b><small>スコア ' + fmt(P.oneblockSave.score || 0) + '・コンボ ' + (P.oneblockSave.combo || 0) + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="play-oneblock">最初から</button></div>';
 }
 if (P.chaosSave && featureUnlocked('chaos')) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="chaos-resume">' +
    '<span class="m-resume-ico">' + ico('sparkle', 23) + '</span>' +
    '<span class="m-resume-txt"><b>カオスのつづき</b><small>スコア ' + fmt(P.chaosSave.score || 0) + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="play-chaos">最初から</button></div>';
 }
 if (P.timeSave && featureUnlocked('time')) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="time-resume">' +
    '<span class="m-resume-ico">' + ico('clock', 23) + '</span>' +
    '<span class="m-resume-txt"><b>タイムアタックのつづき</b><small>残り' + Math.ceil(Number(P.timeSave.timeLeft) || 0) + '秒・スコア ' + fmt(P.timeSave.score || 0) + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="play-time">最初から</button></div>';
 }
 if (P.giantSave) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="giant-resume">' +
    '<span class="m-resume-ico">' + ico('board', 23) + '</span>' +
    '<span class="m-resume-txt"><b>巨大盤面のつづき</b><small>スコア ' + fmt(P.giantSave.score || 0) + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="play-giant">最初から</button></div>';
 }
 if (P.reversalSave) {
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume" data-act="reversal-resume">' +
    '<span class="m-resume-ico">' + ico('swap', 23) + '</span>' +
    '<span class="m-resume-txt"><b>逆転モードのつづき</b><small>のこり ' + (function () { var f = 0; arr(P.reversalSave.board).forEach(function (v) { if (v) f++; }); return f; })() + ' マス・' + (P.reversalSave.movesCount || 0) + ' 手</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="play-reversal">最初から</button></div>';
 }
 if (P.stageResume) {
  var srStageHome = null;
  try { allStages().forEach(function (s) { if (Number(s.id) === Number(P.stageResume.stageId)) srStageHome = s; }); } catch (e) { srStageHome = null; }
  var srSum = stageResumeSummary(P.stageResume);
  html += '<div class="m-resume-box">' +
   '<button type="button" class="m-resume stage" data-act="stage-resume">' +
    '<span class="m-resume-ico">' + ico('map', 23) + '</span>' +
    '<span class="m-resume-txt"><b>ステージ' + P.stageResume.stageId + 'のつづき</b><small>' +
     (srStageHome ? '目標：' + esc(stageGoalText(srStageHome)) : '中断したところから再開できるよ') +
     (srSum ? '・' + esc(srSum) : '') + '</small></span>' +
    '<span class="m-resume-go">' + ico('play', 20) + '</span></button>' +
   '<button type="button" class="m-resume-alt" data-act="stage-fresh" data-arg="' + P.stageResume.stageId + '">最初から</button></div>';
 }
 return html;
}
/* v37: ホーム右カラム下部（PC）・ホーム最下部（スマホ）の空きスペースを埋める「つぎの目標」カード */
function homeTipsCardHTML() {
 var lv = Number(P.level || 1), need = expForLevel(lv), have = Number(P.exp || 0);
 var lvPct = clamp(have / Math.max(1, need) * 100, 0, 100), lvRemain = Math.max(0, need - have);
 var rating = Math.max(0, Number(P.rating || 0));
 var tiers = [[0, 'ルーキー'], [950, 'ブロンズ'], [1100, 'シルバー'], [1250, 'ゴールド'], [1450, 'プラチナ'], [1700, 'ダイヤ'], [2000, 'マスター'], [2400, 'レジェンド']];
 var curIdx = 0;
 for (var ti = 0; ti < tiers.length; ti++) if (rating >= tiers[ti][0]) curIdx = ti;
 var nextTier = tiers[curIdx + 1] || null;
 var rankPct = nextTier ? clamp((rating - tiers[curIdx][0]) / Math.max(1, nextTier[0] - tiers[curIdx][0]) * 100, 0, 100) : 100;
 var rankLine = nextTier ? (nextTier[1] + 'まで あと' + fmt(nextTier[0] - rating)) : '最高ランク達成中！';
 var owned = 0, total = 0;
 try {
  CATS.forEach(function (c) {
   var items = catItems(c.key) || [];
   total += items.length;
   items.forEach(function (it) { if (isOwned(c.key, it.id)) owned++; });
  });
 } catch (eColl) { owned = 0; total = 0; }
 var collPct = total ? Math.floor(owned / total * 100) : 0;
 /* v43: つぎの目標を実データから8項目に拡張 */
 var stG = P.stats || {};
 var clearedStage = Object.keys((P.stageProgress && P.stageProgress.cleared) || {}).length;
 var stagePctG = clamp(clearedStage / 300 * 100, 0, 100);
 function nextStepGoal(cur, steps) {
  cur = Math.max(0, Number(cur) || 0);
  var prev = 0;
  for (var i = 0; i < steps.length; i++) {
   if (steps[i] > cur) return { next: steps[i], pct: clamp((cur - prev) / Math.max(1, steps[i] - prev) * 100, 0, 100) };
   prev = steps[i];
  }
  return { next: null, pct: 100 };
 }
 var bestScoreG = Math.max(Number(P.bestScore || 0), Number(stG.maxScore || 0));
 var scoreGoal = nextStepGoal(bestScoreG, [5000, 10000, 20000, 30000, 50000, 80000, 100000, 150000, 200000, 300000, 500000, 800000]);
 var bestComboG = Math.max(Number(P.bestCombo || 0), Number(stG.bestCombo || 0));
 var comboGoal = nextStepGoal(bestComboG, [5, 10, 15, 20, 25, 30, 40, 50, 75, 100]);
 var loginStreakG = Math.max(0, Number(P.bonusStreak || 0));
 var loginGoal = nextStepGoal(loginStreakG, [3, 7, 14, 30, 50, 100, 365]);
 /* ブロパスの次のレベル（実データ: bb_buropasu_v1 の xp） */
 var bpLine = 'Lv.1 → あと40XP', bpPct = 0;
 try {
  var bpRaw = null;
  try { bpRaw = JSON.parse(localStorage.getItem('bb_buropasu_v1') || 'null'); } catch (eBp0) { bpRaw = null; }
  if (!bpRaw && P.buropasu) bpRaw = P.buropasu;
  var BPU = window.BB_BUROPASU;
  if (BPU && typeof BPU.levelFromXp === 'function') {
   var bpi = BPU.levelFromXp(Number(bpRaw && bpRaw.xp) || 0);
   if (bpi.level >= (BPU.MAX_LEVEL || 50)) { bpLine = 'Lv.' + bpi.level + '・カンスト！'; bpPct = 100; }
   else { bpPct = clamp(bpi.into / Math.max(1, bpi.need) * 100, 0, 100); bpLine = 'Lv.' + bpi.level + ' → あと' + fmt(Math.max(0, bpi.need - bpi.into)) + 'XP'; }
  }
 } catch (eBp) { /* ブロパス未初期化でも他項目は出す */ }
 var goalItems = [
  ['chart', 'レベルアップ', 'Lv.' + lv + ' → あと' + fmt(lvRemain) + 'EXP', lvPct],
  ['trophy', 'オンラインランク', rankLine, rankPct],
  ['map', 'ステージ到達', 'クリア ' + clearedStage + ' / 300', stagePctG],
  ['crown', 'ブロパス次のレベル', bpLine, bpPct],
  ['star', '最高スコア更新', scoreGoal.next ? (fmt(bestScoreG) + ' / ' + fmt(scoreGoal.next)) : 'カンスト！', scoreGoal.pct],
  ['flame', '最大コンボ更新', comboGoal.next ? (bestComboG + ' / ' + comboGoal.next + 'コンボ') : 'カンスト！', comboGoal.pct],
  ['calendar', '連続ログイン', loginGoal.next ? (loginStreakG + '日 / ' + loginGoal.next + '日') : '継続中！', loginGoal.pct],
  ['sparkle', 'コレクション完成', owned + ' / ' + total + '（' + collPct + '%）', collPct]
 ];
 var tips = [
  '4マス以上のブロックを置くと、ライン消しでまとめて高得点を狙いやすいよ。',
  'コンボは続けて消すと倍率アップ。消せるラインを先に計算して置こう。',
  'おじゃまブロックはラインの一部。氷や爆弾もまとめて消すと一気に片付くよ。',
  'ガチャの天井は全ガチャ共通。50連でSSR以上が確定するよ。',
  'キャラ（スキン）を変えるとブロックの色とキャラ能力が変わるよ。コレクションで切り替えよう。'
 ];
 var tip = tips[(new Date().getDate() + new Date().getMonth()) % tips.length];
 return '<div class="tips-card home-goal-card">' +
  '<div class="t-title">' + ico('target', 20) + 'つぎの目標</div>' +
  '<div class="hg-list">' + goalItems.map(function (g) {
   return '<div class="hg-item"><div class="hg-row"><span class="hg-label">' + ico(g[0], 15) + esc(g[1]) + '</span><b>' + esc(g[2]) + '</b></div>' +
    '<div class="progress"><i style="width:' + clamp(g[3], 0, 100).toFixed(1) + '%"></i></div></div>';
  }).join('') + '</div>' +
  '<p class="hg-tip">' + ico('sparkle', 14) + ' ' + esc(tip) + '</p>' +
 '</div>';
}
/* v52: スマホ版ホームのメインモード位置（.m-hero-box）に置く「今日のカップ」 */
function mobileCupHeroHTML() {
 return '<div id="mCupCard" class="m-hero-box m-cup-wrap m-cup-hero">' + cupCardInnerHTML() + '</div>';
}
function renderMobileHome() {
 ensureMissions();
 var ev = todaysEvent();
 var missionBadge = missionBadgeCount();
 var canClaimGemGift = ev.gemGift > 0 && !P.eventClaimed['gemGift:' + todayStr()];
 var gachaBadge = 0;
 try { gachaBadge = gachaFreeAvailable() ? 1 : 0; } catch (eG) { gachaBadge = 0; }
 var missionsLocked = !featureUnlocked('missions');
 var gachaLocked = !featureUnlocked('gacha');
 var evSub = String(ev.desc || '').trim();
 if (!evSub) {
  var evBonus = [];
  if (ev.scoreMul > 1) evBonus.push('スコア' + ev.scoreMul + '倍');
  if (ev.coinMul > 1) evBonus.push('コイン' + ev.coinMul + '倍');
  evSub = evBonus.join('・') || '今日のイベント開催中';
 }
 if (ev.themeLabel) evSub = ev.themeLabel + '・' + evSub;

 var html = mobileTopBarHTML('', {});
 html += '<div class="mhome">';

 /* クイックチップ（v31: クリップ用ラッパーで包み、横スクロール幅を文書幅へ漏らさない） */
 html += '<div class="mchips-wrap"><div class="mchips">';
 html += missionsLocked
  ? '<button type="button" class="mchip locked" data-act="locked-feature" data-arg="missions">' + ico('lock', 18) + 'ミッション <small>Lv.' + featureLevel('missions') + '</small></button>'
  : '<button type="button" class="mchip' + (missionBadge > 0 ? ' alert' : '') + '" data-act="nav" data-arg="missions">' + ico('flag', 18) + 'ミッション' + (missionBadge > 0 ? '<span class="badge">' + missionBadge + '</span>' : '') + '</button>';
 html += gachaLocked
  ? '<button type="button" class="mchip locked" data-act="locked-feature" data-arg="gacha">' + ico('lock', 18) + 'ガチャ <small>Lv.' + featureLevel('gacha') + '</small></button>'
  : '<button type="button" class="mchip' + (gachaBadge > 0 ? ' alert' : '') + '" data-act="nav" data-arg="gacha">' + ico('dice', 18) + 'ガチャ' + (gachaBadge > 0 ? '<span class="badge">' + gachaBadge + '</span>' : '') + '</button>';
 var dailyLocked = !featureUnlocked('daily');
 html += dailyLocked
  ? '<button type="button" class="mchip locked" data-act="locked-feature" data-arg="daily">' + ico('lock', 18) + 'デイリー <small>Lv.' + featureLevel('daily') + '</small></button>'
  : '<button type="button" class="mchip' + (dailyClearedToday() ? '' : ' alert') + '" data-act="nav" data-arg="daily">' + ico('calendar', 18) + 'デイリー' + (dailyClearedToday() ? '' : '<span class="badge dot">!</span>') + '</button>';
 html += canClaimGemGift
  ? '<button type="button" class="mchip gift" data-act="event-gift">' + ico('gift', 18) + 'エメラルド+' + ev.gemGift + ' 受け取る</button>'
  : '<span class="mchip plain">' + ico('calendar', 18) + esc(ev.name) + '</span>';
 html += '</div></div>';

 /* v43: オンライン切替がONのときは、つづきバナー(単体プレイ用)は出さない */
 var mobOnlineOn = !!(onlineToggle.on && featureUnlocked('online'));
 html += '<div id="mobileResumeWrap"' + (mobOnlineOn ? ' style="display:none"' : '') + '>' + mobileResumeCardsHTML() + '</div>';

 /* 大きな「あそぶ」ヒーロー（v52: オフライン時はメインモード位置に「今日のカップ」をドーンと表示） */
 if (mobOnlineOn) {
  html += '<div class="m-hero-box">' +
   '<button type="button" class="m-hero ol' + (onlineToggle.gachi ? ' gachi' : '') + '" data-act="online-mode" data-arg="solo">' +
    '<span class="m-hero-ico">' + ico('globe', 34) + '</span>' +
    '<span class="m-hero-txt"><span class="m-hero-kicker">' + (onlineToggle.gachi ? 'オンライン・ガチモード' : 'オンライン対戦') + '</span><span class="m-hero-title">ソロで対戦</span>' +
     '<span class="m-hero-sub">' + ONLINE_MODE_SUB.solo + '</span></span>' +
    '<span class="m-hero-go">' + ico('play', 24) + '</span></button></div>';
 } else {
  html += mobileCupHeroHTML();
 }

 /* オンライン・ガチモード切替（PCと同じ） */
 html += onlineSwitchRowHTML();
 /* ほかのモード（v32: 1列カード） */
 if (mobOnlineOn) {
  html += '<div class="mhome-sec">オンラインモード（押すと即対戦）</div>';
  html += '<div class="play-buttons mode-grid mhome-modes online-on" data-tour="play">' + onlineModeButtonsHTML(true) + '</div>';
  html += onlineHelperBarHTML();
 } else {
  html += '<div class="mhome-sec">ほかのモード</div>';
  html += homeModeGridNormalHTML(true);
 }

 /* イベントのコンパクトな帯 */
 html += '<div class="mstrips">';
 html += '<div class="minfo event"><span class="mis-ico">' + ico('calendar', 22) + '</span><span class="mis-txt"><b>今日のイベント：' + esc(ev.name) + '</b><small>' + esc(evSub) + '</small></span></div>';
 html += '</div>';
 html += '<div class="mhome-goal">' + homeTipsCardHTML() + '</div>';
 html += '</div>'; /* mhome */
 html += homeSaveDeleteHTML();
 return html;
}
function renderHome() {
 if (isMobileUI()) return renderMobileHome();
 ensureMissions();
 var ev = todaysEvent();
 var near = nearCompleteMissions();
 var claimable = claimableCount();
 var canClaimGemGift = ev.gemGift > 0 && !P.eventClaimed['gemGift:' + todayStr()];
 var dailyAll = currentMissions('daily');
 var dailyClaimed = dailyAll.filter(function (m) { return missionClaimed(m, 'daily'); }).length;
 var gachaBadgeN = 0;
 try { gachaBadgeN = sortedBanners().filter(function (e) { return e.state.canPull && e.state.group === 'limited'; }).length; } catch (e) { gachaBadgeN = 0; }
 var html = topNavHTML();
 html += '<div class="home-grid"><div class="home-col home-left">';
 html += statusCardHTML();
 var evSub = esc(ev.desc || '');
 var evBonus = [];
 if (ev.scoreMul >1) evBonus.push('スコア'+ ev.scoreMul + '倍');
 if (ev.coinMul >1) evBonus.push('コイン'+ ev.coinMul + '倍');
 html += '<div class="banner-card event" data-tour="event"><div class="b-head">'+
  '<div class="b-ico">'+ ico('calendar', 38) + '</div><div style="flex:1;min-width:0">'+
  '<div class="b-title">今日のイベント：'+ esc(ev.name) + '</div>'+
  (ev.themeLabel ? '<div class="event-theme-chip">'+ esc(ev.themeLabel) + '</div>' : '') +
  '<div class="b-sub">'+ (evSub || evBonus.join('・')) + '</div>' +
  '</div></div>'+
  (canClaimGemGift ? '<button class="btn pink b-action" data-act="event-gift">エメラルド'+ ev.gemGift + '個プレゼントを受け取る</button>': '') +
  '</div>';
 html += '<div id="homeCupCard" class="home-cup-wrap">' + cupCardInnerHTML() + '</div>';
 html += '<div id="homeRanking" class="home-ranking">'+ homeRankingInnerHTML() + '</div>';
 html += '</div>'; /* home-left */
 html += '<div class="home-col home-mid">';
 var pcOnlineOn = !!(onlineToggle.on && featureUnlocked('online'));
 html += '<div id="homeResumeWrap"' + (pcOnlineOn ? ' style="display:none"' : '') + '>';
 if (P.soloSave) {
  html += '<div class="banner-card resume" data-tour="resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">ソロのつづきがあるよ！</div>'+
   '<div class="b-sub">スコア '+ fmt(P.soloSave.score) + '・コンボ '+ (P.soloSave.combo || 0) + 'から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="solo-resume">つづきからあそぶ</button>'+
   '<button class="btn ghost" data-act="play-solo">最初から</button></div></div>';
 }
 if (P.oneblockSave && featureUnlocked('oneblock')) {
  html += '<div class="banner-card resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">ワンブロックのつづきがあるよ！</div>'+
   '<div class="b-sub">スコア '+ fmt(P.oneblockSave.score || 0) +'・コンボ '+ (P.oneblockSave.combo || 0) +'から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="oneblock-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="play-oneblock">最初から</button></div></div>';
 }
 if (P.chaosSave && featureUnlocked('chaos')) {
  html += '<div class="banner-card resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">カオスのつづきがあるよ！</div>'+
   '<div class="b-sub">スコア '+ fmt(P.chaosSave.score || 0) +'・カオス'+ (P.chaosSave.chaos ? (P.chaosSave.chaos.count || 0) : 0) +'回発動から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="chaos-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="play-chaos">最初から</button></div></div>';
 }
 if (P.timeSave && featureUnlocked('time')) {
  html += '<div class="banner-card resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">タイムアタックのつづきがあるよ！</div>'+
   '<div class="b-sub">残り'+ Math.ceil(Number(P.timeSave.timeLeft) || 0) +'秒・スコア '+ fmt(P.timeSave.score || 0) +'から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="time-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="play-time">最初から</button></div></div>';
 }
 if (P.giantSave) {
  html += '<div class="banner-card resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">巨大盤面のつづきがあるよ！</div>'+
   '<div class="b-sub">スコア '+ fmt(P.giantSave.score || 0) +'から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="giant-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="play-giant">最初から</button></div></div>';
 }
 if (P.reversalSave) {
  html += '<div class="banner-card resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">逆転モードのつづきがあるよ！</div>'+
   '<div class="b-sub">' + (P.reversalSave.movesCount || 0) + ' 手から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="reversal-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="play-reversal">最初から</button></div></div>';
 }
 if (P.dungeonSave && P.dungeonSave.floor && featureUnlocked('dungeon')) {
  html += '<div class="banner-card resume dg-resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">ダンジョンのつづきがあるよ！</div>'+
   '<div class="b-sub">地下'+ esc(String(P.dungeonSave.floor)) +'階・スコア '+ fmt(P.dungeonSave.score || 0) +'から再開できるよ</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="dungeon-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="dungeon-fresh">最初から</button></div></div>';
 }
 if (P.stageResume) {
  var srStageHome = null;
  try { allStages().forEach(function (s) { if (Number(s.id) === Number(P.stageResume.stageId)) srStageHome = s; }); } catch (e) { srStageHome = null; }
  var srSum = stageResumeSummary(P.stageResume);
  html += '<div class="banner-card resume stage-resume"><div class="b-head"><div style="flex:1;min-width:0">'+
   '<div class="b-title">ステージ'+ P.stageResume.stageId + 'のつづきがあるよ！</div>'+
   '<div class="b-sub">'+ (srStageHome ? '目標：'+ esc(stageGoalText(srStageHome)) + (srSum ? '・': '<br>') : '') + esc(srSum || '中断したところから再開できるよ') + '</div></div></div>'+
   '<div class="resume-actions"><button class="btn green" data-act="stage-resume">つづきから</button>'+
   '<button class="btn ghost" data-act="stage-fresh" data-arg="'+ P.stageResume.stageId + '">最初から</button></div></div>';
 }
 /* resume banners */
 html += '</div>';
 html += onlineSwitchRowHTML();
 if (pcOnlineOn) {
  html += '<div class="play-buttons mode-grid online-on" data-tour="play">' + onlineModeButtonsHTML(false) + '</div>';
  html += onlineHelperBarHTML();
 } else {
  html += homeModeGridNormalHTML(false); /* play-buttons */
 }
 html += homeStatsCardHTML();
 html += '</div>'; /* home-mid */
 /* デイリーミッション（今日の7件／全部受け取り済みならもうすぐ達成の7件）
    Lv.3未満はカード自体をロック表示にし、受取や詳細遷移はできない */
 var missionsLocked = !featureUnlocked('missions');
 var hm = homeMissionEntries();
 html += '<div class="home-col home-right">';
 if (missionsLocked) {
  html += '<div class="missions-card locked" data-tour="missions" data-locked="missions">'+
   '<div class="missions-head">'+
   '<span class="m-flag">'+ ico('lock', 30) + '</span><div class="m-head-txt">'+
   '<div class="m-title">今日のデイリーミッション</div>'+
   '<div class="m-sub">Lv.'+ featureLevel('missions') +'で解放</div></div>'+
   '<span class="lock-badge missions-lock-badge">'+ ico('lock', 13) +'Lv.'+ featureLevel('missions') +'</span></div>'+
   '<div class="missions-lock-overlay"><div class="ml-ico">'+ ico('lock', 46) + '</div>'+
   '<div class="ml-lv">Lv.'+ featureLevel('missions') +'で解放</div>'+
   '<div class="ml-sub">ソロで遊んでレベルを上げると、デイリーミッションが使えるようになるよ</div></div>'+
   '</div>';
 } else {
  html += '<div class="missions-card" data-tour="missions" data-mode="'+ hm.mode +'"><div class="missions-head">'+
   '<span class="m-flag">'+ ico('flag', 30) + '</span><div class="m-head-txt">'+
   '<div class="m-title">'+ hm.title + '</div>'+
   '<div class="m-sub">'+ hm.sub + '</div></div>'+
   '<button class="all-btn" data-act="nav" data-arg="missions">全部見る</button></div>'+
   '<div class="mission-mini">';
  if (!hm.list.length) html += '<div class="muted" style="font-weight:800">いまは出せるミッションがないよ。たくさん遊ぼう！</div>';
  hm.list.forEach(function (entry) {
   var m = entry.m, target = entry.target, prog = entry.prog;
   var r = missionReward(m);
   html += '<div class="mission-mini-item"><div class="m-row"><span class="m-name">'+ esc(m.name) + '</span>'+
    '<span class="m-reward">'+
    (r.coin ? '<span class="rc">コイン'+ fmt(r.coin) + '</span>': '') +
    (r.coin && r.gem ? ' ': '') +
    (r.gem ? '<span class="rg">エメラルド'+ fmt(r.gem) + '</span>': '') +
    '</span></div>'+
    '<div class="m-bar-row"><div class="progress"><i style="width:'+ clamp(entry.ratio * 100, 0, 100) + '%"></i></div>'+
    (entry.claimed
     ? '<button class="btn small claim-btn" disabled>受取済</button>'
     : entry.done
     ? '<button class="btn small green" data-act="claim-mission" data-arg="'+ entry.kind + ':'+ esc(m.id) + '">受け取る</button>'
     : '<span class="m-count">'+ fmt(prog) + '/'+ fmt(target) + '</span>') +
    '</div></div>';
  });
  html += '</div>';
  if (claimable) html += '<button class="btn green" style="width:100%;margin-top:12px" data-act="claim-all-home">一括受け取り！（'+ claimable + '件）</button>';
  html += '</div>';
 }
 if (!missionsLocked) html += homeTipsCardHTML();
 html += '</div></div>'; /* home-right / home-grid */
 html += homeSaveDeleteHTML();
 return html;
}
/* デイリーボーナス（v37: ログインカレンダーの「受け取り演出を見る」と同じ豪華演出パスに統一） */
function checkDailyBonus(onDone) {
 var today = todayStr();
 if (P.dailyBonusDate === today) { if (onDone) onDone(); return; }
 var yesterday = dateStr(addDays(new Date(), -1));
 P.bonusStreak = (P.dailyBonusDate === yesterday) ? (P.bonusStreak || 0) + 1 : 1;
 P.dailyBonusDate = today;
 var coin = 150 + Math.min(P.bonusStreak - 1, 6) * 25;
 var gem = 3 + (P.bonusStreak % 3 === 0 ? 2 : 0) + (P.bonusStreak % 7 === 0 ? 5 : 0); /* v21: エメラルドを貯まりやすく */
 P.coins += coin; P.gems += gem;
 track('coinsEarned', coin); track('gemsEarned', gem); track('dailyBonus', 1); track('loginDays', 1);
 save();
 /* 画面の再描画はしない（show('home') を呼ぶと演出中にホームが描き直されてチラつく）。
    演出はログインカレンダーの豪華な結果演出をそのまま使う。 */
 if (typeof window.BB_CALENDAR_LOGIN_ANIM === 'function') {
  window.BB_CALENDAR_LOGIN_ANIM({ streak: P.bonusStreak, reward: { coin: coin, gem: gem } }, onDone);
  return;
 }
 /* フォールバック（機能パネルが無い環境） */
 openModal('<h2>デイリーボーナス</h2>'+
  '<p class="center" style="font-weight:800;line-height:1.8">'+ P.bonusStreak + '日連続ログイン！<br>'+
  '<span style="font-size:26px">コイン +'+ fmt(coin) + '　エメラルド +'+ fmt(gem) + '</span></p>'+
  '<div class="actions"><button class="btn big" data-act="modal-close">受け取る</button></div>',
  { onClose: onDone });
}

/* ================= v48: アップデートのお知らせ（完全ローカル判定） =================
   ・APP_CHANGELOG の先頭が現行版。次の更新ではここを書き換えるだけで自動で出る。
   ・既読は localStorage の bbe_lastSeenUpdateVer と比較するだけ（通信・/api/appinfo・
     Config 参照は一切増やさない）。
   ・既存プレイヤー（保存済みセーブがある）に1回だけ表示。
     初回プレイ（セーブなし）では出さずに既読として記録する。 */
var APP_CHANGELOG = [
 { ver: 'v53', date: '2026-12-28', items: [
   'バフィー用クレーン画面を本家風に進化：上半分は爽やかな水色〜白の広い空、下半分に低めの山盛り（中央は少し低い谷・左右は高め）。奥行き3層構造（奥=青みがかった霞みカプセル／中=少し落ち着いた黄色×青／手前=くっきり太フチの黄色×青・最大48度の傾き・表情7種）で立体的に。取れるのは手前〜中層の黄色カプセルだけで、奥の霞みカプセルは飾り',
   'クレーンアームを本家風のブルーグレー3本爪に刷新：左右のフックがジョイントを軸に開閉し、手前中央の爪が持ち上げたカプセルの手前にガシッと重なる',
   'コントローラーを本家風オレンジ台座に刷新（左=先端赤玉のシンプルレバー／右=形だけ丸くデカいドクロ長押しボタン）。下に専用スペースを作らずステージ上に直接フローティングし、台座の間や後ろからもカプセル山がモコモコ見えるように（操作・長押しキープ・自動上昇はそのまま）',
   '引換コードのタイムアウト（Fetch is aborted）対策：待ち時間を延長（クライアント25秒・サーバー20秒）し、時間切れ時は「確認に時間がかかってるよ。少し待ってからもう一度試してね！（すでに反映されている場合もあるよ）」と親切な日本語で案内'
 ] },
 { ver: 'v52', date: '2026-12-28', items: [
   'スマホ：コレクション＆ショップを1ページに統合し、下タブに「ガチャ」を追加（あそぶ／コレクション／ガチャ／ブロパス）。PC：コレクションの左カテゴリレールを廃止して全幅1ページに統合＋「キャラへ／ショップへ」ページ内ジャンプ',
   'ホーム画面のダンジョン／巨大盤面／逆転／ゴーストのボタン色を追加・整理（PC・スマホ共通）。バフィー所持時の白っぽい虹色レベル進化はパワーLv.11以上に限定',
   'スマホ版メインモード位置に「今日のカップ」を移動（ソロはモード一覧へ・ソロのつづきはつづきカードへ）。ブロパスのシーズンランキングをCPU廃止・オンライン化（実プレイヤーのみ）',
   'パスミッションを本体のミッション画面へ統合（ブロパス側のタブ削除）＋デイリー／ウィークリーのパスミッション追加＋通常ミッションにブロパスXP表示。通常ミッションに「マンスリーミッション」を追加',
   'クレーン山盛りを黄色・水色の大きいカプセルごちゃ混ぜ化（ちび5個なし・薄い後ろ層なし・取れるのは黄色だけ）＋クレーン大型化・掴む爪モーション・離して高さキープ・キャッチで自動上昇',
   '「何が変わるの？」を削除・プレイヤーアイコン枠（丸アイコン枠や虹アイコン表示）を完全消去',
   'タイムアタック：詰んでも盤面リセット続行は廃止して終了・時間切れでも復活の羽を使うか確認・復活で時間+10秒＋タイマー再開',
   'ギミックの説明を自動再生廃止・タップ／「次へ」で進む方式に変更＋最終ステップ到達まで閉じられないロック追加'
 ] },
 { ver: 'v51', date: '2026-12-28', items: [
   'クレーンゲームを全画面アーケード化：大きな黄色いドクロカプセルを直接キャッチ、ショップの確認OKで硬貨投入音とともに入場（上バー・外枠なし・景品を開けるまで戻れない・リロードで即再開）',
   'アイコン・フレーム・ネームプレートを完全廃止してキャラ（スキン）100%一本化！図鑑は全125体、未所持はシルエット＋入手先ヒント、15%ごとに無料10連ガチャ7段階（端から色がつくビッグシルエット演出）',
   'キャラ別マスタリー（ブロンズ→シルバー→ゴールド→虹）＋新キャラ初プレイボーナス、5要素のVSカード刷新、中断セーブが保存されない不具合を修正（全8モード）'
 ] },
 { ver: 'v50', date: '2026-12-28', items: [
   'バフィー用クレーンゲームを刷新：中身ヒミツのドクロカプセル山盛りだけ（ぬいぐるみ・名前・取り出し口を撤去）',
   '先にコインを払って、ドクロボタンを長押しでつかむ→上まで持ち上がったら真ん中へズーム拡大で開封！（途中で離しても同じ1回の中で何度でも掴み直しOK）',
   'ブロパスのXP3倍バッジの残り日数を修正：右上の終了表示と一致（あと4日！XP 3倍→今日まで！）'
 ] },
 { ver: 'v49', date: '2026-12-28', items: [
   'バフィー用クレーンゲームを本家風に刷新：ドクロカプセル山盛り・赤いレバー・ドクロの「おとす！」ボタン',
   'カプセル開封→レア度色のドット背景でバフィー登場→タップでバフ注入（衝撃波と虹色枠）の演出を追加',
   '12月ブロパス「残り3日 XP3倍キャンペーン」（12/28〜12/31）を開催中'
 ] },
 { ver: 'v48', date: '2026-12-28', items: [
   'デザインを磨き上げ：角丸・太線のぷっくりアイコンとボタンに統一',
   'スマホの「つぎの目標」とキャラ詳細「ハイパーチャージ」の文字切れを解消',
   '解放レベルを調整：デイリー・ダンジョンはLv.3、巨大盤面・逆転モードはLv.4から'
 ] }
];
var UPDATE_SEEN_KEY = 'bbe_lastSeenUpdateVer';
var hadSavedProfileAtBoot = false;
function lastSeenUpdateVer() { try { return localStorage.getItem(UPDATE_SEEN_KEY) || ''; } catch (e) { return ''; } }
function markUpdateSeen(ver) {
 try { localStorage.setItem(UPDATE_SEEN_KEY, String(ver || ((APP_CHANGELOG[0] || {}).ver || ''))); } catch (e) { /* noop */ }
}
function updateNoticePending() {
 var latest = APP_CHANGELOG && APP_CHANGELOG[0];
 if (!latest || !latest.ver) return null;
 if (!hadSavedProfileAtBoot) return null; /* 初回プレイには出さない */
 return lastSeenUpdateVer() === String(latest.ver) ? null : latest;
}
function updateNoticeModalHTML(latest) {
 var list = (latest.items || []).map(function (t) {
  return '<li>' + ico('check', 16) + '<span>' + esc(t) + '</span></li>';
 }).join('');
 return '<button type="button" class="upd-x" data-act="modal-close" aria-label="閉じる">' + ico('close', 20) + '</button>' +
  '<div class="upd-head">' + ico('sparkle', 20) + '<span class="upd-kicker">アップデート</span><span class="upd-ver">' + esc(latest.ver) + '</span></div>' +
  '<h2 class="upd-title">アップデートのお知らせ</h2>' +
  '<ul class="upd-list">' + list + '</ul>' +
  '<div class="actions"><button type="button" class="btn big green upd-ok" data-act="modal-close">OK！</button></div>';
}
/* 起動時に1回呼ぶ。出す必要がなければそのまま onDone へ進む。 */
function checkUpdateNotice(onDone) {
 var done = typeof onDone === 'function' ? onDone : function () {};
 var latest = updateNoticePending();
 if (!latest) { done(); return; }
 if (!P || nameNeedsSetup() || screen !== 'home') { done(); return; }
 if ($('#modalRoot').innerHTML) { setTimeout(function () { checkUpdateNotice(done); }, 500); return; }
 audioCall('uiConfirm');
 openModal(updateNoticeModalHTML(latest), {
  cls: 'upd-modal',
  onClose: function () { markUpdateSeen(latest.ver); done(); }
 });
}

/* ================= 盤面エンジン層（BB_ENGINE 契約への適応） ================= */
var JUNK = 10;
/* v38: 盤面サイズ（既定 8x8、巨大盤面モードは 16x16）。G.size を各モードが持つ */
function boardSize() { return (typeof G !== 'undefined' && G && G.size) ? G.size : 8; }
function flatBoard(b, size) {
 var n = size || boardSize();
 var total = n * n;
 if (!b) return new Array(total).fill(0);
 if (Array.isArray(b) && b.length && Array.isArray(b[0])) {
  var out = [];
  b.forEach(function (row) { row.forEach(function (v) { out.push(Number(v) || 0); }); });
  while (out.length < total) out.push(0);
  return out.slice(0, total);
 }
 var flat = arr(b).map(function (v) { return Number(v) || 0; });
 while (flat.length < total) flat.push(0);
 return flat.slice(0, total);
}
function emptyBoard(size) {
 var n = size || boardSize();
 if (n === 8 && typeof E.createBoard === 'function') {
  try { return flatBoard(E.createBoard(), 8); } catch (e) { /* fallthrough */ }
 }
 return new Array(n * n).fill(0);
}
function shapeCells(shape) {
 var cells = null;
 if (Array.isArray(shape)) cells = shape;
 else if (shape && Array.isArray(shape.cells)) cells = shape.cells;
 else if (shape && Array.isArray(shape.blocks)) cells = shape.blocks;
 if (!cells) return [[0, 0]];
 return cells.map(function (c) {
  if (Array.isArray(c)) return [Number(c[0]) || 0, Number(c[1]) || 0];
  return [Number(c.x) || 0, Number(c.y) || 0];
 });
}
function normalizeCells(cells) {
 var minX = Math.min.apply(null, cells.map(function (c) { return c[0]; }));
 var minY = Math.min.apply(null, cells.map(function (c) { return c[1]; }));
 return cells.map(function (c) { return [c[0] - minX, c[1] - minY]; });
}
function shapeById(id) {
 var shapes = arr(D.SHAPES);
 for (var i = 0; i < shapes.length; i++) if (String(shapes[i].id) === String(id)) return shapes[i];
 return null;
}
function normalizePiece(p) {
 if (!p) return null;
 var shape = null, color = null;
 if (p.shape && typeof p.shape === 'object') shape = p.shape;
 else if (p.shapeId != null) shape = shapeById(p.shapeId);
 else if (p.shape != null) shape = shapeById(p.shape);
 else if (p.cells || p.blocks) shape = p;
 else if (p.id != null && shapeById(p.id)) shape = shapeById(p.id);
 if (!shape) shape = { id: 'single', cells: [[0, 0]] };
 color = (p.color != null ? p.color : (p.colour != null ? p.colour : (p.colorIndex != null ? p.colorIndex : p.c)));
 var colorVal;
 if (typeof p.colorIdx === 'number') colorVal = clamp(Math.floor(p.colorIdx), 0, 8) + 1; /* engine は0始まり */
 else if (typeof color === 'string') {
  var idx = COLORS.indexOf(color);
  colorVal = idx >= 0 ? idx + 1 : 1 + Math.floor(Math.random() * 9);
 } else if (typeof color === 'number'&& color >= 1 && color <= 9) colorVal = Math.floor(color);
 else if (typeof color === 'number'&& color === 0) colorVal = 1;
 else colorVal = 1 + Math.floor(Math.random() * 9);
 var cells = normalizeCells(shapeCells(shape));
 var w = Math.max.apply(null, cells.map(function (c) { return c[0]; })) + 1;
 var h = Math.max.apply(null, cells.map(function (c) { return c[1]; })) + 1;
 return { shape: shape, shapeId: shape.id, cells: cells, color: colorVal, w: w, h: h };
}
/* ================= スコア連動の配牌難易度 =================
   スコアが上がるほど「ランダムなブロック」の割合を増やし、1,000,000 で完全ランダム（100%）にする。
   0〜20,000 は従来どおり（スマート配牌＋約3回に1回の計画外ブロック）。
   2万から動き出し、5万・10万・20万・35万・50万・75万・100万の刻みで、間も線形補間して滑らかに上げる。 */
var TRAY_RANDOM_MAX = 800000; /* v21: 完全ランダム到達を100万→80万に前倒し */
var TRAY_RANDOM_CURVE = [
 [0, 0], [20000, 0], [50000, 0.10], [100000, 0.22], [200000, 0.38],
 [350000, 0.55], [500000, 0.70], [650000, 0.86], [800000, 1]
];
function trayRandomRate(score) {
 var s = Number(score) || 0;
 if (s <= 0) return 0;
 if (s >= TRAY_RANDOM_MAX) return 1;
 for (var i = 1; i < TRAY_RANDOM_CURVE.length; i++) {
  var a = TRAY_RANDOM_CURVE[i - 1], b = TRAY_RANDOM_CURVE[i];
  if (s <= b[0]) {
   var t = (s - a[0]) / (b[0] - a[0]);
   return Math.round((a[1] + (b[1] - a[1]) * t) * 10000) / 10000;
  }
 }
 return 1;
}
function trayOffPlanRate(rate) {
 /* 従来の 1/3 からスタートし、ランダム率に応じて最大 1 まで計画外ブロックを増やす */
 var r = clamp(Number(rate) || 0, 0, 1);
 return Math.min(1, (1 / 3) + r * (2 / 3));
}
function trayDifficultyOpts(score) {
 var rate = trayRandomRate(score);
 return { randomRate: rate, offPlanRate: trayOffPlanRate(rate) };
}
/* 難易度の節目（このスコアに到達した瞬間にトーストで知らせる） */
var TRAY_DIFF_STEPS = [
 [20000, 'ここから配牌にランダムなブロックが混ざりはじめるよ！'],
 [50000, '配牌が少しずつランダムに（ランダム率 10%）'],
 [100000, '配牌がランダムに（ランダム率 22%）'],
 [200000, '配牌がランダムに（ランダム率 38%）'],
 [350000, '配牌がランダムに（ランダム率 55%）'],
 [500000, '配牌がかなりランダムに（ランダム率 70%）'],
 [650000, '配牌がかなりランダムに（ランダム率 86%）'],
 [800000, 'ついに完全ランダム配牌！スマート補正なしの運だめし！']
];
function notifyTrayDifficulty(before, after) {
 /* v21: スコア節目のトースト通知は廃止。難易度はHUDの表示だけで静かに変わる。 */
}
/* v43: オンライン・デイリーの同一ブロック順（当日シードで両者同じ順番） */
function dealOnlineDailyTray() {
 var shapes = arr(D.SHAPES).filter(function (s) { return s && s.id && s.cells && s.cells.length; });
 var idx = Number((G && G.onlineDailyTrayCount) || 0);
 if (G) G.onlineDailyTrayCount = idx + 1;
 var rng = mulberry(hashStr('oldaily|' + todayStr() + '|' + idx));
 var out = [];
 for (var i = 0; i < 3; i++) {
  var sh = shapes.length ? shapes[Math.floor(rng() * shapes.length)] : { id: 'single', cells: [[0, 0]] };
  out.push(normalizePiece({ shape: sh, color: 1 + Math.floor(rng() * 9) }));
 }
 return out;
}
function dealTray(board, side) {
 /* ワンブロックモード: ルーレットで決まった形だけを配る */
 if (typeof G !== 'undefined' && G && G.oneShape && side && side === G.me && (G.mode === 'oneblock' || playRuleMode() === 'oneblock')) {
  return oneBlockTray(G.oneShape);
 }
 /* v43: オンライン・デイリーは当日シードの同一ブロック順（両者同じ順番） */
 if (typeof G !== 'undefined' && G && side && side === G.me && G.mode === 'online' && playRuleMode() === 'daily') {
  return dealOnlineDailyTray();
 }
 /* v38: 逆転モード・巨大盤面は本体と同じ SHAPES から、そのモード用に配る */
 if (typeof G !== 'undefined' && G && side && side === G.me) {
  if (playRuleMode() === 'reversal') return dealReversalTray(board);
  if (playRuleMode() === 'giant') return dealGiantTray(board);
 }
 /* side.randomTurnsLeft >0 の間は探索なしの完全ランダム配布。1回配るごとに減らす。 */
 var forceRandom = !!(side && side.randomTurnsLeft > 0);
 var scoreNow = (side && typeof side.score === 'number') ? side.score : 0;
 var diff = trayDifficultyOpts(scoreNow);
 var pieces = null;
 if (typeof E.dealTray === 'function') {
  try {
   pieces = E.dealTray(board.slice(), Math.random, forceRandom
    ? { forceRandom: true }
    : { randomRate: diff.randomRate, offPlanRate: diff.offPlanRate });
  } catch (e) { pieces = null; }
 }
 if (forceRandom) side.randomTurnsLeft -= 1;
 var out = arr(pieces).map(normalizePiece).filter(Boolean);
 var shapes = arr(D.SHAPES);
 while (out.length < 3) {
  var shape = shapes.length ? pick(shapes) : { id: 'single', cells: [[0, 0]] };
  out.push(normalizePiece({ shape: shape, color: 1 + Math.floor(Math.random() * 9) }));
 }
 /* v45: 小ピース出現率アップ（キャラのギア/スタパ） */
 try {
  if (typeof G !== 'undefined' && G && side && side === G.me && !G.fair && !forceRandom) {
   var sr = Number((G.mods && G.mods.smallRate) || 0);
   if (sr > 0) {
    var smalls = shapes.filter(function (sh) { return sh && sh.cells && sh.cells.length >= 1 && sh.cells.length <= 3; });
    if (smalls.length) {
     for (var si2 = 0; si2 < out.length; si2++) {
      if (Math.random() < sr) out[si2] = normalizePiece({ shape: pick(smalls), color: 1 + Math.floor(Math.random() * 9) });
     }
    }
   }
  }
 } catch (eSmall) { /* noop */ }
 return out.slice(0, 3);
}
function canPlaceAt(board, piece, gx, gy) {
 var N = boardSize();
 var isRev = isReversalRule();
 for (var i = 0; i < piece.cells.length; i++) {
  var x = gx + piece.cells[i][0], y = gy + piece.cells[i][1];
  if (x < 0 || x >= N || y < 0 || y >= N) return false;
  /* v38逆転ルール: 盤内であればどこにでも置ける（満タン盤面もOK。置いたマスは反転する） */
  if (!isRev && board[y * N + x] !== 0) return false;
 }
 return true;
}
function piecePlaceable(board, piece) {
 if (!piece) return false;
 var N = boardSize();
 for (var y = 0; y <= N - piece.h; y++)
  for (var x = 0; x <= N - piece.w; x++)
   if (canPlaceAt(board, piece, x, y)) return true;
 return false;
}
function anyPlaceable(board, tray) {
 return tray.some(function (p) { return p && piecePlaceable(board, p); });
}
/* 配置シミュレーション（消去ライン・セル・全消しを自前で確定させる）
   ステージギミック（氷・爆弾・コイン・2倍マス）もここで処理する。
   v38: 盤面サイズ可変（G.size）・逆転モード（置いたマスを消す）対応。 */
function simulatePlace(board, piece, gx, gy) {
 var N = boardSize();
 var next = board.slice();
 var placedCells = piece.cells.map(function (c) { return [gx + c[0], gy + c[1]]; });
 var isRev = isReversalRule();
 if (isRev) {
  /* v38逆転ルール: 置いた位置のマスを反転する（ブロックがあれば消す／空きマスなら置く）。 */
  var revPlaced = [], erasedCells = [], erasedIdx = [];
  placedCells.forEach(function (c) {
   var i = c[1] * N + c[0];
   if (next[i]) { next[i] = 0; erasedCells.push(c); erasedIdx.push(i); }
   else { next[i] = piece.color; revPlaced.push(c); }
  });
  var remaining = 0;
  for (var ri = 0; ri < next.length; ri++) if (next[ri]) remaining++;
  return {
   board: next, lines: 0, fullRows: [], fullCols: [],
   clearedCells: erasedCells, erasedCells: erasedCells, erasedIdx: erasedIdx, erased: erasedIdx.length,
   placedCells: revPlaced, allClear: remaining === 0, remaining: remaining,
   iceHits: [], iceBroken: [], bombs: [], boomCells: [],
   coinHits: 0, x2Hits: 0, colorHits: {}, rockHits: []
  };
 }
 placedCells.forEach(function (c) {
  var i = c[1] * N + c[0];
  next[i] = piece.color;
 });
 var fullRows = [], fullCols = [], x, y;
 for (y = 0; y < N; y++) { var fr = true; for (x = 0; x < N; x++) if (!next[y * N + x]) { fr = false; break; } if (fr) fullRows.push(y); }
 for (x = 0; x < N; x++) { var fc = true; for (y = 0; y < N; y++) if (!next[y * N + x]) { fc = false; break; } if (fc) fullCols.push(x); }
 var clearedCells = [], seen = {}, lineCells = [];
 fullRows.forEach(function (ry) { for (var cx = 0; cx < N; cx++) { var k = ry * N + cx; lineCells.push([cx, ry]); if (!seen[k]) { seen[k] = 1; clearedCells.push([cx, ry]); } } });
 fullCols.forEach(function (cx2) { for (var cy = 0; cy < N; cy++) { var k2 = cy * N + cx2; lineCells.push([cx2, cy]); if (!seen[k2]) { seen[k2] = 1; clearedCells.push([cx2, cy]); } } });
 var iceHits = [], iceBroken = [], bombs = [], coinHits = 0, x2Hits = 0, colorHits = {}, rockHits = [];
 clearedCells.forEach(function (c) {
  var i = c[1] * N + c[0];
  var v = next[i];
  if (v === CELL_ICE) { next[i] = CELL_ICE2; iceHits.push(i); return; }
  if (v === CELL_ICE2) iceBroken.push(i);
  if (v === CELL_ROCK) { rockHits.push(i); return; }
  next[i] = 0;
  if (v === CELL_BOMB) bombs.push(i);
  else if (v === CELL_COIN) coinHits++;
  else if (v === CELL_X2) x2Hits++;
  else if (v > 0 && v < 10) colorHits[v] = (colorHits[v] || 0) + 1;
 });
 var boomCells = [];
 bombs.forEach(function (i) {
  var bx = i % N, by = Math.floor(i / N);
  for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
   var nx = bx + dx, ny = by + dy;
   if (nx < 0 || nx >= N || ny < 0 || ny >= N) continue;
   var k3 = ny * N + nx;
   if (next[k3]) { next[k3] = 0; boomCells.push([nx, ny]); }
  }
 });
 var allClear = next.every(function (v) { return v === 0; });
 return {
  board: next, lines: fullRows.length + fullCols.length,
  fullRows: fullRows, fullCols: fullCols, clearedCells: clearedCells, allClear: allClear,
  placedCells: placedCells,
  iceHits: iceHits, iceBroken: iceBroken, bombs: bombs, boomCells: boomCells,
  coinHits: coinHits, x2Hits: x2Hits, colorHits: colorHits, rockHits: rockHits
 };
}
function enginePlace(board, piece, gx, gy, sim) {
 if (boardSize() === 8 && typeof E.place === 'function') {
  try {
   var res = E.place(board.slice(), piece.shape, gx, gy, piece.color - 1); /* engine は colorIdx 0始まり */
   var nb = res && (res.board || res.newBoard) ? flatBoard(res.board || res.newBoard, 8) : null;
   /* エンジン結果が自前シミュレーションと食い違う場合はシミュレーションを信じる（演出・スコア整合のため） */
   if (nb && nb.join(',') === sim.board.join(',')) return nb;
  } catch (e) { /* fallthrough */ }
 }
 return sim.board;
}
/* ---- v38: 逆転モード・巨大盤面の配布（本体と同じ D.SHAPES を使う） ---- */
function shapeSizeOf(shape) {
 var cells = shape && shape.cells ? shape.cells : null;
 if (!cells || !cells.length) return 0;
 return cells.length;
}
function reversalBestEraseAt(board, N, shape) {
 var cells = shape && shape.cells ? shape.cells : [];
 if (!cells.length) return 0;
 var minX = 99, minY = 99, maxX = -9, maxY = -9;
 cells.forEach(function (c) { if (c[0] < minX) minX = c[0]; if (c[1] < minY) minY = c[1]; if (c[0] > maxX) maxX = c[0]; if (c[1] > maxY) maxY = c[1]; });
 var w = maxX - minX + 1, h = maxY - minY + 1, best = 0;
 for (var y = 0; y + h <= N; y++) for (var x = 0; x + w <= N; x++) {
  var n = 0;
  for (var i = 0; i < cells.length; i++) if (board[(y + cells[i][1] - minY) * N + (x + cells[i][0] - minX)]) n++;
  if (n > best) best = n;
 }
 return best;
}
function dealReversalTray(board) {
 var N = boardSize();
 var shapes = arr(D.SHAPES).filter(function (s) { return s && s.id && s.cells && s.cells.length; });
 if (!shapes.length) return [];
 var remaining = 0; board.forEach(function (v) { if (v) remaining++; });
 var cands = shapes.map(function (s) { return { shape: s, size: shapeSizeOf(s), best: reversalBestEraseAt(board, N, s) }; });
 var useful = cands.filter(function (c) { return c.best > 0; });
 var pool = (remaining > 0 && useful.length) ? useful : cands;
 var out = [];
 var guard = 0;
 while (out.length < 3 && guard++ < 200) {
  var weights = pool.map(function (c) {
   var w = 1 + c.best * c.best * 2;
   if (remaining > 0 && remaining <= 12) {
    if (c.size <= remaining) w *= 2.2; else w *= 0.35;
    if (c.best === remaining) w *= 3;
   }
   out.forEach(function (o) { if (o.shapeId === c.shape.id) w *= 0.45; });
   return w;
  });
  var total = weights.reduce(function (a, b) { return a + b; }, 0);
  var roll = Math.random() * total, pickC = pool[pool.length - 1];
  for (var i = 0; i < pool.length; i++) { roll -= weights[i]; if (roll <= 0) { pickC = pool[i]; break; } }
  out.push(normalizePiece({ shape: pickC.shape, color: 1 + Math.floor(Math.random() * 9) }));
 }
 return out;
}
function dealGiantTray(board) {
 var N = boardSize();
 var shapes = arr(D.SHAPES).filter(function (s) { return s && s.id && s.cells && s.cells.length; });
 if (!shapes.length) return [];
 function randPiece() { return normalizePiece({ shape: pick(shapes), color: 1 + Math.floor(Math.random() * 9) }); }
 var out = [randPiece(), randPiece(), randPiece()];
 if (!anyPlaceable(board, out)) {
  var placeable = shapes.filter(function (s) { return piecePlaceable(board, normalizePiece({ shape: s, color: 1 })); });
  if (placeable.length) out[0] = normalizePiece({ shape: pick(placeable), color: 1 + Math.floor(Math.random() * 9) });
 }
 return out;
}
/* 描画: BB_ENGINE.renderBoard に統一（おじゃまも灰色ベベルで描く） */
function ownBoardHTML(board) {
 var palette = boardPalette();
 var fxNow = equippedSkinFx();
 var N = boardSize();
 var total = N * N;
 var html = '<div class="board-grid'+ skinEffectClass(equippedSkinId()) +'" data-fx="'+ fxNow.fam +'" style="--bb-n:'+ N +'">';
 for (var i = 0; i < total; i++) {
  var v = board[i];
  if (v === JUNK) html += '<div class="cell filled junk" data-i="'+ i + '"></div>';
  else if (v >= CELL_ICE) html += '<div class="cell filled gim-cell gim-'+ gimmickKind(v) +'" data-i="'+ i + '">'+ gimmickCellHTML(v, i) +'</div>';
  else if (v >0) html += '<div class="cell filled" data-i="'+ i + '" style="--c:'+ esc(palette[(v - 1) % 9]) + '"></div>';
  else html += '<div class="cell" data-i="'+ i + '"></div>';
 }
 return html + '</div>';
}
/* ---- ギミックセルの見た目（絵文字なし・SVGとCSSだけで区別する） ---- */
function gimmickKind(v) {
 if (v === CELL_ICE || v === CELL_ICE2) return 'ice';
 if (v === CELL_BOMB) return 'bomb';
 if (v === CELL_COIN) return 'coin';
 if (v === CELL_X2) return 'x2';
 if (v === CELL_ROCK) return 'rock';
 return 'other';
}
function gimmickCellHTML(v, idx) {
 if (v === CELL_ICE) return '<span class="gim-base"></span><span class="gim-sym">' + ico('ice', 26) + '</span>';
 if (v === CELL_ICE2) return '<span class="gim-base"></span><span class="gim-sym">' + ico('ice', 20) + '</span><span class="gim-crack"></span>';
 if (v === CELL_BOMB) {
  var n = (G && G.bombTurns && G.bombTurns[idx] != null) ? Number(G.bombTurns[idx]) : '';
  return '<span class="gim-base"></span><span class="gim-sym">' + ico('bomb', 24) + '</span>' +
   (n !== '' ? '<b class="gim-num' + (n <= 2 ? ' urgent' : '') + '">' + n + '</b>' : '');
 }
 if (v === CELL_COIN) return '<span class="gim-base"></span><span class="gim-sym">' + ico('coin', 26) + '</span>';
 if (v === CELL_X2) return '<span class="gim-base"></span><b class="gim-x2t">x2</b>';
 if (v === CELL_ROCK) return '<span class="gim-base"></span><span class="gim-sym">' + ico('brick', 24) + '</span><span class="gim-crack"></span>';
 return '';
}
/* エンジン描画のあとに、ギミックマスの見た目を上書きする（毎回呼んでも軽い） */
function paintGimmicks(el, board) {
 if (!el || !board) return;
 var cells = el.querySelectorAll('.bb-cell');
 if (!cells.length) return;
 var painted = el._gimPainted || (el._gimPainted = {});
 var lim = Math.min(64, cells.length, board.length);
 for (var i = 0; i < lim; i++) {
  var v = board[i] | 0;
  var cell = cells[i];
  if (!cell) continue;
  if (v < CELL_ICE) {
   if (painted[i]) {
    painted[i] = 0;
    cell.classList.remove('gim-cell', 'gim-ice', 'gim-bomb', 'gim-coin', 'gim-x2', 'gim-rock');
   }
   continue;
  }
  var kind = gimmickKind(v);
  var mark = v + ':' + (v === CELL_BOMB ? ((G && G.bombTurns && G.bombTurns[i]) || '') : '');
  cell.classList.add('gim-cell', 'gim-' + kind);
  if (painted[i] === mark) continue;
  painted[i] = mark;
  cell.innerHTML = gimmickCellHTML(v, i);
 }
}
function resetBoardEl(el) {
 /* 描画方式を切り替えるときは、エンジンが付けたグリッド用インラインスタイルと
    セルキャッシュを必ず消す。残すと自前グリッドが 8x8 グリッドの1マス目に
    入ってしまい、盤面が左上に小さく縮む（タッチ配置時の不具合の原因） */
 el.innerHTML = '';
 delete el._bbCells;
 delete el._bbSigs;
 delete el._bbLayoutKey;
 el.removeAttribute('style');
 el.classList.remove('bb-board');
}
function renderBoardInto(el, board, mini) {
 if (!el) return;
 var palette = boardPalette();
 var N = boardSize();
 if (typeof E.renderBoard === 'function') {
  try {
   /* エンジン描画は差分更新なので innerHTML を消さない（消すとセルキャッシュと
      実DOMがずれて盤面が消える）。方式が変わった時だけリセットする */
   if (el.dataset.renderMode !== 'engine' || (el.dataset.renderSize && Number(el.dataset.renderSize) !== N)) {
    resetBoardEl(el);
    el.dataset.renderMode = 'engine';
    el.dataset.renderSize = String(N);
   }
   E.renderBoard(el, board.slice(), { mini: !!mini, palette: palette, skin: equippedSkinId(), size: N });
   if (el.children.length > 0) { if (N === 8) paintGimmicks(el, board); return; }
   resetBoardEl(el);
   el.dataset.renderMode = 'own';
  } catch (e) {
   resetBoardEl(el);
   el.dataset.renderMode = 'own';
  }
 } else if (el.dataset.renderMode !== 'own') {
  resetBoardEl(el);
  el.dataset.renderMode = 'own';
 }
 el.innerHTML = ownBoardHTML(board);
}
function ownPieceEl(piece, cell) {
 var palette = skinPalette();
 var el = document.createElement('div');
 el.className = 'piece-el';
 el.style.width = (piece.w * cell) + 'px';
 el.style.height = (piece.h * cell) + 'px';
 piece.cells.forEach(function (c) {
  var b = document.createElement('div');
  b.className = 'blk';
  b.style.left = (c[0] * cell) + 'px';
  b.style.top = (c[1] * cell) + 'px';
  b.style.width = (cell - 2) + 'px';
  b.style.height = (cell - 2) + 'px';
  b.style.setProperty('--c', palette[(piece.color - 1) % 9]);
  if (E && typeof E.blockHTML === 'function') {
   b.innerHTML = E.blockHTML(piece.color - 1, Math.max(8, cell - 2), palette, equippedSkinId());
  }
  el.appendChild(b);
 });
 return el;
}
function pieceEl(piece, cell) {
 if (typeof E.pieceElement === 'function') {
  try {
   var el = E.pieceElement(piece.shape, piece.color - 1, cell, { palette: skinPalette(), skin: equippedSkinId() }); /* colorIdx 0始まり */
   if (el && el.nodeType === 1) return el;
  } catch (e) { /* fallthrough */ }
 }
 return ownPieceEl(piece, cell);
}

/* ================= ゲーム状態 ================= */
var G = null; /* 現在の対局 */
var RANDOM_TURNS_AFTER_CLEAR = 2; /* 全消し（と開始の空盤面）から完全ランダムにするトレイ数 */
/* スコアは気持ちよく大きく伸びるように（旧版の約4倍）。目標値・ミッション・報酬はこの倍率に合わせて調整済み */
var SCORE_PLACE_CELL = 22;   /* 配置1マスあたり（v21で30→22へ少し下方修正） */
var SCORE_PLACE_BONUS = 30;  /* 配置ボーナス（v21で40→30） */
var SCORE_LINE_BASE = 110;   /* ライン1本あたり（v21で150→110） */
var SCORE_LINE_SQ = 52;      /* ライン数の2乗ボーナス（v21で70→52） */
var SCORE_COMBO_STEP = 0.4;  /* コンボ1あたりの倍率アップ（旧0.2） */
var SCORE_ALL_CLEAR = 1900;  /* 全消しボーナス（v21で2500→1900） */
var ONE_BLOCK_GOAL = 15000; /* ワンブロックモードの目標スコア（v21のスコア調整に合わせて20,000→15,000） */
function newSide(name, icon, mods, size) {
 return {
  name: name, icon: icon || 'cube_classic',
  board: emptyBoard(size || 8), tray: null, score: 0, combo: 0, grace: 3,
  pendingJunk: 0, junkCut: mods && mods.junkCut ? mods.junkCut : 0,
  riseCount: 0,
  /* 全消し直後〜2ターンは完全ランダム配布（開始直後も同じ）。 */
  randomTurnsLeft: RANDOM_TURNS_AFTER_CLEAR
 };
}
function startGame(mode, opts) {
 opts = opts || {};
 /* v48: デイリー（デイリーチャレンジ・デイリーカップ）は「ステージ」ではなくデイリーの解放レベルで判定 */
 var reqLvKey = mode;
 if (mode === 'stage' && !opts.daily) reqLvKey = 'stages';
 if (mode === 'stage' && opts.daily) reqLvKey = 'daily';
 if (FEATURE_LEVELS[reqLvKey] && !featureUnlocked(reqLvKey)) {
  audioCall('error');
  openModal('<h2>まだロック中！</h2><p class="center" style="font-weight:800;line-height:1.8">' +
   esc(featureLockText(reqLvKey)) + '<br>いまは Lv.' + (P ? P.level : 1) + '。ソロで遊んでレベルを上げよう！</p>' +
   '<div class="actions"><button class="btn" data-act="modal-close">わかった</button></div>');
  return;
 }
 var fair = (mode === 'local') || (mode === 'online'&& opts.onlineMode === 'gachi');
 var mods = skinMods(fair);
 var ogm = (mode === 'online') ? normalizeOnlineGameMode(opts.onlineGameMode) : '';
 var bsize = (mode === 'giant' || ogm === 'giant') ? 16 : 8;
 G = {
  mode: mode, size: bsize, fair: fair, mods: mods, over: false, paused: false, finished: false, daily: opts.daily || null,
  me: newSide(P.name, (equippedItem('skin') || {}).icon || 'brick', mods, bsize),
  opp: null, linesTotal: 0, placements: 0, bestComboRun: 0, clearsTotal: 0,
  startAt: Date.now(), usedRevive: false, scoreBoost: 1, comboProtect: false,
  targeting: null, stage: opts.stage || null, timeLeft: (mode === 'time' || ogm === 'time') ? 30 : null,
  cpu: opts.cpu || null, online: opts.online || null, onlineMode: opts.onlineMode || null, onlineGameMode: ogm || null,
  /* v44: 日替わりカップ（cup）・ゴースト対戦（ghost） */
  cup: opts.cup || null, ghost: opts.ghost || null, ghostPlan: null, ghostStartAt: null, ghostEvIdx: 0, ghostFrameIdx: -1, ghostDone: false,
  onlineSeed: opts.onlineSeed || '', onlineDailyTrayCount: 0, onlineWinSent: false, battleLog: [],
  local: null, turn: 0, placedThisTurn: 0, clearedThisTurn: false, lastInputAt: Date.now(),
  colorCleared: 0, bombTurns: {}, rainCount: 0, gimBreaks: 0, sentJunk: 0,
  /* v45: キャラクター（スキン）のギア/ガジェット/スタパ/ハイパー */
  charId: equippedSkinId(), hyper: { gauge: 0, turns: 0, need: 100 }, clearStreakForGear: 0
 };
 G.movesLeft = (mode === 'stage' && G.stage) ? Number(G.stage.moves || 30) : null;
 G.timeLimit = (mode === 'stage' && G.stage && G.stage.timeLimit) ? Number(G.stage.timeLimit) : 0;
 G.stageLeft = G.timeLimit || null;
 G.oneShape = opts.oneShape || null;
 G.gadget = fair ? { def: null, left: 0 } : { def: equippedGadget(), left: gadgetCharges() };
 G.hyperOn = !fair && !!charHyperDef(equippedSkinId());
 G.iceTotal = 0; G.iceBroken = 0; G.bombsTotal = 0; G.bombsCleared = 0;
 if (mode === 'stage'&& G.stage) {
  prefillStageBoard(G.me.board, G.stage);
  if (G.me.board.some(function (v) { return v !== 0; })) G.me.randomTurnsLeft = 0;
  G.me.board.forEach(function (v) {
   if (v === CELL_ICE || v === CELL_ICE2) G.iceTotal++;
   if (v === CELL_BOMB) G.bombsTotal++;
  });
 }
 G.me.tray = G.oneShape ? oneBlockTray(G.oneShape) : dealTray(G.me.board, G.me);
 if (mode === 'reversal') {
  /* v38: 逆転モードは満タン盤面（1〜9のブロック）からスタート */
  G.me.board = new Array(64);
  for (var rvi = 0; rvi < 64; rvi++) G.me.board[rvi] = 1 + Math.floor(Math.random() * 9);
  G.me.tray = dealReversalTray(G.me.board);
  track('reversalGames', 1);
 }
 if (opts.cup) track('cupGames', 1);
 if (mode === 'ghost') track('ghostGames', 1);
 /* v45: キャラ別トロフィー（遊ぶたびに少し増える） */
 try { if (!fair) { var cst = charStateOf(equippedSkinId()); cst.trophies = Math.max(0, Number(cst.trophies) || 0) + 1; } } catch (eTr) { /* noop */ }
 if (mode === 'giant') {
  G.me.board = emptyBoard(16);
  G.me.tray = dealGiantTray(G.me.board);
  track('giantGames', 1);
 }
 /* v43: オンライン7モードの初期盤面・配牌（両者で同じシードを使う） */
 if (mode === 'online') {
  var osd = String(G.onlineSeed || '');
  if (ogm === 'reversal') {
   var rngRev = mulberry(hashStr('olrev|' + osd));
   G.me.board = new Array(64);
   for (var rviOl = 0; rviOl < 64; rviOl++) G.me.board[rviOl] = 1 + Math.floor(rngRev() * 9);
   G.me.tray = dealReversalTray(G.me.board);
  } else if (ogm === 'giant') {
   G.me.board = emptyBoard(16);
   G.me.tray = dealGiantTray(G.me.board);
  } else if (ogm === 'oneblock') {
   var shapesOl = arr(D.SHAPES).filter(function (shOl) { return shOl && shOl.id && shOl.cells && shOl.cells.length; });
   var rngOb = mulberry(hashStr('olob|' + osd));
   G.oneShape = shapesOl.length ? shapesOl[Math.floor(rngOb() * shapesOl.length)] : { id: 'single', cells: [[0, 0]] };
   G.me.tray = oneBlockTray(G.oneShape);
  } else if (ogm === 'daily') {
   var dchOl = dailyChallengeFor();
   G.me.board = emptyBoard(8);
   dchOl.cells.forEach(function (cOl) { G.me.board[cOl.i] = cOl.v; });
   dchOl.junk.forEach(function (iOl) { G.me.board[iOl] = JUNK; });
   G.me.randomTurnsLeft = 0;
   G.onlineDailyTrayCount = 0;
   G.me.tray = dealTray(G.me.board, G.me);
  }
 }
 if (mode === 'coop') {
  G.me.tray = dealTray(G.me.board, G.me);
  initCoopGame(opts.coopDiff || 'normal');
 }
 if (mode === 'cpu'&& G.cpu) {
  var cpuPs = cpuPersonaOf(G.cpu);
  var cpuMods = { junkCut: cpuPs.key === 'guard' ? 1 : 0 };
  G.opp = newSide(G.cpu.name, G.cpu.icon || 'robot', cpuMods);
  G.oppCard = cpuOpponentCard(G.cpu);
  G.opp.tray = dealTray(G.opp.board, G.opp);
  G.opp.combo = 0; G.opp.grace = 3; G.opp.cpuMoves = 0;
 }
 if (mode === 'local') {
  var names = opts.names || ['1P', '2P'];
  var p1 = newSide(names[0], 'people', null);
  var p2 = newSide(names[1], 'people', null);
  p1.tray = dealTray(p1.board, p1); p2.tray = dealTray(p2.board, p2);
  G.local = { players: [p1, p2] };
  G.me = p1; G.opp = p2;
 }
 if (mode === 'online') {
  G.opp = newSide(opts.oppName || '対戦相手', 'globe', null);
  G.oppCard = opts.oppCard || null;
 }
 /* v44: ゴースト対戦（非同期1対1）。相手盤面は記録リプレイ（または推定ペース）で動く。通知は一切送らない。 */
 if (mode === 'ghost' && G.ghost) {
  var ghInfo = G.ghost;
  G.opp = newSide(ghInfo.name || 'ゴースト', ghInfo.icon || 'ghost', null, bsize);
  G.opp.tray = [];
  G.oppCard = ghostOpponentCard(ghInfo);
  G.ghostPlan = buildGhostPlan(ghInfo);
 }
 if (mode === 'dungeon') dungeonInit(opts.resume ? P.dungeonSave : null);
 v44GhostRecStart(mode);
 track('games', 1);
 if (mode === 'chaos') track('chaosGames', 1);
 if (mode === 'oneblock') track('oneBlockGames', 1);
 if (mode === 'local') track('localGames', 1);
 if (mode === 'solo') track('soloGames', 1);
 if (mode === 'time') track('timeGames', 1);
 save();
 show('play');
 if (mode === 'coop') startCoopLoop();
 if (mode === 'cpu') { startCpuLoop(); /* v37: クセはVS全画面紹介（showVersusIntro）で案内する */ }
 if (mode === 'dungeon') dungeonOnEnterPlay();
 if (mode === 'time') startTimeLoop();
 if (mode === 'stage' && G.timeLimit > 0) startStageTimer();
 if (mode === 'chaos') chaosStart();
 if (mode === 'online' && ogm === 'chaos') chaosStart();
 if (mode === 'online' && ogm === 'time') startTimeLoop();
 if (mode === 'online') startOnlinePoll();
 if (mode === 'ghost') startGhostLoop();
 if (mode === 'local') setTimeout(function () {
  if (G && G.mode === 'local' && !G.finished) turnCutin(activeSide().name + 'のターン！', G.turn === 0 ? 'p1' : 'p2');
 }, 280);
 updateVersusBgm();
 if (isVersus() && !opts.noIntro) showVersusIntro();
 if (mode === 'stage' && G.stage) {
  setTimeout(function () { if (G && !G.over) maybeShowStageGimmickIntro(G.stage); }, 480);
 }
}
function prefillStageBoard(board, stage) {
 var n = clamp(Number(stage.prefill != null ? stage.prefill : Math.floor(stage.id / 8)), 0, 26);
 var junkN = clamp(Number(stage.junk || 0), 0, 10);
 var gids = stage.gimmicks || stageGimmickIds(stage);
 if (!n && !junkN && !gids.length) return;
 var rng = mulberry(hashStr('stage-'+ stage.id));
 var placed = 0, guard = 0;
 while (placed < n && guard++ < 400) {
  var i = Math.floor(rng() * 64);
  if (!board[i]) { board[i] = 1 + Math.floor(rng() * 9); placed++; }
 }
 /* おじゃまブロックは下段から置く */
 var jplaced = 0;
 guard = 0;
 while (jplaced < junkN && guard++ < 400) {
  var row = 7 - Math.floor(rng() * 3);
  var col = Math.floor(rng() * 8);
  var idx = row * 8 + col;
  if (!board[idx]) { board[idx] = JUNK; jplaced++; }
 }
 /* いきなり揃ったラインは崩す */
 for (var y = 0; y < 8; y++) {
  var full = true;
  for (var x = 0; x < 8; x++) if (!board[y * 8 + x]) full = false;
  if (full) board[y * 8 + Math.floor(rng() * 8)] = 0;
 }
 /* ステージギミックの初期配置 */
 var ids = gids;
 var world = Number(stage.world || Math.ceil((Number(stage.id) || 1) / 30)) || 1;
 function emptyIdx() {
  var list = [];
  for (var i = 0; i < 64; i++) if (!board[i]) list.push(i);
  return list;
 }
 function putCells(value, count) {
  var pool = emptyIdx();
  shuffle(pool, rng);
  for (var i = 0; i < count && i < pool.length; i++) board[pool[i]] = value;
 }
 if (ids.indexOf('ice') >= 0) putCells(CELL_ICE, clamp(2 + Math.floor(world / 2), 2, 7));
 if (ids.indexOf('coin') >= 0) putCells(CELL_COIN, clamp(1 + Math.floor(world / 4), 1, 3));
 if (ids.indexOf('x2') >= 0) putCells(CELL_X2, 1 + (world >= 6 ? 1 : 0));
 if (ids.indexOf('targetColor') >= 0 && stage.goal && stage.goal.type === 'color') {
  var want = clamp(6 + Math.floor(world * 0.8), 6, 16);
  var have = 0;
  for (var bi = 0; bi < 64; bi++) if (board[bi] === stage.goal.color) have++;
  var pool2 = emptyIdx();
  shuffle(pool2, rng);
  for (var pi = 0; pi < pool2.length && have < want; pi++) { board[pool2[pi]] = stage.goal.color; have++; }
 }
 if (ids.indexOf('bomb') >= 0) {
  var pool3 = emptyIdx();
  shuffle(pool3, rng);
  var nb = 1 + (world >= 8 ? 1 : 0);
  for (var ni = 0; ni < nb && ni < pool3.length; ni++) {
   board[pool3[ni]] = CELL_BOMB;
   G.bombTurns[pool3[ni]] = Number(stage.bombMoves || 5);
  }
 }
}
function activeSide() { return G.mode === 'local'? G.local.players[G.turn] : G.me; }
function otherSide() {
 if (G.mode === 'local') return G.local.players[1 - G.turn];
 return G.opp;
}
function isVersus() { return G && (G.mode === 'cpu'|| G.mode === 'local'|| G.mode === 'online'|| G.mode === 'ghost'); }

/* ダメージ・おじゃまモデル（CPU/ローカル/オンライン共通）
  ライン消去 → ダメージ（ライン数とコンボで増加）＋おじゃまセル。
  おじゃまは相手盤面の下段からランダムな空きマスに灰色ブロックとして降る。 */
function attackFor(lines, combo, allClear, mods) {
 /* サバイバル対戦（HP制廃止）: 相手の盤面に送るおじゃまブロックの数。
    2ライン以上・コンボ・全消しでたくさん送れるよう調整（白熱しやすいバランス）。 */
 var base = [0, 4, 10, 17, 25, 34, 44][Math.min(lines, 6)] || 44;
 var damage = Math.round((base + Math.max(0, combo) * 4 + (allClear ? 8 : 0)) * (mods ? mods.damageMul : 1));
 var junk = (lines >= 2 ? (lines - 1) * 2 : 0) + Math.floor(Math.max(0, combo) / 2) + (allClear ? 4 : 0);
 if (mods && mods.junkSendMul && mods.junkSendMul !== 1) junk = Math.round(junk * mods.junkSendMul);
 return { damage: damage, junk: junk };
}
function addBattleLog(text) {
 if (!G) return;
 if (!Array.isArray(G.battleLog)) G.battleLog = [];
 G.battleLog.push(text);
 if (G.battleLog.length > 8) G.battleLog = G.battleLog.slice(-8);
 var el = $('#battleLog');
 if (el) el.innerHTML = G.battleLog.slice(-2).map(function (line) {
  return '<div>'+ esc(line) + '</div>';
 }).join('');
}
function attackLogText(name, lines, combo, atk) {
 return name + ' '+ lines + 'ライン消去'+ (combo > 0 ? '・'+ combo + 'コンボ' : '') +
  '・'+ atk.damage + 'ダメージ'+ (atk.junk ? '・おじゃま'+ atk.junk + '個' : '');
}

function materializeJunk(side, count) {
 /* v27: 空きマス全体からランダムに選んで置く（下段優先をやめて偏りをなくす）。
    さらに、そのマスに置くと縦か横が8マス埋まってラインが揃ってしまうマスは避ける。
    避けきれない分だけは仕方なく置く。HPダメージは無し。 */
 if (!side || !side.board) return 0;
 var board = side.board;
 var need = Math.max(0, Math.floor(Number(count) || 0));
 var jN = Math.round(Math.sqrt(board.length)) || 8;
 var empties = [];
 for (var i0 = 0; i0 < board.length; i0++) if (!board[i0]) empties.push(i0);
 shuffle(empties);
 function completesLine(idx) {
  var r = Math.floor(idx / jN), c = idx % jN;
  var rowFull = true, colFull = true;
  for (var x = 0; x < jN; x++) { if (x !== c && !board[r * jN + x]) { rowFull = false; break; } }
  for (var y = 0; y < jN; y++) { if (y !== r && !board[y * jN + c]) { colFull = false; break; } }
  return rowFull || colFull;
 }
 var placed = 0, deferred = [];
 for (var k = 0; k < empties.length && placed < need; k++) {
  var idx = empties[k];
  if (completesLine(idx)) { deferred.push(idx); continue; }
  board[idx] = JUNK;
  placed++;
 }
 for (var d = 0; d < deferred.length && placed < need; d++) {
  board[deferred[d]] = JUNK;
  placed++;
 }
 return placed;
}
/* 盤面せり上がり: 全体を1段上にずらして最下段をおじゃまブロックで埋める */
function pushJunkRow(side) {
 if (!side || !side.board) return 0;
 var prev = side.board.slice();
 for (var y = 0; y < 7; y++) for (var x = 0; x < 8; x++) side.board[y * 8 + x] = prev[(y + 1) * 8 + x];
 for (var x2 = 0; x2 < 8; x2++) side.board[7 * 8 + x2] = JUNK;
 return 1;
}

/* ================= VS演出・勝敗演出・リザルトのカウントアップ ================= */
/* 対戦開始の「VS」演出。演出OFF・低エフェクトでも盤面は普通に始まる */
function showVersusIntro() {
 if (!G || !isVersus()) return;
 G._intro = true;
 G.paused = true;
 setBgmScene('versusIntro');
 audioCall('vsStart');
 /* v21: カード生成で何か起きてもVS画面で止まらないように、必ず先へ進む */
 var myCard = '', oppCard = '';
 try { myCard = battleCardHTML(battleCardInfoOfSelf(G.mode === 'local' ? { tag: '1P' } : {}), 'vs-me-card'); } catch (e1) { myCard = ''; }
 try { oppCard = battleCardHTML(opponentCardInfo(), 'vs-opp-card'); } catch (e2) { oppCard = ''; }
 /* v37: CPU対戦では相手のクセ（個性）をVS画面のまま全画面＋効果音でしっかり紹介する */
 var cpuQuirk = null;
 try {
  if (G.mode === 'cpu' && G.cpu) {
   var psQ = cpuPersonaOf(G.cpu);
   cpuQuirk = { key: psQ.key, name: psQ.name, desc: psQ.desc, icon: psQ.icon || 'sword' };
  }
 } catch (eQ) { cpuQuirk = null; }
 var root = document.createElement('div');
 root.className = 'vs-intro vs-forced vs-' + (G.mode || 'cpu') + (cpuQuirk ? ' has-quirk' : '');
 root.innerHTML =
  '<div class="vsi-bg"></div>' +
  '<div class="vsi-rays"></div>' +
  '<div class="vsi-cards">' + myCard +
   '<div class="vsi-vs"><span class="vsi-bolt"></span><b>VS</b></div>' +
   oppCard + '</div>' +
  (cpuQuirk ? '<div class="vsi-quirk">' +
    '<div class="vsi-quirk-wrap">' +
     '<div class="vsq-medal" aria-hidden="true">' + ico(cpuQuirk.icon, 42) + '</div>' +
     '<div class="vsq-body"><span class="vsq-kicker">' + ico('target', 14) + '相手のクセ</span>' +
      '<b class="vsq-name">' + esc(cpuQuirk.name) + '</b>' +
      '<p class="vsq-desc">' + esc(cpuQuirk.desc) + '</p></div>' +
     '<div class="gt-player" id="vsQuirkPlayer"></div>' +
    '</div>' +
   '</div>' : '') +
  '<div class="vsi-foot">' + (G.mode === 'cpu' ? esc(G.cpu ? G.cpu.name + 'と対戦！' : 'CPU対戦') : G.mode === 'online' ? 'オンライン対戦スタート' : G.mode === 'ghost' ? esc('ゴースト対戦：' + ((G.ghost && G.ghost.name) || 'ゴースト') + '（非同期・通知なし）') : 'ローカル対戦スタート') + '</div>' +
  '<div class="vsi-skip vsi-forced-note">' + ico('lock', 14) + 'VS演出はスキップできないよ（まもなくスタート）</div>';
 document.body.appendChild(root);
 audioCall('vsClash');
 /* v37: クセの擬似動画（ミニ盤面ループ）。動画の途中でも試合開始時刻が来たら止めて対戦へ進む */
 var vsQuirkCtrl = null;
 if (cpuQuirk) {
  var vsQuirkHost = root.querySelector('#vsQuirkPlayer');
  if (vsQuirkHost) {
   vsQuirkCtrl = mountGimmickTutorial(vsQuirkHost, 'quirk_' + cpuQuirk.key, { mini: true, speed: 1200, loop: true, autoplay: true });
   if (vsQuirkCtrl) gtControllers.push(vsQuirkCtrl);
  }
  setTimeout(function () { audioCall('chaosOpen', 'SSR'); }, 780);
  setTimeout(function () { audioCall('gachaImpact', 0.75); vibrate([30, 30, 60]); }, 1040);
 }
 confetti(40);
 var closed = false;
 function close() {
  if (closed) return;
  closed = true;
  if (vsQuirkCtrl) { try { vsQuirkCtrl.stop(); } catch (eQv) { /* noop */ } }
  try { root.classList.add('out'); } catch (e) { /* noop */ }
  setTimeout(function () { if (root.remove) root.remove(); }, 240);
  if (G) { G._intro = false; G.paused = false; }
  updateVersusBgm();
 }
 /* タップ・キーで閉じない（強制）。CPUのクセ紹介があるときは少し長めに自動で進む */
 var holdMs = cpuQuirk ? 4500 : 2800;
 var failMs = cpuQuirk ? 5200 : 3400;
 setTimeout(close, holdMs);
 /* フェイルセーフ: 何があっても必ずポーズを解除して対戦画面へ */
 setTimeout(function () {
  try { if (root.remove) root.remove(); } catch (eF) { /* noop */ }
  if (G && G._intro) { G._intro = false; G.paused = false; updateVersusBgm(); }
 }, failMs);
 onCleanup(function () { if (vsQuirkCtrl) { try { vsQuirkCtrl.stop(); } catch (eQv) { /* noop */ } } if (root.remove) root.remove(); if (G) { G._intro = false; G.paused = false; } });
}
/* v37: 相手のクセ（個性）を全画面＋Web Audio効果音つきで紹介するオーバーレイ
   ダンジョンの敵登場時など、VS画面以外の対戦開始演出にも使う。 */
function showQuirkIntro(data, opts) {
 opts = opts || {};
 if (!data || !data.quirkName) return;
 var prevPaused = G ? !!G.paused : false;
 if (G) G.paused = true;
 var root = document.createElement('div');
 root.className = 'quirk-intro' + (opts.boss ? ' boss' : '');
 root.id = 'quirkIntro';
 var qiTutKey = data.personaKey ? ('quirk_' + data.personaKey) : '';
 var qiHasTut = !!(qiTutKey && QUIRK_TUTORIALS[qiTutKey]);
 root.innerHTML =
  '<div class="qi-bg" aria-hidden="true"></div>' +
  '<div class="qi-rays" aria-hidden="true"></div>' +
  '<div class="qi-lines" aria-hidden="true"></div>' +
  '<div class="qi-inner">' +
  '<div class="qi-top"><span class="qi-kicker">OPPONENT QUIRK</span><span class="qi-mode">' + esc(opts.kicker || 'クセ紹介') + '</span></div>' +
  '<div class="qi-opp">' +
   '<div class="qi-ava">' + ico(data.icon || 'robot', 60) + '</div>' +
   '<div class="qi-opp-txt"><span class="qi-opp-label">' + esc(opts.roleLabel || 'あいて') + '</span>' +
    '<b class="qi-opp-name">' + esc(data.name || '対戦相手') + '</b>' +
    (opts.sub ? '<span class="qi-opp-sub">' + esc(opts.sub) + '</span>' : '') + '</div>' +
  '</div>' +
  '<div class="qi-band">' +
   '<div class="qi-band-ico" aria-hidden="true">' + ico(data.quirkIcon || 'target', 44) + '</div>' +
   '<div class="qi-band-txt"><span class="qi-band-kicker">クセ</span><div class="qi-quirk-name">' + esc(data.quirkName) + '</div></div>' +
  '</div>' +
  (qiHasTut ? '<div class="qi-video"><div class="gt-player" id="qiPlayer"></div></div>' : '') +
  '<p class="qi-desc">' + esc(data.quirkDesc || '') + '</p>' +
  '<div class="qi-foot"><span class="qi-foot-bar"><i></i></span><span>' + esc(opts.foot || 'このクセをふまえて戦おう！') + '</span></div>' +
  '</div>';
 document.body.appendChild(root);
 var qiCtrl = null;
 if (qiHasTut) {
  var qiHost = root.querySelector('#qiPlayer');
  if (qiHost) { qiCtrl = mountGimmickTutorial(qiHost, qiTutKey, { mini: true, speed: 1200, loop: true, autoplay: true }); if (qiCtrl) gtControllers.push(qiCtrl); }
 }
 audioCall('vsStart');
 setTimeout(function () { audioCall('vsClash'); }, 130);
 setTimeout(function () { audioCall('chaosOpen', 'SSR'); }, 520);
 setTimeout(function () { audioCall('gachaImpact', 0.75); }, 780);
 if (opts.boss) { try { vibrate([60, 40, 120]); } catch (eV) { /* noop */ } setTimeout(function () { try { flashScreen(); } catch (eF) { /* noop */ } }, 760); }
 function closeQ() {
  if (!root.parentNode) return;
  if (qiCtrl) { try { qiCtrl.stop(); } catch (eQs) { /* noop */ } }
  root.classList.add('out');
  if (G) G.paused = prevPaused;
  setTimeout(function () { if (root.parentNode) root.parentNode.removeChild(root); }, 240);
 }
 setTimeout(closeQ, opts.life || 3000);
}
/* 勝った時・負けた時の全画面演出（短く・軽く） */
function matchResultFx(won) {
 if (effectScale() === 0) return;
 var el = document.createElement('div');
 el.className = 'match-fx ' + (won ? 'win' : 'lose');
 el.innerHTML = '<div class="mf-rays"></div><div class="mf-burst"></div>' +
  '<div class="mf-text"><b>' + (won ? 'WIN' : 'LOSE') + '</b><span>' + (won ? '勝利！' : '敗北…') + '</span></div>';
 document.body.appendChild(el);
 audioCall(won ? 'winJingle' : 'loseSting');
 setTimeout(function () { if (el.remove) el.remove(); }, 1800);
}
/* コイン・エメラルド・経験値のカウントアップ＋経験値ゲージ */
function rewardAnimHTML(reward) {
 reward = reward || {};
 var need = expForLevel(P.level);
 var pct = clamp(P.exp / need * 100, 0, 100);
 return '<div class="reward-anim">' +
  '<div class="rw-line">' +
   '<span class="rw rw-coin">' + coinIco(24) + '<b data-count="' + Math.floor(reward.coin || 0) + '">0</b></span>' +
   (reward.gem ? '<span class="rw rw-gem">' + gemIco(24) + '<b data-count="' + Math.floor(reward.gem || 0) + '">0</b></span>' : '') +
   (reward.exp ? '<span class="rw rw-exp">' + ico('chart', 22) + '<b data-count="' + Math.floor(reward.exp || 0) + '">0</b><small>EXP</small></span>' : '') +
  '</div>' +
  '<div class="exp-gauge"><span class="eg-lv">Lv.' + P.level + '</span>' +
   '<div class="progress eg-bar"><i data-to="' + pct.toFixed(1) + '"></i></div>' +
   '<span class="eg-num">' + fmt(P.exp) + '/' + fmt(need) + '</span></div>' +
  (reward.firstBonus ? '<div class="rv-first-bonus rv-in">' + ico('gift', 16) + '<b>初プレイボーナス！</b><span>' + esc(reward.firstBonus.name || '新キャラ') + ' で初めて遊んだ → コイン+' + fmt(reward.firstBonus.coin) + '・EXP+' + fmt(reward.firstBonus.exp) + '</span></div>' : '') +
  (reward.mastery ? '<div class="rv-mastery rv-in">' + charMasteryBadgeSVG(reward.mastery.after.key ? CHAR_MASTERY_RANKS[reward.mastery.after.index] : CHAR_MASTERY_RANKS[0], 24) +
    '<span class="rv-mst-txt"><b>' + esc(reward.mastery.name || 'キャラ') + ' マスタリー +' + fmt(reward.mastery.gain) + 'XP</b>' +
    '<small>' + esc(reward.mastery.before.name) + ' → ' + esc(reward.mastery.after.name) + (reward.mastery.rankUp ? '（ランクアップ！）' : '') + '・' + fmt(reward.mastery.after.xp) + 'XP</small>' +
    '<i class="mst-bar"><em style="width:' + reward.mastery.after.pct + '%"></em></i></span></div>' : '') +
  '</div>';
}
function startResultAnims() {
 var root = $('#modalRoot');
 if (!root) return;
 var modal = root.querySelector('.modal') || root.firstElementChild || root;
 try { modal.classList.add('result-modal'); } catch (e0) { /* noop */ }
 /* 1) タイトル・スコア・行を上から順にポンポン出す */
 var seq = modal.querySelectorAll('[data-rv]');
 if (!seq.length) {
  seq = modal.querySelectorAll('h2, .result-score, .rv-stamp, .rv-row, p, .reward-anim, .actions');
 }
 Array.prototype.forEach.call(seq, function (el, i) {
  el.style.animationDelay = (40 + i * 95) + 'ms';
  el.classList.add('rv-in');
 });
 /* 2) スコアは行ごとに出てきたあと、光りながらカウントアップ */
 var nodes = root.querySelectorAll('[data-count]');
 Array.prototype.forEach.call(nodes, function (el, i) {
  var to = Number(el.getAttribute('data-count')) || 0;
  var delay = 260 + i * 150;
  var dur = 620 + Math.min(500, to * 2);
  el.textContent = '0';
  el.classList.add('rv-count');
  setTimeout(function () {
   var t0 = null;
   function step(ts) {
    if (!t0) t0 = ts;
    var k = Math.min(1, (ts - t0) / dur);
    var eased = 1 - Math.pow(1 - k, 3);
    el.textContent = fmt(Math.round(to * eased));
    if (k < 1 && document.body.contains(el)) requestAnimationFrame(step);
    else if (k >= 1) { el.classList.remove('rv-count'); el.classList.add('rv-count-done'); }
   }
   requestAnimationFrame(step);
   if (to > 0) audioCall('countTick', i + 1);
  }, delay);
 });
 /* 3) 経験値ゲージ */
 var bars = root.querySelectorAll('.eg-bar i[data-to]');
 Array.prototype.forEach.call(bars, function (bar, i) {
  var to = bar.getAttribute('data-to') || '0';
  bar.style.width = '0%';
  setTimeout(function () {
   bar.style.width = to + '%';
   bar.classList.add('eg-glow');
   audioCall('expGauge');
  }, 420 + i * 120);
 });
 /* 4) レート変動やボーナスの行もふわっと入れる */
 var extras = modal.querySelectorAll('.rv-extra');
 Array.prototype.forEach.call(extras, function (el, i) {
  el.style.animationDelay = (520 + i * 120) + 'ms';
  el.classList.add('rv-in');
 });
}

/* ================= CPUトーナメント（ランキング前後5位から8人） ================= */
var TN = null;
var TOURNEY_DIFFS = {
 easy:   { key: 'easy', label: 'かんたん', icon: 'leaf', color: '#7ac74f', ratingOffset: -70, gain: [4, 6, 10], prizeCoin: 400, prizeGem: 2, desc: 'やさしい相手が多め。はじめてのトーナメントにぴったり。' },
 normal: { key: 'normal', label: 'ふつう', icon: 'sword', color: '#2f9be8', ratingOffset: 0, gain: [6, 10, 20], prizeCoin: 700, prizeGem: 4, desc: '実力が近い相手とガチンコ勝負！' },
 hard:   { key: 'hard', label: 'むずかしい', icon: 'flame', color: '#8b3fe8', ratingOffset: 90, gain: [8, 14, 26], prizeCoin: 1100, prizeGem: 6, desc: '格上の強敵ぞろい。勝てば報酬もデカい！' },
 oni:    { key: 'oni', label: '鬼', icon: 'ogre', color: '#e83a2a', ratingOffset: 200, gain: [12, 20, 36], prizeCoin: 1800, prizeGem: 10, desc: '最強クラスに挑戦！勝てたら伝説だ。' }
};
function tourneyBuild(diffKey) {
 var diff = TOURNEY_DIFFS[diffKey] || TOURNEY_DIFFS.normal;
 var chars = cpuChars();
 var target = Number(P.rating || 1000) + diff.ratingOffset;
 var sorted = chars.slice().sort(function (a, b) {
  return Math.abs(cpuRatingOf(a) - target) - Math.abs(cpuRatingOf(b) - target);
 }).slice(0, 14);
 var picks = shuffle(sorted.slice()).slice(0, 7);
 var myEntry = { id: 'me', name: P.name, icon: (equippedItem('skin') || {}).icon || 'brick', rating: P.rating, isMe: true, cpu: null };
 var players = shuffle([myEntry].concat(picks.map(function (c) {
  return { cpu: c, name: c.name, icon: c.icon || 'robot', rating: cpuRatingOf(c), tier: c.tier, no: c.no, isMe: false };
 })));
 var entries = players.map(function (p) {
  if (p.isMe) return p;
  var c = p.cpu || null;
  return {
   id: 'cpu_' + (c ? c.no : p.name), name: p.name, icon: p.icon || 'robot',
   rating: p.rating, tier: c ? c.tier : '', no: c ? c.no : 0, cpu: c, isMe: false
  };
 });
 var rounds = [];
 var first = [];
 for (var i = 0; i < 8; i += 2) first.push({ a: entries[i], b: entries[i + 1], winner: null });
 rounds.push(first);
 for (var r = 0; r < 2; r++) {
  var prev = rounds[r], next = [];
  for (var m = 0; m < prev.length; m += 2) next.push({ a: null, b: null, winner: null });
  rounds.push(next);
 }
 var higher = chars.filter(function (c) { return cpuRatingOf(c) > Number(P.rating || 0); }).length;
 TN = { entries: entries, rounds: rounds, round: 0, done: false, lost: false, champ: false, myRank: higher + 1, leagueSize: chars.length + 1, prizeTaken: false, diffKey: diff.key, diff: diff };
 saveTourneyState();
}
function tourneyMyMatch() {
 if (!TN || TN.done) return null;
 var rd = TN.rounds[TN.round];
 if (!rd) return null;
 for (var i = 0; i < rd.length; i++) {
  if ((rd[i].a && rd[i].a.isMe) || (rd[i].b && rd[i].b.isMe)) return { match: rd[i], index: i };
 }
 return null;
}
function tourneyOpponent() {
 var mm = tourneyMyMatch();
 if (!mm) return null;
 var m = mm.match;
 return m.a && m.a.isMe ? m.b : m.a;
}
function tourneySimMatch(m) {
 if (!m || m.winner || !m.a || !m.b) return;
 var ra = m.a.isMe ? P.rating : m.a.rating;
 var rb = m.b.isMe ? P.rating : m.b.rating;
 var sa = ra + Math.random() * 160;
 var sb = rb + Math.random() * 160;
 m.winner = sa >= sb ? m.a : m.b;
}
function tourneyFillNextRound() {
 var rd = TN.rounds[TN.round];
 var next = TN.rounds[TN.round + 1];
 if (!next) return;
 for (var i = 0; i < rd.length; i++) {
  var m = rd[i];
  if (!m.winner) return; /* まだ全部決まっていない */
  var slot = next[Math.floor(i / 2)];
  if (i % 2 === 0) slot.a = m.winner; else slot.b = m.winner;
 }
}
function tourneyAutoResolve() {
 /* 自分の試合以外を決着させる */
 var rd = TN.rounds[TN.round];
 rd.forEach(function (m) {
  if (m.winner) return;
  if ((m.a && m.a.isMe) || (m.b && m.b.isMe)) return;
  tourneySimMatch(m);
 });
}
function tourneyStart() {
 TN = null;
 openModal('<h2>' + ico('trophy', 24) + 'トーナメント難易度をえらぶ</h2>' +
  '<p class="center muted" style="font-weight:800;line-height:1.6">難易度によって対戦相手の強さ・レート報酬・優勝ボーナスが変わるよ！</p>' +
  '<div class="tourney-diffs">' + Object.keys(TOURNEY_DIFFS).map(function (k) {
   var df = TOURNEY_DIFFS[k];
   return '<button class="tourney-diff-btn" data-act="tourney-go" data-arg="' + df.key + '" style="--td-col:' + df.color + '">' +
    '<span class="td-ico">' + ico(df.icon, 26) + '</span>' +
    '<span class="td-main"><b>' + esc(df.label) + '</b><small>' + esc(df.desc) + '</small>' +
    '<small class="td-prize">優勝ボーナス：コイン' + fmt(df.prizeCoin) + '・エメラルド' + fmt(df.prizeGem) + '／レート +' + df.gain.join('・+') + '</small></span></button>';
  }).join('') + '</div>' +
  '<div class="actions"><button class="btn ghost" data-act="modal-close">やめる</button></div>');
}
function startTourneyWithDiff(diffKey) {
 closeModal(true);
 tourneyBuild(diffKey);
 audioCall('uiConfirm');
 setBgmScene('tournament');
 show('tournament');
}
function renderTournament() {
 if (!TN) return renderVersusMenu();
 var html = topbar(ico('trophy', 26) + 'CPUトーナメント');
 var opp = tourneyOpponent();
 html += '<div class="tn-head">' +
  '<div class="tn-rank">現在 <b>' + TN.myRank + '位</b> / 全' + TN.leagueSize + '人中<br><small>難易度：<b>' + esc(TN.diff ? TN.diff.label : 'ふつう') + '</b>・8人トーナメント</small></div>' +
  '<div class="tn-rating">' + ico('medal', 20) + esc(rankOf(P.rating)) + ' ' + fmt(P.rating) + '</div></div>';
 var ROUND_NAMES = ['1回戦', '準決勝', '決勝'];
 html += '<div class="tn-bracket">';
 TN.rounds.forEach(function (rd, ri) {
  html += '<div class="tn-round' + (ri === TN.round && !TN.done ? ' now' : '') + '"><div class="tn-round-head">' + ROUND_NAMES[ri] + '</div>';
  rd.forEach(function (m, mi) {
   function side(entry, win) {
    if (!entry) return '<div class="tn-slot empty">' + (ri === 0 ? '?' : '未定') + '</div>';
    var isWinner = m.winner === entry;
    var isMine = entry.isMe;
    return '<div class="tn-slot' + (isWinner ? ' win' : (m.winner ? ' out' : '')) + (isMine ? ' me' : '') + '">' +
     '<span class="tn-ico">' + ico(entry.icon || 'robot', 18) + '</span>' +
     '<span class="tn-name">' + esc(entry.name) + '</span>' +
     '<span class="tn-rate">' + fmt(entry.rating) + '</span>' +
     (entry.tier ? '<span class="tn-tier">' + esc(entry.tier) + '</span>' : '') + '</div>';
   }
   html += '<div class="tn-match' + (m.a && m.a.isMe || m.b && m.b.isMe ? ' mine' : '') + '">' + side(m.a) + side(m.b) + '</div>';
  });
  html += '</div>';
 });
 html += '</div>';
 var rdName = ['1回戦', '準決勝', '決勝'][TN.round] || '決勝';
 if (TN.done) {
  html += '<div class="tn-result ' + (TN.champ ? 'champ' : 'out') + '">' +
   '<div class="tnr-title">' + (TN.champ ? 'トーナメント優勝！' : 'トーナメント敗退') + '</div>' +
   '<div class="tnr-sub">' + (TN.champ ? '前後5位の中での頂点に立ったよ。報酬を受け取った！' : (rdName + 'で敗退… もう一度挑戦してみよう')) + '</div>' +
   '<div class="actions"><button class="btn big green" data-act="tourney-start">もう一度トーナメント</button>' +
   '<button class="btn ghost" data-act="nav" data-arg="home">ホームへ</button></div></div>';
 } else if (opp) {
  html += '<div class="tn-next"><div class="tnn-main"><div class="tnn-title">' + rdName + 'の相手</div>' +
   '<div class="tnn-name">' + ico(opp.icon || 'robot', 22) + esc(opp.name) + '<span class="tnn-tier">' + esc(opp.tier) + '・強さ' + opp.no + '</span></div>' +
   '<div class="tnn-sub">レート ' + fmt(opp.rating) + (opp.cpu ? '／勝利報酬 ' + fmt(opp.cpu.reward.coin) + 'コイン' : '') + '</div></div>' +
   '<button class="btn big red" data-act="tourney-fight">対戦する</button></div>';
  html += '<p class="tn-note">勝利でレート+' + tourneyRatingGain(TN.round) + '。3連勝で優勝ボーナス（コイン' + fmt(TN.diff ? TN.diff.prizeCoin : 700) + '・エメラルド' + fmt(TN.diff ? TN.diff.prizeGem : 4) + '）。</p>';
 } else {
  html += '<div class="tn-next"><div class="tnn-main"><div class="tnn-title">' + rdName + 'の結果待ち…</div></div>' +
   '<button class="btn" data-act="nav" data-arg="tournament">表示を更新</button></div>';
 }
 return html;
}
function tourneyRatingGain(round) {
 var g = (TN && TN.diff && TN.diff.gain) ? TN.diff.gain : [6, 10, 20];
 return g[round] != null ? g[round] : 10;
}
function tourneyStartFight() {
 var opp = tourneyOpponent();
 if (!opp || TN.done) { toast('次の相手が見つからないよ'); return; }
 if (!opp.cpu) { toast('相手のデータが読めなかったよ'); return; }
 closeModal(true);
 startGame('cpu', { cpu: opp.cpu });
 if (G) G.tourney = true;
}

function tourneyAfterMatch(won) {
 if (!TN) return;
 var mm = tourneyMyMatch();
 if (!mm) return;
 var m = mm.match;
 m.winner = won ? (m.a.isMe ? m.a : m.b) : (m.a.isMe ? m.b : m.a);
 /* 自分の勝ちでレート、優勝でボーナス */
 if (won) {
  P.rating = Math.max(0, Number(P.rating || 0) + tourneyRatingGain(TN.round));
 }
 tourneyAutoResolve();
 var isFinal = TN.round >= 2;
 if (won && isFinal) {
  TN.done = true; TN.champ = true;
  if (!TN.prizeTaken) {
   TN.prizeTaken = true;
   grant({ coin: (TN.diff ? TN.diff.prizeCoin : 700), gem: (TN.diff ? TN.diff.prizeGem : 4), exp: 40 }, { silent: true });
  }
 } else if (won) {
  tourneyFillNextRound();
  TN.round += 1;
 } else {
  TN.done = true; TN.lost = true;
 }
 save();
 var rdName = ['1回戦', '準決勝', '決勝'][TN.round] || '決勝';
 matchResultFx(!!won);
 setBgmScene('lobby');
 var head = won ? (isFinal ? 'トーナメント優勝！' : rdName + ' 勝利！') : rdName + ' 敗退…';
 var sub = won
  ? (isFinal ? '3連勝で頂点！優勝ボーナスを受け取ったよ。' : '次の' + (['1回戦', '準決勝', '決勝'][TN.round] || '決勝') + 'へ進んだよ。')
  : '今回はここまで。もう一度挑戦できるよ。';
 openModal('<h2>' + head + '</h2>' +
  '<p class="center" style="font-weight:800;line-height:1.85">' + esc(sub) + '<br>' +
  'スコア ' + fmt(G.me.score) + '　相手 ' + fmt(G.opp ? G.opp.score : 0) + '　レート ' + fmt(P.rating) +
  (won ? '（+' + tourneyRatingGain(isFinal ? TN.round : TN.round - 1) + '）' : '') + '</p>' +
  (TN.champ ? rewardAnimHTML({ coin: (TN.diff ? TN.diff.prizeCoin : 700), gem: (TN.diff ? TN.diff.prizeGem : 4), exp: 40 }) : '') +
  '<div class="actions">' +
  (TN.done ? '<button class="btn big green" data-act="nav" data-arg="tournament">トーナメント表を見る</button>'
   : '<button class="btn big red" data-act="tourney-next">次の相手へ</button>') +
  '<button class="btn ghost" data-act="nav" data-arg="home">ホーム</button></div>', { sticky: true });
 startResultAnims();
}
function saveTourneyState() {
 try { P.tourney = TN ? { myRank: TN.myRank, at: Date.now() } : null; save(); } catch (e) { /* noop */ }
}

/* ================= カオスモード（30秒ごとに特殊効果） ================= */
var CHAOS_INTERVAL = 30;
var CHAOS_CSS = ['dark','spotlight','fog','blink','shake','tilt','flipH','flipV','rot90','colorLock','colorShuffle'];
function chaosOps() {
 return (G && G.chaos && G.chaos.active && G.chaos.until > Date.now()) ? (G.chaos.active.ops || {}) : {};
}
function clearChaosCss() {
 try { CHAOS_CSS.forEach(function (c) { document.body.classList.remove('chaos-' + c); }); } catch (e) { /* noop */ }
}
function applyChaosCss(ops) {
 clearChaosCss();
 if (!ops) return;
 try {
  CHAOS_CSS.forEach(function (c) { if (ops[c]) document.body.classList.add('chaos-' + c); });
 } catch (e) { /* noop */ }
}
var chaosSkipNextAuto = false;
function chaosStart() {
 G.chaos = { next: CHAOS_INTERVAL, active: null, until: 0, history: [], count: 0 };
 clearChaosCss();
 startChaosLoop();
 setTimeout(function () {
  if (G && playRuleMode() === 'chaos' && !chaosSkipNextAuto) chaosActivate();
  chaosSkipNextAuto = false;
 }, 1200);
}
function startChaosLoop() {
 var last = Date.now();
 var timer = setInterval(function () {
  if (!G || playRuleMode() !== 'chaos' || G.over) { clearInterval(timer); clearChaosCss(); return; }
  var now = Date.now();
  var dt = (now - last) / 1000;
  last = now;
  if (G.paused || (document.hidden)) return;
  var ops = chaosOps();
  /* 時止め中はカウントを進めない */
  if (!(ops.freeze && G.chaos.active)) G.chaos.next -= dt;
  if (G.chaos.active && G.chaos.until <= now) {
   G.chaos.active = null;
   applyChaosCss({});
   updateChaosHud();
  }
  if (G.chaos.next <= 0) chaosActivate();
  updateChaosHud();
 }, 250);
 onCleanup(function () { clearInterval(timer); clearChaosCss(); });
}
function chaosPick() {
 var list = arr(D.CHAOS_EFFECTS);
 if (!list.length) return null;
 var hist = (G.chaos.history || []).slice(-3);
 var pool = list.filter(function (e) { return hist.indexOf(e.id) < 0; });
 if (!pool.length) pool = list;
 return pick(pool);
}
function chaosActivate() {
 if (!G || playRuleMode() !== 'chaos' || G.over) return;
 var eff = chaosPick();
 if (!eff) return;
 G.chaos.active = eff;
 G.chaos.count = (G.chaos.count || 0) + 1;
 G.chaos.until = eff.dur > 0 ? Date.now() + eff.dur * 1000 : Date.now() + 2600;
 G.chaos.next = Number(eff.ops && eff.ops.nextIn ? eff.ops.nextIn : CHAOS_INTERVAL);
 G.chaos.history = (G.chaos.history || []).concat([eff.id]).slice(-6);
 chaosInstant(eff);
 applyChaosCss(eff.ops || {});
 chaosCutin(eff);
 audioCall('chaosHit', eff.kind);
 vibrate(eff.kind === 'bad' ? [40, 30, 60] : [20, 20, 30]);
 updateChaosHud();
 updateBoardUI(); updateTrayUI();
}
function chaosInstant(eff) {
 var ops = eff.ops || {};
 var side = G.me;
 if (ops.comboReset) { side.combo = 0; side.grace = 3; }
 if (ops.clearJunk) side.board = side.board.map(function (v) { return v === JUNK ? 0 : v; });
 if (ops.junkToColor) side.board = side.board.map(function (v) { return v === JUNK ? 1 + Math.floor(Math.random() * 9) : v; });
 if (ops.clearAll) side.board = side.board.map(function () { return 0; });
 else if (ops.clearHalf) {
  var filled = [];
  side.board.forEach(function (v, i) { if (v) filled.push(i); });
  shuffle(filled);
  filled.slice(0, Math.ceil(filled.length * 0.5)).forEach(function (i) { side.board[i] = 0; });
 }
 if (ops.clearRows) {
  for (var r = 0; r < ops.clearRows; r++) {
   var ry = Math.floor(Math.random() * 8);
   for (var x = 0; x < 8; x++) side.board[ry * 8 + x] = 0;
  }
 }
 if (ops.clearCols) {
  for (var c = 0; c < ops.clearCols; c++) {
   var cx = Math.floor(Math.random() * 8);
   for (var y = 0; y < 8; y++) side.board[y * 8 + cx] = 0;
  }
 }
 if (ops.clearCorners) {
  [[0, 0], [0, 1], [1, 0], [1, 1], [6, 0], [7, 0], [6, 1], [7, 1],
   [0, 6], [1, 6], [0, 7], [1, 7], [6, 6], [7, 6], [6, 7], [7, 7]].forEach(function (c) {
   side.board[c[1] * 8 + c[0]] = 0;
  });
 }
 if (ops.junkRow) {
  for (var jr = 0; jr < ops.junkRow; jr++) {
   var row = 7 - jr;
   for (var jx = 0; jx < 8; jx++) if (!side.board[row * 8 + jx]) side.board[row * 8 + jx] = JUNK;
  }
 }
 if (ops.junkCol) {
  var jc = Math.floor(Math.random() * 8);
  for (var jy = 0; jy < 8; jy++) if (!side.board[jy * 8 + jc]) side.board[jy * 8 + jc] = JUNK;
 }
 if (ops.junkScatter) {
  var empties = [];
  side.board.forEach(function (v, i) { if (!v) empties.push(i); });
  shuffle(empties);
  empties.slice(0, ops.junkScatter).forEach(function (i) { side.board[i] = JUNK; });
 }
 if (ops.fillRandom) {
  var blanks = [];
  side.board.forEach(function (v, i) { if (!v) blanks.push(i); });
  shuffle(blanks);
  blanks.slice(0, ops.fillRandom).forEach(function (i) { side.board[i] = 1 + Math.floor(Math.random() * 9); });
 }
 if (ops.coins) { P.coins += ops.coins; track('coinsEarned', ops.coins); toast('カオスボーナス コイン+' + fmt(ops.coins)); }
 if (ops.gems) { P.gems += ops.gems; track('gemsEarned', ops.gems); toast('カオスボーナス エメラルド+' + ops.gems); }
 if (ops.redeal) {
  side.tray = G.oneShape ? oneBlockTray(G.oneShape) : dealTray(side.board, side);
  G._trayPop = true;
 }
 /* 盤面が変わったので詰み確認 */
 if (!anyPlaceable(side.board, side.tray || [])) {
  side.tray = dealTray(side.board, side);
 }
 save();
}
function updateChaosHud() {
 var el = $('#chaosHud');
 if (!el || !G || playRuleMode() !== 'chaos') return;
 var active = G.chaos && G.chaos.active && G.chaos.until > Date.now() ? G.chaos.active : null;
 var sec = Math.max(0, Math.ceil(G.chaos ? G.chaos.next : 0));
 var left = active ? Math.max(0, (G.chaos.until - Date.now()) / 1000) : 0;
 /* 表示される秒・効果が変わったときだけ再構築する（250msループ対策） */
 var hudKey = (active ? active.id + '|' + active.name + '|' + active.desc + '|' + active.kind + '|' + (active.dur > 0 ? Math.round(left) : '') : 'wait') + '|' + sec;
 if (el._chaosHudKey === hudKey) return;
 el._chaosHudKey = hudKey;
 el.className = 'chaos-hud' + (active ? ' active kind-' + active.kind : '');
 el.innerHTML = '<div class="ch-top"><span class="ch-now">' +
  (active ? ico('sparkle', 17) + '<b>' + esc(active.name) + '</b><small>' + esc(active.desc) + '</small>' +
   (active.dur > 0 ? '<span class="ch-left">あと' + left.toFixed(0) + '秒</span>' : '')
   : 'カオス待機中') +
  '</span><span class="ch-next">次のカオスまで <b>' + sec + '</b>秒</span></div>';
}
function chaosCutin(eff) {
 var el = document.createElement('div');
 el.className = 'chaos-cutin kind-' + eff.kind;
 el.innerHTML = '<span class="cc-kind">' + (eff.kind === 'good' ? 'ラッキー' : eff.kind === 'bad' ? 'ピンチ' : 'カオス') + '</span>' +
  '<b>' + esc(eff.name) + '</b><span class="cc-desc">' + esc(eff.desc) + '</span>';
 document.body.appendChild(el);
 audioCall('chaosSting', eff.kind);
 setTimeout(function () { if (el.remove) el.remove(); }, 2300);
}
function chaosGameOver() {
 if (!G.cup) P.chaosSave = null;
 if (G.finished) return;
 G.over = true; G.finished = true;
 stopDrag();
 updateBest();
 recordScoreHistory('chaos', G.me.score);
 v44RunEnded('chaos', G.me.score);
 track('chaosGames', 1);
 P.stats.chaosBest = Math.max(Number(P.stats.chaosBest || 0), G.me.score);
 var reward = finishRewards(Math.floor(G.me.score / 120) + 20, G.me.score >= 16000 ? 2 : 0, 20 + Math.floor(G.me.score / 480));
 save();
 audioCall('dryFire');
 vibrate([100, 60, 140]);
 setBgmScene('home');
 var chaosBody = resultModalHTML({
  title: 'カオスモード終了',
  rowsBefore: '<div class="rv-row">発動したカオス ' + (G.chaos ? G.chaos.count : 0) + '回・最大コンボ ' + G.bestComboRun + '・ライン ' + G.linesTotal + '</div>',
  score: G.me.score, reward: reward,
  actions: '<button class="btn big" data-act="play-chaos">もう一回カオス</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホーム</button>'
 });
 showVerdict('finish', { label: 'GAME OVER', sub: 'カオス終了！', detail: 'カオス' + (G.chaos ? G.chaos.count : 0) + '回発動', onDone: function () {
  openModal(chaosBody, { sticky: true });
  startResultAnims();
 } });
}

/* ================= ワンブロックモード（ルーレットで1種類に決定） ================= */
var SHAPE_NAMES = {
 single: '1マス', domino_h: '2マス横', domino_v: '2マス縦',
 line3_h: '3マス横', line3_v: '3マス縦', line4_h: '4マス横', line4_v: '4マス縦',
 line5_h: '5マス横', line5_v: '5マス縦',
 square2: '2x2スクエア', rect3x2: '3x2ブロック', rect2x3: '2x3ブロック', square3: '3x3ブロック',
 corner_a: '小L字A', corner_b: '小L字B', corner_c: '小L字C', corner_d: '小L字D',
 bigL_a: '大L字A', bigL_b: '大L字B', bigL_c: '大L字C', bigL_d: '大L字D',
 midL_a: 'L字A', midL_b: 'L字B', midL_c: 'L字C', midL_d: 'L字D',
 midJ_a: 'J字A', midJ_b: 'J字B', midJ_c: 'J字C', midJ_d: 'J字D',
 tee_a: 'T字A', tee_b: 'T字B', tee_c: 'T字C', tee_d: 'T字D',
 zig_h_a: 'S字横', zig_h_b: 'Z字横', zig_v_a: 'S字縦', zig_v_b: 'Z字縦'
};
function shapeLabel(shape) {
 if (!shape) return '';
 return SHAPE_NAMES[shape.id] || (shape.cells ? shape.cells.length + 'マス' : '');
}
function oneBlockTray(shape) {
 var out = [];
 for (var i = 0; i < 3; i++) out.push(normalizePiece({ shape: shape, color: 1 + Math.floor(Math.random() * 9) }));
 return out;
}
/* 形をコンテナに描く（pieceEl はDOM要素を返すので appendChild で入れる） */
function mountShape(container, shape, size) {
 if (!container || !shape) return;
 var p = normalizePiece({ shape: shape, color: 1 + Math.floor(Math.random() * 9) });
 container.innerHTML = '';
 try { container.appendChild(pieceEl(p, size || 22)); } catch (e) { /* noop */ }
}
function oneBlockRoulette(onDone) {
 initAudio();
 setBgmScene('roulette');
 var shapes = arr(D.SHAPES).slice();
 var chosen = pick(shapes);
 var root = document.createElement('div');
 root.className = 'roulette-fx';
 root.innerHTML = '<div class="rl-bg"></div>' +
  '<div class="rl-title">ワンブロックモード</div>' +
  '<div class="rl-stage"><div class="rl-shape" id="rlShape"></div><div class="rl-ring"></div></div>' +
  '<div class="rl-name" id="rlName">…</div>' +
  '<div class="rl-hint">このブロックだけでどこまでいける？</div>' +
  '<div class="rl-lights" aria-hidden="true">' + (function () { var o = ''; for (var i = 0; i < 12; i++) o += '<i style="--i:' + i + '"></i>'; return o; })() + '</div>';
 document.body.appendChild(root);
 var shapeEl = $('#rlShape', root), nameEl = $('#rlName', root);
 var idx = Math.floor(Math.random() * shapes.length);
 var delay = 55, elapsed = 0, done = false;
 function tick() {
  if (done) return;
  var s = shapes[idx % shapes.length];
  mountShape(shapeEl, s, 26);
  if (nameEl) nameEl.textContent = shapeLabel(s);
  audioCall('rouletteTick', elapsed);
  idx++;
  elapsed += delay;
  if (elapsed > 1500) delay = Math.min(430, delay * 1.19);
  if (delay >= 430 && elapsed > 2600) { land(); return; }
  setTimeout(tick, delay);
 }
 function land() {
  if (done) return;
  done = true;
  mountShape(shapeEl, chosen, 30);
  if (nameEl) nameEl.textContent = shapeLabel(chosen) + 'に決定！';
  root.classList.add('landed');
  audioCall('rouletteLand');
  vibrate([20, 30, 60]);
  confetti(50);
  setTimeout(function () {
   try { root.classList.add('out'); } catch (e) { /* noop */ }
   setTimeout(function () { if (root.remove) root.remove(); }, 240);
   onDone(chosen);
  }, 900);
 }
 tick();
}
function oneBlockGameOver(cleared) {
 if (G.finished) return;
 G.over = true; G.finished = true;
 if (!G.cup) P.oneblockSave = null;
 stopDrag();
 updateBest();
 recordScoreHistory('oneblock', G.me.score);
 v44RunEnded('oneblock', G.me.score);
 track('oneBlockGames', 1);
 var shapeName = G.oneShape ? shapeLabel(G.oneShape) : '';
 P.stats.oneBlockBest = Math.max(Number(P.stats.oneBlockBest || 0), G.me.score);
 var best = Number(P.stats.oneBlockBest || 0);
 var reward = finishRewards(Math.floor(G.me.score / 112) + 20, G.me.score >= 14000 ? 2 : 0, 18 + Math.floor(G.me.score / 520));
 save();
 if (cleared) { audioCall('allClear'); confetti(100); vibrate([40, 50, 120]); }
 else { audioCall('dryFire'); vibrate([100, 60, 140]); }
 setBgmScene('home');
 var body = resultModalHTML({
  title: cleared ? '目標達成！' : 'ワンブロック終了',
  stamp: cleared ? '<div class="rv-stamp">GOAL ' + fmt(ONE_BLOCK_GOAL) + ' CLEAR!</div>' : '',
  rowsBefore: '<div class="rv-row">今回のブロック：<b>' + esc(shapeName) + '</b></div>',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">最大コンボ ' + G.bestComboRun + '・ライン ' + G.linesTotal + '</div>' +
   '<div class="rv-row">このブロックのベスト ' + fmt(best) + '</div>',
  reward: reward,
  actions: '<button class="btn big" data-act="play-oneblock">もう一回（ルーレット）</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホーム</button>'
 });
 showVerdict(cleared ? 'clear' : 'finish', {
  label: cleared ? 'GOAL!!' : 'GAME OVER',
  sub: cleared ? fmt(ONE_BLOCK_GOAL) + 'スコア達成！' : 'ワンブロック終了',
  detail: 'スコア ' + fmt(G.me.score),
  onDone: function () { openModal(body, { sticky: true }); startResultAnims(); }
 });
}

/* ================= デイリーチャレンジ（日付シードの1日1問） ================= */
var DAILY_CHAL_TYPES = {
 line: { label: 'ライン消去', icon: 'target' },
 score: { label: 'スコアアタック', icon: 'crown' },
 combo: { label: 'コンボ縛り', icon: 'flame' }
};
function dailyRecord() {
 if (!P.daily || typeof P.daily !== 'object') P.daily = { lastDate: '', lastCleared: '', streak: 0, total: 0, bestScore: 0 };
 return P.daily;
}
function dailyClearedToday() { return dailyRecord().lastCleared === todayStr(); }
/* 日付から決まる問題（同じ日は誰が開いても同じ盤面・条件） */
function dailyChallengeFor(dateStrArg) {
 var day = dateStrArg || todayStr();
 var rng = mulberry(hashStr('goblockogle-daily-' + day));
 var kinds = ['line', 'score', 'combo'];
 var type = kinds[Math.floor(rng() * kinds.length)];
 var difficulty = 0.35 + ((hashStr('diff-' + day) % 100) / 100) * 0.65;
 var cells = [];
 var seen = {};
 var want = Math.round(16 + difficulty * 14);
 var guard = 0;
 while (cells.length < want && guard++ < 400) {
  var x = Math.floor(rng() * 8), y = Math.floor(rng() * 8);
  var mx = 7 - x;
  [[x, y], [mx, y]].forEach(function (c) {
   var k = c[1] * 8 + c[0];
   if (seen[k]) return;
   if (rng() < 0.22) return; /* 左右対称に少し崩しを入れる */
   seen[k] = 1;
   cells.push({ i: k, v: 1 + Math.floor(rng() * 9) });
  });
 }
 /* 揃ったラインは最初から崩しておく */
 for (var yy = 0; yy < 8; yy++) {
  var fullRow = true;
  for (var xx = 0; xx < 8; xx++) if (!seen[yy * 8 + xx]) fullRow = false;
  if (fullRow) {
   var drop = yy * 8 + Math.floor(rng() * 8);
   cells = cells.filter(function (c) { return c.i !== drop; });
   delete seen[drop];
  }
 }
 var junkN = Math.round(1 + difficulty * 3);
 var junk = [];
 guard = 0;
 while (junk.length < junkN && guard++ < 200) {
  var jy = 6 + Math.floor(rng() * 2), jx = Math.floor(rng() * 8);
  var jk = jy * 8 + jx;
  if (seen[jk]) continue;
  seen[jk] = 1;
  junk.push(jk);
 }
 var moves, goal, cond;
 if (type === 'line') {
  moves = Math.round(20 + difficulty * 8);
  goal = { type: 'lines', value: Math.round(6 + difficulty * 3) };
  cond = 'ラインを' + goal.value + '本そろえよう';
 } else if (type === 'score') {
  moves = Math.round(24 + difficulty * 10);
  goal = { type: 'score', value: Math.round((moves * (65 + difficulty * 20)) * 4 / 50) * 50 };
  cond = goal.value.toLocaleString('ja-JP') + '点をとろう';
 } else {
  moves = Math.round(20 + difficulty * 8);
  goal = { type: 'combo', value: Math.round(4 + difficulty * 3) };
  cond = goal.value + 'コンボをつなげよう';
 }
 return {
  date: day, type: type, typeLabel: DAILY_CHAL_TYPES[type].label, icon: DAILY_CHAL_TYPES[type].icon,
  cells: cells, junk: junk, moves: moves, goal: goal, condition: cond,
  difficulty: Math.round(difficulty * 100),
  reward: { coin: 250, gem: 3, exp: 30 },
  stage: {
   id: 'daily_' + day, number: 0, name: 'デイリーチャレンジ ' + day,
   worldName: 'デイリーチャレンジ', isBoss: false,
   goal: goal, moves: moves, prefill: 0, junk: 0,
   reward: { coin: 0, gem: 0 }
  }
 };
}
function dailyBoardHTML(ch) {
 var palette = COLORS.slice(0, 9);
 var map = {};
 ch.cells.forEach(function (c) { map[c.i] = palette[(c.v - 1) % 9]; });
 ch.junk.forEach(function (i) { map[i] = JUNK_COLOR; });
 var out = '';
 for (var i = 0; i < 64; i++) {
  out += '<i' + (map[i] ? ' style="background:' + esc(map[i]) + '"' : '') + '></i>';
 }
 return '<div class="daily-board" aria-hidden="true">' + out + '</div>';
}
function renderDaily() {
 var ch = dailyChallengeFor();
 var rec = dailyRecord();
 var cleared = dailyClearedToday();
 var html = topbar(ico('calendar', 26) + 'デイリーチャレンジ');
 html += '<div class="daily-hero">' +
  '<div class="dh-head"><span class="dh-kicker">' + ch.date + ' の1問</span>' +
   '<span class="dh-type">' + ico(ch.icon, 18) + esc(ch.typeLabel) + '</span></div>' +
  '<div class="dh-body"><div class="dh-board">' + dailyBoardHTML(ch) + '</div>' +
   '<div class="dh-info">' +
    '<div class="dh-goal">' + esc(ch.condition) + '</div>' +
    '<div class="dh-meta"><span>' + ico('clock', 17) + '手数 ' + ch.moves + '</span>' +
     '<span>' + ico('flame', 17) + '難易度 ' + ch.difficulty + '%</span>' +
     '<span>' + ico('bomb', 17) + 'おじゃま ' + ch.junk.length + '個</span></div>' +
    '<div class="dh-reward">' + coinIco(20) + fmt(ch.reward.coin) + '　' + gemIco(20) + ch.reward.gem + '（初回クリア）</div>' +
    (cleared ? '<div class="dh-stamp">' + ico('check', 20) + '本日クリア済み</div>' : '') +
   '</div></div>' +
  '<div class="dh-foot">' +
   '<button class="btn big ' + (cleared ? 'ghost' : 'green') + '" data-act="daily-play">' + (cleared ? '練習でもう一回' : '挑戦する') + '</button>' +
   '<div class="dh-record">' + ico('flame', 17) + '連続クリア <b>' + rec.streak + '日</b>　通算 <b>' + rec.total + '回</b>' +
    (rec.bestScore ? '　ベスト <b>' + fmt(rec.bestScore) + '</b>' : '') + '</div>' +
  '</div>' +
  (cleared ? '<p class="daily-note">今日の報酬は受け取り済み。練習として何度でも遊べるよ（報酬なし）。</p>' : '') +
  '</div>';
 html += '<p class="daily-explain">毎日0時に新しい問題に入れ替わるよ。盤面・条件は日付で決まるから、同じ日はみんな同じ問題。手数を使い切る前に条件をクリアしよう。</p>';
 return html;
}
function startDaily() {
 if (!featureUnlocked('daily')) { showFeatureLock('daily'); return; }
 var ch = dailyChallengeFor();
 audioCall('uiTap');
 G = null;
 startGame('stage', { stage: ch.stage, daily: ch, noIntro: true });
 if (!G) return;
 G.daily = ch;
 G.me.board = emptyBoard();
 ch.cells.forEach(function (c) { G.me.board[c.i] = c.v; });
 ch.junk.forEach(function (i) { G.me.board[i] = JUNK; });
 G.me.randomTurnsLeft = 0;
 G.movesLeft = ch.moves;
 G.me.tray = dealTray(G.me.board, G.me);
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI(); updateItemBarUI();
 toast('デイリーチャレンジ：' + ch.condition, 3200);
}
function dailyClear() {
 if (G.finished) return;
 G.over = true; G.finished = true;
 stopDrag();
 var rec = dailyRecord();
 var first = !dailyClearedToday();
 var yesterday = dateStr(addDays(new Date(), -1));
 if (first) {
  rec.streak = (rec.lastCleared === yesterday) ? (rec.streak || 0) + 1 : 1;
  rec.lastCleared = todayStr();
  rec.total = (rec.total || 0) + 1;
 }
 rec.bestScore = Math.max(Number(rec.bestScore || 0), G.me.score);
 var reward = first ? { coin: 250, gem: 3, exp: 30 } : { coin: 0, gem: 0, exp: 15 };
 if (first) grant({ coin: 250, gem: 3, exp: 30 }, { silent: true });
 else grant({ exp: 15 }, { silent: true });
 recordScoreHistory('stage', G.me.score);
 updateBest();
 save();
 confetti(90);
 audioCall('allClear');
 setBgmScene('home');
 var dailyBody = resultModalHTML({
  title: 'デイリーチャレンジ クリア！',
  stamp: '<div class="daily-stamp-big">' + ico('check', 34) + '<span>' + todayStr() + '<br>クリア</span></div>',
  rowsBefore: '<div class="rv-row">' + esc(dailyChallengeFor().condition) + ' 達成！</div>',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">のこり手数 ' + (G.movesLeft != null ? G.movesLeft : 0) + '</div>',
  reward: reward,
  extra: '<div class="rv-row rv-extra">' + ico('flame', 18) + ' 連続クリア ' + rec.streak + '日・通算 ' + rec.total + '回</div>' +
   (first ? '' : '<div class="rv-row">今日はもうクリア済みだから報酬はないよ</div>'),
  actions: '<button class="btn big" data-act="daily-retry">もう一回</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホーム</button>' +
   '<button class="btn ghost" data-act="nav" data-arg="daily">チャレンジ画面へ</button>'
 });
 showVerdict('clear', { sub: 'デイリークリア！', detail: dailyChallengeFor().condition, onDone: function () {
  openModal(dailyBody, { sticky: true });
  startResultAnims();
 } });
}
function dailyFail() {
 if (G.finished) return;
 G.over = true; G.finished = true;
 stopDrag();
 recordScoreHistory('stage', G.me.score);
 save();
 audioCall('dryFire');
 setBgmScene('home');
 var dfBody = '<h2 class="rv-h">デイリーチャレンジ 失敗…</h2>' +
  '<div class="rv-row">目標：' + esc(dailyChallengeFor().condition) + '<br>' +
  '結果：' + esc(stageProgressText()) + '<br>何度でも挑戦できるよ！</div>' +
  '<div class="actions"><button class="btn big" data-act="daily-retry">もう一回</button>' +
  '<button class="btn ghost" data-act="nav" data-arg="home">ホーム</button></div>';
 showVerdict('fail', { sub: 'デイリー失敗…', onDone: function () {
  openModal(dfBody, { sticky: true });
  startResultAnims();
 } });
}

/* ================= v25: ダンジョン（おじゃま対戦ダンジョン） =================
   地下をおりながら、敵と「おじゃまブロックを送り合う」対戦をする無限ダンジョン。
   ・敵にも自分の盤面・手札・AIがあり、ラインを消すとこちらへおじゃまが飛んでくる
   ・こちらもラインを消しておじゃまを送り、敵の盤面を埋め尽くせば撃破
   ・v25: 階をまたぐときに盤面をリセット／3択は戦闘強化だけ／
          ダンジョン専用アイテム在庫（宝箱で拾う）／敵をCPU対戦なみに強化＋
          敵ごとのクセ（persona）／ギミック階（氷・爆弾・岩盤・指定色） */
var CELL_ROCK = 17; /* 岩盤ブロック（ラインでは消えず、ライン消去1本につき1個壊れる） */
/* 10階でひと回りするルート。5階ごとにボス（4と9がボス位置） */
var DUNGEON_ROUTE = ['battle', 'choice', 'battle', 'gimmick', 'boss',
                     'battle', 'choice', 'treasure', 'gimmick', 'boss'];
var DUNGEON_LABELS = { battle: 'バトル', boss: 'ボス', choice: '3択強化', treasure: '宝箱', gimmick: 'ギミック' };
var DUNGEON_TYPE_ICON = { battle: 'swords', boss: 'crown', choice: 'sparkle', treasure: 'gift', gimmick: 'puzzle' };
/* ギミック階の種類 */
var DUNGEON_GIMMICKS = {
 ice: { label: '氷封じの間', short: '氷', icon: 'ice', color: '#8fd4ff',
  goal: '氷ブロックをすべて割る', hint: '氷は2回消すと割れるよ' },
 bomb: { label: '爆破の間', short: '爆弾', icon: 'bomb', color: '#ff9d6b',
  goal: '爆弾をすべて処理する', hint: '爆弾は手数でカウントダウン。0になると爆発しておじゃまが降る' },
 rock: { label: '岩盤の間', short: '岩盤', icon: 'brick', color: '#c9a37a',
  goal: '岩盤ブロックをすべて壊す', hint: '岩盤はラインでは消えない。ラインを消すたびに1個壊れる' },
 color: { label: '指定色の間', short: '指定色', icon: 'target', color: '#ffd83d',
  goal: '指定色を決められた数だけ消す', hint: '指定の色のブロックを消して集めよう' }
};
/* 敵のクセ（CPU対戦の個性と同じ考え方で、行動AIにも反映する） */
var DUNGEON_PERSONAS = {
 combo: { name: 'コンボ特化', short: 'コンボ', icon: 'flame',
  quirk: '連続消しでおじゃま倍増',
  desc: 'コンボをつなげるほど送るおじゃまが増える。消し続けられると一気に詰められる。' },
 junk: { name: 'おじゃま猛攻', short: 'おじゃま', icon: 'bomb',
  quirk: 'ラインを消すたび余分におじゃま',
  desc: 'とにかくラインを消してくる。1回の消去で送ってくるおじゃまが多く、盤面がふさがりやすい。' },
 rise: { name: 'せり上がり使い', short: 'せり上がり', icon: 'swap',
  quirk: '数手ごとに下からせり上げる',
  desc: '一定の手数ごとにこちらの盤面を1段せり上げてくる。じわじわ追い詰めてくる。' },
 heavy: { name: '大物ブロック使い', short: '大物', icon: 'brick',
  quirk: '大きなブロックで複数ライン',
  desc: '4マス以上の大きなブロックを好んで置き、まとめて複数ラインを消してくる。' },
 speed: { name: '速攻スピード型', short: '速攻', icon: 'bolt',
  quirk: '配置が速く畳みかけてくる',
  desc: '配置のテンポがとにかく速い。ラインを消したあとはさらに間隔を詰めてくる。' },
 guard: { name: '鉄壁・逆転型', short: '鉄壁', icon: 'shield',
  quirk: 'おじゃま軽減・ピンチで反撃',
  desc: '受けるおじゃまを軽減して粘る。盤面が苦しくなると送るおじゃまを増やして反撃してくる。' }
};
/* 敵の個性: persona が行動AIのクセ */
var DUNGEON_FOES = [
 { name: 'スライム', icon: 'bubble', persona: 'junk', quirk: 'ラインを消すたび余分におじゃま' },
 { name: 'コウモリ', icon: 'ghost', persona: 'speed', quirk: '配置が速く畳みかけてくる' },
 { name: 'ゴブリン', icon: 'ninja', persona: 'heavy', quirk: '大きなブロックで複数ライン' },
 { name: 'がいこつ兵', icon: 'skull', persona: 'guard', quirk: 'おじゃま軽減・ピンチで反撃' },
 { name: 'おばけ', icon: 'ghost', persona: 'combo', quirk: '連続消しでおじゃま倍増' },
 { name: 'まどうし', icon: 'wizard', persona: 'rise', quirk: '数手ごとに下からせり上げる' },
 { name: 'アイアンゴーレム', icon: 'robot', persona: 'guard', quirk: 'おじゃま軽減・ピンチで反撃' },
 { name: 'ドラゴン', icon: 'dragon', persona: 'combo', quirk: '連続消しでおじゃま倍増' },
 { name: 'デーモン', icon: 'devil', persona: 'junk', quirk: 'ラインを消すたび余分におじゃま' },
 { name: 'シャドウナイト', icon: 'sword', persona: 'heavy', quirk: '大きなブロックで複数ライン' },
 { name: 'ウィスプ', icon: 'flame', persona: 'speed', quirk: '配置が速く畳みかけてくる' },
 { name: 'アビスワーム', icon: 'tornado', persona: 'rise', quirk: '数手ごとに下からせり上げる' }
];
var DUNGEON_BOSSES = [
 { name: '深淵の王', icon: 'ogre', persona: 'guard', quirk: 'おじゃま軽減・ピンチで反撃' },
 { name: 'アビスドレイク', icon: 'dragon', persona: 'combo', quirk: '連続消しでおじゃま倍増' },
 { name: 'ゴールドゴーレム', icon: 'robot', persona: 'heavy', quirk: '大きなブロックで複数ライン' },
 { name: 'ヘルウィッチ', icon: 'wizard', persona: 'junk', quirk: 'ラインを消すたび余分におじゃま' },
 { name: '虚無の騎士', icon: 'skull', persona: 'rise', quirk: '数手ごとに下からせり上げる' }
];
var DG_RARITY = {
 N:  { color: '#9fb4cc', label: 'N' },
 R:  { color: '#42a5f5', label: 'R' },
 SR: { color: '#b388ff', label: 'SR' },
 SSR: { color: '#ff9800', label: 'SSR' },
 UR: { color: '#ffd83d', label: 'UR' }
};
/* 宝箱から出るアイテム（コイン・エメラルドは出さない）。階が深いほどレア・強力に寄る */
var DUNGEON_CHEST_ITEMS = [
 { id: 'item_hammer', base: 20, grow: -1, cap: [4, 20] },
 { id: 'item_shuffle', base: 16, grow: -0.6, cap: [4, 16] },
 { id: 'item_rotate', base: 16, grow: -0.6, cap: [4, 16] },
 { id: 'item_bomb', base: 22, grow: -0.4, cap: [8, 22] },
 { id: 'item_laser', base: 14, grow: -0.25, cap: [6, 14] },
 { id: 'item_laser_v', base: 14, grow: -0.25, cap: [6, 14] },
 { id: 'item_junk_cleaner', base: 18, grow: -0.3, cap: [8, 18] },
 { id: 'item_combo_potion', base: 12, grow: -0.2, cap: [5, 12] },
 { id: 'item_score_drink', base: 9, grow: 0.05, cap: [5, 13] },
 { id: 'item_time_bonus', base: 6, grow: 0.1, cap: [4, 10] },
 { id: 'item_mega_bomb', base: 4, grow: 0.8, cap: [4, 26] },
 { id: 'item_golden_shield', base: 3, grow: 0.7, cap: [3, 22] },
 { id: 'item_clear_all', base: 2, grow: 0.55, cap: [2, 18] },
 { id: 'item_revive_feather', base: 2, grow: 0.5, cap: [2, 16] }
];
function dungeonTypeFor(floor) {
 var f = Math.max(1, Math.floor(Number(floor) || 1));
 return DUNGEON_ROUTE[(f - 1) % DUNGEON_ROUTE.length];
}
/* ギミック階の種類は4種類を順番に（4階=氷 / 9階=爆弾 / 14階=岩盤 / 19階=指定色 …） */
function dungeonGimmickFor(floor) {
 var f = Math.max(1, Math.floor(Number(floor) || 1));
 var gi = Math.floor((f - 4) / 5);
 if (gi < 0) gi = 0;
 var list = ['ice', 'bomb', 'rock', 'color'];
 return list[gi % list.length];
}
function dungeonGimmickDef(key) { return DUNGEON_GIMMICKS[key] || DUNGEON_GIMMICKS.ice; }
function dungeonFoeDefFor(floor, type) {
 var f = Math.max(1, Math.floor(Number(floor) || 1));
 if (type === 'boss') {
  var bi = Math.floor((f - 1) / 5) % DUNGEON_BOSSES.length;
  return DUNGEON_BOSSES[clamp(bi, 0, DUNGEON_BOSSES.length - 1)];
 }
 return DUNGEON_FOES[clamp(Math.floor((f - 1) / 2), 0, DUNGEON_FOES.length - 1)];
}
function dungeonBossGimmick(floor) {
 var tier = Math.floor(floor / 5) % 3;
 /* v27: ボスギミックの発動間隔を戻して遊びやすく */
 if (tier === 1) return { key: 'junkWave', label: 'おじゃま2倍波', every: 4 };
 if (tier === 2) return { key: 'rise2', label: '2列せり上がり', every: 5 };
 return { key: 'rise1', label: 'せり上がり', every: 4 };
}
function dungeonPersonaOf(key) { return DUNGEON_PERSONAS[key] || DUNGEON_PERSONAS.junk; }
function dungeonTypeLabel(d) {
 if (!d) return '';
 if (d.type === 'gimmick') return 'ギミック・' + dungeonGimmickDef(d.gimmickKey).label;
 return DUNGEON_LABELS[d.type] || 'バトル';
}
/* v26: 敵のトレイが「全部置ける並び」かどうかの判定（自滅防止） */
function dungeonTraySolvable(board, pieces) {
 var list = (pieces || []).filter(Boolean);
 if (!list.length) return true;
 if (list.length === 1) return piecePlaceable(board, list[0]);
 for (var i = 0; i < list.length; i++) {
  var piece = list[i];
  var rest = list.slice(0, i).concat(list.slice(i + 1));
  for (var y = 0; y <= 8 - piece.h; y++) {
   for (var x = 0; x <= 8 - piece.w; x++) {
    if (!canPlaceAt(board, piece, x, y)) continue;
    var sim = simulatePlace(board, piece, x, y);
    if (dungeonTraySolvable(sim.board, rest)) return true;
   }
  }
 }
 return false;
}
/* v26: 敵専用の配牌。計画外のランダム大ブロック（オフプラン）を混ぜず、
   必ず3個とも置ける並びのトレイを配る（敵が理不尽に自滅しないように） */
function dungeonFoeDealTray(foe) {
 for (var attempt = 0; attempt < 8; attempt++) {
  var out = null;
  try {
   if (typeof E.dealTray === 'function') {
    out = arr(E.dealTray(foe.board.slice(), Math.random, { randomRate: 0, offPlanRate: 0 }))
     .map(normalizePiece).filter(Boolean);
   }
  } catch (e) { out = null; }
  if (out && out.length === 3 && dungeonTraySolvable(foe.board, out)) return out.slice(0, 3);
 }
 /* 最終手段: 1マスブロック3個（空きがある限り必ず置ける） */
 var single = null;
 arr(D.SHAPES).forEach(function (s) { if (!single && s.cells && s.cells.length === 1) single = s; });
 var fallback = [];
 for (var k = 0; k < 3; k++) fallback.push(normalizePiece({ shape: single || { id: 'single', cells: [[0, 0]] }, color: 1 + Math.floor(Math.random() * 9) }));
 return fallback;
}
/* 敵の強さ（v27: v26で強くしすぎたため結構弱く調整。遊びやすく勝てる手応えに）
   1階: 間隔 約1.32秒 / 最善手率 0.70 / おじゃま倍率 約1.05〜1.10
   5階: 約1.15秒 / 0.73 / 約1.15   10階: 約1.00秒 / 0.76 / 約1.25
   20階: 約0.79秒 / 0.81 / 約1.35   30階以降: 約0.5秒台 / 0.87前後 */
function dungeonMakeFoe(floor, type) {
 var f = Math.max(1, Math.floor(Number(floor) || 1));
 var boss = type === 'boss';
 var base = dungeonFoeDefFor(f, type);
 var pi = dungeonPersonaOf(base.persona);
 var junkCut = base.persona === 'guard' ? (1 + (f >= 12 ? 1 : 0)) : 0;
 var side = newSide((boss ? 'ボス・' : '') + base.name, base.icon, { junkCut: junkCut });
 side.score = 0; side.combo = 0; side.grace = 3; side.cpuMoves = 0;
 side.persona = base.persona;
 side.personaName = pi.name;
 side.personaLabel = pi.name;
 side.quirk = base.quirk || pi.quirk;
 side.skill = clamp(0.70 + (f - 1) * 0.006 + (boss ? 0.02 : 0) + (base.persona === 'guard' ? 0.01 : 0), 0.70, 0.98);
 var iv = clamp(1320 - (f - 1) * 28, 480, 1340);
 if (boss) iv *= 0.95;
 if (base.persona === 'speed') iv *= 0.88;
 if (base.persona === 'heavy') iv *= 1.06;
 if (base.persona === 'guard') iv *= 1.02;
 side.interval = Math.round(clamp(iv, 460, 1360));
 side.junkMul = Math.round((0.82 + (f - 1) * 0.028)
  * (base.persona === 'junk' ? 1.30 : base.persona === 'combo' ? 1.10 : base.persona === 'heavy' ? 1.05 : base.persona === 'guard' ? 0.95 : base.persona === 'rise' ? 1.03 : 1)
  * (boss ? 1.30 : 1) * 100) / 100;
 side.boss = boss;
 side.floor = f;
 side.gimmick = boss ? dungeonBossGimmick(f)
  : (base.persona === 'rise' ? { key: 'rise1', label: 'せり上がり', every: Math.max(3, 5 - Math.floor(f / 15)) } : null);
 /* 敵は最初から計画配牌（賢い配り）を使い、1手目から手加減しない */
 side.randomTurnsLeft = 0;
 side.tray = dungeonFoeDealTray(side);
 return side;
}
function dungeonInitItems(d) {
 if (!d.items || typeof d.items !== 'object') d.items = {};
 arr(D.ITEMS).forEach(function (it) {
  d.items[it.id] = Math.max(0, Math.floor(Number(d.items[it.id] || 0)));
 });
 return d.items;
}
function dungeonInit(resume) {
 var d = {
  v: 4, floor: 1, type: 'battle', phase: 'battle', foe: null, enteredFloor: 0,
  junkMul: 1, junkBonus: 0, guard: 0, scoreMul: 1, autoClean: 0, reflect: 0, execute: 0, sendOnPlace: 0,
  graceBonus: 0, choices: [], rewards: [], kills: 0, bossKills: 0, totalLines: 0,
  sentJunk: 0, junkTaken: 0, gems: 0, coins: 0, lastEvent: '', startedAt: Date.now(),
  items: {}, goal: null, gimmickKey: '', gimmickClears: 0
 };
 dungeonInitItems(d);
 G.dungeon = d;
 if (resume) {
  try { dungeonRestore(resume); } catch (e) { G.dungeon = d; dungeonEnterFloor(1, true); }
  return;
 }
 P.dungeonSave = null;
 dungeonEnterFloor(1, true);
}
/* 階が変わるときの盤面リセット（前の階のブロック・おじゃま・ギミックを持ち越さない） */
function dungeonResetBoard() {
 if (!G || !G.me) return;
 G.me.board = emptyBoard();
 G.me.combo = 0; G.me.grace = 3;
 G.me.pendingJunk = 0;
 G.me.randomTurnsLeft = RANDOM_TURNS_AFTER_CLEAR;
 G.bombTurns = {};
 G.colorCleared = 0;
 G.targeting = null;
}
function dungeonSetupGimmick(floor) {
 var d = G && G.dungeon;
 if (!d) return;
 var key = d.gimmickKey || (d.gimmickKey = dungeonGimmickFor(floor));
 var def = dungeonGimmickDef(key);
 var board = G.me.board;
 var rng = mulberry(hashStr('dg-gim-' + floor + '-' + key));
 function emptyPool() {
  var list = [];
  for (var i = 0; i < 64; i++) if (!board[i]) list.push(i);
  return list;
 }
 function putCells(value, count, fromBottom) {
  var pool = emptyPool();
  if (fromBottom) {
   /* 下段寄りに置く（せり上がり系の見た目に近づける） */
   pool.sort(function (a, b) { return (b - a); });
   var head = pool.slice(0, Math.ceil(pool.length * 0.62));
   var tail = pool.slice(head.length);
   pool = head.concat(tail);
  } else {
   shuffle(pool, rng);
  }
  var placed = 0;
  for (var i = 0; i < pool.length && placed < count; i++) { board[pool[i]] = value; placed++; }
  return placed;
 }
 d.goal = { key: key, label: def.goal, need: 0, exploded: 0, color: 0 };
 if (key === 'ice') {
  d.goal.need = putCells(CELL_ICE, clamp(4 + Math.floor(floor / 4), 4, 12), false);
 } else if (key === 'bomb') {
  var n = 2 + (floor >= 15 ? 1 : 0);
  var pool = emptyPool();
  shuffle(pool, rng);
  var turns = floor >= 20 ? 4 : floor >= 10 ? 5 : 6;
  var count = 0;
  for (var i = 0; i < pool.length && count < n; i++) {
   board[pool[i]] = CELL_BOMB;
   G.bombTurns[pool[i]] = turns;
   count++;
  }
  d.goal.need = count;
 } else if (key === 'rock') {
  d.goal.need = putCells(CELL_ROCK, clamp(3 + Math.floor(floor / 8), 3, 8), true);
 } else if (key === 'color') {
  var col = 1 + Math.floor(rng() * 9);
  d.goal.color = col;
  var need = clamp(9 + Math.floor(floor / 3), 9, 20);
  var put = 0;
  var pool2 = emptyPool();
  shuffle(pool2, rng);
  for (var j = 0; j < pool2.length && put < need; j++) { board[pool2[j]] = col; put++; }
  d.goal.need = need;
 }
 /* 最初から揃っているラインは崩す（開始直後に勝手に消えないように） */
 for (var y = 0; y < 8; y++) {
  var fullR = true;
  for (var x = 0; x < 8; x++) if (!board[y * 8 + x]) fullR = false;
  if (fullR) board[y * 8 + Math.floor(rng() * 8)] = 0;
 }
 for (var x2 = 0; x2 < 8; x2++) {
  var fullC = true;
  for (var y2 = 0; y2 < 8; y2++) if (!board[y2 * 8 + x2]) fullC = false;
  if (fullC) board[Math.floor(rng() * 8) * 8 + x2] = 0;
 }
}
function dungeonEnterFloor(floor, silent) {
 var d = G && G.dungeon;
 if (!d) return;
 d.floor = Math.max(1, Math.floor(Number(floor) || 1));
 d.type = dungeonTypeFor(d.floor);
 d.gimmickKey = d.type === 'gimmick' ? dungeonGimmickFor(d.floor) : '';
 d.phase = d.type === 'treasure' ? 'treasure' : (d.type === 'choice' ? 'choice' : 'battle');
 d.goal = null;
 if (Number(d.enteredFloor || 0) !== d.floor) dungeonResetBoard();
 d.enteredFloor = d.floor;
 if (d.type === 'gimmick') dungeonSetupGimmick(d.floor);
 G.me.tray = dealTray(G.me.board, G.me);
 if (G.me.board.some(function (v) { return v !== 0; })) G.me.randomTurnsLeft = 0;
 G._trayPop = true;
 d.foe = (d.phase === 'battle') ? dungeonMakeFoe(d.floor, d.type) : null;
 d.rushUntil = 0;
 d.choices = d.phase === 'choice' ? dungeonRollChoices(d.floor) : [];
 d.lastEvent = '地下' + d.floor + '階 ' + dungeonTypeLabel(d);
 updateBoardUI(); updateTrayUI(); updateHudUI();
 updateDungeonHud();
 updateVersusBgm();
  if (!silent) {
  dungeonFloorCutin(d.floor, d.type);
  audioCall('uiConfirm');
  if (d.phase === 'battle') scheduleDungeonBattleIntro(d);
  if (d.phase === 'treasure') setTimeout(openDungeonTreasure, 1250);
  if (d.phase === 'choice') setTimeout(openDungeonChoice, 1250);
 }
 save();
}
function dungeonOnEnterPlay() {
 var d = G && G.dungeon;
 if (!d) return;
 startDungeonLoop();
 updateDungeonHud();
 updateBoardUI(); updateTrayUI(); updateHudUI();
 if (d.phase === 'battle') {
  dungeonFloorCutin(d.floor, d.type);
  scheduleDungeonBattleIntro(d);
 } else if (d.phase === 'treasure') {
  setTimeout(openDungeonTreasure, 700);
 } else if (d.phase === 'choice') {
  setTimeout(openDungeonChoice, 700);
 }
 updateVersusBgm();
}
var dungeonLoopTimer = null;
function stopDungeonLoop() {
 if (dungeonLoopTimer) { clearInterval(dungeonLoopTimer); dungeonLoopTimer = null; }
}
function startDungeonLoop() {
 stopDungeonLoop();
 var acc = 0, last = Date.now();
 dungeonLoopTimer = setInterval(function () {
  if (!G || G.mode !== 'dungeon' || G.over || G.finished) { stopDungeonLoop(); return; }
  var d = G.dungeon;
  if (!d || !d.foe || d.phase !== 'battle') { last = Date.now(); acc = 0; return; }
  var modalRoot = document.getElementById('modalRoot');
  if (G.paused || (modalRoot && modalRoot.innerHTML)) { last = Date.now(); acc = 0; return; }
  var now = Date.now();
  acc += now - last;
  last = now;
  var iv = Number(d.foe.interval || 800);
  if (d.rushUntil && now < d.rushUntil) iv = Math.round(iv * 0.70);
  if (acc >= iv) { acc = 0; dungeonFoeStep(); }
 }, 100);
 onCleanup(stopDungeonLoop);
}
/* --- 3択強化（レア度つき・戦闘/攻略に効くものだけ） ------------------------- */
function dungeonChoiceDefs() {
 return [
  { key: 'junkMul', rarity: 'N', name: 'おじゃま攻撃', amount: '+12%', icon: 'swords', value: 0.12, desc: '相手に送るおじゃまが12%増える' },
  { key: 'scoreMul', rarity: 'N', name: 'スコア', amount: '+12%', icon: 'crown', value: 0.12, desc: 'ダンジョン中のスコアが12%増える' },
  { key: 'guard', rarity: 'N', name: 'おじゃまガード', amount: '+1', icon: 'shield', value: 1, desc: '受けるおじゃまが1個減る' },
  { key: 'grace', rarity: 'N', name: 'コンボ猶予', amount: '+1', icon: 'flame', value: 1, desc: 'コンボが切れにくくなる' },
  { key: 'sendOnPlace', rarity: 'N', name: '毎手おじゃま', amount: '1個', icon: 'bomb', value: 1, desc: 'ブロックを置くたび相手におじゃまを1個送る' },
  { key: 'junkMul', rarity: 'R', name: 'おじゃま攻撃', amount: '+25%', icon: 'swords', value: 0.25, desc: '相手に送るおじゃまが25%増える' },
  { key: 'junkBonus', rarity: 'R', name: 'おじゃま追加', amount: '+1個', icon: 'bomb', value: 1, desc: 'ラインを消すたびに+1個送る' },
  { key: 'guard', rarity: 'R', name: 'おじゃまガード', amount: '+2', icon: 'shield', value: 2, desc: '受けるおじゃまが2個減る' },
  { key: 'scoreMul', rarity: 'R', name: 'スコア', amount: '+22%', icon: 'crown', value: 0.22, desc: 'ダンジョン中のスコアが22%増える' },
  { key: 'clean', rarity: 'R', name: '盤面おじゃま掃除', amount: '6個', icon: 'broom', value: 6, desc: 'いまの盤面のおじゃまを6個消す' },
  { key: 'autoClean', rarity: 'R', name: '自動掃除', amount: '1個/手', icon: 'broom', value: 1, desc: '毎手ごとにおじゃまを1個自動で消す' },
  { key: 'sendOnPlace', rarity: 'R', name: '毎手おじゃま', amount: '2個', icon: 'bomb', value: 2, desc: 'ブロックを置くたび相手におじゃまを2個送る' },
  { key: 'junkMul', rarity: 'SR', name: 'おじゃま攻撃', amount: '+40%', icon: 'swords', value: 0.40, desc: '相手に送るおじゃまが40%増える' },
  { key: 'junkBonus', rarity: 'SR', name: 'おじゃま追加', amount: '+2個', icon: 'bomb', value: 2, desc: 'ラインを消すたびに+2個送る' },
  { key: 'guard', rarity: 'SR', name: 'おじゃまガード', amount: '+3', icon: 'shield', value: 3, desc: '受けるおじゃまが3個減る' },
  { key: 'scoreMul', rarity: 'SR', name: 'スコア', amount: '+35%', icon: 'crown', value: 0.35, desc: 'ダンジョン中のスコアが35%増える' },
  { key: 'reflect', rarity: 'SR', name: 'おじゃま反射', amount: '25%', icon: 'swap', value: 0.25, desc: '受けたおじゃまの25%を送り返す' },
  { key: 'autoClean', rarity: 'SR', name: '自動掃除', amount: '2個/手', icon: 'broom', value: 2, desc: '毎手ごとにおじゃまを2個自動で消す' },
  { key: 'execute', rarity: 'SR', name: '全消し追撃', amount: '+6個', icon: 'bolt', value: 6, desc: '全消しした当時、さらに6個送る' },
  { key: 'clean', rarity: 'SR', name: '盤面おじゃま掃除', amount: '12個', icon: 'broom', value: 12, desc: 'いまの盤面のおじゃまを12個消す' },
  { key: 'junkMul', rarity: 'UR', name: 'おじゃま大増幅', amount: '+80%', icon: 'swords', value: 0.80, desc: '相手に送るおじゃまが80%増える' },
  { key: 'reflect', rarity: 'UR', name: 'おじゃま反射', amount: '50%', icon: 'swap', value: 0.50, desc: '受けたおじゃまの半分を送り返す' },
  { key: 'autoClean', rarity: 'UR', name: '毎手おじゃま自動掃除', amount: '3個/手', icon: 'broom', value: 3, desc: '毎手ごとにおじゃまを3個自動で消す' },
  { key: 'execute', rarity: 'UR', name: '全消し追撃', amount: '+12個', icon: 'bolt', value: 12, desc: '全消しした当時、さらに12個送る' },
  { key: 'junkBonus', rarity: 'UR', name: 'おじゃま追加', amount: '+4個', icon: 'bomb', value: 4, desc: 'ラインを消すたびに+4個送る' },
  { key: 'scoreMul', rarity: 'UR', name: 'スコア暴走', amount: '+100%', icon: 'crown', value: 1.00, desc: 'ダンジョン中のスコアが2倍になる' }
 ];
}
function dungeonRarityWeights(floor) {
 var f = Math.max(1, Number(floor) || 1);
 var ur = f < 5 ? 0 : clamp((f - 4) * 1.5, 0, 20);
 var sr = clamp(7 + f * 1.8, 7, 38);
 var r = clamp(30 + f * 0.5, 30, 42);
 var n = Math.max(8, 100 - ur - sr - r);
 return { N: n, R: r, SR: sr, UR: ur };
}
function dungeonRollRarity(floor) {
 var w = dungeonRarityWeights(floor);
 var roll = Math.random() * 100, acc = 0;
 var order = ['UR', 'SR', 'R', 'N'];
 for (var i = 0; i < order.length; i++) {
  acc += w[order[i]];
  if (roll < acc) return order[i];
 }
 return 'N';
}
function dungeonRollChoices(floor) {
 var defs = dungeonChoiceDefs();
 var out = [], usedKeys = {}, guard = 0;
 while (out.length < 3 && guard++ < 160) {
  var rar = dungeonRollRarity(floor);
  var subset = defs.filter(function (c) { return c.rarity === rar && !usedKeys[c.key]; });
  if (!subset.length) subset = defs.filter(function (c) { return !usedKeys[c.key]; });
  if (!subset.length) break;
  var c = pick(subset);
  usedKeys[c.key] = true;
  out.push({
   key: c.key, rarity: c.rarity, name: c.name, amount: c.amount,
   label: c.name + ' ' + c.amount, desc: c.desc, icon: c.icon, value: c.value
  });
 }
 return out;
}
function openDungeonChoice() {
 var d = G && G.dungeon;
 if (!d || d.phase !== 'choice') return;
 G.paused = true;
 var picks = d.choices.map(function (c, i) {
  var meta = DG_RARITY[c.rarity] || DG_RARITY.N;
  return '<button class="dg-choice rar-' + c.rarity + '" style="--rc:' + meta.color + ';animation-delay:' + (i * 90) + 'ms" data-act="dungeon-choice" data-arg="' + i + '">' +
   '<span class="dgc-shine" aria-hidden="true"></span>' +
   '<span class="dgc-top"><span class="dgc-rar">' + c.rarity + '</span><span class="dgc-ico">' + ico(c.icon, 26) + '</span></span>' +
   '<b class="dgc-label">' + esc(c.name) + ' <em>' + esc(c.amount) + '</em></b>' +
   '<span class="dgc-desc">' + esc(c.desc) + '</span></button>';
 }).join('');
 openModal('<h2 class="dg-choice-h">' + ico('sparkle', 24) + ' 地下' + d.floor + '階：3択強化</h2>' +
  '<p class="center muted" style="font-weight:800">好きな強化を1つ選んでね（このダンジョンで戦うための強化だけ／階が深いほどレア度が上がるよ）</p>' +
  '<div class="dg-choices">' + picks + '</div>' +
  '<div class="dg-rar-legend">' + ['N', 'R', 'SR', 'UR'].map(function (r) {
   return '<span class="dg-rar-chip rar-' + r + '" style="--rc:' + DG_RARITY[r].color + '">' + r + '</span>';
  }).join('') + '<span class="dg-rar-note">URは階が深いほど出やすい</span></div>', { sticky: true });
 audioCall('gachaStar');
}
function dungeonSetPicked(idx) {
 var cards = document.querySelectorAll('.dg-choice');
 for (var i = 0; i < cards.length; i++) {
  var c = cards[i];
  if (String(c.getAttribute('data-arg')) === String(idx)) c.classList.add('picked');
  else c.classList.add('dim');
 }
}
function dungeonPickChoice(idx) {
 var d = G && G.dungeon;
 if (!d || d.phase !== 'choice') return;
 var c = d.choices[Number(idx)] || d.choices[0];
 if (!c) return;
 d.phase = 'cleared';
 dungeonSetPicked(Number(idx));
 audioCall('gachaImpact');
 confetti(24);
 setTimeout(function () { dungeonApplyBuff(c); }, 460);
}
function dungeonApplyBuff(c) {
 var d = G && G.dungeon;
 if (!d) return;
 if (c.key === 'junkMul') d.junkMul *= 1 + c.value;
 else if (c.key === 'junkBonus') d.junkBonus += c.value;
 else if (c.key === 'guard') d.guard += c.value;
 else if (c.key === 'scoreMul') d.scoreMul *= 1 + c.value;
 else if (c.key === 'clean') dungeonCleanJunk(c.value);
 else if (c.key === 'autoClean') d.autoClean += c.value;
 else if (c.key === 'reflect') d.reflect = Math.min(0.9, d.reflect + c.value);
 else if (c.key === 'execute') d.execute += c.value;
 else if (c.key === 'sendOnPlace') d.sendOnPlace += c.value;
 else if (c.key === 'grace') { d.graceBonus += c.value; G.mods.graceBonus = Number(G.mods.graceBonus || 0) + c.value; }
 d.rewards.push('地下' + d.floor + '階：[' + c.rarity + '] ' + c.name + ' ' + c.amount);
 d.lastEvent = '[' + c.rarity + '] ' + c.name + ' ' + c.amount + ' を獲得';
 closeModal(true);
 G.paused = false;
 audioCall('buy');
 confetti(46);
 vibrate([30, 30, 70]);
 toast(c.name + ' ' + c.amount + ' を手に入れた！', 1900);
 updateDungeonHud();
 save();
 dungeonEnterFloor(d.floor + 1);
}
function dungeonCleanJunk(n) {
 var targets = [];
 G.me.board.forEach(function (v, i) { if (v === JUNK) targets.push(i); });
 shuffle(targets);
 targets.slice(0, n).forEach(function (i) { G.me.board[i] = 0; });
 updateBoardUI(); updateTrayUI();
 if (targets.length) audioCall('gimmickBreak', 'junk');
}
/* --- ダンジョン専用アイテム在庫（P.items とは別・1ゲーム限り） ------------- */
function dungeonItemCount(id) {
 var d = G && G.dungeon;
 if (!d || !d.items) return 0;
 return Math.max(0, Math.floor(Number(d.items[id] || 0)));
}
function dungeonAddItem(id, n) {
 var d = G && G.dungeon;
 if (!d) return 0;
 dungeonInitItems(d);
 d.items[id] = Math.max(0, Math.floor(Number(d.items[id] || 0) + Number(n || 0)));
 return d.items[id];
}
function itemByIdIn(ids) {
 var out = null;
 out = consumableById(ids);
 return out;
}
/* --- 宝箱（良さげなアイテムだけ・階が深いほど強力） ----------------------- */
function dungeonChestWeights(floor) {
 var f = Math.max(1, Number(floor) || 1);
 var out = {};
 DUNGEON_CHEST_ITEMS.forEach(function (c) {
  var w = c.base + c.grow * (f - 1);
  w = clamp(w, c.cap[0], c.cap[1]);
  out[c.id] = Math.max(1, w);
 });
 return out;
}
function dungeonRollChestItems(floor) {
 var w = dungeonChestWeights(floor);
 var ids = Object.keys(w);
 var count = 2 + (floor >= 6 ? 1 : 0) + (floor >= 14 ? 1 : 0);
 var picked = [], each = {};
 var guard = 0;
 while (picked.length < count && guard++ < 80) {
  var total = 0;
  ids.forEach(function (id) { total += w[id]; });
  var roll = Math.random() * total, acc = 0, hit = ids[0];
  for (var i = 0; i < ids.length; i++) {
   acc += w[ids[i]];
   if (roll < acc) { hit = ids[i]; break; }
  }
  if ((each[hit] || 0) >= 2) { w[hit] = Math.max(1, w[hit] * 0.35); continue; }
  each[hit] = (each[hit] || 0) + 1;
  picked.push(hit);
 }
 return picked;
}
function openDungeonTreasure() {
 var d = G && G.dungeon;
 if (!d || d.phase !== 'treasure') return;
 var ids = dungeonRollChestItems(d.floor);
 var rows = [], gained = {};
 ids.forEach(function (id) {
  var it = itemByIdIn(id);
  if (!it) return;
  dungeonAddItem(it.id, 1);
  gained[id] = (gained[id] || 0) + 1;
 });
 var order = ITEM_ORDER;
 var shown = Object.keys(gained).sort(function (a, b) {
  return (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b));
 });
 shown.forEach(function (id, i) {
  var it = itemByIdIn(id);
  if (!it) return;
  var rar = rarityOf(it) || 'R';
  var meta = DG_RARITY[rar] || DG_RARITY.R;
  rows.push('<div class="dgt-item" style="--rc:' + meta.color + ';animation-delay:' + (140 + i * 110) + 'ms">' +
   '<span class="dgt-ico-s">' + itemIcon(it, 26) + '</span>' +
   '<b>' + esc(itemDisplayName(it)) + '</b>' +
   '<em class="dgt-rar">' + esc(rar) + '</em>' +
   '<span class="dgt-num">×' + gained[id] + '</span></div>');
  d.rewards.push('地下' + d.floor + '階の宝箱：' + itemDisplayName(it) + '×' + gained[id]);
 });
 d.phase = 'cleared';
 d.lastEvent = '宝箱をあけた：' + shown.length + '種類のアイテムを手に入れた';
 save();
 audioCall('uiSwoosh');
 updateItemBarUI();
 openModal('<h2 class="dg-treasure-h">' + ico('gift', 26) + ' 宝箱を発見！</h2>' +
  '<div class="dg-treasure" id="dgTreasure">' +
   '<div class="dgt-chest"><span class="dgt-rays" aria-hidden="true"></span><span class="dgt-ico">' + ico('gift', 58) + '</span><span class="dgt-spark s1"></span><span class="dgt-spark s2"></span><span class="dgt-spark s3"></span></div>' +
   '<div class="dgt-rewards">' + rows.join('') + '</div>' +
   '<div class="dgt-note">' + ico('broom', 14) + 'このアイテムはダンジョン専用。持ち帰りはできないよ（このゲームの間だけ使える）</div>' +
  '</div>' +
  '<div class="actions"><button class="btn green big" id="dgTreasureNext" data-act="dungeon-next" style="opacity:0;pointer-events:none">次の階へ</button></div>', { sticky: true });
 G.paused = true;
 setTimeout(function () {
  var box = document.getElementById('dgTreasure');
  if (box) box.classList.add('opened');
  audioCall('gachaBurst');
  audioCall('coinGain');
  confetti(70);
  flashScreen();
  vibrate([40, 40, 90]);
  var btn = document.getElementById('dgTreasureNext');
  if (btn) { btn.style.opacity = ''; btn.style.pointerEvents = ''; btn.classList.add('pop-in'); }
 }, 820);
}
function dungeonNext() {
 var d = G && G.dungeon;
 if (!d) return;
 closeModal(true);
 G.paused = false;
 dungeonEnterFloor(d.floor + 1);
}
/* --- 自分のおじゃま送信・被弾 --------------------------------------------- */
function dungeonPlayerJunk(lines, combo, allClear) {
 var d = G && G.dungeon;
 if (!d) return 0;
 var atk = attackFor(lines, combo, allClear, null);
 var junk = Number(atk.junk) || 0;
 if (!junk && lines > 0) junk = 1;
 junk = Math.round(junk * Number(d.junkMul || 1)) + Number(d.junkBonus || 0);
 if (allClear && d.execute) junk += Number(d.execute);
 return Math.max(0, junk);
}
function dungeonSendToFoe(n, why) {
 var d = G && G.dungeon;
 if (!d || !d.foe || !(n > 0)) return 0;
 var placed = materializeJunk(d.foe, n);
 d.sentJunk += placed;
 d.lastEvent = 'おじゃま×' + placed + 'を送った' + (why ? '（' + why + '）' : '');
 toast('おじゃまブロック×' + placed + 'を送った！', 1500);
 dungeonHitFoe(placed);
 audioCall('vsClash');
 vibrate([30, 30, 60]);
 return placed;
}
function dungeonAfterPlace(piece, sim) {
 var d = G && G.dungeon;
 if (!d || !G || G.finished || d.phase !== 'battle') return;
 var lines = Number(sim && sim.lines) || 0;
 if (d.autoClean > 0) dungeonAutoClean(d.autoClean);
 /* ギミック: 岩盤はライン1本につき1個壊れる／爆弾は手数でカウントダウン */
 if (d.goal && d.goal.key === 'rock' && lines > 0) dungeonBreakRocks(lines);
 if (d.goal && d.goal.key === 'bomb') dungeonBombTick();
 if (lines > 0) {
  d.totalLines += lines;
  var junk = dungeonPlayerJunk(lines, G.me.combo, sim && sim.allClear);
  if (junk > 0) {
   dungeonSendToFoe(junk, lines + 'ライン');
   /* v26: 敵のトレイが空のまま判定しない（必ず配り直してから詰み判定） */
   if (d.foe.tray.every(function (p) { return !p; })) d.foe.tray = dungeonFoeDealTray(d.foe);
   if (!anyPlaceable(d.foe.board, d.foe.tray)) { dungeonFoeDown(); return; }
  } else {
   d.lastEvent = lines + 'ライン消去（おじゃまはガードで軽減）';
  }
 } else if (Number(d.sendOnPlace || 0) > 0) {
  var s2 = dungeonSendToFoe(Math.round(Number(d.sendOnPlace) * Number(d.junkMul || 1)), '毎手送信');
  if (s2) {
   if (d.foe.tray.every(function (p) { return !p; })) d.foe.tray = dungeonFoeDealTray(d.foe);
   if (!anyPlaceable(d.foe.board, d.foe.tray)) { dungeonFoeDown(); return; }
  }
 }
 if (G.finished || d.phase !== 'battle') return;
 dungeonCheckGimmick();
 if (G.finished || d.phase !== 'battle') return;
 updateDungeonHud();
}
function dungeonAutoClean(n) {
 var targets = [];
 G.me.board.forEach(function (v, i) { if (v === JUNK) targets.push(i); });
 if (!targets.length) return;
 shuffle(targets);
 targets.slice(0, n).forEach(function (i) { G.me.board[i] = 0; });
 updateBoardUI(); updateTrayUI();
 audioCall('gimmickBreak', 'junk');
}
/* --- ギミック階の進行 ------------------------------------------------------ */
function dungeonGimmickLeft() {
 var d = G && G.dungeon;
 if (!d || !d.goal) return 0;
 var g = d.goal;
 if (g.key === 'color') return Math.max(0, Number(g.need || 0) - Number(G.colorCleared || 0));
 var cell = g.key === 'ice' ? CELL_ICE : g.key === 'bomb' ? CELL_BOMB : g.key === 'rock' ? CELL_ROCK : 0;
 if (!cell) return 0;
 var n = 0;
 for (var i = 0; i < 64; i++) {
  var v = G.me.board[i];
  if (cell === CELL_ICE ? (v === CELL_ICE || v === CELL_ICE2) : v === cell) n++;
 }
 return n + Math.max(0, Number(g.exploded || 0));
}
function dungeonBreakRocks(n) {
 var d = G && G.dungeon;
 if (!d) return 0;
 var list = [];
 for (var i = 0; i < 64; i++) if (G.me.board[i] === CELL_ROCK) list.push(i);
 if (!list.length) return 0;
 shuffle(list);
 var broke = Math.min(n, list.length);
 for (var j = 0; j < broke; j++) G.me.board[list[j]] = 0;
 audioCall('gimmickBreak', 'junk');
 toast('岩盤を' + broke + '個壊した！', 1400);
 updateBoardUI();
 return broke;
}
function dungeonBombTick() {
 var d = G && G.dungeon;
 if (!d || !G.bombTurns) return;
 var boom = [];
 Object.keys(G.bombTurns).forEach(function (k) {
  var i = Number(k);
  if (G.me.board[i] !== CELL_BOMB) { delete G.bombTurns[k]; return; }
  G.bombTurns[k] = Number(G.bombTurns[k]) - 1;
  if (G.bombTurns[k] <= 0) boom.push(i);
 });
 if (!boom.length) {
  var minB = 99;
  Object.keys(G.bombTurns).forEach(function (k2) { minB = Math.min(minB, Number(G.bombTurns[k2])); });
  if (minB < 99) audioCall('bombTick', minB <= 2);
  return;
 }
 var junkAdd = 0;
 boom.forEach(function (i) {
  var bx = i % 8, by = Math.floor(i / 8);
  for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
   var nx = bx + dx, ny = by + dy;
   if (nx < 0 || nx > 7 || ny < 0 || ny > 7) continue;
   G.me.board[ny * 8 + nx] = 0;
  }
  delete G.bombTurns[i];
  if (d.goal) d.goal.exploded = Number(d.goal.exploded || 0) + 1;
  junkAdd += 3 + Math.floor(d.floor / 20);
 });
 var placed = materializeJunk(G.me, junkAdd);
 d.junkTaken += placed;
 d.lastEvent = '爆弾が爆発！おじゃま×' + placed + 'が降ってきた';
 toast('爆弾が爆発した！おじゃま×' + placed + '！', 2000);
 audioCall('gimmickBreak', 'bomb');
 flashScreen();
 vibrate([70, 50, 120]);
 updateBoardUI(); updateTrayUI();
}
function dungeonCheckGimmick() {
 var d = G && G.dungeon;
 if (!d || !d.goal || d.phase !== 'battle' || G.finished) return;
 if (dungeonGimmickLeft() > 0) return;
 dungeonGimmickClear();
}
function dungeonGimmickClear() {
 var d = G && G.dungeon;
 if (!d || d.phase !== 'battle') return;
 var def = dungeonGimmickDef(d.goal && d.goal.key);
 d.phase = 'cleared';
 d.gimmickClears = Number(d.gimmickClears || 0) + 1;
 var coin = Math.round(120 + d.floor * 26);
 P.coins += coin; track('coinsEarned', coin);
 d.coins += coin;
 G.me.score += Math.round(500 * Number(d.scoreMul || 1));
 d.rewards.push('地下' + d.floor + '階のギミック突破（' + def.label + '）：コイン' + fmt(coin));
 d.lastEvent = 'ギミック突破！' + def.label;
 P.dungeonBest = Math.max(Number(P.dungeonBest || 0), d.floor);
 save();
 audioCall('allClear');
 audioCall('winJingle');
 confetti(70);
 flashScreen();
 vibrate([50, 40, 90, 40, 120]);
 openModal('<h2 class="dg-win-h">' + ico(def.icon, 26) + ' ギミック突破！</h2>' +
  '<div class="dg-win">' +
   '<div class="dgw-line dgw-floor">地下' + d.floor + '階 ' + esc(def.label) + '</div>' +
   '<div class="dgw-line">' + esc(d.goal ? d.goal.label : '') + ' クリア</div>' +
   '<div class="dgw-line">' + coinIco(20) + 'コイン +' + fmt(coin) + '</div>' +
   '<div class="dgw-line muted">' + esc(dungeonBuffSummaryText()) + '</div>' +
  '</div>' +
  '<div class="actions"><button class="btn green big" data-act="dungeon-next">次の階へ</button></div>', { sticky: true });
 G.paused = true;
}
/* --- 敵AI（クセを反映） --------------------------------------------------- */
function dungeonFoeCandidateValue(foe, piece, sim) {
 var filled = 0;
 for (var i = 0; i < 64; i++) if (sim.board[i]) filled++;
 var per = foe.persona;
 var value = sim.lines * 150 + (sim.allClear ? 480 : 0) - filled * 2.2 + piece.cells.length * 2;
 if (per === 'junk') value += sim.lines * 160;
 else if (per === 'combo') value += sim.lines * 150 + (sim.lines > 0 ? 60 : 0) + (Number(foe.combo) > 0 && sim.lines > 0 ? 100 : 0);
 else if (per === 'heavy') value += (piece.cells.length >= 4 ? 80 : 0) + (sim.lines >= 2 ? 120 : 0);
 else if (per === 'speed') value += piece.cells.length <= 3 ? 30 : 0;
 else if (per === 'rise') value += sim.lines * 110 - filled * 0.6;
 else if (per === 'guard') value += (filled < 40 ? 55 : 0) - (filled > 54 ? 150 : 0) + sim.lines * 50;
 return value;
}
function dungeonFoeCandidates(foe) {
 var cands = [];
 var tray = foe.tray || [];
 tray.forEach(function (piece, idx) {
  if (!piece) return;
  /* この手を打ったあとに残るトレイ（自滅しないよう先読みする） */
  var rest = tray.filter(function (q, qi) { return q && qi !== idx; });
  for (var y = 0; y <= 8 - piece.h; y++) {
   for (var x = 0; x <= 8 - piece.w; x++) {
    if (!canPlaceAt(foe.board, piece, x, y)) continue;
    var sim = simulatePlace(foe.board, piece, x, y);
    var value = dungeonFoeCandidateValue(foe, piece, sim);
    /* 残りのトレイが置けなくなる手は強く避ける */
    if (rest.length && !anyPlaceable(sim.board, rest)) value -= 5000;
    /* 盤面をほぼ埋めてしまう手も避ける（次のトレイで詰まないように） */
    var filledAfter = 0;
    for (var q = 0; q < 64; q++) if (sim.board[q]) filledAfter++;
    if (filledAfter >= 50) value -= (filledAfter - 49) * 60;
    cands.push({ idx: idx, x: x, y: y, piece: piece, sim: sim, value: value });
   }
  }
 });
 return cands;
}
function dungeonFoeJunk(foe, lines, allClear, piece, filled) {
 var atk = attackFor(lines, foe.combo, allClear, null);
 var junk = Number(atk.junk) || 0;
 if (!junk) junk = 1;
 if (lines > junk) junk = lines;
 /* v27: クセの追加おじゃまも控えめに（v26の強化を緩和） */
 if (foe.persona === 'junk') junk += 1 + Math.floor(Number(foe.floor || 1) / 25);
 else if (foe.persona === 'combo') {
  if (Number(foe.combo) >= 2) junk += 1 + Math.floor(Number(foe.combo) / 4);
 } else if (foe.persona === 'heavy') {
  if (piece && piece.cells.length >= 4) junk += 1;
 } else if (foe.persona === 'guard') {
  if (filled >= 45) junk += 1; /* ピンチほど反撃が強くなる */
 }
 return Math.round(junk * Number(foe.junkMul || 1));
}
function dungeonFoeStep() {
 var d = G && G.dungeon;
 if (!d || !d.foe || G.over || G.finished || G.paused || d.phase !== 'battle') return;
 var foe = d.foe;
 if (!Array.isArray(foe.tray) || !foe.tray.length || foe.tray.every(function (p) { return !p; })) foe.tray = dungeonFoeDealTray(foe);
 var filledBefore = 0;
 for (var fi = 0; fi < 64; fi++) if (foe.board[fi]) filledBefore++;
 var cands = dungeonFoeCandidates(foe);
 if (!cands.length) { dungeonFoeDown(); return; }
 cands.sort(function (a, b) { return b.value - a.value; });
 /* 最善手率(skill)が高いほど上位の手だけから選ぶ（CPU対戦と同じ式） */
 var topN = Math.max(1, Math.round(cands.length * (1 - Number(foe.skill || 0.6)) * 0.5));
 /* v26: 残りのトレイが全部置ける手（自滅しない手）を優先する */
 var safeCands = [];
 for (var ci = 0; ci < cands.length && safeCands.length < topN; ci++) {
  var cd = cands[ci];
  var restPieces = (foe.tray || []).filter(function (p2, i2) { return p2 && i2 !== cd.idx; });
  if (!restPieces.length || dungeonTraySolvable(cd.sim.board, restPieces)) safeCands.push(cd);
 }
 var choice = safeCands.length
  ? safeCands[Math.floor(Math.random() * safeCands.length)]
  : cands[Math.floor(Math.random() * Math.min(topN, cands.length))];
 foe.board = choice.sim.board;
 foe.tray[choice.idx] = null;
 foe.cpuMoves = (foe.cpuMoves || 0) + 1;
 var lines = choice.sim.lines;
 if (lines > 0) {
  foe.combo += lines;
  foe.grace = 3;
  var junk = dungeonFoeJunk(foe, lines, choice.sim.allClear, choice.piece, filledBefore);
  if (foe.persona === 'speed') d.rushUntil = Date.now() + 1500;
  junk = Math.max(0, junk - Number(d.guard || 0) - Number(G.mods.junkCut || 0));
  if (junk > 0 && d.reflect > 0) {
   var back = Math.min(junk, Math.max(1, Math.round(junk * d.reflect)));
   if (back > 0) {
    junk -= back;
    var bounced = materializeJunk(foe, back);
    toast('おじゃま反射！' + bounced + '個を送り返した', 1700);
    dungeonHitFoe(bounced);
   }
  }
  if (junk > 0 && G.junkShield) {
   G.junkShield = false;
   junk = 0;
   toast('シールドでおじゃまを防いだ！', 1600);
  }
  if (junk > 0) {
   var placed = materializeJunk(G.me, junk);
   d.junkTaken += placed;
   d.lastEvent = foe.name + 'からおじゃま×' + placed + '！';
   addBattleLog(foe.name + ' ' + lines + 'ライン・おじゃま' + placed + '個');
   dungeonHurtFx(placed);
   audioCall('vsClash');
   vibrate([55, 40, 90]);
   updateBoardUI(); updateTrayUI();
  } else {
   addBattleLog(foe.name + ' ' + lines + 'ライン消去（ガードで防いだ）');
  }
  foe.score += Math.round((choice.piece.cells.length * SCORE_PLACE_CELL + lines * SCORE_LINE_BASE) * (foe.combo > 0 ? 1 + foe.combo * 0.1 : 1));
 } else {
  foe.score += choice.piece.cells.length * SCORE_PLACE_CELL + 20;
  if (foe.combo > 0) {
   foe.grace--;
   if (foe.grace < 0) { foe.combo = 0; foe.grace = 3; }
  }
 }
 if (foe.gimmick && foe.cpuMoves % foe.gimmick.every === 0) dungeonBossGimmickFire(foe);
 if (G.finished || d.phase !== 'battle') return;
 /* v26: トレイを3個とも置き切ったら、勝敗判定の前に必ず次のトレイを配る。
    ここを忘れると「トレイが空 → anyPlaceable が false → 敵が勝手に自滅」になる */
 if (foe.tray.every(function (p) { return !p; })) foe.tray = dungeonFoeDealTray(foe);
 updateDungeonHud();
 updateHudUI();
 if (!anyPlaceable(foe.board, foe.tray)) { dungeonFoeDown(); return; }
 if (!anyPlaceable(G.me.board, G.me.tray)) { stopDrag(true); dungeonGameOver(); return; }
}
function dungeonBossGimmickFire(foe) {
 var d = G && G.dungeon; if (!d) return;
 var g = foe.gimmick;
 if (!g) return;
 if (g.key === 'rise1') {
  pushJunkRow(G.me);
  toast(foe.name + 'の' + g.label + '！盤面が1段上がった', 2000);
  d.lastEvent = foe.name + 'の' + g.label + '！';
 } else if (g.key === 'rise2') {
  pushJunkRow(G.me); pushJunkRow(G.me);
  toast(foe.name + 'の' + g.label + '！盤面が2段上がった', 2100);
  d.lastEvent = foe.name + 'の' + g.label + '！';
 } else if (g.key === 'junkWave') {
  var n = materializeJunk(G.me, 4 + Math.floor(d.floor / 10));
  d.junkTaken += n;
  toast(foe.name + 'の' + g.label + '！おじゃま×' + n, 2100);
  d.lastEvent = foe.name + 'の' + g.label + '！';
 }
 audioCall('gimmickBreak', 'junk');
 vibrate([60, 40, 100]);
 updateBoardUI(); updateTrayUI();
 if (!anyPlaceable(G.me.board, G.me.tray)) { stopDrag(true); dungeonGameOver(); }
}
/* --- 決着 ----------------------------------------------------------------- */
function dungeonFoeDown() {
 if (!G || !G.dungeon || G.finished) return;
 var d = G.dungeon;
 if (G.over || d.phase !== 'battle') return;
 d.phase = 'cleared';
 var boss = d.type === 'boss';
 d.kills++;
 if (boss) d.bossKills++;
 var gem = boss ? 4 + Math.floor(d.floor / 5) : (d.floor % 3 === 0 ? 1 : 0);
 var coin = Math.round((boss ? 260 : 90) + d.floor * (boss ? 70 : 25));
 P.coins += coin; track('coinsEarned', coin);
 if (gem) { P.gems += gem; track('gemsEarned', gem); }
 d.coins += coin; d.gems += gem;
 d.rewards.push('地下' + d.floor + '階の' + (boss ? 'ボス' : '敵') + '撃破：コイン' + fmt(coin) + (gem ? '・エメラルド' + gem : ''));
 d.lastEvent = (boss ? 'ボス撃破！' : '敵を撃破！') + ' コイン+' + fmt(coin) + (gem ? ' エメラルド+' + gem : '');
 G.me.score += Math.round((boss ? 1200 : 400) * d.scoreMul);
 P.dungeonBest = Math.max(Number(P.dungeonBest || 0), d.floor);
 save();
 dungeonFoeDownFx();
 audioCall('allClear');
 audioCall('winJingle');
 confetti(boss ? 110 : 55);
 flashScreen();
 vibrate([50, 40, 90, 40, 140]);
 var quirk = d.foe ? '<div class="dgw-line dgw-quirk">' + ico(dungeonPersonaOf(d.foe.persona).icon, 15) + esc(d.foe.personaName || '') + '：' + esc(d.foe.quirk || '') + '</div>' : '';
 openModal('<h2 class="dg-win-h">' + ico(boss ? 'crown' : 'swords', 26) + ' ' + (boss ? 'ボス撃破！' : '敵をたおした！') + '</h2>' +
  '<div class="dg-win">' +
   '<div class="dgw-line dgw-floor">地下' + d.floor + '階 ' + (boss ? 'ボス' : 'バトル') + 'クリア</div>' +
   '<div class="dgw-line">' + coinIco(20) + 'コイン +' + fmt(coin) + (gem ? '　' + gemIco(20) + 'エメラルド +' + gem : '') + '</div>' +
   '<div class="dgw-line muted">送ったおじゃま ' + fmt(d.sentJunk) + '個・受けたおじゃま ' + fmt(d.junkTaken) + '個</div>' +
   quirk +
   '<div class="dgw-line muted">' + esc(dungeonBuffSummaryText()) + '</div>' +
  '</div>' +
  '<div class="actions"><button class="btn green big" data-act="dungeon-next">次の階へ</button></div>', { sticky: true });
 G.paused = true;
}
function dungeonGameOver() {
 var d = G && G.dungeon;
 if (!d || G.finished) return;
 G.over = true; G.finished = true;
 P.dungeonSave = null;
 stopDrag();
 closeModal(true);
 var coin = Math.round(200 + d.floor * 45 + G.me.score / 400);
 var gem = 2 + Math.floor(d.floor / 4);
 P.coins += coin; track('coinsEarned', coin);
 P.gems += gem; track('gemsEarned', gem);
 d.coins += coin; d.gems += gem;
 track('dungeonGames', 1);
 track('dungeonBest', d.floor, true);
 P.dungeonBest = Math.max(Number(P.dungeonBest || 0), d.floor);
 recordScoreHistory('dungeon', G.me.score);
 updateBest();
 save();
 audioCall('dryFire');
 audioCall('loseSting');
 vibrate([100, 60, 150]);
 setBgmScene('home');
 openModal('<h2 class="dg-over-h">' + ico('skull', 26) + ' ダンジョン終了</h2>' +
  '<div class="dg-over"><div class="dgo-floor">到達：地下 <b>' + d.floor + '</b> 階</div>' +
  '<div class="dgo-row">撃破 ' + d.kills + '体（ボス ' + d.bossKills + '体）・ライン ' + d.totalLines + '</div>' +
  '<div class="dgo-row">送ったおじゃま ' + fmt(d.sentJunk) + '個・受けたおじゃま ' + fmt(d.junkTaken) + '個</div>' +
  '<div class="dgo-row">スコア ' + fmt(G.me.score) + '</div>' +
  '<div class="dgo-reward">' + coinIco(22) + 'コイン +' + fmt(coin) + '　' + gemIco(22) + 'エメラルド +' + gem + '</div>' +
  (d.rewards.length ? '<div class="dgo-list">' + d.rewards.slice(-6).map(function (r) { return '<div>' + esc(r) + '</div>'; }).join('') + '</div>' : '') +
  '</div><div class="actions"><button class="btn big green" data-act="play-dungeon">もう一度のぼる</button>' +
  '<button class="btn ghost" data-act="nav" data-arg="home">ホームへ</button></div>', { sticky: true });
}
/* --- 途中保存・再開 -------------------------------------------------------- */
function dungeonSnapshot() {
 var d = G && G.dungeon;
 if (!d) return null;
 function snapSide(s) {
  if (!s) return null;
  return {
   board: s.board.slice(),
   tray: (s.tray || []).map(pieceSnap),
   score: s.score || 0, combo: s.combo || 0, grace: s.grace != null ? s.grace : 3,
   randomTurnsLeft: s.randomTurnsLeft || 0, cpuMoves: s.cpuMoves || 0
  };
 }
 var foe = d.foe;
 return {
  v: 2, floor: d.floor, type: d.type, phase: d.phase, gimmickKey: d.gimmickKey || '',
  enteredFloor: d.enteredFloor || d.floor,
  goal: d.goal ? { key: d.goal.key, label: d.goal.label, need: d.goal.need, exploded: d.goal.exploded || 0, color: d.goal.color || 0 } : null,
  items: (function () { var o = {}; Object.keys(d.items || {}).forEach(function (k) { o[k] = Number(d.items[k] || 0); }); return o; })(),
  bombTurns: (function () { var o = {}; Object.keys(G.bombTurns || {}).forEach(function (k) { o[k] = Number(G.bombTurns[k]); }); return o; })(),
  colorCleared: G.colorCleared || 0,
  me: snapSide(G.me),
  foe: foe ? {
   meta: {
    name: foe.name, icon: foe.icon, persona: foe.persona, personaName: foe.personaName || foe.personaLabel,
    quirk: foe.quirk, skill: foe.skill, interval: foe.interval, junkMul: foe.junkMul,
    boss: !!foe.boss, gimmick: foe.gimmick, floor: foe.floor, junkCut: foe.junkCut || 0,
    cpuMoves: foe.cpuMoves || 0
   },
   side: snapSide(foe)
  } : null,
  junkMul: d.junkMul, junkBonus: d.junkBonus, guard: d.guard, scoreMul: d.scoreMul,
  autoClean: d.autoClean, reflect: d.reflect, execute: d.execute, sendOnPlace: d.sendOnPlace, graceBonus: d.graceBonus,
  choices: d.choices, rewards: d.rewards.slice(-24), kills: d.kills, bossKills: d.bossKills,
  totalLines: d.totalLines, sentJunk: d.sentJunk, junkTaken: d.junkTaken, gems: d.gems, coins: d.coins,
  gimmickClears: d.gimmickClears || 0,
  score: G.me.score, linesTotal: G.linesTotal, placements: G.placements, bestComboRun: G.bestComboRun,
  savedAt: Date.now()
 };
}
function dungeonRestoreTray(list) {
 var t = arr(list).map(function (p) { return p ? normalizePiece(p) : null; });
 while (t.length < 3) t.push(null);
 return t.slice(0, 3);
}
function dungeonRestore(s) {
 var d = G.dungeon;
 if (!s || !s.me || !s.me.board) throw new Error('bad save');
 d.floor = Number(s.floor) || 1;
 d.type = s.type || dungeonTypeFor(d.floor);
 d.gimmickKey = s.gimmickKey || (d.type === 'gimmick' ? dungeonGimmickFor(d.floor) : '');
 d.enteredFloor = Number(s.enteredFloor || d.floor);
 d.phase = s.phase === 'treasure' ? 'treasure' : (s.phase === 'choice' ? 'choice' : 'battle');
 d.junkMul = Number(s.junkMul || 1);
 d.junkBonus = Number(s.junkBonus || 0);
 d.guard = Number(s.guard || 0);
 d.scoreMul = Number(s.scoreMul || 1);
 d.autoClean = Number(s.autoClean || 0);
 d.reflect = Number(s.reflect || 0);
 d.execute = Number(s.execute || 0);
 d.sendOnPlace = Number(s.sendOnPlace || 0);
 d.graceBonus = Number(s.graceBonus || 0);
 d.choices = arr(s.choices);
 if (d.phase === 'choice' && !d.choices.length) d.choices = dungeonRollChoices(d.floor);
 d.rewards = arr(s.rewards);
 d.kills = Number(s.kills || 0);
 d.bossKills = Number(s.bossKills || 0);
 d.totalLines = Number(s.totalLines || 0);
 d.sentJunk = Number(s.sentJunk || 0);
 d.junkTaken = Number(s.junkTaken || 0);
 d.gems = Number(s.gems || 0);
 d.coins = Number(s.coins || 0);
 d.gimmickClears = Number(s.gimmickClears || 0);
 d.items = {};
 if (s.items && typeof s.items === 'object') {
  Object.keys(s.items).forEach(function (k) { d.items[k] = Math.max(0, Math.floor(Number(s.items[k] || 0))); });
 }
 dungeonInitItems(d);
 d.goal = s.goal && s.goal.key ? { key: s.goal.key, label: s.goal.label || '', need: Number(s.goal.need || 0), exploded: Number(s.goal.exploded || 0), color: Number(s.goal.color || 0) } : null;
 G.bombTurns = {};
 if (s.bombTurns && typeof s.bombTurns === 'object') {
  Object.keys(s.bombTurns).forEach(function (k) { G.bombTurns[Number(k)] = Number(s.bombTurns[k]); });
 }
 G.colorCleared = Number(s.colorCleared || 0);
 G.mods.graceBonus = Number(G.mods.graceBonus || 0) + d.graceBonus;
 G.me.board = s.me.board.slice(0, 64);
 G.me.tray = dungeonRestoreTray(s.me.tray);
 if (!anyPlaceable(G.me.board, G.me.tray)) G.me.tray = dealTray(G.me.board, G.me);
 G.me.score = Number(s.score || s.me.score || 0);
 G.me.combo = Number(s.me.combo || 0);
 G.me.grace = Number(s.me.grace != null ? s.me.grace : 3);
 G.linesTotal = Number(s.linesTotal || 0);
 G.placements = Number(s.placements || 0);
 G.bestComboRun = Number(s.bestComboRun || 0);
 if (d.phase === 'battle' && s.foe && s.foe.side) {
  var m = s.foe.meta || {};
  var foe = newSide(m.name || 'てき', m.icon || 'ghost', { junkCut: Number(m.junkCut || 0) });
  foe.board = s.foe.side.board.slice(0, 64);
  foe.tray = dungeonRestoreTray(s.foe.side.tray);
  if (!anyPlaceable(foe.board, foe.tray)) foe.tray = dungeonFoeDealTray(foe);
  foe.score = Number(s.foe.side.score || 0);
  foe.combo = Number(s.foe.side.combo || 0);
  foe.grace = Number(s.foe.side.grace || 3);
  foe.randomTurnsLeft = Number(s.foe.side.randomTurnsLeft || 0);
  foe.cpuMoves = Number(m.cpuMoves || s.foe.side.cpuMoves || 0);
  foe.persona = m.persona || 'junk';
  foe.personaName = m.personaName || dungeonPersonaOf(foe.persona).name;
  foe.personaLabel = foe.personaName;
  foe.quirk = m.quirk || dungeonPersonaOf(foe.persona).quirk;
  foe.skill = Number(m.skill || 0.7);
  foe.interval = Number(m.interval || 1400);
  foe.junkMul = Number(m.junkMul || 1);
  foe.boss = !!m.boss;
  foe.gimmick = m.gimmick || null;
  foe.floor = Number(m.floor || d.floor);
  d.foe = foe;
 } else if (d.phase === 'battle') {
  d.foe = dungeonMakeFoe(d.floor, d.type);
 } else {
  d.foe = null;
 }
 updateDungeonHud();
 updateBoardUI(); updateTrayUI();
 updateItemBarUI();
}
function dungeonSaveAndHome() {
 var d = G && G.dungeon;
 if (!d) { show('home'); return; }
 var snap = dungeonSnapshot();
 if (snap) P.dungeonSave = snap;
 G.over = true; G.finished = true;
 save();
 closeModal(true);
 G.paused = false;
 setBgmScene('home');
 show('home');
 toast('地下' + d.floor + '階の続きを保存したよ。ホームから再開できるよ', 2800);
}
function dungeonStartFlow() {
 if (!featureUnlocked('dungeon')) { showFeatureLock('dungeon'); return; }
 if (P.dungeonSave && P.dungeonSave.floor) {
  var s = P.dungeonSave;
  openModal('<h2>ダンジョンのつづき</h2>' +
   '<p class="center" style="font-weight:800;line-height:1.7">地下 <b>' + esc(String(s.floor)) + '</b> 階・スコア ' + fmt(s.score || 0) + ' から再開できるよ。</p>' +
   '<div class="actions"><button class="btn green" data-act="dungeon-resume">つづきから</button>' +
   '<button class="btn ghost" data-act="dungeon-fresh">最初から</button></div>');
  return;
 }
 startGame('dungeon');
}
/* --- HUD・演出 ------------------------------------------------------------- */
function dungeonRouteHTML() {
 var d = G && G.dungeon;
 if (!d) return '';
 var from = Math.max(1, d.floor - 1), to = d.floor + 4;
 var items = [];
 for (var f = from; f <= to; f++) {
  var t = dungeonTypeFor(f);
  var icon = DUNGEON_TYPE_ICON[t] || 'swords';
  var label = DUNGEON_LABELS[t] || 'バトル';
  if (t === 'gimmick') {
   var gd = dungeonGimmickDef(dungeonGimmickFor(f));
   icon = gd.icon;
   label = 'ギミック・' + gd.label;
  }
  items.push('<span class="dg-route-node t-' + t + (f === d.floor ? ' now' : '') + (f < d.floor ? ' past' : '') + '" title="地下' + f + '階 ' + esc(label) + '">' +
   '<i>' + ico(icon, 13) + '</i><b>' + f + '</b></span>');
 }
 return '<div class="dg-route" aria-label="つぎの階層">' + items.join('<span class="dg-route-sep" aria-hidden="true"></span>') + '</div>';
}
function dungeonGoalHTML() {
 var d = G && G.dungeon;
 if (!d || !d.goal) return '';
 var g = d.goal;
 var def = dungeonGimmickDef(g.key);
 var left = dungeonGimmickLeft();
 var need = Math.max(1, Number(g.need) || 1);
 var done = clamp(need - left, 0, need);
 var pct = Math.round(done / need * 100);
 return '<div class="dg-goal" style="--gc:' + def.color + '">' +
  '<span class="dg-goal-ico">' + ico(def.icon, 14) + '</span>' +
  '<b class="dg-goal-txt">' + esc(def.short) + '：' + esc(g.label) + '</b>' +
  '<span class="dg-goal-bar"><i style="width:' + pct + '%"></i></span>' +
  '<em class="dg-goal-left">残り ' + left + '</em></div>';
}
function dungeonBuffChips() {
 var d = G && G.dungeon;
 if (!d) return [];
 var out = [];
 if (Number(d.junkMul) > 1.001) out.push({ icon: 'swords', name: 'おじゃま攻撃', text: '+' + Math.round((d.junkMul - 1) * 100) + '%' });
 if (Number(d.junkBonus) > 0) out.push({ icon: 'bomb', name: '追加送信', text: '+' + d.junkBonus });
 if (Number(d.sendOnPlace) > 0) out.push({ icon: 'bomb', name: '毎手送信', text: '+' + d.sendOnPlace });
 if (Number(d.guard) > 0) out.push({ icon: 'shield', name: 'ガード', text: '-' + d.guard });
 if (Number(d.scoreMul) > 1.001) out.push({ icon: 'crown', name: 'スコア', text: '+' + Math.round((d.scoreMul - 1) * 100) + '%' });
 if (Number(d.autoClean) > 0) out.push({ icon: 'broom', name: '自動掃除', text: d.autoClean + '個/手' });
 if (Number(d.reflect) > 0) out.push({ icon: 'swap', name: '反射', text: Math.round(d.reflect * 100) + '%' });
 if (Number(d.execute) > 0) out.push({ icon: 'bolt', name: '全消し追撃', text: '+' + d.execute });
 if (Number(d.graceBonus) > 0) out.push({ icon: 'flame', name: 'コンボ猶予', text: '+' + d.graceBonus });
 return out;
}
function dungeonBuffSummaryText() {
 var chips = dungeonBuffChips();
 if (!chips.length) return '強化なし';
 return chips.map(function (c) { return c.name + c.text; }).join(' / ');
}
function dungeonBuffStripHTML() {
 var chips = dungeonBuffChips();
 if (!chips.length) return '<div class="dg-buffs empty">まだ強化なし（3択でビルドを組もう）</div>';
 var shown = chips.slice(0, 6);
 var rest = chips.length - shown.length;
 return '<div class="dg-buffs">' + shown.map(function (c) {
  return '<span class="dg-buff">' + ico(c.icon, 13) + '<b>' + esc(c.name) + '</b><em>' + esc(c.text) + '</em></span>';
 }).join('') + (rest > 0 ? '<span class="dg-buff more">+' + rest + '</span>' : '') + '</div>';
}
function dungeonItemChipsHTML() {
 var d = G && G.dungeon;
 if (!d) return '';
 var held = [];
 arr(D.ITEMS).forEach(function (it) {
  var n = dungeonItemCount(it.id);
  if (n > 0) held.push({ it: it, n: n });
 });
 if (!held.length) return '<div class="dg-items empty">' + ico('backpack', 13) + 'ダンジョン用アイテム：なし（宝箱で拾えるよ）</div>';
 held.sort(function (a, b) { return b.n - a.n; });
 var shown = held.slice(0, 5);
 return '<div class="dg-items">' + shown.map(function (h) {
  return '<span class="dg-item-chip">' + itemIcon(h.it, 13) + '<b>' + esc(itemDisplayName(h.it)) + '</b><em>×' + h.n + '</em></span>';
 }).join('') + (held.length > shown.length ? '<span class="dg-item-chip more">+' + (held.length - shown.length) + '</span>' : '') + '</div>';
}
function dungeonHudHTML() {
 var d = G && G.dungeon;
 if (!d) return '';
 var mePct = sideDangerPct(G.me);
 var foe = d.foe;
 var foePct = foe ? sideDangerPct(foe) : 0;
 var typeIco = DUNGEON_TYPE_ICON[d.type] || 'swords';
 var typeTxt = dungeonTypeLabel(d);
 var html = '<div class="dg-top">' +
  '<span class="dg-floor">地下 <b>' + d.floor + '</b> 階</span>' +
  '<span class="dg-type dg-' + (d.type || 'battle') + '">' + ico(typeIco, 15) + esc(typeTxt) + '</span>' +
  '<span class="dg-stats">スコア ' + fmt(G.me.score) + '・送った ' + fmt(d.sentJunk) + '</span>' +
  '<button type="button" class="dg-guide-btn" data-act="gimmick-guide" data-arg="' + esc(GIMMICK_TUTORIAL_KEY[d.type === 'gimmick' ? d.gimmickKey : 'junk'] || 'junk') + '">' + ico('puzzle', 13) + '説明</button>' +
  '</div>' + dungeonRouteHTML() + dungeonGoalHTML();
 html += '<div class="dg-arena">';
 if (foe) {
  var pi = dungeonPersonaOf(foe.persona);
  html += '<div class="dg-foe" id="dgFoe">' +
   '<div class="dg-mini" id="dgFoeMini"></div>' +
   '<div class="dg-foe-side">' +
    '<div class="dg-foe-name">' + ico(foe.icon, 15) + '<b>' + esc(foe.name) + '</b></div>' +
    '<div class="dg-foe-quirk">' + ico(pi.icon, 11) + '<b>' + esc(foe.personaName || pi.name) + '</b><span>' + esc(foe.quirk || pi.quirk) + '</span></div>' +
    '<div class="dg-meter foe"><i style="width:' + foePct + '%"></i><b>キケン ' + foePct + '%</b></div>' +
    '<div class="dg-foe-score">敵スコア ' + fmt(foe.score || 0) + '・手 ' + (foe.cpuMoves || 0) + (foe.gimmick ? '・' + esc(foe.gimmick.label) : '') + '</div>' +
   '</div></div>';
 } else {
  html += '<div class="dg-foe none"><div class="dg-mini empty">' + ico(d.type === 'treasure' ? 'gift' : 'sparkle', 30) + '</div>' +
   '<div class="dg-foe-side"><div class="dg-foe-name"><b>' + (d.type === 'treasure' ? '宝箱フロア' : d.type === 'choice' ? '3択強化フロア' : 'ギミックフロア') + '</b></div>' +
   '<div class="dg-foe-quirk"><span>' + (d.type === 'treasure' ? 'ダンジョン用アイテムが手に入る' : d.type === 'choice' ? '強化を選んでビルドしよう' : esc(dungeonGimmickDef(d.gimmickKey).goal)) + '</span></div></div></div>';
 }
 html += '<div class="dg-me">' +
  '<div class="dg-me-top">' + ico('people', 14) + '<b>あなた</b></div>' +
  '<div class="dg-meter me' + (mePct >= 70 ? ' hot' : '') + '"><i style="width:' + mePct + '%"></i><b>キケン ' + mePct + '%</b></div>' +
  (Number(G.me.pendingJunk || 0) > 0 ? '<div class="dg-junk-warn">' + ico('bomb', 12) + 'おじゃま接近 +' + G.me.pendingJunk + '</div>' : '') +
  '<div class="dg-me-sub">' + esc(d.lastEvent || 'ラインを消しておじゃまを送ろう') + '</div>' +
  '</div>';
 html += '</div>' + dungeonItemChipsHTML() + dungeonBuffStripHTML();
 return html;
}
function updateDungeonHud() {
 if (!G || G.mode !== 'dungeon') return;
 var el = document.getElementById('dgHud');
 if (!el) return;
 el.innerHTML = dungeonHudHTML();
 var d = G.dungeon;
 if (d && d.foe) {
  var mini = document.getElementById('dgFoeMini');
  if (mini) {
   try { renderBoardInto(mini, d.foe.board, true); } catch (e) { /* noop */ }
  }
 }
}
/* --- ダンジョン用の演出 ---------------------------------------------------- */
function dungeonFxEl(cls, html, life) {
 var el = document.createElement('div');
 el.className = cls;
 if (html) el.innerHTML = html;
 document.body.appendChild(el);
 setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, life || 1600);
 return el;
}
function dungeonFloorCutin(floor, type) {
 if (typeof effectScale === 'function' && effectScale() === 0) return;
 var boss = type === 'boss';
 var d = G && G.dungeon;
 var sub = '';
 if (d && d.foe) {
  var pi = dungeonPersonaOf(d.foe.persona);
  sub = '<span class="dgc-quirk">' + ico(pi.icon, 14) + '<b>' + esc(d.foe.personaName || pi.name) + '</b>' + esc(d.foe.quirk || pi.quirk) + '</span>';
 } else if (type === 'gimmick' && d) {
  var gd = dungeonGimmickDef(d.gimmickKey);
  sub = '<span class="dgc-quirk">' + ico(gd.icon, 14) + '<b>' + esc(gd.label) + '</b>' + esc(gd.goal) + '</span>';
 }
 var el = dungeonFxEl('dg-cutin t-' + type + (boss ? ' boss' : ''), '<div class="dgc-bg" aria-hidden="true"></div>' +
  '<div class="dgc-lines" aria-hidden="true"></div>' +
  '<div class="dgc-door" aria-hidden="true"><span class="dgc-door-l"></span><span class="dgc-door-r"></span><i class="dgc-door-glow"></i></div>' +
  '<div class="dgc-text"><span class="dgc-floor">地下 ' + floor + '階</span><span class="dgc-type">' + esc(dungeonTypeLabel(d || { type: type })) + '</span>' + sub + '</div>' +
  (boss ? '<div class="dgc-warn">BOSS戦！</div>' : ''), boss ? 1900 : 1600);
 if (boss) {
  flashScreen();
  vibrate([60, 50, 120]);
  audioCall('vsStart');
  setTimeout(function () { audioCall('gachaImpact'); }, 420);
 } else {
  audioCall('uiSwoosh');
 }
 setTimeout(function () { if (el && el.parentNode) el.classList.add('out'); }, boss ? 1500 : 1150);
 setTimeout(function () { if (el && el.parentNode) el.parentNode.removeChild(el); }, boss ? 1900 : 1650);
}
function dungeonFoeAppear() {
 var d = G && G.dungeon;
 if (!d || !d.foe || d.phase !== 'battle') return;
 updateDungeonHud();
 var el = document.getElementById('dgFoe');
 if (el) { el.classList.remove('appear'); void el.offsetWidth; el.classList.add('appear'); }
 /* v37: 敵のクセをVS画面風の全画面オーバーレイ＋効果音で紹介する */
 var pi = dungeonPersonaOf(d.foe.persona);
 var isBossFloor = (d.type === 'boss' || /ボス/.test(dungeonTypeLabel(d)));
 showQuirkIntro({
  name: d.foe.name || '敵',
  icon: d.foe.icon || 'ghost',
  personaKey: d.foe.persona || '',
  quirkName: d.foe.personaName || pi.name,
  quirkIcon: pi.icon || 'target',
  quirkDesc: d.foe.quirk || pi.quirk
 }, { kicker: '地下' + d.floor + '階・' + dungeonTypeLabel(d), roleLabel: 'てき', sub: '地下' + d.floor + '階', boss: isBossFloor, life: 3000 });
}
function dungeonHitFoe(n) {
 var d = G && G.dungeon;
 updateDungeonHud();
 var el = document.getElementById('dgFoe');
 if (!el || !(n > 0)) return;
 el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit');
 var num = document.createElement('div');
 num.className = 'dg-hit-num';
 num.textContent = '+' + n;
 el.appendChild(num);
 setTimeout(function () { if (num.parentNode) num.parentNode.removeChild(num); }, 900);
}
function dungeonHurtFx(n) {
 damageFx(n, true);
 if (typeof effectScale === 'function' && effectScale() === 0) return;
 var el = dungeonFxEl('dg-hurt-flash', '', 700);
 if (el) el.classList.add('on');
}
function dungeonFoeDownFx() {
 if (typeof effectScale === 'function' && effectScale() === 0) return;
 var el = document.getElementById('dgFoe');
 if (el) { el.classList.add('down'); }
 dungeonFxEl('dg-ko', '<div class="dg-ko-rays" aria-hidden="true"></div><div class="dg-ko-ring r1" aria-hidden="true"></div><div class="dg-ko-ring r2" aria-hidden="true"></div><div class="dg-ko-text">BREAK!</div>', 1500);
 bigPop('BREAK!!', true);
}

/* ================= プレイ画面描画 ================= */
function modeTitle() {
 if (!G) return '';
 switch (G.mode) {
  case 'solo': return 'ソロ';
  case 'chaos': return 'カオスモード';
  case 'oneblock': return 'ワンブロックモード' + (G.oneShape ? '（' + shapeLabel(G.oneShape) + '）' : '');
  case 'time': return 'タイムアタック';
  case 'stage': return (G.daily ? 'デイリーチャレンジ ' + G.daily.date : 'ステージ '+ (G.stage ? G.stage.id : ''));
  case 'cpu': return 'CPU対戦・同時進行（'+ (G.cpu ? G.cpu.name + '／'+ G.cpu.tier : '') + '）';
  case 'ghost': return 'ゴースト対戦・' + (G.ghost ? G.ghost.name : '') + '（非同期）';
  case 'local': return 'ローカル対戦 '+ activeSide().name + '（ターン制・公平ルール）';
  case 'online': {
   var ogmTitle = normalizeOnlineGameMode(G.onlineGameMode);
   return 'オンライン・' + (ONLINE_MODE_LABEL[ogmTitle] || 'ソロ') + (onlineIsGachi() ? '（ガチ）' : '（通常）');
  }
  case 'dungeon': return 'ダンジョン 地下' + (G.dungeon ? G.dungeon.floor : 1) + '階';
  case 'reversal': return '逆転モード';
  case 'giant': return '巨大盤面 16×16';
  case 'coop': return '協力プレイ 2対2';
 }
 return '';
}
/* v38: 逆転モード・巨大盤面・協力プレイのHUD（通常の.play画面内に表示） */
function reversalHudHTML() {
 if (!G) return '';
 var N = boardSize(), filled = 0;
 (G.me.board || []).forEach(function (v) { if (v) filled++; });
 var total = N * N;
 var pct = Math.round((total - filled) / total * 100);
 var moves = G.movesCount || 0;
 var best = Number((P && P.stats && P.stats.reversalBestMoves) || 0);
 return '<span class="rev-chip big">のこり <b>' + filled + '</b> マス</span>' +
  '<span class="rev-chip">' + moves + ' 手</span>' +
  (best ? '<span class="rev-chip gold">ベスト ' + best + ' 手</span>' : '') +
  '<div class="rev-progress"><i style="width:' + pct + '%"></i><span>' + pct + '% 消えた</span></div>';
}
function giantHudHTML() {
 if (!G) return '';
 var best = Number((P && P.stats && P.stats.giantBest) || 0);
 return '<span class="giant-chip big">巨大盤面 <b>16×16</b></span>' +
  '<span class="giant-chip">ベスト ' + fmt(Math.max(best, G.me.score || 0)) + '</span>' +
  '<span class="giant-chip">ライン ' + (G.linesTotal || 0) + '本</span>';
}
function coopTeamHp(team) {
 if (!G || !G.coop || !G.coop.cpus) return 0;
 return coopTeamHpApp(team);
}
function coopMemberHp(m) {
 if (!m || m.alive === false) return 0;
 var filled = 0;
 (m.board || []).forEach(function (v) { if (v) filled++; });
 return clamp(100 - Math.round(filled / 64 * 100), 0, 100);
}
function coopMiniHTML(key) {
 var m = G.coop && G.coop.cpus ? G.coop.cpus[key] : null;
 if (!m) return '';
 return '<div class="coop-mini' + (m.alive ? '' : ' ko') + '" data-coop-mini="' + key + '">' +
  '<div class="coop-mini-head">' + ico(m.icon, 14) + '<b>' + esc(m.name) + '</b>' +
  '<span class="coop-tag' + (m.team === 0 ? ' ally' : '') + '">' + (m.team === 0 ? '味方' : '相手') + '</span></div>' +
  '<div class="coop-mini-board mini-board" data-coop-board="' + key + '"></div>' +
  '<div class="coop-hpbar"><i style="width:' + coopMemberHp(m) + '%"></i></div>' +
  '<div class="coop-mini-status" data-coop-status="' + key + '"></div></div>';
}
function coopPanelHTML() {
 var a = coopTeamHp(0), b = coopTeamHp(1);
 return '<div class="coop-panel">' +
  '<div class="coop-team-bars">' +
   '<div class="coop-team-bar a"><span>あなたのチーム HP <b>' + a + '</b></span><div class="coop-hpbar big"><i style="width:' + a + '%"></i></div></div>' +
   '<div class="coop-team-bar b"><span>相手チーム HP <b>' + b + '</b></span><div class="coop-hpbar big red"><i style="width:' + b + '%"></i></div></div>' +
  '</div>' +
  '<div class="coop-minis">' + coopMiniHTML('ally') + coopMiniHTML('opp1') + coopMiniHTML('opp2') + '</div>' +
  '<p class="coop-log" data-coop-log>' + esc((G.coop && G.coop.log) || 'バトル開始！ラインを消しておじゃまを送ろう') + '</p>' +
 '</div>';
}

function sideDangerPct(side) {
 if (!side || !side.board) return 0;
 var filled = 0;
 var totCells = side.board.length || 64;
 for (var i = 0; i < totCells; i++) if (side.board[i]) filled++;
 var pct = Math.round(filled / totCells * 100);
 if (side.tray && side.tray.length && !anyPlaceable(side.board, side.tray)) pct = 100;
 return clamp(pct, 0, 100);
}

function renderPlayScreen() {
 if (!G) return renderHome();
 var bf = equippedItem('boardframe');
 var bfStyle = '';
 if (bf && !G.fair) bfStyle = (bf.css ? cssDecl(bf.css) : 'border-color:'+ (bf.color || '#7cc4ff')) + ';box-shadow:0 0 22px '+ (bf.color || '#7cc4ff') + ',var(--shadow)';
 var skin = equippedItem('skin');
 var skinTxt = (!G.fair && skin && skinEffectText(skin)) ? (skin.name + '：'+ skinEffectText(skin)) : '';
 if (skinTxt.length > 28) skinTxt = skinTxt.slice(0, 28) + '…';
 var versus = isVersus();
 var html = '<div class="play'+ (versus ? ' versus-play' : '') + (G.mode === 'dungeon' ? ' dungeon-play' : '') + '"><div class="hud-all">';
 html += '<div class="hud-top">'+
  '<button class="pause-btn" data-act="pause" aria-label="ポーズ">'+ ico('pause', 26) + '</button>'+
  '<div class="hud-mode" id="hudMode">'+ esc(modeTitle()) + '</div>'+
  (G.mode === 'online' ? (function () {
   var ogmHud = normalizeOnlineGameMode(G.onlineGameMode);
   var gachiHud = onlineIsGachi();
   return '<span class="ol-hud-badge' + (gachiHud ? ' gachi' : '') + '">' +
    '<span class="ohb-mode">' + ico(ONLINE_MODE_ICON[ogmHud] || 'globe', 15) + esc(ONLINE_MODE_LABEL[ogmHud] || 'ソロ') + '</span>' +
    '<span class="ohb-rule">' + (gachiHud ? 'ガチ' : '通常') + '</span></span>';
  })() : '') +
  gadgetButtonHTML() +
  (G.hyperOn ? '<div class="hyper-hud" id="hyperHud"><span class="hh-ico">' + ico('hyper', 16) + '</span><div class="hh-bar"><i style="width:0%"></i></div><b>0%</b></div>' : '') +
  '<span class="hud-coin">'+ coinIco(21) + fmt(P.coins) + '</span></div>';
 html += '<div class="score-row">'+
  '<span class="best-box" id="bestLine"></span>'+
  '<div class="score-big" id="scoreBig">0</div>'+
  '<span class="combo-best" id="comboBest"></span></div>';
 if (!versus) {
  if (G.mode === 'stage') html += '<div class="moves-line" id="movesLine"></div>';
  if (G.mode === 'stage' && G.stage) {
   var gsNow = stageGimmicks(G.stage);
   if (gsNow.length && (!P.settings || P.settings.gimmickHints !== false)) {
    html += '<div class="gim-hud">' + gsNow.map(function (g) {
     return '<span class="gim-chip gim-' + g.id + '" title="' + esc(g.desc) + '">' + ico(g.icon, 14) + esc(g.label) + '</span>';
    }).join('') + '</div>';
   }
  }
  if (G.mode === 'chaos') html += '<div class="chaos-hud" id="chaosHud"></div>';
  if (G.mode === 'dungeon') html += '<div class="dg-hud" id="dgHud">' + dungeonHudHTML() + '</div>';
  if (G.mode === 'oneblock' && G.oneShape) {
   html += '<div class="oneblock-hud"><span class="ob-goal">目標 <b>' + fmt(ONE_BLOCK_GOAL) + '</b></span>' +
    '<span class="ob-shape">' + ico('brick', 18) + '今回のブロック <b>' + esc(shapeLabel(G.oneShape)) + '</b></span></div>' +
    '<div class="ob-bar"><i id="obBar"></i><span id="obNum">0 / ' + fmt(ONE_BLOCK_GOAL) + '</span></div>';
  }
  if (G.mode === 'time') html += '<div class="timer-big" id="timerBig">2:00</div>';
  if (G.mode === 'reversal') html += '<div class="rev-hud" id="revHud">' + reversalHudHTML() + '</div>';
  if (G.mode === 'giant') html += '<div class="giant-hud" id="giantHud">' + giantHudHTML() + '</div>';
  if (skinTxt) html += '<div class="skin-chip-row"><span class="skin-chip">'+ esc(skinTxt) + '</span></div>';
 } else {
  if (G.mode === 'local') html += '<div class="turn-line" id="turnBanner"></div>';
  /* v43: オンライン7モードも対戦画面で各モードのHUDを出す */
  if (G.mode === 'online') {
   var pmHud = playRuleMode();
   if (pmHud === 'chaos') html += '<div class="chaos-hud" id="chaosHud"></div>';
   if (pmHud === 'oneblock' && G.oneShape) {
    html += '<div class="oneblock-hud"><span class="ob-goal">目標 <b>' + fmt(ONE_BLOCK_GOAL) + '</b></span>' +
     '<span class="ob-shape">' + ico('brick', 18) + '今回のブロック <b>' + esc(shapeLabel(G.oneShape)) + '</b></span></div>' +
     '<div class="ob-bar"><i id="obBar"></i><span id="obNum">0 / ' + fmt(ONE_BLOCK_GOAL) + '</span></div>';
   }
   if (pmHud === 'time') html += '<div class="timer-big" id="timerBig">0:30</div>';
   if (pmHud === 'reversal') html += '<div class="rev-hud" id="revHud">' + reversalHudHTML() + '</div>';
   if (pmHud === 'giant') html += '<div class="giant-hud" id="giantHud">' + giantHudHTML() + '</div>';
  }
  /* v45: 対戦画面上部のカード枠（相手ミニ盤面・相手名・スコア・キケン度バー等）は全対戦で完全削除。
     相手情報や点差の代替表示も置かない。 */
 }
 html += '<div class="status-line" id="statusLine"></div>'+
  '<div class="diff-line" id="diffLine"></div>'+
  (G.mode === 'online'? '<div class="idle-warn hidden" id="idleWarn"></div>': '') +
  '<div class="combo-bar"><i id="comboBarFill"></i></div>';
 html += '<div id="targetBanner"></div>';
 html += '</div>';
 html += '<div class="play-main">';
 var fxNow = equippedSkinFx();
 var skinCls = skinEffectClass(equippedSkinId());
 html += '<div class="board-wrap'+ skinCls +'" id="boardWrap" data-fx="'+ fxNow.fam +'" style="'+ esc(bfStyle) +';--skin-glow:'+ esc(fxNow.glow) +'">'+
  (G.mode === 'local' ? '<div class="board-tag" id="boardTag"></div>' : '') +
  '<div id="board"></div><div class="ghost-layer" id="ghostLayer"></div><div class="fx-layer" id="fxLayer"></div></div>';

 html += '</div>';
 html += '<div class="play-rail">';
 html += '<div class="rail-fill rail-fill-top"></div>';
 if (G.mode === 'coop') html += '<div id="coopPanel">' + coopPanelHTML() + '</div>';
 html += '<div class="rail-group">';
 if (versus) html += '<div class="battle-log" id="battleLog"></div>';
 html += '<aside class="board-side" id="boardSide" style="display:none"></aside>';
 html += '<div class="tray'+ skinCls +'" id="tray" data-fx="'+ fxNow.fam +'" style="--skin-glow:'+ esc(fxNow.glow) +'"></div>';
 html += '<div class="drag-hint">ドラッグで置く／タップで選んで盤面タップでもOK</div>';
 html += '<div class="item-bar" id="itemBar"></div>';
 html += '</div>';
 html += '<div class="rail-fill rail-fill-bottom"></div>';
 html += '</div>'; /* play-rail */
 html += '</div>'; /* play */
 return html;
}

/* プレイ画面の自動レイアウト。
   画面の「幅」と「高さ」の両方から盤面の一辺を決めて、右レールの幅も
   残り幅に収まるように計算する。これで右端の見切れ・下のはみ出し・
   極端な縮小が起きない（iframe の中でも同じ計算になる）。 */
function layoutPlay() {
 if (screen !== 'play') return;
 var app = $('#app'), play = $('.play'), hud = $('.play .hud-all');
 if (!app || !play || !hud) return;
 var landscape = false;
 try { landscape = window.matchMedia('(orientation:landscape) and (min-width:760px)').matches; } catch (e) { landscape = window.innerWidth > window.innerHeight; }
 if (!landscape) {
  /* 縦向き・小さい画面はCSSの積み上げレイアウト（盤面は幅いっぱい） */
  play.style.removeProperty('--board-size');
  play.style.removeProperty('--rail-w');
  return;
 }
 var pw = play.clientWidth || app.clientWidth;
 var ph = play.clientHeight || app.clientHeight;
 if (!pw || !ph) return;
 var hudH = hud.offsetHeight || 0;
 var gap = 9;
 /* v21: 盤面を少し上に寄せ、下端にも操作余白を残す（タブレット全画面対策） */
 var bottomReserve = Math.round(clamp(ph * 0.05, 12, 34));
 var availH = ph - hudH - gap - bottomReserve;
 if (availH <= 0) availH = ph * 0.72;
 /* 盤面は高さで決まる（正方形）。右レールは「余った幅」をできるだけ使って
    トレイとアイテムを大きく見せる。盤面の1.35倍を上限にして、
    全体を中央に置いたときに左右の余白がそろうようにする。 */
 var railW = Math.round(clamp(pw * 0.44, 220, 660));
 var availW = pw - railW - gap;
 var size = Math.floor(Math.min(availW, availH));
 if (!isFinite(size) || size <= 0) size = Math.min(availW, availH);
 size = clamp(size, 150, 900);
 var railFit = Math.round(pw - size - gap);
 var railMax = Math.round(size * 1.35);
 railW = Math.round(clamp(Math.min(railFit, railMax), 210, 700));
 /* 盤面が小さくなりすぎるときは、レールを少し細くして盤面を優先する */
 if (size < 260) {
  railW = Math.round(clamp(Math.min(railFit, size * 1.2), 190, 700));
  availW = pw - railW - gap;
  size = clamp(Math.floor(Math.min(availW, availH)), 150, 900);
 }
 play.style.setProperty('--board-size', size + 'px');
 play.style.setProperty('--rail-w', railW + 'px');
}
function afterRenderPlay() {
 updateBoardUI();
 layoutPlay();
 updateTrayUI();
 updateHudUI();
 updateSideUI();
 if (G && G.mode === 'dungeon') updateDungeonHud();
 if (G && G.mode === 'coop') updateCoopUI(true);
 updateItemBarUI();
 bindBoardTap();
 if (G && playRuleMode() === 'time') updateTimerUI();
 if (G && playRuleMode() === 'chaos') updateChaosHud();
 try { updateHyperHudUI(); } catch (eHh) { /* noop */ }
 /* 画像フォント等の読み込みで高さが変わる場合に備えてもう一度合わせる */
 setTimeout(function () { if (screen === 'play') { layoutPlay(); updateTrayUI(); } }, 120);
}
function updateBoardUI(popCells) {
 var el = $('#board');
 if (el && G) {
  renderBoardInto(el, activeSide().board, false);
  if (popCells && popCells.length) {
   var cells = el.querySelectorAll('.cell, .bb-cell');
   var Npop = boardSize();
   popCells.forEach(function (c) {
    var cell = cells[c[1] * Npop + c[0]];
    if (cell) cell.classList.add('pop-in');
   });
  }
 }
 var ghost = $('#ghostLayer');
 if (ghost) ghost.innerHTML = '';
}
function trayCellSize() {
 var tray = $('#tray');
 var tw = tray && tray.clientWidth ? tray.clientWidth : 0;
 var th = tray && tray.clientHeight ? tray.clientHeight : 0;
 var slotW = tw ? (tw - 26) / 3 : window.innerWidth / 3.4;
 var slotH = th || slotW;
 /* 枠の高さも見て決める（大きい画面ではトレイのブロックを盤面に近い大きさに） */
 var cell = Math.min(slotW / 5.15, slotH / 5.15);
 return clamp(Math.floor(cell), 14, 42);
}
function updateTrayUI() {
 var tray = $('#tray');
 if (!tray || !G) return;
 var side = activeSide();
 /* ドラッグ中にトレイを作り直すと、setPointerCapture を持っている .tray-slot がDOMから消えて
    「掴んだまま動かない」状態になる（CPU戦・オンライン戦のダメージ／おじゃまがこの経路）。
    中身が同じなら作り直さず、置けるかどうかの見た目だけその場で更新する。 */
 if (drag) {
  if (!G.over && drag.srcEl && drag.srcEl.isConnected !== false && side.tray === drag.trayRef && side.tray[drag.idx] === drag.piece) {
   G._trayDirty = true;
   var slots = tray.querySelectorAll('.tray-slot');
   for (var si = 0; si < slots.length; si++) {
    var sIdx = Number(slots[si].dataset ? slots[si].dataset.idx : NaN);
    var sPiece = side.tray[sIdx];
    var sWrap = slots[si].querySelector('.tray-piece');
    if (!sPiece || !sWrap || sWrap.classList.contains('hidden-piece')) continue;
    var sOk = piecePlaceable(side.board, sPiece);
    sWrap.classList.toggle('unplaceable', !sOk);
   }
   return;
  }
  /* おじゃま・ゲーム終了などでトレイ自体が入れ替わった → 先にドラッグを安全に解いてから作り直す */
  stopDrag(true);
  if (!G.over) return; /* stopDrag 側で作り直し済み */
 }
 G._trayDirty = false;
 tray.innerHTML = '';
 side.tray.forEach(function (piece, idx) {
  var slot = document.createElement('div');
  slot.className = 'tray-slot' + (piece ? '' : ' empty');
  /* 枠の中のどこを触っても掴めるように、当たり判定はスロット側に持たせる */
  slot.dataset.idx = idx;
  var hideN = (G.mode === 'chaos') ? Number(chaosOps().hideTray || 0) : 0;
  if (piece && hideN && idx >= 3 - hideN) {
   slot.innerHTML = '<div class="tray-piece hidden-piece">?</div>';
   tray.appendChild(slot);
   return;
  }
  if (piece) {
   var placeable = piecePlaceable(side.board, piece);
   var wrap = document.createElement('div');
   wrap.className = 'tray-piece'+ (placeable ? '': ' unplaceable') + (G._trayPop ? ' pop-in': '') + (selectedPieceIdx === idx ? ' selected': '');
   wrap.dataset.idx = idx;
   wrap.appendChild(pieceEl(piece, trayCellSize()));
   slot.appendChild(wrap);
  }
  tray.appendChild(slot);
 });
 G._trayPop = false;
 bindTrayDrag();
}
var _scoreAnimId = 0;
function ensureScoreNum(el) {
 var span = el.querySelector('.score-num');
 if (!span) {
  el.innerHTML = '';
  span = document.createElement('span');
  span.className = 'score-num';
  span.textContent = '0';
  el.appendChild(span);
 }
 return span;
}
function setScoreDigits(el, value, prev) {
 var span = ensureScoreNum(el);
 if (prev == null && span._scoreVal === value) return;
 if (prev != null && prev === value && span._scoreVal === value) return;
 span._scoreVal = value;
 var digits = fmt(value).split('');
 var prevDigits = prev == null ? null : fmt(prev).split('');
 span.innerHTML = digits.map(function (ch, i) {
  var changed = !!(prevDigits && (prevDigits.length !== digits.length || prevDigits[i] !== ch));
  return '<span class="score-digit'+ (changed ? ' bounce': '') + '">'+ esc(ch) + '</span>';
 }).join('');
}
function animateScore(el, from, to, points) {
 var id = ++_scoreAnimId;
 el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
 if (points >0) {
  var plus = document.createElement('span');
  plus.className = 'score-plus';
  plus.textContent = '+'+ fmt(points) + '!';
  el.appendChild(plus);
  setTimeout(function () { plus.remove(); }, 1100);
 }
 var t0 = null, dur = 480, prevVal = from;
 setScoreDigits(el, from, null);
 function step(ts) {
  if (id !== _scoreAnimId || !document.body.contains(el)) return;
  if (!t0) t0 = ts;
  var k = Math.min(1, (ts - t0) / dur);
  var eased = 1 - Math.pow(1 - k, 3);
  var val = Math.round(from + (to - from) * eased);
  setScoreDigits(el, val, prevVal);
  prevVal = val;
  if (k < 1) requestAnimationFrame(step);
 }
 if (from !== to) requestAnimationFrame(step); else setScoreDigits(el, to, null);
}
function setHTMLIfChanged(el, html) { if (el && el._lastHTML !== html) { el._lastHTML = html; el.innerHTML = html; } }
function updateHudUI() {
 if (!G) return;
 var side = activeSide();
 var scoreEl = $('#scoreBig');
 if (scoreEl) {
  if (G._scoreAnim) {
   var anim = G._scoreAnim; G._scoreAnim = null;
   animateScore(scoreEl, anim.from, anim.to, anim.points);
  } else {
   setScoreDigits(scoreEl, side.score, null);
  }
 }
 var bestEl = $('#bestLine');
 if (bestEl) {
  if (G.mode === 'stage'&& G.stage) setHTMLIfChanged(bestEl, ico('target', 21) + esc(stageGoalText(G.stage)));
  else if (G.mode === 'time') setHTMLIfChanged(bestEl, ico('crown', 23) + fmt(Math.max(P.stats.timeBest || 0, side.score)));
  else setHTMLIfChanged(bestEl, ico('crown', 23) + fmt(Math.max(P.bestScore, side.score)));
 }
 var mvEl = $('#movesLine');
 if (mvEl) {
  if (G.mode === 'stage' && G.movesLeft != null) {
   setHTMLIfChanged(mvEl, ico('clock', 18) + 'のこり手数 <b class="' + (G.movesLeft <= 3 ? 'low' : '') + '">' + G.movesLeft + '</b>' +
    (G.timeLimit > 0 && G.stageLeft != null ? '<span class="stage-time' + (G.stageLeft <= 10 ? ' low' : '') + '">' + ico('hourglass', 17) + Math.max(0, Math.ceil(G.stageLeft)) + '秒</span>' : ''));
  } else setHTMLIfChanged(mvEl, '');
 }
 var cbEl = $('#comboBest');
 if (cbEl) setHTMLIfChanged(cbEl, ico('flame', 22) + fmt(Math.max(P.bestCombo || 0, G.bestComboRun || 0)));
 var pmHudU = playRuleMode();
 if (pmHudU === 'oneblock') {
  var obBar = $('#obBar');
  if (obBar) obBar.style.width = clamp(side.score / ONE_BLOCK_GOAL * 100, 0, 100) + '%';
  var obNum = $('#obNum');
  if (obNum) obNum.textContent = fmt(side.score) + ' / ' + fmt(ONE_BLOCK_GOAL);
 }
 if (pmHudU === 'reversal') {
  var revEl = $('#revHud');
  if (revEl) setHTMLIfChanged(revEl, reversalHudHTML());
 }
 if (pmHudU === 'giant') {
  var giantEl = $('#giantHud');
  if (giantEl) setHTMLIfChanged(giantEl, giantHudHTML());
 }
 var wrap = $('#boardWrap');
 if (wrap) {
  wrap.classList.toggle('combo-aura', side.combo >0);
  wrap.classList.toggle('turn-p1', G.mode === 'local' && G.turn === 0);
  wrap.classList.toggle('turn-p2', G.mode === 'local' && G.turn === 1);
  wrap.classList.remove('aura-1', 'aura-2', 'aura-3');
  if (side.combo >= 15) wrap.classList.add('aura-3');
  else if (side.combo >= 10) wrap.classList.add('aura-2');
  else if (side.combo >= 5) wrap.classList.add('aura-1');
 }
 var status = $('#statusLine');
 var graceMax = 3 + G.mods.graceBonus;
 if (status) {
  if (pmHudU === 'reversal') status.textContent = '置いたマスは反転：ブロックがあれば消える／空きマスなら置かれる。全部消したらクリア！';
  else if (pmHudU === 'giant') status.textContent = 'いつもの2倍、16×16の巨大盤面！ラインをそろえて消そう';
  else if (G.mode === 'stage'&& G.stage) status.textContent = '目標：'+ stageGoalText(G.stage) + '（現在 '+ stageProgressText() + '）';
  else if (side.combo <= 0) status.textContent = 'ラインを消してコンボを繋ごう';
  else if (side.grace >= graceMax) status.textContent = side.combo === 1 ? 'コンボ開始・次も消そう' : 'コンボ ' + side.combo;
  else status.textContent = 'コンボ ' + side.combo + '・あと'+ (side.grace + 1) + '回セーフ';
 }
 var fill = $('#comboBarFill');
 if (fill) {
  var w = side.combo >0 ? Math.min(100, side.combo * 12) * ((side.grace + 1) / (graceMax + 1)) : 0;
  fill.style.width = clamp(w, 0, 100) + '%';
 }
 var diffEl = $('#diffLine');
 if (diffEl) {
  /* v21: 配牌難易度の節目表示は全廃。裏で静かにランダム率が上がるだけにする。 */
  if (diffEl.innerHTML) diffEl.innerHTML = '';
  diffEl.classList.remove('max');
 }
 var banner = $('#turnBanner');
 if (banner && G.mode === 'local') {
  banner.innerHTML = '<span class="turn-chip p'+ (G.turn + 1) + '">'+ esc(activeSide().name) + 'のターン</span>'+
   '<span class="turn-sub">あと'+ (3 - G.placedThisTurn) + '個置ける</span>';
 }
 var hudMode = $('#hudMode');
 if (hudMode) hudMode.textContent = modeTitle();
 var boardTag = $('#boardTag');
 if (boardTag && G.mode === 'local') boardTag.textContent = activeSide().name + 'の盤面';
 if (status && isVersus() && side.combo <= 0) {
  status.textContent = G.mode === 'cpu' ? '同時進行！CPUも置いてくる'
   : G.mode === 'online' ? '同時進行！相手も置いてくる'
   : 'ラインを消してコンボを繋ごう';
 }
 if (status && G.scoreBoostUntil && Date.now() < G.scoreBoostUntil) {
  var boostSec = Math.max(0, Math.ceil((G.scoreBoostUntil - Date.now()) / 1000));
  status.textContent = 'スコア2倍！あと'+ boostSec + '秒／'+ status.textContent;
 }
 updateGadgetUI();
}
function updateSideUI() {
 if (!G) return;
 if (G.mode === 'dungeon') updateDungeonHud();
 /* v45: 対戦上部カードは全対戦で完全削除したため、ここではバトルログだけを更新する */
 var log = $('#battleLog');
 if (log) log.innerHTML = arr(G.battleLog).slice(-2).map(function (line) {
  return '<div>'+ esc(line) + '</div>';
 }).join('');
}

function rewardText(r) {
 if (!r) return '';
 var parts = [];
 if (r.coin || r.coins) parts.push('コイン'+ fmt(r.coin || r.coins));
 if (r.gem || r.gems) parts.push('エメラルド'+ fmt(r.gem || r.gems));
 return parts.join('') || 'なし';
}
function updateTimerUI() {
 var el = $('#timerBig');
 if (!el || !G) return;
 var t = Math.max(0, Math.ceil(G.timeLeft));
 if (el._timerSec === t) return;
 el._timerSec = t;
 el.textContent = Math.floor(t / 60) + ':'+ pad2(t % 60);
 el.classList.toggle('warn', t <= 30);
}
function itemsAllowed() {
 return G && !G.fair && G.mode !== 'local';
}
/* アイテム（ハンマー〜復活の羽など）はLv.3で解放。レベルが足りない間は一切使えない
   （ダンジョンは宝箱で拾った専用アイテムを使うので、レベルに関係なく使える） */
function itemsUnlocked() {
 if (G && G.mode === 'dungeon') return true;
 return !P || Number(P.level || 1) >= featureLevel('items');
}
var itemBarExpanded = false;
var ITEM_ORDER = ['item_hammer', 'item_bomb', 'item_laser', 'item_laser_v', 'item_shuffle', 'item_rotate', 'item_score_drink', 'item_golden_shield', 'item_clear_all', 'item_revive_feather', 'item_time_bonus', 'item_junk_cleaner', 'item_combo_potion', 'item_mega_bomb'];
/* いま使えるアイテムの所持数（ダンジョン中はダンジョン専用在庫を見る） */
function itemCountOf(item) {
 if (!item) return 0;
 if (G && G.mode === 'dungeon') return dungeonItemCount(item.id);
 return Number(P.items[item.id] || 0);
}
function itemConsumeFor(item, n) {
 var k = Math.abs(Number(n) || 1);
 if (G && G.mode === 'dungeon') { dungeonAddItem(item.id, -k); return; }
 P.items[item.id] = Math.max(0, Number(P.items[item.id] || 0) - k);
}
function updateItemBarUI() {
 var bar = $('#itemBar');
 if (!bar || !G) return;
 if (!itemsAllowed()) {
  bar.className = 'fair-note-bar';
  bar.innerHTML = '公平ルール：アイテム・スキン効果・イベントは使えないよ（スキンは見た目だけ）';
  bar.style.display = isVersus() ? '' : 'none';
  return;
 }
 bar.style.display = '';
 if (!itemsUnlocked()) {
  bar.className = (isVersus() ? 'item-bar versus-items ' : 'item-bar ') + 'items-locked';
  bar.innerHTML = '<div class="item-lock-note">' + ico('lock', 20) +
   '<span>アイテムは <b>Lv.' + featureLevel('items') + '</b> で解放（ソロで遊んでレベルを上げよう）</span></div>';
  var tbLock = $('#targetBanner');
  if (tbLock) tbLock.innerHTML = '';
  return;
 }
 var dungeon = (G.mode === 'dungeon');
 var items = arr(D.ITEMS).slice().sort(function (a, b) {
  var ia = ITEM_ORDER.indexOf(a.id), ib = ITEM_ORDER.indexOf(b.id);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
 });
 bar.className = (isVersus() ? 'item-bar versus-items' : 'item-bar') + (dungeon ? ' dungeon-items' : '');
 bar.innerHTML = (dungeon ? '<div class="dg-item-bar-note">' + ico('castle', 14) + 'ダンジョン専用：宝箱で拾った分だけ使える（持ち帰り不可）</div>' : '') +
  items.map(function (item) {
  var count = itemCountOf(item);
  var targeting = G.targeting && String(G.targeting.id) === String(item.id);
  var title = dungeon ? (item.name + (item.desc ? '：' + item.desc : '') + (count <= 0 ? '（宝箱で手に入れよう）' : ''))
   : (item.name + (item.desc ? '：' + item.desc : '') + (count <= 0 ? '（タップで購入）' : ''));
  return '<button class="item-btn' + (targeting ? ' targeting' : '') + (count <= 0 ? ' zero' : '') + '" data-act="use-item" data-arg="' + esc(item.id) + '"' +
   'title="' + esc(title) + '">' +
   '<span class="ico">' + itemIcon(item, 29) + '</span><span class="item-label">' + esc(itemDisplayName(item)) + '</span>' +
   '<span class="cnt">' + count + '</span>' + ((count <= 0 && !dungeon) ? '<span class="buy-hint">+</span>' : '') + '</button>';
 }).join('') +
  '<button class="item-help-btn" data-act="item-help">' + ico('help', 22) + '<span>アイテムって？</span></button>';
 var tb = $('#targetBanner');
 if (tb) {
  tb.innerHTML = G.targeting
   ? '<div class="target-banner">' + esc(itemDisplayName(G.targeting)) + '：' +
    (G.targetingMode === 'piece' ? '回したいピースをタップしてね' : '盤面のマスをタップしてね') +
    '　<button class="btn small ghost" data-act="cancel-target">やめる</button></div>'
   : '';
 }
}

var drag = null;
function bindTrayDrag() {
 $$('.tray-slot').forEach(function (el) {
  el.addEventListener('pointerdown', function (ev) { onPieceDown(ev, el); });
 });
}
/* ドラッグ中はページ側のスクロールやGAS iframe外への指移動に負けないよう、
   touch-action を全体で止める（クラスは掴んだ瞬間に付けて離したら外す） */
function setDragLock(on) {
 try {
  document.body.classList.toggle('dragging-piece', !!on);
  var app = $('#app');
  if (app) app.classList.toggle('dragging-piece', !!on);
 } catch (e) { /* noop */ }
}
/* モーダルが開いていないのに一時停止したまま（演出・モーダルの取りこぼし）を自動で解除する。
   フリーズしたように見える原因になるので、操作のたびに確認する。 */
function recoverStuckPause() {
 if (!G || !G.paused) return false;
 if (G._intro) return false;
 var mr = $('#modalRoot');
 if (mr && mr.innerHTML) return false;
 try { if (document.hidden) return false; } catch (e) { /* noop */ }
 G.paused = false;
 if (bgmPauseHold) releaseBgmHold();
 return true;
}
/* 前のジェスチャーの取りこぼし（pointerup/pointercancelが届かなかった等）かどうか。
   ・同じポインタIDの pointerdown            → 作り直す
   ・別IDでも「主ポインタ」（isPrimary）のdown → 前の指はもう離れているので取り残し
   ・2本目の指（isPrimary:false）             → 邪魔せず、いまのドラッグを続ける */
function dragIsStale(ev) {
 if (!drag) return false;
 if (!ev) return true;
 if (ev.pointerId === drag.pointerId) return true;
 /* 2本目の指（isPrimary:false）はドラッグが始まった直後でも邪魔しない＝いまのドラッグを続ける。 */
 if (ev.isPrimary === false) return false;
 /* まだ動かしていない（触っただけ）なら、手のひら等の取り残しとみなして掴み直す。 */
 if (!drag.moved) return true;
 return true;
}
function addDragListeners() {
 /* capture:true で window に付ける。途中の要素が stopPropagation しても取りこぼさない */
 try {
  window.addEventListener('pointermove', onDragMove, { passive: false, capture: true });
  window.addEventListener('pointerup', onDragUp, true);
  window.addEventListener('pointercancel', onDragUp, true);
 } catch (e) { /* 古いブラウザ向けの保険 */
  document.addEventListener('pointermove', onDragMove, { passive: false });
  document.addEventListener('pointerup', onDragUp);
  document.addEventListener('pointercancel', onDragUp);
 }
}
function removeDragListeners() {
 try {
  window.removeEventListener('pointermove', onDragMove, true);
  window.removeEventListener('pointerup', onDragUp, true);
  window.removeEventListener('pointercancel', onDragUp, true);
 } catch (e) { /* noop */ }
 document.removeEventListener('pointermove', onDragMove);
 document.removeEventListener('pointerup', onDragUp);
 document.removeEventListener('pointercancel', onDragUp);
}
function applyChaosGravity(board, up) {
 for (var x = 0; x < 8; x++) {
  var col = [];
  for (var y = 0; y < 8; y++) {
   var v = board[y * 8 + x];
   if (v) col.push(v);
  }
  for (var yy2 = 0; yy2 < 8; yy2++) {
   var val = 0;
   if (up) val = (yy2 >= 8 - col.length) ? col[yy2 - (8 - col.length)] : 0;
   else val = (yy2 < col.length) ? col[yy2] : 0;
   board[yy2 * 8 + x] = val;
  }
 }
}
function onPieceDown(ev, el) {
 if (!G || G.over) return;
 if (G.onlineFrozen) return;
 if (ev && ev.button != null && ev.button > 0) return; /* 右クリック・中クリックは掴まない */
 recoverStuckPause();
 if (drag) {
  if (!dragIsStale(ev)) return; /* 動かしている最中の2本目の指は無視 */
  stopDrag(true);                /* 取り残されたドラッグを掃除してから掴み直す */
 }
 if (G.paused) return;
 var idx = Number(el && el.dataset ? el.dataset.idx : NaN);
 var side = activeSide();
 var piece = side && side.tray ? side.tray[idx] : null;
 if (!piece) return;
 if (ev.cancelable !== false && ev.preventDefault) ev.preventDefault();
 initAudio();
 if (G.targeting && G.targetingMode === 'piece') { applyRotateItem(idx); return; }
 if (!piecePlaceable(side.board, piece)) {
  audioCall('dryFire');
  vibrate([30, 40, 30]);
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
  toast('置ける場所がないよ…');
  return;
 }
 try {
  var boardEl = $('#board');
  if (!boardEl) return;
  var rect = boardEl.getBoundingClientRect();
  var cell = rect.width / boardSize();
  var clone = pieceEl(piece, cell);
  clone.classList.add('drag-piece');
  /* pieceElement のインライン position:relative が .drag-piece の fixed を上書きし、
     クローンが本文末尾に置かれて大きく下にズレていた。ここで明示的に固定する */
  clone.style.position = 'fixed';
  clone.style.left = '0';
  clone.style.top = '0';
  clone.style.margin = '0';
  clone.style.zIndex = '90';
  clone.style.pointerEvents = 'none';
  clone.style.transformOrigin = '0 0';
  document.body.appendChild(clone);
  el.classList.add('dragging-src');
  /* 実際にドラッグを始める直前にだけポインタを捕まえる（掴まないタップで capture を残さない） */
  var captured = false;
  try {
   if (el && el.setPointerCapture && ev.pointerId != null) { el.setPointerCapture(ev.pointerId); captured = true; }
  } catch (e) { captured = false; }
  drag = {
   pointerId: ev.pointerId, idx: idx, piece: piece, clone: clone, srcEl: el, ghostKey: null,
   cell: cell, baseCell: cell, gx: null, gy: null, valid: false, hoverValid: false, moved: false,
   trayRef: side.tray,
   captureEl: captured ? el : null
  };
  setDragLock(true);
  moveDrag(ev);
 } catch (e) {
  /* 途中で失敗しても「掴んだまま動かない」状態を残さない */
  stopDrag(true);
  return;
 }
 audioCall('grab');
 vibrate(12);
 addDragListeners();
}
function dragCellFromEvent(ev) {
 var boardEl = $('#board');
 var rect = boardEl.getBoundingClientRect(); /* 盤面そのものの位置・大きさを毎回実測 */
 var N = boardSize();
 var cell = rect.width / N;
 drag.cell = cell;
 var lift = P.settings.dragLift;
 if (G && playRuleMode() === 'chaos') {
  var cOps = chaosOps();
  if (cOps.lift != null) lift = Number(cOps.lift);
  if (cOps.invertDrag) { /* ドラッグが上下逆に動く */ }
 }
 var anchorX = ev.clientX;
 var anchorY = ev.clientY - lift;
 var left = anchorX - (drag.piece.w * cell) / 2;
 var top = anchorY - (drag.piece.h * cell) / 2;
 var gx = Math.round((left - rect.left) / cell);
 var gy = Math.round((top - rect.top) / cell);
 if (G && playRuleMode() === 'chaos' && chaosOps().invertDrag) {
  gy = (N - 1) - gy;
  top = rect.top + (gy) * cell - (drag.piece.h * cell) / 2 + cell / 2;
 }
 return { gx: gx, gy: gy, left: left, top: top, rect: rect, cell: cell };
}
function onDragMove(ev) {
 if (!drag) return;
 if (ev.pointerId !== drag.pointerId) return; /* 2本目の指は無視 */
 if (drag.srcEl && drag.srcEl.isConnected === false) { hardCancelDrag(); return; } /* トレイが作り直されたら解除 */
 if (ev.preventDefault) ev.preventDefault();
 drag.moved = true;
 try { moveDrag(ev); } catch (e) { stopDrag(true); }
}
function moveDrag(ev) {
 var pos = dragCellFromEvent(ev);
 /* 盤面サイズが変わっても（回転・リサイズ）ゴーストと実物が同じ大きさになるよう拡縮 */
 var scale = drag.baseCell ? pos.cell / drag.baseCell : 1;
 drag.clone.style.transform = 'translate('+ pos.left + 'px,'+ pos.top + 'px) scale('+ scale + ')';
 drag.clone.style.left = '0'; drag.clone.style.top = '0';
 var side = activeSide();
 var snap = snapPlacement(side.board, drag.piece, pos.gx, pos.gy, ev, pos.rect, pos.cell);
 drag.gx = snap.gx; drag.gy = snap.gy; drag.valid = snap.valid;
 if (snap.valid && !drag.hoverValid) vibrate(6);
 drag.hoverValid = snap.valid;
 renderGhost(snap.gx, snap.gy, snap.valid);
}
function renderGhost(gx, gy, valid) {
 var layer = $('#ghostLayer');
 if (!layer || !drag) return;
 var side = activeSide();
 /* ゴースト差分スキップ: セル・可否・盤面（おじゃま落下等）・ピースが同じなら
    simulatePlace と innerHTML 再構築を丸ごと省く（pointermove の引っかかり対策） */
 var ghostKey = gx + ',' + gy + ',' + (valid ? 1 : 0) + ',' + drag.idx + ',' +
  drag.piece.color + ',' + side.board.join(',');
 if (drag.ghostKey === ghostKey && layer.innerHTML) return;
 drag.ghostKey = ghostKey;
 var palette = skinPalette();
 var html = '';
 var N = boardSize();
 var pct = 100 / N;
 var gapPx = 2;
 var cellGapTotal = gapPx * (N - 1) / N;
 var cellGapPer = gapPx / N;
 if (valid) {
  var sim = simulatePlace(side.board, drag.piece, gx, gy);
  sim.fullRows.forEach(function (ry) {
   html += '<div class="line-hl" style="left:0;top:'+ (ry * pct) + '%;width:100%;height:'+ pct +'%"></div>';
  });
  sim.fullCols.forEach(function (cx) {
   html += '<div class="line-hl" style="left:'+ (cx * pct) + '%;top:0;width:'+ pct +'%;height:100%"></div>';
  });
 }
 drag.piece.cells.forEach(function (c) {
  var x = gx + c[0], y = gy + c[1];
  if (x < 0 || x >= N || y < 0 || y >= N) return;
  html += '<div class="ghost-cell'+ (valid ? '': ' invalid') + '" style="left:calc('+ (x * pct) + '% + '+ (x * cellGapPer) + 'px);top:calc('+ (y * pct) +
   '% + '+ (y * cellGapPer) + 'px);width:calc('+ pct + '% - '+ cellGapTotal + 'px);height:calc('+ pct + '% - '+ cellGapTotal + 'px);background:'+ esc(palette[(drag.piece.color - 1) % 9]) + '"></div>';
 });
 layer.innerHTML = html;
}
var selectedPieceIdx = null;
function onDragUp(ev) {
 if (!drag) return;
 if (ev && ev.pointerId !== drag.pointerId) {
  /* 2本目の指の離脱は無視。主ポインタの終了なのにIDが違うなら取り残しなので掃除する */
  if (ev.isPrimary === false) return;
  stopDrag(true);
  return;
 }
 var d = drag;
 var finalPos = { gx: d.gx, gy: d.gy, valid: d.valid };
 /* ポインター終了時の確定: 最後の座標で判定し直し、近くの有効セルへスナップする */
 if (d.moved && ev && typeof ev.clientX === 'number' && isFinite(ev.clientX) && isFinite(ev.clientY) && ev.type !== 'pointercancel') {
  try {
   var p2 = dragCellFromEvent(ev);
   var sideF = activeSide();
   if (sideF) {
    var snapF = snapPlacement(sideF.board, d.piece, p2.gx, p2.gy, ev, p2.rect, p2.cell);
    if (snapF.valid) { finalPos.gx = snapF.gx; finalPos.gy = snapF.gy; finalPos.valid = true; }
   }
  } catch (eF) { /* 最後の判定をそのまま使う */ }
 }
 stopDrag(false);
 if (!G || G.over) return;
 /* おじゃま等でトレイが作り直されていたら、古い index のピースは置かない */
 if (d.srcEl && d.srcEl.isConnected === false) return;
 if (finalPos.valid && finalPos.gx != null && d.moved) {
  selectedPieceIdx = null;
  doPlace(d.idx, finalPos.gx, finalPos.gy);
 } else if (!d.moved) {
  /* タップで選択 → 盤面タップで置く */
  selectedPieceIdx = (selectedPieceIdx === d.idx) ? null : d.idx;
  updateTrayUI();
  if (selectedPieceIdx != null) toast('置きたい場所をタップしてね');
  var ghost = $('#ghostLayer');
  if (ghost) ghost.innerHTML = '';
 } else {
  var wrap = $('#boardWrap');
  if (wrap) {
   var rect = wrap.getBoundingClientRect();
   if (ev && ev.clientX >= rect.left && ev.clientX <= rect.right && ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
    audioCall('dryFire');
    vibrate([25, 35, 25]);
   }
  }
  updateTrayUI();
  var ghost2 = $('#ghostLayer');
  if (ghost2) ghost2.innerHTML = '';
 }
}
/* canceled=true は「置かずに取り消す」。掴んだまま動かなくなる状態を必ずここで解く */
function stopDrag(canceled) {
 removeDragListeners();
 var d = drag;
 drag = null;
 if (d && G) G._trayDirty = false; /* ここから先で必要なら作り直す */
 if (!d) return;
 try { if (d.clone && d.clone.remove) d.clone.remove(); } catch (e) { /* noop */ }
 try { if (d.srcEl && d.srcEl.classList) d.srcEl.classList.remove('dragging-src'); } catch (e) { /* noop */ }
 try {
  if (d.captureEl && d.captureEl.releasePointerCapture && d.pointerId != null) {
   if (!d.captureEl.hasPointerCapture || d.captureEl.hasPointerCapture(d.pointerId)) d.captureEl.releasePointerCapture(d.pointerId);
  }
 } catch (e) { /* noop */ }
 setDragLock(false);
 if (!canceled) return;
 try {
  var ghost = $('#ghostLayer');
  if (ghost) ghost.innerHTML = '';
 } catch (e) { /* noop */ }
 try {
  if (screen === 'play' && G && !G.over && $('#tray')) updateTrayUI();
 } catch (e2) { /* noop */ }
}
function hardCancelDrag() {
 if (!drag) return;
 stopDrag(true);
}
/* OSジェスチャー・通知・アプリ切替・画面外離脱で pointerup が届かなくても、
   「掴んだまま」が残らないよう必ず解除する */
window.addEventListener('blur', function () { hardCancelDrag(); });
document.addEventListener('visibilitychange', function () { if (document.hidden) hardCancelDrag(); });
document.addEventListener('touchcancel', function () { hardCancelDrag(); }, true);
document.addEventListener('lostpointercapture', function (ev) {
 if (!drag || !ev) return;
 /* 掴んでいた要素がDOMから消えた（トレイ作り直し等）場合は、pointerup を待たず必ず解除する */
 if (drag.srcEl && drag.srcEl.isConnected === false) { hardCancelDrag(); return; }
 if (drag.captureEl) return; /* setPointerCapture を使ったときは pointerup に任せる */
 if (ev.target === drag.srcEl) hardCancelDrag();
}, true);
document.addEventListener('pointermove', function (ev) {
 /* マウスはボタンが離れたまま move が来たら、upの取りこぼしとみなして解除 */
 if (drag && ev.pointerType === 'mouse' && ev.buttons === 0) hardCancelDrag();
}, true);

function bindBoardTap() {
 var wrap = $('#boardWrap');
 if (!wrap) return;
 wrap.addEventListener('pointerdown', function (ev) {
  if (!G || G.over) return;
  if (G.onlineFrozen) return;
  if (ev && ev.button != null && ev.button > 0) return;
  recoverStuckPause();
  if (G.paused) return;
  var rect = $('#board').getBoundingClientRect();
  var N = boardSize();
  var cell = rect.width / N;
  var x = Math.floor((ev.clientX - rect.left) / cell);
  var y = Math.floor((ev.clientY - rect.top) / cell);
  if (G.targeting && G.targetingMode === 'cell') {
   if (x >= 0 && x < N && y >= 0 && y < N) applyCellItem(x, y);
   return;
  }
  if (selectedPieceIdx != null) {
   var side = activeSide();
   var piece = side.tray[selectedPieceIdx];
   if (!piece) { selectedPieceIdx = null; return; }
   var gx = x - Math.floor(piece.w / 2), gy = y - Math.floor(piece.h / 2);
   /* タップ配置も最寄りの置ける位置へスナップ（少しズレても置ける） */
   var snapTap = snapPlacement(side.board, piece, gx, gy, null, rect, cell);
   if (snapTap.valid) { gx = snapTap.gx; gy = snapTap.gy; }
   if (P.settings && P.settings.tapConfirm) {
    /* 誤タップ防止: 同じ場所をもう一度タップしたときだけ置く */
    if (G._tapConfirm && G._tapConfirm.idx === selectedPieceIdx && G._tapConfirm.x === gx && G._tapConfirm.y === gy) {
     G._tapConfirm = null;
    } else {
     G._tapConfirm = { idx: selectedPieceIdx, x: gx, y: gy, at: Date.now() };
     audioCall('uiToggle', false);
     toast('もう一度同じ場所をタップで置くよ');
     renderGhost(gx, gy, canPlaceAt(side.board, piece, gx, gy));
     return;
    }
   }
   if (canPlaceAt(side.board, piece, gx, gy)) {
    var idx = selectedPieceIdx;
    selectedPieceIdx = null;
    doPlace(idx, gx, gy);
   } else {
    audioCall('dryFire');
    vibrate([25, 35, 25]);
    toast('そこには置けないよ');
   }
  }
 });
}

/* ================= 配置・コンボ・演出 ================= */
/* --- ドーパミン演出ヘルパー（SVG/CSS/Canvasのみ・絵文字なし・effectScale連動） --- */
function boardPoint(px, py) {
 /* 盤面座標(0〜N)を boardWrap 内のCSS pxに変換 */
 var wrap = $('#boardWrap');
 var board = $('#board');
 if (!wrap || !board) return null;
 var N = boardSize();
 var wr = wrap.getBoundingClientRect(), br = board.getBoundingClientRect();
 return {
  wrap: wrap,
  x: (br.left - wr.left) + (px + 0.5) * br.width / N,
  y: (br.top - wr.top) + (py + 0.5) * br.height / N
 };
}
function clearBurstParticles(sim) {
 if (!sim || !sim.clearedCells || !sim.clearedCells.length) return;
 if (effectScale() === 0 || typeof E.burst !== 'function') return;
 var colors = (sim._clearedColors && sim._clearedColors.length) ? sim._clearedColors : skinPalette();
 var step = Math.max(1, Math.ceil(sim.clearedCells.length / 10));
 sim.clearedCells.forEach(function (c, i) {
  if (i % step) return;
  var p = boardPoint(c[0], c[1]);
  if (!p) return;
  try {
   E.burst(p.wrap, p.x, p.y, {
    count: Math.max(5, Math.round((10 + sim.lines * 3) * effectScale())),
    colors: colors, power: 240 + sim.lines * 45, size: 8, gravity: 900
   });
  } catch (e) { /* noop */ }
 });
}
function allClearFx() {
 if (effectScale() === 0) { bigPop('ALL CLEAR', true); return; }
 var hold = document.createElement('div');
 hold.className = 'allclear-hold';
 document.body.appendChild(hold);
 /* 0.12秒の短いため → 白フラッシュ → 虹色リング → ALL CLEAR → 紙吹雪 */
 setTimeout(function () {
  hold.remove();
  flashScreen();
  var wrap = $('#boardWrap');
  if (wrap) {
   var ring = document.createElement('div');
   ring.className = 'rainbow-ring';
   wrap.appendChild(ring);
   setTimeout(function () { ring.remove(); }, 1200);
  }
  bigPop('ALL CLEAR', true);
  confetti(120);
 }, 120);
}
function damageFx(damage, taken) {
 if (!(damage > 0) || effectScale() === 0) return;
 var wrap = $('#boardWrap');
 if (wrap) {
  var pop = document.createElement('div');
  pop.className = 'dmg-pop';
  pop.textContent = '-'+ Math.round(damage);
  wrap.appendChild(pop);
  setTimeout(function () { pop.remove(); }, 900);
  var vig = document.createElement('div');
  vig.className = 'red-vignette';
  wrap.appendChild(vig);
  setTimeout(function () { vig.remove(); }, 620);
  if (taken) { wrap.classList.remove('jam-hit'); void wrap.offsetWidth; wrap.classList.add('jam-hit'); }
 }
 var bar = $('#hpRows .hp-bar.'+ (taken ? 'green': 'red'));
 if (bar) {
  bar.classList.remove('hit-flash'); void bar.offsetWidth; bar.classList.add('hit-flash');
  setTimeout(function () { bar.classList.remove('hit-flash'); }, 500);
 }
}
function jamFx() {
 if (effectScale() === 0) return;
 var wrap = $('#boardWrap');
 if (wrap) {
  var crack = document.createElement('div');
  crack.className = 'jam-crack';
  wrap.appendChild(crack);
  setTimeout(function () { crack.remove(); }, 950);
  wrap.classList.remove('jam-hit'); void wrap.offsetWidth; wrap.classList.add('jam-hit');
 }
 bigPop('JAM!');
}
function levelUpBand() {
 if (effectScale() === 0) return;
 var el = document.createElement('div');
 el.className = 'level-band';
 el.innerHTML = '<span>LEVEL UP</span>';
 document.body.appendChild(el);
 setTimeout(function () { el.remove(); }, 1320);
}

function fxAtCell(x, y, html) {
 var layer = $('#fxLayer');
 if (!layer) return;
 var pct = 100 / boardSize();
 var wrap = document.createElement('div');
 wrap.innerHTML = html;
 var el = wrap.firstChild;
 el.style.left = ((x + 0.5) * pct) + '%';
 el.style.top = ((y + 0.5) * pct) + '%';
 layer.appendChild(el);
 setTimeout(function () { el.remove(); }, 1100);
}
function placementEffects(piece, gx, gy, sim, points) {
 var scale = effectScale();
 var layer = $('#fxLayer');
 if (!layer) return;
 var pct = 100 / boardSize();
 /* 配置ポップ */
 piece.cells.forEach(function (c) {
  var ring = document.createElement('div');
  ring.className = 'pop-ring';
  ring.style.left = ((gx + c[0]) * pct) + '%';
  ring.style.top = ((gy + c[1]) * pct) + '%';
  ring.style.width = pct + '%'; ring.style.height = pct + '%';
  layer.appendChild(ring);
  setTimeout(function () { ring.remove(); }, 420);
 });
 var hasFx = sim.lines > 0 || (sim.erasedCells && sim.erasedCells.length > 0);
 if (hasFx && scale >0) {
  flashScreen();
  /* 光の柱 */
  sim.fullRows.forEach(function (ry) {
   var p = document.createElement('div');
   p.className = 'pillar h';
   p.style.left = '0'; p.style.width = '100%';
   p.style.top = (ry * pct) + '%'; p.style.height = pct + '%';
   layer.appendChild(p); setTimeout(function () { p.remove(); }, 540);
  });
  sim.fullCols.forEach(function (cx) {
   var p = document.createElement('div');
   p.className = 'pillar';
   p.style.top = '0'; p.style.height = '100%';
   p.style.left = (cx * pct) + '%'; p.style.width = pct + '%';
   layer.appendChild(p); setTimeout(function () { p.remove(); }, 540);
  });
  /* 粒子・マズルフラッシュ・薬莢・トレーサー（単発の重い一発の演出） */
  var palette = skinPalette();
  clearBurstParticles(sim);
  var center = sim.clearedCells[Math.floor(sim.clearedCells.length / 2)] || [gx, gy];
  fxAtCell(center[0], center[1], '<div class="muzzle"></div>');  var particleCount = Math.round((14 + sim.lines * 10) * scale);
  for (var i = 0; i < particleCount; i++) {
   var c = pick(sim.clearedCells);
   var star = Math.random() < 0.35;
   var size = star ? 13 : 6 + Math.random() * 6;
   var ang = Math.random() * Math.PI * 2, dist = 34 + Math.random() * 86;
   var el = document.createElement('div');
   el.className = 'particle';
   if (star) { el.innerHTML = ico('star', size); el.style.color = '#ffd83d'; }
   el.style.fontSize = size + 'px';
   el.style.width = size + 'px'; el.style.height = size + 'px';
   el.style.background = star ? 'transparent': palette[Math.floor(Math.random() * 9)];
   el.style.left = ((c[0] + 0.5) * pct) + '%';
   el.style.top = ((c[1] + 0.5) * pct) + '%';
   el.style.setProperty('--dx', (Math.cos(ang) * dist) + 'px');
   el.style.setProperty('--dy', (Math.sin(ang) * dist - 26) + 'px');
   layer.appendChild(el);
   (function (node) { setTimeout(function () { node.remove(); }, 700); })(el);
  }
  for (var s = 0; s < Math.min(3 + sim.lines, 7); s++) {
   var shell = document.createElement('div');
   shell.className = 'shell';
   shell.style.left = ((center[0] + 0.5) * pct) + '%';
   shell.style.top = ((center[1] + 0.5) * pct) + '%';
   shell.style.setProperty('--dx', (40 + Math.random() * 90) + 'px');
   shell.style.setProperty('--dy', (60 + Math.random() * 90) + 'px');
   layer.appendChild(shell);
   (function (node) { setTimeout(function () { node.remove(); }, 760); })(shell);
  }
  var tracer = document.createElement('div');
  tracer.className = 'tracer';
  tracer.style.left = '4%';
  tracer.style.top = ((center[1] + 0.5) * pct) + '%';
  tracer.style.width = '92%';
  tracer.style.setProperty('--ang', (Math.random() * 14 - 7) + 'deg');
  layer.appendChild(tracer);
  setTimeout(function () { tracer.remove(); }, 340);
  var wrap = $('#boardWrap');
  if (wrap) { wrap.classList.remove('recoil'); void wrap.offsetWidth; wrap.classList.add('recoil'); }
  confetti(sim.allClear ? 90 : 55);
 }
 if (hasFx && sim.clearedCells) {
  sim.clearedCells.forEach(function (c, i) {
   var g = document.createElement('div');
   g.className = 'clear-ghost blk';
   g.style.left = (c[0] * pct) + '%';
   g.style.top = (c[1] * pct) + '%';
   g.style.width = pct + '%'; g.style.height = pct + '%';
   g.style.setProperty('--c', (sim._clearedColors && sim._clearedColors[i]) || '#ffffff');
   g.style.animationDelay = (Math.abs(c[0] - gx) + Math.abs(c[1] - gy)) * 22 + 'ms';
   layer.appendChild(g);
   setTimeout(function () { g.remove(); }, 520);
  });
 }
 if (points >0 && !G._scoreAnim) {
  var fs = document.createElement('div');
  fs.className = 'float-score';
  fs.textContent = '+'+ fmt(points);
  fs.style.left = ((gx + piece.w / 2) * pct) + '%';
  fs.style.top = ((gy + piece.h / 2) * pct) + '%';
  layer.appendChild(fs);
  setTimeout(function () { fs.remove(); }, 1050);
 }
 if (sim.allClear) {
  allClearFx();
  setTimeout(function () { confetti(70); }, 300);
 } else if (sim.lines >0 && sim.comboAfter >= 2) {
  /* コンボの「○Combo!」文字は出さない（音とスコア・コンボ数の加算だけ） */
  audioCall('comboUp', sim.comboAfter);
 } else if (sim.lines >= 3) bigPop('Amazing!');
 else if (sim.lines === 2) bigPop('Great!');
}function doPlace(idx, gx, gy) {
 if (!G || G.over || G.paused || G.onlineFrozen) return;
 var side = activeSide();
 var piece = side.tray[idx];
 if (!piece || !canPlaceAt(side.board, piece, gx, gy)) return;
 G.lastInputAt = Date.now();
 var sim = simulatePlace(side.board, piece, gx, gy);
 var paletteBefore = skinPalette();
 var Nplace = boardSize();
 sim._clearedColors = (sim.clearedCells || []).map(function (c) {
  var v = side.board[c[1] * Nplace + c[0]];
  return v ? paletteBefore[(v - 1) % 9] : paletteBefore[(piece.color - 1) % 9];
 });
 var scoreBefore = side.score;
 side.board = enginePlace(side.board, piece, gx, gy, sim);
 side.tray[idx] = null;
 G.placements++;
 if (isReversalRule()) G.movesCount = (G.movesCount || 0) + 1;
 track('placements', 1);
 /* コンボ: 消去で +ライン数＆猶予回復。消去なし3回までセーフ、4回目で途切れる */
 var graceMax = 3 + G.mods.graceBonus;
 if (sim.lines >0) {
  side.combo += sim.lines;
  side.grace = graceMax;
  G.clearedThisTurn = true;
  G.clearsTotal++;
  G.linesTotal += sim.lines;
  track('clears', 1);
  track('lines', sim.lines);
  track('bestCombo', side.combo, true);
  if (sim.allClear) track('allClears', 1);
  if (sim.allClear) side.randomTurnsLeft = RANDOM_TURNS_AFTER_CLEAR;
  /* ステージギミック：指定色消しのカウント（ダンジョンの「指定色の間」も同じ数え方） */
  var colorGoalCol = 0;
  if (G.stage && G.stage.goal && G.stage.goal.type === 'color') colorGoalCol = G.stage.goal.color;
  else if (G.mode === 'dungeon' && G.dungeon && G.dungeon.goal && G.dungeon.goal.key === 'color') colorGoalCol = Number(G.dungeon.goal.color || 0);
  if (colorGoalCol) G.colorCleared = (G.colorCleared || 0) + (sim.colorHits[colorGoalCol] || 0);
  /* コンボのカットイン（黒い「○ COMBO!」の帯）は出さない。音だけ鳴らす */
  if (side.combo >= 5 && (!P.settings || P.settings.comboCutin !== false) && effectScale() > 0) {
   var lastCut = G._lastCutCombo || 0;
   if (side.combo - lastCut >= 3) {
    G._lastCutCombo = side.combo;
    audioCall('comboCut', side.combo);
   }
  }
  if (sim.iceHits && sim.iceHits.length) audioCall('gimmickBreak', 'ice');
  if (sim.bombs && sim.bombs.length) { audioCall('gimmickBreak', 'bomb'); flashScreen(); vibrate([50, 40, 100]); }
  if (G.iceBroken != null) G.iceBroken += (sim.iceBroken || []).length;
  if (G.bombsCleared != null && sim.bombs) G.bombsCleared += sim.bombs.length;
  if (sim.coinHits) {
   var coinGainG = sim.coinHits * 12;
   P.coins += coinGainG;
   track('coinsEarned', coinGainG);
   toast('コインマス ボーナス +' + coinGainG + 'コイン');
  }
  if (sim.x2Hits) toast('2倍マス！スコア2倍');
 } else if (side.combo >0) {
  if (G.comboProtect) { G.comboProtect = false; toast('コンボ守った！'); }
  else {
   if (!(playRuleMode() === 'chaos' && chaosOps().graceInf)) {
    side.grace--;
    if (side.grace < 0) { side.combo = 0; side.grace = graceMax; }
   }
  }
 }
 G.bestComboRun = Math.max(G.bestComboRun, side.combo);
 sim.comboAfter = side.combo;
 if (G.mode !== 'local'&& side.combo >(P.bestCombo || 0)) P.bestCombo = side.combo;
 if (playRuleMode() === 'time' && sim.lines >0) {
  G.timeLeft += sim.lines * 3;
  toast('+'+ (sim.lines * 3) + '秒！');
  updateTimerUI();
 }
 /* スコア */
 var chaosOpsNow = (playRuleMode() === 'chaos') ? chaosOps() : {};
 var hmNow = (typeof hyperActiveMods === 'function') ? hyperActiveMods() : { active: false, scoreMul: 1, lineScoreMul: 1, comboStepAdd: 0, allClearMul: 1, junkSendMul: 1, coinMul: 1, expMul: 1, junkCut: 0, allClearJunk: 0, randomClearEvery: 0, randomClearCells: 3 };
 var cmStep = Number(G.mods.comboStepAdd || 0) + Number(hmNow.comboStepAdd || 0);
 var comboMul = sim.lines >0 ? (1 + side.combo * (SCORE_COMBO_STEP + cmStep)) * (Number(chaosOpsNow.comboMul) || 1) : 1;
 var eventMul = G.fair ? 1 : eventScoreMulFor(piece);
 var boost = (G.scoreBoostUntil && Date.now() < G.scoreBoostUntil) ? 2 : 1;
 /* スコア: 置くだけでガッと貯まる（1マス30点＋配置ボーナス40点）。消去はライン数に応じてさらに大きく加点 */
 var allClearBonus = SCORE_ALL_CLEAR * (Number(chaosOpsNow.allClearMul) || 1) * Number(G.mods.allClearMul || 1) * Number(hmNow.allClearMul || 1);
 var placeBase = (piece.cells.length * SCORE_PLACE_CELL + SCORE_PLACE_BONUS) * (Number(chaosOpsNow.placeMul) || 1);
 var lineBase = (sim.lines * SCORE_LINE_BASE + sim.lines * sim.lines * SCORE_LINE_SQ) * Number(G.mods.lineScoreMul || 1) * Number(hmNow.lineScoreMul || 1);
 var basePoints = placeBase + lineBase + (sim.allClear ? allClearBonus : 0);
 var chaosScoreMul = (playRuleMode() === 'chaos' && chaosOpsNow.scoreMul != null) ? Number(chaosOpsNow.scoreMul) : 1;
 var dgMul = (G.mode === 'dungeon' && G.dungeon) ? Number(G.dungeon.scoreMul || 1) : 1;
 var points = Math.round(basePoints * comboMul * G.mods.scoreMul * Number(hmNow.scoreMul || 1) * eventMul * boost * chaosScoreMul * dgMul);
 if (sim.x2Hits) points *= 2;
 if (!isFinite(points)) points = 0;
 G.scoreBoost = 1;
 side.score += points;
 if (side.score > scoreBefore && (side === G.me || G.mode === 'local')) notifyTrayDifficulty(scoreBefore, side.score);
 if (G.mode === 'dungeon' && !G.finished) dungeonAfterPlace(piece, sim);
 G._scoreAnim = { from: scoreBefore, to: side.score, points: points };
 track('totalScore', points);
 track('maxScore', side.score, true);
 /* 音・振動 */
 if (isReversalRule()) {
  if (sim.allClear) { audioCall('allClear'); vibrate([60, 50, 90, 50, 140]); }
  else if (sim.erased > 0) { audioCall('clear', 1, side.combo || 1); vibrate([35, 30, 55]); }
  else { audioCall('place', piece.cells.length); vibrate(18); }
 } else if (sim.allClear) { audioCall('allClear'); vibrate([60, 50, 90, 50, 140]); }
 else if (sim.lines >0) { audioCall('clear', sim.lines, side.combo); vibrate(sim.lines >= 2 ? [45, 40, 80] : [35, 30, 55]); }
 else { audioCall('place', piece.cells.length); vibrate(18); }
 if (sim.allClear) toast('全消しボーナス +' + fmt(Math.round(allClearBonus * comboMul * G.mods.scoreMul * eventMul * boost * chaosScoreMul)) + '！', 2200);
 updateBoardUI(piece.cells.map(function (c) { return [gx + c[0], gy + c[1]]; }));
 placementEffects(piece, gx, gy, sim, points);
 if (isReversalRule() && sim.allClear) {
  updateHudUI(); updateTrayUI(); updateSideUI();
  if (G.mode === 'online') { onlineSendWin(); return; }
  reversalGameOver(); return;
 }
 /* ステージギミック：爆弾のカウントダウンとおじゃま降り */
 if (G.mode === 'stage' && !G.finished) {
  var boomNow = false;
  if (G.bombTurns) {
   Object.keys(G.bombTurns).forEach(function (k) {
    var bi2 = Number(k);
    if (side.board[bi2] !== CELL_BOMB) { delete G.bombTurns[k]; return; }
    G.bombTurns[k] = Number(G.bombTurns[k]) - 1;
    if (G.bombTurns[k] <= 0) boomNow = true;
   });
  }
  if (boomNow) { updateBoardUI(); stageFail('爆弾が爆発した！'); return; }
  var gidsNow = G.stage.gimmicks || stageGimmickIds(G.stage);
  if (gidsNow.indexOf('junkRain') >= 0) {
   G.rainCount = (G.rainCount || 0) + 1;
   if (G.rainCount % 3 === 0) {
    var empties = [];
    side.board.forEach(function (v, i2) { if (!v) empties.push(i2); });
    if (empties.length) {
     shuffle(empties);
     side.board[empties[0]] = JUNK;
     toast('おじゃまが降ってきた！');
     audioCall('gimmickBreak', 'junk');
     updateBoardUI();
    }
   }
  }
  if (G.bombTurns && Object.keys(G.bombTurns).length) {
   var minB = 99;
   Object.keys(G.bombTurns).forEach(function (k) { minB = Math.min(minB, Number(G.bombTurns[k])); });
   audioCall('bombTick', minB <= 2);
  }
 }
 /* 対戦（サバイバル）: 相手の盤面におじゃまブロックを送る（HPダメージなし） */
 if (isVersus() && sim.lines >0) {
  var atkMods = (G.mode === 'local') ? null : (hmNow.active ? (function () { var mm = {}; for (var mk in G.mods) mm[mk] = G.mods[mk]; mm.junkSendMul = Number(G.mods.junkSendMul || 1) * Number(hmNow.junkSendMul || 1); mm.damageMul = Number(G.mods.damageMul || 1) * Number(hmNow.junkSendMul || 1); return mm; })() : G.mods);
  var atk = attackFor(sim.lines, side.combo, sim.allClear, atkMods);
  track('damage', atk.damage);
  track('junk', atk.junk);
  G.sentJunk = (G.sentJunk || 0) + (atk.junk || 0);
  addBattleLog(attackLogText(G.mode === 'local' ? side.name : 'プレイヤー', sim.lines, side.combo, atk));
  if (G.mode === 'cpu') {
   if (atk.junk) materializeJunk(G.opp, atk.junk);
  } else if (G.mode === 'local') {
   if (atk.junk) materializeJunk(otherSide(), atk.junk);
  } else if (G.mode === 'online') {
   onlineAttack(atk.junk);
  }
  if (atk.junk) {
   damageFx(atk.junk, false);
   toast('おじゃまブロック×' + atk.junk + 'を送った！', 1500);
  }
 }
 /* v45: キャラクター効果（全消し爆発・一定消去ごとのランダムマス消去・ハイパーチャージ・トロフィー） */
 if (!G.fair && side === G.me) {
  try {
   var gearAllClearJunk = Math.round((Number(G.mods.allClearJunk) || 0) + (hmNow.active ? Number(hmNow.allClearJunk || 0) : 0));
   if (sim.allClear && gearAllClearJunk > 0) {
    if (G.mode === 'online') onlineAttack(gearAllClearJunk);
    else if (G.mode === 'cpu' || G.mode === 'ghost') materializeJunk(G.opp, gearAllClearJunk);
    toast('全消し爆発！おじゃま+' + gearAllClearJunk + '個！', 1700);
   }
   var rcEvery = hmNow.active && hmNow.randomClearEvery ? hmNow.randomClearEvery : Number(G.mods.randomClearEvery || 0);
   if (sim.lines > 0 && rcEvery > 0) {
    G.clearStreakForGear = (Number(G.clearStreakForGear) || 0) + 1;
    if (G.clearStreakForGear % rcEvery === 0) {
     var rcCells = hmNow.active && hmNow.randomClearCells ? hmNow.randomClearCells : Number(G.mods.randomClearCells || 3);
     var poolRC = [];
     for (var rci = 0; rci < side.board.length; rci++) if (side.board[rci]) poolRC.push(rci);
     shuffle(poolRC);
     var killedRC = 0;
     poolRC.slice(0, rcCells).forEach(function (ii) { if (side.board[ii] && side.board[ii] < CELL_ICE) { side.board[ii] = 0; killedRC++; } });
     if (killedRC) { toast('キャラ能力発動！ランダムに' + killedRC + 'マス消去！', 1600); updateBoardUI(); }
    }
   }
   /* ハイパーチャージ: ライン消去・配置でゲージがたまる */
   if (G.hyperOn && G.hyper) {
    if (G.hyper.turns > 0) {
     G.hyper.turns--;
     if (G.hyper.turns === 0) toast('ハイパーチャージ終了', 1400);
    } else {
     var gaugeGain = (2 + sim.lines * 7) * Number(G.mods.gaugeMul || 1) * Number(hmNow.gaugeMul || 1);
     G.hyper.gauge = Math.min(100, Number(G.hyper.gauge || 0) + gaugeGain);
     if (G.hyper.gauge >= 100) {
      var hdNow = charHyperDef(equippedSkinId());
      G.hyper.gauge = 0;
      G.hyper.turns = hdNow ? Math.max(3, Number(hdNow.turns) || 5) : 5;
      toast('ハイパーチャージ発動！' + (hdNow ? hdNow.name : ''), 2200);
      audioCall('allClear');
      flashScreen();
     }
    }
    updateHyperHudUI();
   }
   if (sim.lines > 0) { var cst2 = charStateOf(equippedSkinId()); cst2.trophies = Math.max(0, Number(cst2.trophies) || 0) + sim.lines; }
  } catch (eCharFx) { /* noop */ }
 }
 /* 協力プレイ: ライン消去で相手チームへおじゃまを分配 */
 if (G.mode === 'coop' && sim.lines > 0) coopPlayerLines(sim, side);
 /* カオス: 配置後に発動する効果 */
 if (playRuleMode() === 'chaos') {
  var cOps = chaosOps();
  if (cOps.bombPlace) {
   piece.cells.forEach(function (c) {
    var bx = gx + c[0], by = gy + c[1];
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
     var nx = bx + dx, ny = by + dy;
     if (nx >= 0 && nx < 8 && ny >= 0 && ny < 8) side.board[ny * 8 + nx] = 0;
    }
   });
  }
  if (cOps.randomLine) {
   if (Math.random() < 0.5) {
    var rr2 = Math.floor(Math.random() * 8);
    for (var rx = 0; rx < 8; rx++) side.board[rr2 * 8 + rx] = 0;
   } else {
    var cc2 = Math.floor(Math.random() * 8);
    for (var ry2 = 0; ry2 < 8; ry2++) side.board[ry2 * 8 + cc2] = 0;
   }
  }
  if (cOps.junkOnPlace) {
   var emptyIdx = [];
   side.board.forEach(function (v, i) { if (!v) emptyIdx.push(i); });
   shuffle(emptyIdx);
   emptyIdx.slice(0, Number(cOps.junkOnPlace)).forEach(function (i) { side.board[i] = JUNK; });
  }
  if (cOps.gravity) applyChaosGravity(side.board, cOps.gravity === 'up');
  updateBoardUI();
 }
 /* v36: リプレイ用の手番スナップショット（features.js が聞いて軽量差分で記録する） */
 try {
  if (side === G.me) document.dispatchEvent(new CustomEvent('bb:placed', { detail: {
   mode: G.mode, board: side.board.slice(), score: side.score, combo: side.combo, points: points,
   lines: sim.lines, rows: sim.fullRows || [], cols: sim.fullCols || [], cleared: sim.clearedCells || [],
   allClear: !!sim.allClear, pieceCells: piece.cells, gx: gx, gy: gy, color: piece.color
  } }));
 } catch (eReplayEv) { /* noop */ }
 /* トレイ補充 */
 var trayEmpty = side.tray.every(function (p) { return !p; });
 if (trayEmpty) {
  side.tray = dealTray(side.board, side);
  G._trayPop = true;
  audioCall('newTray');
 }
 updateTrayUI();
 updateHudUI();
 updateSideUI();
 updateVersusBgm();
 /* モード別フック */
 if (G.mode === 'solo') saveSolo(true);
 if (G.mode === 'stage') saveStage(true);
 if (G.mode === 'giant') saveGiant(true);
 if (G.mode === 'reversal') saveReversal(true);
 if (G.mode === 'online') onlineSendUpdate();
 if (G.mode === 'stage'&& G.movesLeft != null) G.movesLeft = Math.max(0, G.movesLeft - 1);
 if (G.mode === 'stage'&& checkStageGoal()) return;
 if (G.mode === 'stage'&& G.movesLeft === 0) { stageFail('手数がなくなった'); return; }
 /* 対戦（CPU）: 自分の配置で盤面せり上がり → 置けなくなったら負け */
 if (isVersus() && G.mode !== 'local' && G.mode !== 'online' && vsRiseTick(side)) {
  updateBoardUI(); updateTrayUI();
 }
 if (isVersus() && G.mode !== 'local' && G.mode !== 'online' && !anyPlaceable(side.board, side.tray)) {
  stuckLose(side);
  return;
 }
 if (isVersus() && G.mode !== 'local' && G.mode !== 'online' && G.mode !== 'ghost' && !anyPlaceable(G.opp.board, G.opp.tray)) {
  stuckLose(G.opp);
  return;
 }
 if (isVersus() && checkVersusEnd()) return;
 if (G.mode === 'local') { advanceLocalTurn(); return; }
 if (G.mode === 'online' && !anyPlaceable(G.me.board, G.me.tray)) { onlineSendKo(); return; }
 /* ワンブロック: 目標スコア（ONE_BLOCK_GOAL）に届いたらその場で強制終了（目標達成クリア） */
 if (G.mode === 'oneblock' && side.score >= ONE_BLOCK_GOAL && !G.finished) {
  P.stats.oneBlockBest = Math.max(Number(P.stats.oneBlockBest || 0), side.score);
  oneBlockGameOver(true);
  return;
 }
 /* 詰み判定 */
 if (!anyPlaceable(side.board, side.tray)) handleJam();
 save();
}function updateVersusBgm() {
 if (!G || G.over) return;
 if (G.mode === 'cpu') {
  var dg = sideDangerPct(G.me);
  if (dg >= 72) setBgmScene('pinch');
  else if (G.cpu && (G.cpu.tier === '鬼'|| G.cpu.tier === '不可能')) setBgmScene('boss');
  else if (G.cpu && G.cpu.tier === 'つよい') setBgmScene('strongCpu');
  else setBgmScene('versus');
 } else if (G.mode === 'online' || G.mode === 'ghost' || G.mode === 'local') {
  var low = sideDangerPct(G.mode === 'local' ? activeSide() : G.me) >= 72;
  setBgmScene(low ? 'pinch': 'versus');
 } else if (G.mode === 'dungeon') {
  var dgd = sideDangerPct(G.me);
  if (dgd >= 76) setBgmScene('pinch');
  else if (G.dungeon && G.dungeon.type === 'boss') setBgmScene('boss');
  else setBgmScene('versus');
 } else if (G.mode === 'chaos') {
  setBgmScene('chaos');
 } else if (G.mode === 'oneblock') {
  setBgmScene('oneblock');
 } else if (G.mode === 'time') {
  setBgmScene('time');
 } else if (G.mode === 'stage' && G.daily) {
  setBgmScene('daily');
 } else {
  setBgmScene('game');
 }
}
/* v51: トレイのピースを中断セーブ用にJSON化する（欠落していたため全モードで保存が失敗していた） */
function pieceSnap(p) {
 if (!p) return null;
 var sh = null;
 if (p.shape && typeof p.shape === 'object' && p.shape.cells) sh = p.shape;
 else if (p.cells && p.cells.length) sh = { id: p.shapeId || p.id || 'resume', cells: p.cells };
 else if (p.shapeId != null) { var s0 = shapeById(p.shapeId); if (s0) sh = s0; }
 if (!sh) return null;
 var color = 1;
 if (typeof p.colorIdx === 'number') color = clamp(Math.floor(p.colorIdx), 0, 8) + 1;
 else if (typeof p.color === 'number' && p.color >= 1) color = Math.min(9, Math.floor(p.color));
 return {
  shape: { id: sh.id || 'resume', cells: normalizeCells(sh.cells) },
  shapeId: sh.id || 'resume',
  cells: normalizeCells(sh.cells),
  color: color
 };
}
/* 途中保存スナップショットの共通形（ソロ・ステージの中断復帰で共用） */
function sideSnapshot() {
 return {
  board: G.me.board.slice(),
  tray: G.me.tray.map(pieceSnap),
  score: G.me.score, combo: G.me.combo, grace: G.me.grace,
  randomTurnsLeft: G.me.randomTurnsLeft || 0
 };
}
function playSnapshot() {
 var snap = sideSnapshot();
 snap.linesTotal = G.linesTotal;
 snap.placements = G.placements;
 snap.bestComboRun = G.bestComboRun;
 return snap;
}
/* deferSave=true のときはスナップショットだけ作り、保存は呼び出し側の save() に任せる
   （配置ごとの二重save解消。doPlace の末尾 save() が必ず走る経路でのみ使う） */
function saveSolo(deferSave) {
 if (!G || G.mode !== 'solo'|| G.over || G.cup) return;
 P.soloSave = playSnapshot();
 if (!deferSave) save();
}
/* --- ステージの途中保存（盤面・トレイ・スコア・進捗を P.stageResume に残す） --- */
function saveStage(deferSave) {
 if (!G || G.mode !== 'stage' || !G.stage || G.over || G.daily) return;
 var snap = playSnapshot();
 snap.stageId = G.stage.id;
 snap.movesLeft = G.movesLeft;
 snap.savedAt = Date.now();
 P.stageResume = snap;
 if (!deferSave) save();
}
function clearStageResume(id) {
 if (!P.stageResume) return;
 if (id == null || Number(P.stageResume.stageId) === Number(id)) {
  P.stageResume = null;
  save();
 }
}
function stageResumeSummary(s) {
 if (!s) return '';
 var parts = [];
 if (s.score) parts.push('スコア '+ fmt(s.score));
 if (s.linesTotal) parts.push('ライン '+ s.linesTotal);
 if (s.bestComboRun) parts.push('最大コンボ '+ s.bestComboRun);
 return parts.join('・');
}
function resumeStage() {
 var s = P.stageResume;
 if (!s) { show('stages'); return; }
 var stages = allStages(), stage = null;
 stages.forEach(function (st) { if (Number(st.id) === Number(s.stageId)) stage = st; });
 if (!stage) { clearStageResume(); show('stages'); return; }
 startGame('stage', { stage: stage });
 G.me.board = flatBoard(s.board);
 G.me.tray = arr(s.tray).map(function (p) { return p ? normalizePiece(p) : null; });
 while (G.me.tray.length < 3) G.me.tray.push(null);
 if (G.me.tray.every(function (p) { return !p; })) G.me.tray = dealTray(G.me.board, G.me);
 G.me.score = s.score || 0;
 G.me.combo = s.combo || 0;
 G.me.grace = s.grace != null ? s.grace : 3;
 G.me.randomTurnsLeft = s.randomTurnsLeft != null ? s.randomTurnsLeft : 0;
 G.linesTotal = s.linesTotal || 0;
 G.placements = s.placements || 0;
 G.bestComboRun = s.bestComboRun || 0;
 if (s.movesLeft != null) G.movesLeft = s.movesLeft;
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
 toast('ステージ'+ s.stageId + 'のつづきから再開！');
}
function resumeSolo() {
 var s = P.soloSave;
 if (!s) { startGame('solo'); return; }
 startGame('solo');
 G.me.board = flatBoard(s.board);
 G.me.tray = arr(s.tray).map(function (p) { return p ? normalizePiece(p) : null; });
 while (G.me.tray.length < 3) G.me.tray.push(null);
 if (G.me.tray.every(function (p) { return !p; })) G.me.tray = dealTray(G.me.board, G.me);
 G.me.score = s.score || 0;
 G.me.combo = s.combo || 0;
 G.me.grace = s.grace != null ? s.grace : 3;
 G.me.randomTurnsLeft = s.randomTurnsLeft != null ? s.randomTurnsLeft : 0;
 G.linesTotal = s.linesTotal || 0;
 G.placements = s.placements || 0;
 G.bestComboRun = s.bestComboRun || 0;
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
 toast('つづきから再開したよ');
}
/* v37: ワンブロックの途中保存（盤面・トレイ・スコア・選んだ形を P.oneblockSave に残す） */
function saveOneBlock(deferSave) {
 if (!G || G.mode !== 'oneblock' || G.over || G.cup) return;
 var snap = playSnapshot();
 snap.oneShape = (G.oneShape && G.oneShape.id != null) ? { id: G.oneShape.id } : (G.oneShape && G.oneShape.cells ? { cells: G.oneShape.cells } : null);
 snap.savedAt = Date.now();
 P.oneblockSave = snap;
 if (!deferSave) save();
}
function resumeOneBlock() {
 var s = P.oneblockSave;
 if (!s) { return; }
 var shape = null;
 if (s.oneShape && s.oneShape.id != null) shape = shapeById(s.oneShape.id);
 if (!shape && s.oneShape && s.oneShape.cells) shape = { id: 'resume', cells: normalizeCells(s.oneShape.cells) };
 if (!shape) { P.oneblockSave = null; save(); toast('つづきの形が見つからなかったよ。もう一度ルーレットを回してね'); oneBlockRoulette(function (sh) { startGame('oneblock', { oneShape: sh }); }); return; }
 startGame('oneblock', { oneShape: shape });
 G.me.board = flatBoard(s.board);
 G.me.tray = arr(s.tray).map(function (p) { return p ? normalizePiece(p) : null; });
 while (G.me.tray.length < 3) G.me.tray.push(null);
 if (G.me.tray.every(function (p) { return !p; })) G.me.tray = oneBlockTray(G.oneShape);
 G.me.score = s.score || 0;
 G.me.combo = s.combo || 0;
 G.me.grace = s.grace != null ? s.grace : 3;
 G.me.randomTurnsLeft = s.randomTurnsLeft != null ? s.randomTurnsLeft : 0;
 G.linesTotal = s.linesTotal || 0;
 G.placements = s.placements || 0;
 G.bestComboRun = s.bestComboRun || 0;
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
 toast('ワンブロックのつづきから再開したよ！');
}
/* v37: カオスモードの途中保存（盤面・スコア・発動中のカオス効果と残り時間・次の発動カウント） */
function saveChaos(deferSave) {
 if (!G || G.mode !== 'chaos' || G.over || G.cup) return;
 var snap = playSnapshot();
 snap.chaos = {
  next: G.chaos ? G.chaos.next : 30,
  count: (G.chaos && G.chaos.count) || 0,
  history: arr(G.chaos && G.chaos.history).slice(-6),
  activeId: (G.chaos && G.chaos.active && G.chaos.active.id) || '',
  activeLeftMs: (G.chaos && G.chaos.active && G.chaos.until) ? Math.max(0, G.chaos.until - Date.now()) : 0
 };
 snap.savedAt = Date.now();
 P.chaosSave = snap;
 if (!deferSave) save();
}
function resumeChaos() {
 var s = P.chaosSave;
 if (!s) return;
 chaosSkipNextAuto = true;
 startGame('chaos');
 applySavedRunSnapshot(s);
 if (s.chaos) {
  G.chaos.next = Math.max(4, Number(s.chaos.next) || 30);
  G.chaos.count = Number(s.chaos.count) || 0;
  G.chaos.history = arr(s.chaos.history);
  if (s.chaos.activeId && Number(s.chaos.activeLeftMs) > 0) {
   var eff = null;
   arr(D.CHAOS_EFFECTS).forEach(function (e) { if (e && String(e.id) === String(s.chaos.activeId)) eff = e; });
   if (eff) {
    G.chaos.active = eff;
    G.chaos.until = Date.now() + Number(s.chaos.activeLeftMs);
    try { applyChaosCss(eff.ops || {}); } catch (eCss) { /* noop */ }
   }
  }
 }
 updateChaosHud(); updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
 toast('カオスのつづきから再開したよ！');
}
/* v37: タイムアタックの途中保存（残り時間・盤面・トレイ・スコア） */
function saveTime(deferSave) {
 if (!G || G.mode !== 'time' || G.over || G.cup) return;
 var snap = playSnapshot();
 snap.timeLeft = Math.max(0, Number(G.timeLeft) || 0);
 snap.savedAt = Date.now();
 P.timeSave = snap;
 if (!deferSave) save();
}
function resumeTime() {
 var s = P.timeSave;
 if (!s) return;
 startGame('time');
 applySavedRunSnapshot(s);
 G.timeLeft = Math.max(5, Number(s.timeLeft) || 30);
 updateTimerUI(); updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
 toast('タイムアタックのつづきから再開したよ！');
}
function applySavedRunSnapshot(s) {
 if (!G || !s) return;
 G.me.board = flatBoard(s.board);
 G.me.tray = arr(s.tray).map(function (p) { return p ? normalizePiece(p) : null; });
 while (G.me.tray.length < 3) G.me.tray.push(null);
 if (G.me.tray.every(function (p) { return !p; })) G.me.tray = dealTray(G.me.board, G.me);
 G.me.score = s.score || 0;
 G.me.combo = s.combo || 0;
 G.me.grace = s.grace != null ? s.grace : 3;
 G.me.randomTurnsLeft = s.randomTurnsLeft != null ? s.randomTurnsLeft : 0;
 G.linesTotal = s.linesTotal || 0;
 G.placements = s.placements || 0;
 G.bestComboRun = s.bestComboRun || 0;
 G._trayPop = true;
}
/* サバイバルルール: 盤面に置ける場所がなくなったらその場で負け */
function stuckLose(side) {
 if (!G || G.over || G.finished) return true;
 if (G.mode === 'local') {
  var idx = (side === G.local.players[0]) ? 1 : 0;
  finishLocal(idx, side.name + 'は置ける場所がなくなった！');
  return true;
 }
 if (G.mode === 'online') {
  if (side === G.me) onlineSendKo();
  return true;
 }
 if (G.mode === 'cpu') {
  if (side === G.me) finishVersus(false, '置ける場所がなくなって負けた…');
  else finishVersus(true, G.cpu.name + 'は置ける場所がなくなった！');
  return true;
 }
 if (G.mode === 'ghost') {
  if (side === G.me) finishVersus(false, '置ける場所がなくなって負けた…');
  return true;
 }
 handleJam();
 return true;
}
/* 旧・18ダメージ＆手札リセット。互換のため残すが中身はサバイバル判定 */
/* 盤面せり上がり（対戦モードのみ・6個置くごとに1段）。戻り値: せり上がったら true */
var VS_RISE_EVERY = 6;
function vsRiseTick(side) {
 if (!G || !isVersus() || G.mode === 'local' || G.mode === 'online') return false;
 if (!side) return false;
 side.riseCount = (side.riseCount || 0) + 1;
 if (side.riseCount % VS_RISE_EVERY !== 0) return false;
 pushJunkRow(side.board);
 if (side === G.me) {
  toast('盤面がせり上がった！おじゃまブロックに注意', 1900);
  audioCall('gimmickBreak', 'junk');
  vibrate([50, 40, 70]);
 } else {
  addBattleLog(G.cpu.name + 'の盤面がせり上がった');
 }
 return true;
}
function handleJam() {
 if (!G || G.over) return;
 if (isVersus()) {
  stuckLose(activeSide());
  return;
 }
 /* スキンの復活効果（装備中のみ・1ゲーム1回） */
 if (G.mods.revive >0 && !G.usedRevive && !G.fair) {
  G.usedRevive = true;
  var filledCells = [];
  G.me.board.forEach(function (v, i) { if (v) filledCells.push(i); });
  shuffle(filledCells);
  filledCells.slice(0, Math.ceil(filledCells.length * 0.55)).forEach(function (i) { G.me.board[i] = 0; });
  G.me.tray = dealTray(G.me.board, G.me);
  confetti(60);
  audioCall('allClear');
  toast('スキン効果で復活したよ！');
  updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
  if (G.mode === 'solo') saveSolo(true);
  save();
  return;
 }
 var feather = findItemByKeyword(/feather|revive|羽|復活/);
 if (feather && (!G.usedRevive || G.mode === 'time') && itemsAllowed() && itemsUnlocked()) {
  if (itemCountOf(feather) > 0) {
   G.paused = true;
   reviveCountdown(feather);
   return;
  }
  /* ダンジョン中は買えない（宝箱で拾った分だけ）。羽が無ければそのまま終了へ */
  if (G.mode === 'dungeon') { gameOverJam(); return; }
  /* v21: 復活の羽が0個でも、その場で買って復活できる */
  G.paused = true;
  G._feather = feather;
  G._reviveReason = 'jam';
  openItemBuy(feather.id, { need: '置ける場所がなくなっちゃった…復活の羽を買って、その場で復活できるよ！', giveUp: true });
  return;
 }
 gameOverJam();
}
/* ミスした直後: 3秒カウントのあとに「復活の羽を使う？」を聞く（自動リスタートはしない） */
var reviveTimer = null;
/* アーケードのコンティニュー方式:
   「復活の羽を使う？」を出したまま3秒カウントダウンし、その3秒の間に
   押せば復活、押さずに0秒になるか「あきらめる」でリザルトへ。 */
function reviveCountdown(feather, reason) {
 if (reviveTimer) { clearInterval(reviveTimer); reviveTimer = null; }
 if (!G || G.over || screen !== 'play') return;
 if (!itemsUnlocked()) { G.paused = false; return; }
 var isTimeUp = reason === 'time' || (reason == null && G._reviveReason === 'time');
 G._feather = feather;
 G._reviveReason = isTimeUp ? 'time' : 'jam';
 G.paused = true;
 var total = 3000;
 audioCall('reviveAsk');
 openModal(
  '<h2 class="rv-continue-h">' + ico('feather', 26) + '復活の羽を使う？</h2>' +
  '<div class="rv-continue">' +
   '<div class="rv-ring"><svg viewBox="0 0 120 120" aria-hidden="true">' +
    '<circle class="rr-bg" cx="60" cy="60" r="52"/>' +
    '<circle class="rr-fg" id="rvRing" cx="60" cy="60" r="52"/>' +
   '</svg><b id="rvSec">3</b></div>' +
   '<div class="rv-continue-txt">' + (isTimeUp ? '時間切れ！<br>' : '置ける場所がなくなっちゃった…<br>') +
    '<b>' + esc(feather.name) + '</b>を使うと' + (isTimeUp ? '時間が+10秒されて続けられるよ' : '盤面がすっきりして時間+10秒で続けられるよ') + '（残り' + itemCountOf(feather) + '個）</div>' +
  '</div>' +
  '<div class="rv-bar"><i id="rvBar" style="width:100%"></i></div>' +
  '<div class="actions"><button class="btn green rv-yes" data-act="revive-yes">' + ico('feather', 20) + '復活の羽を使う！</button>' +
  '<button class="btn ghost" data-act="revive-no">あきらめる</button></div>', { sticky: true });
 var C = 2 * Math.PI * 52;
 var ring = document.getElementById('rvRing');
 if (ring) {
  ring.style.strokeDasharray = C.toFixed(1);
  ring.style.strokeDashoffset = '0';
 }
 var t0 = Date.now();
 reviveTimer = setInterval(function () {
  var secEl = document.getElementById('rvSec');
  if (!secEl || !G || G.over) { clearInterval(reviveTimer); reviveTimer = null; return; }
  var remain = Math.max(0, total - (Date.now() - t0));
  var sec = Math.ceil(remain / 1000);
  if (secEl.textContent !== String(sec)) {
   secEl.textContent = String(sec);
   secEl.classList.remove('pop');
   void secEl.offsetWidth;
   secEl.classList.add('pop');
   audioCall('countTick', sec);
   vibrate(18);
  }
  if (ring) ring.style.strokeDashoffset = (C * (1 - remain / total)).toFixed(1);
  var bar = document.getElementById('rvBar');
  if (bar) bar.style.width = (remain / total * 100).toFixed(1) + '%';
  if (remain <= 0) {
   clearInterval(reviveTimer); reviveTimer = null;
   closeModal(true);
   if (G) G.paused = false;
   audioCall('dryFire');
   toast('時間切れ！', 1500);
   if (G && G.mode === 'time') finishTimeAttack();
   else gameOverJam();
   return;
  }
 }, 90);
}

/* v52: タイムアタックで時間切れになったとき、復活の羽を使うか聞く（無ければ終了） */
function timeUpReviveOrFinish() {
 if (!G || G.over || G.finished || G.mode !== 'time') return;
 G.timeLeft = 0;
 updateTimerUI();
 var feather = findItemByKeyword(/feather|revive|羽|復活/);
 if (feather && itemsAllowed() && itemsUnlocked() && itemCountOf(feather) > 0) {
  G.paused = true;
  G._reviveReason = 'time';
  reviveCountdown(feather, 'time');
  return;
 }
 if (feather && itemsAllowed() && itemsUnlocked()) {
  G.paused = true;
  G._feather = feather;
  G._reviveReason = 'time';
  openItemBuy(feather.id, { need: '時間切れ！復活の羽を買って、その場で復活できるよ（時間+10秒）！', giveUp: true });
  return;
 }
 finishTimeAttack();
}
function gameOverJam() {
 jamFx();
 if (G.mode === 'time') {
  /* v52: 詰んでも盤面リセット続行は廃止。復活の羽を使うか聞き、あきらめたら終了 */
  var featherT = findItemByKeyword(/feather|revive|羽|復活/);
  if (featherT && itemsAllowed() && itemsUnlocked()) {
   if (itemCountOf(featherT) > 0) {
    G.paused = true;
    G._reviveReason = 'jam';
    reviveCountdown(featherT, 'jam');
    return;
   }
   G.paused = true;
   G._feather = featherT;
   G._reviveReason = 'jam';
   openItemBuy(featherT.id, { need: '置ける場所がなくなっちゃった…復活の羽を買って、その場で復活できるよ（時間+10秒）！', giveUp: true });
   return;
  }
  finishTimeAttack();
  return;
 }
 if (G.mode === 'dungeon') { dungeonGameOver(); return; }
 if (G.mode === 'solo') { soloGameOver(); return; }
 if (G.mode === 'giant') { giantGameOver(); return; }
 if (G.mode === 'reversal') { reversalGameOver(); return; }
 if (G.mode === 'coop') { handleCoopPlayerJam(); return; }
 if (G.mode === 'chaos') { chaosGameOver(); return; }
 if (G.mode === 'oneblock') { oneBlockGameOver(); return; }
 if (G.mode === 'stage') { stageFail(); return; }
 if (isVersus()) {
  stuckLose(activeSide());
 }
}
function findItemByKeyword(re) {
 var items = arr(D.ITEMS);
 for (var i = 0; i < items.length; i++) {
  if (re.test(String(items[i].id) + ' '+ String(items[i].name))) return items[i];
 }
 return null;
}
function useRevive() {
 var feather = G._feather;
 if (!feather) return;
 if (!itemsUnlocked()) { G.paused = false; return; }
 itemConsumeFor(feather, 1);
 G.usedRevive = true;
 G.paused = false;
 track('itemsUsed', 1); track('revives', 1);
 var filled = [];
 G.me.board.forEach(function (v, i) { if (v) filled.push(i); });
 shuffle(filled);
 filled.slice(0, Math.ceil(filled.length * 0.55)).forEach(function (i) { G.me.board[i] = 0; });
 G.me.tray = dealTray(G.me.board, G.me);
 closeModal(true);
 confetti(60);
 audioCall('allClear');
 if (G.mode === 'time') {
  /* v52: タイムアタックの復活は時間+10秒（詰み復活でも時間切れ復活でも同じ）＋タイマーループ再開 */
  G.timeLeft = Math.max(0, Number(G.timeLeft) || 0) + 10;
  G.over = false; G.finished = false;
  updateTimerUI();
  toast('復活したよ！ +10秒！');
  startTimeLoop();
  saveTime();
 } else {
  toast('復活したよ！');
 }
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI(); updateItemBarUI();
 if (G.mode === 'dungeon') { updateDungeonHud(); dungeonCheckGimmick(); }
 if (G.mode === 'solo') saveSolo(true);
 save();
}

/* ================= アイテム ================= */
function itemKind(item) {
 var s = (String(item.id) + ' '+ String(item.name)).toLowerCase();
 if (/hammer|ハンマー/.test(s)) return 'hammer';
 if (/bomb|ボム|爆弾/.test(s)) return 'bomb';
 if (/shuffle|シャッフル/.test(s)) return 'shuffle';
 if (/rotate|回転/.test(s)) return 'rotate';
 if (/feather|revive|羽|復活/.test(s)) return 'feather';
 if (/time|時間|時計|延長/.test(s)) return 'time';
 if (/combo|コンボ/.test(s)) return 'combo';
 if (/heal|回復|ハート/.test(s)) return 'heal';
 if (/guard|shield|ガード|盾/.test(s)) return 'guard';
 if (/junk|おじゃま|掃除|クリーナー/.test(s)) return 'junkclear';
 if (/clear_all|オール|全消し|全部消/.test(s)) return 'clearall';
 if (/mega|メガボム/.test(s)) return 'megabomb';
 if (/laser_v|たてレーザー|縦レーザー|タテ/.test(s)) return 'laser_v';
 if (/laser|レーザー/.test(s)) return 'laser';
 if (/score|スコア|星|スター/.test(s)) return 'score';
 return 'score';
}
function consumeItem(item) {
 itemConsumeFor(item, 1);
 track('itemsUsed', 1);
 audioCall('buy');
 vibrate(20);
 updateItemBarUI();
 save();
 /* ダンジョン：アイテムで盤面が変わったらギミックの達成も確認する */
 if (G && G.mode === 'dungeon') {
  setTimeout(function () {
   if (!G || G.mode !== 'dungeon' || G.finished) return;
   updateDungeonHud();
   dungeonCheckGimmick();
  }, 0);
 }
}
function useItem(id) {
 if (!G || G.over || G.paused) return;
 if (G.onlineFrozen) return; /* 同時スタートの凍結中はアイテムも使えない */
 if (!itemsUnlocked()) { audioCall('error'); toast('アイテムはLv.' + featureLevel('items') + 'で解放されるよ'); return; }
 var item = null;
 item = consumableById(id);
 if (!item) { audioCall('error'); return; }
 /* ダンジョン中はダンジョン専用在庫だけ。0個のときは購入させず、宝箱を案内する */
 var inDungeon = (G.mode === 'dungeon');
 if (itemCountOf(item) <= 0) {
  if (inDungeon) {
   audioCall('uiTap');
   toast('このアイテムは持ってないよ。ダンジョンの宝箱で拾おう！', 2000);
   return;
  }
  /* v21: 所持0個でもタップでその場で買える（初回+4個サービス） */
  audioCall('uiTap'); openItemBuy(item.id); return;
 }
 var kind = itemKind(item);
 var side = activeSide();
 G.lastInputAt = Date.now();
 if (G.targeting && String(G.targeting.id) === String(item.id)) {
  G.targeting = null; updateItemBarUI(); return;
 }
 switch (kind) {
  case 'hammer': case 'bomb': case 'laser': case 'laser_v':
   G.targeting = item; G.targetingMode = 'cell'; updateItemBarUI();
   toast(itemDisplayName(item) + '：盤面のマスをタップしてね');
   break;
  case 'rotate':
   G.targeting = item; G.targetingMode = 'piece'; updateItemBarUI();
   toast(itemDisplayName(item) + '：ピースをタップしてね');
   break;
  case 'shuffle':
   consumeItem(item);
   side.tray = dealTray(side.board, side);
   toast('ピースを引き直したよ！');
   updateTrayUI();
   if (!anyPlaceable(side.board, side.tray)) handleJam();
   break;
  case 'feather':
   toast('復活の羽は、詰んだときに自動で聞くよ');
   break;
  case 'time':
   if (G.mode === 'time') { consumeItem(item); G.timeLeft += 30; updateTimerUI(); toast('+30秒！'); }
   else { consumeItem(item); G.scoreBoost = 2; G.scoreBoostUntil = Date.now() + 30000; toast('30秒間スコア2倍！'); updateHudUI(); }
   break;
  case 'combo':
   consumeItem(item);
   G.comboProtect = true;
   side.grace = 3 + G.mods.graceBonus;
   toast('コンボの猶予が回復したよ！');
   updateHudUI();
   break;
  case 'megabomb': {
   consumeItem(item);
   var filledM = [];
   side.board.forEach(function (v, i) { if (v) filledM.push(i); });
   shuffle(filledM);
   var halfN = Math.ceil(filledM.length * 0.5);
   filledM.slice(0, halfN).forEach(function (i) { side.board[i] = 0; });
   flashScreen(); confetti(80); audioCall('allClear'); vibrate([60, 40, 90, 40, 140]);
   toast('メガボム！ブロックを' + halfN + '個ドカンと消した！', 2200);
   updateBoardUI(); updateTrayUI(); updateHudUI(); updateItemBarUI();
   if (G.mode === 'solo') saveSolo();
   if (G.mode === 'online') onlineSendUpdate();
   break;
  }
  case 'heal':
   consumeItem(item);
   side.score += 1200;
   toast('スコア+1200！');
   updateHudUI(); updateSideUI(); updateVersusBgm();
   break;
  case 'guard':
   consumeItem(item);
   if (/golden|黄金/.test(String(item.id) + item.name)) { G.junkShield = true; toast('黄金のシールド！次のおじゃまを完全に防ぐよ'); }
   else if (isVersus()) { G.junkShield = true; toast('バリア！次のおじゃまを防ぐよ'); }
   else { G.scoreBoost = 2; toast('次の配置スコア2倍！'); }
   updateSideUI();
   break;
  case 'clearall': {
   consumeItem(item);
   var removed = 0;
   side.board = side.board.map(function (v) { if (v) { removed++; return 0; } return v; });
   G.me.tray = dealTray(side.board, side);
   G._trayPop = true;
   flashScreen();
   confetti(90);
   audioCall('allClear');
   vibrate([60, 40, 90, 40, 140]);
   toast('盤面のブロックを'+ removed + '個ぜんぶ消した！', 2200);
   updateBoardUI(); updateTrayUI(); updateHudUI(); updateItemBarUI();
   if (G.mode === 'solo') saveSolo();
   if (G.mode === 'online') onlineSendUpdate();
   break;
  }
  case 'junkclear': {
   consumeItem(item);
   var n = 0;
   side.board = side.board.map(function (v) { if (v === JUNK) { n++; return 0; } return v; });
   if (!n) { /* おじゃまが無ければランダムに10マス消す */
    var filled = [];
    side.board.forEach(function (v, i) { if (v) filled.push(i); });
    shuffle(filled);
    filled.slice(0, 10).forEach(function (i) { side.board[i] = 0; });
    toast('盤面をすっきりさせたよ！');
   } else toast('おじゃまを'+ n + '個消したよ！');
   updateBoardUI(); updateTrayUI();
   break;
  }
  default:
   consumeItem(item);
   G.scoreBoost = 2;
   G.scoreBoostUntil = Date.now() + 30000;
   toast('30秒間スコア2倍！');
   updateHudUI();
 }
}
function applyCellItem(x, y) {
 var item = G.targeting;
 if (!item) return;
 if (!itemsUnlocked() || !itemsAllowed()) { G.targeting = null; updateItemBarUI(); return; }
 var kind = itemKind(item);
 var side = activeSide();
 var NI = boardSize();
 if (kind === 'hammer') {
  if (!side.board[y * NI + x]) { toast('そこは空っぽだよ'); audioCall('error'); return; }
  side.board[y * NI + x] = 0;
  fxAtCell(x, y, '<div class="muzzle"></div>');
 } else if (kind === 'bomb') {
  for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
   var nx = x + dx, ny = y + dy;
   if (nx >= 0 && nx < NI && ny >= 0 && ny < NI) side.board[ny * NI + nx] = 0;
  }
  fxAtCell(x, y, '<div class="muzzle"></div>');
  flashScreen();
  vibrate([50, 40, 80]);
 } else if (kind === 'laser') {
  for (var lx = 0; lx < NI; lx++) side.board[y * NI + lx] = 0;
  fxAtCell(x, y, '<div class="muzzle"></div>');
  flashScreen();
  vibrate([50, 40, 80]);
  toast('ヨコ1ライン消したよ！');
 } else if (kind === 'laser_v') {
  for (var ly = 0; ly < NI; ly++) side.board[ly * NI + x] = 0;
  fxAtCell(x, y, '<div class="muzzle v"></div>');
  flashScreen();
  vibrate([50, 40, 80]);
  toast('タテ1ライン消したよ！');
 }
 G.targeting = null;
 consumeItem(item);
 updateBoardUI(); updateTrayUI(); updateItemBarUI();
 if (G.mode === 'solo') saveSolo();
 if (G.mode === 'giant') saveGiant();
 if (G.mode === 'reversal') { saveReversal(); if (G.me.board.every(function (v) { return !v; })) { reversalGameOver(); return; } }
 if (G.mode === 'online') onlineSendUpdate();
}
function applyRotateItem(idx) {
 var item = G.targeting;
 var side = activeSide();
 var piece = side.tray[idx];
 if (!piece || !item) return;
 if (!itemsUnlocked() || !itemsAllowed()) { G.targeting = null; updateItemBarUI(); return; }
 var rotated = piece.cells.map(function (c) { return [piece.h - 1 - c[1], c[0]]; });
 piece.cells = normalizeCells(rotated);
 piece.w = Math.max.apply(null, piece.cells.map(function (c) { return c[0]; })) + 1;
 piece.h = Math.max.apply(null, piece.cells.map(function (c) { return c[1]; })) + 1;
 G.targeting = null;
 consumeItem(item);
 toast('回転したよ！');
 updateTrayUI(); updateItemBarUI();
}

/* ================= 結果・報酬 ================= */
function finishRewards(baseCoin, baseGem, exp, fair) {
 var mastery = null, firstBonus = null;
 /* v51: 装備キャラのマスタリー熟練度XP（遊ぶ・勝つ・高スコアで貯まる）と新キャラ初プレイボーナス */
 try {
  var sid = equippedSkinId();
  var skItem = itemById('skin', sid);
  if (sid && isOwned('skin', sid)) {
   if (!P.charPlayed || typeof P.charPlayed !== 'object' || Array.isArray(P.charPlayed)) P.charPlayed = {};
   if (!P.charPlayed[sid]) {
    P.charPlayed[sid] = true;
    baseCoin += 500; exp += 80;
    firstBonus = { skinId: sid, name: skItem ? skItem.name : '', coin: 500, exp: 80 };
   }
   if (!fair) {
    var gx = 12 + Math.min(28, Math.floor((G && G.me ? Number(G.me.score) || 0 : 0) / 4000)) + (G && G._runWon ? 20 : 0);
    var mr = addCharMastery(sid, gx);
    if (mr) mastery = { skinId: sid, name: skItem ? skItem.name : '', gain: mr.gain, before: mr.before, after: mr.after, rankUp: mr.rankUp };
   }
  }
 } catch (eMst) { /* noop */ }
 grant({ coin: baseCoin, gem: baseGem, exp: exp }, { silent: true, fair: fair });
 return { coin: Math.floor(baseCoin * skinMods(fair).coinMul * (fair ? 1 : todaysEvent().coinMul)), gem: baseGem, exp: exp, mastery: mastery, firstBonus: firstBonus };
}
function recordScoreHistory(mode, score) {
 if (!Array.isArray(P.stats.scoreHistory)) P.stats.scoreHistory = [];
 P.stats.scoreHistory.push({ mode: mode, score: Math.max(0, Math.floor(score || 0)), at: Date.now() });
 if (P.stats.scoreHistory.length > 30) P.stats.scoreHistory = P.stats.scoreHistory.slice(-30);
 /* v27: スコアを記録したらランキング（今日枠）を次に開いたとき必ず取り直す */
 try { if (rankingState) rankingState.fetchedAt = 0; } catch (e) { /* noop */ }
}
function updateBest() {
 var hadBest = Number(P.bestScore || 0);
 if (!G) return;
 if (G.mode === 'solo'|| G.mode === 'stage'|| G.mode === 'chaos'|| G.mode === 'oneblock') {
  if (G.me.score >P.bestScore) P.bestScore = G.me.score;
 }
 if (G.bestComboRun >P.bestCombo) P.bestCombo = G.bestComboRun;
 if (G.me && G.mode !== 'cpu' && G.mode !== 'online' && G.mode !== 'local' && G.me.score > hadBest && hadBest > 0) {
  audioCall('recordNew');
  bigPop('NEW RECORD!');
 }
}
/* 結果モーダルの定型（タイトル→スタンプ→行→スコア→行→報酬→ボタン）を共通化。
   title/rows/actions はHTML文字列（呼び出し側で esc 済みのもの）。 */
function resultModalHTML(o) {
 return '<h2 class="rv-h">' + o.title + '</h2>' +
  (o.stamp || '') +
  (o.rowsBefore || '') +
  (o.score != null ? '<div class="result-score">' + fmt(o.score) + '</div>' : '') +
  (o.rowsAfter || '') +
  (o.reward ? rewardAnimHTML(o.reward) : '') +
  (G && G.cup && G.over ? cupResultLineHTML(o.score) : '') +
  (o.extra || '') +
  '<div class="actions">' + o.actions + '</div>';
}

/* ================= ソロ ゲームオーバー（自動リスタートなし・プレイヤーが選ぶ） ================= */
function soloGameOver() {
 if (G.finished) return;
 G.over = true; G.finished = true;
 updateBest();
 recordScoreHistory('solo', G.me.score);
 v44RunEnded('solo', G.me.score);
 if (!G.cup) P.soloSave = null;
 var isBest = G.me.score >= P.bestScore && G.me.score >0;
 var soloGem = G.me.score >= 40000 ? 8 : G.me.score >= 25000 ? 6 : G.me.score >= 15000 ? 4 : G.me.score >= 9000 ? 3 : G.me.score >= 4500 ? 1 : 0;
 var reward = finishRewards(Math.floor(G.me.score / 100) + 30, soloGem,
  20 + Math.floor(G.me.score / 400));
 track('losses', 0);
 save();
 audioCall('dryFire');
 vibrate([100, 60, 100, 60, 160]);
 setBgmScene('home');
 var soloBody = resultModalHTML({
  title: 'ゲームオーバー',
  stamp: isBest ? '<div class="rv-stamp">NEW RECORD!!</div>' : '',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">最大コンボ '+ G.bestComboRun + '　ライン '+ G.linesTotal + '</div>',
  reward: reward,
  actions: '<button class="btn big" data-act="solo-restart">同じ条件でもう一回</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホームへ戻る</button>'
 });
 showVerdict('finish', { label: 'GAME OVER', sub: 'おつかれさま！', detail: 'スコア ' + fmt(G.me.score), onDone: function () {
  openModal(soloBody, { sticky: true });
  startResultAnims();
 } });
}

/* ================= タイムアタック ================= */
function startTimeLoop() {
 /* v52: タイマーは G._timeLoopId で1本だけ管理（復活時に呼び直しても二重にならない） */
 if (G._timeLoopId) { clearInterval(G._timeLoopId); G._timeLoopId = null; }
 var last = Date.now();
 var timer = setInterval(function () {
  if (!G || playRuleMode() !== 'time' || G.over) { clearInterval(timer); if (G && G._timeLoopId === timer) G._timeLoopId = null; return; }
  var now = Date.now();
  if (!G.paused && !$('#modalRoot').innerHTML && !(G.onlineFrozen)) {
   G.timeLeft -= (now - last) / 1000;
   updateTimerUI();
   if (G.timeLeft <= 10.2 && G.timeLeft >0 && Math.ceil(G.timeLeft) !== Math.ceil(G.timeLeft + (now - last) / 1000)) vibrate(15);
   if (G.timeLeft <= 0) {
    G.timeLeft = 0; clearInterval(timer); if (G._timeLoopId === timer) G._timeLoopId = null;
    if (G.mode === 'online') { updateTimerUI(); onlineSendKo('time'); }
    else timeUpReviveOrFinish();
   }
  }
  last = now;
 }, 200);
 G._timeLoopId = timer;
 onCleanup(function () { clearInterval(timer); if (G && G._timeLoopId === timer) G._timeLoopId = null; });
}
/* ステージの制限時間（ギミック「制限時間」付きステージ） */
function startStageTimer() {
 var last = Date.now();
 var lastShownSec = null;
 var timer = setInterval(function () {
  if (!G || G.mode !== 'stage' || G.over) { clearInterval(timer); return; }
  var now = Date.now();
  if (!G.paused && !$('#modalRoot').innerHTML) {
   G.stageLeft = Math.max(0, G.stageLeft - (now - last) / 1000);
   /* HUD全体の再構築は表示秒が変わったときだけ（時間切れ判定は250msのまま） */
   var shownSec = Math.ceil(G.stageLeft);
   if (shownSec !== lastShownSec) { lastShownSec = shownSec; updateHudUI(); }
   if (G.stageLeft <= 0) { clearInterval(timer); stageFail('時間切れ'); }
  }
  last = now;
 }, 250);
 onCleanup(function () { clearInterval(timer); });
}
function finishTimeAttack() {
 if (G.finished) return;
 G.over = true; G.finished = true;
 if (!G.cup) P.timeSave = null;
 stopDrag();
 var isBest = G.me.score >(P.stats.timeBest || 0);
 recordScoreHistory('time', G.me.score);
 v44RunEnded('time', G.me.score);
 track('timeBest', G.me.score, true);
 updateBest();
 var timeGem = G.me.score >= 60000 ? 10 : G.me.score >= 36000 ? 7 : G.me.score >= 22000 ? 5 : G.me.score >= 12000 ? 3 : G.me.score >= 6000 ? 2 : 0;
 var reward = finishRewards(Math.floor(G.me.score / 80) + 50, timeGem,
  30 + Math.floor(G.me.score / 320));
 save();
 audioCall('allClear');
 confetti(70);
 setBgmScene('home');
 var timeBody = resultModalHTML({
  title: 'タイムアップ！',
  stamp: isBest ? '<div class="rv-stamp">NEW RECORD!!</div>' : '',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">最大コンボ '+ G.bestComboRun + '　ライン '+ G.linesTotal + '</div>',
  reward: reward,
  actions: '<button class="btn" data-act="play-time">同じ条件でもう一回</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホーム</button>'
 });
 showVerdict('finish', { label: 'TIME UP', sub: 'タイムアタック終了', detail: 'スコア ' + fmt(G.me.score), onDone: function () {
  openModal(timeBody, { sticky: true });
  startResultAnims();
 } });
}

/* ================= ステージ ================= */
/* ================= ステージギミック ================= */
var CELL_ICE = 11, CELL_ICE2 = 16, CELL_BOMB = 13, CELL_COIN = 14, CELL_X2 = 15;
var COLOR_NAMES = ['赤', 'オレンジ', '黄', '緑', '水色', '青', '紫', 'ピンク', '茶'];
var GIMMICKS = {
 ice: { label: '氷ブロック', short: '氷', icon: 'ice', desc: '2回消すと割れる' },
 bomb: { label: '爆弾', short: '爆弾', icon: 'bomb', desc: '手数以内に消す。消すと周囲3x3も消える' },
 coin: { label: 'コインマス', short: 'コイン', icon: 'coin', desc: '消すとコインがもらえる' },
 x2: { label: '2倍マス', short: '2倍', icon: 'sparkle', desc: '消すとその消去のスコアが2倍' },
 junkRain: { label: 'おじゃま発生', short: 'おじゃま', icon: 'skull', desc: '3手ごとにおじゃまが降る' },
 targetColor: { label: '指定色消し', short: '指定色', icon: 'target', desc: '決められた色のブロックを消す' },
 timeLimit: { label: '制限時間', short: '時間', icon: 'clock', desc: '手数に加えて時間制限あり' }
};
/* ステージ番号からギミックを決める（同じステージはいつも同じ）
   ワールドごとに主役のギミックが入れ替わり、進むほど組み合わさる。 */
var WORLD_GIMMICK_SETS = [
 ['ice'],
 ['coin', 'ice'],
 ['x2', 'ice'],
 ['bomb', 'coin'],
 ['ice', 'junkRain'],
 ['targetColor', 'coin', 'ice'],
 ['timeLimit', 'bomb', 'x2'],
 ['x2', 'junkRain', 'coin'],
 ['ice', 'bomb', 'timeLimit'],
 ['targetColor', 'junkRain', 'bomb', 'x2']
];
function stageGimmickIds(stage) {
 var id = Number(stage && stage.id) || 0;
 if (!id) return [];
 var world = Number(stage.world || Math.ceil(id / 30)) || 1;
 var inW = ((id - 1) % 30) + 1;
 if (inW <= 2) return []; /* 各ワールドの1〜2は素のステージ */
 var set = WORLD_GIMMICK_SETS[(world - 1) % WORLD_GIMMICK_SETS.length];
 var ids = [set[inW % set.length]];
 function add(k) { if (k && ids.indexOf(k) < 0 && ids.length < 4) ids.push(k); }
 if (inW >= 12) add(set[(inW + 2) % set.length]);
 if (inW >= 22 && world >= 6) add(set[(inW + 4) % set.length]);
 if (stage && stage.isBoss) { add('bomb'); add('junkRain'); }
 /* 指定色消しは後半のワールドだけ */
 ids = ids.filter(function (k) { return k !== 'targetColor' || (world >= 6 && inW >= 16); });
 return ids;
}
function stageGimmicks(stage) {
 return (stage && stage.gimmicks ? stage.gimmicks : stageGimmickIds(stage)).map(function (k) {
  var g = GIMMICKS[k] || { label: k, short: k, icon: 'gear', desc: '' };
  return { id: k, label: g.label, short: g.short, icon: g.icon, desc: g.desc };
 });
}
/* ステージにギミックの条件を適用（目標・制限時間・爆弾の手数） */
function applyStageGimmickRules(st) {
 var ids = stageGimmickIds(st);
 st.gimmicks = ids;
 st.bombMoves = ids.indexOf('bomb') >= 0 ? clamp(5 + Math.floor(st.world / 3), 5, 9) : 0;
 st.timeLimit = ids.indexOf('timeLimit') >= 0 ? clamp(70 + st.world * 4, 70, 160) : 0;
 if (ids.indexOf('targetColor') >= 0) {
  var col = 1 + ((Number(st.id) * 5 + 3) % 9);
  st.goal = { type: 'color', value: clamp(5 + Math.floor(st.world * 0.9), 5, 20), color: col };
 }
 /* ギミッククリア条件: 氷ブロックをぜんぶ破壊 / 爆弾をぜんぶ処理 */
 if (ids.indexOf('ice') >= 0 && Number(st.id) >= 31 && Number(st.id) % 4 === 0) {
  st.goal = { type: 'ice', value: 0 };
 } else if (ids.indexOf('bomb') >= 0 && Number(st.id) % 8 === 0 && ids.indexOf('ice') < 0) {
  st.goal = { type: 'bombs', value: 0 };
 }
 return st;
}

function allStages() {
 var s = D.STAGES;
 var list = null;
 if (Array.isArray(s)) list = s;
 else if (typeof s === 'function') { try { list = s(); } catch (e) { list = null; } }
 if (!Array.isArray(list) || !list.length) {
  list = [];
  for (var i = 1; i <= 300; i++) {
   var world = Math.ceil(i / 30);
   var kind = i % 3;
   list.push({
    id: i, world: world,
    goal: kind === 0 ? { type: 'lines', value: 8 + world * 3 }
     : kind === 1 ? { type: 'score', value: (600 + i * 45) * 4 }
     : { type: 'combo', value: 3 + Math.floor(world / 2) },
    reward: { coin: 100 + i * 4, gem: i % 10 === 0 ? 5 : 0 }
   });
  }
 }
 var out = list.map(function (st, idx) {
  var num = Number(st.number);
  if (!num) {
   var m = String(st.id == null ? '': st.id).match(/(\d+)/);
   num = m ? Number(m[1]) : idx + 1;
  }
  return {
   id: num,
   world: Number(st.world != null ? st.world : Math.ceil((idx + 1) / 30)),
   goal: st.goal || { type: 'score', value: 1000 },
   reward: st.reward || { coin: 100 },
   name: st.name || null,
   worldName: st.worldName || (arr(D.WORLDS)[Number(st.world != null ? st.world : Math.ceil((idx + 1) / 30)) - 1] || {}).name || null,
   worldEmoji: st.worldEmoji || null,
   isBoss: !!st.isBoss
  };
 }).sort(function (a, b) { return a.id - b.id; });
 out.forEach(applyStageGimmickRules);
 return out;
}
function stageGoalText(stage) {
 var g = stage.goal || {};
 var v = Number(g.value != null ? g.value : g.target) || 0;
 var txt;
 if (g.type === 'lines') txt = 'ライン '+ v + '本';
 else if (g.type === 'combo') txt = 'コンボ '+ v;
 else if (g.type === 'color') txt = (COLOR_NAMES[(Number(g.color) || 1) - 1] || '指定色') + 'ブロック '+ v + '個';
 else if (g.type === 'ice') txt = '氷ブロックをぜんぶ破壊';
 else if (g.type === 'bombs') txt = '爆弾をぜんぶ処理';
 else txt = 'スコア '+ fmt(v);
 if (stage.moves) txt += '・手数'+ stage.moves;
 if (stage.timeLimit > 0) txt += '・'+ stage.timeLimit + '秒';
 return txt;
}
function stageProgressText() {
 if (!G || !G.stage) return '';
 var g = G.stage.goal;
 var moves = (G.movesLeft != null) ? '・のこり手数'+ G.movesLeft : '';
 var timeTxt = (G.stageLeft != null && G.timeLimit > 0) ? '・のこり'+ Math.max(0, Math.ceil(G.stageLeft)) + '秒' : '';
 if (g.type === 'lines') return 'ライン '+ G.linesTotal + '/ '+ g.value + moves + timeTxt;
 if (g.type === 'combo') return '最大コンボ '+ G.bestComboRun + '/ '+ g.value + moves + timeTxt;
 if (g.type === 'color') return (COLOR_NAMES[(Number(g.color) || 1) - 1] || '指定色') + ' '+ (G.colorCleared || 0) + '/ '+ g.value + moves + timeTxt;
 if (g.type === 'ice') return '氷 のこり'+ Math.max(0, (G.iceTotal || 0) - (G.iceBroken || 0)) + '個'+ moves + timeTxt;
 if (g.type === 'bombs') return '爆弾 のこり'+ Math.max(0, (G.bombsTotal || 0) - (G.bombsCleared || 0)) + '個'+ moves + timeTxt;
 return fmt(G.me.score) + '/ '+ fmt(g.value) + '点'+ moves + timeTxt;
}
function checkStageGoal() {
 if (!G.stage || G.finished) return false;
 var g = G.stage.goal;
 var done = g.type === 'lines'? G.linesTotal >= g.value
  : g.type === 'combo'? G.bestComboRun >= g.value
  : g.type === 'color'? (G.colorCleared || 0) >= g.value
  : g.type === 'ice'? ((G.iceBroken || 0) >= (G.iceTotal || 0))
  : g.type === 'bombs'? ((G.bombsCleared || 0) >= (G.bombsTotal || 0))
  : G.me.score >= g.value;
 if (done) { stageClear(); return true; }
 updateSideUI();
 return false;
}
function stageUnlocked(stage) {
 if (stage.id <= 1) return true;
 return !!P.stageProgress.cleared[stage.id - 1] || !!P.stageProgress.cleared[stage.id];
}
function stageClear() {
 if (G.finished) return;
 if (G.daily) { dailyClear(); return; }
 G.over = true; G.finished = true;
 stopDrag();
 var stage = G.stage;
 var first = !P.stageProgress.cleared[stage.id];
 clearStageResume(stage.id);
 P.stageProgress.cleared[stage.id] = true;
 P.stageProgress.best[stage.id] = Math.max(P.stageProgress.best[stage.id] || 0, G.me.score);
 track('stageClears', 1);
 recordScoreHistory('stage', G.me.score);
 updateBest();
 var r = stage.reward || {};
 var reward = finishRewards(first ? (r.coin || r.coins || 100) : Math.floor((r.coin || 100) * 0.3),
  first ? (r.gem || r.gems || 0) : 0, 25 + stage.world * 5);
 save();
 audioCall('allClear');
 confetti(90);
 vibrate([50, 40, 90]);
 setBgmScene('home');
 var stages = allStages();
 var next = null;
 stages.forEach(function (s) { if (s.id === stage.id + 1) next = s; });
 var clearBody = resultModalHTML({
  title: 'ステージ ' + stage.id + 'クリア！',
  stamp: '<div class="rv-stamp">STAGE CLEAR!</div>',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">' + esc(stageGoalText(stage)) + '達成！' + (first ? '' : '（再クリア報酬）') + '</div>',
  reward: reward,
  actions: (next ? '<button class="btn big" data-act="stage-next" data-arg="' + next.id + '">つぎのステージへ</button>' : '<span style="font-weight:800">全ステージ制覇！</span>') +
   '<button class="btn blue" data-act="nav" data-arg="stages">ステージ選択</button>' +
   '<button class="btn ghost" data-act="nav" data-arg="home">ホーム</button>'
 });
 showVerdict('clear', { sub: 'ステージ' + stage.id + 'クリア！', detail: stageGoalText(stage) + '達成', onDone: function () {
  openModal(clearBody, { sticky: true });
  startResultAnims();
 } });
}
function stageFail(failReason) {
 if (G.finished) return;
 if (G.daily) { dailyFail(); return; }
 G.over = true; G.finished = true;
 clearStageResume(G.stage ? G.stage.id : null);
 recordScoreHistory('stage', G.me.score);
 updateBest();
 var reward = finishRewards(30, 0, 10);
 save();
 audioCall('dryFire');
 vibrate([100, 60, 140]);
 setBgmScene('home');
 var failBody = '<h2 class="rv-h">ステージ失敗…</h2>'+
  '<div class="rv-row">' + (failReason ? esc(failReason) + '<br>' : '') +
  '目標：'+ esc(stageGoalText(G.stage)) + '<br>結果：'+ esc(stageProgressText()) + '</div>'+
  rewardAnimHTML(reward) +
  '<div class="actions"><button class="btn big" data-act="stage-retry">同じ条件でもう一回</button>'+
  '<button class="btn blue" data-act="nav" data-arg="stages">ステージ選択</button>'+
  '<button class="btn ghost" data-act="nav" data-arg="home">ホーム</button></div>';
 showVerdict('fail', { sub: 'ステージ' + (G.stage ? G.stage.id : '') + '失敗…', detail: failReason || '', onDone: function () {
  openModal(failBody, { sticky: true });
  startResultAnims();
 } });
}
var stageWorldTab = 1;
function stageStars(stage) {
 if (!P.stageProgress.cleared[stage.id]) return 0;
 var best = Number(P.stageProgress.best[stage.id] || 0);
 var goal = stage.goal || {};
 var target = Number(goal.value != null ? goal.value : goal.target) || 1;
 if (goal.type === 'ice' || goal.type === 'bombs') return 3;
 if (goal.type === 'score') return best >= target * 1.8 ? 3 : best >= target * 1.35 ? 2 : 1;
 return best >= target * 160 ? 3 : best >= target * 110 ? 2 : 1;
}
function nextStageToPlay(stages) {
 var next = null;
 stages.forEach(function (s) {
  if (!next && stageUnlocked(s) && !P.stageProgress.cleared[s.id]) next = s;
 });
 return next || stages[stages.length - 1];
}
function renderStages() {
 var stages = allStages();
 var worlds = [];
 stages.forEach(function (s) { if (worlds.indexOf(s.world) < 0) worlds.push(s.world); });
 worlds.sort(function (a, b) { return a - b; });
 if (worlds.indexOf(stageWorldTab) < 0) stageWorldTab = worlds[0] || 1;
 var clearedCount = Object.keys(P.stageProgress.cleared).length;
 var starCount = stages.reduce(function (sum, s) { return sum + stageStars(s); }, 0);
 var next = nextStageToPlay(stages);
 var worldStages = stages.filter(function (s) { return s.world === stageWorldTab; });
 var worldName = worldStages.length && worldStages[0].worldName ? worldStages[0].worldName : '';
 var html = topbar(ico('map', 26) + 'ステージ');
 var dch = dailyChallengeFor();
 html += '<button class="daily-link" data-act="nav" data-arg="daily">' + ico('calendar', 24) +
  '<span><b>デイリーチャレンジ</b><small>' + dch.date + '・' + esc(dch.condition) + (dailyClearedToday() ? '（クリア済み）' : '') + '</small></span>' +
  '<span class="dl-go">' + (dailyClearedToday() ? 'もう一回' : '挑戦') + '</span></button>';
 html += '<p class="stage-explain">全300ステージ・10ワールド！目標を達成するとクリアだよ。クリア済み '+ clearedCount + '/'+ stages.length +
  '・星 '+ starCount + '/'+ (stages.length * 3) + '</p>';
 html += '<div class="gim-legend">' + Object.keys(GIMMICKS).map(function (k) {
  var g = GIMMICKS[k];
  return '<span class="gim-chip gim-' + k + '" title="' + esc(g.label + '：' + g.desc) + '">' + ico(g.icon, 14) + esc(g.short) + '</span>';
 }).join('') + '</div>';
 html += '<div class="gim-guide-wrap"><button type="button" class="btn small teal gim-guide-btn" data-act="gimmick-guide">' + ico('sparkle', 15) + 'ギミックの説明を見る（タップで進む）</button></div>';
 var sr = P.stageResume;
 if (sr) {
  var srStage = null;
  stages.forEach(function (s) { if (Number(s.id) === Number(sr.stageId)) srStage = s; });
  if (srStage) {
   html += '<div class="stage-resume-card"><div class="src-main"><div class="src-title">ステージ'+ sr.stageId + 'のつづきがあるよ！</div>'+
    '<div class="src-sub">目標：'+ esc(stageGoalText(srStage)) + (stageResumeSummary(sr) ? '<br>'+ esc(stageResumeSummary(sr)) : '') + '</div></div>'+
    '<div class="src-actions"><button class="btn big" data-act="stage-resume">つづきから</button>'+
    '<button class="btn ghost" data-act="stage-fresh" data-arg="'+ sr.stageId + '">最初から</button></div></div>';
  }
 }
 if (next) html += '<button class="stage-continue-btn" data-act="stage-play" data-arg="'+ next.id + '">続きから：ステージ'+ next.id + '</button>';
 html += '<div class="world-tabs">'+ worlds.map(function (w) {
  var total = stages.filter(function (s) { return s.world === w; }).length;
  var cleared = stages.filter(function (s) { return s.world === w && P.stageProgress.cleared[s.id]; }).length;
  return '<button class="world-tab'+ (w === stageWorldTab ? ' active' : '') + '" data-act="stage-world" data-arg="'+ w + '">W'+ w +
   '<span>'+ cleared + '/'+ total + '</span></button>';
 }).join('') + '</div>';
 html += '<h3 class="world-heading">ワールド'+ stageWorldTab + (worldName ? '「'+ esc(worldName) + '」' : '') +
  '　ステージ'+ worldStages[0].id + '〜'+ worldStages[worldStages.length - 1].id + '</h3>';
 html += '<div class="stage-grid">'+ worldStages.map(function (s) {
  var cleared = !!P.stageProgress.cleared[s.id];
  var unlocked = stageUnlocked(s);
  var stars = stageStars(s);
  var starHTML = '';
  for (var i = 0; i < 3; i++) starHTML += '<span class="stage-star'+ (i < stars ? ' on' : '') + '">'+ ico('star', 15) + '</span>';
  return '<button class="stage-cell'+ (cleared ? ' cleared' : '') + (unlocked ? '' : ' locked') +
   (next && s.id === next.id ? ' next' : '') + (s.id % 30 === 0 ? ' boss' : '') + '" data-act="stage-play" data-arg="'+ s.id + '">'+
   '<div class="st-num">'+ s.id + (unlocked ? '' : '<span class="st-lock">'+ ico('lock', 20) + '</span>') + '</div>'+
   '<div class="st-stars">'+ starHTML + '</div>'+
   (stageGimmicks(s).length ? '<div class="st-gims">' + stageGimmicks(s).map(function (g) {
    return '<span class="st-gim gim-' + g.id + '" title="' + esc(g.label) + '">' + ico(g.icon, 13) + '</span>';
   }).join('') + '</div>' : '') +
   '<div class="st-goal">目標：'+ esc(stageGoalText(s)) + '<br>'+ rewardText(s.reward) + '</div></button>';
 }).join('') + '</div>';
 return html;
}

function playStage(id) {
 var stages = allStages();
 var stage = null;
 stages.forEach(function (s) { if (s.id === Number(id)) stage = s; });
 if (!stage) return;
 if (!stageUnlocked(stage)) { toast('前のステージをクリアしてね'); audioCall('error'); return; }
 if (P.stageResume && Number(P.stageResume.stageId) === Number(stage.id)) {
  var srSave = P.stageResume;
  openModal('<h2>ステージ'+ stage.id + 'のつづきがあるよ！</h2>'+
   '<p class="center" style="line-height:1.7;font-weight:800">目標：'+ esc(stageGoalText(stage)) +
   (stageResumeSummary(srSave) ? '<br>'+ esc(stageResumeSummary(srSave)) : '') + '</p>'+
   '<div class="actions" style="flex-direction:column;align-items:stretch">'+
   '<button class="btn big" data-act="stage-resume">つづきから再開</button>'+
   '<button class="btn ghost" data-act="stage-fresh" data-arg="'+ stage.id + '">最初から（つづきは消える）</button>'+
   '<button class="btn ghost" data-act="modal-close">やめる</button></div>', { sticky: true });
  return;
 }
 startGame('stage', { stage: stage });
}

/* ================= ポーズ ================= */
/* ポーズ画面からの確認ダイアログ（「はい」を押したときだけ実行） */
function pauseConfirmModal(title, bodyHTML, okLabel, okClass, onOk) {
 pauseConfirmModal._cb = onOk || null;
 openModal('<h2>'+ esc(title) +'</h2>'+
  '<div class="center pause-confirm-body" style="line-height:1.75;font-weight:800">'+ bodyHTML +'</div>'+
  '<div class="actions"><button class="btn ghost" data-act="pause-confirm-cancel">やめる</button>'+
  '<button class="btn '+ (okClass || '') +'" data-act="pause-confirm-ok">'+ esc(okLabel || 'はい') +'</button></div>',
  { sticky: true });
}
function doPauseRestart() {
 var mode = G ? G.mode : '';
 var stageId = (G && G.stage) ? G.stage.id : null;
 var wasDaily = !!(G && G.daily);
 var coopDiff = (G && G.coop && G.coop.diffKey) || 'normal';
 closeModal(true);
 if (G) G.paused = false;
 if (mode === 'solo') { P.soloSave = null; save(); startGame('solo'); }
 else if (mode === 'time') startGame('time');
 else if (mode === 'chaos') startGame('chaos');
 else if (mode === 'oneblock') oneBlockRoulette(function (shape) { startGame('oneblock', { oneShape: shape }); });
 else if (mode === 'giant') { P.giantSave = null; save(); startGame('giant'); }
 else if (mode === 'reversal') { P.reversalSave = null; save(); startGame('reversal'); }
 else if (mode === 'coop') startGame('coop', { coopDiff: coopDiff });
 else if (mode === 'stage') {
  if (wasDaily) startDaily();
  else if (stageId != null) { clearStageResume(stageId); playStage(stageId); }
 } else if (mode === 'dungeon') {
  P.dungeonSave = null; save(); startGame('dungeon');
 }
}
function doPauseQuitHome() {
 var quitMode = G ? G.mode : '';
 var quitStageId = (G && G.stage) ? G.stage.id : null;
 closeModal(true);
 if (G && !G.over) { G.over = true; G.finished = true; stopDrag(); recordScoreHistory(G.mode, G.me.score || 0); clearChaosCss(); }
 if (quitMode === 'solo' && P.soloSave) { P.soloSave = null; save(); }
 if (quitMode === 'stage' && quitStageId != null) clearStageResume(quitStageId);
 if (quitMode === 'dungeon') { P.dungeonSave = null; save(); }
 if (quitMode === 'oneblock' && P.oneblockSave) { P.oneblockSave = null; save(); }
 if (quitMode === 'chaos' && P.chaosSave) { P.chaosSave = null; save(); }
 if (quitMode === 'time' && P.timeSave) { P.timeSave = null; save(); }
 if (quitMode === 'giant' && P.giantSave) { P.giantSave = null; save(); }
 if (quitMode === 'reversal' && P.reversalSave) { P.reversalSave = null; save(); }
 if (quitMode === 'coop') { try { stopCoopTimers(); } catch (eCt) { /* noop */ } }
 if (G) G.paused = false;
 show('home');
 toast('今回のプレイを終了してホームに戻ったよ');
}
function openPause() {
 if (!G || G.over) return;
 G.paused = true;
 stopDrag();
 holdBgmForPause();
 var versus = isVersus();
 var html = '<h2>ポーズ</h2>'+
  '<div class="setting-row"><div><div class="lbl">音量</div></div><input type="range" min="0" max="100" value="'+ Math.round(P.settings.volume * 100) +'" data-setting="volume"></div>'+
  '<div class="setting-row"><div><div class="lbl">BGM</div></div>'+ switchHTML('toggle-setting', 'bgm', P.settings.bgm, 'BGM') +'</div>'+
  '<div class="setting-row"><div><div class="lbl">振動</div></div>'+ switchHTML('toggle-setting', 'vibration', P.settings.vibration, '振動') +'</div>'+
  '<div class="pause-actions">'+
  '<button class="btn big pause-main" data-act="pause-resume">'+ ico('play', 22) + 'つづける</button>';
 /* 大きなボタン: 「つづける」と「中断して保存」（保存できるモードのみ） */
 if (G.mode === 'solo') {
  html += '<button class="btn big green pause-main pause-save" data-act="solo-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 } else if (G.mode === 'stage') {
  html += '<button class="btn big green pause-main pause-save" data-act="stage-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>' +
   '<button class="btn pause-save-alt" data-act="stage-save-list">中断して保存（ステージ一覧へ）</button>';
 } else if (G.mode === 'dungeon') {
  html += '<button class="btn big green pause-main pause-save" data-act="dungeon-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 } else if (G.mode === 'oneblock') {
  html += '<button class="btn big green pause-main pause-save" data-act="oneblock-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 } else if (G.mode === 'chaos') {
  html += '<button class="btn big green pause-main pause-save" data-act="chaos-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 } else if (G.mode === 'time') {
  html += '<button class="btn big green pause-main pause-save" data-act="time-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 } else if (G.mode === 'giant') {
  html += '<button class="btn big green pause-main pause-save" data-act="giant-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 } else if (G.mode === 'reversal') {
  html += '<button class="btn big green pause-main pause-save" data-act="reversal-save-home">' + ico('pause', 20) + '中断して保存（あとで続きから）</button>';
 }
 if (G.mode === 'stage' || G.mode === 'dungeon') {
  var pauseGtKey = 'junk';
  try {
   if (G.mode === 'dungeon' && G.dungeon && G.dungeon.type === 'gimmick') pauseGtKey = GIMMICK_TUTORIAL_KEY[G.dungeon.gimmickKey] || 'junk';
   else if (G.mode === 'stage' && G.stage) { var sgs = stageGimmicks(G.stage); if (sgs.length) pauseGtKey = GIMMICK_TUTORIAL_KEY[sgs[0].id] || 'junk'; }
  } catch (eGt) { pauseGtKey = 'junk'; }
  html += '<button class="btn small teal pause-guide-btn" data-act="gimmick-guide" data-arg="' + pauseGtKey + '">' + ico('puzzle', 16) + 'ギミックの説明を見る（タップで進む）</button>';
 }
 /* 小さめのボタン: 「最初からやりなおす」と「ホームに戻る」を1行に2つ横並び */
 if (G.mode === 'solo' || G.mode === 'time' || G.mode === 'stage' || G.mode === 'chaos' || G.mode === 'oneblock' || G.mode === 'dungeon' || G.mode === 'giant' || G.mode === 'reversal' || G.mode === 'coop') {
  html += '<div class="pause-sub-actions">' +
   '<button class="btn small blue pause-sub" data-act="pause-restart-ask">最初からやりなおす</button>' +
   '<button class="btn small red pause-sub" data-act="pause-quit-ask">' + ico('home', 16) + 'ホームに戻る</button>' +
   '</div>';
 } else if (versus) {
  html += '<button class="btn red pause-surrender" data-act="surrender">降参する</button>';
 }
 html += '</div>';
 openModal(html, { sticky: true, onClose: function () { if (G) G.paused = false; releaseBgmHold(); } });
}
function closePause() {
 closeModal(true);
 if (G) G.paused = false;
 releaseBgmHold();
}

/* ================= CPU対戦 ================= */
function cpuChars() {
 var personas = D.CPU_PERSONAS || {};
 return arr(D.CPU_CHARS).map(function (c, i) {
  var no = Number(c.no != null ? c.no : i + 1);
  var level = Number(c.level != null ? c.level : (c.strength != null ? c.strength : no));
  var pkey = c.persona || 'standard';
  var pinfo = personas[pkey] || { name: 'バランス型', short: 'バランス', icon: 'sword', desc: '' };
  return {
   id: c.id != null ? c.id : i, no: no, name: c.name || ('CPU '+ no),
   icon: c.icon || 'robot', level: level,
   tier: c.tier || c.difficulty || tierForLevel(no),
   quote: c.quote || '', reward: c.reward || { coin: 0, gem: 0 },
   speed: c.speed, speedSec: c.speedSec, skill: c.skill,
   levelNorm: no, persona: pkey, personaInfo: pinfo,
   raw: c
  };
 }).sort(function (a, b) { return a.no - b.no; });
}

function tierForLevel(level) {
 var list = arr(D.CPU_CHARS);
 var n = Number(level) || 1;
 var found = null;
 list.forEach(function (c) { if (Number(c.no) === n) found = c.tier; });
 if (found) return found;
 /* データが無いときのフォールバック（5段階） */
 if (n <= 25) return 'かんたん';
 if (n <= 45) return 'ふつう';
 if (n <= 57) return 'つよい';
 if (n <= 70) return '鬼';
 return '不可能';
}
var TIER_COLOR = {
 'かんたん': '#7ac74f', 'ふつう': '#2f9be8', 'つよい': '#8b3fe8',
 '鬼': '#e83a2a', '不可能': '#24152e'
};
var cpuTierFilter = '全部';

function renderCpuSelect() { return renderVersusMenu(); }

function cpuInterval(cpu) {
 var s = Number(cpu.speed);
 var ms;
 if (!s || isNaN(s)) ms = 2600 - cpu.levelNorm * 19;
 else if (s >= 100) ms = s;
 else if (s >= 5) ms = s * 220;
 else ms = s * 1000;
 return clamp(ms, 300, 4500);
}
function cpuSkill(cpu) {
 var s = Number(cpu.skill);
 if (!isNaN(s) && s >0) return clamp(s >1 ? s / 100 : s, 0.05, 1);
 return clamp(0.25 + cpu.levelNorm / 130, 0.25, 0.98);
}
function startCpuLoop() {
 var timer = setInterval(function () {
  if (!G || G.mode !== 'cpu'|| G.over) { clearInterval(timer); return; }
  if (G.paused || $('#modalRoot').innerHTML) return;
  cpuMove();
 }, cpuInterval(G.cpu));
 onCleanup(function () { clearInterval(timer); });
}
function cpuMove() {
 var cpu = G.opp;
 if (!cpu.tray || cpu.tray.every(function (p) { return !p; })) cpu.tray = dealTray(cpu.board, cpu);
 var skill = cpuSkill(G.cpu);
 var ps = cpuPersonaOf(G.cpu);
 var pkey = ps.key;
 var candidates = [];
 cpu.tray.forEach(function (piece, idx) {
  if (!piece) return;
  for (var y = 0; y <= 8 - piece.h; y++) {
   for (var x = 0; x <= 8 - piece.w; x++) {
    if (!canPlaceAt(cpu.board, piece, x, y)) continue;
    var sim = simulatePlace(cpu.board, piece, x, y);
    var filled = sim.board.filter(function (v) { return v; }).length;
    var value = sim.lines * 120 + (sim.allClear ? 400 : 0) - filled * 1.6 + piece.cells.length * 2;
    /* 個性ごとの置き方の好み */
    if (pkey === 'combo') value += sim.lines * 120 + (sim.lines > 0 ? 40 : 0);
    else if (pkey === 'junk') value += sim.lines * 70;
    else if (pkey === 'heavy') value += (piece.cells.length >= 4 ? 46 : 0) + (piece.cells.length >= 5 ? 20 : 0);
    else if (pkey === 'sniper') value += (sim.lines >= 2 ? 260 : 0) + sim.lines * 60;
    else if (pkey === 'rise') value += sim.lines * 90 - filled * 0.6;
    else if (pkey === 'guard') value += (filled < 40 ? 24 : 0);
    candidates.push({ idx: idx, x: x, y: y, piece: piece, sim: sim, value: value });
   }
  }
 });
 if (!candidates.length) {
  stuckLose(cpu);
  return;
 }
 candidates.sort(function (a, b) { return b.value - a.value; });
 var choice;
 if (Math.random() < skill) {
  var topN = Math.max(1, Math.round(candidates.length * (1 - skill) * 0.5));
  choice = candidates[Math.floor(Math.random() * Math.min(topN, candidates.length))];
 } else {
  choice = pick(candidates);
 }
 cpu.board = choice.sim.board;
 cpu.tray[choice.idx] = null;
 cpu.cpuMoves = (cpu.cpuMoves || 0) + 1;
 var sim = choice.sim;
 if (sim.lines >0) {
  cpu.combo += sim.lines;
  cpu.grace = 3;
  var cpuBase = choice.piece.cells.length * SCORE_PLACE_CELL + SCORE_PLACE_BONUS +
   sim.lines * SCORE_LINE_BASE + sim.lines * sim.lines * SCORE_LINE_SQ + (sim.allClear ? SCORE_ALL_CLEAR : 0);
  cpu.score += Math.round(cpuBase * (1 + cpu.combo * SCORE_COMBO_STEP));
  var atk = attackFor(sim.lines, cpu.combo, sim.allClear, null);
  var junk = atk.junk;
  /* 個性ごとのおじゃまボーナス */
  if (pkey === 'junk' && junk > 0) junk += 1;
  if (pkey === 'combo' && cpu.combo >= 4 && junk > 0) junk += 1;
  if (pkey === 'heavy' && choice.piece.cells.length >= 4 && junk > 0) junk += 1;
  if (pkey === 'sniper' && sim.lines >= 2) junk += 2;
  junk = Math.max(0, junk - (G.mods.junkCut || 0));
  if (junk >0 && G.junkShield) {
   G.junkShield = false;
   junk = 0;
   toast('黄金のシールドでおじゃまを防いだ！', 1800);
  }
  if (junk >0) {
   var placedJ = materializeJunk(G.me, junk);
   if (placedJ > 0) toast(G.cpu.name + 'からおじゃまブロック×' + placedJ + '！', 1700);
  }
  addBattleLog(attackLogText(G.cpu.name, sim.lines, cpu.combo, { damage: 0, junk: junk }));
  audioCall('clear', sim.lines, cpu.combo);
  vibrate([40, 40, 70]);
  updateBoardUI(); updateTrayUI();
 } else {
  cpu.score += choice.piece.cells.length * SCORE_PLACE_CELL + SCORE_PLACE_BONUS;
  if (cpu.combo >0) {
   cpu.grace--;
   if (cpu.grace < 0) { cpu.combo = 0; cpu.grace = 3; }
  }
 }
 /* 個性: せり上がり使いは3手ごとに相手の盤面を1段せり上げる */
 if (pkey === 'rise' && cpu.cpuMoves % 3 === 0) {
  pushJunkRow(G.me.board);
  toast(G.cpu.name + 'のせり上がり！盤面が1段上がった', 1900);
  audioCall('gimmickBreak', 'junk');
  vibrate([50, 40, 70]);
  updateBoardUI(); updateTrayUI();
 }
 if (cpu.tray.every(function (p) { return !p; })) cpu.tray = dealTray(cpu.board, cpu);
 updateSideUI();
 updateVersusBgm();
 if (!checkVersusEnd()) {
  if (!anyPlaceable(G.me.board, G.me.tray)) { stuckLose(G.me); return; }
  if (!anyPlaceable(G.opp.board, G.opp.tray)) { stuckLose(G.opp); return; }
 }
}
function checkVersusEnd() {
 if (!G || G.finished) return true;
 if (G.mode === 'local') return false;
 if (G.mode === 'ghost') return false; /* ゴーストは ghostTick 側で勝敗を判定する */
 if (G.opp && G.opp.board && G.opp.tray && !anyPlaceable(G.opp.board, G.opp.tray)) {
  finishVersus(true, G.opp.name + 'は置ける場所がなくなった！'); return true;
 }
 if (G.me && G.me.board && G.me.tray && G.mode !== 'online' && !anyPlaceable(G.me.board, G.me.tray)) {
  finishVersus(false, '置ける場所がなくなって負けた…'); return true;
 }
 return false;
}
/* CPUのレート（ランキングのリーグと同じ計算） */
function cpuRatingOf(cpu) { return 965 + (Number(cpu && cpu.no) || 0) * 4; }
/* オンラインと同じElo式でCPU対戦のレート変動を出す（難易度が高い相手ほど勝ちで増える） */
function cpuRatingDelta(cpu, won) {
 var my = Number(P.rating || 1000);
 var opp = cpuRatingOf(cpu);
 var exp = 1 / (1 + Math.pow(10, (opp - my) / 400));
 var d = Math.round(24 * ((won ? 1 : 0) - exp));
 if (won && d < 3) d = 3;
 if (!won && d > -3) d = -3;
 return clamp(d, -40, 40);
}
function finishVersus(won, reason, opts) {
 if (!G || G.finished) return;
 opts = opts || {};
 var noReward = !!opts.noReward;
 G.over = true; G.finished = true;
 G._runWon = !!won;
 stopDrag();
 recordScoreHistory(G.mode, G.me.score);
 updateBest();
 var coinBase, gemBase, expBase;
 if (noReward) {
  /* 相手の降参（切断・放置ふくむ）で終わった試合は報酬もレートも増やさない */
  coinBase = 0; gemBase = 0; expBase = 0;
 } else if (G.mode === 'cpu') {
  var rewardCpu = G.cpu.reward || { coin: 100, gem: 0 };
  coinBase = won ? rewardCpu.coin : Math.floor(rewardCpu.coin * 0.08);
  gemBase = won ? rewardCpu.gem : 0;
  expBase = won ? Math.floor(30 + G.cpu.no) : 12;
  track(won ? 'cpuWins' : 'cpuLosses', 1);
  /* CPU対戦もランク表示と同じ共通レート（P.rating）を動かす。
     トーナメントは別途 tourneyAfterMatch で固定の増減があるので二重にしない。 */
  if (!G.tourney) {
   var cpuDelta = cpuRatingDelta(G.cpu, won);
   P.rating = Math.max(0, Number(P.rating || 0) + cpuDelta);
   G._ratingDelta = cpuDelta;
  }
 } else if (G.mode === 'ghost') {
  /* v44: ゴースト対戦（非同期1対1）。勝利でコイン・エメラルド・EXP、連勝カウントも通常対戦と同じく反映 */
  coinBase = won ? 200 : 50;
  gemBase = won ? 3 : 0;
  expBase = won ? 60 : 15;
 } else {
  coinBase = won ? 150 : 40;
  gemBase = won ? 3 : 0;
  expBase = won ? 50 : 15;
 }
 track(won ? 'wins' : 'losses', 1);
 if (won && !noReward) {
  P.stats.winStreak = (P.stats.winStreak || 0) + 1;
  P.stats.bestWinStreak = Math.max(P.stats.bestWinStreak || 0, P.stats.winStreak);
  if (G.mode === 'online') {
   /* オンラインの連勝はCPUと分けて数える */
   P.stats.onlineWinStreak = (P.stats.onlineWinStreak || 0) + 1;
   P.stats.bestOnlineWinStreak = Math.max(P.stats.bestOnlineWinStreak || 0, P.stats.onlineWinStreak);
  }
 } else if (!won) {
  P.stats.winStreak = 0;
  if (G.mode === 'online') P.stats.onlineWinStreak = 0;
 }
 var reward = noReward ? { coin: 0, gem: 0, exp: 0 } : finishRewards(coinBase, gemBase, expBase, G.fair);
 /* 連勝ボーナス: 3連勝以上でどんどん豪華に（報酬ラッシュ） */
 if (won && !noReward && (P.stats.winStreak || 0) >= 3) {
  var streakN = P.stats.winStreak;
  var sbCoin = 100 * Math.min(10, streakN);
  var sbGem = streakN % 3 === 0 ? 2 : 0;
  P.coins += sbCoin;
  if (sbGem) P.gems += sbGem;
  reward.coin = (reward.coin || 0) + sbCoin;
  reward.gem = (reward.gem || 0) + sbGem;
  setTimeout(function () { toast(ico('flame', 16) + streakN + '連勝ボーナス！コイン+' + fmt(sbCoin) + (sbGem ? '・エメラルド+' + sbGem : ''), 2600); confetti(40); }, 700);
 }
 save();
 setBgmScene('home');
 if (won) { audioCall('allClear'); confetti(90); vibrate([50, 40, 90, 40, 140]); }
 else { audioCall('dryFire'); vibrate([100, 60, 140]); }
 var rematchBtn = G.mode === 'cpu'
  ? '<button class="btn green" data-act="cpu-rematch">再戦する</button>'
  : G.mode === 'ghost'
   ? '<button class="btn green" data-act="ghost-rematch">再戦する</button>'
   : G.mode === 'online'
    ? '<button class="btn green" data-act="online-rematch" id="rematchBtn">再戦する</button>'
    : '';
 var defaultReason = won ? (G.opp.name + 'は置ける場所がなくなった！') : '置ける場所がなくなって負けた…';
 var myRateRow = noReward
   ? '<div class="rv-row rv-extra no-reward-note">報酬なし・レート変動なし</div>'
   : (G._ratingDelta != null ? '<div class="rv-row rv-extra">レート <b>'+ (G._ratingDelta >= 0 ? '+' : '') + G._ratingDelta + '</b> → '+ fmt(P.rating) + '（'+ rankOf(P.rating) + '）</div>' : '');
 var ogmRes = (G.mode === 'online') ? normalizeOnlineGameMode(G.onlineGameMode) : null;
 var onlineBadgeRow = ogmRes ? ('<div class="rv-mode-row"><span class="rv-gm-badge">' + ico(ONLINE_MODE_ICON[ogmRes] || 'globe', 15) + esc(ONLINE_MODE_LABEL[ogmRes] || 'ソロ') + '</span>' +
  '<span class="rv-rule-badge ' + (onlineIsGachi() ? 'gachi' : 'normal') + '">' + (onlineIsGachi() ? 'ガチ（公平ルール）' : '通常ルール') + '</span></div>') : '';
 var ghostBadgeRow = (G.mode === 'ghost') ? ('<div class="rv-mode-row"><span class="rv-gm-badge ghost">' + ico('ghost', 15) + 'ゴースト対戦</span>' +
  '<span class="rv-rule-badge normal">非同期・相手に通知なし</span></div>') : '';
 var ghostNoteRow = (G.mode === 'ghost') ? ('<div class="rv-row ghost-note">' + ico('ghost', 14) + 'ゴースト対戦は1人で挑める非同期バトル。相手のホームや通知には何も送っていないよ。</div>') : '';
 var ghostTitle = (G.mode === 'ghost') ? ('VS ' + esc((G.ghost && G.ghost.name) || G.opp.name || 'ゴースト') + '（ゴースト） ' + (won ? '勝利！' : '敗北…')) : (won ? '勝利！' : '敗北…');
 var body = '<h2 class="rv-h">'+ ghostTitle + '</h2>'+
  onlineBadgeRow + ghostBadgeRow +
  '<div class="rv-row">'+ esc(reason || defaultReason) + '</div>'+
  '<div class="rv-row">自分の盤面 キケン'+ sideDangerPct(G.me) + '%　おじゃま 自分'+ fmt(G.sentJunk || 0) + '個送った</div>'+
  '<div class="result-score">'+ fmt(G.me.score) + '</div>'+
  '<div class="rv-row">'+ (G.mode === 'ghost' ? 'ゴースト ' : '相手 ') + fmt(G.opp.score) + '</div>'+
  ghostNoteRow +
  rewardAnimHTML(reward) + myRateRow +
  '<div id="rematchStatus" class="center muted" style="font-weight:800"></div>'+
  '<div class="actions">'+ rematchBtn +
  '<button class="btn ghost" data-act="nav" data-arg="home">ホームへ戻る</button></div>';
 var kind = won ? 'win' : 'lose';
 if (G.tourney) {
  showVerdict(kind, { detail: reason || defaultReason, onDone: function () { tourneyAfterMatch(!!won); } });
  return;
 }
 showVerdict(kind, {
  detail: reason || defaultReason,
  onDone: function () {
   openModal(body, { sticky: true });
   startResultAnims();
   /* v43: 連勝数が増えた勝利ならドパドパ炎演出（トーナメントは専用演出を優先） */
   if (won && !noReward && !G.tourney) {
    var wsN = Math.max(1, Number((P.stats && P.stats.winStreak) || 1));
    setTimeout(function () {
     if (typeof window.BB_FLAME_CELEBRATE === 'function') {
      window.BB_FLAME_CELEBRATE({ kind: 'win', count: wsN, key: 'win-' + todayStr() + '-' + wsN });
     }
    }, 260);
   }
  }
 });
}

function advanceLocalTurn() {
 G.placedThisTurn++;
 var side = activeSide();
 var remaining = side.tray.filter(Boolean);
 var canContinue = remaining.length >0 && remaining.some(function (p) { return piecePlaceable(side.board, p); });
 if (G.placedThisTurn < 3 && canContinue) {
  updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
  return;
 }
 side.tray = dealTray(side.board, side);
 var extra = G.clearedThisTurn;
 /* ローカル2P対戦はコンボでも追加ターンをあげない（必ず1ターンずつ交代） */
 if (G.mode === 'local') extra = false;
 G.placedThisTurn = 0;
 G.clearedThisTurn = false;
 if (extra) {
  addBattleLog(side.name + ' コンボ！1ターン追加！');
  toast(side.name + ' コンボ！1ターン追加（あと3個置ける）', 2000);
  bigPop('追加ターン！');
  turnCutin(activeSide().name + 'の追加ターン！', G.turn === 0 ? 'p1' : 'p2');
 } else {
  G.turn = 1 - G.turn;
  toast(activeSide().name + 'の番！', 1600);
  turnCutin(activeSide().name + 'のターン！', G.turn === 0 ? 'p1' : 'p2');
 }
 audioCall('newTray');
 vibrate(30);
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
 if (!anyPlaceable(activeSide().board, activeSide().tray)) {
  stuckLose(activeSide());
 }
}

function finishLocal(winnerIdx, reason) {
 if (!G || G.finished) return;
 G.over = true; G.finished = true;
 stopDrag();
 var winner = G.local.players[winnerIdx];
 var loser = G.local.players[1 - winnerIdx];
 /* 1台を2人で使う対戦なので、端末のアカウントには報酬を出さない */
 save();
 setBgmScene('home');
 audioCall('allClear');
 confetti(90);
 var localBody = '<h2 class="rv-h">'+ esc(winner.name) + 'の勝ち！</h2>'+
  '<div class="rv-row">'+ esc(reason || (loser.name + 'は置ける場所がなくなった！')) + '</div>'+
  G.local.players.map(function (p) {
   return '<div class="rv-row">' + esc(p.name) + '　スコア '+ fmt(p.score) + '　最大コンボ '+ (p.combo || 0) + '</div>';
  }).join('') +
  '<div class="rv-row no-reward-note">ローカル対戦（報酬なし）</div>'+
  '<div class="actions"><button class="btn green" data-act="local-rematch">同じ条件でもう一回</button>'+
  '<button class="btn ghost" data-act="nav" data-arg="home">ホームへ戻る</button></div>';
 showVerdict('win', { sub: winner.name + 'の勝ち！', detail: reason || '', onDone: function () {
  openModal(localBody, { sticky: true });
  startResultAnims();
 } });
}

/* ================= v43: オンライン切替（7モードを即マッチング） ================= */
/* ホームの「オンライン」切替がONのとき、対応7モードだけを表示し、押すと即そのモードでランダム対戦。 */
var onlineToggle = { on: false, gachi: false };
var ONLINE_MODES = ['solo', 'chaos', 'oneblock', 'time', 'giant', 'reversal', 'daily'];
var ONLINE_MODE_LABEL = { solo: 'ソロ', chaos: 'カオス', oneblock: 'ワンブロック', time: 'タイムアタック', giant: '巨大盤面', reversal: '逆転モード', daily: 'デイリー' };
var ONLINE_MODE_SUB = { solo: 'オンライン・いつもの', chaos: 'オンライン・30秒ごとに異変', oneblock: 'オンライン・1ブロックずつ', time: 'オンライン・30秒タイムアタック', giant: 'オンライン・16×16特大盤面', reversal: 'オンライン・満タンを反転で消す', daily: 'オンライン・今日の同じ盤面' };
var ONLINE_MODE_ICON = { solo: 'play', chaos: 'sparkle', oneblock: 'brick', time: 'clock', giant: 'board', reversal: 'swap', daily: 'calendar' };
var ONLINE_MODE_CLS = { solo: 'solo', chaos: 'chaos', oneblock: 'oneblock', time: 'time', giant: 'giant', reversal: 'reversal', daily: 'daily' };
function normalizeOnlineGameMode(v) {
 var g = String(v == null ? '' : v).trim().toLowerCase();
 if (g === 'timeattack') g = 'time';
 return ONLINE_MODES.indexOf(g) >= 0 ? g : 'solo';
}
/* いまの G が従うルール（オンライン中は gameMode、それ以外は G.mode そのまま） */
function playRuleMode() {
 if (!G) return '';
 return G.mode === 'online' ? normalizeOnlineGameMode(G.onlineGameMode) : G.mode;
}
function isReversalRule() { return !!(G && (G.mode === 'reversal' || playRuleMode() === 'reversal')); }
function onlineIsGachi() { return !!(G && G.mode === 'online' && (G.onlineMode === 'gachi' || (typeof ON !== 'undefined' && ON && ON.mode === 'gachi'))); }

/* ================= オンライン対戦クライアント ================= */
var ON = null; /* オンライン対戦の進行状態（未接続時は null） */

function renderOnlineMenu() { return renderVersusMenu(); }

/* ---- オンラインの時計合わせ（サーバー時刻とのズレを補正する） ---- */
/* 参加側先行の一因だった推定の偏りを直す:
   旧方式 est = serverNow + RTT/2 - 受信時刻 は、RTT にサーバー処理時間が
   含まれるぶんズレを過大評価する。join 応答（重い処理）のサンプルを半分
   混ぜていた参加側はサーバー時計が進んでいると誤認し、カウントダウンが
   早く終わって先に始まっていた。
   新方式: serverRecvAt（サーバー受信時刻）があれば NTP 式で処理時間を
   除いて推定する。無ければ（旧GAS等）従来式に落とすが、どちらの場合も
   「往復の短いサンプル」だけを採用し、重い応答のサンプルで推定を
   引っ張らない（最小RTT近傍のサンプルのみ平均に混ぜる）。 */
var serverClockOffset = 0;
var serverClockRtt = 0;
var serverClockHas = false;
var serverClockBestRtt = Infinity;
var serverClockBestAt = 0;
function noteServerTime(serverNow, sentAt, serverRecvAt) {
 if (!serverNow || !sentAt) return;
 var receipt = Date.now();
 var rtt = Math.max(0, receipt - sentAt);
 var est;
 var netRtt = rtt;
 var recv = Number(serverRecvAt || 0);
 var nowS = Number(serverNow);
 if (recv > 0 && nowS >= recv) {
  /* NTP式: ((サーバー受信-送信)+(サーバー送信-受信))/2。処理時間は除かれる */
  est = ((recv - sentAt) + (nowS - receipt)) / 2;
  netRtt = Math.max(0, rtt - (nowS - recv));
 } else {
  est = nowS + rtt / 2 - receipt;
 }
 serverClockRtt = netRtt;
 var stale = !serverClockHas || (receipt - serverClockBestAt > 60000);
 if (stale || netRtt <= serverClockBestRtt * 1.25 + 40) {
  serverClockOffset = !serverClockHas ? Math.round(est)
   : Math.round(serverClockOffset * 0.5 + est * 0.5);
  if (stale || netRtt < serverClockBestRtt) serverClockBestRtt = netRtt;
  serverClockBestAt = receipt;
  serverClockHas = true;
 }
 /* 重い応答のサンプルは表示用RTTだけ更新し、ズレ推定には使わない */
 if (typeof ON !== 'undefined' && ON) { ON.serverOffset = serverClockOffset; ON.lastRtt = netRtt; }
 updateOnlineSyncBadge();
}
function onlineServerNow() { return Date.now() + serverClockOffset; }
function updateOnlineSyncBadge() {
 var el = document.getElementById('onlineStatus');
 if (!el) return;
 var off = Math.abs(serverClockOffset);
 el.textContent = (off > 500 ? '時計ズレ ' : '同期OK ') + (off / 1000).toFixed(2) + '秒・通信 ' + Math.round(serverClockRtt) + 'ms';
 el.className = 'panel-online ' + (off > 500 ? 'warn' : 'ok');
}
function onlineBaseBody(mode, gameMode) {
 var mods = skinMods(mode === 'gachi');
 return {
  playerId: playerId, name: P.name, mode: mode,
  gameMode: normalizeOnlineGameMode(gameMode || 'solo'),
  junkCut: mods.junkCut,
  card: myCardData()
 };
}
/* ---- オンラインpoll基盤 ----
   setInterval ではなく再帰 setTimeout: 前の応答が返ってから次を予約するので
   多重発行（最大6本同時飛行・古い応答の上書き）が起きない。
   失敗時は指数バックオフ（上限約10秒＋ジッタ）、成功でリセット。
   リクエストには since（最後に見た state.version）を付け、サーバーが
   {unchanged:true} を返したら現在の状態のまま次を予約する（旧サーバーは
   since を無視してフルstateを返すので後方互換）。 */
function roomVersionOf(state) {
 var v = state ? Number(state.version) : NaN;
 return isFinite(v) ? v : null;
}
function noteRoomState(state) {
 if (!ON || !state) return false;
 var v = roomVersionOf(state);
 if (v == null) return false;
 if (ON.lastVersion != null && v < ON.lastVersion) return true; /* 古い応答 */
 ON.lastVersion = v;
 return false;
}
function pollRequestBody() {
 var since = (ON && ON.lastVersion != null) ? ON.lastVersion : 0;
 return { playerId: playerId, roomId: ON.roomId, since: since, sinceVersion: since, sessionId: onlineSessionId };
}
function startPollLoop(cfg) {
 var stopped = false;
 var timer = null;
 var inFlight = false;
 var requestSeq = 0;
 var fails = 0;
 /* interval は数値か関数（開始待ち中だけ速くする等、状況で変えられる） */
 function intervalMs() {
  var v = (typeof cfg.interval === 'function') ? cfg.interval() : cfg.interval;
  return Math.max(100, Number(v) || 1000);
 }
 function schedule(delay) {
  if (stopped) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(tick, delay);
 }
 function stop() {
  stopped = true;
  requestSeq++; /* 飛行中の応答を無効化 */
  if (timer) { clearTimeout(timer); timer = null; }
 }
 function tick() {
  timer = null;
  if (stopped || inFlight) return;
  if (tabLockBlocked()) { stop(); return; }
  if (cfg.shouldContinue && !cfg.shouldContinue()) { stop(); return; }
  inFlight = true;
  var mySeq = ++requestSeq;
  api(cfg.path, cfg.body()).then(function (res) {
   if (stopped || mySeq !== requestSeq) return; /* 古い応答は捨てる */
   inFlight = false;
   fails = 0;
   if (cfg.onOk(res) === false) { stop(); return; }
   schedule(intervalMs());
  }, function (err) {
   if (stopped || mySeq !== requestSeq) return;
   inFlight = false;
   fails++;
   if (cfg.onErr && cfg.onErr(err, fails) === false) { stop(); return; }
   /* v37: 待機ルームのポーリングはバックオフさせず、常に短い間隔のまま（参加側より遅れて始まるズレ対策） */
   if (cfg.noBackoff) {
    schedule(intervalMs() + Math.floor(Math.random() * 120));
    return;
   }
   var backoff = Math.min(10000, intervalMs() * Math.pow(2, Math.min(fails, 4)));
   schedule(backoff + Math.floor(Math.random() * 250));
  });
 }
 schedule(intervalMs());
 return stop;
}
function onlineStart(kind, gameModeArg) {
 initAudio();
 var mode;
 if (kind === 'gachi' || kind === 'create-gachi') mode = 'gachi';
 else mode = onlineToggle.gachi ? 'gachi' : 'normal';
 var gmReq = normalizeOnlineGameMode(gameModeArg != null ? gameModeArg : 'solo');
 var body = onlineBaseBody(mode, gmReq);
 var path;
 if (kind === 'create' || kind === 'create-gachi') path = '/api/room/create';
 else if (kind === 'join') {
  var code = ($('#joinCode') ? $('#joinCode').value : '').trim().toUpperCase();
  if (code.length !== 6) { toast('6文字のコードを入力してね'); audioCall('error'); return; }
  body.code = code;
  path = '/api/room/join';
 } else path = '/api/room/random';
 toast('接続中…');
 api(path, body).then(function (res) {
  var st0 = res.state || null;
  ON = {
   roomId: res.roomId, role: res.role, seq: 0, mode: (st0 && st0.mode) || mode,
   gameMode: normalizeOnlineGameMode((st0 && st0.gameMode) || gmReq),
   code: (kind === 'create' || kind === 'create-gachi') ? res.code : null, /* ランダムマッチではコードを絶対に表示しない */
   showCode: kind === 'create' || kind === 'create-gachi',
   state: res.state, lastVersion: roomVersionOf(res.state),
   junkBaseline: 0, finishedRound: 0, rematchSent: false
  };
  saveOnlineSession();
  if (res.state && res.state.status === 'playing') {
   beginOnlineMatch(res.state);
  } else {
   show('onlineWait');
   startWaitPoll();
  }
 }).catch(function (err) {
  audioCall('error');
  toast('接続できなかったよ（'+ esc(err.message || 'エラー') + '）');
 });
}
function renderOnlineWait() {
 if (!ON) return renderVersusMenu();
 var wgm = normalizeOnlineGameMode((ON && ON.gameMode) || (ON && ON.state && ON.state.gameMode) || 'solo');
 var wgachi = (ON && (ON.mode === 'gachi' || (ON.state && ON.state.mode === 'gachi')));
 var html = topbar(ico('globe', 26) + 'オンライン対戦');
 html += '<div class="card center"><div class="ol-wait-mode"><span class="ol-wait-gm">' + ico(ONLINE_MODE_ICON[wgm] || 'globe', 18) + esc(ONLINE_MODE_LABEL[wgm] || 'ソロ') + '</span><span class="ol-wait-rule ' + (wgachi ? 'gachi' : 'normal') + '">' + (wgachi ? 'ガチ（公平ルール）' : '通常ルール') + '</span></div>' +
  '<h2 style="font-size:22px;font-weight:800">対戦相手を待ってるよ…</h2><div class="spinner"></div>';
 if (ON.showCode && ON.code) {
  html += '<p style="font-weight:800">このコードを友達に教えてね</p><div class="room-code">'+ esc(ON.code) + '</div>'+
   '<div class="row wrap" style="justify-content:center;gap:8px">'+
   '<button class="btn small blue" data-act="copy-code">コードをコピー</button>'+
   '<button class="btn small teal" data-act="copy-invite">招待リンクをコピー</button>'+
   '<button class="btn small purple" data-act="share-invite">招待リンクを送る</button></div>';
 } else {
  html += '<p style="font-weight:800;line-height:1.7">マッチング中…そのまま待ってね</p>';
 }
 html += '<div class="actions" style="display:flex;justify-content:center;margin-top:20px">'+
  '<button class="btn ghost" data-act="online-cancel">キャンセル</button></div></div>';
 return html;
}
function startWaitPoll() {
 var stop = startPollLoop({
  path: '/api/room/poll',
  interval: 450,
  noBackoff: true,
  body: pollRequestBody,
  shouldContinue: function () { return !!ON && screen === 'onlineWait'; },
  onOk: function (res) {
   if (!ON) return false;
   if (res && res.unchanged) return true; /* 変化なし: 現在の状態のまま待つ */
   if (!res || !res.state) return true;
   if (noteRoomState(res.state)) return true; /* 古い応答は捨てる */
   ON.state = res.state;
   if (res.state.status === 'playing') {
    beginOnlineMatch(res.state);
    return false;
   }
   return true;
  },
  onErr: function (err) {
   /* 部屋が消えている（30分TTL・ホスト退出）→ 永久に待ち続けない */
   if (err && (err.status === 404 || err.status === 410)) {
    ON = null;
    audioCall('error');
    toast('部屋が見つからなかったよ。相手が退出したかもしれない…');
    show('versus', { anchor: 'versus-cpu' });
    return false;
   }
   return true;
  }
 });
 onCleanup(stop);
}
function myServerPlayer(state) { return (state && state.players && ON) ? state.players[ON.role] : null; }
function oppServerPlayer(state) { return (state && state.players && ON) ? state.players[ON.role === 'host'? 'guest': 'host'] : null; }
function beginOnlineMatch(state, resume) {
 if (state && state.mode) ON.mode = state.mode;
 if (state && state.gameMode) ON.gameMode = normalizeOnlineGameMode(state.gameMode);
 var gmMatch = normalizeOnlineGameMode((state && state.gameMode) || ON.gameMode || 'solo');
 ON.gameMode = gmMatch;
 ON.koSent = false; ON.winSent = false;
 noteRoomState(state);
 var me = myServerPlayer(state);
 /* 復帰時: サーバーが覚えている自分の lastSeq から採番を続ける
    （0に戻すと追いつくまで自分のアクションが全部noopになる） */
 if (me && Number(me.lastSeq) > (ON.seq || 0)) ON.seq = Number(me.lastSeq);
 var opp = oppServerPlayer(state);
 ON.junkBaseline = me ? (me.pendingJunk || 0) : 0;
 ON.finishedRound = 0;
 ON.rematchSent = false;
 ON.koSent = false;
 ON.matchRound = Number(state && state.round) || 1;
 /* 同時スタート: サーバーはマッチ成立時に仮の startAt だけ置き、両者が
    対戦画面に入って startAck を送ったら開始時刻を確定する
    （startConfirmed=true）。参加側が join 応答で即知って先行し、ホストが
    ポーリング待ちで遅れる非対称をなくすため、確定前は両者とも凍結して待つ。
    startConfirmed が無い旧サーバー（GAS旧版等）では従来どおり startAt を
    確定時刻として数える（後方互換）。 */
 var startAt = Number(state && state.startAt || 0);
 var startConfirmed = !state || state.startConfirmed !== false;
 var wait = startAt - onlineServerNow();
 /* 開始時刻が未来なら復帰時でも凍結する（開始済みなら startAt は過去） */
 var useCountdown = startAt > 0 && wait > 120;
 startGame('online', {
  onlineMode: ON.mode,
  onlineGameMode: gmMatch,
  onlineSeed: String((state && state.roomId) || ON.roomId || '') + ':' + (Number(state && state.round) || 1),
  oppName: opp ? opp.name : '対戦相手',
  oppCard: opp && opp.card ? opp.card : null,
  noIntro: !!resume || useCountdown
 });
 if (useCountdown) {
  G.onlineFrozen = true;
  G.onlineStartAt = startAt;
  G.onlineStartConfirmed = startConfirmed;
  onlineShowCountdown(opp ? opp.name : '対戦相手');
 }
 /* 対戦画面に入った合図。両者そろうとサーバーが開始時刻を確定する */
 if (state && state.startConfirmed === false) onlineSendStartAck(ON.matchRound);
 if (resume && me) {
  /* リロード復帰: v45は盤面をサーバーに送らないため、端末に退避した自分の盤面から戻す */
  try {
   var bLoc = loadOnlineBoardLocal();
   if (bLoc && bLoc.roomId === ON.roomId && Number(bLoc.round || 1) === Number(ON.matchRound || 1) && Array.isArray(bLoc.board)) {
    G.me.board = flatBoard(bLoc.board);
    G.me.score = Number(bLoc.score) || 0;
    G.me.combo = Number(bLoc.combo) || 0;
   } else if (Array.isArray(me.board)) {
    G.me.board = flatBoard(me.board);
    G.me.score = Number(me.score) || 0;
    G.me.combo = Number(me.combo) || 0;
   }
   G.me.tray = dealTray(G.me.board, G.me);
   G._scoreAnim = null;
  } catch (eR) { /* noop */ }
 }
 saveOnlineSession();
 updateSideUI(); updateHudUI();
 if (!useCountdown) {
  toast('対戦スタート！相手は '+ esc(G.opp.name) + 'さん');
  bigPop('FIGHT!');
 }
 onlineSendUpdate();
}
/* 対戦画面に入った合図を送る（ラウンドごとに1回。届いていなければ
   applyOnlineState 側で間隔をあけて再送する）。応答の state で確定した
   開始時刻を受け取る。旧サーバーが startAck を知らなくても、失敗は
   無視して従来の startAt カウントダウンで始まる。 */
function onlineSendStartAck(round) {
 if (!ON) return;
 if (ON.startAckRound === round && Date.now() - (ON.startAckSentAt || 0) < 1500) return;
 ON.startAckRound = round;
 ON.startAckSentAt = Date.now();
 onlineAction('startAck', { round: round });
}
/* 同時スタート用のカウントダウン。サーバー時刻の startAt に全員そろって開始する。
   確定前（相手の入場待ち）は秒数を出さず待機表示にし、確定した startAt が
   ポーリング／ack応答で届いたらその時刻へ数え直す（G.onlineStartAt を毎回読む）。
   仮時刻を過ぎても確定しなければ仮時刻で開始し、通信が完全に途絶えても
   最大18秒で必ず始める（フェイルセーフ）。 */
function onlineShowCountdown(oppName) {
 var old = document.getElementById('onlineSync');
 if (old && old.parentNode) old.parentNode.removeChild(old);
 var el = document.createElement('div');
 el.className = 'online-sync';
 el.id = 'onlineSync';
 el.innerHTML = '<div class="os-bg" aria-hidden="true"></div>' +
  '<div class="os-card">' +
  '<div class="os-vs"><span class="os-me">' + esc(P.name || 'あなた') + '</span><span class="os-vs-mark">VS</span><span class="os-foe">' + esc(oppName) + '</span></div>' +
  '<div class="os-title" id="osTitle">まもなく対戦開始</div>' +
  '<div class="os-count" id="osCount">…</div>' +
  '<div class="os-bar"><i id="osBar"></i></div>' +
  '<div class="os-meta" id="osMeta">時計を合わせています…</div>' +
  '</div>';
 document.body.appendChild(el);
 audioCall('vsStart');
 var gameRef = G;
 var deadline = Date.now() + 18000; /* 仮時刻10秒＋通信遅延でも必ず始める上限 */
 var done = false;
 var timer = null;
 function finish() {
  if (done) return;
  done = true;
  clearInterval(timer);
  if (el.parentNode) el.parentNode.removeChild(el);
  if (!G || G !== gameRef || G.mode !== 'online' || G.over) return;
  G.onlineFrozen = false;
  bigPop('FIGHT!');
  audioCall('vsClash');
  confetti(50);
  vibrate([40, 40, 90]);
  toast('対戦スタート！相手は ' + esc(G.opp.name) + 'さん');
  updateSideUI();
  onlineSendUpdate(); /* 開始直後の盤面を相手へ（開始前の update は送らない） */
 }
 timer = setInterval(function () {
  if (!G || G !== gameRef || G.mode !== 'online' || G.over) { if (el.parentNode) el.parentNode.removeChild(el); clearInterval(timer); return; }
  var startAt = Number(G.onlineStartAt || 0);
  var confirmed = G.onlineStartConfirmed !== false;
  var remain = startAt - onlineServerNow();
  var cnt = document.getElementById('osCount');
  var bar = document.getElementById('osBar');
  var meta = document.getElementById('osMeta');
  var title = document.getElementById('osTitle');
  if (!confirmed && remain > 0) {
   /* 相手が対戦画面に入るのを待っている（この間どちらも動けない） */
   if (title) title.textContent = '相手の準備を待ってるよ';
   if (cnt) cnt.textContent = '…';
   if (bar) bar.style.width = '12%';
  } else {
   if (title) title.textContent = 'まもなく対戦開始';
   if (cnt) cnt.textContent = remain > 0 ? String(Math.max(1, Math.ceil(remain / 1000))) : 'GO';
   if (bar) bar.style.width = clamp(100 - remain / 36, 0, 100) + '%';
  }
  if (meta) {
   var off = Math.abs(serverClockOffset);
   meta.textContent = (off > 500 ? '時計ズレ ' : '同期OK ') + (off / 1000).toFixed(2) + '秒・通信 ' + Math.round(serverClockRtt) + 'ms';
  }
  /* ack がサーバーに届いた確認が取れるまでは再送する（ポーリングが
     unchanged で返り続けると applyOnlineState が呼ばれないため） */
  if (!confirmed && ON && ON.startAckConfirmedRound !== (ON.matchRound || 1)) {
   onlineSendStartAck(ON.matchRound || 1);
  }
  if (remain <= 0 || Date.now() > deadline) finish();
 }, 50);
 onCleanup(function () { clearInterval(timer); if (el.parentNode) el.parentNode.removeChild(el); });
}
function onlineAction(type, payload, attempt) {
 if (!ON) return Promise.resolve(null);
 attempt = attempt || 0;
 var seq = ++ON.seq;
 var body = { playerId: playerId, roomId: ON.roomId, seq: seq, type: type, payload: payload || {}, sessionId: onlineSessionId };
 function send() {
  return api('/api/room/action', body).then(function (res) {
   if (res.state) applyOnlineState(res.state);
   return res;
  }).catch(function (err) {
   if (attempt < 2) {
    attempt++;
    return new Promise(function (resolve) { setTimeout(resolve, 600); }).then(send);
   }
   var st = $('#onlineStatus');
   if (st) st.textContent = '通信が不安定だよ…';
   return null;
  });
 }
 return send();
}
/* v45: オンライン通信の軽量化。盤面データ（64/256マス）は定期送信しない。
   送るのは最小限のスコア・コンボだけ（勝敗・おじゃま・シード等は既存のまま）。
   リロード復帰用の自分の盤面は端末の localStorage に退避しておく。 */
function saveOnlineBoardLocal() {
 if (!ON || !G || G.mode !== 'online') return;
 try {
  localStorage.setItem('bbe_online_board', JSON.stringify({
   roomId: ON.roomId, round: ON.matchRound || 1, board: G.me.board.slice(), score: G.me.score, combo: G.me.combo
  }));
 } catch (e) { /* noop */ }
}
function loadOnlineBoardLocal() {
 try { return JSON.parse(localStorage.getItem('bbe_online_board') || 'null'); } catch (e) { return null; }
}
function onlineSendUpdate() {
 if (!ON || !G || G.mode !== 'online'|| G.over) return;
 if (G.onlineFrozen) return; /* 開始前は送らない（サーバー側でも捨てられる） */
 onlineAction('update', { score: G.me.score, combo: G.me.combo });
 saveOnlineBoardLocal();
}
function onlineAttack(junk) {
 if (!ON) return;
 onlineAction('attack', { junk: Math.max(0, Number(junk) || 0) });
}
function onlineSendKo(reason) {
 if (!ON || !G || G.mode !== 'online' || G.finished || ON.koSent) return;
 ON.koSent = true;
 G.sentKo = true;
 addBattleLog(reason === 'time' ? '時間切れ…' : '置ける場所がなくなった…');
 audioCall('dryFire');
 onlineAction('ko', reason ? { reason: String(reason).slice(0, 16) } : {}).then(function () { /* 結果はポーリングで届く */ }).catch(function () { /* noop */ });
}
/* v43: 逆転モードの全消しなど、自分の勝ちが確定したときの申告 */
function onlineSendWin() {
 if (!ON || !G || G.mode !== 'online' || G.finished || ON.winSent) return;
 ON.winSent = true;
 addBattleLog('全消し！');
 audioCall('allClear');
 onlineAction('win', {}).then(function () { /* 結果は応答/ポーリングで届く */ }).catch(function () { /* noop */ });
}
function startOnlineIdleWatch() {
 /* v21: 30秒無操作の自動降参は廃止。回線切れ・リロード・放置で勝手に負けない。
    （相手が明示的に降参・退出したときだけ試合が終わる） */
}

function onlineSessionKey() { return 'bbe_online_session'; }
function saveOnlineSession() {
 if (!ON || !playerId) return;
 try {
  localStorage.setItem(onlineSessionKey(), JSON.stringify({
   roomId: ON.roomId, role: ON.role, mode: ON.mode, gameMode: ON.gameMode || 'solo', playerId: playerId, at: Date.now()
  }));
 } catch (e) { /* noop */ }
}
function clearOnlineSession() {
 try { localStorage.removeItem(onlineSessionKey()); } catch (e) { /* noop */ }
 try { localStorage.removeItem('bbe_online_board'); } catch (e2) { /* noop */ }
}
function notifyOnlinePageHide() {
 /* v21: タブを閉じる・再読み込みの瞬間でも降参しない。
    進行中の部屋を覚えておき、戻ってきたらそのまま復帰する。 */
 saveOnlineSession();
}
/* 起動時に、進行中のオンライン対戦があれば自動で戻る（要件3）。
   相手がまだ残っている（降参・退出していない）限り、何度でも復帰できる。 */
function resumeOnlineFromStorage() {
 if (ON) return;
 var raw = null;
 try { raw = localStorage.getItem(onlineSessionKey()); } catch (e) { raw = null; }
 if (!raw) return;
 var info = null;
 try { info = JSON.parse(raw); } catch (e2) { info = null; }
 if (!info || !info.roomId || String(info.playerId) !== String(playerId)) { clearOnlineSession(); return; }
 /* 相手が残っている限り復帰できる（サーバー側が部屋の有無を判定する） */
 if (Date.now() - (Number(info.at) || 0) > 12 * 3600 * 1000) { clearOnlineSession(); return; }
 toast('対戦中だった部屋に戻っているよ…');
 api('/api/room/poll', { playerId: playerId, roomId: info.roomId }).then(function (res) {
  var st = res && res.state;
  if (!st) { clearOnlineSession(); return; }
  if (st.status === 'playing') {
   ON = {
    roomId: info.roomId, role: info.role, seq: 0, mode: st.mode || info.mode,
    gameMode: normalizeOnlineGameMode(st.gameMode || info.gameMode || 'solo'),
    code: null, showCode: false, state: st, lastVersion: roomVersionOf(st),
    junkBaseline: 0, finishedRound: 0,
    rematchSent: false, resumed: true
   };
   show('play');
   beginOnlineMatch(st, true);
   toast('対戦に復帰したよ！', 2400);
  } else if (st.status === 'finished') {
   clearOnlineSession();
  } else {
   clearOnlineSession();
  }
 }).catch(function (err) {
  if (err && (err.status === 404 || err.status === 410)) clearOnlineSession();
 });
}

function startOnlinePoll() {
 startOnlineIdleWatch();
 var lastSessionSaveAt = Date.now();
 var stop = startPollLoop({
  path: '/api/room/poll',
  /* 同時スタートの凍結中は速く回す: 確定した開始時刻を早く受け取り、
     軽いポーリング応答で時計合わせのサンプルも増やす */
  interval: function () { return (G && G.onlineFrozen) ? 300 : 1200; },
  body: pollRequestBody,
  shouldContinue: function () { return !!ON && !!G && G.mode === 'online'; },
  onOk: function (res) {
   var st = $('#onlineStatus');
   if (st) st.textContent = '接続中';
   /* セッション保存はpoll毎ではなく5分に1回だけ（復帰期限の更新用） */
   if (Date.now() - lastSessionSaveAt > 5 * 60 * 1000) {
    lastSessionSaveAt = Date.now();
    saveOnlineSession();
   }
   if (res && res.unchanged) return true; /* 変化なし: 現在の状態を保つ */
   if (res && res.state) applyOnlineState(res.state);
   return true;
  },
  onErr: function (err) {
   var st = $('#onlineStatus');
   if (st) st.textContent = '再接続中…（相手が残っていれば待つよ）';
   /* v21: 通信エラーでは降参・終了しない。相手が残っている限り待ち続ける。
      失敗が続くほど startPollLoop 側で間隔が伸びる（上限約10秒）。 */
   if (err && err.status === 403) {
    clearOnlineSession();
    if (ON) { ON = null; show('versus', { anchor: 'versus-cpu' }); toast('この対戦の参加者として見つからなかったよ', 3200); }
    return false;
   }
   if (err && (err.status === 404 || err.status === 410)) {
    /* 部屋が消えた＝両者が長くいなかったか、サーバー側で畳まれた */
    clearOnlineSession();
    if (ON && ON.state && ON.state.closedBy) onlineOpponentLeft('相手が退出したため、対戦を終了しました');
    else if (G && G.finished) { if (ON) ON = null; show('versus', { anchor: 'versus-cpu' }); }
    else { if (ON) ON = null; show('versus', { anchor: 'versus-cpu' }); toast('部屋が見つからなくなったよ（長く戻らなかったかも）', 4000); }
    return false;
   }
   return true;
  }
 });
 onCleanup(stop);
}
/* オンラインの終了内容（勝敗・報酬の有無・レート変動・結果文）を1か所で決める。
   相手が降参（手動・タブを閉じた切断・30秒放置）して終わった試合は
   勝った側でもコイン・エメラルド・経験値・レートを一切増やさない。 */
function onlineResultInfo(state, role, mode) {
 var me = state && state.players ? state.players[role] : null;
 var opp = state && state.players ? state.players[role === 'host' ? 'guest' : 'host'] : null;
 var won = !!state && state.winner === role;
 var oppForfeit = !!(opp && state.surrenderedBy && state.surrenderedBy === opp.id);
 var myForfeit = !!(me && state.surrenderedBy && state.surrenderedBy === me.id);
 var noReward = won && oppForfeit;
 var gachi = mode === 'gachi';
 var delta = noReward ? 0 : (won ? (gachi ? 32 : 24) : (gachi ? -26 : -18));
 var endReason = (state && state.endReason) || (oppForfeit || myForfeit ? 'surrender' : (won ? 'stuck' : 'stuck'));
 var text;
 if (myForfeit) {
  text = endReason === 'disconnect' ? '通信が切れて降参になったよ'
   : endReason === 'idle' ? '30秒間操作がなかったため降参したよ'
   : '降参したよ';
 } else if (oppForfeit) {
  text = endReason === 'disconnect' ? '相手が切断したため終了（報酬・レート変動なし）'
   : endReason === 'idle' ? '相手が30秒操作しなかったため終了（報酬・レート変動なし）'
   : '相手の降参により終了（報酬・レート変動なし）';
 } else if (endReason === 'time') {
  text = won ? (opp ? opp.name : '相手') + 'が時間切れになった！' : '時間切れで負けた…';
 } else if (endReason === 'allclear') {
  text = won ? '全消しで勝利！' : (opp ? opp.name : '相手') + 'が全消しで勝利した！';
 } else {
  text = won ? (opp ? opp.name : '相手') + 'が置ける場所を失った！' : '置ける場所がなくなって負けた…';
 }
 return { won: won, oppForfeit: oppForfeit, myForfeit: myForfeit,
  noReward: noReward, delta: delta, endReason: endReason, text: text };
}
function applyOnlineState(state) {
 if (!ON || !state) return;
 if (noteRoomState(state)) return; /* 古い応答で新しい状態を上書きしない */
 ON.state = state;
 if (state.gameMode) ON.gameMode = normalizeOnlineGameMode(state.gameMode);
 /* 相手が退出した（leave）・通信が切れた（disconnect）: 待機をやめてメニューへ戻る */
 if (state.closedBy && state.closedBy !== ON.role) {
  onlineOpponentLeft(state.closedReason === 'disconnect'
   ? '相手の通信が切れたため、対戦を終了しました'
   : '相手が退出したため、対戦を終了しました');
  return;
 }
 if (!G || G.mode !== 'online') return;
 var me = myServerPlayer(state);
 var opp = oppServerPlayer(state);
 if (me && Number(me.lastSeq) > (ON.seq || 0)) ON.seq = Number(me.lastSeq);
 /* 再戦で新しいラウンドが始まった */
 if (state.status === 'playing'&& G.finished && state.round >(ON.finishedRound || 0)) {
  closeModal(true);
  beginOnlineMatch(state);
  return;
 }
 /* 同時スタート: 凍結中に確定した開始時刻が届いたらカウントダウンへ反映する。
    自分の ack がサーバーに届いていなければ間隔をあけて再送する。 */
 if (state.status === 'playing' && G.onlineFrozen &&
     (Number(state.round) || 1) === (ON.matchRound || 1)) {
  if (Number(state.startAt) > 0) G.onlineStartAt = Number(state.startAt);
  if (state.startConfirmed !== undefined) G.onlineStartConfirmed = state.startConfirmed !== false;
  if (me && Number(me.startAckAt) > 0) ON.startAckConfirmedRound = ON.matchRound || 1;
  if (state.startConfirmed === false && me && !(Number(me.startAckAt) > 0)) {
   onlineSendStartAck(ON.matchRound || 1);
  }
 }
 if (opp) {
  G.opp.name = opp.name || G.opp.name;
  if (opp.card) G.oppCard = opp.card;
  if (Array.isArray(opp.board)) G.opp.board = flatBoard(opp.board); /* v45: 盤面は届かない（届いた場合のみ） */
  G.opp.score = opp.score || 0;
  G.opp.combo = opp.combo || 0;
  G.opp.pendingJunk = opp.pendingJunk || 0;
 }
 if (me) {
  G.me.pendingJunk = Number(me.pendingJunk || 0);
  /* おじゃま落下: サーバー pendingJunk の増分だけ盤面に反映して consumeJunk */
  var pending = me.pendingJunk || 0;
  if (pending >ON.junkBaseline && !G.over) {
   var count = pending - ON.junkBaseline;
   ON.junkBaseline = pending;
   if (G.junkShield) {
    G.junkShield = false;
    toast('黄金のシールドでおじゃまを防いだ！', 1800);
   } else {
    var placedJ = materializeJunk(G.me, count);
    addBattleLog(G.opp.name + 'の攻撃・おじゃま' + placedJ + '個');
    toast('おじゃまブロック ' + placedJ + '個 落ちてきた！', 1700);
   }
   vibrate([40, 40, 70]);
   updateBoardUI(); updateTrayUI();
   onlineAction('consumeJunk', { count: count });
   onlineSendUpdate();
   if (!anyPlaceable(G.me.board, G.me.tray)) onlineSendKo();
  } else if (pending < ON.junkBaseline) {
   ON.junkBaseline = pending;
  }
 }
 updateSideUI();
 updateVersusBgm();
 if (state.status === 'finished'&& !G.finished) {
  ON.finishedRound = state.round;
  var info = onlineResultInfo(state, ON.role, ON.mode);
  if (!info.noReward) P.rating = Math.max(0, P.rating + info.delta);
  G._ratingDelta = info.delta;
  track(info.won ? 'onlineWins': 'onlineLosses', 1);
  finishVersus(info.won, info.text, { noReward: info.noReward });
  save();
 }
}
function onlineSurrender(silent, reasonText) {
 if (!ON) { show('home'); return; }
 onlineAction('surrender', {}).then(function () {
  if (G && !G.finished) {
   ON.finishedRound = ON.state ? ON.state.round : 1;
   var delta = ON.mode === 'gachi'? -26 : -18;
   P.rating = Math.max(0, P.rating + delta);
   G._ratingDelta = delta;
   track('onlineLosses', 1);
   finishVersus(false, reasonText || '降参したよ');
   save();
  }
 });
}
/* 相手が退出した／通信が切れたとき、待ち続けずに自分側も閉じてメニューへ戻る。
   リザルト画面・再戦待ちのどちらからでも同じ動きにする。 */
function onlineOpponentLeft(message) {
 if (!ON || ON.leftHandled) return;
 ON.leftHandled = true;
 clearOnlineSession();
 var roomId = ON.roomId;
 var seq = (ON.seq || 0) + 1;
 try {
  api('/api/room/action', { playerId: playerId, roomId: roomId, seq: seq, type: 'leave', payload: {} })
   .catch(function () { /* 相手がいなくても気にしない */ });
 } catch (e) { /* noop */ }
 ON = null;
 try { closeModal(true); } catch (e2) { /* noop */ }
 if (G && G.mode === 'online') { G.over = true; G.finished = true; G._intro = false; }
 audioCall('rematchEnd');
 toast(message || '相手が退出したため、対戦を終了しました', 4200);
 show('versus', { anchor: 'versus-cpu' });
 openModal('<h2 class="rv-h">対戦を終了しました</h2>' +
  '<div class="rv-row">' + esc(message || '相手が退出したため、対戦を終了しました') + '</div>' +
  '<div class="rv-row muted">相手がいないので、待機をやめて対戦メニューに戻ったよ。</div>' +
  '<div class="actions"><button class="btn green" data-act="nav" data-arg="home">ホームへ</button>' +
  '<button class="btn ghost" data-act="modal-close">対戦メニューへ</button></div>');
}
function onlineLeave() {
 clearOnlineSession();
 if (ON) {
  var roomId = ON.roomId;
  ON.seq++;
  api('/api/room/action', { playerId: playerId, roomId: roomId, seq: ON.seq, type: 'leave', payload: {} }).catch(function () { /* noop */ });
  ON = null;
 }
 show('home');
}

function leaveOnlineAfterFinish() {
 /* v46: 再戦招待の受信箱は廃止。結果画面からホームへ戻るときは部屋を出る。 */
 if (G) G.paused = false;
 onlineLeave();
 toast('ホームに戻ったよ', 2600);
}

/* ================= v43: 連続ログイン・連勝の3段階ドパドパ炎演出 =================
   ・n%10===0（10,20,30...）: gold（赤+オレンジ+黄色の3層炎）
   ・n%5===0（5,15,25...）: crimson（赤+オレンジの2層炎）
   ・それ以外: orange（オレンジ炎）
   白フラッシュは使わない。reduce motion では静かに表示。 */
function streakFlameTier(n) {
 n = Math.max(0, Math.floor(Number(n) || 0));
 if (n >= 10 && n % 10 === 0) return 'gold';
 if (n >= 5 && n % 5 === 0) return 'crimson';
 return 'orange';
}
function streakFlameSVG(tier) {
 var svg = '';
 if (tier === 'gold') {
  svg += '<path class="fl-l1" d="M100 12c16 34 50 54 56 98 7 46-22 92-56 92s-63-46-56-92c6-44 40-64 56-98z" fill="url(#flRed)"/>';
  svg += '<path class="fl-l2" d="M100 60c10 24 34 40 38 70 4 31-15 62-38 62s-42-31-38-62c4-30 28-46 38-70z" fill="url(#flOrange)"/>';
  svg += '<path class="fl-l3" d="M100 116c5 14 20 24 22 42 2 18-9 36-22 36s-24-18-22-36c2-18 17-28 22-42z" fill="url(#flYellow)"/>';
 } else if (tier === 'crimson') {
  svg += '<path class="fl-l1" d="M100 12c16 34 50 54 56 98 7 46-22 92-56 92s-63-46-56-92c6-44 40-64 56-98z" fill="url(#flRed)"/>';
  svg += '<path class="fl-l2" d="M100 70c9 24 33 40 37 68 4 29-15 58-37 58s-41-29-37-58c4-28 28-44 37-68z" fill="url(#flOrange)"/>';
 } else {
  svg += '<path class="fl-l1" d="M100 12c16 34 50 54 56 98 7 46-22 92-56 92s-63-46-56-92c6-44 40-64 56-98z" fill="url(#flOrange)"/>';
  svg += '<path class="fl-l3" d="M100 124c4 12 17 20 18 36 2 15-8 30-18 30s-20-15-18-30c1-16 14-24 18-36z" fill="url(#flYellow)" opacity=".92"/>';
 }
 return '<svg class="ffx-flame-svg" viewBox="0 0 200 260" aria-hidden="true">' +
  '<defs>' +
   '<radialGradient id="flGlow" cx="50%" cy="62%" r="55%"><stop offset="0" stop-color="#fff3a0" stop-opacity=".95"/><stop offset=".55" stop-color="#ffb02e" stop-opacity=".55"/><stop offset="1" stop-color="#ff6a00" stop-opacity="0"/></radialGradient>' +
   '<linearGradient id="flRed" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff5a2a"/><stop offset=".55" stop-color="#ff2d1f"/><stop offset="1" stop-color="#a80f16"/></linearGradient>' +
   '<linearGradient id="flOrange" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd24a"/><stop offset=".5" stop-color="#ff8a1f"/><stop offset="1" stop-color="#e2530a"/></linearGradient>' +
   '<linearGradient id="flYellow" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffbd0"/><stop offset=".6" stop-color="#ffe14a"/><stop offset="1" stop-color="#ffb300"/></linearGradient>' +
  '</defs>' +
  '<ellipse class="fl-glow" cx="100" cy="156" rx="94" ry="96" fill="url(#flGlow)"/>' +
  svg +
 '</svg>';
}
var flameFxShowing = false;
var flameFxLastKey = '';
function flameFxClose() {
 var el = document.getElementById('flameFxOverlay');
 if (el && el.parentNode) el.parentNode.removeChild(el);
 flameFxShowing = false;
}
window.BB_FLAME_CELEBRATE = function (opts) {
 opts = opts || {};
 try {
  if (flameFxShowing || document.getElementById('flameFxOverlay')) return false;
  var kind = opts.kind === 'win' ? 'win' : 'login';
  var n = Math.max(1, Math.floor(Number(opts.count) || 1));
  var key = kind + ':' + n + ':' + String(opts.key || todayStr());
  if (flameFxLastKey === key) return false;
  flameFxLastKey = key;
  flameFxShowing = true;
  var tier = streakFlameTier(n);
  var reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var unit = kind === 'win' ? '連勝！' : (n === 1 ? '日目！' : '日連続！');
  var title = kind === 'win' ? (n === 1 ? '連勝スタート！' : n + '連勝中！') : (n === 1 ? 'ログイン1日目、スタート！' : '連続ログイン ' + n + '日！');
  var kicker = kind === 'win' ? 'WIN STREAK' : 'LOGIN STREAK';
  var milestone = '';
  if (n >= 5 && n % 5 === 0) milestone = n + (kind === 'win' ? '連勝達成！' : '日達成！');
  var dots = '';
  var di;
  if (kind === 'login') {
   var dow = ['日', '月', '火', '水', '木', '金', '土'];
   var nowD = new Date();
   var todayIdx = (n - 1) % 7;
   for (di = 0; di < 7; di++) {
    dots += '<span class="ffx-dot' + (di <= todayIdx ? ' on' : '') + '" style="--i:' + di + '"><i></i>' + (di + 1) + '</span>';
   }
  } else {
   var pips = Math.min(10, Math.max(5, n));
   for (di = 0; di < pips; di++) {
    dots += '<span class="ffx-dot' + (di < Math.min(n, pips) ? ' on' : '') + '" style="--i:' + di + '"><i></i>' + (di + 1) + '</span>';
   }
  }
  var sparks = '';
  var spN = reduced ? 8 : (tier === 'gold' ? 36 : tier === 'crimson' ? 26 : 18);
  var rng = mulberry(hashStr('flamefx|' + key));
  for (var si = 0; si < spN; si++) {
   var sx = Math.round(4 + rng() * 92);
   var sd = (rng() * 1.4).toFixed(2);
   var sdur = (1.1 + rng() * 1.1).toFixed(2);
   var ssz = Math.round(4 + rng() * 8);
   sparks += '<span class="ffx-spark t' + (si % 3) + '" style="--x:' + sx + '%;--d:' + sd + 's;--t:' + sdur + 's;--s:' + ssz + 'px"></span>';
  }
  var root = document.createElement('div');
  root.id = 'flameFxOverlay';
  root.className = 'flame-fx tier-' + tier + ' kind-' + kind + (reduced ? ' reduced' : '');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', kind === 'win' ? '連勝演出' : '連続ログイン演出');
  root.innerHTML =
   '<div class="ffx-bg" aria-hidden="true"></div>' +
   '<div class="ffx-rays" aria-hidden="true"></div>' +
   '<div class="ffx-ring" aria-hidden="true"></div>' +
   '<div class="ffx-ring r2" aria-hidden="true"></div>' +
   '<div class="ffx-sparks" aria-hidden="true">' + sparks + '</div>' +
   '<div class="ffx-card">' +
    '<div class="ffx-kicker">' + ico('flame', 20) + '<span>' + kicker + '</span><i class="ffx-tier-tag">' + tier.toUpperCase() + '</i></div>' +
    '<div class="ffx-flame" aria-hidden="true">' + streakFlameSVG(tier) + '</div>' +
    '<div class="ffx-num-row"><b class="ffx-num" id="ffxNum">' + (reduced ? n : '0') + '</b><span class="ffx-unit">' + unit + '</span></div>' +
    '<div class="ffx-title">' + esc(title) + '</div>' +
    (milestone ? '<div class="ffx-mile">' + ico('crown', 18) + '<span>' + esc(milestone) + '</span>' + ico('crown', 18) + '</div>' : '') +
    '<div class="ffx-dots">' + dots + '</div>' +
   '</div>' +
   '<button type="button" class="ffx-next" id="ffxNext">次へ</button>';
  document.body.appendChild(root);
  var numEl = document.getElementById('ffxNum');
  var closed = false;
  function finish() {
   if (closed) return;
   closed = true;
   clearTimeout(autoTimer);
   clearInterval(countTimer);
   flameFxClose();
   try { document.removeEventListener('keydown', onKey, true); } catch (eK) { /* noop */ }
   if (typeof opts.onDone === 'function') { try { opts.onDone(); } catch (eD) { /* noop */ } }
  }
  function onKey(ev) { if (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); finish(); } }
  document.addEventListener('keydown', onKey, true);
  var nextBtn = document.getElementById('ffxNext');
  if (nextBtn) nextBtn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); finish(); });
  var autoTimer = setTimeout(finish, reduced ? 2600 : 5600);
  var countTimer = null;
  if (!reduced && numEl) {
   var t0 = Date.now(), dur = 760, from = (n > 10 ? n - 10 : 0);
   countTimer = setInterval(function () {
    var p = Math.min(1, (Date.now() - t0) / dur);
    var e = 1 - Math.pow(1 - p, 3);
    numEl.textContent = String(Math.round(from + (n - from) * e));
    if (p >= 1) { clearInterval(countTimer); countTimer = null; numEl.textContent = String(n); }
   }, 40);
  }
  /* SE: 点火 → 上昇 → バースト。金ティアはさらにファンファーレ */
  try { audioCall('rainbowCharge'); } catch (eS1) { /* noop */ }
  setTimeout(function () { try { if (!closed) audioCall('rainbowAccel'); } catch (eS2) { /* noop */ } }, reduced ? 120 : 300);
  setTimeout(function () { try { if (!closed) { audioCall('rainbowBurst'); audioCall('winJingle'); } } catch (eS3) { /* noop */ } }, reduced ? 200 : 620);
  setTimeout(function () { try { if (!closed && tier === 'gold') audioCall('rainbowFanfare', 5); } catch (eS4) { /* noop */ } }, reduced ? 320 : 900);
  if (!reduced) { try { vibrate(tier === 'gold' ? [60, 40, 90, 40, 140] : [40, 30, 70]); } catch (eV) { /* noop */ } }
  return true;
 } catch (eFx) {
  flameFxShowing = false;
  return false;
 }
};

/* ================= ガチャ ================= */
function bannerKind(b) {
 var s = (String(b.id) + ' '+ String(b.name)).toLowerCase();
 if (/mission/.test(s) && /week|ウィーク/.test(s)) return 'missionWeekly';
 if (/ウィークリー.*ミッション|ミッション.*ウィークリー/.test(s)) return 'missionWeekly';
 if (/mission/.test(s) && /daily|デイリー/.test(s)) return 'missionDaily';
 if (/デイリー.*ミッション|ミッション.*デイリー/.test(s)) return 'missionDaily';
 if (/ur/.test(s) && (/kakutei|ur確定|確定ガチャ/.test(s))) return 'urKakutei';
 if (/ur/.test(s) && (/3|確定/.test(s))) return 'ur3';
 if (/weekend|土日/.test(s)) return 'weekend';
 if (/holiday|祝日/.test(s)) return 'holiday';
 if (/season|季節|シーズン/.test(s)) return 'seasonal';
 if (/weekly|ウィークリー/.test(s)) return 'weekly';
 if (/daily|デイリー/.test(s)) return 'daily';
 if (/level|レベル/.test(s)) return 'level';
 if (/high|高レア/.test(s)) return 'high';
 return 'standard';
}
var ANYTIME_ORDER = { standard: 0, high: 1, level: 2, ur3: 3, urKakutei: 4 };
function bannerCostBase(b) {
 var kind = bannerKind(b);
 if (kind === 'missionDaily'|| kind === 'missionWeekly') return { coin: 0, gem: 0 };
 var c = b.cost;
 var coin = 0, gem = 0;
 if (typeof c === 'number') coin = c;
 else if (c && typeof c === 'object') {
  coin = Number(c.coin || c.coins || 0) || 0;
  gem = Number(c.gem || c.gems || 0) || 0;
  if (!coin && !gem && c.amount) {
   if (/gem|エメラルド/i.test(String(c.currency || ''))) gem = Number(c.amount);
   else coin = Number(c.amount);
  }
 }
 if (!coin && !gem) { coin = 300; }
 return { coin: coin, gem: gem };
}
function bannerCost(b, count) {
 var base = bannerCostBase(b);
 var discount = 0; /* v46: 曜日イベント等のガチャ割引は廃止（価格を下げる効果なし） */
 /* v37: 10連ごとに9回分の価格（まとめて引く「全部」でも10連セットごとに割引） */
 var mul = b.costType === 'ten' ? count / 10 : (Math.floor(count / 10) * 9 + (count % 10));
 return {
  coin: Math.floor(base.coin * mul * (1 - discount)),
  gem: Math.floor(base.gem * mul * (1 - discount)),
  rawCoin: base.coin * mul, rawGem: base.gem * mul, discount: discount
 };
}
function bannerRates(b) {
 var r = b.rates || {};
 var rates = {
  N: Number(r.N || 0), R: Number(r.R || 0), SR: Number(r.SR || 0),
  SSR: Number(r.SSR || 0), UR: Number(r.UR || 0)
 };
 var sum = rates.N + rates.R + rates.SR + rates.SSR + rates.UR;
 if (sum <= 0) rates = { N: 45, R: 38, SR: 14, SSR: 3, UR: 0 };
 else if (sum <= 1.5) { /* 小数表記 */
  Object.keys(rates).forEach(function (k) { rates[k] *= 100; });
 }
 if (bannerKind(b) === 'level' && typeof b.ratesForLevel === 'function') {
  rates = b.ratesForLevel(P.level);
 }
 sum = rates.N + rates.R + rates.SR + rates.SSR + rates.UR;
 Object.keys(rates).forEach(function (k) { rates[k] = rates[k] / sum * 100; });
 return rates;
}
function bannerState(b) {
 /* {group:'anytime'|'limited'|'waiting'|'finished', label, canPull, progress} */
 var kind = bannerKind(b);
 var today = todayStr(), wk = weekKey();
 if (ANYTIME_ORDER[kind] != null) return { group: 'anytime', label: 'いつでも引ける', canPull: true };
 if (kind === 'daily') {
  if (P.gacha.lastPull[b.id] === today) return { group: 'finished', label: '今日はもう引いたよ！明日また来てね', canPull: false };
  return { group: 'limited', label: '1日1回限定', canPull: true };
 }
 if (kind === 'weekly') {
  if (P.gacha.lastPullWeek[b.id] === wk) return { group: 'finished', label: '今週はもう引いたよ！月曜日にリセットされるよ', canPull: false };
  return { group: 'limited', label: '週1回限定', canPull: true };
 }
 if (kind === 'weekend') {
  var dow = new Date().getDay();
  if (dow === 0 || dow === 6) return { group: 'limited', label: '土日限定・開催中！', canPull: true };
  return { group: 'waiting', label: '土日限定・土曜日に開催', canPull: false };
 }
 if (kind === 'holiday') {
  if (isHolidayToday()) return { group: 'limited', label: '祝日限定・開催中！', canPull: true };
  return { group: 'waiting', label: '祝日限定・祝日に開催', canPull: false };
 }
 if (kind === 'seasonal') {
  var months = b.months || b.month;
  if (Array.isArray(months) && months.indexOf(new Date().getMonth() + 1) < 0) {
   return { group: 'waiting', label: '季節が来たら開催', canPull: false };
  }
  return { group: 'limited', label: '季節限定・開催中！', canPull: true };
 }
 if (kind === 'missionDaily') {
  if (P.gacha.lastPull[b.id] === today) return { group: 'finished', label: '今日はもう引いたよ！明日また来てね', canPull: false };
  var daily = currentMissions('daily');
  var doneD = daily.filter(function (m) { return missionClaimed(m, 'daily') || missionDone(m, 'daily'); }).length;
  if (daily.length && doneD >= daily.length) return { group: 'limited', label: '無料で引けるよ！', canPull: true, progress: doneD + '/'+ daily.length };
  return { group: 'waiting', label: 'デイリーミッション全クリアで解放', canPull: false, progress: doneD + '/'+ daily.length };
 }
 if (kind === 'missionWeekly') {
  if (P.gacha.lastPullWeek[b.id] === wk) return { group: 'finished', label: '今週はもう引いたよ！月曜日にリセットされるよ', canPull: false };
  var weekly = currentMissions('weekly');
  var doneW = weekly.filter(function (m) { return missionClaimed(m, 'weekly') || missionDone(m, 'weekly'); }).length;
  if (weekly.length && doneW >= weekly.length) return { group: 'limited', label: '無料で引けるよ！', canPull: true, progress: doneW + '/'+ weekly.length };
  return { group: 'waiting', label: 'ウィークリーミッション全クリアで解放', canPull: false, progress: doneW + '/'+ weekly.length };
 }
 return { group: 'limited', label: '開催中', canPull: true };
}
function sortedBanners() {
 var banners = arr(D.GACHA_BANNERS).map(function (b) {
  return { b: b, kind: bannerKind(b), state: bannerState(b) };
 });
 var groupOrder = { anytime: 0, limited: 1, waiting: 2, finished: 3 };
 banners.sort(function (a, b2) {
  var g = groupOrder[a.state.group] - groupOrder[b2.state.group];
  if (g) return g;
  if (a.state.group === 'anytime') return ANYTIME_ORDER[a.kind] - ANYTIME_ORDER[b2.kind];
  if (a.state.group === 'finished') {
   /* 終わったデイリーは一番下 */
   var ad = a.kind === 'daily'? 1 : 0, bd = b2.kind === 'daily'? 1 : 0;
   if (ad !== bd) return ad - bd;
  }
  return 0;
 });
 return banners;
}
/* v37: 「持ってる分全部（◯連）」の最大回数と費用。1回も引けないときは count:0 */
var GACHA_BULK_CAP = 200;
function gachaBulkInfo(b, kind) {
 var oneShot = (kind === 'daily' || kind === 'weekly' || kind === 'missionDaily' || kind === 'missionWeekly');
 var tenUnit = (b.costType === 'ten');
 if (oneShot) {
  var c10 = bannerCost(b, 10);
  var ok10 = canAfford(c10);
  return { count: ok10 ? 10 : 0, cost: c10, unit: 10, limited: true, capped: false };
 }
 var step = tenUnit ? 10 : 1;
 var maxN = 0;
 for (var n = step; n <= GACHA_BULK_CAP; n += step) {
  if (canAfford(bannerCost(b, n))) maxN = n; else break;
 }
 return { count: maxN, cost: bannerCost(b, maxN || step), unit: step, limited: false, capped: maxN >= GACHA_BULK_CAP };
}
/* v37: 狙いスキン（ピックアップ設定） */
function gachaGoalSkin() {
 if (!P || !P.gacha || !P.gacha.goalSkin) return null;
 var it = itemById('skin', String(P.gacha.goalSkin));
 return it || null;
}
function gachaGoalInfo(b, kind) {
 var item = gachaGoalSkin();
 if (!item) return { item: null };
 var rar = rarityOf(item);
 var rates = bannerRates(b);
 var inPool = false;
 try { inPool = gachaPool(rar, b).some(function (p) { return p.cat === 'skin' && String(p.item.id) === String(item.id); }); } catch (eP) { inPool = false; }
 var avail = Number(rates[rar] || 0) > 0 && inPool;
 return { item: item, rarity: rar, available: avail };
}
function gachaHighSkins() {
 var out = [];
 catItems('skin').forEach(function (it) { var r = rarityOf(it); if (r === 'SSR' || r === 'UR') out.push(it); });
 out.sort(function (a, b) { return (RARITY_ORDER[rarityOf(b)] - RARITY_ORDER[rarityOf(a)]) || String(a.name || '').localeCompare(String(b.name || '')); });
 return out;
}
function gachaGoalBarHTML(b, kind) {
 var g = gachaGoalInfo(b, kind);
 if (g && g.item) {
  var r = rarityOf(g.item);
  return '<div class="gacha-goal-bar ' + (g.available ? 'on' : 'off') + '">' +
   '<div class="ggb-prev">' + previewIconOnly('skin', g.item) + '</div>' +
   '<div class="ggb-txt"><span class="ggb-kicker">' + ico('target', 13) + '狙いスキン（ピックアップ設定）</span>' +
    '<b class="ggb-name">' + esc(g.item.name) + ' <span class="ggb-rar ' + r.toLowerCase() + '">' + r + '</span></b>' +
    '<small class="ggb-note">' + (g.available ? (r + '当選時は約75%でこのスキン！天井（50連）到達時も確定！') : ('このガチャでは' + r + 'が排出されないよ。ほかのガチャで狙おう。')) + '</small></div>' +
   '<button type="button" class="ggb-btn" data-act="gacha-goal-open">' + ico('sparkle', 15) + '変更</button></div>';
 }
 return '<div class="gacha-goal-bar unset">' +
  '<div class="ggb-prev none" aria-hidden="true">' + ico('target', 28) + '</div>' +
  '<div class="ggb-txt"><span class="ggb-kicker">狙いスキン（ピックアップ設定）</span><b class="ggb-name">まだ指定していないよ</b>' +
   '<small class="ggb-note">欲しいSSR・URスキンを指定すると、そのレア度当選時の確率が大幅アップ！天井でも確定するよ。</small></div>' +
  '<button type="button" class="ggb-btn" data-act="gacha-goal-open">' + ico('target', 15) + '狙いを指定</button></div>';
}
function openGachaGoalModal() {
 var b = bannerById(selectedBannerId);
 if (!b) { var lb = sortedBanners(); b = lb.length ? lb[0].b : null; }
 var goal = gachaGoalSkin();
 var cur = goal ? String(goal.id) : '';
 var skins = gachaHighSkins();
 var kind = b ? bannerKind(b) : '';
 var html = '<div class="gg-modal">' +
  '<h2 class="gg-title">' + ico('target', 24) + '狙いスキン指定（ピックアップ設定）</h2>' +
  '<p class="gg-lead">欲しいSSR・URスキンを1つ選ぶと、そのレア度が当選したときの確率が<strong>約75%</strong>にアップ！さらに天井（50連）到達時は<span class="gg-em">狙いスキンが確定</span>するよ。</p>' +
  (b ? '<div class="gg-banner-note">いま選んでいるガチャ：<b>' + esc(b.name) + '</b>' + (cur ? ' ／ このガチャでは' + (gachaGoalInfo(b, kind).available ? '狙いスキン排出対象！' : 'このレア度は排出対象外') : '') + '</div>' : '') +
  '<div class="gg-grid">' + skins.map(function (it) {
   var r = rarityOf(it);
   var owned = isOwned('skin', it.id);
   var here = false;
   try { here = b ? (Number(bannerRates(b)[r] || 0) > 0 && gachaPool(r, b).some(function (p) { return p.cat === 'skin' && String(p.item.id) === String(it.id); })) : false; } catch (eH) { here = false; }
   return '<button type="button" class="gg-card ' + r.toLowerCase() + (String(it.id) === cur ? ' selected' : '') + (owned ? ' owned' : '') + (here ? ' here' : '') + '" data-act="gacha-goal-set" data-arg="' + esc(it.id) + '">' +
    '<span class="gg-card-prev">' + previewIconOnly('skin', it) + '</span>' +
    '<span class="gg-card-name">' + esc(it.name) + '</span>' +
    '<span class="gg-card-meta"><span class="gg-rar ' + r.toLowerCase() + '">' + r + '</span>' + (owned ? '<span class="gg-owned">所持済み</span>' : '<span class="gg-new">未所持</span>') + '</span>' +
    (here ? '<span class="gg-here">このガチャで排出中</span>' : '<span class="gg-here off">このガチャは対象外</span>') +
    (String(it.id) === cur ? '<span class="gg-cur">' + ico('check', 12) + '狙い中</span>' : '') +
   '</button>';
  }).join('') + '</div>' +
  '<div class="gg-actions">' +
   (cur ? '<button type="button" class="btn ghost" data-act="gacha-goal-clear">狙いを解除</button>' : '') +
   '<button type="button" class="btn cream" data-act="modal-close">閉じる</button>' +
  '</div></div>';
 openModal(html, { wide: true, sticky: true });
}
function gachaFreeAvailable() {
 return arr(D.GACHA_BANNERS).some(function (b) {
  var kind = bannerKind(b);
  return (kind === 'missionDaily'|| kind === 'missionWeekly') && bannerState(b).canPull;
 });
}

/* ---- ガチャ限定アイテムの入手先（ショップからの導線） ---- */
function bannerById(id) {
 var found = null;
 arr(D.GACHA_BANNERS).forEach(function (b) { if (String(b.id) === String(id)) found = b; });
 return found;
}
/* 開催期間中か（開催待ちだけを外す）。デイリーを引いた後もバナー自体は開催中 */
function bannerOpenNow(b) {
 return bannerState(b).group !== 'waiting';
}
/* そのアイテムを排出するガチャ。item.gachaSources が無ければ ピックアップ → レア度の順で推定 */
function gachaSourcesForItem(item) {
 if (!item) return [];
 var out = [];
 arr(item.gachaSources).forEach(function (id) {
  var b = bannerById(id);
  if (b) out.push(b);
 });
 if (out.length) return out;
 arr(D.GACHA_BANNERS).forEach(function (b) {
  var inPickup = arr(b.pickup).some(function (p) { return String(p && p.id) === String(item.id); });
  if (inPickup) out.push(b);
 });
 if (out.length) return out;
 var rar = rarityOf(item);
 arr(D.GACHA_BANNERS).forEach(function (b) {
  if (Number(bannerRates(b)[rar] || 0) > 0) out.push(b);
 });
 return out;
}
/* 1回の抽選でそのレア度からこのアイテムが選ばれる割合（ピックアップ枠を考慮） */
function pickupChanceWithin(item, b, rar) {
 var pool = gachaPool(rar, b);
 var poolSize = Math.max(1, pool.length);
 var pids = arr(b.pickup).map(function (p) { return String(p && p.id != null ? p.id : p); });
 if (!pids.length) return 1 / poolSize;
 var pickPool = pool.filter(function (x) { return pids.indexOf(String(x.item.id)) >= 0; });
 if (!pickPool.length) return 1 / poolSize;
 return 0.5 * (1 / pickPool.length) + 0.5 * (1 / poolSize);
}
function chanceFromRates(item, b, rates) {
 var rar = rarityOf(item);
 var p = Number(rates[rar] || 0) / 100;
 if (p <= 0) return 0;
 return p * pickupChanceWithin(item, b, rar);
}
/* 1回あたりの期待排出率。10連バナーは最後の確定枠・UR確定枠も含めて平均する */
function itemChancePerPull(item, b) {
 var rates = bannerRates(b);
 var pNormal = chanceFromRates(item, b, rates);
 if (b.costType !== 'ten') {
  /* 1回タイプでも UR確定枠（guaranteedUR）があれば、その枠は必ず UR から出る */
  var singleForced = Math.min(1, Number(b.guaranteedUR || 0));
  if (singleForced > 0) return singleForced * chanceFromRates(item, b, { N: 0, R: 0, SR: 0, SSR: 0, UR: 100 }) + (1 - singleForced) * pNormal;
  return pNormal;
 }
 var g = b.guaranteedSlotRates || D.GUARANTEED_SLOT_RATES || { N: 0, R: 0, SR: 90, SSR: 9, UR: 1 };
 var pLast = chanceFromRates(item, b, g);
 var forced = Math.min(10, Number(b.guaranteedUR || 0));
 var pForced = chanceFromRates(item, b, { N: 0, R: 0, SR: 0, SSR: 0, UR: 100 });
 var normalSlots = Math.max(0, 10 - forced - 1);
 return (normalSlots * pNormal + forced * pForced + pLast) / 10;
}
function chanceText(p) {
 var pct = p * 100;
 if (pct >= 1) return pct.toFixed(1) + '%';
 if (pct >= 0.1) return pct.toFixed(2) + '%';
 if (pct >= 0.01) return pct.toFixed(3) + '%';
 if (pct > 0) return '0.01%未満';
 return '0%';
}
function gachaSourceLabel(item) {
 var src = gachaSourcesForItem(item);
 if (!src.length) return 'ガチャ限定';
 var names = src.slice(0, 2).map(function (b) { return b.name; });
 return '入手: '+ names.join('・') + (src.length > 2 ? ' など' : '');
}
/* ガチャ限定アイテムをタップしたとき: 開催中なら一番出やすいバナーへ直接ジャンプ。
   開催外なら、どのバナーの限定かを具体的に案内する。 */
function gachaHunt(catKey, id) {
 var item = itemById(catKey, id);
 if (!item) {
  var any = findAnyItem(id);
  if (any) { item = any.item; catKey = any.cat; }
 }
 if (!item) return;
 var sources = gachaSourcesForItem(item);
 var open = sources.filter(bannerOpenNow);
 if (open.length) {
  var bestBanner = null;
  var bestChance = -1;
  open.forEach(function (b) {
   var c = itemChancePerPull(item, b);
   if (c > bestChance) { bestChance = c; bestBanner = b; }
  });
  if (bestBanner) {
   selectedBannerId = bestBanner.id;
   var st = bannerState(bestBanner);
   if ($('#modalRoot') && $('#modalRoot').innerHTML) closeModal(true);
   show('gacha');
   audioCall('uiTap');
   toast('「'+ item.name + '」は「'+ bestBanner.name + '」がいちばん出やすいよ（1回あたり約'+ chanceText(bestChance) + '）'+
    (st.canPull ? '' : '。今は'+ st.label), 5600);
   return;
  }
 }
 var names = sources.map(function (b) { return '「'+ b.name + '」'; }).join('・');
 var labels = sources.map(function (b) { return bannerState(b).label; }).join('／');
 openModal('<h2>ガチャ限定アイテム</h2>' +
  previewHTML(catKey, item, true) +
  '<div class="center" style="font-weight:800;font-size:19px;margin-top:8px">'+ esc(item.name) + '　'+ rarityBadge(item) + '</div>' +
  (item.desc ? '<p class="center muted" style="margin-top:7px;line-height:1.6">'+ esc(item.desc) + '</p>' : '') +
  '<div class="gacha-src-box"><div class="gsb-title">入手できるガチャ</div>'+
  (names ? '<p class="gsb-line">'+ esc(names) + 'で手に入るアイテムだよ</p>'
         : '<p class="gsb-line">ガチャでしか手に入らないアイテムだよ</p>') +
  (labels ? '<p class="gsb-line dim">現在の状態：'+ esc(labels) + '</p>' : '') +
  (open.length ? '' : '<p class="gsb-line dim">今は開催外だから、開催されたらこの画面から一番出やすいガチャへ直接飛べるよ。</p>') +
  '</div>' +
  '<div class="actions"><button class="btn" data-act="nav" data-arg="gacha">ガチャ画面を見る</button>'+
  '<button class="btn ghost" data-act="modal-close">閉じる</button></div>');
}
var selectedBannerId = null;
/* 季節ガチャのステージ背景（季節パーティクルが映えるよう、季節ごとに色を変える） */
var SEASONAL_GRAD = {
 spring: 'linear-gradient(150deg,#b83b78,#480c33)',
 summer: 'linear-gradient(150deg,#1f7fb8,#04173f)',
 autumn: 'linear-gradient(150deg,#b4561d,#3a0f05)',
 winter: 'linear-gradient(150deg,#5ba7ea,#1b3a7a)'
};
function bannerGrad(b) {
 var kind = bannerKind(b);
 var map = {
  standard: 'linear-gradient(150deg,#7b3fe4,#4a1d9e)',
  high: 'linear-gradient(150deg,#b13fd6,#6d28a8)',
  level: 'linear-gradient(150deg,#e8485f,#315fc4)',
  ur3: 'linear-gradient(150deg,#f5821f,#d92b4f)',
  urKakutei: 'linear-gradient(150deg,#ff5f6d,#ffc371,#7b3fe4)',
  daily: 'linear-gradient(150deg,#35c759,#159947)',
  weekly: 'linear-gradient(150deg,#ff9ec7,#f65fa4)',
  weekend: 'linear-gradient(150deg,#ff8a3d,#ec407a)',
  holiday: 'linear-gradient(150deg,#f0443a,#a51f2d)',
  seasonal: 'linear-gradient(150deg,#7cc4ff,#315fc4)',
  missionDaily: 'linear-gradient(150deg,#ffb703,#f5821f)',
  missionWeekly: 'linear-gradient(150deg,#35c4b5,#315fc4)'
 };
 if (kind === 'seasonal') return SEASONAL_GRAD[activeSeason()] || map.seasonal;
 return map[kind] || map.standard;
}

function costText(cost) {
 var parts = [];
 if (cost.coin) parts.push('コイン'+ fmt(cost.coin));
 if (cost.gem) parts.push('エメラルド'+ fmt(cost.gem));
 return parts.join('＋') || '無料';
}
function costHTML(cost) {
 var parts = [];
 if (cost.coin) parts.push(coinIco(21) + fmt(cost.coin));
 if (cost.gem) parts.push(gemIco(21) + fmt(cost.gem));
 var html = parts.join('＋') || '無料';
 if (cost.discount >0 && (cost.rawCoin >cost.coin || cost.rawGem >cost.gem)) {
  var raw = [];
  if (cost.rawCoin) raw.push(fmt(cost.rawCoin));
  if (cost.rawGem) raw.push(fmt(cost.rawGem));
  html += '<s>'+ raw.join('＋') + '</s>';
 }
 return html;
}
function pickupPreviewHTML(found) {
 var cat = found.cat, item = found.item, r = rarityOf(item);
 if (cat === 'skin') {
  /* 2×3の6マスを、そのスキンの9色パレット＋質感で「盤面っぽく」見せる */
  var cols = skinPalette9(item);
  var fxd = skinFxOfItem(item);
  return '<div class="pk-blocks pk-grid6'+ skinEffectClass(item) +'" data-fx="'+ fxd.fam +'" style="--skin-glow:'+ esc(fxd.glow) +'">'+ [0, 1, 2, 3, 4, 5].map(function (i) {
   var svg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(i, null, cols, item.id) : '';
   return '<i style="--c:'+ esc(cols[i % cols.length]) + '">'+ svg + '</i>';
  }).join('') + '</div>';
 }
 if (cat === 'background') {
  var bg = item.css || item.gradient || item.background || item.color || RARITY_GRAD[r];
  return '<div class="pk-tile pk-bg" style="background:'+ esc(bg) + '"></div>';
 }
 if (cat === 'title') {
  return '<div class="pk-tile pk-title" style="background:'+ esc(item.gradient || item.color || RARITY_GRAD[r]) + '">'+ esc(item.name) + '</div>';
 }
 if (cat === 'font') {
  loadGoogleFont(item);
  return '<div class="pk-tile pk-font" style="background:'+ RARITY_GRAD[r] + ';font-family:\''+
   esc(fontFamilyOf(item) || 'sans-serif') + '\',sans-serif">あA</div>';
 }
 return '<div class="pk-tile" style="background:'+ RARITY_GRAD[r] + '">'+ previewIconOnly(cat, item) + '</div>';
}
var RARITY_ORDER = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
/* ピックアップは必ずスキン3枚。データが混ざってもスキンで補完する保険つき */
function pickupSkinList(b) {
 var picked = [];
 arr(b && b.pickup).forEach(function (pk) {
  var id = pk && pk.id != null ? pk.id : pk;
  var found = findAnyItem(id);
  if (found && found.cat === 'skin' && !picked.some(function (p) { return String(p.id) === String(found.item.id); })) {
   picked.push(found.item);
  }
 });
 if (picked.length < 3) {
  var pool = arr(D.SKINS).slice().sort(function (x, y) {
   return (RARITY_ORDER[rarityOf(y)] || 0) - (RARITY_ORDER[rarityOf(x)] || 0);
  });
  pool.forEach(function (s) {
   if (picked.length < 3 && !picked.some(function (p) { return String(p.id) === String(s.id); })) picked.push(s);
  });
 }
 return picked.slice(0, 3);
}
function pickupHTML(b) {
 var frameCols = { N: '#8fa3ba', R: '#42a5f5', SR: '#f0a13a', SSR: '#f0a13a', UR: '#ff7ab8' };
 var starCounts = { N: 1, R: 2, SR: 3, SSR: 4, UR: 5 };
 var list = pickupSkinList(b);
 if (!list.length) return '';
 var centerIdx = Math.floor((list.length - 1) / 2);
 return '<div class="pickup-stage count-'+ list.length + '">' + list.map(function (item, idx) {
  var r = rarityOf(item);
  var stars = '';
  for (var i = 0; i < starCounts[r]; i++) stars += ico('star', idx === centerIdx ? 16 : 14);
  var pos = idx === centerIdx ? ' pk-center' : '';
  return '<div class="pickup'+ pos + '" style="--pk-frame:'+ frameCols[r] + '">' +
   pickupPreviewHTML({ cat: 'skin', item: item }) +
   '<div class="pk-stars">'+ stars + '</div>' +
   '<div class="pk-name">'+ esc(item.name) + '</div>' +
   '<div class="pk-tag '+ r.toLowerCase() + '">'+ r + ' ピックアップ</div>' +
   '<div class="pk-effect">'+ esc(skinEffectText(item) || '') + '</div></div>';
 }).join('') + '</div>';
}

function levelRatePanelHTML(b) {
 var nextLv = P.level < 5 ? 5 : P.level < 10 ? 10 : P.level < 20 ? 20 : P.level < 50 ? 50 : null;
 if (!nextLv || typeof b.ratesForLevel !== 'function') return '';
 var rates = b.ratesForLevel(nextLv);
 function rateText(r) { return Number(rates[r] || 0).toFixed(1).replace(/\.0$/, '') + '%'; }
 return '<div class="level-rate-panel"><div class="lr-head">今のレート：Lv'+ P.level + ' → Lv'+ nextLv + 'でさらに豪華に！</div>'+
  '<div class="rate-pills">'+ ['N','R','SR','SSR','UR'].map(function (r) {
   return '<span class="rate-pill '+ r + '">'+ r + ' '+ rateText(r) + '</span>';
  }).join('') + '</div></div>';
}
/* ---------- 季節パーティクル（SVG・CSSのみ／絵文字は使わない） ----------
   季節ガチャのプレビュー（中央ステージ）の背景に薄く降らせる。
   pointer-events:none・z-index:0 で、ピックアップ3枠の視認性は邪魔しない。 */
function snowCrystalSVG() {
 return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6v18.8M3.9 7.3l16.2 9.4M20.1 7.3 3.9 16.7"/>'+
  '<path d="M12 2.6 9.7 5M12 2.6 14.3 5M12 21.4 9.7 19M12 21.4 14.3 19"/>'+
  '<path d="M3.9 7.3 7 7.9M3.9 7.3l.6 3.1M20.1 16.7l-3.1-.6M20.1 16.7l-.6-3.1"/>'+
  '<path d="M20.1 7.3 17 7.9M20.1 7.3l-.6 3.1M3.9 16.7l3.1-.6M3.9 16.7l.6-3.1"/></svg>';
}
function mapleLeafSVG() {
 return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.1 13.6 6.2 17.4 4.7 16.2 8.9 20.6 9.4 17.2 12.1 19.3 15.5 14.9 15.4 14.8 19.6 12 17.1 9.2 19.6 9.1 15.4 4.7 15.5 6.8 12.1 3.4 9.4 7.8 8.9 6.6 4.7 10.4 6.2z"/></svg>';
}
function sakuraPetalSVG() {
 return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1.8c3.9 2.6 6.3 6.1 6.3 9.7 0 4.6-2.9 8.3-6.3 10.7-3.4-2.4-6.3-6.1-6.3-10.7 0-3.6 2.4-7.1 6.3-9.7z"/>'+
  '<path d="M12 5.6v13.2" opacity=".45"/></svg>';
}
function seasonParticleHTML(season) {
 if (!season || !SEASON_LABELS[season]) return '';
 var out = '<div class="season-fx season-'+ season +'" aria-hidden="true">';
 var i, rnd;
 if (season === 'winter') {
  rnd = mulberry(0x5eed01);
  for (i = 0; i < 26; i++) {
   var wx = (rnd() * 100).toFixed(1);
   var wt = (6.5 + rnd() * 7).toFixed(2);
   var wd = (-rnd() * 13).toFixed(2);
   var wsz = (4.5 + rnd() * 8).toFixed(1);
   var wdrift = ((rnd() * 2 - 1) * 3.4).toFixed(2);
   var wo = (0.4 + rnd() * 0.5).toFixed(2);
   var crystal = i % 5 === 2;
   out += '<i class="sf-snow'+ (crystal ? ' sf-crystal' : '') +'" style="--x:'+ wx + '%;--t:'+ wt + 's;--d:'+ wd +
    's;--sz:'+ wsz + 'px;--drift:'+ wdrift + 'vmin;--o:'+ wo + '">'+ (crystal ? snowCrystalSVG() : '') + '</i>';
  }
 } else if (season === 'autumn') {
  rnd = mulberry(0x5eed03);
  var leafCols = ['#ff6a3d', '#ffa63d', '#ffd35c', '#e8452a', '#ff8a3a', '#d94a24'];
  for (i = 0; i < 20; i++) {
   var lx = (rnd() * 100).toFixed(1);
   var lt = (6 + rnd() * 6).toFixed(2);
   var ld = (-rnd() * 11).toFixed(2);
   var lsz = (13 + rnd() * 13).toFixed(1);
   var ldrift = ((rnd() * 2 - 1) * 4).toFixed(2);
   var lo = (0.65 + rnd() * 0.33).toFixed(2);
   var lcol = leafCols[i % leafCols.length];
   out += '<i class="sf-leaf" style="--x:'+ lx + '%;--t:'+ lt + 's;--d:'+ ld + 's;--sz:'+ lsz + 'px;--drift:'+ ldrift +
    'vmin;--o:'+ lo + ';--c:'+ lcol + '">'+ mapleLeafSVG() + '</i>';
  }
 } else if (season === 'spring') {
  rnd = mulberry(0x5eed02);
  var petalCols = ['#ffe2ee', '#ffcbe0', '#ffb9d5', '#fff0f6', '#ffa8ca'];
  for (i = 0; i < 24; i++) {
   var px2 = (rnd() * 100).toFixed(1);
   var pt = (5.5 + rnd() * 5.5).toFixed(2);
   var pd = (-rnd() * 10).toFixed(2);
   var psz = (9 + rnd() * 10).toFixed(1);
   var pdrift = (6 + rnd() * 10).toFixed(2);
   var po = (0.65 + rnd() * 0.33).toFixed(2);
   var pcol = petalCols[i % petalCols.length];
   out += '<i class="sf-petal" style="--x:'+ px2 + '%;--t:'+ pt + 's;--d:'+ pd + 's;--sz:'+ psz + 'px;--drift:'+ pdrift +
    'vmin;--o:'+ po + ';--c:'+ pcol + '">'+ sakuraPetalSVG() + '</i>';
  }
 } else {
  /* 夏: 夜のホタルの淡い光ゆらめき ＋ 打ち上げ花火の小スパーク */
  rnd = mulberry(0x5eed04);
  for (i = 0; i < 12; i++) {
   var fx2 = (6 + rnd() * 88).toFixed(1);
   var fy = (12 + rnd() * 74).toFixed(1);
   var ft = (6 + rnd() * 6).toFixed(2);
   var fd = (-rnd() * 9).toFixed(2);
   var fsz = (4.5 + rnd() * 3.5).toFixed(1);
   var fdx = ((rnd() * 2 - 1) * 4).toFixed(2);
   var fdy = ((rnd() * 2 - 1) * 3.4).toFixed(2);
   var fo = (0.5 + rnd() * 0.45).toFixed(2);
   out += '<i class="sf-firefly" style="--x:'+ fx2 + '%;--y:'+ fy + '%;--t:'+ ft + 's;--d:'+ fd + 's;--sz:'+ fsz +
    'px;--fx:'+ fdx + 'vmin;--fy:'+ fdy + 'vmin;--o:'+ fo + '"></i>';
  }
  var bursts = [[22, 30, '#ffe9a8'], [72, 22, '#9be7ff'], [52, 58, '#ffc2e2']];
  bursts.forEach(function (bw, bi) {
   var r2 = mulberry(0x77 + bi * 131);
   var sparks = '';
   for (var k = 0; k < 8; k++) {
    sparks += '<i style="--a:'+ Math.round(k * 45) + 'deg;--r:'+ (26 + Math.round(r2() * 22)) + 'px;--d:'+
     (bi * 1.6 + r2() * 0.5).toFixed(2) + 's"></i>';
   }
   out += '<span class="sf-fw" style="--x:'+ bw[0] + '%;--y:'+ bw[1] + '%;--t:6.5s;--c:'+ bw[2] + '">'+ sparks +
    '<b></b></span>';
  });
 }
 out += '</div>';
 return out;
}

/* レア系（高レア・UR3確定・祝日限定・土日限定）は、右レールカードにも中央ステージにも豪華なエフェクトを重ねる */
var RARE_KINDS = { high: 1, ur3: 1, urKakutei: 1, holiday: 1, weekend: 1 };
/* 10連ボタンのキラキラ（斜めシマー＋点滅するダイヤ粒子） */
function tenSparkleHTML() {
 var pts = [[12, 22, 0], [29, 76, 0.7], [47, 16, 1.4], [66, 72, 0.35], [84, 26, 1.95], [93, 62, 2.4], [38, 46, 1.1], [58, 52, 2.0]];
 var out = '';
 for (var i = 0; i < pts.length; i++) {
  out += '<i style="--sx:'+ pts[i][0] + '%;--sy:'+ pts[i][1] + '%;--sd:'+ pts[i][2] + 's;--ss:'+ (0.8 + (i % 3) * 0.22).toFixed(2) + '"></i>';
 }
 return '<span class="gp-sheen" aria-hidden="true"></span><span class="gp-sparkles" aria-hidden="true">'+ out + '</span>';
}

function gachaFooterNote(kind) {
 var notes = {
  standard: 'いつでも引ける基本ガチャ。10連は9回分の価格で、R以上1個確定だよ。',
  high: 'エメラルドで引く高レア特化ガチャ。SR・SSR・URが出やすいよ。',
  level: 'レベルが上がるほどSSR・UR率が上がるよ。今のレートと次の目標レートを見比べてね。',
  urKakutei: '超・高額！コインとエメラルドの両方を使うUR確定ガチャ。10連でURが3つ確定するよ！（1回はUR1つ確定）',
  daily: '1日1回だけの10連ガチャ。URは出ないけど、SSRはごくたまに出るよ。明日また引けるよ。',
  weekly: '週1回だけの10連ガチャ。月曜日にリセットされるよ。',
  weekend: '土日だけ開催する限定10連ガチャ。週末に見逃さないでね。',
  holiday: '祝日だけ開催する特別10連ガチャ。URも狙えるよ。',
  seasonal: '季節で名前とピックアップが変わる限定10連ガチャ。',
  missionDaily: 'デイリーミッションを全部クリアすると無料で10連引けるよ。',
  missionWeekly: 'ウィークリーミッションを全部クリアすると無料で10連引けるよ。'
 };
 return (notes[kind] || '') + ' キャラ（スキン）・アイテム・コイン・エメラルド、さらに所持キャラの解放済みスロットから未解放の強化パーツ（ガジェット／ギア／スターパワー／ハイパーチャージ・重複なし）も出るよ（バフィーはショップのクレーンゲーム限定）。'+
  'ガチャでしか手に入らない限定品もある！流れ星が虹色ならUR、金色ならSSR、紫ならSR、青ならR以下！ダブりはコイン等に変換されるよ。';
}
/* ガチャの便利オプション（演出スキップのみ。v42で「コインがなくなるまでずっと回す」は削除） */
function gachaOptionsHTML(tenAllowed, kind) {
 return '<div class="gacha-opts">' +
  '<label class="gacha-opt"><input type="checkbox" data-gacha-opt="skip"' + (P.settings.gachaSkip ? ' checked' : '') + '>' +
   '<span class="go-box"></span><span>演出スキップ</span></label>' +
  '</div>';
}
/* ================= v41: チケットガチャ（チケット専用・コイン/エメラルドでは引けない） =================
   通常ガチャチケット（青→水色グラデ）: 1枚で1回・10枚まとめ引きの10回目はR以上1個確定
   レアガチャチケット（虹色）: 1枚で10連・SSR以上が3つ以上確定 */
var gachaTab = 'coin';
var TICKET_UI_ORDER = ['normal', 'rare'];
var TICKET_BULK_CAP = { normal: 200, rare: 20 };
function ticketDefOf(type) {
 try { return (window.BB_TICKETS && window.BB_TICKETS.ticketDef(type)) || null; } catch (e) { return null; }
}
function ticketsOf(type) {
 if (!P.tickets || typeof P.tickets !== 'object') P.tickets = { normal: 0, rare: 0 };
 return Math.max(0, Math.floor(Number(P.tickets[type === 'rare' ? 'rare' : 'normal']) || 0));
}
function addTicketsToProfile(obj) {
 if (!P || !obj) return;
 if (!P.tickets || typeof P.tickets !== 'object') P.tickets = { normal: 0, rare: 0 };
 ['normal', 'rare'].forEach(function (k) {
  var add = Math.max(0, Math.floor(Number(obj[k]) || 0));
  if (add) P.tickets[k] = Math.max(0, Math.floor(Number(P.tickets[k]) || 0)) + add;
 });
}
/* v46: ガチャの強化パーツ（所持キャラの解放済みスロット限定・重複なし・バフィー除外） */
function charUpgradeCandidates() {
 try {
  var snap = { ownedSkins: arr(P && P.owned && P.owned.skin), chars: (P && P.chars) || {}, charGears: (P && P.charGears) || {} };
  return (window.BB_CHAR_UPGRADES && window.BB_CHAR_UPGRADES.eligible(snap)) || [];
 } catch (eUp) { return []; }
}
function charUpgradePseudoItem(desc) {
 return (window.BB_CHAR_UPGRADES && window.BB_CHAR_UPGRADES.pseudoItem) ? window.BB_CHAR_UPGRADES.pseudoItem(desc) : { id: desc.uid, name: desc.name, rarity: desc.rarity, icon: desc.icon, desc: desc.desc, upgrade: desc };
}
function applyCharUpgradeReward(item) {
 var up = item && item.upgrade; if (!up) return false;
 if (up.kind === 'gear') {
  if (!P.charGears) P.charGears = {};
  if (P.charGears[up.refId]) return false;
  P.charGears[up.refId] = 1;
  return true;
 }
 var st = charStateOf(up.skinId);
 if (up.kind === 'gadget') {
  if (!st.gadgetOwn) st.gadgetOwn = [0, 0];
  if (st.gadgetOwn[up.idx]) return false;
  st.gadgetOwn[up.idx] = 1;
  if (st.gadget < 0 && charSlotUnlocked(st, 'gadget')) st.gadget = up.idx;
  return true;
 }
 if (up.kind === 'star') {
  if (!st.starOwn) st.starOwn = [0, 0];
  if (st.starOwn[up.idx]) return false;
  st.starOwn[up.idx] = 1;
  if (st.star < 0 && charSlotUnlocked(st, 'star')) st.star = up.idx;
  return true;
 }
 if (up.kind === 'hyper') {
  if (st.hyperOwn) return false;
  st.hyperOwn = 1; st.hyper = 1;
  return true;
 }
 return false;
}
function gachaResultCatLabel(r) {
 if (!r) return '';
 if (r.cat === 'item') return 'アイテム';
 if (r.cat === 'upgrade') return '強化パーツ' + (r.item && r.item.ownerName ? '・' + r.item.ownerName : '');
 return (CAT_BY_KEY[r.cat] && CAT_BY_KEY[r.cat].label) || '';
}
/* ガチャ結果の付与（アイテム加算・所持済みはコイン変換）。pullGacha と共通 */
function applyGachaResults(results) {
 var newEquips = [], dupCoin = 0;
 var resultInfos = results.map(function (res) {
  if (!res) return null;
  if (res.cat === 'upgrade') {
   var upOk = applyCharUpgradeReward(res.item);
   if (!upOk) {
    var upCoin = RARITY_COIN[rarityOf(res.item)] || 0;
    dupCoin += upCoin;
    return { cat: 'upgrade', item: res.item, isNew: false, dupCoin: upCoin };
   }
   return { cat: 'upgrade', item: res.item, isNew: true, dupCoin: 0 };
  }
  if (res.cat === 'item') {
   P.items[res.item.id] = Number(P.items[res.item.id] || 0) + 1;
   return { cat: 'item', item: res.item, isNew: false, dupCoin: 0, itemGain: 1 };
  }
  if (isOwned(res.cat, res.item.id)) {
   var coin = RARITY_COIN[rarityOf(res.item)];
   dupCoin += coin;
   return { cat: res.cat, item: res.item, isNew: false, dupCoin: coin };
  }
  P.owned[res.cat].push(res.item.id);
  if (res.cat === 'skin') { try { addCharQuest(res.item.id); } catch (eCq1) { /* noop */ } markNewChar(res.item.id); }
  newEquips.push({ cat: res.cat, item: res.item });
  return { cat: res.cat, item: res.item, isNew: true, dupCoin: 0 };
 }).filter(Boolean);
 if (dupCoin) { P.coins += dupCoin; track('coinsEarned', dupCoin); }
 return { resultInfos: resultInfos, newEquips: newEquips, dupCoin: dupCoin };
}
function ticketBannerRef(type) {
 return bannerById(type === 'rare' ? 'gacha_high_rarity' : 'gacha_standard') || arr(D.GACHA_BANNERS)[0];
}
function ticketRatesFor(type) {
 var def = ticketDefOf(type) || {};
 var r = def.rates || { N: 62, R: 30, SR: 6.5, SSR: 1.4, UR: 0.1 };
 var rates = { N: Number(r.N || 0), R: Number(r.R || 0), SR: Number(r.SR || 0), SSR: Number(r.SSR || 0), UR: Number(r.UR || 0) };
 var sum = rates.N + rates.R + rates.SR + rates.SSR + rates.UR;
 if (sum > 0) Object.keys(rates).forEach(function (k) { rates[k] = rates[k] / sum * 100; });
 return rates;
}
function ticketRateText(r) { return Number(r || 0).toFixed(2).replace(/\.?0+$/, '') + '%'; }
function ticketIconOf(type, size) {
 try { if (window.BB_TICKETS && window.BB_TICKETS.ticketSVG) return window.BB_TICKETS.ticketSVG(type, size || 44); } catch (e) { /* noop */ }
 return '';
}
function gachaTabsHTML() {
 var tn = ticketsOf('normal'), tr = ticketsOf('rare');
 var total = tn + tr;
 return '<div class="gacha-mode-tabs" role="tablist" aria-label="ガチャの種類">' +
  '<button type="button" class="gacha-mode-tab' + (gachaTab === 'coin' ? ' active' : '') + '" role="tab" aria-selected="' + (gachaTab === 'coin' ? 'true' : 'false') + '" data-act="gacha-tab" data-arg="coin">' +
   ico('dice', 17) + '<span>コイン・エメラルドガチャ</span></button>' +
  '<button type="button" class="gacha-mode-tab ticket' + (gachaTab === 'ticket' ? ' active' : '') + '" role="tab" aria-selected="' + (gachaTab === 'ticket' ? 'true' : 'false') + '" data-act="gacha-tab" data-arg="ticket">' +
   ico('ticket', 17) + '<span>チケットガチャ</span>' + (total ? '<span class="gmt-badge">' + total + '</span>' : '') + '</button>' +
  '</div>';
}
function ticketPickupHTML(ref) {
 var list = [];
 try { list = pickupSkinList(ref).slice(0, 3); } catch (e) { list = []; }
 if (!list.length) return '';
 return '<div class="tkg-pick">' + list.map(function (item) {
  var r = rarityOf(item);
  var cols = [];
  try { cols = skinPalette9(item); } catch (e2) { cols = ['#42a5f5', '#1565c0', '#9adcff']; }
  return '<span class="tkg-pick-chip pix-' + String(r).toLowerCase() + '">' +
   '<span class="tkg-pick-swatch" style="background:linear-gradient(135deg,' + esc(cols[0]) + ' 0 50%,' + esc(cols[1]) + ' 50% 100%);box-shadow:inset 0 0 0 2px ' + esc(cols[2] || '#fff') + '55"></span>' +
   '<span class="tkg-pick-txt"><b>' + esc(item.name) + '</b><small>' + esc(r) + ' ピックアップ</small></span></span>';
 }).join('') + '</div>';
}
function ticketPanelHTML(type) {
 var def = ticketDefOf(type);
 if (!def) return '';
 var isRare = type === 'rare';
 var owned = ticketsOf(type);
 var ref = ticketBannerRef(type);
 var rates = ticketRatesFor(type);
 var cap = TICKET_BULK_CAP[type] || 20;
 var allN = Math.min(owned, cap);
 var oneArg = type + ':1';
 var allArg = type + ':' + allN;
 var grad = isRare
  ? 'linear-gradient(135deg,#ff5f6d 0%,#ffb03a 20%,#ffe066 38%,#3ddc84 56%,#38bdf8 74%,#a78bfa 90%,#ff7ad9 100%)'
  : 'linear-gradient(135deg,#0c4a6e 0%,#075985 28%,#0284c7 52%,#0ea5e9 74%,#22d3ee 100%)';
 var rateHTML = ['N', 'R', 'SR', 'SSR', 'UR'].map(function (r) {
  return '<span class="rate-pill ' + r + '">' + r + ' ' + ticketRateText(rates[r]) + '</span>';
 }).join('');
 var guarantee = isRare
  ? '<div class="tkg-guarantee rainbow">' + ico('crown_royal', 16) + '<b>SSR以上 3つ以上確定！</b><small>1枚で10連ガチャ</small></div>'
  : '<div class="tkg-guarantee">' + ico('star', 15) + '<b>1枚で1回ガチャ</b><small>10枚まとめ引きでR以上1個確定</small></div>';
 var oneLabel = isRare ? '1枚で10連ガチャ！' : '1枚で1回ガチャ！';
 var oneCost = isRare ? 'SSR以上3つ以上確定' : '10枚まとめはR以上確定';
 var allLabel = isRare ? ('持ってる分全部（' + allN + '枚＝' + (allN * 10) + '連）') : ('持ってる分全部（' + allN + '回）');
 var canOne = owned >= 1;
 var canAll = allN >= 1;
 return '<section class="tkg-panel ' + (isRare ? 'rare' : 'normal') + '" style="--tkg-grad:' + esc(grad) + '">' +
  '<div class="tkg-panel-bg" aria-hidden="true"></div>' +
  '<span class="tkg-watermark" aria-hidden="true">' + ticketIconOf(type, 230) + '</span>' +
  '<div class="tkg-panel-top">' +
   '<div class="tkg-art">' + ticketIconOf(type, 118) + '</div>' +
   '<div class="tkg-info">' +
    '<div class="tkg-kicker">' + (isRare ? 'RAINBOW TICKET' : 'TICKET GACHA') + '</div>' +
    '<h2 class="tkg-name">' + esc(def.name) + '</h2>' +
    '<p class="tkg-desc">' + esc(def.desc) + '</p>' +
    '<div class="tkg-owned"><span class="tkg-owned-pill">' + ico('ticket', 15) + '所持 <b>' + fmt(owned) + '</b>枚</span>' +
     '<span class="tkg-source">' + (isRare ? 'ブロパスプレミアムの報酬でもらえるよ' : '無料ブロパスの報酬でもらえるよ') + '</span></div>' +
   '</div>' +
  '</div>' +
  guarantee +
  '<div class="tkg-pickup">' + ticketPickupHTML(ref) + '</div>' +
  '<div class="tkg-rates"><div class="rate-pills">' + rateHTML + '</div>' +
   '<span class="tkg-note">' + (isRare ? '確定3枠はSSR以上（SSR/UR）' : '通常ガチャと同じ排出率') + '</span></div>' +
  '<div class="tkg-actions">' +
   '<button type="button" class="gacha-pull-btn ten tkg-pull' + (isRare ? ' rare' : '') + '" data-act="ticket-pull" data-arg="' + oneArg + '"' + (canOne ? '' : ' disabled') + '>' +
    '<span class="gp-title">' + oneLabel + '</span>' +
    '<span class="gp-cost">' + ticketIconOf(type, 24) + 'チケット1枚・' + oneCost + '</span>' +
    '</button>' +
   '<button type="button" class="gacha-pull-btn bulk tkg-bulk" data-act="ticket-pull" data-arg="' + allArg + '"' + (canAll ? '' : ' disabled') + '>' +
    '<span class="gp-title">' + allLabel + '</span>' +
    '<span class="gp-cost">' + (canAll ? 'チケット' + allN + '枚' : 'チケットが足りないよ') + '</span></button>' +
  '</div>' +
 '</section>';
}
function renderTicketGacha() {
 var tn = ticketsOf('normal'), tr = ticketsOf('rare');
 var html = topbar(ico('sparkle', 27) + 'ガチャ');
 html += gachaTabsHTML();
 html += '<div class="gacha-layout tkg-layout"><div class="tkg-wrap">' +
  '<div class="tkg-head">' +
   '<div class="tkg-head-title">' + ico('ticket', 24) + 'チケットガチャ</div>' +
   '<p class="tkg-head-lead">チケット専用のガチャだよ。コインやエメラルドでは引けないよ。チケットはブロパスでもらおう！</p>' +
   '<div class="tkg-have-row">' +
    '<span class="tkg-have-pill normal">' + ticketIconOf('normal', 32) + '<span>通常ガチャチケット <b>' + fmt(tn) + '</b>枚</span></span>' +
    '<span class="tkg-have-pill rare">' + ticketIconOf('rare', 32) + '<span>レアガチャチケット <b>' + fmt(tr) + '</b>枚</span></span>' +
   '</div>' +
  '</div>' +
  TICKET_UI_ORDER.map(ticketPanelHTML).join('') +
  '<p class="gacha-note">通常ガチャチケットは無料ブロパス、レアガチャチケットはブロパスプレミアムの報酬でもらえるよ。キャラ（スキン）やアイテム、強化パーツが当たるよ！</p>' +
 '</div></div>';
 return html;
}
function pullTicketGacha(type, count) {
 var def = ticketDefOf(type);
 if (!def) return;
 type = type === 'rare' ? 'rare' : 'normal';
 var owned = ticketsOf(type);
 count = Math.floor(Number(count) || 0);
 if (count <= 0) { toast('チケットがないよ。ブロパスで集めよう！'); audioCall('error'); return; }
 var cap = TICKET_BULK_CAP[type] || 20;
 if (count > owned) count = owned;
 if (count > cap) count = cap;
 if (count <= 0) { toast('チケットが足りないよ'); audioCall('error'); return; }
 var rarities = [];
 try {
  rarities = window.BB_TICKETS.rollTicketRarities(type, count, Math.random) || [];
 } catch (eR) { rarities = []; }
 if (!rarities.length) { toast('いまは引けないよ'); audioCall('error'); return; }
 P.tickets[type] = Math.max(0, owned - count);
 var ref = ticketBannerRef(type);
 var pickupIds = arr(ref.pickup).map(function (p) { return String(p && p.id != null ? p.id : p); });
 var results = rarities.map(function (rar) {
  var pool = gachaPool(rar, ref);
  if (!pool.length) pool = gachaPool('N', ref);
  if (!pool.length) return null;
  var chosen = null;
  /* レアチケットの確定枠（SSR/UR）はピックアップから優先して出す */
  if (type === 'rare' && pickupIds.length && (rar === 'SSR' || rar === 'UR') && Math.random() < 0.5) {
   var pp = pool.filter(function (p) { return pickupIds.indexOf(String(p.item.id)) >= 0; });
   if (pp.length) chosen = pick(pp);
  }
  if (!chosen) chosen = pick(pool);
  return chosen;
 }).filter(Boolean);
 gachaPunchFx();
 var applied = applyGachaResults(results);
 track('gachaPulls', results.length);
 gainExp(count * 2);
 save();
 var resultInfos = applied.resultInfos, newEquips = applied.newEquips;
 if (P.settings.gachaSkip) {
  setTimeout(function () { showTicketGachaResults(type, count, resultInfos, newEquips); }, 60);
 } else {
  var perfOpts = (type === 'rare') ? { rareTicket: true } : null;
  gachaPerformance(resultInfos, function () {
   showTicketGachaResults(type, count, resultInfos, newEquips);
  }, 0, perfOpts);
 }
}
function showTicketGachaResults(type, ticketsUsed, results, newEquips) {
 var def = ticketDefOf(type) || {};
 pendingEquipAsks = pendingEquipAsks.concat(newEquips);
 var order = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
 var best = 'N';
 results.forEach(function (r) { if (order[rarityOf(r.item)] > order[best]) best = rarityOf(r.item); });
 var title = best === 'UR' ? 'UR降臨！！！' : best === 'SSR' ? 'SSR降臨！！！' : best === 'SR' ? 'SRゲット！！' : 'ガチャ結果';
 var starCount = { N: 1, R: 2, SR: 3, SSR: 4, UR: 5 };
 var left = ticketsOf(type);
 var subLabel = type === 'rare' ? (ticketsUsed * 10) + '連・SSR以上3つ以上確定' : (ticketsUsed + '回');
 var againN = type === 'rare' ? 1 : Math.min(left, 10);
 var againLabel = type === 'rare' ? 'もう1枚（10連）引く' : ('もう' + againN + '回引く');
 openModal('<div class="gacha-res-count tkg-res-count ' + (type === 'rare' ? 'rare' : 'normal') + '">' +
   ticketIconOf(type, 36) + '<span>' + esc(def.name || 'チケットガチャ') + '・' + subLabel + 'の結果</span></div>' +
  '<h2 class="gacha-result-title ' + best.toLowerCase() + '">' + title + '</h2>' +
  '<div class="gacha-results' + (results.length === 1 ? ' single' : (results.length > 10 ? ' many' : '')) + '">' +
  results.map(function (r, i) {
   var stars = '';
   for (var si = 0; si < starCount[rarityOf(r.item)]; si++) stars += ico('star', 13);
   return '<div class="result-card" style="background:' + RARITY_GRAD[rarityOf(r.item)] + ';animation-delay:' + (Math.min(i, 24) * 0.055) + 's">' +
    (r.isNew ? '<span class="new-badge">NEW!</span>' : '') +
    '<div class="rc-ico">' + previewIconOnly(r.cat, r.item) + '</div>' +
    '<div class="rc-stars">' + stars + '</div>' +
    '<div>' + rarityBadge(r.item) + '</div>' +
    '<div class="rc-name">' + esc(r.item.name) + '</div>' +
    '<div class="muted" style="color:rgba(255,255,255,.9);font-weight:800">' + esc(gachaResultCatLabel(r)) + '</div>' +
    (r.itemGain ? '<div class="dup">アイテム +1個</div>' : '') +
    (r.dupCoin ? '<div class="dup">ダブり → コイン+' + fmt(r.dupCoin) + '</div>' : '') +
    '</div>';
  }).join('') + '</div>' +
  
  '<div class="actions gacha-result-actions tkg-res-actions">' +
  (left > 0 ? '<button class="btn" data-act="ticket-pull" data-arg="' + type + ':' + againN + '">' + againLabel + '（残り' + left + '枚）</button>'
            : '<div class="tkg-empty-note">' + ico('ticket', 16) + 'チケットがなくなったよ。ブロパスで集めよう！</div>') +
  '<button class="btn cream" data-act="gacha-close">閉じる</button>' +
  '<button class="btn outline" data-act="gacha-to-shop">コレクションで確認する</button></div>',
  { wide: true, sticky: true, onClose: function () {
   var queue = pendingEquipAsks; pendingEquipAsks = [];
   queueEquipAsk(queue, function () { if (screen === 'gacha') show('gacha'); });
   if (!queue.length && screen === 'gacha') show('gacha');
  } });
}
function renderGacha() {
 var list = sortedBanners();
 if (!list.length) return topbar('ガチャ') + '<div class="card">ガチャは準備中だよ</div>';
 if (gachaTab === 'ticket') return renderTicketGacha();
 var selected = null;
 list.forEach(function (e) { if (String(e.b.id) === String(selectedBannerId)) selected = e; });
 if (!selected) selected = list[0];
 selectedBannerId = selected.b.id;
 var b = selected.b, state = selected.state, kind = selected.kind;
 var rates = bannerRates(b);
 var cost1 = bannerCost(b, 1), cost10 = bannerCost(b, 10);
 var bulk = gachaBulkInfo(b, kind);
 var free = cost1.coin === 0 && cost1.gem === 0;
 var kickers = { standard: 'コインで引ける基本ガチャ', high: 'エメラルドで引ける高レアガチャ', level: 'レベルでレア率アップ！',
  ur3: 'URが3つ確定する特別ガチャ', urKakutei: 'URが確定で当たる超・高額ガチャ', daily: '毎日引けるお手軽ガチャ', weekly: '週に一度のお楽しみ',
  weekend: '土日だけの限定ガチャ', holiday: '祝日だけの特別ガチャ', seasonal: '季節限定ピックアップ開催中',
  missionDaily: 'デイリーミッション全クリアのごほうび', missionWeekly: 'ウィークリーミッション全クリアのごほうび' };
 var kicker = kickers[kind] || state.label;
 if (kind === 'daily') kicker = '1日1回・10連のみ';
 else if (kind === 'weekly') kicker = '週1回・10連のみ';
 else if (kind === 'level') kicker = 'Lv'+ P.level + '専用レート';
 else if (kind === 'ur3') kicker = '10連でUR3つ確定！';
 else if (kind === 'urKakutei') kicker = '10連でUR3つ確定！コイン＋エメラルド消費';
 else if (kind === 'seasonal') kicker = b.kicker || (SEASON_LABELS[activeSeason()] + 'の季節限定ピックアップ開催中');
 else if (kind === 'missionDaily') kicker = 'デイリーミッション全クリア報酬・無料10連';
 else if (kind === 'missionWeekly') kicker = 'ウィークリーミッション全クリア報酬・無料10連';
 if (state.progress && kind !== 'missionDaily' && kind !== 'missionWeekly') kicker += '（' + state.progress + '）';
 var heroDesc = b.desc || b.description || 'キャラ（スキン）やアイテムが当たるよ！';
 if (kind === 'level') {
  var nextLv = P.level < 5 ? 5 : P.level < 10 ? 10 : P.level < 20 ? 20 : P.level < 50 ? 50 : null;
  heroDesc = 'キミのレベルに合わせてレア率が上がるガチャ！今はLv'+ P.level + 'レート' +
   (nextLv ? '、Lv'+ nextLv + 'になるともっと豪華になるよ。' : '、最高ランクの豪華レートだよ。');
 }
 function rateText(r) { return rates[r].toFixed(2).replace(/\.?0+$/, '') + '%'; }
 var isRare = !!RARE_KINDS[kind];
 var bannerSeason = kind === 'seasonal' ? activeSeason() : '';
 var seasonClass = bannerSeason ? ' season-'+ bannerSeason : '';
 var html = topbar(ico('sparkle', 27) + 'ガチャ');
 html += gachaTabsHTML();
 html += '<div class="gacha-layout"><div class="gacha-main">';
 html += '<div class="banner-hero kind-'+ kind + (isRare ? ' rare-stage' : '') + seasonClass + '" style="--banner-grad:'+ esc(bannerGrad(b)) + '">'+
  seasonParticleHTML(bannerSeason) +
  '<span class="hero-sparkles" aria-hidden="true"></span>'+
  (isRare ? '<span class="hero-aura" aria-hidden="true"></span><span class="hero-sheen" aria-hidden="true"></span><span class="hero-rare-badge">'+ ico('sparkle', 15) + 'レア確定級</span>' : '') +
  (kind === 'level' ? '<span class="level-hero-badge">Lv'+ P.level + '</span>' : '') +
  '<div class="b-kicker">'+ esc(kicker) + '</div>'+
  '<div class="b-name">'+ esc(b.name) + '</div>'+
  '<div class="b-desc">'+ esc(heroDesc) + '</div>'+
  '<div class="b-pity-line">SSR以上確定まであと'+ Math.max(0, 50 - P.gacha.pity) + '連・10連はR以上1個確定</div>'+
  pickupHTML(b) +
  gachaGoalBarHTML(b, kind) +
  (kind === 'level' ? levelRatePanelHTML(b) : '') +
  '<div class="pity-panel"><div class="pp-head"><span>天井（全ガチャ共通）</span><span>'+ P.gacha.pity + '/ 50連</span></div>'+
  '<div class="progress"><i style="width:'+ clamp(P.gacha.pity / 50 * 100, 0, 100) + '%"></i></div>'+
  '<div class="rate-pills">'+ ['N', 'R', 'SR', 'SSR', 'UR'].map(function (r) {
   return '<span class="rate-pill '+ r + '">'+ r + ' '+ rateText(r) + '</span>';
  }).join('') + '</div>'+
  '<div class="pity-total"><span>通算'+ fmt(P.gacha.totalPulls) + '連</span></div></div>';
 var onceKind = (kind === 'daily' || kind === 'weekly' || kind === 'missionDaily' || kind === 'missionWeekly' || b.costType === 'ten');
 if (!state.canPull) {
  html += '<div class="gacha-locked">'+ ico('lock', 20) + '<span>'+ esc(state.label) + (state.progress ? '（'+ state.progress + '）' : '') + '</span></div>';
  if (kind === 'missionDaily' || kind === 'missionWeekly') {
   html += '<button class="gacha-pull-btn ten wide" data-act="nav" data-arg="missions"><span class="gp-title">ミッションをクリアしに行く！</span></button>';
  }
  html += '</div>';
 } else if (onceKind) {
  var tenLimitedOnce = (kind === 'daily' || kind === 'weekly' || kind === 'missionDaily' || kind === 'missionWeekly');
  var bulkTitleOnce = bulk.count > 0 ? ('持ってる分全部（' + bulk.count + '連）') : '持ってる分全部（0連）';
  var bulkBtnOnce = tenLimitedOnce ? '' :
   '<button class="gacha-pull-btn bulk" data-act="gacha-pull" data-arg="' + bulk.count + '"' + (bulk.count <= 0 ? ' disabled' : '') + '>' +
    '<span class="gp-title">' + bulkTitleOnce + '</span>' +
    '<span class="gp-cost">' + (bulk.count > 0 ? (costHTML(bulk.cost) + (bulk.capped ? '・上限' + GACHA_BULK_CAP + '連' : '')) : 'コイン・エメラルドが足りないよ') + '</span></button>';
  html += '<div class="gacha-actions' + (tenLimitedOnce ? '' : ' has-bulk') + '"><button class="gacha-pull-btn ten' + (tenLimitedOnce ? ' wide' : '') + '" data-act="gacha-pull" data-arg="10">'+
   tenSparkleHTML() +
   '<span class="gp-title">10連ガチャ！</span><span class="gp-cost">'+ costHTML(cost10) + '・R以上1個確定</span></button>' + bulkBtnOnce + '</div>' +
   gachaOptionsHTML(true, kind) + '</div>';
 } else {
  var tenNote = (kind === 'urKakutei' || kind === 'ur3') ? 'UR3つ確定！' : 'R以上1個確定';
  var singleNote = (kind === 'urKakutei') ? 'UR確定' : '';
  var bulkTitle = bulk.count > 0 ? ('持ってる分全部（' + bulk.count + '連）') : '持ってる分全部（0連）';
  html += '<div class="gacha-actions has-bulk">'+
   '<button class="gacha-pull-btn single" data-act="gacha-pull" data-arg="1">'+
   '<span class="gp-title">1回ガチャ</span><span class="gp-cost">'+ costHTML(cost1) + '</span>'+
   (singleNote ? '<span class="gp-cost ur-note">'+ singleNote + '</span>' : '') + '</button>'+
   '<button class="gacha-pull-btn ten' + (kind === 'urKakutei' ? ' ur-kakutei-btn' : '') + '" data-act="gacha-pull" data-arg="10">'+
   tenSparkleHTML() +
   '<span class="gp-title">10連ガチャ！</span><span class="gp-cost">'+ costHTML(cost10) + '</span>'+
   '<span class="gp-cost ur-note">'+ tenNote + '</span></button>'+
   '<button class="gacha-pull-btn bulk" data-act="gacha-pull" data-arg="' + bulk.count + '"' + (bulk.count <= 0 ? ' disabled' : '') + '>'+
   '<span class="gp-title">' + bulkTitle + '</span>' +
   '<span class="gp-cost">' + (bulk.count > 0 ? (costHTML(bulk.cost) + (bulk.capped ? '・上限' + GACHA_BULK_CAP + '連' : '')) : 'コイン・エメラルドが足りないよ') + '</span></button></div>' +
   gachaOptionsHTML(true, kind) + '</div>';
 }
 html += '<p class="gacha-note">'+ esc(gachaFooterNote(kind)) + '</p>';
 html += '</div>';
 var groupHeads = { anytime: 'いつでも引ける', limited: '開催中・限定', waiting: '開催待ち', finished: '終わった'};
 html += '<div class="banner-list">';
 var lastGroup = null;
 list.forEach(function (e) {
  if (e.state.group !== lastGroup) {
   html += '<div class="banner-group-head">'+ groupHeads[e.state.group] + '</div>';
   lastGroup = e.state.group;
  }
  var c10 = bannerCost(e.b, 10);
  var isFree = c10.coin === 0 && c10.gem === 0;
  var badge = '';
  if (e.kind === 'high') badge = '高レア率';
  else if (e.kind === 'level') badge = 'Lv'+ P.level;
  else if (e.kind === 'ur3') badge = 'UR3確定！';
  else if (e.kind === 'urKakutei') badge = 'UR3つ確定！';
  else if (e.kind === 'daily') badge = '1日1回';
  else if (e.kind === 'weekly') badge = '週1回';
  else if (e.kind === 'weekend') badge = '土日限定';
  else if (e.kind === 'holiday') badge = '祝日限定';
  else if (e.kind === 'seasonal') badge = '季節限定';
  else if (e.kind === 'missionDaily' || e.kind === 'missionWeekly') badge = '無料';
  else if (e.state.group === 'limited') badge = '限定';
  var sub = isFree ? '無料': costText(c10) + '・10連';
  if (e.state.group === 'waiting'|| e.state.group === 'finished') sub = e.state.label + (e.state.progress ? '（'+ e.state.progress + '）': '');
  else if (e.state.progress) sub += '（'+ e.state.progress + '）';
  html += '<button class="banner-item kind-'+ e.kind + (RARE_KINDS[e.kind] ? ' rare-fx' : '') +
   (String(e.b.id) === String(selectedBannerId) ? ' selected': '') +
   (e.state.canPull ? '': ' dim') + '" style="background:'+ esc(bannerGrad(e.b)) + '" data-act="gacha-select" data-arg="'+ esc(e.b.id) + '">'+
   (RARE_KINDS[e.kind] ? '<span class="bn-aura" aria-hidden="true"></span><span class="bn-sheen" aria-hidden="true"></span>' : '') +
   '<span class="bn-watermark" aria-hidden="true">'+ ico(e.b.icon || 'dice', 92) + '</span>'+
   '<div class="bn-row"><span class="bn-ico">'+ ico(e.b.icon || 'dice', 26) + '</span>'+
   '<span><span class="bn">'+ esc(e.b.name) + '</span><div class="bs">'+ esc(sub) + '</div></span></div>'+
   (String(e.b.id) === String(selectedBannerId) ? '<div class="sel-mark">'+ ico('play', 13) + '選択中</div>': '') +
   (badge ? '<span class="bn-badge">'+ esc(badge) + '</span>': '') +
   '</button>';
 });
 html += '</div></div>';
 return html;
}
function rollRarity(rates) {
 var roll = Math.random() * 100, acc = 0;
 var order = ['UR', 'SSR', 'SR', 'R', 'N'];
 for (var i = 0; i < order.length; i++) {
  acc += rates[order[i]];
  if (roll < acc) return order[i];
 }
 return 'N';
}
function gachaPool(rarity, banner) {
 var pool = [];
 CATS.forEach(function (c) {
  catItems(c.key).forEach(function (item) {
   if (!item.passOnly && rarityOf(item) === rarity) pool.push({ cat: c.key, item: item });
  });
 });
 arr(D.ITEMS).forEach(function (item) {
  if (!item.passOnly && rarityOf(item) === rarity) pool.push({ cat: 'item', item: item });
 });
 /* v46: 所持キャラの解放済みスロットの未解放「強化パーツ」も同じレア度プールに追加（バフィーは入らない） */
 try {
  charUpgradeCandidates().forEach(function (desc) {
   if (desc.rarity === rarity) pool.push({ cat: 'upgrade', item: charUpgradePseudoItem(desc) });
  });
 } catch (eUpPool) { /* noop */ }
 return pool;
}
/* v51: 図鑑完成率の節目報酬（15%ごと）— チケット・コイン・エメラルド消費ゼロで本物の10連演出を回す */
function pullFreeBannerGacha(bannerId, count, pct, isLastPart) {
 var b = bannerById(bannerId) || bannerById('gacha_standard') || arr(D.GACHA_BANNERS)[0];
 if (!b) return false;
 var countN = Math.max(1, Math.min(GACHA_BULK_CAP || 20, Math.floor(Number(count) || 10)));
 var rates = bannerRates(b);
 var results = [];
 var pickupIds = arr(b.pickup).map(function (p) { return String(p && p.id != null ? p.id : p); });
 var urSlots = {};
 if (b.guaranteedUR) {
  var allIdx = [];
  for (var gi = 0; gi < countN; gi++) allIdx.push(gi);
  var idxs = shuffle(allIdx);
  var per10 = Number(b.guaranteedUR) || 0;
  var forcedN = countN < 10 ? Math.min(countN, Math.max(1, per10)) : Math.min(countN, Math.round(per10 * countN / 10));
  for (var u = 0; u < forcedN; u++) urSlots[idxs[u]] = true;
 }
 for (var i = 0; i < countN; i++) {
  var rarity, chosen = null;
  if (urSlots[i]) rarity = 'UR';
  else {
   var isLastOf10 = (i % 10) === 9;
   if (isLastOf10) {
    var r = Math.random() * 100;
    var urCut = rates.UR > 0 ? 1 : 0;
    rarity = r < urCut ? 'UR' : r < urCut + 9 ? 'SSR' : 'SR';
   } else rarity = rollRarity(rates);
  }
  var pool = gachaPool(rarity, b);
  if (!pool.length) pool = gachaPool('N', b);
  if (!chosen && pickupIds.length && Math.random() < 0.5) {
   var pickupPool = pool.filter(function (p) { return pickupIds.indexOf(String(p.item.id)) >= 0; });
   if (pickupPool.length) chosen = pick(pickupPool);
  }
  if (!chosen) chosen = pick(pool);
  results.push(chosen);
 }
 var applied = applyGachaResults(results);
 track('gachaPulls', countN);
 P.gacha.totalPulls += countN;
 gainExp(countN * 2);
 save();
 var kind = bannerKind(b);
 var perfOpts = (kind === 'urKakutei' || b.guaranteedUR) ? { urKakutei: true } : null;
 var afterClose = function () {
  if (!isLastPart) {
   try { if (typeof window.BB_FEATURES_REOPEN_MILESTONE === 'function') window.BB_FEATURES_REOPEN_MILESTONE(pct); } catch (eRm) { /* noop */ }
  }
 };
 if (P.settings && P.settings.gachaSkip) {
  setTimeout(function () { showGachaResults(b, countN, applied.resultInfos, applied.newEquips, afterClose); }, 60);
 } else {
  gachaPerformance(applied.resultInfos, function () {
   showGachaResults(b, countN, applied.resultInfos, applied.newEquips, afterClose);
  }, 0, perfOpts);
 }
 return true;
}
function runCollectionMilestoneGacha(pct, bannerId, pulls, isLastPart) {
 try { closeModal(true); } catch (e0) { /* noop */ }
 try { if (typeof window.BB_FEATURES_CLOSE_MODAL === 'function') window.BB_FEATURES_CLOSE_MODAL(); } catch (e1) { /* noop */ }
 try { audioCall('uiConfirm'); } catch (e2) { /* noop */ }
 return pullFreeBannerGacha(bannerId || 'gacha_standard', pulls || 10, Number(pct) || 0, !!isLastPart);
}
function pullGacha(count) {
 var list = sortedBanners();
 var entry = null;
 list.forEach(function (e) { if (String(e.b.id) === String(selectedBannerId)) entry = e; });
 if (!entry || !entry.state.canPull) { toast('今は引けないよ'); audioCall('error'); return; }
 var b = entry.b;
 var kind0 = bannerKind(b);
 count = Math.floor(Number(count) || 0);
 if (!(count >= 1) || count > GACHA_BULK_CAP) count = Math.min(GACHA_BULK_CAP, Math.max(1, count || 0));
 var tenLimitedOnce = (kind0 === 'daily' || kind0 === 'weekly' || kind0 === 'missionDaily' || kind0 === 'missionWeekly');
 if ((tenLimitedOnce && count !== 10) || (b.costType === 'ten' && (count % 10) !== 0)) {
  toast('このガチャは10連専用だよ'); audioCall('error'); return;
 }
 if (count < 1) { toast('引ける回数がないよ'); audioCall('error'); return; }
 var cost = bannerCost(b, count);
 if (!canAfford(cost)) {
  toast(lackMessage(cost).replace('購入できません', 'ガチャできません'));
  audioCall('error');
  return;
 }
 spend(cost);
 gachaPunchFx();
 var rates = bannerRates(b);
 var results = [];
 var pickupIds = arr(b.pickup).map(function (p) { return String(p && p.id != null ? p.id : p); });
 /* v37: 狙いスキン（指定したレア度が当選したとき約75%で狙いスキン／天井到達時は確定） */
 var goal = gachaGoalInfo(b, kind0);
 var goalItem = (goal && goal.item && goal.available) ? goal.item : null;
 var goalRar = goalItem ? goal.rarity : '';
 var urSlots = {};
 if (b.guaranteedUR) {
  var allIdx = [];
  for (var gi = 0; gi < count; gi++) allIdx.push(gi);
  var idxs = shuffle(allIdx);
  var per10 = Number(b.guaranteedUR) || 0;
  var forcedN = count < 10 ? Math.min(count, Math.max(1, per10)) : Math.min(count, Math.round(per10 * count / 10));
  for (var u = 0; u < forcedN; u++) urSlots[idxs[u]] = true;
 }
 for (var i = 0; i < count; i++) {
  var rarity;
  var chosen = null;
  var goalForced = false;
  if (urSlots[i]) {
   rarity = 'UR';
   if (goalItem && goalRar === 'UR') { chosen = { cat: 'skin', item: goalItem }; goalForced = true; }
  } else {
  var isLastOf10 = (i % 10) === 9; /* 10連ごとの最後の1枠はR以上確定 */
  var noUR = !(rates.UR >0); /* デイリー等URなしバナーでは確定枠・天井でもURを出さない */
  var isPityPull = (P.gacha.pity + 1 >= 50);
  if (isPityPull) {
   rarity = (!noUR && Math.random() < 0.1) ? 'UR': 'SSR';
  } else if (isLastOf10) {
   var r = Math.random() * 100;
   var urCut = noUR ? 0 : 1;
   rarity = r < urCut ? 'UR': r < urCut + 9 ? 'SSR': 'SR';
  } else {
   rarity = rollRarity(rates);
  }
  /* 天井到達時は狙いスキンが確定（そのレア度がこのガチャで排出される場合） */
  if (isPityPull && goalItem) { rarity = goalRar; chosen = { cat: 'skin', item: goalItem }; goalForced = true; }
  }
  if (rarity === 'SSR'|| rarity === 'UR') P.gacha.pity = 0;
  else P.gacha.pity++;
  var pool = gachaPool(rarity, b);
  if (!pool.length) pool = gachaPool('N', b);
  if (!chosen && goalItem && rarity === goalRar) {
   var goalPool = pool.filter(function (p) { return p.cat === 'skin' && String(p.item.id) === String(goalItem.id); });
   if (goalPool.length && Math.random() < 0.75) { chosen = goalPool[0]; goalForced = true; }
  }
  if (!chosen && pickupIds.length && Math.random() < 0.5) {
   var pickupPool = pool.filter(function (p) { return pickupIds.indexOf(String(p.item.id)) >= 0; });
   if (pickupPool.length) chosen = pick(pickupPool);
  }
  if (!chosen) chosen = pick(pool);
  results.push(chosen);
 }
 /* 付与（v41: チケットガチャと共通のヘルパーへ） */
 var applied = applyGachaResults(results);
 var resultInfos = applied.resultInfos, newEquips = applied.newEquips;
 track('gachaPulls', count);
 P.gacha.totalPulls += count;
 var kind = bannerKind(b);
 if (kind === 'daily'|| kind === 'missionDaily') P.gacha.lastPull[b.id] = todayStr();
 if (kind === 'weekly'|| kind === 'missionWeekly') P.gacha.lastPullWeek[b.id] = weekKey();
 gainExp(count * 2);
 save();
 if (P.settings.gachaSkip) {
  /* 演出スキップ: 結果だけすぐ見せる */
  setTimeout(function () { showGachaResults(b, count, resultInfos, newEquips); }, 60);
 } else {
  var perfOpts = (kind === 'urKakutei') ? { urKakutei: true } : null;
  gachaPerformance(resultInfos, function () {
   showGachaResults(b, count, resultInfos, newEquips);
  }, 0, perfOpts);
 }
}
/* ---- ガチャ演出用の図形ヘルパー（SVG・CSSのみ／絵文字なし） ---- *//* ---- ガチャ演出用の図形ヘルパー（SVG・CSSのみ／絵文字なし） ---- */
function gfxStarPoints(cx, cy, rOuter, rInner, points) {
 var out = [];
 for (var i = 0; i < points * 2; i++) {
  var rr = i % 2 === 0 ? rOuter : rInner;
  var a = (Math.PI / points) * i - Math.PI / 2;
  out.push((cx + Math.cos(a) * rr).toFixed(1) + ',' + (cy + Math.sin(a) * rr).toFixed(1));
 }
 return out.join(' ');
}

/* ==================================================================
   ガチャ演出: カオスドロップ（連打でパワーアップ→開封）
   星型シルエット・不敵な目・ニヤリ口・グリッチノイズ・稲妻・
   レア度ごとのオーラ／ヒビ割れ／爆発開封を SVG + CSS だけで描く。
   ================================================================== */
var CHAOS_PAL = {
 N:  ['#8fa2bd', '#26324a', '#dfeaff'],
 R:  ['#4fc3f7', '#0d3e6b', '#dcf6ff'],
 SR: ['#c07bff', '#341263', '#f4dcff'],
 SSR:['#ffcb3f', '#7a2f00', '#fff4bd'],
 UR: ['#ff5f6d', '#43064f', '#ffe98a']
};
function chaosDropSVG() {
 var star = gfxStarPoints(100, 100, 90, 42, 5);
 var inner = gfxStarPoints(100, 100, 74, 34, 5);
 var shine = gfxStarPoints(100, 100, 66, 30, 5);
 /* 虹色プリズムの面（中心から外へ向かう6枚） */
 var facets = '';
 for (var i = 0; i < 6; i++) {
  var a1 = (Math.PI / 3) * i - Math.PI / 2;
  var a2 = a1 + Math.PI / 3;
  var x1 = (100 + Math.cos(a1) * 96).toFixed(1), y1 = (100 + Math.sin(a1) * 96).toFixed(1);
  var x2 = (100 + Math.cos(a2) * 96).toFixed(1), y2 = (100 + Math.sin(a2) * 96).toFixed(1);
  facets += '<polygon class="cd-facet f' + i + '" points="100,100 ' + x1 + ',' + y1 + ' ' + x2 + ',' + y2 + '"/>';
 }
 /* 光の帯（放射状の線） */
 var rays = '';
 for (var k = 0; k < 16; k++) {
  var ra = (Math.PI * 2 / 16) * k;
  var rx = (100 + Math.cos(ra) * 128).toFixed(1), ry = (100 + Math.sin(ra) * 128).toFixed(1);
  rays += '<line class="cd-ray r' + k + '" x1="100" y1="100" x2="' + rx + '" y2="' + ry + '"/>';
 }
 return '<svg class="cd-svg" viewBox="0 0 200 200" aria-hidden="true">' +
  '<defs>' +
   '<linearGradient id="cdGrad" x1="0.2" y1="0" x2="0.6" y2="1">' +
    '<stop offset="0" class="cd-s1"/>' +
    '<stop offset="0.42" class="cd-s2"/>' +
    '<stop offset="1" class="cd-s3"/>' +
   '</linearGradient>' +
   '<radialGradient id="cdAura" cx="0.5" cy="0.46" r="0.56">' +
    '<stop offset="0" class="cd-a1"/>' +
    '<stop offset="0.55" class="cd-a2"/>' +
    '<stop offset="1" class="cd-a3"/>' +
   '</radialGradient>' +
   '<radialGradient id="cdRain" cx="0.5" cy="0.42" r="0.6">' +
    '<stop offset="0" stop-color="#ffffff"/>' +
    '<stop offset="0.35" stop-color="#fff0a8"/>' +
    '<stop offset="0.55" stop-color="#ff7ad9"/>' +
    '<stop offset="0.75" stop-color="#7a5cff"/>' +
    '<stop offset="1" stop-color="#3ad7ff"/>' +
   '</radialGradient>' +
  '</defs>' +
  '<circle cx="100" cy="100" r="97" fill="url(#cdAura)" class="cd-svg-aura"/>' +
  '<g class="cd-rays">' + rays + '</g>' +
  '<polygon points="' + star + '" class="cd-star"/>' +
  '<g class="cd-facets">' + facets + '</g>' +
  '<polygon points="' + star + '" class="cd-star-edge"/>' +
  '<polygon points="' + inner + '" class="cd-star-in"/>' +
  '<polygon points="' + shine + '" class="cd-star-shine"/>' +
  '<circle cx="100" cy="100" r="30" class="cd-core"/>' +
  '<circle cx="100" cy="100" r="13" class="cd-core-in"/>' +
  '<g class="cd-sparks">' +
   '<circle cx="100" cy="30" r="3.4"/><circle cx="164" cy="120" r="2.6"/>' +
   '<circle cx="40" cy="132" r="2.8"/><circle cx="132" cy="58" r="2.2"/>' +
   '<circle cx="66" cy="60" r="2"/><circle cx="100" cy="172" r="2.4"/>' +
  '</g>' +
  '<g class="cd-cracks">' +
   '<path d="M100 12 L91 44 L105 54 L92 84"/>' +
   '<path d="M190 76 L156 91 L167 103 L137 117"/>' +
   '<path d="M14 94 L45 103 L37 117 L66 129"/>' +
   '<path d="M104 188 L95 156 L108 146 L97 122"/>' +
  '</g>' +
 '</svg>';
}
function chaosBoltHTML() {
 var bolts = [
  ['M104 -10 L84 34 L114 44 L80 96 L108 104 L74 156 L98 162 L68 210', '-22deg', '0s', 1],
  ['M96 -10 L118 32 L88 42 L122 94 L94 102 L128 154 L104 160 L134 210', '20deg', '.14s', .82],
  ['M100 -10 L74 38 L108 50 L70 100 L102 108 L64 158 L94 164 L58 210', '-140deg', '.28s', .68]
 ];
 var out = '';
 for (var i = 0; i < bolts.length; i++) {
  out += '<svg style="--a:' + bolts[i][1] + ';--d:' + bolts[i][2] + ';--o:' + bolts[i][3] + '" viewBox="0 0 200 220" preserveAspectRatio="none">' +
   '<path d="' + bolts[i][0] + '"/></svg>';
 }
 return out;
}
function chaosShardHTML(n) {
 var rnd = mulberry(0x51ed2b);
 var out = '';
 for (var i = 0; i < n; i++) {
  out += '<i style="--a:' + Math.round(rnd() * 360) + 'deg;--r:' + Math.round(120 + rnd() * 240) +
   'px;--d:' + (rnd() * 0.18).toFixed(2) + 's;--s:' + (0.6 + rnd() * 0.9).toFixed(2) + '"></i>';
 }
 return out;
}
/* ==================================================================
   UR確定ガチャ専用の超ド派手演出（UR3つ確定）
   カオスドロップのチャージをベースに、解放後は
   虹色オーロラ・光の柱・衝撃波・雷・画面シェイク・金/虹パーティクル大爆発・
   URカードの連続リビールを畳みかける。絵文字なし・SVGとCSSとWebAudioのみ。
   ================================================================== */
function urKakuteiEmbersHTML(n) {
 var rnd = mulberry(0x0b51de);
 var cols = ['#ffd83d', '#ff8a3d', '#ff5f6d', '#ff7ad9', '#7a5cff', '#3ad7ff', '#7be495'];
 var out = '';
 for (var i = 0; i < n; i++) {
  out += '<i style="--x:' + Math.round(rnd() * 100) + '%;--d:' + (rnd() * 1.6).toFixed(2) + 's;--s:' + (0.6 + rnd() * 1.1).toFixed(2) + ';--c:' + cols[i % cols.length] + '"></i>';
 }
 return out;
}
function urKakuteiExtraHTML() {
 var rays = '';
 for (var i = 0; i < 12; i++) rays += '<i style="--i:' + i + '"></i>';
 return '<div class="urk-extra" aria-hidden="true">' +
  '<div class="urk-aurora"></div>' +
  '<div class="urk-rainbow-ring r1"></div><div class="urk-rainbow-ring r2"></div><div class="urk-rainbow-ring r3"></div>' +
  '<div class="urk-pillars">' + rays + '</div>' +
  '<div class="urk-embers">' + urKakuteiEmbersHTML(30) + '</div>' +
  '<div class="urk-lightning">' + chaosBoltHTML() + '</div>' +
 '</div>';
}
function urKakuteiCardHTML(r, idx) {
 var rar = rarityOf(r.item);
 var stars = '';
 for (var i = 0; i < 5; i++) stars += ico('star', 18);
 var catLabel = gachaResultCatLabel(r);
 return '<div class="urk-card" data-i="' + idx + '" style="background:' + RARITY_GRAD[rar] + ';--k:' + idx + '">' +
  '<span class="urk-card-shock" aria-hidden="true"></span>' +
  '<span class="urk-card-sheen" aria-hidden="true"></span>' +
  '<span class="urk-card-tag">UR確定</span>' +
  '<div class="urk-card-ico">' + previewIconOnly(r.cat, r.item) + '</div>' +
  '<div class="urk-card-stars">' + stars + '</div>' +
  '<div class="urk-card-name">' + esc(r.item.name) + '</div>' +
  '<div class="urk-card-cat">' + esc(catLabel) + '</div>' +
  '</div>';
}
function urKakuteiRevealHTML(urList) {
 var show = urList.slice(0, 5);
 var cards = show.map(function (r, i) { return urKakuteiCardHTML(r, i); }).join('');
 return '<div class="urk-finale" aria-hidden="true">' +
  '<div class="urk-finale-bg"></div>' +
  '<div class="urk-finale-rays">' + (function () { var s = ''; for (var i = 0; i < 24; i++) s += '<i style="--i:' + i + '"></i>'; return s; })() + '</div>' +
  '<div class="urk-finale-rings"><i></i><i></i><i></i><i></i></div>' +
  '<div class="urk-finale-bolts">' + chaosBoltHTML() + '</div>' +
  '<div class="urk-finale-sparks">' + chaosShardHTML(56) + '</div>' +
  '<div class="urk-title"><span class="urk-title-main">' + (show.length >= 2 ? ('UR ' + show.length + '連 降臨！') : 'UR 降臨！') + '</span><span class="urk-title-sub">確定演出・全力開放</span></div>' +
  '<div class="urk-cards count-' + show.length + '">' + cards + '</div>' +
  '<div class="urk-banner">' + ico('crown_royal', 26) + '<span>UR確定ガチャ・UR3つ確定</span></div>' +
  '</div>';
}
function rareTicketCardHTML(r, idx) {
 var rar = rarityOf(r.item);
 var stars = '';
 for (var i = 0; i < 5; i++) stars += ico('star', 18);
 var catLabel = gachaResultCatLabel(r);
 return '<div class="urk-card rare-card" data-i="' + idx + '" style="background:' + RARITY_GRAD[rar] + ';--k:' + idx + '">' +
  '<span class="urk-card-shock" aria-hidden="true"></span>' +
  '<span class="urk-card-sheen" aria-hidden="true"></span>' +
  '<span class="urk-card-tag">' + esc(rar) + '確定</span>' +
  '<div class="urk-card-ico">' + previewIconOnly(r.cat, r.item) + '</div>' +
  '<div class="urk-card-stars">' + stars + '</div>' +
  '<div class="urk-card-name">' + esc(r.item.name) + '</div>' +
  '<div class="urk-card-cat">' + esc(catLabel) + '</div>' +
  '</div>';
}
function rareTicketRevealHTML(list) {
 var show = list.slice(0, 6);
 var cards = show.map(function (r, i) { return rareTicketCardHTML(r, i); }).join('');
 var urN = list.filter(function (r) { return rarityOf(r.item) === 'UR'; }).length;
 return '<div class="urk-finale rare-finale" aria-hidden="true">' +
  '<div class="urk-finale-bg"></div>' +
  '<div class="urk-finale-rays">' + (function () { var s = ''; for (var i = 0; i < 24; i++) s += '<i style="--i:' + i + '"></i>'; return s; })() + '</div>' +
  '<div class="urk-finale-rings"><i></i><i></i><i></i><i></i></div>' +
  '<div class="urk-finale-bolts">' + chaosBoltHTML() + '</div>' +
  '<div class="urk-finale-sparks">' + chaosShardHTML(64) + '</div>' +
  '<div class="urk-title"><span class="urk-title-main">SSR以上 ' + show.length + '連 降臨！</span><span class="urk-title-sub">レアガチャチケット・SSR以上3つ以上確定' + (urN ? '・UR ' + urN + 'つ' : '') + '</span></div>' +
  '<div class="urk-cards count-' + show.length + '">' + cards + '</div>' +
  '<div class="urk-banner">' + ico('crown_royal', 26) + '<span>レアガチャチケット・虹色の大連勝</span></div>' +
  '</div>';
}
function chaosDropPerformance(results, onDone, holdAtMs, opts) {
 opts = opts || {};
 var order = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
 var best = 'N';
 results.forEach(function (r) { if (r && order[rarityOf(r.item)] > order[best]) best = rarityOf(r.item); });
 var urList = [];
 if (opts.urKakutei) results.forEach(function (r) { if (r && rarityOf(r.item) === 'UR') urList.push(r); });
 var urKakutei = !!(opts.urKakutei && urList.length);
 /* v41: レアガチャチケット（SSR以上3つ以上確定）は虹色の大団円リビール */
 var rareHighList = [];
 if (opts.rareTicket) results.forEach(function (r) { if (r && (rarityOf(r.item) === 'SSR' || rarityOf(r.item) === 'UR')) rareHighList.push(r); });
 var rareFinale = !!(opts.rareTicket && rareHighList.length >= 3);
 var pal = CHAOS_PAL[best] || CHAOS_PAL.N;
 var isHigh = (best === 'SSR' || best === 'UR');
 /* 連打の必要回数（高レアは偽のヒビ割れ→昇格の2段構え） */
 var taps = isHigh ? 16 : best === 'SR' ? 14 : 12;
 var crackAt = Math.max(0.55, (taps - 4) / taps);
 var root = document.createElement('div');
 root.className = 'chaos-fx' + ((urKakutei || rareFinale) ? ' ur-kakutei-fx' : '') + (rareFinale ? ' rare-ticket-fx' : '');
 root.style.setProperty('--cd-1', pal[0]);
 root.style.setProperty('--cd-2', pal[1]);
 root.style.setProperty('--cd-3', pal[2]);
 root.innerHTML =
  '<div class="cd-sky"></div>' +
  '<div class="cd-rainbow" aria-hidden="true"></div>' +
  '<div class="cd-noise" aria-hidden="true"></div>' +
  '<div class="cd-aura" aria-hidden="true"></div>' +
  '<div class="cd-shocks" aria-hidden="true"><i></i><i></i><i></i><i></i></div>' +
  '<div class="cd-bolts" aria-hidden="true">' + chaosBoltHTML() + '</div>' +
  '<div class="cd-prisms" aria-hidden="true">' +
   '<i class="p1"></i><i class="p2"></i><i class="p3"></i><i class="p4"></i><i class="p5"></i><i class="p6"></i></div>' +
  '<div class="cd-stars" aria-hidden="true">' + chaosShardHTML(Math.max(12, Math.round(30 * Math.max(0.6, effectScale())))) + '</div>' +
  (urKakutei ? urKakuteiExtraHTML() : '') +
  '<div class="cd-dropwrap"><div class="cd-drop">' + chaosDropSVG() + '</div><div class="cd-halo" aria-hidden="true"></div></div>' +
  '<div class="cd-panel">' +
   '<div class="cd-rank"><span class="cd-rank-chip">?</span><b>' + (urKakutei ? 'UR確定チャージ' : (rareFinale ? 'レアチケットチャージ' : 'カオスドロップ')) + '</b></div>' +
   '<div class="cd-powerbar"><i></i></div>' +
   '<div class="cd-hint">' + (rareFinale ? '画面を連打してレアチケットを開けよう' : '画面を連打してパワーをためよう') + '</div>' +
   '<div class="cd-count"></div>' +
  '</div>' +
  '<div class="cd-shards" aria-hidden="true"></div>' +
  '<div class="cd-flash" aria-hidden="true"></div>' +
  '<button class="cd-skip" type="button">スキップ</button>';
 document.body.appendChild(root);
 audioCall('chaosOpen', best);
 if (urKakutei) audioCall('urKakuteiCharge', 5600);
 audioCall('rainbowCharge', isHigh ? 4600 : 3400);

 var power = 0;
 var lastStage = -1;
 var finished = false;
 var bursted = false;
 var urKakuteiStarted = false;
 var urkTimers = [];
 var idleTimer = null;
 var promptTimer = null;
 var powerBar = $('.cd-powerbar i', root);
 var hintEl = $('.cd-hint', root);
 var rankChip = $('.cd-rank-chip', root);
 var countEl = $('.cd-count', root);
 var RANKS = ['N', 'R', 'SR', 'SSR', 'UR'];

 function paint() {
  var pct = Math.round(power * 100);
  if (powerBar) powerBar.style.width = pct + '%';
  var dropEl = $('.cd-drop', root);
  if (dropEl) dropEl.style.transform = 'scale(' + (1 + power * 0.24).toFixed(3) + ') rotate(' + (power * 4).toFixed(2) + 'deg)';
  var stage = power >= 1 ? 4 : Math.min(3, Math.floor(power * 4));
  var shown = RANKS[Math.min(4, Math.floor(power * 4.999))];
  if (rankChip && power > 0.2) rankChip.textContent = shown;
  if (stage !== lastStage) {
   lastStage = stage;
   root.setAttribute('data-stage', String(stage));
   if (stage > 0) {
    root.classList.remove('stage-up');
    void root.offsetWidth;
    root.classList.add('stage-up');
    audioCall('rainbowAccel', stage / 4);
    audioCall('prismSparkle', stage >= 2);
    vibrate(stage >= 2 ? [18, 14, 26] : 14);
   }
   if (stage === 0 && power > 0) hintEl.textContent = 'いいぞ、もっと連打！';
   else if (stage === 1) hintEl.textContent = '虹色に光ってきた…！';
   else if (stage === 2) hintEl.textContent = 'プリズムが砕けかけてる！';
   else if (stage === 3) hintEl.textContent = 'あと少し…！';
  }
  if (power >= crackAt) root.classList.add('cracked');
  if (power >= 0.92) { root.classList.add('about-to-burst'); hintEl.textContent = 'はじける…！'; }
  if (countEl) countEl.textContent = '';
 }
 function charge(amount) {
  if (finished || bursted) return;
  var before = power;
  power = Math.min(1, power + amount / taps);
  if (power !== before) {
   audioCall('chaosHit', power);
   vibrate(Math.round(6 + power * 14));
   paint();
  }
  if (power >= 1) burst();
 }
 function burst() {
  if (bursted) return;
  bursted = true;
  audioCall('chaosBurst', best);
  audioCall('rainbowBurst');
  vibrate([0, 30, 40, 30, 90]);
  root.classList.add('burst');
  var shards = $('.cd-shards', root);
  if (shards) shards.innerHTML = chaosShardHTML(Math.round(48 * Math.max(0.6, effectScale())));
  confetti(isHigh ? 110 : best === 'SR' ? 70 : 40);
  setTimeout(function () {
   if (isHigh) { confetti(60); flashScreen(); }
   audioCall('rainbowFanfare', isHigh ? 5 : best === 'SR' ? 4 : 3);
  }, 260);
  setTimeout(function () { flashScreen(); }, 620);
  if (urKakutei || rareFinale) { startUrKakuteiFinale(); return; }
  setTimeout(finish, 900);
 }
 /* UR確定ガチャ専用: バースト後にURカードを3枚連続リビール→大団円 */
 function startUrKakuteiFinale() {
  if (urKakuteiStarted) return;
  urKakuteiStarted = true;
  audioCall('urKakuteiBurst');
  root.classList.add('urk-finale-on');
  var finaleList = urKakutei ? urList : rareHighList;
  var finale = document.createElement('div');
  finale.className = 'urk-finale-wrap';
  finale.innerHTML = urKakutei ? urKakuteiRevealHTML(finaleList) : rareTicketRevealHTML(finaleList);
  root.appendChild(finale);
  vibrate([0, 60, 40, 40, 120, 40, 160]);
  root.classList.add('urk-shake');
  urkTimers.push(setTimeout(function () { root.classList.remove('urk-shake'); }, 1400));
  var cards = (root.querySelectorAll && root.querySelectorAll('.urk-card')) ? root.querySelectorAll('.urk-card') : [];
  var cardCount = cards.length || finaleList.length;
  var next = 0;
  function revealOne() {
   if (finished) return;
   if (next >= cardCount) return;
   var idx = next;
   var card = cards[idx];
   if (card && card.classList) card.classList.add('show');
   audioCall('urKakuteiReveal', idx);
   vibrate(idx === cardCount - 1 ? [40, 30, 120] : [30, 20, 60]);
   confetti(idx === cardCount - 1 ? 160 : 90);
   flashScreen();
   root.classList.remove('urk-shake');
   void root.offsetWidth;
   root.classList.add('urk-shake');
   next++;
   if (next < cardCount) {
    urkTimers.push(setTimeout(function () { root.classList.remove('urk-shake'); }, 500));
    urkTimers.push(setTimeout(revealOne, 820));
   } else {
    urkTimers.push(setTimeout(function () {
     if (finished) return;
     root.classList.add('urk-all-revealed');
     audioCall('urKakuteiFinale');
     confetti(180);
     urkTimers.push(setTimeout(function () { confetti(140); flashScreen(); }, 280));
     flashScreen();
     vibrate([60, 40, 140, 40, 220]);
    }, 520));
    urkTimers.push(setTimeout(function () { finish(); }, 2400));
   }
  }
  urkTimers.push(setTimeout(revealOne, 620));
  /* カード表示中に画面をタップすると次のカードへ早送り（スキップボタンは別に残る） */
  root._urkAdvance = function () { if (!finished && next < cardCount) revealOne(); };
  onCleanup(function () {
   urkTimers.forEach(function (t) { clearTimeout(t); });
   if (finale && finale.remove) finale.remove();
  });
 }
 function finish() {
  if (finished) return;
  finished = true;
  if (idleTimer) clearInterval(idleTimer);
  if (promptTimer) clearInterval(promptTimer);
  urkTimers.forEach(function (t) { clearTimeout(t); });
  document.removeEventListener('keydown', onKey);
  root.classList.add('out');
  setTimeout(function () { if (root.remove) root.remove(); }, 260);
  onDone();
 }
 function onKey(ev) { if (ev.key === 'Escape') finish(); }
 document.addEventListener('keydown', onKey);

 root.addEventListener('pointerdown', function (ev) {
  if (ev.target && ev.target.closest && ev.target.closest('.cd-skip')) return;
  ev.preventDefault();
  if (bursted) { if (root._urkAdvance) root._urkAdvance(); return; }
  charge(1);
 });
 var skipBtn = $('.cd-skip', root);
 if (skipBtn) skipBtn.addEventListener('click', function (ev) { ev.stopPropagation(); finish(); });

 paint();
 /* 連打が止まっても行き止まりにならないよう、しばらく待つと自動でたまり出す */
 if (!(holdAtMs > 0)) {
  var lastPower = 0;
  promptTimer = setInterval(function () {
   if (finished || bursted) { clearInterval(promptTimer); return; }
   if (power !== lastPower) { lastPower = power; return; }
   hintEl.textContent = 'おまかせチャージ中…（連打でもっと速い）';
   charge(0.9);
  }, 900);
 }
 onCleanup(function () { if (root.remove) root.remove(); finished = true; if (promptTimer) clearInterval(promptTimer); });
}
function gachaPerformance(results, onDone, holdAtMs, opts) {
 chaosDropPerformance(results, onDone, holdAtMs, opts);
}

var pendingEquipAsks = [];
function showGachaResults(banner, count, results, newEquips, afterClose) {
 pendingEquipAsks = pendingEquipAsks.concat(newEquips);
 var state = bannerState(banner);
 var cost = bannerCost(banner, count);
 var order = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
 var best = 'N';
 results.forEach(function (r) { if (order[rarityOf(r.item)] > order[best]) best = rarityOf(r.item); });
 var title = best === 'UR' ? 'UR降臨！！！' : best === 'SSR' ? 'SSR降臨！！！' : best === 'SR' ? 'SRゲット！！' : 'ガチャ結果';
 var starCount = { N: 1, R: 2, SR: 3, SSR: 4, UR: 5 };
 openModal('<div class="gacha-res-count">' + (count > 1 ? count + '連ガチャの結果' : '1回ガチャの結果') + '</div>' +
  '<h2 class="gacha-result-title '+ best.toLowerCase() + '">'+ title + '</h2><div class="gacha-results'+ (results.length === 1 ? ' single': (results.length > 10 ? ' many' : '')) + '">'+
  results.map(function (r, i) {
   var stars = '';
   for (var si = 0; si < starCount[rarityOf(r.item)]; si++) stars += ico('star', 13);
   return '<div class="result-card" style="background:'+ RARITY_GRAD[rarityOf(r.item)] + ';animation-delay:'+ (Math.min(i, 24) * 0.055) + 's">'+
    (r.isNew ? '<span class="new-badge">NEW!</span>': '') +
    '<div class="rc-ico">'+ previewIconOnly(r.cat, r.item) + '</div>'+
    '<div class="rc-stars">'+ stars + '</div>'+
    '<div>'+ rarityBadge(r.item) + '</div>'+
    '<div class="rc-name">'+ esc(r.item.name) + '</div>'+
    '<div class="muted" style="color:rgba(255,255,255,.9);font-weight:800">'+ esc(gachaResultCatLabel(r)) + '</div>'+
    (r.itemGain ? '<div class="dup">アイテム +1個</div>': '') +
    (r.dupCoin ? '<div class="dup">ダブり → コイン+'+ fmt(r.dupCoin) + '</div>': '') +
    '</div>';
  }).join('') + '</div>'+
  
  '<div class="actions gacha-result-actions">'+
  (state.canPull ? '<button class="btn" data-act="gacha-again" data-arg="'+ count + '" '+ (canAfford(cost) ? '' : 'disabled') + '>'+ (count === 10 ? 'もう10連ガチャ' : count > 1 ? ('もう' + count + '連ガチャ') : 'もう1回ガチャ') + '（'+ costText(cost) + '）</button>': '') +
  '<button class="btn cream" data-act="gacha-close">閉じる</button>'+
  '<button class="btn outline" data-act="gacha-to-shop">コレクションで確認する</button></div>',
  { wide: true, sticky: true, onClose: function () {
   var queue = pendingEquipAsks; pendingEquipAsks = [];
   queueEquipAsk(queue, function () { if (screen === 'gacha') show('gacha'); });
   if (!queue.length && screen === 'gacha') show('gacha');
   if (typeof afterClose === 'function') { try { afterClose(); } catch (eAc) { /* noop */ } }
  } });
}
function previewIconOnly(cat, item) {
 if (!item) return ico('gift', 44);
 if (cat === 'item') return itemIcon(item, 46);
 if (cat === 'upgrade') {
  var upk = item.upgrade ? item.upgrade.kind : '';
  var upIc = item.icon || (upk === 'hyper' ? 'hyper' : upk === 'star' ? 'star_s' : upk === 'gadget' ? 'gadget_s' : 'gear_d');
  return '<span class="upgrade-prev up-' + esc(upk) + '">' + ico(upIc, 46) + '</span>';
 }
 if (cat === 'skin') {
  var cols = skinPalette9(item);
  var fxd = skinFxOfItem(item);
  var cells = [[0, 0], [1, 0], [0, 1], [1, 1]];
  var s0 = '';
  cells.forEach(function (c, i) {
   var svg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(i, 26, cols, item.id) : '';
   s0 += '<span style="position:absolute;left:'+ (c[0] * 28) + 'px;top:'+ (c[1] * 28) + 'px;width:26px;height:26px">'+ svg + '</span>';
  });
  return '<span class="gacha-skin-prev'+ skinEffectClass(item) +'" data-fx="'+ fxd.fam +'">'+ s0 + '</span>';
 }
 if (item.icon && ICO_NAMES.indexOf(item.icon) >= 0) return ico(item.icon, 46);
 return ico(CAT_BY_KEY[cat] ? CAT_BY_KEY[cat].ico : 'gift', 46);
}
/* ================= コレクション ================= */
/* v27: コレクションの1列／2列表示切替（未設定ならカテゴリの既定に合わせる） */
function collColsMode() {
 var pref = P && P.settings && P.settings.collCols ? String(P.settings.collCols) : '';
 if (pref === '1' || pref === '2') return pref;
 return '2';
}
/* ================= v52: コレクション＋ショップ統合ページの共通部品 =================
   ・PC/スマホとも1ページに「キャラ（全125体）」→「ショップ（クレーン・アイテム・両替）」を上からまとめて表示。
   ・ページ内ジャンプ（キャラへ／ショップへ）はスムーズスクロール。 */
function collJumpTo(target) {
 var id = String(target || '');
 if (id !== 'collSkinSection' && id !== 'shopBuySection') return;
 var el = document.getElementById(id);
 if (!el) return;
 try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
 catch (e) { try { el.scrollIntoView(); } catch (e2) { /* noop */ } }
}
function collSectionHeadHTML(icoName, title, sub) {
 return '<div class="coll-sec-head"><span class="coll-sec-ico">' + ico(icoName, 22) + '</span><b>' + esc(title) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
}
function showShopKeepScroll() {
 var keepY = window.scrollY || 0;
 var sc = document.getElementById('mScroll');
 if (sc) keepY = sc.scrollTop || 0;
 show('shop');
 var sc2 = document.getElementById('mScroll');
 if (sc2) { try { sc2.scrollTop = keepY; } catch (e) { /* noop */ } }
 try { window.scrollTo(0, keepY); } catch (e2) { /* noop */ }
}
/* ================= v52: スマホ専用 コレクション＋ショップ統合画面 =================
   下タブ「コレクション」1ページに、上から キャラ（全125体）→ ショップ（クレーン・アイテム・両替）をまとめて表示。
   ガチャは下タブへ移動したので大きなガチャ誘導バナーは撤去。 */
function renderMobileShop() {
 if (!featureUnlocked('shop')) {
  return topbar(ico('brick', 24) + 'コレクション') + lockCardHTML('shop');
 }
 var html = topbar(ico('brick', 24) + 'コレクション');
 html += '<div class="m-shop-wrap m-coll-page">';
 html += '<div class="m-coll-tools">' +
  '<button type="button" class="m-tool-btn" data-act="auto-equip">' + ico('sparkle', 17) + 'おまかせ装備</button>' +
  '<button type="button" class="m-tool-btn jump" data-act="coll-jump" data-arg="collSkinSection">' + ico('brick', 17) + 'キャラ</button>' +
  '<button type="button" class="m-tool-btn jump" data-act="coll-jump" data-arg="shopBuySection">' + ico('cart', 17) + 'ショップ</button>' +
  '</div>';
 html += '<section id="collSkinSection" class="coll-section">' + renderCollection('skin') + '</section>';
 html += '<section id="shopBuySection" class="coll-section">' +
  collSectionHeadHTML('cart', 'ショップ', 'バフィーのクレーンゲーム・アイテム・両替') +
  renderShopBuy() + '</section>';
 html += '</div>';
 return html;
}
/* ================= v46: バフィー用クレーンゲーム（ショップ） =================
   ・初回1回無料（P.buffyCraneFreeUsed）。2回目以降は1回1,000コイン（割引・セールなし）。
   ・抽選対象は所持キャラの未所持バフィー（ガジェット用／スタパ用／ハイパー用の3種×キャラ）から重複なしでランダム1個。
   ・全コンプリート時は「すべて獲得済み」表示で引けない。
   ・獲得したバフィーはそのキャラに自動で永久装着される（着脱UIなし）。 */
/* ================= v47: バフィー用クレーンゲーム（全画面・実操作） =================
   ・プレイヤーが左右ボタン／ステージのドラッグ・タップ／←→・A/Dキーでクレーンを動かし、
     「おとす！」ボタン（Space/Enter）でアームを下ろす。
   ・アームの爪の水平中心が、景品のぬいぐるみ本体（見た目の範囲）に入っていれば掴む。
     外したら空振り（コイン・初回無料権は消費せず、無料で何度でも再挑戦できる）。
   ・掴めたら持ち上げ→左の取り出し口へ運び→ドロップした瞬間に確定
     （初回無料消費 or 1,000コイン減算、P.buffies へ自動永久装着、syncHeaderHUD 即時更新、獲得結果カード表示）。
   ・景品は所持キャラの未所持バフィー（重複なし・最大5個。実数が少なければその数だけ。0個なら「すべて獲得済み」）。
   ・画面は 100vw × 100dvh の専用全画面ビュー（ヘッダー・下タブなし、戻るボタンはショップへ）。 */
var CRANE_COST = 1000;
var CRANE_FIELD_MAX = 5;
/* ================= v49: 本家風ドクロカプセル・山盛り・レア度背景 =================
   ・黄色×青の丸いドクロ顔カプセル（表情違い・傾き・重なり）をSVGで手描き。
   ・キャッチ後は「カプセル開封→レア度色のドット背景でバフィー登場→バフ注入→強化内容カード」の4段演出。 */
/* ================= v50: 中身ヒミツ・長押しつかみ・先払い・上端でズーム開封 =================
   ・ステージはドクロカプセルの山盛りだけ（ぬいぐるみ・名前・種別・取り出し口は撤去）。
     どのカプセルを掴んでも中身は開けるまでわからない（抽選は従来どおり未所持バフィーから重複なしランダム）。
   ・先にコイン（初回無料 or 1,000コイン）を払って paidSession=true に。同じ1回の中で何度でも掴み直しOK。
   ・右のドクロボタンを長押し（pointerdown〜up / Space・Enter）している間：下降→キャッチ→上端まで持ち上がる。
     途中で離したら爪が開いてカプセルが山へ戻る（paidSession は維持）。
   ・上端まで上げ切ったら、そのままカプセルが真ん中へズーム拡大＋水色背景フェードインで「タップで開ける！」へ。 */
var CRANE_SKULL_EXPRS = ['normal', 'wink', 'happy', 'angry', 'surprised', 'tongue', 'dizzy'];
var CRANE_RARITY_TITLE = { N: 'ノーマル', R: 'レア', SR: 'スーパーレア', SSR: '激レア', UR: '超激レア' };
var craneSkullCapSeq = 0;
function craneSkullCapsuleInner(expr, tone) {
 var top = '#ffd526', topHi = '#fff29a', low = '#3b86ff', lowHi = '#7db4ff', low2 = '#2352c8', ink = '#151d33';
 if (tone === 'ice') { top = '#bfe6ff'; topHi = '#f2fbff'; low = '#3b7dff'; lowHi = '#9ccaff'; low2 = '#2352c8'; ink = '#1a2a4c'; }
 else if (tone === 'gold') { top = '#ffe15a'; topHi = '#fff7bd'; low = '#ff9a2e'; lowHi = '#ffc76a'; low2 = '#d8600a'; ink = '#2a1b00'; }
 else if (tone === 'mid') { top = '#efc32a'; topHi = '#f9dd86'; low = '#336cd6'; lowHi = '#6f9fee'; low2 = '#1e44aa'; ink = '#131c33'; }
 else if (tone === 'haze') { top = '#dcf1ff'; topHi = '#ffffff'; low = '#a8d2ff'; lowHi = '#d4eaff'; low2 = '#86b6ec'; ink = '#7e9dc4'; }
 var haze = tone === 'haze';
 var sw = haze ? 4.4 : 5.5;
 var E = '#11182c';
 var face = '';
 if (haze) {
  face = '';
 } else if (expr === 'wink') {
  face = '<circle cx="43" cy="55" r="12" fill="' + E + '"/>' +
   '<path d="M68 55 Q79 45 90 55" fill="none" stroke="' + E + '" stroke-width="8" stroke-linecap="round"/>' +
   '<path d="M56 69 Q62 63 68 69 Q69 76 62 79 Q55 76 56 69 Z" fill="' + E + '"/>';
 } else if (expr === 'happy') {
  face = '<path d="M32 57 Q43 46 54 57" fill="none" stroke="' + E + '" stroke-width="8" stroke-linecap="round"/>' +
   '<path d="M68 53 Q79 42 90 53" fill="none" stroke="' + E + '" stroke-width="8" stroke-linecap="round"/>' +
   '<path d="M50 72 Q62 86 74 72 Z" fill="' + E + '"/>';
 } else if (expr === 'angry') {
  face = '<ellipse cx="43" cy="56" rx="12" ry="14" fill="' + E + '" transform="rotate(-18 43 56)"/>' +
   '<ellipse cx="80" cy="50" rx="12" ry="14" fill="' + E + '" transform="rotate(18 80 50)"/>' +
   '<path d="M30 41 L54 48" stroke="' + E + '" stroke-width="7" stroke-linecap="round"/>' +
   '<path d="M93 34 L68 43" stroke="' + E + '" stroke-width="7" stroke-linecap="round"/>' +
   '<path d="M56 69 Q62 63 68 69 Q69 76 62 79 Q55 76 56 69 Z" fill="' + E + '"/>';
 } else if (expr === 'surprised') {
  face = '<circle cx="43" cy="54" r="14" fill="' + E + '"/><circle cx="79" cy="50" r="14" fill="' + E + '"/>' +
   '<ellipse cx="62" cy="76" rx="6" ry="8" fill="' + E + '"/>' +
   '<circle cx="39" cy="49" r="3" fill="#fff" opacity=".85"/><circle cx="75" cy="45" r="3" fill="#fff" opacity=".85"/>';
 } else if (expr === 'tongue') {
  face = '<circle cx="43" cy="54" r="12" fill="' + E + '"/><circle cx="79" cy="50" r="12" fill="' + E + '"/>' +
   '<path d="M48 74 Q62 66 76 72 Q74 90 60 90 Q48 88 48 74 Z" fill="' + E + '"/>' +
   '<path d="M55 80 Q62 76 69 80 Q67 88 61 88 Q56 88 55 80 Z" fill="#ff7a9c"/>';
 } else if (expr === 'dizzy') {
  face = '<path d="M34 47 L52 65 M52 47 L34 65" stroke="' + E + '" stroke-width="8" stroke-linecap="round"/>' +
   '<path d="M70 43 L88 61 M88 43 L70 61" stroke="' + E + '" stroke-width="8" stroke-linecap="round"/>' +
   '<path d="M52 76 Q58 71 63 76 Q68 81 74 75" fill="none" stroke="' + E + '" stroke-width="6" stroke-linecap="round"/>';
 } else {
  face = '<circle cx="43" cy="54" r="12" fill="' + E + '"/><circle cx="79" cy="50" r="12" fill="' + E + '"/>' +
   '<path d="M56 68 Q62 62 68 68 Q69 75 62 78 Q55 75 56 68 Z" fill="' + E + '"/>';
 }
 craneSkullCapSeq++;
 var cid = 'sck' + craneSkullCapSeq;
 return '<defs><clipPath id="' + cid + '"><circle cx="60" cy="60" r="54"/></clipPath></defs>' +
  '<circle cx="60" cy="60" r="54" fill="' + top + '" stroke="' + ink + '" stroke-width="' + sw + '"/>' +
  '<g clip-path="url(#' + cid + ')">' +
   '<path d="M2 74 C26 84 56 88 74 68 C86 54 102 52 122 60 L122 122 L-2 122 Z" fill="' + low2 + '"/>' +
   '<path d="M2 72 C26 82 54 84 72 65 C84 52 102 49 122 56 L122 72 C100 64 86 68 76 80 C58 100 28 96 2 86 Z" fill="' + low + '"/>' +
   '<path d="M4 72 C26 81 52 83 70 66" fill="none" stroke="' + lowHi + '" stroke-width="5" stroke-linecap="round" opacity=".85"/>' +
   '<ellipse cx="37" cy="30" rx="18" ry="9" fill="#fff" opacity="' + (haze ? '.72' : '.55') + '" transform="rotate(-27 37 30)"/>' +
  '</g>' +
  face +
  '<circle cx="60" cy="60" r="54" fill="none" stroke="' + ink + '" stroke-width="' + sw + '"/>';
}
function craneSkullCapsuleSVG(expr, tone) {
 return '<svg viewBox="0 0 120 120" class="skull-cap-svg" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' + craneSkullCapsuleInner(expr, tone) + '</svg>';
}
/* ================= v53: 本家風クレーン山盛り（低めの山・広い空・3層の奥行き） =================
   ・ステージ上42%は爽やかな水色〜白の空。山は下58%（CRANE_PILE_FRAC）にグッと低く貯める。
   ・シルエットは左右の端がやや高く、中央が少し低めの谷（本家スクショ風）。
   ・奥層(haze): 0.72〜0.84倍・青みがかった霞みカプセル（不透明な大気遠近・顔なし・飾り＝つかめない）
   ・中層(mid): 0.88〜0.96倍・少し落ち着いた色調の黄色×青カプセル（つかめる）
   ・手前層(yellow/ice): 等倍の主役カプセル。太い黒フチ・−48°〜+48°の傾き・表情7種（黄色だけつかめる）
   ・どの列にも手前層の黄色が最低2個あり、画面下端＆左右端まで隙間ゼロ（100vwエッジ・トゥ・エッジ）。
   ・z-index順は 奥(10台) → 中(100台) → 手前(200台〜)。同じ層では下段ほど手前。 */
var CRANE_PILE_FRAC = 0.58;        /* .crane-pile-wrap の高さ（ステージ高さに対する割合）と一致させる */
var CRANE_PILE_BOTTOM_CY = 97;     /* 最下段の黄色カプセル中心cy(%)の上限（ロープ最大長の計算に使う） */
var CRANE_CLAW_W_SCALE = 1.38;     /* 3本爪SVGの幅 = 手前カプセル幅の何倍か */
var CRANE_CLAW_TOP_PX = 40;        /* ステージ上端からロープ起点（trolley top 14 + rope top 26）までの距離 */
var CRANE_CLAW_POCKET_RATIO = 105 / 180;  /* 爪SVG(viewBox 160x180)の掴みポケット中心の高さ割合 */
function cranePileSpec(vw, vh) {
 vw = Math.max(280, Number(vw) || 390); vh = Math.max(320, Number(vh) || 700);
 var pileH = Math.max(180, vh * CRANE_PILE_FRAC);
 var capPx = Math.max(40, Math.min(vw * 0.26, pileH * 0.255));
 var capW = (capPx / vw) * 100;
 var dH = (capPx / pileH) * 100;
 var cols = Math.max(4, Math.min(12, Math.ceil((100 + capW * 0.62) / (capW * 0.78))));
 var stepX = (100 + capW * 0.62) / (cols - 1);
 var firstX = -capW * 0.31;
 var stepY = dH * 0.60;
 var bottomCy = 100 - dH * 0.14;
 return { vw: vw, vh: vh, pileH: pileH, capPx: capPx, capW: capW, dH: dH, cols: cols, stepX: stepX, firstX: firstX, stepY: stepY, bottomCy: bottomCy };
}
function cranePileCells(vw, vh) {
 var S = cranePileSpec(vw, vh);
 var cols = S.cols, capW = S.capW, dH = S.dH, stepX = S.stepX, firstX = S.firstX, stepY = S.stepY, bottomCy = S.bottomCy;
 var seed = 20261230;
 function rnd() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
 var front = [], topCyByCi = [], ri, ci;
 var maxUp = Math.max(2, Math.floor((bottomCy - (dH * 0.5 + 2)) / stepY));
 for (ci = 0; ci < cols; ci++) {
  var t = cols > 1 ? ci / (cols - 1) : 0.5;
  var edge = Math.abs(t - 0.5) * 2;
  var sm = edge * edge * (3 - 2 * edge);
  var rowsUp = Math.max(1, Math.min(maxUp, Math.round(maxUp - 0.75 + sm * 1.15))); /* 中央は低めの谷・左右は高め */
  topCyByCi.push(bottomCy - rowsUp * stepY);
  for (ri = 0; ri <= rowsUp; ri++) {
   front.push({ layer: 'front', ri: ri, ci: ci, cx: firstX + ci * stepX + ((ri % 2 === 1) ? stepX * 0.5 : 0), cy: bottomCy - ri * stepY, w: capW, tone: 'yellow', r: rnd(), r2: rnd(), r3: rnd() });
  }
 }
 /* 水色（つかめない）は手前層の約17%。最下段に1〜2個（すべる位置）、残りは上の行へ */
 var iceN = Math.max(1, Math.round(front.length * 0.17));
 var bottomRow = front.filter(function (c) { return c.ri === 0; });
 var bottomIce = Math.min(2, Math.max(1, Math.round(cols * 0.2)));
 bottomRow.sort(function (a, b) { return a.r - b.r; });
 for (ci = 0; ci < bottomIce && ci < bottomRow.length; ci++) bottomRow[ci].tone = 'ice';
 var upper = front.filter(function (c) { return c.ri > 0; });
 upper.sort(function (a, b) { return b.r2 - a.r2; });
 for (ci = 0; ci < iceN - bottomIce && ci < upper.length; ci++) upper[ci].tone = 'ice';
 /* 全列に掴める黄色が最低2個（絶対に詰まない） */
 for (ci = 0; ci < cols; ci++) {
  var ys = front.filter(function (c) { return c.ci === ci && c.tone === 'yellow'; });
  if (ys.length < 2) {
   for (var k = 0; k < front.length && ys.length < 2; k++) {
    var cc = front[k];
    if (cc.ci === ci && cc.tone === 'ice') { cc.tone = 'yellow'; ys.push(cc); }
   }
  }
 }
 front.forEach(function (c) {
  c.rot = Math.round((c.r3 - 0.5) * 96);
  c.expr = CRANE_SKULL_EXPRS[(c.ri * 5 + c.ci * 3 + Math.floor(c.r * 7)) % CRANE_SKULL_EXPRS.length];
  c.z = 200 + (8 - c.ri) * 40 + (c.tone === 'yellow' ? 18 : 0) + (c.ci % 5);
 });
 /* 中層(mid): 0.88〜0.96倍・少し落ち着いた黄色×青（つかめる） */
 var mid = [];
 for (ci = 0; ci < cols; ci++) {
  var fm = 0.88 + rnd() * 0.08;
  var dm = dH * fm;
  var mx0 = firstX + ci * stepX + stepX * 0.5;
  var mTop = Math.max(dm * 0.5 + 3.5, topCyByCi[ci] - dH * 0.36 + (rnd() - 0.5) * dH * 0.08);
  for (ri = 0; ri < 2; ri++) {
   mid.push({ layer: 'mid', ri: ri, ci: ci, cx: mx0 + (ri % 2 === 1 ? stepX * 0.5 : 0), cy: mTop + ri * dm * 0.56, w: capW * fm, tone: 'mid', rot: Math.round((rnd() - 0.5) * 72), expr: CRANE_SKULL_EXPRS[(ci * 3 + ri * 2 + 1) % CRANE_SKULL_EXPRS.length], z: 100 + ri * 25 + (ci % 3) });
  }
 }
 /* 奥層(haze): 0.72〜0.84倍・青みがかった霞みカプセル（飾り＝つかめない） */
 var haze = [];
 for (ci = 0; ci < cols; ci++) {
  var fh = 0.72 + rnd() * 0.12;
  var dh = dH * fh;
  var hx0 = firstX + ci * stepX;
  var hTop = Math.max(dh * 0.5 + 1.2, topCyByCi[ci] - dH * 0.95 + (rnd() - 0.5) * dH * 0.10);
  for (ri = 0; ri < 2; ri++) {
   haze.push({ layer: 'haze', ri: ri, ci: ci, cx: hx0 + (ri % 2 === 1 ? stepX * 0.5 : 0), cy: hTop + ri * dh * 0.56, w: capW * fh, tone: 'haze', rot: Math.round((rnd() - 0.5) * 44), expr: 'none', z: 10 + ri * 8 + (ci % 3) });
  }
 }
 var cells = haze.concat(mid, front);
 cells.forEach(function (c, i) { c.idx = i; });
 return { spec: S, cells: cells, front: front, mid: mid, haze: haze };
}
function cranePileHTML() {
 var vw = 400, vh = 700;
 try { vw = Math.max(280, Number(window.innerWidth) || 390); vh = Math.max(320, Number(window.innerHeight) || 700); } catch (e0) { /* noop */ }
 var P = cranePileCells(vw, vh);
 var html = '';
 P.cells.forEach(function (c) { html += craneCapItemHTML(c); });
 return html;
}
/* v53: 山盛りカプセル1個ぶんのHTML（層・トーン・傾き・z-indexをそのまま当たり判定にも使う） */
function craneCapItemHTML(c) {
 c = c || {};
 var tone = c.tone || 'yellow';
 var layer = c.layer || 'front';
 var expr = c.expr || CRANE_SKULL_EXPRS[0];
 return '<div class="crane-cap-item tone-' + tone + ' layer-' + layer + '" data-cap-idx="' + (Number(c.idx) || 0) + '" data-cap-expr="' + esc(expr) + '"' +
  ' data-tone="' + tone + '" data-layer="' + layer + '" data-cx="' + (Number(c.cx) || 0).toFixed(2) + '" data-cy="' + (Number(c.cy) || 0).toFixed(2) + '"' +
  ' data-w="' + (Number(c.w) || 0).toFixed(2) + '" data-z="' + (Number(c.z) || 0) + '"' +
  ' style="left:' + (Number(c.cx) || 0).toFixed(2) + '%;top:' + (Number(c.cy) || 0).toFixed(2) + '%;width:' + (Number(c.w) || 0).toFixed(2) + '%;z-index:' + (Number(c.z) || 0) + ';--rot:' + (Number(c.rot) || 0) + 'deg" aria-hidden="true">' +
  craneSkullCapsuleSVG(expr, tone) + '</div>';
}
function craneCapTakeable(tone) { return tone === 'yellow' || tone === 'mid'; }
function craneDropSkullSVG() {
 return '<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<path d="M24 4C12.4 4 4 12.7 4 23.6c0 6.2 2.8 10.7 7.1 13.6V42c0 1.7 1.3 3 3 3h19.8c1.7 0 3-1.3 3-3v-4.8C41.2 34.3 44 29.8 44 23.6 44 12.7 35.6 4 24 4z" fill="#fff6e4" stroke="#5a0a0a" stroke-width="3.6" stroke-linejoin="round"/>' +
  '<circle cx="16.5" cy="23" r="5.2" fill="#5a0a0a"/><circle cx="31.5" cy="23" r="5.2" fill="#5a0a0a"/>' +
  '<path d="M24 29 L21 34 H27 Z" fill="#5a0a0a"/>' +
  '<path d="M17 39 V42 M24 39 V42 M31 39 V42" stroke="#5a0a0a" stroke-width="3.2" stroke-linecap="round"/>' +
 '</svg>';
}
/* ================= v53: 本家風ブルーグレー3本爪クレーン（オリジナルSVG） =================
   ・メイン #7e96c4 / ハイライト #b4c8ec / 陰影 #556b96 の角丸太線デザイン。
   ・後ろ2本（左右のC字フック）: 三角リンクアームから丸くカーブして両脇をガシッと抱え込む。
     開閉は --co (1=開く / 0=閉じる) でジョイントを軸に CSS 回転（.claw-arm-l / .claw-arm-r）。
   ・手前ど真ん中の1本（craneClawFrontSVG）: 持ち上げたカプセルより前面（z-index 6）に重なる。 */
function craneClawBackSVG() {
 return '<svg viewBox="0 0 160 180" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<g class="claw-core">' +
   '<rect x="70" y="-2" width="20" height="28" rx="7" fill="#7e96c4" stroke="#556b96" stroke-width="5"/>' +
   '<rect x="76" y="4" width="5" height="15" rx="2.5" fill="#b4c8ec" opacity=".9"/>' +
   '<path d="M60 34 L41 58 L53 66 L67 44 Z" fill="#7e96c4" stroke="#556b96" stroke-width="5" stroke-linejoin="round"/>' +
   '<path d="M100 34 L119 58 L107 66 L93 44 Z" fill="#7e96c4" stroke="#556b96" stroke-width="5" stroke-linejoin="round"/>' +
   '<path d="M61 39 L47 56" fill="none" stroke="#b4c8ec" stroke-width="3.5" stroke-linecap="round"/>' +
   '<path d="M99 39 L113 56" fill="none" stroke="#b4c8ec" stroke-width="3.5" stroke-linecap="round"/>' +
   '<rect x="52" y="20" width="56" height="24" rx="10" fill="#8ea6d2" stroke="#556b96" stroke-width="5"/>' +
   '<rect x="60" y="25" width="30" height="5" rx="2.5" fill="#b4c8ec" opacity=".85"/>' +
  '</g>' +
  '<g class="claw-arm claw-arm-l">' +
   '<path d="M38.5 58.9 A62 62 0 0 0 63.9 164.9" fill="none" stroke="#556b96" stroke-width="28" stroke-linecap="round"/>' +
   '<path d="M38.5 58.9 A62 62 0 0 0 63.9 164.9" fill="none" stroke="#7e96c4" stroke-width="20" stroke-linecap="round"/>' +
   '<path d="M36.5 56.7 A65 65 0 0 0 23.7 137.5" fill="none" stroke="#b4c8ec" stroke-width="5" stroke-linecap="round" opacity=".95"/>' +
  '</g>' +
  '<g class="claw-arm claw-arm-r">' +
   '<path d="M121.5 58.9 A62 62 0 0 1 96.1 164.9" fill="none" stroke="#556b96" stroke-width="28" stroke-linecap="round"/>' +
   '<path d="M121.5 58.9 A62 62 0 0 1 96.1 164.9" fill="none" stroke="#7e96c4" stroke-width="20" stroke-linecap="round"/>' +
   '<path d="M123.5 56.7 A65 65 0 0 1 136.3 137.5" fill="none" stroke="#b4c8ec" stroke-width="5" stroke-linecap="round" opacity=".95"/>' +
  '</g>' +
 '</svg>';
}
function craneClawFrontSVG() {
 return '<svg viewBox="0 0 160 180" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<rect x="73" y="40" width="14" height="86" rx="7" fill="#7e96c4" stroke="#556b96" stroke-width="5"/>' +
  '<path d="M77 54 L77 113" fill="none" stroke="#b4c8ec" stroke-width="3.6" stroke-linecap="round" opacity=".9"/>' +
  '<rect x="61" y="24" width="38" height="26" rx="11" fill="#8ea6d2" stroke="#556b96" stroke-width="5"/>' +
  '<rect x="69" y="29" width="22" height="5" rx="2.5" fill="#b4c8ec" opacity=".85"/>' +
  '<circle cx="80" cy="42" r="4.5" fill="#556b96"/>' +
 '</svg>';
}
/* v52: クレーン操作（長押しでのばす → 離したら高さキープ → もう一度長押しでつづき → キャッチで自動上昇） */
var CRANE_EXTEND_RATE = 0.72;    /* 長押し1秒でステージ高さの何割までロープをのばすか */
var CRANE_HOLD_GRAB_MS = 170;    /* キャッチして爪をガシッと閉じる時間 */
var CRANE_HOLD_LIFT_MS = 1050;   /* キャッチ後、何もしなくても自動で上端まで持ち上げる時間 */
var CRANE_HOLD_SLIP_MS = 620;    /* ハズレ：空振りして自動で上まで戻る時間 */
var CRANE_ZOOM_MS = 560;         /* 上端到達→真ん中へ拡大＆水色フェードインの時間 */
var craneState = {
 phase: 'aim',            /* v52: aim(待機/上端) | drop(のびる) | keep(高さキープ) | grab(掴む) | lift(自動上昇) | slip(空振り→自動で戻る) | zoom | result | empty */
 animating: false,
 holding: false,          /* v52: 長押しボタン／Space を押している間 true */
 holdT: 0,                /* 今のフェーズの経過ms */
 dropH: 0, slipFrom: 0, slipHad: false, liftFrom: 0, missKind: '',
 liftProg: 0,             /* 持ち上げ進捗 0..1 */
 hitIdx: -1, heldIdx: -1, caught: false,
 capExpr: 'normal',       /* 掴んだカプセルの表情（開封の大カプセルにも引き継ぐ） */
 paidSession: false, paidFree: false,  /* v50: 先払い済みプレイ中フラグ（初回無料 or 1,000コイン） */
 result: null, resultFree: false,
 rvStage: '',             /* v49: '' | open | opening | reveal | buff | buffed | card */
 leverId: null, leverDrag: false,
 field: [],               /* 未所持バフィーの抽選結果（最大5個・開けるまで中身ヒミツ） */
 x: 0.5,                  /* クレーンの正規化位置 0..1（0=左端、1=右端） */
 targetX: null,
 dragging: false, dragId: null,
 btnDir: 0, keyL: false, keyR: false, dir: 0,
 ropeH: 0, clawOpen: 1,
 heldClone: false, heldW: 0, heldDrop: 0,
 msg: '',
 raf: 0, lastT: 0,
 timers: []
};
function craneClearTimers() {
 try { craneState.timers.forEach(function (t) { clearTimeout(t); }); } catch (e) { /* noop */ }
 craneState.timers = [];
}
function craneStopLoop() {
 if (craneState.raf) { try { cancelAnimationFrame(craneState.raf); } catch (e0) { /* noop */ } }
 craneState.raf = 0; craneState.lastT = 0;
 craneState.btnDir = 0; craneState.keyL = false; craneState.keyR = false; craneState.dir = 0;
 craneState.dragging = false; craneState.dragId = null; craneState.targetX = null;
 craneState.leverId = null; craneState.leverDrag = false; craneState.holding = false;
 try {
  var bs = document.querySelectorAll('.crane-move-btn.pressing');
  for (var i = 0; i < bs.length; i++) bs[i].classList.remove('pressing');
 } catch (e1) { /* noop */ }
}
function craneResetState() {
 craneClearTimers();
 craneStopLoop();
 craneState.phase = 'aim'; craneState.animating = false;
 craneState.result = null; craneState.resultFree = false;
 craneState.field = []; craneState.x = 0.5; craneState.ropeH = 0; craneState.clawOpen = 1;
 craneState.heldClone = false; craneState.heldW = 0; craneState.heldDrop = 0;
 craneState.heldIdx = -1; craneState.hitIdx = -1; craneState.caught = false;
 craneState.holdT = 0; craneState.dropH = 0; craneState.slipFrom = 0; craneState.slipHad = false; craneState.liftProg = 0; craneState.liftFrom = 0; craneState.missKind = '';
 craneState.capExpr = 'normal';
 craneState.paidSession = false; craneState.paidFree = false;
 craneState.msg = '';
 craneState.rvStage = ''; craneState.leverId = null; craneState.leverDrag = false;
}
function craneFreeAvailable() { return !(P && P.buffyCraneFreeUsed); }
function craneRandInt(n) {
 n = Math.max(1, Math.floor(Number(n) || 1));
 try { var buf = new Uint32Array(1); window.crypto.getRandomValues(buf); return buf[0] % n; } catch (e) { return Math.floor(Math.random() * n); }
}
function craneOwnedCharCount() { return arr(D && D.SKINS).filter(function (sk) { return isOwned('skin', sk.id); }).length; }
function craneStatusLine() {
 var pool = craneBuffyPool();
 if (!pool.length) return craneOwnedCharCount() ? 'すべて獲得済み！' : 'バフィーを狙うにはキャラを入手してね';
 return '未所持のバフィー 残り' + pool.length + '体';
}
function craneMachineSvg() {
 return '<svg viewBox="0 0 90 76" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
  '<rect x="8" y="4" width="74" height="68" rx="10" fill="#1b3f8f" stroke="#0b1f52" stroke-width="3"/>' +
  '<rect x="14" y="10" width="62" height="46" rx="6" fill="#bfe6ff" opacity=".9"/>' +
  '<path d="M14 40 Q28 30 42 40 T70 40 V52 Q70 56 66 56 H18 Q14 56 14 52 Z" fill="#ffd83d" opacity=".55"/>' +
  '<rect x="44" y="8" width="18" height="5" rx="2.5" fill="#0c255e"/>' +
  '<rect x="51" y="12" width="4" height="12" fill="#dbe9ff"/>' +
  '<path d="M47 24 Q53 20 59 24 L57 30 53 27 49 30 Z" fill="#eaf4ff" stroke="#0c255e" stroke-width="2" stroke-linejoin="round"/>' +
  '<circle cx="28" cy="47" r="7" fill="#ff8ab3" stroke="#7a1f44" stroke-width="2"/><circle cx="26" cy="45" r="1.4" fill="#fff"/><circle cx="30" cy="45" r="1.4" fill="#fff"/>' +
  '<circle cx="40" cy="49" r="6" fill="#8de08a" stroke="#1f6a3a" stroke-width="2"/><circle cx="38" cy="47" r="1.3" fill="#fff"/><circle cx="42" cy="47" r="1.3" fill="#fff"/>' +
  '<rect x="16" y="62" width="58" height="8" rx="4" fill="#0b1f52"/><rect x="58" y="56" width="14" height="8" rx="3" fill="#0a1636"/>' +
  '</svg>';
}
function craneShopCardHTML() {
 if (!featureUnlocked('shop')) return '';
 var pool = craneBuffyPool();
 var free = craneFreeAvailable();
 var status = pool.length ? ((free ? '初回無料' : '1回 ' + fmt(CRANE_COST) + 'コイン') + ' ・ ' + craneStatusLine()) : craneStatusLine();
 return '<div class="crane-shop-card" id="craneShopCard">' +
  '<span class="crane-shop-art" aria-hidden="true">' + craneMachineSvg() + '</span>' +
  '<div class="crane-shop-main"><div class="crane-shop-kicker">BUFFY CRANE GAME</div>' +
   '<b class="crane-shop-title"><span>バフィー用</span><span>クレーンゲーム</span></b>' +
   '<small class="crane-shop-sub">' + esc(status) + '</small></div>' +
  '<button type="button" class="crane-shop-btn' + (free && pool.length ? ' free' : '') + '" data-act="crane-open"' + (pool.length ? '' : ' disabled') + '>' +
   (pool.length ? (free ? '初回無料で挑戦' : '挑戦する') : 'すべて獲得済み') + '</button></div>';
}
/* 未所持バフィーのプールから抽選を最大CRANE_FIELD_MAX個えらぶ（重複なし・どのカプセルに何が入っているかは開けるまでわからない） */
function craneBuildField() {
 var pool = craneBuffyPool().slice();
 for (var i = pool.length - 1; i > 0; i--) {
  var j = craneRandInt(i + 1), t = pool[i]; pool[i] = pool[j]; pool[j] = t;
 }
 craneState.field = pool.slice(0, CRANE_FIELD_MAX);
 craneState.heldIdx = -1; craneState.hitIdx = -1; craneState.caught = false;
 craneState.heldClone = false; craneState.heldW = 0; craneState.heldDrop = 0;
}

/* ---- 座標系（ステージDOMの実寸から毎回求める。見た目と当たり判定を一致させる） ---- */
function craneStageEl() { return document.getElementById('craneStage'); }
function craneMetrics() {
 var stage = craneStageEl();
 if (!stage) return null;
 var r = stage.getBoundingClientRect();
 if (r.width < 10 || r.height < 10) return null;
 var half = Math.max(18, Math.min(36, r.width * 0.045));
 var minPx = half + 8;
 var maxPx = Math.max(minPx + 10, r.width - half - 8);
 return { left: r.left, top: r.top, width: r.width, height: r.height, minPx: minPx, maxPx: maxPx, halfClaw: half };
}
function cranePx(m) {
 m = m || craneMetrics();
 if (!m) return 0;
 return m.minPx + Math.max(0, Math.min(1, craneState.x)) * (m.maxPx - m.minPx);
}
function cranePointerToX(clientX) {
 var m = craneMetrics(); if (!m) return craneState.x;
 var px = Math.max(m.minPx, Math.min(m.maxPx, clientX - m.left));
 return (px - m.minPx) / Math.max(1, m.maxPx - m.minPx);
}
function craneCapEl(idx) {
 return document.querySelector('#craneStage .crane-cap-item[data-cap-idx="' + idx + '"]');
}
/* v52: 山盛りカプセルの配置は data-cx/cy/w/z から計算（毎フレームのレイアウト計測なし）。
   爪の真下にある「いちばん手前（z-indexが高い）」のカプセルを1個えらぶ。 */
function craneFrontCapElAtClaw(m) {
 m = m || craneMetrics(); if (!m) return null;
 var clawPct = (cranePx(m) / Math.max(1, m.width)) * 100;
 var items = document.querySelectorAll('#craneStage .crane-cap-item:not(.taken)');
 var best = null, bestZ = -1, bestD = 1e9;
 for (var i = 0; i < items.length; i++) {
  var cx = Number(items[i].getAttribute('data-cx')) || 0;
  var w = Number(items[i].getAttribute('data-w')) || 25;
  var d = Math.abs(clawPct - cx);
  if (d > w * 0.5) continue;
  var z = Number(items[i].getAttribute('data-z') || 0);
  if (z > bestZ || (z === bestZ && d < bestD)) { best = items[i]; bestZ = z; bestD = d; }
 }
 return best;
}
/* v53: 手前カプセルの一辺(px)と3本爪の寸法（cranePileSpec と同じ式。ステージ=画面いっぱい）。 */
function craneCapPxFor(m) {
 m = m || craneMetrics(); if (!m) return 96;
 return Math.max(40, Math.min(m.width * 0.26, m.height * CRANE_PILE_FRAC * 0.255));
}
function craneClawWidthPx(m) { return craneCapPxFor(m) * CRANE_CLAW_W_SCALE; }
/* ロープ下端から爪の掴みポケット中心（持ち上げたカプセルの中心が来る位置）までの距離(px) */
function craneClawPocketPx(m) { return craneClawWidthPx(m) * (CRANE_CLAW_POCKET_RATIO * 180 / 160); }
/* ステージ上端からロープ起点(40px)＋ポケット中心までの距離。キャッチは ropeH >= capY - craneGrabOffset で成立 */
function craneGrabOffset(m) { return CRANE_CLAW_TOP_PX + craneClawPocketPx(m); }
/* v53: 掴める（ヒットする）のは手前〜中層のクッキリした黄色だけ。水色・奥の霞みカプセルは -2（空振り）、何もなければ -1。 */
function craneDetectHit() {
 var m = craneMetrics(); if (!m) return -1;
 var el = craneFrontCapElAtClaw(m);
 if (!el) return -1;
 if (!craneCapTakeable(el.getAttribute('data-tone'))) return -2;
 return Number(el.getAttribute('data-cap-idx'));
}
/* そのカプセルをつかむ高さ（ロープの長さpx）。カプセル中心Y − ロープ起点から爪のキャッチ位置までの距離 */
function craneCatchDepthFor(el, m) {
 m = m || craneMetrics(); if (!m || !el) return 24;
 var cy = Number(el.getAttribute('data-cy')) || 0;
 var capY = m.height * (1 - CRANE_PILE_FRAC) + (cy / 100) * m.height * CRANE_PILE_FRAC;
 return Math.max(24, capY - craneGrabOffset(m));
}
/* v53: ロープ最大長は「最下段の黄色カプセル中心（cy上限 CRANE_PILE_BOTTOM_CY）」に届く長さ。 */
function craneMaxRopeH(m) {
 m = m || craneMetrics(); if (!m) return 300;
 var bottomY = m.height * (1 - CRANE_PILE_FRAC) + (CRANE_PILE_BOTTOM_CY / 100) * m.height * CRANE_PILE_FRAC;
 return Math.max(120, bottomY - craneGrabOffset(m) + 26);
}
/* 互換: 最長まで下ろしたときのロープの長さ */
function craneDropHeight() {
 var m = craneMetrics();
 return m ? craneMaxRopeH(m) : 300;
}
/* ---- イージング ---- */
function craneEaseIn(p) { return p * p; }
function craneEaseOut(p) { return 1 - (1 - p) * (1 - p); }
function craneEaseInOut(p) { return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2; }

/* ---- 60fps のループ（左右移動＋v50 長押しシーケンス） ---- */
function craneSyncDir() {
 var d = (craneState.btnDir > 0 ? 1 : (craneState.btnDir < 0 ? -1 : 0)) + (craneState.keyR ? 1 : 0) - (craneState.keyL ? 1 : 0);
 craneState.dir = Math.max(-1, Math.min(1, d));
}
function craneStartLoop() {
 if (craneState.raf) return;
 if (screen !== 'crane') return;
 craneState.lastT = 0;
 try { craneState.raf = requestAnimationFrame(craneStep); } catch (e) { craneState.raf = 0; }
}
function craneStep(now) {
 if (screen !== 'crane') { craneState.raf = 0; return; }
 var dt = Math.min(0.05, Math.max(0, (now - (craneState.lastT || now)) / 1000));
 craneState.lastT = now;
 if ((craneState.phase === 'aim' || craneState.phase === 'keep') && !craneState.animating) {
  var m = craneMetrics();
  if (m) {
   var span = Math.max(1, m.maxPx - m.minPx);
   if (craneState.dragging || craneState.targetX != null) {
    var tx = craneState.targetX != null ? craneState.targetX : craneState.x;
    var dx = tx - craneState.x;
    var maxStep = (span / 0.14 * dt) / span; /* 0.14秒で端から端まで追従 */
    if (Math.abs(dx) <= maxStep) { craneState.x = tx; if (!craneState.dragging) craneState.targetX = null; }
    else craneState.x += (dx > 0 ? 1 : -1) * maxStep;
   }
   if (craneState.dir) craneState.x += craneState.dir * 0.62 * dt; /* 1秒でレールの62%ぶん移動 */
   craneState.x = Math.max(0, Math.min(1, craneState.x));
  }
 }
 craneStepHold(dt * 1000);
 craneApplyVisuals();
 craneState.raf = requestAnimationFrame(craneStep);
}
/* v52: 長押しの状態遷移
   aim（上端で待機）／keep（高さキープ中）: ボタンを押している間 drop（ロープが下へのびる）
   drop 中に離す → keep（その高さでピタッと止まる・上に戻らない）
   keep 中にもう一度押す → drop（キープした高さからつづきをのばす）
   黄色カプセルに届いた瞬間 → grab（爪をガシッと閉じる）→ lift（何もしなくても自動で上端まで上昇）→ zoom（拡大＆開封）
   水色カプセル／最下点まで届いたら → slip（空振りして自動で上へ戻る）→ aim（先払いのまま何度でもリトライOK） */
function craneStartCatch(el, m) {
 var idx = Number(el.getAttribute('data-cap-idx'));
 var wPct = Number(el.getAttribute('data-w')) || 25;
 craneState.hitIdx = idx; craneState.heldIdx = idx; craneState.caught = true;
 craneState.heldClone = true; craneState.heldDrop = 0;
 craneState.heldW = Math.max(40, (wPct / 100) * (m.width || 360) * 1.02);
 craneState.capExpr = el.getAttribute('data-cap-expr') || 'normal';
 el.classList.add('taken');
 var heldEl = document.getElementById('craneHeld');
 if (heldEl) {
  heldEl.innerHTML = '<span class="crane-held-cap" aria-hidden="true">' + craneSkullCapsuleSVG(craneState.capExpr, 'yellow') + '</span>';
  /* v53: カプセルの中心が3本爪の掴みポケット中心（SVG viewBox 80,105）にピタッと重なるように吊る */
  heldEl.style.top = 'calc(100% + ' + Math.max(6, craneClawPocketPx(m)).toFixed(1) + 'px)';
 }
 craneState.holding = false; craneState.holdT = 0; craneState.liftProg = 0; craneState.clawOpen = 1;
 craneState.msg = '';
 craneSetPhase('grab');
 try { audioCall('uiTap'); vibrate([15]); } catch (e0) { /* noop */ }
}
function craneStepHold(ms) {
 var ph = craneState.phase;
 if (ph === 'drop') {
  if (!craneState.holding) {
   /* ボタンを離した瞬間：上に戻らず、その深さでピタッとキープ */
   craneState.animating = false;
   craneState.clawOpen = 1; craneState.liftProg = 0;
   craneState.msg = 'その高さでキープ！もう一度長押しでつづきをのばせるよ';
   craneSetPhase('keep');
   try { audioCall('uiTap'); } catch (e0) { /* noop */ }
   return;
  }
  var m = craneMetrics(); if (!m) return;
  craneState.holdT += ms; craneState.clawOpen = 1; craneState.liftProg = 0;
  var speed = Math.max(220, m.height * CRANE_EXTEND_RATE);
  var maxH = craneMaxRopeH(m);
  craneState.ropeH = Math.min(maxH, craneState.ropeH + speed * ms / 1000);
  var front = craneFrontCapElAtClaw(m);
  if (front) {
   var need = craneCatchDepthFor(front, m);
   if (craneState.ropeH >= need) {
    var ftone = front.getAttribute('data-tone') || '';
    if (craneCapTakeable(ftone)) { craneStartCatch(front, m); return; }
    craneStartSlip(ftone === 'haze' ? 'haze' : 'ice'); return;
   }
  }
  if (craneState.ropeH >= maxH - 0.01) craneStartSlip('bottom');
  return;
 }
 if (ph === 'keep') {
  /* キープ中にもう一度ボタンを押したら、その高さからつづきをのばす */
  if (craneState.holding) {
   craneState.animating = true; craneState.holdT = 0; craneState.msg = '';
   craneSetPhase('drop');
  }
  return;
 }
 if (ph === 'grab') {
  craneState.holdT += ms;
  var pg = Math.min(1, craneState.holdT / CRANE_HOLD_GRAB_MS);
  craneState.clawOpen = 1 - craneEaseOut(pg);
  if (pg >= 1) {
   craneState.holdT = 0; craneState.liftFrom = craneState.ropeH; craneState.liftProg = 0;
   craneState.msg = 'つかんだ！自動で持ち上げるよ';
   craneSetPhase('lift');
   try { audioCall('uiConfirm'); vibrate([15]); } catch (e1) { /* noop */ }
  }
  return;
 }
 if (ph === 'lift') {
  /* キャッチ後はボタン操作なしで自動で上端まで持ち上げる */
  craneState.holdT += ms;
  var pl = Math.min(1, craneState.holdT / CRANE_HOLD_LIFT_MS);
  craneState.liftProg = pl;
  craneState.ropeH = craneState.liftFrom * (1 - craneEaseInOut(pl));
  craneState.clawOpen = 0; /* ガシッと閉じたまま */
  if (pl >= 1) craneReachTop();
  return;
 }
 if (ph === 'slip') {
  /* ハズレ：空振りして、そのまま自動で上まで戻る */
  craneState.holdT += ms;
  var ps = Math.min(1, craneState.holdT / CRANE_HOLD_SLIP_MS);
  craneState.clawOpen = ps < 0.3 ? (0.35 + 0.65 * (ps / 0.3)) : 1;
  craneState.ropeH = craneState.slipFrom * (1 - craneEaseOut(ps));
  if (ps >= 1) {
   craneState.ropeH = 0; craneState.clawOpen = 1; craneState.liftProg = 0;
   craneState.animating = false; craneState.hitIdx = -1; craneState.heldIdx = -1; craneState.caught = false;
   craneState.heldClone = false; craneState.heldDrop = 0;
   craneSetPhase('aim');
   craneState.msg = craneState.missKind === 'haze' ? 'おしい！奥の霞みカプセルはつかめないよ・もう一度長押しでのばそう' : (craneState.missKind === 'ice' ? 'すべった！水色はつかめないよ・もう一度長押しでのばそう' : 'おしい！とどかなかった・もう一度長押しでのばそう');
   try { audioCall('error'); } catch (e2) { /* noop */ }
  }
  return;
 }
}
function craneStartSlip(kind) {
 craneState.holding = false;
 craneState.slipHad = false;
 craneState.slipFrom = craneState.ropeH;
 craneState.missKind = kind || 'bottom';
 craneState.holdT = 0;
 craneState.msg = '';
 craneState.animating = true;
 craneSetPhase('slip');
}
function craneReachTop() {
 craneState.holding = false;
 if (!craneState.caught || craneState.heldIdx < 0) {
  /* 空振り：アームが上まで戻っただけ。先払いは維持されるので何度でも挑戦OK */
  craneState.animating = false; craneState.ropeH = 0; craneState.clawOpen = 1; craneState.liftProg = 0;
  craneSetPhase('aim');
  craneState.msg = 'おしい！もう一度長押しでのばそう';
  try { audioCall('error'); } catch (e0) { /* noop */ }
  return;
 }
 /* 上まで上げ切ったら、そのまま真ん中へ拡大＆水色背景フェードインで開封へ */
 craneState.animating = true; craneState.liftProg = 1; craneState.clawOpen = 0;
 craneSetPhase('zoom');
 try { audioCall('uiConfirm'); vibrate([20]); } catch (e1) { /* noop */ }
 craneStartZoom();
}
/* v52: どのカプセルを掴んでも手持ちの未所持バフィーから1体（山盛りの全カプセルが対象） */
function cranePrizeForCapIdx(idx) {
 var f = craneState.field || [];
 if (!f.length || idx < 0) return null;
 return f[((idx % f.length) + f.length) % f.length];
}
/* 上端到達 → 掴んだカプセルが画面の真ん中へ拡大移動＋鮮やかな水色の放射背景がふわっとフェードイン */
function craneStartZoom() {
 var rm = craneReducedMotion();
 var held = document.getElementById('craneHeld');
 var sr = held ? held.getBoundingClientRect() : null;
 var old = document.getElementById('craneZoom'); if (old && old.parentNode) old.parentNode.removeChild(old);
 if (rm || !sr || sr.width < 4) { craneFinishZoom(); return; }
 var vw = window.innerWidth || document.documentElement.clientWidth || 1280;
 var vh = window.innerHeight || document.documentElement.clientHeight || 720;
 var end = Math.max(190, Math.min(340, Math.min(vw, vh) * 0.44)); /* 開封画面の .rv-bigcap と同じ寸法 clamp(190px,44vmin,340px) */
 var ex = vw / 2, ey = vh * 0.48;                                     /* 開封画面の .rv-bigcap と同じ中心（flex中央＋margin-top:-4vh で上へ2vh） */
 var sx = sr.left + sr.width / 2, sy = sr.top + sr.height / 2;
 var sc = sr.width / end;
 var z = document.createElement('div');
 z.id = 'craneZoom'; z.className = 'crane-zoom'; z.setAttribute('aria-hidden', 'true');
 z.innerHTML = '<div class="cz-bg"></div><div class="cz-rays"></div><div class="cz-cap">' + craneSkullCapsuleSVG(craneState.capExpr || 'normal', 'yellow') + '</div>';
 var root = document.getElementById('craneRoot') || document.body;
 root.appendChild(z);
 var cap = z.querySelector('.cz-cap');
 cap.style.width = end.toFixed(1) + 'px'; cap.style.height = end.toFixed(1) + 'px';
 cap.style.left = ex.toFixed(1) + 'px'; cap.style.top = ey.toFixed(1) + 'px';
 cap.style.transform = 'translate(-50%,-50%) translate(' + (sx - ex).toFixed(1) + 'px,' + (sy - ey).toFixed(1) + 'px) scale(' + sc.toFixed(3) + ')';
 void cap.offsetWidth;
 z.classList.add('on');
 cap.style.transform = 'translate(-50%,-50%) translate(0px,0px) scale(1)';
 if (held) held.style.opacity = '0';
 var id = setTimeout(function () { craneFinishZoom(); }, CRANE_ZOOM_MS + 30);
 craneState.timers.push(id);
}
function craneFinishZoom() {
 if (screen !== 'crane') return;
 var z = document.getElementById('craneZoom'); if (z && z.parentNode) z.parentNode.removeChild(z);
 var prize = (craneState.heldIdx >= 0) ? cranePrizeForCapIdx(craneState.heldIdx) : null;
 if (!prize) { craneState.animating = false; craneState.heldClone = false; craneState.heldIdx = -1; craneState.ropeH = 0; craneState.clawOpen = 1; craneSetPhase('aim'); return; }
 var ok = craneCommitWin(prize);
 craneState.heldClone = false; craneState.heldIdx = -1; craneState.caught = false; craneState.hitIdx = -1;
 craneState.heldDrop = 0; craneState.ropeH = 0; craneState.clawOpen = 1; craneState.liftProg = 0; craneState.liftFrom = 0;
 craneState.animating = false; craneState.msg = '';
 craneState.phase = 'result';
 craneState.rvStage = ok ? 'open' : '';
 if (!ok) { craneState.phase = 'aim'; craneState.result = null; craneState.rvStage = ''; }
 repaintCrane();
}
function craneSetPhase(p) {
 craneState.phase = p;
 var stage = craneStageEl();
 if (stage && stage.getAttribute('data-phase') !== p) stage.setAttribute('data-phase', p);
}
/* v52: 長押しボタンの表示（先払い → 長押しでのばす → そのまま長押し → キープ中はもう一度長押しでつづく） */
function craneButtonState() {
 var ph = craneState.phase;
 if (ph === 'empty') return { mode: 'empty', lbl: 'すべて獲得済み', sub: '', dis: true, fill: 0 };
 if (ph === 'result' || ph === 'zoom' || ph === 'lift' || ph === 'grab') return { mode: 'zoom', lbl: '持ち上げ中…', sub: '自動で上まで戻るよ', dis: true, fill: 1 };
 if (ph === 'slip') return { mode: 'hold', lbl: '…', sub: '', dis: true, fill: 1 };
 if (!craneState.paidSession) return { mode: 'ready', lbl: '長押しでのばす！', sub: '押している間だけ下へとどく', dis: true, fill: 0 };
 var m = craneMetrics();
 var maxH = m ? craneMaxRopeH(m) : 420;
 var f = Math.max(0.04, Math.min(1, craneState.ropeH / Math.max(1, maxH)));
 if (ph === 'drop') return { mode: 'hold', lbl: 'そのまま長押し！', sub: 'のびてるよ…', dis: false, fill: f };
 if (ph === 'keep') return { mode: 'keep', lbl: 'もう一度長押しでつづく', sub: 'この高さでキープ中', dis: false, fill: f };
 return { mode: 'ready', lbl: '長押しでのばす！', sub: '押している間だけ下へとどく', dis: false, fill: 0 };
}
function craneApplyVisuals() {
 var stage = craneStageEl(); if (!stage) return;
 var m = craneMetrics(); if (!m) return;
 /* v53: 3本爪SVGと当たり判定の寸法を一致させる（--cap-px をステージに配る） */
 var capPxNow = craneCapPxFor(m);
 var capPxKey = capPxNow.toFixed(1);
 if (stage.getAttribute('data-cap-px') !== capPxKey) { stage.style.setProperty('--cap-px', capPxKey + 'px'); stage.setAttribute('data-cap-px', capPxKey); }
 var px = cranePx(m);
 var trolley = document.getElementById('craneTrolley');
 if (trolley) trolley.style.left = px.toFixed(1) + 'px';
 var rope = document.getElementById('craneRope');
 if (rope) {
  rope.style.height = Math.max(0, craneState.ropeH).toFixed(1) + 'px';
  rope.style.setProperty('--co', Math.max(0, Math.min(1, craneState.clawOpen)).toFixed(2));
 }
 var held = document.getElementById('craneHeld');
 if (held) {
  if (craneState.heldClone) {
   held.style.display = 'block';
   held.style.width = craneState.heldW.toFixed(1) + 'px';
   held.style.transform = 'translate(-50%, calc(-50% + ' + (craneState.heldDrop * 58).toFixed(1) + 'px)) rotate(' + (craneState.heldDrop * 26).toFixed(1) + 'deg)';
   held.style.opacity = String(Math.max(0, 1 - craneState.heldDrop * 1.1));
  } else {
   held.style.display = 'none';
  }
 }
 var sx = px.toFixed(1);
 if (stage.getAttribute('data-claw-x') !== sx) stage.setAttribute('data-claw-x', sx);
 var msg = document.getElementById('craneMsg');
 if (msg) {
  if (craneState.msg) {
   if (msg.textContent !== craneState.msg) msg.textContent = craneState.msg;
   if (!msg.classList.contains('show')) msg.classList.add('show');
  } else if (msg.classList.contains('show')) {
   msg.classList.remove('show');
  }
 }
 var dropBtn = document.getElementById('craneDropBtn');
 if (dropBtn) {
  var bs = craneButtonState();
  if (dropBtn.disabled !== bs.dis) dropBtn.disabled = bs.dis;
  var lbl = document.getElementById('craneDropLbl') || dropBtn.querySelector('.crane-drop-lbl');
  if (lbl && lbl.textContent !== bs.lbl) lbl.textContent = bs.lbl;
  var sub = document.getElementById('craneDropSub') || dropBtn.querySelector('.crane-drop-sub');
  if (sub && sub.textContent !== bs.sub) sub.textContent = bs.sub;
  if (dropBtn.getAttribute('data-mode') !== bs.mode) dropBtn.setAttribute('data-mode', bs.mode);
  if (dropBtn.classList.contains('holding') !== !!craneState.holding) dropBtn.classList.toggle('holding', !!craneState.holding);
  var wp = craneState.holding ? 'true' : 'false';
  if (dropBtn.getAttribute('aria-pressed') !== wp) dropBtn.setAttribute('aria-pressed', wp);
  var fill = document.getElementById('craneHoldFill');
  if (fill) {
   var w = Math.round(bs.fill * 1000) / 10;
   if (fill.getAttribute('data-w') !== String(w)) { fill.setAttribute('data-w', String(w)); fill.style.width = w + '%'; }
  }
 }
 var lever = document.getElementById('craneLever');
 if (lever) {
  var tilt = String((craneState.dir || 0) * 24);
  if (lever.getAttribute('data-tilt') !== tilt) { lever.style.setProperty('--tilt', tilt + 'deg'); lever.setAttribute('data-tilt', tilt); }
 }
 var mv = document.querySelectorAll('.crane-move-btn');
 var lockMv = craneState.animating || (craneState.phase !== 'aim' && craneState.phase !== 'keep');
 for (var i = 0; i < mv.length; i++) { if (mv[i].disabled !== lockMv) mv[i].disabled = lockMv; }
}
function repaintCrane() {
 var root = document.getElementById('craneRoot');
 if (root) root.innerHTML = craneInnerHTML();
 craneApplyVisuals();
}
/* ---- v49: カプセル開封→レア度背景のバフィー登場→バフ注入→強化内容カード ---- */
function craneReducedMotion() {
 try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
}
function craneLater(fn, ms) {
 var id = setTimeout(function () {
  try { var i = craneState.timers.indexOf(id); if (i >= 0) craneState.timers.splice(i, 1); } catch (e0) { /* noop */ }
  if (screen !== 'crane' || craneState.phase !== 'result') return;
  try { fn(); } catch (e1) { /* noop */ }
 }, ms);
 craneState.timers.push(id);
 return id;
}
function craneRevealSetStage(stage) {
 craneState.rvStage = stage;
 var el = document.getElementById('buffyReveal');
 if (el && el.getAttribute('data-stage') !== stage) el.setAttribute('data-stage', stage);
}
function craneRevealAdvance() {
 if (screen !== 'crane' || craneState.phase !== 'result' || !craneState.result) return;
 var st = craneState.rvStage;
 var rm = craneReducedMotion();
 if (st === 'open') {
  craneRevealSetStage('opening');
  try { audioCall('uiSwoosh'); vibrate([15]); } catch (e0) { /* noop */ }
  craneLater(function () {
   craneRevealSetStage('reveal');
   try { audioCall('rainbowCharge'); } catch (e1) { /* noop */ }
   craneLater(function () {
    craneRevealSetStage('buff');
    try { audioCall('uiConfirm'); } catch (e2) { /* noop */ }
   }, rm ? 900 : 2200);
  }, rm ? 220 : 850);
 } else if (st === 'buff') {
  craneRevealSetStage('buffed');
  try { audioCall('rainbowBurst'); vibrate([20, 25, 45]); } catch (e3) { /* noop */ }
  craneLater(function () {
   craneRevealSetStage('card');
   try { confetti(70); audioCall('claimAll'); } catch (e4) { /* noop */ }
  }, rm ? 220 : 1150);
 }
}
function craneRevealTitle(kind) {
 return kind === 'gadget' ? 'ガジェットバフィー' : kind === 'star' ? 'スターバフィー' : 'ハイパーバフィー';
}
function craneRevealSlotLabel(kind) {
 return kind === 'gadget' ? 'ガジェット' : kind === 'star' ? 'スターパワー' : 'ハイパーチャージ';
}
function buffyModTexts(mod) {
 var out = [];
 if (!mod || typeof mod !== 'object') return out;
 function pct(v) { return (Math.round(Number(v) * 1000) / 10) + '%'; }
 function num(v) { return String(Math.round(Number(v) * 100) / 100); }
 var map = [
  ['gadgetPower', 'ガジェットの効果 +', pct],
  ['comboStepAdd', 'コンボ倍率 +', num],
  ['lineScoreMul', 'ライン消去スコア +', pct],
  ['junkCut', 'おじゃま軽減 +', function (v) { return num(v) + '個'; }],
  ['junkSendMul', 'おじゃま送り +', pct],
  ['smallRate', '小ピース出現率 +', pct],
  ['gaugeMul', 'ゲージ加速 +', pct],
  ['coinMul', 'コイン獲得 +', pct],
  ['expMul', '経験値 +', pct],
  ['allClearMul', '全消しボーナス +', pct],
  ['scoreMul', 'スコア +', pct],
  ['hyperBoost', 'ハイパー効果 +', pct]
 ];
 for (var i = 0; i < map.length; i++) {
  var k = map[i][0];
  if (mod[k] != null && Number(mod[k])) out.push(map[i][1] + map[i][2](mod[k]));
 }
 return out;
}
/* 該当スロットのアイコン（ガジェット・スタパは2択の両方を見せ、実バフがかかる方を光らせる） */
function craneSlotIconsHTML(skinId, kind) {
 var kitData = charKitData(skinId) || {};
 var kit = kitData.kit || kitData || {};
 var st = charStateOf(skinId) || {};
 var defs, ids, selIdx = 0;
 if (kind === 'gadget') { defs = D.CHAR_GADGETS; ids = arr(kit.gadgets); selIdx = Number(st.gadget); }
 else if (kind === 'star') { defs = D.CHAR_STARS; ids = arr(kit.stars); selIdx = Number(st.star); }
 else { defs = D.CHAR_HYPERS; ids = kit.hyper ? [kit.hyper] : []; selIdx = 0; }
 var selOwn = kind === 'hyper' ? true : (kind === 'gadget' ? !!(st.gadgetOwn && st.gadgetOwn[selIdx]) : !!(st.starOwn && st.starOwn[selIdx]));
 if (!(selIdx >= 0 && selIdx < ids.length && selOwn)) selIdx = 0;
 var out = '';
 for (var i = 0; i < ids.length && i < 2; i++) {
  var d = defs && ids[i] ? defs[ids[i]] : null;
  if (!d) continue;
  out += '<span class="rv-slot' + (i === selIdx ? ' buffed' : ' dim') + '">' + ico(d.icon || (kind === 'hyper' ? 'hyper' : kind === 'gadget' ? 'gadget_s' : 'star_s'), 40) + '</span>';
 }
 return out;
}
function craneRevealHTML(r) {
 var item = itemById('skin', r.skinId) || { name: '' };
 var rar = rarityOf(item);
 var rarLabel = CRANE_RARITY_TITLE[rar] || rar;
 var kindTitle = craneRevealTitle(r.kind);
 var slotLabel = craneRevealSlotLabel(r.kind);
 var def = charBuffyDef(r.skinId, r.kind) || {};
 var modTexts = buffyModTexts(r.mod || def.mod || {});
 var extra = modTexts.length ? modTexts.join(' / ') : (r.desc || '');
 var remain = craneBuffyPool().length;
 var vc = skinPalette9(item);
 var visBlocks = '';
 for (var vb = 0; vb < 6; vb++) {
  var vbSvg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(vb, null, vc, item.id) : '';
  visBlocks += '<i style="--c:' + esc(vc[vb % vc.length]) + '">' + vbSvg + '</i>';
 }
 var sparkles = '';
 var sx = [10, 86, 26, 92, 16, 72, 46, 58], sy = [8, 18, 78, 64, 46, 90, 2, 98];
 for (var sp = 0; sp < 8; sp++) {
  sparkles += '<span class="rv-spark" style="--sx:' + sx[sp] + '%;--sy:' + sy[sp] + '%;--sd:' + (sp * 0.17).toFixed(2) + 's"></span>';
 }
 var bigCap = craneSkullCapsuleSVG(craneState.capExpr || 'normal', 'yellow');
 var stageNow = esc(craneState.rvStage || 'open');
 return '<div class="crane-reveal rv-rar-' + esc(rar) + '" id="buffyReveal" data-stage="' + stageNow + '" data-rarity="' + esc(rar) + '" data-kind="' + esc(r.kind) + '" data-act="crane-reveal-tap" aria-label="タップでカプセルを開ける">' +
  '<div class="rv-bg" aria-hidden="true"></div><div class="rv-dots" aria-hidden="true"></div><div class="rv-rays" aria-hidden="true"></div>' +
  '<div class="rv-open">' +
   '<div class="rv-bigcap">' +
    '<span class="rv-glow" aria-hidden="true"></span>' +
    '<span class="rv-half rv-half-top">' + bigCap + '</span>' +
    '<span class="rv-half rv-half-bot">' + bigCap + '</span>' +
   '</div>' +
   '<div class="rv-tap rv-tap-open">タップで開ける！</div>' +
  '</div>' +
  '<div class="rv-reveal">' +
   '<div class="rv-plush">' + buffySvg(r.skinId, r.kind, {}) + '</div>' +
   '<div class="rv-title" aria-live="polite"><span class="rv-title-out" aria-hidden="true">' + esc(kindTitle) + '</span><span class="rv-title-in">' + esc(kindTitle) + '</span></div>' +
  '</div>' +
  '<div class="rv-buff">' +
   '<div class="rv-buff-left"><div class="rv-buffy-plush">' + buffySvg(r.skinId, r.kind, {}) + '</div>' +
    '<div class="rv-buffy-tag"><b>' + esc(r.name) + '</b><small>' + esc(item.name) + '・' + esc(BUFFY_KIND_LABEL[r.kind] || 'バフィー') + '</small></div></div>' +
   '<div class="rv-buff-right">' +
    '<div class="rv-target" id="rvTarget">' +
     '<span class="rv-ring" aria-hidden="true"></span>' +
     sparkles +
     '<div class="rv-blocks" aria-label="対象キャラの3×2ブロック">' + visBlocks + '</div>' +
     '<div class="rv-slots">' + craneSlotIconsHTML(r.skinId, r.kind) + '</div>' +
    '</div>' +
    '<div class="rv-tap rv-tap-buff">タップして' + esc(slotLabel) + 'をバフ</div>' +
    '<div class="rv-card" id="craneResult" role="dialog" aria-label="強化内容">' +
     '<div class="rv-card-head"><span class="rv-card-kicker">' + (craneState.resultFree ? '初回無料でGET！' : 'GET！') + '</span>' +
      '<b class="rv-card-title">' + esc(kindTitle) + '</b>' +
      '<span class="rv-card-rar rv-chip-' + esc(rar) + '">' + esc(rarLabel) + '</span></div>' +
     '<div class="rv-card-rows">' +
      '<div class="rv-card-row"><span class="rv-k">バフィー</span><b>' + esc(r.name) + '</b></div>' +
      '<div class="rv-card-row"><span class="rv-k">対象キャラ</span><b>' + esc(item.name) + '</b></div>' +
      '<div class="rv-card-row main"><span class="rv-k">効果</span><b>' + esc(r.desc || '') + '</b></div>' +
      '<div class="rv-card-row"><span class="rv-k">追加バフ</span><b>' + esc(extra) + '</b></div>' +
     '</div>' +
     '<em class="rv-card-auto">' + ico('check', 15) + 'キャラに自動で永久装着（着脱なし）</em>' +
     '<div class="rv-card-actions">' +
      '<button type="button" class="crane-btn-more rv-ok" data-act="crane-continue">OK！</button>' +
      '<button type="button" class="crane-btn-shop rv-chara-btn" data-act="crane-reveal-chara" data-arg="' + esc(r.skinId + ':' + r.kind) + '">キャラ詳細へ</button>' +
     '</div>' +
     (remain ? '<small class="rv-card-remain">まだ狙えるバフィー：残り' + remain + '体</small>' : '') +
    '</div>' +
   '</div>' +
  '</div>' +
 '</div>';
}

function craneInnerHTML() {
 var ownedCount = craneOwnedCharCount();
 var field = craneState.field;
 var result = craneState.result;
 var isResult = craneState.phase === 'result' && !!result;
 var isEmpty = craneState.phase === 'empty' || (!field.length && !isResult && !craneState.animating);
 var bs = craneButtonState();
 var lockMv = craneState.animating || craneState.phase !== 'aim' || isEmpty || isResult;
 var vw0 = 390, vh0 = 700;
 try { vw0 = Math.max(280, Number(window.innerWidth) || 390); vh0 = Math.max(320, Number(window.innerHeight) || 700); } catch (eC0) { /* noop */ }
 var capPx0 = cranePileSpec(vw0, vh0).capPx;
 var html = '<div class="crane-inner">';
 /* v51: 上バー完全撤去。v53: ステージは画面下端までフル表示（コントローラーは上に浮かせる） */
 html += '<div class="crane-stage" id="craneStage" data-phase="' + esc(craneState.phase) + '" data-claw-x="0" style="--cap-px:' + capPx0.toFixed(1) + 'px">' +
  '<div class="crane-glass" aria-hidden="true"></div>' +
  '<div class="crane-rail" aria-hidden="true"><i></i></div>' +
  '<div class="crane-trolley" id="craneTrolley" aria-hidden="true">' +
   '<span class="crane-node"></span>' +
   '<div class="crane-rope" id="craneRope" style="--co:1">' +
    '<span class="crane-claw-back">' + craneClawBackSVG() + '</span>' +
    '<span class="crane-held" id="craneHeld"></span>' +
    '<span class="crane-claw-front">' + craneClawFrontSVG() + '</span>' +
   '</div>' +
  '</div>' +
  '<div class="crane-pile-wrap" aria-hidden="true"><div class="crane-pile" id="cranePile">' + ((isResult || isEmpty) ? '' : cranePileHTML()) + '</div></div>' +
  '<div class="crane-msg" id="craneMsg" role="status" aria-live="polite"></div>';
 if (isEmpty) {
  html += '<div class="crane-empty" id="craneEmpty">' +
   '<div class="crane-empty-ico">' + ico(ownedCount ? 'check' : 'lock', 44) + '</div>' +
   '<b>' + (ownedCount ? 'すべて獲得済み！' : 'バフィーを狙うにはキャラを入手してね') + '</b>' +
   '<small>' + (ownedCount ? '所持キャラのバフィーをぜんぶ集めたよ' : 'キャラを手に入れると、その子のバフィーがクレーンに並ぶよ') + '</small>' +
  '</div>';
 }
 html += '</div>'; /* /stage */
 /* v53: コントローラーは専用スペースを作らずステージ上に直接フローティング（左=オレンジ台座＋赤玉シンプルレバー／右=オレンジ台座＋丸型ドクロ長押しボタン） */
 html += '<div class="crane-controls" id="craneControls">' +
  '<div class="crane-lever" id="craneLever" aria-label="レバーでクレーンを左右に動かす">' +
   '<span class="crane-lever-base" aria-hidden="true"></span>' +
   '<span class="crane-lever-stick" aria-hidden="true"><i class="crane-lever-ball"></i></span>' +
   '<button type="button" class="crane-move-btn left crane-lever-hit" data-crane-dir="-1" aria-label="クレーンを左へ動かす"' + (lockMv ? ' disabled' : '') + '></button>' +
   '<button type="button" class="crane-move-btn right crane-lever-hit" data-crane-dir="1" aria-label="クレーンを右へ動かす"' + (lockMv ? ' disabled' : '') + '></button>' +
  '</div>' +
  '<div class="crane-drop-ped" id="craneDropPed">' +
   '<span class="crane-ped-base" aria-hidden="true"></span>' +
   '<button type="button" class="crane-drop-btn skull" id="craneDropBtn" data-mode="' + esc(bs.mode) + '" aria-pressed="false" aria-label="' + esc(bs.lbl) + '"' + (bs.dis ? ' disabled' : '') + '>' +
    '<span class="crane-hold-fill" id="craneHoldFill" aria-hidden="true" data-w="0" style="width:0%"></span>' +
    '<span class="crane-drop-skull" aria-hidden="true">' + craneDropSkullSVG() + '</span>' +
   '</button>' +
   '<span class="crane-drop-txt"><span class="crane-drop-lbl" id="craneDropLbl">' + esc(bs.lbl) + '</span><small class="crane-drop-sub" id="craneDropSub">' + esc(bs.sub) + '</small></span>' +
  '</div>' +
 '</div>';
 html += '<div class="crane-hint">' + ico('help', 12) + '<span>レバーで移動 → ドクロボタンを長押しで下降・キャッチ・持ち上げ（離すと戻る）</span></div>';
 if (isResult) html += craneRevealHTML(result);
 html += '</div>';
 return html;
}
function renderCraneScreen() {
 return '<div id="craneRoot" class="crane-root crane-screen">' + craneInnerHTML() + '</div>';
}
function afterRenderCrane() {
 if (craneState.phase !== 'result' && !craneState.field.length && !craneState.animating) {
  if (craneBuffyPool().length) craneBuildField(); else craneSetPhase('empty');
 }
 craneApplyVisuals();
 craneStartLoop();
 onCleanup(function () { craneStopLoop(); craneClearTimers(); });
}
function refreshCraneShopBehind() {
 try { syncHeaderHUD(); } catch (e1) { /* noop */ }
}
/* v51: ショップの「挑戦する」→ 確認モーダル → OKで支払い＋硬貨投入音 → そのまま全画面クレーンへ */
function openCraneConfirm() {
 if (!P) return;
 var pool = craneBuffyPool();
 if (!pool.length) {
  try { toast(craneOwnedCharCount() ? 'すべて獲得済み！' : 'バフィーを狙うにはキャラを入手してね'); audioCall('error'); } catch (e0) { /* noop */ }
  return;
 }
 if (P.cranePaid) { openCraneGame(); return; }
 var free = craneFreeAvailable();
 if (free) {
  confirmModal('初回無料で遊ぶ？',
   '<p style="line-height:1.7">バフィー用クレーンゲーム。<b>初回は無料</b>で挑戦できるよ！<br>一度入ったら景品を開けるまで戻れないよ（景品を開けるまで何度でもつかみ直しOK）。</p>',
   '無料で挑戦する', function () { startCranePaid(true); }, 'green');
 } else {
  if (P.coins < CRANE_COST) {
   try { toast('コインが足りないよ（必要: ' + fmt(CRANE_COST) + '）'); audioCall('error'); } catch (e1) { /* noop */ }
   return;
  }
  confirmModal(fmt(CRANE_COST) + 'コイン入れて遊ぶ？',
   '<p style="line-height:1.7">バフィー用クレーンゲーム。<b>' + fmt(CRANE_COST) + 'コイン</b>を入れて挑戦するよ。<br>一度入ったら景品を開けるまで戻れないよ（景品を開けるまで何度でもつかみ直しOK）。</p>',
   fmt(CRANE_COST) + 'コインで挑戦する', function () { startCranePaid(false); }, 'orange');
 }
}
function startCranePaid(free) {
 if (!P) return;
 try { closeModal(true); } catch (e0) { /* noop */ }
 if (!free) {
  if (P.coins < CRANE_COST) { try { toast('コインが足りないよ'); audioCall('error'); } catch (e1) { /* noop */ } return; }
  P.coins -= CRANE_COST;
 } else {
  P.buffyCraneFreeUsed = true;
 }
 P.cranePaid = true; P.cranePaidFree = !!free;
 try { save(); flushSaveLocal(); } catch (e2) { /* noop */ }
 try { updateCurrencyUI(); syncHeaderHUD(); } catch (e3) { /* noop */ }
 try { audioCall('coinInsert'); vibrate([15, 30, 45]); } catch (e4) { /* noop */ }
 openCraneGame();
}
/* v51: 起動した瞬間に cranePaid が残っていたら全画面クレーンから即再開（未所持バフィー0体なら安全解除） */
function resumeCraneOnBoot() {
 if (!P || !P.cranePaid) return false;
 if (!craneBuffyPool().length) {
  P.cranePaid = false; P.cranePaidFree = false;
  try { saveLocalNoTouch(); } catch (e0) { /* noop */ }
  return false;
 }
 try { openCraneGame(); return screen === 'crane'; } catch (e1) { return false; }
}
function openCraneGame() {
 try { closeModal(true); } catch (e0) { /* noop */ }
 craneResetState();
 craneBuildField();
 if (!craneState.field.length || !craneBuffyPool().length) { craneBuildField(); craneState.phase = 'empty'; }
 /* v51: 入場時点で支払い済み（cranePaid=true）。1回目の長押しからすぐアームが下降する */
 if (P && P.cranePaid && craneState.phase !== 'empty' && craneState.field.length) {
  craneState.paidSession = true; craneState.paidFree = !!P.cranePaidFree;
 } else if (P && P.cranePaid) {
  P.cranePaid = false; P.cranePaidFree = false;
  try { save(); flushSaveLocal(); } catch (e1) { /* noop */ }
  show('shop', { anchor: 'shopBuySection' });
  return;
 }
 show('crane');
}

/* ---- v51: 支払いはショップの確認モーダルで完了済み ---- */
function craneEnsurePaid() {
 if (!P) return false;
 if (craneState.paidSession) return true;
 if (P.cranePaid) { craneState.paidSession = true; craneState.paidFree = !!P.cranePaidFree; return true; }
 return false;
}
/* レバー・ステージ・←→キーで狙う前にも、未払いなら先に払う。狙える状態なら true（v52: 高さキープ中も左右移動OK） */
function craneEnsurePaidForAim() {
 if (screen !== 'crane') return false;
 if (craneState.phase !== 'aim' && craneState.phase !== 'keep') return false;
 if (craneState.animating) return false;
 if (!craneState.field.length || craneState.phase === 'empty') return false;
 if (!craneState.paidSession) { if (!craneEnsurePaid()) return false; }
 return true;
}
/* ---- v52: 長押しでのばす（押している間だけ下へ・離したら高さキープ・キャッチで自動上昇） ---- */
function craneBeginHold() {
 if (!craneState.field.length) return;
 if (craneState.phase !== 'aim' && craneState.phase !== 'keep') return;
 if (craneState.animating) return;
 craneState.holding = true; craneState.animating = true;
 craneState.holdT = 0; craneState.liftProg = 0;
 craneState.hitIdx = -1; craneState.heldIdx = -1; craneState.caught = false;
 craneState.heldClone = false; craneState.heldDrop = 0; craneState.capExpr = 'normal';
 craneState.msg = '';
 craneState.targetX = null; craneState.dragging = false; craneState.btnDir = 0; craneState.keyL = false; craneState.keyR = false; craneSyncDir();
 craneSetPhase('drop');
 try { audioCall('uiTap'); } catch (e0) { /* noop */ }
}
function craneHoldDown() {
 if (screen !== 'crane') return;
 if (!craneState.field.length || craneState.phase === 'empty') return;
 if (craneState.phase === 'result' || craneState.phase === 'zoom' || craneState.phase === 'grab' || craneState.phase === 'lift' || craneState.phase === 'slip') return;
 if (craneState.holding) return;
 /* v51: 入場時点で支払い済み。1回目の長押しからすぐアームがのびる */
 if (!craneState.paidSession) return;
 if ((craneState.phase !== 'aim' && craneState.phase !== 'keep') || craneState.animating) return;
 craneBeginHold();
}
function craneHoldUp() {
 if (screen !== 'crane') return;
 if (!craneState.holding) return;
 /* v52: 離しても上に戻らない。次のフレームで「その高さキープ」へ切り替わる */
 craneState.holding = false;
}

/* ---- 結果の確定と続行 ---- */
function craneCommitWin(prize) {
 if (!prize) return false;
 /* v51: 景品の確定ではまだ戻れない。OK（craneContinue）を押した時だけ P.cranePaid=false に戻す */
 ownBuffyId(prize.id);
 track('purchases', 1);
 save();
 craneState.result = prize; craneState.resultFree = !!craneState.paidFree;
 try { syncHeaderHUD(); } catch (e1) { /* noop */ }
 try { updateCurrencyUI(); } catch (e2) { /* noop */ }
 try { audioCall('gachaImpact'); vibrate([25, 20, 50]); } catch (e4) { /* noop */ }
 refreshCraneShopBehind();
 return true;
}
function craneContinue() {
 if (craneState.animating) return;
 craneClearTimers();
 /* v51: 景品を開封してOKを押した時のみ先払いを解除して通常画面（ショップ）へ帰還 */
 if (P) { P.cranePaid = false; P.cranePaidFree = false; }
 try { save(); flushSaveLocal(); } catch (eSv) { /* noop */ }
 craneResetState();
 P.buffyCraneFreeUsed = P.buffyCraneFreeUsed ? true : P.buffyCraneFreeUsed;
 show('shop', { anchor: 'shopBuySection' });
}

/* ---- 入力（レバー・ステージのドラッグ・キーボード・長押しボタン） ---- */
function craneKeyDown(ev) {
 if (screen !== 'crane') return;
 var k = ev.key;
 if (k === 'ArrowLeft' || k === 'a' || k === 'A') { if (ev.preventDefault) ev.preventDefault(); if (!craneEnsurePaidForAim()) return; craneState.keyL = true; craneSyncDir(); }
 else if (k === 'ArrowRight' || k === 'd' || k === 'D') { if (ev.preventDefault) ev.preventDefault(); if (!craneEnsurePaidForAim()) return; craneState.keyR = true; craneSyncDir(); }
 else if (k === ' ' || k === 'Spacebar' || k === 'Enter') {
  if (ev.preventDefault) ev.preventDefault();
  if (ev.repeat) return;
  if (craneState.phase === 'result') craneRevealAdvance(); else craneHoldDown();
 }
}
function craneKeyUp(ev) {
 if (screen !== 'crane') return;
 var k = ev.key;
 if (k === 'ArrowLeft' || k === 'a' || k === 'A') { craneState.keyL = false; craneSyncDir(); }
 else if (k === 'ArrowRight' || k === 'd' || k === 'D') { craneState.keyR = false; craneSyncDir(); }
 else if (k === ' ' || k === 'Spacebar' || k === 'Enter') { craneHoldUp(); }
}
function craneReleaseButtons() {
 craneState.btnDir = 0; craneSyncDir();
 try {
  var bs = document.querySelectorAll('.crane-move-btn.pressing');
  for (var i = 0; i < bs.length; i++) bs[i].classList.remove('pressing');
 } catch (e0) { /* noop */ }
}
document.addEventListener('keydown', craneKeyDown);
document.addEventListener('keyup', craneKeyUp);
window.addEventListener('blur', function () {
 if (screen !== 'crane') return;
 craneState.keyL = false; craneState.keyR = false; craneSyncDir();
 craneState.dragging = false; craneState.dragId = null;
 craneHoldUp();
 craneReleaseButtons();
});
document.addEventListener('pointerdown', function (ev) {
 if (screen !== 'crane') return;
 var t = ev.target;
 if (!t || !t.closest) return;
 var holdBtn = t.closest('#craneDropBtn');
 if (holdBtn) {
  if (ev.button != null && ev.button !== 0) return;
  if (ev.preventDefault) ev.preventDefault();
  try { if (holdBtn.setPointerCapture) holdBtn.setPointerCapture(ev.pointerId); } catch (e0) { /* noop */ }
  craneHoldDown();
  return;
 }
 var dirBtn = t.closest('[data-crane-dir]');
 if (dirBtn) {
  if (dirBtn.disabled) return;
  if (ev.button != null && ev.button !== 0) return;
  if (ev.preventDefault) ev.preventDefault();
  if (!craneEnsurePaidForAim()) return;
  craneState.btnDir = Number(dirBtn.getAttribute('data-crane-dir')) || 0;
  craneState.targetX = null; craneState.dragging = false; craneState.dragId = null;
  craneState.leverId = ev.pointerId; craneState.leverDrag = true;
  dirBtn.classList.add('pressing');
  try { if (dirBtn.setPointerCapture) dirBtn.setPointerCapture(ev.pointerId); } catch (e1) { /* noop */ }
  craneSyncDir(); craneStartLoop();
  return;
 }
 var stage = t.closest('#craneStage');
 if (stage) {
  if (t.closest('button, [data-act]')) return;
  if (t.closest('#craneControls')) return; /* v53: 台座の余白タップでステージドラッグを始めない */
  if (ev.button != null && ev.button !== 0) return;
  if (!craneEnsurePaidForAim()) return;
  if (ev.preventDefault) ev.preventDefault();
  craneState.dragId = ev.pointerId; craneState.dragging = true;
  craneState.targetX = cranePointerToX(ev.clientX);
  craneState.btnDir = 0; craneState.keyL = false; craneState.keyR = false; craneSyncDir();
  try { if (stage.setPointerCapture) stage.setPointerCapture(ev.pointerId); } catch (e2) { /* noop */ }
  craneStartLoop();
 }
}, { passive: false });
document.addEventListener('pointermove', function (ev) {
 if (screen !== 'crane') return;
 if (craneState.leverDrag && craneState.leverId === ev.pointerId) {
  if (craneState.animating || (craneState.phase !== 'aim' && craneState.phase !== 'keep')) return;
  var lev = document.getElementById('craneLever');
  if (lev) {
   var lr = lev.getBoundingClientRect();
   var dir = ev.clientX < lr.left + lr.width / 2 ? -1 : 1;
   if (dir !== craneState.btnDir) {
    craneState.btnDir = dir;
    var lb = lev.querySelector('.crane-move-btn.left'), rb = lev.querySelector('.crane-move-btn.right');
    if (lb) lb.classList.toggle('pressing', dir < 0);
    if (rb) rb.classList.toggle('pressing', dir > 0);
    craneSyncDir();
   }
  }
  return;
 }
 if (!craneState.dragging || craneState.dragId !== ev.pointerId) return;
 craneState.targetX = cranePointerToX(ev.clientX);
});
function craneEndPointer(ev) {
 if (screen !== 'crane') return;
 if (craneState.dragging && (!ev || ev.pointerId == null || craneState.dragId === ev.pointerId || ev.type === 'pointercancel')) {
  craneState.dragging = false; craneState.dragId = null;
 }
 if (craneState.leverDrag && (!ev || ev.pointerId == null || craneState.leverId === ev.pointerId || ev.type === 'pointercancel')) {
  craneState.leverDrag = false; craneState.leverId = null;
 }
 craneHoldUp();
 craneReleaseButtons();
}
document.addEventListener('pointerup', craneEndPointer);
document.addEventListener('pointercancel', craneEndPointer);
try {
 var craneTestApi = {
  open: openCraneGame, state: craneState, advance: craneRevealAdvance,
  hit: craneDetectHit, metrics: craneMetrics, pointerToX: cranePointerToX, continueGame: craneContinue,
  holdDown: craneHoldDown, holdUp: craneHoldUp, ensurePaid: craneEnsurePaid, buttonState: craneButtonState,
  revealStage: function () { return craneState.rvStage; },
  rarityOfResult: function () { return craneState.result ? rarityOf(itemById('skin', craneState.result.skinId)) : ''; },
  skullSVG: craneSkullCapsuleSVG, pileHTML: cranePileHTML, modTexts: buffyModTexts,
  pileCells: cranePileCells, pileSpec: cranePileSpec, capTakeable: craneCapTakeable,
  capPxFor: craneCapPxFor, grabOffset: craneGrabOffset, catchDepth: craneCatchDepthFor, maxRope: craneMaxRopeH,
  clawBackSVG: craneClawBackSVG, clawFrontSVG: craneClawFrontSVG
 };
 window.BB_CRANE_V53 = craneTestApi;
 window.BB_CRANE_V51 = craneTestApi;
 window.BB_CRANE_V50 = craneTestApi; /* 互換エイリアス */
 window.BB_CRANE_V49 = craneTestApi; /* 互換エイリアス */
} catch (eCraneEx) { /* noop */ }

function renderShop() {
 if (isMobileUI()) return renderMobileShop();
 var html = topbar('');
 html += '<div class="coll-head">' +
  '<div class="coll-title">' + ico('brick', 24) + '<span>コレクション</span></div>' +
  '<div class="coll-jumps">' +
   '<button type="button" class="coll-jump-btn" data-act="coll-jump" data-arg="collSkinSection">' + ico('brick', 15) + 'キャラへ</button>' +
   '<button type="button" class="coll-jump-btn" data-act="coll-jump" data-arg="shopBuySection">' + ico('cart', 15) + 'ショップへ</button>' +
  '</div>' +
  '<button class="coll-auto-btn" data-act="auto-equip">' + ico('sparkle', 20) + '自動でつける</button>' +
  '<button class="coll-gacha-btn" data-act="nav" data-arg="gacha">' + ico('dice', 20) + 'ガチャへ狙いに行く</button>' +
  '</div>';
 /* v52: 左カテゴリレールと切替タブを撤去し、全幅1ページにキャラ→ショップをまとめて表示 */
 html += '<div class="coll-layout"><div class="coll-main">';
 html += '<section id="collSkinSection" class="coll-section">' + renderCollection('skin') + '</section>';
 html += '<section id="shopBuySection" class="coll-section">' +
  collSectionHeadHTML('cart', 'ショップ', 'バフィーのクレーンゲーム・アイテム・両替') +
  renderShopBuy() + '</section>';
 html += '</div></div>';
 return html;
}
function itemShopCardHTML(item) {
var price = priceOf(item);
var count = Number(P.items[item.id] || 0);
var priceLabel = price && price.coin && !price.gem ? 'コイン'+ fmt(price.coin) + 'で買う'
 : price && price.gem && !price.coin ? 'エメラルド'+ fmt(price.gem) + 'で買う' : null;
return '<div class="shop-card item-shop-card" data-shop-item="'+ esc(item.id) + '"><span class="rarity-pos">'+ rarityBadge(item) + '</span>'+
 '<div class="preview" style="background:'+ RARITY_GRAD[rarityOf(item)] + '">'+ itemIcon(item, 46) + '</div>'+
 '<div class="sc-name">'+ esc(itemDisplayName(item)) + '</div>'+
 '<div class="owned-count">所持 ×'+ count + '</div>'+
 (item.desc ? '<div class="sc-desc">'+ esc(item.desc) + '</div>' : '') +
 '<div class="sc-actions item-actions">'+
 (price
  ? '<button class="buy-btn" data-act="item-buy" data-arg="'+ esc(item.id) + ':1">'+
    (priceLabel ? esc(priceLabel) : priceHTML(price) + 'で買う') + '</button>'+
    '<button class="buy-btn bundle" data-act="item-buy" data-arg="'+ esc(item.id) + ':5">×5まとめ買い</button>'
  : '<button class="gacha-only-btn two-line" data-act="gacha-hunt" data-arg="item:'+ esc(item.id) + '">'+
    '<span class="go-main">ガチャ限定</span><span class="go-sub">入手先を見る</span></button>') +
 '</div></div>';

}
function renderShopBuy() {
 var html = '';
 html += '<h3 class="section-title">バフィーのクレーンゲーム</h3>' + craneShopCardHTML();
 html += '<h3 class="section-title">アイテム</h3><div class="shop-grid item-shop-grid">'+
  arr(D.ITEMS).slice().sort(function (a, b) {
   var ia = ITEM_ORDER.indexOf(a.id), ib = ITEM_ORDER.indexOf(b.id);
   return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  }).map(function (item) { return itemShopCardHTML(item); }).join('') + '</div>';
 var exchanges = [
  { from: { coin: 1500 }, to: { gem: 1 } },
  { from: { coin: 14000 }, to: { gem: 10 }, note: 'お得' },
  { from: { coin: 65000 }, to: { gem: 50 }, note: 'もっとお得' },
  { from: { gem: 1 }, to: { coin: 120 } },
  { from: { gem: 10 }, to: { coin: 1300 }, note: 'お得' },
  { from: { gem: 50 }, to: { coin: 7000 }, note: 'もっとお得' }
 ];
 function exLabel(ex) {
  function side(o) { return o.coin ? coinIco(19) + fmt(o.coin) : gemIco(19) + fmt(o.gem); }
  return side(ex.from) + ' → '+ side(ex.to) + (ex.note ? '（'+ ex.note + '）' : '');
 }
 html += '<h3 class="section-title">両替</h3><div class="exchange-grid">'+
  exchanges.map(function (ex, i) {
   var afford = canAfford({ coin: ex.from.coin || 0, gem: ex.from.gem || 0 });
   var cls = ex.to.gem ? 'to-gem' : 'to-coin';
   return '<button class="exchange-btn '+ cls + '" data-act="exchange" data-arg="'+ i + '"'+
    (afford ? '' : ' disabled') + '>'+ exLabel(ex) + '</button>';
  }).join('') + '</div>'+
  '<p class="exchange-note">コインからエメラルドへの両替は割高だよ。エメラルドはガチャやアイテムの購入にも使うから、使いすぎに注意してね。</p>';
 renderShopBuy._exchanges = exchanges;
 return html;
}

function equipButtonLabel(catKey) {
 return catKey === 'skin' ? '装備する' : '使う';
}
function equippedButtonLabel(catKey) {
 return catKey === 'skin' ? '装備中' : '使用中';
}
/* ---- スキンの特殊効果バッジ（一目でわかる表示） ---- */
var EFFECT_META = {
 score_up:      { icon: 'crown',    label: 'スコア',        color: '#ffd83d' },
 coin_up:       { icon: 'coin',     label: 'コイン',        color: '#ffb703' },
 exp_up:        { icon: 'chart',    label: '経験値',        color: '#3ddc84' },
 combo_grace:   { icon: 'flame',    label: 'コンボ猶予',    color: '#ff8a3d' },
 hp_up:         { icon: 'heart',    label: 'HP',            color: '#ff5a7a' },
 guard:         { icon: 'shield',   label: 'ガード',        color: '#7cc4ff' },
 junk_cut:      { icon: 'bomb',     label: 'おじゃま減',    color: '#b388ff' },
 damage_up:     { icon: 'swords',   label: '対戦ダメージ',  color: '#ff5252' },
 item_discount: { icon: 'backpack', label: 'アイテム価格',  color: '#90a4ae' },
 clear_bonus:   { icon: 'sparkle',  label: 'ライン消去',    color: '#ffd83d' },
 revive:        { icon: 'feather',  label: '復活',          color: '#69f0ae' }
};
function effectValueText(ef) {
 if (!ef) return '';
 if (ef.key === 'item_discount') return '-' + Math.round(Number(ef.value || 0) * 100) + '%';
 if (ef.unit === 'ratio') return '+' + Math.round(Number(ef.value || 0) * 100) + '%';
 if (ef.key === 'junk_cut') return '-' + ef.value + '個';
 if (ef.key === 'revive') return ef.value + '回';
 return '+' + ef.value;
}

/* ---- v24: コレクションの特殊効果を「大きく・高コントラスト」で見せる ---- */
function effectPillList(item) {
 var ef = item && item.effect;
 var list = Array.isArray(ef) ? ef : (ef ? [ef] : []);
 return list.filter(function (x) { return x && (x.key || typeof x === 'string'); });
}
function effectGalleryHTML(cat, item, big) {
 if (!item || cat !== 'skin') return '';
 var cls = 'fx-gallery' + (big ? ' big' : '');
 var list = effectPillList(item);
 if (!list.length) {
  return '<div class="' + cls + '"><span class="fx-pill none">' + ico('lock', 14) + '<b>効果なし</b><em>見た目だけ</em></span></div>';
 }
 return '<div class="' + cls + '">' + list.map(function (ef) {
  if (typeof ef === 'string') {
   return '<span class="fx-pill"><b>' + esc(ef) + '</b></span>';
  }
  var meta = EFFECT_META[ef.key] || EFFECT_META.score_up;
  return '<span class="fx-pill key-' + esc(ef.key) + '" style="--fxc:' + meta.color + '">' +
   '<i>' + ico(meta.icon, big ? 18 : 16) + '</i>' +
   '<b>' + esc(meta.label) + '</b><em>' + esc(effectValueText(ef)) + '</em></span>';
 }).join('') + '</div>';
}
function canUpgradeItem(cat, item) {
 if (!item) return false;
 return cat === 'skin' && effectPillList(item).length > 0;
}

/* ================= v21: スキン・アイコンなどのアップグレード =================
   所持済みのコレクションをコインで少しずつ強化する。
   Lv.1→Lv.5。1段階ごとに効果値が約10%ずつ上がる（強すぎない範囲）。
   アイコンはガジェットの威力（消すマス数・もらえるコイン・スコア加点）が上がる。 */
var UPGRADE_MAX = 5;
var UPGRADE_CATS = { skin: 1 }; /* 強化できるのはキャラ（スキン）だけ */
var UPGRADE_BASE_COIN = { N: 300, R: 600, SR: 1200, SSR: 2400, UR: 4200 };
function upgradesOf() {
 if (!P) return {};
 if (!P.upgrades || typeof P.upgrades !== 'object') P.upgrades = {};
 return P.upgrades;
}
function upgradeLevel(cat, id) {
 var u = upgradesOf();
 var m = u[cat] || {};
 return clamp(Number(m[id] || 1) || 1, 1, UPGRADE_MAX);
}
function setUpgradeLevel(cat, id, lv) {
 var u = upgradesOf();
 if (!u[cat]) u[cat] = {};
 u[cat][id] = clamp(Number(lv) || 1, 1, UPGRADE_MAX);
}
function upgradeCost(cat, item) {
 var lv = upgradeLevel(cat, item.id);
 if (lv >= UPGRADE_MAX) return null;
 var base = UPGRADE_BASE_COIN[rarityOf(item)] || 300;
 return { coin: Math.round(base * (1 + (lv - 1) * 0.8) / 10) * 10, gem: 0 };
}
function upgradeEffectMul(cat, id) { return 1 + 0.10 * (upgradeLevel(cat, id) - 1); }
function upgradeEffectTextAt(cat, item, lv) {
 var ef = item && item.effect;
 if (!ef || !ef.key) {
  return '見た目だけ（数値効果なし）';
 }
 var v = Number(ef.value || 0);
 var mul = 1 + 0.10 * (lv - 1);
 var label = (EFFECT_META[ef.key] || {}).label || '';
 if (ef.key === 'item_discount') return label + ' -' + Math.round(v * mul * 100) + '%';
 if (ef.unit === 'ratio') return label + ' +' + Math.round(v * mul * 100) + '%';
 if (ef.key === 'junk_cut') return label + ' -' + Math.round(v * mul) + '個';
 if (ef.key === 'revive') return label + ' ' + v + '回（Lv.5で2回）';
 return label + ' +' + Math.round(v * mul);
}
function upgradeEffectText(cat, item) { return upgradeEffectTextAt(cat, item, upgradeLevel(cat, item.id)); }
function upgradeModal(cat, id) {
 var item = itemById(cat, id);
 if (!item) return;
 if (!canUpgradeItem(cat, item)) {
  toast('特殊効果がないアイテムは強化できないよ');
  audioCall('error');
  return;
 }
 var lv = upgradeLevel(cat, item.id);
 var cost = upgradeCost(cat, item);
 var nextTxt = lv < UPGRADE_MAX ? upgradeEffectTextAt(cat, item, lv + 1) : '';
 var dots = '';
 for (var i = 1; i <= UPGRADE_MAX; i++) dots += '<i class="up-dot' + (i <= lv ? ' on' : '') + '"></i>';
 openModal('<h2>強化する</h2>' +
  '<div class="up-card">' + previewHTML(cat, item, true) + effectGalleryHTML(cat, item, true) +
  '<div class="center" style="font-weight:800;font-size:19px;margin-top:6px">' + esc(item.name) + '　' + rarityBadge(item) + '</div>' +
  (item.desc ? '<p class="center muted" style="margin-top:5px;line-height:1.55">' + esc(item.desc) + '</p>' : '') + '</div>' +
  '<div class="up-lv-row"><b>Lv.' + lv + ' / ' + UPGRADE_MAX + '</b><span class="up-dots">' + dots + '</span></div>' +
  '<div class="up-effect-row"><span>いま</span><b>' + esc(upgradeEffectText(cat, item)) + '</b></div>' +
  (cost ? '<div class="up-effect-row next"><span>つぎ</span><b>' + esc(nextTxt) + '</b></div>' +
   '<p class="center" style="margin-top:10px;font-weight:800">強化コスト：' + priceHTML(cost) + '</p>'
   : '<p class="center" style="margin-top:10px;font-weight:800;color:#ffd83d">最大まで強化済み！</p>') +
  '<div class="actions">' +
  (cost ? '<button class="btn green" data-act="do-upgrade" data-arg="' + cat + ':' + esc(item.id) + '">' + ico('up', 19) + '強化する（コイン' + fmt(cost.coin) + '）</button>' : '') +
  '<button class="btn ghost" data-act="modal-close">閉じる</button></div>');
}
function doUpgrade(cat, id) {
 var item = itemById(cat, id);
 if (!item || !isOwned(cat, id)) { toast('所持しているアイテムだけ強化できるよ'); audioCall('error'); return; }
 if (!canUpgradeItem(cat, item)) { toast('特殊効果がないアイテムは強化できないよ'); audioCall('error'); return; }
 var lv = upgradeLevel(cat, item.id);
 if (lv >= UPGRADE_MAX) { toast('これ以上は強化できないよ'); audioCall('error'); return; }
 var cost = upgradeCost(cat, item);
 if (!cost || !canAfford(cost)) { toast(lackMessage(cost)); audioCall('error'); return; }
 if (!spend(cost)) { toast(lackMessage(cost)); audioCall('error'); return; }
 setUpgradeLevel(cat, item.id, lv + 1);
 audioCall('buy');
 confetti(50);
 vibrate([30, 30, 60]);
 toast(esc(item.name) + ' を Lv.' + (lv + 1) + ' に強化したよ！');
 save();
 if (screen === 'play') { updateItemBarUI(); updateHudUI(); if (G) G.gadget = G.gadget || { def: equippedGadget(), left: gadgetCharges() }; }
 upgradeModal(cat, id);
}

/* ================= v21: アイコン・フレームのガジェット表記 ================= */
/* ================= v21: アイテムの説明・プレイ中の購入 ================= */
function itemPriceFor(id, count) {
 var item = null;
 item = consumableById(id);
 if (!item) return null;
 var base = priceOf(item);
 if (!base) return null;
 var discount = itemsAllowed() ? skinMods(false).itemDiscount : 0;
 return {
  coin: Math.floor((base.coin || 0) * (count || 1) * (1 - discount)),
  gem: Math.floor((base.gem || 0) * (count || 1) * (1 - discount)),
  base: base
 };
}
function itemFirstBonusPending(id) {
 if (!P) return false;
 if (!P.itemFirstBonus || typeof P.itemFirstBonus !== 'object') P.itemFirstBonus = {};
 return !P.itemFirstBonus[id];
}
function itemHelpHTML() {
 var list = arr(D.ITEMS).slice().sort(function (a, b) {
  var ia = ITEM_ORDER.indexOf(a.id), ib = ITEM_ORDER.indexOf(b.id);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
 });
 return '<div class="item-help"><p class="center muted" style="font-weight:800;line-height:1.6">' +
  (G && G.mode === 'dungeon'
   ? 'ダンジョン中は、宝箱で拾ったダンジョン専用アイテムだけを使えるよ（持ち帰りはできない）。所持が0個のアイテムは宝箱を探そう！'
   : 'プレイ中に使えるアイテムの効果だよ。所持数が0個のときは、その場で買えるよ（初回は+4個サービス！）。') + '</p>' +
  list.map(function (it) {
   var n = itemCountOf(it);
   var pr = itemPriceFor(it.id, 1);
   var inDungeon = !!(G && G.mode === 'dungeon');
   return '<div class="ih-row"><span class="ih-ico">' + itemIcon(it, 26) + '</span>' +
    '<div class="ih-body"><b>' + esc(itemDisplayName(it)) + '</b><span class="ih-desc">' + esc(it.desc || '') + '</span></div>' +
    '<span class="ih-right"><span class="ih-count">所持' + n + '</span>' + ((pr && !inDungeon) ? '<span class="ih-price">' + priceHTML(pr) + '</span>' : '') + '</span></div>';
  }).join('') + '</div>';
}
function openItemHelp() {
 openModal('<h2>アイテムって？</h2>' + itemHelpHTML() +
  '<div class="actions"><button class="btn" data-act="modal-close">わかった！</button></div>', { wide: true });
}
function openItemBuy(id, opts) {
 opts = opts || {};
 var item = null;
 item = consumableById(id);
 if (!item) return;
 /* ダンジョン中は購入させない（宝箱で拾った分だけ使う仕様） */
 if (G && G.mode === 'dungeon') { toast('ダンジョン中はアイテムを買えないよ。宝箱で拾おう！', 2000); return; }
 var pr = itemPriceFor(item.id, 1);
 var first = itemFirstBonusPending(item.id);
 var note = opts.need
  ? '<p class="center" style="font-weight:800;line-height:1.65">' + esc(opts.need) + '</p>'
  : '';
 openModal('<h2>' + esc(itemDisplayName(item)) + ' を買う？</h2>' +
  '<div class="buy-item-row"><span class="bi-ico">' + itemIcon(item, 46) + '</span>' +
  '<div class="bi-body"><b>' + esc(itemDisplayName(item)) + '</b><span>' + esc(item.desc || '') + '</span>' +
  '<span class="bi-count">所持 ' + Number(P.items[item.id] || 0) + '個</span></div></div>' + note +
  (first ? '<div class="first-bonus">' + ico('gift', 19) + '初回サービス +4個！</div>' : '') +
  '<p class="center" style="margin-top:10px;font-size:18px;font-weight:800">' + (pr ? priceHTML(pr) : '購入できません') + '</p>' +
  '<p class="center muted" style="font-weight:700">1個 + ' + (first ? '4個' : '0個') + ' を所持に追加するよ</p>' +
  '<div class="actions">' +
  (pr ? '<button class="btn green" data-act="buy-item-play" data-arg="' + esc(item.id) + '">' + ico('coin', 19) + '買って使う</button>' : '') +
  (opts.giveUp ? '<button class="btn ghost" data-act="item-buy-giveup">あきらめる</button>' : '<button class="btn ghost" data-act="modal-close">やめる</button>') + '</div>', { sticky: true });
}
function buyItemInPlay(id) {
 var item = null;
 item = consumableById(id);
 if (!item) return;
 if (G && G.mode === 'dungeon') { closeModal(true); if (G) G.paused = false; toast('ダンジョン中はアイテムを買えないよ。宝箱で拾おう！', 2000); return; }
 var pr = itemPriceFor(item.id, 1);
 if (!pr) { toast('このアイテムは買えないよ'); audioCall('error'); return; }
 if (!canAfford(pr)) { toast(lackMessage(pr)); audioCall('error'); return; }
 spend(pr);
 var first = itemFirstBonusPending(item.id);
 var got = 1 + (first ? 4 : 0);
 P.items[item.id] = Number(P.items[item.id] || 0) + got;
 if (!P.itemFirstBonus) P.itemFirstBonus = {};
 if (first) P.itemFirstBonus[item.id] = true;
 track('purchases', 1);
 audioCall('buy');
 confetti(first ? 70 : 30);
 toast(itemDisplayName(item) + ' を' + got + '個買ったよ！' + (first ? '（初回サービス +4個！）' : ''), 2400);
 save();
 closeModal(true);
 updateItemBarUI();
 /* 復活の羽を買ったら、その場ですぐ復活の確認に進む */
 if (G && screen === 'play' && G._feather && String(G._feather.id) === String(item.id) && !G.finished) {
  setTimeout(function () { if (G && !G.finished) reviveCountdown(item, G._reviveReason || 'jam'); }, 200);
 }
}

/* ---- コレクションの並び替え ---- */
var collSort = 'owned';
var COLL_SORTS = [
 ['owned', '所持優先'],
 ['coin_desc', 'コイン高い順'], ['coin_asc', 'コイン安い順'],
 ['gem_desc', 'エメラルド高い順'], ['gem_asc', 'エメラルド安い順'],
 ['rank_desc', 'ランク高い順'], ['rank_asc', 'ランク低い順']
];
function itemPriceVal(item) {
 var p = priceOf(item) || { coin: 0, gem: 0 };
 return { coin: Number(p.coin || 0), gem: Number(p.gem || 0) };
}
function collectionSortList(list, catKey) {
 var mode = collSort;
 return list.slice().sort(function (a, b) {
  var oa = isOwned(catKey, a.id) ? 0 : 1, ob = isOwned(catKey, b.id) ? 0 : 1;
  if (oa !== ob) return oa - ob; /* 所持しているものを基本上に */
  var pa = itemPriceVal(a), pb = itemPriceVal(b);
  var ra = ['N', 'R', 'SR', 'SSR', 'UR'].indexOf(rarityOf(a));
  var rb = ['N', 'R', 'SR', 'SSR', 'UR'].indexOf(rarityOf(b));
  if (mode === 'coin_desc') return (pb.coin - pa.coin) || (rb - ra);
  if (mode === 'coin_asc') return (pa.coin - pb.coin) || (ra - rb);
  if (mode === 'gem_desc') return (pb.gem - pa.gem) || (pb.coin - pa.coin) || (rb - ra);
  if (mode === 'gem_asc') return (pa.gem - pb.gem) || (pa.coin - pb.coin) || (ra - rb);
  if (mode === 'rank_desc') return (rb - ra) || (pb.coin - pa.coin);
  if (mode === 'rank_asc') return (ra - rb) || (pa.coin - pb.coin);
  return 0;
 });
}
function renderCollection(catKey) {
 var cat = CAT_BY_KEY[catKey];
 var baseItems = catItems(catKey);
 var items = collectionSortList(baseItems, catKey);
 var ownedCount = baseItems.filter(function (it) { return isOwned(catKey, it.id); }).length;
 var html = '<div class="spread" style="margin-bottom:9px"><b style="font-size:18px">'+ esc(cat.label) + '</b>'+
  '<span class="muted coll-owned-count" style="font-weight:800">所持 '+ ownedCount + '/ '+ baseItems.length + '</span></div>';
 if (!baseItems.length) return html + '<div class="card">まだ何もないよ</div>';
 html += '<div class="coll-sortbar" role="group" aria-label="並び替え">' + ico('shuffle', 16) +
  COLL_SORTS.map(function (sp) {
   return '<button class="coll-sort' + (collSort === sp[0] ? ' active' : '') + '" data-act="coll-sort" data-arg="' + sp[0] + '">' + esc(sp[1]) + '</button>';
  }).join('') +
  '<span class="coll-cols-group" role="group" aria-label="表示列数">' +
  '<button class="coll-cols-btn' + (collColsMode() === '1' ? ' active' : '') + '" data-act="coll-cols" data-arg="1" aria-pressed="' + (collColsMode() === '1' ? 'true' : 'false') + '">1列</button>' +
  '<button class="coll-cols-btn' + (collColsMode() === '2' ? ' active' : '') + '" data-act="coll-cols" data-arg="2" aria-pressed="' + (collColsMode() === '2' ? 'true' : 'false') + '">2列</button>' +
  '</span></div>';
 var gridClass = collColsMode() === '1' ? 'collection-list' : 'shop-grid collection-grid';
 html += '<div class="'+ gridClass + '">'+ items.map(function (item) {
  return collectionCardHTML(catKey, item);
 }).join('') + '</div>';
 /* v51: 新しく入手したキャラの「端から色がつく」演出は1回だけ見せたら既読にする */
 try {
  if (Array.isArray(P.newChars) && P.newChars.length) {
   var shownNew = items.filter(function (it) { return P.newChars.indexOf(String(it.id)) >= 0; }).map(function (it) { return String(it.id); });
   if (shownNew.length) { P.newChars = P.newChars.filter(function (id) { return shownNew.indexOf(String(id)) < 0; }); saveNoTouch(); }
  }
 } catch (eNc) { /* noop */ }
 return html;
}
/* v51: 未所持キャラの入手先ヒント（実データから自動判定） */
function skinAcquireHint(item) {
 if (!item) return '';
 if (item.source === 'buropasu' || item.passTheme) {
  var slot = String(item.passSlot || '');
  return 'ブロパス報酬（' + (slot.charAt(0) === 'p' ? 'プレミアム枠' : '無料枠') + '）';
 }
 if (priceOf(item)) return 'ショップで購入（コイン・エメラルド）';
 var src = [];
 try { src = gachaSourcesForItem(item); } catch (eG) { src = []; }
 if (src.length) return 'ガチャ（' + src.slice(0, 2).map(function (b) { return b.name; }).join('・') + (src.length > 2 ? ' など' : '') + '）';
 return 'ミッション・配布など';
}
/* v51: 未所持キャラの暗いシルエット（3×2ブロックの形が見える） */
function skinSilhouettePreviewHTML() {
 var cells = '';
 for (var i = 0; i < 6; i++) cells += '<i class="sil-blk"></i>';
 return '<div class="preview skin-sil" aria-hidden="true"><span class="skin-blocks sil-shape">' + cells + '</span></div>';
}
function collectionCardHTML(catKey, item) {
 var owned = isOwned(catKey, item.id);
 var equipped = String(P.equipped[catKey]) === String(item.id);
 var price = priceOf(item);
 var desc = item.desc || '';
 var canUp = canUpgradeItem(catKey, item);
 var ulv = canUp ? upgradeLevel(catKey, item.id) : 1;
 if (ulv > 1) desc += '［強化Lv.' + ulv + '：' + upgradeEffectText(catKey, item) + '］';
 var actions = '';
 if (catKey === 'skin') {
  actions += '<button class="preview-btn char-open-btn" data-act="char-open" data-arg="'+ esc(item.id) + '">キャラ詳細</button>';
 }
 if (owned && canUp) {
  actions += '<button class="up-btn" data-act="upgrade-item" data-arg="'+ catKey + ':'+ esc(item.id) + '">'+ ico('sparkle', 15) + '強化 Lv.' + ulv + '</button>';
 }
 if (owned) {
  actions += equipped
   ? '<button class="using-btn" disabled>'+ equippedButtonLabel(catKey) + '</button>'
   : '<button class="equip-btn" data-act="equip" data-arg="'+ catKey + ':'+ esc(item.id) + '">'+ equipButtonLabel(catKey) + '</button>';
 } else if (price) {
  var buyLabel = price.coin && !price.gem ? 'コイン'+ fmt(price.coin) + 'で買う'
   : price.gem && !price.coin ? 'エメラルド'+ fmt(price.gem) + 'で買う' : null;
  actions += '<button class="buy-btn" data-act="shop-buy" data-arg="'+ catKey + ':'+ esc(item.id) + '">'+
   (buyLabel ? esc(buyLabel) : priceHTML(price) + 'で買う') + '</button>';
 } else {
  actions += '<button class="gacha-only-btn" data-act="gacha-hunt" data-arg="'+ catKey + ':'+ esc(item.id) + '">'+ ico('dice', 15) + '入手先を見る</button>';
 }
 var isNewFill = owned && Array.isArray(P.newChars) && P.newChars.indexOf(String(item.id)) >= 0;
 var preview = owned ? previewHTML(catKey, item, false) : skinSilhouettePreviewHTML();
 var hintLine = !owned ? '<div class="sc-desc sil-hint">' + ico('lock', 13) + '入手先：' + esc(skinAcquireHint(item)) + '</div>' : '';
 var mstLine = owned ? '<div class="coll-mst">' + charMasteryBadgeHTML(item.id, { compact: true }) + '</div>' : '';
 return '<div class="shop-card collection-card cat-'+ catKey + (equipped ? ' equipped' : '') + (owned ? '' : ' unowned-sil') + (isNewFill ? ' coll-newfill' : '') + '" data-act="shop-card" data-item-card="'+ catKey + ':'+ esc(item.id) + '" data-arg="'+ catKey + ':'+ esc(item.id) + '">'+
  '<span class="rarity-pos">'+ rarityBadge(item) + '</span>'+
  (equipped ? '<span class="using-badge">'+ equippedButtonLabel(catKey) + '</span>'
   : owned ? '' : '<span class="unowned-badge">'+ ico('lock', 15) + '未所持</span>') +
  (isNewFill ? '<span class="newfill-overlay" aria-hidden="true"></span>' : '') +
  preview +
  '<div class="collection-main"><div class="sc-name">'+ esc(item.name) + '</div>'+
  mstLine +
  (desc ? '<div class="sc-desc">'+ esc(desc) + '</div>' : '') +
  hintLine +
  (owned && !price ? '<div class="sc-desc gacha-src-line">'+ esc(gachaSourceLabel(item)) + '</div>' : '') +
  '</div><div class="sc-actions">'+ actions + '</div>'+
  '</div>';
}

function shopCardTap(catKey, id) {
 var item = itemById(catKey, id);
 if (!item) return;
 if (catKey === 'skin') { openCharDetail(id); return; } /* v45: ブロスタ風キャラ詳細画面 */
 if (isOwned(catKey, id)) return;
 if (isGachaOnly(item)) {
  gachaHunt(catKey, id);
  return;
 }
 var price = priceOf(item);
 if (!canAfford(price)) {
  toast(lackMessage(price));
  audioCall('error');
 } else {
  toast('まだ持ってないよ。'+ costText(price) + 'で購入できます');
 }
}

/* ================= v45: ブロスタ風キャラクター詳細画面 =================
   左: レア度帯＋名前・役割・紹介文・キャラ別トロフィー・「選択」ボタン（「試す」ボタンは置かない）
   中央: 大きなキャラSVGビジュアル（ハイパー解放時は紫オーラ、標準背景のまま）
   右: 装備スロット（ギア×2・ガジェット・スターパワー・ハイパーチャージ）＋ぶら下がりバフィー3枠＋パワーLv.1〜11
   各スロットをタップすると吹き出し型の詳細ポップアップが右から伸びる。 */
var charDetailId = '';
var charPopupSlot = 'gadget';
var CHAR_RAR_BAND = { N: '#8ea2b8', R: '#3ba7f5', SR: '#a259e6', SSR: '#ffb02e', UR: '#ff4d4d' };
function charRarityBandColor(r) { return CHAR_RAR_BAND[r] || '#3ba7f5'; }
function charPopupClose() { charPopupSlot = 'gadget'; paintCharDetail(); }
function charGearById(id) {
 var list = D.CHAR_GEARS || [];
 for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
 return null;
}
function charSlotBoxHTML(slot, kind, iconName, label, state, sub, extraCls) {
 var active = (charPopupSlot === slot) ? ' active' : '';
 return '<button type="button" class="cd-slot cd-' + kind + (state ? '' : ' empty') + active + (extraCls ? ' ' + extraCls : '') + '" data-act="char-slot" data-arg="' + slot + '" aria-label="' + esc(label) + '">' +
  '<span class="cd-slot-ico">' + ico(iconName, 26) + '</span>' +
  '<span class="cd-slot-lbl">' + esc(label) + '</span>' +
  (sub ? '<span class="cd-slot-sub">' + esc(sub) + '</span>' : '') +
  '</button>';
}
/* v47: キャラ詳細の白いインラインパネル右端に、上部キーチェーンからぶら下がるぬいぐるみバフィー */
function charPopupBuffyHTML(skinId, kind) {
 var def = charBuffyDef(skinId, kind);
 if (!def) return '';
 var owned = hasBuffy(skinId, kind);
 var slotOn = owned && charSlotUnlocked(charStateOf(skinId), kind);
 var cap = owned
  ? '<b>' + esc(def.name) + '</b><small>' + esc(def.desc) + '</small><em>' + (slotOn ? '自動装着済み' : '自動装着済み（Lv.' + charSlotUnlockLv(kind) + 'で有効）') + '</em>'
  : '<span class="cd-hang-locked">ショップのクレーン<br>ゲームで入手</span>';
 return '<div class="cd-pop-hang' + (owned ? ' owned' : ' locked') + '" data-buffy-pop="' + esc(kind) + '">' +
  '<div class="cd-hang-plush">' + buffySvg(skinId, kind, { dim: !owned }) + '</div>' +
  '<div class="cd-hang-cap">' + cap + '</div></div>';
}
function charDetailInnerHTML(skinId) {
 var item = itemById('skin', skinId);
 if (!item) return '<div class="cd-root"><div class="cd-err">キャラが見つからなかったよ</div></div>';
 var kitItem = charKitData(skinId) || {};
 var kit = kitItem.kit || { gadgets: [], stars: [], hyper: '' };
 var st = charStateOf(skinId);
 var owned = isOwned('skin', skinId);
 var equipped = String(P.equipped.skin || '') === String(skinId);
 var rar = rarityOf(item);
 var band = charRarityBandColor(rar);
 var rarLabel = (D.RARITY_LABELS && D.RARITY_LABELS[rar]) || rar;
 var roleName = item.roleName || 'ファイター';
 var roleIcon = item.roleIcon || 'sword';
 var power = Math.max(1, Math.min(11, Number(st.power) || 1));
 var hyperDef = D.CHAR_HYPERS[kit.hyper] || null;
 var hyperOn = !!(power >= CHAR_SLOT_LV.hyper && st.hyperOwn && st.hyper >= 0 && hyperDef);
 var gadgetOwn = 0, starOwn = 0;
 if (st.gadgetOwn && st.gadgetOwn[0]) gadgetOwn++;
 if (st.gadgetOwn && st.gadgetOwn[1]) gadgetOwn++;
 if (st.starOwn && st.starOwn[0]) starOwn++;
 if (st.starOwn && st.starOwn[1]) starOwn++;
 var gSelIdx = (power >= CHAR_SLOT_LV.gadget && st.gadget >= 0 && st.gadgetOwn[st.gadget]) ? st.gadget : -1;
 var sSelIdx = (power >= CHAR_SLOT_LV.star && st.star >= 0 && st.starOwn[st.star]) ? st.star : -1;
 var gSel = gSelIdx >= 0 ? D.CHAR_GADGETS[kit.gadgets[gSelIdx]] : null;
 var sSel = sSelIdx >= 0 ? D.CHAR_STARS[kit.stars[sSelIdx]] : null;
 function gearOf(i) { var gid = st.gears && st.gears[i]; var g = gid ? charGearById(gid) : null; return (g && P.charGears && P.charGears[gid]) ? g : null; }
 var g0 = gearOf(0), g1 = gearOf(1);
 var buffyCount = buffyOwnedCount(skinId);
 var hasBuffyAny = buffyCount > 0;
 /* v52: バフィーの白っぽい虹色進化（レベル色・フレーム）はパワーLv.11以上だけ。ぬいぐるみ表示はLv.1からそのまま */
 var buffyLvOn = hasBuffyAny && power >= CHAR_SLOT_LV.hyper;
 var evoCls = (hyperOn ? ' evo-hyper' : '') + (buffyLvOn ? ' evo-irid' : '');
 var price = priceOf(item);
 var ctaLabel, ctaCls = 'cd-select';
 if (equipped) { ctaLabel = '選択中'; ctaCls += ' equipped'; }
 else if (owned) ctaLabel = '選択';
 else if (price) ctaLabel = '入手して選択';
 else ctaLabel = '入手先を見る';
 var html = '<div class="cd-root rar-' + rar + (hyperOn ? ' hyper-unlocked' : '') + (hasBuffyAny ? ' buffy-equipped' : '') + evoCls + '" data-char-id="' + esc(skinId) + '" data-evo="' + (hyperOn ? (buffyLvOn ? 'hyper-buffy' : 'hyper') : (buffyLvOn ? 'buffy' : 'normal')) + '" style="--band:' + band + ';--c1:' + esc((item.colors && item.colors[0]) || '#2f6fd6') + ';--c2:' + esc((item.colors && item.colors[1]) || '#5aa7ff') + '">';
 html += '<div class="cd-bg" aria-hidden="true"></div>';
 /* ---- 左カラム ---- */
 html += '<div class="cd-left">' +
  '<div class="cd-band">' +
   '<div class="cd-band-strip">' + esc(rarLabel) + '</div>' +
   '<div class="cd-name">' + esc(item.name) + '</div>' +
   '<div class="cd-role">' + ico(roleIcon, 20) + '<span>' + esc(roleName) + '</span></div>' +
  '</div>' +
  '<div class="cd-trophy"><span class="cd-trophy-ico">' + ico('trophy', 26) + '</span><div class="cd-trophy-main"><b>' + fmt(st.trophies || 0) + '</b><small>キャラトロフィー</small></div></div>' +
  (owned ? '<div class="cd-mst-box">' + charMasteryBadgeHTML(skinId) + '<small class="cd-mst-note">装備して遊ぶ・勝つ・高スコアで熟練度アップ</small></div>'
   : '<div class="cd-mst-box locked"><small class="cd-mst-note">' + ico('lock', 13) + '入手先：' + esc(skinAcquireHint(item)) + '</small></div>') +
  '<p class="cd-intro">' + esc(item.desc || '') + '</p>' +
  (owned ? '' : '<div class="cd-unowned-note">' + ico('lock', 14) + (price ? 'まだ持っていないよ（' + (price.coin ? 'コイン' + fmt(price.coin) : 'エメラルド' + fmt(price.gem)) + '）' : 'ガチャ限定キャラ') + '</div>') +
  '<div class="cd-actions">' +
   '<button type="button" class="' + ctaCls + '" data-act="char-select" data-arg="' + esc(skinId) + '"' + (equipped ? ' disabled' : '') + '>' + esc(ctaLabel) + '</button>' +
  '</div>' +
 '</div>';
 /* ---- 中央ビジュアル（v46: そのスキンの実際の3×2ブロックプレビューを大きく立体的に） ---- */
 var vc = skinPalette9(item);
 var vfx = skinFxOfItem(item);
 var visBlocks = '';
 for (var vb = 0; vb < 6; vb++) {
  var vbSvg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(vb, null, vc, item.id) : '';
  visBlocks += '<i style="--c:' + esc(vc[vb % vc.length]) + '">' + vbSvg + '</i>';
 }
 html += '<div class="cd-center">' +
  '<div class="cd-visual' + (hyperOn ? ' hyper-on' : '') + '">' +
   '<span class="cd-visual-ring r1"></span><span class="cd-visual-ring r2"></span>' +
   (hyperOn ? '<span class="cd-hyper-aura" aria-hidden="true">' +
    '<svg class="cd-hyper-flame" viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">' +
     '<path class="hf-out" d="M120 8C150 48 200 66 200 132c0 60-36 100-80 100s-80-40-80-100c0-34 18-56 32-76 6 28 20 38 28 26-8-28 0-56 20-74z"/>' +
     '<path class="hf-side l" d="M58 112c-22 14-34 34-34 58 0 22 12 42 30 52-6-18-8-34-2-52 4-14 4-38 6-58z"/>' +
     '<path class="hf-side r" d="M182 112c22 14 34 34 34 58 0 22-12 42-30 52 6-18 8-34 2-52-4-14-4-38-6-58z"/>' +
     '<path class="hf-mid" d="M120 44c22 32 54 48 54 94 0 46-24 74-54 74s-54-28-54-74c0-24 12-42 24-58 4 22 16 30 22 20-6-22-2-40 8-56z"/>' +
     '<path class="hf-in" d="M120 92c14 20 32 32 32 62 0 28-14 44-32 44s-32-16-32-44c0-16 8-28 16-38 4 12 12 16 16 10-2-12-4-22 0-34z"/>' +
     '<path class="hf-core" d="M120 128c8 10 16 18 16 34 0 14-8 24-16 24s-16-10-16-24c0-10 6-16 10-22 2 6 4 8 6 4z"/>' +
    '</svg></span>' : '') +
   '<span class="cd-visual-blocks' + skinEffectClass(item) + '" data-fx="' + esc(vfx.fam) + '" style="--skin-glow:' + esc(vfx.glow) + '">' + visBlocks + '</span>' +
   '<span class="cd-visual-floor"></span>' +
  '</div>' +
 '</div>';
 /* ---- 右カラム ---- */
 html += '<div class="cd-right">' +
  '<div class="cd-slots-top">' +
   (power < CHAR_SLOT_LV.gadget ? charSlotBoxHTML('gadget', 'gadget', 'lock', 'ガジェット', false, charSlotLockText('gadget'), 'locked') : charSlotBoxHTML('gadget', 'gadget', gSel ? gSel.icon : 'gadget_s', 'ガジェット', !!gSel, gSel ? gSel.name : (gadgetOwn + '/2 解放済み'))) +
   (power < CHAR_SLOT_LV.gear0 ? charSlotBoxHTML('gear0', 'gear', 'lock', 'ギア1', false, charSlotLockText('gear0'), 'locked') : charSlotBoxHTML('gear0', 'gear', g0 ? g0.icon : 'gear_d', 'ギア1', !!g0, g0 ? g0.name : '未装備')) +
   (power < CHAR_SLOT_LV.star ? charSlotBoxHTML('star', 'star', 'lock', 'スターパワー', false, charSlotLockText('star'), 'locked') : charSlotBoxHTML('star', 'star', sSel ? sSel.icon : 'star_s', 'スターパワー', !!sSel, sSel ? sSel.name : (starOwn + '/2 解放済み'))) +
   (power < CHAR_SLOT_LV.gear1 ? charSlotBoxHTML('gear1', 'gear', 'lock', 'ギア2', false, charSlotLockText('gear1'), 'locked') : charSlotBoxHTML('gear1', 'gear', g1 ? g1.icon : 'gear_d', 'ギア2', !!g1, g1 ? g1.name : '未装備')) +
   (power < CHAR_SLOT_LV.hyper ? charSlotBoxHTML('hyper', 'hyper', 'lock', 'ハイパーチャージ', false, charSlotLockText('hyper'), 'locked') : charSlotBoxHTML('hyper', 'hyper', hyperOn ? 'hyper' : 'hyper', 'ハイパーチャージ', hyperOn, hyperOn ? hyperDef.name : '未解放')) +
  '</div>' +
  /* v47: 5スロットのすぐ下に白いインラインパネルを常時表示（ポップアップではなく画面内に埋め込み）。下の3枠バフィーバーは削除。 */
  '<div class="cd-inline" id="charInline" data-inline-slot="' + esc(charPopupSlot || 'gadget') + '" aria-label="装備スロットの詳細">' + charPopupInnerHTML(skinId) + '</div>' +
  '<div class="cd-power">' +
   '<div class="cd-power-head"><span class="cd-power-badge' + (hyperOn ? ' flame' : '') + (buffyLvOn ? ' irid' : '') + '" data-badge-evo="' + (hyperOn ? (buffyLvOn ? 'irid-flame' : 'flame') : (buffyLvOn ? 'irid' : 'normal')) + '">' +
    (hyperOn ? '<svg class="cd-flame-badge" viewBox="0 0 44 50" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
     '<path class="fb-out" d="M22 2c7 9 17 13 17 28 0 11-7 18-17 18S5 41 5 30c0-7 4-12 8-17 1 6 4 8 6 5-2-6 0-12 3-16z"/>' +
     '<path class="fb-mid" d="M22 12c5 7 11 10 11 20 0 8-5 12-11 12s-11-4-11-12c0-6 3-10 6-14 1 5 4 6 5 4-1-4-1-7 0-10z"/>' +
     '<path class="fb-in" d="M22 26c3 4 6 6 6 12 0 5-3 8-6 8s-6-3-6-8c0-4 2-6 4-8 1 2 2 3 2 1z"/>' +
     '</svg>' : '') +
    '<b class="cd-power-num">' + power + '</b></span><b>パワー</b><span class="cd-power-max">最大11</span></div>' +
   '<div class="cd-power-bar">' + (function () { var o = ''; for (var i = 1; i <= 11; i++) o += '<i class="' + (i <= power ? 'on' : '') + '"></i>'; return o; })() + '</div>' +
   (power < 11
    ? '<button type="button" class="cd-power-up" data-act="char-power-up" data-arg="' + esc(skinId) + '">' + ico('power', 18) + '<span>パワーアップ</span><b>' + coinIco(16) + fmt(D.CHAR_POWER_COST[power - 1] || 500) + '</b></button>'
    : '<div class="cd-power-maxed">' + ico('crown_royal', 18) + 'レベル最大！</div>') +
   '<div class="cd-power-note">パワーを上げるとキャラ能力の効果がアップ（1レベルごとに+8%）</div>' +
  '</div>' +
 '</div>';
 html += '</div>';
 return html;
}
function charPopupInnerHTML(skinId) {
 var slot = charPopupSlot || 'gadget';
 if (slot !== 'gadget' && slot !== 'gear0' && slot !== 'star' && slot !== 'gear1' && slot !== 'hyper') slot = 'gadget';
 charPopupSlot = slot;
 var item = itemById('skin', skinId);
 var kitItem = charKitData(skinId) || {};
 var kit = kitItem.kit || { gadgets: [], stars: [], hyper: '' };
 var st = charStateOf(skinId);
 var pwr = Number(st.power) || 1;
 /* v47: インラインの白いパネルなので閉じる×ボタンは置かない（上部タブが選択中スロットと同期する） */
 var head = '';
 /* v46: パネル上部の5タブも本家準拠の並び（ガジェット→ギア1→スターパワー→ギア2→ハイパーチャージ）に統一 */
 var POP_TABS = [
  { slot: 'gadget', ico: 'gadget_s', label: 'ガジェット' },
  { slot: 'gear0', ico: 'gear_d', label: 'ギア1' },
  { slot: 'star', ico: 'star_s', label: 'スターパワー' },
  { slot: 'gear1', ico: 'gear_d', label: 'ギア2' },
  { slot: 'hyper', ico: 'hyper', label: 'ハイパー' }
 ];
 head += '<div class="cd-pop-tabs" role="tablist" aria-label="キャラ装備スロット">' + POP_TABS.map(function (tb) {
  return '<button type="button" role="tab" aria-selected="' + (charPopupSlot === tb.slot ? 'true' : 'false') + '" class="cd-pop-tab cd-pt-' + tb.slot + (charPopupSlot === tb.slot ? ' active' : '') + '" data-act="char-pop-tab" data-arg="' + tb.slot + '">' +
   '<span class="cd-pt-ico">' + ico(tb.ico, 16) + '</span><span>' + esc(tb.label) + '</span></button>';
 }).join('') + '</div>';
 if (slot === 'gear0' || slot === 'gear1') {
  var gi = slot === 'gear1' ? 1 : 0;
  var curId = st.gears[gi] || '';
  var gearLocked = pwr < charSlotUnlockLv(slot);
  var out = head + '<div class="cd-pop-title">' + ico('gear_d', 20) + 'ギア' + (gi + 1) + '（2つまで装備）</div>' +
   (gearLocked ? '<div class="cd-lock-banner">' + ico('lock', 15) + '<span>パワー' + charSlotLockText(slot) + '（いまLv.' + pwr + '）</span></div>' : '') +
   '<div class="cd-gear-grid">';
  (D.CHAR_GEARS || []).forEach(function (g) {
   var unlocked = !!(P.charGears && P.charGears[g.id]);
   var isEq = !gearLocked && curId === g.id;
   var usedOther = st.gears[1 - gi] === g.id;
   var dis = gearLocked || usedOther;
   out += '<button type="button" class="cd-gear-item' + (isEq ? ' eq' : '') + (unlocked ? '' : ' lock') + (usedOther ? ' used' : '') + (gearLocked ? ' slotlocked' : '') + '" data-act="char-gear" data-arg="' + esc(g.id) + ':' + gi + '"' + (dis ? ' disabled' : '') + '>' +
    '<span class="cd-gi-ico">' + ico(g.icon, 24) + '</span>' +
    '<span class="cd-gi-main"><b>' + esc(g.name) + '</b><small>' + esc(g.desc) + '</small></span>' +
    '<span class="cd-gi-state">' + (gearLocked ? charSlotLockText(slot) : (isEq ? '装備中' : (unlocked ? '装備' : coinIco(13) + fmt(g.cost)))) + '</span></button>';
  });
  out += '</div>';
  return out;
 }
 if (slot === 'gadget' || slot === 'star') {
  var isG = slot === 'gadget';
  var ids = isG ? kit.gadgets : kit.stars;
  var map = isG ? D.CHAR_GADGETS : D.CHAR_STARS;
  var selected = isG ? st.gadget : st.star;
  var owns = isG ? st.gadgetOwn : st.starOwn;
  var gsSlot = isG ? 'gadget' : 'star';
  var gsLocked = pwr < charSlotUnlockLv(gsSlot);
  var gsTitle = '<div class="cd-pop-title">' + ico(isG ? 'gadget_s' : 'star_s', 20) + (isG ? 'ガジェット（2択）' : 'スターパワー（2択）') + '</div>';
  var out2 = (gsLocked ? '<div class="cd-lock-banner">' + ico('lock', 15) + '<span>パワー' + charSlotLockText(gsSlot) + '（いまLv.' + pwr + '）</span></div>' : '');
  for (var i = 0; i < ids.length; i++) {
   var d = map[ids[i]]; if (!d) continue;
   var ownI = !!owns[i], selI = !gsLocked && ownI && selected === i;
   out2 += '<div class="cd-opt' + (selI ? ' eq' : '') + (gsLocked ? ' locked' : '') + '">' +
    '<span class="cd-opt-ico">' + ico(d.icon, 30) + '</span>' +
    '<span class="cd-opt-main"><b>' + esc(d.name) + '</b><small>' + esc(d.desc) + '</small></span>' +
    (gsLocked ? '<span class="cd-opt-tag lock">' + charSlotLockText(gsSlot) + '</span>'
     : selI ? '<span class="cd-opt-tag">選択中</span>'
     : ownI ? '<button type="button" class="cd-opt-btn" data-act="char-opt" data-arg="' + (isG ? 'gadget' : 'star') + ':' + i + ':select">選ぶ</button>'
     : '<button type="button" class="cd-opt-btn buy" data-act="char-opt" data-arg="' + (isG ? 'gadget' : 'star') + ':' + i + ':unlock">' + coinIco(13) + fmt(isG ? D.CHAR_UNLOCK_COST.gadget : D.CHAR_UNLOCK_COST.star) + 'で解放</button>') +
    '</div>';
  }
  return head + gsTitle +
   '<div class="cd-pop-flex"><div class="cd-pop-body">' + out2 + '</div>' +
   charPopupBuffyHTML(skinId, isG ? 'gadget' : 'star') + '</div>';
 }
 if (slot === 'hyper') {
  var hd = D.CHAR_HYPERS[kit.hyper];
  if (!hd) return head + '<div class="cd-pop-title">ハイパーチャージ</div><div class="cd-pop-note">このキャラにハイパーチャージはありません。</div>';
  var hLocked = pwr < charSlotUnlockLv('hyper');
  var ownH = !!st.hyperOwn && !hLocked;
  var out3 = (hLocked ? '<div class="cd-lock-banner">' + ico('lock', 15) + '<span>パワー' + charSlotLockText('hyper') + '（いまLv.' + pwr + '）</span></div>' : '') +
   '<div class="cd-opt' + (ownH ? ' eq' : '') + '">' +
    '<span class="cd-opt-ico hyper">' + ico(hd.icon || 'hyper', 32) + '</span>' +
    '<span class="cd-opt-main"><b>' + esc(hd.name) + '</b><small>' + esc(hd.desc) + '</small>' +
     '<em class="cd-opt-buffy">ゲージMAXで発動・' + (Number(hd.turns) || 5) + '手のあいだ効果が続く（プレイ画面のゲージで確認）</em></span>' +
    (hLocked ? '<span class="cd-opt-tag lock">' + charSlotLockText('hyper') + '</span>'
     : ownH ? '<span class="cd-opt-tag hyper">解放済み</span>'
     : '<button type="button" class="cd-opt-btn buy hyper" data-act="char-hyper-unlock">' + coinIco(13) + fmt(D.CHAR_UNLOCK_COST.hyper) + 'で解放</button>') +
   '</div>';
  return head + '<div class="cd-pop-title">' + ico('hyper', 22) + 'ハイパーチャージ</div>' +
   '<div class="cd-pop-flex"><div class="cd-pop-body">' + out3 + '</div>' + charPopupBuffyHTML(skinId, 'hyper') + '</div>';
 }
 return head;
}
function paintCharDetail() {
 var root = document.getElementById('charDetailRoot');
 if (!root) return;
 root.innerHTML = charDetailInnerHTML(charDetailId);
}
/* v46: キャラ詳細はブロパスと同じ通常画面（ヘッダーを映したままの全画面ビュー） */
function renderCharaScreen() {
 var item = itemById('skin', charDetailId);
 var head = topbar(ico('people', 24) + 'キャラ詳細', { backAct: 'nav', backArg: 'shop' });
 if (!item) return head + '<div class="card">キャラが見つからなかったよ</div>';
 return head +
  '<div class="cd-page">' +
   '<div class="cd-page-top">' +
    '<button type="button" class="cd-back-btn" data-act="nav" data-arg="shop">' + ico('back', 18) + '<span>一覧へ戻る</span></button>' +
    '<div class="cd-page-crumb">コレクション ＞ ' + esc(item.name) + '</div>' +
   '</div>' +
   '<div id="charDetailRoot" class="cd-modal-wrap">' + charDetailInnerHTML(charDetailId) + '</div>' +
  '</div>';
}
function openCharDetail(skinId) {
 var item = itemById('skin', skinId);
 if (!item) { toast('キャラが見つからなかったよ'); return; }
 charDetailId = String(skinId);
 charPopupSlot = 'gadget';
 try { closeModal(true); } catch (eM) { /* noop */ }
 show('chara');
}
function charRefreshBehind() {
 try { if (typeof refreshCollectionCard === 'function') refreshCollectionCard('skin', charDetailId); } catch (e) { /* noop */ }
 updateCurrencyUI();
}
function charSelectSkin(skinId) {
 var item = itemById('skin', skinId);
 if (!item) return;
 if (!isOwned('skin', skinId)) {
  var price = priceOf(item);
  if (!price) { closeModal(true); gachaHunt('skin', skinId); return; }
  if (!canAfford(price)) { toast(lackMessage(price)); audioCall('error'); return; }
  spend(price);
  if (!Array.isArray(P.owned.skin)) P.owned.skin = [];
  P.owned.skin.push(skinId);
  try { addCharQuest(skinId); } catch (eCq) { /* noop */ }
  markNewChar(skinId);
  confetti(50);
  audioCall('buy');
 }
 var prev = P.equipped.skin;
 P.equipped.skin = skinId;
 try { syncSkinEngine(); } catch (eS) { /* noop */ }
 save();
 audioCall('uiConfirm');
 toast('「' + item.name + '」を選択したよ！');
 charRefreshBehind();
 paintCharDetail();
}
function charPowerUp(skinId) {
 var st = charStateOf(skinId);
 if ((Number(st.power) || 1) >= 11) { toast('パワーはもう最大だよ！'); return; }
 var cost = Number(D.CHAR_POWER_COST[(Number(st.power) || 1) - 1] || 500);
 if (P.coins < cost) { toast('コインが足りないよ（必要: ' + fmt(cost) + '）'); audioCall('error'); return; }
 P.coins -= cost;
 st.power = (Number(st.power) || 1) + 1;
 save();
 audioCall('buy');
 confetti(40);
 var unlockMsg = st.power === 7 ? 'ガジェットが解放されたよ！' : (st.power === 8 ? 'ギア1が解放されたよ！' : (st.power === 9 ? 'スターパワーが解放されたよ！' : (st.power === 10 ? 'ギア2が解放されたよ！' : (st.power === 11 ? 'ハイパーチャージが解放できるようになったよ！' : ''))));
 toast('パワー Lv.' + st.power + 'にアップ！' + (unlockMsg ? ' ' + unlockMsg : ''));
 charRefreshBehind();
 paintCharDetail();
}
function charGearAction(gearId, gi) {
 var g = charGearById(gearId);
 if (!g) return;
 var st = charStateOf(charDetailId);
 gi = Number(gi) === 1 ? 1 : 0;
 var gSlot = gi === 1 ? 'gear1' : 'gear0';
 if (!charSlotUnlocked(st, gSlot)) { toast('ギア' + (gi + 1) + 'はパワー' + charSlotLockText(gSlot) + 'されるよ'); audioCall('error'); return; }
 if (!P.charGears) P.charGears = {};
 if (st.gears[gi] === gearId) { st.gears[gi] = ''; save(); audioCall('uiTap'); charRefreshBehind(); paintCharDetail(); return; }
 if (!P.charGears[gearId]) {
  if (P.coins < g.cost) { toast('コインが足りないよ（必要: ' + fmt(g.cost) + '）'); audioCall('error'); return; }
  P.coins -= g.cost;
  P.charGears[gearId] = 1;
  audioCall('buy');
  toast('ギア「' + g.name + '」を解放したよ！');
 } else audioCall('uiConfirm');
 if (st.gears[1 - gi] === gearId) st.gears[1 - gi] = '';
 st.gears[gi] = gearId;
 save();
 charRefreshBehind();
 paintCharDetail();
}
function charOptAction(type, idx, mode) {
 var st = charStateOf(charDetailId);
 var kit = charKitData(charDetailId); if (!kit || !kit.kit) return;
 var isG = type === 'gadget';
 var owns = isG ? st.gadgetOwn : st.starOwn;
 idx = Number(idx) === 1 ? 1 : 0;
 var oSlot = isG ? 'gadget' : 'star';
 if (!charSlotUnlocked(st, oSlot)) { toast((isG ? 'ガジェット' : 'スターパワー') + 'はパワー' + charSlotLockText(oSlot) + 'されるよ'); audioCall('error'); return; }
 if (mode === 'unlock') {
  if (owns[idx]) return;
  var cost = isG ? D.CHAR_UNLOCK_COST.gadget : D.CHAR_UNLOCK_COST.star;
  if (P.coins < cost) { toast('コインが足りないよ（必要: ' + fmt(cost) + '）'); audioCall('error'); return; }
  P.coins -= cost;
  owns[idx] = 1;
  audioCall('buy');
  confetti(40);
  toast((isG ? 'ガジェット' : 'スターパワー') + 'を解放したよ！');
 }
 if (owns[idx]) {
  if (isG) st.gadget = idx; else st.star = idx;
  save();
  audioCall('uiConfirm');
  charRefreshBehind();
  paintCharDetail();
 }
}
function charHyperUnlock() {
 var st = charStateOf(charDetailId);
 if (st.hyperOwn) return;
 if ((Number(st.power) || 1) < 11) { toast('ハイパーチャージはパワーLv.11で解放できるよ'); audioCall('error'); return; }
 var cost = D.CHAR_UNLOCK_COST.hyper;
 if (P.coins < cost) { toast('コインが足りないよ（必要: ' + fmt(cost) + '）'); audioCall('error'); return; }
 P.coins -= cost;
 st.hyperOwn = 1; st.hyper = 1;
 save();
 audioCall('buy');
 confetti(60);
 toast('ハイパーチャージを解放！紫オーラが目覚めたよ');
 charRefreshBehind();
 paintCharDetail();
}
/* v45: キャラクター画面を公開（テスト・他モジュール用） */
try {
 window.BB_CHAR_V45 = { open: openCharDetail, paint: paintCharDetail };
} catch (eEx) { /* noop */ }

function skinTryOn(id) {
 var item = itemById('skin', id);
 if (!item) return;
 var cols = skinPalette9(item);
 var fxd = skinFxOfItem(item);
 var owned = isOwned('skin', id);
 var equipped = String(P.equipped.skin) === String(id);
 openModal('<h2>試着プレビュー</h2>'+
  '<p class="center" style="font-weight:800;font-size:19px;margin-bottom:10px">'+ esc(item.name) + '　'+ rarityBadge(item) + '</p>'+
  '<div class="try-board skin-effect-anim'+ skinEffectClass(item) +'" data-fx="'+ fxd.fam +'" style="--skin-glow:'+ esc(fxd.glow) +'">'+
   cols.map(function (c, i) {
    var svg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(i, null, cols, item.id) : '';
    return '<i style="--c:'+ esc(c) + '">'+ svg + '</i>';
   }).join('') + '</div>'+
  effectGalleryHTML('skin', item, true) +
  '<p class="try-fx-label">質感：'+ esc(skinFxLabel(item)) + '</p>'+
  '<p class="center muted" style="font-weight:800;line-height:1.65">このスキンを装備すると、盤面とピースがこの9色＋'+ esc(skinFxLabel(item)) + 'の質感になり、効果音もこのスキンの音に切り替わるよ。</p>'+
  '<div class="actions">'+
  (owned && canUpgradeItem('skin', item) ? '<button class="btn purple" data-act="upgrade-item" data-arg="skin:'+ esc(id) + '">' + ico('sparkle', 18) + '強化する（Lv.' + upgradeLevel('skin', id) + '）</button>' : '') +
  (owned && !equipped ? '<button class="btn green" data-act="skin-try-equip" data-arg="'+ esc(id) + '">このスキンを装備する</button>'
   : (equipped ? '<button class="btn" disabled>装備中</button>' : '<button class="btn" data-act="shop-buy" data-arg="skin:'+ esc(id) + '">買って使う</button>')) +
  '<button class="btn ghost" data-act="modal-close">閉じる</button></div>');
}
function shopPreview(catKey, id) {
 var item = itemById(catKey, id);
 if (!item) return;
 openModal('<h2>プレビュー</h2>'+ previewHTML(catKey, item, true) +
  '<div class="center" style="font-weight:800;font-size:19px">'+ esc(item.name) + '　'+ rarityBadge(item) + '</div>' +
  (item.desc ? '<p class="center muted" style="margin-top:7px;line-height:1.6">'+ esc(item.desc) + '</p>' : '') +
  effectGalleryHTML(catKey, item, true) +
  '<div class="actions">' +
  (isOwned(catKey, item.id) && canUpgradeItem(catKey, item) ? '<button class="btn green" data-act="upgrade-item" data-arg="'+ catKey + ':'+ esc(item.id) + '">' + ico('sparkle', 18) + '強化する（Lv.' + upgradeLevel(catKey, item.id) + '）</button>' : '') +
  '<button class="btn" data-act="modal-close">閉じる</button></div>');
}

function buyEquipable(catKey, id) {
 var item = itemById(catKey, id);
 if (!item || isOwned(catKey, id)) return;
 var price = priceOf(item);
 if (!price) { toast('ガチャでのみ入手可能です'); audioCall('error'); return; }
 if (!canAfford(price)) { toast(lackMessage(price)); audioCall('error'); return; }
 openModal('<h2>購入する？</h2>'+ previewHTML(catKey, item, true) +
  '<div class="center" style="font-weight:800;font-size:19px">'+ esc(item.name) + '　'+ rarityBadge(item) + '</div>'+
  (item.desc ? '<p class="center muted" style="margin-top:7px;line-height:1.6">'+ esc(item.desc) + '</p>': '') +
  '<p class="center" style="margin-top:11px;font-size:18px">'+ priceHTML(price) + '</p>'+
  '<div class="actions"><button class="btn ghost" data-act="modal-close">やめる</button>'+
  '<button class="btn" data-act="shop-buy-confirm" data-arg="'+ catKey + ':'+ esc(item.id) + '">買う</button></div>');
}
function confirmBuyEquipable(catKey, id) {
 var item = itemById(catKey, id);
 var price = priceOf(item);
 if (!item || !spend(price)) { toast(lackMessage(price)); return; }
 var prevEquipped = P.equipped[catKey];
 P.owned[catKey].push(item.id);
 if (catKey === 'skin') { try { addCharQuest(item.id); } catch (eCq2) { /* noop */ } markNewChar(item.id); }
 track('purchases', 1);
 audioCall('buy');
 confetti(40);
 save();
 closeModal(true);
 /* 部分描画: 該当カードと通貨だけ更新（画面全体は描き直さない） */
 refreshCollectionCard(catKey, item.id);
 queueEquipAsk([{ cat: catKey, item: item }], function () {
  refreshCollectionCard(catKey, item.id);
  if (prevEquipped != null && String(prevEquipped) !== String(item.id)) refreshCollectionCard(catKey, prevEquipped);
 });
}
function buyItem(id, count) {
 var item = null;
 item = consumableById(id);
 if (!item) return;
 var base = priceOf(item);
 if (!base) { toast('「'+ itemDisplayName(item) + '」はガチャでのみ入手できるよ'); audioCall('error'); return; }
 var discount = skinMods(false).itemDiscount;
 var price = {
  coin: Math.floor(base.coin * count * (1 - discount)),
  gem: Math.floor(base.gem * count * (1 - discount))
 };
 if (!canAfford(price)) { toast(lackMessage(price)); audioCall('error'); return; }
 spend(price);
 P.items[item.id] = Number(P.items[item.id] || 0) + count;
 track('purchases', 1);
 audioCall('buy');
 toast(itemDisplayName(item) + '×'+ count + '買ったよ！');
 save();
 refreshShopItemCard(item.id);
}
/* ================= ミッション画面（v36 豪華版） ================= */
var missionTab = 'all';     /* all | claimable | daily | weekly | ach */
var achShown = 60;
var achFilter = 'all';
var MISSION_KIND_LABEL = { daily: 'デイリー', weekly: 'ウィークリー', monthly: 'マンスリー', ach: '実績' };
function missionKindIcon(kind) { return kind === 'monthly' ? 'crown' : (kind === 'weekly' ? 'calendar' : (kind === 'ach' ? 'trophy' : 'flag')); }
function missionKindRank(kind) { return kind === 'daily' ? 0 : (kind === 'weekly' ? 1 : (kind === 'monthly' ? 2 : 3)); }
/* v52: 通常ミッション受取で入るブロパスXPの目安（現在の倍率を反映） */
function bpXpTextFor(kind) {
 var base = kind === 'daily' ? 30 : (kind === 'weekly' ? 90 : (kind === 'ach' ? 60 : 0));
 if (!base) return '';
 var mul = 1;
 try { if (typeof window.getBuropasuXpMult === 'function') mul = Number(window.getBuropasuXpMult()) || 1; } catch (e) { mul = 1; }
 return '+ ' + fmt(Math.round(base * mul)) + ' ブロパスXP' + (mul > 1 ? '（XP' + mul + '倍中）' : '');
}
function missionRewardChipsHTML(r) {
 var out = '';
 if (r && r.coin) out += '<span class="mi-rchip coin">' + coinIco(15) + '<b>+' + fmt(r.coin) + '</b></span>';
 if (r && r.gem) out += '<span class="mi-rchip gem">' + gemIco(15) + '<b>+' + fmt(r.gem) + '</b></span>';
 if (r && r.exp) out += '<span class="mi-rchip exp">' + ico('chart', 14) + '<b>+' + fmt(r.exp) + '</b></span>';
 return out || '<span class="mi-rchip plain"><b>報酬</b></span>';
}
function missionRemainText(m, kind) {
 var target = missionTarget(m);
 var prog = Math.min(missionProgress(m, kind), target);
 if (missionClaimed(m, kind)) return '受け取り済み';
 var remain = Math.max(0, target - prog);
 if (remain <= 0) return '達成！受け取れるよ';
 return 'あと ' + fmt(remain) + ' 必要';
}
function missionItemHTML(m, kind) {
 var target = missionTarget(m);
 var prog = Math.min(missionProgress(m, kind), target);
 var claimed = missionClaimed(m, kind);
 var done = missionDone(m, kind);
 var claimable = done && !claimed;
 var r = missionReward(m);
 var pct = clamp(prog / target * 100, 0, 100);
 var cls = 'mission-item kind-' + kind + (claimed ? ' claimed' : '') + (claimable ? ' claimable' : '') + (done ? ' done' : '');
 return '<div class="' + cls + '">' +
  '<div class="mi-ico kind-' + kind + '">' + ico(missionKindIcon(kind), 24) + '</div>' +
  '<div class="mi-main">' +
   '<div class="mi-top"><div class="mi-name-wrap">' +
    '<span class="mi-kind-tag kind-' + kind + '">' + MISSION_KIND_LABEL[kind] + '</span>' +
    '<div class="mi-name">' + esc(m.name) + '</div></div>' +
    '<div class="mi-reward">' + missionRewardChipsHTML(r) + '</div></div>' +
   (m.desc ? '<div class="mi-desc">' + esc(m.desc) + '</div>' : '') +
   '<div class="mi-bar-row">' +
    '<div class="mi-progress-wrap">' +
     '<div class="progress ' + ((kind === 'weekly' || kind === 'monthly') ? 'weekly-bar' : 'mission-bar') + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
     '<div class="mi-counts"><span class="mi-count">' + fmt(prog) + ' / ' + fmt(target) + '</span>' +
     '<span class="mi-remain' + (claimable ? ' ready' : '') + '">' + missionRemainText(m, kind) + '</span></div>' +
    '</div>' +
    (claimed
     ? '<span class="mi-done-stamp">' + ico('check', 15) + '受取済</span>'
     : '<button class="btn small claim-btn' + (claimable ? ' ready' : '') + '" data-act="claim-mission" data-arg="' + kind + ':' + esc(m.id) + '" ' + (claimable ? '' : 'disabled') + '>受け取る</button>') +
   '</div>' +
  '</div></div>';
}
function missionSectionHead(icon, cls, title, chipCls, chip, sub) {
 return '<div class="mission-sec-head"><span class="ms-ico ' + cls + '">' + ico(icon, 22) + '</span>' +
  '<span class="ms-title">' + title + '</span>' +
  (chip ? '<span class="ms-chip ' + chipCls + '">' + chip + '</span>' : '') +
  '<span class="ms-sub">' + sub + '</span></div>';
}
function renderMissionList(list, style) {
 return '<div class="mission-list' + (style ? ' ' + style : '') + '">' + list.map(function (e) {
  return missionItemHTML(e.m, e.kind);
 }).join('') + '</div>';
}
function renderMissions() {
 ensureMissions();
 var html = topbar(ico('flag', 26) + 'ミッション');
 var dowNames = ['日曜', '月曜', '火曜', '水曜', '木曜', '金曜', '土曜'];
 var daily = currentMissions('daily');
 var weekly = currentMissions('weekly');
 var monthly = currentMissions('monthly');
 var charQuests = currentMissions('char');
 var ach = currentMissions('ach');
 var entries = [];
 daily.forEach(function (m) { entries.push({ m: m, kind: 'daily' }); });
 weekly.forEach(function (m) { entries.push({ m: m, kind: 'weekly' }); });
 monthly.forEach(function (m) { entries.push({ m: m, kind: 'monthly' }); });
 charQuests.forEach(function (m) { entries.push({ m: m, kind: 'char' }); });
 ach.forEach(function (m) { entries.push({ m: m, kind: 'ach' }); });
 var claimables = entries.filter(function (e) { return !missionClaimed(e.m, e.kind) && missionDone(e.m, e.kind); });
 claimables.sort(function (x, y) {
  var rx = missionReward(x.m), ry = missionReward(y.m);
  return (missionKindRank(x.kind) - missionKindRank(y.kind)) || ((ry.coin + ry.gem * 100) - (rx.coin + rx.gem * 100));
 });
 var claimTotal = { coin: 0, gem: 0, exp: 0 };
 claimables.forEach(function (e) { var r = missionReward(e.m); claimTotal.coin += r.coin; claimTotal.gem += r.gem; claimTotal.exp += r.exp; });
 function countClaim(kind) { return entries.filter(function (e) { return e.kind === kind && !missionClaimed(e.m, e.kind) && missionDone(e.m, e.kind); }).length; }
 var dailyClaimN = countClaim('daily'), weeklyClaimN = countClaim('weekly'), monthlyClaimN = countClaim('monthly'), charClaimN = countClaim('char'), achClaimN = countClaim('ach');
 var dailyDone = daily.filter(function (m) { return missionDone(m, 'daily'); }).length;
 var dailyClaimed = daily.filter(function (m) { return missionClaimed(m, 'daily'); }).length;
 var weeklyDone = weekly.filter(function (m) { return missionDone(m, 'weekly'); }).length;
 var weeklyClaimed = weekly.filter(function (m) { return missionClaimed(m, 'weekly'); }).length;
 var monthlyDone = monthly.filter(function (m) { return missionDone(m, 'monthly'); }).length;
 var monthlyClaimed = monthly.filter(function (m) { return missionClaimed(m, 'monthly'); }).length;
 var monthDaysLeft = (function () { var n = new Date(); var last = new Date(n.getFullYear(), n.getMonth() + 1, 0).getDate(); return Math.max(0, last - n.getDate()); })();
 var achClaimed = ach.filter(function (m) { return missionClaimed(m, 'ach'); }).length;
 var claimAllN = claimables.length;
 var dailyPct = daily.length ? Math.round(dailyDone / daily.length * 100) : 0;
 var weeklyPct = weekly.length ? Math.round(weeklyDone / weekly.length * 100) : 0;
 var ringR = 30, ringC = 2 * Math.PI * ringR;
 var dash = ringC * clamp(dailyPct, 0, 100) / 100;

 /* ヒーローヘッダー: 達成進捗ゲージ・受取可能報酬プレビュー・一括受け取り */
 html += '<div class="mission-hero' + (claimAllN ? ' has-claim' : '') + '">' +
  '<div class="mh-glow" aria-hidden="true"></div>' +
  '<div class="mh-top">' +
   '<div class="mh-ring-wrap"><svg class="mh-ring" viewBox="0 0 76 76" role="img" aria-label="デイリー達成率 ' + dailyPct + '%">' +
    '<defs><linearGradient id="mhRingGrad" x1="0" y1="0" x2="1" y2="1">' +
     '<stop offset="0" stop-color="#ffd83d"/><stop offset="0.55" stop-color="#ff8a3d"/><stop offset="1" stop-color="#ff4fa3"/></linearGradient></defs>' +
    '<circle cx="38" cy="38" r="' + ringR + '" fill="none" stroke="rgba(255,255,255,.16)" stroke-width="8"/>' +
    '<circle class="mh-ring-fg" cx="38" cy="38" r="' + ringR + '" fill="none" stroke="url(#mhRingGrad)" stroke-width="8" stroke-linecap="round" ' +
     'stroke-dasharray="' + dash.toFixed(1) + ' ' + ringC.toFixed(1) + '" transform="rotate(-90 38 38)"/>' +
    '</svg><div class="mh-ring-txt"><b>' + dailyPct + '<small>%</small></b><small>デイリー</small></div></div>' +
   '<div class="mh-head">' +
    '<div class="mh-title">' + ico('sparkle', 22) + '今日のミッション達成</div>' +
    '<div class="mh-sub">' + dowNames[new Date().getDay()] + '・デイリー ' + dailyClaimed + '/' + daily.length + ' 受取済み・ウィークリー ' + weeklyClaimed + '/' + weekly.length + '・マンスリー ' + monthlyClaimed + '/' + monthly.length + '・実績 ' + achClaimed + '/' + ach.length + '</div>' +
    '<div class="mh-bars">' +
     '<div class="mh-bar-row"><span class="mh-bar-lbl">デイリー</span><div class="progress"><i style="width:' + dailyPct + '%"></i></div><b>' + dailyDone + '/' + daily.length + '</b></div>' +
     '<div class="mh-bar-row weekly"><span class="mh-bar-lbl">ウィークリー</span><div class="progress weekly"><i style="width:' + weeklyPct + '%"></i></div><b>' + weeklyDone + '/' + weekly.length + '</b></div>' +
    '</div>' +
   '</div>' +
  '</div>' +
  '<div class="mh-mid">' +
   '<div class="mh-preview' + (claimAllN ? ' ready' : '') + '">' +
    '<span class="mh-pv-label">' + ico('gift', 16) + '受取可能 <b>' + claimAllN + '</b>件' + (claimAllN ? 'の合計報酬' : '') + '</span>' +
    '<div class="mh-pv-chips">' + (claimAllN ? missionRewardChipsHTML(claimTotal) : '<span class="mh-pv-none">いまは受け取れる報酬はないよ。ミッションを進めよう！</span>') + '</div>' +
   '</div>' +
   '<button class="claim-all-btn mh-claim-btn" data-act="claim-all-missions"' + (claimAllN ? '' : ' disabled') + '>' +
    ico('gift', 26) + '<span>' + (claimAllN ? '受け取れる報酬をまとめて受け取る' : '受け取れる報酬はないよ') + '</span>' +
    (claimAllN ? '<b>' + claimAllN + '件</b>' : '') + '</button>' +
  '</div>' +
 '</div>';

 /* カテゴリ・絞り込みタブ */
 var tabs = [
  ['all', 'すべて', 0],
  ['claimable', '受取可能', claimAllN],
  ['daily', 'デイリー', dailyClaimN],
  ['weekly', 'ウィークリー', weeklyClaimN],
  ['monthly', 'マンスリー', monthlyClaimN],
  ['char', 'キャラクター', charClaimN],
  ['ach', '実績', achClaimN]
 ];
 html += '<div class="mission-tabs" role="tablist">' + tabs.map(function (t) {
  var n = t[0] === 'all' ? 0 : t[2];
  return '<button type="button" role="tab" class="mission-tab' + (missionTab === t[0] ? ' active' : '') +
   (t[0] === 'claimable' && claimAllN ? ' hot' : '') + '" data-act="mission-tab" data-arg="' + t[0] + '"' +
   (missionTab === t[0] ? ' aria-selected="true"' : ' aria-selected="false"') + '>' + t[1] +
   (n ? '<span class="mt-badge">' + n + '</span>' : '') + '</button>';
 }).join('') + '</div>';

 if (missionTab === 'claimable') {
  if (claimables.length) {
   html += missionSectionHead('gift', 'claim', '受け取れるミッション', 'gold', claimAllN + '件', '達成済み！忘れずに受け取ろう') +
    renderMissionList(claimables, 'claim-first');
  } else {
   html += '<div class="mission-empty"><div class="me-ico">' + ico('gift', 44) + '</div>' +
    '<b>いまは受け取れる報酬はないよ</b><small>デイリーや実績を達成すると、ここに受け取れる報酬が並ぶよ。</small>' +
    '<button class="btn orange" data-act="mission-tab" data-arg="all">ミッション一覧へ</button></div>';
  }
 } else if (missionTab === 'daily') {
  html += missionSectionHead('flag', 'daily', 'デイリーミッション', 'orange', '今日は' + dowNames[new Date().getDay()], '受取済み' + dailyClaimed + '/' + daily.length + '・毎日0時に日替わり・' + bpXpTextFor('daily')) +
   renderMissionList(daily.map(function (m) { return { m: m, kind: 'daily' }; }));
 } else if (missionTab === 'weekly') {
  html += missionSectionHead('calendar', 'weekly', 'ウィークリーミッション', 'teal', '全' + weekly.length + '種', '受取済み' + weeklyClaimed + '/' + weekly.length + '・毎週月曜リセット・' + bpXpTextFor('weekly')) +
   renderMissionList(weekly.map(function (m) { return { m: m, kind: 'weekly' }; }));
 } else if (missionTab === 'monthly') {
  html += missionSectionHead('crown', 'monthly', 'マンスリーミッション', 'blue', '今月あと' + monthDaysLeft + '日', '受取済み' + monthlyClaimed + '/' + monthly.length + '・毎月1日リセット・報酬はコイン＋エメラルド＋EXP＋' + (bpXpTextFor('monthly') || 'ブロパスXP')) +
   renderMissionList(monthly.map(function (m) { return { m: m, kind: 'monthly' }; }));
 } else if (missionTab === 'char') {
  var charClaimedN = charQuests.filter(function (m) { return missionClaimed(m, 'char'); }).length;
  html += missionSectionHead('star', 'char', 'キャラクタークエスト', 'pink', '全' + charQuests.length + '件', '新しいキャラを手に入れると専用クエストが追加されるよ・受取済み' + charClaimedN + '/' + charQuests.length) +
   (charQuests.length ? renderMissionList(charQuests.map(function (m) { return { m: m, kind: 'char' }; })) :
    '<div class="mission-empty"><div class="me-ico">' + ico('star', 44) + '</div><b>まだキャラクタークエストはないよ</b><small>新しいキャラ（スキン）を手に入れると、そのキャラ専用のクエストがここに追加されるよ。</small></div>');
 } else if (missionTab === 'ach') {
  var filtered = ach.filter(function (m) {
   if (achFilter === 'claimable') return !missionClaimed(m, 'ach') && missionDone(m, 'ach');
   if (achFilter === 'todo') return !missionClaimed(m, 'ach') && !missionDone(m, 'ach');
   if (achFilter === 'claimed') return missionClaimed(m, 'ach');
   return true;
  });
  html += missionSectionHead('trophy', 'ach', '実績', 'purple', '全' + ach.length + '種', '達成 ' + achClaimed + '/' + ach.length + (achClaimN ? '・受け取り可能 ' + achClaimN + '件' : '') + '・' + bpXpTextFor('ach')) +
   '<div class="mission-subtabs">' + [['all', 'すべて'], ['claimable', '受取可能'], ['todo', '未達成'], ['claimed', '受取済']].map(function (f) {
    return '<button type="button" class="mission-subtab' + (achFilter === f[0] ? ' active' : '') + '" data-act="ach-filter" data-arg="' + f[0] + '">' + f[1] + '</button>';
   }).join('') + '</div>' +
   renderMissionList(filtered.slice(0, achShown).map(function (m) { return { m: m, kind: 'ach' }; })) +
   (filtered.length > achShown ? '<div class="center" style="margin-top:14px"><button class="btn blue" data-act="ach-more">もっと見る（残り' + (filtered.length - achShown) + '件）</button></div>' : '') +
   (!filtered.length ? '<div class="mission-empty"><div class="me-ico">' + ico('trophy', 44) + '</div><b>ここには何もないよ</b><small>別の絞り込みに切り替えてみてね。</small></div>' : '');
 } else {
  /* すべて: 受け取り可能を最上位に強調表示 → デイリー → ウィークリー → 実績 */
  if (claimables.length) {
   html += missionSectionHead('gift', 'claim', '受け取れるミッション', 'gold', claimAllN + '件', '優先して受け取ろう！') +
    renderMissionList(claimables, 'claim-first');
  }
  html += missionSectionHead('flag', 'daily', 'デイリーミッション', 'orange', '今日は' + dowNames[new Date().getDay()], '受取済み' + dailyClaimed + '/' + daily.length + '・毎日0時に日替わり・' + bpXpTextFor('daily')) +
   renderMissionList(daily.map(function (m) { return { m: m, kind: 'daily' }; }));
  html += missionSectionHead('calendar', 'weekly', 'ウィークリーミッション', 'teal', '全' + weekly.length + '種', '受取済み' + weeklyClaimed + '/' + weekly.length + '・毎週月曜リセット・' + bpXpTextFor('weekly')) +
   renderMissionList(weekly.map(function (m) { return { m: m, kind: 'weekly' }; }));
  html += missionSectionHead('crown', 'monthly', 'マンスリーミッション', 'blue', '今月あと' + monthDaysLeft + '日', '受取済み' + monthlyClaimed + '/' + monthly.length + '・毎月1日リセット・報酬大きめ（コイン＋エメラルド＋EXP＋' + (bpXpTextFor('monthly') || 'ブロパスXP') + '）') +
   renderMissionList(monthly.map(function (m) { return { m: m, kind: 'monthly' }; }));
  if (charQuests.length) {
   html += missionSectionHead('star', 'char', 'キャラクタークエスト', 'pink', '全' + charQuests.length + '件', 'キャラ専用・受取済み' + charQuests.filter(function (m) { return missionClaimed(m, 'char'); }).length + '/' + charQuests.length) +
    renderMissionList(charQuests.map(function (m) { return { m: m, kind: 'char' }; }));
  }
  var achAllSorted = ach.map(function (m) { return { m: m, kind: 'ach' }; });
  achAllSorted.sort(function (x, y) {
   var ax = missionClaimed(x.m, 'ach') ? 2 : (missionDone(x.m, 'ach') ? 0 : 1);
   var ay = missionClaimed(y.m, 'ach') ? 2 : (missionDone(y.m, 'ach') ? 0 : 1);
   return ax - ay;
  });
  html += missionSectionHead('trophy', 'ach', '実績', 'purple', '全' + ach.length + '種', '達成 ' + achClaimed + '/' + ach.length + (achClaimN ? '・受け取り可能 ' + achClaimN + '件' : '') + '・' + bpXpTextFor('ach')) +
   renderMissionList(achAllSorted.slice(0, achShown)) +
   (achAllSorted.length > achShown ? '<div class="center" style="margin-top:14px"><button class="btn blue" data-act="ach-more">もっと見る（残り' + (achAllSorted.length - achShown) + '件）</button></div>' : '');
 }
 /* v52: パスミッション（デイリー／ウィークリー／シーズン限定）を本体ミッション画面へ統合 */
 var passHtml = '';
 try { passHtml = (window.BB_BUROPASU && typeof window.BB_BUROPASU.seasonMissionsHTML === 'function') ? window.BB_BUROPASU.seasonMissionsHTML() : ''; } catch (ePm) { passHtml = ''; }
 if (passHtml) html += '<div class="pass-missions-wrap" id="passMissionsWrap">' + passHtml + '</div>';
 return html;
}

/* ================= 統計・記録 ================= */
/* v42: 「記録」タブ・統計画面・スコアグラフは削除。
   ホームの「今までの成績」カードの「最近のプレイ」表示に使うラベルと日時整形だけ残す。 */
var MODE_LABEL = { solo: 'ソロ', time: 'タイムアタック', stage: 'ステージ', cpu: 'CPU対戦', online: 'オンライン', chaos: 'カオス', oneblock: 'ワンブロック', dungeon: 'ダンジョン', giant: '巨大盤面', reversal: '逆転モード', daily: 'デイリー', ghost: 'ゴースト対戦' };
function chartDateStr(at) {
 var d = new Date(Number(at) || Date.now());
 return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}
/* ON/OFFスイッチ。中身は空で、見た目はCSS(.switch)が描く */
function switchHTML(act, arg, on, label) {
 return '<button type="button" class="switch'+ (on ? ' on': '') + '" role="switch" aria-checked="'+ (on ? 'true': 'false') + '"'+
  ' data-act="'+ act + '" data-arg="'+ esc(arg) + '"' + (label ? ' aria-label="'+ esc(label) + '"' : '') + '></button>';
}
/* 画面を作り直さずに、該当のスイッチだけ見た目を更新する（チラつき防止） */
function updateSwitchDom(arg, on) {
 var list = document.querySelectorAll('.switch[data-act="toggle-setting"][data-arg="'+ arg + '"], .switch[data-act="toggle-se"][data-arg="'+ arg + '"]');
 Array.prototype.forEach.call(list, function (el) {
  if (on) el.classList.add('on'); else el.classList.remove('on');
  el.setAttribute('aria-checked', on ? 'true' : 'false');
 });
}

/* ================= ファビコン（装備中のアイコンをタブに出す） ================= */
function applyFavicon() {
 var item = (typeof P !== 'undefined' && P) ? equippedItem('skin') : null;
 var name = (item && (item.icon || item.svg)) || 'cube_classic';
 var svg = '';
 try { svg = (typeof ICO === 'function') ? ICO(name, 64) : ''; } catch (e) { svg = ''; }
 if (!svg) return;
 svg = svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ');
 svg = svg.replace(' class="ico-svg"', '');
 var link = document.getElementById('faviconLink');
 if (!link) {
  link = document.createElement('link');
  link.id = 'faviconLink'; link.rel = 'icon';
  document.head.appendChild(link);
 }
 link.type = 'image/svg+xml';
 link.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/* v47: 設定画面は完全削除（引換コードはヘッダー、セーブデータ削除はホーム最下部、名前変更はホームの名前タップ）。 */
/* ================= v27: PWA（Cloudflare版だけ Service Worker 登録） ================= */
function isGasEnv() {
 try { return (typeof google !== 'undefined' && google.script && google.script.run) ? true : false; } catch (e) { return false; }
}
function registerPwa() {
 try {
  if (isGasEnv()) return;
  var host = String(location.hostname || '');
  if (/googleusercontent\.com$/.test(host) || host === 'script.google.com') return;
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(String(location.protocol))) return;
  navigator.serviceWorker.register('sw.js').catch(function () { /* noop */ });
 } catch (e) { /* noop */ }
}

/* ================= v29: iOS スタンドアロンPWAのビューポート再計測（点滅なし・1回だけ） =================
   v28 の viewport メタ書き換え＋html.vp-broken のパディング切替は、resize/focus のたびに
   何度も走って画面が激しく点滅・上下ジャンプする原因だったので全廃した。
   v29 では <meta name="viewport"> には一切触れず、レイアウトが端末幅より極端に広い
   （＝iOS WebKit が画面全体を縮小表示している）ときだけ、同期リフローで WebKit に
   ビューポートを再計測させる。display:none → offsetWidth 読み取り → 元に戻す、を
   同じタスク内で行うので描画フレームは挟まらず、画面はチラつかない。
   監視は起動時・復帰時・向き変更時の1回だけで、ループや連続タイマーは使わない。 */
var v29ViewportGuard = { lastAt: 0 };
function v29IsIosStandalone() {
 try {
  var nav = window.navigator || {};
  var standalone = (nav.standalone === true) ||
   !!(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  var ua = String(nav.userAgent || '');
  var ios = /iP(hone|ad|od)/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  return !!(standalone && ios);
 } catch (e) { return false; }
}
function v29ViewportLooksShrunk() {
 try {
  if (!v29IsIosStandalone()) return false;
  var scr = window.screen || {};
  var sw = Number(scr.width) || 0, sh = Number(scr.height) || 0;
  if (sw <= 0 || sh <= 0) return false;
  var iw = Number(window.innerWidth) || 0;
  var land = false;
  try {
   land = !!(scr.orientation && /landscape/.test(String(scr.orientation.type || '')));
  } catch (eO) { land = false; }
  if (!land) land = iw > (Number(window.innerHeight) || 0);
  var expectW = land ? Math.max(sw, sh) : Math.min(sw, sh);
  if (expectW > 0 && iw > expectW * 1.15) return true; /* 端末幅の1.15倍を超える仮想ビューポート＝縮小表示 */
  var vv = window.visualViewport;
  if (vv && vv.scale && vv.scale < 0.9) return true;
  return false;
 } catch (e2) { return false; }
}
function v29RemeasureViewport() {
 try {
  if (!v29ViewportLooksShrunk()) return false;
  var now = Date.now();
  if (now - v29ViewportGuard.lastAt < 800) return false;
  v29ViewportGuard.lastAt = now;
  var de = document.documentElement;
  var app = document.getElementById('app');
  if (!app || !de) return false;
  var y = 0;
  try { y = window.scrollY || 0; } catch (e0) { y = 0; }
  var v33ms0 = document.getElementById('mScroll');
  var v33my = v33ms0 ? (v33ms0.scrollTop || 0) : 0;
  app.style.display = 'none';
  void de.offsetWidth; /* 同期リフロー（描画は挟まない） */
  app.style.display = '';
  void de.offsetWidth;
  try { window.scrollTo(0, y); } catch (e1) { /* noop */ }
  var v33ms1 = document.getElementById('mScroll');
  if (v33ms1 && v33my) { try { v33ms1.scrollTop = v33my; } catch (e3) { /* noop */ } }
  /* v31: 同期リフローで戻らないときだけ、viewport-fit=cover を保ったまま once だけメタを貼り直す */
  try { v31ViewportMetaNudge(); } catch (e2) { /* noop */ }
  return true;
 } catch (e) { return false; }
}
/* ================= v31: iOS スタンドアロンPWAの縮小・時計被り対策 =================
   原因: ホームの横スクロールのクイックチップ帯（.mchips）の scrollWidth（747px）が
   iOS WebKit の shrink-to-fit に文書幅として数えられ、レイアウト幅 747px・約 50% 縮小で
   描画されていた（env(safe-area-inset-top)=44px も縮小され約22pt相当になり時計に被る）。
   → CSS 側で横スクロール帯をクリップ内に封じ込め（v31 CSS）＋shrink-to-fit=no を戻す。
   JS 側では以下を保険として置く（ループ・連打なし。正常な環境では何もしない）:
   1) v31ViewportMetaNudge: 縮小状態を検知したとき、viewport-fit=cover と shrink-to-fit=no を
      保ったまま viewport メタを1回だけ貼り直す（ステータスバーの色は変わらない）。4秒に1回まで。
   2) v31ApplySafeAreaFallback: standalone+iOS で env(safe-area-inset-top/bottom) が 0 に
      落ちている（viewport-fit が落ちる既知不具合）ときだけ、--sat/--sab に最小セーフエリアを入れる。 */
var V31_VIEWPORT_META = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover, shrink-to-fit=no';
var v31ViewportNudge = { lastAt: 0 };
function v31ViewportMetaNudge() {
 try {
  if (!v29IsIosStandalone()) return false;
  if (!v29ViewportLooksShrunk()) return false;
  var now = Date.now();
  if (now - v31ViewportNudge.lastAt < 4000) return false;
  var vp = document.querySelector('meta[name="viewport"]');
  if (!vp) return false;
  v31ViewportNudge.lastAt = now;
  vp.setAttribute('content', 'width=device-width, initial-scale=1.0, viewport-fit=cover, shrink-to-fit=no');
  try { void document.documentElement.offsetWidth; } catch (e0) { /* noop */ }
  setTimeout(function () {
   try {
    vp.setAttribute('content', V31_VIEWPORT_META);
    void document.documentElement.offsetWidth;
   } catch (e1) { /* noop */ }
  }, 60);
  return true;
 } catch (e) { return false; }
}
function v31EnvInsetPx(prop) {
 try {
  var probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:-9999px;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(' + prop + ', 0px);';
  document.body.appendChild(probe);
  var v = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  document.body.removeChild(probe);
  return v;
 } catch (e) { return 0; }
}
function v31ApplySafeAreaFallback() {
 try {
  if (!v29IsIosStandalone()) return false;
  var de = document.documentElement;
  if (!de || !de.style) return false;
  var sat = v31EnvInsetPx('safe-area-inset-top');
  var sab = v31EnvInsetPx('safe-area-inset-bottom');
  var scr = window.screen || {};
  var sw = Math.min(Number(scr.width) || 0, Number(scr.height) || 0) || (Number(window.innerWidth) || 375);
  var minTop = sw >= 375 ? 44 : 20;
  var minBottom = sw >= 375 ? 34 : 0;
  var changed = false;
  if (sat < 16) {
   if (de.style.getPropertyValue('--sat') !== minTop + 'px') { de.style.setProperty('--sat', minTop + 'px'); changed = true; }
  } else if (de.style.getPropertyValue('--sat')) {
   de.style.removeProperty('--sat'); changed = true;
  }
  if (sab < 8 && minBottom > 0) {
   if (de.style.getPropertyValue('--sab') !== minBottom + 'px') { de.style.setProperty('--sab', minBottom + 'px'); changed = true; }
  } else if (de.style.getPropertyValue('--sab')) {
   de.style.removeProperty('--sab'); changed = true;
  }
  if (changed) { try { v33SyncTabbarHeight(); } catch (eV33) { /* noop */ } }
  return changed;
 } catch (e) { return false; }
}
function installViewportGuard() {
 try {
  window.addEventListener('pageshow', function () { v31ApplySafeAreaFallback(); v29RemeasureViewport(); v33SyncTabbarHeight(); });
  window.addEventListener('orientationchange', function () { v31ApplySafeAreaFallback(); v29RemeasureViewport(); v33SyncTabbarHeight(); });
  document.addEventListener('visibilitychange', function () {
   if (document.visibilityState === 'visible') { v31ApplySafeAreaFallback(); v29RemeasureViewport(); v33SyncTabbarHeight(); }
  });
  v31ApplySafeAreaFallback();
 } catch (e) { /* noop */ }
}

/* ================= v27: 自前QRコード生成（外部API不使用・SVG） ================= */
var QR_M_TABLE = [
 { ec: 10, blocks: [{ n: 1, d: 16 }] },
 { ec: 16, blocks: [{ n: 1, d: 28 }] },
 { ec: 26, blocks: [{ n: 1, d: 44 }] },
 { ec: 18, blocks: [{ n: 2, d: 32 }] },
 { ec: 24, blocks: [{ n: 2, d: 43 }] },
 { ec: 16, blocks: [{ n: 4, d: 27 }] },
 { ec: 18, blocks: [{ n: 4, d: 31 }] },
 { ec: 22, blocks: [{ n: 2, d: 38 }, { n: 2, d: 39 }] },
 { ec: 22, blocks: [{ n: 3, d: 36 }, { n: 2, d: 37 }] },
 { ec: 26, blocks: [{ n: 4, d: 43 }, { n: 1, d: 44 }] }
];
var QR_ALIGN_POS = [
 [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
];
function qrGfMul(a, b) {
 var p = 0;
 for (var i = 0; i < 8; i++) {
  if (b & 1) p ^= a;
  var hi = a & 0x80;
  a = (a << 1) & 0xFF;
  if (hi) a ^= 0x1D;
  b >>= 1;
 }
 return p & 0xFF;
}
function qrRsCompute(data, ecLen) {
 /* 生成多項式: Π (x + α^r) over GF(256) */
 var gpoly = [1];
 for (var r = 0; r < ecLen; r++) {
  var factor = qrGfPow(2, r);
  var ng = new Array(gpoly.length + 1);
  for (var z = 0; z < ng.length; z++) ng[z] = 0;
  for (var a = 0; a < gpoly.length; a++) {
   ng[a] ^= gpoly[a];
   ng[a + 1] ^= qrGfMul(gpoly[a], factor);
  }
  gpoly = ng;
 }
 var rem = new Array(ecLen);
 for (var q = 0; q < ecLen; q++) rem[q] = 0;
 for (var d = 0; d < data.length; d++) {
  var lead = data[d] ^ rem[0];
  for (var m = 0; m < ecLen - 1; m++) rem[m] = rem[m + 1] ^ qrGfMul(gpoly[m + 1], lead);
  rem[ecLen - 1] = qrGfMul(gpoly[ecLen], lead);
 }
 return rem;
}
function qrGfPow(base, exp) {
 var res = 1;
 for (var i = 0; i < exp; i++) res = qrGfMul(res, base);
 return res;
}
function qrFormatBits(mask) {
 /* ECCレベル M = 00 */
 var data = (0 << 3) | (mask & 7);
 var rem = data;
 for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
 return ((data << 10) | (rem & 0x3FF)) ^ 0x5412;
}
function qrVersionBits(ver) {
 var rem = ver;
 for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
 return (ver << 12) | (rem & 0xFFF);
}
function qrMaskBit(mask, row, col) {
 var v;
 if (mask === 0) return (row + col) % 2 === 0;
 if (mask === 1) return row % 2 === 0;
 if (mask === 2) return col % 3 === 0;
 if (mask === 3) return (row + col) % 3 === 0;
 if (mask === 4) return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
 if (mask === 5) { v = row * col; return (v % 2) + (v % 3) === 0; }
 if (mask === 6) { v = row * col; return ((v % 2) + (v % 3)) % 2 === 0; }
 v = row * col;
 return (((row + col) % 2) + (v % 3)) % 2 === 0;
}
function qrPenalty(mat, size) {
 var score = 0, r, c, run, i;
 for (r = 0; r < size; r++) {
  run = 1;
  for (c = 1; c < size; c++) {
   if (mat[r][c] === mat[r][c - 1]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; }
   else run = 1;
  }
 }
 for (c = 0; c < size; c++) {
  run = 1;
  for (r = 1; r < size; r++) {
   if (mat[r][c] === mat[r - 1][c]) { run++; if (run === 5) score += 3; else if (run > 5) score += 1; }
   else run = 1;
  }
 }
 for (r = 0; r < size - 1; r++) for (c = 0; c < size - 1; c++) {
  if (mat[r][c] === mat[r][c + 1] && mat[r][c] === mat[r + 1][c] && mat[r][c] === mat[r + 1][c + 1]) score += 3;
 }
 function finderLike(arr) {
  var s = 0;
  for (var p = 0; p + 11 <= arr.length; p++) {
   var a = arr.slice(p, p + 11).join('');
   if (a === '10111010000' || a === '00001011101') s += 40;
  }
  return s;
 }
 for (r = 0; r < size; r++) score += finderLike(mat[r]);
 for (c = 0; c < size; c++) {
  var colArr = [];
  for (r = 0; r < size; r++) colArr.push(mat[r][c]);
  score += finderLike(colArr);
 }
 var dark = 0;
 for (r = 0; r < size; r++) for (c = 0; c < size; c++) if (mat[r][c]) dark++;
 var total = size * size;
 var k = Math.floor(Math.abs(dark * 100 / total - 50) / 5);
 score += k * 10;
 return score;
}
function qrEncode(text) {
 var bytes = [];
 for (var i = 0; i < text.length; i++) {
  var ch = text.charCodeAt(i);
  if (ch < 0x80) bytes.push(ch);
  else if (ch < 0x800) { bytes.push(0xC0 | (ch >> 6), 0x80 | (ch & 0x3F)); }
  else { bytes.push(0xE0 | (ch >> 12), 0x80 | ((ch >> 6) & 0x3F), 0x80 | (ch & 0x3F)); }
 }
 var ver = 0, info = null, dataCw = 0;
 for (var v = 1; v <= 10; v++) {
  var t = QR_M_TABLE[v - 1], dc = 0;
  for (var b = 0; b < t.blocks.length; b++) dc += t.blocks[b].n * t.blocks[b].d;
  var cbits = v < 10 ? 8 : 16;
  if (4 + cbits + bytes.length * 8 <= dc * 8) { ver = v; info = t; dataCw = dc; break; }
 }
 if (!ver) return null;
 var bits = [];
 function pushBits(val, len) { for (var bi = len - 1; bi >= 0; bi--) bits.push((val >>> bi) & 1); }
 pushBits(4, 4);
 pushBits(bytes.length, ver < 10 ? 8 : 16);
 for (var y = 0; y < bytes.length; y++) pushBits(bytes[y], 8);
 var capBits = dataCw * 8;
 var term = Math.min(4, capBits - bits.length);
 for (var z = 0; z < term; z++) bits.push(0);
 while (bits.length % 8 !== 0) bits.push(0);
 var dataBytes = [];
 for (var bi2 = 0; bi2 < bits.length; bi2 += 8) {
  var v2 = 0;
  for (var bj = 0; bj < 8; bj++) v2 = (v2 << 1) | bits[bi2 + bj];
  dataBytes.push(v2);
 }
 var pads = [0xEC, 0x11], pi = 0;
 while (dataBytes.length < dataCw) dataBytes.push(pads[(pi++) % 2]);
 var blocks = [], off = 0;
 for (var tb = 0; tb < info.blocks.length; tb++) {
  var blk = info.blocks[tb];
  for (var n = 0; n < blk.n; n++) { blocks.push(dataBytes.slice(off, off + blk.d)); off += blk.d; }
 }
 var ecBlocks = [];
 for (var eb = 0; eb < blocks.length; eb++) ecBlocks.push(qrRsCompute(blocks[eb], info.ec));
 var maxData = 0;
 for (var md = 0; md < blocks.length; md++) if (blocks[md].length > maxData) maxData = blocks[md].length;
 var finalCw = [];
 for (var di = 0; di < maxData; di++) {
  for (var b2 = 0; b2 < blocks.length; b2++) if (di < blocks[b2].length) finalCw.push(blocks[b2][di]);
 }
 for (var ei = 0; ei < info.ec; ei++) {
  for (var b3 = 0; b3 < ecBlocks.length; b3++) finalCw.push(ecBlocks[b3][ei]);
 }
 var size = 17 + ver * 4;
 var isFunc = [], base = [];
 for (var r0 = 0; r0 < size; r0++) {
  isFunc.push(new Array(size)); base.push(new Array(size));
  for (var c0 = 0; c0 < size; c0++) { isFunc[r0][c0] = false; base[r0][c0] = 0; }
 }
 function setFunc(r, c, dark) { if (r < 0 || c < 0 || r >= size || c >= size) return; base[r][c] = dark ? 1 : 0; isFunc[r][c] = true; }
 function drawFinder(fr, fc) {
  for (var dr = -1; dr <= 7; dr++) for (var dc = -1; dc <= 7; dc++) {
   var rr = fr + dr, cc = fc + dc;
   if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
   var dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
   setFunc(rr, cc, dist !== 2 && dist <= 3);
  }
 }
 for (var ti = 0; ti < size; ti++) { setFunc(6, ti, ti % 2 === 0); setFunc(ti, 6, ti % 2 === 0); }
 drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0);
 var apos = QR_ALIGN_POS[ver - 1];
 for (var ai = 0; ai < apos.length; ai++) for (var aj = 0; aj < apos.length; aj++) {
  var ar = apos[ai], ac = apos[aj];
  if ((ai === 0 && aj === 0) || (ai === 0 && aj === apos.length - 1) || (ai === apos.length - 1 && aj === 0)) continue;
  for (var adr = -2; adr <= 2; adr++) for (var adc = -2; adc <= 2; adc++) {
   setFunc(ar + adr, ac + adc, Math.max(Math.abs(adr), Math.abs(adc)) !== 1);
  }
 }
 /* 形式情報の領域を予約（あとで書き込む） */
 for (var fi = 0; fi <= 8; fi++) { if (fi !== 6) { setFunc(8, fi, false); setFunc(fi, 8, false); } }
 for (var fj = size - 8; fj < size; fj++) setFunc(8, fj, false);
 for (var fk = size - 8; fk < size; fk++) setFunc(fk, 8, false);
 setFunc(size - 8, 8, true);
 if (ver >= 7) {
  var vbits = qrVersionBits(ver);
  for (var vi = 0; vi < 18; vi++) {
   var vbit = ((vbits >>> vi) & 1) === 1;
   var va = size - 11 + (vi % 3), vb = Math.floor(vi / 3);
   setFunc(vb, va, vbit); setFunc(va, vb, vbit);
  }
 }
 /* データ配置（右から2列ずつジグザグ） */
 var bitIdx = 0, totalBits = finalCw.length * 8, upward = true;
 for (var col = size - 1; col >= 1; col -= 2) {
  if (col === 6) col = 5;
  for (var step = 0; step < size; step++) {
   var row = upward ? (size - 1 - step) : step;
   for (var dx = 0; dx < 2; dx++) {
    var cc2 = col - dx;
    if (isFunc[row][cc2]) continue;
    var bit = 0;
    if (bitIdx < totalBits) bit = (finalCw[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
    base[row][cc2] = bit;
    bitIdx++;
   }
  }
  upward = !upward;
 }
 function buildMask(mask) {
  var m = [];
  for (var r = 0; r < size; r++) {
   m.push(new Array(size));
   for (var c = 0; c < size; c++) {
    if (isFunc[r][c]) m[r][c] = base[r][c];
    else m[r][c] = base[r][c] ^ (qrMaskBit(mask, r, c) ? 1 : 0);
   }
  }
  var fb = qrFormatBits(mask);
  /* 形式情報 1つめ */
  for (var k1 = 0; k1 <= 5; k1++) m[k1][8] = (fb >>> k1) & 1;
  m[7][8] = (fb >>> 6) & 1;
  m[8][8] = (fb >>> 7) & 1;
  m[8][7] = (fb >>> 8) & 1;
  for (var k2 = 9; k2 < 15; k2++) m[8][14 - k2] = (fb >>> k2) & 1;
  /* 形式情報 2つめ */
  for (var k3 = 0; k3 < 8; k3++) m[8][size - 1 - k3] = (fb >>> k3) & 1;
  for (var k4 = 8; k4 < 15; k4++) m[size - 15 + k4][8] = (fb >>> k4) & 1;
  m[size - 8][8] = 1;
  return m;
 }
 var bestMask = 0, bestScore = 1e9, bestMat = null;
 for (var mk = 0; mk < 8; mk++) {
  var cand = buildMask(mk);
  var sc = qrPenalty(cand, size);
  if (sc < bestScore) { bestScore = sc; bestMask = mk; bestMat = cand; }
 }
 return { size: size, version: ver, mask: bestMask, modules: bestMat };
}
function qrSvg(text, px) {
 try {
  var qr = qrEncode(String(text || ''));
  if (!qr) return '';
  var n = qr.size, border = 4, total = n + border * 2;
  var path = '';
  for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
   if (qr.modules[r][c]) path += 'M' + (c + border) + ',' + (r + border) + 'h1v1h-1z';
  }
  var sizePx = px || 220;
  return '<svg class="qr-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' ' + total + '" width="' + sizePx + '" height="' + sizePx + '" role="img" aria-label="QRコード"><rect width="' + total + '" height="' + total + '" fill="#ffffff"/><path d="' + path + '" fill="#0a2653"/></svg>';
 } catch (e) { return ''; }
}

/* ================= v27: Chromebook向け PWA案内モーダル ================= */
function openPwaGuideModal() {
 var url = 'https://block.miforozi.workers.dev';
 var qr = qrSvg(url, 220);
 openModal('<h2 class="pwa-guide-h">' + ico('globe', 26) + ' スマホでも遊べる！</h2>' +
  '<p class="center pwa-lead">このゲームはスマホのPWA版でも遊べるよ。下のURLを開くか、QRコードを読み取ってね。</p>' +
  '<div class="pwa-qr">' + qr + '</div>' +
  '<div class="pwa-url-row"><span class="pwa-url">' + esc(url) + '</span>' +
  '<button class="btn small blue" data-act="copy-pwa-url" data-arg="' + esc(url) + '">コピー</button></div>' +
  '<div class="pwa-steps"><div class="pwa-step-t">ホーム画面に追加する方法</div>' +
  '<div class="pwa-step"><b>iPhone（Safari）</b><span>共有ボタン → 「ホーム画面に追加」 → 「追加」</span></div>' +
  '<div class="pwa-step"><b>Android（Chrome）</b><span>右上のメニュー（3点）→ 「ホーム画面に追加」または「アプリをインストール」</span></div>' +
  '<div class="pwa-note">学校のChromebookでは、このURLがフィルターで開けないことがあるよ。スマホから開いてみてね。</div></div>' +
  '<div class="actions"><button class="btn ghost" data-act="modal-close">閉じる</button></div>');
}

/* ================= v21: プレイヤー名の設定（初回は必須） ================= */
/* 名前が初期値「プレイヤー」または空の人は、ゲーム開始時に名前を決めるまで先へ進めない。
   スキップ・閉じる（×）・背景タップ・Escのどれでも閉じられない。
   同じ名前はほかの人と重複できない（サーバーで確認）。 */
var nameCheckState = { name: '', checking: false };
function nameNeedsSetup() {
 return !P || !P.name || String(P.name).trim() === '' || String(P.name) === 'プレイヤー';
}
function nameModalBody(msg) {
 return '<div class="name-force"><h2>' + ico('tag', 26) + 'プレイヤー名を決めよう</h2>' +
  '<p class="center muted" style="font-weight:800;line-height:1.7">対戦やランキングにこの名前で出るよ。<br>ほかの人と同じ名前は使えないよ。</p>' +
  '<input type="text" id="forceNameInput" maxlength="12" placeholder="なまえを入力（12文字まで）" value="' + esc(P && P.name && P.name !== 'プレイヤー' ? P.name : '') + '" autocomplete="off">' +
  '<div class="name-msg" id="nameMsg">' + (msg || '') + '</div>' +
  '<div class="actions"><button class="btn green big" data-act="name-force-ok">この名前で決定</button></div>' +
  '<p class="center muted" style="font-weight:700;font-size:13px">名前を決めるまでゲームは始められないよ</p></div>';
}
function openNameModal(forced, msg) {
 openModal(nameModalBody(msg), { sticky: true });
 var inp = document.getElementById('forceNameInput');
 if (inp) {
  setTimeout(function () { try { inp.focus(); } catch (e) { /* noop */ } }, 120);
  inp.addEventListener('keydown', function (ev) {
   if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); submitForceName(); }
  });
 }
}
function submitForceName() {
 var inp = document.getElementById('forceNameInput');
 var nm = inp ? String(inp.value || '').trim() : '';
 var msgEl = document.getElementById('nameMsg');
 function bad(t) { if (msgEl) msgEl.innerHTML = '<span class="ng">' + esc(t) + '</span>'; audioCall('error'); }
 if (!nm) { bad('名前を入力してね'); return; }
 if (nm === 'プレイヤー') { bad('「プレイヤー」以外の名前にしてね'); return; }
 if (nm.length > 12) { bad('12文字までだよ'); return; }
 if (nameCheckState.checking) return;
 nameCheckState.checking = true;
 if (msgEl) msgEl.innerHTML = '<span class="checking">確認中…</span>';
 api('/api/name-check?name=' + encodeURIComponent(nm) + '&playerId=' + encodeURIComponent(playerId || '')).then(function (res) {
  nameCheckState.checking = false;
  if (!res || res.ok !== true) { bad('確認できなかったよ。もう一度試してね'); return; }
  if (!res.available) { bad(res.reason || 'その名前はほかの人が使っているよ。別の名前にしてね'); return; }
  P.name = nm.slice(0, 12);
  save();
  audioCall('uiConfirm');
  confetti(60);
  toast('プレイヤー名を「' + esc(P.name) + '」にしたよ！');
  closeModal(true);
  setTimeout(afterNameReady, 260);
 }).catch(function () {
  nameCheckState.checking = false;
  bad('通信できなかったよ。電波の良いところでもう一度試してね');
 });
}
/* ================= v43: ホームの名前タップで名前変更 ================= */
function renameModalBody() {
 return '<div class="name-force rename-modal"><h2>' + ico('tag', 26) + 'プレイヤー名を変更</h2>' +
  '<p class="center muted" style="font-weight:800;line-height:1.7">対戦やランキングにこの名前で出るよ。<br>ほかの人と同じ名前は使えないよ。</p>' +
  '<input type="text" id="renameInput" maxlength="12" placeholder="なまえを入力（12文字まで）" value="' + esc(P && P.name && P.name !== 'プレイヤー' ? P.name : '') + '" autocomplete="off">' +
  '<div class="name-msg" id="renameMsg"></div>' +
  '<div class="actions"><button class="btn green big" data-act="rename-ok">この名前で保存</button>' +
  '<button class="btn ghost" data-act="modal-close">やめる</button></div></div>';
}
function openRenameModal() {
 initAudio();
 openModal(renameModalBody());
 var inp = document.getElementById('renameInput');
 if (inp) {
  setTimeout(function () { try { inp.focus(); if (inp.select) inp.select(); } catch (e) { /* noop */ } }, 120);
  inp.addEventListener('keydown', function (ev) {
   if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); submitRename(); }
  });
 }
}
var renameChecking = false;
function submitRename() {
 var inp = document.getElementById('renameInput');
 var nm = inp ? String(inp.value || '').trim() : '';
 var msgEl = document.getElementById('renameMsg');
 function bad(t) { if (msgEl) msgEl.innerHTML = '<span class="ng">' + esc(t) + '</span>'; audioCall('error'); }
 if (!nm) { bad('名前を入力してね'); return; }
 if (nm === 'プレイヤー') { bad('「プレイヤー」以外の名前にしてね'); return; }
 if (nm.length > 12) { bad('12文字までだよ'); return; }
 if (nm === String(P.name || '')) { closeModal(true); toast('いまの名前と同じだよ'); return; }
 if (renameChecking) return;
 renameChecking = true;
 if (msgEl) msgEl.innerHTML = '<span class="checking">確認中…</span>';
 api('/api/name-check?name=' + encodeURIComponent(nm) + '&playerId=' + encodeURIComponent(playerId || '')).then(function (res) {
  renameChecking = false;
  if (!res || res.ok !== true) { bad('確認できなかったよ。もう一度試してね'); return; }
  if (!res.available) { bad(res.reason || 'その名前はほかの人が使っているよ。別の名前にしてね'); return; }
  P.name = nm.slice(0, 12);
  save();
  try { syncProfile(); } catch (eS) { /* noop */ }
  audioCall('uiConfirm');
  confetti(70);
  closeModal(true);
  toast('名前を「' + esc(P.name) + '」に変更したよ！', 2600);
  show('home');
 }).catch(function () {
  renameChecking = false;
  bad('通信できなかったよ。電波の良いところでもう一度試してね');
 });
}
/* オンラインON時の補助バー「観戦」: コードを入れて観戦を開く */
function openOnlineSpectateModal() {
 openModal('<h2>' + ico('globe', 24) + '観戦モード</h2>' +
  '<p class="center muted" style="font-weight:800;line-height:1.7">対戦のルームコードを入れると、いまの盤面とスコアをリアルタイムで見られるよ（操作はできないよ）。</p>' +
  '<input type="text" id="spectateCodeInput" maxlength="6" placeholder="観戦コード" autocomplete="off" style="text-transform:uppercase">' +
  '<div class="actions"><button class="btn green big" data-act="online-spectate-go">観戦する</button>' +
  '<button class="btn ghost" data-act="modal-close">やめる</button></div>');
 var inp = document.getElementById('spectateCodeInput');
 if (inp) setTimeout(function () { try { inp.focus(); } catch (e) { /* noop */ } }, 120);
}

/* 名前が決まったあとに、オンライン対戦の復帰 → アップデートのお知らせ → デイリーボーナスの順で進める */
function afterNameReady() {
 resumeOnlineFromStorage();
 setTimeout(function () { checkUpdateNotice(function () { checkDailyBonus(); }); }, 300);
}

/* ================= 全体イベント配線 ================= */
function copyText(text, label) {
 function done() { toast(label + 'をコピーしたよ'); }
 if (navigator.clipboard && navigator.clipboard.writeText) {
  navigator.clipboard.writeText(text).then(done).catch(function () { toast(label + '：'+ text); });
 } else toast(label + '：'+ text);
}
function inviteURL(code) {
 if (!code) return '';
 var base = location.origin + location.pathname;
 return base + '?code=' + encodeURIComponent(code);
}
document.addEventListener('click', function (ev) {
 var el = ev.target.closest ? ev.target.closest('[data-act]') : null;
 if (!el) return;
 var act = el.dataset.act;
 var arg = el.dataset.arg || '';
 initAudio();
 switch (act) {
  case 'drawer': openDrawer(); break;
  case 'drawer-close': closeDrawer(); break;
  case 'mtab': {
   /* v30: スマホのボトムタブ（v52: あそぶ／コレクション／ガチャ／ブロパス） */
   var mtab = String(arg || 'home');
   var scrollTopSmooth = function () { v33ScrollTopSmooth(); };
   if (mtab === 'home') {
    if (screen === 'home') { scrollTopSmooth(); break; }
    closeModal(true); if (G && !G.over) G.paused = false;
    v33ForceTop = true;
    show('home'); break;
   }
   if (mtab === 'gacha') {
    closeModal(true); if (G && !G.over) G.paused = false;
    if (screen === 'gacha') { scrollTopSmooth(); break; }
    v33ForceTop = true; show('gacha'); break;
   }
   if (mtab === 'shop' || mtab === 'collection') {
    closeModal(true); if (G && !G.over) G.paused = false;
    if (screen === 'shop') { scrollTopSmooth(); break; }
    v33ForceTop = true; show('shop'); break;
   }
   break;
  }
  case 'nav': {
   closeModal(true);
   if (G && G.mode === 'online'&& screen === 'play'&& arg === 'home') {
    if (G.finished && ON) { leaveOnlineAfterFinish(); break; }
    onlineLeave(); break;
   }
   if (G && screen === 'play' && !G.finished) {
    recordScoreHistory(G.mode, G.me.score);
    if (G.mode === 'solo') saveSolo();
    if (G.mode === 'stage') saveStage();
   }
   if (G) G.paused = false;
   show(arg);
   break;
  }
  case 'modal-close': {
   var mcBtn = document.getElementById('gtGuideCloseBtn');
   if (mcBtn && mcBtn.disabled && document.getElementById('modalRoot').contains(mcBtn)) break;
   closeModal();
   break;
  }
  case 'confirm-ok': {
   var cb = confirmModal._cb; confirmModal._cb = null;
   closeModal(true);
   if (cb) cb();
   break;
  }
  case 'item-help': openItemHelp(); break;
  case 'buy-item-play': buyItemInPlay(arg); break;
  case 'item-buy-giveup': closeModal(true); if (G) G.paused = false; if (G && G.mode === 'time') finishTimeAttack(); else gameOverJam(); break;
  case 'upgrade-item': upgradeModal(String(arg).split(':')[0], String(arg).split(':').slice(1).join(':')); break;
  case 'do-upgrade': doUpgrade(String(arg).split(':')[0], String(arg).split(':').slice(1).join(':')); break;
  case 'dungeon-choice': dungeonPickChoice(Number(arg)); break;
  case 'dungeon-next': dungeonNext(); break;
  case 'dungeon-save-home': dungeonSaveAndHome(); break;
  case 'dungeon-resume': closeModal(true); if (G) G.paused = false; startGame('dungeon', { resume: true }); break;
  case 'dungeon-fresh': closeModal(true); if (G) G.paused = false; P.dungeonSave = null; save(); startGame('dungeon'); break;
  case 'play-dungeon': dungeonStartFlow(); break;
  case 'name-force-ok': submitForceName(); break;
  case 'locked-feature': showFeatureLock(arg); break;
  case 'ranking-tab': setRankingMode(arg); break;
  case 'cup-start': startCupRun(arg); break;
  case 'cup-claim': claimCupReward(); break;
  case 'ghost-open': closeModal(true); openGhostPicker(); break;
  case 'ghost-challenge': challengeGhostByGid(arg); break;
  case 'ghost-cpu': challengeGhostCpu(arg); break;
  case 'ghost-rematch': closeModal(true); if (G && G.ghost) startGame('ghost', { ghost: G.ghost }); break;
  case 'local-rematch': {
   /* v51: ローカル対戦の「同じ条件でもう一回」にハンドラが無く反応しなかった不具合を修正 */
   var lnames = (G && G.local && G.local.players) ? G.local.players.map(function (p) { return p.name; }) : ['1P', '2P'];
   closeModal(true); if (G) G.paused = false;
   startGame('local', { names: lnames });
   break;
  }
  case 'currency-guide': audioCall('uiTap'); if (featureUnlocked('shop')) show('shop', { anchor: 'shopBuySection' }); break;
  case 'pwa-guide': openPwaGuideModal(); break;
  case 'copy-pwa-url': copyText(String(arg || 'https://block.miforozi.workers.dev'), 'URL'); break;
  case 'coll-cols': {
   if (!P.settings) P.settings = {};
   P.settings.collCols = (arg === '1') ? '1' : '2';
   save();
   showShopKeepScroll();
   break;
  }
  case 'rank-reward-claim': claimRankReward(); break;
  case 'open-redeem': closeDrawer(); openRedeemModal(); break;
  case 'crane-open': audioCall('uiTap'); openCraneConfirm(); break;
  case 'crane-continue': craneContinue(); break;
  case 'crane-reveal-tap': craneRevealAdvance(); break;
  case 'crane-reveal-chara': {
   var cparts = String(arg || '').split(':');
   if (P) { P.cranePaid = false; P.cranePaidFree = false; }
   try { save(); flushSaveLocal(); } catch (eCrSv) { /* noop */ }
   craneResetState();
   openCharDetail(cparts[0] || '');
   if (cparts[1] && ['gadget', 'star', 'hyper'].indexOf(cparts[1]) >= 0) {
    charPopupSlot = cparts[1];
    try { paintCharDetail(); } catch (eCh) { /* noop */ }
   }
   break;
  }
  case 'redeem-submit': submitRedeem(); break;
  case 'redeem-retry': openRedeemModal(); break;
  case 'auto-equip': openAutoEquipModal(); break;
  case 'auto-equip-go': applyAutoEquip(arg); break;
  case 'tourney-go': startTourneyWithDiff(arg); break;
  case 'use-gadget': useGadget(); break;
  case 'gim-intro-ok': {
   var gOk = document.getElementById('gimIntroOkBtn');
   if (gOk && gOk.disabled) break;
   stopGtAll(); closeModal();
   break;
  }
  case 'gimmick-guide': {
   var gWasPaused = !!(G && G.paused && screen === 'play');
   audioCall('uiTap');
   openGimmickGuideModal(arg || '', gWasPaused ? function () { if (G && !G.over && screen === 'play') openPause(); } : null);
   break;
  }
  case 'gt-tab': openGimmickGuideModal(arg || '', undefined); break;
  case 'season-preview': setSeasonOverride(arg || ''); break;
  case 'claim-all-home':
   closeModal(true);
   if (claimAllMissions(['daily', 'weekly'])) {
    $$('[data-act="claim-mission"]').forEach(markMissionClaimedUI);
    updateClaimAllUI();
   }
   break;
  case 'claim-all-missions':
   if (claimAllMissions(['daily', 'weekly', 'ach'])) {
    $$('[data-act="claim-mission"]').forEach(markMissionClaimedUI);
    updateClaimAllUI();
    var mhBtn = document.querySelector('.mh-claim-btn');
    if (mhBtn) claimBurst(mhBtn);
    flashScreen();
    confetti(70);
    setTimeout(function () { if (screen === 'missions') show('missions'); }, 820);
   }
   break;
  case 'nearq-claim': {
   var nqParts = String(arg || '').split(':');
   var nqKind = nqParts[0], nqId = nqParts.slice(1).join(':');
   var nqM = null;
   currentMissions(nqKind).forEach(function (m) { if (String(m.id) === nqId) nqM = m; });
   if (nqM && claimMission(nqM, nqKind, true)) {
    /* v45: 受取確認なし・ヘッダー即時更新・その場でカードを描き直す */
    save();
    audioCall('claim');
    updateCurrencyUI();
    var host = document.getElementById('nearestQuests');
    if (host) { var wrap = document.createElement('div'); wrap.innerHTML = nearestQuestCardsHTML(); if (wrap.firstChild) host.parentNode.replaceChild(wrap.firstChild, host); }
    toast('報酬を受け取ったよ！' + (missionReward(nqM).coin ? ' コイン+' + fmt(missionReward(nqM).coin) : '') + (missionReward(nqM).gem ? ' エメラルド+' + fmt(missionReward(nqM).gem) : ''), 2000);
   } else { toast('いまは受け取れないよ'); audioCall('error'); }
   break;
  }
  case 'claim-mission': {
   var parts = arg.split(':');
   var kind = parts[0], mid = parts.slice(1).join(':');
   var mission = null;
   currentMissions(kind).forEach(function (m) { if (String(m.id) === mid) mission = m; });
   if (mission && claimMission(mission, kind)) {
    save();
    missionClaimFx(el, mission, kind);
    markMissionClaimedUI(el);
    updateClaimAllUI();
    setTimeout(function () { if (screen === 'missions') show('missions'); }, 900);
   }
   break;
  }
  case 'event-gift': {
   var giftEvent = todaysEvent();
   if (giftEvent.gemGift > 0 && !P.eventClaimed['gemGift:' + todayStr()]) {
    P.eventClaimed['gemGift:' + todayStr()] = true;
    P.gems += giftEvent.gemGift;
    track('gemsEarned', giftEvent.gemGift);
    confetti(60);
    audioCall('buy');
    toast('エメラルド'+ giftEvent.gemGift + '個を受け取ったよ！');
    save();
    show('home');
   }
   break;
  }
  case 'event-skin': {
   /* イベント報酬からスキンは廃止。古いデータからの呼び出しは何もしない。 */
   break;
  }
  case 'nav-versus': closeDrawer(); show('versus'); break;
  case 'play-solo':
   if (P.soloSave) {
    confirmModal('最初から始める？', 'ソロのつづき（スコア '+ fmt(P.soloSave.score) + '）は消えちゃうよ。本当にいい？', '最初から始める', function () {
     P.soloSave = null; save(); startGame('solo');
    }, 'red');
   } else { closeModal(true); startGame('solo'); }
   break;
  case 'solo-resume': resumeSolo(); break;
  case 'solo-restart': closeModal(true); if (G) G.paused = false; P.soloSave = null; save(); startGame('solo'); break;
  case 'solo-save-home': if (G) recordScoreHistory('solo', G.me.score); saveSolo(); closeModal(true); if (G) G.paused = false; show('home'); toast('中断したよ。ホームから再開できるよ'); break;
  case 'play-time':
   closeModal(true); if (G) G.paused = false;
   if (P.timeSave) {
    confirmModal('最初から始める？', 'タイムアタックのつづき（残り'+ Math.ceil(Number(P.timeSave.timeLeft) || 0) +'秒・スコア '+ fmt(P.timeSave.score || 0) +'）は消えちゃうよ。本当にいい？', '最初から始める', function () {
     P.timeSave = null; save(); startGame('time');
    });
   } else startGame('time');
   break;
  case 'daily-play': closeModal(true); startDaily(); break;
  case 'play-chaos':
   closeModal(true); if (G) G.paused = false;
   if (P.chaosSave) {
    confirmModal('最初から始める？', 'カオスのつづき（スコア '+ fmt(P.chaosSave.score || 0) +'）は消えちゃうよ。本当にいい？', '最初から始める', function () {
     P.chaosSave = null; save(); startGame('chaos');
    });
   } else startGame('chaos');
   break;
  case 'quit-mode': {
   /* 今回はここまで。ホームに帰る（保存は残さない） */
   var quitMode = G ? G.mode : '';
   var quitStageId = (G && G.stage) ? G.stage.id : null;
   closeModal(true);
   if (G && !G.over) { G.over = true; G.finished = true; stopDrag(); recordScoreHistory(G.mode, G.me.score || 0); clearChaosCss(); }
   if (quitMode === 'solo' && P.soloSave) { P.soloSave = null; save(); }
   if (quitMode === 'stage' && quitStageId != null) clearStageResume(quitStageId);
   if (G) G.paused = false;
   show('home');
   toast('今回のプレイを終了してホームに戻ったよ');
   break;
  }
  case 'play-oneblock':
   closeModal(true);
   if (G) G.paused = false;
   if (P.oneblockSave) {
    confirmModal('最初から始める？', 'ワンブロックのつづき（スコア '+ fmt(P.oneblockSave.score || 0) +'）は消えちゃうよ。本当にいい？', '最初から始める', function () {
     P.oneblockSave = null; save();
     oneBlockRoulette(function (shape) { startGame('oneblock', { oneShape: shape }); });
    });
   } else {
    oneBlockRoulette(function (shape) { startGame('oneblock', { oneShape: shape }); });
   }
   break;
  case 'oneblock-resume': resumeOneBlock(); break;
  case 'chaos-resume': resumeChaos(); break;
  case 'chaos-save-home': if (G) { recordScoreHistory('chaos', G.me.score); saveChaos(); } closeModal(true); if (G) G.paused = false; show('home'); toast('カオスを中断して保存したよ。ホームから再開できるよ'); break;
  case 'time-resume': resumeTime(); break;
  case 'time-save-home': if (G) { recordScoreHistory('time', G.me.score); saveTime(); } closeModal(true); if (G) G.paused = false; show('home'); toast('タイムアタックを中断して保存したよ。ホームから再開できるよ'); break;
  case 'oneblock-save-home': if (G) { recordScoreHistory('oneblock', G.me.score); saveOneBlock(); } closeModal(true); if (G) G.paused = false; show('home'); toast('ワンブロックを中断して保存したよ。ホームから再開できるよ'); break;
  case 'giant-save-home': if (G) { recordScoreHistory('giant', G.me.score); saveGiant(); } closeModal(true); if (G) G.paused = false; show('home'); toast('巨大盤面を中断して保存したよ。ホームから再開できるよ'); break;
  case 'reversal-save-home': if (G) { recordScoreHistory('reversal', G.me.score); saveReversal(); } closeModal(true); if (G) G.paused = false; show('home'); toast('逆転モードを中断して保存したよ。ホームから再開できるよ'); break;
  case 'giant-resume': closeModal(true); resumeGiant(); break;
  case 'reversal-resume': closeModal(true); resumeReversal(); break;
  case 'play-giant':
   closeModal(true); if (G) G.paused = false;
   if (P.giantSave) {
    confirmModal('最初から始める？', '巨大盤面のつづき（スコア '+ fmt(P.giantSave.score || 0) +'）は消えちゃうよ。本当にいい？', '最初から始める', function () {
     P.giantSave = null; save(); startGame('giant');
    });
   } else startGame('giant');
   break;
  case 'play-reversal':
   closeModal(true); if (G) G.paused = false;
   if (P.reversalSave) {
    confirmModal('最初から始める？', '逆転モードのつづき（' + (P.reversalSave.movesCount || 0) + ' 手）は消えちゃうよ。本当にいい？', '最初から始める', function () {
     P.reversalSave = null; save(); startGame('reversal');
    });
   } else startGame('reversal');
   break;
  case 'play-coop': closeModal(true); if (G) G.paused = false; startGame('coop'); break;
  case 'daily-retry': closeModal(true); startDaily(); break;
  case 'pause': openPause(); break;
  case 'pause-resume': closePause(); break;
  case 'pause-restart-ask':
   pauseConfirmModal('最初からやり直しますか？', 'いまのプレイは消えて、最初からやり直しになるよ。', 'はい', 'blue', function () { doPauseRestart(); });
   break;
  case 'pause-quit-ask':
   pauseConfirmModal('ホームに戻りますか？', '保存せずにホームに戻るよ。今回のプレイの記録は残らないよ。', 'はい', 'red', function () { doPauseQuitHome(); });
   break;
  case 'pause-confirm-cancel':
   closeModal(true);
   if (G && !G.over) openPause();
   break;
  case 'pause-confirm-ok': {
   var pauseCb = pauseConfirmModal._cb; pauseConfirmModal._cb = null;
   closeModal(true);
   if (pauseCb) pauseCb();
   break;
  }
  case 'surrender': {
   closeModal(true);
   if (G) G.paused = false;
   releaseBgmHold();
   confirmModal('降参する？', '降参すると負けになるよ。本当にいい？', '降参する', function () {
    if (!G) return;
    if (G.mode === 'online') onlineSurrender(false);
    else if (G.mode === 'cpu') { track('cpuLosses', 1); finishVersus(false, '降参したよ'); }
    else if (G.mode === 'local') finishLocal(1 - G.turn, activeSide().name + 'が降参したよ');
   }, 'red');
   break;
  }
  case 'revive-yes':
   if (reviveTimer) { clearInterval(reviveTimer); reviveTimer = null; }
   useRevive();
   break;
  case 'revive-no':
   if (reviveTimer) { clearInterval(reviveTimer); reviveTimer = null; }
   closeModal(true);
   if (G) G.paused = false;
   if (G && G.mode === 'time') finishTimeAttack();
   else gameOverJam();
   break;
  case 'use-item': useItem(arg); break;
  case 'cancel-target': if (G) { G.targeting = null; updateItemBarUI(); } break;
  case 'item-more': itemBarExpanded = !itemBarExpanded; updateItemBarUI(); break;
  case 'stage-world': stageWorldTab = Number(arg); show('stages'); break;
  case 'stage-play': playStage(arg); break;
  case 'stage-retry': closeModal(true); if (G && G.stage) playStage(G.stage.id); break;
  case 'stage-resume': closeModal(true); if (G) G.paused = false; resumeStage(); break;
  case 'stage-fresh': closeModal(true); if (G) G.paused = false; clearStageResume(arg); playStage(arg); break;
  case 'stage-save-home': {
   var stageIdHome = G && G.stage ? G.stage.id : null;
   var wasDaily = !!(G && G.daily);
   if (G) recordScoreHistory('stage', G.me.score);
   saveStage(); closeModal(true); if (G) G.paused = false; show('home');
   toast(wasDaily ? 'デイリーチャレンジを中断したよ（何度でも挑戦できる）' : 'ステージ'+ (stageIdHome || '') + 'のつづきを保存したよ');
   break;
  }
  case 'stage-save-list': {
   var stageIdList = G && G.stage ? G.stage.id : null;
   if (G) recordScoreHistory('stage', G.me.score);
   saveStage(); closeModal(true); if (G) G.paused = false; show('stages');
   toast('ステージ'+ (stageIdList || '') + 'のつづきを保存したよ');
   break;
  }
  case 'stage-next': closeModal(true); playStage(arg); break;
  case 'cpu-tier': cpuTierFilter = arg; show('versus', { anchor: 'versus-cpu' }); break;
  case 'tourney-start': tourneyStart(); break;
  case 'tourney-fight': tourneyStartFight(); break;
  case 'tourney-next': closeModal(true); show('tournament'); break;
  case 'cpu-play': {
   var cpu = null;
   cpuChars().forEach(function (c) { if (String(c.id) === arg) cpu = c; });
   if (cpu) startGame('cpu', { cpu: cpu });
   break;
  }
  case 'cpu-rematch': closeModal(true); if (G && G.cpu) startGame('cpu', { cpu: G.cpu }); break;
  case 'online-random': onlineStart('random'); break;
  case 'online-gachi': onlineStart('gachi'); break;
  case 'online-create': onlineStart(onlineToggle.gachi ? 'create-gachi' : 'create'); break;
  case 'online-create-gachi': onlineStart('create-gachi'); break;
  case 'online-join': onlineStart('join'); break;
  case 'online-cancel': onlineLeave(); break;
  case 'online-toggle': {
   if (!featureUnlocked('online')) { showFeatureLock('online'); break; }
   onlineToggle.on = !onlineToggle.on;
   if (!onlineToggle.on) onlineToggle.gachi = false;
   audioCall('uiToggle', onlineToggle.on);
   /* v45: 画面全体の再描画(show/render)はせず、切替ボタン・モードカード・ラベル・コード対戦バーだけをその場で更新 */
   refreshOnlineToggleDOM();
   toast(onlineToggle.on ? 'オンライン切替ON！7モードを押すとすぐ対戦が始まるよ' : 'オンライン切替OFF・通常プレイにもどったよ', 2400);
   break;
  }
  case 'online-gachi-toggle': {
   if (!featureUnlocked('online')) { showFeatureLock('online'); break; }
   onlineToggle.gachi = !onlineToggle.gachi;
   if (onlineToggle.gachi) onlineToggle.on = true;
   audioCall('uiToggle', onlineToggle.gachi);
   refreshOnlineToggleDOM();
   toast(onlineToggle.gachi ? 'ガチモードON（公平ルール）・オンライン切替もONになったよ' : 'ガチモードOFF（通常ルール）', 2600);
   break;
  }
  case 'online-mode': {
   if (!featureUnlocked('online')) { showFeatureLock('online'); break; }
   var gmPick = normalizeOnlineGameMode(arg);
   if (FEATURE_LEVELS[gmPick] && !featureUnlocked(gmPick)) { showFeatureLock(gmPick); break; }
   if (!onlineToggle.on) onlineToggle.on = true;
   closeModal(true);
   onlineStart('random', gmPick);
   break;
  }
  case 'online-spectate-prompt': {
   openOnlineSpectateModal();
   break;
  }
  case 'online-spectate-go': {
   var spInp = document.getElementById('spectateCodeInput');
   var spCode = spInp ? String(spInp.value || '').trim().toUpperCase() : '';
   if (!/^[A-Z0-9]{6}$/.test(spCode)) { toast('6文字のルームコードを入力してね'); audioCall('error'); break; }
   closeModal(true);
   if (typeof window.BB_OPEN_SPECTATE === 'function') window.BB_OPEN_SPECTATE(spCode);
   else toast('観戦を開けなかったよ');
   break;
  }
  case 'open-rename': { openRenameModal(); break; }
  case 'rename-ok': { submitRename(); break; }
  case 'copy-code': if (ON && ON.code) copyText(ON.code, 'コード'); break;
  case 'copy-invite': if (ON && ON.code) copyText(inviteURL(ON.code), '招待リンク'); break;
  case 'share-invite': {
   if (!ON || !ON.code) break;
   var iurl = inviteURL(ON.code);
   if (navigator.share) {
    navigator.share({ title: 'ブラストパズル 対戦のお誘い', text: '一緒にブラストパズルで対戦しよう！参加コード：'+ ON.code, url: iurl })
     .catch(function () { /* キャンセルは無視 */ });
   } else copyText(iurl, '招待リンク');
   break;
  }
  case 'online-rematch': {
   if (!ON) break;
   el.disabled = true;
   var status = $('#rematchStatus');
   if (status) status.textContent = '再戦の準備をしているよ…';
   ON.rematchSent = true;
   onlineAction('rematch', {}).then(function () {
    if (status && G && G.finished) status.textContent = '再戦の準備OK！相手も準備完了になると次のラウンドが始まるよ';
   });
   break;
  }
  case 'levelup-ok': closeModal(true); showLevelUp(); break;
  case 'gacha-select': selectedBannerId = arg; show('gacha'); break;
  case 'gacha-goal-open': audioCall('uiTap'); openGachaGoalModal(); break;
  case 'gacha-goal-set': {
   var goalIt = itemById('skin', String(arg));
   if (goalIt) {
    if (!P.gacha) P.gacha = { pity: 0, lastPull: {}, lastPullWeek: {}, totalPulls: 0, goalSkin: '' };
    P.gacha.goalSkin = String(goalIt.id);
    save();
    closeModal(true);
    if (screen === 'gacha') show('gacha');
    audioCall('uiConfirm');
    toast('狙いスキンを「' + goalIt.name + '」に設定したよ！', 2800);
   }
   break;
  }
  case 'gacha-goal-clear': {
   if (P.gacha) P.gacha.goalSkin = '';
   save();
   closeModal(true);
   if (screen === 'gacha') show('gacha');
   audioCall('uiBack');
   toast('狙いスキンを解除したよ', 2200);
   break;
  }
  case 'gacha-pull': pullGacha(Number(arg)); break;
  case 'gacha-tab':
   gachaTab = (arg === 'ticket') ? 'ticket' : 'coin';
   if (screen === 'gacha') show('gacha');
   break;
  case 'ticket-pull': {
   closeModal(true);
   var tparts = String(arg || '').split(':');
   pullTicketGacha(tparts[0] === 'rare' ? 'rare' : 'normal', Number(tparts[1]) || 1);
   break;
  }
  case 'gacha-again': closeModal(true); pullGacha(Number(arg)); break;
  case 'gacha-close': closeModal(); break;
  case 'gacha-to-shop': closeModal(true); pendingEquipAsks = []; show('shop', { anchor: 'collSkinSection' }); break;
  case 'coll-jump': audioCall('uiTap'); collJumpTo(arg); break;
  case 'coll-sort': collSort = arg; audioCall('uiTap'); showShopKeepScroll(); break;
  case 'shop-card': {
   var cp = arg.split(':');
   shopCardTap(cp[0], cp.slice(1).join(':'));
   break;
  }
  case 'gacha-hunt': {
   var gp = arg.split(':');
   gachaHunt(gp[0], gp.slice(1).join(':'));
   break;
  }
  case 'shop-buy': {
   ev.stopPropagation();
   var bp = arg.split(':');
   buyEquipable(bp[0], bp.slice(1).join(':'));
   break;
  }
  case 'shop-buy-confirm': {
   var bcp = arg.split(':');
   confirmBuyEquipable(bcp[0], bcp.slice(1).join(':'));
   break;
  }
  case 'equip': {
   ev.stopPropagation();
   var ep = arg.split(':');
   var eqId = ep.slice(1).join(':');
   var prevEqId = P.equipped[ep[0]];
   equipItem(ep[0], eqId);
   audioCall('buy');
   toast(CAT_BY_KEY[ep[0]].label + 'を変更したよ');
   if (ep[0] === 'bgm') {
    /* 装備した瞬間にその曲へ切り替える（コレクション画面はその曲が流れ続ける） */
    shopBgmSel = eqId;
    currentBgmScene = '';
    setBgmScene('collection');
    applyAudioSettings();
    var st2 = audioCall('playBgm', eqId);
    currentBgmScene = eqId;
   }
   refreshCollectionCard(ep[0], eqId);
   if (prevEqId != null && String(prevEqId) !== String(eqId)) refreshCollectionCard(ep[0], prevEqId);
   break;
  }
  case 'shop-preview': { var pp = arg.split(':'); shopPreview(pp[0], pp.slice(1).join(':')); break; }
  case 'char-open': openCharDetail(arg); break;
  case 'char-slot': {
   var csSlot = String(arg || '');
   charPopupSlot = csSlot || 'gadget';
   audioCall('uiTap');
   paintCharDetail();
   break;
  }
  case 'char-popup-close': charPopupClose(); break;
  case 'char-pop-tab': charPopupSlot = String(arg || ''); audioCall('uiTap'); paintCharDetail(); break;
  case 'char-select': charSelectSkin(arg); break;
  case 'char-power-up': charPowerUp(arg); break;
  case 'char-gear': { var cg = String(arg || '').split(':'); charGearAction(cg[0], cg[1]); break; }
  case 'char-opt': { var co = String(arg || '').split(':'); charOptAction(co[0], co[1], co[2]); break; }
  case 'char-hyper-unlock': charHyperUnlock(); break;
  case 'skin-try': skinTryOn(arg); break;
  case 'skin-try-equip': {
   var prevSkinId = P.equipped.skin;
   equipItem('skin', arg);
   audioCall('buy');
   closeModal(true);
   toast('スキンを装備したよ');
   refreshCollectionCard('skin', arg);
   if (prevSkinId != null && String(prevSkinId) !== String(arg)) refreshCollectionCard('skin', prevSkinId);
   break;
  }
  case 'audio-preview': {
   ev.stopPropagation();
   var ap = arg.split(':');
   var aCat = ap[0], aId = ap.slice(1).join(':');
   initAudio();
   if (typeof A.previewBgm === 'function') {
    /* 選んだBGMの「曲そのもの」に切り替える。この画面ではそのまま流し続ける */
    shopBgmSel = aId;
    audioCall('previewBgm', aId);
    currentBgmScene = aId;
    toast('この曲に切り替えたよ（装備するとずっと流れるよ）', 3200);
   } else {
    audioCall('setBgmPack', aId);
    audioCall('playBgm', 'lobby');
    toast(aCat === 'bgm' ? 'BGMを試聴中…（約4秒）' : '効果音を試聴中…（約4秒）');
    setTimeout(function () {
     applyAudioSettings();
     if (currentBgmScene) audioCall('playBgm', currentBgmScene);
    }, 4000);
   }
   break;
  }
  case 'item-buy': {
   var ip = arg.split(':');
   buyItem(ip[0], Number(ip[1]) || 1);
   break;
  }
  case 'exchange': {
   var exchanges = renderShopBuy._exchanges || [];
   var ex = exchanges[Number(arg)];
   if (!ex) break;
   var from = { coin: ex.from.coin || 0, gem: ex.from.gem || 0 };
   if (!spend(from)) { toast(lackMessage(from)); audioCall('error'); break; }
   if (ex.to.coin) { P.coins += ex.to.coin; track('coinsEarned', ex.to.coin); }
   if (ex.to.gem) { P.gems += ex.to.gem; track('gemsEarned', ex.to.gem); }
   audioCall('buy');
   toast('両替したよ！');
   save();
   updateCurrencyUI();
   updateExchangeButtons();
   break;
  }
  case 'equip-ask-yes': {
   var entry = equipQueue.shift();
   var prevAskId = entry ? P.equipped[entry.cat] : null;
   if (entry) equipItem(entry.cat, entry.item.id);
   toast('今すぐ使うよ！');
   nextEquipAsk();
   if (entry) {
    refreshCollectionCard(entry.cat, entry.item.id);
    if (prevAskId != null && String(prevAskId) !== String(entry.item.id)) refreshCollectionCard(entry.cat, prevAskId);
   }
   break;
  }
  case 'equip-ask-later': equipQueue.shift(); toast('あとでコレクションでいつでも変えられるよ'); nextEquipAsk(); break;
  case 'equip-ask-all-later': { /* v41: 残り全部あとで→完了コールバック（画面再描画）を失わないように */
   var allLaterDone = equipQueue._onDone; equipQueue = []; if (allLaterDone) equipQueue._onDone = allLaterDone;
   toast('あとでコレクションでいつでも変えられるよ'); nextEquipAsk(); break;
  }
  case 'mission-tab': missionTab = arg; achShown = 60; show('missions'); break;
  case 'ach-filter': achFilter = arg; achShown = 60; show('missions'); break;
  case 'ach-more': achShown += 60; show('missions'); break;
  case 'effects-setting': {
   P.settings.effects = arg;
   save();
   /* 再描画せず、選んだボタンの見た目だけ切り替える */
   var seg = el.parentNode;
   if (seg) {
    Array.prototype.forEach.call(seg.querySelectorAll('.segment'), function (b) { b.classList.remove('active'); });
    el.classList.add('active');
   }
   break;
  }
  case 'toggle-setting': {
   P.settings[arg] = !P.settings[arg];
   if (arg === 'bgm') {
    audioCall('setBgmEnabled', !!P.settings.bgm);
    if (P.settings.bgm && currentBgmScene && !bgmPauseHold) audioCall('playBgm', currentBgmScene);
   }
   if (arg === 'screenShake' || arg === 'comboCutin' || arg === 'ghostOpacity' || arg === 'flashLevel') applyVisualSettings();
   save();
   updateSwitchDom(arg, !!P.settings[arg]);
   audioCall('uiToggle', !!P.settings[arg]);
   break;
  }
  case 'toggle-se': {
   if (!P.settings.se) P.settings.se = { game: true, ui: true, gacha: true };
   P.settings.se[arg] = !P.settings.se[arg];
   save();
   updateSwitchDom(arg, !(P.settings.se[arg] === false));
   audioCall('uiTap');
   break;
  }
  case 'save-name': {
   var input = $('#nameInput');
   var name = input ? input.value.trim() : '';
   if (!name) { toast('名前を入力してね'); break; }
   P.name = name.slice(0, 12);
   save();
   toast('名前を変更したよ');
   break;
  }
  case 'open-delete-save':
  case 'data-reset':
   confirmModal('セーブデータ削除', 'コイン・アイテム・キャラ・記録・連続ログインなど<b>全部消えて</b>最初からになるよ。<br>本当にいい？', '削除する', function () {
    doFullSaveDelete();
   }, 'red', 3000);
   break;
 }
});
document.addEventListener('change', function (ev) {
 var el = ev.target;
 if (!el || !el.dataset || !el.dataset.gachaOpt) return;
 var key = el.dataset.gachaOpt;
 if (key === 'skip') P.settings.gachaSkip = !!el.checked;
 save();
 audioCall('uiTap');
});
document.addEventListener('input', function (ev) {
 var el = ev.target;
 if (!el.dataset || !el.dataset.setting) return;
 var key = el.dataset.setting;
 if (key === 'volume') {
  P.settings.volume = Number(el.value) / 100;
  /* 音量は値と音の大きさだけ変える（確認音やBGMの再スタートはしない） */
  audioCall('setVolume', P.settings.volume);
  var volumeLabel = $('#volumeLabel');
  if (volumeLabel) volumeLabel.textContent = Math.round(P.settings.volume * 100) + '%';
 } else if (key === 'dragLift') {
  P.settings.dragLift = Number(el.value);
  var dragLiftLabel = $('#dragLiftLabel');
  if (dragLiftLabel) dragLiftLabel.textContent = P.settings.dragLift + 'px';
 } else if (key === 'bgmVolume') {
  P.settings.bgmVolume = Number(el.value);
  audioCall('setBgmVolume', P.settings.bgmVolume / 100);
  var bgmVolLabel = $('#bgmVolumeLabel');
  if (bgmVolLabel) bgmVolLabel.textContent = P.settings.bgmVolume + '%';
 } else if (key === 'seVolume') {
  P.settings.seVolume = Number(el.value);
  audioCall('setSfxVolume', P.settings.seVolume / 100);
  var seVolLabel = $('#seVolumeLabel');
  if (seVolLabel) seVolLabel.textContent = P.settings.seVolume + '%';
 } else if (key === 'flashLevel') {
  P.settings.flashLevel = Number(el.value);
  applyVisualSettings();
  var flashLabel = $('#flashLevelLabel');
  if (flashLabel) flashLabel.textContent = P.settings.flashLevel + '%';
 } else if (key === 'ghostOpacity') {
  P.settings.ghostOpacity = Number(el.value);
  applyVisualSettings();
  var ghostLabel = $('#ghostOpacityLabel');
  if (ghostLabel) ghostLabel.textContent = P.settings.ghostOpacity + '%';
 } else if (key === 'effects') {
  P.settings.effects = el.value;
 }
 save();
});
document.addEventListener('keydown', function (ev) {
 if (ev.key === 'Escape') { closeDrawer(); }
});
document.addEventListener('visibilitychange', function () {
 if (document.hidden && P) {
  if (G && G.mode === 'solo' && !G.over) saveSolo();
  if (G && G.mode === 'stage' && !G.over) saveStage();
  saveLocal(); flushSaveLocal(); syncProfile();
 }
});
window.addEventListener('beforeunload', function () { if (P) { saveLocal(); flushSaveLocal(); } });
window.addEventListener('pagehide', function () { if (P) flushSaveLocal(); });
var _resizeTimer = null;
window.addEventListener('resize', function () {
 if (_resizeTimer) clearTimeout(_resizeTimer);
 _resizeTimer = setTimeout(function () {
  if (screen === 'play') { layoutPlay(); if (G && !drag) updateTrayUI(); }
  if (screen === 'home') fitHomeStats();
  if (screen === 'home') fitRankStats();
  v33SyncTabbarHeight();
 }, 120);
});

/* ================= 誤操作防止（右クリック・文字選択・ドラッグ） ================= */
/* 入力欄（INPUT/TEXTAREA/SELECT）とその中身だけは通常どおり編集・選択できる。 */
function isEditableTarget(target) {
 var el = target;
 while (el && el.nodeType === 1) {
  var tag = String(el.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  el = el.parentNode;
 }
 return false;
}
function installInputGuards() {
 document.addEventListener('contextmenu', function (ev) {
  if (!isEditableTarget(ev.target)) ev.preventDefault();
 }, { capture: true });
 document.addEventListener('selectstart', function (ev) {
  if (!isEditableTarget(ev.target)) ev.preventDefault();
 }, { capture: true });
 document.addEventListener('dragstart', function (ev) {
  ev.preventDefault();
 }, { capture: true });
}
installInputGuards();
/* オンライン対戦中にタブを閉じる・再読み込みするときは、可能なら降参を送る */
try {
 window.addEventListener('pagehide', notifyOnlinePageHide);
 window.addEventListener('beforeunload', notifyOnlinePageHide);
} catch (e) { /* noop */ }


/* ================= 2026-12-16 超大型アップデート:
   レベル解放・ランキング・引換コード・レビュー・CPUの個性・ガジェット・自動装備 ================= */

/* ---------------- レベルによる段階的機能解放 ---------------- */
var FEATURE_LEVELS = {
 solo: 1, settings: 1, cpu: 2, gacha: 3, shop: 3, missions: 3, items: 3,
 stages: 4, stage: 4, chaos: 4, time: 4, oneblock: 4, daily: 3, tournament: 4, help: 4,
 dungeon: 3, /* v48: ダンジョンとデイリーはLv.3から解放 */
 giant: 4, reversal: 4, /* v48: 巨大盤面・逆転モードはLv.4から解放 */
 online: 5
};
var FEATURE_NAMES = {
 solo: 'ソロ', cpu: 'CPU対戦', gacha: 'ガチャ', shop: 'コレクション', missions: 'ミッション', items: 'アイテム',
 stages: 'ステージ', stage: 'ステージ', chaos: 'カオス', time: 'タイムアタック', oneblock: 'ワンブロック',
 daily: 'デイリー', tournament: 'トーナメント', settings: '設定', dungeon: 'ダンジョン',
 giant: '巨大盤面', reversal: '逆転モード',
 online: 'オンライン対戦'
};
var FEATURE_UNLOCKS_AT = {
 2: ['cpu'],
 3: ['gacha', 'shop', 'missions', 'items', 'daily', 'dungeon'],
 4: ['stages', 'chaos', 'time', 'oneblock', 'tournament', 'giant', 'reversal'],
 5: ['online']
};
var NAV_FEATURE_KEYS = { home: '', versus: 'cpu', stages: 'stages', gacha: 'gacha', missions: 'missions', shop: 'shop' };
function featureLevel(key) { return FEATURE_LEVELS[key] || 1; }
function featureUnlocked(key) { return !P || Number(P.level || 1) >= featureLevel(key); }
function featureLockText(key) { return (FEATURE_NAMES[key] || 'この機能') + 'はLv.' + featureLevel(key) + 'で解放！'; }
function featuresUnlockedAt(level) { return FEATURE_UNLOCKS_AT[level] || []; }
function navLockLevel(key) {
 if (!P) return 0;
 var fk = NAV_FEATURE_KEYS[key];
 if (!fk) return 0;
 var lv = featureLevel(fk);
 return Number(P.level || 1) < lv ? lv : 0;
}
function featureKeyFromLockArg(arg) {
 var a = String(arg || '');
 if (FEATURE_LEVELS[a]) return a;
 if (NAV_FEATURE_KEYS[a]) return NAV_FEATURE_KEYS[a];
 if (a === 'onlineMenu' || a === 'onlineWait') return 'online';
 if (a === 'cpuSelect') return 'cpu';
 return a || 'cpu';
}
function screenFeatureKey(next, params) {
 if (next === 'home' || next === 'versus') return null;
 if (next === 'shop' || next === 'gacha' || next === 'missions' || next === 'stages' || next === 'tournament' || next === 'daily') return next;
 if (next === 'chara' || next === 'crane') return 'shop';
 if (next === 'play' && G) {
  if (G.mode === 'solo') return null;
  if (G.mode === 'cpu') return 'cpu';
  if (G.mode === 'stage') return G.daily ? 'daily' : 'stages'; /* v48: デイリーはデイリーの解放レベルで判定 */
  if (G.mode === 'online') return 'online';
  return G.mode;
 }
 if (next === 'onlineMenu' || next === 'onlineWait') return 'online';
 if (next === 'cpuSelect') return 'cpu';
 return null;
}
function modeFeatureKey(cls, act, arg) {
 if (act === 'online-mode') return ONLINE_MODES.indexOf(String(arg)) >= 0 ? String(arg) : 'online';
 if (act === 'play-solo') return 'solo';
 if (act === 'play-chaos') return 'chaos';
 if (act === 'play-oneblock') return 'oneblock';
 if (act === 'play-time') return 'time';
 if (arg === 'stages') return 'stages';
 if (arg === 'cpuSelect') return 'cpu';
 if (arg === 'onlineMenu') return 'online';
 if (arg === 'daily') return 'daily';
 if (act === 'play-dungeon') return 'dungeon';
 /* v48: 巨大盤面・逆転モードもレベル解放の対象に */
 if (act === 'play-giant' || act === 'giant-resume') return 'giant';
 if (act === 'play-reversal' || act === 'reversal-resume') return 'reversal';
 return null;
}
function lockCardHTML(key) {
 var lv = featureLevel(key);
 return '<div class="card lock-card center"><div class="lock-ico">' + ico('lock', 56) + '</div>' +
  '<h2>' + esc(FEATURE_NAMES[key] || 'この機能') + 'はまだロック中</h2>' +
  '<p style="font-weight:800;line-height:1.85">Lv.' + lv + 'になると解放されるよ！<br>いまは Lv.' + (P ? P.level : 1) + '。ソロでたくさん遊んでレベルを上げよう！</p>' +
  '<div class="actions"><button class="btn big green" data-act="play-solo">ソロで遊ぶ</button>' +
  '<button class="btn ghost" data-act="nav" data-arg="home">ホームへ</button></div></div>';
}
function featureLockRowHTML(key) {
 var lv = featureLevel(key);
 return '<div class="versus-card feature-locked"><div class="fl-lock">' + ico('lock', 30) + '</div>' +
  '<div class="fl-main"><div class="vc-title">' + esc(FEATURE_NAMES[key] || 'この機能') + '</div>' +
  '<div class="vc-desc">Lv.' + lv + 'で解放されるよ！いまは Lv.' + (P ? P.level : 1) + '。ソロで遊んでレベルを上げよう。</div></div>' +
  '<span class="fl-chip">' + ico('lock', 14) + 'Lv.' + lv + 'で解放</span></div>';
}
function showFeatureLock(arg) {
 var key = featureKeyFromLockArg(arg);
 audioCall('error');
 openModal('<h2>' + ico('lock', 24) + 'まだロック中！</h2>' +
  '<div class="center" style="font-weight:800;line-height:1.85;font-size:17px">' + esc(featureLockText(key)) +
  '<br>いまは <b>Lv.' + (P ? P.level : 1) + '</b>。<br>ソロで遊ぶと経験値がたまってレベルアップするよ！</div>' +
  '<div class="actions"><button class="btn big green" data-act="play-solo">ソロで遊ぶ</button>' +
  '<button class="btn ghost" data-act="modal-close">閉じる</button></div>');
}

/* ---------------- ランキング（上位10位・7日間／今日／日替わりカップ） ---------------- */
var rankingState = { weekly: [], daily: [], cup: [], mode: 'weekly', date: '', fetchedAt: 0, loading: false, error: '' };
/* 順位報酬（v46: セーブデータ内の日付記録に統合・追加通信なし）
   7日間・今日のランキングそれぞれで1日1回（JST日付）もらえる。
   1位エメラルド10 / 2位エメラルド5 / 3位コイン1,000。
   受取済みは P.rankRewardClaims = { week: 'YYYY-MM-DD', day: 'YYYY-MM-DD' } で判定する。 */
var rankRewardState = { weekly: null, daily: null, date: '', loading: false, fetchedAt: 0, error: '', claiming: false };
var RANK_REWARD_RULES = [
 { rank: 1, kind: 'gem', amount: 10, label: 'エメラルド10' },
 { rank: 2, kind: 'gem', amount: 5, label: 'エメラルド5' },
 { rank: 3, kind: 'coin', amount: 1000, label: 'コイン1,000' }
];
function rankRewardLabel(reward) {
 if (!reward) return '';
 if (reward.gem) return 'エメラルド' + fmt(reward.gem);
 if (reward.coin) return 'コイン' + fmt(reward.coin);
 return '';
}
function rankRewardJstDate() {
 var d = rankingState && rankingState.date ? String(rankingState.date) : '';
 if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
 try { return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10); } catch (e) { return ''; }
}
function rankRewardClaims() {
 if (!P) return { week: '', day: '' };
 if (!P.rankRewardClaims || typeof P.rankRewardClaims !== 'object' || Array.isArray(P.rankRewardClaims)) P.rankRewardClaims = { week: '', day: '' };
 if (typeof P.rankRewardClaims.week !== 'string') P.rankRewardClaims.week = '';
 if (typeof P.rankRewardClaims.day !== 'string') P.rankRewardClaims.day = '';
 return P.rankRewardClaims;
}
function rankRewardForRank(rank) {
 if (rank === 1) return { gem: 10 };
 if (rank === 2) return { gem: 5 };
 if (rank === 3) return { coin: 1000 };
 return null;
}
function myRankInfoInList(list) {
 var rows = arr(list).filter(function (r) { return r && !isDefaultPlayerName(r.name); });
 for (var i = 0; i < rows.length; i++) {
  if (rows[i].isMe === true) return { rank: i + 1, score: Number(rows[i].score) || 0 };
 }
 return { rank: 0, score: 0 };
}
function recomputeRankReward() {
 var date = rankRewardJstDate();
 var claims = rankRewardClaims();
 var hasData = rankingState.fetchedAt > 0;
 rankRewardState.date = date;
 if (!hasData) {
  rankRewardState.weekly = null;
  rankRewardState.daily = null;
  rankRewardState.loading = !!rankingState.loading;
  rankRewardState.error = rankingState.error || '';
  return rankRewardState;
 }
 var out = {};
 ['weekly', 'daily'].forEach(function (cat) {
  var key = cat === 'weekly' ? 'week' : 'day';
  var mi = myRankInfoInList(cat === 'weekly' ? rankingState.weekly : rankingState.daily);
  var reward = rankRewardForRank(mi.rank);
  var claimed = !!(reward && date && claims[key] === date);
  out[cat] = {
   category: cat, rank: mi.rank, score: mi.score, reward: reward || null,
   eligible: !!reward, claimed: claimed, claimable: !!reward && !claimed
  };
 });
 rankRewardState.weekly = out.weekly;
 rankRewardState.daily = out.daily;
 rankRewardState.loading = false;
 rankRewardState.error = rankingState.error || '';
 rankRewardState.fetchedAt = rankingState.fetchedAt || Date.now();
 return rankRewardState;
}
function rankRewardCatInfo(cat) { return rankRewardState[cat] || null; }
function rankRewardCatText(cat) {
 var info = rankRewardCatInfo(cat);
 var name = cat === 'daily' ? '今日' : '7日間';
 if (!info) return name + '：--';
 if (info.claimed) return name + '：受取済み' + (info.rank ? '（' + info.rank + '位）' : '');
 if (info.eligible) return name + '：' + info.rank + '位 → ' + rankRewardLabel(info.reward);
 if (info.rank > 0) return name + '：' + info.rank + '位（3位以内で報酬）';
 return name + '：圏外';
}
function rankRewardClaimableList() {
 var out = [];
 ['weekly', 'daily'].forEach(function (cat) {
  var info = rankRewardCatInfo(cat);
  if (info && info.eligible && !info.claimed) out.push(info);
 });
 return out;
}
function rankRewardPanelHTML() {
 var rules = RANK_REWARD_RULES.map(function (r) {
  var mi = r.rank === 1 ? ico('crown_royal', 17) : ico('medal', 14);
  return '<span class="rk-rw-rule rrk-' + r.rank + '"><b class="rk-rw-n' + r.rank + '">' + mi + r.rank + '位</b>' + (r.kind === 'gem' ? gemIco(14) : coinIco(14)) + '<span>' + r.label + '</span></span>';
 }).join('');
 var claimable = rankRewardClaimableList();
 var parts = claimable.map(function (c) { return rankRewardLabel(c.reward); });
 var btnLabel = claimable.length ? ('報酬を受け取る（' + parts.join('＋') + '）') : '報酬を受け取る';
 var loaded = !!(rankRewardState.weekly || rankRewardState.daily);
 var note = '';
 if (!loaded) note = rankRewardState.error ? '順位報酬の情報を読み込めなかったよ' : '順位報酬を確認中…';
 var weekInfo = rankRewardCatInfo('weekly'), dailyInfo = rankRewardCatInfo('daily');
 return '<div class="rk-reward rk-rw-rich">' +
  '<div class="rk-rw-head"><span class="rk-rw-crest">' + ico('medal', 16) + '</span><span>順位報酬</span><small>1日1回・7日間と今日の両方でもらえる</small></div>' +
  '<div class="rk-rw-rules">' + rules + '</div>' +
  '<div class="rk-rw-status"><span class="rk-rw-cat weekly' + (weekInfo && weekInfo.eligible && !weekInfo.claimed ? ' ok' : '') + '">' + ico('medal', 12) + esc(rankRewardCatText('weekly')) + '</span>' +
   '<span class="rk-rw-cat daily' + (dailyInfo && dailyInfo.eligible && !dailyInfo.claimed ? ' ok' : '') + '">' + ico('flame', 12) + esc(rankRewardCatText('daily')) + '</span></div>' +
  (note ? '<div class="rk-rw-note">' + esc(note) + '</div>' : '') +
  '<button class="btn small rk-rw-btn' + (claimable.length ? ' green' : '') + '" data-act="rank-reward-claim"' + (claimable.length && !rankRewardState.claiming ? '' : ' disabled') + '>' +
   ico('gift', 15) + esc(rankRewardState.claiming ? '受け取り中…' : btnLabel) + '</button>' +
  '</div>';
}
function claimRankReward() {
 if (rankRewardState.claiming) return;
 recomputeRankReward();
 var claimable = rankRewardClaimableList();
 if (!claimable.length) { toast('いま受け取れる順位報酬はないよ'); audioCall('error'); return; }
 var date = rankRewardJstDate();
 if (!date) { toast('順位報酬を受け取れなかったよ'); audioCall('error'); return; }
 var claims = rankRewardClaims();
 var gem = 0, coin = 0, lines = [], granted = 0;
 claimable.forEach(function (info) {
  var key = info.category === 'weekly' ? 'week' : 'day';
  if (claims[key] === date) return;
  var rw = info.reward || {};
  claims[key] = date;
  granted++;
  gem += Number(rw.gem) || 0;
  coin += Number(rw.coin) || 0;
  lines.push('<div class="rr-item"><span class="rr-ico">' + ico(rw.gem ? 'gem' : 'coin', 30) + '</span><b>' +
   (info.category === 'daily' ? '今日のランキング ' : '7日間ランキング ') + info.rank + '位　' + esc(rankRewardLabel(rw)) + '</b></div>');
 });
 if (!granted) {
  recomputeRankReward();
  paintRanking();
  toast('いま受け取れる報酬はなかったよ（もう受け取り済みかも）');
  return;
 }
 if (gem) { P.gems += gem; track('gemsEarned', gem); }
 if (coin) { P.coins += coin; track('coinsEarned', coin); }
 save();
 try { syncHeaderHUD(); } catch (eH) { try { updateCurrencyUI(); } catch (eU) { /* noop */ } }
 recomputeRankReward();
 paintRanking();
 confetti(120); flashScreen(); audioCall('claimAll'); vibrate([30, 20, 60]);
 openModal('<h2>' + ico('medal', 26) + '順位報酬を受け取ったよ！</h2>' +
  '<div class="rr-list">' + lines.join('') + '</div>' +
  '<p class="center muted" style="font-weight:800">7日間と今日は別枠だから、両方で上位なら両方もらえるよ。また明日も1位を目指そう！</p>' +
  '<div class="actions"><button class="btn big green" data-act="modal-close">やった！</button></div>', { sticky: true });
}
/* ---------- v33: ランキング大幅リッチ化 ----------
   ・1〜3位: 表彰台風の金・銀・鋼カード（光沢グラデ・グロー枠・王冠/メダルSVG・アバター・Lv・スコア強調）
   ・4位以下: 立体カード。自分の行はハイライト
   ・絵文字は使わず、装飾はすべて既存SVG（crown_royal / medal / cube_* など）とCSS */
function rkHue(name) {
 var s = String(name || '');
 var h = 0;
 for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 360;
 return h;
}
function rankingPodiumHTML(r, i) {
 var me = r.isMe === true || (r.playerId != null && String(r.playerId) === String(playerId));
 var lv = Number(r.level) || 0;
 var tier = i === 0 ? 'gold' : (i === 1 ? 'silver' : 'bronze');
 var cube = i === 0 ? 'cube_crown' : (i === 1 ? 'cube_gem' : 'cube_crystal');
 var medal = i === 0 ? ico('crown_royal', 34) : ico('medal', 24);
 return '<div class="rk-podium-card p' + (i + 1) + ' ' + tier + (me ? ' me' : '') + '" data-rank="' + (i + 1) + '">' +
  '<span class="rk-shine" aria-hidden="true"></span>' +
  '<span class="rk-p-ribbon"><b>' + (i + 1) + '</b><span>位</span></span>' +
  '<span class="rk-medal">' + medal + '</span>' +
  '<span class="rk-p-name">' + esc(r.name || 'プレイヤー') + '</span>' +
  '<span class="rk-p-meta">' + (lv ? '<span class="rk-lv">Lv.' + lv + '</span>' : '') + (me ? '<span class="rk-me-tag">' + ico('star', 10) + 'あなた</span>' : '') + '</span>' +
  '<span class="rk-p-score">' + fmt(r.score) + '<small>pt</small></span>' +
  (r.gid ? '<button type="button" class="rk-challenge p" data-act="ghost-challenge" data-arg="' + esc(r.gid) + '" aria-label="' + esc((r.name || '') + 'にゴースト対戦で挑戦') + '">' + ico('swords', 11) + '挑戦</button>' : '') +
  '</div>';
}
function rankingRowHTML(r, i) {
 var me = r.isMe === true || (r.playerId != null && String(r.playerId) === String(playerId));
 var lv = Number(r.level) || 0;
 return '<div class="rk-row rk-rank-row' + (me ? ' me' : '') + '" data-rank="' + (i + 1) + '">' +
  '<span class="rk-pos">' + (i + 1) + '</span>' +
  '<span class="rk-mid"><span class="rk-name">' + esc(r.name || 'プレイヤー') + (me ? '<small>あなた</small>' : '') + '</span>' +
   (lv ? '<span class="rk-sub"><span class="rk-lv">Lv.' + lv + '</span></span>' : '') + '</span>' +
  '<span class="rk-score">' + fmt(r.score) + '<small>pt</small></span>' +
  (r.gid ? '<button type="button" class="rk-challenge" data-act="ghost-challenge" data-arg="' + esc(r.gid) + '" aria-label="' + esc((r.name || '') + 'にゴースト対戦で挑戦') + '">' + ico('swords', 11) + '挑戦</button>' : '') + '</div>';
}
function rankingRowsHTML() {
 var isCup = rankingState.mode === 'cup';
 var list = (isCup ? (rankingState.cup || []) : (rankingState.mode === 'daily' ? rankingState.daily : rankingState.weekly)) || [];
 list = list.filter(function (r) { return r && !isDefaultPlayerName(r.name); });
 if (!list.length) {
  var msg = isCup
   ? ((cupState.loading && !cupState.loaded) ? '読み込み中…' : (cupState.error ? 'カップランキングを読み込めなかったよ（オフラインかも）' : '今日のカップはまだ記録がないよ。1番乗りで挑戦しよう！'))
   : (rankingState.loading ? '読み込み中…' : (rankingState.error ? 'ランキングを読み込めなかったよ（オフラインかも）'
    : (rankingState.mode === 'daily' ? '今日の記録はまだないよ。プレイして1位を目指そう！' : 'まだ記録がないよ。プレイしてランキングにのろう！')));
  return '<div class="rk-empty"><span class="rk-empty-ico">' + ico('trophy', 38) + '</span>' +
   '<span class="rk-empty-tx">' + msg + '</span>' +
   '<span class="rk-empty-hint">' + ico('star', 12) + (isCup ? '今日のカップに挑戦するとここに載るよ' : 'トップ10に入るとここに載るよ') + '</span></div>';
 }
 var filtered = list.filter(function (r) { return !isDefaultPlayerName(r && r.name); });
 var rows = filtered.slice(0, 10);
 var top = rows.slice(0, 3);
 var rest = rows.slice(3);
 var html = '';
 if (top.length) {
  var order;
  if (top.length === 1) order = [{ r: top[0], i: 0 }];
  else if (top.length === 2) order = [{ r: top[0], i: 0 }, { r: top[1], i: 1 }];
  else order = [{ r: top[1], i: 1 }, { r: top[0], i: 0 }, { r: top[2], i: 2 }];
  html += '<div class="rk-podium">' + order.map(function (o) { return rankingPodiumHTML(o.r, o.i); }).join('') + '</div>';
 }
 if (rest.length) {
  html += '<div class="rk-rest">' + rest.map(function (r, j) { return rankingRowHTML(r, j + 3); }).join('') + '</div>';
 }
 return html;
}
function homeRankingInnerHTML() {
 var mode = rankingState.mode === 'cup' ? 'cup' : (rankingState.mode === 'daily' ? 'daily' : 'weekly');
 return '<div class="ranking-card rk-rich"><div class="rk-head"><span class="rk-crest">' + ico('crown_royal', 26) + '</span>' +
  '<span class="rk-ico">' + ico('trophy', 22) + '</span>' +
  '<span class="rk-title">ランキング</span><span class="rk-top10">TOP 10</span>' +
  '<button type="button" class="rk-ghost-btn" data-act="ghost-open" aria-label="ゴースト対戦の相手を選ぶ">' + ico('ghost', 14) + '<span>ゴースト対戦</span></button></div>' +
  '<div class="rk-tabs" role="tablist">' +
   '<button class="rk-tab' + (mode === 'weekly' ? ' active' : '') + '" role="tab" aria-selected="' + (mode === 'weekly' ? 'true' : 'false') + '" data-act="ranking-tab" data-arg="weekly">' + ico('medal', 14) + '<span>7日間</span></button>' +
   '<button class="rk-tab' + (mode === 'daily' ? ' active' : '') + '" role="tab" aria-selected="' + (mode === 'daily' ? 'true' : 'false') + '" data-act="ranking-tab" data-arg="daily">' + ico('flame', 14) + '<span>今日だけ</span></button>' +
   '<button class="rk-tab cup' + (mode === 'cup' ? ' active' : '') + '" role="tab" aria-selected="' + (mode === 'cup' ? 'true' : 'false') + '" data-act="ranking-tab" data-arg="cup">' + ico('trophy', 14) + '<span>日替わりカップ</span></button>' +
  '</div>' +
  (mode === 'cup' ? cupRankingBarHTML() : '') +
  '<div class="rk-list">' + rankingRowsHTML() + '</div>' +
  (mode === 'cup' ? cupRewardPanelHTML() : rankRewardPanelHTML()) + '</div>';
}
function paintRanking() {
 var el = document.getElementById('homeRanking');
 if (el) el.innerHTML = homeRankingInnerHTML();
}
function refreshRankings(force) {
 if (rankingState.loading) return;
 if (!force && Date.now() - rankingState.fetchedAt < 20000) return;
 rankingState.loading = true;
 recomputeRankReward();
 paintRanking();
 api('/api/rankings?playerId=' + encodeURIComponent(playerId || '')).then(function (res) {
  rankingState.weekly = arr(res.weekly || res.total);
  rankingState.daily = arr(res.daily);
  rankingState.date = res.date || '';
  rankingState.fetchedAt = Date.now();
  rankingState.loading = false;
  rankingState.error = '';
  recomputeRankReward();
  paintRanking();
 }).catch(function () {
  rankingState.loading = false;
  rankingState.fetchedAt = Date.now();
  rankingState.error = 'offline';
  recomputeRankReward();
  paintRanking();
 });
}
function setRankingMode(mode) {
 var prev = rankingState.mode;
 rankingState.mode = (mode === 'daily') ? 'daily' : (mode === 'cup' ? 'cup' : 'weekly');
 audioCall('uiTap');
 paintRanking();
 /* v27: タブを切り替えたとき、直近の取得が古ければ取り直す（今日枠が空のままにならないように） */
 if (prev !== rankingState.mode && !rankingState.loading && Date.now() - rankingState.fetchedAt > 5000) refreshRankings(true);
 if (rankingState.mode === 'cup') refreshCupStatus(true);
}

/* ================= v44: 日替わりカップ + ゴースト対戦 ================= */
/* ---- 日替わりカップ: 毎日JST基準で1モードを自動ローテーション（サーバーの CUP_MODES と同じ並び） ---- */
var CUP_MODES = ['solo', 'chaos', 'oneblock', 'time', 'giant', 'reversal'];
var CUP_MODE_DESC = {
 solo: 'いつものソロで高得点を狙う',
 chaos: '30秒ごとに異変が起きる',
 oneblock: '1ブロックだけでスコア勝負',
 time: '30秒タイムアタック',
 giant: '16×16の特大盤面',
 reversal: '満タンを置いて消す'
};
function cupDayNum(dateStrArg) {
 var p = String(dateStrArg || todayStr()).split('-');
 var t = Date.UTC(Number(p[0]) || 1970, (Number(p[1]) || 1) - 1, Number(p[2]) || 1);
 return Math.floor(t / 86400000);
}
function cupToday() {
 var date = todayStr();
 var mode = CUP_MODES[((cupDayNum(date) % CUP_MODES.length) + CUP_MODES.length) % CUP_MODES.length];
 return { date: date, mode: mode, label: (typeof ONLINE_MODE_LABEL !== 'undefined' && ONLINE_MODE_LABEL[mode]) || mode,
  icon: (typeof ONLINE_MODE_ICON !== 'undefined' && ONLINE_MODE_ICON[mode]) || 'trophy', desc: CUP_MODE_DESC[mode] || '' };
}
var cupState = { loaded: false, loading: false, error: '', fetchedAt: 0, date: '', mode: '', ranking: [], me: null, rewards: null, claiming: false };
function cupRewardLabel(r) {
 if (!r) return '';
 var out = [];
 if (r.coin) out.push('コイン' + fmt(r.coin));
 if (r.gem) out.push('エメラルド' + fmt(r.gem));
 if (r.exp) out.push('ブロパスXP' + fmt(r.exp));
 return out.join('＋');
}
function cupClaimableList() {
 var out = [];
 var rw = cupState.rewards || {};
 ['entry', 'rank'].forEach(function (k) {
  var it = rw[k];
  if (it && it.eligible && !it.claimed) out.push({ kind: k, rank: it.rank || 0, reward: it.reward || null, label: cupRewardLabel(it.reward) });
 });
 return out;
}
function cupApplyStatus(res) {
 if (!res || typeof res !== 'object') return;
 if (res.date) cupState.date = res.date;
 if (res.mode) cupState.mode = res.mode;
 if (Array.isArray(res.ranking)) { cupState.ranking = res.ranking; rankingState.cup = res.ranking; }
 if (res.me) cupState.me = res.me;
 if (res.rewards) cupState.rewards = res.rewards;
 cupState.loaded = true;
 cupState.error = '';
}
function cupTodayStatusIsCurrent() {
 var c = cupToday();
 return cupState.loaded && cupState.date === c.date && cupState.mode === c.mode;
}
function cupCardInnerHTML() {
 var c = cupToday();
 var loaded = cupTodayStatusIsCurrent();
 var me = loaded ? cupState.me : null;
 var claimable = loaded ? cupClaimableList() : [];
 var rankTxt = '';
 if (loaded) {
  if (me && me.participated) rankTxt = (me.rank > 0 ? '<b>' + me.rank + '位</b>・' : '') + 'あなた ' + fmt(me.score) + 'pt';
  else rankTxt = 'まだ参加してないよ';
 } else {
  rankTxt = cupState.error ? '順位はオフライン' : '順位を確認中…';
 }
 var btnClaim = claimable.length
  ? '<button type="button" class="cup-claim-btn" data-act="cup-claim"' + (cupState.claiming ? ' disabled' : '') + '>' + ico('gift', 17) + '<span>' + (cupState.claiming ? '受け取り中…' : '報酬を受け取る') + '</span></button>'
  : '';
 return '<div class="cup-card" data-cup-mode="' + esc(c.mode) + '">' +
  '<span class="cup-ico">' + ico('trophy', 26) + '</span>' +
  '<div class="cup-main"><div class="cup-title"><span class="cup-kicker">今日のカップ</span><b>' + esc(c.label) + '</b></div>' +
   '<div class="cup-sub">' + esc(c.desc) + '<span class="cup-sep">・</span><span class="cup-me">' + rankTxt + '</span></div></div>' +
  '<div class="cup-acts">' + btnClaim +
   '<button type="button" class="cup-go-btn" data-act="cup-start" data-arg="' + esc(c.mode) + '">' + ico('play', 17) + '<span>挑戦する</span></button></div>' +
 '</div>';
}
function cupRankingBarHTML() {
 var c = cupToday();
 var loaded = cupTodayStatusIsCurrent();
 var me = loaded ? cupState.me : null;
 var meTxt = !loaded ? '読み込み中…' : (me && me.participated ? ((me.rank > 0 ? me.rank + '位・' : '') + fmt(me.score) + 'pt') : '未参加');
 var claimable = loaded ? cupClaimableList() : [];
 return '<div class="cup-rk-bar"><span class="crb-ico">' + ico('trophy', 20) + '</span>' +
  '<span class="crb-main"><b>今日のカップ：' + esc(c.label) + '</b><small>' + esc(c.desc) + '　あなた：' + esc(meTxt) + '</small></span>' +
  '<button type="button" class="crb-go" data-act="cup-start" data-arg="' + esc(c.mode) + '">' + ico('play', 14) + '挑戦</button>' +
  (claimable.length ? '<button type="button" class="crb-claim" data-act="cup-claim"' + (cupState.claiming ? ' disabled' : '') + '>' + ico('gift', 14) + '報酬</button>' : '') +
  '</div>';
}
function cupRewardPanelHTML() {
 var rw = cupState.rewards || {};
 var entry = rw.entry || null, rank = rw.rank || null;
 var claimable = cupState.loaded ? cupClaimableList() : [];
 var rules = '<span class="rk-rw-rule"><b>参加</b>' + coinIco(14) + '<span>300</span>' + gemIco(14) + '<span>2</span><span class="cup-xp">XP60</span></span>' +
  '<span class="rk-rw-rule"><b>前日1位</b>' + gemIco(14) + '<span>15</span></span>' +
  '<span class="rk-rw-rule"><b>2位</b>' + gemIco(14) + '<span>8</span></span>' +
  '<span class="rk-rw-rule"><b>3位</b>' + gemIco(14) + '<span>3</span></span>';
 var stEntry, stRank;
 if (!cupState.loaded) {
  stEntry = '参加ボーナス：確認中…'; stRank = '前日順位：確認中…';
 } else {
  stEntry = !entry ? '参加ボーナス：--' : (entry.claimed ? '参加ボーナス：受取済み' : (entry.eligible ? '参加ボーナス：受取れるよ' : '参加ボーナス：カップに挑戦すると受取可'));
  stRank = !rank ? '前日順位：--' : (rank.claimed ? '前日順位：受取済み' + (rank.rank ? '（' + rank.rank + '位）' : '') : (rank.eligible ? '前日' + rank.rank + '位 → ' + cupRewardLabel(rank.reward) : (rank.rank > 0 ? '前日' + rank.rank + '位（3位以内で報酬）' : '前日順位：圏外')));
 }
 var btnLabel = claimable.length ? '報酬を受け取る' : '報酬を受け取る';
 return '<div class="rk-reward rk-rw-rich cup-rw">' +
  '<div class="rk-rw-head"><span class="rk-rw-crest">' + ico('trophy', 16) + '</span><span>カップ報酬</span><small>参加ボーナスは毎日1回・前日1〜3位は翌日に受取</small></div>' +
  '<div class="rk-rw-rules cup-rules">' + rules + '</div>' +
  '<div class="rk-rw-status cup-status"><span class="rk-rw-cat weekly' + (entry && entry.eligible && !entry.claimed ? ' ok' : '') + '">' + ico('trophy', 12) + esc(stEntry) + '</span>' +
   '<span class="rk-rw-cat daily' + (rank && rank.eligible && !rank.claimed ? ' ok' : '') + '">' + ico('medal', 12) + esc(stRank) + '</span></div>' +
  '<button class="btn small rk-rw-btn' + (claimable.length ? ' green' : '') + '" data-act="cup-claim"' + (claimable.length && !cupState.claiming ? '' : ' disabled') + '>' +
   ico('gift', 15) + esc(cupState.claiming ? '受け取り中…' : btnLabel) + '</button>' +
  '</div>';
}
function paintCupUI() {
 try {
  var a = document.getElementById('homeCupCard'); if (a) a.innerHTML = cupCardInnerHTML();
  var b = document.getElementById('mCupCard'); if (b) b.innerHTML = cupCardInnerHTML();
  if (rankingState.mode === 'cup') paintRanking();
 } catch (e) { /* noop */ }
}
function refreshCupStatus(force) {
 if (!playerId || cupState.loading) return;
 if (!force && cupState.fetchedAt && Date.now() - cupState.fetchedAt < 15000) return;
 cupState.loading = true;
 api('/api/cup/status?playerId=' + encodeURIComponent(playerId)).then(function (res) {
  cupState.loading = false; cupState.fetchedAt = Date.now();
  if (res && res.mode) {
   if (res.mode !== cupToday().mode) { cupState.loaded = false; cupState.error = ''; }
   else cupApplyStatus(res);
  }
  paintCupUI();
 }).catch(function () {
  cupState.loading = false; cupState.fetchedAt = Date.now(); cupState.error = 'offline';
  paintCupUI();
 });
}
function claimCupReward() {
 if (cupState.claiming) return;
 var claimable = cupClaimableList();
 if (!claimable.length) { toast('いま受け取れるカップ報酬はないよ'); audioCall('error'); return; }
 cupState.claiming = true;
 paintCupUI();
 api('/api/cup/claim', { playerId: playerId }).then(function (res) {
  cupState.claiming = false;
  var granted = arr(res.granted);
  var coin = 0, gem = 0, xp = 0, lines = [];
  var xpMult = 1;
  try { if (typeof window.getBuropasuXpMult === 'function') xpMult = Number(window.getBuropasuXpMult()) || 1; } catch (eXm) { xpMult = 1; }
  granted.forEach(function (g) {
   var r = g.reward || {};
   coin += Number(r.coin) || 0; gem += Number(r.gem) || 0; xp += Number(r.exp) || 0;
   lines.push('<div class="rr-item"><span class="rr-ico">' + ico(g.kind === 'rank' ? 'medal' : 'trophy', 30) + '</span><b>' +
    esc(g.kind === 'rank' ? ('前日カップ ' + g.rank + '位報酬　' + cupRewardLabel(r)) : ('参加ボーナス　' + cupRewardLabel(r))) + '</b></div>');
  });
  if (coin) { P.coins += coin; track('coinsEarned', coin); }
  if (gem) { P.gems += gem; track('gemsEarned', gem); }
  if (xp && window.BB_BUROPASU && typeof window.BB_BUROPASU.grantXp === 'function') {
   try { window.BB_BUROPASU.grantXp(xp, '日替わりカップ報酬'); } catch (eXp) { /* noop */ }
  }
  if (granted.length) save();
  cupApplyStatus(res);
  cupState.fetchedAt = Date.now();
  paintCupUI();
  if (granted.length) {
   confetti(110); flashScreen(); audioCall('claimAll'); vibrate([30, 20, 60]);
   openModal('<h2>' + ico('trophy', 26) + '日替わりカップの報酬を受け取ったよ！</h2>' +
    '<div class="rr-list">' + lines.join('') + '</div>' +
    (xp ? '<p class="center muted" style="font-weight:800">ブロパス経験値 +' + (xp * xpMult) + (xpMult > 1 ? '（XP' + xpMult + '倍）' : '') + '</p>' : '') +
    '<p class="center muted" style="font-weight:800">参加ボーナスは毎日1回、前日1〜3位の報酬は翌日に受け取れるよ。</p>' +
    '<div class="actions"><button class="btn big green" data-act="modal-close">やった！</button></div>', { sticky: true });
  } else {
   toast('いま受け取れる報酬はなかったよ（もう受け取り済みかも）');
   refreshCupStatus(true);
  }
 }).catch(function (err) {
  cupState.claiming = false; paintCupUI();
  toast('カップ報酬を受け取れなかったよ（' + ((err && err.message) || '通信エラー') + '）'); audioCall('error');
 });
}
function startCupRun(modeArg) {
 var c = cupToday();
 var mode = CUP_MODES.indexOf(String(modeArg || '')) >= 0 ? String(modeArg) : c.mode;
 if (mode !== c.mode) mode = c.mode;
 if (FEATURE_LEVELS[mode] && !featureUnlocked(mode)) { showFeatureLock(mode); return; }
 closeModal(true);
 if (G) G.paused = false;
 audioCall('uiConfirm');
 var cup = { date: c.date, mode: c.mode, label: c.label, icon: c.icon, desc: c.desc };
 if (c.mode === 'oneblock') {
  var shapes = arr(D.SHAPES).filter(function (s) { return s && s.cells && s.cells.length; });
  startGame('oneblock', { cup: cup, oneShape: pick(shapes) });
 } else {
  startGame(c.mode, { cup: cup });
 }
}
function cupResultLineHTML(score) {
 var c = (G && G.cup && G.cup.label) ? G.cup : cupToday();
 var res = G && G._cupResult;
 var txt = '';
 if (!res) txt = '順位を確認中…';
 else if (res.error) txt = '順位を取得できなかったよ';
 else txt = (res.rank > 0 ? '<b>' + res.rank + '位</b>／' : '') + 'あなた ' + fmt(res.score) + 'pt（カップベスト ' + fmt(res.best) + '）';
 return '<div class="rv-row cup-result-line" id="cupRankLine"><span class="crl-ico">' + ico('trophy', 18) + '</span><span class="crl-txt">今日のカップ「' + esc(c.label) + '」 ' + txt + '</span></div>';
}
function cupPaintResultLine() {
 if (!G || !G.cup || !G.over) return;
 var el = document.getElementById('cupRankLine');
 if (!el) return;
 var wrap = document.createElement('div');
 wrap.innerHTML = cupResultLineHTML(G.me ? G.me.score : 0);
 var nu = wrap.firstChild;
 if (nu && el.parentNode) el.parentNode.replaceChild(nu, el);
}
function cupRunEnded(score) {
 if (!G || !G.cup) return;
 var sc = Math.max(0, Math.floor(Number(score) || 0));
 G._cupResult = null;
 api('/api/cup/score', { playerId: playerId, name: P.name, score: sc }).then(function (res) {
  if (G) G._cupResult = { ok: true, rank: Number(res && res.rank) || 0, score: sc, best: Number(res && res.best) || sc, saved: !!(res && res.saved) };
  cupState.fetchedAt = 0;
  refreshCupStatus(true);
  cupPaintResultLine();
  if (G && G.cup && res && res.saved && res.rank > 0 && res.rank <= 10) toast('今日のカップ ' + res.rank + '位！', 2600);
 }).catch(function () {
  if (G) G._cupResult = { error: true, score: sc };
  cupPaintResultLine();
 });
}
function v44RunEnded(mode, score) {
 try { ghostRecEnd(mode, score); } catch (e1) { /* noop */ }
 try { if (G && G.cup) cupRunEnded(score); } catch (e2) { /* noop */ }
}

/* ---- ゴースト対戦（非同期1対1）: 相手はランキングの実プレイヤー。通知は一切送らない ---- */
var GHOST_ICONS = ['ghost', 'cube_gem', 'cube_crystal', 'cube_gold', 'cube_plasma', 'cube_neon', 'star_nova', 'crown_royal', 'sword_energy', 'block_bomb', 'gem_sapphire', 'planet_ring'];
function ghostIconFor(name) { return GHOST_ICONS[Math.abs(rkHue(name || 'ghost')) % GHOST_ICONS.length]; }
function pickSkinForName(name) {
 var list = arr(D.SKINS);
 if (!list.length) return null;
 return list[Math.abs(rkHue(String(name || 'x') + '|skin')) % list.length];
}
function ghostOpponentCard(gh) {
 gh = gh || {};
 var lv = clamp(Number(gh.level) || 1, 1, 999);
 var rating = Number(gh.rating) || 1000;
 var sk = (gh.skinId && itemById('skin', gh.skinId)) || pickSkinForName(gh.name || 'ゴースト') || {};
 return vsCardInfoOfSkin({
  name: gh.name || 'ゴースト', tag: 'ゴースト',
  rating: rating, streak: Number(gh.streak) || 0,
  skinId: sk.id || '', power: Math.max(1, Math.min(11, Math.round(lv / 8) + 1)),
  masteryXp: Number(gh.masteryXp) || 0, details: [], persona: '', personaDesc: ''
 });
}
/* 相手のゴーストプランを組み立てる。
   実リプレイ（サーバーに保存された直近プレイのタイムライン）があればそれを使い、
   無ければ実スコア＋レベル/レートからリアルなペースカーブを自動生成する。 */
function buildGhostPlan(ghost) {
 var plan = { isReplay: false, points: [], events: [], frames: [], finalScore: 0, durationMs: 60000, modeName: '' };
 var rep = ghost && ghost.replay;
 if (rep && Array.isArray(rep.timeline) && rep.timeline.length >= 2) {
  var pts = [];
  rep.timeline.forEach(function (p) {
   if (!Array.isArray(p)) return;
   var t = Math.max(0, Number(p[0]) || 0), s = Math.max(0, Number(p[1]) || 0);
   if (!isFinite(t) || !isFinite(s)) return;
   pts.push({ t: t, s: s });
  });
  pts.sort(function (a, b) { return a.t - b.t; });
  if (pts.length >= 2) {
   plan.isReplay = true;
   plan.points = pts;
   plan.finalScore = Math.max(Number(rep.score) || 0, pts[pts.length - 1].s);
   plan.durationMs = clamp(Math.max(Number(rep.durationMs) || 0, pts[pts.length - 1].t + 300), 5000, 240000);
   plan.events = (Array.isArray(rep.events) ? rep.events : []).map(function (e) {
    if (!Array.isArray(e)) return null;
    return { t: Math.max(0, Number(e[0]) || 0), lines: Math.max(0, Number(e[1]) || 0), combo: Math.max(0, Number(e[2]) || 0) };
   }).filter(function (e) { return e && e.t <= plan.durationMs; }).sort(function (a, b) { return a.t - b.t; });
   /* v45: 相手ミニ盤面の再生は廃止（frames は使わない） */
   plan.frames = [];
   plan.modeName = rep.mode || '';
   return plan;
  }
 }
 /* フォールバック: 実スコアをゴールに、レベルに応じた長さのペースカーブを決定的に作る */
 var S = Math.max(0, Math.floor(Number(ghost && ghost.score) || 0));
 var lv = clamp(Number(ghost && ghost.level) || 1, 1, 99);
 var seed = hashStr('ghost|' + (ghost && (ghost.gid || ghost.name) || 'x'));
 var rng = mulberry(seed);
 var dur = clamp(Math.round(42000 + lv * 900 + rng() * 24000), 42000, 150000);
 var n = clamp(Math.round(dur / (rng() * 1800 + 3200)), 8, 26);
 plan.durationMs = dur;
 plan.finalScore = S;
 plan.points.push({ t: 0, s: 0 });
 for (var i = 1; i <= n; i++) {
  var k = i / n;
  var t = Math.round(dur * Math.pow(k, 0.92));
  var s = i === n ? S : Math.round(S * Math.pow(k, 1.28));
  if (t <= plan.points[plan.points.length - 1].t) t = plan.points[plan.points.length - 1].t + 1;
  plan.points.push({ t: Math.min(t, dur), s: Math.max(s, plan.points[plan.points.length - 1].s) });
  if (i >= 2 && i < n && i % 2 === 0) {
   var lines = 1 + Math.floor(rng() * (lv >= 25 ? 3 : 2));
   var combo = 1 + Math.floor(rng() * 3);
   plan.events.push({ t: plan.points[plan.points.length - 1].t, lines: lines, combo: combo });
  }
 }
 plan.points[plan.points.length - 1] = { t: dur, s: S };
 return plan;
}
function ghostScoreAt(plan, ms) {
 if (!plan || !plan.points || !plan.points.length) return 0;
 var pts = plan.points;
 if (ms >= plan.durationMs) return plan.finalScore || pts[pts.length - 1].s;
 var lo = 0;
 while (lo < pts.length - 1 && pts[lo + 1].t <= ms) lo++;
 var a = pts[lo], b = pts[lo + 1] || a;
 if (!b || b.t <= a.t) return a.s;
 var k = clamp((ms - a.t) / (b.t - a.t), 0, 1);
 return Math.round(a.s + (b.s - a.s) * k);
}
function ghostTick() {
 if (!G || G.mode !== 'ghost' || G.over || !G.ghostPlan) return;
 if (G._intro || G.paused || $('#modalRoot').innerHTML) return;
 if (G.ghostStartAt == null) G.ghostStartAt = Date.now();
 var plan = G.ghostPlan;
 var el = Date.now() - G.ghostStartAt;
 var capped = Math.min(el, plan.durationMs);
 var sc = ghostScoreAt(plan, capped);
 if (sc !== G.opp.score) {
  G.opp.score = sc;
  var scEl = document.getElementById('ghostOppScore');
  if (scEl) scEl.textContent = fmt(sc) + ' pt';
 }
 /* ゴーストのライン消去 → おじゃま風エフェクト（プレイヤー盤面へおじゃま） */
 while (G.ghostEvIdx < plan.events.length && plan.events[G.ghostEvIdx].t <= capped) {
  var ev = plan.events[G.ghostEvIdx++];
  if (ev.lines > 0) {
   var atk = attackFor(ev.lines, ev.combo || 0, false, null);
   var junk = Math.max(0, atk.junk - (G.mods.junkCut || 0));
   addBattleLog(G.opp.name + ' ' + ev.lines + 'ライン消去！' + (junk ? 'おじゃま+' + junk : ''));
   if (junk > 0) {
    var placedJ = materializeJunk(G.me, junk);
    if (placedJ > 0) {
     toast(G.opp.name + 'からおじゃまブロック×' + placedJ + '！', 1700);
     damageFx(junk, true);
     audioCall('gimmickBreak', 'junk');
     vibrate([35, 30, 60]);
     updateBoardUI(); updateTrayUI();
    }
   } else {
    audioCall('clear', ev.lines, ev.combo || 0);
   }
  }
 }
 /* ゴーストのプレイが終了 → スコア勝負で勝敗決定 */
 if (el >= plan.durationMs && !G.ghostDone) {
  G.ghostDone = true;
  G.opp.score = plan.finalScore;
  var scEl2 = document.getElementById('ghostOppScore');
  if (scEl2) scEl2.textContent = fmt(plan.finalScore) + ' pt';
  var wonG = G.me.score > plan.finalScore;
  finishVersus(wonG, 'ゴーストのプレイが終了！スコア勝負 ' + fmt(G.me.score) + ' 対 ' + fmt(plan.finalScore) + (wonG ? ' であなたの勝ち！' : ' で敗北…'));
 }
}
function startGhostLoop() {
 var timer = setInterval(function () {
  if (!G || G.mode !== 'ghost' || G.over) { clearInterval(timer); return; }
  ghostTick();
 }, 200);
 onCleanup(function () { clearInterval(timer); });
}
/* ---- ゴースト相手の選択モーダル ---- */
var ghostPicker = { loading: false, loaded: false, list: [], error: '' };
function ghostPickerRowHTML(g) {
 var replayBadge = g.hasReplay ? '<span class="gr-tag replay">' + ico('play', 11) + '実リプレイ</span>' : '<span class="gr-tag est">' + ico('ghost', 11) + '推定ペース</span>';
 return '<div class="ghost-row">' +
  '<span class="gr-ava">' + ico(g.icon || ghostIconFor(g.name), 22) + '</span>' +
  '<span class="gr-main"><b class="gr-name">' + esc(g.name || 'プレイヤー') + '</b><small class="gr-meta">Lv.' + (Number(g.level) || 1) + '・レート ' + fmt(Number(g.rating) || 1000) + '</small></span>' +
  '<span class="gr-score">' + fmt(Number(g.score) || 0) + '<small>pt</small></span>' + replayBadge +
  '<button type="button" class="btn small green gr-go" data-act="ghost-challenge" data-arg="' + esc(g.gid) + '">' + ico('swords', 13) + '挑戦</button>' +
 '</div>';
}
function cpuGhostCandidates() {
 var list = cpuChars();
 if (!list.length) return [];
 var idxs = [Math.floor(list.length * 0.15), Math.floor(list.length * 0.45), Math.floor(list.length * 0.8)];
 var out = [], seen = {};
 idxs.forEach(function (i) {
  var c = list[clamp(i, 0, list.length - 1)];
  if (!c || seen[c.id]) return;
  seen[c.id] = 1;
  out.push({ gid: 'cpu:' + c.id, cpuId: c.id, name: c.name, icon: c.icon || 'robot',
   level: clamp(Math.round(c.no / 3) + 1, 1, 99), rating: cpuRatingOf(c),
   score: Math.max(1500, 4000 + (Number(c.no) || 1) * 320), hasReplay: false, isCpuGhost: true });
 });
 return out;
}
function ghostPickerBodyHTML() {
 var html = '';
 if (ghostPicker.loading && !ghostPicker.loaded) html += '<div class="ghost-loading">ランキングの相手を探しているよ…</div>';
 if (ghostPicker.error) html += '<div class="ghost-note err">' + ico('globe', 14) + 'ランキングの相手を読み込めなかったよ。下のCPUゴーストには挑戦できるよ。</div>';
 else if (ghostPicker.loaded && !ghostPicker.list.length) html += '<div class="ghost-note">' + ico('ghost', 14) + 'まだランキングに相手がいないみたい。下のCPUゴーストに挑戦してみよう！</div>';
 if (ghostPicker.list.length) {
  html += '<div class="ghost-sec-title">' + ico('trophy', 14) + 'ランキングのプレイヤーに挑戦</div>';
  html += '<div class="ghost-list">' + ghostPicker.list.map(ghostPickerRowHTML).join('') + '</div>';
 }
 html += '<div class="ghost-sec-title">' + ico('robot', 14) + 'CPUゴースト</div><div class="ghost-list">' +
  cpuGhostCandidates().map(function (g) {
   return '<div class="ghost-row cpu"><span class="gr-ava">' + ico(g.icon, 22) + '</span>' +
    '<span class="gr-main"><b class="gr-name">' + esc(g.name) + '</b><small class="gr-meta">Lv.' + g.level + '・推定ペース</small></span>' +
    '<span class="gr-score">' + fmt(g.score) + '<small>pt</small></span><span class="gr-tag est">CPU</span>' +
    '<button type="button" class="btn small green gr-go" data-act="ghost-cpu" data-arg="' + esc(String(g.cpuId)) + '">' + ico('swords', 13) + '挑戦</button></div>';
  }).join('') + '</div>';
 return html;
}
function ghostPaintPicker() {
 var el = document.getElementById('ghostPickBody');
 if (el) el.innerHTML = ghostPickerBodyHTML();
}
function openGhostPicker() {
 ghostPicker.loading = true; ghostPicker.error = '';
 openModal('<div class="ghost-pick-head"><span class="gph-ico">' + ico('ghost', 28) + '</span><div class="gph-main"><h2 class="gph-title">ゴースト対戦</h2>' +
  '<span class="gph-sub">いつでも1人で挑める非同期1対1。相手のホームや通知には何も送りません。</span></div></div>' +
  '<div id="ghostPickBody" class="ghost-pick-body">' + ghostPickerBodyHTML() + '</div>' +
  '<div class="actions"><button class="btn ghost" data-act="modal-close">閉じる</button></div>', { wide: true });
 api('/api/ghost/list?playerId=' + encodeURIComponent(playerId || '') + '&limit=16').then(function (res) {
  ghostPicker.loading = false; ghostPicker.loaded = true; ghostPicker.error = '';
  ghostPicker.list = arr(res && res.players).filter(function (p) { return p && p.gid; });
  ghostPaintPicker();
 }).catch(function () {
  ghostPicker.loading = false; ghostPicker.error = 'offline';
  ghostPaintPicker();
 });
}
function challengeGhostByGid(gid) {
 if (!gid) return;
 audioCall('uiConfirm');
 api('/api/ghost/opponent?gid=' + encodeURIComponent(gid)).then(function (res) {
  if (!res || !res.ok) { toast('ゴーストが見つからなかったよ'); audioCall('error'); return; }
  var gh = {
   gid: res.gid, name: res.name || 'ゴースト', icon: ghostIconFor(res.name),
   level: Number(res.level) || 1, rating: Number(res.rating) || 1000,
   score: Number(res.score) || 0, hasReplay: !!res.hasReplay && !!res.replay, replay: res.replay || null, mode: res.mode || ''
  };
  closeModal(true);
  if (G) G.paused = false;
  startGame('ghost', { ghost: gh });
 }).catch(function () {
  toast('ゴーストの記録を取得できなかったよ。電波の良いところでもう一度ね'); audioCall('error');
 });
}
function challengeGhostCpu(cpuId) {
 var c = null;
 cpuChars().forEach(function (x) { if (String(x.id) === String(cpuId)) c = x; });
 if (!c) return;
 var gh = { gid: 'cpu:' + c.id, name: c.name, icon: c.icon || 'robot', level: clamp(Math.round(c.no / 3) + 1, 1, 99),
  rating: cpuRatingOf(c), score: Math.max(1500, 4000 + (Number(c.no) || 1) * 320), hasReplay: false, replay: null, mode: '' };
 closeModal(true);
 if (G) G.paused = false;
 startGame('ghost', { ghost: gh });
}

/* ---- ゴースト対戦用リプレイ記録: 自分のソロ系プレイの軽量タイムラインをサーバーへ保存 ---- */
var GHOST_REC_MODES = { solo: 1, chaos: 1, oneblock: 1, time: 1 };
var ghostRec = null;
function v44GhostRecStart(mode) {
 ghostRec = null;
 if (!G || !GHOST_REC_MODES[mode]) return;
 var board = (G.me && G.me.board) ? G.me.board.slice() : [];
 /* v45: 相手ミニ盤面を削除したため盤面スナップショット(frames)は記録・送信しない */
 ghostRec = { mode: mode, startedAt: Date.now(), lastT: 0, timeline: [[0, 0]], events: [], frames: [] };
}
document.addEventListener('bb:placed', function (ev) {
 if (!ghostRec || !G || G.over) return;
 var d = ev && ev.detail;
 if (!d || d.mode !== ghostRec.mode || d.mode !== G.mode) return;
 var t = Math.max(0, Date.now() - ghostRec.startedAt);
 var score = Math.max(0, Math.floor(Number(d.score) || 0));
 var lines = Math.max(0, Number(d.lines) || 0);
 var combo = Math.max(0, Number(d.combo) || 0);
 ghostRec.lastT = t;
 ghostRec.events.push([t, lines, combo]);
 ghostRec.timeline.push([t, score]);
 if (ghostRec.timeline.length > 48) {
  var nt = [ghostRec.timeline[0]];
  for (var i = 1; i < ghostRec.timeline.length - 1; i += 2) nt.push(ghostRec.timeline[i]);
  nt.push(ghostRec.timeline[ghostRec.timeline.length - 1]);
  ghostRec.timeline = nt;
 }
 if (ghostRec.events.length > 120) {
  var ne = [];
  for (var j = 0; j < ghostRec.events.length; j += 2) ne.push(ghostRec.events[j]);
  ghostRec.events = ne;
 }
});
function ghostRecEnd(mode, score) {
 if (!ghostRec) return;
 var rec = ghostRec;
 ghostRec = null;
 if (rec.mode !== mode) return;
 if (!GHOST_REC_MODES[mode]) return;
 var sc = Math.max(0, Math.floor(Number(score) || 0));
 if (sc <= 0 || rec.events.length < 1) return;
 var durationMs = Math.max(1000, rec.lastT + 500);
 var payload = {
  playerId: playerId, name: P.name, mode: rec.mode, score: sc,
  bestCombo: Number(G && G.bestComboRun) || 0, durationMs: durationMs,
  timeline: rec.timeline, events: rec.events
 };
 api('/api/ghost/replay', payload).catch(function () { /* リプレイ保存の失敗で本体を止めない */ });
}

/* ---------------- 引換コード（細かく設定可能） ---------------- */
var lastRedeemCode = '';
function redeemCodeChipHTML(code) {
 return '<div class="redeem-code-chip"><span class="rc-label">' + ico('key', 14) + 'コード</span><b>' + esc(code) + '</b></div>';
}
function openRedeemModal() {
 openModal('<div class="redeem-head">' +
  '<div class="redeem-head-ico">' + ico('gift', 34) + '</div>' +
  '<h2>' + ico('gift', 24) + '引換コード</h2>' +
  '<p class="center muted redeem-lead">コードを入力して、コイン・エメラルド・レアアイテムなどの報酬をもらおう！</p></div>' +
  '<div class="redeem-input-card">' +
  '<label class="redeem-label" for="redeemInput">' + ico('key', 16) + '引換コード</label>' +
  '<div class="redeem-row"><input type="text" id="redeemInput" maxlength="64" placeholder="ここにコードを入力" autocomplete="off" autocapitalize="characters">' +
  '<button class="btn orange" id="redeemBtn" data-act="redeem-submit">引き換える</button></div>' +
  '<div id="redeemMsg" class="redeem-msg"></div></div>' +
  '<div class="actions"><button class="btn ghost" data-act="modal-close">閉じる</button></div>');
 setTimeout(function () {
  var inp = document.getElementById('redeemInput');
  if (inp) {
   if (lastRedeemCode) { inp.value = lastRedeemCode; try { inp.select(); } catch (eSel) { /* noop */ } }
   inp.focus();
   inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submitRedeem(); } });
  }
 }, 60);
}
/* 交換中の専用オーバーレイ画面（照合→準備→反映のステップ表示＋アニメーション） */
function redeemCheckingHTML(code) {
 return '<div class="redeem-flow redeem-checking" id="redeemFlow">' +
  '<div class="rf-bg" aria-hidden="true"></div>' +
  '<div class="rf-top">' +
   '<div class="rf-orb"><span class="rf-ring r1"></span><span class="rf-ring r2"></span><span class="rf-ring r3"></span>' +
    '<span class="rf-orb-core">' + ico('gift', 42) + '</span></div>' +
   '<div class="rf-kicker">REDEEM</div>' +
   '<div class="rf-title">引換コードを確認・適用しています…</div>' +
  '</div>' +
  redeemCodeChipHTML(code) +
  '<div class="rf-steps">' +
   '<div class="rf-step on" data-step="0"><span class="rfs-dot">' + ico('key', 17) + '</span><span class="rfs-lbl">コードを照合中</span><span class="rfs-mark">' + ico('check', 14) + '</span></div>' +
   '<div class="rf-step" data-step="1"><span class="rfs-dot">' + ico('gift', 17) + '</span><span class="rfs-lbl">特典を準備中</span><span class="rfs-mark">' + ico('check', 14) + '</span></div>' +
   '<div class="rf-step" data-step="2"><span class="rfs-dot">' + ico('sparkle', 17) + '</span><span class="rfs-lbl">アカウントへ反映中</span><span class="rfs-mark">' + ico('check', 14) + '</span></div>' +
  '</div>' +
  '<div class="rf-bar"><i id="redeemProgress"></i></div>' +
  '<div class="rf-note">' + ico('shield', 15) + '通信中はこのまま少しお待ちください</div>' +
 '</div>';
}
function startRedeemProgress() {
 var step = 0;
 var timer = setInterval(function () {
  var flow = document.getElementById('redeemFlow');
  if (!flow || !flow.classList.contains('redeem-checking')) { clearInterval(timer); return; }
  step++;
  var steps = flow.querySelectorAll('.rf-step');
  if (steps.length) {
   var cur = Math.min(step, steps.length - 1);
   Array.prototype.forEach.call(steps, function (el, i) {
    el.classList.toggle('on', i === cur);
    el.classList.toggle('done', i < cur);
   });
  }
  var bar = document.getElementById('redeemProgress');
  if (bar) bar.style.width = Math.min(88, 32 + step * 24) + '%';
 }, 380);
 return timer;
}
function submitRedeem() {
 var inp = document.getElementById('redeemInput');
 var code = inp ? inp.value.trim() : '';
 if (!code) { toast('コードを入力してね'); audioCall('error'); return; }
 lastRedeemCode = code;
 audioCall('uiConfirm');
 openModal(redeemCheckingHTML(code.toUpperCase()), { sticky: true });
 var progTimer = startRedeemProgress();
 api('/api/redeem', { playerId: playerId, code: code }, 25000).then(function (res) {
  clearInterval(progTimer);
  var bar = document.getElementById('redeemProgress');
  if (bar) bar.style.width = '100%';
  audioCall('buy');
  setTimeout(function () { applyRedeemRewards(res.rewards || [], res.code || code, res.note || ''); }, 260);
 }).catch(function (err) {
  clearInterval(progTimer);
  /* v53: タイムアウト/中断（Fetch is aborted 等の英語）は親切な日本語に変換。すでに反映済みの可能性も案内 */
  var m = (err && err.message) ? String(err.message) : '通信エラー';
  if ((err && err.name === 'AbortError') || /abort|timeout|timed out/i.test(m)) {
   m = '確認に時間がかかってるよ。少し待ってからもう一度試してね！（すでに反映されている場合もあるよ）';
  }
  openRedeemErrorModal(code.toUpperCase(), m);
  audioCall('error');
  vibrate([45, 40, 90]);
 });
}
/* 交換失敗時の案内画面 */
function openRedeemErrorModal(code, message) {
 openModal('<div class="redeem-flow redeem-error" id="redeemFlow">' +
  '<div class="rf-err-ico">' + ico('close', 36) + '</div>' +
  '<div class="rf-kicker">REDEEM ERROR</div>' +
  '<h2 class="rf-err-title">引き換えできなかったよ</h2>' +
  '<div class="rf-err-msg">' + esc(message) + '</div>' +
  redeemCodeChipHTML(code) +
  '<div class="rf-err-hint">' + ico('help', 15) + '<span>コードのつづり・期限・使用回数・入力間違いがないか確認してね</span></div>' +
  '<div class="actions"><button class="btn orange" data-act="redeem-retry">コードを打ち直す</button>' +
  '<button class="btn ghost" data-act="modal-close">閉じる</button></div></div>', { sticky: true });
}
function redeemKindToCat(kind) {
 var k = String(kind || '').toLowerCase();
 if (k === 'skin' || k === 'item') return k;
 return KIND_ALIAS[k] || '';
}
function applyRedeemRewards(rewards, code, note) {
 var got = [];
 rewards.forEach(function (r) {
  var kind = String((r && r.kind) || '').toLowerCase();
  var amount = Math.max(0, Number(r && r.amount != null ? r.amount : 1) || 0);
  if (kind === 'coin') {
   var c = amount || 0;
   if (c > 0) { P.coins += c; track('coinsEarned', c); got.push({ label: 'コイン +' + fmt(c), icon: 'coin', tone: 'coin' }); }
  } else if (kind === 'gem') {
   var g = amount || 0;
   if (g > 0) { P.gems += g; track('gemsEarned', g); got.push({ label: 'エメラルド +' + fmt(g), icon: 'gem', tone: 'gem' }); }
  } else if (kind === 'exp') {
   if (amount > 0) { gainExp(amount, true); got.push({ label: '経験値 +' + fmt(amount), icon: 'chart', tone: 'exp' }); }
  } else if (kind === 'item') {
   var it = null;
   it = consumableById(r.id);
   if (it) {
    var n = amount || 1;
    P.items[it.id] = Number(P.items[it.id] || 0) + n;
    got.push({ label: itemDisplayName(it) + ' ×' + n, icon: itemIconName(it), tone: 'item' });
   }
  } else {
   var cat = redeemKindToCat(kind);
   var found = null;
   if (cat === 'item') { var ci = consumableById(r.id); if (ci) found = { cat: 'item', item: ci }; }
   else if (cat) found = { cat: cat, item: itemById(cat, r.id) };
   if (!found) found = findAnyItem(r.id);
   if (found && found.item) {
    if (found.cat === 'item') {
     var n2 = amount || 1;
     P.items[found.item.id] = Number(P.items[found.item.id] || 0) + n2;
     got.push({ label: itemDisplayName(found.item) + ' ×' + n2, icon: itemIconName(found.item), tone: 'item' });
    } else if (isOwned(found.cat, found.item.id)) {
     var dc = RARITY_COIN[rarityOf(found.item)] || 0;
     if (dc) P.coins += dc;
     got.push({ label: found.item.name + '（所持済み→コイン+' + fmt(dc) + '）', icon: itemIconName(found.item), tone: 'item' });
    } else {
     P.owned[found.cat].push(found.item.id);
     if (found.cat === 'skin') { try { addCharQuest(found.item.id); } catch (eCq3) { /* noop */ } markNewChar(found.item.id); }
     got.push({ label: (CAT_BY_KEY[found.cat] ? CAT_BY_KEY[found.cat].label : '') + '「' + found.item.name + '」', icon: itemIconName(found.item), tone: 'item' });
    }
   }
  }
 });
 save();
 /* v34: 引換コードの報酬は D1（共通データベース）へすぐ反映する（2秒待たずに送る） */
 try { syncProfile(); } catch (eSync) { /* noop */ }
 confetti(140);
 flashScreen();
 audioCall('allClear');
 vibrate([40, 30, 80, 30, 120]);
 openModal('<div class="redeem-reveal redeem-result">' +
  '<div class="rr-rays" aria-hidden="true"></div>' +
  '<div class="rr-flash" aria-hidden="true"></div>' +
  '<div class="rr-stamp">' + ico('check', 18) + '引換完了</div>' +
  '<h2>コード「' + esc(code) + '」引き換え成功！</h2>' +
  redeemCodeChipHTML(code) +
  '<div class="rr-list">' + (got.length ? got.map(function (g) {
   return '<div class="rr-item tone-' + esc(g.tone || 'item') + '"><span class="rr-ico">' + ico(g.icon, 30) + '</span><b>' + esc(g.label) + '</b></div>';
  }).join('') : '<div class="rr-item"><span class="rr-ico">' + ico('gift', 30) + '</span><b>報酬をうけとったよ！</b></div>') + '</div>' +
  (note ? '<div class="rr-sheet-note"><div class="rr-sn-head">' + ico('sparkle', 15) + '<span>メッセージ</span></div><p>' + esc(String(note)) + '</p></div>' : '') +
  '<div class="rr-note">' + ico('sparkle', 15) + '報酬はすぐにセーブされたよ</div>' +
  '<div class="actions"><button class="btn big green" data-act="modal-close">やった！</button></div></div>', { sticky: true });
 setTimeout(function () { confetti(90); }, 350);
}

/* ---------------- v51: 5要素VSカード（名前・レート/ランク・連勝・スキン＋マスタリー・詳細） ---------------- */
function vsSkinBlocksHTML(skinId, size) {
 var item = itemById('skin', skinId) || {};
 var cols = skinPalette9(item);
 var sz = size || 24;
 var out = '';
 for (var i = 0; i < 6; i++) {
  var svg = (E && typeof E.blockHTML === 'function') ? E.blockHTML(i, sz, cols, item.id) : '';
  out += '<i style="--c:' + esc(cols[i % cols.length]) + '">' + svg + '</i>';
 }
 return '<span class="vs5-blocks" style="--bs:' + sz + 'px">' + out + '</span>';
}
function charSkillDetails(skinId, st) {
 var out = [];
 try {
  var kitItem = charKitData(skinId) || {};
  var kit = kitItem.kit || {};
  var power = Math.max(1, Math.min(11, Number(st && st.power) || 1));
  if (power >= CHAR_SLOT_LV.gadget && st && st.gadget >= 0 && st.gadgetOwn && st.gadgetOwn[st.gadget]) {
   var gd = D.CHAR_GADGETS[kit.gadgets[st.gadget]];
   if (gd) out.push('ガジェット：' + gd.name);
  }
  if (power >= CHAR_SLOT_LV.star && st && st.star >= 0 && st.starOwn && st.starOwn[st.star]) {
   var sd = D.CHAR_STARS[kit.stars[st.star]];
   if (sd) out.push('スタパ：' + sd.name);
  }
  if (power >= CHAR_SLOT_LV.hyper && st && st.hyperOwn && st.hyper >= 0 && kit.hyper && D.CHAR_HYPERS[kit.hyper]) {
   out.push('ハイパー：' + D.CHAR_HYPERS[kit.hyper].name);
  }
  (st && st.gears || []).forEach(function (gid) {
   if (!gid) return;
   var g = charGearById(gid);
   if (g && P.charGears && P.charGears[gid]) out.push('ギア：' + g.name);
  });
 } catch (eD) { /* noop */ }
 return out;
}
/* skinId と数値類から5要素VSカード用の情報を組み立てる共通形 */
function vsCardInfoOfSkin(o) {
 o = o || {};
 var sk = itemById('skin', o.skinId) || {};
 var rating = Number(o.rating) || 1000;
 var rankName = rankOf(rating);
 return {
  name: o.name || 'プレイヤー', tag: o.tag || '', isCpu: !!o.isCpu,
  rating: rating, rank: rankName + ' ' + fmt(rating), rankName: rankName,
  streak: Math.max(0, Math.floor(Number(o.streak) || 0)),
  skinId: sk.id || o.skinId || '', skinName: sk.name || 'クラシック',
  skinIcon: sk.icon || 'brick',
  roleName: sk.roleName || 'ファイター', roleIcon: sk.roleIcon || 'sword',
  power: Math.max(1, Math.min(11, Number(o.power) || 1)),
  masteryXp: Math.max(0, Math.floor(Number(o.masteryXp) || 0)),
  details: Array.isArray(o.details) ? o.details : [],
  persona: o.persona || '', personaDesc: o.personaDesc || '',
  level: Number(o.level) || 1
 };
}
function myCardData() {
 var sid = equippedSkinId();
 var st = charStateOf(sid);
 var ws = Number((P.stats && P.stats.winStreak) || P.winStreak || 0);
 var sk = itemById('skin', sid) || {};
 return {
  name: P.name, skinId: sid, skinName: sk.name || '', icon: sk.icon || 'brick',
  level: P.level, rating: P.rating,
  streak: ws, roleName: sk.roleName || '', power: Number(st.power) || 1,
  details: charSkillDetails(sid, st), masteryXp: charMasteryOf(sid).xp
 };
}
function cardInfoFromEquipped(extra) {
 var sid = equippedSkinId();
 var st = charStateOf(sid);
 var ws = Number((P.stats && P.stats.winStreak) || P.winStreak || 0);
 var info = vsCardInfoOfSkin({
  name: P.name, tag: '', rating: P.rating, streak: ws, skinId: sid,
  power: Number(st.power) || 1, masteryXp: charMasteryOf(sid).xp,
  details: charSkillDetails(sid, st), level: P.level
 });
 info.sub = 'Lv.' + P.level;
 if (extra) for (var k in extra) info[k] = extra[k];
 return info;
}
function cardInfoFromServerCard(card, fallbackName) {
 card = card || {};
 var sid = card.skinId || '';
 var sk = sid ? itemById('skin', sid) : null;
 if (!sk) { var p = pickSkinForName(card.name || fallbackName || '対戦相手'); sk = p || null; sid = sk ? sk.id : ''; }
 var info = vsCardInfoOfSkin({
  name: fallbackName || card.name || '対戦相手', tag: 'オンライン',
  rating: Number(card.rating || 1000), streak: Number(card.streak) || 0,
  skinId: sid, power: Number(card.power) || 1, masteryXp: Number(card.masteryXp) || 0,
  details: Array.isArray(card.details) ? card.details : [], level: Number(card.level || 1)
 });
 info.sub = 'Lv.' + Number(card.level || 1);
 return info;
}
function cpuOpponentCard(c) {
 var ps = cpuPersonaOf(c);
 var sk = pickSkinForName(c.name) || {};
 var rating = cpuRatingOf(c);
 var lv = Math.max(1, Math.min(99, Math.round(c.no / 3) + 1));
 var pw = Math.max(1, Math.min(11, Math.round(Number(c.no || 1) / 8) + 1));
 var info = vsCardInfoOfSkin({
  name: c.name, tag: 'CPU', isCpu: true, rating: rating, streak: (Number(c.no || 1) * 7) % 6,
  skinId: sk.id || '', power: pw, masteryXp: 80 + (Number(c.no || 1) % 7) * 90,
  details: [], persona: ps.name, personaDesc: ps.desc, level: lv
 });
 info.rank = c.tier + '・強さ' + c.no;
 info.rankName = c.tier;
 info.sub = 'Lv.' + lv;
 return info;
}
function opponentCardInfo() {
 if (!G) return vsCardInfoOfSkin({ name: '対戦相手', tag: '', rating: 1000, skinId: 'skin_classic' });
 if (G.mode === 'cpu' && G.cpu) return G.oppCard || cpuOpponentCard(G.cpu);
 if (G.mode === 'online') {
  if (G.oppCard) return cardInfoFromServerCard(G.oppCard, G.opp ? G.opp.name : '対戦相手');
  var oCard = { name: G.opp ? G.opp.name : '対戦相手', tag: 'オンライン', rating: Number(G.opp && G.opp.rating) || 1000 };
  var osk = pickSkinForName(oCard.name);
  if (osk) oCard.skinId = osk.id;
  return vsCardInfoOfSkin(oCard);
 }
 if (G.mode === 'local') {
  var p2 = G.local ? G.local.players[G.turn === 0 ? 1 : 0] : { name: '2P' };
  var lsk = pickSkinForName(p2 ? p2.name : '2P');
  return vsCardInfoOfSkin({ name: p2 ? p2.name : '2P', tag: 'ローカル', rating: 1000, skinId: lsk ? lsk.id : '' });
 }
 if (G.mode === 'ghost') return G.oppCard || ghostOpponentCard(G.ghost || { name: 'ゴースト' });
 return vsCardInfoOfSkin({ name: '対戦相手', tag: '', rating: 1000, skinId: 'skin_classic' });
}
function battleCardInfoOfSelf(extra) { return cardInfoFromEquipped(extra); }
function battleCardHTML(info, cls) {
 info = info || {};
 var mi = charMasteryInfo(info.masteryXp || 0);
 var streak = Math.max(0, Number(info.streak) || 0);
 var detailText = (info.details && info.details.length) ? info.details.join(' / ') : (info.persona ? '個性：' + info.persona : '標準装備');
 return '<div class="battle-card vs5-card ' + (cls || '') + '">' +
  '<span class="bc-tag">' + esc(info.tag || (info.isCpu ? 'CPU' : '対戦相手')) + '</span>' +
  '<div class="vs5-name-row"><span class="vs5-name">' + esc(info.name || 'プレイヤー') + '</span>' +
   '<span class="vs5-streak' + (streak > 0 ? ' hot' : '') + '">' + ico('flame', 14) + '<b>' + (streak > 0 ? streak + '連勝' : '連勝なし') + '</b></span></div>' +
  '<div class="vs5-rate-row"><span class="vs5-rank">' + ico('medal', 15) + esc(info.rankName || rankOf(info.rating || 1000)) + '</span>' +
   '<span class="vs5-rate"><b>' + fmt(Number(info.rating) || 1000) + '</b><small>レート</small></span></div>' +
  '<div class="vs5-skin-row">' + vsSkinBlocksHTML(info.skinId || '', 22) +
   '<div class="vs5-skin-meta"><b class="vs5-skin-name">' + esc(info.skinName || 'クラシック') + '</b>' +
    '<span class="vs5-skin-sub">' + ico(info.roleIcon || 'sword', 13) + esc(info.roleName || 'ファイター') + '・パワーLv.' + (info.power || 1) + '</span>' +
    '<span class="vs5-mst mst-' + mi.key + '">' + charMasteryBadgeSVG(CHAR_MASTERY_RANKS[mi.index], 16) + '<b>' + esc(mi.name) + '</b><i class="mst-bar"><em style="width:' + mi.pct + '%"></em></i></span>' +
   '</div>' +
  '</div>' +
  '<div class="vs5-detail-row">' + ico('sparkle', 13) + '<span>' + esc(detailText) + '</span></div>' +
  (info.personaDesc ? '<div class="vs5-persona-desc">' + esc(info.personaDesc) + '</div>' : '') +
 '</div>';
}


/* ---------------- ガジェット（アイコン連動の必殺技） ---------------- */
var GADGETS = {
 gad_cross: { name: 'クロスブレイカー', icon: 'bolt', desc: 'いちばん埋まっている横一列＋縦一列をまとめて消す', effect: 'cross' },
 gad_bomb3: { name: 'メガボム', icon: 'bomb', desc: 'いちばん埋まっている3x3を吹き飛ばす', effect: 'bomb3' },
 gad_redeal: { name: 'おかわりトレイ', icon: 'shuffle', desc: '手持ちの3ピースをすぐ引き直す', effect: 'redeal' },
 gad_shield: { name: 'バリア', icon: 'shield', desc: '次のおじゃまブロックを完全に防ぐ', effect: 'shield' },
 gad_fever: { name: 'スコア2倍ブースト', icon: 'sparkle', desc: '12秒間スコアが2倍になる', effect: 'fever' },
 gad_coin: { name: 'コインジャック', icon: 'coin', desc: 'すぐにコイン+300もらえる', effect: 'coin' },
 gad_junk: { name: 'おじゃまアタック', icon: 'skull', desc: '相手におじゃまブロックを3個送る（対戦以外は横一列消し）', effect: 'junk' },
 gad_clean: { name: 'おそうじマグネット', icon: 'broom', desc: 'おじゃまを全部消して、さらに8マス消す', effect: 'clean' },
 gad_combo: { name: 'コンボキープ', icon: 'flame', desc: 'コンボ+2＆コンボの猶予をMAXにする', effect: 'combo' },
 gad_time: { name: 'タイムブースト', icon: 'hourglass', desc: 'タイムアタックは+15秒。ほかは15秒スコア2倍', effect: 'time' },
 gad_erase: { name: 'ピンポイント消し', icon: 'target', desc: '埋まっているマスを10個ランダムで消す', effect: 'erase10' },
 gad_lines2: { name: 'ノヴァバースト', icon: 'star', desc: 'ランダムな2列をまとめて消す', effect: 'lines2' },
 gad_king: { name: '王の一撃', icon: 'crown', desc: '相手におじゃま5個＋12秒スコア2倍', effect: 'king' }
};

/* v45: ガジェットはキャラクター（スキン）の装備スロットから発動する必殺技。
   アイコン・フレームは見た目のみで効果なし（v44のまま）。ガチモードでは完全OFF。 */
function equippedGadget() {
 if (!P || !P.equipped) return null;
 var skinId = equippedSkinId();
 var gd = charGadgetDef(skinId);
 if (!gd) return null;
 var st = charStateOf(skinId);
 return { key: gd.id, name: gd.name, icon: gd.icon, desc: gd.desc, effect: gd.effect, power: charPowerMul(st) };
}
function gadgetCharges() {
 var skinId = equippedSkinId();
 var st = charStateOf(skinId);
 var gd = charGadgetDef(skinId);
 if (!gd) return 0;
 var mods = skinMods(false);
 var n = 2 + Math.round(Number(mods.gadgetCharges || 0));
 if (hasBuffy(skinId, 'gadget') && (Number(st.power) || 1) >= CHAR_SLOT_LV.gadget) n += 1; /* ガジェット用バフィー（Lv.7以上で有効） */
 return clamp(n, 1, 6);
}
function gadgetButtonHTML() {
 if (!G || G.fair) return '';
 var def = (G.gadget && G.gadget.def) || equippedGadget();
 if (!def) return '';
 var left = G.gadget ? G.gadget.left : 0;
 var hyperCls = '';
 try { hyperCls = (G && G.hyper && G.hyper.turns > 0) ? ' hyper-on' : ''; } catch (eH) { /* noop */ }
 return '<button class="gadget-btn' + (left <= 0 ? ' empty' : '') + hyperCls + '" id="gadgetBtn" data-act="use-gadget" title="' + esc(def.name + '：' + def.desc) + '">' +
  '<span class="gb-ico">' + ico(def.icon || 'bolt', 22) + '</span>' +
  '<span class="gb-txt"><b>' + esc(def.name) + '</b><small>ガジェット</small></span>' +
  '<span class="gb-cnt">×' + left + '</span></button>';
}
/* v45: ハイパーチャージのゲージ表示（プレイ画面HUD） */
function updateHyperHudUI() {
 try {
  var el = document.getElementById('hyperHud');
  if (!el || !G) return;
  if (!G.hyperOn || !G.hyper) { el.style.display = 'none'; return; }
  el.style.display = '';
  var on = G.hyper.turns > 0;
  el.classList.toggle('active', on);
  var fill = el.querySelector('i');
  if (fill) fill.style.width = on ? '100%' : Math.round(Number(G.hyper.gauge) || 0) + '%';
  var num = el.querySelector('b');
  if (num) num.textContent = on ? ('発動中 あと' + G.hyper.turns + '手') : (Math.round(Number(G.hyper.gauge) || 0) + '%');
  var play = document.querySelector('.play');
  if (play) play.classList.toggle('hyper-aura', on);
 } catch (e) { /* noop */ }
}
function updateGadgetUI() {
 var btn = document.getElementById('gadgetBtn');
 if (!btn || !G || !G.gadget) return;
 btn.classList.toggle('empty', G.gadget.left <= 0);
 var c = btn.querySelector('.gb-cnt');
 if (c) c.textContent = '×' + G.gadget.left;
}
function useGadget() {
 if (!G || G.over || G.paused) return;
 if (G.fair) { toast('公平ルールではガジェットは使えないよ'); audioCall('error'); return; }
 if (!G.gadget) G.gadget = { def: equippedGadget(), left: gadgetCharges() };
 if (!G.gadget.def) { toast('このキャラはまだガジェットを装備していないよ（キャラ画面で解放しよう）'); audioCall('error'); return; }
 if (G.gadget.left <= 0) { toast('このプレイのガジェットはもう使い切ったよ'); audioCall('error'); return; }
 var gadUp = Number((G.mods && G.mods.gadgetPower) || 1) * (1 + 0.06 * Math.max(0, (G.gadget.def.power || 1) - 1));
 var def = G.gadget.def;
 var side = activeSide();
 var board = side.board;
 var cleared = 0;
 var msg = '';
 var NG = boardSize();
 var NGCELLS = NG * NG;
 function clearIdx(i) { if (board[i]) { board[i] = 0; cleared++; } }
 function filledIdx() { var out = []; for (var i = 0; i < NGCELLS; i++) if (board[i]) out.push(i); return out; }
 function densestRow() { var best = 0, bi = 0; for (var y = 0; y < NG; y++) { var c = 0; for (var x = 0; x < NG; x++) if (board[y * NG + x]) c++; if (c > best) { best = c; bi = y; } } return bi; }
 function densestCol() { var best = 0, bi = 0; for (var x = 0; x < NG; x++) { var c = 0; for (var y = 0; y < NG; y++) if (board[y * NG + x]) c++; if (c > best) { best = c; bi = x; } } return bi; }
 var eff = def.effect;
 if (eff === 'cross') {
  var ry = densestRow(), cx = densestCol();
  for (var x1 = 0; x1 < NG; x1++) clearIdx(ry * NG + x1);
  for (var y1 = 0; y1 < NG; y1++) clearIdx(y1 * NG + cx);
  msg = def.name + '！' + cleared + 'マス消した！';
 } else if (eff === 'bomb3') {
  var bestB = -1, bx = 3, by = 3;
  for (var y2 = 1; y2 < NG - 1; y2++) for (var x2 = 1; x2 < NG - 1; x2++) {
   var cnt = 0;
   for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) if (board[(y2 + dy) * NG + (x2 + dx)]) cnt++;
   if (cnt > bestB) { bestB = cnt; bx = x2; by = y2; }
  }
  for (var dy2 = -1; dy2 <= 1; dy2++) for (var dx2 = -1; dx2 <= 1; dx2++) clearIdx((by + dy2) * NG + (bx + dx2));
  msg = def.name + '！' + cleared + 'マス吹き飛ばした！';
 } else if (eff === 'redeal') {
  side.tray = dealTray(side.board, side);
  G._trayPop = true;
  updateTrayUI();
  msg = def.name + '！ピースを引き直した！';
 } else if (eff === 'shield') {
  G.junkShield = true;
  msg = def.name + '！次のおじゃまを防ぐバリアを張った！';
 } else if (eff === 'fever') {
  G.scoreBoostUntil = Date.now() + 12000;
  msg = def.name + '！12秒間スコア2倍！';
 } else if (eff === 'coin') {
  var gadCoin = Math.round(300 * gadUp);
  P.coins += gadCoin; track('coinsEarned', gadCoin);
  msg = def.name + '！コイン+' + fmt(gadCoin) + '！';
 } else if (eff === 'combo') {
  side.combo += 2;
  side.grace = 3 + G.mods.graceBonus;
  msg = def.name + '！コンボ+2＆猶予MAX！';
 } else if (eff === 'time') {
  if (playRuleMode() === 'time') { G.timeLeft += 15; updateTimerUI(); msg = def.name + '！+15秒！'; }
  else { G.scoreBoostUntil = Date.now() + 15000; msg = def.name + '！15秒間スコア2倍！'; }
 } else if (eff === 'junk') {
  if (isVersus() && G.mode !== 'local') {
   if (G.mode === 'online') {
    onlineAttack(3);
    msg = def.name + '！相手におじゃま3個！';
   } else {
    var placedO = materializeJunk(G.opp, 3);
    msg = def.name + '！おじゃま' + placedO + '個プレゼント！';
   }
  } else {
   var ry3 = densestRow();
   for (var x3 = 0; x3 < NG; x3++) clearIdx(ry3 * NG + x3);
   msg = def.name + '！' + cleared + 'マス消した！';
  }
 } else if (eff === 'clean') {
  board = side.board;
  for (var i4 = 0; i4 < NGCELLS; i4++) if (board[i4] === JUNK) clearIdx(i4);
  var fi = filledIdx(); shuffle(fi);
  fi.slice(0, 8).forEach(function (i) { clearIdx(i); });
  msg = def.name + '！' + cleared + 'マスきれいにした！';
 } else if (eff === 'erase10') {
  var fi2 = filledIdx(); shuffle(fi2);
  fi2.slice(0, Math.round(10 * gadUp)).forEach(function (i) { clearIdx(i); });
  msg = def.name + '！' + cleared + 'マス消した！';
 } else if (eff === 'lines2') {
  for (var k5 = 0; k5 < 2; k5++) {
   if (Math.random() < 0.5) { var ry5 = Math.floor(Math.random() * NG); for (var x5 = 0; x5 < NG; x5++) clearIdx(ry5 * NG + x5); }
   else { var cx5 = Math.floor(Math.random() * NG); for (var y5 = 0; y5 < NG; y5++) clearIdx(y5 * NG + cx5); }
  }
  msg = def.name + '！' + cleared + 'マス消した！';
 } else if (eff === 'king') {
  if (isVersus() && G.mode !== 'local') {
   if (G.mode === 'online') onlineAttack(5);
   else materializeJunk(G.opp, 5);
  }
  G.scoreBoostUntil = Date.now() + 12000;
  msg = def.name + '！おじゃま5個＆12秒スコア2倍！';
 }
 G.gadget.left--;
 G.lastInputAt = Date.now();
 if (cleared > 0) side.score += Math.round(cleared * 240 * gadUp);
 audioCall('allClear');
 vibrate([40, 30, 80]);
 confetti(50);
 flashScreen();
 if (msg) toast(msg, 2300);
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI(); updateGadgetUI();
 if (G.mode === 'solo') saveSolo(true);
 if (G.mode === 'stage') saveStage(true);
 if (G.mode === 'giant') saveGiant(true);
 if (G.mode === 'reversal') saveReversal(true);
 if (G.mode === 'online') onlineSendUpdate();
 save();
 if (isReversalRule() && G.me.board.every(function (v) { return !v; })) {
  if (G.mode === 'online') { onlineSendWin(); return; }
  reversalGameOver(); return;
 }
 if (G.mode === 'coop') {
  if (!anyPlaceable(side.board, side.tray)) handleCoopPlayerJam();
  else updateCoopUI();
  return;
 }
 if (isVersus()) {
  if (G.mode === 'local') {
   if (!anyPlaceable(activeSide().board, activeSide().tray)) stuckLose(activeSide());
  } else if (G.mode === 'online') {
   if (!anyPlaceable(G.me.board, G.me.tray)) onlineSendKo();
  } else {
   if (!anyPlaceable(G.me.board, G.me.tray)) stuckLose(G.me);
   else if (G.opp && !anyPlaceable(G.opp.board, G.opp.tray)) stuckLose(G.opp);
  }
 } else if (!anyPlaceable(side.board, side.tray)) handleJam();
}

/* ---------------- コレクション: 自動でつける（おまかせ装備） ---------------- */
var AUTO_EQUIP_GOALS = [
 { key: 'balanced', label: 'バランス', icon: 'medal', desc: 'レア度と効果のバランスで、全カテゴリをまんべんなく強くする' },
 { key: 'exp', label: '経験値重視', icon: 'chart', desc: '経験値アップのスキンを最優先！レベル上げを早くしたい人に' },
 { key: 'score', label: 'スコア増加重視', icon: 'crown', desc: 'スコアアップ・ライン消去ボーナスのスキンを最優先！高得点を狙う人に' },
 { key: 'coin', label: 'コイン重視', icon: 'coin', desc: 'コインアップのスキンを最優先！コレクションを集めたい人に' },
 { key: 'battle', label: '対戦重視', icon: 'swords', desc: '対戦ダメージアップ・おじゃま軽減・復活など、対戦向きの装備に' }
];
function autoEquipScore(cat, item, goal) {
 var rIdx = ['N', 'R', 'SR', 'SSR', 'UR'].indexOf(rarityOf(item));
 var score = (rIdx < 0 ? 0 : rIdx) * 100;
 var ef = item && item.effect;
 if (ef && ef.key) {
  var k = ef.key;
  var v = Number(ef.value || 0);
  if (k === 'item_discount') v = -1;
  var w = 0;
  if (goal === 'exp') {
   if (k === 'exp_up') w = 200;
  } else if (goal === 'score') {
   if (k === 'score_up' || k === 'clear_bonus') w = 180;
  } else if (goal === 'coin') {
   if (k === 'coin_up') w = 200;
  } else if (goal === 'battle') {
   if (k === 'damage_up') w = 160;
   else if (k === 'junk_cut') w = 130;
   else if (k === 'revive') w = 180;
   else if (k === 'combo_grace') w = 90;
   else if (k === 'score_up' || k === 'clear_bonus') w = 60;
  } else {
   if (k === 'exp_up' || k === 'score_up' || k === 'coin_up' || k === 'clear_bonus') w = 60;
   else if (k === 'damage_up') w = 45;
   else if (k === 'revive') w = 80;
   else if (k === 'junk_cut' || k === 'combo_grace') w = 40;
  }
  score += w + v * (goal === 'balanced' ? 60 : 120);
 }
 /* 同点ならエメラルド・コイン価格が高いほうを優先（レアな見た目） */
 var p = priceOf(item);
 if (p) score += (p.gem || 0) * 0.01 + (p.coin || 0) * 0.0001;
 return score;
}
function openAutoEquipModal() {
 openModal('<h2>' + ico('sparkle', 24) + '自動でつける（おまかせ装備）</h2>' +
  '<p class="center muted" style="font-weight:800;line-height:1.7">目的をえらぶと、所持している中から高レア順＆目的に合う効果で各カテゴリを自動で装備するよ！</p>' +
  '<div class="auto-equip-goals">' + AUTO_EQUIP_GOALS.map(function (g) {
   return '<button class="auto-equip-goal" data-act="auto-equip-go" data-arg="' + g.key + '">' +
    '<span class="aeg-ico">' + ico(g.icon, 26) + '</span><span class="aeg-main"><b>' + esc(g.label) + '</b><small>' + esc(g.desc) + '</small></span></button>';
  }).join('') + '</div>' +
  '<div class="actions"><button class="btn ghost" data-act="modal-close">やめる</button></div>');
}
function applyAutoEquip(goal) {
 var g = null;
 AUTO_EQUIP_GOALS.forEach(function (x) { if (x.key === goal) g = x; });
 if (!g) g = AUTO_EQUIP_GOALS[0];
 var changed = 0;
 CATS.forEach(function (c) {
  var owned = catItems(c.key).filter(function (it) { return isOwned(c.key, it.id); });
  if (!owned.length) return;
  var best = null, bestScore = -1e9;
  owned.forEach(function (it) {
   var sc = autoEquipScore(c.key, it, g.key);
   if (sc > bestScore) { bestScore = sc; best = it; }
  });
  if (best && String(P.equipped[c.key]) !== String(best.id)) {
   P.equipped[c.key] = best.id;
   changed++;
  }
 });
 applyEquipped();
 if (P.equipped.bgm) { try { shopBgmSel = String(P.equipped.bgm); currentBgmScene = ''; setBgmScene('collection'); } catch (eB) { /* noop */ } }
 save();
 closeModal(true);
 confetti(70);
 audioCall('buy');
 toast('おまかせ装備で「' + g.label + '」向けに' + (changed ? changed + 'カ所かえたよ！' : 'したよ（すでにベストだったよ）'), 3000);
 show('shop', { anchor: 'collSkinSection' });
}


/* ================= v37: ギミックの動く説明（擬似動画チュートリアル） =================
   4x4のミニ盤面をCSS/JSアニメーションで「置く→ラインが揃う→割れる/爆発する/進む」と
   ステップ再生する。絵文字は使わずSVGアイコン＋CSSのみ。ループ・一時停止・前後送り対応。 */
var GIMMICK_TUTORIAL_KEY = { ice: 'ice', bomb: 'bomb', rock: 'rock', color: 'color', junk: 'junk', junkRain: 'junk', targetColor: 'color', coin: 'coin', x2: 'x2', timeLimit: 'timeLimit' };
var GIMMICK_TUTORIALS = {
 ice: { label: '氷ブロック', icon: 'ice', tag: 'ステージ・ダンジョン', steps: [
  { text: '氷ブロックは頑丈！ラインを消しても1回では割れないよ。', fx: 'none', rows: [[0,0,0,0],[0,'i1',1,0],[0,1,1,0],[0,0,0,0]] },
  { text: '氷に当たるラインを消すとヒビが入る！（1回目）', fx: 'clear', rows: [[0,0,0,0],['L','i2','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: 'もう一度ラインを消すと氷が割れた！', fx: 'crack', rows: [[0,0,0,0],['L','W','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: '2回消せば氷は消える。氷が多い列を優先して狙おう！', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 bomb: { label: '爆弾ブロック', icon: 'bomb', tag: 'ステージ・ダンジョン', steps: [
  { text: '爆弾は数字が0になるまでに消そう。0になると爆発して、まわりにおじゃまが降るよ。', fx: 'none', rows: [[0,0,0,0],[0,'b1',0,0],[0,0,0,0],[0,0,0,0]] },
  { text: '爆弾をラインに含めて消すと…', fx: 'clear', rows: [[0,0,0,0],['L','b2','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: 'ボン！周囲3×3もまとめて消えるよ。', fx: 'boom', rows: [[0,0,0,0],[0,'bo',0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 rock: { label: '岩盤ブロック', icon: 'brick', tag: 'ダンジョン', steps: [
  { text: '岩盤ブロックはラインでは消えない、かたいブロック。', fx: 'none', rows: [[0,0,0,0],[0,'rk1',0,0],[0,0,0,0],[0,0,0,0]] },
  { text: 'ラインを1回消すたびに、岩盤が1個ずつ壊れていくよ。', fx: 'clear', rows: [[0,0,0,0],['L','rk2','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: '岩盤をぜんぶ壊すとフロアクリア！', fx: 'crack', rows: [[0,0,0,0],[0,'W',0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 color: { label: '指定色の間', icon: 'target', tag: 'ステージ・ダンジョン', steps: [
  { text: '指定色のブロックを、決められた数だけ消そう。', fx: 'none', rows: [[0,0,0,0],[0,'tg',0,0],[0,0,'tg',0],[0,0,0,0]] },
  { text: '同じ色をラインで消すと、カウントが進むよ（例：2/3）。', fx: 'clear', rows: [[0,0,0,0],['tg','tg','tg','tg'],[0,0,'tg',0],[0,0,0,0]] },
  { text: '目標の数まで届いたらクリア！指定色を優先して集めよう。', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 junk: { label: 'おじゃまブロック', icon: 'skull', tag: '全モード', steps: [
  { text: 'おじゃまブロックは場所をふさぐ邪魔者。置くことも、ラインだけで消すこともできないよ。', fx: 'none', rows: [[0,0,0,0],['junk',0,'junk',0],[0,0,0,0],[0,'junk',0,0]] },
  { text: 'でも、ラインの中に含めると一緒に消せるよ！', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],['junk','L','junk','L'],[0,'L',0,0]] },
  { text: 'おじゃまが多いときは、まとめてラインを消すのがおすすめ。', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 coin: { label: 'コインブロック', icon: 'coin', tag: 'ステージ', steps: [
  { text: 'コインブロックは、消すとコインがもらえるお得なブロック。', fx: 'none', rows: [[0,0,0,0],[0,'coin',1,0],[0,1,1,0],[0,0,0,0]] },
  { text: 'ラインに含めて消そう！', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: 'コインを集めてコレクションを増やそう。', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 x2: { label: '2倍ブロック', icon: 'sparkle', tag: 'ステージ', steps: [
  { text: '2倍ブロックを消すと、その消去のスコアが2倍になるよ！', fx: 'none', rows: [[0,0,0,0],[0,'x2',1,0],[0,1,1,0],[0,0,0,0]] },
  { text: 'ラインに絡めて消すとお得！', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: '高得点のチャンス！', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]] }
 ]},
 timeLimit: { label: '制限時間', icon: 'clock', tag: 'ステージ', steps: [
  { text: '制限時間つきステージ！時間内に目標を達成しよう。', fx: 'none', rows: [[0,0,0,0],[0,'clock',0,0],[0,0,0,0],[0,0,0,0]] },
  { text: '時間は0になると終了。消すと少し延びることも…', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: 'スピード重視でラインを狙おう！', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]] }
 ]}
};

/* v37: 相手のクセ（個性）がどう働くかを4x4ミニ盤面で見せる擬似動画 */
var QUIRK_TUTORIALS = {
 quirk_standard: { label: 'バランス型', icon: 'sword', tag: 'CPU', steps: [
  { text: 'ラインをバランスよく狙ってくるオールラウンダー。', fx: 'clear', rows: [[0,0,0,0],[0,'L',0,0],[1,1,1,1],[0,0,0,0]] },
  { text: 'すきを突いて、こまめにラインを消してくるよ。', fx: 'none', rows: [[0,0,0,0],[0,0,0,0],[1,1,1,1],[0,0,0,0]] }
 ]},
 quirk_combo: { label: 'コンボ特化', icon: 'flame', tag: 'CPU', steps: [
  { text: 'コンボを繋ぐのが得意。ライン消しを続けてくる。', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],[1,1,1,1],[0,0,0,0]] },
  { text: 'コンボが続くほど、攻めがどんどん強くなる！', fx: 'clear', rows: [[0,0,0,0],[0,0,0,0],['L','L','L','L'],[1,1,1,1]] }
 ]},
 quirk_junk: { label: 'おじゃま猛攻', icon: 'bomb', tag: 'CPU', steps: [
  { text: 'ラインを消すたびに、送るおじゃまが+1個多い！', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],[0,0,0,0],[0,0,0,0]] },
  { text: 'おじゃまを送って、相手の盤面をふさいでくる。', fx: 'none', rows: [['junk','junk',0,'junk'],[0,0,'junk',0],['junk',0,0,0],[0,0,0,0]] }
 ]},
 quirk_heavy: { label: '大物ブロック使い', icon: 'brick', tag: 'CPU', steps: [
  { text: '4マス以上の大きなブロックを好んで置くよ。', fx: 'none', rows: [[0,0,0,0],[0,1,1,0],[0,1,1,0],[0,0,0,0]] },
  { text: '大きく消すと、おじゃまを+1個多く送る！', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],[0,0,0,0],[0,0,0,0]] }
 ]},
 quirk_rise: { label: 'せり上がり使い', icon: 'swap', tag: 'CPU', steps: [
  { text: '3手ごとに相手の盤面を1段せり上げる。', fx: 'none', rows: [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]] },
  { text: '下からおじゃまが押し上がってくる！', fx: 'none', rows: [['junk','junk','junk','junk'],['arrow','arrow','arrow','arrow'],[0,0,0,0],[0,0,0,0]] }
 ]},
 quirk_sniper: { label: '一発逆転型', icon: 'target', tag: 'CPU', steps: [
  { text: '2ライン以上まとめて消すと…', fx: 'clear', rows: [[0,0,0,0],['L','L','L','L'],['L','L','L','L'],[0,0,0,0]] },
  { text: 'おじゃまを+2個ドカンと送ってくる！', fx: 'none', rows: [['junk','junk',0,'junk'],[0,'junk','junk',0],[0,0,0,0],[0,0,0,0]] }
 ]},
 quirk_guard: { label: '鉄壁型', icon: 'shield', tag: 'CPU', steps: [
  { text: '受けるおじゃまを1個へらす、かたい守り。', fx: 'none', rows: [[0,0,0,0],['junk',0,0,0],[0,0,0,0],[0,0,0,0]] },
  { text: '粘り強く長く生き残るタイプ。', fx: 'none', rows: [[0,0,0,0],[0,0,0,'W'],[0,0,0,0],[0,0,0,0]] }
 ]},
 quirk_speed: { label: '速攻型', icon: 'swap', tag: 'ダンジョン', steps: [
  { text: '配置が速く、畳みかけてくる！', fx: 'none', rows: [['W',0,'W',0],[0,'W',0,'W'],[0,0,0,0],[0,0,0,0]] },
  { text: '気を抜くと、あっという間に盤面が埋まるよ。', fx: 'none', rows: [['W','W','W','W'],[0,0,0,0],['W',0,'W',0],[0,0,0,0]] }
 ]}
};
function getGtDef(key) { return GIMMICK_TUTORIALS[key] || QUIRK_TUTORIALS[key] || null; }

function gtTokenHTML(v) {
 if (!v || v === 0) return '<i class="gt-cell"></i>';
 if (typeof v === 'number') return '<i class="gt-cell blk b' + (((v - 1) % 5) + 1) + '"></i>';
 if (v === 'L') return '<i class="gt-cell blk b1 clearline"></i>';
 if (v === 'W') return '<i class="gt-cell spark">' + ico('sparkle', 20) + '</i>';
 if (v === 'i1') return '<i class="gt-cell special ice">' + ico('ice', 22) + '</i>';
 if (v === 'i2') return '<i class="gt-cell special ice cracked">' + ico('ice', 22) + '</i>';
 if (v === 'b1') return '<i class="gt-cell special bomb">' + ico('bomb', 22) + '<b>3</b></i>';
 if (v === 'b2') return '<i class="gt-cell special bomb hot">' + ico('bomb', 22) + '<b>1</b></i>';
 if (v === 'bo') return '<i class="gt-cell special boom">' + ico('flame', 26) + '</i>';
 if (v === 'rk1') return '<i class="gt-cell special rock">' + ico('brick', 20) + '</i>';
 if (v === 'rk2') return '<i class="gt-cell special rock cracked">' + ico('brick', 20) + '</i>';
 if (v === 'tg') return '<i class="gt-cell blk b4 target"><span class="gt-tgt">' + ico('target', 14) + '</span></i>';
 if (v === 'junk') return '<i class="gt-cell special junk">' + ico('skull', 20) + '</i>';
 if (v === 'coin') return '<i class="gt-cell special coin">' + ico('coin', 22) + '</i>';
 if (v === 'x2') return '<i class="gt-cell special x2">×2</i>';
 if (v === 'clock') return '<i class="gt-cell special clock">' + ico('clock', 22) + '</i>';
 if (v === 'arrow') return '<i class="gt-cell special arrow">' + ico('chev', 24) + '</i>';
 return '<i class="gt-cell"></i>';
}
var gtControllers = [];
function stopGtAll() {
 gtControllers.forEach(function (c) { try { c.stop(); } catch (e) { /* noop */ } });
 gtControllers = [];
}
/* v52: ギミック説明のミニ盤面プレイヤー。
   自動再生は廃止し、押したときだけ進む（「次へ」ボタン・盤面タップ・ドット・←/→）。
   opts.autoplay === true のときだけ従来の自動送り（VS演出のミニ表示専用）。 */
function mountGimmickTutorial(host, key, opts) {
 var def = getGtDef(key);
 if (!host || !def) return null;
 opts = opts || {};
 var idx = 0, stopped = false, timer = null;
 var auto = opts.autoplay === true;
 var speed = opts.speed || 1800;
 var last = def.steps.length - 1;
 var wrap = document.createElement('div');
 wrap.className = 'gt-wrap' + (opts.mini ? ' mini' : '');
 wrap.innerHTML =
  '<div class="gt-head"><span class="gt-tag">' + ico(def.icon, 15) + esc(def.label) + '</span><span class="gt-tag-kind">' + esc(def.tag || '') + '</span></div>' +
  '<div class="gt-stage gt-tap" role="button" tabindex="0" aria-label="タップで次のステップへ進む"><div class="gt-board" aria-hidden="true"></div><div class="gt-fx" aria-hidden="true"></div></div>' +
  '<div class="gt-caption"></div>' +
  '<div class="gt-controls">' +
   '<button type="button" class="gt-btn prev">' + ico('chev', 15) + '前へ</button>' +
   '<button type="button" class="gt-btn next">次へ' + ico('chev', 15) + '</button>' +
  '</div>' +
  '<div class="gt-dots" aria-label="ステップをえらぶ"></div>';
 host.innerHTML = '';
 host.appendChild(wrap);
 var stageEl = wrap.querySelector('.gt-stage');
 var boardEl = wrap.querySelector('.gt-board');
 var fxEl = wrap.querySelector('.gt-fx');
 var capEl = wrap.querySelector('.gt-caption');
 var dotsEl = wrap.querySelector('.gt-dots');
 var prevBtn = wrap.querySelector('.prev'), nextBtn = wrap.querySelector('.next');
 function render() {
  var st = def.steps[idx];
  boardEl.setAttribute('data-fx', st.fx || 'none');
  boardEl.innerHTML = st.rows.map(function (row) { return row.map(gtTokenHTML).join(''); }).join('');
  boardEl.classList.remove('anim');
  void boardEl.offsetWidth;
  boardEl.classList.add('anim');
  fxEl.className = 'gt-fx fx-' + (st.fx || 'none');
  void fxEl.offsetWidth;
  capEl.innerHTML = '<b class="gt-stepno">ステップ ' + (idx + 1) + '/' + def.steps.length + '</b><span class="gt-steptxt">' + esc(st.text) + '</span>';
  dotsEl.innerHTML = def.steps.map(function (s, i) {
   return '<button type="button" class="gt-dot' + (i === idx ? ' on' : '') + '" data-gt-dot="' + i + '" aria-label="ステップ ' + (i + 1) + '"' + (i === idx ? ' aria-current="step"' : '') + '></button>';
  }).join('');
  nextBtn.innerHTML = idx >= last ? ('最初へ' + ico('chev', 15)) : ('次へ' + ico('chev', 15));
  if (typeof opts.onStep === 'function') { try { opts.onStep(idx, def.steps.length); } catch (eOs) { /* noop */ } }
 }
 function clearT() { if (timer) { clearTimeout(timer); timer = null; } }
 function schedule() {
  clearT();
  if (stopped || !auto) return;
  timer = setTimeout(function () {
   if (stopped) return;
   idx = idx < last ? idx + 1 : 0;
   render(); schedule();
  }, speed);
 }
 function setIdx(n) {
  n = Math.max(0, Math.min(last, Number(n) || 0));
  if (n === idx) return;
  idx = n; render(); clearT(); schedule();
  try { audioCall('uiTap'); } catch (e0) { /* noop */ }
 }
 function goNext(wrapToStart) {
  if (stopped) return;
  if (idx < last) { setIdx(idx + 1); }
  else if (wrapToStart) { setIdx(0); }
 }
 prevBtn.addEventListener('click', function () { if (stopped) return; setIdx(idx > 0 ? idx - 1 : last); });
 nextBtn.addEventListener('click', function () { if (stopped) return; goNext(true); });
 stageEl.addEventListener('click', function () { if (stopped) return; if (idx < last) goNext(false); });
 stageEl.addEventListener('keydown', function (ev) {
  if (stopped) return;
  if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); if (idx < last) goNext(false); }
  else if (ev.key === 'ArrowRight') { ev.preventDefault(); if (idx < last) goNext(false); }
  else if (ev.key === 'ArrowLeft') { ev.preventDefault(); setIdx(idx > 0 ? idx - 1 : last); }
 });
 dotsEl.addEventListener('click', function (ev) {
  if (stopped) return;
  var t = ev.target && ev.target.closest ? ev.target.closest('[data-gt-dot]') : null;
  if (!t) return;
  setIdx(Number(t.getAttribute('data-gt-dot')) || 0);
 });
 render();
 schedule();
 return {
  stop: function () { stopped = true; clearT(); },
  atEnd: function () { return idx >= last; },
  getIdx: function () { return idx; },
  total: function () { return def.steps.length; }
 };
}
/* v52: 説明モーダルの「閉じる」ボタンを、最後のステップ到達までロックする */
function gtUpdateCloseLock(btn, ctrls, lockedLabel, openHTML) {
 if (!btn) return;
 var ok = true, cur = 0, totalN = 1;
 if (ctrls && ctrls.length) {
  totalN = ctrls[0] && ctrls[0].total ? ctrls[0].total() : 1;
  for (var i = 0; i < ctrls.length; i++) {
   var c = ctrls[i];
   if (!c) continue;
   if (typeof c.atEnd === 'function' && !c.atEnd()) ok = false;
   if (i === 0) { cur = c.getIdx ? c.getIdx() : 0; totalN = c.total ? c.total() : 1; }
  }
 }
 btn.disabled = !ok;
 btn.classList.toggle('gt-locked', !ok);
 if (ok) btn.innerHTML = openHTML || ('とじる');
 else btn.innerHTML = lockedLabel || ('最後まで進むと閉じれるよ（' + (cur + 1) + '/' + totalN + '）');
}

var gtGuideKey = '', gtGuideAfter = null;
function openGimmickGuideModal(initialKey, afterClose) {
 var keys = Object.keys(GIMMICK_TUTORIALS);
 var cur = (initialKey && GIMMICK_TUTORIALS[initialKey]) ? initialKey : keys[0];
 if (afterClose !== undefined) gtGuideAfter = afterClose;
 gtGuideKey = cur;
 stopGtAll();
 var tabs = keys.map(function (k) {
  return '<button type="button" class="gt-tab' + (k === cur ? ' active' : '') + '" data-act="gt-tab" data-arg="' + k + '">' + ico(GIMMICK_TUTORIALS[k].icon, 14) + esc(GIMMICK_TUTORIALS[k].label) + '</button>';
 }).join('');
 openModal('<h2 class="gt-title">' + ico('puzzle', 24) + 'ギミックの説明</h2>' +
  '<p class="gt-lead">ミニ盤面をタップか「次へ」で1ステップずつ進むよ。最後のステップまで進むと閉じられるよ。</p>' +
  '<div class="gt-tabs">' + tabs + '</div>' +
  '<div class="gt-player" data-gt-key="' + cur + '"></div>' +
  '<div class="actions"><button type="button" class="btn big green gt-locked" id="gtGuideCloseBtn" data-act="modal-close" disabled>最後まで進むと閉じれるよ</button></div>',
  { wide: true, sticky: true, onClose: function () {
   stopGtAll();
   var cb = gtGuideAfter; gtGuideAfter = null;
   if (typeof cb === 'function') { try { cb(); } catch (eCb) { /* noop */ } }
  } });
 var host = document.querySelector('#modalRoot .gt-player');
 if (host) {
  var c = mountGimmickTutorial(host, cur, { onStep: function () {
   var list = gtControllers.filter(function (x) { return x && x._guideModal; });
   gtUpdateCloseLock(document.getElementById('gtGuideCloseBtn'), list, null, ico('check', 18) + 'とじる');
  } });
  if (c) { c._guideModal = true; gtControllers.push(c); }
  gtUpdateCloseLock(document.getElementById('gtGuideCloseBtn'), gtControllers.filter(function (x) { return x && x._guideModal; }), null, ico('check', 18) + 'とじる');
 }
}
function maybeShowDungeonGimmickTutorial(d, cb) {
 var done = false;
 function finish() { if (done) return; done = true; if (typeof cb === 'function') { try { cb(); } catch (eCb) { /* noop */ } } }
 if (!d || d.type !== 'gimmick' || !d.gimmickKey) { finish(); return; }
 if (P.settings && P.settings.gimmickHints === false) { finish(); return; }
 if (!P.seenGimmicks) P.seenGimmicks = {};
 var seenKey = 'dg_' + d.gimmickKey;
 if (P.seenGimmicks[seenKey]) { finish(); return; }
 P.seenGimmicks[seenKey] = 1;
 save();
 var tkey = GIMMICK_TUTORIAL_KEY[d.gimmickKey] || 'junk';
 var gd = dungeonGimmickDef(d.gimmickKey);
 stopGtAll();
 openModal('<h2 class="gim-intro-h">' + ico('sparkle', 22) + '新ギミック登場！</h2>' +
  '<div class="gim-tut-row"><b class="gim-tut-label">' + ico(gd.icon, 16) + esc(gd.label) + '</b>' +
   '<div class="gt-player" data-gt-key="' + tkey + '"></div>' +
   '<div class="gim-intro-goal">目標：<b>' + esc(gd.goal) + '</b>　ヒント：' + esc(gd.hint) + '</div></div>' +
  '<div class="actions"><button type="button" class="btn big green gt-locked" id="gimIntroOkBtn" data-act="gim-intro-ok" disabled>最後まで進むと閉じれるよ</button></div>',
  { sticky: true, onClose: function () { stopGtAll(); finish(); } });
 var host = document.querySelector('#modalRoot .gt-player');
 if (host) {
  var dc = mountGimmickTutorial(host, tkey, { onStep: function () {
   gtUpdateCloseLock(document.getElementById('gimIntroOkBtn'), [dc], null, ico('check', 18) + 'わかった！');
  } });
  if (dc) gtControllers.push(dc);
  gtUpdateCloseLock(document.getElementById('gimIntroOkBtn'), [dc], null, ico('check', 18) + 'わかった！');
 }
}
function scheduleDungeonBattleIntro(d) {
 setTimeout(function () {
  if (!G || G.mode !== 'dungeon' || !G.dungeon || !d || G.dungeon.floor !== d.floor) return;
  if (d.type === 'gimmick') {
   maybeShowDungeonGimmickTutorial(d, function () {
    if (G && G.mode === 'dungeon' && G.dungeon && G.dungeon.floor === d.floor) dungeonFoeAppear();
   });
  } else {
   dungeonFoeAppear();
  }
 }, 1150);
}

/* ---------------- ステージギミックの初見説明 ---------------- */
var GIMMICK_DETAILS = {
 ice: '氷ブロックは2回消すと割れるよ。',
 bomb: '爆弾は手数以内に消そう。消すと周囲3x3も消えるよ。',
 coin: '消すとコインがもらえるよ。',
 x2: '消すとその消去のスコアが2倍になるよ。',
 junkRain: '3手ごとにおじゃまブロックが降ってくるよ。',
 targetColor: '決められた色のブロックを消そう。',
 timeLimit: '手数に加えて制限時間があるよ。'
};
function stageGimmickExplainHTML(g) {
 return '<div class="gim-intro-row"><span class="gim-chip gim-' + g.id + '">' + ico(g.icon, 16) + esc(g.label) + '</span>' +
  '<span class="gi-desc">' + esc(GIMMICK_DETAILS[g.id] || g.desc || '') + '</span></div>';
}
function maybeShowStageGimmickIntro(stage) {
 if (!G || !G.stage || G.over || G.finished) return;
 if (P.settings && P.settings.gimmickHints === false) return;
 if (!P.seenGimmicks) P.seenGimmicks = {};
 var gs = stageGimmicks(stage);
 var unseen = gs.filter(function (g) { return !P.seenGimmicks[g.id]; });
 if (!unseen.length) {
  if (gs.length) toast('このステージのギミック：' + gs.map(function (g) { return g.label; }).join('・'), 2800);
  return;
 }
 unseen.forEach(function (g) { P.seenGimmicks[g.id] = 1; });
 save();
 G.paused = true;
 audioCall('uiConfirm');
 openModal('<h2 class="gim-intro-h">' + ico('sparkle', 22) + '新ギミック登場！</h2>' +
  '<div class="gim-intro-list">' + unseen.map(function (g) {
   var tkey = GIMMICK_TUTORIAL_KEY[g.id] || '';
   return (tkey && GIMMICK_TUTORIALS[tkey])
    ? '<div class="gim-tut-row"><b class="gim-tut-label">' + ico(g.icon, 16) + esc(g.label) + '</b><span class="gi-desc">' + esc(GIMMICK_DETAILS[g.id] || g.desc || '') + '</span><div class="gt-player" data-gt-key="' + tkey + '"></div></div>'
    : stageGimmickExplainHTML(g);
  }).join('') + '</div>' +
  '<div class="gim-intro-goal">このステージの目標：<b>' + esc(stageGoalText(stage)) + '</b></div>' +
  '<div class="actions"><button type="button" class="btn big green gt-locked" id="gimIntroOkBtn" data-act="gim-intro-ok" disabled>最後まで進むと閉じれるよ</button></div>', { sticky: true, onClose: function () { stopGtAll(); if (G) G.paused = false; } });
 setTimeout(function () {
  stopGtAll();
  var hosts = document.querySelectorAll('#modalRoot .gt-player');
  var stageCtrls = [];
  function refreshStageLock() {
   gtUpdateCloseLock(document.getElementById('gimIntroOkBtn'), stageCtrls, 'すべての説明の最後まで進むと閉じれるよ', ico('check', 18) + 'わかった！');
  }
  Array.prototype.forEach.call(hosts, function (h) {
   var hc = mountGimmickTutorial(h, h.getAttribute('data-gt-key'), { onStep: refreshStageLock });
   if (hc) { stageCtrls.push(hc); gtControllers.push(hc); }
  });
  refreshStageLock();
 }, 30);
}

/* ---------------- ガチャ押しごたえ演出 ---------------- */
function gachaPunchFx() {
 try {
  document.body.classList.remove('gacha-punch');
  void document.body.offsetWidth;
  document.body.classList.add('gacha-punch');
  setTimeout(function () { document.body.classList.remove('gacha-punch'); }, 420);
 } catch (e) { /* noop */ }
 try {
  var old = document.querySelector('.gacha-shock');
  if (old && old.remove) old.remove();
  var fx = document.createElement('div');
  fx.className = 'gacha-shock';
  fx.innerHTML = '<i></i><i></i><i></i>';
  document.body.appendChild(fx);
  setTimeout(function () { if (fx.remove) fx.remove(); }, 820);
 } catch (e2) { /* noop */ }
 if (P && P.settings && P.settings.vibration) { try { if (navigator.vibrate) navigator.vibrate([25, 15, 40]); } catch (e3) { /* noop */ } }
 audioCall('gachaImpact');
 flashScreen();
}


/* ---------------- 配置判定の精密化（ヒットテスト・スナップ許容） ---------------- */
/* 理想の位置に置けないとき、指の真下のマスを含む置き方 → 近く（±2マス）の置ける位置の順で探す。
   ドラッグ＆ドロップやタップ配置で「置いたつもりが置けない／弾かれる」をなくす。 */
function snapPlacement(board, piece, gx, gy, ev, rect, cell) {
 if (!piece) return { gx: gx, gy: gy, valid: false };
 if (canPlaceAt(board, piece, gx, gy)) return { gx: gx, gy: gy, valid: true };
 var N = boardSize();
 var best = null, bestD = 1e9;
 function tryPos(nx, ny) {
  if (!isFinite(nx) || !isFinite(ny)) return;
  if (nx < -2 || ny < -2 || nx > N + 1 || ny > N + 1) return;
  if (!canPlaceAt(board, piece, nx, ny)) return;
  var d = Math.abs(nx - gx) + Math.abs(ny - gy);
  if (d < bestD) { bestD = d; best = { gx: nx, gy: ny, valid: true }; }
 }
 var i;
 /* 1) 指の真下のマスをピースのどこか1マスでカバーする置き方（体感どおりの置き心地） */
 if (ev && typeof ev.clientX === 'number' && isFinite(ev.clientX) && rect && cell) {
  var px = ev.clientX, py = ev.clientY;
  var col = Math.floor((px - rect.left) / cell), row = Math.floor((py - rect.top) / cell);
  if (col >= 0 && col < N && row >= 0 && row < N) {
   for (i = 0; i < piece.cells.length; i++) tryPos(col - piece.cells[i][0], row - piece.cells[i][1]);
   if (best && bestD <= 2) return best;
  }
 }
 /* 2) 最寄りの置ける位置（±2マスまで許容） */
 for (var dy = -2; dy <= 2; dy++) {
  for (var dx = -2; dx <= 2; dx++) {
   if (dx === 0 && dy === 0) continue;
   if (Math.abs(dx) + Math.abs(dy) > 2) continue;
   tryPos(gx + dx, gy + dy);
  }
 }
 return best || { gx: gx, gy: gy, valid: false };
}

/* ================= v38: 逆転モード・巨大盤面・協力プレイ（本体 .play エンジン共通） =================
   逆転モード（満タンスタート、置いたマスは反転）・巨大盤面16×16・協力プレイ2対2。
   UI・HUD・ブロック・スキン・ドラッグ・効果音・ポーズ・リザルトはすべてソロと同じ本体経路。 */
function saveGiant(deferSave) {
 if (!G || G.mode !== 'giant' || G.over || G.cup) return;
 var snap = playSnapshot();
 snap.savedAt = Date.now();
 P.giantSave = snap;
 if (!deferSave) save();
}
function saveReversal(deferSave) {
 if (!G || G.mode !== 'reversal' || G.over || G.cup) return;
 var snap = playSnapshot();
 snap.movesCount = G.movesCount || 0;
 snap.savedAt = Date.now();
 P.reversalSave = snap;
 if (!deferSave) save();
}
function applyPlaySnapshotToG(s) {
 G.me.board = flatBoard(s.board, boardSize());
 G.me.tray = arr(s.tray).map(function (p) { return p ? normalizePiece(p) : null; });
 while (G.me.tray.length < 3) G.me.tray.push(null);
 if (G.me.tray.every(function (p) { return !p; })) G.me.tray = dealTray(G.me.board, G.me);
 G.me.score = s.score || 0;
 G.me.combo = s.combo || 0;
 G.me.grace = s.grace != null ? s.grace : 3;
 G.me.randomTurnsLeft = s.randomTurnsLeft != null ? s.randomTurnsLeft : 0;
 G.linesTotal = s.linesTotal || 0;
 G.placements = s.placements || 0;
 G.bestComboRun = s.bestComboRun || 0;
 if (s.movesCount != null) G.movesCount = s.movesCount;
 G._trayPop = true;
 updateBoardUI(); updateTrayUI(); updateHudUI(); updateSideUI();
}
function resumeGiant() {
 var s = P.giantSave;
 if (!s) { startGame('giant'); return; }
 startGame('giant');
 applyPlaySnapshotToG(s);
 toast('巨大盤面のつづきから再開したよ');
}
function resumeReversal() {
 var s = P.reversalSave;
 if (!s) { startGame('reversal'); return; }
 startGame('reversal');
 applyPlaySnapshotToG(s);
 toast('逆転モードのつづきから再開したよ');
}
function giantGameOver() {
 if (!G || G.finished) return;
 G.over = true; G.finished = true;
 if (!G.cup) P.giantSave = null;
 stopDrag();
 var isBest = G.me.score > Number((P.stats && P.stats.giantBest) || 0);
 if (isBest && G.me.score > 0) P.stats.giantBest = G.me.score;
 recordScoreHistory('giant', G.me.score);
 v44RunEnded('giant', G.me.score);
 updateBest();
 var gem = G.me.score >= 60000 ? 8 : G.me.score >= 40000 ? 6 : G.me.score >= 25000 ? 4 : G.me.score >= 15000 ? 3 : G.me.score >= 8000 ? 2 : G.me.score >= 4000 ? 1 : 0;
 var reward = finishRewards(Math.floor(G.me.score / 80), gem, 20 + Math.floor(G.me.score / 500));
 save();
 audioCall('dryFire');
 vibrate([100, 60, 140]);
 setBgmScene('home');
 var body = resultModalHTML({
  title: '巨大盤面 ゲームオーバー',
  stamp: isBest ? '<div class="rv-stamp">NEW RECORD!!</div>' : '',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">最大コンボ ' + G.bestComboRun + '・ライン ' + G.linesTotal + '本</div>' +
   '<div class="rv-row">巨大盤面のベスト ' + fmt(Number((P.stats && P.stats.giantBest) || 0)) + '</div>',
  reward: reward,
  actions: '<button class="btn big" data-act="play-giant">もう一回</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホームへ戻る</button>'
 });
 showVerdict('finish', { label: 'GAME OVER', sub: '巨大盤面終了', detail: 'スコア ' + fmt(G.me.score), onDone: function () {
  openModal(body, { sticky: true });
  startResultAnims();
 } });
}
function reversalGameOver() {
 if (!G || G.finished) return;
 G.over = true; G.finished = true;
 if (!G.cup) P.reversalSave = null;
 stopDrag();
 var moves = G.movesCount || 1;
 var prevBest = Number((P.stats && P.stats.reversalBestMoves) || 0);
 var isBest = !prevBest || moves < prevBest;
 if (isBest) P.stats.reversalBestMoves = moves;
 recordScoreHistory('reversal', G.me.score);
 v44RunEnded('reversal', G.me.score);
 updateBest();
 var gem = moves <= 12 ? 6 : moves <= 16 ? 4 : moves <= 22 ? 3 : moves <= 30 ? 2 : 1;
 var reward = finishRewards(Math.max(150, 900 - moves * 22), gem, 20 + Math.floor(G.me.score / 400));
 save();
 audioCall('winJingle');
 confetti(100);
 vibrate([60, 50, 90, 50, 140]);
 setBgmScene('home');
 var body = resultModalHTML({
  title: '全部消えた！クリア！',
  stamp: isBest ? '<div class="rv-stamp">BEST ' + moves + ' 手!</div>' : '',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">' + moves + ' 手で消し切ったよ' + (isBest ? '（ベスト更新！）' : '') + '</div>',
  reward: reward,
  actions: '<button class="btn big" data-act="play-reversal">もう一回</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホームへ戻る</button>'
 });
 showVerdict('clear', { label: 'ALL CLEAR!!', sub: '逆転モードクリア！', detail: moves + ' 手で全部消した！', onDone: function () {
  openModal(body, { sticky: true });
  startResultAnims();
 } });
}
/* ---- 協力プレイ 2対2（あなた＋CPU味方 vs CPU2人。全員別盤面・8x8・本体エンジン） ---- */
var COOP_DIFFS_APP = [
 { key: 'easy', label: 'かんたん', allySkill: 0.78, allyMs: 2300, oppSkill: 0.42, oppMs: 3400, allyBand: [25, 45], oppBand: [3, 25] },
 { key: 'normal', label: 'ふつう', allySkill: 0.72, allyMs: 2500, oppSkill: 0.60, oppMs: 2900, allyBand: [40, 60], oppBand: [28, 50] },
 { key: 'hard', label: 'つよい', allySkill: 0.72, allyMs: 2400, oppSkill: 0.76, oppMs: 2400, allyBand: [55, 75], oppBand: [52, 72] },
 { key: 'oni', label: '鬼', allySkill: 0.78, allyMs: 2300, oppSkill: 0.88, oppMs: 1950, allyBand: [70, 90], oppBand: [74, 100] }
];
function coopPure() { try { return (window.BB_MODES2 && window.BB_MODES2.pure) || null; } catch (e) { return null; } }
function coopPickCpu(band, usedIds) {
 var chars = arr(D.CPU_CHARS);
 var pool = chars.filter(function (c) { return Number(c.no) >= band[0] && Number(c.no) <= band[1] && usedIds.indexOf(c.id) < 0; });
 if (!pool.length) pool = chars.filter(function (c) { return usedIds.indexOf(c.id) < 0; });
 if (!pool.length) return null;
 var c = pool[Math.floor(Math.random() * pool.length)];
 usedIds.push(c.id);
 return c;
}
function coopShapeMap() {
 var map = {};
 arr(D.SHAPES).forEach(function (s) { if (s && s.id) map[s.id] = s; });
 return map;
}
function initCoopGame(diffArg) {
 var diffKey = diffArg || (G && G.coop && G.coop.diffKey) || 'normal';
 var diff = COOP_DIFFS_APP.filter(function (d) { return d.key === diffKey; })[0] || COOP_DIFFS_APP[1];
 var used = [];
 var allyCpu = coopPickCpu(diff.allyBand, used);
 var opp1Cpu = coopPickCpu(diff.oppBand, used);
 var opp2Cpu = coopPickCpu(diff.oppBand, used);
 function mk(key, name, icon, team, skill, ms) {
  return { key: key, name: name, icon: icon || 'robot', team: team, isPlayer: false, board: emptyBoard(8), tray: [], score: 0, combo: 0, grace: 3, alive: true, skill: skill, ms: ms, lines: 0, junkSent: 0, timer: null, flash: [] };
 }
 var cpus = {
  ally: mk('ally', allyCpu ? allyCpu.name : '味方CPU', allyCpu ? allyCpu.icon : 'robot', 0, diff.allySkill, diff.allyMs),
  opp1: mk('opp1', opp1Cpu ? opp1Cpu.name : '相手CPU1', opp1Cpu ? opp1Cpu.icon : 'robot', 1, diff.oppSkill, diff.oppMs),
  opp2: mk('opp2', opp2Cpu ? opp2Cpu.name : '相手CPU2', opp2Cpu ? opp2Cpu.icon : 'robot', 1, diff.oppSkill, Math.round(diff.oppMs * 1.08))
 };
 Object.keys(cpus).forEach(function (k) { cpus[k].tray = dealTray(cpus[k].board, cpus[k]); });
 G.coop = { diffKey: diff.key, diff: diff, cpus: cpus, log: 'バトル開始！ラインを消しておじゃまを送ろう', over: false, rewarded: false };
}
function coopMembersByTeam(team) {
 var out = [];
 if (!G || !G.coop) return out;
 if (team === 0) out.push({ key: 'me', name: P.name || 'あなた', team: 0, alive: true, board: G.me.board, score: G.me.score, lines: G.linesTotal, combo: G.me.combo });
 Object.keys(G.coop.cpus).forEach(function (k) { var m = G.coop.cpus[k]; if (m.team === team) out.push(m); });
 return out;
}
function coopTeamHpApp(team) {
 var ms = coopMembersByTeam(team);
 if (!ms.length) return 0;
 var sum = ms.reduce(function (a, m) {
  if (!m.alive) return a;
  var filled = 0; (m.board || []).forEach(function (v) { if (v) filled++; });
  return a + clamp(100 - Math.round(filled / 64 * 100), 0, 100);
 }, 0);
 return Math.round(sum / ms.length);
}
function coopMemberHpOf(m) {
 if (!m || m.alive === false) return 0;
 var filled = 0; (m.board || []).forEach(function (v) { if (v) filled++; });
 return clamp(100 - Math.round(filled / 64 * 100), 0, 100);
}
function updateCoopUI(full) {
 if (!G || G.mode !== 'coop' || !G.coop) return;
 var host = $('#coopPanel');
 if (!host) return;
 var logEl = host.querySelector('[data-coop-log]');
 if (logEl) logEl.textContent = G.coop.log || '';
 var a = coopTeamHpApp(0), b = coopTeamHpApp(1);
 var bars = host.querySelectorAll('.coop-team-bar');
 if (bars[0]) { var ai = bars[0].querySelector('.coop-hpbar i'); if (ai) ai.style.width = a + '%'; var ab = bars[0].querySelector('span b'); if (ab) ab.textContent = a; }
 if (bars[1]) { var bi = bars[1].querySelector('.coop-hpbar i'); if (bi) bi.style.width = b + '%'; var bb = bars[1].querySelector('span b'); if (bb) bb.textContent = b; }
 ['ally', 'opp1', 'opp2'].forEach(function (key) {
  var m = G.coop.cpus[key];
  var box = host.querySelector('[data-coop-mini="' + key + '"]');
  if (!box || !m) return;
  box.classList.toggle('ko', !m.alive);
  var bEl = box.querySelector('[data-coop-board="' + key + '"]');
  if (bEl) {
   var palette = boardPalette();
   if (typeof E.renderBoard === 'function') {
    try { E.renderBoard(bEl, m.board.slice(), { mini: true, palette: palette, skin: equippedSkinId(), size: 8 }); }
    catch (e) { /* noop */ }
   }
  }
  var bar = box.querySelector('.coop-hpbar i');
  if (bar) bar.style.width = coopMemberHpOf(m) + '%';
  var st = box.querySelector('[data-coop-status]');
  if (st) st.textContent = !m.alive ? 'KO' : 'HP ' + coopMemberHpOf(m) + (m.combo > 0 ? '・' + m.combo + 'コンボ' : '') + '・' + fmt(m.score) + '点';
 });
}
function stopCoopTimers() {
 if (!G || !G.coop) return;
 Object.keys(G.coop.cpus).forEach(function (k) { var m = G.coop.cpus[k]; if (m.timer) { clearTimeout(m.timer); m.timer = null; } });
}
function startCoopLoop() {
 if (!G || G.mode !== 'coop' || !G.coop) return;
 Object.keys(G.coop.cpus).forEach(function (k) { scheduleCoopCpu(G.coop.cpus[k], 900 + Math.random() * 700); });
 onCleanup(function () { stopCoopTimers(); });
}
function scheduleCoopCpu(m, delay) {
 if (!G || !G.coop || G.coop.over || !m.alive) return;
 m.timer = setTimeout(function () {
  m.timer = null;
  if (!G || G.mode !== 'coop' || !G.coop || G.coop.over || G.over || !m.alive) return;
  if (G.paused || $('#modalRoot').innerHTML) { scheduleCoopCpu(m, 600); return; }
  var moved = coopCpuMove(m);
  if (!moved) { coopKoCpu(m); updateCoopUI(); return; }
  if (G.coop && !G.coop.over && m.alive) scheduleCoopCpu(m, m.ms * (0.85 + Math.random() * 0.3));
 }, delay);
}
function coopCpuMove(m) {
 var map = coopShapeMap();
 var best = null;
 (m.tray || []).forEach(function (piece, pi) {
  if (!piece) return;
  for (var y = 0; y <= 8 - piece.h; y++) for (var x = 0; x <= 8 - piece.w; x++) {
   if (!canPlaceAt(m.board, piece, x, y)) continue;
   var sim = simulatePlace(m.board, piece, x, y);
   var filled = 0; sim.board.forEach(function (v) { if (v) filled++; });
   var val = sim.lines * 130 + (sim.allClear ? 400 : 0) - filled * 1.6 + piece.cells.length * 2 + Math.random() * (1 - m.skill) * 260;
   if (!best || val > best.val) best = { pi: pi, x: x, y: y, sim: sim, val: val };
  }
 });
 if (!best) return false;
 var piece = m.tray[best.pi];
 var sim = best.sim;
 m.board = sim.board;
 m.tray[best.pi] = null;
 m.lines += sim.lines;
 m.score += Math.round(piece.cells.length * SCORE_PLACE_CELL + SCORE_PLACE_BONUS + sim.lines * SCORE_LINE_BASE + sim.lines * sim.lines * SCORE_LINE_SQ + (sim.allClear ? SCORE_ALL_CLEAR : 0));
 m.flash = piece.cells.map(function (c) { return [best.x + c[0], best.y + c[1]]; });
 if (sim.lines > 0) {
  var pure = coopPure();
  var junk = pure ? pure.junkFor(sim.lines, m.combo, sim.allClear) : Math.max(1, (sim.lines >= 2 ? (sim.lines - 1) * 2 : 0) + 1);
  m.combo += sim.lines;
  var targets = coopMembersByTeam(1 - m.team).filter(function (t) { return t.alive !== false; });
  var amounts = pure ? pure.distributeJunk(junk, targets.map(function (t) { var f = 0; t.board.forEach(function (v) { if (v) f++; }); return { alive: true, filled: f }; })) : targets.map(function () { return Math.ceil(junk / Math.max(1, targets.length)); });
  var sent = 0;
  targets.forEach(function (t, i) {
   if (!amounts[i]) return;
   var applied = pure ? pure.applyJunk(t.board, 8, amounts[i], Math.random) : null;
   if (applied) { var nb = applied.board; for (var bi = 0; bi < 64; bi++) t.board[bi] = nb[bi]; sent += applied.placed; }
  });
  m.junkSent += sent;
  if (G.coop) G.coop.log = m.name + ' が' + sim.lines + 'ライン消去！おじゃま' + sent + '個送った';
  targets.forEach(function (t) { if (t.key && G.coop && G.coop.cpus[t.key]) coopCheckCpuAlive(G.coop.cpus[t.key]); });
  if (targets.some(function (t) { return t.key === 'me'; })) {
   updateBoardUI(); updateTrayUI();
   if (G && G.mode === 'coop' && !G.over && !anyPlaceable(G.me.board, G.me.tray)) handleJam();
  }
 }
 if (m.tray.every(function (p) { return !p; })) m.tray = dealTray(m.board, m);
 updateCoopUI();
 coopCheckCpuAlive(m);
 checkCoopEnd();
 return true;
}
function coopCheckCpuAlive(m) {
 if (!m.alive || !G || !G.coop || G.coop.over) return;
 if (!anyPlaceable(m.board, m.tray)) coopKoCpu(m);
}
function coopKoCpu(m) {
 if (!m.alive) return;
 m.alive = false;
 if (m.timer) { clearTimeout(m.timer); m.timer = null; }
 if (G && G.coop) G.coop.log = m.name + ' はKO！' + (m.team === 0 ? '残りのメンバーでがんばろう' : 'あと少し！');
 checkCoopEnd();
}
function checkCoopEnd() {
 if (!G || G.mode !== 'coop' || !G.coop || G.coop.over) return;
 var aAlive = (G.coop.playerAlive !== false) || coopMembersByTeam(0).some(function (m) { return m.alive !== false; });
 var bAlive = coopMembersByTeam(1).some(function (m) { return m.alive !== false; });
 if (!bAlive) coopGameOver(true);
 else if (!aAlive) coopGameOver(false);
}
function coopPlayerLines(sim, side) {
 if (!G || !G.coop) return;
 var pure = coopPure();
 var junk = pure ? pure.junkFor(sim.lines, side.combo, sim.allClear) : Math.max(1, (sim.lines >= 2 ? (sim.lines - 1) * 2 : 0) + 1);
 var targets = coopMembersByTeam(1).filter(function (t) { return t.alive !== false; });
 var amounts = pure ? pure.distributeJunk(junk, targets.map(function (t) { var f = 0; t.board.forEach(function (v) { if (v) f++; }); return { alive: true, filled: f }; })) : targets.map(function () { return Math.ceil(junk / Math.max(1, targets.length)); });
 var sent = 0;
 targets.forEach(function (t, i) {
  if (!amounts[i]) return;
  var applied = pure ? pure.applyJunk(t.board, 8, amounts[i], Math.random) : null;
  if (applied) { var nb = applied.board; for (var bi = 0; bi < 64; bi++) t.board[bi] = nb[bi]; sent += applied.placed; }
 });
 G.coop.log = 'あなた が' + sim.lines + 'ライン消去！おじゃま' + sent + '個を送った';
 targets.forEach(function (t) { if (t.key && G.coop.cpus[t.key]) coopCheckCpuAlive(G.coop.cpus[t.key]); });
 updateCoopUI();
 checkCoopEnd();
}
function handleCoopPlayerJam() {
 if (!G || G.mode !== 'coop' || !G.coop || G.coop.over) return;
 G.coop.log = 'あなたは置ける場所がなくなった…味方を応援中！';
 G.coop.playerAlive = false;
 updateCoopUI();
 checkCoopEnd();
}
function coopGameOver(win) {
 if (!G || G.finished) return;
 G.over = true; G.finished = true;
 stopDrag();
 stopCoopTimers();
 if (G.coop) G.coop.over = true;
 var diff = (G.coop && G.coop.diff) || COOP_DIFFS_APP[1];
 var pure = coopPure();
 var rw = pure ? pure.coopReward(!!win, diff.key, G.me.score) : { coin: win ? 600 : 130, gem: win ? 3 : 0 };
 var reward = finishRewards(rw.coin, rw.gem, 25 + Math.floor(G.me.score / 500));
 recordScoreHistory('coop', G.me.score);
 updateBest();
 try { if (window.BB_MODES2 && typeof window.BB_MODES2.recordHistory === 'function') window.BB_MODES2.recordHistory({ mode: '協力プレイ（' + diff.label + '）', opponent: (G.coop.cpus.opp1.name + '・' + G.coop.cpus.opp2.name), result: win ? 'win' : 'lose', score: G.me.score, oppScore: G.coop.cpus.opp1.score + G.coop.cpus.opp2.score }); } catch (eH) { /* noop */ }
 save();
 if (win) { audioCall('winJingle'); audioCall('allClear'); confetti(100); vibrate([60, 50, 90, 50, 160]); }
 else { audioCall('dryFire'); vibrate([100, 60, 140]); }
 setBgmScene('home');
 var body = resultModalHTML({
  title: win ? '協力勝利！' : '敗北…',
  stamp: win ? '<div class="rv-stamp">TEAM WIN!</div>' : '',
  score: G.me.score,
  rowsAfter: '<div class="rv-row">あなたのライン ' + G.linesTotal + '本・おじゃま送信 ' + (G.coop ? G.coop.cpus.opp1.junkSent + G.coop.cpus.opp2.junkSent : 0) + '個</div>' +
   '<div class="rv-row">味方 ' + esc(G.coop.cpus.ally.name) + ' ' + fmt(G.coop.cpus.ally.score) + '点 ／ 相手 ' + fmt(G.coop.cpus.opp1.score + G.coop.cpus.opp2.score) + '点</div>',
  reward: reward,
  actions: '<button class="btn big" data-act="play-coop">もう一回</button>' +
   '<button class="btn blue" data-act="nav" data-arg="home">ホームへ戻る</button>'
 });
 showVerdict(win ? 'win' : 'finish', { label: win ? 'WIN!!' : 'GAME OVER', sub: win ? '相手チーム全員KO！協力勝利！' : 'あなたのチームは全員KO…', detail: 'スコア ' + fmt(G.me.score), onDone: function () {
  openModal(body, { sticky: true });
  startResultAnims();
 } });
}

/* ================= 起動 ================= */
/* 動作確認用（?debug=1 や ?season=... のときだけ）。演出の試し見と状態確認に使う */
if (isDebugMode()) {
 try {
  window.__BB_DEBUG = {
   viewportGuard: function () { return { shrunk: v29ViewportLooksShrunk(), iosStandalone: v29IsIosStandalone() }; },
   remeasureViewport: function () { return v29RemeasureViewport(); },
   safeAreaFallback: function () { return v31ApplySafeAreaFallback(); },
   viewportNudge: function () { return v31ViewportMetaNudge(); },
   v31Guard: function () { return { nudgedAt: v31ViewportNudge.lastAt }; },
   season: function () { return activeSeason(); },
   setSeason: function (s) { setSeasonOverride(s); return activeSeason(); },
   dragState: function () { return drag ? { pointerId: drag.pointerId, idx: drag.idx, moved: !!drag.moved } : null; },
   cancelDrag: function () { hardCancelDrag(); },
   playing: function () { return !!G && !G.over; },
   /* WIN/LOSE の全画面演出を試し見 */
   verdict: function (kind) { showVerdict(kind || 'win', { onDone: function () { /* デモ */ } }); return kind || 'win'; },
   /* ステージのギミックを試し見（ロックを無視して開始・セーブは変えない） */
   stageDemo: function (id) {
    var want = Number(id || 6), st = null;
    allStages().forEach(function (s) { if (s.id === want) st = s; });
    if (!st) return 'none';
    startGame('stage', { stage: st });
    return want + ':' + (st.gimmicks || []).join(',');
   },
   /* モードを直接開く（レイアウト検証用） */
   openMode: function (mode, arg) {
    if (mode === 'cpu') { var c = cpuChars()[Number(arg) || 0]; if (c) startGame('cpu', { cpu: c }); return !!c; }
    if (mode === 'local') { startGame('local', { names: ['1P', '2P'] }); return true; }
    if (mode === 'online') { return 'online'; }
    if (mode === 'stage') { var st = null; allStages().forEach(function (s2) { if (s2.id === (Number(arg) || 6)) st = s2; }); if (st) startGame('stage', { stage: st }); return !!st; }
    if (mode === 'daily') { startDaily(); return true; }
    if (mode === 'oneblock') { startGame('oneblock', { oneShape: arr(D.SHAPES)[Number(arg) || 0] }); return true; }
    startGame(mode || 'solo');
    return true;
   },
   /* 復活の羽コンティニュー画面の確認用 */
   reviveDemo: function () {
    if (!G) return null;
    var f = findItemByKeyword(/feather|revive|羽|復活/);
    if (!f) return null;
    G.paused = true;
    reviveCountdown(f);
    return f.id;
   },
   /* 画面を名前で開く（検証用） */
   go: function (name, params) { show(name || 'home', params || {}); return screen; },
   /* いまの画面の名前・レイアウト数値 */
   metrics: function () {
    var app = document.getElementById('app');
    var play = document.querySelector('.play');
    var wrap = document.getElementById('boardWrap');
    var rail = document.querySelector('.play-rail');
    var tray = document.getElementById('tray');
    var items = document.getElementById('itemBar');
    var r = function (el) { if (!el) return null; var b = el.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right), b: Math.round(b.bottom) }; };
    return {
     screen: screen, w: window.innerWidth, h: window.innerHeight,
     scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight,
     boardSize: play ? getComputedStyle(play).getPropertyValue('--board-size') : '',
     railW: play ? getComputedStyle(play).getPropertyValue('--rail-w') : '',
     app: r(app), play: r(play), board: r(wrap), rail: r(rail), tray: r(tray), items: r(items)
    };
   },
   /* カオスドロップ（虹色）の演出を試し見 */
   chaosDemo: function (rarity) {
    var want = String(rarity || 'UR').toUpperCase();
    var pool = catItems('skin').filter(function (it) { return rarityOf(it) === want; });
    var base = pool[0] || catItems('skin')[0];
    chaosDropPerformance([{ cat: 'skin', item: base, isNew: true, dupCoin: 0 }], function () { /* デモ */ }, 0);
    return want;
   },
   /* セーブデータを減らさずにガチャ演出だけを再生（スクショ確認用） */
   playDemo: function (rarity, count, holdAtMs) {
    var old = document.getElementById('gfxDemo');
    if (old && old.remove) old.remove();
    var want = SEASON_LABELS[rarity] ? 'UR' : String(rarity || 'UR').toUpperCase();
    var pool = catItems('skin').filter(function (it) { return rarityOf(it) === want; });
    var base = pool[0] || catItems('skin')[0];
    var n = Math.max(1, Math.min(10, Number(count) || 1));
    var list = [];
    for (var i = 0; i < n; i++) {
     var it = (i === 0) ? base : catItems('skin')[(i * 3) % catItems('skin').length];
     list.push({ cat: 'skin', item: it, isNew: i % 3 === 0, dupCoin: 0 });
    }
    gachaPerformance(list, function () { /* デモなので何もしない */ }, Number(holdAtMs) || 0);
    var fxEl = document.querySelector('.gacha-fx.gfx');
    if (fxEl) fxEl.id = 'gfxDemo';
    return base ? base.name : '';
   },
   /* v44 検証用: 日替わりカップ・ゴースト対戦・アイコン効果オフの状態確認 */
   cupInfo: function () {
    return { today: cupToday(), loaded: cupState.loaded, loading: cupState.loading, error: cupState.error,
     date: cupState.date, mode: cupState.mode, me: cupState.me, rewards: cupState.rewards, ranking: cupState.ranking };
   },
   cupEnd: function (score) {
    if (!G || !G.cup) return 'not-cup';
    if (score != null) G.me.score = Number(score) || 0;
    var m = G.cup.mode;
    if (m === 'solo') soloGameOver();
    else if (m === 'chaos') chaosGameOver();
    else if (m === 'oneblock') oneBlockGameOver(false);
    else if (m === 'time') finishTimeAttack();
    else if (m === 'giant') giantGameOver();
    else if (m === 'reversal') reversalGameOver();
    return m;
   },
   endRun: function (score) {
    if (!G) return 'no-game';
    if (score != null) G.me.score = Number(score) || 0;
    var m = G.mode;
    if (m === 'ghost') { if (!G.ghostDone) { G.ghostDone = true; finishVersus(true, 'テスト終了'); } return m; }
    if (m === 'solo') soloGameOver();
    else if (m === 'chaos') chaosGameOver();
    else if (m === 'oneblock') oneBlockGameOver(false);
    else if (m === 'time') finishTimeAttack();
    else if (m === 'giant') giantGameOver();
    else if (m === 'reversal') reversalGameOver();
    return m;
   },
   gameInfo: function () {
    if (!G) return null;
    return { mode: G.mode, over: !!G.over, score: G.me ? G.me.score : 0,
     cup: G.cup ? G.cup.mode : null, cupInfo: G.cup || null,
     ghost: G.ghost ? { name: G.ghost.name, gid: G.ghost.gid, hasReplay: !!G.ghost.hasReplay } : null,
     oppScore: G.opp ? G.opp.score : null,
     ghostPlan: G.ghostPlan ? { isReplay: G.ghostPlan.isReplay, durationMs: G.ghostPlan.durationMs, finalScore: G.ghostPlan.finalScore, points: G.ghostPlan.points.length, events: G.ghostPlan.events.length, frames: G.ghostPlan.frames.length } : null,
     gadgetLeft: G.gadget ? G.gadget.left : null, gadgetDef: G.gadget && G.gadget.def ? G.gadget.def.name : null,
     ghostOppName: G.opp ? G.opp.name : null };
   },
   setScore: function (n) { if (G && G.me) G.me.score = Number(n) || 0; return G && G.me ? G.me.score : null; },
   ghostAdvance: function (ms) {
    if (!G || G.mode !== 'ghost' || !G.ghostPlan) return false;
    if (G.ghostStartAt == null) G.ghostStartAt = Date.now();
    G.ghostStartAt = Date.now() - (Number(ms) || 0);
    ghostTick();
    return true;
   },
   skinModsCheck: function (skinId) {
    var keep = P.equipped.skin;
    P.equipped.skin = skinId;
    var m = skinMods(false);
    P.equipped.skin = keep;
    return { scoreMul: m.scoreMul, coinMul: m.coinMul, junkCut: m.junkCut };
   },
   gadgetInfo: function () {
    return { charges: gadgetCharges() };
   }
  };
 } catch (e) { /* noop */ }
}

/* データが読めていないときの案内（黙って壊れないように、原因をはっきり見せる） */
function showDataError() {
 var root = document.getElementById('app') || document.body;
 if (!root) return;
 root.innerHTML = '<div class="card" style="margin:24px auto;max-width:560px">'+
  '<div style="font-size:20px;font-weight:800;margin-bottom:10px">データを読み込めなかったよ</div>'+
  '<div style="font-size:15px;line-height:1.7;font-weight:700">ブロックの形・ガチャ・フォントなどのデータが読み込めていないよ。ページを再読み込みしてみてね。何度も起きるようなら教えてね。</div>'+
  '<div style="margin-top:14px"><button class="btn blue" id="dataReloadBtn">再読み込み</button></div></div>';
 var btn = document.getElementById('dataReloadBtn');
 if (btn) btn.addEventListener('click', function () { try { location.reload(); } catch (e) { /* noop */ } });
}
/* ================= features.js 連携フック（window.BB_APP） =================
   追加機能モジュール（public/js/features.js）向けの最小限の窓口。
   - getProfile(): 現在のプロフィール（ライブ参照。書き換えたら save() を呼ぶこと）
   - save(): 保存（ローカル即時書込＋サーバー同期予約）
   - toast(msg, ms): プレーン文字列のトースト（HTMLはエスケープされる）
   - navigate(screen, params): 画面遷移（show と同じ引数）
   - addCurrency({coin, gem, itemId, itemCount}): 通貨・アイテム付与＋保存＋通貨UI更新
   - getScreen(): 現在の画面名 */
window.BB_APP = {
 getProfile: function () { return P; },
 getPlayerId: function () { return playerId || ''; },
 api: function (path, body) { return api(path, body); },
 save: function () { save(); flushSaveLocal(); },
 toast: function (msg, ms) { toast(esc(msg), ms); },
 navigate: function (name, params) { show(name, params || {}); },
 addCurrency: function (reward) {
  if (!P || !reward) return false;
  var coin = Math.max(0, Math.floor(Number(reward.coin) || 0));
  var gem = Math.max(0, Math.floor(Number(reward.gem) || 0));
  if (coin) { P.coins += coin; track('coinsEarned', coin); }
  if (gem) { P.gems += gem; track('gemsEarned', gem); }
  if (reward.itemId) {
   if (!P.items || typeof P.items !== 'object') P.items = {};
   var n = Math.max(1, Math.floor(Number(reward.itemCount) || 1));
   P.items[reward.itemId] = Number(P.items[reward.itemId] || 0) + n;
  }
  if (reward.tickets && typeof reward.tickets === 'object') {
   addTicketsToProfile(reward.tickets);
  }
  updateCurrencyUI();
  if (coin || gem) flashCurrency();
  save();
  return true;
 },
 addTickets: function (type, n) {
  var out = {};
  out[type === 'rare' ? 'rare' : 'normal'] = Math.max(0, Math.floor(Number(n) || 0));
  addTicketsToProfile(out);
  save();
  return true;
 },
 getTickets: function () {
  return { normal: ticketsOf('normal'), rare: ticketsOf('rare') };
 },
 getTodayEvent: function () {
  var ev = todaysEvent();
  return {
   name: ev.name || '今日のイベント', names: arr(ev.names), desc: ev.desc || '', themeLabel: ev.themeLabel || '',
   scoreMul: Number(ev.scoreMul || 1), coinMul: Number(ev.coinMul || 1),
   gachaDiscount: 0, gemGift: Number(ev.gemGift || 0),
   gemClaimed: !!(ev.gemGift > 0 && P && P.eventClaimed && P.eventClaimed['gemGift:' + todayStr()])
  };
 },
 claimEventGift: function () {
  var ev = todaysEvent();
  var key = 'gemGift:' + todayStr();
  if (ev.gemGift > 0 && P && !P.eventClaimed[key]) {
   P.eventClaimed[key] = true;
   P.gems += ev.gemGift;
   track('gemsEarned', ev.gemGift);
   updateCurrencyUI();
   flashCurrency();
   save();
   return { claimed: true, gem: ev.gemGift, name: ev.name || '今日のイベント' };
  }
  return { claimed: false, gem: 0, name: ev.name || '今日のイベント' };
 },
 getScreen: function () { return screen; },
 refreshMissions: function () { try { if (screen === 'missions') show('missions'); syncHeaderHUD(); if (typeof updateNavBadges === 'function') updateNavBadges(); syncMobileTabbar(); } catch (eRm) { /* noop */ } },
 startGame: function (mode, opts) { startGame(mode, opts || {}); return true; },
 getGameBoard: function () { try { return (typeof activeSide === 'function' && G) ? activeSide().board.slice() : null; } catch (e) { return null; } },
 getGameInfo: function () { try { return (typeof G === 'object' && G) ? { mode: G.mode, over: !!G.over, score: activeSide().score, combo: activeSide().combo, size: G.size || 8 } : null; } catch (e) { return null; } },
 /* v45 */
 nearestQuestsHTML: function () { try { return nearestQuestCardsHTML(); } catch (e) { return ''; } },
 addCharQuest: function (skinId) { try { return addCharQuest(skinId); } catch (e) { return false; } },
 fullResetLocalState: function () { try { fullResetLocalState(); } catch (e) { /* noop */ } },
 syncHeaderHUD: function () { try { syncHeaderHUD(); } catch (e) { /* noop */ } },
 /* v51: 図鑑完成率の節目報酬（無料10連ガチャ） */
 runCollectionMilestoneGacha: function (pct, bannerId, pulls, isLastPart) { try { return runCollectionMilestoneGacha(pct, bannerId, pulls, isLastPart); } catch (e) { return false; } }
};
function boot() {
 document.title = 'ブラストパズル';
 try { registerPwa(); v29RemeasureViewport(); installViewportGuard(); } catch (ePwa) { /* noop */ }
 /* data.js が読めていないと、ガチャが「準備中」・ブロックが1マスだけ・
    フォントが欠ける、といった原因の分かりにくい壊れ方をする。
    別スクリプトとして後から来たデータはここで拾い直し、それでも
    欠けているときは、はっきり分かる画面を出す。 */
 if (window.BB_DATA && D !== window.BB_DATA) { D = window.BB_DATA; buildItemMaps(); }
 if (!D.SHAPES || !arr(D.GACHA_BANNERS).length) {
  try { console.error('[ブラストパズル] データ未読込', { shapes: !!D.SHAPES, banners: arr(D.GACHA_BANNERS).length, keys: Object.keys(D || {}).length }); } catch (e) { /* noop */ }
  showDataError();
  return;
 }
 installUiSounds();
 /* ローカル先行描画: localStorage のセーブで即ホームを出し、
    サーバー照合はバックグラウンドで進める（遅い回線でも読み込み中で止まらない） */
 loadLocalProfile();
 /* v48: 初回プレイ（セーブなし）には「アップデートのお知らせ」を出さず、既読として記録する */
 if (!hadSavedProfileAtBoot) markUpdateSeen((APP_CHANGELOG[0] || {}).ver);
 if (!seasonOverride && P.settings && P.settings.seasonPreview && SEASON_LABELS[P.settings.seasonPreview]) {
  seasonOverride = P.settings.seasonPreview;
 }
 applySeasonData();
 ensureMissions();
 applyEquipped();
 applyVisualSettings();
 show('home');
 /* v51: 先払い済み（cranePaid）のままタブを閉じた・再読み込みした場合は、起動した瞬間に全画面クレーンから即再開 */
 if (P && P.cranePaid) { try { resumeCraneOnBoot(); } catch (eCrR) { /* noop */ } }
 /* 名前未設定ならサーバー応答を待たずに名前モーダルを出す（必須フローは維持）。
    サーバー側に名前があった場合は、入力が空のときだけ自動で閉じる。 */
 var bootNameModal = false;
 if (nameNeedsSetup()) {
  bootNameModal = true;
  setTimeout(function () {
   if (nameNeedsSetup() && !$('#modalRoot').innerHTML) openNameModal(true);
  }, 320);
 }
 loadProfile().then(function () {
  if (!seasonOverride && P.settings && P.settings.seasonPreview && SEASON_LABELS[P.settings.seasonPreview]) {
   seasonOverride = P.settings.seasonPreview;
  }
  applySeasonData();
  ensureMissions();
  applyEquipped();
  applyVisualSettings();
  /* サーバー側に名前があったら、先行表示した名前モーダルを閉じる（入力中は閉じない） */
  if (bootNameModal && !nameNeedsSetup()) {
   var nameInp = document.getElementById('forceNameInput');
   if (nameInp && !String(nameInp.value || '').trim()) closeModal(true);
   bootNameModal = false;
  }
  var modalOpen = !!$('#modalRoot').innerHTML;
  if (screen === 'home' && !modalOpen) {
   /* ホームに留まっている場合だけ、サーバープロフィールで描き直す。
      すでに遊び始めている・別画面にいる場合は引き戻さない。 */
   show('home');
  } else {
   updateCurrencyUI();
  }
  if (inviteCode && screen === 'home' && !$('#modalRoot').innerHTML) {
   setTimeout(function () {
    if (screen !== 'home') return;
    if (featureUnlocked('online')) onlineToggle.on = true;
    toast('招待コード「'+ esc(inviteCode) + '」を入力したよ。参加を押してね', 3200);
    show('home');
   }, 400);
  }
  if (nameNeedsSetup()) {
   if (!bootNameModal) setTimeout(function () { if (!$('#modalRoot').innerHTML) openNameModal(true); }, 320);
  } else if (screen === 'home' && !$('#modalRoot').innerHTML) {
   /* リロード・回線切れから戻ったときは、進行中のオンライン対戦に自動で戻る。
      すでに別画面で遊び始めている場合は割り込まない（次回起動時に復帰する）。
      v48: 既存プレイヤーには、まずアップデートのお知らせを1回だけ出してから
      デイリーボーナスへ進める（モーダルが重ならないよう順番に出す）。 */
   resumeOnlineFromStorage();
   checkUpdateNotice(function () { checkDailyBonus(); });
  }
 }).catch(function () {
  if (!P) P = mergeProfile(null);
  applyEquipped();
  if (screen === 'home' && !$('#modalRoot').innerHTML) show('home');
 });
}
/* トーストの位置は画面サイズ・スクロールでもヘッダーの下へ合わせ直す */
window.addEventListener('resize', function () { syncToastPosition(); });
window.addEventListener('scroll', function () { syncToastPosition(); }, { passive: true });
/* v37: タブ重複ロックの判定を待ってからゲームを初期化する（2つ目のタブは初期化しない） */
function bbStartApp() {
 if (window.BB_TAB_LOCK && typeof window.BB_TAB_LOCK.whenReady === 'function') {
  window.BB_TAB_LOCK.whenReady(function (active) { if (active) boot(); });
 } else boot();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bbStartApp);
else bbStartApp();
})();
