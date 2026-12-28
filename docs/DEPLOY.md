# 開発・公開ガイド（DEPLOY）

ブラストパズルを自分で動かす・公開する・改造するための手引きです。
ゲームの遊び方や対応端末はルートの [README.md](../README.md) を見てください。

## 構成の概要

- **フロントエンド**: `public/` の静的ファイル（素の HTML / CSS / JS。ビルド不要）
- **サーバー**: `src/index.js`（Cloudflare Workers。`/api/*` を担当し、それ以外は静的アセットを返す）
- **データベース**: Cloudflare D1（バインディング名 `DB`、無料枠で動作）
- **GAS ミラー**: Google Apps Script の単一 HTML 版（`public/gas-bundle.html`）を配信。
  Worker の `/gas-bundle.html` は `run_worker_first` で `200 text/html` を返し、
  GAS 側の `doGet()` がこの URL を取得して自動更新する（GAS 側のコードはこのリポジトリの外）。
- **PWA**: `public/manifest.webmanifest` と `public/sw.js`（オフラインキャッシュは一度開いた後のソロ系のみ）

```
block-blast-evo/
  wrangler.toml              Cloudflare Workers / D1 の設定
  package.json               npm scripts（dev / deploy / test / minify / db:*）
  migrations/                D1 スキーマ（0001〜0007 を番号順に適用）
  src/index.js               Worker: /api/* と /gas-bundle.html
  public/
    index.html               ゲームの入口
    style.css / features.css / buropasu.css / modes2.css / polish.css
    js/
      data.js                カタログ・定数データ（BB_DATA）
      audio.js               WebAudio 合成の効果音・BGM（BB_AUDIO）
      engine.js              盤面ロジック・盤面描画（BB_ENGINE）
      icons.js               アイコン SVG
      tickets.js             チケット
      app.js                 画面・状態管理・オンライン対戦
      features.js            デイリーボーナス等の機能
      buropasu.js            ブロパス
      modes2.js              追加モード（カップ・ゴースト・協力など）
      gacha-fx.js            ガチャ・クレーン演出
    gas-bundle.html          GAS 自動更新用の単一 HTML（2.4MB・削除しない）
    sw.js / manifest.webmanifest / icon-*
  scripts/minify.mjs         保守的 minify（全JS/CSS・--check付き）
  scripts/build-gas.mjs      GAS単一HTML生成（形式確認用）
  tests/                     node:test の自動テスト
  docs/DEPLOY.md             このファイル
```

## ローカルで試す・公開する

前提: [Node.js](https://nodejs.org)（18 以上）と Cloudflare アカウント（無料プラン）。

```sh
npm i
npx wrangler login
npx wrangler d1 create block-blast-evo-db   # 表示された database_id を wrangler.toml に書く
npx wrangler d1 execute block-blast-evo-db --remote --file=migrations/0001_init.sql
# 0002 以降も未適用のものを番号順に適用する
npm run dev      # ローカル開発サーバー
npm run deploy   # Cloudflare Workers へ公開
```

`wrangler.toml` の注意点:

- `[assets] directory = "./public"` … `public/` の中身がそのまま配信される
- `run_worker_first = ["/gas-bundle.html"]` … GAS 自動更新用の単一 HTML を Worker から直接返すため
- `database_id` … 自分の D1 の ID に書き換える
- `[triggers] crons = ["*/30 * * * *"]` … 期限切れルームの定期掃除

GitHub と Cloudflare を連携（Workers Builds）すると、`main` へ push するだけで自動デプロイされます。
ビルドコマンドは不要、デプロイコマンドは `npx wrangler deploy` です。

### マイグレーション

`migrations/` に SQL が増えたら、未適用のファイルを番号順に D1 へ適用します。

```sh
npx wrangler d1 execute block-blast-evo-db --remote --file=migrations/000N_xxxx.sql
```

### テスト・minify

```sh
npm test            # node --test tests/*.test.mjs（.min の鮮度チェック含む）
npm run minify      # public/js/*.min.js と public/*.min.css を生成（index.html / sw.js が参照）
npm run minify:check # .min がソースと一致するかだけ確認（ズレたら終了コード1）
node scripts/build-gas.mjs --out /tmp/gas-bundle.html  # GAS単一HTML生成の確認用
```

- フロントのソース（public/js/*.js・public/*.css）を直したら **必ず `npm run minify`** して
  `.min` も一緒にコミットすること。古い `.min` はテストと `--check` で検出される。
- 追加モジュール（features / buropasu / modes2 / gacha-fx とそのCSS）は
  ホーム初回描画後の idle で遅延読込される（index.html のローダー）。
- `public/gas-bundle.html` は削除しない（pushだけでGAS版が自動更新される要）。
  フロント変更後はピクル側 build_gas.py で再生成するか、
  `scripts/build-gas.mjs` の出力形式をピクルと確認してから置き換える。
- `migrations/0008_cleanup_unused.sql` は未使用テーブル削除＋索引追加。
  未適用でもゲームは動く（ensure DDL からは除去済み）が、適用推奨。

## 無料枠の目安

- Workers: 1 日 10 万リクエストまで（無料プラン、上限超過は翌日回復・課金なし）
- ソロや CPU 対戦はほぼブラウザ内で完結し、オンライン対戦の試合中だけサーバーと通信する
- D1: 無料枠内で `profiles` / `rooms` / ランキング等を保存

## 主な API

`src/index.js` が `/api/*` を処理し、データは D1 に保存します（詳細はコード冒頭のコメント参照）。

| パス | 内容 |
| --- | --- |
| `/api/profile` | プレイヤーのプロフィール（セーブ）取得・保存 |
| `/api/room/*` | オンライン対戦ルームの作成・参加・ポーリング・アクション・観戦 |
| `/api/rankings` | 今日／7 日間のランキング |
| `/api/cup/*` | 日替わりカップのスコア・状態・報酬 |
| `/api/ghost/*` | ゴースト対戦の一覧・相手・リプレイ保存 |
| `/api/redeem` | 引換コード（Google Apps Script 側のスプレッドシート判定へ中継） |
