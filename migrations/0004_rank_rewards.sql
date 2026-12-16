-- 2026-12-17: ランキング順位報酬の受取履歴テーブル
-- （Cloudflare D1 のコンソールでこのファイルの中身を全部実行してください。
--   初回アクセス時にも ensureSheetTables が自動作成します。）

CREATE TABLE IF NOT EXISTS rank_rewards (
  player_id TEXT NOT NULL,
  date TEXT NOT NULL,          -- JST の日付 (YYYY-MM-DD)
  category TEXT NOT NULL,      -- 'total' | 'daily'
  rank INTEGER NOT NULL DEFAULT 0,
  reward TEXT NOT NULL DEFAULT '',  -- JSON: {"gem":10} など
  claimed_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, date, category)
);
