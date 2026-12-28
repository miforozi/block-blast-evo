/* ブラストパズル チケットガチャ（v41）
   ・通常ガチャチケット: 青→水色グラデのチケット。通常ガチャを1回引ける（無料ブロパスで入手）
   ・レアガチャチケット: 虹色のチケット。10連でSSR以上が3つ以上確定（ブロパスプレミアムで入手）
   SVGチケットアートと抽選の純粋関数をここに置く。絵文字なし。 */
(function () {
'use strict';

var TICKET_DEFS = {
  normal: {
    id: 'normal_ticket', type: 'normal', key: 'normal',
    name: '通常ガチャチケット', short: '通常チケット', cellName: '通常チケット',
    desc: '通常ガチャを1回引けるチケット。無料ブロパスで手に入るよ。ためて何回でも引けるよ。',
    pullsPerTicket: 1, guaranteedHigh: 0, tenBonus: true,
    rates: { N: 62, R: 30, SR: 6.5, SSR: 1.4, UR: 0.1 },
    highRates: { SSR: 88, UR: 12 },
    grad: ['#0284c7', '#22d3ee', '#38bdf8']
  },
  rare: {
    id: 'rare_ticket', type: 'rare', key: 'rare',
    name: 'レアガチャチケット', short: 'レアチケット', cellName: 'レアチケット',
    desc: '10連ガチャでSSR以上が3つ以上確定の虹色チケット。ブロパスプレミアムで手に入るよ。',
    pullsPerTicket: 10, guaranteedHigh: 3, tenBonus: false,
    rates: { N: 25, R: 45, SR: 22, SSR: 6, UR: 2 },
    highRates: { SSR: 88, UR: 12 },
    grad: ['#ff5f6d', '#ffb03a', '#ffe066', '#3ddc84', '#38bdf8', '#a78bfa', '#ff7ad9']
  }
};
var TICKET_ORDER = ['normal', 'rare'];

function ticketDef(type) { return TICKET_DEFS[type] || null; }
function isTicketType(type) { return !!TICKET_DEFS[type]; }

/* 抽選のレア度配列を先に決める純粋関数。
   normal: チケット1枚 = 1回抽選。10枚まとめ引きの各10回目（最後の1枠）は
           SR以上確定（SR90/SSR9/UR1。通常ガチャの10連確定枠と同じ）。
   rare:   チケット1枚 = 10連。各10連で 3枠 を SSSR以上確定（SSR/URは highRates の比率）。 */
function rollTicketRarities(type, tickets, rng) {
  rng = rng || Math.random;
  var def = ticketDef(type);
  if (!def) return [];
  tickets = Math.max(1, Math.floor(Number(tickets) || 1));
  var out = [];
  function roll(rates) {
    var v = rng() * 100, acc = 0;
    var order = ['UR', 'SSR', 'SR', 'R', 'N'];
    for (var i = 0; i < order.length; i++) {
      acc += Number(rates[order[i]] || 0);
      if (v < acc) return order[i];
    }
    return 'N';
  }
  if (type === 'rare') {
    for (var t = 0; t < tickets; t++) {
      var rar = [];
      var i;
      for (i = 0; i < def.pullsPerTicket; i++) rar.push(roll(def.rates));
      var idx = [];
      for (i = 0; i < def.pullsPerTicket; i++) idx.push(i);
      for (var s = idx.length - 1; s > 0; s--) {
        var j = Math.floor(rng() * (s + 1));
        var tmp = idx[s]; idx[s] = idx[j]; idx[j] = tmp;
      }
      var nHigh = Math.min(def.guaranteedHigh, def.pullsPerTicket);
      for (var h = 0; h < nHigh; h++) rar[idx[h]] = roll(def.highRates);
      out = out.concat(rar);
    }
    return out;
  }
  var noUR = !(def.rates.UR > 0);
  for (var n = 0; n < tickets; n++) {
    var r = roll(def.rates);
    if (def.tenBonus && tickets >= 10 && (n % 10) === 9) {
      var rv = rng() * 100;
      var urCut = noUR ? 0 : 1;
      r = rv < urCut ? 'UR' : rv < urCut + 9 ? 'SSR' : 'SR';
    }
    out.push(r);
  }
  return out;
}
function countHighRarities(rarities) {
  var n = 0;
  (rarities || []).forEach(function (r) { if (r === 'SSR' || r === 'UR') n++; });
  return n;
}
/* レアチケットの保証を満たしているか（10連ごとにSSR以上3以上） */
function rareGuaranteeHolds(rarities) {
  if (!Array.isArray(rarities) || rarities.length === 0 || rarities.length % 10 !== 0) return false;
  for (var i = 0; i < rarities.length; i += 10) {
    if (countHighRarities(rarities.slice(i, i + 10)) < 3) return false;
  }
  return true;
}

/* ---------- SVGチケットアート（絵文字なし） ---------- */
var _uid = 0;
function ticketSVG(type, size) {
  var def = ticketDef(type) || TICKET_DEFS.normal;
  var id = 'tk' + (++_uid);
  var w = Math.max(18, Math.round(Number(size) || 44));
  var h = Math.round(w * 0.65625);
  var body = 'M9 2 H55 Q62 2 62 9 V14.5 A6.5 6.5 0 0 0 62 27.5 V33 Q62 40 55 40 H9 Q2 40 2 33 V27.5 A6.5 6.5 0 0 0 2 14.5 V9 Q2 2 9 2 Z';
  var stops = '';
  var n = def.grad.length;
  for (var i = 0; i < n; i++) {
    stops += '<stop offset="' + Math.round(i / Math.max(1, n - 1) * 100) + '%" stop-color="' + def.grad[i] + '"/>';
  }
  var emblem;
  if (type === 'rare') {
    emblem =
      '<g class="tk-emblem">' +
        '<path d="M14.5 25.5 L12.6 14.6 L18.4 18.6 L24 11.2 L29.6 18.6 L35.4 14.6 L33.5 25.5 Z" fill="#fff8d8" stroke="#fff" stroke-width=".9" stroke-linejoin="round"/>' +
        '<rect x="14.5" y="26.4" width="19" height="3.4" rx="1.7" fill="#fff8d8"/>' +
        '<circle cx="24" cy="20" r="2.2" fill="#ff7ad9"/>' +
        '<path d="M52 14.5 l3.2 4.6 -3.2 4.6 -3.2 -4.6 z" fill="#fff" opacity=".95"/>' +
        '<path d="M52 24.6 l2.4 3.4 -2.4 3.4 -2.4 -3.4 z" fill="#fff" opacity=".8"/>' +
      '</g>';
  } else {
    emblem =
      '<g class="tk-emblem">' +
        '<path d="M24 10.6 l2.9 6.2 6.8 .8 -5 4.6 1.3 6.7 -6 -3.3 -6 3.3 1.3 -6.7 -5 -4.6 6.8 -.8 z" fill="#fff" stroke="#e0f7ff" stroke-width=".8" stroke-linejoin="round"/>' +
        '<circle cx="24" cy="20.4" r="2" fill="#0284c7" opacity=".85"/>' +
        '<path d="M52 15 l3 4.4 -3 4.4 -3 -4.4 z" fill="#fff" opacity=".95"/>' +
        '<circle cx="52" cy="29" r="1.5" fill="#fff" opacity=".85"/>' +
      '</g>';
  }
  var svg =
    '<svg class="tk-svg" viewBox="0 0 64 42" width="' + w + '" height="' + h + '" aria-hidden="true" focusable="false">' +
      '<defs>' +
        '<linearGradient id="' + id + 'g" x1="0" y1="0" x2="1" y2="1">' + stops + '</linearGradient>' +
        '<clipPath id="' + id + 'c"><path d="' + body + '"/></clipPath>' +
      '</defs>' +
      '<path d="' + body + '" fill="url(#' + id + 'g)" stroke="rgba(255,255,255,.85)" stroke-width="1.4"/>' +
      '<g clip-path="url(#' + id + 'c)">' +
        '<path d="M0 0 H64 V10 L28 42 H0 Z" fill="#ffffff" opacity=".18"/>' +
        '<path d="M0 32 L64 4 V0 H0 Z" fill="#000000" opacity=".12"/>' +
        '<line x1="44" y1="3.4" x2="44" y2="38.6" stroke="rgba(255,255,255,.78)" stroke-width="1.5" stroke-dasharray="2.4 2.6" stroke-linecap="round"/>' +
      '</g>' +
      emblem +
      '<circle cx="45.5" cy="21" r="2.6" fill="rgba(8,22,52,.28)"/>' +
    '</svg>';
  var cls = 'bp-ticket bp-ticket-' + (type === 'rare' ? 'rare' : 'normal') + (type === 'rare' ? ' rainbow' : '');
  return '<span class="' + cls + '" data-ticket="' + def.type + '">' + svg + '<span class="bp-ticket-sheen" aria-hidden="true"></span></span>';
}

var PURE = {
  TICKET_DEFS: TICKET_DEFS,
  TICKET_ORDER: TICKET_ORDER,
  ticketDef: ticketDef,
  isTicketType: isTicketType,
  rollTicketRarities: rollTicketRarities,
  countHighRarities: countHighRarities,
  rareGuaranteeHolds: rareGuaranteeHolds,
  ticketSVG: ticketSVG
};
if (typeof module !== 'undefined' && module.exports) module.exports = PURE;
if (typeof globalThis !== 'undefined') globalThis.BB_TICKETS = PURE;
})();
