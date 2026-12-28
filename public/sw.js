/* ブラストパズル Service Worker (v51)
   方針:
   ・?v= 付き CSS/JS（バージョンで内容が固定されるアセット）は cache-first。
     バージョンが上がれば URL が変わるので、古い内容を掴む心配がない。
     再訪時の再取得（最大約1.4MB）をなくすのが目的。
   ・HTML は network-first ＋ 2.5秒タイムアウト。遅い・固まった回線では
     キャッシュ済みHTMLで即起動し、ネットワーク取得は裏でキャッシュを更新する。
   ・画像・manifest 等は stale-while-revalidate（キャッシュ即返し＋裏で更新）。
   ・キャッシュ名にバージョンを持ち、古いキャッシュは activate で全削除する。
   ・プリキャッシュは index.html 1回だけ（./ との二重登録はしない）。
     アイコンは manifest / apple-touch-icon が参照する分をすべて含める。 */
var SW_VERSION = 'v51';
var CACHE_NAME = 'blastpuzzle-' + SW_VERSION;
var HTML_TIMEOUT_MS = 2500;
var RUNTIME_CACHE_LIMIT = 80;

function versioned(path) { return path + '?v=' + SW_VERSION; }

var CORE_ASSETS = [
  './index.html',
  versioned('./style.css'),
  versioned('./features.css'),
  versioned('./buropasu.css'),
  versioned('./modes2.css'),
  versioned('./polish.css'),
  './manifest.webmanifest',
  versioned('./js/data.js'),
  versioned('./js/audio.js'),
  versioned('./js/engine.js'),
  versioned('./js/icons.js'),
  versioned('./js/tickets.js'),
  versioned('./js/app.js'),
  versioned('./js/features.js'),
  versioned('./js/buropasu.js'),
  versioned('./js/modes2.js'),
  versioned('./js/gacha-fx.js'),
  './icon-180.png',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './icon.svg'
];

function isVersionedAsset(url) {
  return /\.(css|js)$/i.test(url.pathname || '') && url.searchParams.has('v');
}
function isHtmlRequest(req, url) {
  if (req.mode === 'navigate') return true;
  var p = url.pathname || '';
  return p === '/' || /\.html?$/i.test(p) || p.charAt(p.length - 1) === '/';
}
function isApiRequest(url) {
  return /(^|\/)api(\/|$)/.test(url.pathname || '');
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

function trimCache(cache) {
  return cache.keys().then(function (keys) {
    if (keys.length <= RUNTIME_CACHE_LIMIT) return null;
    var excess = keys.slice(0, keys.length - RUNTIME_CACHE_LIMIT);
    return Promise.all(excess.map(function (k) { return cache.delete(k); }));
  }).catch(function () { /* noop */ });
}

function putInCache(req, res) {
  if (!res || !res.ok || res.type !== 'basic') return Promise.resolve();
  var copy = res.clone();
  return caches.open(CACHE_NAME).then(function (cache) {
    return cache.put(req, copy).then(function () { return trimCache(cache); });
  }).catch(function () { /* noop */ });
}

function offlineFallback(req) {
  return caches.match(req, { ignoreSearch: true }).then(function (hit) {
    if (hit) return hit;
    if (req.mode === 'navigate') return caches.match('./index.html');
    return new Response('', { status: 504, statusText: 'offline' });
  });
}

/* HTML: network-first ＋ タイムアウトでキャッシュへフォールバック */
function handleHtml(event, req) {
  var network = fetch(req, { cache: 'no-store' }).then(function (res) {
    if (res && res.ok) {
      event.waitUntil(putInCache('./index.html', res.clone()));
      event.waitUntil(putInCache(req, res.clone()));
    }
    return res;
  });
  var timeout = new Promise(function (resolve, reject) {
    setTimeout(function () { reject(new Error('html timeout')); }, HTML_TIMEOUT_MS);
  });
  event.respondWith(
    Promise.race([network, timeout]).catch(function () {
      /* タイムアウト/失敗時はキャッシュで即起動。ネットワーク取得が
         後から成功すれば上の putInCache で次回分が更新される。 */
      event.waitUntil(network.catch(function () { /* noop */ }));
      return offlineFallback(req);
    })
  );
}

/* ?v= 付き CSS/JS: cache-first（URLが変われば必ず取り直しになる） */
function handleVersioned(event, req) {
  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        event.waitUntil(putInCache(req, res.clone()));
        return res;
      }).catch(function () { return offlineFallback(req); });
    })
  );
}

/* その他（画像・manifest・バージョンなしCSS/JS）: stale-while-revalidate */
function handleStaleWhileRevalidate(event, req) {
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      var network = fetch(req).then(function (res) {
        event.waitUntil(putInCache(req, res.clone()));
        return res;
      });
      if (hit) {
        event.waitUntil(network.catch(function () { /* noop */ }));
        return hit;
      }
      return network.catch(function () { return offlineFallback(req); });
    })
  );
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  if (isApiRequest(url)) return;

  if (isVersionedAsset(url)) { handleVersioned(event, req); return; }
  if (isHtmlRequest(req, url)) { handleHtml(event, req); return; }
  handleStaleWhileRevalidate(event, req);
});

self.addEventListener('message', function (event) {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});
