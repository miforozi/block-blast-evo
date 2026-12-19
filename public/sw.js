/* Goblockogle Service Worker (v34)
   方針:
   ・HTML / CSS / JS（アプリ本体）は「ネットワーク優先・オフライン時だけキャッシュ」。
     ネットワーク取得は cache:'no-store' で HTTP キャッシュも飛ばし、常に最新を取る。
     成功したら同じキャッシュ名（goblokogle-v34）へ保存し、オフライン時の控えにする。
   ・キャッシュ名にバージョンを持ち、古いキャッシュは activate で全削除する。
   ・index.html は ?v=v34 付きの CSS/JS を読み込むので、古い CSS/JS が
     HTTP キャッシュ／SW キャッシュに残っていても新しいURLで必ず取り直しになる。
   ・オフライン時のキャッシュ照合は ignoreSearch で ?v= の有無を問わず探す。 */
var SW_VERSION = 'v34';
var CACHE_NAME = 'goblokogle-' + SW_VERSION;
var CORE_ASSETS = [
  './',
  './index.html',
  './style.css',
  './manifest.webmanifest',
  './js/data.js',
  './js/audio.js',
  './js/engine.js',
  './js/icons.js',
  './js/app.js',
  './icon-192.png',
  './icon-512.png',
  './icon.svg'
];

/* アプリ本体（HTML/CSS/JS）かどうか。これらは必ずネットワーク優先 */
function isAppShellAsset(url) {
  var p = url.pathname || '';
  if (p === '/' || p === '/index.html' || p.charAt(p.length - 1) === '/') return true;
  if (/\.html?$/i.test(p)) return true;
  if (/\.(css|js)$/i.test(p)) return true;
  if (/\.webmanifest$/i.test(p)) return true;
  return false;
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(CORE_ASSETS.map(function (url) {
        return cache.add(new Request(url, { cache: 'reload' })).catch(function () { /* 1つ失敗しても続行 */ });
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        if (k !== CACHE_NAME) return caches.delete(k);
        return Promise.resolve();
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function offlineFallback(req) {
  return caches.match(req, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    if (req.mode === 'navigate') return caches.match('./index.html');
    return new Response('', { status: 504, statusText: 'offline' });
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') === 0) return;

  if (isAppShellAsset(url)) {
    /* HTML/CSS/JS はネットワーク優先（オフライン時のみキャッシュ） */
    event.respondWith(
      fetch(req, { cache: 'no-store' }).then(function (res) {
        if (res && res.ok && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { return cache.put(req, copy); }).catch(function () {});
        }
        return res;
      }).catch(function () { return offlineFallback(req); })
    );
    return;
  }

  /* 画像などその他もネットワーク優先（従来どおり）。オフライン時はキャッシュ */
  event.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && res.type === 'basic') {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (cache) { return cache.put(req, copy); }).catch(function () {});
      }
      return res;
    }).catch(function () { return offlineFallback(req); })
  );
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
