// modes.test.mjs — 協力プレイ / 逆転モード / 巨大盤面 / 対戦の履歴の純粋ロジック
// 実行: node --test tests/modes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadModes() {
  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('public/js/data.js'), ctx, { filename: 'data.js' });
  vm.runInContext(read('public/js/modes2.js'), ctx, { filename: 'modes2.js' });
  return ctx;
}
const ctx = loadModes();
const M = ctx.BB_MODES2_PURE;
const D = ctx.BB_DATA;
const byId = D.SHAPE_BY_ID;

function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 逆転モード ---------------- */

test('reversal: 満タン盤面に置くとそのマスだけ消える（ライン消去なし）', () => {
  const board = M.createReversalBoard(8, mulberry(1));
  assert.equal(M.reversalRemaining(board), 64);
  const r = M.reversalPlace(board, 8, byId.square2, 0, 0);
  assert.equal(r.erased, 4);
  assert.equal(r.remaining, 60);
  assert.equal(r.win, false);
  assert.equal(M.reversalRemaining(board), 64, '元の盤面は変更されない');
  // 横一列を覆う形でも、消えるのはピースのマスだけ
  const r2 = M.reversalPlace(board, 8, byId.line5_h, 0, 3);
  assert.equal(r2.erased, 5);
  assert.equal(r2.remaining, 59);
});

test('reversal: 消えたマスの上にも置ける／盤外は置けない', () => {
  let board = M.createReversalBoard(8, mulberry(2));
  board = M.reversalPlace(board, 8, byId.square3, 0, 0).board;
  const r = M.reversalPlace(board, 8, byId.square2, 1, 1); // 全部消え済みの場所
  assert.ok(r, '消えたマスの上にも置ける');
  assert.equal(r.erased, 0);
  assert.equal(r.alreadyCells.length, 4);
  assert.equal(M.reversalPlace(board, 8, byId.square2, 7, 7), null, '盤外は null');
  assert.equal(M.reversalPlace(board, 8, byId.single, -1, 0), null);
});

test('reversal: 全部消したら勝ち', () => {
  let board = M.createBoardN(8, 0);
  board[0] = 3; board[1] = 5;
  const r = M.reversalPlace(board, 8, byId.domino_h, 0, 0);
  assert.equal(r.remaining, 0);
  assert.equal(r.win, true);
});

test('reversal: 配布は常に対象を消せるピースを含み、実際に消し切れる', () => {
  for (const seed of [3, 17, 42, 99, 12345]) {
    const rng = mulberry(seed);
    let board = M.createReversalBoard(8, rng);
    let moves = 0;
    while (M.reversalRemaining(board) > 0 && moves < 120) {
      const tray = M.reversalDeal(board, 8, D.SHAPES, rng, 3);
      assert.equal(tray.length, 3);
      assert.ok(M.reversalTrayUseful(board, 8, tray, byId),
        '残りがある間は消せるピースが配られる (seed=' + seed + ')');
      for (const piece of tray) {
        if (M.reversalRemaining(board) === 0) break;
        // 一番よく消える場所に置く貪欲プレイ
        const shape = byId[piece.shapeId];
        let best = null;
        for (const pos of M.placementsN(board, 8, shape, { allowFilled: true })) {
          const r = M.reversalPlace(board, 8, shape, pos.x, pos.y);
          if (!best || r.erased > best.erased) best = r;
        }
        assert.ok(best);
        board = best.board;
        moves++;
      }
    }
    assert.equal(M.reversalRemaining(board), 0, '消し切れる (seed=' + seed + ', moves=' + moves + ')');
    assert.ok(moves <= 40, '手数が現実的: ' + moves);
  }
});

test('reversal: 残りわずかでも消し切れる形が配られる', () => {
  const rng = mulberry(7);
  const board = M.createBoardN(8, 0);
  board[63] = 2; // 右下に1マスだけ
  for (let i = 0; i < 30; i++) {
    const tray = M.reversalDeal(board, 8, D.SHAPES, rng, 3);
    assert.ok(M.reversalTrayUseful(board, 8, tray, byId));
  }
});

/* ---------------- 巨大盤面 ---------------- */

test('giant: 16x16に置けて行・列が消える', () => {
  const size = 16;
  let board = M.createBoardN(size, 0);
  for (let x = 0; x < 15; x++) board[15 * size + x] = 1; // 最下段あと1マス
  for (let y = 0; y < 15; y++) board[y * size + 15] = 2; // 右列あと1マス
  const r = M.placeN(board, size, byId.single, 15, 15, 0, { comboAfter: 2 });
  assert.equal(r.clearedLines, 2, '横縦同時消し');
  assert.equal(r.allClear, true);
  assert.equal(M.countFilledN(r.board), 0);
  assert.ok(r.score > 1900, '全消しボーナス込み: ' + r.score);
  assert.equal(M.placeN(r.board, size, byId.square3, 14, 14, 0), null, '16x16の盤外は null');
  assert.ok(M.placeN(r.board, size, byId.square3, 13, 13, 0), '右下ぎりぎりは置ける');
});

test('giant: スコア式とコンボ猶予（消去なし3回までセーフ）', () => {
  // 配置のみ: 4マス*22+30 = 118
  assert.equal(M.scoreForMove(4, 0, 0, false), 118);
  // 1ライン・コンボ1: (1*22+30 + 110+52) * 1.4
  assert.equal(M.scoreForMove(1, 1, 1, false), Math.round((52 + 162) * 1.4));
  let s = { combo: 0, grace: 3 };
  s = M.nextCombo(s, 2, 3);
  assert.deepEqual({ ...s }, { combo: 2, grace: 3 }, '消去で+ライン数');
  s = M.nextCombo(s, 0, 3); assert.equal(s.combo, 2);
  s = M.nextCombo(s, 0, 3); assert.equal(s.combo, 2);
  s = M.nextCombo(s, 0, 3); assert.equal(s.combo, 2, '3回までセーフ');
  s = M.nextCombo(s, 0, 3); assert.equal(s.combo, 0, '4回目のミスで途切れる');
  s = M.nextCombo(s, 1, 3);
  assert.deepEqual({ ...s }, { combo: 1, grace: 3 });
});

test('giant: 配布は置ける形を最低1個含む／詰み判定', () => {
  const size = 16;
  const rng = mulberry(11);
  // ほぼ満タンで、左上に2x2の穴だけある盤面
  const board = M.createBoardN(size, 1);
  board[0] = 0; board[1] = 0; board[size] = 0; board[size + 1] = 0;
  for (let i = 0; i < 40; i++) {
    const tray = M.giantDeal(board, size, D.SHAPES, rng, 3);
    assert.equal(tray.length, 3);
    assert.ok(M.anyPlaceableN(board, size, tray, byId), '置けるピースが最低1個ある');
  }
  const full = M.createBoardN(size, 1);
  assert.equal(M.anyPlaceableN(full, size, [{ shapeId: 'single' }], byId), false, '満タンは詰み');
  assert.equal(M.anyPlaceableN(board, size, [null, null], byId), false);
});

/* ---------------- 協力プレイ ---------------- */

test('coop: おじゃま数はライン数とコンボで増え、1ラインでも1個送れる', () => {
  assert.equal(M.junkFor(0, 5, false), 0);
  assert.equal(M.junkFor(1, 1, false), 1);
  assert.equal(M.junkFor(2, 2, false), 3); // (2-1)*2 + floor(2/2)
  assert.equal(M.junkFor(3, 4, false), 6); // 4 + 2
  assert.equal(M.junkFor(1, 1, true), 4);  // 全消しボーナス
  assert.ok(M.junkFor(4, 6, false) > M.junkFor(2, 2, false));
});

test('coop: おじゃま分配は均等割り＋余りは埋まっている方へ、KOには送らない', () => {
  assert.deepEqual([...M.distributeJunk(4, [{ alive: true, filled: 10 }, { alive: true, filled: 20 }])], [2, 2]);
  assert.deepEqual([...M.distributeJunk(5, [{ alive: true, filled: 10 }, { alive: true, filled: 30 }])], [2, 3],
    '余りは盤面が埋まっている方へ');
  assert.deepEqual([...M.distributeJunk(5, [{ alive: false, filled: 60 }, { alive: true, filled: 5 }])], [0, 5],
    'KOしたメンバーには送らず生存者へ全量');
  assert.deepEqual([...M.distributeJunk(5, [{ alive: false, filled: 60 }, { alive: false, filled: 60 }])], [0, 0]);
  assert.deepEqual([...M.distributeJunk(0, [{ alive: true, filled: 0 }])], [0]);
  for (let total = 0; total <= 17; total++) {
    const out = M.distributeJunk(total, [{ alive: true, filled: 3 }, { alive: true, filled: 9 }]);
    assert.equal(out[0] + out[1], total, '合計が一致: ' + total);
  }
});

test('coop: おじゃま配置は空きマスに灰色セルを置く', () => {
  const rng = mulberry(5);
  const board = M.createBoardN(8, 0);
  const r = M.applyJunk(board, 8, 6, rng);
  assert.equal(r.placed, 6);
  assert.equal(M.countFilledN(r.board), 6);
  assert.ok(r.cells.every((i) => r.board[i] === M.JUNK));
  assert.equal(M.countFilledN(board), 0, '元の盤面は変更されない');
  // 空きが少ない盤面では空きの分だけ
  const nearFull = M.createBoardN(8, 1);
  nearFull[0] = 0; nearFull[9] = 0;
  assert.equal(M.applyJunk(nearFull, 8, 10, rng).placed, 2);
});

test('coop: CPUはライン消去の手を選び、詰んだら null', () => {
  const board = M.createBoardN(8, 0);
  for (let x = 0; x < 7; x++) board[7 * 8 + x] = 1; // 最下段あと1マス
  const move = M.chooseCpuMove(board, 8,
    [{ shapeId: 'square3', colorIdx: 0 }, { shapeId: 'single', colorIdx: 1 }],
    byId, 1, mulberry(3));
  assert.ok(move);
  assert.equal(move.lines, 1, '消せる手を選ぶ');
  const full = M.createBoardN(8, 1);
  assert.equal(M.chooseCpuMove(full, 8, [{ shapeId: 'single', colorIdx: 0 }], byId, 0.5, mulberry(3)), null);
});

/* ---------------- 対戦の履歴 ---------------- */

test('history: 追加は新しい順・上限で切り捨て・同じidは二重記録しない', () => {
  let list = [];
  for (let i = 1; i <= 5; i++) {
    list = M.addHistory(list, { id: 'h' + i, at: i * 1000, mode: 'CPU対戦', opponent: 'CPU' + i, result: i % 2 ? 'win' : 'lose', score: i * 100 });
  }
  assert.deepEqual(list.map((e) => e.id), ['h5', 'h4', 'h3', 'h2', 'h1']);
  list = M.addHistory(list, { id: 'h5', at: 9999, mode: 'CPU対戦', result: 'win' });
  assert.equal(list.length, 5, '同じidは追加されない');
  let big = [];
  for (let i = 0; i < 130; i++) {
    big = M.addHistory(big, { id: 'x' + i, at: i, mode: '協力プレイ', result: 'win' });
  }
  assert.equal(big.length, M.HISTORY_CAP);
  assert.equal(big[0].id, 'x129', '新しいものが残る');
  assert.equal(M.addHistory([], { result: 'unknown' }).length, 0, '不正な結果は記録しない');
});

test('history: 勝敗サマリー', () => {
  const list = [
    { result: 'win' }, { result: 'win' }, { result: 'lose' }, { result: 'draw' }
  ];
  const s = M.historySummary(list);
  assert.deepEqual({ ...s }, { wins: 2, losses: 1, draws: 1, total: 4, winRate: 67 });
  assert.equal(M.historySummary([]).winRate, 0);
});

test('history: 本体の結果モーダル文面から対戦結果を読み取る', () => {
  const cpuWin = M.parseVersusResult({
    title: '勝利！',
    text: 'テストCPUは置ける場所がなくなった！ 自分の盤面 キケン40% 12,340 相手 9,876 レート +18 → 1,018（ブロンズ）',
    hudMode: 'CPU対戦・同時進行（テストCPU／ふつう）',
    score: 12340, at: 1000
  });
  assert.equal(cpuWin.result, 'win');
  assert.equal(cpuWin.mode, 'CPU対戦');
  assert.equal(cpuWin.opponent, 'テストCPU');
  assert.equal(cpuWin.score, 12340);
  assert.equal(cpuWin.oppScore, 9876);
  assert.equal(cpuWin.ratingDelta, 18);
  assert.equal(cpuWin.ratingAfter, 1018);

  const onlineLose = M.parseVersusResult({
    title: '敗北…',
    text: '置ける場所がなくなって負けた… 3,000 相手 8,000',
    hudMode: 'オンライン対戦・同時対戦',
    score: 3000, at: 2000
  });
  assert.equal(onlineLose.result, 'lose');
  assert.equal(onlineLose.mode, 'オンライン対戦');
  assert.equal(onlineLose.oppScore, 8000);
  assert.equal(onlineLose.ratingDelta, null, 'レート変動がなければ null');

  const local = M.parseVersusResult({
    title: '1Pの勝ち！', text: '1P スコア 5,000 2P スコア 4,000',
    hudMode: 'ローカル対戦 1P（ターン制・公平ルール）', score: null, at: 3000
  });
  assert.equal(local.result, 'win');
  assert.equal(local.mode, 'ローカル対戦');

  assert.equal(M.parseVersusResult({ title: 'ゲームオーバー', text: '', hudMode: 'ソロ', score: 100 }), null,
    'ソロの結果は対戦履歴に入れない');
  assert.equal(M.parseVersusResult({ title: 'クリア！', text: '', hudMode: 'ステージ 1', score: 100 }), null);
});

/* ---------------- 報酬 ---------------- */

test('rewards: どのモードも報酬のみ（負けても少しもらえる）', () => {
  for (const key of ['easy', 'normal', 'hard', 'oni']) {
    const win = M.coopReward(true, key, 5000);
    const lose = M.coopReward(false, key, 5000);
    assert.ok(win.coin > lose.coin && lose.coin > 0, key);
    assert.ok(win.gem >= lose.gem, key);
  }
  assert.ok(M.coopReward(true, 'oni', 0).coin > M.coopReward(true, 'easy', 0).coin);
  assert.ok(M.reversalReward(12).gem > M.reversalReward(40).gem, '少ない手数ほど豪華');
  assert.ok(M.reversalReward(40).coin > 0);
  assert.equal(M.giantReward(0).coin, 0);
  assert.ok(M.giantReward(30000).coin > M.giantReward(5000).coin);
  assert.ok(M.giantReward(30000).gem >= 1);
});
