/* Goblockogle 追加モード（modes2.js）
   協力プレイ / 逆転モード / 巨大盤面 / 対戦の履歴。
   既存ファイルには触れず、DOM注入＋window.BB_APP フック（あれば）＋
   localStorage（bb_modes2_v1）で動く。形状・色は BB_DATA、8x8の計画配布は
   BB_ENGINE.dealTray（あれば）、効果音は BB_AUDIO を再利用する。
   報酬のみ・ペナルティなし。絵文字なし。
   統合メモ: index.html に modes2.css と modes2.js（features.js の後）を追加するだけ。 */
(function () {
'use strict';

/* ================= 純粋関数（テスト対象） ================= */
var JUNK = 10; /* 本体と同じおじゃまセル値 */
var FALLBACK_COLORS = ['#ef5350', '#ff9800', '#ffeb3b', '#66bb6a', '#26c6da', '#42a5f5', '#7e57c2', '#ec407a', '#8d6e63'];
/* 本体 app.js と同じスコア定数 */
var SCORE_PLACE_CELL = 22, SCORE_PLACE_BONUS = 30, SCORE_LINE_BASE = 110,
    SCORE_LINE_SQ = 52, SCORE_COMBO_STEP = 0.4, SCORE_ALL_CLEAR = 1900;

function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function shapeCells(shape) {
  if (!shape) return null;
  if (Array.isArray(shape.cells)) return shape.cells;
  if (shape.shape && Array.isArray(shape.shape.cells)) return shape.shape.cells;
  return null;
}
function shapeMeta(shape) {
  var cells = shapeCells(shape);
  if (!cells || !cells.length) return null;
  var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, i;
  for (i = 0; i < cells.length; i++) {
    if (cells[i][0] < minX) minX = cells[i][0];
    if (cells[i][1] < minY) minY = cells[i][1];
    if (cells[i][0] > maxX) maxX = cells[i][0];
    if (cells[i][1] > maxY) maxY = cells[i][1];
  }
  var norm = cells.map(function (c) { return [c[0] - minX, c[1] - minY]; });
  return { id: shape.id || shape.shapeId || '', cells: norm, w: maxX - minX + 1, h: maxY - minY + 1, size: norm.length };
}
function createBoardN(size, fill) {
  var b = new Array(size * size);
  for (var i = 0; i < b.length; i++) b[i] = fill || 0;
  return b;
}
function countFilledN(board) {
  var n = 0;
  for (var i = 0; i < board.length; i++) if (board[i]) n++;
  return n;
}
/* opts.allowFilled: 逆転モード用（埋まっているマスの上にも置ける） */
function canPlaceN(board, size, shape, x, y, opts) {
  var m = shapeMeta(shape);
  if (!m || !board) return false;
  if (x < 0 || y < 0 || x + m.w > size || y + m.h > size) return false;
  if (opts && opts.allowFilled) return true;
  for (var i = 0; i < m.cells.length; i++) {
    if (board[(y + m.cells[i][1]) * size + (x + m.cells[i][0])]) return false;
  }
  return true;
}
function placementsN(board, size, shape, opts) {
  var m = shapeMeta(shape), out = [];
  if (!m) return out;
  for (var y = 0; y + m.h <= size; y++) {
    for (var x = 0; x + m.w <= size; x++) {
      if (canPlaceN(board, size, shape, x, y, opts)) out.push({ x: x, y: y });
    }
  }
  return out;
}
function anyPlaceableN(board, size, pieces, shapesById) {
  if (!pieces) return false;
  for (var i = 0; i < pieces.length; i++) {
    var p = pieces[i];
    if (!p) continue;
    var shape = shapeCells(p) ? p : (shapesById && p.shapeId ? shapesById[p.shapeId] : null);
    if (shape && placementsN(board, size, shape).length) return true;
  }
  return false;
}
/* 置いたら消える行・列のプレビュー（ゴースト表示用）。置けなければ valid:false */
function previewN(board, size, shape, x, y) {
  var empty = { valid: false, rows: [], cols: [], lines: 0, clearedCells: [], placedCells: [] };
  var m = shapeMeta(shape);
  if (!m || !canPlaceN(board, size, shape, x, y)) return empty;
  var filled = board.map(function (v) { return v ? 1 : 0; });
  var placed = m.cells.map(function (c) {
    var i = (y + c[1]) * size + (x + c[0]);
    filled[i] = 1;
    return i;
  });
  var rows = [], cols = [], r, c, full;
  for (r = 0; r < size; r++) {
    full = true;
    for (c = 0; c < size; c++) if (!filled[r * size + c]) { full = false; break; }
    if (full) rows.push(r);
  }
  for (c = 0; c < size; c++) {
    full = true;
    for (r = 0; r < size; r++) if (!filled[r * size + c]) { full = false; break; }
    if (full) cols.push(c);
  }
  var cleared = {};
  rows.forEach(function (r2) { for (var c2 = 0; c2 < size; c2++) cleared[r2 * size + c2] = true; });
  cols.forEach(function (c3) { for (var r3 = 0; r3 < size; r3++) cleared[r3 * size + c3] = true; });
  return {
    valid: true, rows: rows, cols: cols, lines: rows.length + cols.length,
    clearedCells: Object.keys(cleared).map(Number).sort(function (a, b) { return a - b; }),
    placedCells: placed
  };
}
/* 本体と同じ式: 配置点＋ライン点（コンボ倍率）＋全消しボーナス。
   comboAfter は「この消去を含めたコンボ数」（本体 doPlace と同じ）。 */
function scoreForMove(placedCells, lines, comboAfter, allClear) {
  var placeBase = placedCells * SCORE_PLACE_CELL + SCORE_PLACE_BONUS;
  var lineBase = lines * SCORE_LINE_BASE + lines * lines * SCORE_LINE_SQ;
  var comboMul = lines > 0 ? (1 + Math.max(0, comboAfter || 0) * SCORE_COMBO_STEP) : 1;
  return Math.round((placeBase + lineBase + (allClear ? SCORE_ALL_CLEAR : 0)) * comboMul);
}
/* 配置＋ライン消去。入力 board は変更しない。置けなければ null。
   opts.comboAfter を渡すとそのコンボでスコア計算する。 */
function placeN(board, size, shape, x, y, colorIdx, opts) {
  var m = shapeMeta(shape);
  if (!m || !canPlaceN(board, size, shape, x, y)) return null;
  opts = opts || {};
  var preview = previewN(board, size, shape, x, y);
  var next = board.slice();
  var value = (((colorIdx | 0) % 9) + 9) % 9 + 1;
  preview.placedCells.forEach(function (i) { next[i] = value; });
  preview.clearedCells.forEach(function (i) { next[i] = 0; });
  var allClear = preview.lines > 0 && countFilledN(next) === 0;
  return {
    board: next, placedCells: preview.placedCells, placedCount: m.size,
    clearedLines: preview.lines, clearedRows: preview.rows, clearedCols: preview.cols,
    clearedCells: preview.clearedCells, allClear: allClear,
    score: scoreForMove(m.size, preview.lines, opts.comboAfter || 0, allClear)
  };
}
/* コンボ: 消去で +ライン数＆猶予回復。消去なしは猶予を1消費し、
   猶予が尽きた次のミス（4回目）で途切れる（本体と同じ）。 */
function nextCombo(state, lines, graceMax) {
  var combo = Math.max(0, Number(state && state.combo) || 0);
  var grace = state && state.grace != null ? Number(state.grace) : 3;
  var gMax = graceMax == null ? 3 : graceMax;
  if (lines > 0) return { combo: combo + lines, grace: gMax };
  if (combo > 0) {
    grace--;
    if (grace < 0) return { combo: 0, grace: gMax };
    return { combo: combo, grace: grace };
  }
  return { combo: 0, grace: gMax };
}
function dangerPct(board, size, placeable) {
  var pct = Math.round(countFilledN(board) / (size * size) * 100);
  if (placeable === false) pct = 100;
  return clamp(pct, 0, 100);
}

/* ---------- 協力プレイ: おじゃま ---------- */
/* 本体 attackFor のおじゃま数。ただし協力では1ラインでも必ず1個送れる
   （本体対戦はダメージ中心で1ライン=0個だが、協力は送り合いが主役のため）。 */
function junkFor(lines, combo, allClear) {
  if (!lines || lines <= 0) return 0;
  var junk = (lines >= 2 ? (lines - 1) * 2 : 0) + Math.floor(Math.max(0, combo || 0) / 2) + (allClear ? 4 : 0);
  return Math.max(1, junk);
}
/* おじゃまを相手チームの生存メンバーへ分配する。
   基本は均等割り、余りは「盤面が埋まっている順」に1個ずつ（とどめを狙う）。
   targets: [{alive, filled}] -> 各メンバーへの個数配列（合計=total、生存者なしなら全0） */
function distributeJunk(total, targets) {
  total = Math.max(0, Math.floor(Number(total) || 0));
  var out = (targets || []).map(function () { return 0; });
  var alive = [];
  (targets || []).forEach(function (t, i) { if (t && t.alive !== false) alive.push(i); });
  if (!total || !alive.length) return out;
  var base = Math.floor(total / alive.length);
  var rest = total - base * alive.length;
  alive.forEach(function (i) { out[i] = base; });
  var byFilled = alive.slice().sort(function (a, b) {
    return (Number(targets[b].filled) || 0) - (Number(targets[a].filled) || 0);
  });
  for (var k = 0; k < rest; k++) out[byFilled[k % byFilled.length]]++;
  return out;
}
/* おじゃまセルをランダムな空きマスへ置く。ラインが揃ってしまうマスは
   避ける（本体 materializeJunk と同じ考え方）。入力 board は変更しない。 */
function applyJunk(board, size, count, rng) {
  rng = typeof rng === 'function' ? rng : Math.random;
  var next = board.slice();
  var need = Math.max(0, Math.floor(Number(count) || 0));
  var empties = [];
  for (var i = 0; i < size * size; i++) if (!next[i]) empties.push(i);
  for (var s = empties.length - 1; s > 0; s--) {
    var j = Math.floor(rng() * (s + 1));
    var tmp = empties[s]; empties[s] = empties[j]; empties[j] = tmp;
  }
  function completesLine(idx) {
    var r = Math.floor(idx / size), c = idx % size, x, y, full = true;
    for (x = 0; x < size; x++) if (x !== c && !next[r * size + x]) { full = false; break; }
    if (full) return true;
    full = true;
    for (y = 0; y < size; y++) if (y !== r && !next[y * size + c]) { full = false; break; }
    return full;
  }
  var placed = 0, cells = [], deferred = [];
  empties.forEach(function (idx) {
    if (placed >= need) return;
    if (completesLine(idx)) { deferred.push(idx); return; }
    next[idx] = JUNK; placed++; cells.push(idx);
  });
  deferred.forEach(function (idx) {
    if (placed >= need) return;
    next[idx] = JUNK; placed++; cells.push(idx);
  });
  return { board: next, placed: placed, cells: cells };
}
/* CPUの1手選択。全配置を評価し、skill(0..1) が低いほどランダムにブレる。
   tray: [{shapeId,colorIdx}|null], shapesById: id->shape。置けなければ null（=KO）。 */
function chooseCpuMove(board, size, tray, shapesById, skill, rng) {
  rng = typeof rng === 'function' ? rng : Math.random;
  skill = clamp(Number(skill == null ? 0.6 : skill), 0, 1);
  var best = null;
  (tray || []).forEach(function (piece, trayIdx) {
    if (!piece) return;
    var shape = shapeCells(piece) ? piece : (shapesById ? shapesById[piece.shapeId] : null);
    if (!shape) return;
    placementsN(board, size, shape).forEach(function (pos) {
      var r = placeN(board, size, shape, pos.x, pos.y, piece.colorIdx || 0);
      if (!r) return;
      var filledAfter = countFilledN(r.board);
      /* 穴（上下左右を囲まれた空き）を数える。多いほど悪い盤面 */
      var holes = 0;
      for (var i = 0; i < size * size; i++) {
        if (r.board[i]) continue;
        var x = i % size, y = Math.floor(i / size), around = 0;
        if (x === 0 || r.board[i - 1]) around++;
        if (x === size - 1 || r.board[i + 1]) around++;
        if (y === 0 || r.board[i - size]) around++;
        if (y === size - 1 || r.board[i + size]) around++;
        if (around === 4) holes++;
      }
      var value = r.clearedLines * 140 + r.clearedCells.length * 4 +
        (r.allClear ? 400 : 0) - filledAfter * 1.6 - holes * 14 +
        rng() * (1 - skill) * 260;
      if (!best || value > best.value) {
        best = { trayIdx: trayIdx, x: pos.x, y: pos.y, lines: r.clearedLines, value: value };
      }
    });
  });
  return best;
}

/* ---------- 逆転モード ---------- */
function createReversalBoard(size, rng) {
  rng = typeof rng === 'function' ? rng : Math.random;
  var b = new Array(size * size);
  for (var i = 0; i < b.length; i++) b[i] = 1 + Math.floor(rng() * 9);
  return b;
}
function reversalRemaining(board) { return countFilledN(board); }
/* 配置=そのマスを消す。消えたマスの上にも置ける。盤外だけ不可。
   ライン消去・スコア・コンボは一切なし。入力 board は変更しない。 */
function reversalPlace(board, size, shape, x, y) {
  var m = shapeMeta(shape);
  if (!m || !canPlaceN(board, size, shape, x, y, { allowFilled: true })) return null;
  var next = board.slice();
  var erasedCells = [], alreadyCells = [];
  m.cells.forEach(function (c) {
    var i = (y + c[1]) * size + (x + c[0]);
    if (next[i]) { next[i] = 0; erasedCells.push(i); }
    else alreadyCells.push(i);
  });
  var remaining = countFilledN(next);
  return {
    board: next, erasedCells: erasedCells, alreadyCells: alreadyCells,
    erased: erasedCells.length, remaining: remaining, win: remaining === 0
  };
}
/* その形で一度に消せる最大マス数（配布の重み付け用） */
function reversalBestErase(board, size, shape) {
  var m = shapeMeta(shape);
  if (!m) return 0;
  var best = 0;
  for (var y = 0; y + m.h <= size; y++) {
    for (var x = 0; x + m.w <= size; x++) {
      var n = 0;
      for (var i = 0; i < m.cells.length; i++) {
        if (board[(y + m.cells[i][1]) * size + (x + m.cells[i][0])]) n++;
      }
      if (n > best) best = n;
    }
  }
  return best;
}
/* 逆転モードの配布: 残りマスをよく消せる形を優先して3個配る。
   - 残りがある間は、配る全ピースが「どこかに置けば1マス以上消せる」形になる
     （消せる形が存在する限り）。詰みは起きない。
   - 残りが少ないときは小さい形を優遇して、きっちり消し切れるようにする。
   shapes: [{id,cells}] -> [{shapeId,colorIdx}] */
function reversalDeal(board, size, shapes, rng, count) {
  rng = typeof rng === 'function' ? rng : Math.random;
  count = count || 3;
  var remaining = reversalRemaining(board);
  var cands = (shapes || []).map(function (s) {
    var m = shapeMeta(s);
    return { shape: s, size: m ? m.size : 0, best: reversalBestErase(board, size, s) };
  }).filter(function (c) { return c.size > 0 && c.shape.id; });
  if (!cands.length) return [];
  var useful = cands.filter(function (c) { return c.best > 0; });
  var pool = (remaining > 0 && useful.length) ? useful : cands;
  var out = [], guard = 0;
  while (out.length < count && guard++ < 200) {
    var weights = pool.map(function (c) {
      var w = 1 + c.best * c.best * 2;
      if (remaining > 0 && remaining <= 12) {
        if (c.size <= remaining) w *= 2.2;
        else w *= 0.35;
        if (c.best === remaining) w *= 3; /* 一気に消し切れる形は大歓迎 */
      }
      /* 同じ形ばかりにならないよう、すでに配った形は少し抑える */
      out.forEach(function (o) { if (o.shapeId === c.shape.id) w *= 0.45; });
      return w;
    });
    var total = weights.reduce(function (a, b) { return a + b; }, 0);
    var roll = rng() * total, pick = pool[pool.length - 1];
    for (var i = 0; i < pool.length; i++) {
      roll -= weights[i];
      if (roll <= 0) { pick = pool[i]; break; }
    }
    out.push({ shapeId: pick.shape.id, colorIdx: Math.floor(rng() * 9) });
  }
  return out;
}
function reversalTrayUseful(board, size, tray, shapesById) {
  if (reversalRemaining(board) === 0) return true;
  return (tray || []).some(function (p) {
    if (!p) return false;
    var shape = shapeCells(p) ? p : (shapesById ? shapesById[p.shapeId] : null);
    return shape && reversalBestErase(board, size, shape) > 0;
  });
}

/* ---------- 巨大盤面 ---------- */
/* 16x16用の配布。置ける形が1つでもある盤面では、少なくとも1個は置ける形を配る。
   shapes: [{id,cells}] -> [{shapeId,colorIdx}] */
function giantDeal(board, size, shapes, rng, count) {
  rng = typeof rng === 'function' ? rng : Math.random;
  count = count || 3;
  var list = (shapes || []).filter(function (s) { return s && s.id && shapeCells(s); });
  if (!list.length) return [];
  function randomPiece() {
    var s = list[Math.floor(rng() * list.length)];
    return { shapeId: s.id, colorIdx: Math.floor(rng() * 9) };
  }
  var out = [];
  for (var i = 0; i < count; i++) out.push(randomPiece());
  var byId = {};
  list.forEach(function (s) { byId[s.id] = s; });
  if (!anyPlaceableN(board, size, out, byId)) {
    var placeable = list.filter(function (s) { return placementsN(board, size, s).length > 0; });
    if (placeable.length) {
      var s2 = placeable[Math.floor(rng() * placeable.length)];
      out[0] = { shapeId: s2.id, colorIdx: Math.floor(rng() * 9) };
    }
  }
  return out;
}

/* ---------- 報酬（報酬のみ・負けても少しもらえる） ---------- */
function coopReward(win, difficultyKey, score) {
  var table = {
    easy: { win: { coin: 350, gem: 2 }, lose: { coin: 90, gem: 0 } },
    normal: { win: { coin: 600, gem: 3 }, lose: { coin: 130, gem: 0 } },
    hard: { win: { coin: 1000, gem: 5 }, lose: { coin: 180, gem: 1 } },
    oni: { win: { coin: 1600, gem: 8 }, lose: { coin: 260, gem: 1 } }
  };
  var t = table[difficultyKey] || table.normal;
  var base = win ? t.win : t.lose;
  return { coin: base.coin + Math.floor(Math.max(0, score || 0) / 200), gem: base.gem };
}
function reversalReward(moves) {
  moves = Math.max(1, Math.floor(Number(moves) || 1));
  var gem = moves <= 12 ? 6 : moves <= 16 ? 4 : moves <= 22 ? 3 : moves <= 30 ? 2 : 1;
  return { coin: Math.max(150, 900 - moves * 22), gem: gem };
}
function giantReward(score) {
  score = Math.max(0, Math.floor(Number(score) || 0));
  var gem = score >= 60000 ? 8 : score >= 40000 ? 6 : score >= 25000 ? 4 :
    score >= 15000 ? 3 : score >= 8000 ? 2 : score >= 4000 ? 1 : 0;
  return { coin: Math.floor(score / 80), gem: gem };
}

/* ---------- 対戦の履歴 ---------- */
var HISTORY_CAP = 100;
function normalizeHistoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  var result = raw.result === 'win' || raw.result === 'lose' || raw.result === 'draw' ? raw.result : null;
  if (!result) return null;
  return {
    id: String(raw.id || ''),
    at: Number(raw.at) || 0,
    mode: String(raw.mode || '対戦'),
    opponent: String(raw.opponent || ''),
    result: result,
    score: raw.score == null ? null : Math.floor(Number(raw.score) || 0),
    oppScore: raw.oppScore == null ? null : Math.floor(Number(raw.oppScore) || 0),
    ratingDelta: raw.ratingDelta == null ? null : Math.floor(Number(raw.ratingDelta) || 0),
    ratingAfter: raw.ratingAfter == null ? null : Math.floor(Number(raw.ratingAfter) || 0)
  };
}
/* 新しい順に先頭へ追加し、上限で切り捨てる。同じ id は二重記録しない。 */
function addHistory(list, entry, cap) {
  var e = normalizeHistoryEntry(entry);
  var cur = Array.isArray(list) ? list.map(normalizeHistoryEntry).filter(Boolean) : [];
  if (!e) return cur;
  if (e.id && cur.some(function (x) { return x.id === e.id; })) return cur;
  cur.unshift(e);
  return cur.slice(0, cap || HISTORY_CAP);
}
function historySummary(list) {
  var wins = 0, losses = 0, draws = 0;
  (list || []).forEach(function (e) {
    if (!e) return;
    if (e.result === 'win') wins++;
    else if (e.result === 'lose') losses++;
    else if (e.result === 'draw') draws++;
  });
  var total = wins + losses + draws;
  return {
    wins: wins, losses: losses, draws: draws, total: total,
    winRate: (wins + losses) ? Math.round(wins / (wins + losses) * 100) : 0
  };
}
/* 本体の結果モーダル（#modalRoot）から対戦結果を読み取る純粋パーサ。
   input: {title, text, hudMode, score, at}
   対戦でなければ null。タイトル例: 「勝利！」「敗北…」「名前の勝ち！」（ローカル） */
function parseVersusResult(input) {
  input = input || {};
  var title = String(input.title || '').trim();
  var text = String(input.text || '');
  var hud = String(input.hudMode || '').trim();
  var result = null, opponent = '', mode = '';
  var localWin = title.match(/^(.+?)の勝ち！?$/);
  if (/^勝利/.test(title)) result = 'win';
  else if (/^敗北/.test(title)) result = 'lose';
  else if (localWin) { result = 'win'; opponent = 'ローカル対戦（' + localWin[1] + '）'; mode = 'ローカル対戦'; }
  else return null;
  if (!mode) {
    if (/CPU対戦/.test(hud)) mode = 'CPU対戦';
    else if (/ガチマッチ/.test(hud)) mode = 'ガチマッチ';
    else if (/オンライン対戦/.test(hud)) mode = 'オンライン対戦';
    else if (/ローカル対戦/.test(hud)) mode = 'ローカル対戦';
    else mode = '対戦';
  }
  if (!opponent) {
    var cpuM = hud.match(/CPU対戦[^（]*（([^／）]+)/);
    if (cpuM) opponent = cpuM[1].trim();
  }
  if (!opponent) {
    var reasonM = text.match(/([^\s、。！]+)は置ける場所がなくなった/);
    if (reasonM && result === 'win') opponent = reasonM[1];
  }
  if (!opponent && mode !== 'ローカル対戦') opponent = mode === 'CPU対戦' ? 'CPU' : 'オンラインの相手';
  var oppScore = null;
  var oppM = text.match(/相手\s*([\d,]+)/);
  if (oppM) oppScore = Number(oppM[1].replace(/,/g, ''));
  var ratingDelta = null, ratingAfter = null;
  var rateM = text.match(/レート\s*([+-]?\d+)\s*→\s*([\d,]+)/);
  if (rateM) {
    ratingDelta = Number(rateM[1]);
    ratingAfter = Number(rateM[2].replace(/,/g, ''));
  }
  return normalizeHistoryEntry({
    id: '', at: Number(input.at) || 0, mode: mode, opponent: opponent, result: result,
    score: input.score == null ? null : Number(input.score),
    oppScore: oppScore, ratingDelta: ratingDelta, ratingAfter: ratingAfter
  });
}

var PURE = {
  JUNK: JUNK, FALLBACK_COLORS: FALLBACK_COLORS, HISTORY_CAP: HISTORY_CAP,
  shapeMeta: shapeMeta, createBoardN: createBoardN, countFilledN: countFilledN,
  canPlaceN: canPlaceN, placementsN: placementsN, anyPlaceableN: anyPlaceableN,
  previewN: previewN, placeN: placeN, scoreForMove: scoreForMove,
  nextCombo: nextCombo, dangerPct: dangerPct,
  junkFor: junkFor, distributeJunk: distributeJunk, applyJunk: applyJunk,
  chooseCpuMove: chooseCpuMove,
  createReversalBoard: createReversalBoard, reversalRemaining: reversalRemaining,
  reversalPlace: reversalPlace, reversalBestErase: reversalBestErase,
  reversalDeal: reversalDeal, reversalTrayUseful: reversalTrayUseful,
  giantDeal: giantDeal,
  coopReward: coopReward, reversalReward: reversalReward, giantReward: giantReward,
  normalizeHistoryEntry: normalizeHistoryEntry, addHistory: addHistory,
  historySummary: historySummary, parseVersusResult: parseVersusResult
};
if (typeof module !== 'undefined' && module.exports) module.exports = PURE;
if (typeof globalThis !== 'undefined') globalThis.BB_MODES2_PURE = PURE;
if (typeof document === 'undefined') return;

/* ================= 状態 ================= */
var STORE_KEY = 'bb_modes2_v1';
var PROFILE_KEY = 'bbe_profile';
function defaultState() {
  return {
    v: 1, history: [], giantBest: 0, reversalBestMoves: 0,
    coopWins: 0, coopGames: 0, reversalClears: 0, giantGames: 0
  };
}
var S = defaultState();
function loadState() {
  try {
    var raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      var base = defaultState();
      Object.keys(base).forEach(function (k) { if (raw[k] !== undefined) base[k] = raw[k]; });
      base.history = (Array.isArray(base.history) ? base.history : [])
        .map(normalizeHistoryEntry).filter(Boolean).slice(0, HISTORY_CAP);
      S = base;
    }
  } catch (e) { /* 壊れていたら初期化して続行 */ }
}
function tabBlocked() { try { return !!(window.BB_TAB_LOCK && window.BB_TAB_LOCK.blocked && window.BB_TAB_LOCK.blocked()); } catch (e) { return false; } }
function saveState() {
  if (tabBlocked()) return;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* 容量超過は無視 */ }
}

/* ================= 本体との連携（features.js と同じ流儀） ================= */
function app() { return (typeof window !== 'undefined' && window.BB_APP) || null; }
/* v38: 逆転モード・巨大盤面・協力プレイは本体の .play エンジン（app.js）で動かす。
   旧オーバーレイ実装は BB_APP が無いときのフォールバックとして残す。 */
function openViaApp(mode, opts) {
 var a = app();
 if (a && typeof a.startGame === 'function') {
  try { a.startGame(mode, opts || {}); return true; } catch (e) { /* fallback */ }
 }
 return false;
}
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
function getProfile() {
  var r = callHook(['getProfile', 'profile', 'getP']);
  if (r.ok && r.value && typeof r.value === 'object') return r.value;
  var a = app();
  if (a && a.P && typeof a.P === 'object') return a.P;
  if (a && a.profile && typeof a.profile === 'object') return a.profile;
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null'); } catch (e) { return null; }
}
function hasLiveProfile() {
  var r = callHook(['getProfile', 'profile', 'getP']);
  if (r.ok && r.value && typeof r.value === 'object') return true;
  var a = app();
  return !!(a && ((a.P && typeof a.P === 'object') || (a.profile && typeof a.profile === 'object')));
}
function grantReward(reward) {
  reward = reward || {};
  var coin = Math.max(0, Math.floor(Number(reward.coin) || 0));
  var gem = Math.max(0, Math.floor(Number(reward.gem) || 0));
  if (!coin && !gem) return false;
  var r = callHook(['addCurrency', 'grant', 'addReward', 'giveReward'], [{ coin: coin, gem: gem }]);
  if (r.ok) return true;
  var p = getProfile();
  if (!p) return false;
  p.coins = Number(p.coins || 0) + coin;
  p.gems = Number(p.gems || 0) + gem;
  if (p.stats) {
    p.stats.coinsEarned = Number(p.stats.coinsEarned || 0) + coin;
    p.stats.gemsEarned = Number(p.stats.gemsEarned || 0) + gem;
  }
  if (!callHook(['save', 'saveProfile', 'saveLocal']).ok && !hasLiveProfile()) {
    try {
      p.updatedAt = Date.now();
      localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
    } catch (e) { /* noop */ }
  }
  return true;
}
function toast(msg, ms) {
  var r = callHook(['toast', 'showToast'], [msg, ms || 2800]);
  if (r.ok) return;
  var root = document.getElementById('bbm2Toasts');
  if (!root) {
    root = document.createElement('div');
    root.id = 'bbm2Toasts';
    root.className = 'bbm2-toasts';
    document.body.appendChild(root);
  }
  var el = document.createElement('div');
  el.className = 'bbm2-toast';
  el.textContent = msg;
  root.appendChild(el);
  setTimeout(function () { el.classList.add('out'); }, ms || 2800);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, (ms || 2800) + 400);
  while (root.children.length > 3) root.removeChild(root.firstChild);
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
function safe(fn, label) {
  try { return fn(); } catch (e) {
    try { console.warn('[bb-modes2] ' + (label || '') + ' failed', e); } catch (e2) { /* noop */ }
    return undefined;
  }
}
function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  catch (e) { return false; }
}
function sfx(name) {
  try {
    var A = window.BB_AUDIO; if (!A || typeof A[name] !== 'function') return;
    var p = getProfile() || {};
    if (p.settings && p.settings.se && p.settings.se.game === false &&
        (name === 'place' || name === 'clear' || name === 'allClear' || name === 'winJingle')) return;
    if (typeof A.init === 'function') A.init();
    if (typeof A.resume === 'function') A.resume();
    A[name].apply(A, Array.prototype.slice.call(arguments, 1));
  } catch (e) { /* noop */ }
}
function vibrate(pattern) {
  try {
    var A = window.BB_AUDIO;
    if (A && typeof A.vibrate === 'function') { A.vibrate(pattern); return; }
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch (e) { /* noop */ }
}
function shapes() {
  var d = window.BB_DATA || {};
  return Array.isArray(d.SHAPES) && d.SHAPES.length ? d.SHAPES : [];
}
function shapesById() {
  var d = window.BB_DATA || {};
  if (d.SHAPE_BY_ID) return d.SHAPE_BY_ID;
  var map = {};
  shapes().forEach(function (s) { map[s.id] = s; });
  return map;
}
function palette() {
  var d = window.BB_DATA || {};
  return Array.isArray(d.COLORS) && d.COLORS.length ? d.COLORS : FALLBACK_COLORS;
}
function cellColor(v) {
  if (v === JUNK) return '#5b6b7f';
  var pal = palette();
  return pal[((v - 1) % pal.length + pal.length) % pal.length];
}
function shade(hex, pct) {
  var n = parseInt(String(hex).replace('#', ''), 16);
  if (isNaN(n)) return hex;
  var r = clamp(((n >> 16) & 255) + pct, 0, 255);
  var g = clamp(((n >> 8) & 255) + pct, 0, 255);
  var b = clamp((n & 255) + pct, 0, 255);
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
function blockStyle(color) {
  return 'background:linear-gradient(150deg,' + shade(color, 42) + ',' + color + ' 55%,' + shade(color, -34) + ');' +
    'box-shadow:inset 0 2px 0 rgba(255,255,255,.5),inset 0 -3px 0 rgba(0,0,0,.22)';
}
/* 8x8のトレイ配布は本体エンジンの計画配布を優先する */
function dealTray8(board) {
  try {
    if (window.BB_ENGINE && typeof window.BB_ENGINE.dealTray === 'function') {
      var tray = window.BB_ENGINE.dealTray(board.slice());
      if (Array.isArray(tray) && tray.length) return tray;
    }
  } catch (e) { /* フォールバックへ */ }
  return giantDeal(board, 8, shapes(), Math.random, 3);
}
function confetti(host, n) {
  if (reducedMotion()) return;
  var colors = palette();
  var layer = document.createElement('div');
  layer.className = 'bbm2-confetti';
  for (var i = 0; i < (n || 44); i++) {
    var p = document.createElement('i');
    p.style.left = (Math.random() * 100) + '%';
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = (Math.random() * 0.35) + 's';
    layer.appendChild(p);
  }
  (host || document.body).appendChild(layer);
  setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 2800);
}

/* ================= 全画面オーバーレイ（各モード共通の器） ================= */
var overlay = null;      /* {root, body, timers:[], onClose} */
function openOverlay(title, iconName) {
  closeOverlay();
  var root = document.createElement('div');
  root.className = 'bbm2-overlay';
  root.innerHTML =
    '<div class="bbm2-ov-head"><b>' + ico(iconName || 'board', 22) + esc(title) + '</b>' +
    '<button type="button" class="bbm2-ov-close" aria-label="閉じる">×</button></div>' +
    '<div class="bbm2-ov-body"></div>';
  document.body.appendChild(root);
  document.body.classList.add('bbm2-lock');
  overlay = { root: root, body: root.querySelector('.bbm2-ov-body'), timers: [], onClose: null };
  root.querySelector('.bbm2-ov-close').addEventListener('click', function () { closeOverlay(); });
  sfx('uiTap');
  return overlay;
}
function ovTimer(fn, ms) {
  var id = setTimeout(fn, ms);
  if (overlay) overlay.timers.push(id);
  return id;
}
function closeOverlay() {
  if (!overlay) return;
  var ov = overlay;
  overlay = null;
  ov.timers.forEach(function (id) { clearTimeout(id); clearInterval(id); });
  if (ov.onClose) safe(ov.onClose, 'overlay-close');
  if (ov.root.parentNode) ov.root.parentNode.removeChild(ov.root);
  document.body.classList.remove('bbm2-lock');
}
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape' && overlay) closeOverlay();
});

/* ================= 盤面・トレイ描画 ================= */
function boardHTML(size, cls) {
  var cells = '';
  for (var i = 0; i < size * size; i++) cells += '<div class="bbm2-cell" data-i="' + i + '"></div>';
  return '<div class="bbm2-board ' + (cls || '') + '" style="--bbm2-n:' + size + '">' + cells + '</div>';
}
/* board の値を盤面DOMへ反映。ghost: {cells:[idx], ok:bool, erase:bool} / flash: [idx] */
function paintBoard(boardEl, board, size, ghost, flash) {
  if (!boardEl) return;
  var ghostSet = {};
  if (ghost && ghost.cells) ghost.cells.forEach(function (i) { ghostSet[i] = true; });
  var flashSet = {};
  (flash || []).forEach(function (i) { flashSet[i] = true; });
  var kids = boardEl.children;
  for (var i = 0; i < size * size && i < kids.length; i++) {
    var el = kids[i], v = board[i];
    var cls = 'bbm2-cell';
    if (v) cls += ' filled' + (v === JUNK ? ' junk' : '');
    if (ghostSet[i]) cls += ghost.ok ? (ghost.erase ? ' ghost-erase' : ' ghost-ok') : ' ghost-ng';
    if (flashSet[i]) cls += ' flash';
    if (el.className !== cls) el.className = cls;
    var style = v ? blockStyle(cellColor(v)) : '';
    if (el.getAttribute('data-st') !== style) {
      el.setAttribute('data-st', style);
      el.setAttribute('style', style);
    }
  }
}
function pieceHTML(piece, cellPx, eraseStyle) {
  if (!piece) return '<div class="bbm2-piece empty"></div>';
  var shape = shapesById()[piece.shapeId];
  var m = shapeMeta(shape);
  if (!m) return '<div class="bbm2-piece empty"></div>';
  var color = eraseStyle ? '#f5f9ff' : palette()[((piece.colorIdx || 0) % 9 + 9) % 9];
  var set = {};
  m.cells.forEach(function (c) { set[c[1] * m.w + c[0]] = true; });
  var html = '<div class="bbm2-piece' + (eraseStyle ? ' erase' : '') + '" style="--bbm2-pw:' + m.w +
    ';--bbm2-ph:' + m.h + ';--bbm2-pc:' + cellPx + 'px">';
  for (var y = 0; y < m.h; y++) {
    for (var x = 0; x < m.w; x++) {
      html += set[y * m.w + x]
        ? '<i class="on" style="' + blockStyle(color) + '"></i>'
        : '<i></i>';
    }
  }
  return html + '</div>';
}
function slotsHTML(tray, cellPx, eraseStyle) {
  return tray.map(function (piece, i) {
    return '<button type="button" class="bbm2-slot' + (piece ? '' : ' used') +
      '" data-slot="' + i + '" aria-label="ピース' + (i + 1) + '">' +
      pieceHTML(piece, cellPx, eraseStyle) + '</button>';
  }).join('');
}
function trayHTML(tray, cellPx, eraseStyle) {
  return '<div class="bbm2-tray">' + slotsHTML(tray, cellPx, eraseStyle) + '</div>';
}

/* ================= 配置操作（タップ選択＋ドラッグ共通） =================
   cfg: { boardEl, trayEl, size, getTray(), canPlace(piece,x,y),
          ghostCells(piece,x,y) -> {cells, ok, erase} | null,
          onPlace(slotIdx,x,y), enabled() }
   - ピースをタップ: 選択。盤面をタップ: そのマス中心に配置を試みる。
   - ピースをドラッグ: 指の少し上にゴースト表示、離した場所に配置。
   - 選択中に盤面へポインタを重ねるとゴーストプレビュー。 */
function attachPlacement(cfg) {
  var selected = -1;
  var drag = null;
  function tray() { return cfg.getTray() || []; }
  function pieceAt(idx) { return idx >= 0 ? tray()[idx] : null; }
  function markSelected() {
    Array.prototype.forEach.call(cfg.trayEl.querySelectorAll('.bbm2-slot'), function (el) {
      el.classList.toggle('selected', Number(el.getAttribute('data-slot')) === selected);
    });
  }
  function showGhost(piece, x, y) {
    var g = piece ? cfg.ghostCells(piece, x, y) : null;
    cfg.paint(g);
  }
  function clearGhost() { cfg.paint(null); }
  function boardCellFromPoint(clientX, clientY, liftCells) {
    var rect = cfg.boardEl.getBoundingClientRect();
    var cell = rect.width / cfg.size;
    var px = clientX - rect.left;
    var py = clientY - rect.top - (liftCells || 0) * cell;
    return { x: Math.floor(px / cell), y: Math.floor(py / cell), cell: cell, rect: rect };
  }
  /* ドラッグ中はピースの中心が指の上に来るよう左上座標へ変換 */
  function originFromPoint(piece, clientX, clientY, liftCells) {
    var m = shapeMeta(shapesById()[piece.shapeId]);
    var pos = boardCellFromPoint(clientX, clientY, liftCells);
    return {
      x: pos.x - Math.floor((m ? m.w : 1) / 2),
      y: pos.y - Math.floor((m ? m.h : 1) / 2)
    };
  }
  function tryPlace(idx, x, y) {
    var piece = pieceAt(idx);
    if (!piece || !cfg.enabled()) return false;
    if (!cfg.canPlace(piece, x, y)) { sfx('error'); vibrate(40); return false; }
    selected = -1;
    clearGhost();
    cfg.onPlace(idx, x, y);
    markSelected();
    return true;
  }
  function onSlotPointerDown(ev) {
    var slotEl = ev.target.closest ? ev.target.closest('.bbm2-slot') : null;
    if (!slotEl || !cfg.enabled()) return;
    var idx = Number(slotEl.getAttribute('data-slot'));
    if (!pieceAt(idx)) return;
    ev.preventDefault();
    drag = {
      idx: idx, startX: ev.clientX, startY: ev.clientY, moved: false,
      pointerId: ev.pointerId, ghostEl: null, origin: null
    };
    try { slotEl.setPointerCapture(ev.pointerId); } catch (e) { /* noop */ }
    sfx('grab');
  }
  function onSlotPointerMove(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    var dx = ev.clientX - drag.startX, dy = ev.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) < 9) return;
    drag.moved = true;
    var piece = pieceAt(drag.idx);
    if (!piece) return;
    if (!drag.ghostEl) {
      var rect = cfg.boardEl.getBoundingClientRect();
      var cellPx = Math.max(14, Math.floor(rect.width / cfg.size));
      var holder = document.createElement('div');
      holder.className = 'bbm2-drag-ghost';
      holder.innerHTML = pieceHTML(piece, cellPx, cfg.eraseStyle);
      document.body.appendChild(holder);
      drag.ghostEl = holder;
      drag.cellPx = cellPx;
      selected = drag.idx;
      markSelected();
    }
    var m = shapeMeta(shapesById()[piece.shapeId]);
    var lift = ev.pointerType === 'touch' ? 1.6 : 0.4;
    drag.origin = originFromPoint(piece, ev.clientX, ev.clientY, lift);
    var gw = (m ? m.w : 1) * drag.cellPx, gh = (m ? m.h : 1) * drag.cellPx;
    drag.ghostEl.style.left = (ev.clientX - gw / 2) + 'px';
    drag.ghostEl.style.top = (ev.clientY - gh / 2 - lift * drag.cellPx) + 'px';
    showGhost(piece, drag.origin.x, drag.origin.y);
  }
  function endDrag(ev, cancelled) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    var d = drag;
    drag = null;
    if (d.ghostEl && d.ghostEl.parentNode) d.ghostEl.parentNode.removeChild(d.ghostEl);
    if (cancelled) { clearGhost(); return; }
    if (!d.moved) {
      /* タップ: 選択トグル */
      selected = (selected === d.idx) ? -1 : d.idx;
      markSelected();
      clearGhost();
      if (selected >= 0) sfx('uiTap');
      return;
    }
    if (d.origin && tryPlace(d.idx, d.origin.x, d.origin.y)) return;
    clearGhost();
  }
  function onBoardPointerMove(ev) {
    if (drag || selected < 0 || !cfg.enabled()) return;
    var piece = pieceAt(selected);
    if (!piece) return;
    var origin = originFromPoint(piece, ev.clientX, ev.clientY, 0);
    showGhost(piece, origin.x, origin.y);
  }
  function onBoardPointerDown(ev) {
    if (!cfg.enabled() || selected < 0) return;
    var piece = pieceAt(selected);
    if (!piece) return;
    ev.preventDefault();
    var origin = originFromPoint(piece, ev.clientX, ev.clientY, 0);
    if (tryPlace(selected, origin.x, origin.y)) return;
    /* 中心合わせで置けなければ、タップしたマスを左上として試す */
    var cellPos = boardCellFromPoint(ev.clientX, ev.clientY, 0);
    if (tryPlace(selected, cellPos.x, cellPos.y)) return;
    showGhost(piece, origin.x, origin.y);
  }
  cfg.trayEl.addEventListener('pointerdown', onSlotPointerDown);
  cfg.trayEl.addEventListener('pointermove', onSlotPointerMove);
  cfg.trayEl.addEventListener('pointerup', function (ev) { endDrag(ev, false); });
  cfg.trayEl.addEventListener('pointercancel', function (ev) { endDrag(ev, true); });
  cfg.boardEl.addEventListener('pointermove', onBoardPointerMove);
  cfg.boardEl.addEventListener('pointerdown', onBoardPointerDown);
  cfg.boardEl.addEventListener('pointerleave', function () { if (!drag) clearGhost(); });
  return {
    refresh: function () { markSelected(); },
    clearSelection: function () { selected = -1; markSelected(); clearGhost(); },
    destroy: function () {
      if (drag && drag.ghostEl && drag.ghostEl.parentNode) drag.ghostEl.parentNode.removeChild(drag.ghostEl);
      drag = null;
    }
  };
}
function rewardHTML(reward) {
  var parts = [];
  if (reward.coin) parts.push('<span class="bbm2-reward-chip coin">' + ico('coin', 18) + 'コイン +' + fmt(reward.coin) + '</span>');
  if (reward.gem) parts.push('<span class="bbm2-reward-chip gem">' + ico('gem', 18) + 'ジェム +' + fmt(reward.gem) + '</span>');
  return parts.length ? '<div class="bbm2-rewards">' + parts.join('') + '</div>' : '';
}

/* ================= 逆転モード =================
   盤面は最初から満タン。置くとそのマスが消える。ライン消去・スコア・
   コンボなし。消えたマスの上にも置けるので詰みはない。全部消したら勝ち。 */
function openReversal() {
  if (openViaApp('reversal')) return;
  var ov = openOverlay('逆転モード', 'swap');
  var size = 8;
  var game = null;
  function start() {
    game = {
      board: createReversalBoard(size, Math.random),
      tray: [], moves: 0, over: false, rewarded: false
    };
    game.tray = reversalDeal(game.board, size, shapes(), Math.random, 3);
    render();
  }
  function render() {
    var remaining = reversalRemaining(game.board);
    var erasedPct = Math.round((size * size - remaining) / (size * size) * 100);
    ov.body.innerHTML =
      '<p class="bbm2-lead">満タンの盤面にブロックを置くと、そのマスが消えるよ。' +
      '消えたマスの上にも置けるから詰みなし。全部消したらクリア！</p>' +
      '<div class="bbm2-hud">' +
      '<span class="bbm2-hud-chip">のこり <b>' + remaining + '</b> マス</span>' +
      '<span class="bbm2-hud-chip">' + game.moves + ' 手</span>' +
      (S.reversalBestMoves ? '<span class="bbm2-hud-chip gold">ベスト ' + S.reversalBestMoves + ' 手</span>' : '') +
      '</div>' +
      '<div class="bbm2-progress"><i style="width:' + erasedPct + '%"></i><span>' + erasedPct + '% 消えた</span></div>' +
      '<div class="bbm2-board-wrap">' + boardHTML(size, 'main reversal') + '</div>' +
      '<div class="bbm2-tray-wrap">' + trayHTML(game.tray, 17, true) + '</div>' +
      '<div class="bbm2-actions">' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="rev-reshuffle">' + ico('shuffle', 16) + 'トレイを無料で引き直す</button>' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="rev-restart">最初から</button>' +
      '</div><div class="bbm2-result-slot"></div>';
    var boardEl = ov.body.querySelector('.bbm2-board');
    var trayEl = ov.body.querySelector('.bbm2-tray');
    paintBoard(boardEl, game.board, size, null, null);
    var ctl = attachPlacement({
      boardEl: boardEl, trayEl: trayEl, size: size, eraseStyle: true,
      getTray: function () { return game.tray; },
      enabled: function () { return !game.over; },
      canPlace: function (piece, x, y) {
        return canPlaceN(game.board, size, shapesById()[piece.shapeId], x, y, { allowFilled: true });
      },
      ghostCells: function (piece, x, y) {
        var shape = shapesById()[piece.shapeId];
        var m = shapeMeta(shape);
        if (!m) return null;
        var cells = m.cells.map(function (c) { return (y + c[1]) * size + (x + c[0]); })
          .filter(function (i) { return i >= 0 && i < size * size; });
        var ok = canPlaceN(game.board, size, shape, x, y, { allowFilled: true });
        return { cells: cells, ok: ok, erase: true };
      },
      paint: function (ghost) { paintBoard(boardEl, game.board, size, ghost, null); },
      onPlace: function (idx, x, y) { placePiece(idx, x, y); }
    });
    ov.onClose = function () { ctl.destroy(); };
    ov.body.querySelector('[data-bbm2="rev-reshuffle"]').addEventListener('click', function () {
      if (game.over) return;
      game.tray = reversalDeal(game.board, size, shapes(), Math.random, 3);
      sfx('newTray');
      render();
      toast('トレイを引き直したよ（無料）');
    });
    ov.body.querySelector('[data-bbm2="rev-restart"]').addEventListener('click', function () { start(); });
  }
  function placePiece(idx, x, y) {
    var piece = game.tray[idx];
    var r = reversalPlace(game.board, size, shapesById()[piece.shapeId], x, y);
    if (!r) return;
    game.board = r.board;
    game.tray[idx] = null;
    game.moves++;
    if (r.erased > 0) { sfx('clear', 1, 1); vibrate(30); }
    else { sfx('place', 1); vibrate(15); }
    if (r.win) { finish(); return; }
    if (game.tray.every(function (p) { return !p; })) {
      game.tray = reversalDeal(game.board, size, shapes(), Math.random, 3);
      sfx('newTray');
    } else if (!reversalTrayUseful(game.board, size, game.tray, shapesById())) {
      /* 残りのピースでは1マスも消せないときは無料で引き直し（詰み防止） */
      game.tray = reversalDeal(game.board, size, shapes(), Math.random, 3);
      toast('消せるピースに引き直したよ（無料）');
    }
    render();
    var boardEl = ov.body.querySelector('.bbm2-board');
    paintBoard(boardEl, game.board, size, null, r.erasedCells);
  }
  function finish() {
    game.over = true;
    var reward = reversalReward(game.moves);
    var isBest = !S.reversalBestMoves || game.moves < S.reversalBestMoves;
    if (isBest) S.reversalBestMoves = game.moves;
    S.reversalClears++;
    saveState();
    if (!game.rewarded) { game.rewarded = true; grantReward(reward); }
    sfx('allClear'); sfx('winJingle');
    vibrate([60, 50, 90, 50, 140]);
    render();
    confetti(ov.body, 60);
    var slot = ov.body.querySelector('.bbm2-result-slot');
    slot.innerHTML =
      '<div class="bbm2-result win"><h3>全部消えた！クリア！</h3>' +
      '<p>' + game.moves + ' 手で消し切ったよ' + (isBest ? '（ベスト更新！）' : '') + '</p>' +
      rewardHTML(reward) +
      '<div class="bbm2-actions"><button type="button" class="bbm2-btn primary" data-bbm2="rev-again">もう一回</button>' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="close">閉じる</button></div></div>';
    slot.querySelector('[data-bbm2="rev-again"]').addEventListener('click', start);
    slot.querySelector('[data-bbm2="close"]').addEventListener('click', closeOverlay);
    slot.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  }
  start();
}

/* ================= 巨大盤面 =================
   16x16（8x8の2倍）。形は通常と同じ。ライン消去・スコア・コンボ
   （猶予3回）は本体と同じ式。ベストスコア保存。 */
function openGiant() {
  if (openViaApp('giant')) return;
  var ov = openOverlay('巨大盤面 16×16', 'board');
  var size = 16;
  var game = null;
  function start() {
    game = {
      board: createBoardN(size, 0), tray: [], score: 0,
      combo: 0, grace: 3, bestCombo: 0, lines: 0, over: false, rewarded: false
    };
    game.tray = giantDeal(game.board, size, shapes(), Math.random, 3);
    render();
  }
  function render() {
    ov.body.innerHTML =
      '<p class="bbm2-lead">いつもの2倍、16×16の巨大盤面！ラインをそろえて消そう。' +
      'コンボは消去なし3回までセーフだよ。</p>' +
      '<div class="bbm2-hud">' +
      '<span class="bbm2-hud-chip big">スコア <b>' + fmt(game.score) + '</b></span>' +
      '<span class="bbm2-hud-chip">ベスト ' + fmt(Math.max(S.giantBest, game.score)) + '</span>' +
      (game.combo > 0
        ? '<span class="bbm2-hud-chip flame">' + ico('flame', 15) + game.combo + 'コンボ・あと' + (game.grace + 1) + '回セーフ</span>'
        : '<span class="bbm2-hud-chip">コンボなし</span>') +
      '<span class="bbm2-hud-chip">ライン ' + game.lines + '</span>' +
      '</div>' +
      '<div class="bbm2-board-wrap">' + boardHTML(size, 'main giant') + '</div>' +
      '<div class="bbm2-tray-wrap">' + trayHTML(game.tray, 15, false) + '</div>' +
      '<div class="bbm2-actions">' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="giant-restart">最初から</button>' +
      '</div><div class="bbm2-result-slot"></div>';
    var boardEl = ov.body.querySelector('.bbm2-board');
    var trayEl = ov.body.querySelector('.bbm2-tray');
    paintBoard(boardEl, game.board, size, null, null);
    var ctl = attachPlacement({
      boardEl: boardEl, trayEl: trayEl, size: size, eraseStyle: false,
      getTray: function () { return game.tray; },
      enabled: function () { return !game.over; },
      canPlace: function (piece, x, y) {
        return canPlaceN(game.board, size, shapesById()[piece.shapeId], x, y);
      },
      ghostCells: function (piece, x, y) {
        var shape = shapesById()[piece.shapeId];
        var m = shapeMeta(shape);
        if (!m) return null;
        var preview = previewN(game.board, size, shape, x, y);
        if (preview.valid) {
          return { cells: preview.placedCells.concat(preview.clearedCells), ok: true, erase: false };
        }
        var cells = m.cells.map(function (c) { return (y + c[1]) * size + (x + c[0]); })
          .filter(function (i) { return i >= 0 && i < size * size; });
        return { cells: cells, ok: false, erase: false };
      },
      paint: function (ghost) { paintBoard(boardEl, game.board, size, ghost, null); },
      onPlace: function (idx, x, y) { placePiece(idx, x, y); }
    });
    ov.onClose = function () {
      ctl.destroy();
      /* 途中で閉じてもスコア分の報酬はもらえる（ペナルティなし） */
      if (game && !game.over && !game.rewarded && game.score > 0) {
        game.rewarded = true;
        var reward = giantReward(game.score);
        if (game.score > S.giantBest) S.giantBest = game.score;
        S.giantGames++;
        saveState();
        if (grantReward(reward)) {
          toast('巨大盤面の報酬 コイン+' + fmt(reward.coin) + (reward.gem ? '・ジェム+' + reward.gem : ''));
        }
      }
    };
    ov.body.querySelector('[data-bbm2="giant-restart"]').addEventListener('click', function () {
      if (!game.over && game.score > 0 && !game.rewarded) {
        game.rewarded = true;
        grantReward(giantReward(game.score));
        if (game.score > S.giantBest) S.giantBest = game.score;
        S.giantGames++;
        saveState();
      }
      start();
    });
  }
  function placePiece(idx, x, y) {
    var piece = game.tray[idx];
    var shape = shapesById()[piece.shapeId];
    var preview = previewN(game.board, size, shape, x, y);
    if (!preview.valid) return;
    var comboState = nextCombo(game, preview.lines, 3);
    var r = placeN(game.board, size, shape, x, y, piece.colorIdx, { comboAfter: comboState.combo });
    if (!r) return;
    game.board = r.board;
    game.tray[idx] = null;
    game.combo = comboState.combo;
    game.grace = comboState.grace;
    game.bestCombo = Math.max(game.bestCombo, game.combo);
    game.lines += r.clearedLines;
    game.score += r.score;
    if (r.allClear) { sfx('allClear'); vibrate([60, 50, 90, 50, 140]); toast('全消しボーナス！'); }
    else if (r.clearedLines > 0) { sfx('clear', r.clearedLines, game.combo); vibrate(r.clearedLines >= 2 ? [45, 40, 80] : [35, 30, 55]); }
    else { sfx('place', r.placedCount); vibrate(18); }
    if (game.tray.every(function (p) { return !p; })) {
      game.tray = giantDeal(game.board, size, shapes(), Math.random, 3);
      sfx('newTray');
    }
    if (!anyPlaceableN(game.board, size, game.tray, shapesById())) { finish(); return; }
    render();
    var boardEl = ov.body.querySelector('.bbm2-board');
    paintBoard(boardEl, game.board, size, null, r.placedCells);
  }
  function finish() {
    game.over = true;
    var reward = giantReward(game.score);
    var isBest = game.score > S.giantBest;
    if (isBest) S.giantBest = game.score;
    S.giantGames++;
    saveState();
    if (!game.rewarded) { game.rewarded = true; grantReward(reward); }
    sfx('dryFire');
    vibrate([100, 60, 140]);
    render();
    if (isBest && game.score > 0) confetti(ov.body, 50);
    var slot = ov.body.querySelector('.bbm2-result-slot');
    slot.innerHTML =
      '<div class="bbm2-result"><h3>ゲームオーバー</h3>' +
      '<p class="bbm2-result-score">' + fmt(game.score) + '</p>' +
      '<p>最大コンボ ' + game.bestCombo + '・ライン ' + game.lines + '本' +
      (isBest ? '・ベスト更新！' : '・ベスト ' + fmt(S.giantBest)) + '</p>' +
      rewardHTML(reward) +
      '<div class="bbm2-actions"><button type="button" class="bbm2-btn primary" data-bbm2="giant-again">もう一回</button>' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="close">閉じる</button></div></div>';
    slot.querySelector('[data-bbm2="giant-again"]').addEventListener('click', start);
    slot.querySelector('[data-bbm2="close"]').addEventListener('click', closeOverlay);
    slot.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  }
  start();
}

/* ================= 協力プレイ =================
   あなた＋CPUの味方（チームA） vs CPU2人（チームB）。全員別々の8x8盤面で
   同時進行。ライン消去で相手チーム全員におじゃまを分配して送る。
   置けなくなったメンバーはKO。チーム全員KOで勝敗が決まる。
   HP表示は盤面の空き具合（100-キケン度）。 */
var COOP_DIFFS = [
  { key: 'easy', label: 'かんたん', allySkill: 0.78, allyMs: 2300, oppSkill: 0.42, oppMs: 3400, allyBand: [25, 45], oppBand: [3, 25] },
  { key: 'normal', label: 'ふつう', allySkill: 0.72, allyMs: 2500, oppSkill: 0.60, oppMs: 2900, allyBand: [40, 60], oppBand: [28, 50] },
  { key: 'hard', label: 'つよい', allySkill: 0.72, allyMs: 2400, oppSkill: 0.76, oppMs: 2400, allyBand: [55, 75], oppBand: [52, 72] },
  { key: 'oni', label: '鬼', allySkill: 0.78, allyMs: 2300, oppSkill: 0.88, oppMs: 1950, allyBand: [70, 90], oppBand: [74, 100] }
];
function pickCpu(band, usedIds) {
  var chars = (window.BB_DATA && window.BB_DATA.CPU_CHARS) || [];
  var pool = chars.filter(function (c) {
    return c.no >= band[0] && c.no <= band[1] && usedIds.indexOf(c.id) < 0;
  });
  if (!pool.length) pool = chars.filter(function (c) { return usedIds.indexOf(c.id) < 0; });
  if (!pool.length) return null;
  var c = pool[Math.floor(Math.random() * pool.length)];
  usedIds.push(c.id);
  return c;
}
function openCoop() {
  if (openViaApp('coop')) return;
  var ov = openOverlay('協力プレイ 2対2', 'people');
  var size = 8;
  var diff = COOP_DIFFS[1];
  var game = null;

  function renderSetup() {
    ov.body.innerHTML =
      '<p class="bbm2-lead">あなたとCPUの味方でチームを組んで、CPU2人と対戦！' +
      'ラインを消すと相手チーム全員におじゃまブロックが降るよ。' +
      '置けなくなったらKO。相手チーム全員をKOしたら勝ち！</p>' +
      '<div class="bbm2-diff-row" role="group" aria-label="難易度">' +
      COOP_DIFFS.map(function (d) {
        return '<button type="button" class="bbm2-chip' + (d.key === diff.key ? ' active' : '') +
          '" data-diff="' + d.key + '">' + d.label + '</button>';
      }).join('') + '</div>' +
      '<p class="bbm2-note">勝つとコインとジェム、負けても少しもらえるよ。' +
      (S.coopGames ? 'いままで ' + S.coopGames + ' 戦 ' + S.coopWins + ' 勝。' : '') + '</p>' +
      '<div class="bbm2-actions"><button type="button" class="bbm2-btn primary big" data-bbm2="coop-start">' +
      ico('swords', 18) + '協力バトル開始</button></div>';
    Array.prototype.forEach.call(ov.body.querySelectorAll('[data-diff]'), function (btn) {
      btn.addEventListener('click', function () {
        diff = COOP_DIFFS.filter(function (d) { return d.key === btn.getAttribute('data-diff'); })[0] || diff;
        sfx('uiTap');
        renderSetup();
      });
    });
    ov.body.querySelector('[data-bbm2="coop-start"]').addEventListener('click', start);
  }

  function makeMember(key, name, icon, team, isPlayer, skill, ms) {
    return {
      key: key, name: name, icon: icon || 'robot', team: team, isPlayer: !!isPlayer,
      board: createBoardN(size, 0), tray: [], score: 0, combo: 0, grace: 3,
      alive: true, skill: skill, ms: ms, lines: 0, junkSent: 0, timer: null, flash: []
    };
  }
  function start() {
    stopTimers();
    var used = [];
    var allyCpu = pickCpu(diff.allyBand, used);
    var opp1Cpu = pickCpu(diff.oppBand, used);
    var opp2Cpu = pickCpu(diff.oppBand, used);
    var p = getProfile() || {};
    game = {
      over: false, rewarded: false, log: 'バトル開始！ラインを消しておじゃまを送ろう',
      members: [
        makeMember('me', p.name || 'あなた', 'people', 0, true, 1, 0),
        makeMember('ally', allyCpu ? allyCpu.name : '味方CPU', allyCpu ? allyCpu.icon : 'robot', 0, false, diff.allySkill, diff.allyMs),
        makeMember('opp1', opp1Cpu ? opp1Cpu.name : '相手CPU1', opp1Cpu ? opp1Cpu.icon : 'robot', 1, false, diff.oppSkill, diff.oppMs),
        makeMember('opp2', opp2Cpu ? opp2Cpu.name : '相手CPU2', opp2Cpu ? opp2Cpu.icon : 'robot', 1, false, diff.oppSkill, Math.round(diff.oppMs * 1.08))
      ]
    };
    game.members.forEach(function (m) { m.tray = dealTray8(m.board); });
    renderPlay();
    sfx('vsStart');
    game.members.forEach(function (m) { if (!m.isPlayer) scheduleCpu(m, 900 + Math.random() * 700); });
  }
  function member(key) {
    return game.members.filter(function (m) { return m.key === key; })[0];
  }
  function teamMembers(team) {
    return game.members.filter(function (m) { return m.team === team; });
  }
  function teamHp(team) {
    var ms = teamMembers(team);
    var sum = ms.reduce(function (a, m) { return a + memberHp(m); }, 0);
    return Math.round(sum / ms.length);
  }
  function memberHp(m) {
    if (!m.alive) return 0;
    return 100 - dangerPct(m.board, size, true);
  }
  function renderPlay() {
    var minis = ['ally', 'opp1', 'opp2'].map(function (key) {
      var m = member(key);
      return '<div class="bbm2-mini team' + m.team + '" data-mini="' + key + '">' +
        '<div class="bbm2-mini-head">' + ico(m.icon, 15) + '<b>' + esc(m.name) + '</b>' +
        '<span class="bbm2-mini-tag">' + (m.team === 0 ? '味方' : '相手') + '</span></div>' +
        boardHTML(size, 'mini') +
        '<div class="bbm2-hpbar"><i></i></div>' +
        '<div class="bbm2-mini-status"></div></div>';
    }).join('');
    ov.body.innerHTML =
      '<div class="bbm2-team-bars">' +
      '<div class="bbm2-team-bar a"><span>あなたのチーム HP</span><div class="bbm2-hpbar big"><i data-teamhp="0"></i></div><b data-teamhpnum="0"></b></div>' +
      '<div class="bbm2-team-bar b"><span>相手チーム HP</span><div class="bbm2-hpbar big red"><i data-teamhp="1"></i></div><b data-teamhpnum="1"></b></div>' +
      '</div>' +
      '<div class="bbm2-minis">' + minis + '</div>' +
      '<p class="bbm2-coop-log" data-coop-log></p>' +
      '<div class="bbm2-hud" data-coop-hud></div>' +
      '<div class="bbm2-board-wrap">' + boardHTML(size, 'main coop') + '</div>' +
      '<div class="bbm2-tray-wrap"><div class="bbm2-tray" data-coop-tray></div></div>' +
      '<div class="bbm2-result-slot"></div>';
    var boardEl = ov.body.querySelector('.bbm2-board.main');
    var trayEl = ov.body.querySelector('[data-coop-tray]');
    trayEl.innerHTML = slotsHTML(member('me').tray, 17, false);
    game.lastGhost = null;
    game.paintPlayer = function (ghost) {
      game.lastGhost = ghost;
      paintBoard(boardEl, member('me').board, size, ghost, member('me').flash);
    };
    game.refreshTray = function () {
      trayEl.innerHTML = slotsHTML(member('me').tray, 17, false);
      if (game.ctl) game.ctl.refresh();
    };
    var ctl = attachPlacement({
      boardEl: boardEl, trayEl: trayEl, size: size, eraseStyle: false,
      getTray: function () { return member('me').tray; },
      enabled: function () { return !game.over && member('me').alive; },
      canPlace: function (piece, x, y) {
        return canPlaceN(member('me').board, size, shapesById()[piece.shapeId], x, y);
      },
      ghostCells: function (piece, x, y) {
        var shape = shapesById()[piece.shapeId];
        var m = shapeMeta(shape);
        if (!m) return null;
        var preview = previewN(member('me').board, size, shape, x, y);
        if (preview.valid) return { cells: preview.placedCells.concat(preview.clearedCells), ok: true, erase: false };
        var cells = m.cells.map(function (c) { return (y + c[1]) * size + (x + c[0]); })
          .filter(function (i) { return i >= 0 && i < size * size; });
        return { cells: cells, ok: false, erase: false };
      },
      paint: function (ghost) { game.paintPlayer(ghost); },
      onPlace: function (idx, x, y) { applyPlace(member('me'), idx, x, y); }
    });
    game.ctl = ctl;
    ov.onClose = function () {
      ctl.destroy();
      stopTimers();
      /* 途中で閉じても、ある程度戦っていれば参加報酬（ペナルティなし） */
      if (game && !game.over && !game.rewarded && (member('me').lines >= 3 || member('me').score >= 1500)) {
        game.rewarded = true;
        var reward = coopReward(false, diff.key, member('me').score);
        if (grantReward(reward)) toast('協力プレイの参加報酬 コイン+' + fmt(reward.coin));
      }
    };
    updateUI();
  }
  function updateUI() {
    if (!game || !ov.body.querySelector('[data-coop-log]')) return;
    [0, 1].forEach(function (team) {
      var hp = teamHp(team);
      var bar = ov.body.querySelector('[data-teamhp="' + team + '"]');
      var num = ov.body.querySelector('[data-teamhpnum="' + team + '"]');
      if (bar) bar.style.width = hp + '%';
      if (num) num.textContent = hp;
    });
    ['ally', 'opp1', 'opp2'].forEach(function (key) {
      var m = member(key);
      var host = ov.body.querySelector('[data-mini="' + key + '"]');
      if (!host) return;
      host.classList.toggle('ko', !m.alive);
      paintBoard(host.querySelector('.bbm2-board'), m.board, size, null, m.flash);
      var hp = memberHp(m);
      var bar = host.querySelector('.bbm2-hpbar i');
      if (bar) {
        bar.style.width = hp + '%';
        bar.className = hp <= 25 ? 'low' : hp <= 50 ? 'mid' : '';
      }
      var danger = dangerPct(m.board, size, m.alive);
      host.querySelector('.bbm2-mini-status').textContent = !m.alive
        ? 'KO'
        : 'HP ' + hp + '・キケン' + danger + '%' + (m.combo > 0 ? '・' + m.combo + 'コンボ' : '') +
          '・' + fmt(m.score) + '点';
    });
    var me = member('me');
    ov.body.querySelector('[data-coop-log]').textContent = game.log;
    ov.body.querySelector('[data-coop-hud]').innerHTML =
      '<span class="bbm2-hud-chip big">スコア <b>' + fmt(me.score) + '</b></span>' +
      '<span class="bbm2-hud-chip">HP ' + memberHp(me) + '</span>' +
      (me.combo > 0
        ? '<span class="bbm2-hud-chip flame">' + ico('flame', 15) + me.combo + 'コンボ</span>'
        : '<span class="bbm2-hud-chip">コンボなし</span>') +
      '<span class="bbm2-hud-chip">おじゃま送信 ' + me.junkSent + '個</span>' +
      (!me.alive && !game.over ? '<span class="bbm2-hud-chip danger">KO…味方を応援中！</span>' : '');
    /* CPUの手で再描画しても、ドラッグ中のゴーストは消さない */
    if (game.paintPlayer) game.paintPlayer(game.lastGhost || null);
  }
  function log(text) { game.log = text; }
  function stopTimers() {
    if (!game) return;
    game.members.forEach(function (m) {
      if (m.timer) { clearTimeout(m.timer); m.timer = null; }
    });
  }
  function scheduleCpu(m, delay) {
    if (game.over || !m.alive) return;
    m.timer = setTimeout(function () {
      m.timer = null;
      if (!overlay || !game || game.over || !m.alive) return;
      var move = chooseCpuMove(m.board, size, m.tray, shapesById(), m.skill, Math.random);
      if (!move) { koMember(m); updateUI(); return; }
      applyPlace(m, move.trayIdx, move.x, move.y);
      if (!game.over && m.alive) scheduleCpu(m, m.ms * (0.85 + Math.random() * 0.3));
    }, delay);
  }
  function refillIfEmpty(m) {
    if (m.tray.every(function (p) { return !p; })) m.tray = dealTray8(m.board);
  }
  function koMember(m) {
    if (!m.alive) return;
    m.alive = false;
    if (m.timer) { clearTimeout(m.timer); m.timer = null; }
    log(m.name + ' はKO！' + (m.team === 0 ? '残りのメンバーでがんばろう' : 'あと少し！'));
    sfx(m.team === 1 ? 'clear' : 'error', 2, 1);
    vibrate([60, 40, 90]);
    checkTeamWipe();
  }
  function checkAlive(m) {
    if (!m.alive || game.over) return;
    refillIfEmpty(m);
    if (!anyPlaceableN(m.board, size, m.tray, shapesById())) koMember(m);
  }
  function checkTeamWipe() {
    if (game.over) return;
    var aAlive = teamMembers(0).some(function (m) { return m.alive; });
    var bAlive = teamMembers(1).some(function (m) { return m.alive; });
    if (!bAlive) finish(true);
    else if (!aAlive) finish(false);
  }
  function applyPlace(m, trayIdx, x, y) {
    if (game.over || !m.alive) return;
    var piece = m.tray[trayIdx];
    if (!piece) return;
    var shape = shapesById()[piece.shapeId];
    var preview = previewN(m.board, size, shape, x, y);
    if (!preview.valid) return;
    var comboState = nextCombo(m, preview.lines, 3);
    var r = placeN(m.board, size, shape, x, y, piece.colorIdx, { comboAfter: comboState.combo });
    if (!r) return;
    m.board = r.board;
    m.tray[trayIdx] = null;
    m.combo = comboState.combo;
    m.grace = comboState.grace;
    m.lines += r.clearedLines;
    m.score += r.score;
    m.flash = r.placedCells;
    if (m.isPlayer) {
      if (r.allClear) { sfx('allClear'); vibrate([60, 50, 90, 50, 140]); }
      else if (r.clearedLines > 0) { sfx('clear', r.clearedLines, m.combo); vibrate([35, 30, 55]); }
      else { sfx('place', r.placedCount); vibrate(18); }
    }
    /* ライン消去で相手チームへおじゃま分配 */
    if (r.clearedLines > 0) {
      var junk = junkFor(r.clearedLines, m.combo, r.allClear);
      var targets = teamMembers(1 - m.team);
      var amounts = distributeJunk(junk, targets.map(function (t) {
        return { alive: t.alive, filled: countFilledN(t.board) };
      }));
      var sent = 0;
      targets.forEach(function (t, i) {
        if (!amounts[i] || !t.alive) return;
        var applied = applyJunk(t.board, size, amounts[i], Math.random);
        t.board = applied.board;
        t.flash = applied.cells;
        sent += applied.placed;
      });
      m.junkSent += sent;
      log(m.name + ' が' + r.clearedLines + 'ライン消去' +
        (m.combo > 1 ? '・' + m.combo + 'コンボ' : '') + '！おじゃま' + sent + '個を送った');
      if (!m.isPlayer && m.team === 1) vibrate(35);
      targets.forEach(checkAlive);
    }
    refillIfEmpty(m);
    if (m.isPlayer && game.refreshTray) game.refreshTray();
    checkAlive(m);
    updateUI();
    ovTimer(function () {
      if (!game) return;
      game.members.forEach(function (mm) { mm.flash = []; });
      updateUI();
    }, 450);
  }
  function finish(win) {
    if (game.over) return;
    game.over = true;
    stopTimers();
    var me = member('me');
    var reward = coopReward(win, diff.key, me.score);
    S.coopGames++;
    if (win) S.coopWins++;
    saveState();
    if (!game.rewarded) { game.rewarded = true; grantReward(reward); }
    recordHistory({
      mode: '協力プレイ（' + diff.label + '）',
      opponent: member('opp1').name + '・' + member('opp2').name,
      result: win ? 'win' : 'lose',
      score: me.score,
      oppScore: member('opp1').score + member('opp2').score,
      ratingDelta: null, ratingAfter: null
    });
    if (win) { sfx('winJingle'); sfx('allClear'); vibrate([60, 50, 90, 50, 160]); }
    else { sfx('loseSting'); vibrate([100, 60, 140]); }
    log(win ? '相手チーム全員KO！協力勝利！' : 'あなたのチームは全員KO…');
    updateUI();
    if (win) confetti(ov.body, 70);
    var slot = ov.body.querySelector('.bbm2-result-slot');
    slot.innerHTML =
      '<div class="bbm2-result ' + (win ? 'win' : '') + '"><h3>' + (win ? '協力勝利！' : '敗北…') + '</h3>' +
      '<p>あなたのスコア ' + fmt(me.score) + '・ライン ' + me.lines + '本・おじゃま送信 ' + me.junkSent + '個<br>' +
      '味方 ' + esc(member('ally').name) + ' ' + fmt(member('ally').score) + '点 ／ ' +
      '相手 ' + fmt(member('opp1').score + member('opp2').score) + '点</p>' +
      rewardHTML(reward) +
      '<div class="bbm2-actions"><button type="button" class="bbm2-btn primary" data-bbm2="coop-again">もう一回</button>' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="coop-setup">難易度を変える</button>' +
      '<button type="button" class="bbm2-btn ghost" data-bbm2="close">閉じる</button></div></div>';
    slot.querySelector('[data-bbm2="coop-again"]').addEventListener('click', start);
    slot.querySelector('[data-bbm2="coop-setup"]').addEventListener('click', renderSetup);
    slot.querySelector('[data-bbm2="close"]').addEventListener('click', closeOverlay);
    slot.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'nearest' });
  }
  renderSetup();
}

/* ================= 対戦の履歴 ================= */
function recordHistory(entry) {
  var now = Date.now();
  var withId = {};
  Object.keys(entry || {}).forEach(function (k) { withId[k] = entry[k]; });
  withId.at = entry && entry.at ? entry.at : now;
  withId.id = (entry && entry.id) || ('h' + withId.at + '-' + Math.floor(Math.random() * 1e6));
  S.history = addHistory(S.history, withId, HISTORY_CAP);
  saveState();
  refreshHistoryPanel();
  return S.history[0];
}
/* 本体の結果モーダルを監視して対戦結果を記録する（features.js の
   tickResultModal と同じ流儀）。モーダルが閉じるまで同じ結果は1回だけ記録し、
   閉じた後に同じスコアの結果が出たら新しい対戦として記録する。 */
var lastResultSignature = '';
function tickVersusResult() {
  var root = document.getElementById('modalRoot');
  if (!root || !root.innerHTML.trim()) { lastResultSignature = ''; return; }
  var scoreEl = root.querySelector('.result-score');
  var titleEl = root.querySelector('h2');
  if (!titleEl) return;
  var title = titleEl.textContent.trim();
  if (!/^(勝利|敗北)/.test(title) && !/の勝ち！?$/.test(title)) return;
  var hudEl = document.getElementById('hudMode');
  var scoreText = scoreEl ? scoreEl.textContent.replace(/,/g, '') : '';
  var score = scoreText ? Number((scoreText.match(/\d+/) || [0])[0]) : null;
  var entry = parseVersusResult({
    title: title, text: root.textContent,
    hudMode: hudEl ? hudEl.textContent.trim() : '',
    score: score, at: Date.now()
  });
  if (!entry) return;
  /* 署名は解析済みの値だけで作る（モーダルへボタンが後から注入されたり
     報酬のカウントアップで文面が変わっても二重記録しないため） */
  var signature = [entry.mode, entry.opponent, entry.result, entry.score,
    entry.oppScore, entry.ratingDelta].join(':');
  if (signature === lastResultSignature) return;
  lastResultSignature = signature;
  recordHistory(entry);
}
function historyDateText(at) {
  if (!at) return '';
  var d = new Date(at);
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes());
}
function historyPanelHTML() {
  var sum = historySummary(S.history);
  var head = '<div class="bbm2-panel-head"><b>' + ico('swords', 18) + '対戦の履歴</b>' +
    (sum.total
      ? '<span class="bbm2-history-sum">' + sum.wins + '勝' + sum.losses + '敗' +
        (sum.draws ? sum.draws + '分' : '') + '・勝率' + sum.winRate + '%</span>'
      : '') + '</div>';
  if (!S.history.length) {
    return head + '<p class="bbm2-note">まだ対戦の記録がないよ。CPU対戦・オンライン対戦・協力プレイの結果がここに残るよ。</p>';
  }
  var rows = S.history.map(function (e) {
    var badge = e.result === 'win' ? '<span class="bbm2-result-badge win">勝ち</span>'
      : e.result === 'lose' ? '<span class="bbm2-result-badge lose">負け</span>'
      : '<span class="bbm2-result-badge draw">引分</span>';
    var scoreText = e.score != null
      ? fmt(e.score) + (e.oppScore != null ? ' - ' + fmt(e.oppScore) : '') + '点'
      : '';
    var ratingText = e.ratingDelta != null
      ? 'レート ' + (e.ratingDelta >= 0 ? '+' : '') + e.ratingDelta +
        (e.ratingAfter != null ? '（' + fmt(e.ratingAfter) + '）' : '')
      : '';
    return '<div class="bbm2-history-row">' + badge +
      '<div class="bbm2-history-main"><b>' + esc(e.mode) + '</b>' +
      (e.opponent ? '<span>vs ' + esc(e.opponent) + '</span>' : '') +
      '<small>' + historyDateText(e.at) +
      (scoreText ? '・' + scoreText : '') + (ratingText ? '・' + ratingText : '') + '</small></div></div>';
  }).join('');
  return head + '<div class="bbm2-history-list">' + rows + '</div>' +
    '<div class="bbm2-history-foot"><span>最新' + S.history.length + '件を表示中（最大' + HISTORY_CAP + '件）</span>' +
    '<button type="button" class="bbm2-btn ghost small" data-bbm2="history-clear">履歴を消す</button></div>';
}
function historySignature() {
  return S.history.length + ':' + (S.history[0] ? S.history[0].id : '');
}
function refreshHistoryPanel() {
  var panel = document.querySelector('[data-bbm2-panel="history"]');
  if (!panel) return;
  if (panel.getAttribute('data-sig') === historySignature()) return;
  panel.setAttribute('data-sig', historySignature());
  panel.innerHTML = historyPanelHTML();
  bindHistoryPanel(panel);
}
function bindHistoryPanel(panel) {
  var btn = panel.querySelector('[data-bbm2="history-clear"]');
  if (!btn) return;
  btn.addEventListener('click', function () {
    if (btn.getAttribute('data-confirm') !== '1') {
      btn.setAttribute('data-confirm', '1');
      btn.textContent = '本当に消す？もう一度押してね';
      setTimeout(function () {
        if (btn.parentNode) { btn.removeAttribute('data-confirm'); btn.textContent = '履歴を消す'; }
      }, 3000);
      return;
    }
    S.history = [];
    saveState();
    refreshHistoryPanel();
    toast('対戦の履歴を消したよ');
  });
}
function injectHistoryPanel() {
  var isStats = document.querySelector('.stat-tiles') || document.querySelector('.stats-extra');
  if (!isStats) return;
  if (document.querySelector('[data-bbm2-panel="history"]')) { refreshHistoryPanel(); return; }
  var panel = document.createElement('div');
  panel.className = 'bbm2-panel bbm2-history-panel';
  panel.setAttribute('data-bbm2-panel', 'history');
  panel.setAttribute('data-sig', historySignature());
  panel.innerHTML = historyPanelHTML();
  /* features.js の「たのしみ・記録」パネルの後、なければ成績タイルの後 */
  var anchor = document.querySelector('[data-bbfeat-panel="stats"]') ||
    document.querySelector('.stats-extra');
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(panel, anchor.nextSibling);
  else {
    var host = document.getElementById('mScroll') || document.getElementById('app');
    if (!host) return;
    host.appendChild(panel);
  }
  bindHistoryPanel(panel);
}
function openHistory() {
  var r = callHook(['navigate', 'show', 'go', 'openScreen'], ['stats']);
  if (!r.ok) {
    var btn = document.querySelector('[data-act="nav"][data-arg="stats"], [data-act="mtab"][data-arg="stats"]');
    if (btn) btn.click();
  }
  setTimeout(function () {
    injectHistoryPanel();
    var panel = document.querySelector('[data-bbm2-panel="history"]');
    if (panel) panel.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }, 350);
}

/* ================= 入口カードの注入 ================= */
function modeCardHTML(kind, icon, title, desc) {
  return '<button type="button" class="bbm2-mode-card ' + kind + '" data-bbm2-open="' + kind + '">' +
    '<span class="bbm2-mode-ico">' + ico(icon, 26) + '</span>' +
    '<span class="bbm2-mode-txt"><b>' + title + '</b><small>' + desc + '</small></span>' +
    '<span class="bbm2-mode-go">' + ico('chev', 18) + '</span></button>';
}
function injectCoopCard() {
  var explain = document.querySelector('.versus-explain');
  if (!explain || document.querySelector('[data-bbm2-panel="coop-card"]')) return;
  var wrap = document.createElement('div');
  wrap.className = 'bbm2-card-row';
  wrap.setAttribute('data-bbm2-panel', 'coop-card');
  wrap.innerHTML = modeCardHTML('coop', 'people', '協力プレイ 2対2',
    'CPUの味方と組んでCPU2人と対戦。ライン消去で相手全員におじゃま！');
  explain.parentNode.insertBefore(wrap, explain.nextSibling);
}
function injectHomeCards() {
  var grid = document.querySelector('.play-buttons.mode-grid');
  if (!grid || document.querySelector('[data-bbm2-panel="home-cards"]')) return;
  var wrap = document.createElement('div');
  wrap.className = 'bbm2-card-row two';
  wrap.setAttribute('data-bbm2-panel', 'home-cards');
  wrap.innerHTML =
    modeCardHTML('reversal', 'swap', '逆転モード',
      '満タンの盤面を置いて消す。全部消したらクリア' +
      (S.reversalBestMoves ? '（ベスト' + S.reversalBestMoves + '手）' : '')) +
    modeCardHTML('giant', 'board', '巨大盤面 16×16',
      'いつもの2倍の盤面でライン消し' +
      (S.giantBest ? '（ベスト' + fmt(S.giantBest) + '）' : ''));
  grid.parentNode.insertBefore(wrap, grid.nextSibling);
}
document.addEventListener('click', function (ev) {
  var el = ev.target && ev.target.closest ? ev.target.closest('[data-bbm2-open]') : null;
  if (!el) return;
  var kind = el.getAttribute('data-bbm2-open');
  safe(function () {
    if (kind === 'coop') openCoop();
    else if (kind === 'reversal') openReversal();
    else if (kind === 'giant') openGiant();
  }, 'open:' + kind);
});

/* ================= 起動・監視 ================= */
function refreshInjections() {
  if (tabBlocked()) return;
  safe(injectCoopCard, 'coop-card');
  safe(injectHomeCards, 'home-cards');
  safe(injectHistoryPanel, 'history-panel');
  safe(tickVersusResult, 'versus-result');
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
  refreshInjections();
  if (typeof MutationObserver !== 'undefined') {
    var observer = new MutationObserver(function (mutations) {
      var relevant = false;
      for (var i = 0; i < mutations.length; i++) {
        var target = mutations[i].target;
        if (target && target.closest &&
            target.closest('.bbm2-overlay, .bbm2-toasts, .bbm2-drag-ghost')) continue;
        relevant = true;
        break;
      }
      if (relevant) scheduleRefresh();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  setInterval(function () {
    if (tabBlocked()) return;
    safe(tickVersusResult, 'versus-result');
    safe(refreshHistoryPanel, 'history-refresh');
  }, 700);
  if (window.BB_APP && typeof window.BB_APP === 'object') {
    window.BB_APP.modes2 = window.BB_MODES2;
  }
}
window.BB_MODES2 = {
  version: 1,
  openCoop: openCoop,
  openReversal: openReversal,
  openGiant: openGiant,
  openHistory: openHistory,
  close: closeOverlay,
  recordHistory: recordHistory,
  getHistory: function () { return S.history.slice(); },
  pure: PURE
};
function bbModes2Start() {
  if (window.BB_TAB_LOCK && typeof window.BB_TAB_LOCK.whenReady === 'function') {
    window.BB_TAB_LOCK.whenReady(function (active) { if (active) boot(); });
  } else boot();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bbModes2Start);
} else {
  bbModes2Start();
}
})();
