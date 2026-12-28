// build-gas.mjs — GAS自動更新用単一HTML（public/gas-bundle.html）生成
//
// projects/block-blast-gas/build/build_gas.py の Node 移植版（依存ゼロ・Node標準ライブラリのみ）。
// やっていること:
//   1. public/index.html の CSS 6本（style -> features -> buropasu -> modes2 -> polish -> anim）と
//      JS 11本（data -> audio -> engine -> icons -> tickets -> app -> anim -> features -> buropasu -> modes2 -> gacha-fx）
//      を、.min ではなく元ソースのまま同期インライン化する（GAS iframe 内で確実に動かすため遅延読込は使わない）。
//   2. app.js に GAS 版の差し替えパッチを当てる:
//        - api() / apiCall(): fetch('/api/...') を google.script.run 経由の apiCall(method, path, body, timeoutMs) へ
//          （serverNow / serverRecvAt を NTP 式の noteServerTime() に渡す処理も含む）
//        - 招待コード: google.script.url.getLocation と location.search の両方を見る＋公開URLで招待リンクを組み立てる
//        - 動的ファビコン: iframe で変えられなくても落ちないよう try/catch
//        - クリップボード: execCommand('copy') のフォールバック
//        - 起動時: probeAppAndInvite() を呼び、結果で招待コードを反映
//   3. Apps Script の HtmlService が配信時にインラインJSのコメントを落とす問題に合わせ、
//      こちらで先にコメントを除去（改行は残す）してから構文チェックする。
//   4. <base target="_top"> と GAS 版注記を入れ、manifest / apple-touch-icon の PWA リンクを外す。
//   5. 出力が build_gas.py の生成物とバイト一致することを確認済み（v55時点）。
//
// 使い方: node scripts/build-gas.mjs [--out <path>] [--gas-out <path>]
//   既定の出力: public/gas-bundle.html
//   --gas-out を渡すと projects/block-blast-gas/index.html 相当にも書き出す（ローカル作業用）。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');

// v55: CSS のカスケード順: style -> features -> buropasu -> modes2 -> polish -> anim
const CSS_FILES = ['style.css', 'features.css', 'buropasu.css', 'modes2.css', 'polish.css', 'anim.css'];
// JS の読込順: data -> audio -> engine -> icons -> tickets -> app -> anim -> (遅延) features -> buropasu -> modes2 -> gacha-fx
const SYNC_JS = ['data.js', 'audio.js', 'engine.js', 'icons.js', 'tickets.js', 'app.js', 'anim.js'];
const LAZY_JS = ['features.js', 'buropasu.js', 'modes2.js', 'gacha-fx.js'];
const JS_FILES = SYNC_JS.concat(LAZY_JS);

const HEAD_COMMENT =
  '<!-- ブラストパズル (Google Apps Script 版 v55) — Cloudflare /gas-bundle.html 経由で配信する単一HTML。\n' +
  '     CSS (style/features/buropasu/modes2/polish/anim) と js/*.js を同期インライン化し、通信だけ google.script.run 経由に差し替えている。\n' +
  '     build/build_gas.py で再生成できる。 -->\n';

/* --------------------------------------------------------------- 置換ヘルパ */

function replaceOnce(text, oldStr, newStr, label) {
  const parts = text.split(oldStr);
  const count = parts.length - 1;
  if (count !== 1) {
    throw new Error(`[build] ${label}: 置換対象が ${count} 個（1個であるべき）`);
  }
  return parts.join(newStr);
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceRegex(text, patternSrc, newStr, label) {
  const re = new RegExp(patternSrc, 'gs');
  const matches = Array.from(text.matchAll(re));
  if (matches.length !== 1) {
    throw new Error(`[build] ${label}: 正規表現の一致が ${matches.length} 個（1個であるべき）`);
  }
  const m = matches[0];
  return text.slice(0, m.index) + newStr + text.slice(m.index + m[0].length);
}

/* --------------------------------------------------------------- app.js の差し替え */

const API_BLOCK = `/* ---- 通信: GAS は google.script.run 経由（/api/* を Code.gs の gasApi に渡す） ---- */
var APP_BASE_URL = '';        /* GASの公開URL（招待リンクの組み立て用。/api/appinfo で取得） */
var GAS_MAX_INFLIGHT = 6;     /* 同時実行の上限（GASの同時実行数対策） */
var gasInflight = 0;
var gasWaiting = [];
function gasSlot(fn) {
 if (gasInflight < GAS_MAX_INFLIGHT) { gasInflight++; fn(); return; }
 gasWaiting.push(fn);
}
function gasSlotFree() {
 if (gasInflight > 0) gasInflight--;
 var next = gasWaiting.shift();
 if (next) { gasInflight++; next(); }
}
/* '/api/room/poll?a=1' のようなパスを pathname と query に分ける */
function parseApiPath(path) {
 var s = String(path || '');
 var qi = s.indexOf('?');
 var q = {};
 if (qi >= 0) {
  var parts = s.slice(qi + 1).split('&');
  for (var i = 0; i < parts.length; i++) {
   if (!parts[i]) continue;
   var eq = parts[i].indexOf('=');
   var k = eq >= 0 ? parts[i].slice(0, eq) : parts[i];
   var v = eq >= 0 ? parts[i].slice(eq + 1) : '';
   try { q[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { q[k] = v; }
  }
 }
 return { pathname: qi >= 0 ? s.slice(0, qi) : s, query: q };
}
/* GAS以外（静的ホスティング等）で開いたときだけ使う従来のfetch経路 */
function apiFetchFallback(method, path, body) {
 var sentAt = Date.now();
 var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
 var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 15000) : null;
 var hdr = { 'Content-Type': 'application/json'};
 return fetch(path, {
  method: method,
  headers: hdr,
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
   if (json && json.serverNow && typeof noteServerTime === 'function') {
    try { noteServerTime(json.serverNow, sentAt, json.serverRecvAt); } catch (eNt) { /* noop */ }
   }
   return json;
  });
 }, function (e) { if (timer) clearTimeout(timer); throw e; });
}
/* Code.gs の単一エントリ gasApi(reqJson) を呼ぶ。返り値は {"status":200,"body":{...}} のJSON文字列。 */
function apiCall(method, path, body, timeoutMs) {
 if (location.protocol === 'file:') return Promise.reject(new Error('offline'));
 var sentAt = Date.now();
 var m = String(method || 'GET').toUpperCase();
 var parsed = parseApiPath(path);
 var qs = [];
 Object.keys(parsed.query).forEach(function (k) {
  qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(parsed.query[k]));
 });
 var fullPath = parsed.pathname + (qs.length ? '?' + qs.join('&') : '');
 var gs = (typeof google !== 'undefined' && google.script && google.script.run) ? google.script.run : null;
 if (!gs) return apiFetchFallback(m, path, body);
 var payload = JSON.stringify({ method: m, path: fullPath, body: body === undefined ? {} : body });
 return new Promise(function (resolve, reject) {
  var settled = false;
  var acquired = false;
  var timer = setTimeout(function () {
   if (settled) return;
   settled = true;
   if (acquired) { acquired = false; gasSlotFree(); }
   var terr = new Error('timeout');
   terr.status = 0;
   reject(terr);
  }, Number(timeoutMs) > 0 ? Number(timeoutMs) : 20000);
  function settle(ok, value) {
   if (settled) return;
   settled = true;
   clearTimeout(timer);
   if (acquired) { acquired = false; gasSlotFree(); }
   if (ok) resolve(value); else reject(value);
  }
  function netErr(message) {
   var e = new Error(message);
   e.status = 0;
   return e;
  }
  gasSlot(function () {
   acquired = true;
   if (settled) { acquired = false; gasSlotFree(); return; }
   try {
    gs.withSuccessHandler(function (out) {
     var envelope = out;
     if (typeof envelope === 'string') {
      try { envelope = JSON.parse(envelope); } catch (e) { settle(false, netErr('bad json')); return; }
     }
     if (!envelope || typeof envelope !== 'object') { settle(false, netErr('bad response')); return; }
     var json = envelope.body || {};
     var status = Number(envelope.status || 200);
     if (status < 200 || status >= 300 || json.ok === false) {
      var err = new Error(json.error || ('HTTP '+ status));
      err.status = status; err.json = json;
      settle(false, err);
      return;
     }
     if (json && json.serverNow && typeof noteServerTime === 'function') {
      try { noteServerTime(json.serverNow, sentAt, json.serverRecvAt); } catch (eNt) { /* noop */ }
     }
     settle(true, json);
    }).withFailureHandler(function (err) {
     settle(false, netErr((err && err.message) ? err.message : '通信エラー'));
    }).gasApi(payload);
   } catch (e) {
    settle(false, netErr((e && e.message) ? e.message : '通信エラー'));
   }
  });
 });
}
function api(path, body, timeoutMs) {
 if (typeof tabLockBlocked === 'function' ? tabLockBlocked() : false) return Promise.reject(new Error('tab-blocked'));
 return apiCall(body === undefined ? 'GET': 'POST', path, body === undefined ? undefined : body, timeoutMs);
}`;

const INVITE_BLOCK = `function inviteCodeFromURL() {
 try {
  var m = /[?&]code=([A-Za-z0-9]{6})/.exec(location.search || '');
  return m ? m[1].toUpperCase() : '';
 } catch (e) { return ''; }
}
var inviteCode = inviteCodeFromURL();
/* GASのiframe内では location.search が空のことがあるため、
   google.script.url.getLocation でも ?code= を探す（両方をフォールバックで見る）。
   あわせて公開URL（/api/appinfo）を取って招待リンクを組み立てられるようにする。 */
function probeAppAndInvite() {
 var info = apiCall('GET', '/api/appinfo').then(function (res) {
  if (res && res.url) {
   APP_BASE_URL = String(res.url).replace(/[?#].*$/, '');
  }
  return true;
 }).catch(function () { return false; });
 var codeProbe = new Promise(function (resolve) {
  var done = false;
  function finish(code) {
   if (done) return;
   done = true;
   var c = String(code || '').trim().toUpperCase();
   resolve(/^[A-Za-z0-9]{6}$/.test(c) ? c : '');
  }
  var gs = (typeof google !== 'undefined' && google.script && google.script.url) ? google.script.url : null;
  if (!gs || typeof gs.getLocation !== 'function') { finish(inviteCodeFromURL()); return; }
  try {
   gs.getLocation(function (loc) {
    var code = '';
    try {
     if (loc && loc.parameters && loc.parameters.code) {
      var arr = loc.parameters.code;
      code = String(Array.isArray(arr) ? (arr[0] || '') : arr);
     } else if (loc && loc.parameter && loc.parameter.code) {
      code = String(loc.parameter.code);
     }
    } catch (e) { code = ''; }
    finish(code);
   });
  } catch (e) {
   finish(inviteCodeFromURL());
   return;
  }
  setTimeout(function () { finish(inviteCodeFromURL()); }, 2000);
 });
 return Promise.all([info, codeProbe]).then(function (r) { return r[1]; });
}`;

const FAVICON_BLOCK = `function applyFavicon() {
 try {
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
 } catch (e) {
  /* GASのiframe内では親タブのファビコンを変えられないことがある（落とさない） */
 }
}`;

const COPY_BLOCK = `function copyText(text, label) {
 function done() { toast(label + 'をコピーしたよ'); }
 function legacyCopy() {
  try {
   var ta = document.createElement('textarea');
   ta.value = text;
   ta.setAttribute('readonly', 'readonly');
   ta.style.position = 'fixed';
   ta.style.top = '-1000px';
   ta.style.opacity = '0';
   document.body.appendChild(ta);
   ta.select();
   try { ta.setSelectionRange(0, ta.value.length); } catch (e) { /* noop */ }
   var ok = false;
   try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
   if (ta.parentNode) ta.parentNode.removeChild(ta);
   if (ok) { done(); return true; }
  } catch (e3) { /* noop */ }
  return false;
 }
 if (navigator.clipboard && navigator.clipboard.writeText) {
  navigator.clipboard.writeText(text).then(done).catch(function () {
   if (!legacyCopy()) toast(label + '：'+ text);
  });
 } else if (!legacyCopy()) {
  toast(label + '：'+ text);
 }
}`;

const INVITE_URL_OLD = `function inviteURL(code) {
 if (!code) return '';
 var base = location.origin + location.pathname;
 return base + '?code=' + encodeURIComponent(code);
}`;

const INVITE_URL_NEW = `function inviteURL(code) {
 if (!code) return '';
 var base = APP_BASE_URL || (location.origin + location.pathname);
 base = String(base).replace(/[?#].*$/, '');
 return base + '?code=' + encodeURIComponent(code);
}`;

const BOOT_OLD = ` applySeasonData();
 ensureMissions();
 applyEquipped();
 applyVisualSettings();
 show('home');
 /* v51: 先払い済み（cranePaid）のままタブを閉じた・再読み込みした場合は、起動した瞬間に全画面クレーンから即再開 */
 if (P && P.cranePaid) { try { resumeCraneOnBoot(); } catch (eCrR) { /* noop */ } }
 /* 名前未設定ならサーバー応答を待たずに名前モーダルを出す（必須フローは維持）。`;

const BOOT_NEW = ` applySeasonData();
 ensureMissions();
 applyEquipped();
 applyVisualSettings();
 show('home');
 var urlProbe = probeAppAndInvite();
 /* v51: 先払い済み（cranePaid）のままタブを閉じた・再読み込みした場合は、起動した瞬間に全画面クレーンから即再開 */
 if (P && P.cranePaid) { try { resumeCraneOnBoot(); } catch (eCrR) { /* noop */ } }
 /* 名前未設定ならサーバー応答を待たずに名前モーダルを出す（必須フローは維持）。`;

const INV_OLD = `  if (inviteCode && screen === 'home' && !$('#modalRoot').innerHTML) {
   setTimeout(function () {
    if (screen !== 'home') return;
    if (featureUnlocked('online')) onlineToggle.on = true;
    toast('招待コード「'+ esc(inviteCode) + '」を入力したよ。参加を押してね', 3200);
    show('home');
   }, 400);
  }
`;

const INV_NEW = `  urlProbe.then(function (code) {
   if (!code) return;
   inviteCode = code;
   if (!(screen === 'home' && !$('#modalRoot').innerHTML)) return;
   setTimeout(function () {
    if (screen !== 'home') return;
    if (featureUnlocked('online')) onlineToggle.on = true;
    toast('招待コード「'+ esc(inviteCode) + '」を入力したよ。参加を押してね', 3200);
    show('home');
   }, 400);
  });
`;

function patchApp(js) {
  // 1. api() 本体を GAS 経路へ差し替え
  js = replaceRegex(js, 'function api\\(path, body(?:, timeoutMs)?\\) \\{\\n.*?\\n\\}\\n', API_BLOCK + '\n', 'api() の差し替え');
  // 2. 招待コードの取得（location.search + google.script.url.getLocation）
  js = replaceOnce(js, `function inviteCodeFromURL() {
 try {
  var m = /[?&]code=([A-Za-z0-9]{6})/.exec(location.search || '');
  return m ? m[1].toUpperCase() : '';
 } catch (e) { return ''; }
}
var inviteCode = inviteCodeFromURL();
`, INVITE_BLOCK + '\n', 'inviteCodeFromURL の差し替え');
  // 3. 招待URLを公開URLから組み立てる
  js = replaceOnce(js, INVITE_URL_OLD, INVITE_URL_NEW, 'inviteURL の差し替え');
  // 4. 動的ファビコン
  js = replaceRegex(js, 'function applyFavicon\\(\\) \\{\\n.*?\\n\\}\\n', FAVICON_BLOCK + '\n', 'applyFavicon の差し替え');
  // 5. クリップボード
  js = replaceRegex(js, 'function copyText\\(text, label\\) \\{\\n.*?\\n\\}\\n', COPY_BLOCK + '\n', 'copyText の差し替え');
  // 6. 起動時にURL（招待コード・公開URL）を調べる（v46: パニック復帰は廃止）
  js = replaceOnce(js, BOOT_OLD, BOOT_NEW, 'boot の urlProbe 追加');
  js = replaceOnce(js, INV_OLD, INV_NEW, 'boot の招待コード処理');
  return js;
}

/* --------------------------------------------------------------- JS コメント除去（esprima 相当） */

const REGEX_ALLOWED_KEYWORDS = new Set([
  'return', 'typeof', 'case', 'in', 'of', 'new', 'delete', 'void',
  'instanceof', 'yield', 'await', 'do', 'else', 'throw',
]);

function isIdStart(ch) {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}
function isIdChar(ch) {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function scanStringEnd(src, start) {
  const quote = src[start];
  let i = start + 1;
  while (i < src.length) {
    if (src[i] === '\\') { i += 2; continue; }
    if (src[i] === quote) return i + 1;
    if (src[i] === '\n') return i;
    i++;
  }
  return i;
}

// テンプレートリテラル全体（${...} の入れ子含む）を読み切って終端位置を返す
function scanTemplateEnd(src, start) {
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '`') return i + 1;
    if (ch === '$' && src[i + 1] === '{') { i = scanTemplateExprEnd(src, i + 2); continue; }
    i++;
  }
  return i;
}
function scanTemplateExprEnd(src, start) {
  let i = start;
  let depth = 1;
  while (i < src.length && depth > 0) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === "'" || ch === '"') { i = scanStringEnd(src, i); continue; }
    else if (ch === '`') { i = scanTemplateEnd(src, i); continue; }
    else if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    } else if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    i++;
  }
  return i;
}

function scanRegexEnd(src, start) {
  let i = start + 1;
  let inClass = false;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      i++;
      while (i < src.length && /[a-z]/i.test(src[i])) i++;
      return i;
    } else if (ch === '\n') return i;
    i++;
  }
  return i;
}

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '>>>', '**',
];

function regexAllowedAfter(prev) {
  if (!prev) return true;
  if (prev.type === 'name') return REGEX_ALLOWED_KEYWORDS.has(prev.value);
  if (prev.type === 'number' || prev.type === 'string' || prev.type === 'template' || prev.type === 'regex') return false;
  return ![')', ']', '}', '++', '--'].includes(prev.value);
}

// コメントのスパン [start, end) を全部集める（esprima.tokenize(comment:true) と同じ考え方）
function collectCommentSpans(src) {
  const spans = [];
  let i = 0;
  let prev = null;
  while (i < src.length) {
    const ch = src[i];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\u00a0' || ch === '\uFEFF') { i++; continue; }
    if (ch === '\n' || ch === '\u2028' || ch === '\u2029') { i++; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      const start = i;
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r' && src[i] !== '\u2028' && src[i] !== '\u2029') i++;
      spans.push([start, i]);
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const start = i;
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? src.length : end + 2;
      spans.push([start, i]);
      continue;
    }
    let type;
    let end;
    if (ch === "'" || ch === '"') { type = 'string'; end = scanStringEnd(src, i); }
    else if (ch === '`') { type = 'template'; end = scanTemplateEnd(src, i); }
    else if (ch === '/' && regexAllowedAfter(prev)) { type = 'regex'; end = scanRegexEnd(src, i); }
    else if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      type = 'number';
      end = i;
      while (end < src.length && /[0-9A-Za-z._]/.test(src[end])) {
        if ((src[end] === 'e' || src[end] === 'E') && (src[end + 1] === '+' || src[end + 1] === '-')) end++;
        end++;
      }
    } else if (isIdStart(ch)) {
      type = 'name';
      end = i + 1;
      while (end < src.length && isIdChar(src[end])) end++;
    } else {
      type = 'punct';
      const matched = PUNCTUATORS.find((p) => src.startsWith(p, i));
      end = i + (matched ? matched.length : 1);
    }
    prev = { type, value: src.slice(i, end) };
    i = end;
  }
  return spans;
}

function stripJsComments(src) {
  const spans = collectCommentSpans(src);
  if (!spans.length) return { src, removed: 0 };
  let out = '';
  let prevEnd = 0;
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    out += src.slice(prevEnd, start);
    const body = src.slice(start, end);
    let nl = 0;
    for (let k = 0; k < body.length; k++) if (body[k] === '\n') nl++;
    out += '\n'.repeat(nl);
    prevEnd = end;
  }
  out += src.slice(prevEnd);
  return { src: out, removed: spans.length };
}

function checkJs(label, src) {
  try {
    new vm.Script(src, { filename: label });
  } catch (err) {
    throw new Error(`[build] ${label}: 構文エラー ${err && err.message ? err.message : err}`);
  }
}

/* --------------------------------------------------------------- HTML 組み立て */

function styleBlock(name, css) {
  return '<style>\n' + css.replace(/\s+$/, '') + '\n</style>';
}

function scriptBlock(name, js) {
  return '<script>\n/* ===== ' + name + ' ===== */\n' + js.replace(/\s+$/, '') + '\n</script>';
}

export function buildGasBundle(readFile = (rel) => readFileSync(join(pub, rel), 'utf8')) {
  let html = readFile('index.html');
  const cssMap = {};
  for (const name of CSS_FILES) {
    cssMap[name] = readFile(name);
    if (cssMap[name].toLowerCase().includes('</style')) {
      throw new Error(`[build] ${name} に </style が含まれていてインライン化できません`);
    }
  }
  const scripts = {};
  for (const name of JS_FILES) {
    scripts[name] = readFile(join('js', name));
    if (scripts[name].toLowerCase().includes('</script')) {
      throw new Error(`[build] ${name} に </script が含まれていてインライン化できません`);
    }
  }

  scripts['app.js'] = patchApp(scripts['app.js']);

  // 配信側（Apps Script）と同じ状態にするため、先にコメントを落として検証する
  for (const name of JS_FILES) {
    const before = scripts[name];
    const { src: stripped, removed } = stripJsComments(before);
    checkJs(name, stripped);
    scripts[name] = stripped;
    console.log(`[build] ${name}: コメント ${removed} 個を除去（${before.length} → ${stripped.length} 文字）`);
  }

  // 生成物であることの注記と <base target="_top">（GASのiframe内でリンクをtopで開く）
  html = replaceOnce(html, '<html lang="ja">\n<head>\n', '<html lang="ja">\n<head>\n' + HEAD_COMMENT, 'HTMLヘッダ注記');
  // GAS の iframe では PWA 用のマニフェスト・アイコンは使えないので外す
  html = replaceOnce(
    html,
    '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icon-180.png">\n',
    '',
    'PWAリンクの削除',
  );
  html = replaceOnce(html, '<meta charset="UTF-8">\n', '<meta charset="UTF-8">\n<base target="_top">\n', 'base target=_top');

  // CSS をインライン化（カスケード順 style -> features -> buropasu -> modes2 -> polish -> anim）
  html = replaceRegex(
    html,
    '<link rel="stylesheet" href="style(?:\\.min)?\\.css(?:\\?[^"]*)?">',
    styleBlock('style.css', cssMap['style.css']),
    'style.css のインライン化',
  );
  html = replaceRegex(
    html,
    '<link rel="stylesheet" id="polishCss" href="polish(?:\\.min)?\\.css(?:\\?[^"]*)?">',
    ['features.css', 'buropasu.css', 'modes2.css', 'polish.css'].map((n) => styleBlock(n, cssMap[n])).join('\n'),
    'features/buropasu/modes2/polish CSS のインライン化',
  );
  html = replaceRegex(
    html,
    '<link rel="stylesheet" href="anim(?:\\.min)?\\.css(?:\\?[^"]*)?">',
    styleBlock('anim.css', cssMap['anim.css']),
    'anim.css のインライン化',
  );

  // 同期読込のコア JS を順番どおりインライン化（?v=v55 などのバージョンクエリ付きも受け付ける）
  for (const name of SYNC_JS) {
    html = replaceRegex(
      html,
      '<script src="js/' + escapeRegExp(name.slice(0, -3)) + '(?:\\.min)?\\.js(?:\\?[^"]*)?"></script>',
      scriptBlock(name, scripts[name]),
      name + ' のインライン化',
    );
  }
  // v55 の遅延読込スクリプト（features/buropasu/modes2/gacha-fx）の場所に、同じ4本を同期スクリプトとしてインライン化
  html = replaceRegex(
    html,
    '<script>\\n/\\* v55: 追加モジュール.*?\\n</script>\\n',
    LAZY_JS.map((n) => scriptBlock(n, scripts[n])).join('\n') + '\n',
    'v55 遅延読込の同期インライン化',
  );

  const leftover = html.match(/(?:src|href)="(?:js\/|[^"]*\.min\.(?:js|css))/g);
  if (leftover) {
    throw new Error('[build] インライン化されず残った参照があります: ' + JSON.stringify(leftover.slice(0, 5)));
  }
  const countOcc = (hay, needle) => hay.split(needle).length - 1;
  const nStyle = countOcc(html, '<style>');
  const nScript = countOcc(html, '<script>');
  if (nStyle !== CSS_FILES.length || nScript !== JS_FILES.length) {
    throw new Error(`[build] ブロック数が想定と違います: style=${nStyle} (expected ${CSS_FILES.length}) script=${nScript} (expected ${JS_FILES.length})`);
  }
  return html;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argVal = (flag) => {
    const i = process.argv.indexOf(flag);
    return i >= 0 ? process.argv[i + 1] : null;
  };
  const out = argVal('--out') || join(pub, 'gas-bundle.html');
  const gasOut = argVal('--gas-out');
  const bundle = buildGasBundle();
  writeFileSync(out, bundle);
  console.log(`[build] wrote ${out} (${Buffer.byteLength(bundle)} bytes)`);
  if (gasOut) {
    writeFileSync(gasOut, bundle);
    console.log(`[build] wrote ${gasOut} (${Buffer.byteLength(bundle)} bytes)`);
  }
}
