-- ブロックブラスト 超絶進化版 初期スキーマ
-- 適用: npm run db:init
--   （= wrangler d1 execute block-blast-evo-db --remote --file=migrations/0001_init.sql）

CREATE TABLE IF NOT EXISTS profiles (
  player_id TEXT PRIMARY KEY,
  transfer_code TEXT UNIQUE,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  room_id TEXT PRIMARY KEY,
  code TEXT UNIQUE,
  mode TEXT NOT NULL,
  kind TEXT NOT NULL,          -- 'code' | 'random'
  status TEXT NOT NULL,
  state TEXT NOT NULL,         -- ルーム状態JSON
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rooms_match ON rooms(mode, kind, status, updated_at);
