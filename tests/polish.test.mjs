// polish.test.mjs — フレンド機能削除・polish.css・gacha-fx.js 純粋関数のテスト
// 実行: node --test tests/polish.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadPure(file) {
  const sandbox = { console, module: { exports: {} } };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(read(file), sandbox, { filename: file });
  return sandbox.module.exports;
}
const FX = loadPure('public/js/gacha-fx.js');

/* ---------------- フレンド機能削除（features.js） ---------------- */

test('features.js: フレンドUI・招待・friendCodeSeen が残っていない', () => {
  const src = read('public/js/features.js');
  for (const ng of [
    'フレンド', 'friend', 'friendCodeSeen', 'copy-code', 'share-invite',
    'create-room', 'versusPanelHTML', 'injectVersusPanel', 'roomCodeFromDOM',
    '招待文を送る', 'コードをコピー',
  ]) {
    assert.ok(!src.includes(ng), `残っている: ${ng}`);
  }
});

test('features.js: 観戦と再戦は残っている', () => {
  const src = read('public/js/features.js');
  for (const ok of [
    'spectatePanelHTML', 'injectSpectatePanel', 'openSpectate',
    "case 'spectate'", "case 'rematch'", 'もう一度対戦',
    'data-bbfeat-panel="spectate"',
  ]) {
    assert.ok(src.includes(ok), `消えている: ${ok}`);
  }
});

/* ---------------- polish.css ---------------- */

test('polish.css: reduced-motion・keyframes・タップ領域・focus-visible', () => {
  const css = read('public/polish.css');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)/);
  const keyframes = css.match(/@keyframes\s+polish[A-Za-z]+/g) || [];
  assert.ok(keyframes.length >= 12, `keyframes が少ない: ${keyframes.length}`);
  for (const name of [
    'polishFadeUp', 'polishCardIn', 'polishModalIn', 'polishShake',
    'polishParticle', 'polishConfettiFall', 'polishCutin', 'polishSpeedLine',
    'polishRing', 'polishCounterPop', 'polishCellHit',
  ]) {
    assert.ok(css.includes(`@keyframes ${name}`), `keyframes なし: ${name}`);
  }
  assert.match(css, /min-height:44px/);
  assert.match(css, /:focus-visible/);
  // 既存クラスを対象にしていること
  for (const cls of ['.btn', '.card', '.nav-item', '.modal', '.result-card',
    '.gacha-result-title', '.board-wrap', '.cell', '.bbfeat-btn', '.switch']) {
    assert.ok(css.includes(cls), `対象クラスなし: ${cls}`);
  }
  // gacha-fx.js 生成要素のスタイル
  for (const cls of ['.bbfx-layer', '.bbfx-particle', '.bbfx-confetti',
    '.bbfx-cutin', '.bbfx-skip', '.bbfx-darken', '.bbfx-speedline']) {
    assert.ok(css.includes(cls), `bbfx スタイルなし: ${cls}`);
  }
  // 絵文字なし（ざっくり: 主要な絵文字レンジを含まない）
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(css), '絵文字が含まれている');
});

/* ---------------- gacha-fx.js 純粋関数 ---------------- */

test('gacha-fx: レア度正規化・最高レア度・昇格段階', () => {
  assert.equal(FX.normalizeRarity('ur'), 'UR');
  assert.equal(FX.normalizeRarity(' SSR '), 'SSR');
  assert.equal(FX.normalizeRarity('xxx'), 'N');
  assert.equal(FX.normalizeRarity(null), 'N');
  assert.equal(FX.bestRarity(['N', 'SR', 'R']), 'SR');
  assert.equal(FX.bestRarity(['N', 'UR', 'SSR']), 'UR');
  assert.equal(FX.bestRarity([]), 'N');
  assert.deepEqual([...FX.escalationStages('SSR')], ['N', 'R', 'SR', 'SSR']);
  assert.deepEqual([...FX.escalationStages('N')], ['N']);
  assert.equal(FX.stageRarity(0), 'N');
  assert.equal(FX.stageRarity(4), 'UR');
  assert.equal(FX.stageRarity(99), 'UR');
  assert.equal(FX.stageRarity(-1), 'N');
});

test('gacha-fx: 粒子・紙吹雪はレア度とエフェクト設定で増減する', () => {
  const counts = FX.RARITIES.map((r) => FX.particleCount(r, 1));
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i] > counts[i - 1], '単調増加');
  assert.equal(FX.particleCount('UR', 0), 0);
  assert.ok(FX.particleCount('UR', 1.6) > FX.particleCount('UR', 1));
  assert.equal(FX.confettiCount('N', 1), 0);
  assert.ok(FX.confettiCount('UR', 1) > FX.confettiCount('SSR', 1));
  assert.equal(FX.effectScaleOf('off'), 0);
  assert.equal(FX.effectScaleOf('low'), 0.45);
  assert.equal(FX.effectScaleOf('high'), 1.6);
  assert.equal(FX.effectScaleOf(undefined), 1);
});

test('gacha-fx: カットイン・シェイク・フラッシュの段階', () => {
  assert.equal(FX.cutinFor('N'), null);
  assert.equal(FX.cutinFor('R'), null);
  assert.match(FX.cutinFor('SR').text, /SR/);
  assert.match(FX.cutinFor('SSR').text, /SSR/);
  assert.match(FX.cutinFor('UR').text, /UR/);
  assert.equal(FX.shakeFor('SR'), 0);
  assert.ok(FX.shakeFor('UR') > FX.shakeFor('SSR'));
  assert.equal(FX.flashAlpha('UR', 0), 0);
  assert.ok(FX.flashAlpha('UR', 70) > FX.flashAlpha('SSR', 70));
  assert.ok(FX.flashAlpha('UR', 100) <= 0.8);
});

test('gacha-fx: コンボ音程・配置音・スコア段階・ベスト更新判定', () => {
  const low = FX.comboNotes(0);
  const high = FX.comboNotes(8);
  assert.ok(high.length > low.length, 'コンボで音数が増える');
  assert.ok(high[0] > low[0], 'コンボで音程が上がる');
  for (let i = 1; i < high.length; i++) assert.ok(high[i] > high[i - 1], '上昇アルペジオ');
  assert.ok(FX.placeThumpFreq(9) < FX.placeThumpFreq(1), '大きいピースほど低い');
  assert.equal(FX.scoreGainTier(10), 0);
  assert.equal(FX.scoreGainTier(50), 1);
  assert.equal(FX.scoreGainTier(150), 2);
  assert.equal(FX.scoreGainTier(400), 3);
  assert.equal(FX.shouldCelebrateBest(1000, 1001, false), true);
  assert.equal(FX.shouldCelebrateBest(1000, 1001, true), false);
  assert.equal(FX.shouldCelebrateBest(0, 500, false), false);
  assert.equal(FX.shouldCelebrateBest(1000, 900, false), false);
});

test('gacha-fx.js: DOM観察フックと設定尊重が入っている', () => {
  const src = read('public/js/gacha-fx.js');
  for (const ok of [
    'chaos-fx', 'gacha-results', 'cd-skip', 'MutationObserver',
    'gachaSkip', 'screenShake', 'flashLevel', 'prefers-reduced-motion',
    'getGameInfo', 'BB_GACHA_FX',
  ]) {
    assert.ok(src.includes(ok), `フックなし: ${ok}`);
  }
  assert.ok(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src), '絵文字が含まれている');
});
