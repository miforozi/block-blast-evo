# GAS / Cloudflare 共通コア設計

## 現状と問題

サーバー実装が2つある。

- Cloudflare版: `src/index.js`（Workers + D1）
- GAS版: `Code.gs`（Google Apps Script + スプレッドシート、リポジトリ外）

検証・ルーム遷移・ランキング・報酬などのロジックがほぼ同文で重複しており
（推定900〜1,200行）、修正が常に2回必要になっている。一方で GAS版は
リポジトリ外で運用され、貼り付け生成の手順も別にあるため、いきなり全面統一すると
GAS版を壊すリスクが高い。

## 方針: 純粋部分だけを共通コアとして生成する

ストレージやレスポンス形式に触らない「定数と純粋関数」だけを共通コアとし、
両実装はそれを取り込む。プラットフォーム依存部分は各実装に残す。

| 区分 | 例 | 置き場所 |
| --- | --- | --- |
| 共通コア | `APP_VERSION`、TTL・上限の定数、`CODE_CHARS`、`ACTION_TYPES`、`clampInt`、`normalizeName`、`dailyBoardSeed`、`makePlayer`、`makeRoomState`、`parseRewards`、`rankRewardForRank` など | 生成物 |
| Cloudflare専用 | D1クエリ、楽観ロック、`Response` 生成、`HttpError` | `src/index.js` |
| GAS専用 | Sheets読み書き、`CacheService`、`LockService`、`ContentService` | `Code.gs` |

## 生成スクリプト（実装済み・足場）

`scripts/gen-common-core.mjs` が `src/index.js` から共通コア対象を名前で抽出する。

```sh
node scripts/gen-common-core.mjs --check   # 抽出と構文の検証だけ
node scripts/gen-common-core.mjs           # ESM形式を標準出力へ（Cloudflare用）
node scripts/gen-common-core.mjs --gas     # exportなし（Code.gs貼り付け用）
```

安全装置として、抽出結果に `env.` / `HttpError` / `jsonResponse` /
`SpreadsheetApp` / `CacheService` などが混入したら生成を失敗させる。
対象が改名・削除された場合も、黙って欠落させずエラーにする。

現時点で生成物はまだどちらの実装にも組み込んでいない。組み込むまでは
挙動に一切影響しない。

## 移行手順（段階的・各段階で単独デプロイ可能）

1. **第1段階（足場）**: 生成スクリプトと本ドキュメントを追加する。← 今ここ
2. **第2段階（Cloudflare側の取り込み）**: 生成物を `src/common-core.js` として
   コミットし、`src/index.js` の該当定数・関数を import に置き換える。
   置き換え前後で `node --test` と対戦・保存の手動確認を行う。
   この段階で GAS版は無変更なので、問題があれば Cloudflare側だけ戻せる。
3. **第3段階（エラー抽象の共通化）**: `validateActionPayload` のような
   `HttpError` 依存の検証関数を、エラーコードを返す純粋関数に寄せてから
   共通コアへ移す。Cloudflare側はコードを `HttpError` に、GAS側は
   既存のエラー形式に変換する薄い層を置く。
4. **第4段階（GAS側の取り込み）**: `--gas` 出力を `Code.gs` の該当部分と
   置き換える。GASはデプロイ後に実機で対戦・保存・ランキングを確認するまで
   旧版を残し、問題があれば貼り戻せるようにする。
5. **第5段階（生成の自動化）**: 共通コアを正とし、両実装の生成物を
   ビルド時に作る形へ寄せる。手編集した生成物が混入しないよう、
   生成物には「自動生成」ヘッダーを付け、差分チェックをテストに入れる。

## 注意

- `ACTION_TYPES` には現在 `jam` が含まれる。クライアントから送信されて
  いない旧アクションかどうかはサーバー側の判断で、共通化のついでに
  勝手に消さない（消す場合は両実装とクライアントを同時に確認する）。
- 定数の値を変えるときは、共通コア化前でも両実装を必ずそろえる。
  特に `APP_VERSION` はクライアントと一致しないと強制更新がかかる。
- GAS版の全件スキャン最適化（プロフィール保存など）は共通コアとは別件で、
  GAS専用部分の修正として扱う。
