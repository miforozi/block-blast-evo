-- 引き継ぎコード（5分だけ有効なワンタイムチケット）
-- 適用: npx wrangler d1 execute block-blast-evo-db --remote --file=migrations/0002_transfer_tickets.sql
--   ※ Worker 側でも初回アクセス時に CREATE TABLE IF NOT EXISTS を実行するため、
--      ダッシュボードからの適用がなくても動きます。

CREATE TABLE IF NOT EXISTS transfer_tickets (
  code TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  token TEXT NOT NULL,            -- 発行した元端末の識別トークン
  data TEXT NOT NULL,             -- 発行時のプロフィールのスナップショット
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,    -- 発行から5分
  consumed INTEGER NOT NULL DEFAULT 0,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_transfer_tickets_player ON transfer_tickets(player_id, created_at);
