-- v21: 7日間ランキング（weekly_best）とレビュー回数（review_logs）
-- D1 では ensureSheetTables() が初回アクセス時に同じ変更を自動で当てるため、
-- このファイルは手動適用・記録用。

ALTER TABLE rankings ADD COLUMN weekly_best INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_rankings_weekly ON rankings(weekly_best DESC);

CREATE TABLE IF NOT EXISTS review_logs (
  player_id TEXT NOT NULL,
  date TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player_id, date)
);
