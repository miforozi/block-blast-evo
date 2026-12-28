// pass.test.mjs — ブロパス（ブロックブラストパス）の純粋関数・データ整合テスト
// 実行: node --test tests/pass.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

function loadFrontend(files) {
  const ctx = { console };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}
// data.js（アイテム定義）→ buropasu.js（純粋関数。document が無いので DOM 部は動かない）
const ctx = loadFrontend(['public/js/data.js', 'public/js/buropasu.js']);
const D = ctx.BB_DATA;
const BP = ctx.BB_BUROPASU;
const RARITY_ORDER = { N: 0, R: 1, SR: 2, SSR: 3, UR: 4 };

test('経験値カーブ: 序盤サクサク・後半重い・単調増加', () => {
  let prev = 0;
  for (let lv = 1; lv < 50; lv++) {
    const need = BP.xpNeedForLevel(lv);
    assert.ok(need >= prev, `Lv.${lv} の必要XPが前レベル以上`);
    prev = need;
  }
  assert.ok(BP.xpNeedForLevel(1) <= 60, '序盤は軽い');
  assert.ok(BP.xpNeedForLevel(49) >= 500, '後半は重い');
  assert.ok(BP.XP_TOTAL_TO_50 > 11000 && BP.XP_TOTAL_TO_50 < 14000,
    `50到達までの合計XP ${BP.XP_TOTAL_TO_50}`);
});

test('レベル計算: 境界値と溢れ', () => {
  assert.equal(BP.levelFromXp(0).level, 1);
  assert.equal(BP.levelFromXp(BP.xpNeedForLevel(1) - 1).level, 1);
  assert.equal(BP.levelFromXp(BP.xpNeedForLevel(1)).level, 2);
  assert.equal(BP.levelFromXp(BP.XP_TOTAL_TO_50).level, 50);
  assert.equal(BP.levelFromXp(BP.XP_TOTAL_TO_50 + 99999).level, 50);
  assert.equal(BP.levelFromXp(BP.XP_TOTAL_TO_50 + 250).overflow, 250);
});

test('毎日少し遊ぶ人で月末ごろ50到達（ペースシミュレーション）', () => {
  // 想定: ログイン10 + デイリー4個×30 + 全クリア隔日40 + 3プレイ(25+勝ち15×2)
  //       + ウィークリー換算 約100/日 + シーズンミッション換算 約65/日
  const dailyXp = BP.XP_LOGIN + 4 * BP.XP_DAILY_MISSION + BP.XP_DAILY_ALL / 2 +
    (3 * BP.XP_PLAY + 2 * BP.XP_PLAY_WIN) + 100 + 65;
  let state = BP.defaultPassState('2026-12');
  let reachedDay = 0;
  for (let day = 1; day <= 31; day++) {
    const today = `2026-12-${String(day).padStart(2, '0')}`;
    const res = BP.applyXp(state, dailyXp, BP.xpMultiplier('2026-12', today));
    state = { ...state, xp: res.xp, totalXp: res.totalXp, overflowXp: res.overflowXp };
    if (!reachedDay && res.levelAfter >= 50) reachedDay = day;
  }
  assert.ok(reachedDay >= 24 && reachedDay <= 31, `50到達は${reachedDay}日目（月末付近）`);
});

test('ラスト3日は経験値2倍・最終日判定', () => {
  assert.equal(BP.xpMultiplier('2026-12', '2026-12-28'), 1);
  assert.equal(BP.xpMultiplier('2026-12', '2026-12-29'), 2);
  assert.equal(BP.xpMultiplier('2026-12', '2026-12-31'), 2);
  assert.equal(BP.seasonInfo('2026-12', '2026-12-31').isFinalDay, true);
  assert.equal(BP.seasonInfo('2027-02', '2027-02-26').isLast3Days, true);
  assert.equal(BP.seasonInfo('2027-02', '2027-02-25').isLast3Days, false);
  assert.equal(BP.seasonInfo('2026-12', '2026-12-21').daysLeft, 11);
});

test('v49: 年末ラスト3日 XP3倍キャンペーン（2026-12-28〜12-31のみ3倍・2027-01-01で1倍）', () => {
  const M = BP.getBuropasuXpMult;
  assert.equal(BP.YEAR_END_XP_CAMPAIGN.start, '2026-12-28');
  assert.equal(BP.YEAR_END_XP_CAMPAIGN.end, '2026-12-31');
  assert.equal(BP.YEAR_END_XP_CAMPAIGN.mult, 3);
  assert.equal(BP.isYearEndXpCampaign('2026-12-27'), false);
  assert.equal(BP.isYearEndXpCampaign('2026-12-28'), true);
  assert.equal(BP.isYearEndXpCampaign('2026-12-31'), true);
  assert.equal(BP.isYearEndXpCampaign('2027-01-01'), false);
  assert.equal(M('2026-12', '2026-12-27'), 1);
  assert.equal(M('2026-12', '2026-12-28'), 3);
  assert.equal(M('2026-12', '2026-12-29'), 3, 'ラスト3日の2倍と重ねて6倍にしない');
  assert.equal(M('2026-12', '2026-12-31'), 3);
  assert.equal(M('2027-01', '2027-01-01'), 1);
  assert.equal(M('2027-01', '2027-01-15'), 1);
  assert.equal(M('2027-02', '2027-02-26'), 2, 'キャンペーン外は従来どおりラスト3日2倍');
  // 実付与と同じ applyXp を1回だけ通すと12/28はちょうど3倍（二重付与で9倍にならない）
  const state = BP.defaultPassState('2026-12');
  const res = BP.applyXp(state, 25, M('2026-12', '2026-12-28'));
  assert.equal(res.gain, 75);
  const res2 = BP.applyXp(state, 25, M('2027-01', '2027-01-01'));
  assert.equal(res2.gain, 25);
});

test('v50: XP3倍バッジの残り日数がブロパス右上の「終了まで N 日」と一致する', () => {
  assert.equal(BP.bpXp3DaysLeft('2026-12-27'), 0, '期間外は0');
  assert.equal(BP.bpXp3DaysLeft('2026-12-28'), 4, '12/28は終了まで4日（当日込み）');
  assert.equal(BP.bpXp3DaysLeft('2026-12-29'), 3);
  assert.equal(BP.bpXp3DaysLeft('2026-12-30'), 2);
  assert.equal(BP.bpXp3DaysLeft('2026-12-31'), 1);
  assert.equal(BP.bpXp3DaysLeft('2027-01-01'), 0);
  for (const day of ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']) {
    const info = BP.seasonInfo('2026-12', day);
    if (!info.isFinalDay) assert.equal(BP.bpXp3DaysLeft(day), info.daysLeft, day + ' は daysLeft と一致');
  }
  assert.equal(BP.bpXp3Label('2026-12-28'), 'あと4日！XP 3倍（〜12/31）');
  assert.equal(BP.bpXp3Label('2026-12-29'), 'あと3日！XP 3倍（〜12/31）');
  assert.equal(BP.bpXp3Label('2026-12-30'), 'あと2日！XP 3倍（〜12/31）');
  assert.equal(BP.bpXp3Label('2026-12-31'), '今日まで！XP 3倍（〜12/31）');
  assert.ok(!/ラスト3日/.test(BP.bpXp3Label('2026-12-28')), '「ラスト3日」と「終了まで4日」の矛盾文言は使わない');
});

test('溢れ経験値はコイン変換（端数は残る）', () => {
  const state = { ...BP.defaultPassState('2026-12'), xp: BP.XP_TOTAL_TO_50, totalXp: BP.XP_TOTAL_TO_50 };
  const res = BP.applyXp(state, 250, 1);
  assert.equal(res.xp, BP.XP_TOTAL_TO_50);
  assert.equal(res.overflowCoins, 2 * BP.OVERFLOW_COIN);
  assert.equal(res.overflowXp, 50);
});

test('プレミアムゲート: ゴールド到達＋500ジェム', () => {
  const base = BP.defaultPassState('2026-12');
  assert.equal(BP.premiumGate({ ...base, peak: 1249 }, 9999).canUnlock, false, '1249では不可');
  assert.equal(BP.premiumGate({ ...base, peak: 1250 }, 499).canUnlock, false, 'ジェム不足');
  assert.equal(BP.premiumGate({ ...base, peak: 1250 }, 500).canUnlock, true, '条件達成');
  assert.equal(BP.premiumGate({ ...base, peak: 2000, premium: true }, 9999).canUnlock, false, '解放済み');
  // 一度到達すれば下がっても可（peak で判定する）
  const gate = BP.premiumGate({ ...base, peak: 1300 }, 500);
  assert.equal(gate.gold, true);
  assert.equal(BP.PREMIUM_GEM_COST, 500);
  assert.equal(BP.GOLD_PEAK, 1250);
});

test('シーズンレート: 1000スタートで本体レートの増減に追随', () => {
  const state = { ...BP.defaultPassState('2026-12'), baselineRating: 1800 };
  assert.equal(BP.seasonRatingOf(state, 1800), 1000);
  assert.equal(BP.seasonRatingOf(state, 2050), 1250);
  assert.equal(BP.seasonRatingOf(state, 1700), 900);
});

test('報酬表: 全12テーマで無料SRまで・プレミアム5=SSR/10=UR・他は通貨', () => {
  assert.equal(D.BUROPASU.THEMES.length, 12);
  for (const theme of D.BUROPASU.THEMES) {
    const table = BP.rewardTable(theme);
    assert.equal(table.free.length, 50, `${theme.key} 無料50枠`);
    assert.equal(table.premium.length, 50, `${theme.key} プレミアム50枠`);
    let freeItems = 0, freeCurrency = 0;
    for (const r of table.free) {
      if (r.type === 'item') {
        freeItems++;
        assert.ok(RARITY_ORDER[r.rarity] <= RARITY_ORDER.SR,
          `${theme.key} 無料Lv.${r.level} はSRまで（${r.rarity}）`);
        const item = D.findItemAnywhere(r.itemId);
        assert.ok(item, `${r.itemId} がカタログに実在`);
        assert.equal(item.rarity, r.rarity);
        assert.equal(item.kind, r.kind);
      } else {
        freeCurrency++;
        assert.ok(['coin', 'gem', 'consumable', 'ticket'].includes(r.type));
        assert.ok(r.amount > 0);
        if (r.type === 'ticket') {
          assert.equal(r.ticket, 'normal', '無料枠のチケットは通常ガチャチケット');
        }
      }
    }
    assert.ok(freeItems >= 20, `${theme.key} 無料アイテム種類盛りだくさん（${freeItems}点）`);
    assert.ok(freeCurrency >= 10, `${theme.key} 無料にも時々コイン/ジェム`);
    let premGem = 0, premCoin = 0, premTicket = 0, freeTicket = 0;
    for (const r of table.premium) {
      if (r.level % 10 === 0) {
        assert.equal(r.type, 'item');
        assert.equal(r.rarity, 'UR', `${theme.key} プレミアムLv.${r.level} はUR`);
      } else if (r.level % 5 === 0) {
        assert.equal(r.type, 'item');
        assert.equal(r.rarity, 'SSR', `${theme.key} プレミアムLv.${r.level} はSSR`);
      } else {
        assert.ok(r.type === 'coin' || r.type === 'gem' || r.type === 'ticket',
          `${theme.key} プレミアムLv.${r.level} はコイン/ジェム/レアチケット`);
        if (r.type === 'gem') premGem += r.amount;
        else if (r.type === 'coin') premCoin += r.amount;
        else { premTicket += r.amount; assert.equal(r.ticket, 'rare', 'プレミアム枠のチケットはレアガチャチケット'); }
      }
      if (r.type === 'item') {
        const item = D.findItemAnywhere(r.itemId);
        assert.ok(item, `${r.itemId} がカタログに実在`);
        assert.equal(item.rarity, r.rarity);
        assert.ok(RARITY_ORDER[item.rarity] >= RARITY_ORDER.SSR, 'プレミアム品は絶対SSR以上');
      }
    }
    assert.ok(premGem >= 400, `プレミアムのジェム総量 ${premGem}`);
    assert.ok(premCoin >= 40000, `プレミアムのコイン総量 ${premCoin}`);
    assert.ok(premTicket >= 5, `プレミアムのレアチケット総量 ${premTicket}`);
    for (const r of table.free) if (r.type === 'ticket') freeTicket += r.amount;
    assert.ok(freeTicket >= 5, `無料の通常チケット総量 ${freeTicket}`);
  }
});

test('ブロパス品はガチャ・ショップに出ない', () => {
  const passItems = [];
  for (const cat of D.CATALOGS) {
    for (const item of cat.items) if (item.passOnly) passItems.push(item);
  }
  assert.equal(passItems.length, 420, '12テーマ×35点');
  for (const item of passItems) {
    assert.equal(item.price, null, `${item.id} は購入不可（ショップ対象外）`);
    assert.equal(item.source, 'buropasu');
    assert.deepEqual([...(item.gachaSources || [])], [], `${item.id} はガチャ排出元なし`);
    assert.ok(item.obtainLabel.includes('ブロパス限定'), `${item.id} の入手先表示`);
    assert.ok(item.name && item.desc);
  }
  // v42: 日替わりセット（今日のセット）廃止に伴い D.SETS は存在しない
  assert.equal(D.SETS, undefined);
  // ガチャのピックアップにも入っていない
  for (const banner of D.GACHA_BANNERS) {
    for (const pk of banner.pickup || []) {
      assert.ok(!String(pk.id || pk).startsWith('bp_'), `バナー ${banner.id} のピックアップにブロパス品なし`);
    }
  }
  // id 一意
  const ids = passItems.map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('受取可能判定: 遡及受取とプレミアム未解放の扱い', () => {
  const theme = BP.themeForSeason('2026-12');
  const table = BP.rewardTable(theme);
  const xpLv20 = BP.levelFromXp(0).totalTo50; // 使わない（下で直接計算）
  void xpLv20;
  let xp = 0;
  for (let lv = 1; lv < 20; lv++) xp += BP.xpNeedForLevel(lv);
  const state = { ...BP.defaultPassState('2026-12'), xp, claimedFree: { 1: '2026-12-01' } };
  const freeOnly = BP.claimableRewards(state, table);
  assert.equal(freeOnly.length, 19, '無料Lv.2〜20が受取可能（Lv.1受取済み）');
  assert.ok(freeOnly.every((r) => r.track === 'free'));
  const withPremium = BP.claimableRewards({ ...state, premium: true }, table);
  assert.equal(withPremium.length, 19 + 20, '後から解放しても過去分を遡って受け取れる');
});

test('シーズン終了の自動付与: 未受取だけ・プレミアム未解放分は対象外', () => {
  const theme = BP.themeForSeason('2026-12');
  const table = BP.rewardTable(theme);
  const state = {
    ...BP.defaultPassState('2026-12'),
    xp: BP.XP_TOTAL_TO_50, totalXp: BP.XP_TOTAL_TO_50,
    premium: false,
    claimedFree: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, '2026-12-10'])),
  };
  const settled = BP.settleSeason(state, table);
  assert.equal(settled.grants.length, 20, '無料の未受取20件だけ自動付与');
  assert.ok(settled.grants.every((r) => r.track === 'free' && r.level > 30));
  assert.equal(settled.summary.level, 50);
  const settledPremium = BP.settleSeason({ ...state, premium: true, claimedPremium: { 5: 'x' } }, table);
  assert.equal(settledPremium.grants.length, 20 + 49, 'プレミアム解放済みなら未受取分も自動付与');
});

test('ミッション受取の差分検出', () => {
  const missions = {
    dailyIds: ['a', 'b', 'c'], dailyClaimed: ['a'],
    weeklyClaimed: ['w1'], achClaimed: [],
  };
  const first = BP.missionClaimDiff(null, missions, '2026-12-21', '2026-12-21');
  assert.equal(first.dailyNew, 1);
  assert.equal(first.weeklyNew, 1);
  const second = BP.missionClaimDiff(first.nextSeen,
    { ...missions, dailyClaimed: ['a', 'b', 'c'], achClaimed: ['ach1'] },
    '2026-12-21', '2026-12-21');
  assert.equal(second.dailyNew, 2);
  assert.equal(second.dailyAll, true, 'デイリー全クリア検出');
  assert.equal(second.achNew, 1);
  assert.equal(second.xp, 2 * BP.XP_DAILY_MISSION + BP.XP_ACH_MISSION);
  const nextDay = BP.missionClaimDiff(second.nextSeen,
    { dailyIds: ['x'], dailyClaimed: [], weeklyClaimed: ['w1'], achClaimed: ['ach1'] },
    '2026-12-22', '2026-12-21');
  assert.equal(nextDay.xp, 0, '日付が変わっても二重に付かない');
});

test('シーズン限定ミッション: stats増分で進む', () => {
  const mission = BP.SEASON_MISSIONS[0];
  const baseline = BP.statsBaselineOf({ games: 100, lines: 500 });
  const prog = BP.seasonMissionProgress(mission, { games: 100 + mission.target }, baseline);
  assert.equal(prog.done, true);
  const prog2 = BP.seasonMissionProgress(mission, { games: 105 }, baseline);
  assert.equal(prog2.progress, 5);
  assert.equal(prog2.done, false);
  const totalXp = BP.SEASON_MISSIONS.reduce((a, m) => a + m.xp, 0);
  assert.equal(totalXp, 2000);
});

test('月替わりルール変更: 実際にボーナスが付く計算', () => {
  const twists = [1, 2, 3, 4].map((m) => BP.twistForTheme(BP.themeForMonth(m)));
  assert.equal(new Set(twists.map((t) => t.id)).size, 4, '月ごとに変化する');
  assert.deepEqual({ ...BP.twistBonus(twists[0], { mode: 'ソロ', score: 12345 }) }, { coin: 61, gem: 0 });
  assert.deepEqual({ ...BP.twistBonus(twists[0], { mode: 'CPU対戦', score: 12345 }) }, { coin: 0, gem: 0 });
  assert.deepEqual({ ...BP.twistBonus(twists[1], { won: true, twistGemToday: 0 }) }, { coin: 0, gem: 1 });
  assert.deepEqual({ ...BP.twistBonus(twists[1], { won: true, twistGemToday: 3 }) }, { coin: 0, gem: 0 });
  assert.deepEqual({ ...BP.twistBonus(twists[2], { maxCombo: 9 }) }, { coin: 135, gem: 0 });
  assert.deepEqual({ ...BP.twistBonus(twists[2], { maxCombo: 4 }) }, { coin: 0, gem: 0 });
  assert.deepEqual({ ...BP.twistBonus(twists[3], { allClears: 2 }) }, { coin: 300, gem: 0 });
});

test('シーズンランキング: 決定的に計算され自分が入る', () => {
  const rows = BP.rankingList('2026-12', 21, 31, { name: 'テスト', xp: 6000, totalXp: 6000 }, null);
  assert.equal(rows.length, 30);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].xp >= rows[i].xp, '降順');
  const me = rows.filter((r) => r.isMe);
  assert.equal(me.length, 1);
  assert.equal(me[0].rank, rows.indexOf(me[0]) + 1);
  const rows2 = BP.rankingList('2026-12', 21, 31, { name: 'テスト', xp: 6000, totalXp: 6000 }, null);
  assert.deepEqual(rows.map((r) => r.xp), rows2.map((r) => r.xp), '同じ条件では同じ結果');
  const early = BP.rankingList('2026-12', 1, 31, { name: 'テスト', xp: 0, totalXp: 0 }, null);
  const late = BP.rankingList('2026-12', 31, 31, { name: 'テスト', xp: 0, totalXp: 0 }, null);
  assert.ok(late[0].xp > early[0].xp, 'シーズンが進むほどライバルも伸びる');
});

test('復刻: 終了3ヶ月後から購入可・それまでは復刻予定', () => {
  assert.equal(BP.rerunStatus('2026-12', '2026-12').state, 'current');
  assert.equal(BP.rerunStatus('2026-12', '2027-01').state, 'planned');
  assert.equal(BP.rerunStatus('2026-12', '2027-03').state, 'planned');
  assert.equal(BP.rerunStatus('2026-12', '2027-04').state, 'available');
  assert.equal(BP.rerunStatus('2026-11', '2027-04').state, 'none', 'epoch前は存在しない');
  assert.equal(BP.themeReleased(BP.themeForMonth(12), '2026-12'), true);
  assert.equal(BP.themeReleased(BP.themeForMonth(1), '2026-12'), false, '1月テーマは未公開');
  assert.equal(BP.themeReleased(BP.themeForMonth(1), '2027-01'), true);
});

test('テーマとシーズンの対応', () => {
  assert.equal(BP.themeForSeason('2026-12').name, 'ほしふるウィンター');
  assert.equal(BP.themeForSeason('2027-12').key, 'starwinter', '翌年も同じ月テーマ');
  assert.equal(BP.addMonthsToSeason('2026-12', 1), '2027-01');
  assert.equal(BP.addMonthsToSeason('2027-01', -1), '2026-12');
  assert.equal(BP.monthsBetweenSeasons('2026-12', '2027-04'), 4);
});
