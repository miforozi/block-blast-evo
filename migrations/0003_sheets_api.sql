-- 2026-12-16: スプレッドシート連携相当（Rankings / 引換コード / レビュー）テーブル
-- Cloudflare D1 のコンソールでこのファイルの中身を全部実行してください。
-- （初回アクセス時にも自動作成しますが、先に作っておくと安心です）

CREATE TABLE IF NOT EXISTS rankings (
  player_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  best_score INTEGER NOT NULL DEFAULT 0,
  rating INTEGER NOT NULL DEFAULT 1000,
  level INTEGER NOT NULL DEFAULT 1,
  daily_date TEXT NOT NULL DEFAULT '',
  daily_best INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rankings_best ON rankings(best_score DESC);
CREATE INDEX IF NOT EXISTS idx_rankings_daily ON rankings(daily_date, daily_best DESC);

CREATE TABLE IF NOT EXISTS redeem_codes (
  code TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  rewards TEXT NOT NULL DEFAULT '',
  start_at INTEGER NOT NULL DEFAULT 0,
  end_at INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER NOT NULL DEFAULT 0,
  per_player_limit INTEGER NOT NULL DEFAULT 1,
  allowed_ids TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS redeem_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,
  player_id TEXT NOT NULL,
  used_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_redeem_logs_code ON redeem_logs(code, player_id);

CREATE TABLE IF NOT EXISTS reviews (
  player_id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  stars INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  coin_awarded INTEGER NOT NULL DEFAULT 0,
  gem_awarded INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- サンプルの引換コード（スプレッドシートの「RedeemCodes」タブと同じ初期値）
INSERT OR IGNORE INTO redeem_codes (code, enabled, rewards, start_at, end_at, max_uses, per_player_limit, allowed_ids, note)
VALUES ('GOBLOCK', 1, 'coin:2000;gem:20;item:item_revive_feather:1', 0, 0, 0, 1, '', 'はじめての引換コード（サンプル）');
