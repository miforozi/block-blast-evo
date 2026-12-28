/* ブラストパズル ブロパス
   1ヶ月シーズン（カレンダー月と同期）・50レベル・月替わりテーマ・専用タブ。
   既存ファイルには触れず、DOM注入＋window.BB_APP フック＋localStorage で動く
   （features.js と同じ作法）。報酬のみ・ペナルティなし。絵文字なし。
   状態は bb_buropasu_v1 に保存し、プロフィール P.buropasu にも写す
   （本体 mergeProfile が未知キーを落とす現行仕様では localStorage が正。
    本体に buropasu の初期値が入ればサーバー同期にも乗る）。
   アイテム定義は data.js の BB_DATA.BUROPASU（テーマ・スロット）が正。 */
(function () {
'use strict';

/* ================= 純粋関数（テスト対象） ================= */
var MAX_LEVEL = 50;
var PREMIUM_GEM_COST = 500;
var GOLD_PEAK = 1250;          // シーズンレート最高1250以上でゴールド到達
var SEASON_RATING_START = 1000;
var XP_LOGIN = 10;             // ログインだけでも極小
var XP_DAILY_MISSION = 30;     // デイリー1個で少し
var XP_DAILY_ALL = 80;         // デイリー全クリアボーナス
var XP_WEEKLY_MISSION = 90;    // ウィークリーで多め
var XP_ACH_MISSION = 60;       // 実績1個
var XP_PLAY = 25;              // 遊ぶだけでも少し（どのモードでも）
var XP_PLAY_WIN = 15;          // 勝ち・クリアで少し増える
var XP_FINAL_GIFT = 300;       // 最終日イベントの贈り物
var OVERFLOW_XP_UNIT = 100;    // 50到達後の余りは100XPごとにコイン変換
var OVERFLOW_COIN = 200;
var DUP_COIN = { N: 200, R: 500, SR: 1200, SSR: 3000, UR: 6000 }; // 所持済み品の変換
var RERUN_PRICE = {          // 復刻購入価格（シーズン終了から3ヶ月後）
  N: { coin: 800 }, R: { coin: 2000 }, SR: { gem: 40 },
  SSR: { gem: 120 }, UR: { gem: 250 }
};
var RERUN_AFTER_MONTHS = 3;
/* v41: ガチャチケット報酬（無料＝通常ガチャチケット／ブロパスプレミアム＝レアガチャチケット） */
var FREE_TICKET_LEVELS = { 3: 1, 11: 1, 18: 1, 26: 2, 33: 2, 41: 3, 47: 3 };
var PREMIUM_TICKET_LEVELS = { 2: 1, 7: 1, 13: 1, 22: 1, 32: 2, 43: 2, 47: 2 };
var TICKET_NAME = { normal: '通常ガチャチケット', rare: 'レアガチャチケット' };

function pad2(n) { return (n < 10 ? '0' : '') + n; }
function dateStr(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function seasonKeyOf(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
}
function parseSeasonKey(key) {
  var m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]) };
}
function addMonthsToSeason(key, n) {
  var p = parseSeasonKey(key);
  if (!p) return key;
  var total = p.year * 12 + (p.month - 1) + n;
  return Math.floor(total / 12) + '-' + pad2((total % 12) + 1);
}
function monthsBetweenSeasons(a, b) {
  var pa = parseSeasonKey(a), pb = parseSeasonKey(b);
  if (!pa || !pb) return 0;
  return (pb.year - pa.year) * 12 + (pb.month - pa.month);
}
function daysInSeason(key) {
  var p = parseSeasonKey(key);
  if (!p) return 30;
  return new Date(p.year, p.month, 0).getDate();
}
function bpData(data) {
  if (data && data.THEMES) return data;
  var d = (typeof globalThis !== 'undefined' && globalThis.BB_DATA) || null;
  return (d && d.BUROPASU) || null;
}
function themeForMonth(month, data) {
  var bp = bpData(data);
  if (!bp) return null;
  for (var i = 0; i < bp.THEMES.length; i++) {
    if (bp.THEMES[i].month === month) return bp.THEMES[i];
  }
  return bp.THEMES[0];
}
function themeForSeason(key, data) {
  var p = parseSeasonKey(key);
  return p ? themeForMonth(p.month, data) : null;
}
/* シーズン情報: 期間・残り日数・ラストスパート（終了3日前から経験値2倍）・最終日 */
function seasonInfo(key, today) {
  var p = parseSeasonKey(key) || parseSeasonKey(seasonKeyOf());
  var days = daysInSeason(key);
  var start = p.year + '-' + pad2(p.month) + '-01';
  var end = p.year + '-' + pad2(p.month) + '-' + pad2(days);
  today = today || dateStr();
  var dayIndex = 1;
  if (today > end) dayIndex = days;
  else if (today >= start) dayIndex = Number(today.slice(8, 10)) || 1;
  var daysLeft = Math.max(0, days - dayIndex + (today <= end ? 1 : 0));
  if (today > end) daysLeft = 0;
  return {
    key: key, year: p.year, month: p.month, start: start, end: end,
    daysInMonth: days, dayIndex: dayIndex, daysLeft: daysLeft,
    isLast3Days: today >= p.year + '-' + pad2(p.month) + '-' + pad2(days - 2) && today <= end,
    isFinalDay: today === end
  };
}
function xpMultiplier(key, today) {
  return seasonInfo(key, today).isLast3Days ? 2 : 1;
}
/* v49: 12月ブロパス「残り3日 XP3倍キャンペーン」（2026-12-28〜2026-12-31 JST限定）
   ・この期間は通常のラスト3日2倍より優先して3倍（2倍×3倍=6倍にはしない）。
   ・2027-01-01になると自動で通常倍率（1倍）へ戻る。
   ・XPを付与する経路は gainXp に一本化し、gainXp の中で getBuropasuXpMult を1回だけ掛ける。 */
var YEAR_END_XP_CAMPAIGN = { start: '2026-12-28', end: '2026-12-31', mult: 3, until: '12/31' };
function jstDateStr(d) {
  d = d || new Date();
  var t = new Date(d.getTime() + 9 * 3600 * 1000);
  return t.getUTCFullYear() + '-' + pad2(t.getUTCMonth() + 1) + '-' + pad2(t.getUTCDate());
}
function isYearEndXpCampaign(today) {
  var t = today || jstDateStr();
  return t >= YEAR_END_XP_CAMPAIGN.start && t <= YEAR_END_XP_CAMPAIGN.end;
}
/* v50: キャンペーン残り日数（当日込み。12/28→4、12/29→3、12/30→2、12/31→1）
   ブロパス右上の「終了まで N 日」（seasonInfo.daysLeft と同じ数え方）とバッジの文言を一致させる。 */
function bpXp3DaysLeft(today) {
  var t = today || jstDateStr();
  if (!isYearEndXpCampaign(t)) return 0;
  var e = YEAR_END_XP_CAMPAIGN.end.split('-'), c = t.split('-');
  var dEnd = Date.UTC(Number(e[0]), Number(e[1]) - 1, Number(e[2]));
  var dNow = Date.UTC(Number(c[0]), Number(c[1]) - 1, Number(c[2]));
  return Math.max(1, Math.round((dEnd - dNow) / 86400000) + 1);
}
function bpXp3Label(today) {
  var t = today || jstDateStr();
  var d = bpXp3DaysLeft(t);
  if (d <= 1) return '今日まで！XP 3倍（〜' + YEAR_END_XP_CAMPAIGN.until + '）';
  return 'あと' + d + '日！XP 3倍（〜' + YEAR_END_XP_CAMPAIGN.until + '）';
}
function getBuropasuXpMult(seasonKey, today) {
  var t = today || jstDateStr();
  if (isYearEndXpCampaign(t)) return YEAR_END_XP_CAMPAIGN.mult;
  return xpMultiplier(seasonKey || seasonKeyOf(), t);
}
function bpXp3BadgeHTML(today) {
  var t = today || jstDateStr();
  if (!isYearEndXpCampaign(t)) return '';
  return '<span class="bp-xp3-badge">' + ico('sparkle', 14) + '<span>' + esc(bpXp3Label(t)) + '</span></span>';
}

/* 経験値カーブ: 序盤はサクサク、後半は重く。
   毎日少し遊ぶ人（ログイン＋デイリー数個＋数ゲーム＋ウィークリー）で
   月末ごろ50到達になるよう、合計を約12,500XPに置く。 */
function xpNeedForLevel(level) {
  var lv = Math.max(1, Math.min(MAX_LEVEL - 1, Math.floor(Number(level) || 1)));
  return Math.round((40 + Math.pow(lv, 1.6) * 1.1) / 10) * 10;
}
var XP_CUMULATIVE = [0];
for (var _lv = 1; _lv < MAX_LEVEL; _lv++) {
  XP_CUMULATIVE.push(XP_CUMULATIVE[_lv - 1] + xpNeedForLevel(_lv));
}
var XP_TOTAL_TO_50 = XP_CUMULATIVE[MAX_LEVEL - 1];
function levelFromXp(xp) {
  xp = Math.max(0, Math.floor(Number(xp) || 0));
  var level = 1;
  while (level < MAX_LEVEL && xp >= XP_CUMULATIVE[level]) level++;
  var into = xp - XP_CUMULATIVE[level - 1];
  var need = level >= MAX_LEVEL ? 0 : xpNeedForLevel(level);
  return {
    level: level, into: into, need: need,
    overflow: level >= MAX_LEVEL ? xp - XP_TOTAL_TO_50 : 0,
    totalTo50: XP_TOTAL_TO_50
  };
}
/* 経験値を加算する純粋関数。state は書き換えず、差分を返す。
   50到達後の余りは100XPごとにコインへ変換（端数は overflowXp に残る）。 */
function applyXp(state, amount, multiplier) {
  var mul = multiplier || 1;
  var gain = Math.max(0, Math.floor((Number(amount) || 0) * mul));
  var before = levelFromXp(state.xp);
  var xp = Math.max(0, Math.floor(Number(state.xp) || 0)) + gain;
  var totalXp = Math.max(0, Math.floor(Number(state.totalXp) || 0)) + gain;
  var overflowXp = Math.max(0, Math.floor(Number(state.overflowXp) || 0));
  var overflowCoins = 0;
  if (xp > XP_TOTAL_TO_50) {
    overflowXp += xp - XP_TOTAL_TO_50;
    xp = XP_TOTAL_TO_50;
  }
  while (overflowXp >= OVERFLOW_XP_UNIT) {
    overflowXp -= OVERFLOW_XP_UNIT;
    overflowCoins += OVERFLOW_COIN;
  }
  var after = levelFromXp(xp);
  return {
    gain: gain, xp: xp, totalXp: totalXp, overflowXp: overflowXp,
    overflowCoins: overflowCoins,
    levelBefore: before.level, levelAfter: after.level,
    leveledUp: after.level > before.level
  };
}

/* 報酬表: テーマごとに50レベル分。無料は data.js のスロット定義どおり
   （SRまで＋時々コイン/エメラルド/消費アイテム）、プレミアムは5レベルごとに
   SSR品・10レベルごとにUR品・それ以外はコイン/エメラルド。 */
function premiumCurrencyForLevel(level) {
  if (level % 3 === 0) return { type: 'gem', amount: 10 + level };
  return { type: 'coin', amount: 800 + level * 50 };
}
function rewardTable(theme, data) {
  var bp = bpData(data);
  var free = [], premium = [];
  for (var lv = 1; lv <= MAX_LEVEL; lv++) {
    var f = bp && bp.FREE_SLOTS[lv];
    if (FREE_TICKET_LEVELS[lv]) {
      /* v41: 無料ブロパスのガチャチケット報酬（通常ガチャチケット） */
      free.push({ level: lv, track: 'free', type: 'ticket', ticket: 'normal', amount: FREE_TICKET_LEVELS[lv] });
    } else if (f && f.type === 'item') {
      free.push({ level: lv, track: 'free', type: 'item', kind: f.kind, rarity: f.rarity,
        itemId: bp.itemId(theme.key, 'f' + lv) });
    } else if (f) {
      free.push({ level: lv, track: 'free', type: f.type,
        itemId: f.itemId || null, amount: f.amount || 0 });
    }
    if (PREMIUM_TICKET_LEVELS[lv]) {
      /* v41: ブロパスプレミアムのガチャチケット報酬（レアガチャチケット） */
      premium.push({ level: lv, track: 'premium', type: 'ticket', ticket: 'rare', amount: PREMIUM_TICKET_LEVELS[lv] });
    } else {
      var p = bp && bp.PREMIUM_ITEMS[lv];
      if (p) {
        premium.push({ level: lv, track: 'premium', type: 'item', kind: p.kind,
          rarity: p.rarity, itemId: bp.itemId(theme.key, 'p' + lv) });
      } else {
        var cur = premiumCurrencyForLevel(lv);
        premium.push({ level: lv, track: 'premium', type: cur.type, amount: cur.amount });
      }
    }
  }
  return { free: free, premium: premium };
}
function isClaimed(state, r) {
  var bag = r.track === 'premium' ? state.claimedPremium : state.claimedFree;
  return !!(bag && bag[r.level]);
}
/* いま受け取れる報酬（到達済みレベル・未受取・プレミアムは解放済みのみ）。
   プレミアムを後から解放しても過去レベル分を遡って受け取れる。 */
function claimableRewards(state, table) {
  var level = levelFromXp(state.xp).level;
  var out = [];
  table.free.forEach(function (r) {
    if (r.level <= level && !isClaimed(state, r)) out.push(r);
  });
  if (state.premium) {
    table.premium.forEach(function (r) {
      if (r.level <= level && !isClaimed(state, r)) out.push(r);
    });
  }
  return out;
}
/* シーズン終了時の自動付与対象（未受取の到達済み報酬全部）。
   プレミアム未解放分は対象外（解放していない枠はもらえない）。 */
function settleSeason(state, table) {
  var grants = claimableRewards(state, table);
  var info = levelFromXp(state.xp);
  return {
    grants: grants,
    summary: {
      season: state.season, level: info.level, premium: !!state.premium,
      totalXp: Math.floor(Number(state.totalXp) || 0),
      autoGranted: grants.length
    }
  };
}

/* プレミアム解放ゲート: ゴールド到達（最高レート1250以上、一度到達すれば
   下がっても可）＋500エメラルド（シーズンごとに毎回払う）。 */
function premiumGate(state, gems) {
  var peak = Math.floor(Number(state.peak) || SEASON_RATING_START);
  var gold = peak >= GOLD_PEAK;
  var afford = Math.floor(Number(gems) || 0) >= PREMIUM_GEM_COST;
  return {
    gold: gold, afford: afford, peak: peak,
    already: !!state.premium,
    canUnlock: !state.premium && gold && afford,
    needPeak: Math.max(0, GOLD_PEAK - peak),
    needGems: Math.max(0, PREMIUM_GEM_COST - Math.floor(Number(gems) || 0))
  };
}
/* シーズンレート: 1000スタート、本体レートのシーズン開始時からの増減に追随 */
function seasonRatingOf(state, profileRating) {
  var base = state.baselineRating == null ? profileRating : state.baselineRating;
  return SEASON_RATING_START + (Math.floor(Number(profileRating) || SEASON_RATING_START) -
    Math.floor(Number(base) || SEASON_RATING_START));
}

/* ミッション受取の差分検出（本体プロフィールの claimed 配列を見る）。
   戻り値: 新しく受け取った件数と、デイリー全クリア到達かどうか。 */
function missionClaimDiff(seen, missions, today, weekKey) {
  seen = seen || {};
  missions = missions || {};
  var dailyIds = missions.dailyIds || [];
  var dailyClaimed = missions.dailyClaimed || [];
  var weeklyClaimed = missions.weeklyClaimed || [];
  var achClaimed = missions.achClaimed || [];
  function newOnes(prevList, curList) {
    var prev = {};
    (prevList || []).forEach(function (id) { prev[String(id)] = 1; });
    return curList.filter(function (id) { return !prev[String(id)]; });
  }
  var dailyNew, weeklyNew;
  if (seen.date !== today) dailyNew = dailyClaimed.slice();      // 日付が変わったら今日の分は全部新規
  else dailyNew = newOnes(seen.daily, dailyClaimed);
  if (seen.week !== weekKey) weeklyNew = weeklyClaimed.slice();
  else weeklyNew = newOnes(seen.weekly, weeklyClaimed);
  var achNew = newOnes(seen.ach, achClaimed);
  var dailyAll = dailyIds.length > 0 && dailyClaimed.length >= dailyIds.length;
  return {
    dailyNew: dailyNew.length, weeklyNew: weeklyNew.length, achNew: achNew.length,
    dailyAll: dailyAll,
    xp: dailyNew.length * XP_DAILY_MISSION + weeklyNew.length * XP_WEEKLY_MISSION +
        achNew.length * XP_ACH_MISSION,
    nextSeen: {
      date: today, daily: dailyClaimed.slice(),
      week: weekKey, weekly: weeklyClaimed.slice(), ach: achClaimed.slice()
    }
  };
}
function weekKeyOf(d) {
  d = d || new Date();
  var day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  var dow = (day.getDay() + 6) % 7; // 月曜=0
  day.setDate(day.getDate() - dow);
  return dateStr(day);
}

/* シーズン限定ミッション: 本体 stats のシーズン開始時からの増分で進む。
   経験値は多め（合計2,000XP）。 */
var SEASON_MISSIONS = [
  { id: 'sm_games', name: 'シーズンで40回あそぼう', metric: 'games', target: 40, xp: 200 },
  { id: 'sm_lines', name: 'ラインを150本消そう', metric: 'lines', target: 150, xp: 250 },
  { id: 'sm_allclear', name: '全消しを6回決めよう', metric: 'allClears', target: 6, xp: 300 },
  { id: 'sm_wins', name: '対戦で12回勝とう', metric: 'wins', target: 12, xp: 350 },
  { id: 'sm_stage', name: 'ステージを25個クリアしよう', metric: 'stageClears', target: 25, xp: 400 },
  { id: 'sm_place', name: 'ブロックを2000個置こう', metric: 'placements', target: 2000, xp: 500 }
];
function statValue(stats, metric) {
  stats = stats || {};
  if (metric === 'wins') {
    return (Number(stats.cpuWins) || 0) + (Number(stats.onlineWins) || 0) +
      Math.max(0, (Number(stats.wins) || 0) - (Number(stats.cpuWins) || 0) - (Number(stats.onlineWins) || 0));
  }
  return Number(stats[metric]) || 0;
}
function seasonMissionProgress(mission, stats, baseline) {
  var cur = statValue(stats, mission.metric);
  var base = baseline && baseline[mission.metric] != null
    ? Number(baseline[mission.metric]) || 0 : cur;
  var progress = Math.max(0, cur - base);
  return { progress: Math.min(progress, mission.target), raw: progress,
    target: mission.target, done: progress >= mission.target };
}
function statsBaselineOf(stats) {
  var out = {};
  SEASON_MISSIONS.forEach(function (m) { out[m.metric] = statValue(stats, m.metric); });
  return out;
}

/* v52: パスミッション（本体ミッション画面へ統合）。
   デイリー／ウィークリーは本体 stats の差分（初回作成・日付/週リセット時点をベースライン）で進む。 */
var PASS_DAILY_MISSIONS = [
  { id: 'pd_games', name: '今日3回あそぼう', metric: 'games', target: 3, xp: 40 },
  { id: 'pd_wins', name: '今日1回勝とう', metric: 'wins', target: 1, xp: 40 },
  { id: 'pd_lines', name: '今日ラインを20本消そう', metric: 'lines', target: 20, xp: 40 }
];
var PASS_WEEKLY_MISSIONS = [
  { id: 'pw_games', name: '今週15回あそぼう', metric: 'games', target: 15, xp: 100 },
  { id: 'pw_wins', name: '今週5回勝とう', metric: 'wins', target: 5, xp: 100 },
  { id: 'pw_lines', name: '今週ラインを100本消そう', metric: 'lines', target: 100, xp: 100 }
];
function bpStatVal(stats, metric) {
  stats = stats || {};
  if (metric === 'wins') return statValue(stats, 'wins');
  return Number(stats[metric]) || 0;
}
function passBaselineOf(stats, list) {
  var out = {};
  (list || PASS_DAILY_MISSIONS.concat(PASS_WEEKLY_MISSIONS)).forEach(function (m) {
    if (out[m.metric] == null) out[m.metric] = bpStatVal(stats, m.metric);
  });
  return out;
}
function passMissionProgress(mission, stats, baseline) {
  var cur = bpStatVal(stats, mission.metric);
  var base = baseline && baseline[mission.metric] != null ? Number(baseline[mission.metric]) || 0 : cur;
  var raw = Math.max(0, cur - base);
  return { progress: Math.min(raw, mission.target), raw: raw, target: mission.target, done: raw >= mission.target };
}

/* 月替わりルール変更（シーズン限定モードの小さな変化）。
   本体のコア判定（コンボ猶予・スコア計算そのもの）には触れないため、
   変化は「結果時にブロパス側から実際にボーナスを付与する」形で実装する。
   表示だけでなく、コイン/エメラルドが本当に入る。 */
var TWISTS = [
  { id: 'score_coin', name: 'スコアコインボーナス',
    desc: 'ソロ・ステージ・タイムアタックの結果で、スコア200点ごとにコイン1枚（最大500枚）追加でもらえる。' },
  { id: 'win_gem', name: '勝利エメラルドボーナス',
    desc: '対戦勝利・ステージクリアのたびにエメラルド1個追加（1日3個まで）。' },
  { id: 'combo_coin', name: 'コンボコインボーナス',
    desc: '1プレイで最大コンボ5以上を出すと、結果でコンボ数×15コイン（最大600枚）追加でもらえる。' },
  { id: 'allclear_coin', name: '全消しコインボーナス',
    desc: '1プレイ中の全消し1回ごとにコイン150枚（最大750枚）結果で追加でもらえる。' }
];
function twistForTheme(theme) {
  var month = theme ? theme.month : 1;
  return TWISTS[(month - 1) % TWISTS.length];
}
function twistBonus(twist, run) {
  run = run || {};
  if (!twist) return { coin: 0, gem: 0 };
  if (twist.id === 'score_coin') {
    if (!/ソロ|ステージ|タイム/.test(String(run.mode || ''))) return { coin: 0, gem: 0 };
    return { coin: Math.min(500, Math.floor((Number(run.score) || 0) / 200)), gem: 0 };
  }
  if (twist.id === 'win_gem') {
    if (!run.won) return { coin: 0, gem: 0 };
    var left = Math.max(0, 3 - (Number(run.twistGemToday) || 0));
    return { coin: 0, gem: Math.min(1, left) };
  }
  if (twist.id === 'combo_coin') {
    var combo = Number(run.maxCombo) || 0;
    return { coin: combo >= 5 ? Math.min(600, combo * 15) : 0, gem: 0 };
  }
  if (twist.id === 'allclear_coin') {
    return { coin: Math.min(750, Math.max(0, Number(run.allClears) || 0) * 150), gem: 0 };
  }
  return { coin: 0, gem: 0 };
}

/* v52: シーズンランキングはオンライン（/api/buropasu/ranking）の実プレイヤーだけ。
   CPUライバル・シード擬似乱数は完全廃止。サーバー応答の行を表示用に整形する純粋関数。 */
function rankingList(rows) {
  var list = Array.isArray(rows) ? rows : [];
  var out = list.map(function (r, i) {
    var xp = Math.max(0, Math.floor(Number(r && r.xp) || 0));
    var lv = Math.floor(Number(r && r.level) || 0);
    if (!lv) lv = levelFromXp(xp).level;
    return {
      rank: Math.max(1, Math.floor(Number(r && r.rank) || (i + 1))),
      name: String((r && r.name) || 'プレイヤー'),
      xp: xp,
      level: Math.max(1, Math.min(MAX_LEVEL, lv)),
      isMe: !!(r && r.isMe)
    };
  });
  out.sort(function (a, b) { return a.rank - b.rank || b.xp - a.xp || (a.isMe ? -1 : (b.isMe ? 1 : 0)); });
  return out;
}
/* 復刻: テーマのシーズン終了から3ヶ月経ったらコイン/エメラルドで買える。
   それまでは「復刻予定」。epoch より前のシーズンは存在しない扱い。 */
function rerunStatus(themeSeasonKey, currentSeasonKey, epoch) {
  epoch = epoch || '2026-12';
  if (monthsBetweenSeasons(epoch, themeSeasonKey) < 0) return { state: 'none' };
  var sinceEnd = monthsBetweenSeasons(themeSeasonKey, currentSeasonKey);
  if (sinceEnd <= 0) return { state: 'current' };
  if (sinceEnd > RERUN_AFTER_MONTHS) return { state: 'available', monthsSinceEnd: sinceEnd - 1 };
  return { state: 'planned', monthsSinceEnd: sinceEnd - 1,
    availableInMonths: RERUN_AFTER_MONTHS - (sinceEnd - 1) };
}
/* テーマが初公開されるシーズン（epoch 以降で最初にその月が来るシーズン） */
function themeFirstSeason(theme, epoch) {
  epoch = epoch || '2026-12';
  var p = parseSeasonKey(epoch);
  var year = theme.month >= p.month ? p.year : p.year + 1;
  return year + '-' + pad2(theme.month);
}
function themeReleased(theme, currentSeasonKey, epoch) {
  return monthsBetweenSeasons(themeFirstSeason(theme, epoch), currentSeasonKey) >= 0;
}

function defaultPassState(seasonKey) {
  return {
    v: 1, season: seasonKey, xp: 0, totalXp: 0, overflowXp: 0,
    premium: false, claimedFree: {}, claimedPremium: {},
    baselineRating: null, peak: SEASON_RATING_START,
    lastLogin: '', missionSeen: null, missionBaselineDone: false,
    dailyBonusDate: '', seasonMissionsClaimed: {}, statsBaseline: null,
    passBaselineDone: false, passDailyDate: '', passDailyBase: null, passDailyClaimed: {},
    passWeekKey: '', passWeeklyBase: null, passWeeklyClaimed: {},
    stampGranted: false, finalGiftClaimed: false,
    twistDay: { date: '', gem: 0 },
    participated: false, history: [], pendingSummary: null
  };
}
function normalizePassState(raw, seasonKey) {
  var base = defaultPassState(seasonKey);
  if (!raw || typeof raw !== 'object') return base;
  Object.keys(base).forEach(function (k) {
    if (raw[k] !== undefined) base[k] = raw[k];
  });
  if (!base.claimedFree || typeof base.claimedFree !== 'object') base.claimedFree = {};
  if (!base.claimedPremium || typeof base.claimedPremium !== 'object') base.claimedPremium = {};
  if (!base.seasonMissionsClaimed || typeof base.seasonMissionsClaimed !== 'object') base.seasonMissionsClaimed = {};
  if (!base.passDailyClaimed || typeof base.passDailyClaimed !== 'object') base.passDailyClaimed = {};
  if (!base.passWeeklyClaimed || typeof base.passWeeklyClaimed !== 'object') base.passWeeklyClaimed = {};
  if (!Array.isArray(base.history)) base.history = [];
  if (!base.twistDay || typeof base.twistDay !== 'object') base.twistDay = { date: '', gem: 0 };
  return base;
}

/* v45: データリセット時にブロパスのローカル状態も完全初期化する */
if (typeof window !== 'undefined') {
  window.BB_BUROPASU_RESET = function () {
    try { S = defaultPassState(seasonKeyOf()); saveState(); } catch (e) { /* noop */ }
    try { closeBpModal(); } catch (e2) { /* noop */ }
  };
}

var PURE = {
  MAX_LEVEL: MAX_LEVEL, PREMIUM_GEM_COST: PREMIUM_GEM_COST, GOLD_PEAK: GOLD_PEAK,
  XP_LOGIN: XP_LOGIN, XP_DAILY_MISSION: XP_DAILY_MISSION, XP_DAILY_ALL: XP_DAILY_ALL,
  XP_WEEKLY_MISSION: XP_WEEKLY_MISSION, XP_ACH_MISSION: XP_ACH_MISSION,
  XP_PLAY: XP_PLAY, XP_PLAY_WIN: XP_PLAY_WIN, XP_FINAL_GIFT: XP_FINAL_GIFT,
  OVERFLOW_XP_UNIT: OVERFLOW_XP_UNIT, OVERFLOW_COIN: OVERFLOW_COIN,
  DUP_COIN: DUP_COIN, RERUN_PRICE: RERUN_PRICE, RERUN_AFTER_MONTHS: RERUN_AFTER_MONTHS,
  SEASON_MISSIONS: SEASON_MISSIONS, TWISTS: TWISTS,
  PASS_DAILY_MISSIONS: PASS_DAILY_MISSIONS, PASS_WEEKLY_MISSIONS: PASS_WEEKLY_MISSIONS,
  bpStatVal: bpStatVal, passBaselineOf: passBaselineOf, passMissionProgress: passMissionProgress,
  dateStr: dateStr, seasonKeyOf: seasonKeyOf, parseSeasonKey: parseSeasonKey,
  addMonthsToSeason: addMonthsToSeason, monthsBetweenSeasons: monthsBetweenSeasons,
  daysInSeason: daysInSeason, seasonInfo: seasonInfo, xpMultiplier: xpMultiplier,
  YEAR_END_XP_CAMPAIGN: YEAR_END_XP_CAMPAIGN, jstDateStr: jstDateStr,
  isYearEndXpCampaign: isYearEndXpCampaign, getBuropasuXpMult: getBuropasuXpMult,
  bpXp3DaysLeft: bpXp3DaysLeft, bpXp3Label: bpXp3Label,
  themeForMonth: themeForMonth, themeForSeason: themeForSeason,
  xpNeedForLevel: xpNeedForLevel, XP_TOTAL_TO_50: XP_TOTAL_TO_50,
  levelFromXp: levelFromXp, applyXp: applyXp,
  premiumCurrencyForLevel: premiumCurrencyForLevel, rewardTable: rewardTable,
  claimableRewards: claimableRewards, settleSeason: settleSeason,
  premiumGate: premiumGate, seasonRatingOf: seasonRatingOf,
  FREE_TICKET_LEVELS: FREE_TICKET_LEVELS, PREMIUM_TICKET_LEVELS: PREMIUM_TICKET_LEVELS,
  missionClaimDiff: missionClaimDiff, weekKeyOf: weekKeyOf,
  statValue: statValue, seasonMissionProgress: seasonMissionProgress,
  statsBaselineOf: statsBaselineOf, twistForTheme: twistForTheme, twistBonus: twistBonus,
  rankingList: rankingList, rerunStatus: rerunStatus,
  themeFirstSeason: themeFirstSeason, themeReleased: themeReleased,
  defaultPassState: defaultPassState, normalizePassState: normalizePassState
};
if (typeof module !== 'undefined' && module.exports) module.exports = PURE;
if (typeof globalThis !== 'undefined') globalThis.BB_BUROPASU = PURE;
if (typeof globalThis !== 'undefined') globalThis.getBuropasuXpMult = getBuropasuXpMult;
if (typeof window !== 'undefined') window.getBuropasuXpMult = getBuropasuXpMult;
if (typeof document === 'undefined') return;

/* ================= 状態・本体連携 ================= */
var STORE_KEY = 'bb_buropasu_v1';
var PROFILE_KEY = 'bbe_profile';
var S = defaultPassState(seasonKeyOf());
var lastModalSignature = '';
var playRun = null; // {mode, maxCombo, allClearsAtStart}
var summaryShownFor = '';
var bpBooted = false;
/* v52: オンラインランキング取得状態 */
var bpRankingState = { season: '', loading: false, loaded: false, error: '', rows: [], me: null, totalPlayers: 0, fetchedAt: 0, reqSeq: 0 };

function tabBlocked() {
  try { return !!(window.BB_TAB_LOCK && window.BB_TAB_LOCK.blocked && window.BB_TAB_LOCK.blocked()); }
  catch (e) { return false; }
}
function app() { return (typeof window !== 'undefined' && window.BB_APP) || null; }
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
function readLocalProfile() {
  try { return JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null'); } catch (e) { return null; }
}
function getProfile() {
  var r = callHook(['getProfile', 'profile', 'getP']);
  if (r.ok && r.value && typeof r.value === 'object') return r.value;
  var a = app();
  if (a && a.P && typeof a.P === 'object') return a.P;
  return readLocalProfile();
}
function hasLiveProfile() {
  var r = callHook(['getProfile', 'profile', 'getP']);
  if (r.ok && r.value && typeof r.value === 'object') return true;
  var a = app();
  return !!(a && a.P && typeof a.P === 'object');
}
function saveProfile() {
  var r = callHook(['save', 'saveProfile', 'saveLocal']);
  if (r.ok) return true;
  var p = getProfile();
  if (p && !hasLiveProfile()) {
    try {
      p.updatedAt = Date.now();
      localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
      return true;
    } catch (e) { return false; }
  }
  return false;
}
function loadState() {
  var raw = null;
  try { raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { raw = null; }
  if (!raw) {
    var p = readLocalProfile();
    if (p && p.buropasu && typeof p.buropasu === 'object') raw = p.buropasu;
  }
  S = normalizePassState(raw, seasonKeyOf());
}
function saveState() {
  if (tabBlocked()) return;
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* 容量超過は無視 */ }
  var p = getProfile();
  if (p && hasLiveProfile()) {
    try { p.buropasu = JSON.parse(JSON.stringify(S)); } catch (e) { /* noop */ }
  }
}
function data() { return window.BB_DATA || {}; }
function bp() { return data().BUROPASU || null; }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>\"]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
  });
}
function fmt(n) { return Math.floor(Number(n) || 0).toLocaleString('ja-JP'); }
function ico(name, size) {
  try { if (typeof window.ICO === 'function') return window.ICO(name, size || 20); } catch (e) { /* noop */ }
  return '';
}
function toast(msg, ms) {
  var r = callHook(['toast', 'showToast'], [msg, ms || 3000]);
  if (r.ok) return;
  var root = document.getElementById('bpToasts');
  if (!root) {
    root = document.createElement('div');
    root.id = 'bpToasts'; root.className = 'bp-toasts';
    document.body.appendChild(root);
  }
  var el = document.createElement('div');
  el.className = 'bp-toast'; el.textContent = msg;
  root.appendChild(el);
  setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, ms || 3000);
}
function audioCall(name) {
  try {
    var A = window.BB_AUDIO;
    if (A && typeof A[name] === 'function') A[name]();
  } catch (e) { /* noop */ }
}
function safe(fn, label) {
  try { return fn(); } catch (e) {
    return undefined;
  }
}
function currentTheme() { return themeForSeason(S.season) || themeForMonth(new Date().getMonth() + 1); }
function currentTable() { return rewardTable(currentTheme()); }
function findCatalogItem(itemId) {
  var d = data();
  if (typeof d.findItemAnywhere === 'function') {
    var found = d.findItemAnywhere(itemId);
    if (found) return found;
  }
  /* v48: ガチャ画面の間だけカタログから外しているブロパス品も、名前と絵柄は
     passItemIds から引けるようにして、画面切替直後に「bp_...」の生IDを出さない */
  if (passItemIds && passItemIds[String(itemId)]) return passItemIds[String(itemId)];
  var cats = d.CATALOGS || [];
  for (var i = 0; i < cats.length; i++) {
    var items = cats[i].items || [];
    for (var j = 0; j < items.length; j++) {
      if (String(items[j].id) === String(itemId)) return items[j];
    }
  }
  return null;
}
function consumableName(itemId) {
  var items = data().ITEMS || [];
  for (var i = 0; i < items.length; i++) {
    if (String(items[i].id) === String(itemId)) return items[i];
  }
  return null;
}
function isOwnedItem(item) {
  var p = getProfile();
  if (!p || !item) return false;
  var list = (p.owned && p.owned[item.kind]) || [];
  return list.map(String).indexOf(String(item.id)) >= 0;
}

/* 通貨・消費アイテム付与（features.js grantReward と同じ作法） */
function grantCurrency(coin, gem, itemId, itemCount) {
  coin = Math.max(0, Math.floor(Number(coin) || 0));
  gem = Math.max(0, Math.floor(Number(gem) || 0));
  if (!coin && !gem && !itemId) return true;
  var r = callHook(['addCurrency', 'grant', 'addReward', 'giveReward'],
    [{ coin: coin, gem: gem, itemId: itemId || null, itemCount: itemCount || 1 }]);
  if (r.ok) return true;
  var p = getProfile();
  if (!p) return false;
  p.coins = Number(p.coins || 0) + coin;
  p.gems = Number(p.gems || 0) + gem;
  if (p.stats) {
    p.stats.coinsEarned = Number(p.stats.coinsEarned || 0) + coin;
    p.stats.gemsEarned = Number(p.stats.gemsEarned || 0) + gem;
  }
  if (itemId) {
    if (!p.items || typeof p.items !== 'object') p.items = {};
    p.items[itemId] = Number(p.items[itemId] || 0) + (itemCount || 1);
  }
  saveProfile();
  return true;
}
/* カタログ品の付与。所持済みならコイン変換（報酬のみ・損なし）。
   戻り値: {item, isNew, dupCoin} */
function grantCatalogItem(itemId) {
  var item = findCatalogItem(itemId);
  if (!item) return null;
  var p = getProfile();
  if (!p) return null;
  if (!p.owned || typeof p.owned !== 'object') p.owned = {};
  if (!Array.isArray(p.owned[item.kind])) p.owned[item.kind] = [];
  if (isOwnedItem(item)) {
    var coin = DUP_COIN[item.rarity] || 200;
    grantCurrency(coin, 0, null, 0);
    return { item: item, isNew: false, dupCoin: coin };
  }
  p.owned[item.kind].push(item.id);
  saveProfile();
  if (item.kind === 'skin') {
    try { if (window.BB_APP && typeof window.BB_APP.addCharQuest === 'function') window.BB_APP.addCharQuest(item.id); } catch (eCq) { /* noop */ }
  }
  return { item: item, isNew: true, dupCoin: 0 };
}
function ticketArt(type, size) {
  try { if (window.BB_TICKETS && window.BB_TICKETS.ticketSVG) return window.BB_TICKETS.ticketSVG(type === 'rare' ? 'rare' : 'normal', size || 44); } catch (e) { /* noop */ }
  return '';
}
function grantTickets(type, n) {
  n = Math.max(0, Math.floor(Number(n) || 0));
  if (!n) return false;
  type = type === 'rare' ? 'rare' : 'normal';
  var r = callHook(['addTickets'], [type, n]);
  if (r.ok) return true;
  var p = getProfile();
  if (!p) return false;
  if (!p.tickets || typeof p.tickets !== 'object') p.tickets = { normal: 0, rare: 0 };
  p.tickets[type] = Math.max(0, Math.floor(Number(p.tickets[type]) || 0)) + n;
  saveProfile();
  return true;
}
function grantReward(r) {
  if (r.type === 'ticket') {
    var tt = r.ticket === 'rare' ? 'rare' : 'normal';
    grantTickets(tt, r.amount);
    return { label: TICKET_NAME[tt] + '×' + r.amount, ticket: { type: tt, amount: r.amount } };
  }
  if (r.type === 'coin') { grantCurrency(r.amount, 0, null, 0); return { label: 'コイン' + fmt(r.amount) }; }
  if (r.type === 'gem') { grantCurrency(0, r.amount, null, 0); return { label: 'エメラルド' + fmt(r.amount) }; }
  if (r.type === 'consumable') {
    grantCurrency(0, 0, r.itemId, r.amount);
    var c = consumableName(r.itemId);
    return { label: (c ? c.name : r.itemId) + '×' + r.amount };
  }
  if (r.type === 'item') {
    var res = grantCatalogItem(r.itemId);
    if (!res) return { label: r.itemId };
    return { label: res.item.name + (res.isNew ? '' : '（所持済み→コイン' + fmt(res.dupCoin) + '）'),
      catalog: res };
  }
  return { label: '' };
}
function rewardLabel(r) {
  if (r.type === 'ticket') return TICKET_NAME[r.ticket === 'rare' ? 'rare' : 'normal'] + '×' + r.amount;
  if (r.type === 'coin') return 'コイン' + fmt(r.amount);
  if (r.type === 'gem') return 'エメラルド' + fmt(r.amount);
  if (r.type === 'consumable') {
    var c = consumableName(r.itemId);
    return (c ? c.name : r.itemId) + '×' + r.amount;
  }
  var item = findCatalogItem(r.itemId);
  return item ? item.name : r.itemId;
}

/* 経験値付与の入口。倍率は getBuropasuXpMult に一本化（v49: 12月末キャンペーンXP3倍／通常は1倍）。
   ここで1回だけ掛けるので、呼び出し元のどれから来ても二重には掛からない。 */
function gainXp(amount, reason) {
  if (!amount) return null;
  var todayJ = jstDateStr();
  var mul = getBuropasuXpMult(S.season, todayJ);
  var res = applyXp(S, amount, mul);
  S.xp = res.xp; S.totalXp = res.totalXp; S.overflowXp = res.overflowXp;
  S.participated = true;
  saveState();
  saveProfile();
  if (res.overflowCoins) grantCurrency(res.overflowCoins, 0, null, 0);
  var mulTag = mul > 1 ? 'XP' + mul + '倍・' : '';
  if (res.leveledUp) {
    toast('ブロパス レベル' + res.levelAfter + 'にアップ！（+' + res.gain + 'XP' + (mul > 1 ? '・XP' + mul + '倍中' : '') + '）' +
      (reason ? '（' + reason + '）' : ''), 3600);
    audioCall('levelUp');
  } else if (reason) {
    toast('ブロパス経験値 +' + res.gain + '（' + mulTag + reason + '）', 2400);
  }
  updateBadges();
  if (isBpScreen()) renderScreen();
  return res;
}

/* ================= シーズン進行 ================= */
function ensureSeasonBaselines() {
  var p = getProfile();
  if (!p) return;
  if (S.baselineRating == null) {
    S.baselineRating = Math.floor(Number(p.rating) || SEASON_RATING_START);
  }
  if (!S.statsBaseline) S.statsBaseline = statsBaselineOf(p.stats || {});
  if (!S.missionBaselineDone) {
    /* 導入時点で受け取り済みのミッションは基準として記録し、二重に経験値を
       付けない（それ以降の受取から経験値が入る） */
    var diff = missionClaimDiff(null, p.missions || {}, dateStr(), weekKeyOf());
    S.missionSeen = diff.nextSeen;
    S.missionBaselineDone = true;
    var dailyIds = (p.missions && p.missions.dailyIds) || [];
    var dailyClaimed = (p.missions && p.missions.dailyClaimed) || [];
    if (dailyIds.length && dailyClaimed.length >= dailyIds.length) S.dailyBonusDate = dateStr();
  }
}
function grantStamp() {
  /* v51: 参加記念ネームプレートは廃止。フラグだけ記録する */
  if (S.stampGranted) return;
  S.stampGranted = true;
  saveState();
}
function initSeason(seasonKey) {
  var history = S.history || [];
  var pending = S.pendingSummary || null;
  S = defaultPassState(seasonKey);
  S.history = history.slice(-24);
  S.pendingSummary = pending;
  ensureSeasonBaselines();
  saveState();
  grantStamp();
}
/* 月が変わっていたら前シーズンを精算する: 未受取報酬は自動付与、
   履歴に残して新シーズンを開始（参加記念スタンプも配る） */
function checkRollover() {
  var nowKey = seasonKeyOf();
  if (!S.season) { initSeason(nowKey); return; }
  if (S.season === nowKey) { ensureSeasonBaselines(); ensurePassMissionPeriods(); return; }
  if (monthsBetweenSeasons(S.season, nowKey) < 0) return; // 時計が戻った場合は触らない
  var oldTheme = themeForSeason(S.season);
  var settled = settleSeason(S, rewardTable(oldTheme));
  var labels = [];
  settled.grants.forEach(function (r) { labels.push(grantReward(r).label); });
  if (S.overflowXp >= OVERFLOW_XP_UNIT) {
    var coins = Math.floor(S.overflowXp / OVERFLOW_XP_UNIT) * OVERFLOW_COIN;
    grantCurrency(coins, 0, null, 0);
    labels.push('余り経験値→コイン' + fmt(coins));
  }
  settled.summary.themeName = oldTheme ? oldTheme.name : '';
  settled.summary.labels = labels;
  S.history = (S.history || []).concat([settled.summary]).slice(-24);
  S.pendingSummary = settled.summary;
  saveState();
  initSeason(nowKey);
  summaryShownFor = '';
}
function checkLoginXp() {
  var today = dateStr();
  if (S.lastLogin === today) return;
  S.lastLogin = today;
  saveState();
  gainXp(XP_LOGIN, 'ログイン');
}
function checkMissionXp() {
  var p = getProfile();
  if (!p || !S.missionBaselineDone) return;
  var today = dateStr();
  var diff = missionClaimDiff(S.missionSeen, p.missions || {}, today, weekKeyOf());
  S.missionSeen = diff.nextSeen;
  var xp = diff.xp;
  var reasons = [];
  if (diff.dailyNew) reasons.push('デイリーミッション');
  if (diff.weeklyNew) reasons.push('ウィークリーミッション');
  if (diff.achNew) reasons.push('実績');
  if (diff.dailyAll && S.dailyBonusDate !== today) {
    S.dailyBonusDate = today;
    xp += XP_DAILY_ALL;
    reasons.push('デイリー全クリア');
  }
  saveState();
  if (xp > 0) gainXp(xp, reasons.join('・'));
}
function checkRatingPeak() {
  var p = getProfile();
  if (!p) return;
  if (S.baselineRating == null) { ensureSeasonBaselines(); return; }
  var rating = seasonRatingOf(S, p.rating);
  if (rating > S.peak) {
    var wasGold = S.peak >= GOLD_PEAK;
    S.peak = rating;
    saveState();
    if (!wasGold && S.peak >= GOLD_PEAK) {
      toast('シーズンレート ゴールド到達！ブロパスプレミアムが解放できるようになったよ', 4200);
      audioCall('levelUp');
    }
    if (isBpScreen()) renderScreen();
  }
}
function claimableCount() {
  try { return claimableRewards(S, currentTable()).length; } catch (e) { return 0; }
}

/* ================= 自前モーダル・装備プロンプト ================= */
var modalEl = null;
function openBpModal(html, opts) {
  opts = opts || {};
  closeBpModal();
  var back = document.createElement('div');
  back.className = 'bp-modal-backdrop';
  back.innerHTML = '<div class="bp-modal' + (opts.wide ? ' wide' : '') +
    '" role="dialog" aria-modal="true">' +
    '<button type="button" class="bp-modal-close" aria-label="閉じる">×</button>' + html + '</div>';
  document.body.appendChild(back);
  modalEl = back;
  back.querySelector('.bp-modal-close').addEventListener('click', closeBpModal);
  back.addEventListener('pointerdown', function (ev) {
    if (ev.target === back && !opts.sticky) closeBpModal();
  });
  return back;
}
function closeBpModal() {
  if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
  modalEl = null;
}
function confetti(host, n) {
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch (e) { /* noop */ }
  var colors = ['#ff5252', '#ffd83d', '#3ddc84', '#42a5f5', '#ec407a', '#7e57c2'];
  var layer = document.createElement('div');
  layer.className = 'bp-confetti';
  for (var i = 0; i < (n || 40); i++) {
    var piece = document.createElement('i');
    piece.style.left = (Math.random() * 100) + '%';
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = (Math.random() * 0.35) + 's';
    layer.appendChild(piece);
  }
  (host || document.body).appendChild(layer);
  setTimeout(function () { if (layer.parentNode) layer.parentNode.removeChild(layer); }, 2600);
}
function rarityChip(rarity) {
  var colors = (data().RARITY_COLORS) || {};
  return '<span class="bp-rarity" style="background:' + esc(colors[rarity] || '#888') + '">' +
    esc(rarity || '') + '</span>';
}
function itemTileHTML(item, size) {
  if (!item) return '<span class="bp-tile"></span>';
  var grad = item.gradient || item.css ||
    (item.colors ? 'linear-gradient(150deg,' + item.colors[0] + ',' + item.colors[1] + ')' : '');
  if (item.kind === 'background') grad = item.css || item.gradient || grad;
  return '<span class="bp-tile" style="' + (grad ? 'background:' + esc(grad) + ';' : '') +
    (size ? 'width:' + size + 'px;height:' + size + 'px;' : '') + '">' +
    ico(item.icon || 'gift', size ? Math.round(size * 0.55) : 26) + '</span>';
}
function equipItem(item) {
  var p = getProfile();
  if (!p || !item) return false;
  if (!p.equipped || typeof p.equipped !== 'object') p.equipped = {};
  p.equipped[item.kind] = item.id;
  saveProfile();
  toast('「' + item.name + '」を装備したよ');
  audioCall('uiTap');
  return true;
}
/* v45: 新しく手に入れた品の「今すぐ使う？」確認は廃止（所持数に加算するだけ） */
function equipPromptQueue(results) {
  try { if (window.BB_APP && typeof window.BB_APP.syncHeaderHUD === 'function') window.BB_APP.syncHeaderHUD(); } catch (e) { /* noop */ }
  return;
  var queue = (results || []).filter(function (r) { return r && r.catalog && r.catalog.isNew; });
  if (!queue.length) return;
  var idx = 0;
  function showNext() {
    if (idx >= queue.length) { closeBpModal(); return; }
    var item = queue[idx].catalog.item;
    var back = openBpModal(
      '<h2 class="bp-h">新しいアイテム</h2>' +
      '<div class="bp-new-item">' + itemTileHTML(item, 84) +
      '<div class="bp-new-name">' + esc(item.name) + ' ' + rarityChip(item.rarity) + '</div>' +
      '<p class="bp-sub">' + esc(item.desc || '') + '</p>' +
      (item.effectDesc ? '<p class="bp-effect">' + esc(item.effectDesc) + '</p>' : '') +
      '</div>' +
      '<p class="bp-sub">今すぐ使う？' +
      (queue.length > 1 ? '（' + (idx + 1) + ' / ' + queue.length + '）' : '') + '</p>' +
      '<div class="bp-actions">' +
      '<button type="button" class="bp-btn primary" data-bp-equip="1">今すぐ使う</button>' +
      '<button type="button" class="bp-btn ghost" data-bp-equip="0">あとで</button></div>');
    Array.prototype.forEach.call(back.querySelectorAll('[data-bp-equip]'), function (b) {
      b.addEventListener('click', function () {
        if (b.getAttribute('data-bp-equip') === '1') equipItem(item);
        idx++;
        showNext();
      });
    });
  }
  showNext();
}

/* ================= 受取・プレミアム解放 ================= */
function claimOne(r) {
  var level = levelFromXp(S.xp).level;
  if (r.level > level || isClaimed(S, r)) return null;
  if (r.track === 'premium' && !S.premium) return null;
  if (r.track === 'premium') S.claimedPremium[r.level] = dateStr();
  else S.claimedFree[r.level] = dateStr();
  saveState(); // 先に記録して二重付与を防ぐ
  var res = grantReward(r);
  updateBadges();
  return res;
}
function claimAll() {
  var list = claimableRewards(S, currentTable());
  if (!list.length) { toast('受け取れる報酬はないよ'); return; }
  var results = [];
  list.forEach(function (r) {
    var res = claimOne(r);
    if (res) results.push(res);
  });
  audioCall('claimAll');
  /* まとめ受け取りの光の演出（画面中央に連続バースト） */
  try {
    var cols = ['UR', 'SSR', 'SR', 'UR'];
    for (var bk = 0; bk < 4; bk++) {
      (function (k) {
        setTimeout(function () {
          burstAt(window.innerWidth * (0.22 + k * 0.19), window.innerHeight * 0.32 + (k % 2) * 46, cols[k]);
        }, k * 95);
      })(bk);
    }
  } catch (e) { /* noop */ }
  toast('ブロパス報酬を' + results.length + '件受け取ったよ', 3600);
  if (isBpScreen()) renderScreen();
  equipPromptQueue(results);
}
function unlockPremium() {
  var p = getProfile();
  if (!p) return;
  var gate = premiumGate(S, p.gems);
  if (gate.already) { toast('ブロパスプレミアムは解放済みだよ'); return; }
  if (!gate.gold) {
    toast('シーズンレート ゴールド（最高' + GOLD_PEAK + '）に到達すると解放できるよ。あと' + gate.needPeak, 4200);
    return;
  }
  if (!gate.afford) {
    toast('エメラルドが' + gate.needGems + '個足りないよ（解放には' + PREMIUM_GEM_COST + 'エメラルド）', 4200);
    return;
  }
  var theme = currentTheme();
  var back = openBpModal(
    '<h2 class="bp-h">' + ico('crown', 26) + 'ブロパスプレミアム解放</h2>' +
    '<p class="bp-sub">「' + esc(theme.name) + '」シーズンのブロパスプレミアムを解放するよ。<br>' +
    '10レベルごとにURキャラ、それ以外はコイン/エメラルド/レアガチャチケット。<br>' +
    'すでに到達したレベルの分も、さかのぼって全部受け取れるよ。</p>' +
    '<div class="bp-reward-big">エメラルド' + PREMIUM_GEM_COST + 'を使う（所持 ' + fmt(p.gems) + '）</div>' +
    '<div class="bp-actions">' +
    '<button type="button" class="bp-btn primary" id="bpUnlockYes">解放する</button>' +
    '<button type="button" class="bp-btn ghost" id="bpUnlockNo">やめておく</button></div>');
  back.querySelector('#bpUnlockNo').addEventListener('click', closeBpModal);
  back.querySelector('#bpUnlockYes').addEventListener('click', function () {
    var p2 = getProfile();
    var gate2 = premiumGate(S, p2 && p2.gems);
    if (!gate2.canUnlock) { closeBpModal(); toast('解放条件を満たしていないよ'); return; }
    p2.gems = Number(p2.gems || 0) - PREMIUM_GEM_COST;
    S.premium = true;
    S.participated = true;
    saveState();
    saveProfile();
    audioCall('gachaImpact');
    var celeb = openBpModal(
      '<div class="bp-unlock-celeb">' +
      '<div class="bp-unlock-rays" aria-hidden="true"></div>' +
      '<h2 class="bp-h big">' + ico('crown', 30) + 'ブロパスプレミアム解放！</h2>' +
      '<p class="bp-sub">「' + esc(theme.name) + '」シーズンのブロパスプレミアムが開いたよ。<br>' +
      'すでに到達したレベルの報酬も、さかのぼって受け取れるよ。</p>' +
      '<div class="bp-actions">' +
      '<button type="button" class="bp-btn primary" id="bpUnlockDone">報酬を受け取る</button></div></div>',
      { sticky: true });
    confetti(celeb.querySelector('.bp-modal'), 56);
    celeb.querySelector('#bpUnlockDone').addEventListener('click', function () {
      closeBpModal();
      if (isBpScreen()) renderScreen();
      updateBadges();
      equipPromptQueue(proofResults);
    });
    if (isBpScreen()) renderScreen();
    updateBadges();
  });
}
function claimFinalGift() {
  var info = seasonInfo(S.season, dateStr());
  if (!info.isFinalDay || S.finalGiftClaimed) return;
  S.finalGiftClaimed = true;
  saveState();
  grantCurrency(2000, 20, 'item_mega_bomb', 1);
  gainXp(XP_FINAL_GIFT, '最終日イベント');
  toast('最終日イベントの贈り物を受け取ったよ（コイン2000＋エメラルド20＋メガボム）', 4200);
  if (isBpScreen()) renderScreen();
}
function buyRerun(itemId) {
  var item = findCatalogItem(itemId);
  var p = getProfile();
  if (!item || !p || !item.passOnly) return;
  if (isOwnedItem(item)) { toast('すでに持っているよ'); return; }
  var themeSeason = null;
  /* そのテーマが直近で開催されたシーズンを特定する */
  for (var back = 0; back <= 24; back++) {
    var key = addMonthsToSeason(S.season, -back);
    var t = themeForSeason(key);
    if (t && t.key === item.passTheme) { themeSeason = key; break; }
  }
  var status = themeSeason ? rerunStatus(themeSeason, S.season, bp() && bp().EPOCH) : { state: 'none' };
  if (status.state !== 'available') { toast('まだ復刻販売の時期じゃないよ'); return; }
  var price = RERUN_PRICE[item.rarity] || { coin: 2000 };
  if (price.coin && Number(p.coins || 0) < price.coin) { toast('コインが足りないよ'); return; }
  if (price.gem && Number(p.gems || 0) < price.gem) { toast('エメラルドが足りないよ'); return; }
  if (price.coin) p.coins = Number(p.coins || 0) - price.coin;
  if (price.gem) p.gems = Number(p.gems || 0) - price.gem;
  saveProfile();
  var res = grantCatalogItem(itemId);
  toast('復刻「' + item.name + '」を受け取ったよ', 3600);
  audioCall('buy');
  if (isBpScreen()) renderScreen();
  if (res) equipPromptQueue([{ catalog: res }]);
}

/* ================= 専用タブ画面 ================= */
/* ================= 専用タブ画面（v40 豪華バトルパスUI） ================= */
var activeTab = 'track';
var flashKey = '';
/* v52: パスミッションタブは廃止し、本体のミッション画面へ統合（3タブ） */
var BP_TABS = [
  { id: 'track', label: '報酬トラック', short: '報酬', icon: 'gift' },
  { id: 'ranking', label: 'ランキング・ルール', short: 'ランキング', icon: 'trophy' },
  { id: 'rerun', label: '復刻・プレート', short: '復刻・プレート', icon: 'swap' }
];

function hexToRgba(hex, a) {
  var h = String(hex || '').replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return 'rgba(20,60,120,' + a + ')';
  var n = parseInt(h, 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}
function mixHex(a, b, t) {
  function p(h) {
    h = String(h || '').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return [20, 60, 120];
    var n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  var ca = p(a), cb = p(b), out = '#';
  for (var i = 0; i < 3; i++) {
    var v = Math.round(ca[i] + (cb[i] - ca[i]) * t);
    out += (v < 16 ? '0' : '') + v.toString(16);
  }
  return out;
}
function rarityOf(r, item) {
  if (item && item.rarity) return item.rarity;
  return r && r.rarity ? r.rarity : null;
}
function kindLabel(kind) {
  return ({
    skin: 'キャラ', consumable: '消費アイテム', coin: 'コイン', gem: 'エメラルド', ticket: 'ガチャチケット'
  })[kind] || '報酬';
}
function heroBg(theme) {
  var c1 = theme.c1, c2 = theme.c2;
  return 'linear-gradient(180deg, rgba(255,255,255,.06), rgba(0,0,0,.26)),' +
    'radial-gradient(115% 85% at 88% -12%, ' + hexToRgba('#ffffff', 0.42) + ', transparent 46%),' +
    'radial-gradient(72% 92% at 104% 6%, ' + hexToRgba(c1, 0.92) + ', transparent 62%),' +
    'radial-gradient(60% 80% at 102% 112%, ' + hexToRgba(c1, 0.66) + ', transparent 66%),' +
    'linear-gradient(120deg, ' + c2 + ' 0%, ' + c2 + ' 46%, ' + mixHex(c2, '#081230', 0.45) + ' 100%)';
}

function heroHTML(theme, info, lv, table, claimable, gate, p) {
  var pct = lv.level >= MAX_LEVEL ? 100 : Math.round(lv.into / Math.max(1, lv.need) * 100);
  var xpTop = lv.level >= MAX_LEVEL
    ? '最大レベル到達！余りの経験値は100XPごとにコイン' + OVERFLOW_COIN + '枚'
    : '次のLv.' + (lv.level + 1) + 'まで <b>あと' + fmt(lv.need - lv.into) + 'XP</b>';
  var xpFrac = lv.level >= MAX_LEVEL ? 'MAX' : fmt(lv.into) + ' / ' + fmt(lv.need) + ' XP';
  var todayJ = jstDateStr();
  var isX3 = isYearEndXpCampaign(todayJ);
  var xpSub = '合計' + fmt(S.totalXp) + 'XP' +
    (lv.level >= MAX_LEVEL && S.overflowXp ? ' ・余り' + fmt(S.overflowXp) + 'XP' : '') +
    (isX3 ? ' ・いまXP3倍（〜' + YEAR_END_XP_CAMPAIGN.until + '）' : (info.isLast3Days ? ' ・いまXP2倍' : ' ・3日前からXP2倍'));
  var claimSub = claimable.length ? '受取可能 ' + claimable.length + '件' : '受取れる報酬なし';
  var html = '<header class="bp-hero' + (S.premium ? ' is-premium' : '') + '" style="--c1:' + esc(theme.c1) + ';--c2:' + esc(theme.c2) + ';background:' + esc(heroBg(theme)) + '">' +
    '<span class="bp-hero-wm" aria-hidden="true">' + ico(theme.icon, 190) + '</span>' +
    '<span class="bp-hero-aurora" aria-hidden="true"></span>' +
    '<span class="bp-hero-beam" aria-hidden="true"></span>' +
    '<div class="bp-hero-top">' +
      '<div class="bp-hero-kicker"><span class="bp-season-chip">' + info.month + '月シーズン</span>' +
        '<span class="bp-period">' + info.start.slice(5).replace('-', '/') + '〜' + info.end.slice(5).replace('-', '/') + '</span></div>' +
      '<div class="bp-hero-count">' +
        (info.isFinalDay
          ? '<div class="bp-countdown-big final"><span class="bp-cd-txt">今日が最終日！</span></div>'
          : '<div class="bp-countdown-big"><span class="bp-cd-lab">終了まで</span><span class="bp-cd-num">' + info.daysLeft + '</span><span class="bp-cd-unit">日</span></div>') +
        (isX3
          ? '<div class="bp-double bp-double-x3">' + ico('sparkle', 12) + 'XP3倍中</div>'
          : info.isLast3Days
            ? '<div class="bp-double">' + ico('sparkle', 12) + 'ラストスパート 経験値2倍中</div>'
            : '<div class="bp-cd-note">終了3日前から経験値2倍</div>') +
      '</div>' +
    '</div>' +
    (isX3 ? '<div class="bp-hero-camp">' + bpXp3BadgeHTML() + '</div>' : '') +
    '<h1 class="bp-hero-title">ブロパス <span class="bp-hero-theme">' + ico(theme.icon, 19) + '「' + esc(theme.name) + '」</span></h1>' +
    '<div class="bp-hero-lvrow">' +
      '<div class="bp-hero-lvbadge"><span class="bp-lv-cap">Lv.</span><span class="bp-lv-num">' + lv.level + '</span></div>' +
      '<div class="bp-hero-xp">' +
        '<div class="bp-hero-xp-top"><span>' + xpTop + '</span><span class="bp-hero-xp-frac">' + xpFrac + '</span></div>' +
        '<div class="bp-xp-bar"><i style="width:' + pct + '%"></i><span class="bp-xp-tick t25" aria-hidden="true"></span><span class="bp-xp-tick t50" aria-hidden="true"></span><span class="bp-xp-tick t75" aria-hidden="true"></span></div>' +
        '<div class="bp-hero-xp-sub">' + xpSub + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="bp-hero-cta">' +
      '<button type="button" class="bp-cta bp-cta-claim' + (claimable.length ? ' ready' : ' is-empty') + '" data-bp-act="claim-all"' + (claimable.length ? '' : ' disabled') + '>' +
        '<span class="bp-cta-ico">' + ico('gift', 22) + '</span>' +
        '<span class="bp-cta-txt"><b>まとめて受け取る</b><small>' + claimSub + '</small></span>' +
        (claimable.length ? '<span class="bp-cta-badge">' + claimable.length + '</span>' : '') +
      '</button>' +
    '</div>' +
  '</header>';
  return html;
}

function cellNameAndTile(r) {
  var item = r.type === 'item' ? findCatalogItem(r.itemId) : null;
  var cons = r.type === 'consumable' ? consumableName(r.itemId) : null;
  var tile, name, sub;
  if (r.type === 'ticket') {
    var tt = r.ticket === 'rare' ? 'rare' : 'normal';
    tile = ticketArt(tt, 46);
    name = (tt === 'rare' ? 'レアチケット' : '通常チケット') + '×' + r.amount;
    sub = tt === 'rare' ? 'RARE TICKET' : 'TICKET';
  } else if (item) { tile = itemTileHTML(item, 44); name = item.name; sub = ''; }
  else if (cons) {
    tile = '<span class="bp-tile" style="background:linear-gradient(150deg,#66bb6a,#2e7d32)">' + ico(cons.icon || 'backpack', 24) + '</span>';
    name = cons.name + '×' + r.amount; sub = 'ITEM';
  } else if (r.type === 'coin') {
    tile = '<span class="bp-tile coin">' + ico('coin', 24) + '</span>';
    name = 'コイン' + fmt(r.amount); sub = 'COIN';
  } else if (r.type === 'gem' && Number(r.amount) > 0) {
    tile = '<span class="bp-tile gem">' + ico('gem', 24) + '</span>';
    name = 'エメラルド' + fmt(r.amount); sub = 'GEM';
  } else {
    /* v46: 見つからない枠・数量0の枠に「エメラルド0」と出さない（報酬名をそのまま出す） */
    tile = '<span class="bp-tile">' + ico('gift', 24) + '</span>';
    name = rewardLabel(r) || '報酬'; sub = 'REWARD';
  }
  return { item: item, cons: cons, tile: tile, name: name, sub: sub };
}

function rewardCellHTML(r, curLv) {
  var info = cellNameAndTile(r);
  var item = info.item;
  var rarity = rarityOf(r, item);
  var claimed = isClaimed(S, r);
  var reached = r.level <= curLv;
  var track = r.track;
  var lockedPremium = track === 'premium' && !S.premium;
  var canClaim = reached && !claimed && !lockedPremium;
  var state = claimed ? 'claimed' : canClaim ? 'claimable' : lockedPremium ? 'locked-premium' : 'locked';
  var key = track + ':' + r.level;
  var stHTML;
  if (claimed) {
    stHTML = '<span class="bp-stamp" aria-hidden="true">' + ico('check', 18) + '</span><span class="bp-cell-state bp-st-done">受取済</span>';
  } else if (canClaim) {
    stHTML = '<button type="button" class="bp-claim-pill" data-bp-act="claim" data-bp-arg="' + key + '" aria-label="Lv.' + r.level + ' ' + esc(info.name) + 'を受け取る">受取</button>';
  } else if (lockedPremium) {
    stHTML = '<span class="bp-cell-state bp-st-locked">' + ico('lock', 11) + 'プレミアム</span>';
  } else {
    stHTML = '<span class="bp-cell-state bp-st-wait">未到達</span>';
  }
  var isTicket = r.type === 'ticket';
  var tType = isTicket ? (r.ticket === 'rare' ? 'rare' : 'normal') : '';
  var cls = 'bp-cell ' + track + ' ' + state + (rarity ? ' rar-' + rarity : '') +
    (isTicket ? ' ticket-cell ticket-' + tType : '') + (flashKey === key ? ' flash' : '');
  var rc = rarity ? ((data().RARITY_COLORS || {})[rarity] || '#9e9e9e') : '';
  var chip = isTicket
    ? '<span class="bp-rarity bp-rar-ticket ' + tType + '">' + (tType === 'rare' ? 'レアチケット' : '通常チケット') + '</span>'
    : rarity
    ? rarityChip(rarity)
    : '<span class="bp-rarity" style="background:' + (r.type === 'gem' ? '#7e57c2' : r.type === 'consumable' ? '#2e7d32' : '#c68600') + '">' + info.sub + '</span>';
  var aria = 'Lv.' + r.level + ' ' + (track === 'premium' ? 'ブロパスプレミアム' : '無料') + '報酬 ' + info.name + ' ' +
    (claimed ? '受取済' : canClaim ? '受取可能' : lockedPremium ? 'ブロパスプレミアム未解放' : '未到達');
  return '<div class="' + cls + '" role="button" tabindex="0" data-bp-act="detail" data-bp-arg="' + key + '"' +
    (rc ? ' style="--rc:' + esc(rc) + '"' : '') + ' aria-label="' + esc(aria) + '">' +
    '<span class="bp-cell-gloss" aria-hidden="true"></span>' +
    (lockedPremium && !claimed ? '<span class="bp-cell-lock" aria-hidden="true">' + ico('lock', 14) + '</span>' : '') +
    '<span class="bp-cell-tile">' + info.tile + '</span>' +
    '<span class="bp-cell-name">' + esc(info.name) + '</span>' +
    chip + stHTML +
    '</div>';
}

function bpColHTML(level, curLv, freeR, premR) {
  var cls = level < curLv ? ' reached' : level === curLv ? ' current' : ' future';
  if (level % 10 === 0) cls += ' milestone';
  return '<div class="bp-col' + cls + '" data-bp-level="' + level + '">' +
    rewardCellHTML(premR, curLv) +
    '<div class="bp-rail-row">' +
      '<span class="bp-rail-line" aria-hidden="true"></span>' +
      '<span class="bp-rail-badge">' + level + '</span>' +
      (level % 10 === 0 ? '<span class="bp-rail-crown" aria-hidden="true">' + ico('crown', 12) + '</span>' : '') +
      (level === curLv ? '<span class="bp-rail-curtag">現在地</span>' : '') +
    '</div>' +
    rewardCellHTML(freeR, curLv) +
    '</div>';
}

function trackTabHTML(theme, info, lv, table, claimable, gate, p, seasonRating) {
  var html = '';
  if (info.isFinalDay) {
    html += '<section class="bp-card bp-final">' +
      '<h2>' + ico('gift', 20) + 'シーズン最終日イベント</h2>' +
      '<p>今日が「' + esc(theme.name) + '」シーズンの最終日。経験値は' + (isYearEndXpCampaign(jstDateStr()) ? '3倍' : '2倍') + '、' +
      '贈り物も用意したよ。未受取の報酬はシーズン終了時に自動で届くから安心してね。</p>' +
      (S.finalGiftClaimed
        ? '<span class="bp-done">贈り物は受取済み</span>'
        : '<button type="button" class="bp-btn primary" data-bp-act="final-gift">' +
          '贈り物を受け取る（経験値' + XP_FINAL_GIFT + '＋コイン2000＋エメラルド20＋メガボム）</button>') +
      '</section>';
  }
  html += '<section class="bp-card bp-track-card">' +
    '<div class="bp-track-bar">' +
      '<div class="bp-track-titles">' +
        '<span class="bp-legend prem">' + ico('crown', 13) + '上段：ブロパスプレミアム報酬</span>' +
        '<span class="bp-legend free">' + ico('gift', 13) + '下段：無料報酬</span>' +
      '</div>' +
      '<button type="button" class="bp-mini-btn" data-bp-act="center">' + ico('target', 14) + '現在地へ（Lv.' + lv.level + '）</button>' +
    '</div>' +
    '<div class="bp-track-viewport">' +
      '<button type="button" class="bp-scroll-btn prev" data-bp-act="scroll" data-bp-arg="-1" aria-label="左へスクロール">' + ico('chev', 22) + '</button>' +
      '<div class="bp-track-scroll" id="bpTrackScroll" tabindex="-1">' +
        '<div class="bp-track-row" role="list" aria-label="報酬トラック 全50レベル">';
  for (var i = 0; i < MAX_LEVEL; i++) {
    html += bpColHTML(i + 1, lv.level, table.free[i], table.premium[i]);
  }
  html += '</div></div>' +
      '<button type="button" class="bp-scroll-btn next" data-bp-act="scroll" data-bp-arg="1" aria-label="右へスクロール">' + ico('chev', 22) + '</button>' +
    '</div>' +
    '<div class="bp-track-foot">' +
      '<span class="bp-track-hint">' + ico('swap', 13) + '横スクロールでLv.1〜50を移動' +
        (lv.level >= MAX_LEVEL ? '（最大レベル到達！）' : '（あと' + (MAX_LEVEL - lv.level) + 'Lvでカンスト）') + '</span>' +
    '</div>' +
  '</section>';

  html += '<p class="bp-foot">未受取の報酬はシーズン終了時に自動で届くよ。</p>';
  return html;
}

/* ================= v52: パスミッション（本体のミッション画面へ統合） =================
   デイリー／ウィークリー／シーズン限定ミッションを本体ミッション画面内に表示する。 */
function ensurePassMissionPeriods() {
  if (!bpBooted) return;
  var p = getProfile() || {};
  var stats = p.stats || {};
  var today = jstDateStr();
  var wk = weekKeyOf();
  var changed = false;
  if (!S.passBaselineDone) {
    S.passDailyBase = passBaselineOf(stats, PASS_DAILY_MISSIONS);
    S.passDailyDate = today; S.passDailyClaimed = {};
    S.passWeeklyBase = passBaselineOf(stats, PASS_WEEKLY_MISSIONS);
    S.passWeekKey = wk; S.passWeeklyClaimed = {};
    S.passBaselineDone = true; changed = true;
  } else {
    if (S.passDailyDate !== today) {
      S.passDailyDate = today; S.passDailyBase = passBaselineOf(stats, PASS_DAILY_MISSIONS); S.passDailyClaimed = {}; changed = true;
    }
    if (S.passWeekKey !== wk) {
      S.passWeekKey = wk; S.passWeeklyBase = passBaselineOf(stats, PASS_WEEKLY_MISSIONS); S.passWeeklyClaimed = {}; changed = true;
    }
  }
  if (!S.passDailyClaimed || typeof S.passDailyClaimed !== 'object') { S.passDailyClaimed = {}; changed = true; }
  if (!S.passWeeklyClaimed || typeof S.passWeeklyClaimed !== 'object') { S.passWeeklyClaimed = {}; changed = true; }
  if (changed) saveState();
}
function passMissionList(kind) {
  if (kind === 'daily') return PASS_DAILY_MISSIONS;
  if (kind === 'weekly') return PASS_WEEKLY_MISSIONS;
  if (kind === 'season') return SEASON_MISSIONS;
  return [];
}
function passMissionKindLabel(kind) { return kind === 'daily' ? 'パス・デイリー' : (kind === 'weekly' ? 'パス・ウィークリー' : 'シーズン限定'); }
function passMissionProgressOf(kind, m, stats) {
  if (kind === 'season') return seasonMissionProgress(m, stats || {}, S.statsBaseline);
  var base = kind === 'daily' ? S.passDailyBase : S.passWeeklyBase;
  return passMissionProgress(m, stats || {}, base);
}
function passMissionClaimedOf(kind, id) {
  if (kind === 'season') return !!(S.seasonMissionsClaimed && S.seasonMissionsClaimed[id]);
  var obj = kind === 'daily' ? (S.passDailyClaimed || {}) : (S.passWeeklyClaimed || {});
  return !!obj[id];
}
function passMissionClaimableCount() {
  if (!bpBooted) return 0;
  ensurePassMissionPeriods();
  var p = getProfile() || {};
  var stats = p.stats || {};
  var n = 0;
  ['daily', 'weekly', 'season'].forEach(function (kind) {
    passMissionList(kind).forEach(function (m) {
      if (passMissionClaimedOf(kind, m.id)) return;
      if (passMissionProgressOf(kind, m, stats).done) n++;
    });
  });
  return n;
}
function seasonMissionBadgeCount() { try { return passMissionClaimableCount(); } catch (e) { return 0; } }
function refreshMainMissionsUI() {
  try { var r = callHook(['refreshMissions']); if (r.ok) return; } catch (e0) { /* noop */ }
  try { if (window.BB_APP && typeof window.BB_APP.syncHeaderHUD === 'function') window.BB_APP.syncHeaderHUD(); } catch (e1) { /* noop */ }
}
function passMissionRowHTML(kind, m, stats, mult) {
  var prog = passMissionProgressOf(kind, m, stats);
  var claimed = passMissionClaimedOf(kind, m.id);
  var target = m.target;
  var pctM = Math.max(0, Math.min(100, Math.round(prog.progress / target * 100)));
  var claimable = prog.done && !claimed;
  var xpGain = Math.round(m.xp * mult);
  var kindCls = kind === 'season' ? 'monthly' : (kind === 'daily' ? 'daily' : 'weekly');
  var iconName = kind === 'season' ? 'crown' : (kind === 'daily' ? 'flag' : 'calendar');
  var cls = 'mission-item kind-' + kindCls + (claimed ? ' claimed' : '') + (claimable ? ' claimable' : '') + (prog.done ? ' done' : '');
  return '<div class="' + cls + '" data-pass-mission="' + esc(kind + ':' + m.id) + '">' +
    '<div class="mi-ico kind-' + kindCls + '">' + ico(iconName, 24) + '</div>' +
    '<div class="mi-main"><div class="mi-top"><div class="mi-name-wrap">' +
    '<span class="mi-kind-tag kind-' + kindCls + '">' + passMissionKindLabel(kind) + '</span>' +
    '<div class="mi-name">' + esc(m.name) + '</div></div>' +
    '<div class="mi-reward"><span class="mi-rchip exp">' + ico('chart', 15) + '<b>+' + fmt(xpGain) + ' ブロパスXP</b></span>' + (mult > 1 ? '<span class="mi-rchip plain"><b>XP' + mult + '倍中</b></span>' : '') + '</div></div>' +
    '<div class="mi-bar-row"><div class="mi-progress-wrap"><div class="progress mission-bar"><i style="width:' + pctM + '%"></i></div>' +
    '<div class="mi-counts"><span class="mi-count">' + fmt(prog.progress) + ' / ' + fmt(target) + '</span>' +
    '<span class="mi-remain' + (claimable ? ' ready' : '') + '">' + (claimed ? '受け取り済み' : claimable ? '達成！受け取れるよ' : 'あと ' + fmt(Math.max(0, target - prog.progress)) + ' 必要') + '</span></div></div>' +
    (claimed ? '<span class="mi-done-stamp">' + ico('check', 15) + '受取済</span>'
      : '<button class="btn small claim-btn' + (claimable ? ' ready' : '') + '" data-bp-act="pass-mission-claim" data-bp-arg="' + esc(kind + ':' + m.id) + '"' + (claimable ? '' : ' disabled') + '>受け取る</button>') +
    '</div></div></div>';
}
function seasonMissionsHTML() {
  if (!bpBooted) return '';
  ensurePassMissionPeriods();
  var p = getProfile() || {};
  var stats = p.stats || {};
  var mult = getBuropasuXpMult(S.season, jstDateStr());
  var multTag = mult > 1 ? '（XP' + mult + '倍中！）' : '';
  function sec(iconName, kind, title, chipCls, chip, sub) {
    var list = passMissionList(kind);
    var claimedN = 0, claimN = 0;
    list.forEach(function (m) {
      var claimed = passMissionClaimedOf(kind, m.id);
      if (claimed) claimedN++;
      else if (passMissionProgressOf(kind, m, stats).done) claimN++;
    });
    return '<div class="pass-missions" data-pass-missions="' + kind + '">' +
      '<div class="mission-sec-head"><span class="ms-ico ' + chipCls + '">' + ico(iconName, 22) + '</span>' +
      '<span class="ms-title">' + title + '</span>' +
      '<span class="ms-chip ' + chipCls + '">' + chip + '</span>' +
      '<span class="ms-sub">' + sub + '・受取済み' + claimedN + '/' + list.length + (claimN ? '・受け取り可能 ' + claimN + '件' : '') + '</span></div>' +
      '<div class="mission-list">' + list.map(function (m) { return passMissionRowHTML(kind, m, stats, mult); }).join('') + '</div></div>';
  }
  var html = '';
  html += sec('flag', 'daily', 'デイリー パスミッション', 'orange', '毎日0時リセット', 'ブロパスXP' + multTag);
  html += sec('calendar', 'weekly', 'ウィークリー パスミッション', 'teal', '毎週月曜リセット', 'ブロパスXP' + multTag);
  html += sec('crown', 'season', 'シーズン限定ミッション', 'purple', S.season + 'シーズン', 'この月だけの特別ミッション');
  html += '<div class="mission-sec-head"><span class="ms-ico blue">' + ico('chart', 22) + '</span><span class="ms-title">ブロパスXPのもらい方</span></div>' +
    '<div class="bp-card"><ul class="bp-how">' +
    '<li>デイリーミッション1個受け取る：+' + XP_DAILY_MISSION + 'XP（全クリアで追加+' + XP_DAILY_ALL + 'XP）</li>' +
    '<li>ウィークリーミッション1個：+' + XP_WEEKLY_MISSION + 'XP／実績1個：+' + XP_ACH_MISSION + 'XP</li>' +
    '<li>パスミッション（デイリー／ウィークリー／シーズン限定）を達成して受け取る：+' + Math.round(PASS_DAILY_MISSIONS[0].xp * mult) + '〜' + Math.round(SEASON_MISSIONS[SEASON_MISSIONS.length - 1].xp * mult) + 'XP' + multTag + '</li>' +
    '<li>どのモードでも1プレイ：+' + XP_PLAY + 'XP（勝ち・クリアで追加+' + XP_PLAY_WIN + 'XP）</li>' +
    '<li>ログイン：毎日+' + XP_LOGIN + 'XP</li>' +
    '<li>ガチャでは経験値は入らないよ。終了3日前からは全部2倍（12/28〜12/31はXP3倍キャンペーン中）。</li>' +
    '</ul></div>';
  return html;
}
function claimPassMission(kind, id) {
  if (!bpBooted) return;
  ensurePassMissionPeriods();
  var list = passMissionList(kind);
  var mission = null;
  list.forEach(function (m) { if (String(m.id) === String(id)) mission = m; });
  if (!mission || passMissionClaimedOf(kind, mission.id)) return;
  var p = getProfile() || {};
  var prog = passMissionProgressOf(kind, mission, p.stats || {});
  if (!prog.done) { toast('まだ達成していないよ（' + fmt(prog.progress) + ' / ' + fmt(prog.target) + '）'); return; }
  if (kind === 'season') S.seasonMissionsClaimed[mission.id] = dateStr();
  else if (kind === 'daily') S.passDailyClaimed[mission.id] = dateStr();
  else S.passWeeklyClaimed[mission.id] = dateStr();
  saveState();
  var reason = kind === 'daily' ? 'デイリーパスミッション' : (kind === 'weekly' ? 'ウィークリーパスミッション' : 'シーズン限定ミッション');
  gainXp(mission.xp, reason);
  refreshMainMissionsUI();
  updateBadges();
}
function claimSeasonMission(id) { claimPassMission('season', id); }

/* ================= v52: シーズンランキング（オンライン・実プレイヤーのみ） ================= */
function appApi(path, body) {
  var r = callHook(['api'], [path, body]);
  if (r.ok && r.value && typeof r.value.then === 'function') return r.value;
  if (typeof fetch !== 'function') return Promise.reject(new Error('offline'));
  if (typeof location !== 'undefined' && location.protocol === 'file:') return Promise.reject(new Error('offline'));
  var opts = body === undefined ? { method: 'GET' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return fetch(path, opts).then(function (res) {
    return res.json().catch(function () { return { ok: false, error: 'bad json' }; }).then(function (json) {
      if (!res.ok || json.ok === false) { var err = new Error((json && json.error) || ('HTTP ' + res.status)); err.status = res.status; throw err; }
      return json;
    });
  });
}
function bpPlayerId() {
  var r = callHook(['getPlayerId']);
  if (r.ok && r.value) return String(r.value);
  try { return localStorage.getItem('bbe_player_id') || ''; } catch (e) { return ''; }
}
function loadBpRanking(force) {
  var season = S.season || seasonKeyOf();
  if (!force && bpRankingState.loaded && bpRankingState.season === season && Date.now() - bpRankingState.fetchedAt < 15000) return;
  bpRankingState.season = season;
  bpRankingState.loading = true;
  bpRankingState.error = '';
  var seq = ++bpRankingState.reqSeq;
  if (isBpScreen() && activeTab === 'ranking') { try { renderScreen(); } catch (e0) { /* noop */ } }
  var url = '/api/buropasu/ranking?season=' + encodeURIComponent(season) + '&limit=50';
  var pid = bpPlayerId();
  if (pid) url += '&playerId=' + encodeURIComponent(pid);
  appApi(url).then(function (res) {
    if (seq !== bpRankingState.reqSeq) return;
    bpRankingState.loading = false; bpRankingState.loaded = true; bpRankingState.fetchedAt = Date.now();
    bpRankingState.rows = rankingList(res && res.rows);
    bpRankingState.totalPlayers = Math.max(0, Number(res && res.totalPlayers) || 0);
    bpRankingState.me = (res && res.me) ? rankingList([res.me])[0] : null;
    if (isBpScreen() && activeTab === 'ranking') { try { renderScreen(); } catch (e1) { /* noop */ } }
  }).catch(function () {
    if (seq !== bpRankingState.reqSeq) return;
    bpRankingState.loading = false; bpRankingState.loaded = true; bpRankingState.fetchedAt = Date.now();
    bpRankingState.error = 'offline';
    if (isBpScreen() && activeTab === 'ranking') { try { renderScreen(); } catch (e2) { /* noop */ } }
  });
}
function rankingRowLineHTML(r) {
  return '<div class="bp-list-row rank' + (r.isMe ? ' me' : '') + '">' +
    '<span class="bp-rank">' + r.rank + '</span>' +
    '<div class="bp-list-main"><b>' + esc(r.name) + (r.isMe ? '（あなた）' : '') + '</b>' +
    '<small>ブロパス Lv.' + r.level + '</small></div>' +
    '<span class="bp-rank-xp">' + fmt(r.xp) + 'XP</span></div>';
}
function rankingTabHTML(info, p, theme) {
  var html = '';
  var twist = twistForTheme(theme);
  html += '<section class="bp-card bp-twist">' +
    '<h2>' + ico('sparkle', 20) + '今月のルール変更：' + esc(twist.name) + '</h2>' +
    '<p>' + esc(twist.desc) + '</p></section>';

  var st = bpRankingState;
  var season = S.season || seasonKeyOf();
  html += '<section class="bp-card"><h2>' + ico('trophy', 20) + 'シーズンランキング</h2>' +
    '<p class="bp-note">今シーズンのオンラインランキング（全プレイヤー共通）。ブロパス経験値で競うよ。' +
    '<button type="button" class="bp-btn small" data-bp-act="ranking-retry" style="margin-left:8px">再読み込み</button></p>';
  if (st.error) {
    html += '<p class="bp-note">通信できなかったよ（オンライン時にまた見てね）。</p>' +
      '<div class="bp-list"><div class="bp-list-row rank me"><span class="bp-rank">-</span>' +
      '<div class="bp-list-main"><b>' + esc((p && p.name) || 'あなた') + '（あなた）</b><small>ブロパス Lv.' + levelFromXp(S.xp).level + '・オフラインのため順位を取得できません</small></div>' +
      '<span class="bp-rank-xp">' + fmt(S.totalXp) + 'XP</span></div></div>';
  } else if (!st.loaded || st.loading && !st.rows.length || st.season !== season) {
    html += '<p class="bp-note">読み込み中…</p>';
  } else {
    var rows = st.rows.slice(0, 10);
    if (!rows.length) html += '<p class="bp-note">まだ参加者が少ないよ！今シーズン最初の1人目になろう。</p>';
    else html += '<div class="bp-list">' + rows.map(rankingRowLineHTML).join('') + '</div>';
    if (st.me && st.me.rank > 10) html += '<div class="bp-list">' + rankingRowLineHTML(st.me) + '</div>';
    html += '<p class="bp-note">参加プレイヤー ' + fmt(st.totalPlayers) + '人（実プレイヤーのみ）</p>';
  }
  html += '</section>';
  return html;
}

function rerunTabHTML(theme) {
  var html = '';
  html += rerunHTML();
  if (S.history && S.history.length) {
    html += '<section class="bp-card"><h2>' + ico('calendar', 20) + '過去のシーズン</h2>' +
      '<div class="bp-list">' + S.history.slice().reverse().map(function (h) {
        return '<div class="bp-list-row"><div class="bp-list-main">' +
          '<b>' + esc(h.season) + '「' + esc(h.themeName || '') + '」</b>' +
          '<small>到達 Lv.' + h.level + (h.premium ? '・ブロパスプレミアム解放済み' : '') +
          '・合計' + fmt(h.totalXp) + 'XP</small></div></div>';
      }).join('') + '</div></section>';
  }
  return html;
}

function screenHTML() {
  var theme = currentTheme();
  var info = seasonInfo(S.season, dateStr());
  var lv = levelFromXp(S.xp);
  var table = currentTable();
  var p = getProfile() || {};
  var gate = premiumGate(S, p.gems);
  var seasonRating = S.baselineRating == null ? SEASON_RATING_START : seasonRatingOf(S, p.rating);
  var claimable = claimableRewards(S, table);
  if (activeTab !== 'track' && activeTab !== 'ranking' && activeTab !== 'rerun') activeTab = 'track';

  var html = '<div class="bp-screen-inner">' +
    heroHTML(theme, info, lv, table, claimable, gate, p) +
    '<nav class="bp-tabs" role="tablist" aria-label="ブロパス内メニュー">' +
    BP_TABS.map(function (t) {
      var active = activeTab === t.id;
      var n = (t.id === 'track' && claimable.length) ? '<span class="bp-tab-n">' + claimable.length + '</span>' : '';
      return '<button type="button" class="bp-tab' + (active ? ' active' : '') + '" role="tab" aria-selected="' + (active ? 'true' : 'false') + '"' +
        ' data-bp-act="tab" data-bp-arg="' + t.id + '">' + ico(t.icon, 15) + '<span class="bp-tab-long">' + t.label + '</span><span class="bp-tab-short">' + t.short + '</span>' + n + '</button>';
    }).join('') +
    '</nav>' +
    '<div class="bp-tab-body" role="tabpanel">';
  if (activeTab === 'ranking') html += rankingTabHTML(info, p, theme);
  else if (activeTab === 'rerun') html += rerunTabHTML(theme);
  else html += trackTabHTML(theme, info, lv, table, claimable, gate, p, seasonRating);
  html += '</div></div>';
  return html;
}

/* ================= 報酬詳細モーダル ================= */
function stateInfoOf(r, curLv) {
  var claimed = isClaimed(S, r);
  var reached = r.level <= curLv;
  var lockedPremium = r.track === 'premium' && !S.premium;
  if (claimed) {
    var when = r.track === 'premium' ? (S.claimedPremium || {})[r.level] : (S.claimedFree || {})[r.level];
    return { state: 'claimed', cls: 'done', text: '受取済' + (when ? '（' + when + '）' : '') };
  }
  if (reached && !lockedPremium) return { state: 'claimable', cls: 'ok', text: '受取可能！' };
  if (lockedPremium) {
    return { state: 'premium-locked', cls: 'locked', text: reached
      ? 'ブロパスプレミアム未解放（解放すると受け取れる）'
      : 'ブロパスプレミアム未解放（Lv.' + r.level + 'で到達／解放で受け取り可）' };
  }
  return { state: 'locked', cls: '', text: '未到達（Lv.' + r.level + 'で解放・あと' + Math.max(1, r.level - curLv) + 'Lv）' };
}

function collectionPreviewHTML(item) {
  if (!item) return '';
  var kind = item.kind;
  var th = item.passMonth ? themeForMonth(item.passMonth) : null;
  var c1 = (item.colors && item.colors[0]) || item.color || (th && th.c1) || '#9adcff';
  var c2 = (item.colors && item.colors[1]) || item.glow || (th && th.c2) || '#1565c0';
  var grad = item.gradient || item.css || ('linear-gradient(150deg,' + c1 + ',' + c2 + ')');
  var iconName = item.icon || 'gift';
  var out = '';
  if (kind === 'skin') {
    var blk = '<span class="bp-pv-blk" style="background:' + esc(grad) + ';color:#fff">' + ico(iconName, 20) + '</span>';
    out = '<div class="bp-pv-skin">' + blk + blk + blk + blk + '</div>' +
      '<div class="bp-pv-cap">装備するとブロックがこの見た目になるよ</div>';
  } else {
    out = '<div class="bp-pv-simple" style="background:' + esc(grad) + '">' + ico(iconName, 40) + '</div>';
  }
  return '<div class="bp-pv">' + out + '</div>';
}

function rewardDetailHTML(track, level) {
  var table = currentTable();
  var list = track === 'premium' ? table.premium : table.free;
  var r = list[level - 1];
  if (!r) return '';
  var curLv = levelFromXp(S.xp).level;
  var ci = cellNameAndTile(r);
  var item = ci.item, cons = ci.cons;
  var rarity = rarityOf(r, item);
  var kind = item ? item.kind : r.type;
  var st = stateInfoOf(r, curLv);
  var bigTile;
  if (item) bigTile = itemTileHTML(item, 82);
  else if (cons) bigTile = '<span class="bp-tile" style="width:82px;height:82px;border-radius:20px;background:linear-gradient(150deg,#66bb6a,#2e7d32)">' + ico(cons.icon || 'backpack', 44) + '</span>';
  else if (r.type === 'ticket') bigTile = '<span class="bp-detail-ticket-wrap">' + ticketArt(r.ticket === 'rare' ? 'rare' : 'normal', 124) + '</span>';
  else if (r.type === 'coin') bigTile = '<span class="bp-tile coin" style="width:82px;height:82px;border-radius:20px">' + ico('coin', 44) + '</span>';
  else bigTile = '<span class="bp-tile gem" style="width:82px;height:82px;border-radius:20px">' + ico('gem', 44) + '</span>';

  var html = '<h2 class="bp-h">Lv.' + level + ' ' + (track === 'premium' ? 'ブロパスプレミアム報酬' : '無料報酬') + '</h2>' +
    '<div class="bp-detail">' +
    '<div class="bp-detail-top">' +
      '<div class="bp-detail-bigtile">' + bigTile + '</div>' +
      '<div class="bp-detail-info">' +
        '<div class="bp-detail-name">' + esc(ci.name) + (rarity ? ' ' + rarityChip(rarity) : '') + '</div>' +
        '<div class="bp-detail-kind">' + esc(kindLabel(kind)) + ' ・ ' + (track === 'premium' ? ico('crown', 12) + 'ブロパスプレミアム枠' : ico('gift', 12) + '無料枠') + '</div>' +
        '<span class="bp-detail-state ' + st.cls + '">' + esc(st.text) + '</span>' +
      '</div>' +
    '</div>';

  var ticketDefInfo = null;
  try { ticketDefInfo = (r.type === 'ticket' && window.BB_TICKETS) ? window.BB_TICKETS.ticketDef(r.ticket === 'rare' ? 'rare' : 'normal') : null; } catch (eTk) { ticketDefInfo = null; }
  var desc = item ? (item.desc || '') : (cons ? (cons.desc || '') :
    (r.type === 'ticket' ? ((ticketDefInfo && ticketDefInfo.desc) || 'ガチャ画面の「チケットガチャ」から使えるチケットだよ。') :
      r.type === 'coin' ? 'ブロパスでもらえるコイン。コレクションやガチャに使えるよ。' :
      r.type === 'gem' ? 'ブロパスでもらえるエメラルド。ブロパスプレミアム解放やガチャに使えるよ。' : ''));
  if (desc) html += '<p class="bp-detail-desc">' + esc(desc) + '</p>';
  if (item && item.effectDesc) html += '<div class="bp-detail-effect">' + ico('sparkle', 16) + esc(item.effectDesc) + '</div>';
  if (item) {
    html += '<div class="bp-detail-sec"><div class="bp-detail-sec-cap">' + ico('palette', 14) + ' コレクションでの見た目</div>' +
      collectionPreviewHTML(item) + '</div>';
  }
  if (cons) {
    html += '<div class="bp-detail-sec"><div class="bp-detail-sec-cap">' + ico('backpack', 14) + ' 手に入る数</div>' +
      '<p class="bp-note">' + esc(cons.name) + ' × ' + r.amount + '個</p></div>';
  }
  if (r.type === 'ticket') {
    html += '<div class="bp-detail-sec"><div class="bp-detail-sec-cap">' + ico('ticket', 14) + ' 手に入る数</div>' +
      '<p class="bp-note">' + esc(TICKET_NAME[r.ticket === 'rare' ? 'rare' : 'normal']) + ' × ' + r.amount + '枚' +
      (r.ticket === 'rare' ? '（1枚でSSR以上3つ以上確定の10連ガチャ）' : '（1枚で通常ガチャ1回）') + '</p></div>';
  }
  if (item && item.obtainLabel) {
    html += '<p class="bp-note" style="margin-top:10px">入手: ' + esc(item.obtainLabel) + '</p>';
  }
  html += '<div class="bp-actions">';
  if (st.state === 'claimable') {
    html += '<button type="button" class="bp-btn primary" data-bp-act="claim" data-bp-arg="' + track + ':' + level + '">受け取る</button>';
  } else if (st.state === 'premium-locked' && !S.premium) {
    html += '<button type="button" class="bp-btn gold" data-bp-act="unlock">ブロパスプレミアムを解放する</button>';
  }
  html += '<button type="button" class="bp-btn ghost" data-bp-act="close-modal">閉じる</button></div></div>';
  return html;
}
function openRewardDetail(track, level) {
  return openBpModal(rewardDetailHTML(track, level));
}

/* ================= 受取の演出・スクロール ================= */
function burstAt(x, y, rarity) {
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var layer = document.getElementById('bpFxLayer');
    if (!layer) {
      layer = document.createElement('div');
      layer.id = 'bpFxLayer'; layer.className = 'bp-fx-layer';
      layer.setAttribute('aria-hidden', 'true');
      document.body.appendChild(layer);
    }
    var rc = (rarity && (data().RARITY_COLORS || {})[rarity]) || '#7dffb8';
    var colors = [rc, '#ffffff', '#ffe066', '#7dffb8', '#9adcff'];
    var wrap = document.createElement('div');
    wrap.className = 'bp-burst';
    wrap.style.left = x + 'px'; wrap.style.top = y + 'px';
    var inner = '<span class="bp-burst-ring"></span><span class="bp-burst-ring d2"></span>';
    for (var i = 0; i < 16; i++) {
      var ang = (Math.PI * 2 * i / 16) + Math.random() * 0.5;
      var dist = 32 + Math.random() * 52;
      var sz = 5 + Math.random() * 6;
      inner += '<i style="--dx:' + (Math.cos(ang) * dist).toFixed(1) + 'px;--dy:' + (Math.sin(ang) * dist).toFixed(1) +
        'px;--c:' + colors[i % colors.length] + ';width:' + sz.toFixed(0) + 'px;height:' + sz.toFixed(0) + 'px"></i>';
    }
    wrap.innerHTML = inner;
    layer.appendChild(wrap);
    setTimeout(function () { if (wrap.parentNode) wrap.parentNode.removeChild(wrap); }, 900);
  } catch (e) { /* noop */ }
}

function claimFromUI(arg, el) {
  var parts = String(arg || '').split(':');
  var track = parts[0] === 'premium' ? 'premium' : 'free';
  var level = Number(parts[1]) || 0;
  var table = currentTable();
  var list = track === 'premium' ? table.premium : table.free;
  var r = list[level - 1];
  if (!r) return;
  var rect = null;
  try { rect = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null; } catch (e) { rect = null; }
  var inModal = !!(el && el.closest && el.closest('.bp-modal-backdrop'));
  var res = claimOne(r);
  if (!res) { toast('いまは受け取れないよ'); audioCall('error'); return; }
  audioCall('claim');
  if (rect) burstAt(rect.left + rect.width / 2, rect.top + rect.height / 2, rarityOf(r, findCatalogItem(r.itemId)));
  toast('「' + res.label + '」を受け取ったよ', 3000);
  flashKey = track + ':' + level;
  renderScreen();
  setTimeout(function () { if (flashKey === track + ':' + level) flashKey = ''; }, 700);
  if (inModal) openRewardDetail(track, level);
  if (res.catalog && res.catalog.isNew) {
    setTimeout(function () { equipPromptQueue([res]); }, 480);
  }
}

function centerTrack(smooth) {
  var sc = document.getElementById('bpTrackScroll');
  if (!sc) return;
  var lv = levelFromXp(S.xp).level;
  var col = sc.querySelector('.bp-col[data-bp-level="' + lv + '"]');
  if (!col) return;
  var target = col.offsetLeft - (sc.clientWidth - col.offsetWidth) / 2;
  target = Math.max(0, Math.min(sc.scrollWidth - sc.clientWidth, target));
  if (smooth && sc.scrollTo) {
    try { sc.scrollTo({ left: target, behavior: 'smooth' }); return; } catch (e) { /* fallback */ }
  }
  sc.scrollLeft = target;
}
/* 画面を開いた時点で現在Lvのバッジが画面内（ボトムタブ・固定タブに被らない位置）に見えるよう縦位置を微調整 */
function ensureCurrentLevelVisible() {
  var host = document.getElementById('bpScreen');
  if (!host) return;
  var cur = host.querySelector('.bp-col.current .bp-rail-badge');
  if (!cur) return;
  var b = cur.getBoundingClientRect();
  var vh = window.innerHeight || document.documentElement.clientHeight || 0;
  var limitBottom = vh - 10;
  var tb = document.getElementById('mobileTabbar');
  if (tb) {
    var tcs = null;
    try { tcs = getComputedStyle(tb); } catch (e0) { tcs = null; }
    if (tcs && tcs.display !== 'none') {
      var tr = tb.getBoundingClientRect();
      if (tr.height > 0 && tr.top > vh * 0.5) limitBottom = Math.min(limitBottom, tr.top - 10);
    }
  }
  var tabs = host.querySelector('.bp-tabs');
  var limitTop = tabs ? tabs.getBoundingClientRect().bottom + 8 : 8;
  var delta = 0;
  if (b.bottom > limitBottom) delta = b.bottom - limitBottom;
  else if (b.top < limitTop) delta = -(limitTop - b.top);
  if (delta) {
    var sc = scrollContainer();
    if (sc) sc.scrollTop = Math.max(0, sc.scrollTop + delta);
    else if (window.scrollBy) window.scrollBy(0, delta);
  }
}

function rerunHTML() {
  var epoch = bp() && bp().EPOCH;
  var sections = [];
  for (var back = 1; back <= 8; back++) {
    var key = addMonthsToSeason(S.season, -back);
    var theme = themeForSeason(key);
    if (!theme) continue;
    var status = rerunStatus(key, S.season, epoch);
    if (status.state === 'none' || status.state === 'current') continue;
    var table = rewardTable(theme);
    var items = [];
    table.free.concat(table.premium).forEach(function (r) {
      if (r.type === 'item') items.push(findCatalogItem(r.itemId));
    });
    items = items.filter(Boolean);
    var unowned = items.filter(function (it) { return !isOwnedItem(it); });
    var head = '<b>' + key + '「' + esc(theme.name) + '」</b>' +
      (status.state === 'available'
        ? '<span class="bp-rerun-tag available">復刻販売中</span>'
        : '<span class="bp-rerun-tag">復刻予定（あと' + status.availableInMonths + 'ヶ月）</span>');
    var body;
    if (!unowned.length) {
      body = '<p class="bp-note">このテーマの品は全部そろっているよ。</p>';
    } else if (status.state === 'available') {
      body = '<div class="bp-rerun-grid">' + unowned.map(function (it) {
        var price = RERUN_PRICE[it.rarity] || { coin: 2000 };
        var priceLabel = price.coin ? 'コイン' + fmt(price.coin) : 'エメラルド' + fmt(price.gem);
        return '<div class="bp-rerun-cell">' + itemTileHTML(it, 46) +
          '<div class="bp-cell-name">' + esc(it.name) + '</div>' + rarityChip(it.rarity) +
          '<button type="button" class="bp-btn small" data-bp-act="rerun-buy" data-bp-arg="' +
          esc(it.id) + '">' + priceLabel + 'で買う</button></div>';
      }).join('') + '</div>';
    } else {
      body = '<p class="bp-note">逃した品はシーズン終了から' + RERUN_AFTER_MONTHS +
        'ヶ月後にコイン/エメラルドで買えるようになるよ（未所持' + unowned.length + '点）。</p>';
    }
    sections.push('<details class="bp-rerun"' + (status.state === 'available' ? ' open' : '') +
      '><summary>' + head + '</summary>' + body + '</details>');
  }
  if (!sections.length) {
    return '<section class="bp-card"><h2>' + ico('swap', 20) + '過去シーズンの復刻</h2>' +
      '<p class="bp-note">過去テーマの品は、シーズン終了から' + RERUN_AFTER_MONTHS +
      'ヶ月後にここでコイン/エメラルドで買えるようになるよ。</p></section>';
  }
  return '<section class="bp-card"><h2>' + ico('swap', 20) + '過去シーズンの復刻</h2>' +
    sections.join('') + '</section>';
}
function scrollContainer() {
  var sc = document.getElementById('mScroll');
  if (sc && sc.scrollHeight > sc.clientHeight + 2) return sc;
  return null;
}
function renderScreen(opts) {
  opts = opts || {};
  var host = document.getElementById('bpScreen');
  if (!host) return;
  var sc = scrollContainer();
  var keepTop = sc ? sc.scrollTop : (window.pageYOffset || 0);
  var oldSc = host.querySelector('#bpTrackScroll');
  var oldLeft = oldSc ? oldSc.scrollLeft : null;
  host.innerHTML = screenHTML();
  if (sc) sc.scrollTop = keepTop; else if (window.scrollTo) window.scrollTo(0, keepTop);
  var newSc = host.querySelector('#bpTrackScroll');
  if (newSc) newSc.scrollLeft = (oldLeft == null || opts.center) ? 0 : oldLeft;
  if (opts.center) {
    setTimeout(function () { centerTrack(false); ensureCurrentLevelVisible(); }, 50);
  }
}
function isBpScreen() {
  var r = callHook(['getScreen']);
  return !!(r.ok && String(r.value) === 'buropasu');
}
/* app.js の画面レンダラー（show('buropasu')）から呼ぶ: 中身のHTMLだけ返す */
function viewHTML() {
  return screenHTML();
}
/* app.js の描画後に呼ぶ: 現在地への自動横スクロールなど */
function onShow() {
  updateBadges();
  safe(injectNav, 'nav');
  ensurePassMissionPeriods();
  if (activeTab === 'ranking') loadBpRanking(false);
  setTimeout(function () {
    if (!isBpScreen() || activeTab !== 'track') return;
    centerTrack(false);
    ensureCurrentLevelVisible();
  }, 70);
  setTimeout(function () {
    if (!isBpScreen() || activeTab !== 'track') return;
    centerTrack(false);
    ensureCurrentLevelVisible();
  }, 280);
}
function openScreen() {
  checkRollover();
  ensureSeasonBaselines();
  grantStamp();
  activeTab = 'track';
  var r = callHook(['navigate'], ['buropasu']);
  if (!r.ok) { /* noop: 本体が無い環境 */ }
}
function closeScreen() {
  if (isBpScreen()) callHook(['navigate'], ['home']);
  updateBadges();
}

/* ================= ナビ・ホーム注入 ================= */
function updateBadges() {
  var n = claimableCount();
  Array.prototype.forEach.call(document.querySelectorAll('[data-bp-nav] .bp-nav-badge, [data-bp-nav] .mtab-badge'), function (el) {
    if (n) { el.textContent = n; el.style.display = ''; }
    else el.style.display = 'none';
  });
  Array.prototype.forEach.call(document.querySelectorAll('.bp-home-banner .bp-banner-badge'), function (el) {
    el.textContent = n ? '受け取れる報酬 ' + n + '件' : '';
    el.style.display = n ? '' : 'none';
  });
}
function injectNav() {
  /* PC: 上部ナビに専用タブを追加 */
  var navItems = document.querySelector('.topnav .nav-items');
  if (navItems && !navItems.querySelector('[data-bp-nav="top"]')) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-item bp-nav-item' + (isBpScreen() ? ' active' : '');
    btn.setAttribute('data-bp-nav', 'top');
    btn.innerHTML = ico('crown', 18) + '<span class="nav-label">ブロパス</span>' +
      '<span class="badge bp-nav-badge" style="display:none"></span>';
    var shopBtn = navItems.querySelector('[data-arg="shop"]');
    if (shopBtn) navItems.insertBefore(btn, shopBtn);
    else navItems.appendChild(btn);
  }
  /* スマホ: ボトムタブに専用タブを追加（本体が描き直すたびに再注入） */
  var tabbar = document.getElementById('mobileTabbar');
  if (tabbar && !tabbar.querySelector('[data-bp-nav="mobile"]')) {
    var mbtn = document.createElement('button');
    mbtn.type = 'button';
    mbtn.className = 'mtab-item bp-mtab' + (isBpScreen() ? ' active' : '');
    mbtn.setAttribute('data-bp-nav', 'mobile');
    if (isBpScreen()) mbtn.setAttribute('aria-current', 'page');
    mbtn.innerHTML = '<span class="mtab-ico">' + ico('crown', 25) + '</span>' +
      '<span class="mtab-label">ブロパス</span>' +
      '<span class="mtab-badge" style="display:none"></span>';
    /* v47: 設定タブ廃止に伴い、4つめのタブ（あそぶ/ショップ/コレクション/ブロパス）として末尾に追加 */
    tabbar.appendChild(mbtn);
  }
  /* ドロワー（スマホメニュー）にも入口を追加 */
  var drawerItems = document.querySelector('.drawer-items');
  if (drawerItems && !drawerItems.querySelector('[data-bp-nav="drawer"]')) {
    var theme = currentTheme();
    var lv = levelFromXp(S.xp).level;
    var dBtn = document.createElement('button');
    dBtn.type = 'button';
    dBtn.className = 'drawer-item bp-drawer-item';
    dBtn.setAttribute('data-bp-nav', 'drawer');
    dBtn.innerHTML = '<span class="d-ico">' + ico('crown', 30) + '</span>' +
      '<span class="d-txt"><span class="d-title">ブロパス（ブラストパズル）</span>' +
      '<span class="d-sub" style="display:block">「' + esc(theme.name) + '」シーズン Lv.' + lv + ' / ' + MAX_LEVEL + '</span></span>' +
      '<span class="badge bp-nav-badge" style="display:none"></span>';
    drawerItems.appendChild(dBtn);
  }
  updateBadges();
}
/* ホームでシーズン名・テーマを発表するバナー（レベルで見た目は変えない） */
function injectHomeBanner() {
  var theme = currentTheme();
  var info = seasonInfo(S.season, dateStr());
  var lv = levelFromXp(S.xp).level;
  var twist = twistForTheme(theme);
  var isX3 = isYearEndXpCampaign(jstDateStr());
  var x3l = isX3 ? bpXp3Label() : '';
  var html = '<button type="button" class="bp-home-banner" data-bp-nav="home" data-x3="' + (isX3 ? '1' : '0') + '" data-x3l="' + esc(x3l) + '" ' +
    'style="background:linear-gradient(120deg,' + esc(theme.c2) + ',' + esc(theme.c1) + ')">' +
    '<span class="bp-banner-ico">' + ico(theme.icon, 30) + '</span>' +
    '<span class="bp-banner-main">' +
    '<span class="bp-banner-kicker">' + info.month + '月シーズン「' + esc(theme.name) + '」開催中</span>' +
    '<span class="bp-banner-title">ブロパス Lv.' + lv + ' / ' + MAX_LEVEL + '</span>' +
    '<span class="bp-banner-sub">今月のルール変更：' + esc(twist.name) + '・' +
    (info.isFinalDay ? '今日が最終日！' : '終了まであと' + info.daysLeft + '日') +
    (isX3 ? '・XP3倍中' : (info.isLast3Days ? '・経験値2倍中' : '')) + '</span>' +
    (isX3 ? '<span class="bp-banner-x3">' + bpXp3BadgeHTML() + '</span>' : '') + '</span>' +
    '<span class="bp-banner-badge" style="display:none"></span>' +
    '<span class="bp-banner-chev">' + ico('chev', 20) + '</span></button>';
  function placeBanner(host, where) {
    var old = host.querySelector(':scope > .bp-home-banner');
    if (old) {
      /* v49: キャンペーン期間の切り替わりで中身が古いままにならないよう作り直す（v50: 残り日数の文言が変わったときも） */
      if (old.getAttribute('data-x3') === (isX3 ? '1' : '0') && old.getAttribute('data-x3l') === x3l) return;
      old.parentNode.removeChild(old);
    }
    var holder = document.createElement('div');
    holder.innerHTML = html;
    where(holder.firstChild);
  }
  var mhome = document.querySelector('.mhome');
  if (mhome) {
    placeBanner(mhome, function (el) {
      var chipsWrap = mhome.querySelector('.mchips-wrap');
      if (chipsWrap && chipsWrap.nextSibling) mhome.insertBefore(el, chipsWrap.nextSibling);
      else if (mhome.firstChild) mhome.insertBefore(el, mhome.firstChild);
      else mhome.appendChild(el);
    });
  }
  var homeLeft = document.querySelector('.home-grid .home-left');
  if (homeLeft) {
    placeBanner(homeLeft, function (el) {
      if (homeLeft.firstChild) homeLeft.insertBefore(el, homeLeft.firstChild);
      else homeLeft.appendChild(el);
    });
  }
  updateBadges();
}

/* ================= コレクション表示の調整 =================
   ブロパス品は price:null のため本体表示では「ガチャ限定」になってしまう。
   カードの入手先表示を「ブロパス限定」に差し替え、未公開テーマの品は
   コレクションから隠す（公開後は通常どおり表示される）。 */
var passItemIds = null;
function buildPassItemIds() {
  passItemIds = {};
  (data().CATALOGS || []).forEach(function (cat) {
    (cat.items || []).forEach(function (it) {
      if (it.passOnly) passItemIds[String(it.id)] = it;
    });
  });
}
function fixCollectionCards() {
  if (!passItemIds) buildPassItemIds();
  var cards = document.querySelectorAll('[data-item-card]');
  if (!cards.length) return;
  var epoch = bp() && bp().EPOCH;
  var hiddenUnowned = 0, hiddenOwned = 0;
  Array.prototype.forEach.call(cards, function (card) {
    var key = card.getAttribute('data-item-card') || '';
    var id = key.split(':').slice(1).join(':');
    var item = passItemIds[id];
    if (!item) return;
    var theme = themeForMonth(item.passMonth);
    var released = theme && themeReleased(theme, S.season, epoch);
    if (!released && !isOwnedItem(item)) {
      if (card.style.display !== 'none') card.style.display = 'none';
      hiddenUnowned++;
      return;
    }
    if (card.style.display === 'none') card.style.display = '';
    var srcLine = card.querySelector('.gacha-src-line');
    if (srcLine && srcLine.getAttribute('data-bp-fixed') !== '1') {
      srcLine.textContent = '入手: ' + (item.obtainLabel || 'ブロパス限定');
      srcLine.setAttribute('data-bp-fixed', '1');
    }
    var huntBtn = card.querySelector('[data-act="gacha-hunt"]');
    if (huntBtn && huntBtn.getAttribute('data-bp-fixed') !== '1') {
      huntBtn.innerHTML = ico('crown', 15) + 'ブロパスを見る';
      huntBtn.setAttribute('data-bp-fixed', '1');
    }
  });
  /* 所持数表示から未公開分を引く。
     v45修正: 同じ描画に対して2回以上呼ばれても二重に引かないよう、描画時点の元の数値を
     いったん data-bp-base に保存してから計算する（負数表示 所持 2/ -13 のバグ修正）。 */
  var countEl = document.querySelector('.coll-owned-count');
  if (countEl && hiddenUnowned + hiddenOwned > 0) {
    var m = String(countEl.textContent || '').match(/所持\s*(\d+)\s*\/\s*(\d+)/);
    if (m && countEl.getAttribute('data-bp-base-fixed') !== '1') {
      countEl.setAttribute('data-bp-base-fixed', '1');
      var baseOwned = Number(m[1]) || 0, baseTotal = Number(m[2]) || 0;
      var shownOwned = Math.max(0, baseOwned - hiddenOwned);
      var shownTotal = Math.max(shownOwned, baseTotal - hiddenUnowned - hiddenOwned);
      countEl.textContent = '所持 ' + shownOwned + '/ ' + shownTotal;
    }
  }
}

/* ================= ガチャ混入ガード =================
   app.js の gachaPool は全カタログ品から引く（passOnly 除外が未実装）。
   ガチャ画面の間だけブロパス品をカタログ配列から外し、離れたら戻す。
   本体側に除外1行が入れば、このガードは無害な二重防御になる。 */
var splicedPassItems = null;
function splicePassItemsOut() {
  if (splicedPassItems) return;
  /* v48: 外す前に必ず一覧を控えておく（外した後のビルドでは欠けるため） */
  if (!passItemIds) buildPassItemIds();
  splicedPassItems = [];
  (data().CATALOGS || []).forEach(function (cat) {
    var items = cat.items || [];
    for (var i = items.length - 1; i >= 0; i--) {
      if (items[i].passOnly) {
        splicedPassItems.push({ items: items, index: i, item: items[i] });
        items.splice(i, 1);
      }
    }
  });
}
function restorePassItems() {
  if (!splicedPassItems) return;
  splicedPassItems.sort(function (a, b) { return a.index - b.index; });
  splicedPassItems.forEach(function (entry) {
    entry.items.splice(Math.min(entry.index, entry.items.length), 0, entry.item);
  });
  splicedPassItems = null;
}
function currentScreenName() {
  var r = callHook(['getScreen']);
  if (r.ok && r.value) return String(r.value);
  if (document.querySelector('.gacha-layout, .banner-hero')) return 'gacha';
  if (document.querySelector('#boardWrap')) return 'play';
  if (document.querySelector('.mhome, .home-grid')) return 'home';
  return '';
}
function tickGachaGuard() {
  if (currentScreenName() === 'gacha') splicePassItemsOut();
  else restorePassItems();
}

/* ================= プレイ・結果の観測 ================= */
function hudModeText() {
  var el = document.getElementById('hudMode');
  return el ? el.textContent.trim() : '';
}
function tickPlay() {
  var screen = currentScreenName();
  if (screen !== 'play') { playRun = null; return; }
  var mode = hudModeText();
  if (!playRun) {
    var p = getProfile() || {};
    playRun = {
      mode: mode, maxCombo: 0,
      allClearsAtStart: Number(p.stats && p.stats.allClears) || 0
    };
    injectTwistChip(mode);
  }
  if (mode) playRun.mode = mode;
  var r = callHook(['getGameInfo']);
  if (r.ok && r.value && Number(r.value.combo) > playRun.maxCombo) {
    playRun.maxCombo = Number(r.value.combo);
  }
}
function injectTwistChip(mode) {
  if (document.querySelector('.bp-twist-chip')) return;
  var host = document.querySelector('.play .hud-top, .play');
  if (!host) return;
  var twist = twistForTheme(currentTheme());
  var chip = document.createElement('div');
  chip.className = 'bp-twist-chip';
  chip.innerHTML = ico('sparkle', 14) + 'ブロパス今月のルール：' + esc(twist.name);
  chip.title = twist.desc;
  host.appendChild(chip);
}
function tickResultModal() {
  var root = document.getElementById('modalRoot');
  if (!root || !root.innerHTML.trim()) { lastModalSignature = ''; return; }
  var scoreEl = root.querySelector('.result-score');
  if (!scoreEl) return;
  var titleEl = root.querySelector('h2');
  var title = titleEl ? titleEl.textContent.trim() : '';
  if (!/ゲームオーバー|タイムアップ|カオスモード終了|ワンブロック終了|目標達成|勝利|敗北|クリア/.test(title)) return;
  var scoreText = String(scoreEl.textContent || '').replace(/,/g, '');
  var scoreMatch = scoreText.match(/\d+/);
  var score = scoreMatch ? Number(scoreMatch[0]) : 0;
  var signature = title + ':' + score;
  if (signature === lastModalSignature) return;
  lastModalSignature = signature;

  var won = /勝利|クリア|目標達成/.test(title) && !/敗北/.test(title);
  var mode = (playRun && playRun.mode) || hudModeText() || (/勝利|敗北/.test(title) ? '対戦' : 'ソロ');
  var p = getProfile() || {};
  var run = {
    mode: mode, score: score, won: won,
    maxCombo: playRun ? playRun.maxCombo : 0,
    allClears: playRun
      ? Math.max(0, (Number(p.stats && p.stats.allClears) || 0) - playRun.allClearsAtStart)
      : 0,
    twistGemToday: S.twistDay.date === dateStr() ? S.twistDay.gem : 0
  };
  playRun = null;

  /* ルール変更ボーナス（実際に付与する） */
  var twist = twistForTheme(currentTheme());
  var bonus = twistBonus(twist, run);
  if (bonus.coin || bonus.gem) {
    grantCurrency(bonus.coin, bonus.gem, null, 0);
    if (bonus.gem) {
      if (S.twistDay.date !== dateStr()) S.twistDay = { date: dateStr(), gem: 0 };
      S.twistDay.gem += bonus.gem;
      saveState();
    }
    toast('今月のルール「' + twist.name + '」ボーナス：' +
      (bonus.coin ? 'コイン' + fmt(bonus.coin) : '') +
      (bonus.coin && bonus.gem ? '＋' : '') +
      (bonus.gem ? 'エメラルド' + bonus.gem : ''), 3600);
  }
  /* プレイ経験値 */
  gainXp(XP_PLAY + (won ? XP_PLAY_WIN : 0), won ? 'プレイ＋勝ち・クリア' : 'プレイ');
  checkRatingPeak();
  checkMissionXp();
}

/* ================= シーズン終了サマリー ================= */
function maybeShowSummary() {
  var summary = S.pendingSummary;
  if (!summary || summaryShownFor === summary.season) return;
  if (isBpScreen() || modalEl) return;
  var modalRoot = document.getElementById('modalRoot');
  if (modalRoot && modalRoot.innerHTML.trim()) return;
  if (currentScreenName() !== 'home') return;
  summaryShownFor = summary.season;
  S.pendingSummary = null;
  saveState();
  var labels = summary.labels || [];
  openBpModal(
    '<h2 class="bp-h">' + ico('calendar', 24) + 'シーズン終了</h2>' +
    '<p class="bp-sub">' + esc(summary.season) + '「' + esc(summary.themeName || '') +
    '」シーズンが終わったよ。到達レベルは Lv.' + summary.level +
    (summary.premium ? '（ブロパスプレミアム解放済み）' : '') + '。</p>' +
    (labels.length
      ? '<p class="bp-sub">未受取だった報酬' + labels.length + '件を自動で受け取ったよ。</p>' +
        '<div class="bp-summary-list">' + labels.slice(0, 30).map(function (l) {
          return '<div class="bp-list-row"><div class="bp-list-main"><b>' + esc(l) + '</b></div></div>';
        }).join('') + (labels.length > 30 ? '<p class="bp-note">ほか' + (labels.length - 30) + '件</p>' : '') + '</div>'
      : '<p class="bp-sub">未受取の報酬はなかったよ。</p>') +
    '<p class="bp-sub">新しいシーズン「' + esc(currentTheme().name) + '」が始まっているよ。</p>' +
    '<div class="bp-actions">' +
    '<button type="button" class="bp-btn primary" data-bp-act="open-from-summary">ブロパスを見る</button>' +
    '<button type="button" class="bp-btn ghost" data-bp-act="close-modal">閉じる</button></div>');
}

/* ================= クリック配線 ================= */
document.addEventListener('click', function (ev) {
  var navEl = ev.target && ev.target.closest ? ev.target.closest('[data-bp-nav]') : null;
  if (navEl) {
    ev.preventDefault();
    if (navEl.getAttribute('data-bp-nav') === 'drawer') {
      var drawerRoot = document.getElementById('drawerRoot');
      if (drawerRoot) drawerRoot.innerHTML = '';
    }
    safe(openScreen, 'open');
    return;
  }
  /* コレクションのブロパス品はガチャ案内ではなくブロパスへ */
  var hunt = ev.target && ev.target.closest ? ev.target.closest('[data-act="gacha-hunt"]') : null;
  if (hunt) {
    var arg = hunt.getAttribute('data-arg') || '';
    var id = arg.split(':').slice(1).join(':');
    if (!passItemIds) buildPassItemIds();
    if (passItemIds[id]) {
      ev.preventDefault();
      ev.stopPropagation();
      safe(openScreen, 'open-from-collection');
      return;
    }
  }
  var el = ev.target && ev.target.closest ? ev.target.closest('[data-bp-act]') : null;
  if (!el) return;
  var act = el.getAttribute('data-bp-act');
  var arg2 = el.getAttribute('data-bp-arg') || '';
  safe(function () {
    switch (act) {
      case 'close': closeScreen(); break;
      case 'close-modal': closeBpModal(); break;
      case 'open-from-summary': closeBpModal(); openScreen(); break;
      case 'tab': {
        var nextTab = String(arg2 || 'track');
        if (nextTab !== 'track' && nextTab !== 'ranking' && nextTab !== 'rerun') nextTab = 'track';
        activeTab = nextTab;
        if (activeTab === 'ranking') { renderScreen({ center: false }); loadBpRanking(true); }
        else renderScreen({ center: activeTab === 'track' });
        break;
      }
      case 'ranking-retry': loadBpRanking(true); break;
      case 'pass-mission-claim': {
        var pc = String(arg2 || '').split(':');
        claimPassMission(pc[0], pc.slice(1).join(':'));
        break;
      }
      case 'scroll': {
        var scEl = document.getElementById('bpTrackScroll');
        if (scEl) {
          var colEl = scEl.querySelector('.bp-col');
          var step = ((colEl ? colEl.getBoundingClientRect().width : 116) + 10) * 3;
          var d = Number(arg2) || 1;
          if (scEl.scrollBy) { try { scEl.scrollBy({ left: d * step, behavior: 'smooth' }); } catch (e1) { scEl.scrollLeft += d * step; } }
          else scEl.scrollLeft += d * step;
        }
        break;
      }
      case 'center': centerTrack(true); break;
      case 'detail': {
        var dp = String(arg2 || '').split(':');
        var dTrack = dp[0] === 'premium' ? 'premium' : 'free';
        var dLevel = Number(dp[1]) || 0;
        if (dLevel > 0) openRewardDetail(dTrack, dLevel);
        break;
      }
      case 'claim': claimFromUI(arg2, el); break;
      case 'claim-all': claimAll(); break;
      case 'unlock': unlockPremium(); break;
      case 'season-mission': claimSeasonMission(arg2); break;
      case 'final-gift': claimFinalGift(); break;
      case 'rerun-buy': buyRerun(arg2); break;
    }
  }, 'click:' + act);
}, true);
document.addEventListener('keydown', function (ev) {
  if (ev.key === 'Escape') {
    if (modalEl) closeBpModal();
    else if (isBpScreen()) closeScreen();
    return;
  }
  /* role=button の報酬セルは Enter / Space でも開ける */
  if (ev.key === 'Enter' || ev.key === ' ') {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-bp-act]') : null;
    if (el && el.tagName !== 'BUTTON' && el.tagName !== 'A') {
      ev.preventDefault();
      try { el.click(); } catch (e2) { /* noop */ }
    }
  }
});
/* PCのマウスホイールで横スクロール（縦回しでもトラックが動く） */
document.addEventListener('wheel', function (ev) {
  var sc = ev.target && ev.target.closest ? ev.target.closest('.bp-track-scroll, .bp-next-row') : null;
  if (!sc) return;
  if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
    sc.scrollLeft += ev.deltaY;
    if (ev.cancelable) ev.preventDefault();
  }
}, { passive: false });

/* ================= 起動・監視 ================= */
function refreshInjections() {
  if (tabBlocked()) return;
  safe(injectNav, 'nav');
  safe(injectHomeBanner, 'home-banner');
  safe(fixCollectionCards, 'collection');
  safe(tickGachaGuard, 'gacha-guard');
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
  bpBooted = true;
  safe(checkRollover, 'rollover');
  safe(ensureSeasonBaselines, 'baselines');
  safe(ensurePassMissionPeriods, 'pass-missions');
  safe(grantStamp, 'stamp');
  safe(checkLoginXp, 'login-xp');
  safe(checkRatingPeak, 'rating');
  refreshInjections();
  if (typeof MutationObserver !== 'undefined') {
    var observer = new MutationObserver(function (mutations) {
      var relevant = false;
      for (var i = 0; i < mutations.length; i++) {
        var target = mutations[i].target;
        if (target && target.closest &&
            target.closest('.bp-modal-backdrop, .bp-toasts, #bpScreen')) continue;
        relevant = true;
        break;
      }
      if (relevant) scheduleRefresh();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  setInterval(function () {
    if (tabBlocked()) return;
    safe(checkRollover, 'rollover');
    safe(checkLoginXp, 'login-xp');
    safe(checkMissionXp, 'mission-xp');
    safe(checkRatingPeak, 'rating');
    safe(tickPlay, 'play');
    safe(tickResultModal, 'result');
    safe(tickGachaGuard, 'gacha-guard');
    safe(maybeShowSummary, 'summary');
  }, 700);
  setTimeout(function () { safe(maybeShowSummary, 'summary'); }, 2200);
  if (window.BB_APP && typeof window.BB_APP === 'object') {
    window.BB_APP.buropasu = PURE;
    window.BB_APP.openBuropasu = openScreen;
  }
  if (window.BB_BUROPASU && typeof window.BB_BUROPASU === 'object') {
    window.BB_BUROPASU.viewHTML = viewHTML;
    window.BB_BUROPASU.onShow = onShow;
    window.BB_BUROPASU.openScreen = openScreen;
    window.BB_BUROPASU.closeScreen = closeScreen;
    /* v52: 本体ミッション画面へ統合したパスミッション */
    window.BB_BUROPASU.seasonMissionsHTML = seasonMissionsHTML;
    window.BB_BUROPASU.seasonMissionBadgeCount = seasonMissionBadgeCount;
    window.BB_BUROPASU.claimSeasonMission = claimSeasonMission;
    window.BB_BUROPASU.claimPassMission = claimPassMission;
    window.BB_BUROPASU.loadBpRanking = loadBpRanking;
    /* v44: 日替わりカップ報酬など、本体（app.js）からブロパス経験値を付与する入口 */
    window.BB_BUROPASU.grantXp = function (amount, reason) {
      try { return gainXp(Number(amount) || 0, reason || ''); } catch (e) { return null; }
    };
  }
}
function bbBuropasuStart() {
  if (window.BB_TAB_LOCK && typeof window.BB_TAB_LOCK.whenReady === 'function') {
    window.BB_TAB_LOCK.whenReady(function (active) { if (active) boot(); });
  } else boot();
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bbBuropasuStart);
} else {
  bbBuropasuStart();
}
})();
