-- 0006: name_lower 索引 / 名前クレーム / レートシーズン / TTL掃除索引 / プロフィールトークン
-- 適用: npx wrangler d1 execute block-blast-evo-db --remote --file=migrations/0006_name_lower_season_ttl.sql
--   (または Cloudflare ダッシュボードの D1 コンソールでこのファイルの中身を全部実行)
--
-- 注意:
-- * Worker 側 (src/index.js の ensure 系) も初回アクセス時に同じ変更を自動で当てるため、
--   このファイルを適用しなくても新コードは動きます。このファイルは先行適用・記録用です。
-- * ALTER TABLE ... ADD COLUMN は SQLite では再実行できません (列が既にあるとエラー)。
--   0005 と同じく「1回だけ実行する」前提です。途中で止まった場合は、済んだ行を除いて
--   残りだけ実行してください。CREATE ... IF NOT EXISTS と UPDATE / INSERT OR IGNORE は
--   何度実行しても安全です。
-- * name_lower に UNIQUE 索引は付けていません。既存データに大文字小文字違いの重複名や
--   既定名「プレイヤー」が複数あると索引作成自体が失敗するためです。重複禁止の強制は
--   主キーを持つ name_claims テーブルへの原子的 INSERT で行います。

-- ランキング: 小文字化した名前 (索引検索用) とレートシーズン
ALTER TABLE rankings ADD COLUMN name_lower TEXT NOT NULL DEFAULT '';
ALTER TABLE rankings ADD COLUMN season_id TEXT NOT NULL DEFAULT '';
ALTER TABLE rankings ADD COLUMN season_rating INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE rankings ADD COLUMN season_base_rating INTEGER NOT NULL DEFAULT 1000;

-- プロフィール: 小文字化した名前 (索引検索用) と所有者トークン
ALTER TABLE profiles ADD COLUMN name_lower TEXT NOT NULL DEFAULT '';
ALTER TABLE profiles ADD COLUMN profile_token TEXT;

-- 引き継ぎチケット: 受け取り先へプロフィールトークンを渡すための列
ALTER TABLE transfer_tickets ADD COLUMN profile_token TEXT;

-- 名前の所有権 (name_lower が主キー = 同時リクエストでも1人だけが取れる)
CREATE TABLE IF NOT EXISTS name_claims (
  name_lower TEXT PRIMARY KEY,
  player_id TEXT NOT NULL,
  claimed_at INTEGER NOT NULL DEFAULT 0
);

-- 既存行の name_lower を埋める (lower() は ASCII のみ小文字化する点に注意。
-- 全角英字などは Worker 側の保存時に JS の toLowerCase() で正規化し直されます)
UPDATE rankings SET name_lower = lower(trim(name)) WHERE name_lower = '';
UPDATE profiles
   SET name_lower = lower(trim(COALESCE(json_extract(data, '$.name'), '')))
 WHERE name_lower = '';

-- 既存の名前をクレームへ移す。重複している名前は更新が古いほう (先に使っていたほう) が勝ち、
-- 後発の重複はクレームを持たないまま表示名だけ残ります (次回保存時に警告が返ります)。
INSERT OR IGNORE INTO name_claims (name_lower, player_id, claimed_at)
SELECT name_lower, player_id, updated_at FROM rankings
 WHERE name_lower <> '' AND name_lower <> 'プレイヤー'
 ORDER BY updated_at ASC;
INSERT OR IGNORE INTO name_claims (name_lower, player_id, claimed_at)
SELECT name_lower, player_id, updated_at FROM profiles
 WHERE name_lower <> '' AND name_lower <> 'プレイヤー'
 ORDER BY updated_at ASC;

-- 索引 (名前チェックの全件スキャン解消 / シーズンランキング / TTL掃除 / 引換コード検索)
CREATE INDEX IF NOT EXISTS idx_rankings_name_lower ON rankings(name_lower);
CREATE INDEX IF NOT EXISTS idx_rankings_season ON rankings(season_id, season_rating DESC);
CREATE INDEX IF NOT EXISTS idx_profiles_name_lower ON profiles(name_lower);
CREATE INDEX IF NOT EXISTS idx_rooms_updated ON rooms(updated_at);
CREATE INDEX IF NOT EXISTS idx_transfer_tickets_expires ON transfer_tickets(expires_at);
CREATE INDEX IF NOT EXISTS idx_review_logs_date ON review_logs(date);
CREATE INDEX IF NOT EXISTS idx_redeem_codes_upper ON redeem_codes(upper(code));
