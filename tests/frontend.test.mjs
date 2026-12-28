// frontend.test.mjs — 依存ゼロの最小テスト（node:test）
// 実行: node --test tests/frontend.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { minifyJs, minifyCss } from '../scripts/minify.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

// ブラウザ用スクリプトを window シム付きで読み込む
function loadFrontend(files) {
  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}
const ctx = loadFrontend(['public/js/data.js', 'public/js/engine.js', 'public/js/icons.js']);
const D = ctx.BB_DATA;
const E = ctx.BB_ENGINE;

/* ---------------- engine: 盤面ロジック ---------------- */

test('engine: 空盤面に置ける／重なりと盤外は置けない', () => {
  const board = E.createBoard();
  assert.equal(board.length, 64);
  assert.equal(E.canPlace(board, 'square2', 0, 0), true);
  assert.equal(E.canPlace(board, 'square2', 7, 7), false);
  assert.equal(E.canPlace(board, 'square2', -1, 0), false);
  const r = E.place(board, 'square2', 0, 0, 3);
  assert.equal(r.placedCount, 4);
  assert.equal(E.countFilled(r.board), 4);
  assert.equal(E.countFilled(board), 0, '元の盤面は変更されない');
  assert.equal(E.place(r.board, 'single', 0, 0, 0), null, '重なりは null');
});

test('engine: ライン消去（横・縦・同時）と全消し', () => {
  const board = E.createBoard();
  for (let x = 0; x < 7; x++) board[7 * 8 + x] = 1; // 最下段あと1マス
  const r = E.place(board, 'single', 7, 7, 0);
  assert.equal(r.clearedLines, 1);
  assert.deepEqual([...r.clearedRows], [7]);
  assert.equal(r.allClear, true);
  assert.equal(E.isEmpty(r.board), true);

  const board2 = E.createBoard();
  for (let y = 0; y < 7; y++) board2[y * 8 + 0] = 1; // 左列あと1マス
  for (let x = 1; x < 8; x++) board2[7 * 8 + x] = 1; // 最下段もあと1マス（左下共通）
  const r2 = E.place(board2, 'single', 0, 7, 0);
  assert.equal(r2.clearedLines, 2, '横縦同時消し');
  assert.equal(r2.allClear, true);
});

test('engine: スコア計算', () => {
  assert.equal(E.scoreFor(5, 0, 0, false), 5);
  assert.equal(E.scoreFor(5, 1, 1, false), 15);
  assert.equal(E.scoreFor(5, 2, 2, false), 50); // 5 + 30 * 1.5
  assert.equal(E.scoreFor(1, 1, 1, true), 311); // 全消し +300
  const b = E.scoreBreakdown(4, 1, 1, false);
  assert.equal(b.total, b.placement + b.lineBonus + b.allClearBonus);
});

test('engine: 配置候補とゲームオーバー判定', () => {
  const board = E.createBoard();
  assert.equal(E.placementsFor(board, 'single').length, 64);
  assert.equal(E.placementsFor(board, 'square3').length, 36);
  assert.equal(E.findPlacements, E.placementsFor, '別名は同一関数');
  const full = new Array(64).fill(1);
  assert.equal(E.anyPlaceable(full, ['single']), false);
  assert.equal(E.isGameOver(full, ['single', 'domino_h']), true);
  assert.equal(E.isGameOver(board, ['single']), false);
});

function canPlaceSequentially(board, pieces) {
  if (!pieces.length) return true;
  for (let i = 0; i < pieces.length; i++) {
    const rest = pieces.filter((_, j) => j !== i);
    for (const p of E.placementsFor(board, pieces[i].shapeId)) {
      const r = E.place(board, pieces[i].shapeId, p.x, p.y, pieces[i].colorIdx);
      if (r && canPlaceSequentially(r.board, rest)) return true;
    }
  }
  return false;
}

test('engine: 計画配布 dealTray の不変条件', () => {
  const shapeIds = new Set(D.SHAPES.map((s) => s.id));
  for (let seed = 0; seed < 25; seed++) {
    const tray = E.dealTray(E.createBoard(), seed);
    assert.equal(tray.length, 3);
    for (const piece of tray) {
      assert.ok(shapeIds.has(piece.shapeId), `実在する形状: ${piece.shapeId}`);
      assert.ok(Number.isInteger(piece.colorIdx) && piece.colorIdx >= 0 && piece.colorIdx <= 8);
    }
    // 空盤面では3個とも順に置き切れる配牌になる（計画配布の保証）
    assert.ok(canPlaceSequentially(E.createBoard(), tray), `seed=${seed} で置き切れる`);
    // 同じシードでは同じ配牌（決定的）
    if (seed < 5) assert.deepEqual(E.dealTray(E.createBoard(), seed), tray);
  }
});

/* ---------------- data: カタログ整合性 ---------------- */

test('data: BB_DATA のキー集合と別名', () => {
  assert.equal(Object.keys(D).length, 70);
  assert.equal(D.getItem, D.itemById);
  assert.equal(D.findItem, D.itemById);
  assert.equal(D.ratesForLevel, D.gachaRatesForLevel);
  assert.equal(D.activeEvents, D.eventForDate);
  assert.equal(D.rarityWeights, D.RARITY_WEIGHTS);
  assert.equal(Object.keys(D.CATALOG_BY_KIND).length, 6);
  assert.equal(D.CATALOG_BY_KIND.skin, D.CATALOG_BY_KIND.SKINS);
  assert.equal(D.CATALOG_BY_KIND.skin, D.CATALOG_BY_KIND.skins);
});

test('data: カタログ件数・id一意・レア度・価格の形', () => {
  /* v51: カタログは スキン（キャラ）/アイテム の2つだけ。
     スキン461 = 通常41 + ブロパス限定420（12テーマ×35点、v55で枠復活）。 */
  const expected = { skin: 461, item: 14 };
  const allIds = [];
  for (const cat of D.CATALOGS) {
    assert.equal(cat.items.length, expected[cat.kind], `${cat.kind} の件数`);
    for (const item of cat.items) {
      allIds.push(item.id);
      assert.ok(D.RARITIES.includes(item.rarity), `${item.id} のレア度 ${item.rarity}`);
      assert.ok(item.name && item.desc, `${item.id} に名前と説明がある`);
      if (item.price !== null) {
        const keys = Object.keys(item.price);
        assert.equal(keys.length, 1);
        assert.ok(keys[0] === 'coin' || keys[0] === 'gem');
        assert.ok(item.price[keys[0]] > 0);
      }
    }
  }
  assert.equal(allIds.length, 475);
  assert.equal(new Set(allIds).size, 475, 'カタログ全体で id が一意');
  const kinds = D.CATALOGS.map((c) => c.kind).sort();
  assert.equal(JSON.stringify([...kinds]), JSON.stringify(['item', 'skin']), 'v51: カタログはキャラ/アイテムのみ');
});

test('v45: キャラクター（スキン）システム — 全スキンにキット・新キャラ8体・割引効果なし', () => {
  for (const s of D.SKINS) {
    assert.ok(s.kit && s.kit.gadgets.length === 2 && s.kit.stars.length === 2 && s.kit.hyper, `${s.id} のキャラキット`);
    assert.ok(D.CHAR_ROLES[s.role], `${s.id} の役割`);
    assert.ok(D.CHAR_GADGETS[s.kit.gadgets[0]] && D.CHAR_GADGETS[s.kit.gadgets[1]], `${s.id} ガジェット実在`);
    assert.ok(D.CHAR_STARS[s.kit.stars[0]] && D.CHAR_STARS[s.kit.stars[1]], `${s.id} スタパ実在`);
    assert.ok(D.CHAR_HYPERS[s.kit.hyper], `${s.id} ハイパー実在`);
  }
  assert.equal(D.SKINS.length, 461, '通常41体＋ブロパス限定420体（v55で枠復活）');
  assert.ok(D.SKINS.some((s) => s.id === 'skin_ember_knight'), '新キャラ エンバーナイト');
  assert.ok(D.SKINS.some((s) => s.id === 'skin_golden_knight'), '新キャラ ゴールデンナイト');
  assert.equal(D.CHAR_GEARS.length, 10, 'ギア10種');
  assert.ok(D.CHAR_GEARS.every((g) => !/discount|割引|安く|セール/.test(JSON.stringify(g))), '価格を下げる効果は禁止');
  assert.ok(D.SKINS.every((s) => s.effect == null || !/discount|割引|セール/.test(String(s.effect.key) + String(s.effect.desc))), 'スキンに割引効果なし');
  assert.equal(D.CHAR_POWER_MAX, 11, 'パワーLv.1〜11');
  assert.equal(D.CHAR_POWER_COST.length, 10, 'Lv.1→11の10段階コスト');
});

test('v45: ガチャ通貨 — ウィークリー＆季節限定はコイン', () => {
  const weekly = D.GACHA_BANNERS.find((b) => b.id === 'gacha_weekly');
  const seasonal = D.GACHA_BANNERS.find((b) => b.id === 'gacha_seasonal');
  assert.ok(weekly.cost.coin > 0 && weekly.cost.gem === 0, 'ウィークリーはコイン');
  assert.ok(seasonal.cost.coin > 0 && seasonal.cost.gem === 0, '季節限定はコイン');
  assert.ok(weekly.cost10.coin === weekly.cost.coin, '10連価格');
  assert.ok(seasonal.cost10.coin === seasonal.cost.coin, '10連価格');
});

test('v45: クエスト — モード指定クエストと文言バリエーション', () => {
  assert.ok(D.MODE_MISSIONS_DAILY.length >= 10, 'デイリーのモード指定クエスト');
  assert.ok(D.MODE_MISSIONS_WEEKLY.length >= 10, 'ウィークリーのモード指定クエスト');
  assert.ok(D.MODE_MISSIONS_DAILY.some((q) => /カオスを5回遊/.test(q.desc)), '今日はカオスを5回遊ぼう');
  assert.ok(D.MODE_MISSIONS_DAILY.some((q) => q.metric === 'reversalAllClears' && /全消し/.test(q.desc)), '逆転モードで全消し');
  assert.ok(D.MODE_MISSIONS_DAILY.some((q) => /タイムアタック/.test(q.desc) && /点|スコア/.test(q.desc)), 'タイムアタックで◯点');
  const names = new Set(D.DAILY_MISSIONS.map((q) => q.name));
  assert.ok(names.size >= 25, 'デイリーの文言バリエーション');
});

test('data: 形状・ステージ・その他コレクション', () => {
  assert.equal(D.SHAPES.length, 39);
  assert.equal(new Set(D.SHAPES.map((s) => s.id)).size, 39);
  for (const shape of D.SHAPES) {
    assert.ok(shape.width >= 1 && shape.width <= 8 && shape.height >= 1 && shape.height <= 8);
    assert.equal(shape.size, shape.cells.length);
    for (const [x, y] of shape.cells) assert.ok(x >= 0 && x < 8 && y >= 0 && y < 8);
  }
  assert.equal(D.STAGES.length, 300);
  assert.equal(D.CPU_CHARS.length, 77);
  assert.equal(D.CHAOS_EFFECTS.length, 100);
  assert.equal(D.SETS, undefined, 'v42: 日替わりセット（今日のセット）は廃止');
  assert.equal(D.ACHIEVEMENTS.length, 351);
  for (const list of [D.STAGES, D.CHAOS_EFFECTS, D.ACHIEVEMENTS, D.GACHA_BANNERS]) {
    assert.equal(new Set(list.map((x) => x.id)).size, list.length, 'id が一意');
  }
});

test('data: ガチャ率の合計と初期装備の実在', () => {
  for (const banner of D.GACHA_BANNERS) {
    const sum = Object.values(banner.rates).reduce((a, c) => a + c, 0);
    assert.ok(Math.abs(sum - 100) < 0.001, `${banner.id} の率合計 ${sum}`);
  }
  for (const [kind, id] of Object.entries(D.DEFAULT_EQUIPMENT)) {
    assert.ok(D.findItemAnywhere(id), `初期装備 ${kind}=${id} が実在する`);
  }
  assert.equal(D.itemById('skin', 'skin_classic').id, 'skin_classic');
  assert.equal(D.itemById('SKINS', 'skin_classic').id, 'skin_classic');
  assert.equal(D.itemById('skin', 'no_such_id'), null);
});

/* ---------------- icons ---------------- */

test('icons: 全アイコンが svg 文字列を返す', () => {
  assert.equal(ctx.ICO_NAMES.length, 111);
  assert.equal(new Set(ctx.ICO_NAMES).size, 111);
  for (const name of ctx.ICO_NAMES) {
    const svg = ctx.ICO(name, 22);
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), name);
    assert.ok(svg.includes('width="22"'), name);
  }
  assert.ok(ctx.ICO('__unknown__', 16).startsWith('<svg'), '未知の名前でもフォールバック');
  assert.equal(ctx.ICO('home', 22), ctx.ICO('home', 22), 'キャッシュで同一文字列');
});

/* ---------------- minify ---------------- */

test('minifyJs: 文字列・正規表現・テンプレートを壊さない', () => {
  const src = [
    "var s = 'a // not comment /* x */ b';",
    'var re = /[/\\]]+/g;',
    'var q = 10 / 2 / 5;',
    'var t = `x ${ 1 + 2 } y /* keep */`;',
    'function f() { return /ab+c/.test(s); }',
    'var o = { a: 1 }; o.a++;',
  ].join('\n');
  const min = minifyJs(src);
  const out = {};
  vm.runInNewContext(min + '\n;result = [s, re.source, q, t, f(), o.a];', out);
  assert.deepEqual([...out.result], ['a // not comment /* x */ b', '[/\\]]+', 1, 'x 3 y /* keep */', false, 2]);
});

test('minifyJs: ASI（return直後の改行・後置++）を壊さない', () => {
  const src = 'function f() {\n  return\n  42;\n}\nvar a = 1;\na\n++a;\nvar b = a\n+ 1;';
  const out = {};
  vm.runInNewContext(minifyJs(src) + '\n;result = [f(), a, b];', out);
  assert.deepEqual([...out.result], [undefined, 2, 3]);
});

test('minifyJs: 実ファイルが minify 後も構文OKで小さくなる', () => {
  for (const f of ['data', 'engine', 'icons', 'audio', 'app']) {
    const src = read(`public/js/${f}.js`);
    const min = minifyJs(src);
    new vm.Script(min, { filename: `${f}.min.js` }); // 構文チェック
    assert.ok(Buffer.byteLength(min) < Buffer.byteLength(src), `${f} が小さくなる`);
  }
});

test('minify: minify版 data/engine/icons が元と同じ挙動', () => {
  const minCtx = { console };
  minCtx.window = minCtx;
  minCtx.globalThis = minCtx;
  vm.createContext(minCtx);
  for (const f of ['data', 'engine', 'icons']) {
    vm.runInContext(minifyJs(read(`public/js/${f}.js`)), minCtx);
  }
  assert.equal(Object.keys(minCtx.BB_DATA).length, 70);
  assert.equal(minCtx.BB_DATA.SHAPES.length, 39);
  assert.equal(minCtx.ICO_NAMES.length, 111);
  // vm コンテキストが違うと deepStrictEqual の prototype 比較で落ちるため JSON で比べる
  assert.equal(
    JSON.stringify(minCtx.BB_ENGINE.dealTray(minCtx.BB_ENGINE.createBoard(), 42)),
    JSON.stringify(E.dealTray(E.createBoard(), 42))
  );
});

test('minifyCss: calc・media・子孫セレクタ・文字列を壊さない', () => {
  const src = [
    '/* comment { } */',
    '@media (max-width: 760px) { .a :hover { width: calc(100% - 10px + 2em); } }',
    '.b > .c { content: " /* keep */ "; margin: 0px ; color: red !important; }',
  ].join('\n');
  const min = minifyCss(src);
  assert.ok(min.includes('calc(100% - 10px + 2em)'), min);
  assert.ok(min.includes('@media (max-width:760px)'), min);
  assert.ok(min.includes('.a :hover'), '子孫の :hover の空白を残す: ' + min);
  assert.ok(min.includes('" /* keep */ "'), min);
  assert.ok(min.includes('red!important'), min);
  assert.ok(!min.includes('comment'), min);
});

test('minifyCss: 実ファイルが小さくなり構造が保たれる', () => {
  const src = read('public/style.css');
  const min = minifyCss(src);
  assert.ok(Buffer.byteLength(min) < Buffer.byteLength(src));
  assert.equal((min.match(/@media/g) || []).length, (src.match(/@media/g) || []).length);
  assert.equal((min.match(/@keyframes/g) || []).length, (src.match(/@keyframes/g) || []).length);
  assert.equal((min.match(/calc\(/g) || []).length, (src.match(/calc\(/g) || []).length);
  // calc の + - の前後空白が消えていない
  assert.ok(!/calc\([^)]*[\d%\)][+-][\d(]/.test(min), 'calc内の演算子空白');
});

/* ---------------- v46: ガチャ強化パーツの純粋関数テスト ---------------- */

test('v46 gacha upgrades: 未所持キャラ・Lv.7未満は排出候補に入らない', () => {
  const U = ctx.BB_CHAR_UPGRADES;
  assert.ok(U && typeof U.eligible === 'function');
  // 未所持キャラ（ownedSkinsに無い）を Lv.11 にしても候補に出ない
  const unowned = U.eligible({
    ownedSkins: ['skin_classic'],
    chars: { skin_dragon: { power: 11, gadgetOwn: [0, 0], starOwn: [0, 0], hyperOwn: 0 } },
    charGears: {},
  });
  assert.equal(unowned.some((x) => x.skinId === 'skin_dragon'), false, '未所持キャラの強化は出ない');
  assert.ok(unowned.every((x) => x.skinId === 'skin_classic' || x.kind === 'gear'), '所持キャラまたは共通ギアのみ');

  // 所持キャラでも Lv.6 以下はガジェット/スタパ/ハイパー/ギアすべて出ない
  for (const power of [1, 5, 6]) {
    const none = U.eligible({
      ownedSkins: ['skin_classic'],
      chars: { skin_classic: { power, gadgetOwn: [0, 0], starOwn: [0, 0], hyperOwn: 0 } },
      charGears: {},
    });
    assert.equal(none.length, 0, `Lv.${power} は強化パーツを出さない`);
    assert.equal(none.some((x) => ['gadget', 'star', 'hyper', 'gear'].includes(x.kind)), false);
  }
});

test('v46 gacha upgrades: 解放レベルごとの候補（Lv.7ガジェット→Lv.8ギア→Lv.9スタパ→Lv.10ギア2→Lv.11ハイパー）', () => {
  const U = ctx.BB_CHAR_UPGRADES;
  const base = { gadgetOwn: [0, 0], starOwn: [0, 0], hyperOwn: 0 };
  const at = (power) => U.eligible({ ownedSkins: ['skin_classic'], chars: { skin_classic: { ...base, power } }, charGears: {} });
  const kinds = (list) => new Set(list.map((x) => x.kind));
  const lv7 = at(7);
  assert.equal(kinds(lv7).has('gadget'), true, 'Lv.7でガジェット');
  assert.equal(kinds(lv7).has('star'), false, 'Lv.7ではスタパを出さない');
  assert.equal(kinds(lv7).has('hyper'), false, 'Lv.7ではハイパーを出さない');
  assert.equal(kinds(lv7).has('gear'), false, 'Lv.7ではギアを出さない');
  const lv8 = at(8);
  assert.equal(lv8.some((x) => x.kind === 'gear' && x.slot === 'gear0'), true, 'Lv.8でギア1');
  assert.equal(kinds(lv8).has('star'), false, 'Lv.8ではスタパを出さない');
  const lv9 = at(9);
  assert.equal(kinds(lv9).has('star'), true, 'Lv.9でスタパ');
  assert.equal(kinds(lv9).has('hyper'), false, 'Lv.9ではハイパーを出さない');
  const lv10 = at(10);
  assert.equal(lv10.some((x) => x.kind === 'gear' && x.slot === 'gear1'), true, 'Lv.10でギア2');
  assert.equal(kinds(lv10).has('hyper'), false, 'Lv.10ではハイパーを出さない');
  const lv11 = at(11);
  assert.equal(kinds(lv11).has('hyper'), true, 'Lv.11＆所持キャラならハイパーが排出候補に入る');
  const hyper = lv11.filter((x) => x.kind === 'hyper');
  assert.ok(hyper.length >= 1 && hyper.every((x) => x.rarity === 'UR' && x.skinId === 'skin_classic'));
});

test('v46 gacha upgrades: 重複なし（解放済みは除外）・バフィーは入らない', () => {
  const U = ctx.BB_CHAR_UPGRADES;
  const list = U.eligible({
    ownedSkins: ['skin_classic', 'skin_dragon'],
    chars: {
      skin_classic: { power: 11, gadgetOwn: [1, 0], starOwn: [1, 1], hyperOwn: 0 },
      skin_dragon: { power: 9, gadgetOwn: [0, 1], starOwn: [0, 0], hyperOwn: 0 },
    },
    charGears: { gear_score: 1, gear_coin: 1 },
  });
  // 解放済みのガジェット idx0・スタパは出ない（Lv.11なのでハイパーは出る）
  assert.equal(list.some((x) => x.skinId === 'skin_classic' && x.kind === 'gadget' && x.idx === 0), false);
  assert.equal(list.some((x) => x.skinId === 'skin_classic' && x.kind === 'star'), false);
  assert.equal(list.some((x) => x.skinId === 'skin_classic' && x.kind === 'gadget' && x.idx === 1), true);
  // Lv.9 のドラゴンはスタパまで（ハイパーは出ない）
  assert.equal(list.some((x) => x.skinId === 'skin_dragon' && x.kind === 'hyper'), false);
  assert.equal(list.some((x) => x.skinId === 'skin_dragon' && x.kind === 'star'), true);
  // 解放済みギアは除外・id に重複なし
  assert.equal(list.some((x) => x.kind === 'gear' && (x.refId === 'gear_score' || x.refId === 'gear_coin')), false);
  assert.equal(new Set(list.map((x) => x.uid)).size, list.length, 'id が一意');
  // バフィーはガチャに入らない
  assert.equal(list.some((x) => x.kind === 'buffy' || /bf[y_]/.test(x.uid)), false, 'バフィーは含まれない');
  // 疑似アイテム化しても rarity と kind が保たれる
  const item = U.pseudoItem(list[0]);
  assert.ok(item.id && item.rarity && item.upgrade && item.upgrade.kind);
});

test('v55: コミット済み .min がソースと一致（古い.min配信防止）', async () => {
  const { minifyTargets } = await import('../scripts/minify.mjs');
  const { existsSync } = await import('node:fs');
  for (const t of minifyTargets(root)) {
    const src = readFileSync(t.src, 'utf8');
    const expected = t.kind === 'js' ? minifyJs(src) : minifyCss(src);
    assert.ok(existsSync(t.out), `${t.label} の .min が存在する（npm run minify）`);
    assert.equal(readFileSync(t.out, 'utf8'), expected,
      `${t.label} の .min が古い（npm run minify で再生成）`);
  }
});

test('v55: 未定義関数 cpuPersonaOf / miniBoardHTML が定義されている', () => {
  const app = read('public/js/app.js');
  const features = read('public/js/features.js');
  assert.ok(/function cpuPersonaOf\s*\(/.test(app), 'cpuPersonaOf 定義あり');
  assert.ok(/function miniBoardHTML\s*\(/.test(features), 'miniBoardHTML 定義あり');
});
