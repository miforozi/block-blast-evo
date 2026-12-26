-- v44: 日替わりカップ（スコア・報酬受取）とゴースト対戦（非同期1対1用リプレイ）
-- Worker 側の ensureCupTables() でも同じ CREATE TABLE IF NOT EXISTS を実行するため、
-- このマイグレーションは手動適用用の控え（適用しなくても API が自動で作成する）。

CREATE TABLE IF NOT EXISTS daily_cup_scores (
  player_id TEXT NOT NULL,
  date TEXT NOT NULL,              -- JSTの日付 YYYY-MM-DD
  name TEXT NOT NULL DEFAULT 'プレイヤー',
  score INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'solo',
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, date)
);
CREATE INDEX IF NOT EXISTS idx_cup_scores_date_score ON daily_cup_scores(date, score DESC);

CREATE TABLE IF NOT EXISTS daily_cup_rewards (
  player_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,              -- 'entry'（参加ボーナス） | 'rank'（前日確定の上位報酬）
  rank INTEGER NOT NULL DEFAULT 0,
  reward TEXT NOT NULL DEFAULT '',
  claimed_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, date, kind)
);

CREATE TABLE IF NOT EXISTS ghost_replays (
  player_id TEXT PRIMARY KEY,
  gid TEXT NOT NULL DEFAULT '',    -- player_id の一方向ハッシュ（対戦相手の指定用）
  name TEXT NOT NULL DEFAULT 'プレイヤー',
  score INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT '',
  replay TEXT NOT NULL DEFAULT '', -- 軽量タイムライン JSON（16KB上限）
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ghost_replays_gid ON ghost_replays(gid);
