// tickets.test.mjs — チケットガチャ（通常ガチャチケット／レアガチャチケット）の純粋関数
// 実行: node --test tests/tickets.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadTickets() {
  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('public/js/tickets.js'), ctx, { filename: 'tickets.js' });
  return ctx.BB_TICKETS;
}
const T = loadTickets();

function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('tickets: 2種類のチケット定義（通常=1回・レア=10連SSR以上3つ以上確定）', () => {
  const n = T.ticketDef('normal');
  const r = T.ticketDef('rare');
  assert.equal(n.name, '通常ガチャチケット');
  assert.equal(r.name, 'レアガチャチケット');
  assert.equal(n.pullsPerTicket, 1);
  assert.equal(r.pullsPerTicket, 10);
  assert.equal(r.guaranteedHigh, 3);
  assert.ok(T.isTicketType('normal') && T.isTicketType('rare'));
  assert.equal(T.isTicketType('coin'), false);
});

test('tickets: レアチケットは毎回SSR以上が3つ以上確定', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = mulberry(seed);
    const rar = T.rollTicketRarities('rare', 1, rng);
    assert.equal(rar.length, 10);
    assert.ok(T.countHighRarities(rar) >= 3, `seed=${seed} でSSR以上が3未満`);
    assert.ok(T.rareGuaranteeHolds(rar));
  }
  const multi = T.rollTicketRarities('rare', 3, mulberry(99));
  assert.equal(multi.length, 30);
  assert.ok(T.rareGuaranteeHolds(multi), '3枚まとめでも10連ごとに3つ以上');
});

test('tickets: 通常チケットは1枚=1回・10枚まとめの10回目はR以上確定', () => {
  const one = T.rollTicketRarities('normal', 1, mulberry(5));
  assert.equal(one.length, 1);
  for (let seed = 1; seed <= 60; seed++) {
    const ten = T.rollTicketRarities('normal', 10, mulberry(seed));
    assert.equal(ten.length, 10);
    assert.ok(['R', 'SR', 'SSR', 'UR'].includes(ten[9]), '10回目はR以上');
  }
});

test('tickets: SVGチケットアート（絵文字なし・通常=青系／レア=虹色）', () => {
  const n = T.ticketSVG('normal', 44);
  const r = T.ticketSVG('rare', 44);
  assert.ok(n.includes('<svg') && n.includes('bp-ticket-normal'));
  assert.ok(r.includes('<svg') && r.includes('bp-ticket-rare'));
  assert.ok(n.includes('#0284c7') && n.includes('#22d3ee'), '通常は青→水色グラデ');
  assert.ok(r.includes('#ff5f6d') && r.includes('#3ddc84') && r.includes('#a78bfa'), 'レアは虹色グラデ');
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.ok(!emoji.test(n) && !emoji.test(r), '絵文字なし');
});
