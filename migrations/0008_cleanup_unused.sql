-- v55: 未使用テーブルの掃除とゴースト一覧用索引
-- transfer_tickets / reviews / rank_rewards / review_logs は読み書きするコードが
-- 無いため削除する（ensure DDL からも除去済み。既存データがあっても未使用）。
DROP TABLE IF EXISTS transfer_tickets;
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS rank_rewards;
DROP TABLE IF EXISTS review_logs;
CREATE INDEX IF NOT EXISTS idx_ghost_replays_updated ON ghost_replays(updated_at DESC);
