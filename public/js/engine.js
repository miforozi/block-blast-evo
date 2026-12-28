/*
 * engine.js — ブラストパズル / 盤面ロジック・計画配布・描画部品
 *
 * window.BB_ENGINE を公開する。プレーンなブラウザJS（モジュール・依存なし）。
 *
 * 盤面表現（契約）:
 *   フラットな長さ64の配列。index = y * 8 + x（x: 列 0..7 左→右, y: 行 0..7 上→下）。
 *   セル値 0 = 空、1..9 = 色index + 1（色indexは BB_DATA.COLORS の 0..8）。
 *   オンライン対戦の state.board（64セル）と同じ表現。
 *
 * 形状表現（契約）:
 *   shape = { id, cells: [[x, y], ...] }。cells は形状の左上基準の相対座標。
 *   各関数は shape オブジェクトのほか、shapeId 文字列、{shapeId}、{shape} も受け付ける。
 *   BB_DATA は関数内で遅延参照するので、data.js の読み込み順に強く依存しない。
 *
 * コンボの意味（scoreFor / place の opts.combo）:
 *   「この消去を含めた現在のコンボ数」。1 = 最初の消去、2 = 連続2回目、…。
 *   消去なしの配置では combo = 0 を渡す（place のデフォルトは消去時1・なし0）。
 */
(function (global) {
  'use strict';

  var SIZE = 8;
  var CELLS = 64;

  // BB_DATA がまだ無い場合のフォールバック9色（描画・色決め用）。
  var FALLBACK_COLORS = ['#ef5350', '#ff9800', '#ffeb3b', '#66bb6a', '#26c6da', '#42a5f5', '#7e57c2', '#ec407a', '#8d6e63']; /* data.js COLORS と同一（ドリフト防止） */

  /* ------------------------------------------------------------------ */
  /* 基本ユーティリティ                                                  */
  /* ------------------------------------------------------------------ */

  function getData() {
    return (global && global.BB_DATA) || null;
  }

  function getShapes() {
    var d = getData();
    return (d && d.SHAPES) || [];
  }

  function getColors(palette) {
    if (palette && palette.length) return palette;
    if (palette && palette.colors && palette.colors.length) return palette.colors;
    var d = getData();
    if (d && d.COLORS && d.COLORS.length) return d.COLORS;
    return FALLBACK_COLORS;
  }

  function shapeById(id, shapes) {
    var list = shapes || getShapes();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  // shape / shapeId文字列 / {shapeId} / {shape} を {id, cells} に正規化する。
  function resolveShape(shape, shapes) {
    if (!shape) return null;
    if (typeof shape === 'string') return shapeById(shape, shapes);
    if (shape.cells) return shape;
    if (shape.shape && shape.shape.cells) return shape.shape;
    if (shape.shapeId) return shapeById(shape.shapeId, shapes);
    if (shape.id && shape.cells === undefined) return shapeById(shape.id, shapes);
    return null;
  }

  // 形状メタ情報（正規化セル・幅高さ・配置マスク）をキャッシュする。
  var metaCache = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  var metaByKey = {};

  function shapeMeta(shape) {
    if (!shape || !shape.cells || !shape.cells.length) return null;
    if (metaCache && metaCache.has(shape)) return metaCache.get(shape);
    var key = (shape.id || '') + '|' + shape.cells.map(function (c) {
      return c[0] + ',' + c[1];
    }).join(';');
    if (metaByKey[key]) {
      if (metaCache) metaCache.set(shape, metaByKey[key]);
      return metaByKey[key];
    }
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    shape.cells.forEach(function (c) {
      if (c[0] < minX) minX = c[0];
      if (c[1] < minY) minY = c[1];
      if (c[0] > maxX) maxX = c[0];
      if (c[1] > maxY) maxY = c[1];
    });
    var cells = shape.cells.map(function (c) { return [c[0] - minX, c[1] - minY]; });
    var meta = {
      id: shape.id,
      shape: shape,
      cells: cells,
      w: maxX - minX + 1,
      h: maxY - minY + 1,
      size: cells.length,
      placements: null // 遅延生成: [{x,y,lo,hi,rowAdd,colAdd,indices}]
    };
    metaByKey[key] = meta;
    if (metaCache) metaCache.set(shape, meta);
    return meta;
  }

  function normalizeShape(shape) {
    var m = shapeMeta(resolveShape(shape));
    if (!m) return null;
    return { id: m.id, cells: m.cells, w: m.w, h: m.h, size: m.size };
  }

  function idx(x, y) { return y * SIZE + x; }

  function createBoard() {
    var b = new Array(CELLS);
    for (var i = 0; i < CELLS; i++) b[i] = 0;
    return b;
  }

  function cloneBoard(board) {
    return board.slice(0, CELLS);
  }

  function countFilled(board) {
    var n = 0;
    for (var i = 0; i < CELLS; i++) if (board[i]) n++;
    return n;
  }

  function isEmpty(board) {
    for (var i = 0; i < CELLS; i++) if (board[i]) return false;
    return true;
  }

  // rng: 関数（0<=r<1）/ 数値シード / 未指定（Math.random）を関数に正規化。
  function normalizeRng(rng) {
    if (typeof rng === 'function') return rng;
    if (typeof rng === 'number') {
      var s = rng >>> 0;
      return function () { // mulberry32
        s = (s + 0x6D2B79F5) >>> 0;
        var t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    return Math.random;
  }

  /* ------------------------------------------------------------------ */
  /* 配置判定・配置・ライン消去                                          */
  /* ------------------------------------------------------------------ */

  function canPlace(board, shape, x, y) {
    var m = shapeMeta(resolveShape(shape));
    if (!m || !board) return false;
    if (x < 0 || y < 0 || x + m.w > SIZE || y + m.h > SIZE) return false;
    for (var i = 0; i < m.cells.length; i++) {
      if (board[idx(x + m.cells[i][0], y + m.cells[i][1])]) return false;
    }
    return true;
  }

  // 配置したら消える行・列を返す（配置可否も含む）。
  function linePreview(board, shape, x, y) {
    var m = shapeMeta(resolveShape(shape));
    var empty = { valid: false, rows: [], cols: [], lines: 0, clearedCells: [] };
    if (!m || !canPlace(board, m.shape, x, y)) return empty;
    var filled = new Array(CELLS);
    var i;
    for (i = 0; i < CELLS; i++) filled[i] = board[i] ? 1 : 0;
    m.cells.forEach(function (c) { filled[idx(x + c[0], y + c[1])] = 1; });
    var rows = [], cols = [], r, c, full;
    for (r = 0; r < SIZE; r++) {
      full = true;
      for (c = 0; c < SIZE; c++) if (!filled[idx(c, r)]) { full = false; break; }
      if (full) rows.push(r);
    }
    for (c = 0; c < SIZE; c++) {
      full = true;
      for (r = 0; r < SIZE; r++) if (!filled[idx(c, r)]) { full = false; break; }
      if (full) cols.push(c);
    }
    var cleared = {};
    rows.forEach(function (r2) {
      for (var c2 = 0; c2 < SIZE; c2++) cleared[idx(c2, r2)] = true;
    });
    cols.forEach(function (c3) {
      for (var r3 = 0; r3 < SIZE; r3++) cleared[idx(c3, r3)] = true;
    });
    return {
      valid: true,
      rows: rows,
      cols: cols,
      lines: rows.length + cols.length,
      clearedCells: Object.keys(cleared).map(Number).sort(function (a, b) { return a - b; })
    };
  }

  /*
   * place(board, shape, x, y, colorIdx, opts?)
   * 入力 board は変更しない。置けない場合は null を返す。
   * 戻り値: {
   *   board: 新しい盤面, placedCells: 配置したセルindex配列, placedCount,
   *   clearedLines: 消えたライン数, clearedRows, clearedCols,
   *   clearedCells: 消えたセルindex配列, allClear: 消去後に盤面が空か,
   *   score: scoreFor による得点（opts.combo 指定時そのコンボで計算）
   * }
   */
  function place(board, shape, x, y, colorIdx, opts) {
    var m = shapeMeta(resolveShape(shape));
    if (!m || !canPlace(board, m.shape, x, y)) return null;
    opts = opts || {};
    var next = cloneBoard(board);
    var value = ((colorIdx | 0) % 9 + 9) % 9 + 1;
    var placedCells = m.cells.map(function (c) {
      var i = idx(x + c[0], y + c[1]);
      next[i] = value;
      return i;
    });
    var preview = linePreview(board, m.shape, x, y);
    preview.clearedCells.forEach(function (i) { next[i] = 0; });
    var allClear = preview.lines > 0 && isEmpty(next);
    var combo = (typeof opts.combo === 'number')
      ? opts.combo
      : (preview.lines > 0 ? 1 : 0);
    return {
      board: next,
      placedCells: placedCells,
      placedCount: placedCells.length,
      clearedLines: preview.lines,
      clearedRows: preview.rows,
      clearedCols: preview.cols,
      clearedCells: preview.clearedCells,
      allClear: allClear,
      score: scoreFor(placedCells.length, preview.lines, combo, allClear)
    };
  }

  // shape を置ける全ての左上座標 [{x, y}, ...]。
  function placementsFor(board, shape) {
    var m = shapeMeta(resolveShape(shape));
    var out = [];
    if (!m) return out;
    for (var y = 0; y + m.h <= SIZE; y++) {
      for (var x = 0; x + m.w <= SIZE; x++) {
        if (canPlace(board, m.shape, x, y)) out.push({ x: x, y: y });
      }
    }
    return out;
  }

  // pieces のうち1つでも置けるか。pieces は shape / {shapeId} / id文字列 の配列。
  function anyPlaceable(board, pieces) {
    if (!pieces) return false;
    for (var i = 0; i < pieces.length; i++) {
      var s = resolveShape(pieces[i]);
      if (s && placementsFor(board, s).length > 0) return true;
    }
    return false;
  }

  function isGameOver(board, pieces) {
    return !anyPlaceable(board, pieces);
  }

  /* ------------------------------------------------------------------ */
  /* スコア                                                              */
  /* ------------------------------------------------------------------ */

  /*
   * scoreFor(placedCells, lines, combo, allClear) -> 数値
   *   placedCells: 配置マス数（配列を渡すとその長さ）
   *   lines: 消えたライン数
   *   combo: この消去を含めたコンボ数（1=最初）。倍率 = 1 + (combo-1)*0.5
   *   allClear: 全消しボーナス +300
   * 配置点 = マス数そのまま。ラインボーナス = 10 * lines*(lines+1)/2
   *   （1本10 / 2本30 / 3本60 / 4本100 / 5本150）にコンボ倍率を掛ける。
   * 内訳が欲しい場合は scoreBreakdown を使う。
   */
  function scoreBreakdown(placedCells, lines, combo, allClear) {
    var placed = Array.isArray(placedCells) ? placedCells.length : (placedCells | 0);
    lines = lines | 0;
    combo = combo | 0;
    var placement = placed;
    var lineBase = lines > 0 ? 10 * lines * (lines + 1) / 2 : 0;
    var comboMultiplier = (lines > 0 && combo > 1) ? 1 + (combo - 1) * 0.5 : 1;
    var lineBonus = Math.round(lineBase * comboMultiplier);
    var allClearBonus = allClear ? 300 : 0;
    return {
      placement: placement,
      lineBonus: lineBonus,
      comboMultiplier: comboMultiplier,
      allClearBonus: allClearBonus,
      total: placement + lineBonus + allClearBonus
    };
  }

  function scoreFor(placedCells, lines, combo, allClear) {
    return scoreBreakdown(placedCells, lines, combo, allClear).total;
  }

  /* ------------------------------------------------------------------ */
  /* 計画配布 dealTray                                                   */
  /*                                                                     */
  /* 内部では盤面を64bitビットボード（32bit×2）で持ち、                  */
  /* 「3ピースを順に置く」状態をビーム探索する。                         */
  /*  - 全消し（3個置き終わって盤面が空）になる組み合わせが見つかれば    */
  /*    それを配る（複数見つかれば rng で選ぶ）。                        */
  /*  - なければ「消えるライン数 → 盤面の綺麗さ（埋まり・穴の少なさ）」 */
  /*    が最大の組み合わせを選ぶ。ほぼ同点の候補からは rng で選び、      */
  /*    同じトレイばかりにならないようにする。                           */
  /*  - 約3トレイに1回、1個を「いらないブロック」に差し替える            */
  /*    （単マス・2マス等の救済ピースは除く3〜9マスから選ぶ）。          */
  /*  - opts.forceRandom === true のときは探索せず3個とも完全ランダムに   */
  /*    配る（全消し直後の2ターン用）。                                   */
  /*  - 候補は全37形状。計画外ピースも通常形状プールから選ぶ。            */
  /* ------------------------------------------------------------------ */

  var ROW_MASK = []; // {lo, hi}
  var COL_MASK = [];
  (function buildMasks() {
    var r, c;
    for (r = 0; r < SIZE; r++) {
      if (r < 4) ROW_MASK.push({ lo: 0xFF << (r * 8), hi: 0 });
      else ROW_MASK.push({ lo: 0, hi: 0xFF << ((r - 4) * 8) });
    }
    for (c = 0; c < SIZE; c++) {
      var lo = 0, hi = 0;
      for (r = 0; r < SIZE; r++) {
        var i = idx(c, r);
        if (i < 32) lo |= (1 << i); else hi |= (1 << (i - 32));
      }
      COL_MASK.push({ lo: lo, hi: hi });
    }
  })();

  function popcount32(n) {
    n = n >>> 0;
    n = n - ((n >>> 1) & 0x55555555);
    n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
    return (((n + (n >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24;
  }

  function boardToBits(board) {
    var lo = 0, hi = 0, filled = 0;
    for (var i = 0; i < CELLS; i++) {
      if (board[i]) {
        filled++;
        if (i < 32) lo |= (1 << i); else hi |= (1 << (i - 32));
      }
    }
    return { lo: lo, hi: hi, filled: filled };
  }

  function fillsOf(lo, hi) {
    var rowFill = new Array(SIZE), colFill = new Array(SIZE), r, c;
    for (r = 0; r < SIZE; r++) {
      rowFill[r] = popcount32(lo & ROW_MASK[r].lo) + popcount32(hi & ROW_MASK[r].hi);
    }
    for (c = 0; c < SIZE; c++) {
      colFill[c] = popcount32(lo & COL_MASK[c].lo) + popcount32(hi & COL_MASK[c].hi);
    }
    return { rowFill: rowFill, colFill: colFill };
  }

  function potentialOf(rowFill, colFill) {
    var p = 0, i;
    for (i = 0; i < SIZE; i++) p += rowFill[i] * rowFill[i] + colFill[i] * colFill[i];
    return p;
  }

  // 空セルで「上下左右のうち3方向以上が埋まっている」穴の数。
  function countHoles(lo, hi) {
    // 各方向の隣が埋まっているセル集合（ビットシフトで求める）
    var aLo = lo << 1, aHi = (hi << 1) | (lo >>> 31);          // 左隣が埋まり
    var bLo = (lo >>> 1) | (hi << 31), bHi = hi >>> 1;         // 右隣が埋まり
    var cLo = lo << 8, cHi = (hi << 8) | (lo >>> 24);          // 上隣が埋まり
    var dLo = (lo >>> 8) | (hi << 24), dHi = hi >>> 8;         // 下隣が埋まり
    // 行端の回り込みを除去
    aLo &= ~COL_MASK[0].lo; aHi &= ~COL_MASK[0].hi;
    bLo &= ~COL_MASK[7].lo; bHi &= ~COL_MASK[7].hi;
    var hLo = (aLo & bLo & cLo) | (aLo & bLo & dLo) | (aLo & cLo & dLo) | (bLo & cLo & dLo);
    var hHi = (aHi & bHi & cHi) | (aHi & bHi & dHi) | (aHi & cHi & dHi) | (bHi & cHi & dHi);
    return popcount32(hLo & ~lo) + popcount32(hHi & ~hi);
  }

  function placementsOf(meta) {
    if (meta.placements) return meta.placements;
    var list = [];
    for (var y = 0; y + meta.h <= SIZE; y++) {
      for (var x = 0; x + meta.w <= SIZE; x++) {
        var lo = 0, hi = 0, indices = [];
        var rowAddMap = {}, colAddMap = {};
        meta.cells.forEach(function (c) {
          var i = idx(x + c[0], y + c[1]);
          indices.push(i);
          if (i < 32) lo |= (1 << i); else hi |= (1 << (i - 32));
          rowAddMap[y + c[1]] = (rowAddMap[y + c[1]] || 0) + 1;
          colAddMap[x + c[0]] = (colAddMap[x + c[0]] || 0) + 1;
        });
        var rowAdd = Object.keys(rowAddMap).map(function (k) { return [Number(k), rowAddMap[k]]; });
        var colAdd = Object.keys(colAddMap).map(function (k) { return [Number(k), colAddMap[k]]; });
        list.push({ x: x, y: y, lo: lo, hi: hi, indices: indices, rowAdd: rowAdd, colAdd: colAdd });
      }
    }
    meta.placements = list;
    return list;
  }

  /*
   * 状態 state に meta の形状を placement に置いた結果を評価する。
   * 置けなければ null。戻り値は軽量な記述子（子状態の材料化は別）。
   */
  function evalPlacement(state, meta, p) {
    if ((state.lo & p.lo) !== 0 || (state.hi & p.hi) !== 0) return null;
    var lo = state.lo | p.lo;
    var hi = state.hi | p.hi;
    var i, r, c;
    var fullRows = null, fullCols = null;
    for (i = 0; i < p.rowAdd.length; i++) {
      r = p.rowAdd[i][0];
      if (state.rowFill[r] + p.rowAdd[i][1] === SIZE) {
        (fullRows = fullRows || []).push(r);
      }
    }
    for (i = 0; i < p.colAdd.length; i++) {
      c = p.colAdd[i][0];
      if (state.colFill[c] + p.colAdd[i][1] === SIZE) {
        (fullCols = fullCols || []).push(c);
      }
    }
    var lines = (fullRows ? fullRows.length : 0) + (fullCols ? fullCols.length : 0);
    var cleared = 0;
    if (lines > 0) {
      var beforeLo = lo, beforeHi = hi;
      if (fullRows) fullRows.forEach(function (r2) {
        lo &= ~ROW_MASK[r2].lo; hi &= ~ROW_MASK[r2].hi;
      });
      if (fullCols) fullCols.forEach(function (c2) {
        lo &= ~COL_MASK[c2].lo; hi &= ~COL_MASK[c2].hi;
      });
      cleared = popcount32(beforeLo & ~lo) + popcount32(beforeHi & ~hi);
    }
    var filled = state.filled + meta.size - cleared;
    var potential;
    if (lines > 0) {
      var f = fillsOf(lo, hi);
      potential = potentialOf(f.rowFill, f.colFill);
    } else {
      potential = state.potential;
      for (i = 0; i < p.rowAdd.length; i++) {
        r = p.rowAdd[i][0];
        var nf = state.rowFill[r] + p.rowAdd[i][1];
        potential += nf * nf - state.rowFill[r] * state.rowFill[r];
      }
      for (i = 0; i < p.colAdd.length; i++) {
        c = p.colAdd[i][0];
        var nc = state.colFill[c] + p.colAdd[i][1];
        potential += nc * nc - state.colFill[c] * state.colFill[c];
      }
    }
    return {
      meta: meta, placement: p, lo: lo, hi: hi, filled: filled,
      lines: lines, cleared: cleared, potential: potential,
      holes: countHoles(lo, hi)
    };
  }

  function materialize(state, ev) {
    var rowFill, colFill;
    if (ev.lines > 0) {
      var f = fillsOf(ev.lo, ev.hi);
      rowFill = f.rowFill; colFill = f.colFill;
    } else {
      rowFill = state.rowFill.slice();
      colFill = state.colFill.slice();
      ev.placement.rowAdd.forEach(function (ra) { rowFill[ra[0]] += ra[1]; });
      ev.placement.colAdd.forEach(function (ca) { colFill[ca[0]] += ca[1]; });
    }
    return {
      lo: ev.lo, hi: ev.hi, filled: ev.filled,
      rowFill: rowFill, colFill: colFill, potential: ev.potential,
      totalLines: state.totalLines + ev.lines,
      sizeSum: state.sizeSum + ev.meta.size,
      pieces: state.pieces.concat([ev.meta.id]),
      lastShape: ev.meta.id,
      score: 0
    };
  }

  // 中間状態の評価（ビーム用）。ライン消去を最優先しつつ、
  // 「もうすぐ揃う行・列への集中（potential）」と穴の少なさを見る。
  function intermediateScore(state, ev, rng) {
    var totalLines = state.totalLines + ev.lines;
    var sizeSum = state.sizeSum + ev.meta.size;
    return totalLines * 1000
      - ev.filled * 8
      - ev.holes * 6
      + ev.potential * 0.35
      + sizeSum * 3
      + rng() * 12; // 同点付近の多様性
  }

  // 最終状態の評価。ライン数 → 綺麗さ の辞書式順序を保つ重み付け。
  function terminalScore(state, ev) {
    var totalLines = state.totalLines + ev.lines;
    var allClear = ev.filled === 0 && totalLines > 0;
    var score = totalLines * 1000
      - ev.filled * 8
      - ev.holes * 4
      + ev.potential * 0.12;
    if (allClear) score += 100000;
    return { score: score, allClear: allClear, totalLines: totalLines };
  }

  // ビーム選択: 形状ごとの最良を必ず残し（多様性）、残りはスコア順＋少しランダム。
  function selectBeam(children, width, rng) {
    if (children.length <= width) return children;
    children.sort(function (a, b) { return b.score - a.score; });
    var picked = [], used = {}, seenShape = {}, i, ch;
    var keyOf = function (s) {
      return s.lo + '/' + s.hi + '/' + s.pieces.slice().sort().join(',');
    };
    // 1) 形状ごとの最良
    for (i = 0; i < children.length && picked.length < width; i++) {
      ch = children[i];
      if (seenShape[ch.lastShape]) continue;
      var k1 = keyOf(ch);
      if (used[k1]) continue;
      seenShape[ch.lastShape] = true;
      used[k1] = true;
      picked.push(ch);
    }
    // 2) スコア順（ランダム探索枠を残す）
    var explore = Math.min(6, Math.floor(width / 8));
    for (i = 0; i < children.length && picked.length < width - explore; i++) {
      ch = children[i];
      var k2 = keyOf(ch);
      if (used[k2]) continue;
      used[k2] = true;
      picked.push(ch);
    }
    // 3) 残りからランダムに少し（計画の偏りを防ぐ）
    var rest = children.filter(function (s) { return !used[keyOf(s)]; });
    while (picked.length < width && rest.length) {
      var j = Math.floor(rng() * rest.length);
      picked.push(rest.splice(j, 1)[0]);
    }
    return picked;
  }

  function shuffled(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rng() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // 3個分の色を決める（3個全部同じ色だけは避ける）。
  function trayColors(rng) {
    var colors = [0, 1, 2].map(function () { return Math.floor(rng() * 9); });
    if (colors[0] === colors[1] && colors[1] === colors[2]) {
      colors[2] = (colors[2] + 1 + Math.floor(rng() * 8)) % 9;
    }
    return colors;
  }

  // 探索なしの完全ランダム配布（全消し直後の猶予ターン用）。
  function randomTray(metas, rng) {
    var ids = [0, 1, 2].map(function () {
      return metas[Math.floor(rng() * metas.length)].id;
    });
    var colors = trayColors(rng);
    return ids.map(function (id, i) {
      return { shapeId: id, colorIdx: colors[i] };
    });
  }

  /*
   * 「いらないブロック」を1つ選ぶ。単マス・2マスの救済ピースは除外し、
   * 3〜9マスの通常形状から選ぶ（4マス以上を優先）。可能なら元の計画ピースとは
   * 別の形状にする。
   */
  function pickBlocker(metas, avoidId, rng) {
    var preferred = [], fallback = [];
    for (var i = 0; i < metas.length; i++) {
      var m = metas[i];
      if (!m || m.id === avoidId) continue;
      var n = m.size;
      if (n < 3 || n > 9) continue;
      fallback.push(m);
      if (n >= 4) preferred.push(m);
    }
    var pool = preferred.length ? preferred : fallback;
    if (!pool.length) return null;
    return pool[Math.floor(rng() * pool.length)];
  }

  /*
   * dealTray(board, rng?, opts?) -> [{shapeId, colorIdx} x3]
   * opts.shapes で形状リストを差し替え可能（テスト・特殊モード用）。
   * opts.offPlanRate で計画外率を変更可能（デフォルト 1/3 = 約3回に1回・1個だけ）。
   * opts.randomRate (0..1) でトレイごと完全ランダムになる割合を指定できる。
   *   1 のときは探索・救済なしの完全ランダム（全候補から純粋抽選）。
   * opts.forceRandom === true で探索せず3個とも完全ランダムに配る。
   */
  function dealTray(board, rng, opts) {
    rng = normalizeRng(rng);
    opts = opts || {};
    var shapes = opts.shapes || getShapes();
    if (!shapes || !shapes.length) {
      throw new Error('BB_ENGINE.dealTray: BB_DATA.SHAPES が未読み込みです');
    }
    var metas = [];
    shapes.forEach(function (s) {
      var m = shapeMeta(s);
      if (m) metas.push(m);
    });
    if (opts.forceRandom === true) return randomTray(metas, rng);

    /* スコア連動の難易度: randomRate が高いほど「トレイごと完全ランダム」の割合が増える。
       1 以上ならスマート補正・計画探索なしの完全ランダム配牌。 */
    var randomRate = Number(opts.randomRate) || 0;
    if (randomRate >= 1) return randomTray(metas, rng);
    if (randomRate > 0 && rng() < randomRate) return randomTray(metas, rng);

    var offPlanRate = (typeof opts.offPlanRate === 'number') ? opts.offPlanRate : (1 / 3);
    var offPlan = rng() < offPlanRate;

    var bits = boardToBits(board || createBoard());
    var fills = fillsOf(bits.lo, bits.hi);
    var root = {
      lo: bits.lo, hi: bits.hi, filled: bits.filled,
      rowFill: fills.rowFill, colFill: fills.colFill,
      potential: potentialOf(fills.rowFill, fills.colFill),
      totalLines: 0, sizeSum: 0, pieces: [], lastShape: null, score: 0
    };

    var BEAM = 80;
    var plannedIds = null;

    // --- 第1手・第2手: ビーム探索 ---
    var beam = [root];
    var depth;
    for (depth = 0; depth < 2 && beam.length; depth++) {
      var children = [];
      var topK = depth === 0 ? 4 : 3;
      beam.forEach(function (state) {
        shuffled(metas, rng).forEach(function (meta) {
          var placements = placementsOf(meta);
          var best = []; // この形状の上位配置（記述子）
          for (var i = 0; i < placements.length; i++) {
            var ev = evalPlacement(state, meta, placements[i]);
            if (!ev) continue;
            ev.score = intermediateScore(state, ev, rng);
            if (best.length < topK) {
              best.push(ev);
            } else {
              var minIdx = 0;
              for (var j = 1; j < best.length; j++) {
                if (best[j].score < best[minIdx].score) minIdx = j;
              }
              if (ev.score > best[minIdx].score) best[minIdx] = ev;
            }
          }
          best.forEach(function (ev) {
            var child = materialize(state, ev);
            child.score = ev.score;
            children.push(child);
          });
        });
      });
      beam = selectBeam(children, BEAM, rng);
    }

    // --- 第3手: 全配置を評価し、最良／全消し候補を集める ---
    var allClearCandidates = [];
    var nearBest = [];
    var bestScore = -Infinity;
    var EPS = 18; // ほぼ同点とみなす幅（ライン1本分には届かない）
    var done = false;
    if (beam.length && beam[0].pieces.length === 2) {
      for (var bi = 0; bi < beam.length && !done; bi++) {
        var state2 = beam[bi];
        var order = shuffled(metas, rng);
        for (var mi = 0; mi < order.length && !done; mi++) {
          var meta = order[mi];
          var placements = placementsOf(meta);
          for (var pi = 0; pi < placements.length; pi++) {
            var ev = evalPlacement(state2, meta, placements[pi]);
            if (!ev) continue;
            var t = terminalScore(state2, ev);
            if (t.allClear) {
              allClearCandidates.push(state2.pieces.concat([meta.id]));
              if (allClearCandidates.length >= 24) { done = true; break; }
              continue;
            }
            if (allClearCandidates.length) continue; // 全消しがあれば他は不要
            if (t.score > bestScore) {
              bestScore = t.score;
              nearBest = nearBest.filter(function (cand) {
                return cand.score >= bestScore - EPS;
              });
            }
            if (t.score >= bestScore - EPS && nearBest.length < 64) {
              nearBest.push({
                score: t.score,
                pieces: state2.pieces.concat([meta.id])
              });
            }
          }
        }
      }
    }

    if (allClearCandidates.length) {
      plannedIds = allClearCandidates[Math.floor(rng() * allClearCandidates.length)];
    } else if (nearBest.length) {
      plannedIds = nearBest[Math.floor(rng() * nearBest.length)].pieces;
    } else if (beam.length && beam[0].pieces.length) {
      // 3手目まで置ける組み合わせが無い等: 置けた分＋ランダムで補う（救済はしない）
      var partial = beam[Math.floor(rng() * beam.length)].pieces.slice();
      while (partial.length < 3) {
        partial.push(metas[Math.floor(rng() * metas.length)].id);
      }
      plannedIds = partial.slice(0, 3);
    } else {
      // 何も置けない盤面: ランダム配布（ゲームオーバー判定は app 側）
      plannedIds = [0, 1, 2].map(function () {
        return metas[Math.floor(rng() * metas.length)].id;
      });
    }

    // --- 約3回に1回: 1個だけ「いらないブロック」に差し替える ---
    var ids = plannedIds.slice(0, 3);
    if (offPlan) {
      var slot = Math.floor(rng() * 3);
      var blocker = pickBlocker(metas, ids[slot], rng);
      if (blocker) ids[slot] = blocker.id;
    }

    // --- 色決め（3個全部同じ色は避ける） ---
    var colors = trayColors(rng);
    return ids.map(function (id, i) {
      return { shapeId: id, colorIdx: colors[i] };
    });
  }

  /* ------------------------------------------------------------------ */
  /* 色・ブロック描画                                                    */
  /* ------------------------------------------------------------------ */

  function parseHex(hex) {
    if (typeof hex !== 'string') return [128, 128, 128];
    var h = hex.replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  // amount: -1（黒）〜 +1（白）。0 で元の色。
  function shadeColor(hex, amount) {
    var rgb = parseHex(hex);
    var out = rgb.map(function (v) {
      var nv = amount >= 0
        ? v + (255 - v) * amount
        : v * (1 + amount);
      return Math.max(0, Math.min(255, Math.round(nv)));
    });
    return '#' + out.map(function (v) {
      return ('0' + v.toString(16)).slice(-2);
    }).join('');
  }

  var clipSeq = 0;

  /* ================================================================== */
  /* スキン質感エフェクト                                                */
  /* ================================================================== */

  var currentSkin = 'skin_classic';
  function setSkin(id) { currentSkin = String(id || 'skin_classic'); }
  function getSkin() { return currentSkin; }

  function skinFx(id) {
    var d = getData();
    var map = d && d.SKIN_FX;
    if (map && map[id]) return map[id];
    if (map && map.skin_classic) return map.skin_classic;
    return { fam: 'classic', a: '#ffffff', b: '#9fd8ff', glow: 'rgba(140,200,255,.35)' };
  }

  // 4方向に伸びるキラメキ（星形）のパス。r は半径。
  function sparklePath(x, y, r) {
    var k = Math.round(r * 0.22 * 10) / 10;
    return 'M' + x + ' ' + (y - r)
      + 'L' + (x + k) + ' ' + (y - k) + 'L' + (x + r) + ' ' + y
      + 'L' + (x + k) + ' ' + (y + k) + 'L' + x + ' ' + (y + r)
      + 'L' + (x - k) + ' ' + (y + k) + 'L' + (x - r) + ' ' + y
      + 'L' + (x - k) + ' ' + (y - k) + 'Z';
  }

  /*
   * skinLayers(fam, a, b, gid) -> SVG文字列
   * ブロック面の上に重ねる質感レイヤー。<defs> を含む場合がある。
   * gid は呼び出しごとに一意な接頭辞（グラデーションIDの衝突防止）。
   */
  function skinLayers(fam, a, b, gid) {
    var g;
    switch (fam) {
      case 'crystal':
        g = '<linearGradient id="' + gid + 'c" x1="0" y1="0" x2="1" y2="1">'
          + '<stop offset="0" stop-color="#ffffff" stop-opacity=".92"/>'
          + '<stop offset=".42" stop-color="' + a + '" stop-opacity=".28"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity=".08"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<polygon points="18,18 50,50 82,18" fill="url(#' + gid + 'c)" opacity=".5"/>'
          + '<polygon points="0,0 46,0 18,18" fill="#fff" opacity=".5"/>'
          + '<path d="M18 18 50 50 82 82" stroke="#fff" stroke-opacity=".5" stroke-width="2" fill="none"/>'
          + '<path d="M82 18 50 50 18 82" stroke="' + b + '" stroke-opacity=".45" stroke-width="1.6" fill="none"/>'
          + '<path d="M12 30 30 12" stroke="#fff" stroke-width="4" stroke-opacity=".35" stroke-linecap="round"/>'
          + '<path d="' + sparklePath(72, 28, 9) + '" fill="#fff" opacity=".85"/>'
          + '<path d="' + sparklePath(30, 74, 6) + '" fill="#fff" opacity=".6"/>';
      case 'neon':
        g = '<linearGradient id="' + gid + 'n" x1="0" y1="0" x2="0" y2="1">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".5"/>'
          + '<stop offset=".5" stop-color="' + a + '" stop-opacity="0"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity=".45"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect x="0" y="0" width="100" height="100" fill="url(#' + gid + 'n)" opacity=".7"/>'
          + '<path d="M30 14v72M70 14v72M14 30h72M14 70h72" stroke="' + a + '" stroke-width="1.6" stroke-opacity=".6"/>'
          + '<circle cx="30" cy="30" r="3.2" fill="' + a + '"/>'
          + '<circle cx="70" cy="70" r="3.2" fill="' + b + '"/>'
          + '<circle cx="30" cy="70" r="2.2" fill="' + b + '" opacity=".9"/>'
          + '<circle cx="70" cy="30" r="2.2" fill="' + a + '" opacity=".9"/>'
          + '<rect x="2" y="2" width="96" height="96" rx="14" fill="none" stroke="' + a + '" stroke-width="2" stroke-opacity=".8"/>'
          + '<path d="' + sparklePath(20, 20, 6) + '" fill="#fff" opacity=".8"/>';
      case 'gold':
        g = '<linearGradient id="' + gid + 'g" x1="0" y1="0" x2="1" y2="1">'
          + '<stop offset="0" stop-color="#fffdf0" stop-opacity=".95"/>'
          + '<stop offset=".22" stop-color="' + a + '" stop-opacity=".5"/>'
          + '<stop offset=".5" stop-color="' + b + '" stop-opacity=".14"/>'
          + '<stop offset=".74" stop-color="#fff" stop-opacity=".6"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity=".32"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'g)" opacity=".62"/>'
          + '<polygon points="10,0 32,0 18,100 -2,100" fill="#fff" opacity=".22"/>'
          + '<polygon points="46,0 56,0 42,100 32,100" fill="#fff" opacity=".16"/>'
          + '<circle cx="78" cy="20" r="1.8" fill="#fff" opacity=".7"/>'
          + '<circle cx="24" cy="64" r="1.5" fill="#fff" opacity=".55"/>'
          + '<circle cx="66" cy="82" r="1.4" fill="#fff" opacity=".5"/>'
          + '<path d="' + sparklePath(74, 26, 9) + '" fill="#fff" opacity=".9"/>';
      case 'jelly':
        g = '<radialGradient id="' + gid + 'j" cx=".35" cy=".28" r=".6">'
          + '<stop offset="0" stop-color="#fff" stop-opacity=".78"/>'
          + '<stop offset=".55" stop-color="' + a + '" stop-opacity=".26"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity="0"/></radialGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'j)"/>'
          + '<ellipse cx="36" cy="23" rx="24" ry="9.5" transform="rotate(-18 36 23)" fill="#fff" opacity=".58"/>'
          + '<circle cx="73" cy="34" r="4" fill="#fff" opacity=".42"/>'
          + '<circle cx="66" cy="76" r="3" fill="#fff" opacity=".34"/>'
          + '<circle cx="24" cy="68" r="2.4" fill="#fff" opacity=".3"/>'
          + '<rect x="0" y="76" width="100" height="24" fill="' + b + '" opacity=".16"/>';
      case 'cosmic':
        g = '<radialGradient id="' + gid + 's" cx=".34" cy=".34" r=".75">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".55"/>'
          + '<stop offset=".55" stop-color="' + b + '" stop-opacity=".24"/>'
          + '<stop offset="1" stop-color="#0a0620" stop-opacity=".55"/></radialGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 's)"/>'
          + '<path d="M8 80C34 64 58 42 92 16" stroke="' + a + '" stroke-width="3" stroke-opacity=".3" fill="none" stroke-linecap="round"/>'
          + '<circle cx="22" cy="26" r="1.3" fill="#fff" opacity=".95"/>'
          + '<circle cx="56" cy="18" r="1" fill="#fff" opacity=".8"/>'
          + '<circle cx="80" cy="46" r="1.2" fill="#fff" opacity=".85"/>'
          + '<circle cx="34" cy="58" r=".9" fill="#fff" opacity=".7"/>'
          + '<circle cx="66" cy="72" r="1.1" fill="#fff" opacity=".8"/>'
          + '<path d="' + sparklePath(70, 30, 8) + '" fill="#fff" opacity=".9"/>';
      case 'washi':
        g = '<linearGradient id="' + gid + 'w" x1="0" y1="0" x2="0" y2="1">'
          + '<stop offset="0" stop-color="#fff" stop-opacity=".2"/>'
          + '<stop offset=".5" stop-color="#fff" stop-opacity="0"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity=".16"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'w)"/>'
          + '<path d="M14 24h18M44 20h12M62 34h20M20 52h22M50 60h18M28 78h26" stroke="' + a + '" stroke-width="1.2" stroke-opacity=".26"/>'
          + '<path d="M10 42h10M70 46h14M40 86h14" stroke="' + b + '" stroke-width="1" stroke-opacity=".22"/>'
          + '<circle cx="30" cy="36" r="1.2" fill="#fff" opacity=".32"/>'
          + '<circle cx="68" cy="68" r="1" fill="#fff" opacity=".26"/>';
      case 'obsidian':
        g = '<linearGradient id="' + gid + 'o" x1="0" y1="0" x2="1" y2="1">'
          + '<stop offset="0" stop-color="#000" stop-opacity=".5"/>'
          + '<stop offset=".5" stop-color="' + a + '" stop-opacity=".1"/>'
          + '<stop offset="1" stop-color="#000" stop-opacity=".55"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'o)"/>'
          + '<path d="M6 6 50 50 6 94" stroke="' + a + '" stroke-width="2" stroke-opacity=".85" fill="none"/>'
          + '<path d="M94 6 50 50 94 94" stroke="' + b + '" stroke-width="1.4" stroke-opacity=".5" fill="none"/>'
          + '<path d="M16 16 34 34" stroke="#fff" stroke-width="5" stroke-opacity=".22" stroke-linecap="round"/>'
          + '<path d="' + sparklePath(76, 26, 6) + '" fill="' + a + '" opacity=".9"/>';
      case 'holo':
        g = '<linearGradient id="' + gid + 'h" x1="0" y1="0" x2="1" y2="1">'
          + '<stop offset="0" stop-color="#ff7ad9" stop-opacity=".55"/>'
          + '<stop offset=".25" stop-color="#ffe98a" stop-opacity=".45"/>'
          + '<stop offset=".5" stop-color="#7df0ff" stop-opacity=".5"/>'
          + '<stop offset=".75" stop-color="#a7ff9e" stop-opacity=".4"/>'
          + '<stop offset="1" stop-color="' + a + '" stop-opacity=".5"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'h)" opacity=".55"/>'
          + '<polygon points="0,60 40,0 58,0 12,100 0,100" fill="#fff" opacity=".28"/>'
          + '<polygon points="52,0 64,0 28,100 16,100" fill="#fff" opacity=".18"/>'
          + '<polygon points="80,0 92,0 64,100 52,100" fill="#fff" opacity=".12"/>'
          + '<path d="' + sparklePath(74, 26, 7) + '" fill="#fff" opacity=".85"/>';
      case 'aqua':
        g = '<linearGradient id="' + gid + 'a" x1="0" y1="0" x2="0" y2="1">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".45"/>'
          + '<stop offset=".6" stop-color="' + b + '" stop-opacity=".14"/>'
          + '<stop offset="1" stop-color="#023a5a" stop-opacity=".35"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'a)"/>'
          + '<path d="M-4 30c18-11 32 11 50 0s32 11 58 0" stroke="#fff" stroke-width="2.4" stroke-opacity=".3" fill="none"/>'
          + '<path d="M-4 58c18-11 32 11 50 0s32 11 58 0" stroke="#fff" stroke-width="2" stroke-opacity=".2" fill="none"/>'
          + '<path d="M-4 84c18-11 32 11 50 0s32 11 58 0" stroke="#fff" stroke-width="1.8" stroke-opacity=".15" fill="none"/>'
          + '<circle cx="66" cy="22" r="3" fill="#fff" opacity=".35"/>'
          + '<circle cx="30" cy="72" r="2.2" fill="#fff" opacity=".3"/>'
          + '<circle cx="78" cy="64" r="1.6" fill="#fff" opacity=".3"/>';
      case 'soft':
        g = '<radialGradient id="' + gid + 'f" cx=".38" cy=".3" r=".62">'
          + '<stop offset="0" stop-color="#fff" stop-opacity=".5"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity="0"/></radialGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'f)"/>'
          + '<ellipse cx="38" cy="26" rx="26" ry="12" transform="rotate(-16 38 26)" fill="#fff" opacity=".24"/>'
          + '<circle cx="24" cy="62" r="1.6" fill="#fff" opacity=".2"/>'
          + '<circle cx="72" cy="38" r="1.4" fill="#fff" opacity=".18"/>'
          + '<circle cx="58" cy="76" r="1.8" fill="#fff" opacity=".16"/>'
          + '<rect width="100" height="100" fill="' + b + '" opacity=".07"/>';
      case 'arcane':
        g = '<radialGradient id="' + gid + 'm" cx=".5" cy=".5" r=".7">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".6"/>'
          + '<stop offset=".6" stop-color="' + b + '" stop-opacity=".16"/>'
          + '<stop offset="1" stop-color="#1a0b3a" stop-opacity=".3"/></radialGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'm)"/>'
          + '<circle cx="50" cy="50" r="27" fill="none" stroke="' + a + '" stroke-width="1.6" stroke-opacity=".5"/>'
          + '<path d="M50 22 58 46 82 50 58 54 50 78 42 54 18 50 42 46z" fill="' + b + '" opacity=".32"/>'
          + '<path d="' + sparklePath(50, 50, 9) + '" fill="#fff" opacity=".8"/>'
          + '<circle cx="22" cy="24" r="1.4" fill="#fff" opacity=".8"/>'
          + '<circle cx="78" cy="76" r="1.2" fill="#fff" opacity=".7"/>';
      case 'scale':
        g = '<linearGradient id="' + gid + 'q" x1="0" y1="0" x2="0" y2="1">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".4"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity=".25"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'q)"/>'
          + '<path d="M0 34c0 9 7 16 16 16s16-7 16-16" stroke="' + a + '" stroke-width="2" stroke-opacity=".55" fill="none"/>'
          + '<path d="M34 34c0 9 7 16 16 16s16-7 16-16" stroke="' + a + '" stroke-width="2" stroke-opacity=".55" fill="none"/>'
          + '<path d="M68 34c0 9 7 16 16 16s16-7 16-16" stroke="' + a + '" stroke-width="2" stroke-opacity=".55" fill="none"/>'
          + '<path d="M-16 66c0 9 7 16 16 16s16-7 16-16M18 66c0 9 7 16 16 16s16-7 16-16M52 66c0 9 7 16 16 16s16-7 16-16M86 66c0 9 7 16 16 16s16-7 16-16" stroke="' + b + '" stroke-width="1.8" stroke-opacity=".45" fill="none"/>'
          + '<path d="M12 20 22 28" stroke="#fff" stroke-width="3" stroke-opacity=".25" stroke-linecap="round"/>';
      case 'radiant':
        g = '<radialGradient id="' + gid + 'r" cx=".5" cy=".46" r=".62">'
          + '<stop offset="0" stop-color="#fff" stop-opacity=".8"/>'
          + '<stop offset=".5" stop-color="' + a + '" stop-opacity=".26"/>'
          + '<stop offset="1" stop-color="' + b + '" stop-opacity=".1"/></radialGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'r)"/>'
          + '<path d="M50 8v22M50 70v22M8 50h22M70 50h22M20 20l14 14M66 66l14 14M80 20 66 34M34 66 20 80" stroke="#fff" stroke-width="2" stroke-opacity=".35"/>'
          + '<circle cx="50" cy="50" r="13" fill="#fff" opacity=".3"/>'
          + '<path d="' + sparklePath(50, 50, 10) + '" fill="#fff" opacity=".95"/>';
      case 'ember':
        g = '<radialGradient id="' + gid + 'e" cx=".5" cy=".88" r=".85">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".85"/>'
          + '<stop offset=".5" stop-color="' + b + '" stop-opacity=".45"/>'
          + '<stop offset="1" stop-color="#2a0600" stop-opacity=".35"/></radialGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'e)"/>'
          + '<path d="M50 58c8 8 12 12 12 18a12 12 0 0 1-24 0c0-6 4-10 12-18z" fill="#fff" opacity=".22"/>'
          + '<circle cx="30" cy="34" r="1.8" fill="' + a + '" opacity=".9"/>'
          + '<circle cx="70" cy="26" r="1.3" fill="' + a + '" opacity=".8"/>'
          + '<circle cx="78" cy="52" r="1.6" fill="' + b + '" opacity=".8"/>'
          + '<circle cx="22" cy="58" r="1.2" fill="' + b + '" opacity=".7"/>'
          + '<path d="' + sparklePath(64, 34, 7) + '" fill="#fff" opacity=".85"/>';
      case 'aurora':
        g = '<linearGradient id="' + gid + 'u" x1="0" y1="0" x2="0" y2="1">'
          + '<stop offset="0" stop-color="' + a + '" stop-opacity=".55"/>'
          + '<stop offset=".35" stop-color="#fff" stop-opacity=".2"/>'
          + '<stop offset=".65" stop-color="' + b + '" stop-opacity=".45"/>'
          + '<stop offset="1" stop-color="' + a + '" stop-opacity=".3"/></linearGradient>';
        return '<defs>' + g + '</defs>'
          + '<rect width="100" height="100" fill="url(#' + gid + 'u)" opacity=".8"/>'
          + '<path d="M-4 30c20 18 30-18 50 0s30 18 58 0" stroke="#fff" stroke-width="4" stroke-opacity=".3" fill="none"/>'
          + '<path d="M-4 56c20 18 30-18 50 0s30 18 58 0" stroke="' + a + '" stroke-width="3.4" stroke-opacity=".25" fill="none"/>'
          + '<path d="M-4 82c20 18 30-18 50 0s30 18 58 0" stroke="' + b + '" stroke-width="3" stroke-opacity=".22" fill="none"/>'
          + '<circle cx="24" cy="18" r="1.2" fill="#fff" opacity=".85"/>'
          + '<circle cx="74" cy="70" r="1.4" fill="#fff" opacity=".8"/>';
      default:
        return '';
    }
  }

  /*
   * blockHTML(colorIdx, size?, palette?, skinId?) -> SVG文字列
   * 本家風ブロック: 平らな面＋4辺の台形ベベル（上=最明、下=最暗、左右=中間）、
   * 小さい角丸。その上にスキン固有の質感（ファセット／ネオン／金粉／
   * ゼリー光沢／星屑／和紙／黒曜エッジ／ホログラム…）を重ねる。
   * size は px（省略時は 100%）。palette は9色hex配列（スキン用）。
   * skinId を省くと BB_ENGINE.setSkin() で設定中のスキンを使う。
   */
  function blockHTML(colorIdx, size, palette, skinId) {
    var colors = getColors(palette);
    var base = colors[((colorIdx | 0) % colors.length + colors.length) % colors.length];
    var top = shadeColor(base, 0.45);
    var left = shadeColor(base, 0.18);
    var right = shadeColor(base, -0.18);
    var bottom = shadeColor(base, -0.38);
    var clipId = 'bbclip' + (++clipSeq);
    var fx = skinFx(skinId || currentSkin);
    var extra = skinLayers(fx.fam, fx.a || '#ffffff', fx.b || '#9fd8ff', 'bbg' + clipSeq);
    var edge = (fx.fam === 'neon' || fx.fam === 'obsidian' || fx.fam === 'arcane' || fx.fam === 'aurora')
      ? '<rect x="1" y="1" width="98" height="98" rx="14" fill="none" stroke="' + (fx.a || '#fff') + '"'
        + ' stroke-width="2.4" stroke-opacity=".55"/>'
      : '<rect x="1" y="1" width="98" height="98" rx="14" fill="none"'
        + ' stroke="rgba(0,0,0,0.22)" stroke-width="2"/>';
    var dim = (typeof size === 'number' && size > 0)
      ? ' width="' + size + '" height="' + size + '"'
      : ' width="100%" height="100%"';
    return '<svg' + dim + ' viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"'
      + ' style="display:block" aria-hidden="true">'
      + '<defs><clipPath id="' + clipId + '">'
      + '<rect x="1" y="1" width="98" height="98" rx="14"/></clipPath></defs>'
      + '<g clip-path="url(#' + clipId + ')">'
      + '<rect x="0" y="0" width="100" height="100" fill="' + base + '"/>'
      + '<polygon points="0,0 100,0 82,18 18,18" fill="' + top + '"/>'
      + '<polygon points="0,100 18,82 82,82 100,100" fill="' + bottom + '"/>'
      + '<polygon points="0,0 18,18 18,82 0,100" fill="' + left + '"/>'
      + '<polygon points="100,0 100,100 82,82 82,18" fill="' + right + '"/>'
      + '<rect x="18" y="18" width="64" height="64" fill="' + base + '"/>'
      + '<rect x="18" y="18" width="64" height="64" fill="rgba(255,255,255,0.08)"/>'
      + extra
      + '</g>'
      + edge
      + '</svg>';
  }

  function blockElement(colorIdx, size, palette, skinId) {
    var el = document.createElement('div');
    el.className = 'bb-block';
    el.style.width = size + 'px';
    el.style.height = size + 'px';
    el.innerHTML = blockHTML(colorIdx, size, palette, skinId);
    return el;
  }

  /*
   * pieceElement(shape, colorIdx, cellSize, opts?) -> DOM要素
   * opts: { palette, gap（セル間隔px, 既定1）, greyed（置けない表示）, opacity }
   * 要素サイズは形状の外接矩形 × cellSize。dataset.shapeId を持つ。
   */
  function pieceElement(shape, colorIdx, cellSize, opts) {
    opts = opts || {};
    var m = shapeMeta(resolveShape(shape));
    var el = document.createElement('div');
    el.className = 'bb-piece';
    if (!m) return el;
    var gap = (typeof opts.gap === 'number') ? opts.gap : 1;
    el.style.position = 'relative';
    el.style.width = (m.w * cellSize) + 'px';
    el.style.height = (m.h * cellSize) + 'px';
    el.style.flex = 'none';
    if (m.id) el.dataset.shapeId = m.id;
    if (opts.greyed) {
      el.style.filter = 'grayscale(0.9)';
      el.style.opacity = '0.45';
    } else if (typeof opts.opacity === 'number') {
      el.style.opacity = String(opts.opacity);
    }
    m.cells.forEach(function (c) {
      var cell = document.createElement('div');
      cell.className = 'bb-piece-cell';
      cell.style.position = 'absolute';
      cell.style.left = (c[0] * cellSize + gap / 2) + 'px';
      cell.style.top = (c[1] * cellSize + gap / 2) + 'px';
      cell.style.width = (cellSize - gap) + 'px';
      cell.style.height = (cellSize - gap) + 'px';
      cell.innerHTML = blockHTML(colorIdx, null, opts.palette, opts.skin);
      el.appendChild(cell);
    });
    return el;
  }

  /*
   * renderBoard(el, board, opts?)
   * 8x8グリッドを el の中に構築し、変わったセルだけ更新する。
   * opts: {
   *   cellSize: px（省略時は el の幅に合わせた 1fr グリッド）,
   *   gap: px（既定2）,
   *   palette / skinPalette: 9色hex配列,
   *   emptyColor: 空セルの色,
   *   ghost: {shape|shapeId, x, y, colorIdx, valid} 配置プレビュー,
   *   ghostCells: index配列（ghost の代わり）, ghostColor, ghostValid,
   *   highlightRows: [行...], highlightCols: [列...] 消えるライン強調
   * }
   */
  function renderBoard(el, board, opts) {
    if (!el || typeof document === 'undefined') return;
    opts = opts || {};
    /* v38: 盤面サイズを指定できる（既定は従来どおり 8x8、巨大盤面は 16x16） */
    var SIZE_N = (typeof opts.size === 'number' && opts.size > 0) ? Math.floor(opts.size) : SIZE;
    var CELLS_N = SIZE_N * SIZE_N;
    var palette = getColors(opts.palette || opts.skinPalette);
    var gap = (typeof opts.gap === 'number') ? opts.gap : 2;
    var cellSize = (typeof opts.cellSize === 'number' && opts.cellSize > 0)
      ? opts.cellSize : null;
    var emptyColor = opts.emptyColor || 'rgba(0,0,0,0.22)';

    // ゴーストセル集合
    var ghostSet = {};
    var ghostColor = (typeof opts.ghostColor === 'number') ? opts.ghostColor : 0;
    var ghostValid = opts.ghostValid !== false;
    if (opts.ghost) {
      var gm = shapeMeta(resolveShape(opts.ghost.shape || opts.ghost.shapeId || opts.ghost));
      if (gm) {
        gm.cells.forEach(function (c) {
          var gx = opts.ghost.x + c[0], gy = opts.ghost.y + c[1];
          if (gx >= 0 && gx < SIZE_N && gy >= 0 && gy < SIZE_N) ghostSet[gy * SIZE_N + gx] = true;
        });
      }
      if (typeof opts.ghost.colorIdx === 'number') ghostColor = opts.ghost.colorIdx;
      if (opts.ghost.valid === false) ghostValid = false;
    }
    if (opts.ghostCells) {
      opts.ghostCells.forEach(function (i) { ghostSet[i] = true; });
    }
    var hlRows = {}, hlCols = {};
    (opts.highlightRows || []).forEach(function (r) { hlRows[r] = true; });
    (opts.highlightCols || []).forEach(function (c) { hlCols[c] = true; });

    // グリッド構築（初回 or サイズ変更時）
    var layoutKey = (cellSize || 'fr') + '/' + gap + '/' + SIZE_N;
    if (!el._bbCells || el._bbLayoutKey !== layoutKey) {
      el.innerHTML = '';
      el.classList.add('bb-board');
      el.style.display = 'grid';
      el.style.gridTemplateColumns = cellSize
        ? 'repeat(' + SIZE_N + ', ' + cellSize + 'px)'
        : 'repeat(' + SIZE_N + ', 1fr)';
      el.style.gridTemplateRows = cellSize
        ? 'repeat(' + SIZE_N + ', ' + cellSize + 'px)'
        : 'repeat(' + SIZE_N + ', 1fr)';
      el.style.gap = gap + 'px';
      if (!cellSize) el.style.aspectRatio = '1 / 1';
      el._bbCells = [];
      el._bbSigs = [];
      for (var i = 0; i < CELLS_N; i++) {
        var cell = document.createElement('div');
        cell.className = 'bb-cell';
        cell.dataset.index = String(i);
        cell.dataset.x = String(i % SIZE_N);
        cell.dataset.y = String(Math.floor(i / SIZE_N));
        cell.style.position = 'relative';
        cell.style.borderRadius = '18%';
        cell.style.overflow = 'hidden';
        el.appendChild(cell);
        el._bbCells.push(cell);
        el._bbSigs.push(null);
      }
      el._bbLayoutKey = layoutKey;
    }

    var paletteKey = palette.join(',');
    var skinId = opts.skin || currentSkin;
    for (var j = 0; j < CELLS_N; j++) {
      var x = j % SIZE_N, y = Math.floor(j / SIZE_N);
      var value = board ? (board[j] | 0) : 0;
      var isGhost = !!ghostSet[j] && value === 0;
      var highlighted = !!(hlRows[y] || hlCols[x]);
      var sig = value + '|' + (isGhost ? ghostColor + (ghostValid ? 'v' : 'x') : '-')
        + '|' + (highlighted ? 'h' : '-') + '|' + paletteKey + '|' + emptyColor + '|' + skinId;
      if (el._bbSigs[j] === sig) continue;
      el._bbSigs[j] = sig;
      var cellEl = el._bbCells[j];
      cellEl.classList.toggle('bb-cell-filled', value > 0);
      cellEl.classList.toggle('bb-cell-ghost', isGhost);
      cellEl.classList.toggle('bb-cell-highlight', highlighted);
      if (value > 0) {
        cellEl.style.background = 'transparent';
        cellEl.style.filter = highlighted ? 'brightness(1.45) saturate(1.2)' : '';
        cellEl.style.boxShadow = highlighted
          ? '0 0 0 2px rgba(255,255,255,0.9), 0 0 12px rgba(255,255,255,0.7)'
          : '';
        cellEl.innerHTML = blockHTML(value - 1, null, palette, skinId);
      } else if (isGhost) {
        cellEl.style.background = highlighted
          ? 'rgba(255,255,255,0.35)' : emptyColor;
        cellEl.style.filter = '';
        cellEl.style.boxShadow = '';
        cellEl.innerHTML = '<div style="position:absolute;inset:0;opacity:'
          + (ghostValid ? '0.55' : '0.35') + ';'
          + (ghostValid ? '' : 'filter:grayscale(0.8) sepia(1) hue-rotate(-40deg);')
          + '">' + blockHTML(ghostColor, null, palette, skinId) + '</div>';
      } else {
        cellEl.style.background = highlighted
          ? 'rgba(255,255,255,0.38)' : emptyColor;
        cellEl.style.filter = '';
        cellEl.style.boxShadow = highlighted
          ? 'inset 0 0 0 2px rgba(255,255,255,0.8)' : '';
        cellEl.innerHTML = '';
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* パーティクル / 紙吹雪（canvas、軽量、アイドル時は rAF 停止）        */
  /* ------------------------------------------------------------------ */

  var particleSystems = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;

  function getParticleSystem(container) {
    if (!container || typeof document === 'undefined') return null;
    var sys = particleSystems && particleSystems.get(container);
    if (sys) return sys;
    var canvas = document.createElement('canvas');
    canvas.className = 'bb-particles';
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.style.zIndex = '60';
    if (typeof getComputedStyle !== 'undefined'
        && getComputedStyle(container).position === 'static') {
      container.style.position = 'relative';
    }
    container.appendChild(canvas);
    sys = {
      canvas: canvas,
      ctx: canvas.getContext('2d'),
      particles: [],
      raf: 0,
      last: 0
    };
    if (particleSystems) particleSystems.set(container, sys);
    return sys;
  }

  function resizeCanvas(container, sys) {
    var w = container.clientWidth || 300;
    var h = container.clientHeight || 300;
    var dpr = Math.min(2, (global.devicePixelRatio || 1));
    sys.canvas.width = Math.round(w * dpr);
    sys.canvas.height = Math.round(h * dpr);
    sys.w = w; sys.h = h; sys.dpr = dpr;
  }

  function particleLoop(container, sys, now) {
    var dt = Math.min(0.05, (now - sys.last) / 1000 || 0.016);
    sys.last = now;
    var ctx = sys.ctx;
    ctx.setTransform(sys.dpr, 0, 0, sys.dpr, 0, 0);
    ctx.clearRect(0, 0, sys.w, sys.h);
    var alive = [];
    for (var i = 0; i < sys.particles.length; i++) {
      var p = sys.particles[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      p.vy += p.gravity * dt;
      p.vx *= (1 - p.drag * dt);
      p.vy *= (1 - p.drag * dt * 0.4);
      p.x += p.vx * dt + Math.sin((p.age += dt) * p.swayFreq + p.phase) * p.sway;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      if (p.y > sys.h + 30) continue;
      alive.push(p);
      var alpha = Math.max(0, Math.min(1, p.life / p.fade));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 'star') {
        ctx.beginPath();
        for (var s = 0; s < 10; s++) {
          var ang = (s / 10) * Math.PI * 2 - Math.PI / 2;
          var rad = (s % 2 === 0) ? p.size / 2 : p.size / 5;
          var px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
          if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      } else {
        // 紙吹雪らしい長方形（回転でひらひら見せる）
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      }
      ctx.restore();
    }
    sys.particles = alive;
    if (alive.length) {
      sys.raf = requestAnimationFrame(function (t) {
        particleLoop(container, sys, t);
      });
    } else {
      sys.raf = 0;
      ctx.clearRect(0, 0, sys.w, sys.h);
      if (sys.canvas.parentNode === container) container.removeChild(sys.canvas);
      if (particleSystems) particleSystems.delete(container);
    }
  }

  function startParticles(container, sys) {
    resizeCanvas(container, sys);
    if (!sys.raf) {
      sys.last = (typeof performance !== 'undefined') ? performance.now() : 0;
      sys.raf = requestAnimationFrame(function (t) {
        particleLoop(container, sys, t);
      });
    }
  }

  function pickColors(opts) {
    if (opts && opts.colors && opts.colors.length) return opts.colors;
    return getColors(opts && opts.palette);
  }

  /*
   * burst(container, x, y, opts?) — (x, y) から放射状に飛ぶ粒子。
   * x, y は container 内の CSS px 座標。
   * opts: { count（既定28）, colors, power（初速）, size, gravity, shapes }
   * ライン消去で count≈55、全消しで confetti と併用、といった使い方。
   */
  function burst(container, x, y, opts) {
    opts = opts || {};
    var sys = getParticleSystem(container);
    if (!sys) return;
    var count = Math.min(220, opts.count || 28);
    var colors = pickColors(opts);
    var power = opts.power || 320;
    var size = opts.size || 9;
    var gravity = (typeof opts.gravity === 'number') ? opts.gravity : 900;
    var shapes = opts.shapes || ['rect', 'circle', 'star'];
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var speed = power * (0.25 + Math.random() * 0.95);
      sys.particles.push({
        x: x, y: y,
        vx: Math.cos(ang) * speed,
        vy: Math.sin(ang) * speed - power * 0.35,
        gravity: gravity, drag: 1.6,
        size: size * (0.5 + Math.random()),
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: shapes[Math.floor(Math.random() * shapes.length)],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 14,
        life: 0.7 + Math.random() * 0.8,
        fade: 0.45, age: 0, phase: Math.random() * 6.28,
        sway: 0, swayFreq: 0
      });
    }
    if (sys.particles.length > 600) {
      sys.particles.splice(0, sys.particles.length - 600);
    }
    startParticles(container, sys);
  }

  /*
   * confetti(container, count?, opts?) — 上から降る紙吹雪。
   * count 既定90（全消し向け）。ライン消去なら 55 程度を渡す。
   */
  function confetti(container, count, opts) {
    opts = opts || {};
    var sys = getParticleSystem(container);
    if (!sys) return;
    resizeCanvas(container, sys);
    var n = Math.min(260, (typeof count === 'number' && count > 0) ? count : 90);
    var colors = pickColors(opts);
    var size = opts.size || 10;
    for (var i = 0; i < n; i++) {
      sys.particles.push({
        x: Math.random() * sys.w,
        y: -20 - Math.random() * sys.h * 0.35,
        vx: (Math.random() - 0.5) * 60,
        vy: 90 + Math.random() * 160,
        gravity: 130, drag: 0.25,
        size: size * (0.6 + Math.random() * 0.9),
        color: colors[Math.floor(Math.random() * colors.length)],
        shape: Math.random() < 0.18 ? 'star' : 'rect',
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 10,
        life: 2.2 + Math.random() * 1.6,
        fade: 0.8, age: 0, phase: Math.random() * 6.28,
        sway: 0.7, swayFreq: 3 + Math.random() * 4
      });
    }
    if (sys.particles.length > 600) {
      sys.particles.splice(0, sys.particles.length - 600);
    }
    startParticles(container, sys);
  }

  function stopParticles(container) {
    var sys = particleSystems && particleSystems.get(container);
    if (!sys) return;
    if (sys.raf) cancelAnimationFrame(sys.raf);
    sys.particles = [];
    sys.raf = 0;
    if (sys.canvas.parentNode === container) container.removeChild(sys.canvas);
    particleSystems.delete(container);
  }

  /* ------------------------------------------------------------------ */

  global.BB_ENGINE = {
    SIZE: SIZE,
    FALLBACK_COLORS: FALLBACK_COLORS,
    createBoard: createBoard,
    cloneBoard: cloneBoard,
    idx: idx,
    countFilled: countFilled,
    isEmpty: isEmpty,
    getShapes: getShapes,
    shapeById: shapeById,
    normalizeShape: normalizeShape,
    canPlace: canPlace,
    place: place,
    linePreview: linePreview,
    placementsFor: placementsFor,
    findPlacements: placementsFor,
    anyPlaceable: anyPlaceable,
    isGameOver: isGameOver,
    dealTray: dealTray,
    scoreFor: scoreFor,
    scoreBreakdown: scoreBreakdown,
    shadeColor: shadeColor,
    blockElement: blockElement,
    pieceElement: pieceElement,
    blockHTML: blockHTML,
    setSkin: setSkin,
    getSkin: getSkin,
    skinFx: skinFx,
    renderBoard: renderBoard,
    burst: burst,
    confetti: confetti,
    stopParticles: stopParticles
  };
})(typeof window !== 'undefined' ? window : globalThis);
