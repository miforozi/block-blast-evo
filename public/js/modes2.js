/* ブラストパズル 追加モード（modes2.js）
   純粋関数（協力/逆転/巨大の計算）＋対戦履歴の記録＋協力カード注入。
   プレイ画面は本体 app.js のエンジンで動く。履歴は localStorage
   （bb_modes2_v1）に最大100件記録する（表示パネルは廃止）。絵文字なし。 */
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
/* v45: データリセット時に modes2 のローカル状態も完全初期化する */
if (typeof window !== 'undefined') {
  window.BB_MODES2_RESET = function () { try { S = defaultState(); saveState(); } catch (e) { /* noop */ } };
}

/* ================= 本体との連携（features.js と同じ流儀） ================= */
function app() { return (typeof window !== 'undefined' && window.BB_APP) || null; }
/* 逆転モード・巨大盤面・協力プレイは本体の .play エンジン（app.js）で動かす。
   旧オーバーレイ実装は削除済み（入口は本体版へ一本化）。 */
function openViaApp(mode, opts) {
 var a = app();
 if (a && typeof a.startGame === 'function') {
  try { a.startGame(mode, opts || {}); return true; } catch (e) { /* fallback */ }
 }
 return false;
}
function ico(name, size) {
  try { if (typeof window.ICO === 'function') return window.ICO(name, size || 20); } catch (e) { /* noop */ }
  return '';
}
function safe(fn, label) {
  try { return fn(); } catch (e) {
    return undefined;
  }
}
/* 入口は本体版へ一本化（協力カードもここを通る） */
function openCoop() { openViaApp('coop'); }
function openReversal() { openViaApp('reversal'); }
function openGiant() { openViaApp('giant'); }

/* ================= 対戦の履歴 ================= */
function recordHistory(entry) {
  var now = Date.now();
  var withId = {};
  Object.keys(entry || {}).forEach(function (k) { withId[k] = entry[k]; });
  withId.at = entry && entry.at ? entry.at : now;
  withId.id = (entry && entry.id) || ('h' + withId.at + '-' + Math.floor(Math.random() * 1e6));
  S.history = addHistory(S.history, withId, HISTORY_CAP);
  saveState();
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
document.addEventListener('click', function (ev) {
  var el = ev.target && ev.target.closest ? ev.target.closest('[data-bbm2-open]') : null;
  if (!el) return;
  var kind = el.getAttribute('data-bbm2-open');
  safe(function () {
    if (kind === 'coop') openCoop();
  }, 'open:' + kind);
});

/* ================= 起動・監視 ================= */
function refreshInjections() {
  if (tabBlocked()) return;
  safe(injectCoopCard, 'coop-card');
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
    var observer = new MutationObserver(function () { scheduleRefresh(); });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  setInterval(function () {
    if (tabBlocked() || document.hidden) return;
    safe(tickVersusResult, 'versus-result');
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
  close: function () {},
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
