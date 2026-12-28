// ブロックブラスト 超絶進化版 — 全カタログ・定数データ (window.BB_DATA)
// 純データ＋生成関数のみ。外部依存なし。仕様は docs/DEPLOY.md を参照。
(function () {
  'use strict';

  // ---------- 小さなヘルパー ----------
  var C = function (n) { return { coin: n }; };   // コイン価格
  var G = function (n) { return { gem: n }; };    // エメラルド価格
  // 共通カタログ形式: {id,name,rarity,price:{coin}|{gem}|null,gachaOnly,desc,...}
  // price:null は購入不可（ガチャ限定など）。gachaOnly は price:null のとき自動で true。
  function it(id, name, rarity, price, desc, extra) {
    var o = { id: id, name: name, rarity: rarity, price: price || null, gachaOnly: !price, desc: desc };
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }

  var RARITIES = ['N', 'R', 'SR', 'SSR', 'UR'];
  var RARITY_ORDER = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };
  var RARITY_LABELS = { N: 'ノーマル', R: 'レア', SR: 'スーパーレア', SSR: '激レア', UR: '超激レア' };
  var RARITY_COLORS = { N: '#9e9e9e', R: '#42a5f5', SR: '#ab47bc', SSR: '#ffa726', UR: '#ef5350' };
  // 標準的な排出ウェイト（通常ガチャ相当。バナー個別の rates が優先）
  var RARITY_WEIGHTS = { N: 40, R: 40, SR: 16, SSR: 4, UR: 0 };

  // ---------- 形状 37種（本家Block Blast準拠・プラス/十字型は含めない） ----------
  // cells は [x, y]（x=列, y=行）。全て 8x8 盤面に収まる。
  // 架空の5マス大T・5マス階段は廃止し、4マスL/J字は回転4方向＋反転4方向の計8種を完備。
  function sh(id, cells) { return { id: id, cells: cells }; }
  var SHAPES = [
    sh('single', [[0, 0]]),                                                        // 1: 1マス
    sh('domino_h', [[0, 0], [1, 0]]),                                              // 2: 2マス横
    sh('domino_v', [[0, 0], [0, 1]]),                                              // 3: 2マス縦
    sh('line3_h', [[0, 0], [1, 0], [2, 0]]),                                       // 4: 3マス横
    sh('line3_v', [[0, 0], [0, 1], [0, 2]]),                                       // 5: 3マス縦
    sh('line4_h', [[0, 0], [1, 0], [2, 0], [3, 0]]),                               // 6: 4マス横
    sh('line4_v', [[0, 0], [0, 1], [0, 2], [0, 3]]),                               // 7: 4マス縦
    sh('line5_h', [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]]),                       // 8: 5マス横
    sh('line5_v', [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]]),                       // 9: 5マス縦
    sh('square2', [[0, 0], [1, 0], [0, 1], [1, 1]]),                               // 10: 2x2
    sh('rect3x2', [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]]),               // 11: 3x2
    sh('rect2x3', [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2], [1, 2]]),               // 12: 2x3
    sh('square3', [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [0, 2], [1, 2], [2, 2]]), // 13: 3x3
    // 小さいL（2x2欠け）4方向
    sh('corner_a', [[0, 0], [0, 1], [1, 1]]),                                      // 14
    sh('corner_b', [[0, 0], [1, 0], [0, 1]]),                                      // 15
    sh('corner_c', [[0, 0], [1, 0], [1, 1]]),                                      // 16
    sh('corner_d', [[1, 0], [0, 1], [1, 1]]),                                      // 17
    // 大きいL（3x3の角）4方向
    sh('bigL_a', [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2]]),                        // 18
    sh('bigL_b', [[0, 0], [1, 0], [2, 0], [0, 1], [0, 2]]),                        // 19
    sh('bigL_c', [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]]),                        // 20
    sh('bigL_d', [[2, 0], [2, 1], [0, 2], [1, 2], [2, 2]]),                        // 21
    // 中L（3+1・テトリスL）4方向
    sh('midL_a', [[0, 0], [0, 1], [0, 2], [1, 2]]),                                // 22
    sh('midL_b', [[0, 1], [1, 1], [2, 0], [2, 1]]),                                // 23
    sh('midL_c', [[0, 0], [1, 0], [1, 1], [1, 2]]),                                // 24
    sh('midL_d', [[0, 0], [0, 1], [1, 0], [2, 0]]),                                // 25
    // 中J（3+1・テトリスJ／Lの左右反転）4方向
    sh('midJ_a', [[0, 0], [1, 0], [2, 0], [2, 1]]),                                // 26
    sh('midJ_b', [[0, 0], [0, 1], [0, 2], [1, 0]]),                                // 27
    sh('midJ_c', [[0, 0], [0, 1], [1, 1], [2, 1]]),                                // 28
    sh('midJ_d', [[0, 2], [1, 0], [1, 1], [1, 2]]),                                // 29
    // T字（4マス）4方向
    sh('tee_a', [[0, 0], [1, 0], [2, 0], [1, 1]]),                                 // 30: 下向き
    sh('tee_b', [[1, 0], [0, 1], [1, 1], [2, 1]]),                                 // 31: 上向き
    sh('tee_c', [[0, 0], [0, 1], [1, 1], [0, 2]]),                                 // 32: 右向き
    sh('tee_d', [[1, 0], [0, 1], [1, 1], [1, 2]]),                                 // 33: 左向き
    // S字・Z字（4マス）4方向
    sh('zig_h_a', [[1, 0], [2, 0], [0, 1], [1, 1]]),                               // 34: S横
    sh('zig_h_b', [[0, 0], [1, 0], [1, 1], [2, 1]]),                               // 35: Z横
    sh('zig_v_a', [[0, 0], [0, 1], [1, 1], [1, 2]]),                               // 36: S縦
    sh('zig_v_b', [[1, 0], [0, 1], [1, 1], [0, 2]]),                               // 37: Z縦
    sh('diag_a', [[0, 1], [1, 0]]),                                                // 38: 斜め2マス（右上と左下）
    sh('diag_b', [[0, 0], [1, 1]])                                                 // 39: 斜め2マス・反転（左上と右下）
  ];
  SHAPES.forEach(function (s) {
    var mx = 0, my = 0;
    s.cells.forEach(function (c) { if (c[0] > mx) mx = c[0]; if (c[1] > my) my = c[1]; });
    s.width = mx + 1; s.height = my + 1; s.size = s.cells.length;
  });

  // ---------- 9色パレット ----------
  var COLORS = ['#ef5350', '#ff9800', '#ffeb3b', '#66bb6a', '#26c6da', '#42a5f5', '#7e57c2', '#ec407a', '#8d6e63'];
  var COLOR_NAMES = ['あか', 'オレンジ', 'きいろ', 'みどり', 'みずいろ', 'あお', 'むらさき', 'ピンク', 'ちゃいろ'];

  // ---------- スキン 25種（全て装備中のみ有効な特殊効果つき） ----------
  // effectKey: score_up/coin_up/combo_grace/hp_up/guard/junk_cut/damage_up/
  //            item_discount/exp_up/gacha_discount/revive/clear_bonus
  // effectValue: ratio系は小数（0.05=+5%）、count/hp系は整数。effectUnit で区別。
  function skin(id, name, rarity, price, desc, icon, effectKey, effectValue, effectUnit, effectDesc, colors, extra) {
    /* effectKey が null のスキン（ランクN・R）は特殊効果なし */
    var o = it(id, name, rarity, price, desc, {
      icon: icon, colors: colors,
      effectKey: effectKey || null, effectValue: effectKey ? effectValue : 0,
      effectUnit: effectKey ? effectUnit : '', effectDesc: effectKey ? effectDesc : '',
      effect: effectKey ? { key: effectKey, value: effectValue, unit: effectUnit, desc: effectDesc } : null
    });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var SKINS = [
    skin('skin_classic', 'クラシック', 'N', C(200), '本家そのままのカラフルブロック。', 'brick', null, 0, '', '', ['#42a5f5', '#ef5350']),
    skin('skin_candy', 'キャンディ', 'N', C(450), 'あまくてカラフルな飴玉ブロック。', 'candy', null, 0, '', '', ['#ec407a', '#ffeb3b']),
    skin('skin_soda', 'ソーダ', 'N', C(450), 'シュワシュワ弾けるソーダ色。', 'drink', null, 0, '', '', ['#26c6da', '#66bb6a']),
    skin('skin_forest', 'もりのブロック', 'N', C(600), '森の木と葉っぱのブロック。', 'tree', null, 0, '', '', ['#66bb6a', '#8d6e63']),
    skin('skin_sunset', 'ゆうやけ', 'R', C(1100), '夕焼けグラデーションがきれい。', 'sun', null, 0, '', '', ['#ff9800', '#ec407a']),
    skin('skin_ocean', 'うみのブロック', 'R', C(1200), '波と泡のさわやかブロック。', 'wave', null, 0, '', '', ['#42a5f5', '#26c6da']),
    skin('skin_sakura', 'さくら', 'R', C(1500), '桜の花びらが舞う春ブロック。', 'flower', null, 0, '', '', ['#f8bbd0', '#ec407a']),
    skin('skin_cat', 'ねこブロック', 'R', C(1800), '肉球つき。置くたびに癒される。', 'cat', null, 0, '', '', ['#ffcc80', '#8d6e63']),
    skin('skin_panda', 'ぱんだブロック', 'R', C(1800), '白黒もふもふパンダ柄。', 'panda', null, 0, '', '', ['#fafafa', '#424242']),
    skin('skin_robot', 'ロボット', 'SR', G(35), 'メカメカしい金属ブロック。', 'robot', 'clear_bonus', 0.10, 'ratio', 'ライン消去ボーナス+10%', ['#90a4ae', '#42a5f5']),
    skin('skin_ninja', 'にんじゃ', 'SR', G(40), '忍び寄る影のブロック。', 'ninja', 'junk_cut', 1, 'count', 'おじゃまブロック-1個', ['#37474f', '#ef5350']),
    skin('skin_wizard', 'まほうつかい', 'SR', G(45), '魔法の星がきらめくブロック。', 'wizard', 'clear_bonus', 0.10, 'ratio', 'ライン消去ボーナス+10%', ['#7e57c2', '#ffeb3b']),
    skin('skin_dragon', 'ドラゴン', 'SR', G(55), '炎をまとう竜のうろこブロック。', 'dragon', 'damage_up', 0.07, 'ratio', '対戦ダメージ+7%', ['#ef5350', '#ff9800']),
    skin('skin_pirate', 'かいぞく', 'SR', G(50), '宝箱と金貨の海賊ブロック。', 'flag', 'coin_up', 0.10, 'ratio', '装備中コイン獲得+10%', ['#8d6e63', '#ffeb3b']),
    skin('skin_galaxy', 'ぎんが', 'SSR', G(85), '星雲が渦巻く銀河ブロック。', 'aurora', 'score_up', 0.12, 'ratio', '装備中スコア+12%', ['#311b92', '#ec407a']),
    skin('skin_angel', 'てんし', 'SSR', G(95), '羽と光の輪の天使ブロック。', 'angel', 'revive', 1, 'count', 'ゲームオーバー時に1回復活', ['#ffffff', '#ffeb3b']),
    skin('skin_demon', 'あくま', 'SSR', G(105), '闇と炎の悪魔ブロック。', 'devil', 'damage_up', 0.10, 'ratio', '対戦ダメージ+10%', ['#4a148c', '#ef5350']),
    skin('skin_rainbow', 'にじいろ', 'SSR', G(115), '7色に輝くレインボーブロック。', 'rainbow', 'clear_bonus', 0.20, 'ratio', 'ライン消去ボーナス+20%', ['#ef5350', '#42a5f5']),
    skin('skin_gold', 'きんぴか', 'SSR', G(135), 'まぶしい純金ブロック。', 'crown', 'coin_up', 0.20, 'ratio', '装備中コイン獲得+20%', ['#ffd54f', '#ff9800']),
    skin('skin_crystal', 'クリスタル', 'UR', G(230), '透き通る水晶ブロック。', 'gem', 'score_up', 0.20, 'ratio', '装備中スコア+20%', ['#80deea', '#e1f5fe']),
    skin('skin_phoenix', 'ふしちょう', 'UR', G(270), '炎からよみがえる不死鳥ブロック。', 'flame', 'revive', 1, 'count', 'ゲームオーバー時に1回復活（HPも回復）', ['#ff5722', '#ffeb3b']),
    skin('skin_cosmos', 'うちゅうの王', 'UR', G(320), '宇宙を統べる王のブロック。', 'planet', 'damage_up', 0.16, 'ratio', '対戦ダメージ+16%', ['#1a237e', '#ffd54f']),
    skin('skin_gacha_star', 'ほしくず', 'UR', null, 'ガチャ限定。流れ星のかけら。', 'star', 'exp_up', 0.30, 'ratio', '装備中経験値+30%', ['#fff59d', '#42a5f5'], { gachaSources: ['gacha_standard', 'gacha_high_rarity'] }),
    skin('skin_gacha_aurora', 'オーロラ', 'UR', null, 'ガチャ限定。極地の光のカーテン。', 'comet', 'exp_up', 0.25, 'ratio', '装備中経験値+25%', ['#69f0ae', '#7e57c2'], { gachaSources: ['gacha_seasonal'] }),
    skin('skin_gacha_god', 'かみのブロック', 'UR', null, 'ガチャ限定。神々しく輝く伝説のブロック。', 'sparkle', 'score_up', 0.30, 'ratio', '装備中スコア+30%', ['#ffffff', '#ffd54f'], { gachaSources: ['gacha_high_rarity'] }),
    skin('skin_mint', 'ミント', 'N', C(400), 'すーっと爽やかなミントブロック。', 'leaf', null, 0, '', '', ['#69f0ae', '#e0f2f1']),
    skin('skin_flower_garden', 'はなばたけ', 'R', C(1600), '花が咲きみだれる庭のブロック。', 'flower', null, 0, '', '', ['#ff8fb3', '#8ce99a']),
    skin('skin_candy_pop', 'キャンディポップ', 'R', C(1700), 'ぷちぷち弾けるキャンディ色。', 'candy', 'coin_up', 0.08, 'ratio', '装備中コイン獲得+8%', ['#ff80ab', '#80deea']),
    skin('skin_neon_city', 'ネオンシティ', 'SR', G(52), '夜の街を照らすネオンブロック。', 'city', 'exp_up', 0.15, 'ratio', '装備中経験値+15%', ['#00e5ff', '#ff2bd6']),
    skin('skin_thunder', 'かみなり', 'SR', G(48), '電気が走る雷ブロック。', 'bolt', 'damage_up', 0.09, 'ratio', '対戦ダメージ+9%', ['#ffe066', '#5c6bc0']),
    skin('skin_starlight', 'スターライト', 'SSR', G(110), '星の光をまとった輝くブロック。', 'star', 'combo_grace', 1, 'count', 'コンボ猶予+1', ['#1a237e', '#ffe066']),
    skin('skin_sun_god', 'たいよう神', 'UR', G(260), '太陽の力を宿した神々しいブロック。', 'sun', 'score_up', 0.25, 'ratio', '装備中スコア+25%', ['#ffb300', '#ff6d00']),
    skin('skin_void', 'ヴォイド', 'UR', G(300), '光さえも飲み込む深淵のブロック。', 'moon', 'damage_up', 0.19, 'ratio', '対戦ダメージ+19%', ['#0d0d1a', '#b388ff'])
  ];

  // ---------- スキン質感エフェクト定義（25スキン） ----------
  // fam: engine.js の blockHTML が描き分ける質感ファミリー
  //   classic / crystal / neon / gold / jelly / cosmic / washi / obsidian /
  //   holo / aqua / soft / arcane / scale / radiant / ember / aurora
  // a / b: アクセント2色（ハイライト・影・グロー用） / glow: 盤面・トレイの周囲光
  var SKIN_FX = {
    skin_classic:      { fam: 'classic',  a: '#ffffff', b: '#8fd0ff', glow: 'rgba(120,190,255,.35)' },
    skin_candy:        { fam: 'jelly',    a: '#ffb3dd', b: '#ffe27a', glow: 'rgba(255,140,200,.45)' },
    skin_soda:         { fam: 'jelly',    a: '#a8f7ff', b: '#b6ffcf', glow: 'rgba(90,230,255,.48)' },
    skin_forest:       { fam: 'washi',    a: '#a8e89a', b: '#c8a97e', glow: 'rgba(120,200,120,.32)' },
    skin_sunset:       { fam: 'holo',     a: '#ffb36b', b: '#ff7ab8', glow: 'rgba(255,140,90,.45)' },
    skin_ocean:        { fam: 'aqua',     a: '#a8ecff', b: '#4fc3f7', glow: 'rgba(80,200,240,.48)' },
    skin_sakura:       { fam: 'washi',    a: '#ffc2d8', b: '#f48fb1', glow: 'rgba(255,170,200,.40)' },
    skin_cat:          { fam: 'soft',     a: '#ffd9a8', b: '#b98a5e', glow: 'rgba(255,200,150,.38)' },
    skin_panda:        { fam: 'soft',     a: '#ffffff', b: '#5a5a5a', glow: 'rgba(255,255,255,.32)' },
    skin_robot:        { fam: 'neon',     a: '#6fe7ff', b: '#4f8cff', glow: 'rgba(90,200,255,.58)' },
    skin_ninja:        { fam: 'obsidian', a: '#ff5a5a', b: '#7df0ff', glow: 'rgba(255,90,90,.40)' },
    skin_wizard:       { fam: 'arcane',   a: '#c9a2ff', b: '#ffe06a', glow: 'rgba(170,120,255,.55)' },
    skin_dragon:       { fam: 'scale',    a: '#ffb03a', b: '#e2402a', glow: 'rgba(255,110,50,.50)' },
    skin_pirate:       { fam: 'gold',     a: '#ffe27a', b: '#b07a2a', glow: 'rgba(255,200,80,.45)' },
    skin_galaxy:       { fam: 'cosmic',   a: '#c9a2ff', b: '#ff7ad9', glow: 'rgba(150,90,255,.55)' },
    skin_angel:        { fam: 'radiant',  a: '#ffffff', b: '#ffe98a', glow: 'rgba(255,245,190,.58)' },
    skin_demon:        { fam: 'obsidian', a: '#ff4a3a', b: '#b14cff', glow: 'rgba(255,60,50,.48)' },
    skin_rainbow:      { fam: 'holo',     a: '#ff7ad9', b: '#7df0ff', glow: 'rgba(255,150,255,.52)' },
    skin_gold:         { fam: 'gold',     a: '#fff3a8', b: '#c98a12', glow: 'rgba(255,215,90,.62)' },
    skin_crystal:      { fam: 'crystal',  a: '#d8fbff', b: '#57d7f2', glow: 'rgba(130,235,255,.62)' },
    skin_phoenix:      { fam: 'ember',    a: '#ffca5a', b: '#ff5a2a', glow: 'rgba(255,120,50,.60)' },
    skin_cosmos:       { fam: 'cosmic',   a: '#ffd54f', b: '#7a5cff', glow: 'rgba(120,90,255,.62)' },
    skin_gacha_star:   { fam: 'cosmic',   a: '#fff59d', b: '#6fa8ff', glow: 'rgba(255,240,150,.58)' },
    skin_gacha_aurora: { fam: 'aurora',   a: '#69f0ae', b: '#b388ff', glow: 'rgba(110,240,190,.55)' },
    skin_gacha_god:    { fam: 'crystal',  a: '#fff8c8', b: '#ffd54f', glow: 'rgba(255,235,140,.70)' },
    skin_mint:         { fam: 'jelly',    a: '#c8ffe0', b: '#4dd0a0', glow: 'rgba(105,240,174,.45)' },
    skin_flower_garden: { fam: 'washi',   a: '#ffd0e0', b: '#a8e89a', glow: 'rgba(255,160,190,.42)' },
    skin_candy_pop:    { fam: 'jelly',    a: '#ffc2e2', b: '#b3ecff', glow: 'rgba(255,130,190,.48)' },
    skin_neon_city:    { fam: 'neon',     a: '#7ff4ff', b: '#ff6ae6', glow: 'rgba(255,80,230,.55)' },
    skin_thunder:      { fam: 'neon',     a: '#fff59d', b: '#7c8cff', glow: 'rgba(255,230,90,.58)' },
    skin_starlight:    { fam: 'cosmic',   a: '#ffe98a', b: '#8fa8ff', glow: 'rgba(255,230,120,.62)' },
    skin_sun_god:      { fam: 'radiant',  a: '#fff3c4', b: '#ff8a00', glow: 'rgba(255,190,60,.68)' },
    skin_void:         { fam: 'obsidian', a: '#b388ff', b: '#3b1e6e', glow: 'rgba(150,90,255,.62)' }
  };
  SKINS.forEach(function (s) { s.fx = SKIN_FX[s.id] || SKIN_FX.skin_classic; });
  /* ---------- スキンと効果音のセット（装備すると SE も一緒に変わる） ----------
     質感ファミリーごとに合う SE パックを決めておく。コレクションの効果音は
     個別装備ではなくスキンに連動する（2026-12-17 v21）。 */
  var SKIN_SE = {
    classic: 'default', jelly: 'sfx_poyon', soft: 'sfx_soft', crystal: 'sfx_crystal',
    aqua: 'sfx_awa', washi: 'sfx_washi', holo: 'sfx_holo', neon: 'sfx_neon',
    obsidian: 'sfx_dark', cosmic: 'sfx_space', gold: 'sfx_gold_bell', radiant: 'sfx_bell',
    arcane: 'sfx_magic', scale: 'sfx_wadaiko', ember: 'sfx_explosion', aurora: 'sfx_gacha_god'
  };
  function skinSeOf(id) {
    var fx = SKIN_FX[id] || SKIN_FX.skin_classic;
    return SKIN_SE[fx.fam] || 'default';
  }
  SKINS.forEach(function (s) { s.seId = skinSeOf(s.id); });

  function skinFxOf(id) { return SKIN_FX[id] || SKIN_FX.skin_classic; }

  // ---------- 背景 19種 ----------
  function bg(id, name, rarity, price, desc, icon, gradient, dark, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, gradient: gradient, css: gradient, dark: !!dark });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var BACKGROUNDS = [
    bg('bg_classic_blue', 'クラシックブルー', 'N', C(200), '本家のプレーンな青背景。', 'board', 'linear-gradient(180deg,#1e88e5,#1565c0)', true),
    bg('bg_sky', 'あおぞら', 'N', C(400), '雲が浮かぶ青空。', 'cloud', 'linear-gradient(180deg,#81d4fa,#e1f5fe)', false),
    bg('bg_sunset', 'ゆうやけ空', 'N', C(500), 'オレンジ色の夕焼け。', 'sun', 'linear-gradient(180deg,#ff9800,#ec407a)', true),
    bg('bg_forest', 'もり', 'N', C(500), '緑いっぱいの森。', 'tree', 'linear-gradient(180deg,#a5d6a7,#2e7d32)', false),
    bg('bg_night', 'よぞら', 'R', C(1000), '星が瞬く夜空。', 'moon', 'linear-gradient(180deg,#1a237e,#000000)', true),
    bg('bg_ocean', 'うみ', 'R', C(1100), '透き通る海の中。', 'fish', 'linear-gradient(180deg,#4fc3f7,#01579b)', true),
    bg('bg_sakura', '桜の国', 'R', C(1400), '桜吹雪の並木道。', 'flower', 'linear-gradient(180deg,#f48fb1,#f8bbd0 55%,#fce4ec)', false),
    bg('bg_snow', 'ゆきげしき', 'R', C(1400), '真っ白な雪景色。', 'snow', 'linear-gradient(180deg,#eceff1,#b0bec5)', false),
    bg('bg_desert', 'さばく', 'R', C(1500), '砂丘と太陽の砂漠。', 'beach', 'linear-gradient(180deg,#ffe082,#ff9800)', false),
    bg('bg_candy', 'おかしの国', 'SR', G(35), 'キャンディとケーキの国。', 'candy', 'linear-gradient(180deg,#f8bbd0,#ce93d8)', false),
    bg('bg_space', 'うちゅう', 'SR', G(45), '惑星が浮かぶ宇宙空間。', 'rocket', 'linear-gradient(180deg,#311b92,#000000)', true),
    bg('bg_neon_city', 'ネオンシティ', 'SR', G(50), 'ネオン輝く近未来都市。', 'city', 'linear-gradient(180deg,#12005e,#d500f9)', true),
    bg('bg_rainbow', 'にじの橋', 'SR', G(55), '虹がかかる夢の空。', 'rainbow', 'linear-gradient(180deg,#ef5350,#ffeb3b,#66bb6a,#42a5f5)', false),
    bg('bg_underwater', 'しんかい', 'SSR', G(85), '光る魚が泳ぐ深海。', 'fish', 'linear-gradient(180deg,#006064,#000d1a)', true),
    bg('bg_volcano', 'かざん', 'SSR', G(95), 'マグマが流れる火山。', 'volcano', 'linear-gradient(180deg,#4e342e,#bf360c)', true),
    bg('bg_gold_palace', 'きんの宮殿', 'SSR', G(120), '金ぴかの宮殿ホール。', 'castle', 'linear-gradient(180deg,#fff8e1,#ffb300)', false),
    bg('bg_aurora', 'オーロラの空', 'UR', G(220), 'オーロラが揺れる極地の空。', 'aurora', 'linear-gradient(180deg,#00695c,#2e7d32 45%,#69f0ae 75%,#1b5e20)', true),
    bg('bg_gacha_crystal', 'クリスタル洞窟', 'UR', null, 'ガチャ限定。水晶が輝く洞窟。', 'gem', 'linear-gradient(180deg,#80deea,#4527a0)', true, { gachaSources: ['gacha_seasonal'] }),
    bg('bg_gacha_heaven', 'てんごく', 'UR', null, 'ガチャ限定。雲の上の天国。', 'cloud', 'linear-gradient(180deg,#ffffff,#fff9c4)', false, { gachaSources: ['gacha_holiday'] })
  ];

  // ---------- 称号 20種（うちガチャ限定4種） ----------
  function title(id, name, rarity, price, desc, color, extra) {
    var o = it(id, name, rarity, price, desc, { text: name, color: color, icon: 'tag' });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var TITLES = [
    title('title_beginner', 'ブロック初心者', 'N', C(300), 'はじめの一歩の証。', '#9e9e9e'),
    title('title_line_craftsman', 'ライン消し職人', 'N', C(600), 'ライン消しの腕前は本物。', '#66bb6a'),
    title('title_combo_craftsman', 'コンボ職人', 'R', C(1200), 'コンボを絶やさない職人。', '#ff9800'),
    title('title_allclear_hunter', '全消しハンター', 'R', C(1500), '全消しを狙い続ける狩人。', '#26c6da'),
    title('title_score_hunter', 'スコアハンター', 'R', C(1500), '高スコアを追い求める者。', '#42a5f5'),
    title('title_fighter', '対戦ファイター', 'R', C(1800), '対戦に燃えるファイター。', '#ef5350'),
    title('title_adventurer', 'ステージ冒険者', 'SR', G(30), '300ステージを旅する冒険者。', '#66bb6a'),
    title('title_coin_collector', 'コインコレクター', 'SR', G(35), 'コイン集めの達人。', '#ffd54f'),
    title('title_gacha_lover', 'ガチャ好き', 'SR', G(40), 'ガチャを回さずにはいられない。', '#ec407a'),
    title('title_speedster', 'スピードスター', 'SR', G(45), '誰よりも速く置く星。', '#ffeb3b'),
    title('title_board_ruler', '盤面の支配者', 'SR', G(55), '盤面を完全に支配する者。', '#7e57c2'),
    title('title_oni_slayer', '鬼退治', 'SSR', G(80), '鬼CPUを倒した証。', '#d32f2f'),
    title('title_cpu_killer', 'CPUキラー', 'SSR', G(90), 'CPU100人を震え上がらせる。', '#37474f'),
    title('title_online_star', 'オンラインの星', 'SSR', G(100), 'オンライン対戦のスター。', '#42a5f5'),
    title('title_legend', 'レジェンド', 'SSR', G(130), '伝説と呼ばれる存在。', '#ffa726'),
    title('title_king', 'ブロック王', 'UR', G(240), 'ブロック界の王様。', '#ffd54f'),
    title('title_gacha_god_hand', '神の手UR', 'UR', null, 'ガチャ限定。神の手を授かりし者。', '#ef5350', { gachaSources: ['gacha_high_rarity', 'gacha_standard'] }),
    title('title_gacha_block_god', 'ブロック神', 'UR', null, 'ガチャ限定。ブロックの神そのもの。', '#ffffff', { gachaSources: ['gacha_high_rarity', 'gacha_seasonal'] }),
    title('title_gacha_allclear_champ', '全消しの覇者', 'UR', null, 'ガチャ限定。全消しを極めし覇者。', '#26c6da', { gachaSources: ['gacha_weekly', 'gacha_high_rarity'] }),
    title('title_gacha_fate_king', '運命のガチャ王', 'UR', null, 'ガチャ限定。運命すら味方につける王。', '#ab47bc', { gachaSources: ['gacha_high_rarity'] }),
    title('title_first_star', 'はじまりの星', 'N', C(200), 'ここから始まる物語の星。', '#ffd54f'),
    title('title_redeem_emperor', '引換コード皇帝', 'N', C(500), 'コードを制する者はゲームを制す。', '#ff9800'),
    title('title_oneblock_master', 'ワンブロック職人', 'R', C(1500), 'ひとつの形を極めし職人。', '#2fd6c3'),
    title('title_gadget_hero', 'ガジェットヒーロー', 'SR', G(45), '必殺ガジェットを使いこなす英雄。', '#42a5f5'),
    title('title_solo_king', 'ソロ王', 'SR', G(50), 'ひとりの時間を愛する王者。', '#66bb6a'),
    title('title_chaos_master', 'カオスマスター', 'SR', G(55), '混沌を楽しむ者。', '#ff5fc8'),
    title('title_time_attack_king', 'タイムアタック王', 'SSR', G(80), '時を駆け抜けるスピードの王。', '#ffb03a'),
    title('title_clear_artist', '全消しアーティスト', 'SSR', G(85), '盤面を美しく彩る全消しの芸術家。', '#26c6da')
  ];

  // ---------- フォント 15種（Google Fonts） ----------
  function font(id, name, rarity, price, desc, family, google, category, extra) {
    var o = it(id, name, rarity, price, desc, {
      family: family, fontFamily: "'" + family + "', sans-serif",
      google: google, googleUrl: 'https://fonts.googleapis.com/css2?family=' + google + '&display=swap',
      category: category, icon: 'font'
    });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var FONTS = [
    font('font_mplus_rounded', 'M PLUS Rounded 1c', 'N', C(300), 'まるくて読みやすい定番フォント。', 'M PLUS Rounded 1c', 'M+PLUS+Rounded+1c:wght@400;700;800', 'かわいい'),
    font('font_zen_maru', 'Zen Maru Gothic', 'N', C(500), 'やさしい丸ゴシック。', 'Zen Maru Gothic', 'Zen+Maru+Gothic:wght@500;700;900', 'かわいい'),
    font('font_kosugi_maru', 'Kosugi Maru', 'N', C(500), 'ほのぼの丸文字。', 'Kosugi Maru', 'Kosugi+Maru', 'かわいい'),
    font('font_yusei_magic', 'Yusei Magic', 'R', C(1000), '手書き風で元気なフォント。', 'Yusei Magic', 'Yusei+Magic', 'かわいい'),
    font('font_mochiy_pop', 'Mochiy Pop One', 'R', C(1300), 'ぷにぷにポップな文字。', 'Mochiy Pop One', 'Mochiy+Pop+One', 'かわいい'),
    font('font_rampart_one', 'Rampart One', 'SR', G(40), 'ド派手な立体文字。本文にも適用される。', 'Rampart One', 'Rampart+One', 'かっこいい'),
    font('font_dela_gothic', 'Dela Gothic One', 'SR', G(40), '極太で力強いゴシック。', 'Dela Gothic One', 'Dela+Gothic+One', 'かっこいい'),
    font('font_reggae_one', 'Reggae One', 'SR', G(45), '荒々しくてかっこいい文字。', 'Reggae One', 'Reggae+One', 'かっこいい'),
    font('font_dot_gothic', 'DotGothic16', 'R', C(1200), 'レトロゲームのドット文字。', 'DotGothic16', 'DotGothic16', 'レトロ'),
    font('font_train_one', 'Train One', 'SR', G(50), '電車の行先表示みたいな文字。', 'Train One', 'Train+One', 'かっこいい'),
    font('font_stick', 'Stick', 'R', C(1100), '棒みたいに細いユニーク文字。', 'Stick', 'Stick', 'おしゃれ'),
    font('font_kaisei_decol', 'Kaisei Decol', 'SR', G(50), '上品でかわいい明朝風。', 'Kaisei Decol', 'Kaisei+Decol:wght@500;700', 'おしゃれ'),
    font('font_shippori_mincho', 'Shippori Mincho', 'SR', G(55), '和風で落ち着いた明朝体。', 'Shippori Mincho', 'Shippori+Mincho:wght@500;700;800', 'おしゃれ'),
    font('font_noto_sans_jp', 'Noto Sans JP', 'N', C(400), 'シンプルで読みやすい標準フォント。', 'Noto Sans JP', 'Noto+Sans+JP:wght@400;700;900', 'シンプル'),
    font('font_gacha_zen_dots', 'Zen Dots', 'UR', null, 'ガチャ限定。近未来ドット文字。', 'Zen Dots', 'Zen+Dots', 'かっこいい', { gachaSources: ['gacha_weekly', 'gacha_high_rarity'] })
  ];

  // ---------- BGM 12種 ----------
  function bgm(id, name, rarity, price, desc, icon, tempo, mood, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, tempo: tempo, mood: mood });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var BGMS = [
    bgm('bgm_pop', 'デフォルトポップ', 'N', C(300), '明るく元気な基本BGM。', 'music', 128, 'pop'),
    bgm('bgm_cafe', 'ゆったりカフェ', 'N', C(500), 'カフェで流れるような穏やかな曲。', 'drink', 92, 'calm'),
    bgm('bgm_rock', '元気ロック', 'R', C(1100), 'ギターがうなるロック。', 'music', 150, 'rock'),
    bgm('bgm_chiptune', 'チップチューン', 'R', C(1200), 'レトロゲーム風ピコピコ音。', 'gamepad', 140, 'retro'),
    bgm('bgm_jazz', 'おしゃれジャズ', 'R', C(1400), '大人なジャズピアノ。', 'music', 110, 'jazz'),
    bgm('bgm_japanese', '和風の調べ', 'SR', G(35), '琴と尺八の和風BGM。', 'leaf', 100, 'japanese'),
    bgm('bgm_synth', '宇宙シンセ', 'SR', G(45), '近未来シンセウェーブ。', 'aurora', 118, 'synth'),
    bgm('bgm_piano', 'ピアノソロ', 'SR', G(45), '美しいピアノの旋律。', 'piano', 84, 'piano'),
    bgm('bgm_dance', 'ダンスビート', 'SR', G(55), 'ノリノリのダンスミュージック。', 'mirror', 132, 'dance'),
    bgm('bgm_boss', 'ボス戦', 'SSR', G(90), '緊迫感あふれるボス戦BGM。', 'ogre', 160, 'boss'),
    bgm('bgm_festival', 'お祭り騒ぎ', 'SSR', G(100), '太鼓と笛のお祭りBGM。', 'balloon', 138, 'festival'),
    bgm('bgm_gacha_orchestra', '神々のオーケストラ', 'UR', null, 'ガチャ限定。壮大なオーケストラ。', 'music', 96, 'orchestra', { gachaSources: ['gacha_holiday'] }),
    bgm('bgm_pico_cute', 'ぴこぴこかわいい', 'R', C(1100), 'レトロゲーム風の甘いチップチューン。', 'gamepad', 150, 'retro cute'),
    bgm('bgm_cyber_punk', 'サイバーパンク', 'SR', G(42), 'ネオンが走る電脳シンセ。', 'chip_cyber', 126, 'cyber'),
    bgm('bgm_lofi_chill', 'ローファイ・チル', 'R', C(1400), '夜の勉強部屋みたいなチルな曲。', 'headphone', 82, 'lofi chill'),
    bgm('bgm_edm_rave', 'EDM・レイブ', 'SR', G(55), '四つ打ちで盛り上がるEDM。', 'bulb', 128, 'edm dance'),
    bgm('bgm_ambient_room', 'アンビエント', 'SR', G(48), '静かに広がる音の空間。', 'moon', 70, 'ambient calm'),
    bgm('bgm_battle_cry', 'バトルクライ', 'SSR', G(86), '戦闘開始の高揚感。', 'swords', 152, 'battle boss'),
    bgm('bgm_metal_drive', 'メタルドライブ', 'R', C(1500), '速いギターの刻みが気持ちいい。', 'bolt', 168, 'metal heavy'),
    bgm('bgm_funk_groove', 'ファンクグルーヴ', 'R', C(1500), 'ノれるベースラインのファンク。', 'music', 108, 'funk groove'),
    bgm('bgm_tropical', 'トロピカルビーチ', 'R', C(1400), '南国気分の明るい1曲。', 'beach', 116, 'tropical summer'),
    bgm('bgm_hiphop_beat', 'ヒップホップビート', 'R', C(1300), '重めのキックとスネア。', 'sound', 90, 'hiphop dark groove'),
    bgm('bgm_sakura_mai', 'さくら舞う', 'SR', G(45), '琴の音色が流れる和風の調べ。', 'flower', 96, 'japanese 和'),
    bgm('bgm_space_float', '宇宙遊泳', 'SSR', G(95), '無重力に浮かぶような幻想的な音。', 'planet_ring', 66, 'space ambient'),
    bgm('bgm_gold_fanfare', '黄金のファンファーレ', 'SSR', G(100), '勝った瞬間に鳴らしたい盛大な曲。', 'crown_royal', 120, 'orchestra festival')
  ];

  // ---------- SFX 13種 ----------
  function sfx(id, name, rarity, price, desc, icon, style, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, style: style });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var SFXS = [
    sfx('sfx_gun', 'けんじゅう', 'N', C(300), '単発の重い銃声。小さいピースはピストル、大きいピースはショットガン。', 'target', 'gun'),
    sfx('sfx_poyon', 'ぽよん', 'N', C(400), 'かわいいぽよん音。', 'bubble', 'cute'),
    sfx('sfx_bell', 'ベル', 'N', C(500), 'きらきらベルの音。', 'bell', 'bell'),
    sfx('sfx_laser', 'レーザー', 'R', C(1000), '近未来レーザー音。', 'bolt', 'laser'),
    sfx('sfx_drum', 'ドラム', 'R', C(1100), 'ドンドン太鼓の音。', 'sound', 'drum'),
    sfx('sfx_coin', 'コイン', 'R', C(1200), 'チャリンとコインの音。', 'coin', 'coin'),
    sfx('sfx_magic', 'まほう', 'SR', G(35), '魔法のきらめき音。', 'wand', 'magic'),
    sfx('sfx_explosion', 'ばくはつ', 'SR', G(45), 'ドカーンと爆発音。', 'bomb', 'explosion'),
    sfx('sfx_robot', 'ロボット', 'SR', G(45), 'ピコピコ電子音。', 'robot', 'robot'),
    sfx('sfx_wadaiko', '和太鼓', 'SR', G(55), '腹に響く和太鼓。', 'sound', 'japanese'),
    sfx('sfx_piano', 'ピアノ', 'SSR', G(85), 'ピアノの美しい一音。', 'piano', 'piano'),
    sfx('sfx_space', 'うちゅう', 'SSR', G(95), '宇宙空間の不思議な音。', 'rocket', 'space'),
    sfx('sfx_gacha_god', '神の音', 'UR', null, 'ガチャ限定。天から響く神の音。', 'sparkle', 'god', { gachaSources: ['gacha_holiday'] }),
    sfx('sfx_8bit_jump', '8bitジャンプ', 'N', C(350), 'ピコッと跳ねるレトロ音。', 'gamepad', 'retro 8bit chip'),
    sfx('sfx_crystal', 'クリスタル', 'N', C(500), '澄んだクリスタルのきらめき。', 'gem_diamond', 'crystal bell'),
    sfx('sfx_mecha_on', 'メカ起動', 'R', C(1000), 'ギュインと動き出すメカ音。', 'chip_cyber', 'robot laser'),
    sfx('sfx_awa', 'あわ', 'N', C(400), 'ぷくぷく弾ける泡の音。', 'bubble', 'cute bubble'),
    sfx('sfx_taiko_roll', '太鼓ロール', 'R', C(1100), 'ドドドッと鳴る和太鼓の連打。', 'sound', 'taiko drum 和'),
    sfx('sfx_laser_beam', 'レーザービーム', 'R', C(1000), 'ピシュッと鋭いビーム音。', 'bolt', 'laser beam'),
    sfx('sfx_piano_high', 'ピアノ高音', 'SR', G(35), 'コロコロ転がる高いピアノ。', 'piano', 'piano bell'),
    sfx('sfx_gold_bell', '黄金ベル', 'SR', G(45), 'ゴージャスに響く金の鈴。', 'bell', 'bell crystal'),
    sfx('sfx_glass_break', 'ガラス割れ', 'SR', G(40), 'シャリーンと砕ける音。', 'gem_sapphire', 'crystal explosion'),
    sfx('sfx_thunder', '雷鳴', 'SSR', G(85), 'ドゴォンと響く雷の一撃。', 'bolt', 'thunder explosion heavy'),
    sfx('sfx_coin_rain', 'コインシャワー', 'SSR', G(90), 'チャリチャリ降り注ぐコイン。', 'coin', 'coin bell'),
    sfx('sfx_orchestra_hit', 'オーケストラヒット', 'SSR', G(95), 'バーンと鳴る壮大な一撃。', 'music', 'orchestra god')
  ];

  // ---------- アイコン 12種（ブロックパズルテーマ。にこにこ廃止） ----------
  // すべて icons.js のブロック／クリスタル／ジュエル系SVGに紐づく。
  var ICONS = [
    it('icon_block_classic', 'クラシックブロック', 'N', C(200), '本家を思わせる立体温キューブ。最初から使える。', { icon: 'cube_classic' }),
    it('icon_blocks_trio', 'ブロックトレイ', 'N', C(500), 'ピースが並ぶトレイアイコン。', { icon: 'three_blocks' }),
    it('icon_gem_cube', 'エメラルドキューブ', 'N', C(800), '宝石を削り出した六面体。', { icon: 'cube_gem' }),
    it('icon_crystal_block', 'クリスタルブロック', 'R', C(1200), '透き通る水晶のブロック。', { icon: 'cube_crystal' }),
    it('icon_gold_block', 'ゴールドブロック', 'R', C(1500), '純金を鋳込んだような重厚ブロック。', { icon: 'cube_gold' }),
    it('icon_puzzle_piece', 'パズルピース', 'R', C(1000), 'かみ合うパズルピース。', { icon: 'puzzle' }),
    it('icon_galaxy_drop', 'ギャラクシードロップ', 'SR', G(35), '星雲を閉じ込めた雫型エメラルド。', { icon: 'drop_galaxy' }),
    it('icon_crown_block', '王冠ブロック', 'SR', G(50), '王冠を戴いた格上のブロック。', { icon: 'cube_crown' }),
    it('icon_prism_block', 'プリズムブロック', 'SSR', G(85), '光を七色に分ける虹彩キューブ。', { icon: 'cube_prism' }),
    it('icon_obsidian_block', '黒曜ブロック', 'SSR', G(95), '黒曜石の鋭いエッジが光る。', { icon: 'cube_obsidian' }),
    it('icon_star_block', 'スターブロック', 'UR', null, 'ガチャ限定。星を宿した伝説のブロック。', { icon: 'block_star', gachaSources: ['gacha_high_rarity', 'gacha_standard'] }),
    it('icon_rainbow_shard', 'レインボーシャード', 'UR', null, 'ガチャ限定。虹色に砕けたかけら。', { icon: 'shard_rainbow', gachaSources: ['gacha_weekend', 'gacha_high_rarity'] }),
    it('icon_diamond_gem', 'ダイヤモンド', 'R', C(1300), 'カットがきれいな透明の宝石。', { icon: 'gem_diamond' }),
    it('icon_emerald_gem', 'エメラルド', 'R', C(1400), '深い緑がきれいな六角の結晶。', { icon: 'gem_emerald' }),
    it('icon_sapphire_gem', 'サファイア', 'SR', G(38), '青く透ける高級宝石のカット。', { icon: 'gem_sapphire' }),
    it('icon_plasma_cube', 'プラズマキューブ', 'SR', G(42), '電気を閉じ込めた光るキューブ。', { icon: 'cube_plasma' }),
    it('icon_neon_cube', 'ネオンキューブ', 'SR', G(45), 'ネオンの線が走る暗いキューブ。', { icon: 'cube_neon' }),
    it('icon_heart_block', 'ハートブロック', 'R', C(1500), 'ハート形に組まれたかわいいブロック。', { icon: 'block_heart' }),
    it('icon_bomb_block', 'ボムブロック', 'SR', G(40), '導火線つきの爆弾ブロック。', { icon: 'block_bomb' }),
    it('icon_royal_crown', 'ロイヤルクラウン', 'SSR', G(85), '宝石を散らした王冠。', { icon: 'crown_royal' }),
    it('icon_energy_sword', 'エナジーソード', 'SSR', G(90), '光の刃を持つ剣。', { icon: 'sword_energy' }),
    it('icon_cyber_shield', 'サイバーシールド', 'SSR', G(88), '回路が光る未来的な盾。', { icon: 'shield_cyber' }),
    it('icon_nova_star', 'ノヴァスター', 'SSR', G(95), 'はじけた星の光。', { icon: 'star_nova' }),
    it('icon_cyber_chip', 'サイバーチップ', 'SR', G(50), 'データを司るCPUチップ。', { icon: 'chip_cyber' }),
    it('icon_planet_ring', 'リングプラネット', 'SSR', G(92), '輪を持つ星のアイコン。', { icon: 'planet_ring' }),
    it('icon_bell', 'ベルブロック', 'N', C(500), 'ちりんと鳴りそうなベル型アイコン。', { icon: 'bell' }),
    it('icon_ribbon', 'リボンブロック', 'N', C(600), 'かわいいリボン付きブロック。', { icon: 'ribbon' }),
    it('icon_balloon', 'バルーンブロック', 'N', C(700), 'ふわふわ浮かぶ風船アイコン。', { icon: 'balloon' }),
    it('icon_clover', 'クローバーブロック', 'R', C(1100), '幸運を呼ぶ四つ葉のクローバー。', { icon: 'clover' }),
    it('icon_anchor', 'アンカーブロック', 'R', C(1200), 'どっしり構える錨のアイコン。', { icon: 'anchor' }),
    it('icon_skull_block', 'スカルブロック', 'R', C(1300), 'クールなドクロのブロック。', { icon: 'skull' }),
    it('icon_rocket', 'ロケットブロック', 'SR', G(40), '宇宙へ飛び出すロケット。', { icon: 'rocket' }),
    it('icon_magnet', 'マグネットブロック', 'SR', G(45), 'ギュッと引きつける磁石。', { icon: 'magnet' }),
    it('icon_ghost_block', 'ゴーストブロック', 'SR', G(46), 'いたずら好きのおばけブロック。', { icon: 'ghost' }),
    it('icon_tornado', 'トルネード', 'SR', G(48), '渦を巻いて巻き起こす竜巻。', { icon: 'tornado' }),
    it('icon_volcano', 'ボルケーノ', 'SSR', G(85), '燃え上がる火山のアイコン。', { icon: 'volcano' }),
    it('icon_sun_block', 'サンブロック', 'SSR', G(88), 'まぶしく輝く太陽ブロック。', { icon: 'sun' })
  ];

  // ---------- アイコンフレーム 7種 ----------
  function frameLike(id, name, rarity, price, desc, icon, color, css, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, color: color, css: css, border: css });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var FRAMES = [
    frameLike('frame_simple', 'シンプル', 'N', C(250), 'すっきりした基本フレーム。', 'frame', '#bdbdbd', '3px solid #bdbdbd'),
    frameLike('frame_silver', 'シルバー', 'R', C(900), '銀色に光るフレーム。', 'medal', '#cfd8dc', '4px solid #cfd8dc'),
    frameLike('frame_gold', 'ゴールド', 'SR', G(40), '金色に輝くフレーム。', 'medal', '#ffd54f', '4px solid #ffd54f'),
    frameLike('frame_rainbow', 'にじいろ', 'SR', G(55), '虹色グラデーションフレーム。', 'rainbow', '#ec407a', '4px solid #ec407a'),
    frameLike('frame_fire', 'ほのお', 'SSR', G(85), '燃え上がる炎のフレーム。', 'flame', '#ff5722', '4px solid #ff5722'),
    frameLike('frame_ice', 'こおり', 'SSR', G(85), '凍てつく氷のフレーム。', 'ice', '#80deea', '4px solid #80deea'),
    frameLike('frame_gacha_space', 'うちゅう', 'UR', null, 'ガチャ限定。星雲のフレーム。', 'aurora', '#7e57c2', '4px solid #7e57c2', { gachaSources: ['gacha_seasonal'], gradient: 'radial-gradient(circle at 40% 30%,#311b92,#0a0524)', glow: '#b388ff', fxClass: 'fx-aurora' }),
    frameLike('frame_pixel', 'ドット絵', 'N', C(300), 'カクカクしたドットのフレーム。', 'gamepad', '#8bc34a', '4px dashed #8bc34a', { gradient: 'linear-gradient(160deg,#0b1e12,#1f4d2c)', glow: '#8bc34a', fxClass: 'fx-pixel' }),
    frameLike('frame_bubble', 'バブル', 'N', C(400), 'つやつやの泡に包まれたフレーム。', 'bubble', '#4dd0e1', '4px solid #4dd0e1', { gradient: 'radial-gradient(circle at 35% 30%,#e0ffff,#4dd0e1 60%,#0277bd)', glow: '#4dd0e1', fxClass: 'fx-bubble' }),
    frameLike('frame_neon_pink', 'ネオンピンク', 'R', C(900), 'ピンクのネオンが光るフレーム。', 'heart', '#ff2d95', '4px solid #ff2d95', { gradient: 'radial-gradient(circle at 50% 50%,#3b0030,#12001c)', glow: '#ff2d95', fxClass: 'fx-neon' }),
    frameLike('frame_sakura', 'さくら', 'R', C(1000), '薄桃色のやさしいフレーム。', 'flower', '#f48fb1', '4px solid #f48fb1', { gradient: 'linear-gradient(160deg,#fce4ec,#f8bbd0)', glow: '#f48fb1', fxClass: 'fx-soft' }),
    frameLike('frame_moon', 'つきあかり', 'R', C(1100), '月明かりに照らされたフレーム。', 'moon', '#cfd8dc', '4px solid #cfd8dc', { gradient: 'linear-gradient(160deg,#0d1b3e,#26365e)', glow: '#cfd8dc', fxClass: 'fx-shimmer' }),
    frameLike('frame_circuit', '回路', 'SR', G(38), '基盤の回路が走るフレーム。', 'chip_cyber', '#35e0ff', '4px dashed #35e0ff', { gradient: 'linear-gradient(160deg,#04121f,#0b3550)', glow: '#35e0ff', fxClass: 'fx-circuit' }),
    frameLike('frame_dark', 'ダークマター', 'SR', G(45), '光を吸い込む黒いフレーム。', 'moon', '#241a3a', '4px solid #241a3a', { gradient: 'radial-gradient(circle at 50% 40%,#2b1d4a,#0a0714)', glow: '#7c4dff', fxClass: 'fx-dark' }),
    frameLike('frame_emerald', 'エメラルド', 'SR', G(48), '深緑の宝石みたいなフレーム。', 'gem_emerald', '#2ee08b', '4px solid #2ee08b', { gradient: 'linear-gradient(160deg,#042a1c,#0f6b45)', glow: '#2ee08b', fxClass: 'fx-shimmer' }),
    frameLike('frame_star', 'ほしぞら', 'SR', G(52), '星がきらめく夜空のフレーム。', 'star_nova', '#ffe066', '4px solid #ffe066', { gradient: 'radial-gradient(circle at 30% 25%,#1b2a6b,#0a0f2e)', glow: '#ffe066', fxClass: 'fx-stars' }),
    frameLike('frame_platinum', 'プラチナ', 'SSR', G(88), '艶やかな白銀の高級フレーム。', 'medal', '#e6edf5', '4px solid #e6edf5', { gradient: 'linear-gradient(160deg,#cfd8dc,#8e9aa6)', glow: '#ffffff', fxClass: 'fx-shimmer' }),
    frameLike('frame_aurora', 'オーロラ', 'SSR', G(90), '極地の光がゆれるフレーム。', 'aurora', '#69f0ae', '4px solid #69f0ae', { gradient: 'linear-gradient(140deg,#0b3d2e,#1d7a6b,#4a2b7a)', glow: '#69f0ae', fxClass: 'fx-aurora' }),
    frameLike('frame_blaze', '業火', 'SSR', G(95), '燃え上がる炎のフレーム。', 'flame', '#ff5a1f', '4px solid #ff5a1f', { gradient: 'linear-gradient(160deg,#4a0c00,#ff5a1f)', glow: '#ff5a1f', fxClass: 'fx-flame' }),
    frameLike('frame_frost', '氷晶', 'SSR', G(92), '氷の結晶がはりついたフレーム。', 'ice', '#a5f3ff', '4px solid #a5f3ff', { gradient: 'linear-gradient(160deg,#0a2740,#a5f3ff)', glow: '#a5f3ff', fxClass: 'fx-ice' }),
    frameLike('frame_hologram', 'ホログラム', 'SSR', G(100), '七色に揺れる、はかないフレーム。', 'prism', '#b388ff', '4px solid #b388ff', { gradient: 'linear-gradient(140deg,#b388ff,#4dd0e1,#ff80ab)', glow: '#b388ff', fxClass: 'fx-holo' }),
    frameLike('frame_gacha_eclipse', 'エクリプス', 'UR', null, 'ガチャ限定。日食の輪が輝く最高級フレーム。', 'sun', '#ffb300', '5px solid #ffb300', { gachaSources: ['gacha_high_rarity'], gradient: 'radial-gradient(circle at 50% 50%,#000 30%,#ffb300 33%,#ff5722 46%,#1a0b00 82%)', glow: '#ffb300', fxClass: 'fx-gold' }),
    frameLike('frame_clover', 'クローバー', 'R', C(1200), '緑の四つ葉がゆれるフレーム。', 'clover', '#43a047', '4px solid #43a047', { gradient: 'linear-gradient(160deg,#0d3b1e,#43a047)', glow: '#8ce99a', fxClass: 'fx-soft' }),
    frameLike('frame_ocean', 'うみのなみ', 'R', C(1300), '青い波がきらめくフレーム。', 'wave', '#0288d1', '4px solid #0288d1', { gradient: 'linear-gradient(160deg,#04294a,#29b6f6)', glow: '#4dd0e1', fxClass: 'fx-shimmer' }),
    frameLike('frame_sun', 'たいよう', 'SR', G(42), '太陽の光があふれるフレーム。', 'sun', '#ffb300', '4px solid #ffb300', { gradient: 'linear-gradient(160deg,#5a2b00,#ffb300)', glow: '#ffd54f', fxClass: 'fx-gold' }),
    frameLike('frame_thunder', 'かみなり', 'SR', G(50), '雷が走るスリリングなフレーム。', 'bolt', '#ffd600', '4px solid #ffd600', { gradient: 'linear-gradient(160deg,#1a1f4a,#ffd600)', glow: '#fff59d', fxClass: 'fx-neon' }),
    frameLike('frame_starlight', 'スターライト', 'SSR', G(90), '星の光が舞う華やかなフレーム。', 'star', '#f06292', '4px solid #f06292', { gradient: 'radial-gradient(circle at 30% 25%,#3b1e6e,#f06292)', glow: '#ffd1dc', fxClass: 'fx-stars' }),
    frameLike('frame_grandmaster', 'グランドマスター', 'UR', G(260), '王者だけがまとえる最高級フレーム。', 'trophy', '#ffd54f', '5px solid #ffd54f', { gradient: 'linear-gradient(140deg,#4a2b00,#ffd54f,#fff3c4)', glow: '#ffe082', fxClass: 'fx-gold' })
  ];

  // ---------- ネームプレート 7種 ----------
  function plate(id, name, rarity, price, desc, icon, gradient, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, gradient: gradient, css: gradient });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var NAMEPLATES = [
    plate('plate_simple', 'シンプル', 'N', C(250), '基本のネームプレート。', 'tag', 'linear-gradient(90deg,#eceff1,#cfd8dc)'),
    plate('plate_sky', 'そらいろ', 'N', C(500), '空色のさわやかプレート。', 'cloud', 'linear-gradient(90deg,#81d4fa,#e1f5fe)'),
    plate('plate_sakura', 'さくらいろ', 'R', C(1000), '桜色のかわいいプレート。', 'flower', 'linear-gradient(90deg,#f8bbd0,#fce4ec)'),
    plate('plate_gold', 'ゴールド', 'SR', G(40), '金色に輝くプレート。', 'crown', 'linear-gradient(90deg,#ffd54f,#ff9800)'),
    plate('plate_neon', 'ネオン', 'SR', G(55), 'ネオンが光るプレート。', 'heart', 'linear-gradient(90deg,#12005e,#d500f9)'),
    plate('plate_rainbow', 'にじいろ', 'SSR', G(90), '虹色グラデーションプレート。', 'rainbow', 'linear-gradient(90deg,#ef5350,#ffeb3b,#66bb6a,#42a5f5)'),
    plate('plate_gacha_galaxy', 'ぎんが', 'UR', null, 'ガチャ限定。銀河のプレート。', 'aurora', 'linear-gradient(90deg,#311b92,#ec407a)', { gachaSources: ['gacha_weekly', 'gacha_high_rarity'] }),
    plate('plate_mint', 'ミント', 'N', C(300), 'すーっとするミント色のプレート。', 'leaf', 'linear-gradient(90deg,#b2dfdb,#e0f2f1)'),
    plate('plate_lemon', 'レモン', 'N', C(350), '元気なレモン色のプレート。', 'sun', 'linear-gradient(90deg,#fff59d,#fffde7)'),
    plate('plate_lavender', 'ラベンダー', 'N', C(400), '落ち着いた紫のプレート。', 'flower', 'linear-gradient(90deg,#d1c4e9,#ede7f6)'),
    plate('plate_sunset', 'サンセット', 'R', C(1100), '夕日のような暖色グラデ。', 'sun', 'linear-gradient(90deg,#ff7043,#ffca28)'),
    plate('plate_ocean', '海', 'R', C(1000), '青から水色へ流れるグラデ。', 'wave', 'linear-gradient(90deg,#0288d1,#4dd0e1)'),
    plate('plate_forest', '森', 'R', C(1000), '深緑の落ち着いたプレート。', 'tree', 'linear-gradient(90deg,#1b5e20,#66bb6a)'),
    plate('plate_candy', 'キャンディ', 'R', C(900), 'あまいビビッドカラー。', 'candy', 'linear-gradient(90deg,#f48fb1,#ffe082)'),
    plate('plate_checker', 'チェッカー', 'R', C(1100), '市松模様のクールなプレート。', 'board', 'repeating-conic-gradient(#1e2a4a 0% 25%,#2f4373 0% 50%)'),
    plate('plate_metal', 'メタリック', 'SR', G(45), '金属光沢のプレート。', 'medal', 'linear-gradient(90deg,#b0bec5,#eceff1,#90a4ae)'),
    plate('plate_cyber', 'サイバー', 'SR', G(50), 'シアンに発光する電脳プレート。', 'chip_cyber', 'linear-gradient(90deg,#0b1f3a,#00e5ff)'),
    plate('plate_washi', '和紙', 'SR', G(55), 'ざらっとした和紙の風合い。', 'book', 'linear-gradient(90deg,#f5efe0,#e8dfc8)'),
    plate('plate_nebula', '星雲', 'SSR', G(90), '紫とピンクが混ざる星雲。', 'planet_ring', 'linear-gradient(90deg,#311b92,#7c4dff,#ec407a)'),
    plate('plate_gold_black', '黒金', 'SSR', G(95), '黒と金の高級コンビ。', 'crown_royal', 'linear-gradient(90deg,#0d0d0d,#ffd54f)'),
    plate('plate_pastel_rainbow', 'パステルレインボー', 'SSR', G(95), 'やさしい色の虹グラデ。', 'rainbow', 'linear-gradient(90deg,#ffd1dc,#fff3b0,#c8f7c5,#bde0fe)'),
    plate('plate_gacha_prism', 'プリズム', 'UR', null, 'ガチャ限定。光を分ける虹色のプレート。', 'prism', 'linear-gradient(90deg,#7df0ff,#b388ff,#ff80ab,#ffe066)', { gachaSources: ['gacha_standard', 'gacha_high_rarity'] }),
    plate('plate_clover', 'クローバー', 'N', C(450), '幸せを運ぶ緑のプレート。', 'clover', 'linear-gradient(90deg,#66bb6a,#c8e6c9)'),
    plate('plate_fire', 'ファイア', 'R', C(1150), '炎がめらめら燃えるプレート。', 'flame', 'linear-gradient(90deg,#b71c1c,#ff7043,#ffca28)'),
    plate('plate_frost', 'こおり', 'R', C(1150), '氷の結晶がきらめくプレート。', 'ice', 'linear-gradient(90deg,#0277bd,#b3e5fc)'),
    plate('plate_thunder', 'かみなり', 'SR', G(52), 'いなずまが走るプレート。', 'bolt', 'linear-gradient(90deg,#1a1f4a,#ffd600)'),
    plate('plate_gem', 'エメラルド', 'SSR', G(92), '宝石がちりばめられたプレート。', 'gem', 'linear-gradient(90deg,#00695c,#4dd0e1,#ab47bc)'),
    plate('plate_royal', 'ロイヤル', 'UR', G(250), '王族の紋章が輝く最高級プレート。', 'crown_royal', 'linear-gradient(90deg,#3e2723,#ffd54f,#fff8e1,#ffd54f)')
  ];

  // ---------- エフェクト 7種 ----------
  function effectItem(id, name, rarity, price, desc, icon, particle, colors, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, particle: particle, colors: colors || null });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var EFFECTS = [
    effectItem('effect_sparkle', 'キラキラ', 'N', C(300), '基本のキラキラ演出。', 'sparkle', 'sparkle'),
    effectItem('effect_confetti', '紙吹雪', 'R', C(900), 'カラフルな紙吹雪が舞う。', 'gift', 'confetti'),
    effectItem('effect_star', 'ほしくず', 'R', C(1100), '星くずがはじける。', 'star', 'star'),
    effectItem('effect_bubble', 'あわ', 'SR', G(35), 'シャボン玉がふわふわ。', 'bubble', 'bubble'),
    effectItem('effect_fire', 'ほのお', 'SR', G(50), '炎が燃え上がる演出。', 'flame', 'fire'),
    effectItem('effect_snow', 'ゆき', 'SSR', G(85), '雪の結晶が舞い散る。', 'snow', 'snow'),
    effectItem('effect_gacha_rainbow_blast', 'にじの爆発', 'UR', null, 'ガチャ限定。虹色の大爆発。', 'rainbow', 'rainbow_blast', ['#ff5252', '#ffeb3b', '#66bb6a', '#42a5f5', '#b388ff', '#ec407a'], { gachaSources: ['gacha_weekend'] }),
    effectItem('effect_8bit', 'ドットパーティクル', 'N', C(300), 'ドットが飛び散るレトロな演出。', 'gamepad', 'pixel', ['#8bc34a', '#ffeb3b', '#42a5f5', '#ffffff']),
    effectItem('effect_crystal', 'クリスタル', 'N', C(500), '水晶のかけらが光る。', 'gem_diamond', 'crystal', ['#a5f3ff', '#e0ffff', '#4dd0e1']),
    effectItem('effect_bubblegum', 'ガム', 'R', C(900), 'ピンクの泡がはじける。', 'candy', 'bubble', ['#ff80ab', '#f8bbd0', '#ffd1dc']),
    effectItem('effect_sakura_fubuki', 'さくら吹雪', 'R', C(1000), '桜の花びらが舞い散る。', 'flower', 'petal', ['#f8bbd0', '#fce4ec', '#f48fb1']),
    effectItem('effect_electric', '雷光', 'R', C(1100), 'ピリッと光る電気の粒。', 'bolt', 'bolt', ['#ffe066', '#fff59d', '#7df0ff']),
    effectItem('effect_leaf_fall', '木の葉', 'SR', G(35), '葉っぱがひらひら降ってくる。', 'leaf', 'leaf', ['#66bb6a', '#a5d6a7', '#ffcc80']),
    effectItem('effect_deep_bubble', '深海の泡', 'SR', G(40), '青い泡がゆっくり昇る。', 'wave', 'bubble', ['#4dd0e1', '#0288d1', '#e0f7fa']),
    effectItem('effect_laser_show', 'レーザーショー', 'SR', G(45), 'レーザーが交差する演出。', 'chip_cyber', 'laser', ['#00e5ff', '#ff2bd6', '#ffffff']),
    effectItem('effect_starfall', '流れ星', 'SR', G(50), '星が尾を引いて流れる。', 'comet', 'star', ['#fff59d', '#7df0ff', '#b388ff']),
    effectItem('effect_heart_burst', 'ハートバースト', 'SR', G(42), 'ハートがいっぱい飛ぶ。', 'block_heart', 'heart', ['#ff5252', '#ff80ab', '#ffffff']),
    effectItem('effect_gold_dust', '金粉', 'SSR', G(85), '金の粉がきらきら舞う。', 'crown_royal', 'gold', ['#ffd54f', '#ffe9a8', '#c98708']),
    effectItem('effect_galaxy', '銀河', 'SSR', G(90), '星雲が渦を巻いて広がる。', 'planet_ring', 'galaxy', ['#7c4dff', '#4dd0e1', '#ffffff']),
    effectItem('effect_thunder', '雷鳴', 'SSR', G(92), '紫色の雷が落ちる。', 'bolt', 'bolt', ['#e3f2fd', '#90caf9', '#ffe066']),
    effectItem('effect_neon_grid', 'ネオン', 'SSR', G(88), 'ネオンのグリッドが走る。', 'cube_neon', 'neon', ['#ff2bd6', '#00e5ff', '#ffffff']),
    effectItem('effect_gacha_daily_candy', 'デイリーキャンディ', 'SR', null, 'デイリーガチャ限定。あめ玉のように弾ける演出。', 'candy', 'candy', ['#ff80ab', '#fff59d', '#4dd0e1'], { gachaSources: ['gacha_daily'] })
  ];

  // ---------- 盤面フレーム 7種 ----------
  var BOARDFRAMES = [
    frameLike('boardframe_classic', 'クラシック', 'N', C(250), '基本の盤面フレーム。', 'board', '#1565c0', '4px solid #1565c0'),
    frameLike('boardframe_wood', '木目', 'N', C(550), 'あたたかい木のフレーム。', 'tree', '#8d6e63', '5px solid #8d6e63'),
    frameLike('boardframe_sakura', 'さくら', 'R', C(1100), '桜色の盤面フレーム。', 'flower', '#f48fb1', '5px solid #f48fb1'),
    frameLike('boardframe_gold', 'ゴールド', 'SR', G(45), '金色に輝く盤面フレーム。', 'crown', '#ffd54f', '5px solid #ffd54f'),
    frameLike('boardframe_neon', 'ネオン', 'SR', G(55), 'ネオンが光る盤面フレーム。', 'heart', '#d500f9', '5px solid #d500f9'),
    frameLike('boardframe_ice', 'こおり', 'SSR', G(90), '氷の結晶フレーム。', 'ice', '#80deea', '5px solid #80deea'),
    frameLike('boardframe_gacha_crystal', 'クリスタル', 'UR', null, 'ガチャ限定。水晶の盤面フレーム。', 'gem', '#80deea', '6px solid #b2ebf2', { gachaSources: ['gacha_seasonal'], gradient: 'linear-gradient(160deg,#e0ffff,#4dd0e1)', glow: '#b2ebf2', fxClass: 'fx-ice' }),
    frameLike('boardframe_pixel', 'ドット絵', 'N', C(300), 'ドットで縁取った懐かしフレーム。', 'gamepad', '#8bc34a', '4px dashed #8bc34a', { gradient: 'linear-gradient(160deg,#0b1e12,#1f4d2c)', glow: '#8bc34a', fxClass: 'fx-pixel' }),
    frameLike('boardframe_bubble', 'バブル', 'N', C(450), '泡に包まれたやわらかいフレーム。', 'bubble', '#4dd0e1', '4px solid #4dd0e1', { gradient: 'radial-gradient(circle at 35% 30%,#e0ffff,#4dd0e1 60%,#0277bd)', glow: '#4dd0e1', fxClass: 'fx-bubble' }),
    frameLike('boardframe_neon_pink', 'ネオンピンク', 'R', C(950), '盤面の周りがピンクに光る。', 'heart', '#ff2d95', '4px solid #ff2d95', { gradient: 'radial-gradient(circle at 50% 50%,#3b0030,#12001c)', glow: '#ff2d95', fxClass: 'fx-neon' }),
    frameLike('boardframe_sakura_bloom', '桜吹雪', 'R', C(1000), '桜色のやさしい盤面フレーム。', 'flower', '#f48fb1', '4px solid #f48fb1', { gradient: 'linear-gradient(160deg,#fce4ec,#f8bbd0)', glow: '#f48fb1', fxClass: 'fx-soft' }),
    frameLike('boardframe_circuit', '回路', 'SR', G(40), '盤面を回路が囲む。', 'chip_cyber', '#35e0ff', '4px dashed #35e0ff', { gradient: 'linear-gradient(160deg,#04121f,#0b3550)', glow: '#35e0ff', fxClass: 'fx-circuit' }),
    frameLike('boardframe_emerald', 'エメラルド', 'SR', G(45), '深緑の宝石フレーム。', 'gem_emerald', '#2ee08b', '4px solid #2ee08b', { gradient: 'linear-gradient(160deg,#042a1c,#0f6b45)', glow: '#2ee08b', fxClass: 'fx-shimmer' }),
    frameLike('boardframe_star', '星屑', 'SR', G(50), '星屑が散らばる盤面フレーム。', 'star_nova', '#ffe066', '4px solid #ffe066', { gradient: 'radial-gradient(circle at 30% 25%,#1b2a6b,#0a0f2e)', glow: '#ffe066', fxClass: 'fx-stars' }),
    frameLike('boardframe_dark', '漆黒', 'SR', G(48), '黒く光る硬質なフレーム。', 'moon', '#241a3a', '4px solid #241a3a', { gradient: 'radial-gradient(circle at 50% 40%,#2b1d4a,#0a0714)', glow: '#7c4dff', fxClass: 'fx-dark' }),
    frameLike('boardframe_aurora', 'オーロラ', 'SSR', G(88), '極光が映える華やかなフレーム。', 'aurora', '#69f0ae', '4px solid #69f0ae', { gradient: 'linear-gradient(140deg,#0b3d2e,#1d7a6b,#4a2b7a)', glow: '#69f0ae', fxClass: 'fx-aurora' }),
    frameLike('boardframe_blaze', '業火', 'SSR', G(92), '盤面の周りが燃える。', 'flame', '#ff5a1f', '4px solid #ff5a1f', { gradient: 'linear-gradient(160deg,#4a0c00,#ff5a1f)', glow: '#ff5a1f', fxClass: 'fx-flame' }),
    frameLike('boardframe_frost', '氷河', 'SSR', G(90), '冷気が漂う氷のフレーム。', 'ice', '#a5f3ff', '4px solid #a5f3ff', { gradient: 'linear-gradient(160deg,#0a2740,#a5f3ff)', glow: '#a5f3ff', fxClass: 'fx-ice' }),
    frameLike('boardframe_hologram', 'ホログラム', 'SSR', G(95), '七色に変わる未来的なフレーム。', 'prism', '#b388ff', '4px solid #b388ff', { gradient: 'linear-gradient(140deg,#b388ff,#4dd0e1,#ff80ab)', glow: '#b388ff', fxClass: 'fx-holo' }),
    frameLike('boardframe_platinum', 'プラチナ', 'SSR', G(85), '白銀に輝く高級フレーム。', 'medal', '#e6edf5', '4px solid #e6edf5', { gradient: 'linear-gradient(160deg,#cfd8dc,#8e9aa6)', glow: '#ffffff', fxClass: 'fx-shimmer' }),
    frameLike('boardframe_rainbow_neon', '虹色ネオン', 'SSR', G(98), '虹色のネオンが盤面を照らす。', 'rainbow', '#ec407a', '4px solid #ec407a', { gradient: 'linear-gradient(140deg,#ff2d95,#ffe066,#4dd0e1)', glow: '#ec407a', fxClass: 'fx-rainbow' }),
    frameLike('boardframe_gacha_holiday', '祝日ゴールド', 'SSR', null, '祝日ガチャ限定。祝日の光を形にした金のフレーム。', 'crown', '#ffd54f', '5px solid #ffd54f', { gachaSources: ['gacha_holiday'], gradient: 'linear-gradient(140deg,#ffd54f,#ff8a3d)', glow: '#ffd54f', fxClass: 'fx-gold' })
  ];

  // ---------- アイテム 9種（消費アイテム） ----------
  function item(id, name, rarity, price, desc, icon, usableIn, extra) {
    var o = it(id, name, rarity, price, desc, { icon: icon, consumable: true, usableIn: usableIn });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var ITEMS = [
    item('item_hammer', 'ハンマー', 'N', C(350), '盤面のブロックを1マス壊す。', 'hammer', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_bomb', 'ボム', 'R', C(800), '3x3の範囲をまとめて壊す。', 'bomb', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_shuffle', 'シャッフル', 'R', C(600), '手持ちの3ピースを入れ替える。', 'shuffle', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_rotate', '回転', 'R', C(500), 'ピースを90度回転させる。', 'rotate', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_revive_feather', '復活の羽', 'SR', G(45), 'ゲームオーバーから1回復活する。', 'feather', ['solo', 'stage', 'timeattack']),
    item('item_laser', 'ラインレーザー', 'SR', G(40), 'タップしたマスのヨコ1ラインをまるごと消す。', 'flashlight', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_laser_v', 'たてラインレーザー', 'SR', G(40), 'タップしたマスのタテ1ラインをまるごと消す。', 'bolt', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_score_drink', 'スコア2倍ドリンク', 'SSR', G(75), '30秒間スコアが2倍になる。', 'drink', ['solo', 'stage', 'timeattack']),
    item('item_golden_shield', '黄金のシールド', 'UR', null, 'ガチャ限定。おじゃまを完全に防ぐ黄金の盾。', 'shield', ['cpu', 'online'], { gachaSources: ['gacha_standard', 'gacha_high_rarity'] }),
    item('item_clear_all', 'オールブレイカー', 'UR', null, 'ガチャ限定。盤面のブロックを全部消し去る究極の一撃。', 'bomb', ['solo', 'stage', 'cpu', 'online', 'timeattack'], { gachaSources: ['gacha_high_rarity', 'gacha_seasonal'] }),
    item('item_time_bonus', 'タイムブースター', 'R', C(700), 'タイムアタックは制限時間+15秒。ほかのモードは15秒間スコア2倍になる。', 'hourglass', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_junk_cleaner', 'おじゃまクリーナー', 'SR', G(40), '盤面のおじゃまブロックを全部消す。', 'broom', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_combo_potion', 'コンボポーション', 'SR', G(42), 'コンボの猶予を回復して、コンボが切れにくくなる。', 'flame', ['solo', 'stage', 'cpu', 'online', 'timeattack']),
    item('item_mega_bomb', 'メガボム', 'SSR', G(80), '盤面のブロックを半分まとめて消し去る。', 'bomb', ['solo', 'stage', 'cpu', 'online', 'timeattack'])
  ];

  // ---------- ブロパス（ブロックブラストパス）限定アイテム ----------
  // 1ヶ月シーズン・50レベル・月替わりテーマ12種。報酬は全部ブロパス
  // オリジナルで、ガチャ・ショップには出ない:
  //   - price:null なのでショップ購入不可・日替わりセット（purchasable）対象外
  //   - passOnly:true / source:'buropasu' / gachaSources:[] で明示
  //   - app.js の gachaPool は全カタログから引くため、buropasu.js が
  //     ガチャ画面表示中だけカタログ配列から一時的に外して混入を防ぐ
  //     （本体側で passOnly を除外する1行が入ればそのガードは不要になる）
  // 無料枠は SR まで（種類盛りだくさん＋時々コイン/エメラルド/消費アイテム）、
  // プレミアム枠は5レベルごとに SSR、10レベルごとに UR、それ以外は
  // コイン/エメラルド（buropasu.js の rewardTable がこのスロット定義から組む）。
  var BUROPASU_EPOCH = '2026-12'; // 最初のシーズン（これより前のテーマは未公開扱い）
  var BUROPASU_THEMES = [
    { month: 1, key: 'yukiakari', name: 'ゆきあかり', short: 'ゆきあかり', icon: 'snow', c1: '#a5f3ff', c2: '#0277bd', fam: 'crystal', particle: 'snow', desc: '雪明かりに包まれる、静かで澄んだ1ヶ月。' },
    { month: 2, key: 'choco', name: 'あまいチョコ', short: 'あまいチョコ', icon: 'candy', c1: '#ff80ab', c2: '#6d4c41', fam: 'jelly', particle: 'candy', desc: '甘い香りいっぱい、とろけるチョコの1ヶ月。' },
    { month: 3, key: 'sakura', name: 'さくらさく', short: 'さくらさく', icon: 'flower', c1: '#f8bbd0', c2: '#ec407a', fam: 'washi', particle: 'petal', desc: '桜吹雪が舞う、春のはじまりの1ヶ月。' },
    { month: 4, key: 'picnic', name: 'はるいろピクニック', short: 'はるいろ', icon: 'leaf', c1: '#a5d6a7', c2: '#f9a825', fam: 'soft', particle: 'leaf', desc: '春色の風に誘われて出かけたくなる1ヶ月。' },
    { month: 5, key: 'forest', name: 'しんりょくフォレスト', short: 'しんりょく', icon: 'tree', c1: '#66bb6a', c2: '#1b5e20', fam: 'washi', particle: 'leaf', desc: '新緑の森で深呼吸。生命力あふれる1ヶ月。' },
    { month: 6, key: 'rainbow', name: 'あめあがりレインボー', short: 'あめあがり', icon: 'rainbow', c1: '#4dd0e1', c2: '#ab47bc', fam: 'holo', particle: 'sparkle', desc: '雨上がりの空に虹がかかる、きらめく1ヶ月。' },
    { month: 7, key: 'beach', name: 'なつぞらビーチ', short: 'なつぞら', icon: 'beach', c1: '#29b6f6', c2: '#ffb300', fam: 'aqua', particle: 'bubble', desc: '青い海と白い砂浜、夏本番の1ヶ月。' },
    { month: 8, key: 'sunflower', name: 'ひまわりサマー', short: 'ひまわり', icon: 'sun', c1: '#ffd54f', c2: '#ff8f00', fam: 'radiant', particle: 'sparkle', desc: 'ひまわりみたいに元気いっぱいの1ヶ月。' },
    { month: 9, key: 'moon', name: 'つきみナイト', short: 'つきみ', icon: 'moon', c1: '#b39ddb', c2: '#311b92', fam: 'cosmic', particle: 'star', desc: '満月の夜空を見上げる、幻想的な1ヶ月。' },
    { month: 10, key: 'ghost', name: 'おばけナイト', short: 'おばけ', icon: 'ghost', c1: '#ff9800', c2: '#4a148c', fam: 'obsidian', particle: 'sparkle', desc: 'おばけたちが騒ぎ出す、ドキドキの1ヶ月。' },
    { month: 11, key: 'momiji', name: 'もみじオータム', short: 'もみじ', icon: 'leaf', c1: '#ff7043', c2: '#b71c1c', fam: 'ember', particle: 'leaf', desc: '紅葉に染まる山々、秋深まる1ヶ月。' },
    { month: 12, key: 'starwinter', name: 'ほしふるウィンター', short: 'ほしふる', icon: 'star', c1: '#ffe082', c2: '#1a237e', fam: 'cosmic', particle: 'star', desc: '星降る冬の夜、きらめきに包まれる1ヶ月。' }
  ];
  // 無料枠スロット（レベル→報酬）。item はカタログ品（SRまで）、
  // coin/gem は通貨、consumable は既存の消費アイテム。
  var BUROPASU_FREE_SLOTS = {
    1: { type: 'item', kind: 'icon', rarity: 'N' },
    2: { type: 'consumable', itemId: 'item_hammer', amount: 2 },
    3: { type: 'coin', amount: 400 },
    4: { type: 'item', kind: 'icon', rarity: 'N' },
    5: { type: 'item', kind: 'frame', rarity: 'N' },
    6: { type: 'consumable', itemId: 'item_shuffle', amount: 2 },
    7: { type: 'gem', amount: 3 },
    8: { type: 'item', kind: 'nameplate', rarity: 'N' },
    9: { type: 'consumable', itemId: 'item_bomb', amount: 1 },
    10: { type: 'item', kind: 'nameplate', rarity: 'R' },
    11: { type: 'coin', amount: 700 },
    12: { type: 'item', kind: 'frame', rarity: 'R' },
    13: { type: 'consumable', itemId: 'item_rotate', amount: 2 },
    14: { type: 'gem', amount: 5 },
    15: { type: 'item', kind: 'skin', rarity: 'R' },
    16: { type: 'item', kind: 'skin', rarity: 'R' },
    17: { type: 'consumable', itemId: 'item_hammer', amount: 3 },
    18: { type: 'coin', amount: 1000 },
    19: { type: 'item', kind: 'icon', rarity: 'R' },
    20: { type: 'item', kind: 'icon', rarity: 'SR' },
    21: { type: 'consumable', itemId: 'item_junk_cleaner', amount: 1 },
    22: { type: 'gem', amount: 6 },
    23: { type: 'item', kind: 'nameplate', rarity: 'R' },
    24: { type: 'item', kind: 'frame', rarity: 'R' },
    25: { type: 'consumable', itemId: 'item_combo_potion', amount: 1 },
    26: { type: 'coin', amount: 1400 },
    27: { type: 'item', kind: 'frame', rarity: 'SR' },
    28: { type: 'consumable', itemId: 'item_bomb', amount: 2 },
    29: { type: 'gem', amount: 8 },
    30: { type: 'item', kind: 'nameplate', rarity: 'SR' },
    31: { type: 'item', kind: 'skin', rarity: 'SR' },
    32: { type: 'consumable', itemId: 'item_laser', amount: 1 },
    33: { type: 'coin', amount: 1800 },
    34: { type: 'item', kind: 'skin', rarity: 'SR' },
    35: { type: 'item', kind: 'icon', rarity: 'SR' },
    36: { type: 'consumable', itemId: 'item_revive_feather', amount: 1 },
    37: { type: 'gem', amount: 10 },
    38: { type: 'item', kind: 'icon', rarity: 'SR' },
    39: { type: 'consumable', itemId: 'item_mega_bomb', amount: 1 },
    40: { type: 'item', kind: 'frame', rarity: 'SR' },
    41: { type: 'coin', amount: 2400 },
    42: { type: 'item', kind: 'nameplate', rarity: 'SR' },
    43: { type: 'consumable', itemId: 'item_score_drink', amount: 1 },
    44: { type: 'gem', amount: 12 },
    45: { type: 'item', kind: 'frame', rarity: 'SR' },
    46: { type: 'consumable', itemId: 'item_bomb', amount: 3 },
    47: { type: 'coin', amount: 3200 },
    48: { type: 'consumable', itemId: 'item_mega_bomb', amount: 2 },
    49: { type: 'gem', amount: 15 },
    50: { type: 'item', kind: 'skin', rarity: 'SR' }
  };
  // プレミアム枠アイテムスロット（5レベルごと SSR / 10レベルごと UR）。
  // それ以外のレベルは buropasu.js がコイン/エメラルドで埋める。
  var BUROPASU_PREMIUM_ITEMS = {
    5: { kind: 'frame', rarity: 'SSR' },
    10: { kind: 'skin', rarity: 'UR' },
    15: { kind: 'icon', rarity: 'SSR' },
    20: { kind: 'icon', rarity: 'UR' },
    25: { kind: 'nameplate', rarity: 'SSR' },
    30: { kind: 'nameplate', rarity: 'UR' },
    35: { kind: 'icon', rarity: 'SSR' },
    40: { kind: 'frame', rarity: 'UR' },
    45: { kind: 'icon', rarity: 'SSR' },
    50: { kind: 'skin', rarity: 'UR' }
  };
  var BUROPASU_KIND_SUFFIX = {
    skin: ['ブロック', 'キューブ', 'ピース', 'キングブロック', 'レジェンドブロック'],
    background: ['の空', 'の景色', 'の世界', 'レジェンドの空'],
    title: ['の使者', 'の旅人', 'の守護者', 'の王者', 'の覇者'],
    icon: ['キューブ', 'エンブレム', 'バッジ', 'レジェンドキューブ', 'クラウンキューブ'],
    frame: ['フレーム', 'リング', 'オーラフレーム', 'レジェンドフレーム'],
    nameplate: ['プレート', 'ネームプレート', 'レジェンドプレート'],
    effect: ['エフェクト', 'バースト', 'レジェンドエフェクト'],
    boardframe: ['盤面フレーム', 'ボードフレーム', 'レジェンド盤面']
  };
  var BUROPASU_SKIN_EFFECTS = [
    ['score_up', 0.08, 'ratio', '装備中スコア+8%'],
    ['coin_up', 0.10, 'ratio', '装備中コイン獲得+10%'],
    ['exp_up', 0.12, 'ratio', '装備中経験値+12%'],
    ['clear_bonus', 0.10, 'ratio', 'ライン消去ボーナス+10%']
  ];
  function buropasuItemId(themeKey, slot) { return 'bp_' + themeKey + '_' + slot; }
  (function buildBuropasuItems() {
    var kindCount = {}; // themeKey+kind -> 何個目か（名前のバリエーション用）
    function nextSuffix(theme, kind) {
      var k = theme.key + ':' + kind;
      var n = kindCount[k] || 0;
      kindCount[k] = n + 1;
      var list = BUROPASU_KIND_SUFFIX[kind] || ['アイテム'];
      return list[Math.min(n, list.length - 1)];
    }
    function passExtra(theme, slot, track) {
      return {
        passOnly: true, source: 'buropasu', gachaOnly: false, gachaSources: [],
        passTheme: theme.key, passMonth: theme.month, passSlot: slot, passTrack: track,
        obtainLabel: 'ブロパス限定（' + theme.month + '月テーマ「' + theme.name + '」）'
      };
    }
    function makeItem(theme, slot, track, kind, rarity, nameOverride) {
      var id = buropasuItemId(theme.key, slot);
      var name = nameOverride || (theme.short + nextSuffix(theme, kind));
      var desc = 'ブロパス限定。' + theme.month + '月テーマ「' + theme.name + '」の' +
        (track === 'premium' ? 'プレミアム報酬' : track === 'stamp' ? '参加記念' :
         track === 'proof' ? 'プレミアム解放の証' : '無料報酬') + '。';
      var extra = passExtra(theme, slot, track);
      var grad = 'linear-gradient(150deg,' + theme.c1 + ',' + theme.c2 + ')';
      var o = null;
      if (kind === 'background' || kind === 'title' || kind === 'effect' || kind === 'boardframe') return null;
      if (kind === 'skin') {
        var eff = null;
        if (RARITY_ORDER[rarity] >= RARITY_ORDER.SR) {
          var e = BUROPASU_SKIN_EFFECTS[(theme.month + RARITY_ORDER[rarity]) % BUROPASU_SKIN_EFFECTS.length];
          var mul = rarity === 'UR' ? 2.2 : rarity === 'SSR' ? 1.6 : 1;
          eff = [e[0], Math.round(e[1] * mul * 100) / 100, e[2],
            e[3].replace(/\+(\d+)%/, function (m, n) { return '+' + Math.round(Number(n) * mul) + '%'; })];
        }
        o = skin(id, name, rarity, null, desc, theme.icon,
          eff ? eff[0] : null, eff ? eff[1] : 0, eff ? eff[2] : '', eff ? eff[3] : '',
          [theme.c1, theme.c2], extra);
        SKIN_FX[id] = { fam: theme.fam, a: theme.c1, b: theme.c2, glow: theme.c1 + '88' };
        o.fx = SKIN_FX[id];
        o.seId = skinSeOf(id);
        SKINS.push(o);
      } else if (kind === 'background') {
        o = bg(id, name, rarity, null, desc, theme.icon, grad, true, extra);
        BACKGROUNDS.push(o);
      } else if (kind === 'title') {
        o = title(id, name, rarity, null, desc, theme.c1, extra);
        TITLES.push(o);
      } else if (kind === 'icon') {
        o = it(id, name, rarity, null, desc, { icon: theme.icon });
        for (var k1 in extra) o[k1] = extra[k1];
        ICONS.push(o);
      } else if (kind === 'frame') {
        extra.gradient = 'radial-gradient(circle at 40% 30%,' + theme.c1 + ',' + theme.c2 + ')';
        extra.glow = theme.c1;
        o = frameLike(id, name, rarity, null, desc, theme.icon, theme.c1,
          (rarity === 'UR' ? '5px' : '4px') + ' solid ' + theme.c1, extra);
        FRAMES.push(o);
      } else if (kind === 'nameplate') {
        o = plate(id, name, rarity, null, desc, theme.icon,
          'linear-gradient(90deg,' + theme.c1 + ',' + theme.c2 + ')', extra);
        NAMEPLATES.push(o);
      } else if (kind === 'effect') {
        o = effectItem(id, name, rarity, null, desc, theme.icon, theme.particle,
          [theme.c1, theme.c2, '#ffffff'], extra);
        EFFECTS.push(o);
      } else if (kind === 'boardframe') {
        extra.gradient = grad;
        extra.glow = theme.c1;
        o = frameLike(id, name, rarity, null, desc, theme.icon, theme.c1,
          (rarity === 'UR' ? '6px' : '5px') + ' solid ' + theme.c1, extra);
        BOARDFRAMES.push(o);
      }
      return o;
    }
    BUROPASU_THEMES.forEach(function (theme) {
      var lv;
      for (lv = 1; lv <= 50; lv++) {
        var free = BUROPASU_FREE_SLOTS[lv];
        if (free && free.type === 'item') makeItem(theme, 'f' + lv, 'free', free.kind, free.rarity);
        var prem = BUROPASU_PREMIUM_ITEMS[lv];
        if (prem) makeItem(theme, 'p' + lv, 'premium', prem.kind, prem.rarity);
      }
      // シーズン参加記念スタンプ称号（全員に配布）とプレミアム解放の証
      makeItem(theme, 'stamp', 'stamp', 'nameplate', 'R', theme.short + '参加の証');
      makeItem(theme, 'proof_frame', 'proof', 'frame', 'SSR', theme.short + 'プレミアムフレーム');
      makeItem(theme, 'proof_title', 'proof', 'nameplate', 'SSR', theme.short + 'プレミアムプレート');
    });
  })();
  var BUROPASU = {
    EPOCH: BUROPASU_EPOCH, THEMES: BUROPASU_THEMES,
    FREE_SLOTS: BUROPASU_FREE_SLOTS, PREMIUM_ITEMS: BUROPASU_PREMIUM_ITEMS,
    itemId: buropasuItemId
  };

  // ---------- カタログ一覧メタデータ（ショップタブ用） ----------
  /* v45: 背景・称号・エフェクト・BGM・盤面フレーム・フォントの6カテゴリは概念ごと廃止。
    カタログに残すのは スキン（キャラ）/アイコン/フレーム/ネームプレート/アイテム の5つだけ。 */
  var CATALOGS = [
    { kind: 'skin', key: 'SKINS', label: 'スキン', icon: 'brick', items: SKINS },
    { kind: 'icon', key: 'ICONS', label: 'アイコン', icon: 'cube_classic', items: ICONS },
    { kind: 'frame', key: 'FRAMES', label: 'フレーム', icon: 'frame', items: FRAMES },
    { kind: 'nameplate', key: 'NAMEPLATES', label: 'ネームプレート', icon: 'tag', items: NAMEPLATES },
    { kind: 'item', key: 'ITEMS', label: 'アイテム', icon: 'backpack', items: ITEMS }
  ];
  var CATALOG_BY_KIND = {};
  CATALOGS.forEach(function (cat) {
    // kind / KEY / kinds の3表記を同じカタログへの別名として登録する
    [cat.kind, cat.key, cat.kind + 's'].forEach(function (alias) {
      CATALOG_BY_KIND[alias] = cat;
    });
    cat.items.forEach(function (x) { x.kind = cat.kind; });
  });
  // kind は 'skin' / 'skins' / 'SKINS' のどれでも可。見つからなければ null。
  function itemById(kind, id) {
    var cat = CATALOG_BY_KIND[kind] || CATALOG_BY_KIND[String(kind).toLowerCase()];
    if (!cat) return null;
    for (var i = 0; i < cat.items.length; i++) if (cat.items[i].id === id) return cat.items[i];
    return null;
  }
  function findItemAnywhere(id) {
    for (var i = 0; i < CATALOGS.length; i++) {
      var found = itemById(CATALOGS[i].kind, id);
      if (found) return found;
    }
    return null;
  }

  // ---------- CPUキャラ ----------
  // 難易度の並び: かんたん → ふつう → つよい → 鬼 → 不可能
  // （旧「よわい・かんたん・ふつう」の35人は廃止。旧「つよい」25人=かんたん、
  //   旧「げきつよ」20人=ふつう、その上に新「つよい」12人を追加し、
  //   鬼13人・不可能7人はそのまま最高帯として残す）
  var CPU_NAMES = [
    // かんたん（旧・つよい）
    'ブロック騎士','ライン消しの達人','コンボマスター','全消し職人','盤面の魔術師',
    'スピードスター','冷静な戦略家','読みの天才','ブロック剣士','パズル王子の弟',
    '全国大会出場者','ランキング常連','プロゲーマー見習い','eスポーツ選手','ブロック博士',
    '数学の天才','チェスマスター','プロ棋士','AI研究者','天才プログラマー',
    'ブロック忍者','影の実力者','無敗の挑戦者','鉄壁の守護者','攻撃の鬼才',
    // ふつう（旧・げきつよ）
    'ほのおザウルス','こおりザウルス','いかずちザウルス','どくザウルス','いわザウルス',
    'うみザウルス','そらザウルス','もりザウルス','すなザウルス','ゆきザウルス',
    'やみザウルス','ひかりザウルス','ほしザウルス','つきザウルス','たいようザウルス',
    'あらしザウルス','じしんザウルス','かざんザウルス','こんとんザウルス','かみなりザウルス',
    // つよい（新規）
    'ブロック狂戦士','盤面の支配者','連鎖の求道者','消去の申し子','コンボの鬼才',
    '読み切りの達人','ブロック武将','終わらぬ連鎖','スコアハンター','百万コンボ',
    'ブロック皇帝','盤上の王',
    // 鬼
    'ピヨゴッド','もちゴッド','ぷにゴッド','ころゴッド','ふわゴッド',
    'まるゴッド','ねむゴッド','ちびゴッド','ほのゴッド','ゆきゴッド',
    'ほのおゴッド','こおりゴッド','やみゴッド',
    // 不可能
    '絶対神ピヨ','絶対神もち','絶対神ぷに','絶対神ころ','絶対神ふわ','絶対神まる','絶対神ブラスト∞'
  ];
  var CPU_ICON_CYCLE = ['cube_classic','brick','gamepad','puzzle','chart','star','flame','sword','shield','puzzle','trophy','target'];
  var CPU_QUOTES = {
    'かんたん': ['ブロックはこう置くんだよ。','ラインを消すコツ、教えてあげる。','まだまだ伸びしろだらけだね。','いい調子、その調子。','基本が大事だよ。'],
    'ふつう': ['いい勝負にしよう！','盤面をよく見てね','コンボが決まると気持ちいい！','油断すると負けるよ','ここからが本番だ！'],
    'つよい': ['読みは完璧だ。','コンボの流れは止められない。','盤面はもう支配した。','一手のミスが命取りだよ。','本気で来い！'],
    '鬼': ['一瞬の隙が命取りだ。','容赦はしない。','HPが溶ける音が聞こえるか？','絶望を味わえ。','鬼の本気を見せてやる。'],
    '不可能': ['勝つ未来は存在しない。','運命はもう決まっている。','不可能を前にひざまずけ。','全ては計算済みだ。','絶対の前では無力だ。']
  };
  /* 帯ごとの人数と強さの範囲（speed=1手あたり秒 / skill=最善手を選ぶ確率） */
  var CPU_BANDS = [
    { tier: 'かんたん', count: 25, speed: [2.55, 1.60], skill: [0.36, 0.58] },
    { tier: 'ふつう',   count: 20, speed: [1.58, 1.10], skill: [0.59, 0.70] },
    { tier: 'つよい',   count: 12, speed: [1.08, 0.92], skill: [0.71, 0.79] },
    { tier: '鬼',       count: 13, speed: [0.90, 0.55], skill: [0.80, 0.92] },
    { tier: '不可能',   count: 7,  speed: [0.50, 0.32], skill: [0.93, 1.00] }
  ];
  var CPU_TIERS = CPU_BANDS.map(function (b) { return b.tier; });
  /* CPUごとの「個性」（速さ以外の特徴）。対戦相手ごとに戦い方がはっきり変わる。 */
  var CPU_PERSONAS = {
    standard: { name: 'バランス型', short: 'バランス', icon: 'sword', desc: 'オールラウンダー。すきを突いてラインを消してくる。' },
    combo:    { name: 'コンボ特化', short: 'コンボ', icon: 'flame', desc: 'コンボをつなぐのが得意。コンボが続くと攻めがどんどん強くなる。' },
    junk:     { name: 'おじゃま猛攻', short: 'おじゃま', icon: 'bomb', desc: 'ラインを消すたびに送るおじゃまが+1個多い。盤面をふさいでくる。' },
    heavy:    { name: '大物ブロック使い', short: '大物', icon: 'brick', desc: '4マス以上の大きなブロックを好んで置き、消すとおじゃまを+1個多く送る。' },
    rise:     { name: 'せり上がり使い', short: 'せり上がり', icon: 'swap', desc: '3手ごとに相手の盤面を1段せり上げる。じわじわ追い詰めてくる。' },
    sniper:   { name: '一発逆転型', short: '逆転', icon: 'target', desc: '2ライン以上まとめて消すと、おじゃまを+2個ドカンと送る。' },
    guard:    { name: '鉄壁型', short: '鉄壁', icon: 'shield', desc: '受けるおじゃまを1個へらす。粘り強く長く生き残る。' }
  };
  var CPU_PERSONA_KEYS = ['standard', 'combo', 'junk', 'heavy', 'rise', 'sniper', 'guard'];
  function cpuLerp(a, b, t) { return a + (b - a) * t; }
  var CPU_CHARS = (function () {
    var out = [];
    var idx = 0;
    CPU_BANDS.forEach(function (band) {
      for (var k = 0; k < band.count; k++) {
        var t = band.count > 1 ? k / (band.count - 1) : 0;
        var sec = cpuLerp(band.speed[0], band.speed[1], t);
        var skill = cpuLerp(band.skill[0], band.skill[1], t);
        var name = CPU_NAMES[idx] || ('CPU ' + (idx + 1));
        var quotes = CPU_QUOTES[band.tier];
        var coin = Math.round(110 + Math.pow(idx / Math.max(1, CPU_NAMES.length - 1), 1.5) * 1650);
        var gem = idx < 10 ? 0 : Math.min(9, Math.floor((idx - 6) / 9) + 1);
        out.push({
          id: 'cpu_' + (idx + 1),
          no: idx + 1,
          name: name,
          icon: (idx >= CPU_NAMES.length - 7) ? 'crown' : CPU_ICON_CYCLE[idx % CPU_ICON_CYCLE.length],
          tier: band.tier,
          level: idx + 1,
          strength: idx + 1,
          speed: Math.round(sec * 1000),
          speedSec: Math.round(sec * 100) / 100,
          skill: Math.round(skill * 1000) / 1000,
          quote: quotes[k % quotes.length],
          reward: { coin: coin, gem: gem },
          persona: CPU_PERSONA_KEYS[idx % CPU_PERSONA_KEYS.length],
          desc: band.tier + 'レベルのCPU（強さ' + (idx + 1) + '）'
        });
        idx++;
      }
    });
    return out;
  })();

  // ---------- ステージ 300（10ワールド×30） ----------
  var WORLD_NAMES = [
    'はじまりの草原', 'さくらの里', 'うみの底', 'さばくの遺跡', 'ゆきの山',
    'もりの奥地', 'かざん地帯', 'ネオンシティ', 'そらの城', 'うちゅうの果て'
  ];
  var WORLD_ICONS = ['leaf', 'flower', 'fish', 'beach', 'mountain', 'tree', 'volcano', 'city', 'castle', 'aurora'];
  var STAGES = [];
  for (var sn = 1; sn <= 300; sn++) {
    var world = Math.floor((sn - 1) / 30) + 1;
    var inWorld = ((sn - 1) % 30) + 1;
    var isBoss = inWorld === 30;
    var goalType = isBoss ? 'score' : (sn % 3 === 1 ? 'score' : (sn % 3 === 2 ? 'lines' : 'combo'));
    var moves, goalValue;
    if (goalType === 'score') {
      moves = Math.round(Math.min(64, 16 + sn * 0.16));
      /* スコア4倍ブーストに合わせてステージの目標スコアも4倍にする（難易度は同じ） */
      var perMove = (62 + sn * 0.28) * 2.4; /* v21のスコア調整に合わせて4倍→2.4倍 */
      goalValue = Math.round(moves * perMove * (isBoss ? 1.5 : 1) / 10) * 10;
    } else if (goalType === 'lines') {
      moves = Math.round(Math.min(56, 14 + sn * 0.14));
      goalValue = Math.max(3, Math.round(moves * 0.24));
    } else {
      moves = Math.round(Math.min(54, 18 + sn * 0.12));
      goalValue = 3 + Math.floor(sn / 22);
    }
    STAGES.push({
      id: 'stage_' + sn,
      number: sn,
      world: world,
      worldName: WORLD_NAMES[world - 1],
      worldIcon: WORLD_ICONS[world - 1],
      indexInWorld: inWorld,
      isBoss: isBoss,
      name: WORLD_NAMES[world - 1] + ' ' + inWorld + (isBoss ? '（ボス）' : ''),
      goal: { type: goalType, value: goalValue },
      moves: moves,
      /* 初期盤面: 色ブロックとおじゃまブロック（ステージが進むほど多くなる） */
      prefill: Math.min(20, Math.floor(sn / 8)),
      junk: sn >= 24 ? Math.min(8, 1 + Math.floor((sn - 24) / 30)) : 0,
      reward: {
        coin: 90 + sn * 7 + (isBoss ? 1200 : 0),
        gem: isBoss ? 10 + world : (sn % 5 === 0 ? 3 : 1)
      }
    });
  }
  var WORLDS = WORLD_NAMES.map(function (name, i) {
    return { world: i + 1, name: name, icon: WORLD_ICONS[i], stageFrom: i * 30 + 1, stageTo: i * 30 + 30 };
  });

  // ---------- ミッション＆実績 ----------
  // metric は固定セット。daily=毎日7個抽選する候補プール、weekly=毎週15個（月曜リセット）。
  var METRICS = {
    placements:      { label: 'ブロック配置', unit: '個', daily: [30, 80], weekly: [300, 800], ach: [10, 50, 100, 300, 500, 1000, 2000, 3500, 5000, 8000, 12000, 20000, 30000] },
    lines:           { label: 'ライン消去', unit: 'ライン', daily: [5, 12], weekly: [50, 120], ach: [5, 20, 50, 100, 200, 400, 700, 1000, 1500, 2500, 4000, 7000, 10000] },
    combo_max:       { label: '最大コンボ', unit: 'コンボ', daily: [3, 5], weekly: [6, 8], ach: [2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 18, 22, 30] },
    allclear:        { label: '全消し', unit: '回', daily: [1, 2], weekly: [5, 10], ach: [1, 3, 5, 10, 20, 35, 50, 80, 120, 200, 300, 500, 800] },
    score_total:     { label: '累計スコア', unit: '点', daily: [9000, 24000], weekly: [90000, 240000], ach: [3000, 15000, 30000, 90000, 180000, 300000, 600000, 1200000, 2100000, 3000000, 6000000, 15000000, 30000000] },
    solo_games:      { label: 'ソロプレイ', unit: '回', daily: [1, 3], weekly: [10, 20], ach: [1, 5, 10, 25, 50, 100, 150, 250, 400, 600, 900, 1400, 2000] },
    cpu_wins:        { label: 'CPU対戦勝利', unit: '勝', daily: [1, 3], weekly: [8, 15], ach: [1, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800, 1200] },
    online_wins:     { label: 'オンライン勝利', unit: '勝', daily: [1, 2], weekly: [5, 10], ach: [1, 3, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800] },
    stage_clears:    { label: 'ステージクリア', unit: 'ステージ', daily: [2, 5], weekly: [15, 30], ach: [1, 5, 10, 30, 60, 100, 150, 200, 250, 300, 350, 400, 450] },
    gacha_pulls:     { label: 'ガチャ', unit: '連', daily: [1, 10], weekly: [10, 30], ach: [1, 10, 30, 50, 100, 200, 350, 500, 800, 1200, 1800, 2600, 4000] },
    coins_earned:    { label: 'コイン獲得', unit: 'コイン', daily: [500, 1500], weekly: [5000, 12000], ach: [500, 2000, 5000, 15000, 30000, 60000, 100000, 180000, 300000, 500000, 800000, 1500000, 3000000] },
    items_used:      { label: 'アイテム使用', unit: '個', daily: [1, 3], weekly: [8, 15], ach: [1, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800, 1200] },
    login_days:      { label: 'ログイン', unit: '日', daily: [1, 1], weekly: [3, 5], ach: [1, 3, 7, 14, 30, 50, 80, 120, 180, 250, 365, 500, 730] },
    level:           { label: 'プレイヤーレベル', unit: 'レベル', daily: [5, 10], weekly: [10, 20], ach: [2, 5, 10, 15, 20, 30, 40, 50, 65, 80, 100, 130, 200] },
    best_score:      { label: 'ベストスコア', unit: '点', daily: [6000, 15000], weekly: [24000, 45000], ach: [3000, 9000, 15000, 24000, 36000, 54000, 75000, 105000, 150000, 225000, 300000, 450000, 750000] },
    timeattack_games:{ label: 'タイムアタック', unit: '回', daily: [1, 3], weekly: [8, 15], ach: [1, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800, 1200] },
    junk_sent:       { label: 'おじゃま送信', unit: '個', daily: [5, 15], weekly: [50, 120], ach: [10, 50, 100, 250, 500, 900, 1500, 2400, 3600, 5500, 8000, 12000, 20000] },
    damage_dealt:    { label: '対戦ダメージ', unit: 'ダメージ', daily: [50, 150], weekly: [500, 1200], ach: [100, 500, 1000, 2500, 5000, 9000, 15000, 24000, 36000, 55000, 80000, 120000, 200000] },
    chaos_games:     { label: 'カオスプレイ', unit: '回', daily: [2, 5], weekly: [8, 18], ach: [1, 5, 15, 40, 80, 150, 250, 400, 600, 900, 1300, 1800, 2500] },
    oneblock_games:  { label: 'ワンブロックプレイ', unit: '回', daily: [1, 3], weekly: [6, 14], ach: [1, 5, 15, 40, 80, 150, 250, 400, 600, 900, 1300, 1800, 2500] },
    reversal_games:  { label: '逆転モードプレイ', unit: '回', daily: [1, 3], weekly: [6, 12], ach: [1, 5, 15, 40, 80, 150, 250, 400, 600, 900, 1300, 1800, 2500] },
    reversal_allclear:{ label: '逆転モードで全消し', unit: '回', daily: [1, 1], weekly: [2, 4], ach: [1, 3, 8, 15, 30, 50, 80, 120, 180, 260, 380, 550, 800] },
    giant_games:     { label: '巨大盤面プレイ', unit: '回', daily: [1, 3], weekly: [6, 12], ach: [1, 5, 15, 40, 80, 150, 250, 400, 600, 900, 1300, 1800, 2500] },
    dungeon_games:   { label: 'ダンジョン挑戦', unit: '回', daily: [1, 2], weekly: [4, 10], ach: [1, 5, 15, 40, 80, 150, 250, 400, 600, 900, 1300, 1800, 2500] },
    ghost_wins:      { label: 'ゴースト対戦勝利', unit: '勝', daily: [1, 2], weekly: [4, 8], ach: [1, 3, 8, 15, 30, 50, 80, 120, 180, 260, 380, 550, 800] },
    ghost_games:     { label: 'ゴースト対戦', unit: '回', daily: [1, 3], weekly: [6, 12], ach: [1, 5, 15, 40, 80, 150, 250, 400, 600, 900, 1300, 1800, 2500] },
    cup_games:       { label: '日替わりカップ', unit: '回', daily: [1, 2], weekly: [4, 8], ach: [1, 3, 8, 15, 30, 50, 80, 120, 180, 260, 380, 550, 800] }
  };
  var METRIC_KEYS = Object.keys(METRICS);
  function missionDesc(metric, target) {
    var m = METRICS[metric];
    return m.label + 'を' + target + m.unit + '達成しよう';
  }
  function buildMissionPool(kind) { // kind: 'daily' | 'weekly'
    var pool = [];
    METRIC_KEYS.forEach(function (metric) {
      var m = METRICS[metric];
      m[kind].forEach(function (target, vi) {
        if (kind === 'daily' && metric === 'login_days' && vi === 1) return; // ログインは1日1回だけ
        var big = vi === 1;
        var nameVariants = big
          ? [m.label + 'をたくさん達成！', 'ぐんぐん' + m.label + '！', m.label + 'マラソン（' + target + m.unit + '）', 'まとめて' + m.label + '！']
          : [m.label + 'に挑戦！', m.label + 'を' + target + m.unit, 'まずは' + m.label + '！', m.label + 'チャレンジ'];
        var nameIdx = (function (str) { var h = 2166136261; for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0); })(kind + metric + target) % nameVariants.length;
        pool.push({
          id: kind + '_' + metric + '_' + target,
          name: nameVariants[nameIdx],
          desc: missionDesc(metric, target),
          target: target,
          metric: metric,
          reward: kind === 'daily'
            ? { coin: big ? 260 : 120, gem: big ? 3 : 1 }
            : { coin: big ? 1100 : 550, gem: big ? 8 : 4 }
        });
      });
    });
    // 追加の特別ミッションで候補を増やす
    var extra = kind === 'daily' ? [
      ['placements', 120], ['lines', 20], ['allclear', 3], ['score_total', 45000],
      ['cpu_wins', 5], ['stage_clears', 8], ['coins_earned', 3000], ['damage_dealt', 300]
    ] : [
      ['placements', 1500], ['lines', 200], ['allclear', 20], ['score_total', 450000],
      ['cpu_wins', 30], ['online_wins', 20], ['stage_clears', 60], ['gacha_pulls', 50]
    ];
    extra.forEach(function (e) {
      var metric = e[0], target = e[1], m = METRICS[metric];
      pool.push({
        id: kind + '_' + metric + '_' + target,
        name: m.label + 'の大挑戦！',
        desc: missionDesc(metric, target),
        target: target,
        metric: metric,
        reward: kind === 'daily' ? { coin: 420, gem: 2 } : { coin: 2200, gem: 10 }
      });
    });
    return pool;
  }
  /* v45: モード指定クエスト（「今日はカオスを5回遊ぶ」など）。日替わり・週替わりで
     必ず数件混ざるように daily 7件中2件、weekly 15件中3件をここから抽選する。 */
  function modeMission(kind, id, name, desc, metric, target, reward, modeKey) {
    return { id: kind + '_m_' + id, name: name, desc: desc, target: target, metric: metric,
      counterKey: metric, modeKey: modeKey || '', reward: reward };
  }
  var MODE_MISSIONS_DAILY = [
    modeMission('daily', 'chaos5', '今日はカオスを5回遊ぶ', '今日はカオスを5回遊ぼう', 'chaosGames', 5, { coin: 360, gem: 3 }, 'chaos'),
    modeMission('daily', 'chaos3', 'カオスに3回挑戦', 'カオスモードを3回遊ぼう', 'chaosGames', 3, { coin: 260, gem: 2 }, 'chaos'),
    modeMission('daily', 'rev_allclear', '逆転モードで全消し', '逆転モードで全消しを1回達成しよう', 'reversalAllClears', 1, { coin: 420, gem: 4 }, 'reversal'),
    modeMission('daily', 'rev3', '逆転モードを3回', '逆転モードを3回遊ぼう', 'reversalGames', 3, { coin: 280, gem: 2 }, 'reversal'),
    modeMission('daily', 'time_score', 'タイムアタックで高得点', 'タイムアタックのベストスコアを更新しよう', 'timeBest', 5000, { coin: 380, gem: 3 }, 'time'),
    modeMission('daily', 'time3', 'タイムアタック3回', 'タイムアタックを3回遊ぼう', 'timeGames', 3, { coin: 240, gem: 2 }, 'time'),
    modeMission('daily', 'oneblock3', 'ワンブロックに3回挑戦', 'ワンブロックモードを3回遊ぼう', 'oneBlockGames', 3, { coin: 280, gem: 2 }, 'oneblock'),
    modeMission('daily', 'giant2', '巨大盤面を2回遊ぶ', '16×16の巨大盤面を2回遊ぼう', 'giantGames', 2, { coin: 300, gem: 2 }, 'giant'),
    modeMission('daily', 'dungeon2', 'ダンジョンに2回挑戦', 'ダンジョンを2回遊ぼう', 'dungeonGames', 2, { coin: 300, gem: 2 }, 'dungeon'),
    modeMission('daily', 'ghost2', 'ゴースト対戦を2回', 'ゴースト対戦に2回挑戦しよう', 'ghostGames', 2, { coin: 280, gem: 2 }, 'ghost'),
    modeMission('daily', 'ghost_win1', 'ゴーストに1勝', 'ゴースト対戦で1回勝とう', 'ghostWins', 1, { coin: 360, gem: 3 }, 'ghost'),
    modeMission('daily', 'cup1', '日替わりカップに挑戦', '今日のカップに挑戦しよう', 'cupGames', 1, { coin: 340, gem: 3 }, 'cup'),
    modeMission('daily', 'cpu3', 'CPU対戦を3回', 'CPU対戦を3回遊ぼう', 'cpuWins', 1, { coin: 280, gem: 2 }, 'cpu'),
    modeMission('daily', 'stage4', 'ステージを4回クリア', 'ステージを4回クリアしよう', 'stageClears', 4, { coin: 320, gem: 2 }, 'stage')
  ];
  var MODE_MISSIONS_WEEKLY = [
    modeMission('weekly', 'chaos20', 'カオスを20回遊ぶ', '今週はカオスモードを20回遊ぼう', 'chaosGames', 20, { coin: 1400, gem: 10 }, 'chaos'),
    modeMission('weekly', 'rev_allclear5', '逆転で全消し5回', '逆転モードで全消しを5回達成しよう', 'reversalAllClears', 5, { coin: 1600, gem: 12 }, 'reversal'),
    modeMission('weekly', 'rev15', '逆転モードを15回', '逆転モードを15回遊ぼう', 'reversalGames', 15, { coin: 1200, gem: 8 }, 'reversal'),
    modeMission('weekly', 'time12', 'タイムアタックを12回', 'タイムアタックを12回遊ぼう', 'timeGames', 12, { coin: 1100, gem: 8 }, 'time'),
    modeMission('weekly', 'time_best', 'タイムアタックで高得点', 'タイムアタックのベストスコアを12000点以上にしよう', 'timeBest', 12000, { coin: 1500, gem: 10 }, 'time'),
    modeMission('weekly', 'oneblock12', 'ワンブロックを12回', 'ワンブロックモードを12回遊ぼう', 'oneBlockGames', 12, { coin: 1200, gem: 8 }, 'oneblock'),
    modeMission('weekly', 'giant10', '巨大盤面を10回', '巨大盤面を10回遊ぼう', 'giantGames', 10, { coin: 1300, gem: 9 }, 'giant'),
    modeMission('weekly', 'dungeon10', 'ダンジョンに10回挑戦', 'ダンジョンを10回遊ぼう', 'dungeonGames', 10, { coin: 1200, gem: 8 }, 'dungeon'),
    modeMission('weekly', 'ghost8', 'ゴースト対戦を8回', 'ゴースト対戦を8回遊ぼう', 'ghostGames', 8, { coin: 1200, gem: 8 }, 'ghost'),
    modeMission('weekly', 'ghost_win5', 'ゴーストに5勝', 'ゴースト対戦で5回勝とう', 'ghostWins', 5, { coin: 1500, gem: 10 }, 'ghost'),
    modeMission('weekly', 'cup5', '日替わりカップを5回', '日替わりカップに5回挑戦しよう', 'cupGames', 5, { coin: 1300, gem: 9 }, 'cup'),
    modeMission('weekly', 'stage25', 'ステージを25回クリア', 'ステージを25回クリアしよう', 'stageClears', 25, { coin: 1400, gem: 9 }, 'stage')
  ];
  var DAILY_MISSIONS = buildMissionPool('daily');   // 候補（毎日7個抽選）
  var WEEKLY_MISSIONS = buildMissionPool('weekly'); // 候補（毎週15個、月曜リセット）
  var MISSIONS = {
    daily: DAILY_MISSIONS,
    weekly: WEEKLY_MISSIONS,
    modeDaily: MODE_MISSIONS_DAILY,
    modeWeekly: MODE_MISSIONS_WEEKLY,
    dailyCount: 7,
    weeklyCount: 15,
    weeklyResetWeekday: 1 // 月曜
  };

  var ACH_TIER_NAMES = ['入門', '初級', '中級', '上級', '熟練', '達人', '名人', '王者', '覇者', '伝説', '神話', '宇宙級', '神'];
  var ACHIEVEMENTS = [];
  METRIC_KEYS.forEach(function (metric) {
    var m = METRICS[metric];
    m.ach.forEach(function (target, ti) {
      ACHIEVEMENTS.push({
        id: 'ach_' + metric + '_' + (ti + 1),
        name: m.label + '・' + ACH_TIER_NAMES[ti],
        desc: missionDesc(metric, target),
        target: target,
        metric: metric,
        tier: ti + 1,
        reward: {
          coin: 60 * (ti + 1) * (ti + 1),
          gem: ti < 2 ? 0 : 1 + (ti - 2) * 2
        }
      });
    });
  }); // 19指標 × 13段階 = 247個

  // ---------- ガチャ 11種 ----------
  // rates は合計100（%）。全体にUR/SR抑えめ。デイリーはUR0。
  // 10連のSR以上確定枠: SR90/SSR9/UR1（デイリーだけUR0なので SR91/SSR9/UR0）。
  // 天井50連。cost は原則1回分（costType:'single'）。10連のみのバナーと無料系は束価格。
  /* 10連の確定枠は「R以上1個確定」。SR以上はここでも出にくくしてある */
  var GUARANTEED_SLOT = { N: 0, R: 84, SR: 13.2, SSR: 2.4, UR: 0.4 };
  function pickup(list) { return list.map(function (p) { return { kind: p[0], id: p[1] }; }); }
  function banner(o) {
    o.pity = 50;
    o.guaranteedSlotRates = o.guaranteedSlotRates || GUARANTEED_SLOT;
    o.pickupIds = o.pickup.map(function (p) { return p.id; });
    if (o.costType === 'single') {
      o.cost10 = { coin: (o.cost.coin || 0) * 10, gem: (o.cost.gem || 0) * 10 };
    } else {
      o.cost10 = o.cost;
    }
    return o;
  }
  // レベルガチャ: レベルが上がるほどSSR/UR率が上がる（合計100を維持）
  function gachaRatesForLevel(level) {
    var lv = Math.max(1, Math.min(100, level || 1));
    var t = Math.min(1, (lv - 1) / 49); // Lv50で最大
    var ur = Math.round((0.2 + t * 1.3) * 10) / 10;
    var ssr = Math.round((2.4 + t * 4.0) * 10) / 10;
    var sr = Math.round((10 + t * 9) * 10) / 10;
    var r = Math.round((38 - t * 2) * 10) / 10;
    var n = Math.round((100 - ur - ssr - sr - r) * 10) / 10;
    return { N: n, R: r, SR: sr, SSR: ssr, UR: ur };
  }
  var GACHA_BANNERS = [
    banner({
      id: 'gacha_daily', name: 'デイリーガチャ', icon: 'sun',
      desc: '毎日1回だけ引けるお得な10連！R以上1個確定、URは出ないけどSSRがごくたまに出るよ。',
      availability: { type: 'always' }, costType: 'ten', pulls: 10, cost: { coin: 1500, gem: 0 },
      rates: { N: 55, R: 37, SR: 7, SSR: 1, UR: 0 },
      guaranteedSlotRates: { N: 0, R: 88, SR: 10.5, SSR: 1.5, UR: 0 },
      pickup: pickup([['skin', 'skin_candy'], ['skin', 'skin_soda'], ['skin', 'skin_sunset']])
    }),
    banner({
      id: 'gacha_weekly', name: 'ウィークリーガチャ', icon: 'calendar',
      desc: '週に1回だけ引ける特別な10連！コインで引けて、R以上1個確定でデイリーより豪華だよ。',
      availability: { type: 'always' }, costType: 'ten', pulls: 10, cost: { coin: 2000, gem: 0 },
      rates: { N: 50, R: 38, SR: 10, SSR: 1.7, UR: 0.3 },
      pickup: pickup([['skin', 'skin_sakura'], ['skin', 'skin_cat'], ['skin', 'skin_panda']])
    }),
    banner({
      id: 'gacha_weekend', name: '土日限定ガチャ', icon: 'gift',
      desc: '土日だけ開催！週末はガチャ日和。10連でR以上1個確定だよ。',
      availability: { type: 'weekend', weekdays: [0, 6] }, costType: 'ten', pulls: 10, cost: { coin: 3000, gem: 0 },
      rates: { N: 45, R: 40, SR: 12, SSR: 2.7, UR: 0.3 },
      pickup: pickup([['skin', 'skin_rainbow'], ['skin', 'skin_sunset'], ['skin', 'skin_ocean']])
    }),
    banner({
      id: 'gacha_holiday', name: '祝日限定ガチャ', icon: 'flag',
      desc: '祝日だけの特別ガチャ。URも出る！10連でR以上1個確定だよ。',
      availability: { type: 'holiday' }, costType: 'ten', pulls: 10, cost: { coin: 0, gem: 200 },
      rates: { N: 40, R: 40, SR: 15, SSR: 4, UR: 1 },
      pickup: pickup([['skin', 'skin_gold'], ['skin', 'skin_angel'], ['skin', 'skin_pirate']])
    }),
    banner({
      id: 'gacha_seasonal', name: '冬の雪ガチャ', icon: 'snow',
      desc: '季節だけのピックアップ！コインで引けて、UR1.5%、10連でR以上1個確定だよ。',
      availability: { type: 'season', seasons: ['spring', 'summer', 'autumn', 'winter'] },
      costType: 'ten', pulls: 10, cost: { coin: 3500, gem: 0 },
      rates: { N: 50, R: 38, SR: 9.5, SSR: 2, UR: 0.5 },
      pickup: pickup([['skin', 'skin_gacha_aurora'], ['skin', 'skin_crystal'], ['skin', 'skin_phoenix']])
    }),
    banner({
      id: 'gacha_standard', name: '通常ガチャ', icon: 'dice',
      desc: 'いつでも引ける基本のガチャ。10連はR以上1個確定だよ！',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 600, gem: 0 },
      rates: { N: 62, R: 30, SR: 6.5, SSR: 1.4, UR: 0.1 },
      pickup: pickup([['skin', 'skin_dragon'], ['skin', 'skin_wizard'], ['skin', 'skin_ninja']])
    }),
    banner({
      id: 'gacha_high_rarity', name: '高レアガチャ', icon: 'gem',
      desc: 'SR以上が出やすい高レア特化ガチャ。UR2%！10連はR以上1個確定だよ。',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 0, gem: 25 },
      rates: { N: 25, R: 45, SR: 22, SSR: 6, UR: 2 },
      pickup: pickup([['skin', 'skin_crystal'], ['skin', 'skin_gacha_god'], ['skin', 'skin_rainbow']])
    }),
    banner({
      id: 'gacha_daily_mission', name: 'デイリーミッション全クリアガチャ', icon: 'check',
      desc: 'デイリーミッションを全部クリアすると、無料で10連が引けるごほうびガチャ！',
      availability: { type: 'mission', condition: 'daily_missions_cleared' },
      costType: 'free', pulls: 10, cost: { coin: 0, gem: 0 }, free: true,
      rates: { N: 48, R: 40, SR: 10, SSR: 2, UR: 0 },
      pickup: pickup([['skin', 'skin_cat'], ['skin', 'skin_panda'], ['skin', 'skin_robot']])
    }),
    banner({
      id: 'gacha_weekly_mission', name: 'ウィークリーミッション全クリアガチャ', icon: 'medal',
      desc: 'ウィークリーミッションを全部クリアすると、無料で10連が引けるごほうびガチャ！',
      availability: { type: 'mission', condition: 'weekly_missions_cleared' },
      costType: 'free', pulls: 10, cost: { coin: 0, gem: 0 }, free: true,
      rates: { N: 40, R: 40, SR: 16, SSR: 4, UR: 0 },
      pickup: pickup([['skin', 'skin_galaxy'], ['skin', 'skin_demon'], ['skin', 'skin_phoenix']])
    }),
    banner({
      id: 'gacha_level', name: 'レベルガチャ', icon: 'chart',
      desc: 'キミのレベルに合わせてレア率が上がるガチャ！レベルが上がるほど豪華になるよ。',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 800, gem: 0 },
      rates: gachaRatesForLevel(1),
      ratesForLevel: gachaRatesForLevel,
      pickup: pickup([['skin', 'skin_phoenix'], ['skin', 'skin_galaxy'], ['skin', 'skin_gacha_god']])
    }),
    banner({
      id: 'gacha_ur_kakutei', name: 'UR確定ガチャ', icon: 'crown_royal',
      desc: '超・高額！コインとエメラルドの両方を使う特別ガチャ。10連でURが3つ確定するよ！（1回はUR1つ確定）',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 1500, gem: 15 }, guaranteedUR: 3,
      rates: { N: 30, R: 40, SR: 20, SSR: 8, UR: 2 },
      pickup: pickup([['skin', 'skin_gacha_god'], ['skin', 'skin_cosmos'], ['skin', 'skin_crystal']])
    })
  ];

  // 季節ガチャは季節で名前・ピックアップが変わる。
  // プレビュー確認用に、あとから任意の季節へ切り替えられるよう外に出している。
  var SEASONAL_PRESET = {
    spring: {
      name: '春の桜ガチャ', icon: 'flower', label: '春', kicker: '春の桜ピックアップ開催中',
      desc: '春だけの桜ピックアップ！UR1.5%、10連でR以上1個確定だよ。',
      pickup: [['skin', 'skin_sakura'], ['skin', 'skin_candy'], ['skin', 'skin_angel']]
    },
    summer: {
      name: '夏の海ガチャ', icon: 'beach', label: '夏', kicker: '夏の海ピックアップ開催中',
      desc: '夏だけの海ピックアップ！UR1.5%、10連でR以上1個確定だよ。',
      pickup: [['skin', 'skin_ocean'], ['skin', 'skin_rainbow'], ['skin', 'skin_soda']]
    },
    autumn: {
      name: '秋の森ガチャ', icon: 'leaf', label: '秋', kicker: '秋の森ピックアップ開催中',
      desc: '秋だけの森ピックアップ！UR1.5%、10連でR以上1個確定だよ。',
      pickup: [['skin', 'skin_forest'], ['skin', 'skin_sunset'], ['skin', 'skin_dragon']]
    },
    winter: {
      name: '冬の雪ガチャ', icon: 'snow', label: '冬', kicker: '冬の雪景色ピックアップ開催中',
      desc: '冬だけの雪景色ピックアップ！UR1.5%、10連でR以上1個確定だよ。',
      pickup: [['skin', 'skin_gacha_aurora'], ['skin', 'skin_crystal'], ['skin', 'skin_phoenix']]
    }
  };
  var SEASONAL_ORDER = ['spring', 'summer', 'autumn', 'winter'];
  function applySeasonalSeason(season) {
    var key = SEASONAL_PRESET[season] ? season : 'winter';
    var p = SEASONAL_PRESET[key];
    GACHA_BANNERS.forEach(function (b) {
      if (b.id !== 'gacha_seasonal') return;
      b.season = key;
      b.name = p.name; b.icon = p.icon; b.desc = p.desc; b.kicker = p.kicker;
      b.pickup = pickup(p.pickup);
      b.pickupIds = b.pickup.map(function (x) { return x.id; });
    });
    return key;
  }
  applySeasonalSeason(seasonForDate(new Date()));

  // ---------- 日本の祝日 ----------
  // fixed: 固定日 / happyMonday: 第week月曜 / approx: 春分・秋分など年で前後する日（近似）
  var HOLIDAYS_JP = [
    { month: 1, day: 1, name: '元日', type: 'fixed' },
    { month: 1, week: 2, weekday: 1, name: '成人の日', type: 'happyMonday' },
    { month: 2, day: 11, name: '建国記念の日', type: 'fixed' },
    { month: 2, day: 23, name: '天皇誕生日', type: 'fixed' },
    { month: 3, day: 20, name: '春分の日', type: 'approx' },
    { month: 4, day: 29, name: '昭和の日', type: 'fixed' },
    { month: 5, day: 3, name: '憲法記念日', type: 'fixed' },
    { month: 5, day: 4, name: 'みどりの日', type: 'fixed' },
    { month: 5, day: 5, name: 'こどもの日', type: 'fixed' },
    { month: 7, week: 3, weekday: 1, name: '海の日', type: 'happyMonday' },
    { month: 8, day: 11, name: '山の日', type: 'fixed' },
    { month: 9, week: 3, weekday: 1, name: '敬老の日', type: 'happyMonday' },
    { month: 9, day: 23, name: '秋分の日', type: 'approx' },
    { month: 10, week: 2, weekday: 1, name: 'スポーツの日', type: 'happyMonday' },
    { month: 11, day: 3, name: '文化の日', type: 'fixed' },
    { month: 11, day: 23, name: '勤労感謝の日', type: 'fixed' }
  ];
  function holidayForDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    var month = d.getMonth() + 1, day = d.getDate(), weekday = d.getDay();
    var weekOfMonth = Math.floor((day - 1) / 7) + 1;
    for (var i = 0; i < HOLIDAYS_JP.length; i++) {
      var h = HOLIDAYS_JP[i];
      if (h.month !== month) continue;
      if (h.type === 'happyMonday') {
        if (weekday === h.weekday && weekOfMonth === h.week) return h;
      } else if (h.day === day) return h;
    }
    return null;
  }
  function isHoliday(date) { return holidayForDate(date) !== null; }
  function seasonForDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    var m = d.getMonth() + 1;
    if (m >= 3 && m <= 5) return 'spring';
    if (m >= 6 && m <= 8) return 'summer';
    if (m >= 9 && m <= 11) return 'autumn';
    return 'winter';
  }
  var SEASON_NAMES = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };

  // ---------- イベント ----------
  // 曜日ごとのイベント（月〜日）＋祝日・季節・期間イベント。
  // effects: scoreMultiplier / coinMultiplier / gemGift（v46: 価格を下げるガチャ割引は廃止）
  // イベントでスキンはもらえない（スキン報酬なし）。
  var EVENTS = [
    { id: 'event_monday_coin', name: '月曜コインデー', icon: 'coin', type: 'weekday', weekday: 1,
      desc: '月曜日はコイン獲得2倍で週の始まりを元気に！',
      effects: { scoreMultiplier: 1, coinMultiplier: 2, gemGift: 0 } },
    { id: 'event_tuesday_gem', name: '火曜エメラルドデー', icon: 'gem', type: 'weekday', weekday: 2,
      desc: '火曜日はエメラルド1個プレゼント＆スコア1.2倍！',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.1, gemGift: 1 } },
    { id: 'event_wednesday_bonus', name: '水曜ボーナスデー', icon: 'gem', type: 'weekday', weekday: 3,
      desc: '水曜日はエメラルド1個プレゼント＆コイン1.1倍！',
      effects: { scoreMultiplier: 1, coinMultiplier: 1.1, gemGift: 1 } },
    { id: 'event_thursday_item', name: '木曜アイテムデー', icon: 'sparkle', type: 'weekday', weekday: 4,
      desc: '木曜日はエメラルド1個プレゼント＆コイン1.3倍！',
      effects: { scoreMultiplier: 1.1, coinMultiplier: 1.3, gemGift: 1 } },
    { id: 'event_friday_score', name: '金曜スコアデー', icon: 'flame', type: 'weekday', weekday: 5,
      desc: '金曜日はスコア1.5倍！',
      effects: { scoreMultiplier: 1.5, coinMultiplier: 1, gemGift: 0 } },
    { id: 'event_saturday', name: '土曜コイン祭り', icon: 'gift', type: 'weekday', weekday: 6,
      desc: '土曜はコイン1.5倍！土日限定ガチャも開催中だよ。',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.5, gemGift: 0 } },
    { id: 'event_sunday_gem', name: '日曜エメラルド祭り', icon: 'gem', type: 'weekday', weekday: 0,
      desc: '日曜日はエメラルド5個プレゼント＆スコア1.2倍・コイン1.2倍！',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.2, gemGift: 5 } },
    { id: 'event_holiday', name: '祝日イベント', icon: 'flag', type: 'holiday',
      desc: '祝日はスコア1.5倍＆コイン1.2倍＆エメラルド1個プレゼント！',
      effects: { scoreMultiplier: 1.5, coinMultiplier: 1.2, gemGift: 1 } },
    { id: 'event_spring', name: '春イベント', icon: 'flower', type: 'season', season: 'spring',
      desc: '春はスコア1.2倍＆コイン1.1倍！',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.1, gemGift: 0 } },
    { id: 'event_summer', name: '夏イベント', icon: 'flower', type: 'season', season: 'summer',
      desc: '夏はコイン1.3倍＆スコア1.2倍！',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.3, gemGift: 0 } },
    { id: 'event_autumn', name: '秋イベント', icon: 'leaf', type: 'season', season: 'autumn',
      desc: '秋はスコア1.2倍＆コイン1.1倍！',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.1, gemGift: 0 } },
    { id: 'event_winter', name: '冬イベント', icon: 'snow', type: 'season', season: 'winter',
      desc: '冬はコイン1.2倍＆エメラルド1個プレゼント！',
      effects: { scoreMultiplier: 1.2, coinMultiplier: 1.2, gemGift: 1 } },
    { id: 'event_new_year', name: 'お正月イベント', icon: 'tree', type: 'dateRange', from: [1, 1], to: [1, 3],
      desc: 'お正月はスコア2倍＆コイン1.5倍＆エメラルド3個プレゼント！',
      effects: { scoreMultiplier: 2, coinMultiplier: 1.5, gemGift: 3 } },
    { id: 'event_valentine', name: 'バレンタインイベント', icon: 'candy', type: 'dateRange', from: [2, 13], to: [2, 14],
      desc: 'バレンタインはコイン1.5倍＆エメラルド3個プレゼント！',
      effects: { scoreMultiplier: 1.3, coinMultiplier: 1.5, gemGift: 3 } },
    { id: 'event_golden_week', name: 'ゴールデンウィーク', icon: 'sparkle', type: 'dateRange', from: [4, 29], to: [5, 5],
      desc: 'GWはスコア1.5倍・コイン1.5倍・エメラルド2個プレゼント！',
      effects: { scoreMultiplier: 1.5, coinMultiplier: 1.5, gemGift: 2 } },
    { id: 'event_halloween', name: 'ハロウィンイベント', icon: 'ghost', type: 'dateRange', from: [10, 30], to: [10, 31],
      desc: 'ハロウィンはコイン1.5倍＆エメラルド3個プレゼント！',
      effects: { scoreMultiplier: 1.3, coinMultiplier: 1.5, gemGift: 3 } },
    { id: 'event_christmas', name: 'クリスマスイベント', icon: 'tree', type: 'dateRange', from: [12, 24], to: [12, 25],
      desc: 'クリスマスはスコア1.5倍＆コイン1.5倍＆エメラルド3個プレゼント！',
      effects: { scoreMultiplier: 1.5, coinMultiplier: 1.5, gemGift: 3 } },
    { id: 'event_new_years_eve', name: '大晦日イベント', icon: 'effect', type: 'dateRange', from: [12, 31], to: [12, 31],
      desc: '大晦日はスコア2倍＆コイン1.5倍で年越し！',
      effects: { scoreMultiplier: 2, coinMultiplier: 1.5, gemGift: 0 } }
  ];
  function inDateRange(d, from, to) {
    var v = (d.getMonth() + 1) * 100 + d.getDate();
    var a = from[0] * 100 + from[1], b = to[0] * 100 + to[1];
    return a <= b ? (v >= a && v <= b) : (v >= a || v <= b);
  }
  // その日に開催中のイベント一覧を返す（曜日イベント＋祝日・季節・期間イベント）
  function eventForDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) d = new Date();
    var weekday = d.getDay();
    var season = seasonForDate(d);
    var holiday = holidayForDate(d);
    return EVENTS.filter(function (ev) {
      switch (ev.type) {
        case 'holiday': return holiday !== null;
        case 'weekend': return weekday === 0 || weekday === 6;
        case 'weekday': return weekday === ev.weekday;
        case 'season': return season === ev.season;
        case 'dateRange': return inDateRange(d, ev.from, ev.to);
        default: return false;
      }
    }).map(function (ev) {
      var copy = {};
      for (var k in ev) copy[k] = ev[k];
      if (ev.type === 'holiday' && holiday) copy.holidayName = holiday.name;
      return copy;
    });
  }
  // 開催中イベントの効果を合算したサマリー（倍率は最大値、割引は最大値、エメラルドは最大値）
  function eventSummaryForDate(date) {
    var active = eventForDate(date);
    var summary = {
      events: active, scoreMultiplier: 1, coinMultiplier: 1,
      gachaDiscount: 0, gemGift: 0, freeSkinIds: [], isHoliday: isHoliday(date),
      holiday: holidayForDate(date), season: seasonForDate(date)
    };
    active.forEach(function (ev) {
      var e = ev.effects || {};
      if (e.scoreMultiplier > summary.scoreMultiplier) summary.scoreMultiplier = e.scoreMultiplier;
      if (e.coinMultiplier > summary.coinMultiplier) summary.coinMultiplier = e.coinMultiplier;
      if (e.gemGift > summary.gemGift) summary.gemGift = e.gemGift;
    });
    return summary;
  }
  // ガチャバナーの表示グループ判定: anytime / limited / waiting / finished
  // context: {dailyMissionsCleared, weeklyMissionsCleared, claimedBannerIds:[]}
  function bannerGroup(banner, date, context) {
    var d = date instanceof Date ? date : new Date(date || Date.now());
    var ctx = context || {};
    var a = banner.availability || { type: 'always' };
    if (ctx.claimedBannerIds && ctx.claimedBannerIds.indexOf(banner.id) >= 0) return 'finished';
    switch (a.type) {
      case 'always': return 'anytime';
      case 'season': return 'limited';
      case 'weekend': return (d.getDay() === 0 || d.getDay() === 6) ? 'limited' : 'waiting';
      case 'holiday': return isHoliday(d) ? 'limited' : 'waiting';
      case 'mission':
        if (a.condition === 'daily_missions_cleared') return ctx.dailyMissionsCleared ? 'limited' : 'waiting';
        if (a.condition === 'weekly_missions_cleared') return ctx.weeklyMissionsCleared ? 'limited' : 'waiting';
        return 'waiting';
      default: return 'anytime';
    }
  }
  function isBannerAvailable(banner, date, context) {
    var g = bannerGroup(banner, date, context);
    return g === 'anytime' || g === 'limited';
  }

  // ---------- 初期装備 ----------
  // ---------- カオスモード専用エフェクト 100種 ----------
  // kind: good=有利 / bad=不利 / chaos=カオス（良し悪しあり）
  // dur: 継続秒数（0は発動した瞬間だけの一発効果）
  // ops: エンジンが解釈する効果（scoreMul / placeMul / comboMul / dark / flipH ...）
  var CHAOS_EFFECTS = [
    { id: 'chaos_score_2', kind: 'good', name: 'スコア2倍ブースト', desc: 'スコアが2倍になる', dur: 20, ops: { scoreMul: 2 } },
    { id: 'chaos_score_3', kind: 'good', name: 'スコア3倍ブースト', desc: 'スコアが3倍になる', dur: 18, ops: { scoreMul: 3 } },
    { id: 'chaos_score_5', kind: 'good', name: '超スコア5倍ブースト', desc: 'スコアが5倍になる', dur: 12, ops: { scoreMul: 5 } },
    { id: 'chaos_score_15', kind: 'good', name: 'スコア1.5倍ブースト', desc: 'スコアが1.5倍になる', dur: 25, ops: { scoreMul: 1.5 } },
    { id: 'chaos_score_half', kind: 'bad', name: 'スコア半減', desc: 'スコアが半分になる', dur: 20, ops: { scoreMul: 0.5 } },
    { id: 'chaos_score_quarter', kind: 'bad', name: 'スコア大暴落', desc: 'スコアが4分の1になる', dur: 12, ops: { scoreMul: 0.25 } },
    { id: 'chaos_place_2', kind: 'good', name: '配置ボーナス2倍', desc: 'ブロックを置くだけで入る点が2倍', dur: 20, ops: { placeMul: 2 } },
    { id: 'chaos_place_3', kind: 'good', name: '配置ボーナス3倍', desc: 'ブロックを置くだけで入る点が3倍', dur: 16, ops: { placeMul: 3 } },
    { id: 'chaos_place_half', kind: 'bad', name: '配置点半減', desc: '置いたときの点が半分になる', dur: 18, ops: { placeMul: 0.5 } },
    { id: 'chaos_score_plus_place', kind: 'good', name: 'ダブルブースト', desc: 'スコア1.5倍＋配置点2倍', dur: 15, ops: { scoreMul: 1.5, placeMul: 2 } },
    { id: 'chaos_combo_boost', kind: 'good', name: 'コンボ倍々', desc: 'コンボの倍率がさらに2倍', dur: 20, ops: { comboMul: 2 } },
    { id: 'chaos_combo_grace', kind: 'good', name: 'コンボ無限', desc: 'コンボが切れなくなる', dur: 22, ops: { graceInf: true } },
    { id: 'chaos_combo_reset', kind: 'bad', name: 'コンボ崩壊', desc: 'コンボが0に戻る', dur: 0, ops: { comboReset: true } },
    { id: 'chaos_clear_row', kind: 'good', name: '一列消し', desc: 'ランダムなヨコ1列が消える', dur: 0, ops: { clearRows: 1 } },
    { id: 'chaos_clear_row3', kind: 'good', name: '三列消し', desc: 'ランダムなヨコ3列が消える', dur: 0, ops: { clearRows: 3 } },
    { id: 'chaos_clear_col', kind: 'good', name: 'たて一列消し', desc: 'ランダムなタテ1列が消える', dur: 0, ops: { clearCols: 1 } },
    { id: 'chaos_clear_col3', kind: 'good', name: 'たて三列消し', desc: 'ランダムなタテ3列が消える', dur: 0, ops: { clearCols: 3 } },
    { id: 'chaos_clear_cross', kind: 'good', name: '十字消し', desc: 'ランダムな十字が消える', dur: 0, ops: { clearRows: 1, clearCols: 1 } },
    { id: 'chaos_clear_half', kind: 'good', name: '盤面半分クリア', desc: '盤面のブロックが半分消える', dur: 0, ops: { clearHalf: true } },
    { id: 'chaos_clear_all', kind: 'good', name: '全消しの奇跡', desc: '盤面のブロックが全部消える', dur: 0, ops: { clearAll: true } },
    { id: 'chaos_clear_corners', kind: 'good', name: '四隅消し', desc: '盤面の四隅2x2が消える', dur: 0, ops: { clearCorners: true } },
    { id: 'chaos_clear_junk', kind: 'good', name: 'おじゃま全消去', desc: 'おじゃまブロックが全部消える', dur: 0, ops: { clearJunk: true } },
    { id: 'chaos_junk_to_color', kind: 'good', name: 'おじゃま錬成', desc: 'おじゃまブロックが色ブロックに変わる', dur: 0, ops: { junkToColor: true } },
    { id: 'chaos_junk_row', kind: 'bad', name: 'おじゃまの雨', desc: '最下段1行がおじゃまになる', dur: 0, ops: { junkRow: 1 } },
    { id: 'chaos_junk_row2', kind: 'bad', name: 'おじゃま豪雨', desc: '最下段2行がおじゃまになる', dur: 0, ops: { junkRow: 2 } },
    { id: 'chaos_junk_col', kind: 'bad', name: 'おじゃまの柱', desc: 'タテ1列がおじゃまになる', dur: 0, ops: { junkCol: 1 } },
    { id: 'chaos_junk_scatter', kind: 'bad', name: 'おじゃま散布', desc: 'おじゃまが8個ばらまかれる', dur: 0, ops: { junkScatter: 8 } },
    { id: 'chaos_junk_scatter16', kind: 'bad', name: 'おじゃま大散布', desc: 'おじゃまが16個ばらまかれる', dur: 0, ops: { junkScatter: 16 } },
    { id: 'chaos_fill8', kind: 'bad', name: 'ブロック増殖', desc: '空きマスに8個ブロックが増える', dur: 0, ops: { fillRandom: 8 } },
    { id: 'chaos_fill16', kind: 'bad', name: 'ブロック大増殖', desc: '空きマスに16個ブロックが増える', dur: 0, ops: { fillRandom: 16 } },
    { id: 'chaos_dark', kind: 'bad', name: '暗黒', desc: '盤面が真っ暗になって見えない', dur: 14, ops: { dark: true } },
    { id: 'chaos_dark_long', kind: 'bad', name: '深淵', desc: '盤面が長い間真っ暗になる', dur: 20, ops: { dark: true } },
    { id: 'chaos_spotlight', kind: 'chaos', name: 'スポットライト', desc: '一部のマスしか見えない', dur: 16, ops: { spotlight: true } },
    { id: 'chaos_fog', kind: 'bad', name: '濃霧', desc: '盤面がぼやけて見えにくい', dur: 18, ops: { fog: true } },
    { id: 'chaos_blink', kind: 'chaos', name: '点滅', desc: 'ブロックが点滅する', dur: 16, ops: { blink: true } },
    { id: 'chaos_flip_h', kind: 'chaos', name: '左右反転', desc: '盤面が左右反転して見える', dur: 18, ops: { flipH: true } },
    { id: 'chaos_flip_v', kind: 'chaos', name: '上下反転', desc: '盤面が上下反転して見える', dur: 18, ops: { flipV: true } },
    { id: 'chaos_rot90', kind: 'chaos', name: '盤面90度回転', desc: '盤面が90度回転して見える', dur: 16, ops: { rot90: true } },
    { id: 'chaos_tilt', kind: 'chaos', name: '傾き', desc: '画面が傾く', dur: 16, ops: { tilt: true } },
    { id: 'chaos_shake', kind: 'bad', name: '地震', desc: '画面が揺れ続ける', dur: 14, ops: { shake: true } },
    { id: 'chaos_shake_strong', kind: 'bad', name: '大震動', desc: '画面が激しく揺れる', dur: 10, ops: { shake: true, tilt: true } },
    { id: 'chaos_color_lock', kind: 'chaos', name: '色統一', desc: 'ブロックが全部同じ色になる', dur: 18, ops: { colorLock: true } },
    { id: 'chaos_color_shuffle', kind: 'chaos', name: '色めまい', desc: 'ブロックの色が次々に入れ替わる', dur: 16, ops: { colorShuffle: true } },
    { id: 'chaos_color_dark', kind: 'chaos', name: 'くすんだ色', desc: 'ブロックの色がくすんで見える', dur: 18, ops: { colorLock: true } },
    { id: 'chaos_piece_big', kind: 'chaos', name: '巨大ブロック祭り', desc: 'デカいピースばかり配られる', dur: 18, ops: { pieceBig: true } },
    { id: 'chaos_piece_tiny', kind: 'good', name: '1マスブロック', desc: '1マスだけのピースばかりになる', dur: 18, ops: { pieceTiny: true } },
    { id: 'chaos_piece_l', kind: 'chaos', name: 'L字縛り', desc: 'L字ピースばかり配られる', dur: 18, ops: { pieceL: true } },
    { id: 'chaos_piece_mirror', kind: 'chaos', name: '鏡のピース', desc: 'ピースが左右反転して見える', dur: 18, ops: { pieceMirror: true } },
    { id: 'chaos_tray_hide1', kind: 'bad', name: '手札隠し1', desc: 'トレイの1つが「？」で見えない', dur: 16, ops: { hideTray: 1 } },
    { id: 'chaos_tray_hide2', kind: 'bad', name: '手札隠し2', desc: 'トレイの2つが「？」で見えない', dur: 12, ops: { hideTray: 2 } },
    { id: 'chaos_lift_up', kind: 'chaos', name: '持ち上げ', desc: 'ドラッグ位置が上にずれる', dur: 18, ops: { lift: 120 } },
    { id: 'chaos_lift_down', kind: 'chaos', name: '低空飛行', desc: 'ドラッグ位置が下にずれる', dur: 18, ops: { lift: -20 } },
    { id: 'chaos_drag_invert', kind: 'chaos', name: 'ドラッグ反転', desc: 'ドラッグが上下逆に動く', dur: 16, ops: { invertDrag: true } },
    { id: 'chaos_gravity', kind: 'chaos', name: '重力', desc: '消したあとブロックが下に詰まる', dur: 20, ops: { gravity: true } },
    { id: 'chaos_gravity_up', kind: 'chaos', name: '逆重力', desc: 'ブロックが上に詰まる', dur: 20, ops: { gravity: 'up' } },
    { id: 'chaos_bomb_place', kind: 'good', name: 'ハイパー消去', desc: '置くたびに周囲2x2が爆発する', dur: 18, ops: { bombPlace: true } },
    { id: 'chaos_random_line', kind: 'good', name: 'ラッキーライン', desc: '置くたびにランダムな1列が消える', dur: 14, ops: { randomLine: true } },
    { id: 'chaos_allclear_bonus', kind: 'good', name: '全消し倍増', desc: '全消しボーナスが3倍になる', dur: 20, ops: { allClearMul: 3 } },
    { id: 'chaos_coins', kind: 'good', name: 'コインボーナス降臨', desc: 'コインが降ってくる', dur: 0, ops: { coins: 300 } },
    { id: 'chaos_gems', kind: 'good', name: 'エメラルドボーナス降臨', desc: 'エメラルドが降ってくる', dur: 0, ops: { gems: 2 } },
    { id: 'chaos_coins_big', kind: 'good', name: '大金降臨', desc: 'たくさんコインが降ってくる', dur: 0, ops: { coins: 900 } },
    { id: 'chaos_next_fast', kind: 'chaos', name: 'カオス加速', desc: '次のカオスが12秒後に来る', dur: 0, ops: { nextIn: 12 } },
    { id: 'chaos_next_slow', kind: 'good', name: 'カオス休憩', desc: '次のカオスが60秒後になる', dur: 0, ops: { nextIn: 60 } },
    { id: 'chaos_freeze', kind: 'good', name: '時止め', desc: 'カオスのカウントが止まる', dur: 10, ops: { freeze: true } },
    { id: 'chaos_score_2_junk', kind: 'chaos', name: '荒稼ぎ', desc: 'スコア2倍だがおじゃま8個', dur: 18, ops: { scoreMul: 2, junkScatter: 8 } },
    { id: 'chaos_score_3_dark', kind: 'chaos', name: '手探りスコア3倍', desc: 'スコア3倍だが盤面が暗い', dur: 14, ops: { scoreMul: 3, dark: true } },
    { id: 'chaos_place_3_junk', kind: 'chaos', name: '欲張り配置', desc: '配置点3倍だがおじゃま6個', dur: 16, ops: { placeMul: 3, junkScatter: 6 } },
    { id: 'chaos_combo_fast', kind: 'good', name: 'コンボ倍々＋加速', desc: 'コンボ2倍・次のカオスは15秒後', dur: 18, ops: { comboMul: 2, nextIn: 15 } },
    { id: 'chaos_shake_score', kind: 'chaos', name: '揺れながら稼ぐ', desc: '画面が揺れるがスコア2倍', dur: 16, ops: { shake: true, scoreMul: 2 } },
    { id: 'chaos_blink_score', kind: 'chaos', name: '点滅スコア', desc: '点滅するがスコア2.5倍', dur: 14, ops: { blink: true, scoreMul: 2.5 } },
    { id: 'chaos_piece_tiny_score', kind: 'good', name: '1マス祭り＋稼ぎ', desc: '1マスピース＋スコア1.5倍', dur: 18, ops: { pieceTiny: true, scoreMul: 1.5 } },
    { id: 'chaos_gravity_bomb', kind: 'chaos', name: '重力爆撃', desc: '重力＋置くたび2x2爆発', dur: 16, ops: { gravity: true, bombPlace: true } },
    { id: 'chaos_hide_clear', kind: 'chaos', name: '見えない全消し', desc: '全消しするが手札が1つ隠れる', dur: 16, ops: { hideTray: 1, clearHalf: true } },
    { id: 'chaos_flip_place', kind: 'chaos', name: '反転配置', desc: '左右反転＋配置点2倍', dur: 16, ops: { flipH: true, placeMul: 2 } },
    { id: 'chaos_slow_boost', kind: 'good', name: 'ゆったりブースト', desc: '次のカオス45秒＋スコア1.5倍', dur: 20, ops: { nextIn: 45, scoreMul: 1.5 } },
    { id: 'chaos_clear_and_score', kind: 'good', name: '全消しボーナス', desc: '半分クリア＋スコア1.5倍', dur: 16, ops: { clearHalf: true, scoreMul: 1.5 } },
    { id: 'chaos_junk_col_reward', kind: 'chaos', name: '柱と報酬', desc: 'タテ1列おじゃまだがコイン300', dur: 0, ops: { junkCol: 1, coins: 300 } },
    { id: 'chaos_dark_coins', kind: 'chaos', name: '暗闇の宝', desc: '真っ暗だがコイン400', dur: 14, ops: { dark: true, coins: 400 } },
    { id: 'chaos_score_4_bad', kind: 'good', name: '一発勝負', desc: 'スコア4倍だが10秒だけ', dur: 10, ops: { scoreMul: 4 } },
    { id: 'chaos_place_5', kind: 'good', name: '配置の神', desc: '配置点5倍になる', dur: 12, ops: { placeMul: 5 } },
    { id: 'chaos_score_2_long', kind: 'good', name: 'じっくりスコア2倍ブースト', desc: 'スコア2倍が30秒続く', dur: 30, ops: { scoreMul: 2 } },
    { id: 'chaos_no_score', kind: 'bad', name: 'スコア停止', desc: '消してもスコアが入らない', dur: 10, ops: { scoreMul: 0 } },
    { id: 'chaos_junk_magnet', kind: 'bad', name: 'おじゃま磁石', desc: '置くたびおじゃまが1個降る', dur: 14, ops: { junkOnPlace: 1 } },
    { id: 'chaos_piece_deal', kind: 'chaos', name: '配り直し', desc: 'トレイが新しいピースになる', dur: 0, ops: { redeal: true } },
    { id: 'chaos_piece_deal2', kind: 'good', name: '引き直しの神', desc: 'トレイが引き直されて1マス多め', dur: 0, ops: { redeal: true, pieceTiny: true } },
    { id: 'chaos_color_lock_bomb', kind: 'chaos', name: '単色爆撃', desc: '色統一＋2x2爆発', dur: 16, ops: { colorLock: true, bombPlace: true } },
    { id: 'chaos_score_3_short', kind: 'good', name: '3倍の一瞬', desc: 'スコア3倍が8秒', dur: 8, ops: { scoreMul: 3 } },
    { id: 'chaos_spotlight_score', kind: 'chaos', name: '光の中の稼ぎ', desc: 'スポットライト＋スコア2倍', dur: 16, ops: { spotlight: true, scoreMul: 2 } },
    { id: 'chaos_rot_score', kind: 'chaos', name: '回転スコア2倍ブースト', desc: '90度回転＋スコア2倍', dur: 14, ops: { rot90: true, scoreMul: 2 } },
    { id: 'chaos_lift_score', kind: 'chaos', name: '高空スコア', desc: '持ち上げ＋スコア2倍', dur: 16, ops: { lift: 120, scoreMul: 2 } },
    { id: 'chaos_invert_score', kind: 'chaos', name: '逆操作スコア2倍ブースト', desc: 'ドラッグ反転＋配置点2倍', dur: 16, ops: { invertDrag: true, placeMul: 2 } },
    { id: 'chaos_big_clear', kind: 'chaos', name: '巨大ブロック全消し', desc: '巨大ブロック＋半分クリア', dur: 16, ops: { pieceBig: true, clearHalf: true } },
    { id: 'chaos_tiny_clear', kind: 'good', name: '1マス全消し', desc: '1マス＋半分クリア', dur: 18, ops: { pieceTiny: true, clearHalf: true } },
    { id: 'chaos_junk_clear_bonus', kind: 'good', name: 'おじゃま掃除＋稼ぎ', desc: 'おじゃま全消去＋コイン200', dur: 0, ops: { clearJunk: true, coins: 200 } },
    { id: 'chaos_triple', kind: 'good', name: 'トリプルブースト', desc: 'スコア2倍＋配置2倍＋コンボ2倍', dur: 12, ops: { scoreMul: 2, placeMul: 2, comboMul: 2 } },
    { id: 'chaos_freeze_boost', kind: 'good', name: '時止めスコア2倍ブースト', desc: 'カオス停止＋スコア2倍', dur: 14, ops: { freeze: true, scoreMul: 2 } },
    { id: 'chaos_dark_freeze', kind: 'chaos', name: '暗闇の時止め', desc: '真っ暗＋カオス停止', dur: 14, ops: { dark: true, freeze: true } },
    { id: 'chaos_all_in', kind: 'chaos', name: '大カオス', desc: 'スコア3倍＋暗闇＋揺れ', dur: 12, ops: { scoreMul: 3, dark: true, shake: true } },
    { id: 'chaos_gift', kind: 'good', name: 'カオスからの贈り物', desc: 'コイン500とエメラルド1', dur: 0, ops: { coins: 500, gems: 1 } },
    { id: 'chaos_line_shower', kind: 'good', name: 'ラインシャワー', desc: 'ヨコ2列とタテ2列が消える', dur: 0, ops: { clearRows: 2, clearCols: 2 } },
  ];

  var DEFAULT_EQUIPMENT = {
    skin: 'skin_classic',
    icon: 'icon_block_classic', frame: 'frame_simple', nameplate: 'plate_simple'
  };

  var SHAPE_BY_ID = {};
  SHAPES.forEach(function (s) { SHAPE_BY_ID[s.id] = s; });


  // ================= v45: キャラクター（スキン）システム =================
  // スキン＝ブロスタ風キャラクター。見た目＋キャラ能力（ギア/ガジェット/スタパ/ハイパー/バフィー/パワー）に100%全振り。
  // 背景・称号・エフェクト・BGM・盤面フレーム・フォントは概念ごと廃止。
  var CHAR_ROLES = {
    attacker:   { key: 'attacker',   name: 'アタッカー',   icon: 'swords', color: '#ff5a5a', desc: 'ライン消去とおじゃま送りが得意' },
    fighter:    { key: 'fighter',    name: 'ファイター',   icon: 'sword',  color: '#ff8a2a', desc: '攻守のバランスに優れた万能型' },
    tank:       { key: 'tank',       name: 'タンク',       icon: 'shield', color: '#3d8bfd', desc: 'おじゃまに強く長く生き残る' },
    assassin:   { key: 'assassin',   name: 'アサシン',     icon: 'bolt',   color: '#b36bff', desc: 'コンボと小回りで一気に畳みかける' },
    controller: { key: 'controller', name: 'コントローラー', icon: 'target', color: '#2ec4b6', desc: '盤面を操りゲージを加速する' },
    support:    { key: 'support',    name: 'サポート',     icon: 'heart',  color: '#ffcf3f', desc: 'コインと経験値の稼ぎが得意' },
    marksman:   { key: 'marksman',   name: 'マークスマン', icon: 'target', color: '#7d9bff', desc: '確実なライン消去スコアが得意' }
  };
  // ギア（全キャラ共通・2つまで装備。アイテム価格を下げる効果は一切なし）
  var CHAR_GEARS = [
    { id: 'gear_combo',   name: 'コンボマスター', icon: 'flame',   desc: 'コンボ1あたりのスコア倍率アップ +0.05', mod: { comboStepAdd: 0.05 }, cost: 500 },
    { id: 'gear_line',    name: 'ライン職人',     icon: 'brick',   desc: 'ライン消去スコア +12%', mod: { lineScoreMul: 0.12 }, cost: 500 },
    { id: 'gear_junkcut', name: 'おじゃまガード', icon: 'shield',  desc: '受けるおじゃまブロック -1個', mod: { junkCut: 1 }, cost: 500 },
    { id: 'gear_junksend',name: 'おじゃまアタッカー', icon: 'bomb', desc: '送るおじゃまブロック +12%', mod: { junkSendMul: 0.12 }, cost: 500 },
    { id: 'gear_small',   name: '小ピースの達人', icon: 'puzzle',  desc: '小さいピース（1〜3マス）の出現率アップ', mod: { smallRate: 0.10 }, cost: 500 },
    { id: 'gear_gauge',   name: 'ゲージチャージ', icon: 'orb_energy', desc: 'ハイパーチャージゲージのたまり +18%', mod: { gaugeMul: 0.18 }, cost: 500 },
    { id: 'gear_coin',    name: 'コインハンター', icon: 'coin',    desc: 'コイン獲得 +12%', mod: { coinMul: 0.12 }, cost: 500 },
    { id: 'gear_xp',      name: '経験値ブースト', icon: 'chart',   desc: '経験値獲得 +12%', mod: { expMul: 0.12 }, cost: 500 },
    { id: 'gear_allclear',name: '全消しマスター', icon: 'sparkle', desc: '全消しボーナス +18%', mod: { allClearMul: 0.18 }, cost: 500 },
    { id: 'gear_score',   name: 'スコアブースト', icon: 'star',    desc: 'スコア +7%', mod: { scoreMul: 0.07 }, cost: 500 }
  ];
  // ガジェット（緑・キャラごとに2択）。effect はプレイ中の必殺技（app.js の GADGETS と対応）
  // buffy: ガジェット用バフィー（相棒アイコン＋効果）
  var CHAR_GADGETS = {
    gd_cross:   { id: 'gd_cross',   name: 'クロスブレイカー', icon: 'bolt',     effect: 'cross',   desc: 'いちばん埋まっている横一列＋縦一列をまとめて消す',
      buffy: { id: 'bf_cross',   name: 'ピコ',   icon: 'orb_energy', desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_bomb3:   { id: 'gd_bomb3',   name: 'メガボム',         icon: 'bomb',     effect: 'bomb3',   desc: 'いちばん埋まっている3×3を吹き飛ばす',
      buffy: { id: 'bf_bomb3',   name: 'ボムりん', icon: 'bomb',       desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_redeal:  { id: 'gd_redeal',  name: 'おかわりトレイ',   icon: 'shuffle',  effect: 'redeal',  desc: '手持ちの3ピースをすぐ引き直す',
      buffy: { id: 'bf_redeal',  name: 'くるり',  icon: 'shuffle',    desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_shield:  { id: 'gd_shield',  name: 'バリア',           icon: 'shield',   effect: 'shield',  desc: '次のおじゃまブロックを完全に防ぐ',
      buffy: { id: 'bf_shield',  name: 'まもるん', icon: 'shield',     desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_fever:   { id: 'gd_fever',   name: 'スコア2倍ブースト', icon: 'sparkle',  effect: 'fever',   desc: '12秒間スコアが2倍になる',
      buffy: { id: 'bf_fever',   name: 'きらり',  icon: 'sparkle',    desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_coin:    { id: 'gd_coin',    name: 'コインジャック',   icon: 'coin',     effect: 'coin',    desc: 'すぐにコイン+300もらえる',
      buffy: { id: 'bf_coin',    name: 'チャリ太', icon: 'coin',       desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_junk:    { id: 'gd_junk',    name: 'おじゃまアタック', icon: 'skull',    effect: 'junk',    desc: '相手におじゃまブロックを3個送る（対戦以外は横一列消し）',
      buffy: { id: 'bf_junk',    name: 'ドクロン', icon: 'skull',      desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_clean:   { id: 'gd_clean',   name: 'おそうじマグネット', icon: 'broom',  effect: 'clean',   desc: 'おじゃまを全部消して、さらに8マス消す',
      buffy: { id: 'bf_clean',   name: 'ぴかし',  icon: 'broom',      desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_combo:   { id: 'gd_combo',   name: 'コンボキープ',     icon: 'flame',    effect: 'combo',   desc: 'コンボ+2＆コンボの猶予をMAXにする',
      buffy: { id: 'bf_combo',   name: 'メラ', icon: 'flame',      desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_time:    { id: 'gd_time',    name: 'タイムブースト',   icon: 'hourglass',effect: 'time',    desc: 'タイムアタックは+15秒。ほかは15秒スコア2倍',
      buffy: { id: 'bf_time',    name: 'とけい',  icon: 'hourglass',  desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_erase:   { id: 'gd_erase',   name: 'ピンポイント消し', icon: 'target',   effect: 'erase10', desc: '埋まっているマスを10個ランダムで消す',
      buffy: { id: 'bf_erase',   name: 'ねら丸',  icon: 'target',     desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_lines2:  { id: 'gd_lines2',  name: 'ノヴァバースト',   icon: 'star',     effect: 'lines2',  desc: 'ランダムな2列をまとめて消す',
      buffy: { id: 'bf_lines2',  name: 'ノヴァ',  icon: 'star',       desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_king:    { id: 'gd_king',    name: '王の一撃',         icon: 'crown',    effect: 'king',    desc: '相手におじゃま5個＋12秒スコア2倍',
      buffy: { id: 'bf_king',    name: 'キング',  icon: 'crown_royal', desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } },
    gd_allclear:{ id: 'gd_allclear',name: 'オールクリア',     icon: 'sparkle',  effect: 'erase10', desc: '埋まっているマスを10個ランダムで消す',
      buffy: { id: 'bf_allclear',name: 'ぜんぶ',  icon: 'sparkle',    desc: 'ガジェットの効果 +15%', mod: { gadgetPower: 0.15 } } }
  };
  // スターパワー（黄・キャラごとに2択のパッシブ）
  var CHAR_STARS = {
    st_combo:   { id: 'st_combo',   name: 'コンボ魂',       icon: 'flame',   desc: 'コンボ1あたりのスコア倍率アップ +0.07',
      mod: { comboStepAdd: 0.07 }, buffy: { id: 'bfs_combo', name: 'ほのお', icon: 'flame', desc: 'コンボ倍率 +0.02', mod: { comboStepAdd: 0.02 } } },
    st_line:    { id: 'st_line',    name: 'ラインの達人',   icon: 'brick',   desc: 'ライン消去スコア +18%',
      mod: { lineScoreMul: 0.18 }, buffy: { id: 'bfs_line', name: 'ブロッくん', icon: 'brick', desc: 'ライン消去スコア +5%', mod: { lineScoreMul: 0.05 } } },
    st_junkcut: { id: 'st_junkcut', name: '鉄壁ガード',     icon: 'shield',  desc: '受けるおじゃまブロック -1個',
      mod: { junkCut: 1 }, buffy: { id: 'bfs_junkcut', name: 'ガード', icon: 'shield', desc: 'おじゃま軽減の強化', mod: { scoreMul: 0.04 } } },
    st_junksend:{ id: 'st_junksend',name: 'おじゃま職人',   icon: 'bomb',    desc: '送るおじゃまブロック +20%',
      mod: { junkSendMul: 0.20 }, buffy: { id: 'bfs_junksend', name: 'ばくだん', icon: 'bomb', desc: 'おじゃま送り +5%', mod: { junkSendMul: 0.05 } } },
    st_small:   { id: 'st_small',   name: '小ピース名人',   icon: 'puzzle',  desc: '小さいピースの出現率アップ',
      mod: { smallRate: 0.16 }, buffy: { id: 'bfs_small', name: 'ちび', icon: 'puzzle', desc: '小ピース出現率アップ', mod: { smallRate: 0.05 } } },
    st_gauge:   { id: 'st_gauge',   name: 'ハイパー加速',   icon: 'orb_energy', desc: 'ハイパーチャージゲージのたまり +25%',
      mod: { gaugeMul: 0.25 }, buffy: { id: 'bfs_gauge', name: 'ゲージ', icon: 'orb_energy', desc: 'ゲージ加速 +8%', mod: { gaugeMul: 0.08 } } },
    st_coin:    { id: 'st_coin',    name: 'コインの達人',   icon: 'coin',    desc: 'コイン獲得 +18%',
      mod: { coinMul: 0.18 }, buffy: { id: 'bfs_coin', name: 'コイン', icon: 'coin', desc: 'コイン獲得 +5%', mod: { coinMul: 0.05 } } },
    st_xp:      { id: 'st_xp',      name: '経験値名人',     icon: 'chart',   desc: '経験値獲得 +18%',
      mod: { expMul: 0.18 }, buffy: { id: 'bfs_xp', name: 'べんきょう', icon: 'chart', desc: '経験値 +5%', mod: { expMul: 0.05 } } },
    st_allclear:{ id: 'st_allclear',name: '全消しの神事',   icon: 'sparkle', desc: '全消しボーナス +25%、全消しでおじゃま+2個',
      mod: { allClearMul: 0.25, allClearJunk: 2 }, buffy: { id: 'bfs_allclear', name: 'ぱぁっ', icon: 'sparkle', desc: '全消しボーナス +6%', mod: { allClearMul: 0.06 } } },
    st_score:   { id: 'st_score',   name: 'スコアの達人',   icon: 'star',    desc: 'スコア +9%',
      mod: { scoreMul: 0.09 }, buffy: { id: 'bfs_score', name: 'スター', icon: 'star', desc: 'スコア +3%', mod: { scoreMul: 0.03 } } },
    st_clearboom:{ id: 'st_clearboom', name: 'おそうじ爆発', icon: 'broom',  desc: '5回ラインを消すたびにランダムな3マスを消す',
      mod: { randomClearEvery: 5, randomClearCells: 3 }, buffy: { id: 'bfs_clearboom', name: 'ふきふき', icon: 'broom', desc: 'スコア +4%', mod: { scoreMul: 0.04 } } },
    st_charge:  { id: 'st_charge',  name: 'ガジェット名人', icon: 'bolt',    desc: 'ガジェットの使用回数 +1',
      mod: { gadgetCharges: 1 }, buffy: { id: 'bfs_charge', name: 'でんき', icon: 'bolt', desc: 'ガジェットの効果 +10%', mod: { gadgetPower: 0.10 } } },
    st_guard:   { id: 'st_guard',   name: '不屈の守り',     icon: 'heart',   desc: 'スコア +5%、受けるおじゃま -1個',
      mod: { scoreMul: 0.05, junkCut: 1 }, buffy: { id: 'bfs_guard', name: 'ハート', icon: 'heart', desc: 'スコア +3%', mod: { scoreMul: 0.03 } } }
  };
  // ハイパーチャージ（紫炎・キャラごとに1種）: ゲージMAXで発動し、数ターン強力なブースト
  var CHAR_HYPERS = {
    hy_double:  { id: 'hy_double',  name: 'ダブルバレル',   icon: 'flame',   turns: 5, desc: 'ハイパー中：ライン消去スコア +35%・スコア +15%',
      mod: { lineScoreMul: 0.35, scoreMul: 0.15 }, buffy: { id: 'bfh_double', name: 'ヒート', icon: 'flame', desc: 'ハイパー中：おじゃま送り +15%', mod: { junkSendMul: 0.15 } } },
    hy_super:   { id: 'hy_super',   name: 'スーパーシェル', icon: 'shield',  turns: 5, desc: 'ハイパー中：受けるおじゃま -2個・スコア +18%',
      mod: { junkCut: 2, scoreMul: 0.18 }, buffy: { id: 'bfh_super', name: 'カメちゃん', icon: 'shield', desc: 'ハイパー中：全消し +20%', mod: { allClearMul: 0.20 } } },
    hy_over:    { id: 'hy_over',    name: 'オーバードライブ', icon: 'bolt',   turns: 5, desc: 'ハイパー中：コンボ倍率 +0.15・スコア +10%',
      mod: { comboStepAdd: 0.15, scoreMul: 0.10 }, buffy: { id: 'bfh_over', name: 'ビリビリ', icon: 'bolt', desc: 'ハイパー中：ゲージ +10%', mod: { gaugeMul: 0.10 } } },
    hy_storm:   { id: 'hy_storm',   name: 'イレイザーストーム', icon: 'broom', turns: 5, desc: 'ハイパー中：3回消すたびにランダムな3マスを消す・全消し +30%',
      mod: { randomClearEvery: 3, randomClearCells: 3, allClearMul: 0.30 }, buffy: { id: 'bfh_storm', name: 'アラシ', icon: 'tornado', desc: 'ハイパー中：スコア +8%', mod: { scoreMul: 0.08 } } },
    hy_bounty:  { id: 'hy_bounty',  name: 'バウンティ',     icon: 'coin',    turns: 5, desc: 'ハイパー中：コイン +40%・スコア +12%',
      mod: { coinMul: 0.40, scoreMul: 0.12 }, buffy: { id: 'bfh_bounty', name: 'ザク', icon: 'coin', desc: 'ハイパー中：経験値 +20%', mod: { expMul: 0.20 } } },
    hy_snipe:   { id: 'hy_snipe',   name: 'スナイプショット', icon: 'target', turns: 5, desc: 'ハイパー中：おじゃま送り +30%・ライン消去 +25%',
      mod: { junkSendMul: 0.30, lineScoreMul: 0.25 }, buffy: { id: 'bfh_snipe', name: 'サイト', icon: 'target', desc: 'ハイパー中：スコア +8%', mod: { scoreMul: 0.08 } } },
    hy_abyss:   { id: 'hy_abyss',   name: 'アビスゲート',   icon: 'orb_energy', turns: 6, desc: 'ハイパー中：受けるおじゃま -1個・コンボ倍率 +0.12',
      mod: { junkCut: 1, comboStepAdd: 0.12 }, buffy: { id: 'bfh_abyss', name: 'クラゲ', icon: 'wave', desc: 'ハイパー中：スコア +10%', mod: { scoreMul: 0.10 } } },
    hy_royal:   { id: 'hy_royal',   name: 'ロイヤルクラウン', icon: 'crown_royal', turns: 5, desc: 'ハイパー中：全効果 +18%',
      mod: { hyperBoost: 0.18 }, buffy: { id: 'bfh_royal', name: 'オウ', icon: 'crown_royal', desc: 'ハイパー中：全消し +20%', mod: { allClearMul: 0.20 } } }
  };
  var CHAR_KIT_ROLE_BY_ID = {
    skin_robot: 'tank', skin_ninja: 'assassin', skin_wizard: 'controller', skin_dragon: 'attacker',
    skin_pirate: 'support', skin_galaxy: 'controller', skin_angel: 'support', skin_demon: 'attacker',
    skin_rainbow: 'fighter', skin_gold: 'support', skin_crystal: 'marksman', skin_phoenix: 'fighter',
    skin_cosmos: 'attacker', skin_gacha_star: 'assassin', skin_gacha_aurora: 'controller', skin_gacha_god: 'marksman',
    skin_neon_city: 'assassin', skin_thunder: 'marksman', skin_starlight: 'controller', skin_sun_god: 'attacker',
    skin_void: 'tank', skin_mint: 'support', skin_flower_garden: 'support', skin_candy_pop: 'fighter',
    skin_classic: 'fighter', skin_candy: 'support', skin_soda: 'controller', skin_forest: 'tank',
    skin_sunset: 'attacker', skin_ocean: 'marksman', skin_sakura: 'support', skin_cat: 'fighter', skin_panda: 'tank',
    skin_ember_knight: 'attacker', skin_frost_queen: 'controller', skin_thunder_god: 'marksman',
    skin_sakura_dancer: 'assassin', skin_pixel_mage: 'controller', skin_abyss: 'tank',
    skin_golden_knight: 'fighter', skin_desert_rider: 'attacker'
  };
  var CHAR_ROLE_POOLS = {
    attacker:   { gadgets: ['gd_junk', 'gd_king', 'gd_bomb3', 'gd_fever'], stars: ['st_junksend', 'st_combo', 'st_line', 'st_allclear'], hypers: ['hy_double', 'hy_snipe'] },
    fighter:    { gadgets: ['gd_cross', 'gd_combo', 'gd_fever', 'gd_time'], stars: ['st_combo', 'st_score', 'st_guard', 'st_charge'], hypers: ['hy_over', 'hy_double'] },
    tank:       { gadgets: ['gd_shield', 'gd_clean', 'gd_bomb3', 'gd_redeal'], stars: ['st_junkcut', 'st_guard', 'st_gauge', 'st_allclear'], hypers: ['hy_super', 'hy_abyss'] },
    assassin:   { gadgets: ['gd_time', 'gd_redeal', 'gd_erase', 'gd_lines2'], stars: ['st_combo', 'st_small', 'st_line', 'st_charge'], hypers: ['hy_over', 'hy_snipe'] },
    controller: { gadgets: ['gd_cross', 'gd_lines2', 'gd_erase', 'gd_time'], stars: ['st_gauge', 'st_small', 'st_line', 'st_clearboom'], hypers: ['hy_storm', 'hy_over'] },
    support:    { gadgets: ['gd_coin', 'gd_redeal', 'gd_combo', 'gd_shield'], stars: ['st_coin', 'st_xp', 'st_allclear', 'st_charge'], hypers: ['hy_bounty', 'hy_storm'] },
    marksman:   { gadgets: ['gd_erase', 'gd_lines2', 'gd_cross', 'gd_bomb3'], stars: ['st_line', 'st_score', 'st_allclear', 'st_junksend'], hypers: ['hy_snipe', 'hy_royal'] }
  };
  function charHash(str) { var h = 2166136261; str = String(str || ''); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function buildCharKit(s) {
    var roleKey = CHAR_KIT_ROLE_BY_ID[s.id];
    if (!roleKey) {
      var order = ['attacker', 'fighter', 'tank', 'assassin', 'controller', 'support', 'marksman'];
      roleKey = CHAR_ROLE_POOLS[s.id] ? s.id : order[charHash(s.id) % order.length];
    }
    var pool = CHAR_ROLE_POOLS[roleKey];
    var h = charHash('kit|' + s.id);
    var gadgets = pool.gadgets.slice(); var stars = pool.stars.slice();
    var g0 = h % gadgets.length;
    var g1 = (g0 + 1 + ((h >>> 4) % (gadgets.length - 1))) % gadgets.length;
    var s0 = (h >>> 8) % stars.length;
    var s1 = (s0 + 1 + ((h >>> 12) % (stars.length - 1))) % stars.length;
    var hyp = pool.hypers[(h >>> 16) % pool.hypers.length];
    var role = CHAR_ROLES[roleKey];
    s.role = roleKey;
    s.roleName = role.name;
    s.roleIcon = role.icon;
    s.roleColor = role.color;
    s.kit = {
      gadgets: [gadgets[g0], gadgets[g1]],
      stars: [stars[s0], stars[s1]],
      hyper: hyp
    };
  }
  // 新キャラ8体を追加
  var NEW_CHARS_V45 = [
    skin('skin_ember_knight', 'エンバーナイト', 'SR', G(60), '燃え盛る剣を振るう炎の騎士。一撃の重さで押し切る。', 'flame', null, 0, '', '', ['#ff5722', '#ffd54f']),
    skin('skin_frost_queen', 'フロストクイーン', 'SSR', G(110), '凍てつく氷をまとい、盤面ごと冷やし固める氷の女王。', 'ice', null, 0, '', '', ['#80deea', '#e1f5ff']),
    skin('skin_thunder_god', 'ライジングサンダー', 'UR', G(280), '雷を呼ぶ嵐の神。荒れ狂う電気で一気に決める。', 'bolt', null, 0, '', '', ['#ffe066', '#5c6bc0']),
    skin('skin_sakura_dancer', 'さくらダンサー', 'R', C(2200), '桜の舞で相手を魅了する踊り子。やわらかな動きで魅せる。', 'flower', null, 0, '', '', ['#f8bbd0', '#ec407a']),
    skin('skin_pixel_mage', 'ピクセルメイジ', 'R', C(2400), 'ドットの魔法を操るレトロな魔術師。', 'gamepad', null, 0, '', '', ['#8bc34a', '#42a5f5']),
    skin('skin_abyss', 'アビス', 'SSR', G(120), '深海から現れた謎の存在。じっとりと相手を追い詰める。', 'ghost', null, 0, '', '', ['#0d1b3e', '#26c6da']),
    skin('skin_golden_knight', 'ゴールデンナイト', 'UR', G(290), '黄金の鎧に身を包む騎士王。すべてを金色に染め上げる。', 'crown_royal', null, 0, '', '', ['#ffd54f', '#ff9800']),
    skin('skin_desert_rider', 'デザートライダー', 'N', C(1800), '砂漠を駆けるさすらいのライダー。', 'sun', null, 0, '', '', ['#ffe082', '#ff9800'])
  ];
  var NEW_CHAR_FX_V45 = {
    skin_ember_knight:  { fam: 'ember',    a: '#ffd54f', b: '#ff5722', glow: 'rgba(255,130,50,.60)' },
    skin_frost_queen:   { fam: 'crystal',  a: '#e1f5ff', b: '#4fc3f7', glow: 'rgba(150,230,255,.62)' },
    skin_thunder_god:   { fam: 'neon',     a: '#fff59d', b: '#5c6bc0', glow: 'rgba(255,235,110,.62)' },
    skin_sakura_dancer: { fam: 'washi',    a: '#ffd0e0', b: '#ec407a', glow: 'rgba(255,160,200,.45)' },
    skin_pixel_mage:    { fam: 'neon',     a: '#b9f6ca', b: '#42a5f5', glow: 'rgba(120,220,120,.50)' },
    skin_abyss:         { fam: 'arcane',   a: '#26c6da', b: '#0d1b3e', glow: 'rgba(40,190,220,.55)' },
    skin_golden_knight: { fam: 'gold',     a: '#fff3c4', b: '#ff9800', glow: 'rgba(255,210,90,.66)' },
    skin_desert_rider:  { fam: 'holo',     a: '#ffe082', b: '#ff9800', glow: 'rgba(255,190,90,.42)' }
  };
  NEW_CHARS_V45.forEach(function (s) {
    SKINS.push(s);
    s.fx = NEW_CHAR_FX_V45[s.id] || SKIN_FX.skin_classic;
    SKIN_FX[s.id] = s.fx;
    s.seId = skinSeOf(s.id);
  });
  // 全スキンをキャラデータ化（既存スキンも安全に保持）
  SKINS.forEach(function (s) { if (!s.kit) buildCharKit(s); });
  var CHAR_BY_ID = {};
  SKINS.forEach(function (s) { CHAR_BY_ID[s.id] = s; });
  function charKitOf(id) { return CHAR_BY_ID[String(id)] || null; }
  var CHAR_POWER_MAX = 11;
  var CHAR_POWER_COST = [150, 300, 500, 800, 1200, 1700, 2300, 3000, 4000, 5000];
  var CHAR_UNLOCK_COST = { gear: 500, gadget: 800, star: 1200, hyper: 3000, buffy: 600 };

  // 公開契約 window.BB_DATA。正規名だけをここに書き、別名は下の
  // ALIASES 表で一元管理する（キー集合と参照先は従来と同一）。
  window.BB_DATA = {
    VERSION: 1,
    SHAPES: SHAPES, SHAPE_BY_ID: SHAPE_BY_ID,
    COLORS: COLORS, COLOR_NAMES: COLOR_NAMES,
    RARITIES: RARITIES, RARITY_ORDER: RARITY_ORDER, RARITY_LABELS: RARITY_LABELS,
    RARITY_COLORS: RARITY_COLORS, RARITY_WEIGHTS: RARITY_WEIGHTS,
    SKINS: SKINS, BACKGROUNDS: BACKGROUNDS, TITLES: TITLES, FONTS: FONTS,
    SKIN_FX: SKIN_FX, skinFxOf: skinFxOf, SKIN_SE: SKIN_SE, skinSeOf: skinSeOf,
    BGMS: BGMS, SFXS: SFXS, ICONS: ICONS, FRAMES: FRAMES, NAMEPLATES: NAMEPLATES,
    EFFECTS: EFFECTS, BOARDFRAMES: BOARDFRAMES, ITEMS: ITEMS,
    CATALOGS: CATALOGS, CATALOG_BY_KIND: CATALOG_BY_KIND,
    itemById: itemById, findItemAnywhere: findItemAnywhere,
    CPU_CHARS: CPU_CHARS, CPU_TIERS: CPU_TIERS, CPU_PERSONAS: CPU_PERSONAS, CHAOS_EFFECTS: CHAOS_EFFECTS,
    STAGES: STAGES, WORLDS: WORLDS, WORLD_NAMES: WORLD_NAMES,
    MISSIONS: MISSIONS, DAILY_MISSIONS: DAILY_MISSIONS, WEEKLY_MISSIONS: WEEKLY_MISSIONS,
    ACHIEVEMENTS: ACHIEVEMENTS, METRICS: METRICS, METRIC_KEYS: METRIC_KEYS,
    GACHA_BANNERS: GACHA_BANNERS, GUARANTEED_SLOT_RATES: GUARANTEED_SLOT,
    gachaRatesForLevel: gachaRatesForLevel,
    bannerGroup: bannerGroup, isBannerAvailable: isBannerAvailable,
    EVENTS: EVENTS,
    HOLIDAYS_JP: HOLIDAYS_JP,
    eventForDate: eventForDate,
    eventSummaryForDate: eventSummaryForDate,
    holidayForDate: holidayForDate, isHoliday: isHoliday,
    seasonForDate: seasonForDate, SEASON_NAMES: SEASON_NAMES,
    SEASONAL_PRESET: SEASONAL_PRESET, SEASONAL_ORDER: SEASONAL_ORDER,
    applySeasonalSeason: applySeasonalSeason,
    DEFAULT_EQUIPMENT: DEFAULT_EQUIPMENT,
    BUROPASU: BUROPASU,
    /* v45: キャラクターシステム */
    CHAR_ROLES: CHAR_ROLES, CHAR_GEARS: CHAR_GEARS, CHAR_GADGETS: CHAR_GADGETS,
    CHAR_STARS: CHAR_STARS, CHAR_HYPERS: CHAR_HYPERS, CHAR_KIT_ROLE_BY_ID: CHAR_KIT_ROLE_BY_ID,
    CHAR_BY_ID: CHAR_BY_ID, charKitOf: charKitOf, buildCharKit: buildCharKit,
    CHAR_POWER_MAX: CHAR_POWER_MAX, CHAR_POWER_COST: CHAR_POWER_COST, CHAR_UNLOCK_COST: CHAR_UNLOCK_COST,
    MODE_MISSIONS_DAILY: MODE_MISSIONS_DAILY, MODE_MISSIONS_WEEKLY: MODE_MISSIONS_WEEKLY
  };

  // 互換用の別名（正規名 -> 別名）。app.js が使う getItem / ratesForLevel を含め、
  // 従来のキー集合をそのまま保つ。新しいコードは正規名を使うこと。
  var ALIASES = {
    RARITY_WEIGHTS: ['rarityWeights'],
    itemById: ['getItem', 'findItem'],
    gachaRatesForLevel: ['ratesForLevel'],
    eventForDate: ['activeEvents']
  };
  Object.keys(ALIASES).forEach(function (canonical) {
    ALIASES[canonical].forEach(function (alias) {
      window.BB_DATA[alias] = window.BB_DATA[canonical];
    });
  });

  /* ================= v46: ガチャ排出対象のキャラ強化パーツ（純粋関数・テスト用） =================
     条件:
       1. 所持しているスキン（キャラ）のものだけ（未所持キャラは絶対に含めない）
       2. そのキャラのパワーレベルで解放済みの枠だけ:
          Lv.7以上→ガジェット / Lv.8以上→ギア1 / Lv.9以上→スターパワー
          / Lv.10以上→ギア2 / Lv.11→ハイパーチャージ
       3. 重複なし（すでに解放済みの強化は除外）
       4. バフィーは含めない（ショップのクレーンゲーム限定）
     スナップショット snap = { ownedSkins: [id...], chars: { id: { power, gadgetOwn:[0,0], starOwn:[0,0], hyperOwn } }, charGears: { gearId: 1 } } */
  function _upGrandArr(v) { return Array.isArray(v) ? v : (v ? [v] : []); }
  window.BB_CHAR_UPGRADES = {
    SLOT_LV: { gadget: 7, gear0: 8, star: 9, gear1: 10, hyper: 11 },
    RARITY: { gear: 'R', gadget: 'SR', star: 'SSR', hyper: 'UR' },
    eligible: function (snap) {
      snap = snap || {};
      var owned = {};
      _upGrandArr(snap.ownedSkins).forEach(function (id) { owned[String(id)] = true; });
      var chars = snap.chars || {}, charGears = snap.charGears || {};
      var out = [], seen = {};
      function add(desc) { if (seen[desc.uid]) return; seen[desc.uid] = 1; out.push(desc); }
      var gearMaxLv = 0;
      Object.keys(owned).forEach(function (sid) {
        var s = CHAR_BY_ID[sid];
        if (!s || !s.kit) return;
        var cs = chars[sid] || {};
        var pv = Math.max(1, Math.min(11, Math.floor(Number(cs.power) || 1)));
        var k = s.kit;
        if (pv >= 7) {
          for (var gi = 0; gi < k.gadgets.length; gi++) {
            if (cs.gadgetOwn && cs.gadgetOwn[gi]) continue;
            var gd = CHAR_GADGETS[k.gadgets[gi]];
            if (!gd) continue;
            add({ uid: 'up_' + sid + '_gadget_' + gi, skinId: sid, skinName: s.name, kind: 'gadget', slot: 'gadget', idx: gi, refId: gd.id, name: gd.name, icon: gd.icon, desc: gd.desc, rarity: 'SR' });
          }
        }
        if (pv >= 8) gearMaxLv = Math.max(gearMaxLv, pv);
        if (pv >= 9) {
          for (var si = 0; si < k.stars.length; si++) {
            if (cs.starOwn && cs.starOwn[si]) continue;
            var sd = CHAR_STARS[k.stars[si]];
            if (!sd) continue;
            add({ uid: 'up_' + sid + '_star_' + si, skinId: sid, skinName: s.name, kind: 'star', slot: 'star', idx: si, refId: sd.id, name: sd.name, icon: sd.icon, desc: sd.desc, rarity: 'SSR' });
          }
        }
        if (pv >= 11 && !cs.hyperOwn) {
          var hd = CHAR_HYPERS[k.hyper];
          if (hd) add({ uid: 'up_' + sid + '_hyper', skinId: sid, skinName: s.name, kind: 'hyper', slot: 'hyper', idx: 0, refId: hd.id, name: hd.name, icon: hd.icon || 'hyper', desc: hd.desc, rarity: 'UR' });
        }
      });
      if (gearMaxLv >= 8) {
        (CHAR_GEARS || []).forEach(function (g) {
          if (charGears[g.id]) return;
          add({ uid: 'up_gear_' + g.id, skinId: '', skinName: '', kind: 'gear', slot: gearMaxLv >= 10 ? 'gear1' : 'gear0', idx: 0, refId: g.id, name: g.name, icon: g.icon, desc: g.desc, rarity: 'R' });
        });
      }
      return out;
    },
    pseudoItem: function (desc) {
      return {
        id: desc.uid, name: desc.name, rarity: desc.rarity, icon: desc.icon, desc: desc.desc, custom: true,
        ownerName: desc.kind === 'gear' ? '共通ギア' : (desc.skinName || ''),
        upgrade: desc
      };
    }
  };
})();
