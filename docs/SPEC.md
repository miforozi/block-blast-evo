# ブロックブラスト 超絶進化版 — Cloudflare版 仕様・契約書

Muse版（slug: burotukuburasuto-chao-jue-jin-hua-ban）と同内容を、Cloudflare Workers（無料枠）+ D1 + GitHub で公開できる形に作り直すプロジェクト。見た目・機能・数値はMuse版に合わせる。

## ファイル構成

```
block-blast-evo/
  wrangler.toml            # Worker設定（assets + D1バインディング DB）
  package.json             # wrangler devDependency、scripts: dev/deploy/db:init
  README.md                # 日本語デプロイ手順
  .gitignore
  migrations/0001_init.sql # D1スキーマ
  src/index.js             # Worker（API + 静的アセット配信フォールバック）
  public/
    index.html             # シェル（script読み込み順: data.js → audio.js → engine.js → app.js）
    style.css
    js/data.js             # 全カタログ・定数（window.BB_DATA）
    js/audio.js            # WebAudio合成SFX/BGM（window.BB_AUDIO）
    js/engine.js           # 盤面ロジック・計画配布・描画部品（window.BB_ENGINE）
    js/app.js              # 全画面UI・状態管理・オンラインクライアント
  docs/SPEC.md             # 本書
```

静的アセットは wrangler の `[assets] directory = "./public"` + `binding = "ASSETS"` で配信。Workerは `/api/*` のみ処理し、それ以外は `env.ASSETS.fetch(request)` に委譲。

## プレイヤー識別・セーブ

- 初回起動時にブラウザで `playerId`（UUID）を生成し localStorage `bbe_player_id` に保存。登録なし。
- プロフィール（所持品・通貨・記録・設定など全部）は1つのJSONオブジェクト。localStorage `bbe_profile` に即時保存し、サーバーへはデバウンス（2秒）で `POST /api/profile` 同期。起動時はサーバー版とローカル版の `updatedAt` が新しい方を採用。
- 引き継ぎコード: サーバーが初回保存時に発行（例 `BB-XXXX-XXXX`、紛らわしい文字除外）。別ブラウザでコード入力 → `POST /api/transfer` で playerId とプロフィールを取得し置き換える。設定画面に表示・入力欄。

## API契約（src/index.js が実装、app.js が利用）

全てJSON。エラーは `{ok:false, error:"..."}` + HTTPステータス。成功は `{ok:true, ...}`。

### プロフィール
- `GET /api/profile?id=<playerId>` → `{ok, profile: <object|null>, transferCode: <string|null>}`
- `POST /api/profile` body `{playerId, data}` → `{ok, transferCode}`。dataはJSONオブジェクト、シリアライズ後 200KB 上限。初回は transferCode を発行して返す（以後も同じものを返す）。
- `POST /api/transfer` body `{code}` → `{ok, playerId, profile}` / 見つからなければ404。

### 対戦ルーム
ルーム状態（サーバー保持、pollで丸ごと返す）:
```json
{
  "roomId": "uuid", "code": "ABC123" | null, "mode": "normal"|"gachi",
  "status": "waiting"|"playing"|"finished", "round": 1,
  "winner": null | "host" | "guest", "version": 12, "updatedAt": 1234567890,
  "players": {
    "host":  {"id":"...","name":"...","hp":100,"maxHp":100,"board":[64個の0/色index],"score":0,"combo":0,"pendingJunk":0,"guard":0,"ready":false,"lastSeq":0,"connectedAt":...},
    "guest": null | { ...同上 }
  }
}
```
- `POST /api/room/create` body `{playerId, name, mode, maxHp, guard, junkCut}` → コード対戦用ルーム作成。`{ok, roomId, code, role:"host", state}`。codeは6文字英数字（紛らわしい文字除外）。
- `POST /api/room/join` body `{playerId, name, code, maxHp, guard, junkCut}` → `{ok, roomId, role:"guest", state}`。満員/存在しない/終了済みはエラー。
- `POST /api/room/random` body `{playerId, name, mode, maxHp, guard, junkCut}` → 同modeの待機中ランダムルームがあれば参加（role:"guest"）、なければ待機ルーム作成（role:"host"）。**codeは返さない（null）**。gachiとnormalは絶対に混ざらない。
- `POST /api/room/poll` body `{playerId, roomId}` → `{ok, state}`。存在しなければ404。
- `POST /api/room/action` body `{playerId, roomId, seq, type, payload}` → `{ok, state, applied:boolean}`。
  - `seq` はプレイヤーごとの単調増加整数。サーバーは `lastSeq` 以下なら重複として適用せず `applied:false` で現在stateを返す（再送・同時攻撃の二重適用防止）。
  - type `"update"`: payload `{board, score, combo}` 自分の盤面スナップショット更新（hpは触らない）。
  - type `"attack"`: payload `{damage, junk, heal}` 相手hpから damage を引く（相手guardがあれば先にguardを削る）、相手pendingJunk += junk（相手junkCut分を差し引いて0未満にしない）、自分hp += heal（maxHp上限）。hp<=0 で status:"finished", winner=自分。
  - type `"consumeJunk"`: payload `{count}` 自分pendingJunkを count 減らす（おじゃま落下をクライアントが反映した時）。
  - type `"surrender"`: 自分の負けで finished。
  - type `"rematch"`: 自分ready=true。両者readyなら round+1、hp全回復、board初期化、pendingJunk=0、status:"playing"、winner=null、ready両方false。
  - type `"leave"`: waiting中ならルーム削除可。playing中は surrender 扱い。
- ガチマッチ（mode:"gachi"）はサーバー側で強制: maxHp=100、guard=0、junkCut=0（クライアント送信値を無視）。
- normalでも maxHp は 100〜160、guard 0〜50、junkCut 0〜5 にクランプ。
- ルームは updatedAt から30分で失効（poll/action時に掃除、またはランダムマッチ検索時に古い待機ルームを無視・削除）。
- 同時攻撃: 両者のattackが同時に来ても、D1の行更新を直列化して両方適用されること（read-modify-writeを1リクエスト内で完結させ、versionを進める）。攻撃が消えたり二重になったりしない。

### D1スキーマ（migrations/0001_init.sql）
```sql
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
```

## フロントエンド契約

### window.BB_DATA（public/js/data.js）
純データ＋生成関数。最低限以下を公開:
- `SHAPES`: 37形状。各 `{id, cells:[[x,y],...]}`（プラス/十字型は含めない）。1マス、2〜5マス直線(縦横)、2x2、3x2、2x3、3x3、小L(3マス)4方向、大L(5マス)4方向、中L/中J(4マス)各4方向=計8方向、T字(4マス)4方向、S/Z字4方向。本家Block Blast準拠（架空の5マス大T・5マス階段は廃止）。
- `COLORS`: 9色パレット（hex配列）。
- `SKINS`(25) `BACKGROUNDS`(19) `TITLES`(20) `FONTS`(15) `BGMS`(25) `SFXS`(25) `ICONS`(25: 立方体・クリスタル・ジェム・金塊・星屑・王冠・剣・盾・チップなどブロックパズル系。絵文字・スマイリー廃止) `FRAMES`(22) `NAMEPLATES`(22) `EFFECTS`(22) `BOARDFRAMES`(22) `ITEMS`(9種: ハンマー/ボム/シャッフル/回転/復活の羽 ほか)
  - 共通形式: `{id, name, rarity:"N"|"R"|"SR"|"SSR"|"UR", price:{coin:n}|{gem:n}|null, gachaOnly:boolean, desc, ...カテゴリ固有}`。price null = ガチャ限定等で購入不可。各カテゴリにガチャ限定品を最低1つ（称号は4種、例「神の手UR」）。
  - ガチャ限定品は `gachaSources:[bannerId...]`（そのアイテムを排出するガチャ）を持つ。ショップでタップすると、開催中のバナーの中から1回あたりの排出率が最も高いものへ直接ジャンプし、開催外なら「〇〇ガチャ限定（現在は開催外）」と案内する（確率は `rates`・確定枠・ピックアップ枠から計算）。
  - SKINSは `effect` フィールド（装備中のみ有効な特殊効果の説明と効果キー）。15種はMuse版由来＋10種追加、全てに効果。各スキンは `fx`（`SKIN_FX`: fam/a/b/glow）を持ち、`BB_ENGINE.blockHTML` が fam 別の質感（クリスタルファセット／ネオン回路／金粉／ゼリー光沢／星屑／和紙／黒曜エッジ／ホログラム等）をSVGで描く。
  - FONTSは `{family, google:"Rampart+One" 等, category:"かわいい"|"かっこいい"|...}`。Rampart One / Dela Gothic One / Reggae One を含む。
- `SETS`(50種): 日替わりセット定義 `{id, name, rarity, price, contents:[{kind,id|amount}...]}`。「ドパガキセット！」「かわいいセット！」「初心者セット！」を含む。
- `CPU_CHARS`(100): `{id, name, icon, level(強さ数値), tier:"やさしい"|"ふつう"|"つよい"|"鬼"|"不可能" 等, speed, skill}`。全員強さが少しずつ違い、ふつう〜不可能が90人。
- `STAGES`: 300ステージ生成関数 or 配列（10ワールド×30）。各 `{id, world, goal:{type:"score"|"lines"|"combo", value}, reward}`。
- `MISSIONS`: デイリー候補プール（毎日5個抽選）、ウィークリー候補（毎週15個、月曜リセット）、`ACHIEVEMENTS`(230個以上)。各 `{id, name, desc, target, metric, reward:{coin,gem}}`。
- `GACHA_BANNERS`(11種): デイリー/ウィークリー/土日限定/祝日限定/季節/通常/高レア/UR3つ確定(コイン+ジェム)/デイリーミッション全クリア無料/ウィークリーミッション全クリア無料/レベルガチャ。各 `{id, name, group:"anytime"|"limited"|"waiting"|"finished" 判定用情報, cost, rates:{N,R,SR,SSR,UR}, pickup:[ids]}`。
  - デイリー排出率: N45/R38/SR14/SSR3/UR0。季節: UR1.5/SSR6.5（残りは抑えめ配分）。全体にUR/SR抑えめ。10連のSR以上確定枠: SR90/SSR9/UR1。天井50連。
- `EVENTS`: 祝日（日本の祝日・クリスマス等）/季節/曜日イベント定義と判定関数（スコア倍率・ガチャ割引・無料スキン等）。
- `HOLIDAYS_JP`: 主要祝日の月日リスト。

### window.BB_AUDIO（public/js/audio.js）
WebAudio合成のみ（外部ファイルなし）。
- `init()` 初回タップでAudioContext生成。`setVolume(v)`, `setBgmEnabled(bool)`, `setSfxPack(id)`, `setBgmPack(id)`。
- SFX: `grab()` スライドラック、`place(size)` 単発の重い銃声（小=ピストル、大=ショットガン）、`clear(lines, combo)` 単発の重い一発（連射音なし）、`allClear()`、`newTray()` リロード、`dryFire()` 空撃ち、`gachaStar(rarity)`、`buy()`、`error()`、`previewSfx(id)`。
- BGM: `playBgm(scene)` scene = lobby/game/versus/strongCpu/boss/pinch/gacha。場面で曲（テンポ・音色・旋律）が変わる簡易シーケンサ。`stopBgm()`。デフォルトON（初回タップ後に開始）。

### window.BB_ENGINE（public/js/engine.js）
- 盤面: 8x8、セルは0=空、1..9=色index+1。
- `createBoard()`, `canPlace(board, shape, x, y)`, `place(board, shape, x, y, color)` → `{board, clearedLines, clearedCells, allClear}`, `anyPlaceable(board, pieces)`, `findPlacements(...)`。
- `dealTray(board, rng)`: 超簡単な計画配布。全消し可能な組み合わせがあればそれを配る。なければ最もラインが消えて盤面が綺麗になる組み合わせをシミュレーションで選ぶ。37形状全部が候補。約5トレイに1回、2個を計画外ピースにする（盤面がきつくても）。救済交換なし。
- スコア計算: 配置マス数 + ライン消去ボーナス × コンボ倍率（詳細はapp側と整合）。
- 描画部品: `renderBoard(el, board, opts)`, ブロック描画は「平らな面＋4辺の台形ベベル（上最明・下最暗）・小さい角丸」をCSS/SVGで再現。`pieceElement(shape, color, cellSize)`。

### app.js（画面・状態）
- 画面: ホーム（横画面で左=情報/右=プレイボタン、全部1画面）/ソロ/タイムアタック/ステージ選択・プレイ/CPU対戦（キャラ選択100人・難易度フィルタ）/ローカル2P/オンライン（ランダム・コード・ガチ）/ガチャ（右側一覧）/ショップ＆コレクション（タブ統合）/ミッション/統計・記録（豪華版）/設定/遊び方（コイン・ジェム集め方ガイド含む）。
- 左上ハンバーガーボタン＋左ドロワー（ホーム・対戦・ガチャ・ショップ＆コレクション・ミッション・ステージ・統計・設定・遊び方、受け取り可能バッジ付き）。
- 初回起動ツアー: 画面をタップしながら進む短い説明（全7ステップ、スキップ可、遊び方・設定から再生可）。ゲームはさせない。
- コンボ: 消去なし配置3回までセーフ（4回目で途切れる、消去で回復）。コンボ増加 = 消したライン数。メーター表示。
- ゲームオーバー: 3秒カウントダウンで自動リスタート、開始0.5秒以内のタップでは止まらない、それ以降のタップで停止、「もう一度あそぶ」は即リスタート。
- ソロは自動保存・中断・再開（ホームに再開バナー）。
- ローカル2P: ターン制、1ターン3個配置、コンボで1ターン追加、アイテム・スキン効果・イベントなし（公平ルール）。
- CPU/オンライン対戦: 同時進行。ライン消去で相手にダメージ＋おじゃまブロック。HPバトル。
- ガチャ演出: 流れ星7本＋速度線＋爆発リング＋レア度色、「金色の流れ星…！！！」カットイン、SSR/URで紙吹雪。表記は「ガチャする」（「祈願」禁止）。
- 購入/ガチャで新規入手した装備品は、プレビュー付きで1個ずつ「今すぐ使う？／あとで」と聞く（「残りは全部あとで」あり）。
- 未所持品: 色付き表示＋全体グレーベール＋未所持バッジ。タップで「ガチャでのみ入手可能です」「購入できません：コインが足りないよ」等。
- 今日のセット: 1日1個、購入1日1回まで、購入前ならジェム5個で何回でも入れ替え、明日予告表示。所持済み中身はコイン変換。
- ミッション: デイリー5・ウィークリー15（月曜リセット）、一括受け取り、ホームに達成できそうな3個表示。実績230+。
- イベント: 祝日/季節/曜日でスコア倍率・ガチャ割引・無料スキン等。ホームに表示。
- 統計・記録: プレイヤーカード・記録タイル・勝率リング・次の目標・CPUリーグ順位。
- 設定: 音量・ドラッグ浮き・BGM（デフォルトON）・振動・エフェクト量・名前変更・引き継ぎコード表示/入力・ツアー再生。
- フォント装備は見出しだけでなく本文含め全画面に適用（Rampart One含む）。
- 価格は値上げ済み水準（コイン価格約1.5倍・ジェム約1.4倍の感覚。すぐ全部買えない）。
- ドラッグ: 浮き上がり、ゴースト＋ライン強調プレビュー、置けないピースはグレーアウト、盤面位置は実測（getBoundingClientRect）で計算、2本目の指で跳ねない。

## 検証
- WorkerはNodeハーネス＋モックD1（node:sqlite裏付け）でAPIを実地検証する。
- フロントはJS構文チェック＋静的配信確認＋可能ならjsdomで起動エラー確認。
