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
function ticketShort(ticket) { return ticket === 'rare' ? 'レアガチャチケット' : '通常ガチャチケット'; }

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
function hashStr(s) {
  var h = 2166136261;
  s = String(s == null ? '' : s);
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function mulberry(seed) {
  var a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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
   （SRまで＋時々コイン/ジェム/消費アイテム）、プレミアムは5レベルごとに
   SSR品・10レベルごとにUR品・それ以外はコイン/ジェム。 */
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
function rewardKey(r) { return r.track + ':' + r.level; }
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
   下がっても可）＋500ジェム（シーズンごとに毎回払う）。 */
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

/* 月替わりルール変更（シーズン限定モードの小さな変化）。
   本体のコア判定（コンボ猶予・スコア計算そのもの）には触れないため、
   変化は「結果時にブロパス側から実際にボーナスを付与する」形で実装する。
   表示だけでなく、コイン/ジェムが本当に入る。 */
var TWISTS = [
  { id: 'score_coin', name: 'スコアコインボーナス',
    desc: 'ソロ・ステージ・タイムアタックの結果で、スコア200点ごとにコイン1枚（最大500枚）追加でもらえる。' },
  { id: 'win_gem', name: '勝利ジェムボーナス',
    desc: '対戦勝利・ステージクリアのたびにジェム1個追加（1日3個まで）。' },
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

/* シーズンランキング: サーバー側にブロパス用のフィールドが無いため、
   CPUライバルとのローカルランキング。ライバルの経験値はシーズン経過日数と
   固定シードから決定的に計算する（実在の他プレイヤーの数字は捏造しない）。 */
function rankingList(seasonKey, dayIndex, daysInMonth, player, rivalNames) {
  var names = (rivalNames && rivalNames.length ? rivalNames : [
    'ブロック騎士', 'コンボマスター', '全消し職人', '盤面の魔術師', 'スピードスター',
    '冷静な戦略家', '読みの天才', 'パズル王子', 'ブロック博士', 'チェスマスター',
    'ブロック忍者', '影の実力者', '無敗の挑戦者', '鉄壁の守護者', '攻撃の鬼才',
    'ライン消しの達人', '全国大会出場者', 'ランキング常連', '数学の天才', 'AI研究者',
    'ブロック剣士', '天才プログラマー', 'プロ棋士', 'eスポーツ選手', 'パズル王子の弟',
    'コンボの女王', '全消しハンター', 'スコアの鬼', '盤面の支配者'
  ]).slice(0, 29);
  var rng = mulberry(hashStr('buropasu-ranking-' + seasonKey));
  var frac = Math.max(0, Math.min(1, dayIndex / Math.max(1, daysInMonth)));
  var curve = Math.pow(frac, 0.92);
  var rows = names.map(function (name, i) {
    var skill = 0.18 + rng() * 1.02; // 毎日少し〜ガッツリ勢まで幅広く
    var xp = Math.floor(XP_TOTAL_TO_50 * skill * curve * (0.92 + rng() * 0.16));
    return { name: name, xp: xp, level: levelFromXp(Math.min(xp, XP_TOTAL_TO_50)).level, isMe: false };
  });
  rows.push({ name: (player && player.name) || 'あなた',
    xp: Math.floor(Number(player && player.totalXp) || 0),
    level: levelFromXp(player && player.xp).level, isMe: true });
  rows.sort(function (a, b) { return b.xp - a.xp || (a.isMe ? -1 : 1); });
  rows.forEach(function (r, i) { r.rank = i + 1; });
  return rows;
}

/* 復刻: テーマのシーズン終了から3ヶ月経ったらコイン/ジェムで買える。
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
  if (!Array.isArray(base.history)) base.history = [];
  if (!base.twistDay || typeof base.twistDay !== 'object') base.twistDay = { date: '', gem: 0 };
  return base;
}

var PURE = {
  MAX_LEVEL: MAX_LEVEL, PREMIUM_GEM_COST: PREMIUM_GEM_COST, GOLD_PEAK: GOLD_PEAK,
  XP_LOGIN: XP_LOGIN, XP_DAILY_MISSION: XP_DAILY_MISSION, XP_DAILY_ALL: XP_DAILY_ALL,
  XP_WEEKLY_MISSION: XP_WEEKLY_MISSION, XP_ACH_MISSION: XP_ACH_MISSION,
  XP_PLAY: XP_PLAY, XP_PLAY_WIN: XP_PLAY_WIN, XP_FINAL_GIFT: XP_FINAL_GIFT,
  OVERFLOW_XP_UNIT: OVERFLOW_XP_UNIT, OVERFLOW_COIN: OVERFLOW_COIN,
  DUP_COIN: DUP_COIN, RERUN_PRICE: RERUN_PRICE, RERUN_AFTER_MONTHS: RERUN_AFTER_MONTHS,
  SEASON_MISSIONS: SEASON_MISSIONS, TWISTS: TWISTS,
  dateStr: dateStr, seasonKeyOf: seasonKeyOf, parseSeasonKey: parseSeasonKey,
  addMonthsToSeason: addMonthsToSeason, monthsBetweenSeasons: monthsBetweenSeasons,
  daysInSeason: daysInSeason, seasonInfo: seasonInfo, xpMultiplier: xpMultiplier,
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
if (typeof document === 'undefined') return;

/* ================= 状態・本体連携 ================= */
var STORE_KEY = 'bb_buropasu_v1';
var PROFILE_KEY = 'bbe_profile';
var S = defaultPassState(seasonKeyOf());
var screenOpen = false;
var screenAtOpen = '';
var lastModalSignature = '';
var playRun = null; // {mode, maxCombo, allClearsAtStart}
var summaryShownFor = '';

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
    try { console.warn('[bb-buropasu] ' + (label || '') + ' failed', e); } catch (e2) { /* noop */ }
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
  if (r.type === 'gem') { grantCurrency(0, r.amount, null, 0); return { label: 'ジェム' + fmt(r.amount) }; }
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
  if (r.type === 'gem') return 'ジェム' + fmt(r.amount);
  if (r.type === 'consumable') {
    var c = consumableName(r.itemId);
    return (c ? c.name : r.itemId) + '×' + r.amount;
  }
  var item = findCatalogItem(r.itemId);
  return item ? item.name : r.itemId;
}

/* 経験値付与の入口。ラスト3日は2倍、レベルアップと溢れコインを処理する */
function gainXp(amount, reason) {
  if (!amount) return null;
  var mul = xpMultiplier(S.season, dateStr());
  var res = applyXp(S, amount, mul);
  S.xp = res.xp; S.totalXp = res.totalXp; S.overflowXp = res.overflowXp;
  S.participated = true;
  saveState();
  if (res.overflowCoins) grantCurrency(res.overflowCoins, 0, null, 0);
  if (res.leveledUp) {
    toast('ブロパス レベル' + res.levelAfter + 'にアップ！' +
      (reason ? '（' + reason + '）' : ''), 3600);
    audioCall('levelUp');
  } else if (reason) {
    toast('ブロパス経験値 +' + res.gain + '（' + reason + '）', 2400);
  }
  updateBadges();
  if (screenOpen) renderScreen();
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
  if (S.stampGranted) return;
  S.stampGranted = true;
  var theme = currentTheme();
  if (!theme || !bp()) return;
  var res = grantCatalogItem(bp().itemId(theme.key, 'stamp'));
  if (res && res.isNew) {
    toast('シーズン参加記念「' + res.item.name + '」を受け取ったよ', 3600);
  }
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
  if (S.season === nowKey) { ensureSeasonBaselines(); return; }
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
    if (screenOpen) renderScreen();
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
/* 新しく手に入れた品を1つずつ「今すぐ使う？／あとで」と聞く */
function equipPromptQueue(results) {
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
  if (screenOpen) renderScreen();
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
    toast('ジェムが' + gate.needGems + '個足りないよ（解放には' + PREMIUM_GEM_COST + 'ジェム）', 4200);
    return;
  }
  var theme = currentTheme();
  var back = openBpModal(
    '<h2 class="bp-h">' + ico('crown', 26) + 'ブロパスプレミアム解放</h2>' +
    '<p class="bp-sub">「' + esc(theme.name) + '」シーズンのブロパスプレミアムを解放するよ。<br>' +
    '5レベルごとにSSR品、10レベルごとにUR品、それ以外はコイン/ジェム/レアガチャチケット。<br>' +
    'すでに到達したレベルの分も、さかのぼって全部受け取れるよ。</p>' +
    '<div class="bp-reward-big">ジェム' + PREMIUM_GEM_COST + 'を使う（所持 ' + fmt(p.gems) + '）</div>' +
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
    /* 解放した証: 専用フレーム＋称号 */
    var proofResults = [];
    if (bp()) {
      var f = grantCatalogItem(bp().itemId(theme.key, 'proof_frame'));
      var t = grantCatalogItem(bp().itemId(theme.key, 'proof_title'));
      if (f) proofResults.push({ catalog: f });
      if (t) proofResults.push({ catalog: t });
    }
    audioCall('gachaImpact');
    var celeb = openBpModal(
      '<div class="bp-unlock-celeb">' +
      '<div class="bp-unlock-rays" aria-hidden="true"></div>' +
      '<h2 class="bp-h big">' + ico('crown', 30) + 'ブロパスプレミアム解放！</h2>' +
      '<p class="bp-sub">「' + esc(theme.name) + '」シーズンのブロパスプレミアムが開いたよ。<br>' +
      '解放の証として専用フレームと称号を受け取ったよ。</p>' +
      '<div class="bp-proof-row">' +
      proofResults.map(function (r) {
        return '<div class="bp-proof">' + itemTileHTML(r.catalog.item, 64) +
          '<span>' + esc(r.catalog.item.name) + '</span></div>';
      }).join('') + '</div>' +
      '<div class="bp-actions">' +
      '<button type="button" class="bp-btn primary" id="bpUnlockDone">報酬を受け取る</button></div></div>',
      { sticky: true });
    confetti(celeb.querySelector('.bp-modal'), 56);
    celeb.querySelector('#bpUnlockDone').addEventListener('click', function () {
      closeBpModal();
      if (screenOpen) renderScreen();
      updateBadges();
      equipPromptQueue(proofResults);
    });
    if (screenOpen) renderScreen();
    updateBadges();
  });
}
function claimSeasonMission(id) {
  var mission = null;
  SEASON_MISSIONS.forEach(function (m) { if (m.id === id) mission = m; });
  if (!mission || S.seasonMissionsClaimed[id]) return;
  var p = getProfile();
  var prog = seasonMissionProgress(mission, (p && p.stats) || {}, S.statsBaseline);
  if (!prog.done) { toast('まだ達成していないよ（' + fmt(prog.progress) + ' / ' + fmt(prog.target) + '）'); return; }
  S.seasonMissionsClaimed[id] = dateStr();
  saveState();
  gainXp(mission.xp, 'シーズン限定ミッション');
  if (screenOpen) renderScreen();
}
function claimFinalGift() {
  var info = seasonInfo(S.season, dateStr());
  if (!info.isFinalDay || S.finalGiftClaimed) return;
  S.finalGiftClaimed = true;
  saveState();
  grantCurrency(2000, 20, 'item_mega_bomb', 1);
  gainXp(XP_FINAL_GIFT, '最終日イベント');
  toast('最終日イベントの贈り物を受け取ったよ（コイン2000＋ジェム20＋メガボム）', 4200);
  if (screenOpen) renderScreen();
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
  if (price.gem && Number(p.gems || 0) < price.gem) { toast('ジェムが足りないよ'); return; }
  if (price.coin) p.coins = Number(p.coins || 0) - price.coin;
  if (price.gem) p.gems = Number(p.gems || 0) - price.gem;
  saveProfile();
  var res = grantCatalogItem(itemId);
  toast('復刻「' + item.name + '」を受け取ったよ', 3600);
  audioCall('buy');
  if (screenOpen) renderScreen();
  if (res) equipPromptQueue([{ catalog: res }]);
}

/* ================= 専用タブ画面 ================= */
/* ================= 専用タブ画面（v40 豪華バトルパスUI） ================= */
var activeTab = 'track';
var flashKey = '';
var BP_TABS = [
  { id: 'track', label: '報酬トラック', short: '報酬', icon: 'gift' },
  { id: 'mission', label: 'パスミッション', short: 'ミッション', icon: 'flag' },
  { id: 'ranking', label: 'ランキング・ルール', short: 'ランキング', icon: 'trophy' },
  { id: 'rerun', label: '復刻・称号', short: '復刻・称号', icon: 'swap' }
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
    skin: 'スキン', background: '背景', title: '称号', icon: 'アイコン', frame: 'フレーム',
    nameplate: 'ネームプレート', effect: 'エフェクト', boardframe: '盤面フレーム',
    consumable: '消費アイテム', coin: 'コイン', gem: 'ジェム', ticket: 'ガチャチケット'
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

/* 次の目玉UR/SSR報酬プレビュー（10/20/30/40/50Lvのプレミアム枠） */
function nextPreviewHTML(lv, table) {
  var urLevels = [10, 20, 30, 40, 50];
  var nextUr = 0;
  for (var i = 0; i < urLevels.length; i++) { if (urLevels[i] > lv.level) { nextUr = urLevels[i]; break; } }
  var nextMs = 0, nextMsItem = null;
  [5, 10, 15, 20, 25, 30, 35, 40, 45, 50].forEach(function (L) {
    if (nextMs) return;
    if (L > lv.level) { nextMs = L; nextMsItem = findCatalogItem(table.premium[L - 1].itemId); }
  });
  var cards = urLevels.map(function (L) {
    var r = table.premium[L - 1];
    var item = r && r.type === 'item' ? findCatalogItem(r.itemId) : null;
    var reached = L <= lv.level;
    var claimed = r ? isClaimed(S, r) : false;
    var isNext = L === nextUr;
    var st = isNext ? 'next' : reached ? (claimed ? 'got' : 'ready') : 'later';
    var nm = item ? item.name : rewardLabel(r);
    var nmShort = String(nm).replace('レジェンド', '');
    return '<button type="button" class="bp-next-card ' + st + (item && item.rarity === 'UR' ? ' ur' : '') + '"' +
      ' data-bp-act="detail" data-bp-arg="premium:' + L + '" aria-label="Lv.' + L + ' プレミアム報酬 ' + esc(nm) + '">' +
      (isNext ? '<span class="bp-next-flag">次の目玉</span>' : '') +
      '<span class="bp-next-tile">' + itemTileHTML(item, 28) + '</span>' +
      '<span class="bp-next-info">' +
        '<span class="bp-next-lv">Lv.' + L + (item && item.rarity ? ' ' + esc(item.rarity) : '') + '</span>' +
        '<span class="bp-next-name">' + esc(nmShort) + '</span>' +
      '</span>' +
      '</button>';
  }).join('');
  var toText = nextMs
    ? '次の目玉：Lv.' + nextMs + (nextMsItem ? ' ' + esc(nextMsItem.rarity) : '') + ' あと' + (nextMs - lv.level) + 'Lv'
    : '目玉報酬を全部獲得！';
  return '<div class="bp-next-wrap">' +
    '<div class="bp-next-head"><span class="bp-next-title">' + ico('sparkle', 14) + '目玉報酬プレビュー <small>ブロパスプレミアム枠</small></span>' +
    '<span class="bp-next-to">' + toText + '</span></div>' +
    '<div class="bp-next-row" id="bpNextRow">' + cards + '</div></div>';
}

function ticketTotalsOf(table) {
  var out = { normal: 0, rare: 0 };
  (table.free || []).forEach(function (r) { if (r && r.type === 'ticket') out.normal += Number(r.amount) || 0; });
  (table.premium || []).forEach(function (r) { if (r && r.type === 'ticket') out.rare += Number(r.amount) || 0; });
  return out;
}
function heroHTML(theme, info, lv, table, claimable, gate, p) {
  var pct = lv.level >= MAX_LEVEL ? 100 : Math.round(lv.into / Math.max(1, lv.need) * 100);
  var xpTop = lv.level >= MAX_LEVEL
    ? '最大レベル到達！余りの経験値は100XPごとにコイン' + OVERFLOW_COIN + '枚'
    : '次のLv.' + (lv.level + 1) + 'まで <b>あと' + fmt(lv.need - lv.into) + 'XP</b>';
  var xpFrac = lv.level >= MAX_LEVEL ? 'MAX' : fmt(lv.into) + ' / ' + fmt(lv.need) + ' XP';
  var xpSub = '合計' + fmt(S.totalXp) + 'XP' +
    (lv.level >= MAX_LEVEL && S.overflowXp ? ' ・余り' + fmt(S.overflowXp) + 'XP' : '') +
    (info.isLast3Days ? ' ・いまXP2倍' : ' ・3日前からXP2倍');
  var claimSub = claimable.length ? '受取可能 ' + claimable.length + '件' : '受取れる報酬なし';
  var premSub = gate.canUnlock ? 'ジェム' + PREMIUM_GEM_COST + 'で解放！'
    : gate.gold ? 'ジェム' + PREMIUM_GEM_COST + '（持' + fmt(p.gems) + '）'
    : '要ゴールド＋ジェム' + PREMIUM_GEM_COST; 
  var tk = ticketTotalsOf(table);
  var html = '<header class="bp-hero' + (S.premium ? ' is-premium' : '') + '" style="--c1:' + esc(theme.c1) + ';--c2:' + esc(theme.c2) + ';background:' + esc(heroBg(theme)) + '">' +
    '<span class="bp-hero-wm" aria-hidden="true">' + ico(theme.icon, 190) + '</span>' +
    '<span class="bp-hero-aurora" aria-hidden="true"></span>' +
    '<span class="bp-hero-beam" aria-hidden="true"></span>' +
    '<div class="bp-hero-top">' +
      '<button type="button" class="bp-back" data-bp-act="close" aria-label="もどる">' + ico('back', 22) + '</button>' +
      '<div class="bp-hero-kicker"><span class="bp-season-chip">' + info.month + '月シーズン</span>' +
        '<span class="bp-period">' + info.start.slice(5).replace('-', '/') + '〜' + info.end.slice(5).replace('-', '/') + '</span></div>' +
      '<div class="bp-hero-cur">' +
        '<span class="bp-cur-pill">' + ico('coin', 14) + fmt(p.coins) + '</span>' +
        '<span class="bp-cur-pill gem">' + ico('gem', 14) + fmt(p.gems) + '</span>' +
      '</div>' +
    '</div>' +
    '<div class="bp-hero-mid">' +
      '<div class="bp-hero-title-wrap">' +
        '<div class="bp-hero-brand">' + ico('crown', 14) + '<span>ブラストパズル ブロパス</span>' +
          '<span class="bp-hero-plan ' + (S.premium ? 'premium' : 'free') + '">' + ico(S.premium ? 'crown' : 'gift', 11) + (S.premium ? 'プレミアム' : '無料') + '</span></div>' +
        '<h1 class="bp-hero-title">ブロパス <span class="bp-hero-theme">' + ico(theme.icon, 19) + '「' + esc(theme.name) + '」</span></h1>' +
        '<p class="bp-hero-desc">' + esc(theme.desc) + '</p>' +
      '</div>' +
      '<div class="bp-hero-count">' +
        (info.isFinalDay
          ? '<div class="bp-countdown-big final"><span class="bp-cd-txt">今日が最終日！</span></div>'
          : '<div class="bp-countdown-big"><span class="bp-cd-lab">終了まで</span><span class="bp-cd-num">' + info.daysLeft + '</span><span class="bp-cd-unit">日</span></div>') +
        (info.isLast3Days
          ? '<div class="bp-double">' + ico('sparkle', 12) + 'ラストスパート 経験値2倍中</div>'
          : '<div class="bp-cd-note">終了3日前から経験値2倍</div>') +
      '</div>' +
    '</div>' +
    '<div class="bp-hero-lvrow">' +
      '<div class="bp-hero-lvbadge"><span class="bp-lv-cap">Lv.</span><span class="bp-lv-num">' + lv.level + '</span></div>' +
      '<div class="bp-hero-xp">' +
        '<div class="bp-hero-xp-top"><span>' + xpTop + '</span><span class="bp-hero-xp-frac">' + xpFrac + '</span></div>' +
        '<div class="bp-xp-bar"><i style="width:' + pct + '%"></i><span class="bp-xp-tick t25" aria-hidden="true"></span><span class="bp-xp-tick t50" aria-hidden="true"></span><span class="bp-xp-tick t75" aria-hidden="true"></span></div>' +
        '<div class="bp-hero-xp-sub">' + xpSub + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="bp-hero-tickets">' +
      '<div class="bp-ht-chip normal">' + ticketArt('normal', 34) +
        '<span class="bp-ht-txt"><b>通常ガチャチケット</b><small>無料ブロパス 全' + tk.normal + '枚</small></span></div>' +
      '<div class="bp-ht-chip rare">' + ticketArt('rare', 34) +
        '<span class="bp-ht-txt"><b>レアガチャチケット</b><small>ブロパスプレミアム 全' + tk.rare + '枚・SSR以上3つ確定</small></span></div>' +
    '</div>' +
    '<div class="bp-hero-cta">' +
      '<button type="button" class="bp-cta bp-cta-claim' + (claimable.length ? ' ready' : ' is-empty') + '" data-bp-act="claim-all"' + (claimable.length ? '' : ' disabled') + '>' +
        '<span class="bp-cta-ico">' + ico('gift', 22) + '</span>' +
        '<span class="bp-cta-txt"><b>まとめて受け取る</b><small>' + claimSub + '</small></span>' +
        (claimable.length ? '<span class="bp-cta-badge">' + claimable.length + '</span>' : '') +
      '</button>' +
      (S.premium
        ? '<div class="bp-cta bp-cta-done"><span class="bp-cta-ico">' + ico('crown', 22) + '</span>' +
          '<span class="bp-cta-txt"><b>ブロパスプレミアム解放済み</b><small>豪華報酬＋レアチケットをゲット！</small></span></div>'
        : '<button type="button" class="bp-cta bp-cta-premium' + (gate.canUnlock ? ' ready' : ' is-locked') + '" data-bp-act="unlock">' +
          '<span class="bp-cta-ico">' + ico('crown', 22) + '</span>' +
          '<span class="bp-cta-txt"><b>ブロパスプレミアム解放</b><small>' + premSub + '</small></span>' +
          '</button>') +
    '</div>' +
    nextPreviewHTML(lv, table) +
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
  } else {
    tile = '<span class="bp-tile gem">' + ico('gem', 24) + '</span>';
    name = 'ジェム' + fmt(r.amount); sub = 'GEM';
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

function gateRowHTML(gate, seasonRating, p) {
  return '<div class="bp-gate-row">' +
    '<span class="bp-gate' + (gate.gold ? ' ok' : '') + '">' + ico(gate.gold ? 'check' : 'lock', 14) +
      'シーズンレート ゴールド到達（最高' + fmt(gate.peak) + ' / ' + GOLD_PEAK + '、現在' + fmt(seasonRating) + '）</span>' +
    '<span class="bp-gate' + (gate.afford ? ' ok' : '') + '">' + ico(gate.afford ? 'check' : 'lock', 14) +
      'ジェム' + PREMIUM_GEM_COST + '（所持' + fmt(p.gems) + '）</span>' +
    '</div>';
}

function trackTabHTML(theme, info, lv, table, claimable, gate, p, seasonRating) {
  var html = '';
  if (info.isFinalDay) {
    html += '<section class="bp-card bp-final">' +
      '<h2>' + ico('gift', 20) + 'シーズン最終日イベント</h2>' +
      '<p>今日が「' + esc(theme.name) + '」シーズンの最終日。経験値は2倍、' +
      '贈り物も用意したよ。未受取の報酬はシーズン終了時に自動で届くから安心してね。</p>' +
      (S.finalGiftClaimed
        ? '<span class="bp-done">贈り物は受取済み</span>'
        : '<button type="button" class="bp-btn primary" data-bp-act="final-gift">' +
          '贈り物を受け取る（経験値' + XP_FINAL_GIFT + '＋コイン2000＋ジェム20＋メガボム）</button>') +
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

  /* プレミアム案内 */
  html += '<section class="bp-card bp-premium-card' + (S.premium ? ' unlocked' : '') + '">' +
    '<h2>' + ico('crown', 20) + 'ブロパスプレミアム' + (S.premium ? '（解放済み）' : '') + '</h2>' +
    '<p>5レベルごとにSSR品、10レベルごとにUR品、それ以外のレベルはコイン/ジェム/レアガチャチケット。' +
    '解放すれば到達済みレベルの分もさかのぼって受け取れるよ。</p>' +
    gateRowHTML(gate, seasonRating, p) +
    (S.premium
      ? '<p class="bp-note">ブロパスプレミアム解放の証（専用フレーム＋称号）は受け取り済みだよ。</p>'
      : '<button type="button" class="bp-btn gold" data-bp-act="unlock">ブロパスプレミアムを解放する（ジェム' + PREMIUM_GEM_COST + '）</button>' +
        (gate.gold ? '' : '<p class="bp-note">シーズンレートは1000からスタートして、対戦レートの増減に追随するよ。' +
          '一度ゴールド（最高' + GOLD_PEAK + '）に届けば、下がっても解放できるよ。</p>')) +
    '</section>';

  html += '<p class="bp-foot">未受取の報酬はシーズン終了時に自動で届くよ。' +
    'ブロパスプレミアム解放はシーズンごとにジェム' + PREMIUM_GEM_COST + 'が必要だよ。</p>';
  return html;
}

function missionTabHTML(p) {
  var html = '<section class="bp-card"><h2>' + ico('flag', 20) + 'シーズン限定ミッション</h2>' +
    '<p class="bp-note">この月だけの特別ミッション。ブロパス経験値が多めにもらえるよ。</p>' +
    '<div class="bp-list">' +
    SEASON_MISSIONS.map(function (m) {
      var prog = seasonMissionProgress(m, (p && p.stats) || {}, S.statsBaseline);
      var claimed = !!S.seasonMissionsClaimed[m.id];
      var pctM = Math.round(prog.progress / m.target * 100);
      return '<div class="bp-list-row"><div class="bp-list-main"><b>' + esc(m.name) + '</b>' +
        '<div class="bp-progress small"><i style="width:' + pctM + '%"></i></div>' +
        '<small>' + fmt(prog.progress) + ' / ' + fmt(m.target) + '・経験値' + m.xp + '</small></div>' +
        (claimed ? '<span class="bp-done">受取済</span>'
          : prog.done ? '<button type="button" class="bp-btn small primary" data-bp-act="season-mission" data-bp-arg="' + m.id + '">受け取る</button>'
          : '<span class="bp-lock-note">あと' + fmt(m.target - prog.progress) + '</span>') +
        '</div>';
    }).join('') + '</div></section>';

  html += '<section class="bp-card"><h2>' + ico('chart', 20) + '経験値のもらい方</h2>' +
    '<ul class="bp-how">' +
    '<li>デイリーミッション1個受け取る：+' + XP_DAILY_MISSION + 'XP（全クリアで追加+' + XP_DAILY_ALL + 'XP）</li>' +
    '<li>ウィークリーミッション1個：+' + XP_WEEKLY_MISSION + 'XP／実績1個：+' + XP_ACH_MISSION + 'XP</li>' +
    '<li>シーズン限定ミッション：+' + SEASON_MISSIONS[0].xp + '〜' +
      SEASON_MISSIONS[SEASON_MISSIONS.length - 1].xp + 'XP</li>' +
    '<li>どのモードでも1プレイ：+' + XP_PLAY + 'XP（勝ち・クリアで追加+' + XP_PLAY_WIN + 'XP）</li>' +
    '<li>ログイン：毎日+' + XP_LOGIN + 'XP</li>' +
    '<li>ガチャでは経験値は入らないよ。終了3日前からは全部2倍。</li>' +
    '</ul></section>';
  return html;
}

function rankingTabHTML(info, p, theme) {
  var html = '';
  var twist = twistForTheme(theme);
  html += '<section class="bp-card bp-twist">' +
    '<h2>' + ico('sparkle', 20) + '今月のルール変更：' + esc(twist.name) + '</h2>' +
    '<p>' + esc(twist.desc) + '</p></section>';

  var rivalNames = (data().CPU_CHARS || []).map(function (c) { return c.name; });
  var rows = rankingList(S.season, info.dayIndex, info.daysInMonth,
    { name: p.name || 'あなた', xp: S.xp, totalXp: S.totalXp }, rivalNames);
  var myRow = rows.filter(function (r) { return r.isMe; })[0];
  html += '<section class="bp-card"><h2>' + ico('trophy', 20) + 'シーズンランキング</h2>' +
    '<p class="bp-note">ブロパス経験値でCPUライバルと競うローカルランキング。あなたは現在' +
    (myRow ? myRow.rank : '-') + '位だよ。</p><div class="bp-list">' +
    rows.slice(0, 10).map(function (r) {
      return '<div class="bp-list-row rank' + (r.isMe ? ' me' : '') + '">' +
        '<span class="bp-rank">' + r.rank + '</span>' +
        '<div class="bp-list-main"><b>' + esc(r.name) + (r.isMe ? '（あなた）' : '') + '</b>' +
        '<small>ブロパス Lv.' + r.level + '</small></div>' +
        '<span class="bp-rank-xp">' + fmt(r.xp) + 'XP</span></div>';
    }).join('') +
    (myRow && myRow.rank > 10
      ? '<div class="bp-list-row rank me"><span class="bp-rank">' + myRow.rank + '</span>' +
        '<div class="bp-list-main"><b>' + esc(myRow.name) + '（あなた）</b>' +
        '<small>ブロパス Lv.' + myRow.level + '</small></div>' +
        '<span class="bp-rank-xp">' + fmt(myRow.xp) + 'XP</span></div>'
      : '') +
    '</div></section>';
  return html;
}

function rerunTabHTML(theme) {
  var html = '';
  if (bp()) {
    var proofItems = ['stamp', 'proof_frame', 'proof_title'].map(function (slot) {
      return findCatalogItem(bp().itemId(theme.key, slot));
    }).filter(Boolean);
    if (proofItems.length) {
      html += '<section class="bp-card"><h2>' + ico('crown', 20) + '今月の称号・解放の証</h2>' +
        '<p class="bp-note">シーズン参加記念の称号と、ブロパスプレミアム解放の証だよ。</p>' +
        '<div class="bp-proof-row">' + proofItems.map(function (it) {
          return '<div class="bp-proof">' + itemTileHTML(it, 52) + '<span>' + esc(it.name) + '</span>' + rarityChip(it.rarity) + '</div>';
        }).join('') + '</div></section>';
    }
    var table = currentTable();
    var titles = [];
    table.free.concat(table.premium).forEach(function (r) {
      if (r.type !== 'item') return;
      var it = findCatalogItem(r.itemId);
      if (it && it.kind === 'title') titles.push(it);
    });
    if (titles.length) {
      html += '<section class="bp-card"><h2>' + ico('tag', 20) + '今月の称号コレクション</h2>' +
        '<p class="bp-note">「' + esc(theme.name) + '」シーズンで手に入る称号だよ。</p><div class="bp-list">' +
        titles.map(function (it) {
          return '<div class="bp-list-row"><span class="bp-tile" style="width:34px;height:34px;border-radius:10px;background:linear-gradient(150deg,' +
            esc(theme.c1) + ',' + esc(theme.c2) + ')">' + ico(it.icon || 'tag', 18) + '</span>' +
            '<div class="bp-list-main"><b>' + esc(it.text || it.name) + '</b><small>' + esc(it.desc || '') + '</small></div>' +
            rarityChip(it.rarity) + '</div>';
        }).join('') + '</div></section>';
    }
  }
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
  if (activeTab === 'mission') html += missionTabHTML(p);
  else if (activeTab === 'ranking') html += rankingTabHTML(info, p, theme);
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
  } else if (kind === 'background') {
    out = '<div class="bp-pv-bg" style="background:' + esc(grad) + '"><span>' + ico(iconName, 40) + '</span>' +
      '<span class="bp-pv-bg-name">' + esc(item.name) + '</span></div>';
  } else if (kind === 'frame') {
    out = '<div class="bp-pv-frame" style="border-color:' + esc(item.color || c1) + ';color:' + esc(item.color || c1) +
      ';box-shadow:0 0 20px ' + esc(item.glow || item.color || c1) + '">' + ico(iconName, 42) + '</div>';
  } else if (kind === 'nameplate') {
    out = '<div class="bp-pv-plate" style="background:' + esc(item.css || grad) + '">' + ico(iconName, 18) + '<b>' + esc(item.name) + '</b></div>';
  } else if (kind === 'title') {
    out = '<div class="bp-pv-title" style="color:' + esc(item.color || c1) + ';border-color:' + esc(item.color || c1) + '">' +
      ico(iconName, 18) + esc(item.text || item.name) + '</div>';
  } else if (kind === 'boardframe') {
    out = '<div class="bp-pv-board" style="border-color:' + esc(item.color || c1) + ';box-shadow:0 0 20px ' + esc(item.glow || item.color || c1) + '">' +
      '<span></span><span></span><span></span><span></span></div>';
  } else if (kind === 'effect') {
    out = '<div class="bp-pv-fx" style="background:radial-gradient(circle at 50% 40%,' + hexToRgba(c1, 0.55) + ',transparent 72%)">' +
      ico(iconName, 28) + '<i></i><i></i><i></i><i></i><i></i></div>';
  } else if (kind === 'icon') {
    out = '<div class="bp-pv-simple" style="background:radial-gradient(circle at 36% 28%,' + hexToRgba(c1, 0.95) + ',' + esc(c2) + ');border:3px solid ' + esc(c1) + '">' +
      ico(iconName, 42) + '</div>';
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
      r.type === 'gem' ? 'ブロパスでもらえるジェム。ブロパスプレミアム解放やガチャに使えるよ。' : ''));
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
function centerNextPreview() {
  var row = document.getElementById('bpNextRow');
  if (!row) return;
  var card = row.querySelector('.bp-next-card.next') || row.querySelector('.bp-next-card.ready');
  if (!card) return;
  var target = card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2;
  row.scrollLeft = Math.max(0, Math.min(row.scrollWidth - row.clientWidth, target));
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
  if (b.bottom > limitBottom) {
    host.scrollTop += (b.bottom - limitBottom);
  } else if (b.top < limitTop) {
    host.scrollTop = Math.max(0, host.scrollTop - (limitTop - b.top));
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
    if (bp()) {
      items.push(findCatalogItem(bp().itemId(theme.key, 'stamp')));
      items.push(findCatalogItem(bp().itemId(theme.key, 'proof_frame')));
      items.push(findCatalogItem(bp().itemId(theme.key, 'proof_title')));
    }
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
        var priceLabel = price.coin ? 'コイン' + fmt(price.coin) : 'ジェム' + fmt(price.gem);
        return '<div class="bp-rerun-cell">' + itemTileHTML(it, 46) +
          '<div class="bp-cell-name">' + esc(it.name) + '</div>' + rarityChip(it.rarity) +
          '<button type="button" class="bp-btn small" data-bp-act="rerun-buy" data-bp-arg="' +
          esc(it.id) + '">' + priceLabel + 'で買う</button></div>';
      }).join('') + '</div>';
    } else {
      body = '<p class="bp-note">逃した品はシーズン終了から' + RERUN_AFTER_MONTHS +
        'ヶ月後にコイン/ジェムで買えるようになるよ（未所持' + unowned.length + '点）。</p>';
    }
    sections.push('<details class="bp-rerun"' + (status.state === 'available' ? ' open' : '') +
      '><summary>' + head + '</summary>' + body + '</details>');
  }
  if (!sections.length) {
    return '<section class="bp-card"><h2>' + ico('swap', 20) + '過去シーズンの復刻</h2>' +
      '<p class="bp-note">過去テーマの品は、シーズン終了から' + RERUN_AFTER_MONTHS +
      'ヶ月後にここでコイン/ジェムで買えるようになるよ。</p></section>';
  }
  return '<section class="bp-card"><h2>' + ico('swap', 20) + '過去シーズンの復刻</h2>' +
    sections.join('') + '</section>';
}
function renderScreen(opts) {
  opts = opts || {};
  var host = document.getElementById('bpScreen');
  if (!host) return;
  var scrollTop = host.scrollTop;
  var oldSc = host.querySelector('#bpTrackScroll');
  var oldLeft = oldSc ? oldSc.scrollLeft : null;
  var oldNext = host.querySelector('#bpNextRow');
  var oldNextLeft = oldNext ? oldNext.scrollLeft : null;
  host.innerHTML = screenHTML();
  host.scrollTop = scrollTop;
  var newSc = host.querySelector('#bpTrackScroll');
  if (newSc) newSc.scrollLeft = (oldLeft == null || opts.center) ? 0 : oldLeft;
  var newNext = host.querySelector('#bpNextRow');
  if (newNext) newNext.scrollLeft = (oldNextLeft == null || opts.center) ? 0 : oldNextLeft;
  if (opts.center) {
    setTimeout(function () { centerTrack(false); centerNextPreview(); ensureCurrentLevelVisible(); }, 50);
  }
}
function openScreen() {
  checkRollover();
  ensureSeasonBaselines();
  grantStamp();
  var host = document.getElementById('bpScreen');
  if (!host) {
    host = document.createElement('div');
    host.id = 'bpScreen';
    host.className = 'bp-screen';
    host.setAttribute('role', 'main');
    host.setAttribute('aria-label', 'ブロパス（ブラストパズル）');
    document.body.appendChild(host);
  }
  screenOpen = true;
  activeTab = 'track';
  var r = callHook(['getScreen']);
  screenAtOpen = r.ok ? String(r.value || '') : '';
  renderScreen();
  host.classList.add('open');
  document.body.classList.add('bp-open');
  updateBadges();
  try { host.scrollTop = 0; } catch (e) { /* noop */ }
  /* 開いた時点で現在のLvが画面内に見える位置へ自動で横スクロール */
  setTimeout(function () {
    if (!screenOpen || activeTab !== 'track') return;
    centerTrack(false);
    centerNextPreview();
    ensureCurrentLevelVisible();
  }, 70);
  setTimeout(function () {
    if (!screenOpen || activeTab !== 'track') return;
    centerTrack(false);
    centerNextPreview();
    ensureCurrentLevelVisible();
  }, 280);
}
function closeScreen() {
  screenOpen = false;
  var host = document.getElementById('bpScreen');
  if (host) host.classList.remove('open');
  document.body.classList.remove('bp-open');
  updateBadges();
}

/* ================= ナビ・ホーム注入 ================= */
function badgeHTML() {
  var n = claimableCount();
  return n ? '<span class="badge bp-nav-badge">' + n + '</span>' : '';
}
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
    btn.className = 'nav-item bp-nav-item' + (screenOpen ? ' active' : '');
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
    mbtn.className = 'mtab-item bp-mtab' + (screenOpen ? ' active' : '');
    mbtn.setAttribute('data-bp-nav', 'mobile');
    if (screenOpen) mbtn.setAttribute('aria-current', 'page');
    mbtn.innerHTML = '<span class="mtab-ico">' + ico('crown', 25) + '</span>' +
      '<span class="mtab-label">ブロパス</span>' +
      '<span class="mtab-badge" style="display:none"></span>';
    var statsTab = tabbar.querySelector('[data-arg="stats"]');
    if (statsTab) tabbar.insertBefore(mbtn, statsTab);
    else tabbar.appendChild(mbtn);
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
  var html = '<button type="button" class="bp-home-banner" data-bp-nav="home" ' +
    'style="background:linear-gradient(120deg,' + esc(theme.c2) + ',' + esc(theme.c1) + ')">' +
    '<span class="bp-banner-ico">' + ico(theme.icon, 30) + '</span>' +
    '<span class="bp-banner-main">' +
    '<span class="bp-banner-kicker">' + info.month + '月シーズン「' + esc(theme.name) + '」開催中</span>' +
    '<span class="bp-banner-title">ブロパス（ブラストパズル） Lv.' + lv + ' / ' + MAX_LEVEL + '</span>' +
    '<span class="bp-banner-sub">今月のルール変更：' + esc(twist.name) + '・' +
    (info.isFinalDay ? '今日が最終日！' : '終了まであと' + info.daysLeft + '日') +
    (info.isLast3Days ? '・経験値2倍中' : '') + '</span></span>' +
    '<span class="bp-banner-badge" style="display:none"></span>' +
    '<span class="bp-banner-chev">' + ico('chev', 20) + '</span></button>';
  var mhome = document.querySelector('.mhome');
  if (mhome && !mhome.querySelector('.bp-home-banner')) {
    var holder = document.createElement('div');
    holder.innerHTML = html;
    var chipsWrap = mhome.querySelector('.mchips-wrap');
    if (chipsWrap && chipsWrap.nextSibling) mhome.insertBefore(holder.firstChild, chipsWrap.nextSibling);
    else if (mhome.firstChild) mhome.insertBefore(holder.firstChild, mhome.firstChild);
    else mhome.appendChild(holder.firstChild);
  }
  var homeLeft = document.querySelector('.home-grid .home-left');
  if (homeLeft && !homeLeft.querySelector('.bp-home-banner')) {
    var holder2 = document.createElement('div');
    holder2.innerHTML = html;
    if (homeLeft.firstChild) homeLeft.insertBefore(holder2.firstChild, homeLeft.firstChild);
    else homeLeft.appendChild(holder2.firstChild);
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
  /* 所持数表示から未公開分を引く */
  var countEl = document.querySelector('.coll-owned-count');
  if (countEl && hiddenUnowned + hiddenOwned > 0) {
    var m = String(countEl.textContent || '').match(/所持\s*(\d+)\s*\/\s*(\d+)/);
    if (m && countEl.getAttribute('data-bp-total') !== m[2]) {
      countEl.setAttribute('data-bp-total', m[2]);
      countEl.textContent = '所持 ' + m[1] + '/ ' + (Number(m[2]) - hiddenUnowned - hiddenOwned);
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
      (bonus.gem ? 'ジェム' + bonus.gem : ''), 3600);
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
  if (screenOpen || modalEl) return;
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
  if (!el) {
    /* ブロパス画面を開いたまま本体タブへ移ったら閉じる */
    if (screenOpen) {
      var mtab = ev.target && ev.target.closest ? ev.target.closest('.mtab-item:not(.bp-mtab), .nav-item:not(.bp-nav-item)') : null;
      if (mtab) closeScreen();
    }
    return;
  }
  var act = el.getAttribute('data-bp-act');
  var arg2 = el.getAttribute('data-bp-arg') || '';
  safe(function () {
    switch (act) {
      case 'close': closeScreen(); break;
      case 'close-modal': closeBpModal(); break;
      case 'open-from-summary': closeBpModal(); openScreen(); break;
      case 'tab': {
        var nextTab = String(arg2 || 'track');
        if (nextTab !== 'track' && nextTab !== 'mission' && nextTab !== 'ranking' && nextTab !== 'rerun') nextTab = 'track';
        activeTab = nextTab;
        renderScreen({ center: activeTab === 'track' });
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
    else if (screenOpen) closeScreen();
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
  safe(checkRollover, 'rollover');
  safe(ensureSeasonBaselines, 'baselines');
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
    if (screenOpen && currentScreenName() !== screenAtOpen && screenAtOpen) {
      /* 本体画面が変わったらブロパス画面を閉じる（タブ切替に追随） */
      var now = currentScreenName();
      if (now && now !== screenAtOpen) { closeScreen(); screenAtOpen = ''; }
    }
  }, 700);
  setTimeout(function () { safe(maybeShowSummary, 'summary'); }, 2200);
  if (window.BB_APP && typeof window.BB_APP === 'object') {
    window.BB_APP.buropasu = PURE;
    window.BB_APP.openBuropasu = openScreen;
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
