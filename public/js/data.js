// ブロックブラスト 超絶進化版 — 全カタログ・定数データ (window.BB_DATA)
// 純データ＋生成関数のみ。外部依存なし。仕様は docs/SPEC.md に準拠。
(function () {
  'use strict';

  // ---------- 小さなヘルパー ----------
  var C = function (n) { return { coin: n }; };   // コイン価格
  var G = function (n) { return { gem: n }; };    // ジェム価格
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
    sh('zig_v_b', [[1, 0], [0, 1], [1, 1], [0, 2]])                                // 37: Z縦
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
    var o = it(id, name, rarity, price, desc, {
      icon: icon, colors: colors,
      effectKey: effectKey, effectValue: effectValue, effectUnit: effectUnit, effectDesc: effectDesc,
      effect: { key: effectKey, value: effectValue, unit: effectUnit, desc: effectDesc }
    });
    if (extra) for (var k in extra) o[k] = extra[k];
    return o;
  }
  var SKINS = [
    skin('skin_classic', 'クラシック', 'N', C(200), '本家そのままのカラフルブロック。', 'brick', 'score_up', 0.05, 'ratio', '装備中スコア+5%', ['#42a5f5', '#ef5350']),
    skin('skin_candy', 'キャンディ', 'N', C(450), 'あまくてカラフルな飴玉ブロック。', 'candy', 'coin_up', 0.03, 'ratio', '装備中コイン獲得+3%', ['#ec407a', '#ffeb3b']),
    skin('skin_soda', 'ソーダ', 'N', C(450), 'シュワシュワ弾けるソーダ色。', 'drink', 'exp_up', 0.03, 'ratio', '装備中経験値+3%', ['#26c6da', '#66bb6a']),
    skin('skin_forest', 'もりのブロック', 'N', C(600), '森の木と葉っぱのブロック。', 'tree', 'guard', 5, 'hp', '対戦開始時ガード+5', ['#66bb6a', '#8d6e63']),
    skin('skin_sunset', 'ゆうやけ', 'R', C(1100), '夕焼けグラデーションがきれい。', 'sun', 'score_up', 0.05, 'ratio', '装備中スコア+5%', ['#ff9800', '#ec407a']),
    skin('skin_ocean', 'うみのブロック', 'R', C(1200), '波と泡のさわやかブロック。', 'wave', 'coin_up', 0.05, 'ratio', '装備中コイン獲得+5%', ['#42a5f5', '#26c6da']),
    skin('skin_sakura', 'さくら', 'R', C(1500), '桜の花びらが舞う春ブロック。', 'flower', 'exp_up', 0.05, 'ratio', '装備中経験値+5%', ['#f8bbd0', '#ec407a']),
    skin('skin_cat', 'ねこブロック', 'R', C(1800), '肉球つき。置くたびに癒される。', 'cat', 'combo_grace', 1, 'count', 'コンボが切れるまでの猶予+1回', ['#ffcc80', '#8d6e63']),
    skin('skin_panda', 'ぱんだブロック', 'R', C(1800), '白黒もふもふパンダ柄。', 'panda', 'hp_up', 10, 'hp', '対戦HP+10', ['#fafafa', '#424242']),
    skin('skin_robot', 'ロボット', 'SR', G(35), 'メカメカしい金属ブロック。', 'robot', 'item_discount', 0.10, 'ratio', 'アイテム価格-10%', ['#90a4ae', '#42a5f5']),
    skin('skin_ninja', 'にんじゃ', 'SR', G(40), '忍び寄る影のブロック。', 'ninja', 'junk_cut', 1, 'count', 'おじゃまブロック-1個', ['#37474f', '#ef5350']),
    skin('skin_wizard', 'まほうつかい', 'SR', G(45), '魔法の星がきらめくブロック。', 'wizard', 'clear_bonus', 0.10, 'ratio', 'ライン消去ボーナス+10%', ['#7e57c2', '#ffeb3b']),
    skin('skin_dragon', 'ドラゴン', 'SR', G(55), '炎をまとう竜のうろこブロック。', 'dragon', 'damage_up', 0.12, 'ratio', '対戦ダメージ+12%', ['#ef5350', '#ff9800']),
    skin('skin_pirate', 'かいぞく', 'SR', G(50), '宝箱と金貨の海賊ブロック。', 'flag', 'coin_up', 0.10, 'ratio', '装備中コイン獲得+10%', ['#8d6e63', '#ffeb3b']),
    skin('skin_galaxy', 'ぎんが', 'SSR', G(85), '星雲が渦巻く銀河ブロック。', 'aurora', 'score_up', 0.12, 'ratio', '装備中スコア+12%', ['#311b92', '#ec407a']),
    skin('skin_angel', 'てんし', 'SSR', G(95), '羽と光の輪の天使ブロック。', 'angel', 'revive', 1, 'count', 'ゲームオーバー時に1回復活', ['#ffffff', '#ffeb3b']),
    skin('skin_demon', 'あくま', 'SSR', G(105), '闇と炎の悪魔ブロック。', 'devil', 'damage_up', 0.18, 'ratio', '対戦ダメージ+18%', ['#4a148c', '#ef5350']),
    skin('skin_rainbow', 'にじいろ', 'SSR', G(115), '7色に輝くレインボーブロック。', 'rainbow', 'clear_bonus', 0.20, 'ratio', 'ライン消去ボーナス+20%', ['#ef5350', '#42a5f5']),
    skin('skin_gold', 'きんぴか', 'SSR', G(135), 'まぶしい純金ブロック。', 'crown', 'coin_up', 0.20, 'ratio', '装備中コイン獲得+20%', ['#ffd54f', '#ff9800']),
    skin('skin_crystal', 'クリスタル', 'UR', G(230), '透き通る水晶ブロック。', 'gem', 'score_up', 0.20, 'ratio', '装備中スコア+20%', ['#80deea', '#e1f5fe']),
    skin('skin_phoenix', 'ふしちょう', 'UR', G(270), '炎からよみがえる不死鳥ブロック。', 'flame', 'revive', 1, 'count', 'ゲームオーバー時に1回復活（HPも回復）', ['#ff5722', '#ffeb3b']),
    skin('skin_cosmos', 'うちゅうの王', 'UR', G(320), '宇宙を統べる王のブロック。', 'planet', 'damage_up', 0.30, 'ratio', '対戦ダメージ+30%', ['#1a237e', '#ffd54f']),
    skin('skin_gacha_star', 'ほしくず', 'UR', null, 'ガチャ限定。流れ星のかけら。', 'star', 'gacha_discount', 0.10, 'ratio', 'ガチャ価格-10%', ['#fff59d', '#42a5f5'], { gachaSources: ['gacha_standard', 'gacha_high_rarity', 'gacha_ur3'] }),
    skin('skin_gacha_aurora', 'オーロラ', 'UR', null, 'ガチャ限定。極地の光のカーテン。', 'comet', 'exp_up', 0.25, 'ratio', '装備中経験値+25%', ['#69f0ae', '#7e57c2'], { gachaSources: ['gacha_seasonal', 'gacha_ur3'] }),
    skin('skin_gacha_god', 'かみのブロック', 'UR', null, 'ガチャ限定。神々しく輝く伝説のブロック。', 'sparkle', 'score_up', 0.30, 'ratio', '装備中スコア+30%', ['#ffffff', '#ffd54f'], { gachaSources: ['gacha_high_rarity', 'gacha_ur3'] })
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
    skin_gacha_god:    { fam: 'crystal',  a: '#fff8c8', b: '#ffd54f', glow: 'rgba(255,235,140,.70)' }
  };
  SKINS.forEach(function (s) { s.fx = SKIN_FX[s.id] || SKIN_FX.skin_classic; });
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
    bg('bg_gacha_crystal', 'クリスタル洞窟', 'UR', null, 'ガチャ限定。水晶が輝く洞窟。', 'gem', 'linear-gradient(180deg,#80deea,#4527a0)', true, { gachaSources: ['gacha_seasonal', 'gacha_ur3'] }),
    bg('bg_gacha_heaven', 'てんごく', 'UR', null, 'ガチャ限定。雲の上の天国。', 'cloud', 'linear-gradient(180deg,#ffffff,#fff9c4)', false, { gachaSources: ['gacha_holiday', 'gacha_ur3'] })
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
    title('title_gacha_god_hand', '神の手UR', 'UR', null, 'ガチャ限定。神の手を授かりし者。', '#ef5350', { gachaSources: ['gacha_ur3', 'gacha_high_rarity'] }),
    title('title_gacha_block_god', 'ブロック神', 'UR', null, 'ガチャ限定。ブロックの神そのもの。', '#ffffff', { gachaSources: ['gacha_ur3'] }),
    title('title_gacha_allclear_champ', '全消しの覇者', 'UR', null, 'ガチャ限定。全消しを極めし覇者。', '#26c6da', { gachaSources: ['gacha_weekly', 'gacha_high_rarity'] }),
    title('title_gacha_fate_king', '運命のガチャ王', 'UR', null, 'ガチャ限定。運命すら味方につける王。', '#ab47bc', { gachaSources: ['gacha_high_rarity', 'gacha_ur3'] })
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
    bgm('bgm_gacha_orchestra', '神々のオーケストラ', 'UR', null, 'ガチャ限定。壮大なオーケストラ。', 'music', 96, 'orchestra', { gachaSources: ['gacha_holiday', 'gacha_ur3'] }),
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
    sfx('sfx_gacha_god', '神の音', 'UR', null, 'ガチャ限定。天から響く神の音。', 'sparkle', 'god', { gachaSources: ['gacha_holiday', 'gacha_ur3'] }),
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
    it('icon_gem_cube', 'ジェムキューブ', 'N', C(800), '宝石を削り出した六面体。', { icon: 'cube_gem' }),
    it('icon_crystal_block', 'クリスタルブロック', 'R', C(1200), '透き通る水晶のブロック。', { icon: 'cube_crystal' }),
    it('icon_gold_block', 'ゴールドブロック', 'R', C(1500), '純金を鋳込んだような重厚ブロック。', { icon: 'cube_gold' }),
    it('icon_puzzle_piece', 'パズルピース', 'R', C(1000), 'かみ合うパズルピース。', { icon: 'puzzle' }),
    it('icon_galaxy_drop', 'ギャラクシードロップ', 'SR', G(35), '星雲を閉じ込めた雫型ジェム。', { icon: 'drop_galaxy' }),
    it('icon_crown_block', '王冠ブロック', 'SR', G(50), '王冠を戴いた格上のブロック。', { icon: 'cube_crown' }),
    it('icon_prism_block', 'プリズムブロック', 'SSR', G(85), '光を七色に分ける虹彩キューブ。', { icon: 'cube_prism' }),
    it('icon_obsidian_block', '黒曜ブロック', 'SSR', G(95), '黒曜石の鋭いエッジが光る。', { icon: 'cube_obsidian' }),
    it('icon_star_block', 'スターブロック', 'UR', null, 'ガチャ限定。星を宿した伝説のブロック。', { icon: 'block_star', gachaSources: ['gacha_ur3', 'gacha_high_rarity'] }),
    it('icon_rainbow_shard', 'レインボーシャード', 'UR', null, 'ガチャ限定。虹色に砕けたかけら。', { icon: 'shard_rainbow', gachaSources: ['gacha_weekend', 'gacha_high_rarity'] }),
    it('icon_diamond_gem', 'ダイヤモンドジェム', 'R', C(1300), 'カットがきれいな透明の宝石。', { icon: 'gem_diamond' }),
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
    it('icon_planet_ring', 'リングプラネット', 'SSR', G(92), '輪を持つ星のアイコン。', { icon: 'planet_ring' })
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
    frameLike('frame_gacha_space', 'うちゅう', 'UR', null, 'ガチャ限定。星雲のフレーム。', 'aurora', '#7e57c2', '4px solid #7e57c2', { gachaSources: ['gacha_seasonal', 'gacha_ur3'], gradient: 'radial-gradient(circle at 40% 30%,#311b92,#0a0524)', glow: '#b388ff', fxClass: 'fx-aurora' }),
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
    frameLike('frame_gacha_eclipse', 'エクリプス', 'UR', null, 'ガチャ限定。日食の輪が輝く最高級フレーム。', 'sun', '#ffb300', '5px solid #ffb300', { gachaSources: ['gacha_high_rarity', 'gacha_ur3'], gradient: 'radial-gradient(circle at 50% 50%,#000 30%,#ffb300 33%,#ff5722 46%,#1a0b00 82%)', glow: '#ffb300', fxClass: 'fx-gold' })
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
    plate('plate_gacha_prism', 'プリズム', 'UR', null, 'ガチャ限定。光を分ける虹色のプレート。', 'prism', 'linear-gradient(90deg,#7df0ff,#b388ff,#ff80ab,#ffe066)', { gachaSources: ['gacha_standard', 'gacha_high_rarity'] })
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
    effectItem('effect_gacha_rainbow_blast', 'にじの爆発', 'UR', null, 'ガチャ限定。虹色の大爆発。', 'rainbow', 'rainbow_blast', ['#ff5252', '#ffeb3b', '#66bb6a', '#42a5f5', '#b388ff', '#ec407a'], { gachaSources: ['gacha_weekend', 'gacha_ur3'] }),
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
    frameLike('boardframe_gacha_crystal', 'クリスタル', 'UR', null, 'ガチャ限定。水晶の盤面フレーム。', 'gem', '#80deea', '6px solid #b2ebf2', { gachaSources: ['gacha_seasonal', 'gacha_ur3'], gradient: 'linear-gradient(160deg,#e0ffff,#4dd0e1)', glow: '#b2ebf2', fxClass: 'fx-ice' }),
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
    item('item_paint', '色変えペイント', 'SR', C(2800), 'ピースの色をランダムな色に変える。', 'palette', ['solo', 'stage', 'timeattack']),
    item('item_score_drink', 'スコア2倍ドリンク', 'SSR', G(75), '30秒間スコアが2倍になる。', 'drink', ['solo', 'stage', 'timeattack']),
    item('item_golden_shield', '黄金のシールド', 'UR', null, 'ガチャ限定。おじゃまを完全に防ぐ黄金の盾。', 'shield', ['cpu', 'online'], { gachaSources: ['gacha_standard', 'gacha_high_rarity', 'gacha_ur3'] })
  ];

  // ---------- カタログ一覧メタデータ（ショップタブ用） ----------
  var CATALOGS = [
    { kind: 'skin', key: 'SKINS', label: 'スキン', icon: 'brick', items: SKINS },
    { kind: 'background', key: 'BACKGROUNDS', label: '背景', icon: 'image', items: BACKGROUNDS },
    { kind: 'title', key: 'TITLES', label: '称号', icon: 'tag', items: TITLES },
    { kind: 'font', key: 'FONTS', label: 'フォント', icon: 'font', items: FONTS },
    { kind: 'bgm', key: 'BGMS', label: 'BGM', icon: 'music', items: BGMS },
    { kind: 'sfx', key: 'SFXS', label: '効果音', icon: 'sound', items: SFXS },
    { kind: 'icon', key: 'ICONS', label: 'アイコン', icon: 'cube_classic', items: ICONS },
    { kind: 'frame', key: 'FRAMES', label: 'フレーム', icon: 'frame', items: FRAMES },
    { kind: 'nameplate', key: 'NAMEPLATES', label: 'ネームプレート', icon: 'tag', items: NAMEPLATES },
    { kind: 'effect', key: 'EFFECTS', label: 'エフェクト', icon: 'sparkle', items: EFFECTS },
    { kind: 'boardframe', key: 'BOARDFRAMES', label: '盤面フレーム', icon: 'board', items: BOARDFRAMES },
    { kind: 'item', key: 'ITEMS', label: 'アイテム', icon: 'backpack', items: ITEMS }
  ];
  var CATALOG_BY_KIND = {};
  CATALOGS.forEach(function (cat) {
    CATALOG_BY_KIND[cat.kind] = cat;
    CATALOG_BY_KIND[cat.key] = cat;
    CATALOG_BY_KIND[cat.kind + 's'] = cat;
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

  // ---------- 日替わりセット 50種 ----------
  // contents: {kind:'coin'|'gem'|'item'|'skin'|..., id?, amount?}
  // 購入可能なカタログ品だけを中身にする（ガチャ限定品はセットに入れない）。
  function purchasable(cat) { return cat.items.filter(function (x) { return x.price !== null; }); }
  var SET_PRICE = { N: C(1200), R: C(2800), SR: G(65), SSR: G(130), UR: G(260) };
  var SET_COIN = { N: 1500, R: 4000, SR: 9000, SSR: 18000, UR: 35000 };
  var SET_GEM = { N: 0, R: 5, SR: 20, SSR: 45, UR: 90 };
  var SET_DEFS = [
    ['set_dopagaki', 'ドパガキセット！', 'SSR', 'ドーパミン全開！派手な演出と大量コインで脳汁ブシャー！'],
    ['set_kawaii', 'かわいいセット', 'SR', 'かわいいものでそろえた癒しのセット。'],
    ['set_beginner', '初心者セット！', 'N', '始めたばかりの人にぴったりのお得セット。'],
    ['set_oshare', 'おしゃれセット！', 'SR', 'センスが光るおしゃれアイテム詰め合わせ。'],
    ['set_iyashi', 'いやしセット！', 'R', 'ほっとする癒しアイテムのセット。'],
    ['set_stage', 'ステージ攻略セット！', 'SR', '300ステージ攻略を助けるアイテム入り。'],
    ['set_coin_dossari', 'コインどっさりセット！', 'R', 'コインがどっさり入ったお得セット。'],
    ['set_weekend', '週末ぶっ飛びセット！', 'SSR', '週末はぶっ飛んで遊ぼう！豪華セット。'],
    ['set_versus', '対戦ガチセット！', 'SSR', '対戦で勝ちたい人のためのガチセット。'],
    ['set_gacha', 'ガチャ回し放題セット！', 'UR', 'ジェムたっぷり、ガチャを回しまくれ！'],
    ['set_score', 'スコア爆上げセット！', 'SSR', 'スコアが爆上がりするアイテム入り。'],
    ['set_kakkoii', 'かっこいいセット！', 'SR', 'クールでかっこいいアイテム詰め合わせ。'],
    ['set_title', '称号セット！', 'SR', '自慢できる称号が入ったセット。'],
    ['set_gem_dossari', 'ジェムどっさりセット！', 'UR', 'ジェムがどっさりの超お得セット。'],
    ['set_item_mori', 'アイテム盛りだくさんセット！', 'R', '便利アイテムが盛りだくさん。'],
    ['set_skin', 'スキン大集合セット！', 'SR', '人気スキンが入ったセット。'],
    ['set_bg', '背景チェンジセット！', 'R', '気分を変える背景アイテム入り。'],
    ['set_music', '音楽セット！', 'SR', 'BGMと効果音の音楽セット。'],
    ['set_font', 'フォントセット！', 'R', '文字の見た目を変えるフォント入り。'],
    ['set_icon', 'アイコンセット！', 'N', 'プロフィールを飾るアイコン入り。'],
    ['set_frame', 'フレームセット！', 'R', 'アイコンを飾るフレーム入り。'],
    ['set_effect', 'エフェクトセット！', 'SR', '派手な演出エフェクト入り。'],
    ['set_board', '盤面セット！', 'R', '盤面まわりをおしゃれに。'],
    ['set_nameplate', 'ネームプレートセット！', 'R', '名前をかっこよく飾ろう。'],
    ['set_kirakira', 'キラキラセット！', 'SSR', 'キラキラ輝くアイテム詰め合わせ。'],
    ['set_uchuu', '宇宙セット！', 'SSR', '宇宙テーマのアイテムセット。'],
    ['set_umi', '海セット！', 'R', '海テーマのさわやかセット。'],
    ['set_mori', '森セット！', 'N', '森テーマのほのぼのセット。'],
    ['set_sakura', '桜セット！', 'SR', '春爛漫、桜テーマのセット。'],
    ['set_yuki', '雪セット！', 'R', '冬の雪テーマセット。'],
    ['set_honoo', '炎セット！', 'SR', '燃える炎テーマのセット。'],
    ['set_koori', '氷セット！', 'SR', '凍てつく氷テーマのセット。'],
    ['set_niji', '虹セット！', 'SSR', '虹色に輝くセット。'],
    ['set_kinpika', '金ぴかセット', 'UR', '金ぴかの豪華絢爛セット。'],
    ['set_neko', 'ねこセット！', 'R', 'ねこ好きのためのセット。'],
    ['set_panda', 'ぱんだセット！', 'R', 'ぱんだづくしのセット。'],
    ['set_dragon', 'ドラゴンセット！', 'SSR', 'ドラゴンの力を手に入れろ。'],
    ['set_ninja', '忍者セット！', 'SR', '忍びのアイテムセット。'],
    ['set_mahou', '魔法セット！', 'SR', '魔法使い気分のセット。'],
    ['set_kaizoku', '海賊セット！', 'SR', 'お宝ざくざく海賊セット。'],
    ['set_robot', 'ロボットセット！', 'R', 'メカメカしいロボットセット。'],
    ['set_tenshi', '天使セット！', 'SSR', '天使の羽が舞うセット。'],
    ['set_akuma', '悪魔セット！', 'SSR', '悪魔のささやきセット。'],
    ['set_matsuri', 'お祭りセット！', 'SR', 'お祭り騒ぎの楽しいセット。'],
    ['set_boss', 'ボス討伐セット！', 'UR', '強いCPU・ボス戦に挑むためのセット。'],
    ['set_speed', 'スピードセット！', 'R', 'タイムアタック向けスピードセット。'],
    ['set_combo', 'コンボセット！', 'SR', 'コンボを伸ばすためのセット。'],
    ['set_allclear', '全消しセット！', 'SSR', '全消しを狙う人のためのセット。'],
    ['set_ouja', '皇帝セット', 'UR', '王者の風格、最高級セット。'],
    ['set_legend', '伝説セット！', 'UR', '伝説級のアイテムが詰まったセット。']
  ];
  var SETS = SET_DEFS.map(function (def, idx) {
    var id = def[0], name = def[1], rarity = def[2], desc = def[3];
    var contents;
    if (id === 'set_dopagaki') {
      contents = [
        { kind: 'coin', amount: 20000 }, { kind: 'gem', amount: 50 },
        { kind: 'item', id: 'item_bomb', amount: 5 }, { kind: 'item', id: 'item_score_drink', amount: 3 },
        { kind: 'effect', id: 'effect_confetti' }, { kind: 'sfx', id: 'sfx_explosion' }
      ];
    } else if (id === 'set_kawaii') {
      contents = [
        { kind: 'coin', amount: 6000 }, { kind: 'gem', amount: 15 },
        { kind: 'skin', id: 'skin_cat' }, { kind: 'background', id: 'bg_sakura' },
        { kind: 'icon', id: 'icon_gem_cube' }, { kind: 'item', id: 'item_hammer', amount: 3 }
      ];
    } else if (id === 'set_beginner') {
      contents = [
        { kind: 'coin', amount: 3000 }, { kind: 'gem', amount: 10 },
        { kind: 'item', id: 'item_hammer', amount: 3 }, { kind: 'item', id: 'item_shuffle', amount: 2 },
        { kind: 'title', id: 'title_beginner' }
      ];
    } else {
      // テーマに合わせてカタログを回しながら中身を決める（実在IDのみ）
      var kindsCycle = ['skin', 'background', 'title', 'font', 'bgm', 'sfx', 'icon', 'frame', 'nameplate', 'effect', 'boardframe'];
      var kind1 = kindsCycle[idx % kindsCycle.length];
      var kind2 = kindsCycle[(idx + 5) % kindsCycle.length];
      var pool1 = purchasable(CATALOG_BY_KIND[kind1]);
      var pool2 = purchasable(CATALOG_BY_KIND[kind2]);
      var itemPool = purchasable(CATALOG_BY_KIND.item);
      contents = [{ kind: 'coin', amount: SET_COIN[rarity] }];
      if (SET_GEM[rarity] > 0) contents.push({ kind: 'gem', amount: SET_GEM[rarity] });
      contents.push({ kind: kind1, id: pool1[(idx * 3) % pool1.length].id });
      contents.push({ kind: kind2, id: pool2[(idx * 7 + 1) % pool2.length].id });
      contents.push({ kind: 'item', id: itemPool[idx % itemPool.length].id, amount: 2 + (idx % 4) });
      if (RARITY_ORDER[rarity] >= RARITY_ORDER.SR) {
        contents.push({ kind: 'item', id: itemPool[(idx + 3) % itemPool.length].id, amount: 2 });
      }
    }
    contents.forEach(function (c) { if (c.id && c.amount === undefined) c.amount = 1; });
    return { id: id, name: name, rarity: rarity, price: SET_PRICE[rarity], gachaOnly: false, desc: desc, contents: contents };
  });

  // ---------- CPUキャラ 100人 ----------
  // よわい5・かんたん5・ふつう25・つよい25・げきつよ20・鬼13・不可能7。
  // No.が上がるほど速く・上手くなり、報酬も増える。
  var CPU_NAMES = [
    'ぴよまる','もちまる','ぷにまる','ころまる','ふわまる',
    'まるまる','ねむまる','ちびまる','ほのまる','ゆきまる',
    'ブロック見習い','まちの職人','元気な小学生','放課後プレイヤー','近所のお兄さん',
    'ゲーム好きOL','休日のお父さん','部活帰りの高校生','カフェ店員','配達員タロウ',
    'ブロック部員','パズル好き主婦','電車通勤マン','週末ゲーマー','町内会チャンピオン',
    'そろばん名人','将棋クラブ員','囲碁おじいちゃん','スマホマスター','ブロック先生',
    '塾の講師','図書館司書','パン屋のおばちゃん','八百屋の大将','クラスの一番',
    'ブロック騎士','ライン消しの達人','コンボマスター','全消し職人','盤面の魔術師',
    'スピードスター','冷静な戦略家','読みの天才','ブロック剣士','パズル王子の弟',
    '全国大会出場者','ランキング常連','プロゲーマー見習い','eスポーツ選手','ブロック博士',
    '数学の天才','チェスマスター','プロ棋士','AI研究者','天才プログラマー',
    'ブロック忍者','影の実力者','無敗の挑戦者','鉄壁の守護者','攻撃の鬼才',
    'ほのおザウルス','こおりザウルス','いかずちザウルス','どくザウルス','いわザウルス',
    'うみザウルス','そらザウルス','もりザウルス','すなザウルス','ゆきザウルス',
    'やみザウルス','ひかりザウルス','ほしザウルス','つきザウルス','たいようザウルス',
    'あらしザウルス','じしんザウルス','かざんザウルス','こんとんザウルス','かみなりザウルス',
    'ピヨゴッド','もちゴッド','ぷにゴッド','ころゴッド','ふわゴッド',
    'まるゴッド','ねむゴッド','ちびゴッド','ほのゴッド','ゆきゴッド',
    'ほのおゴッド','こおりゴッド','やみゴッド',
    '絶対神ピヨ','絶対神もち','絶対神ぷに','絶対神ころ','絶対神ふわ','絶対神まる','絶対神ブラスト∞'
  ];
  var CPU_ICONS = [
    'cube_classic','cube_gem','cube_gold','cube_crystal','three_blocks','cube_prism','moon','star','sun','snow',
    'brick','hammer','backpack','gamepad','people','drink','people','bolt','drink','cart',
    'puzzle','heart','map','gamepad','trophy','chart','puzzle','people','gamepad','book',
    'book','book','candy','leaf','medal','swords','target','flame','sparkle','wizard',
    'star','bulb','bulb','sword','crown','medal','chart','headphone','trophy','book',
    'chart','puzzle','puzzle','robot','gear','ninja','moon','flame','shield','bolt',
    'dragon','dragon','dragon','dragon','dragon','dragon','dragon','dragon','dragon','dragon',
    'dragon','dragon','dragon','dragon','dragon','dragon','dragon','dragon','dragon','bomb',
    'flame','devil','bomb','flame','devil','sparkle','moon','star','sun','snow','flame','ice','devil',
    'crown','crown','crown','crown','crown','crown','sparkle'
  ];
  var CPU_QUOTES = {
    'よわい': ['ゆっくりやろうね〜','てかげんしてね…？','ブロックって、こう置くのかな？','勝てるかな…どきどき','のんびりいこうよ〜'],
    'かんたん': ['勝てるかな…どきどき','ちょっとだけ本気出すよ','ライン消えたらうれしいな','まだまだ練習中だよ','がんばるぞー！'],
    'ふつう': ['いい勝負にしよう！','盤面をよく見てね','コンボが決まると気持ちいい！','油断すると負けるよ','ここからが本番だ！'],
    'つよい': ['読みは完璧だ。','コンボの流れは止められない。','盤面はもう支配した。','一手のミスが命取りだよ。','本気で来い！'],
    'げきつよ': ['おじゃまの雨を降らせる…','逃げ場はないぞ。','圧倒的な力を見せよう。','HPが溶けていく…','覚悟はいいか？'],
    '鬼': ['一瞬の隙が命取りだ。','容赦はしない。','HPが溶ける音が聞こえるか？','絶望を味わえ。','鬼の本気を見せてやる。'],
    '不可能': ['勝つ未来は存在しない。','運命はもう決まっている。','不可能を前にひざまずけ。','全ては計算済みだ。','絶対の前では無力だ。']
  };
  function cpuTier(level) {
    if (level <= 5) return 'よわい';
    if (level <= 10) return 'かんたん';
    if (level <= 35) return 'ふつう';
    if (level <= 60) return 'つよい';
    if (level <= 80) return 'げきつよ';
    if (level <= 93) return '鬼';
    return '不可能';
  }
  function cpuInterp(level, points) {
    for (var i = 1; i < points.length; i++) {
      if (level <= points[i][0]) {
        var a = points[i - 1], b = points[i];
        return a[1] + (b[1] - a[1]) * (level - a[0]) / (b[0] - a[0]);
      }
    }
    return points[points.length - 1][1];
  }
  var CPU_CHARS = CPU_NAMES.map(function (name, i) {
    var level = i + 1;
    var tier = cpuTier(level);
    var sec = cpuInterp(level, [[1,4.38],[3,4.21],[4,4.15],[5,4.07],[6,3.98],[35,2.55],[60,1.55],[80,0.92],[81,0.90],[82,0.89],[83,0.87],[84,0.85],[85,0.83],[93,0.55],[100,0.32]]);
    var coin = Math.round(cpuInterp(level, [[1,58],[3,86],[4,100],[5,113],[6,127],[35,620],[60,1120],[80,1660],[81,1688],[82,1715],[83,1743],[84,1772],[85,1800],[93,2050],[100,2400]]));
    var gem = level < 25 ? 0 : Math.floor((level - 4) / 9) + 1;
    var quotes = CPU_QUOTES[tier];
    return {
      id: 'cpu_' + level,
      no: level,
      name: name,
      icon: CPU_ICONS[i] || 'robot',
      tier: tier,
      level: level,
      strength: level,
      speed: Math.round(sec * 1000),
      speedSec: Math.round(sec * 100) / 100,
      skill: Math.round((0.08 + Math.pow((level - 1) / 99, 1.15) * 0.915) * 1000) / 1000,
      quote: ({3:'ゆっくりやろうね〜',4:'てかげんしてね…？',5:'ブロックって、こう置くのかな？',6:'勝てるかな…どきどき',80:'おじゃまの雨を降らせる…',81:'一瞬の隙が命取りだ。',82:'容赦はしない。',83:'HPが溶ける音が聞こえるか？',84:'一瞬の隙が命取りだ。',85:'容赦はしない。'}[level] || quotes[i % quotes.length]),
      reward: { coin: coin, gem: gem },
      desc: tier + 'レベルのCPU（強さ' + level + '）'
    };
  });
  var CPU_TIERS = ['よわい', 'かんたん', 'ふつう', 'つよい', 'げきつよ', '鬼', '不可能'];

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
    var goalValue;
    if (goalType === 'score') goalValue = 400 + sn * 60 + (isBoss ? 3000 : 0);
    else if (goalType === 'lines') goalValue = 4 + Math.floor(sn / 6);
    else goalValue = 2 + Math.floor(sn / 25);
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
      reward: {
        coin: 150 + sn * 12 + (isBoss ? 2000 : 0),
        gem: isBoss ? 15 + world * 2 : (sn % 10 === 0 ? 3 : 0)
      }
    });
  }
  var WORLDS = WORLD_NAMES.map(function (name, i) {
    return { world: i + 1, name: name, icon: WORLD_ICONS[i], stageFrom: i * 30 + 1, stageTo: i * 30 + 30 };
  });

  // ---------- ミッション＆実績 ----------
  // metric は固定セット。daily=毎日5個抽選する候補プール、weekly=毎週15個（月曜リセット）。
  var METRICS = {
    placements:      { label: 'ブロック配置', unit: '個', daily: [30, 80], weekly: [300, 800], ach: [10, 50, 100, 300, 500, 1000, 2000, 3500, 5000, 8000, 12000, 20000, 30000] },
    lines:           { label: 'ライン消去', unit: 'ライン', daily: [5, 12], weekly: [50, 120], ach: [5, 20, 50, 100, 200, 400, 700, 1000, 1500, 2500, 4000, 7000, 10000] },
    combo_max:       { label: '最大コンボ', unit: 'コンボ', daily: [3, 5], weekly: [6, 8], ach: [2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 18, 22, 30] },
    allclear:        { label: '全消し', unit: '回', daily: [1, 2], weekly: [5, 10], ach: [1, 3, 5, 10, 20, 35, 50, 80, 120, 200, 300, 500, 800] },
    score_total:     { label: '累計スコア', unit: '点', daily: [3000, 8000], weekly: [30000, 80000], ach: [1000, 5000, 10000, 30000, 60000, 100000, 200000, 400000, 700000, 1000000, 2000000, 5000000, 10000000] },
    solo_games:      { label: 'ソロプレイ', unit: '回', daily: [1, 3], weekly: [10, 20], ach: [1, 5, 10, 25, 50, 100, 150, 250, 400, 600, 900, 1400, 2000] },
    cpu_wins:        { label: 'CPU対戦勝利', unit: '勝', daily: [1, 3], weekly: [8, 15], ach: [1, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800, 1200] },
    online_wins:     { label: 'オンライン勝利', unit: '勝', daily: [1, 2], weekly: [5, 10], ach: [1, 3, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800] },
    local_games:     { label: 'ローカル対戦', unit: '回', daily: [1, 2], weekly: [5, 10], ach: [1, 3, 5, 10, 20, 35, 50, 80, 120, 180, 260, 380, 550] },
    stage_clears:    { label: 'ステージクリア', unit: 'ステージ', daily: [2, 5], weekly: [15, 30], ach: [1, 5, 10, 30, 60, 100, 150, 200, 250, 300, 350, 400, 450] },
    gacha_pulls:     { label: 'ガチャ', unit: '連', daily: [1, 10], weekly: [10, 30], ach: [1, 10, 30, 50, 100, 200, 350, 500, 800, 1200, 1800, 2600, 4000] },
    coins_earned:    { label: 'コイン獲得', unit: 'コイン', daily: [500, 1500], weekly: [5000, 12000], ach: [500, 2000, 5000, 15000, 30000, 60000, 100000, 180000, 300000, 500000, 800000, 1500000, 3000000] },
    items_used:      { label: 'アイテム使用', unit: '個', daily: [1, 3], weekly: [8, 15], ach: [1, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800, 1200] },
    login_days:      { label: 'ログイン', unit: '日', daily: [1, 1], weekly: [3, 5], ach: [1, 3, 7, 14, 30, 50, 80, 120, 180, 250, 365, 500, 730] },
    level:           { label: 'プレイヤーレベル', unit: 'レベル', daily: [5, 10], weekly: [10, 20], ach: [2, 5, 10, 15, 20, 30, 40, 50, 65, 80, 100, 130, 200] },
    best_score:      { label: 'ベストスコア', unit: '点', daily: [2000, 5000], weekly: [8000, 15000], ach: [1000, 3000, 5000, 8000, 12000, 18000, 25000, 35000, 50000, 75000, 100000, 150000, 250000] },
    timeattack_games:{ label: 'タイムアタック', unit: '回', daily: [1, 3], weekly: [8, 15], ach: [1, 5, 10, 25, 50, 80, 120, 180, 260, 380, 550, 800, 1200] },
    junk_sent:       { label: 'おじゃま送信', unit: '個', daily: [5, 15], weekly: [50, 120], ach: [10, 50, 100, 250, 500, 900, 1500, 2400, 3600, 5500, 8000, 12000, 20000] },
    damage_dealt:    { label: '対戦ダメージ', unit: 'ダメージ', daily: [50, 150], weekly: [500, 1200], ach: [100, 500, 1000, 2500, 5000, 9000, 15000, 24000, 36000, 55000, 80000, 120000, 200000] }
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
        pool.push({
          id: kind + '_' + metric + '_' + target,
          name: m.label + (big ? 'をたくさん達成！' : 'に挑戦！'),
          desc: missionDesc(metric, target),
          target: target,
          metric: metric,
          reward: kind === 'daily'
            ? { coin: big ? 600 : 250, gem: big ? 3 : 1 }
            : { coin: big ? 3000 : 1500, gem: big ? 15 : 8 }
        });
      });
    });
    // 追加の特別ミッションで候補を増やす
    var extra = kind === 'daily' ? [
      ['placements', 120], ['lines', 20], ['allclear', 3], ['score_total', 15000],
      ['cpu_wins', 5], ['stage_clears', 8], ['coins_earned', 3000], ['damage_dealt', 300]
    ] : [
      ['placements', 1500], ['lines', 200], ['allclear', 20], ['score_total', 150000],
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
        reward: kind === 'daily' ? { coin: 1000, gem: 5 } : { coin: 6000, gem: 30 }
      });
    });
    return pool;
  }
  var DAILY_MISSIONS = buildMissionPool('daily');   // 候補45個（毎日5個抽選）
  var WEEKLY_MISSIONS = buildMissionPool('weekly'); // 候補46個（毎週15個、月曜リセット）
  var MISSIONS = {
    daily: DAILY_MISSIONS,
    weekly: WEEKLY_MISSIONS,
    dailyCount: 5,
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
          coin: 100 * (ti + 1) * (ti + 1),
          gem: ti < 4 ? 0 : (ti - 3) * 5
        }
      });
    });
  }); // 19指標 × 13段階 = 247個

  // ---------- ガチャ 11種 ----------
  // rates は合計100（%）。全体にUR/SR抑えめ。デイリーはUR0。
  // 10連のSR以上確定枠: SR90/SSR9/UR1（デイリーだけUR0なので SR91/SSR9/UR0）。
  // 天井50連。cost は原則1回分（costType:'single'）。UR3確定と無料系は束価格。
  var GUARANTEED_SLOT = { N: 0, R: 0, SR: 90, SSR: 9, UR: 1 };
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
    var ur = Math.round((0.5 + t * 2.5) * 10) / 10;
    var ssr = Math.round((3 + t * 7) * 10) / 10;
    var sr = Math.round((14.5 + t * 13.5) * 10) / 10;
    var r = Math.round((38 - t * 3) * 10) / 10;
    var n = Math.round((100 - ur - ssr - sr - r) * 10) / 10;
    return { N: n, R: r, SR: sr, SSR: ssr, UR: ur };
  }
  var GACHA_BANNERS = [
    banner({
      id: 'gacha_daily', name: 'デイリーガチャ', icon: 'sun',
      desc: '毎日1回だけ引けるお得な10連！SR以上1個確定、URは出ないけどSSRは出るよ。',
      availability: { type: 'always' }, costType: 'ten', pulls: 10, cost: { coin: 300, gem: 0 },
      rates: { N: 45, R: 38, SR: 14, SSR: 3, UR: 0 },
      guaranteedSlotRates: { N: 0, R: 0, SR: 91, SSR: 9, UR: 0 },
      pickup: pickup([['skin', 'skin_candy'], ['skin', 'skin_soda'], ['skin', 'skin_sunset']])
    }),
    banner({
      id: 'gacha_weekly', name: 'ウィークリーガチャ', icon: 'calendar',
      desc: '週に1回だけ引ける特別な10連！SR以上1個確定で、デイリーより豪華だよ。',
      availability: { type: 'always' }, costType: 'ten', pulls: 10, cost: { coin: 0, gem: 60 },
      rates: { N: 45, R: 38, SR: 14, SSR: 0, UR: 3 },
      pickup: pickup([['skin', 'skin_sakura'], ['skin', 'skin_cat'], ['skin', 'skin_panda']])
    }),
    banner({
      id: 'gacha_weekend', name: '土日限定ガチャ', icon: 'gift',
      desc: '土日だけ開催！週末はガチャ日和。10連でSR以上1個確定だよ。',
      availability: { type: 'weekend', weekdays: [0, 6] }, costType: 'ten', pulls: 10, cost: { coin: 700, gem: 0 },
      rates: { N: 35, R: 40, SR: 19, SSR: 6, UR: 0 },
      pickup: pickup([['skin', 'skin_rainbow'], ['skin', 'skin_sunset'], ['skin', 'skin_ocean']])
    }),
    banner({
      id: 'gacha_holiday', name: '祝日限定ガチャ', icon: 'flag',
      desc: '祝日だけの特別ガチャ。URも出る！10連でSR以上1個確定だよ。',
      availability: { type: 'holiday' }, costType: 'ten', pulls: 10, cost: { coin: 0, gem: 80 },
      rates: { N: 30, R: 38, SR: 22, SSR: 8, UR: 2 },
      pickup: pickup([['skin', 'skin_gold'], ['skin', 'skin_angel'], ['skin', 'skin_pirate']])
    }),
    banner({
      id: 'gacha_seasonal', name: '冬の雪ガチャ', icon: 'snow',
      desc: '冬だけの雪景色ピックアップ！UR1.5%、10連でSR以上1個確定だよ。',
      availability: { type: 'season', seasons: ['spring', 'summer', 'autumn', 'winter'] },
      costType: 'ten', pulls: 10, cost: { coin: 0, gem: 80 },
      rates: { N: 42, R: 38, SR: 12, SSR: 6.5, UR: 1.5 },
      pickup: pickup([['skin', 'skin_gacha_aurora'], ['skin', 'skin_crystal'], ['skin', 'skin_phoenix']])
    }),
    banner({
      id: 'gacha_standard', name: '通常ガチャ', icon: 'dice',
      desc: 'いつでも引ける基本のガチャ。10連はSR以上1個確定だよ！',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 100, gem: 0 },
      rates: { N: 55, R: 32, SR: 10, SSR: 2.5, UR: 0.5 },
      pickup: pickup([['skin', 'skin_dragon'], ['skin', 'skin_wizard'], ['skin', 'skin_ninja']])
    }),
    banner({
      id: 'gacha_high_rarity', name: '高レアガチャ', icon: 'gem',
      desc: 'SR以上が出やすい高レア特化ガチャ。UR3%！10連はSR以上1個確定だよ。',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 0, gem: 10 },
      rates: { N: 10, R: 35, SR: 38, SSR: 14, UR: 3 },
      pickup: pickup([['skin', 'skin_crystal'], ['skin', 'skin_gacha_god'], ['skin', 'skin_rainbow']])
    }),
    banner({
      id: 'gacha_ur3', name: 'UR3つ確定ガチャ', icon: 'crown',
      desc: '10連でURが3つ確定！コイン3000＋ジェム100。',
      availability: { type: 'always' }, costType: 'ten', pulls: 10, guaranteedUR: 3,
      cost: { coin: 3000, gem: 100 },
      rates: { N: 20, R: 35, SR: 30, SSR: 12, UR: 3 },
      pickup: pickup([['skin', 'skin_cosmos'], ['skin', 'skin_gacha_star'], ['skin', 'skin_gacha_aurora']])
    }),
    banner({
      id: 'gacha_daily_mission', name: 'デイリーミッション全クリアガチャ', icon: 'check',
      desc: 'デイリーミッションを全部クリアすると、無料で10連が引けるごほうびガチャ！',
      availability: { type: 'mission', condition: 'daily_missions_cleared' },
      costType: 'free', pulls: 10, cost: { coin: 0, gem: 0 }, free: true,
      rates: { N: 35, R: 40, SR: 19, SSR: 6, UR: 0 },
      pickup: pickup([['skin', 'skin_cat'], ['skin', 'skin_panda'], ['skin', 'skin_robot']])
    }),
    banner({
      id: 'gacha_weekly_mission', name: 'ウィークリーミッション全クリアガチャ', icon: 'medal',
      desc: 'ウィークリーミッションを全部クリアすると、無料で10連が引けるごほうびガチャ！',
      availability: { type: 'mission', condition: 'weekly_missions_cleared' },
      costType: 'free', pulls: 10, cost: { coin: 0, gem: 0 }, free: true,
      rates: { N: 25, R: 38, SR: 26, SSR: 11, UR: 0 },
      pickup: pickup([['skin', 'skin_galaxy'], ['skin', 'skin_demon'], ['skin', 'skin_phoenix']])
    }),
    banner({
      id: 'gacha_level', name: 'レベルガチャ', icon: 'chart',
      desc: 'キミのレベルに合わせてレア率が上がるガチャ！レベルが上がるほど豪華になるよ。',
      availability: { type: 'always' }, costType: 'single', cost: { coin: 100, gem: 0 },
      rates: gachaRatesForLevel(1),
      ratesForLevel: gachaRatesForLevel,
      pickup: pickup([['skin', 'skin_phoenix'], ['skin', 'skin_galaxy'], ['skin', 'skin_gacha_god']])
    })
  ];

  // 季節ガチャは季節で名前・ピックアップが変わる
  (function () {
    var _m = new Date().getMonth() + 1; var season = _m >= 3 && _m <= 5 ? 'spring' : _m >= 6 && _m <= 8 ? 'summer' : _m >= 9 && _m <= 11 ? 'autumn' : 'winter';
    var names = { spring: '春の桜ガチャ', summer: '夏の海ガチャ', autumn: '秋の森ガチャ', winter: '冬の雪ガチャ' };
    var icons = { spring: 'flower', summer: 'beach', autumn: 'leaf', winter: 'snow' };
    var descs = {
      spring: '春だけの桜ピックアップ！UR1.5%、10連でSR以上1個確定だよ。',
      summer: '夏だけの海ピックアップ！UR1.5%、10連でSR以上1個確定だよ。',
      autumn: '秋だけの森ピックアップ！UR1.5%、10連でSR以上1個確定だよ。',
      winter: '冬だけの雪景色ピックアップ！UR1.5%、10連でSR以上1個確定だよ。'
    };
    var pickups = {
      spring: [['skin','skin_sakura'],['skin','skin_candy'],['skin','skin_angel']],
      summer: [['skin','skin_ocean'],['skin','skin_rainbow'],['skin','skin_soda']],
      autumn: [['skin','skin_forest'],['skin','skin_sunset'],['skin','skin_dragon']],
      winter: [['skin','skin_gacha_aurora'],['skin','skin_crystal'],['skin','skin_phoenix']]
    };
    GACHA_BANNERS.forEach(function (b) {
      if (b.id !== 'gacha_seasonal') return;
      b.name = names[season]; b.icon = icons[season]; b.desc = descs[season];
      b.pickup = pickup(pickups[season]);
      b.pickupIds = b.pickup.map(function (p) { return p.id; });
    });
  })();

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

  // ---------- 今日は何の日（366日） ----------
  // 日本の記念日データ。日付ごとに「今日は何の日」を持ち、
  // そこから毎日のイベント（名前・説明・ボーナス）を作る。
  // cat: テーマ（noodle/sweet/food/drink/animal/sport/game/tech/culture/love/
  //      health/money/home/travel/fashion/school/work/weather/nature/ceremony）
  var KINENBI = {
  '01-01': { names: ['元日', '初日の出'], cat: 'ceremony' },
  '01-02': { names: ['月ロケットの日', '初夢の日'], cat: 'tech' },
  '01-03': { names: ['くるみパンの日', 'ひとみの日'], cat: 'food' },
  '01-04': { names: ['みたらしだんごの日', '世界点字デー'], cat: 'sweet' },
  '01-05': { names: ['囲碁の日', 'ホームセキュリティの日'], cat: 'game' },
  '01-06': { names: ['ケーキの日', 'カラーの日'], cat: 'sweet' },
  '01-07': { names: ['七草の日', '春の七草'], cat: 'ceremony' },
  '01-08': { names: ['平成スタートの日', '大戸屋・定食の日'], cat: 'ceremony' },
  '01-09': { names: ['風邪の日', 'えのすいクラゲの日'], cat: 'weather' },
  '01-10': { names: ['コッペパンの日', '110番の日'], cat: 'food' },
  '01-11': { names: ['鏡開き', 'めんの日'], cat: 'ceremony' },
  '01-12': { names: ['スキーの日', '桜島の日'], cat: 'sport' },
  '01-13': { names: ['お父さんの日', '咸臨丸出航記念日'], cat: 'love' },
  '01-14': { names: ['愛と希望と勇気の日', '尖閣諸島開拓の日'], cat: 'love' },
  '01-15': { names: ['小正月', 'いちごの日'], cat: 'weather' },
  '01-16': { names: ['禁酒の日', 'ヒーローの日'], cat: 'drink' },
  '01-17': { names: ['防災とボランティアの日', 'おむすびの日'], cat: 'ceremony' },
  '01-18': { names: ['都バス記念日', '118番の日'], cat: 'travel' },
  '01-19': { names: ['家庭用消火器点検の日', 'のど自慢の日'], cat: 'home' },
  '01-20': { names: ['二十日正月', '玉の輿の日'], cat: 'weather' },
  '01-21': { names: ['ライバルが手を結ぶ日', '料理番組の日'], cat: 'ceremony' },
  '01-22': { names: ['カレーの日', 'ジャズの日'], cat: 'food' },
  '01-23': { names: ['電子メールの日', 'アーモンドの日'], cat: 'tech' },
  '01-24': { names: ['全国学校給食週間', 'ゴールドラッシュの日'], cat: 'school' },
  '01-25': { names: ['中華まんの日', '日本最低気温の日'], cat: 'food' },
  '01-26': { names: ['文化財防火デー', 'コラーゲンの日'], cat: 'culture' },
  '01-27': { names: ['船穂スイートピー記念日', '国旗制定記念日'], cat: 'travel' },
  '01-28': { names: ['データ・プライバシーの日', '初不動'], cat: 'ceremony' },
  '01-29': { names: ['クレープの日', '昭和基地開設記念日'], cat: 'sweet' },
  '01-30': { names: ['節々の痛みゼロを目指す日', 'EPAの日'], cat: 'health' },
  '01-31': { names: ['愛妻の日', '生命保険の日'], cat: 'love' },
  '02-01': { names: ['テレビ放送記念日', 'フレイルの日'], cat: 'tech' },
  '02-02': { names: ['痛風の日', '街コンの日'], cat: 'weather' },
  '02-03': { names: ['節分', '恵方巻の日'], cat: 'ceremony' },
  '02-04': { names: ['みたらしだんごの日', '銀閣寺の日'], cat: 'sweet' },
  '02-05': { names: ['プロ野球の日', '笑顔の日'], cat: 'sport' },
  '02-06': { names: ['海苔の日', 'ブログの日'], cat: 'nature' },
  '02-07': { names: ['オリンピックメモリアルデー', '北方領土の日'], cat: 'sport' },
  '02-08': { names: ['郵便マークの日', 'ロカビリーの日'], cat: 'culture' },
  '02-09': { names: ['木曽路「肉の日」', 'ふくの日'], cat: 'food' },
  '02-10': { names: ['海の安全祈念日', '太物の日'], cat: 'nature' },
  '02-11': { names: ['建国記念の日', '万歳三唱の日'], cat: 'ceremony' },
  '02-12': { names: ['ボンカレーの日', 'ダーウィンの日'], cat: 'food' },
  '02-13': { names: ['豊後高田市恋叶ロードの日', '苗字制定記念日'], cat: 'love' },
  '02-14': { names: ['バレンタインデー', 'チョコレートの日'], cat: 'love' },
  '02-15': { names: ['春一番名付けの日', '国際小児がんデー'], cat: 'ceremony' },
  '02-16': { names: ['天気図記念日', '寒天の日'], cat: 'weather' },
  '02-17': { names: ['ガチャの日', '天使のささやきの日'], cat: 'game' },
  '02-18': { names: ['エアメールの日', '防犯の日'], cat: 'tech' },
  '02-19': { names: ['プロレスの日', '天地の日'], cat: 'sport' },
  '02-20': { names: ['旅券の日', '歌舞伎の日'], cat: 'travel' },
  '02-21': { names: ['国際母語デー', '日刊新聞創刊の日'], cat: 'love' },
  '02-22': { names: ['猫の日', '忍者（にんにん）の日'], cat: 'animal' },
  '02-23': { names: ['富士山の日', '天皇誕生日'], cat: 'nature' },
  '02-24': { names: ['月光仮面登場の日', '鉄道ストの日'], cat: 'weather' },
  '02-25': { names: ['とちぎのいちごの日', 'ヱビスの日'], cat: 'food' },
  '02-26': { names: ['フロリダグレープフルーツの日', '脱出の日'], cat: 'food' },
  '02-27': { names: ['女性雑誌の日', '国際ホッキョクグマの日'], cat: 'ceremony' },
  '02-28': { names: ['ビスケットの日', 'バカヤローの日'], cat: 'sweet' },
  '02-29': { names: ['クレープの日', 'にんにくの日'], cat: 'sweet' },
  '03-01': { names: ['マヨサラダの日', 'マヨネーズの日'], cat: 'food' },
  '03-02': { names: ['スーツを仕立てる日', 'meethの日'], cat: 'fashion' },
  '03-03': { names: ['桃の節句', '耳の日'], cat: 'food' },
  '03-04': { names: ['バウムクーヘンの日', 'ミシンの日'], cat: 'sweet' },
  '03-05': { names: ['常陸牛の日', 'サンゴの日'], cat: 'animal' },
  '03-06': { names: ['メロンの日', '36（サブロク）の日'], cat: 'food' },
  '03-07': { names: ['家計の見直しの日', '消防記念日'], cat: 'home' },
  '03-08': { names: ['レモンサワーの日', '国際女性デー'], cat: 'food' },
  '03-09': { names: ['記念切手記念日', '雑穀の日'], cat: 'ceremony' },
  '03-10': { names: ['コッペパンの日', '東京都平和の日'], cat: 'food' },
  '03-11': { names: ['モンテール・スイーツの日', 'いのちの日'], cat: 'sweet' },
  '03-12': { names: ['モスの日', 'サイフの日'], cat: 'ceremony' },
  '03-13': { names: ['ペヤングソースやきそばの日', '青函トンネル開業記念日'], cat: 'noodle' },
  '03-14': { names: ['ホワイトデー', '数学の日'], cat: 'love' },
  '03-15': { names: ['靴の記念日', 'オリーブの日'], cat: 'fashion' },
  '03-16': { names: ['国立公園指定記念日', 'おかでんチャギントンの日'], cat: 'nature' },
  '03-17': { names: ['ミユキ野球教室の日', 'セントパトリックスデー'], cat: 'sport' },
  '03-18': { names: ['点字ブロックの日', '防犯の日'], cat: 'ceremony' },
  '03-19': { names: ['カメラ発明記念日', 'ミュージックの日'], cat: 'tech' },
  '03-20': { names: ['上野動物園開園記念日', '電卓の日'], cat: 'animal' },
  '03-21': { names: ['国際森林デー', 'ランドセルの日'], cat: 'nature' },
  '03-22': { names: ['放送記念日', '世界水の日'], cat: 'tech' },
  '03-23': { names: ['世界気象デー', 'スジャータの日'], cat: 'weather' },
  '03-24': { names: ['世界結核デー', 'マネキン記念日'], cat: 'ceremony' },
  '03-25': { names: ['電気記念日', '散歩にゴーの日'], cat: 'tech' },
  '03-26': { names: ['サク山チョコ次郎の日', 'カチューシャの唄の日'], cat: 'sweet' },
  '03-27': { names: ['世界演劇の日', 'さくらの日'], cat: 'culture' },
  '03-28': { names: ['焼肉開きの日', '三ツ矢の日'], cat: 'food' },
  '03-29': { names: ['作業服の日', 'マリモの日'], cat: 'fashion' },
  '03-30': { names: ['白黒猫さんの日', '信長の野望の日'], cat: 'animal' },
  '03-31': { names: ['オーケストラの日', 'エッフェル塔の日'], cat: 'culture' },
  '04-01': { names: ['エイプリルフール', '四月馬鹿の日'], cat: 'ceremony' },
  '04-02': { names: ['国際子どもの本の日', '五百円札発行記念日'], cat: 'culture' },
  '04-03': { names: ['輸入洋酒の日', 'いんげん豆の日'], cat: 'drink' },
  '04-04': { names: ['あんぱんの日', '沖縄県誕生の日'], cat: 'sweet' },
  '04-05': { names: ['みたらしだんごの日', 'ヘアカットの日'], cat: 'sweet' },
  '04-06': { names: ['新聞をヨム日', '城の日'], cat: 'culture' },
  '04-07': { names: ['歯垢なしの日', '世界保健デー'], cat: 'health' },
  '04-08': { names: ['花まつり', 'おからの日'], cat: 'nature' },
  '04-09': { names: ['クレープの日', '予祝の日'], cat: 'sweet' },
  '04-10': { names: ['駅弁の日', '酒盗の日'], cat: 'travel' },
  '04-11': { names: ['しっかりいい髪の日', 'ガッツポーズの日'], cat: 'fashion' },
  '04-12': { names: ['パンの記念日', '徳島県にんじんの日'], cat: 'food' },
  '04-13': { names: ['花キューピットの日', '浄水器の日'], cat: 'nature' },
  '04-14': { names: ['柔道整復の日', 'オレンジデー'], cat: 'sport' },
  '04-15': { names: ['いちご大福の日', '遺言の日'], cat: 'sweet' },
  '04-16': { names: ['「森のたまご」の日', 'えのすいの日'], cat: 'nature' },
  '04-17': { names: ['まいどなの日', 'クイーンの日（QUEENの日）'], cat: 'ceremony' },
  '04-18': { names: ['発明の日', 'よい歯の日'], cat: 'tech' },
  '04-19': { names: ['クレープの日', '飼育の日'], cat: 'sweet' },
  '04-20': { names: ['四川料理の日', '郵政記念日'], cat: 'nature' },
  '04-21': { names: ['川根茶の日', '民放の日'], cat: 'drink' },
  '04-22': { names: ['道の駅の日', 'アースデー'], cat: 'travel' },
  '04-23': { names: ['世界図書・著作権デー', 'シジミの日'], cat: 'culture' },
  '04-24': { names: ['植物学の日', 'しぶしの日'], cat: 'nature' },
  '04-25': { names: ['プリンの日', 'DNAの日'], cat: 'sweet' },
  '04-26': { names: ['よい風呂の日', '世界知的所有権の日'], cat: 'home' },
  '04-27': { names: ['駒ヶ根ソースかつ丼の日', 'スタジオキャラットの日'], cat: 'food' },
  '04-28': { names: ['日本こどもホスピスの日', 'サンフランシスコ平和条約発効記念日'], cat: 'love' },
  '04-29': { names: ['昭和の日', '畳の日'], cat: 'ceremony' },
  '04-30': { names: ['図書館記念日', '国際ジャズデー'], cat: 'culture' },
  '05-01': { names: ['恋の予感の日', 'メーデー'], cat: 'love' },
  '05-02': { names: ['世界まぐろデー', '紙コップの日'], cat: 'ceremony' },
  '05-03': { names: ['五三焼カステラの日', '世界報道自由デー'], cat: 'sweet' },
  '05-04': { names: ['ラムネの日', '植物園の日'], cat: 'drink' },
  '05-05': { names: ['端午の節句', 'こどもの日'], cat: 'ceremony' },
  '05-06': { names: ['コロッケの日', 'コロネの日'], cat: 'food' },
  '05-07': { names: ['木原昇・トランペットソロの日', 'コナモンの日'], cat: 'animal' },
  '05-08': { names: ['紙飛行機の日', '世界赤十字デー'], cat: 'travel' },
  '05-09': { names: ['アイスクリームの日', '黒板の日'], cat: 'sweet' },
  '05-10': { names: ['日本気象協会創立記念日', 'コットンの日'], cat: 'weather' },
  '05-11': { names: ['長良川鵜飼開きの日', '大津事件記念日'], cat: 'nature' },
  '05-12': { names: ['看護の日', '海上保安の日'], cat: 'health' },
  '05-13': { names: ['お父さんの日', 'カクテルの日'], cat: 'love' },
  '05-14': { names: ['マーマレードの日', 'ごいしの日'], cat: 'ceremony' },
  '05-15': { names: ['ヨーグルトの日', '沖縄本土復帰記念日'], cat: 'drink' },
  '05-16': { names: ['旅の日', '国際光デー'], cat: 'travel' },
  '05-17': { names: ['お茶漬けの日', '世界電気通信・情報社会デー'], cat: 'drink' },
  '05-18': { names: ['国際博物館の日', '18リットル缶の日'], cat: 'ceremony' },
  '05-19': { names: ['ボクシングの日', 'IBDを理解する日'], cat: 'sport' },
  '05-20': { names: ['「信濃の国」県歌制定の日', 'ガチ勢の日'], cat: 'culture' },
  '05-21': { names: ['国際お茶の日', '小学校開校の日'], cat: 'drink' },
  '05-22': { names: ['抹茶新茶の日', '国際生物多様性の日'], cat: 'drink' },
  '05-23': { names: ['世界亀の日', '難病の日'], cat: 'animal' },
  '05-24': { names: ['ゴルフ場記念日', '伊達巻の日'], cat: 'sport' },
  '05-25': { names: ['愛車の日', 'アフリカデー'], cat: 'love' },
  '05-26': { names: ['風呂カビ予防の日', 'メープルもみじの日'], cat: 'home' },
  '05-27': { names: ['百人一首の日', 'ドラゴンクエストの日'], cat: 'ceremony' },
  '05-28': { names: ['ゴルフ記念日', '自助の日'], cat: 'sport' },
  '05-29': { names: ['筋肉を考える日', 'こんにゃくの日'], cat: 'health' },
  '05-30': { names: ['ごみゼロの日', 'EPAの日'], cat: 'ceremony' },
  '05-31': { names: ['世界禁煙デー', '古材の日'], cat: 'health' },
  '06-01': { names: ['気象記念日', '牛乳の日'], cat: 'weather' },
  '06-02': { names: ['横浜港開港記念日', 'ロープの日'], cat: 'travel' },
  '06-03': { names: ['くるみパンの日', '測量の日'], cat: 'food' },
  '06-04': { names: ['虫歯予防デー', '虫の日'], cat: 'health' },
  '06-05': { names: ['みたらしだんごの日', '世界環境デー'], cat: 'sweet' },
  '06-06': { names: ['北川製菓ドーナツの日', '楽器の日'], cat: 'sweet' },
  '06-07': { names: ['緑内障を考える日', 'むち打ち治療の日'], cat: 'nature' },
  '06-08': { names: ['世界海洋デー', '大鳴門橋開通記念日'], cat: 'nature' },
  '06-09': { names: ['ロックアイスの日', 'ロックの日'], cat: 'sweet' },
  '06-10': { names: ['ミルクキャラメルの日', '時の記念日'], cat: 'sweet' },
  '06-11': { names: ['時の記念日', '傘の日'], cat: 'ceremony' },
  '06-12': { names: ['恋人の日', '書家・金澤翔子さん誕生日'], cat: 'love' },
  '06-13': { names: ['お父さんの日', 'はやぶさの日'], cat: 'love' },
  '06-14': { names: ['世界献血者デー', '手羽先記念日'], cat: 'health' },
  '06-15': { names: ['オウムとインコの日', '生姜の日'], cat: 'animal' },
  '06-16': { names: ['和菓子の日', '麦とろの日'], cat: 'sweet' },
  '06-17': { names: ['砂漠化および干ばつと闘う国際デー', 'オトのハコブネの日'], cat: 'ceremony' },
  '06-18': { names: ['おにぎりの日', '海外移住の日'], cat: 'food' },
  '06-19': { names: ['魚がし日本一・立喰い寿司の日', '朗読の日'], cat: 'animal' },
  '06-20': { names: ['健康住宅の日', '世界難民の日'], cat: 'health' },
  '06-21': { names: ['国際ヨガの日', 'フルーツカービングの日'], cat: 'sport' },
  '06-22': { names: ['禁煙の日', 'ボウリングの日'], cat: 'health' },
  '06-23': { names: ['オリンピックデー', '慰霊の日'], cat: 'sport' },
  '06-24': { names: ['プチクマの日', '水事（すいじ）無しの日'], cat: 'ceremony' },
  '06-25': { names: ['住宅デー', '生酒の日'], cat: 'home' },
  '06-26': { names: ['露天風呂の日', '国際麻薬乱用・不正取引防止デー'], cat: 'home' },
  '06-27': { names: ['ちらし寿司の日', '演説の日'], cat: 'food' },
  '06-28': { names: ['パフェの日', '貿易記念日'], cat: 'sweet' },
  '06-29': { names: ['クレープの日', '佃煮の日'], cat: 'sweet' },
  '06-30': { names: ['酒酵母の日', 'EPAの日'], cat: 'drink' },
  '07-01': { names: ['銀行の日', '童謡の日'], cat: 'money' },
  '07-02': { names: ['うどんの日', 'ユネスコ加盟記念日'], cat: 'noodle' },
  '07-03': { names: ['くるみパンの日', 'ソフトクリームの日'], cat: 'food' },
  '07-04': { names: ['滝修行の日', '梨の日'], cat: 'nature' },
  '07-05': { names: ['みたらしだんごの日', '江戸切子の日'], cat: 'sweet' },
  '07-06': { names: ['サラダ記念日', '公認会計士の日'], cat: 'food' },
  '07-07': { names: ['七夕', 'そうめんの日'], cat: 'ceremony' },
  '07-08': { names: ['生パスタの日', 'チキン南蛮の日'], cat: 'noodle' },
  '07-09': { names: ['クレープの日', 'ジェットコースターの日'], cat: 'sweet' },
  '07-10': { names: ['納豆の日', 'ウルトラマンの日'], cat: 'food' },
  '07-11': { names: ['ラーメンの日', '世界人口デー'], cat: 'noodle' },
  '07-12': { names: ['デコレーションケーキの日', '人間ドックの日'], cat: 'sweet' },
  '07-13': { names: ['お父さんの日', 'もつ焼の日'], cat: 'love' },
  '07-14': { names: ['月でひろった卵の日', 'ひまわりの日'], cat: 'weather' },
  '07-15': { names: ['うらかわ夏いちごの日', 'ホッピーの日'], cat: 'food' },
  '07-16': { names: ['虹の日', '駅弁記念日'], cat: 'weather' },
  '07-17': { names: ['世界絵文字デー', '東京の日'], cat: 'culture' },
  '07-18': { names: ['ネルソン・マンデラ国際デー', '光化学スモッグの日'], cat: 'ceremony' },
  '07-19': { names: ['おいしいラーメン 神座の日', '女性大臣の日'], cat: 'noodle' },
  '07-20': { names: ['ハンバーガーの日', '月面着陸の日'], cat: 'ceremony' },
  '07-21': { names: ['烏骨鶏の日', '日本三景の日'], cat: 'animal' },
  '07-22': { names: ['夏ふーふースープカレーの日', 'ナッツの日'], cat: 'food' },
  '07-23': { names: ['米騒動の日', '鮮度保持の日'], cat: 'food' },
  '07-24': { names: ['スポーツアロマの日', '河童忌'], cat: 'sport' },
  '07-25': { names: ['プリンの日', 'かき氷の日'], cat: 'sweet' },
  '07-26': { names: ['幽霊の日', 'うな次郎の日'], cat: 'ceremony' },
  '07-27': { names: ['政治を考える日', 'ニキビケアの日'], cat: 'ceremony' },
  '07-28': { names: ['世界肝炎デー', '菜っ葉の日'], cat: 'ceremony' },
  '07-29': { names: ['クレープの日', '福神漬の日'], cat: 'sweet' },
  '07-30': { names: ['プロレス記念日', '梅干の日'], cat: 'sport' },
  '07-31': { names: ['土地家屋調査士の日', '蓄音機の日'], cat: 'home' },
  '08-01': { names: ['花火の日', '水の日'], cat: 'nature' },
  '08-02': { names: ['カレーうどんの日', 'パンツの日'], cat: 'noodle' },
  '08-03': { names: ['はちみつの日', 'ハサミの日'], cat: 'ceremony' },
  '08-04': { names: ['みたらしだんごの日', '箸の日'], cat: 'sweet' },
  '08-05': { names: ['タクシーの日', 'はんこの日'], cat: 'travel' },
  '08-06': { names: ['広島平和記念日', 'ハムの日'], cat: 'nature' },
  '08-07': { names: ['バナナの日', '鼻の日'], cat: 'food' },
  '08-08': { names: ['世界猫の日', 'そろばんの日'], cat: 'animal' },
  '08-09': { names: ['野球の日', 'パグの日'], cat: 'sport' },
  '08-10': { names: ['帽子の日', '道の日'], cat: 'fashion' },
  '08-11': { names: ['山の日', 'きのこの山の日'], cat: 'nature' },
  '08-12': { names: ['モンテール・スイーツの日', 'ハイジの日'], cat: 'sweet' },
  '08-13': { names: ['お父さんの日', '函館夜景の日'], cat: 'love' },
  '08-14': { names: ['水泳の日', '専売特許の日'], cat: 'sport' },
  '08-15': { names: ['終戦の日', 'すいとんで平和を学ぶ日'], cat: 'ceremony' },
  '08-16': { names: ['五山送り火', '電子コミックの日'], cat: 'nature' },
  '08-17': { names: ['プロ野球ナイター記念日', 'パイナップルの日'], cat: 'sport' },
  '08-18': { names: ['ビーフンの日', 'オリザの米油の日'], cat: 'noodle' },
  '08-19': { names: ['クレープの日', 'バイクの日'], cat: 'sweet' },
  '08-20': { names: ['瑠璃カレーの日', '蚊の日'], cat: 'food' },
  '08-21': { names: ['献血の日', '女子大生の日'], cat: 'health' },
  '08-22': { names: ['禁煙の日', 'はいチーズ！の日'], cat: 'health' },
  '08-23': { names: ['湖池屋ポテトチップスの日', '白虎隊の日'], cat: 'nature' },
  '08-24': { names: ['愛酒の日', 'ドレッシングの日'], cat: 'drink' },
  '08-25': { names: ['即席ラーメン記念日', 'パラスポーツの日'], cat: 'noodle' },
  '08-26': { names: ['オリジナルジグソーパズルの日', 'ユースホステルの日'], cat: 'game' },
  '08-27': { names: ['ジェラートの日', '男はつらいよの日'], cat: 'sweet' },
  '08-28': { names: ['民放テレビスタートの日', '気象予報士の日'], cat: 'tech' },
  '08-29': { names: ['焼き肉の日', 'ケーブルカーの日'], cat: 'food' },
  '08-30': { names: ['富士山測候所記念日', 'マッカーサー進駐記念日'], cat: 'nature' },
  '08-31': { names: ['野菜の日', '宿題の日'], cat: 'food' },
  '09-01': { names: ['防災の日', 'キウイの日'], cat: 'ceremony' },
  '09-02': { names: ['宝くじの日', 'カーサキューブの日'], cat: 'money' },
  '09-03': { names: ['S-903納豆菌の日', 'ドラえもんの誕生日'], cat: 'food' },
  '09-04': { names: ['クラシック音楽の日', 'くしの日'], cat: 'culture' },
  '09-05': { names: ['みたらしだんごの日', '国民栄誉賞の日'], cat: 'sweet' },
  '09-06': { names: ['のどぐろ感謝の日', '妹の日'], cat: 'love' },
  '09-07': { names: ['ポメラニアン ありがとうの日', 'CMソングの日'], cat: 'love' },
  '09-08': { names: ['国際識字デー', 'サンフランシスコ平和条約調印記念日'], cat: 'ceremony' },
  '09-09': { names: ['重陽の節句', '救急の日'], cat: 'ceremony' },
  '09-10': { names: ['牛たんの日', '下水道の日'], cat: 'animal' },
  '09-11': { names: ['警察相談の日', 'ロールちゃんの日'], cat: 'ceremony' },
  '09-12': { names: ['宇宙の日', 'とっとり県民の日'], cat: 'tech' },
  '09-13': { names: ['管理会計の日', '北斗の拳の日'], cat: 'money' },
  '09-14': { names: ['揚州商人スーラータンメンの日', 'グリーンデー'], cat: 'ceremony' },
  '09-15': { names: ['濃縮コーヒーの日', '老人の日'], cat: 'drink' },
  '09-16': { names: ['競馬の日', 'オゾン層保護のための国際デー'], cat: 'animal' },
  '09-17': { names: ['「森のたまご」の日', 'モノレール開業記念日'], cat: 'nature' },
  '09-18': { names: ['教育の未来を育む日', 'しまくとぅばの日'], cat: 'school' },
  '09-19': { names: ['九十九島の日', '苗字の日'], cat: 'nature' },
  '09-20': { names: ['バスの日', '空の日'], cat: 'travel' },
  '09-21': { names: ['国際平和デー', 'スケッチブックの日'], cat: 'ceremony' },
  '09-22': { names: ['ライソゾーム病の日', 'カーフリーデー'], cat: 'health' },
  '09-23': { names: ['秋分の日', 'テニスの日'], cat: 'ceremony' },
  '09-24': { names: ['歯科技工士記念日', '海藻サラダの日'], cat: 'health' },
  '09-25': { names: ['10円カレーの日', '藤ノ木古墳記念日'], cat: 'food' },
  '09-26': { names: ['ワープロ記念日', 'エイトレッド・ワークフローの日'], cat: 'ceremony' },
  '09-27': { names: ['世界観光の日', '女性ドライバーの日'], cat: 'travel' },
  '09-28': { names: ['パソコン記念日', '世界狂犬病デー'], cat: 'tech' },
  '09-29': { names: ['招き猫の日', 'クリーニングの日'], cat: 'animal' },
  '09-30': { names: ['宅配ピザの日', 'クレーンの日'], cat: 'food' },
  '10-01': { names: ['日本酒の日', 'メガネの日'], cat: 'drink' },
  '10-02': { names: ['豆腐の日', '望遠鏡の日'], cat: 'food' },
  '10-03': { names: ['榮太樓飴の日', 'アンパンマンの日'], cat: 'sweet' },
  '10-04': { names: ['天使のシャンパンの日', 'イワシの日'], cat: 'food' },
  '10-05': { names: ['みそおでんの日', '世界教師デー'], cat: 'food' },
  '10-06': { names: ['どろソースの日', '国際協力の日'], cat: 'food' },
  '10-07': { names: ['大人のダイエットの日', '盗難防止の日'], cat: 'health' },
  '10-08': { names: ['木の日', '骨と関節の日'], cat: 'nature' },
  '10-09': { names: ['クレープの日', 'トラックの日'], cat: 'sweet' },
  '10-10': { names: ['コッペパンの日', '銭湯の日'], cat: 'food' },
  '10-11': { names: ['トイレットロールの日', 'ハンドケアの日'], cat: 'home' },
  '10-12': { names: ['ネット銀行の日', '豆乳の日'], cat: 'money' },
  '10-13': { names: ['ペットの健康診断の日', 'サツマイモの日'], cat: 'animal' },
  '10-14': { names: ['鉄道の日', '焼うどんの日'], cat: 'travel' },
  '10-15': { names: ['きのこの日', '世界手洗いの日'], cat: 'food' },
  '10-16': { names: ['十六茶の日', '世界食料デー'], cat: 'drink' },
  '10-17': { names: ['貯蓄の日', '沖縄そばの日'], cat: 'money' },
  '10-18': { names: ['冷凍食品の日', '統計の日'], cat: 'ceremony' },
  '10-19': { names: ['トイレクイックルの日', 'イクメンの日'], cat: 'home' },
  '10-20': { names: ['頭髪の日', 'リサイクルの日'], cat: 'fashion' },
  '10-21': { names: ['あかりの日', 'バック・トゥ・ザ・リサイクルの日'], cat: 'ceremony' },
  '10-22': { names: ['ドリップコーヒーの日', '図鑑の日'], cat: 'drink' },
  '10-23': { names: ['家族写真の日', 'じゃがりこの日'], cat: 'culture' },
  '10-24': { names: ['文鳥の日', '国連デー'], cat: 'animal' },
  '10-25': { names: ['世界パスタデー', '信濃の国カレーの日'], cat: 'noodle' },
  '10-26': { names: ['柿の日', '原子力の日'], cat: 'ceremony' },
  '10-27': { names: ['文字・活字文化の日', 'テディベアズ・デー'], cat: 'culture' },
  '10-28': { names: ['パンダの日', '速記記念日'], cat: 'animal' },
  '10-29': { names: ['和服の日', 'おしぼりの日'], cat: 'fashion' },
  '10-30': { names: ['たまごかけごはんの日', '香りの記念日'], cat: 'food' },
  '10-31': { names: ['ハロウィン', '天才の日'], cat: 'ceremony' },
  '11-01': { names: ['紅茶の日', 'ダーツの日'], cat: 'drink' },
  '11-02': { names: ['ダブルソフトでワンダブル月間', '阪神タイガース記念日'], cat: 'weather' },
  '11-03': { names: ['文化の日', 'ゴジラの日'], cat: 'culture' },
  '11-04': { names: ['みたらしだんごの日', 'ユネスコ憲章記念日'], cat: 'sweet' },
  '11-05': { names: ['いいりんごの日', '世界津波の日'], cat: 'food' },
  '11-06': { names: ['パンわーるどの日', 'アリンコのいいロールケーキの日'], cat: 'food' },
  '11-07': { names: ['マルちゃん正麺の日', '鍋の日'], cat: 'noodle' },
  '11-08': { names: ['いい歯の日', 'おもてなしの心の日'], cat: 'health' },
  '11-09': { names: ['IT断食の日', '119番の日'], cat: 'tech' },
  '11-10': { names: ['エレベーターの日', 'トイレの日'], cat: 'tech' },
  '11-11': { names: ['ポッキー&プリッツの日', '介護の日'], cat: 'ceremony' },
  '11-12': { names: ['コラーゲンペプチドの日', '皮膚の日'], cat: 'health' },
  '11-13': { names: ['うるしの日', 'いいひざの日'], cat: 'ceremony' },
  '11-14': { names: ['世界糖尿病デー', 'いい石の日'], cat: 'health' },
  '11-15': { names: ['イベリコ豚の日', '七五三'], cat: 'animal' },
  '11-16': { names: ['いいビール飲みの日', 'いいいろ塗装の日'], cat: 'drink' },
  '11-17': { names: ['将棋の日', '日本製肌着の日'], cat: 'game' },
  '11-18': { names: ['土木の日', 'ミッキーマウスの誕生日'], cat: 'nature' },
  '11-19': { names: ['世界トイレの日', '農協記念日'], cat: 'home' },
  '11-20': { names: ['世界こどもの日', 'ピザの日'], cat: 'love' },
  '11-21': { names: ['ゆり根の日', 'イーブイの日'], cat: 'ceremony' },
  '11-22': { names: ['いい夫婦の日', 'ボタンの日'], cat: 'love' },
  '11-23': { names: ['勤労感謝の日', 'いい入札の日'], cat: 'love' },
  '11-24': { names: ['ダブルソフトでワンダブル月間', '和食の日'], cat: 'weather' },
  '11-25': { names: ['プリンの日', '女性に対する暴力撤廃の国際デー'], cat: 'sweet' },
  '11-26': { names: ['いい風呂の日', 'ペンの日'], cat: 'home' },
  '11-27': { names: ['組立家具の日', 'ノーベル賞制定記念日'], cat: 'home' },
  '11-28': { names: ['猫と人の日', '税関記念日'], cat: 'animal' },
  '11-29': { names: ['いい肉の日', '肉まんの日'], cat: 'food' },
  '11-30': { names: ['絵本の日', '本みりんの日'], cat: 'culture' },
  '12-01': { names: ['デジタル放送の日', '世界エイズデー'], cat: 'tech' },
  '12-02': { names: ['奴隷制度廃止国際デー', 'デーツの日'], cat: 'ceremony' },
  '12-03': { names: ['個人タクシーの日', 'カレンダーの日'], cat: 'travel' },
  '12-04': { names: ['みたらしだんごの日', '血清療法の日'], cat: 'sweet' },
  '12-05': { names: ['みたらしだんごの日', '国際ボランティア・デー'], cat: 'sweet' },
  '12-06': { names: ['メロンの日', '音の日'], cat: 'food' },
  '12-07': { names: ['世界KAMISHIBAIの日', '国際民間航空デー'], cat: 'tech' },
  '12-08': { names: ['太平洋戦争開戦の日', 'アルバムセラピーの日'], cat: 'ceremony' },
  '12-09': { names: ['クレープの日', '国際腐敗防止デー'], cat: 'sweet' },
  '12-10': { names: ['コッペパンの日', '世界人権デー'], cat: 'food' },
  '12-11': { names: ['国際山岳デー', 'THINK SOUTHの日'], cat: 'nature' },
  '12-12': { names: ['漢字の日', 'ジェニィの日'], cat: 'culture' },
  '12-13': { names: ['ビタミンの日', '「胃に胃散」の日'], cat: 'health' },
  '12-14': { names: ['麺の日', '忠臣蔵の日'], cat: 'noodle' },
  '12-15': { names: ['ザメンホフの日', 'コナカ・フタタの日'], cat: 'ceremony' },
  '12-16': { names: ['十六茶の日', 'フリーランスの日'], cat: 'drink' },
  '12-17': { names: ['明治ブルガリアヨーグルトの日', '「森のたまご」の日'], cat: 'drink' },
  '12-18': { names: ['東京駅完成記念日', '国連加盟記念日'], cat: 'travel' },
  '12-19': { names: ['クレープの日', 'まつ育の日'], cat: 'sweet' },
  '12-20': { names: ['信州ワインブレッドの日', 'デパート開業の日'], cat: 'drink' },
  '12-21': { names: ['バスケットボールの日', 'ゼクシオの日（XXIOの日）'], cat: 'sport' },
  '12-22': { names: ['スープの日', 'ジェネリック医薬品の日'], cat: 'food' },
  '12-23': { names: ['東京タワー完成の日', '不眠の日'], cat: 'ceremony' },
  '12-24': { names: ['クリスマス・イブ', '学校給食記念日'], cat: 'ceremony' },
  '12-25': { names: ['クリスマス', 'プリンの日'], cat: 'ceremony' },
  '12-26': { names: ['プロ野球誕生の日', 'プルーンの日'], cat: 'sport' },
  '12-27': { names: ['ピーターパンの日', '浅草仲見世記念日'], cat: 'food' },
  '12-28': { names: ['シネマトグラフの日', '身体検査の日'], cat: 'ceremony' },
  '12-29': { names: ['クレープの日', '福の日'], cat: 'sweet' },
  '12-30': { names: ['地下鉄記念日', '大納会'], cat: 'ceremony' },
  '12-31': { names: ['大晦日', '年越しそばの日'], cat: 'ceremony' }
  
  };

  // テーマ別のボーナス。種類ごとに伸びる報酬が変わる（スキン報酬はない）。
  var KINENBI_THEMES = {
    noodle:   { label: '麺・ライン強化', scoreMul: 1.7, coinMul: 1, gachaDiscount: 0, gemGift: 0, theme: 'line',
      desc: '細長いライン系ピースで消すとスコア1.7倍！' },
    sweet:    { label: 'スイーツ・コイン1.8倍', scoreMul: 1.2, coinMul: 1.8, gachaDiscount: 0, gemGift: 0,
      desc: '甘いもの記念日はコイン1.8倍！' },
    food:     { label: 'グルメ・コイン1.5倍', scoreMul: 1.1, coinMul: 1.5, gachaDiscount: 0, gemGift: 0,
      desc: '食べもの記念日はコイン1.5倍！' },
    drink:    { label: 'ドリンク・コイン＆ジェム', scoreMul: 1.1, coinMul: 1.4, gachaDiscount: 0, gemGift: 1,
      desc: '飲みもの記念日はコイン1.4倍＋ジェム1個！' },
    animal:   { label: 'どうぶつ・コイン1.4倍', scoreMul: 1.2, coinMul: 1.4, gachaDiscount: 0, gemGift: 0,
      desc: 'どうぶつ記念日はコイン1.4倍！' },
    sport:    { label: 'スポーツ・スコア1.4倍', scoreMul: 1.4, coinMul: 1, gachaDiscount: 0, gemGift: 0,
      desc: 'スポーツ記念日はスコア1.4倍！' },
    game:     { label: 'ゲーム・スコア1.5倍', scoreMul: 1.5, coinMul: 1, gachaDiscount: 0, gemGift: 0,
      desc: 'ゲーム記念日はスコア1.5倍！' },
    tech:     { label: 'テクノロジー・ガチャ15%オフ', scoreMul: 1.1, coinMul: 1, gachaDiscount: 0.15, gemGift: 0,
      desc: 'テクノロジー記念日はガチャ15%オフ！' },
    culture:  { label: 'カルチャー・スコア1.4倍', scoreMul: 1.4, coinMul: 1, gachaDiscount: 0, gemGift: 0,
      desc: '文化・芸術記念日はスコア1.4倍！' },
    love:     { label: '家族・コイン1.4倍＋ジェム', scoreMul: 1.1, coinMul: 1.4, gachaDiscount: 0, gemGift: 1,
      desc: '家族・恋の記念日はコイン1.4倍＋ジェム1個！' },
    health:   { label: '健康・スコア＆コイン', scoreMul: 1.2, coinMul: 1.2, gachaDiscount: 0, gemGift: 0,
      desc: '健康記念日はスコア1.2倍＆コイン1.2倍！' },
    money:    { label: 'お金・コイン1.7倍', scoreMul: 1, coinMul: 1.7, gachaDiscount: 0, gemGift: 0,
      desc: 'お金の記念日はコイン1.7倍！' },
    home:     { label: 'くらし・コイン1.3倍', scoreMul: 1.1, coinMul: 1.3, gachaDiscount: 0, gemGift: 0,
      desc: 'くらし記念日はコイン1.3倍！' },
    travel:   { label: '旅・スコア1.3倍', scoreMul: 1.3, coinMul: 1.2, gachaDiscount: 0, gemGift: 0,
      desc: '旅の記念日はスコア1.3倍！' },
    fashion:  { label: 'おしゃれ・コイン1.3倍', scoreMul: 1.1, coinMul: 1.3, gachaDiscount: 0, gemGift: 0,
      desc: 'おしゃれ記念日はコイン1.3倍！' },
    school:   { label: '学び・スコア1.3倍', scoreMul: 1.3, coinMul: 1.2, gachaDiscount: 0, gemGift: 0,
      desc: '学びの記念日はスコア1.3倍！' },
    work:     { label: 'おしごと・コイン1.4倍', scoreMul: 1.1, coinMul: 1.4, gachaDiscount: 0, gemGift: 0,
      desc: 'おしごと記念日はコイン1.4倍！' },
    weather:  { label: '空と天気・スコア1.3倍', scoreMul: 1.3, coinMul: 1.1, gachaDiscount: 0, gemGift: 0,
      desc: '空と天気の記念日はスコア1.3倍！' },
    nature:   { label: '自然・スコア＆コイン', scoreMul: 1.3, coinMul: 1.2, gachaDiscount: 0, gemGift: 0,
      desc: '自然の記念日はスコア1.3倍＆コイン1.2倍！' },
    ceremony: { label: '記念日・ジェム3個', scoreMul: 1.2, coinMul: 1.1, gachaDiscount: 0, gemGift: 3,
      desc: '特別な記念日なので、ジェム3個プレゼント！' }
  };

  function kinenbiKey(d) {
    return ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function kinenbiForDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) d = new Date();
    var rec = KINENBI[kinenbiKey(d)];
    if (!rec || !rec.names || !rec.names.length) return null;
    return { md: kinenbiKey(d), name: rec.names[0], names: rec.names.slice(), cat: rec.cat || 'ceremony' };
  }
  // その日のイベント一覧（「今日は何の日」から毎日1つ）
  function eventForDate(date) {
    var d = date instanceof Date ? date : new Date(date);
    var rec = kinenbiForDate(d);
    if (!rec) return [];
    var theme = KINENBI_THEMES[rec.cat] || KINENBI_THEMES.ceremony;
    var others = rec.names.slice(1);
    var desc = '今日は「' + rec.names[0] + '」' + (others.length ? '・「' + others[0] + '」' : '') + '。' + theme.desc;
    return [{
      id: 'kinenbi-' + rec.md,
      type: 'kinenbi',
      name: rec.name,
      names: rec.names,
      theme: theme.theme || rec.cat,
      themeLabel: theme.label,
      desc: desc,
      effects: {
        scoreMultiplier: theme.scoreMul,
        coinMultiplier: theme.coinMul,
        gachaDiscount: theme.gachaDiscount,
        gemGift: theme.gemGift
      }
    }];
  }

  // 開催中イベントの効果を合算したサマリー（倍率は最大値、割引は最大値、無料スキンは一覧）
  function eventSummaryForDate(date) {
    var active = eventForDate(date);
    var summary = {
      events: active, scoreMultiplier: 1, coinMultiplier: 1,
      gachaDiscount: 0, freeSkinIds: [], isHoliday: isHoliday(date),
      holiday: holidayForDate(date), season: seasonForDate(date)
    };
    active.forEach(function (ev) {
      var e = ev.effects || {};
      if (e.scoreMultiplier > summary.scoreMultiplier) summary.scoreMultiplier = e.scoreMultiplier;
      if (e.coinMultiplier > summary.coinMultiplier) summary.coinMultiplier = e.coinMultiplier;
      if (e.gachaDiscount > summary.gachaDiscount) summary.gachaDiscount = e.gachaDiscount;
      if (e.freeSkinId && summary.freeSkinIds.indexOf(e.freeSkinId) < 0) summary.freeSkinIds.push(e.freeSkinId);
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
  var DEFAULT_EQUIPMENT = {
    skin: 'skin_classic', background: 'bg_classic_blue', title: 'title_beginner',
    font: 'font_mplus_rounded', bgm: 'bgm_pop', sfx: 'sfx_gun',
    icon: 'icon_block_classic', frame: 'frame_simple', nameplate: 'plate_simple',
    effect: 'effect_sparkle', boardframe: 'boardframe_classic'
  };

  var SHAPE_BY_ID = {};
  SHAPES.forEach(function (s) { SHAPE_BY_ID[s.id] = s; });

  window.BB_DATA = {
    VERSION: 1,
    SHAPES: SHAPES, SHAPE_BY_ID: SHAPE_BY_ID,
    COLORS: COLORS, COLOR_NAMES: COLOR_NAMES,
    RARITIES: RARITIES, RARITY_ORDER: RARITY_ORDER, RARITY_LABELS: RARITY_LABELS,
    RARITY_COLORS: RARITY_COLORS, RARITY_WEIGHTS: RARITY_WEIGHTS, rarityWeights: RARITY_WEIGHTS,
    SKINS: SKINS, BACKGROUNDS: BACKGROUNDS, TITLES: TITLES, FONTS: FONTS,
    SKIN_FX: SKIN_FX, skinFxOf: skinFxOf,
    BGMS: BGMS, SFXS: SFXS, ICONS: ICONS, FRAMES: FRAMES, NAMEPLATES: NAMEPLATES,
    EFFECTS: EFFECTS, BOARDFRAMES: BOARDFRAMES, ITEMS: ITEMS,
    CATALOGS: CATALOGS, CATALOG_BY_KIND: CATALOG_BY_KIND,
    itemById: itemById, getItem: itemById, findItem: itemById, findItemAnywhere: findItemAnywhere,
    SETS: SETS,
    CPU_CHARS: CPU_CHARS, CPU_TIERS: CPU_TIERS,
    STAGES: STAGES, WORLDS: WORLDS, WORLD_NAMES: WORLD_NAMES,
    MISSIONS: MISSIONS, DAILY_MISSIONS: DAILY_MISSIONS, WEEKLY_MISSIONS: WEEKLY_MISSIONS,
    ACHIEVEMENTS: ACHIEVEMENTS, METRICS: METRICS, METRIC_KEYS: METRIC_KEYS,
    GACHA_BANNERS: GACHA_BANNERS, GUARANTEED_SLOT_RATES: GUARANTEED_SLOT,
    gachaRatesForLevel: gachaRatesForLevel, ratesForLevel: gachaRatesForLevel,
    bannerGroup: bannerGroup, isBannerAvailable: isBannerAvailable,
    KINENBI: KINENBI, KINENBI_THEMES: KINENBI_THEMES, kinenbiForDate: kinenbiForDate,
    HOLIDAYS_JP: HOLIDAYS_JP,
    eventForDate: eventForDate, activeEvents: eventForDate,
    eventSummaryForDate: eventSummaryForDate,
    holidayForDate: holidayForDate, isHoliday: isHoliday,
    seasonForDate: seasonForDate, SEASON_NAMES: SEASON_NAMES,
    DEFAULT_EQUIPMENT: DEFAULT_EQUIPMENT
  };
})();
