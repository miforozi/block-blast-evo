// ブロックブラスト 超絶進化版 — Cloudflare Worker
// /api/* はここで処理し、それ以外は静的アセット（public/）に委譲する。
// D1 には env.DB の prepared statement 経由でのみアクセスする。
// ルーム状態は rooms.state の JSON に丸ごと保持し、更新は
// 「読み直し → 変更 → 条件付きUPDATE（state/updated_at 一致）」の
// 楽観ロック＋リトライで行うため、両者の同時攻撃も両方適用される。

const APP_VERSION = "v45"; // クライアントの APP_VERSION と一致させる（不一致なら強制更新）
// v34: 引換コードはスプレッドシート管理が主。Cloudflare直アクセス時も下の GAS へ
//      シート判定を問い合わせ、シートに無いコードだけ D1 の予備コードへフォールバックする。
const GAS_EXEC_URL = "https://script.google.com/macros/s/AKfycbxe-qs10M8v4QyAFG5BQDx0fs8ZB5WDwYW1BHyJ186H9OV520bGHOvsEAzKtnGWY76E/exec";
const GAS_REDEEM_TIMEOUT_MS = 8000;
const ROOM_TTL_MS = 30 * 60 * 1000; // ルーム失効: 最終更新から30分
const TRANSFER_TTL_MS = 5 * 60 * 1000; // 引き継ぎコード有効期限: 5分
const PROFILE_MAX_BYTES = 200 * 1024; // プロフィールJSON上限 200KB
const BODY_MAX_BYTES = 512 * 1024;
const SMALL_BODY_MAX_BYTES = 64 * 1024;
const MAX_MUTATION_ATTEMPTS = 8;
// オンライン対戦: 相手のポーリングが途切れたら切断降参
const DISCONNECT_MS = 9000; // 8〜10秒の途絶で切断扱い
// オンライン対戦: 無操作・切断では降参にしない（v21）。
// 相手が残っている限り待ち続け、両者が10分以上いなくなったときだけ部屋を畳む。
const IDLE_MS = 30 * 60 * 1000;
const BOTH_GONE_MS = 10 * 60 * 1000;
// 同時スタート（参加側先行の修正）:
// 旧方式は join 確定時刻 + 固定遅延を startAt にしていたため、join 応答で即座に
// 開始時刻を知る参加側に対し、ホストは待機ポーリング（間隔+RTT、GAS経由では
// 数秒）で知るぶん遅れ、参加側が先に始まってしまった。再戦でも「受けた側は即時、
// 招待した側はポーリング待ち」で同じ非対称があった。
// 新方式: マッチ成立時は仮の startAt だけ置き、両クライアントが
// 対戦画面に入って startAck を送ったら、その時点で startAt = now + LEAD に確定
// する（startConfirmed=true）。どちらが先に知っても、両者とも確定時刻までは
// 盤面を動かせない（クライアントの凍結＋下のサーバー側ゲート）。
// 仮時刻は「相手が旧クライアント／無応答で ack が来ない」場合の保険で、その
// 場合は仮時刻に両者そろって開始する（旧クライアントも仮時刻で数えるため）。
const MATCH_START_DELAY_MS = 10000; // ack がそろわない場合の仮スタート時刻（旧名を維持: GAS共通コア抽出対象）
const MATCH_START_LEAD_MS = 3600; // 両者 ack 確定から実際に動き出すまでの猶予
// アクション seq の順序逆転を許容する窓。この範囲内の未適用 seq は遅れて届いても適用し、
// 適用済み seq の再送だけを重複として捨てる（攻撃が恒久的に消える問題の対策）。
const SEQ_WINDOW = 128;
// poll の lastSeen 書き込み間引き。これより新しい lastSeen が保存済みなら書き込まない。
const POLL_TOUCH_MS = 3000;
// 観戦者の上限と、観戦者として残す無通信時間
const SPECTATOR_MAX = 30;
const SPECTATOR_STALE_MS = 90 * 1000;
const REMATCH_INVITE_TTL_MS = 120 * 1000; // v37: 再戦招待の有効期間（2分）
// 期限切れ掃除の間引き（cron が無くても API アクセスついでに定期実行する）
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const DEFAULT_NAME = "プレイヤー";

// 紛らわしい文字（0/O/1/I/L）を除いた英数字
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const ACTION_TYPES = new Set([
  "update",
  "attack",
  "consumeJunk",
  "jam",
  "ko",
  "surrender",
  "rematch",
  "leave",
  "startAck",
  "win",
]);

// ---------------------------------------------------------------- utilities

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function errorResponse(status, error) {
  return jsonResponse({ ok: false, error }, status);
}

// ルーム系の応答にはサーバー時刻を添える（オンライン対戦の時計合わせ用）。
function roomResponse(body, status = 200) {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    if (body.serverNow === undefined) body.serverNow = Date.now();
    if (body.state) body.state = publicState(body.state);
  }
  return jsonResponse(body, status);
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function randomString(length) {
  const chars = CODE_CHARS;
  let out = "";
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const buf = new Uint32Array(length);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < length; i++) out += chars[buf[i] % chars.length];
  } else {
    for (let i = 0; i < length; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return out;
}

function newRoomId() {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  return (
    Date.now().toString(36) +
    "-" +
    randomString(8).toLowerCase() +
    "-" +
    randomString(8).toLowerCase()
  );
}

function byteLength(str) {
  return new TextEncoder().encode(str).length;
}

function clampInt(value, min, max, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// 名前の正規化（重複判定のキー）。保存時もチェック時も必ずこれを通す。
function normalizeName(v) {
  return String(v == null ? "" : v).trim().toLowerCase();
}

// ------------------------------------------------------- schema bookkeeping
// ensure 系の実行済みフラグは DB オブジェクトごとに持つ（isolate 内で1回だけ、
// かつテストで別 DB を渡しても正しく初期化される）。
const schemaStates = new WeakMap();
function schemaState(env) {
  const db = env && env.DB;
  if (!db || (typeof db !== "object" && typeof db !== "function")) {
    return {};
  }
  let st = schemaStates.get(db);
  if (!st) {
    st = {};
    schemaStates.set(db, st);
  }
  return st;
}

async function tryExec(env, sql) {
  try {
    await env.DB.prepare(sql).run();
    return true;
  } catch {
    return false;
  }
}

// 列が存在するか（migration 未適用でも ensure が足すので通常は true。
// 足せなかった場合だけ旧来のフォールバック経路に落とすための判定）
async function hasColumn(env, table, column) {
  try {
    await env.DB.prepare("SELECT " + column + " FROM " + table + " LIMIT 1").first();
    return true;
  } catch {
    return false;
  }
}

// D1 の batch() があれば使い、無ければ順に実行する（SELECT 専用に使う）
async function dbBatchAll(env, statements) {
  if (env.DB && typeof env.DB.batch === "function") {
    const results = await env.DB.batch(statements);
    return results.map((r) => (r && r.results) || []);
  }
  const out = [];
  for (const stmt of statements) {
    const r = await stmt.all();
    out.push((r && r.results) || []);
  }
  return out;
}

// ------------------------------------------------------------- validation

function validPlayerId(v) {
  return typeof v === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(v);
}

function requirePlayerId(body) {
  if (!validPlayerId(body.playerId)) {
    throw new HttpError(400, "playerIdが不正です");
  }
  return body.playerId;
}

function validName(v) {
  if (v === undefined || v === null || v === "") return "プレイヤー";
  if (typeof v !== "string") throw new HttpError(400, "nameが不正です");
  const name = v.trim();
  if (name.length === 0) return "プレイヤー";
  if (name.length > 32) throw new HttpError(400, "nameが長すぎます");
  return name;
}

function validMode(v) {
  if (v === undefined || v === null) return "normal";
  if (v !== "normal" && v !== "gachi") {
    throw new HttpError(400, "modeが不正です");
  }
  return v;
}

// v43: オンライン対戦のゲームモード（7種）。未指定は後方互換で solo、timeattack は time に正規化。
const GAME_MODES = ["solo", "chaos", "oneblock", "time", "giant", "reversal", "daily"];
function validGameMode(v) {
  if (v === undefined || v === null || v === "") return "solo";
  if (typeof v !== "string") throw new HttpError(400, "gameModeが不正です");
  let g = v.trim().toLowerCase();
  if (g === "timeattack") g = "time";
  if (!GAME_MODES.includes(g)) throw new HttpError(400, "gameModeが不正です");
  return g;
}
function gameModeOfState(state) {
  const g = state && typeof state.gameMode === "string" ? state.gameMode : "solo";
  return GAME_MODES.includes(g) ? g : "solo";
}

// ガチマッチはサーバー側で強制、normal はクランプする（HP制は廃止・junkCutのみ）
function playerStats(mode, body) {
  if (mode === "gachi") return { junkCut: 0 };
  return { junkCut: clampInt(body.junkCut, 0, 5, 0) };
}

// 対戦相手カード（アイコン・フレーム・ネームプレート・称号・エフェクト等）を安全に切り出す
function sanitizeCard(card) {
  if (!isPlainObject(card)) return null;
  const out = {};
  const keys = ["icon", "iconId", "frame", "frameId", "nameplate", "nameplateId", "title", "titleId", "effect", "effectId", "skinId"];
  for (const k of keys) {
    if (typeof card[k] === "string" && card[k].length > 0 && card[k].length <= 80) out[k] = card[k];
  }
  if (card.level !== undefined) out.level = clampInt(card.level, 1, 9999, 1);
  if (card.rating !== undefined) out.rating = clampInt(card.rating, 0, 99999, 1000);
  return Object.keys(out).length ? out : null;
}

async function readJsonBody(request, maxBytes = SMALL_BODY_MAX_BYTES) {
  const text = await request.text();
  if (byteLength(text) > maxBytes) {
    throw new HttpError(413, "リクエストが大きすぎます");
  }
  if (!text) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, "JSONが不正です");
  }
  if (!isPlainObject(parsed)) throw new HttpError(400, "JSONが不正です");
  return parsed;
}

// --------------------------------------------------------------- profiles

async function ensureProfileSchema(env) {
  const st = schemaState(env);
  if (st.profile) return;
  await tryExec(
    env,
    "CREATE TABLE IF NOT EXISTS profiles (player_id TEXT PRIMARY KEY, transfer_code TEXT UNIQUE, " +
      "data TEXT NOT NULL, updated_at INTEGER NOT NULL)"
  );
  await tryExec(env, "ALTER TABLE profiles ADD COLUMN chromebook INTEGER NOT NULL DEFAULT 0");
  // 0006: 名前チェック用 name_lower と所有者トークン（migration 未適用でもここで足す）
  await tryExec(env, "ALTER TABLE profiles ADD COLUMN name_lower TEXT NOT NULL DEFAULT ''");
  await tryExec(env, "ALTER TABLE profiles ADD COLUMN profile_token TEXT");
  st.profileNameLower = await hasColumn(env, "profiles", "name_lower");
  st.profileToken = await hasColumn(env, "profiles", "profile_token");
  if (st.profileNameLower) {
    await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_profiles_name_lower ON profiles(name_lower)");
    // 旧コードで保存され name_lower が空のままの行を埋め直す（索引で空行だけ拾う）
    await tryExec(
      env,
      "UPDATE profiles SET name_lower = lower(trim(COALESCE(json_extract(data, '$.name'), ''))) WHERE name_lower = ''"
    );
  }
  st.profile = true;
}

async function getProfileRow(env, playerId) {
  const st = schemaState(env);
  const cols = st.profileToken
    ? "player_id, transfer_code, data, updated_at, profile_token"
    : "player_id, transfer_code, data, updated_at";
  return env.DB.prepare("SELECT " + cols + " FROM profiles WHERE player_id = ?")
    .bind(playerId)
    .first();
}

// プロフィールトークン: トークンが設定済みのプロフィールは、一致するトークンが
// 無ければ取得も上書きもできない。トークンは「profileToken フィールドを送る
// クライアント」が初めて保存したときに発行される（送らない旧クライアントの
// プロフィールには設定されず、従来どおり動く）。playerId を知っているだけでは
// 他人のデータを上書きできなくするための仕組み。
function newProfileToken() {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID() + "-" + randomString(16).toLowerCase();
  }
  return randomString(32).toLowerCase() + "-" + randomString(16).toLowerCase();
}

function profileTokenError() {
  return jsonResponse(
    { ok: false, error: "このプロフィールは別の端末で保護されています", code: "profile_token_mismatch" },
    403
  );
}

async function handleGetProfile(env, request, url) {
  await ensureProfileSchema(env);
  const id = url.searchParams.get("id");
  if (!validPlayerId(id)) return errorResponse(400, "idが不正です");
  const row = await getProfileRow(env, id);
  if (!row) {
    return jsonResponse({ ok: true, profile: null, transferCode: null });
  }
  if (row.profile_token) {
    const given =
      (request.headers && request.headers.get("x-profile-token")) ||
      url.searchParams.get("profileToken") ||
      "";
    if (given !== row.profile_token) return profileTokenError();
  }
  let profile = null;
  try {
    profile = JSON.parse(row.data);
  } catch {
    profile = null;
  }
  return jsonResponse({
    ok: true,
    profile,
    transferCode: row.transfer_code || null,
  });
}

async function handleSaveProfile(env, request) {
  await ensureProfileSchema(env);
  await ensureSheetTables(env);
  const body = await readJsonBody(request, BODY_MAX_BYTES);
  const playerId = requirePlayerId(body);
  if (!isPlainObject(body.data)) {
    return errorResponse(400, "dataが不正です");
  }
  const serialized = JSON.stringify(body.data);
  if (byteLength(serialized) > PROFILE_MAX_BYTES) {
    return errorResponse(413, "プロフィールが大きすぎます");
  }
  const now = Date.now();
  const deviceKnown = (body.chromebook === true || body.chromebook === false) ? 1 : 0;
  const deviceFlag = body.chromebook === true ? 1 : 0;
  const incomingUpdated = Number(body.data.updatedAt) || 0;
  const st = schemaState(env);
  // profileToken フィールドを送るクライアントだけがトークン保護の対象になる
  const tokenSupport = Object.prototype.hasOwnProperty.call(body, "profileToken");
  const givenToken = typeof body.profileToken === "string" ? body.profileToken : "";
  const incomingNameLower = normalizeName(body.data.name);

  for (let attempt = 0; attempt < 10; attempt++) {
    const existing = await getProfileRow(env, playerId);
    let existingParsed = null;
    if (existing) {
      try { existingParsed = JSON.parse(existing.data); } catch { existingParsed = null; }
    }
    // トークン照合（設定済みプロフィールは一致しないと上書きできない）
    if (existing && existing.profile_token && givenToken !== existing.profile_token) {
      return profileTokenError();
    }
    // 発行するトークン: 既存があればそれ、無ければ対応クライアントの初回保存で新規発行
    // （クライアントが持っているトークンを送ってきた場合はそれを採用して締め出しを防ぐ）
    let profileToken = existing && existing.profile_token ? existing.profile_token : null;
    let issuedToken = null;
    if (!profileToken && tokenSupport && st.profileToken) {
      profileToken = validToken(givenToken) ? givenToken : newProfileToken();
      issuedToken = profileToken;
    }

    if (existing) {
      let code = existing.transfer_code || null;
      if (!code) code = "BB-" + randomString(4) + "-" + randomString(4);
      /* v27: ほかの端末のほうが新しいセーブなら上書きせず、そちらを返す（同期モード） */
      const existingUpdated = existingParsed ? (Number(existingParsed.updatedAt) || 0) : 0;
      if (incomingUpdated > 0 && existingUpdated > incomingUpdated) {
        try {
          await env.DB.prepare(
            "UPDATE profiles SET chromebook = CASE WHEN ? = 1 THEN ? ELSE COALESCE(chromebook, 0) END WHERE player_id = ?"
          ).bind(deviceKnown, deviceFlag, playerId).run();
        } catch { /* noop */ }
        const conflictBody = { ok: true, transferCode: code, conflict: true, profile: existingParsed };
        if (issuedToken) conflictBody.profileToken = issuedToken;
        return jsonResponse(conflictBody);
      }
    }

    // 名前の所有権を原子的に取る。他人が持っている名前への「変更」は保存ごと拒否し、
    // 昔から同じ名前を使っている重複（旧データ）は保存を通して警告だけ返す。
    const existingNameLower = existingParsed ? normalizeName(existingParsed.name) : "";
    const claim = await claimName(env, playerId, incomingNameLower, now);
    if (claim.takenByOther && existingNameLower !== incomingNameLower) {
      return jsonResponse(
        { ok: false, error: "その名前はほかの人が使っているよ。別の名前にしてね", code: "name_taken" },
        409
      );
    }
    const nameTakenWarning = claim.takenByOther;

    const finish = async (code) => {
      await releaseOtherNameClaims(env, playerId, incomingNameLower);
      await updateRankingRow(env, playerId, body.data, now);
      const resBody = { ok: true, transferCode: code };
      if (issuedToken) resBody.profileToken = issuedToken;
      if (nameTakenWarning) {
        resBody.nameTaken = true;
        resBody.nameWarning = "その名前はほかの人も使っているよ。名前を変えるのがおすすめだよ";
      }
      return jsonResponse(resBody);
    };

    const nameLowerCol = st.profileNameLower ? ", name_lower = ?" : "";
    const tokenCol = st.profileToken ? ", profile_token = COALESCE(profile_token, ?)" : "";
    if (existing) {
      let code = existing.transfer_code || null;
      if (!code) code = "BB-" + randomString(4) + "-" + randomString(4);
      try {
        const binds = [serialized, code, now, deviceKnown, deviceFlag];
        if (st.profileNameLower) binds.push(incomingNameLower);
        if (st.profileToken) binds.push(profileToken);
        binds.push(playerId);
        await env.DB.prepare(
          "UPDATE profiles SET data = ?, transfer_code = ?, updated_at = ?, " +
            "chromebook = CASE WHEN ? = 1 THEN ? ELSE COALESCE(chromebook, 0) END" +
            nameLowerCol + tokenCol + " WHERE player_id = ?"
        )
          .bind(...binds)
          .run();
        return finish(code);
      } catch (e) {
        // 引き継ぎコード衝突なら別コードで再試行
        if (existing.transfer_code) throw e;
        continue;
      }
    }
    const code = "BB-" + randomString(4) + "-" + randomString(4);
    try {
      const cols = ["player_id", "transfer_code", "data", "updated_at", "chromebook"];
      const binds = [playerId, code, serialized, now, deviceFlag];
      if (st.profileNameLower) { cols.push("name_lower"); binds.push(incomingNameLower); }
      if (st.profileToken) { cols.push("profile_token"); binds.push(profileToken); }
      await env.DB.prepare(
        "INSERT INTO profiles (" + cols.join(", ") + ") VALUES (" + cols.map(() => "?").join(", ") + ")"
      )
        .bind(...binds)
        .run();
      return finish(code);
    } catch (e) {
      // player_id か transfer_code の衝突 → 読み直して再試行
      const check = await getProfileRow(env, playerId);
      if (!check && attempt === 9) throw e;
      continue;
    }
  }
  return errorResponse(409, "保存に失敗しました。もう一度お試しください");
}

/* v27: コードの中身を確認だけする（消費しない）。Chromebook同士は拒否 */
function transferChromeBlocked(issuedChromebook, receiverChromebook) {
  return !!(issuedChromebook && receiverChromebook);
}
const TRANSFER_CHROME_ERROR = "Chromebook同士では連携できないよ。スマホや別のPCのコードを使ってね";
async function handleTransferPeek(env, request) {
  await ensureTransferTable(env);
  const body = await readJsonBody(request);
  const code = normalizeTicketCode(typeof body.code === "string" ? body.code : "");
  if (!code) return errorResponse(400, "codeが不正です");
  const row = await env.DB.prepare(
    "SELECT code, player_id, data, expires_at, consumed, issued_chromebook FROM transfer_tickets WHERE code = ?"
  )
    .bind(code)
    .first();
  if (!row) return errorResponse(404, "コードが見つかりません（期限切れかも）");
  if (row.consumed) return errorResponse(409, "このコードはもう使われています");
  const now = Date.now();
  if (row.expires_at <= now) {
    await env.DB.prepare("DELETE FROM transfer_tickets WHERE code = ?").bind(code).run();
    return errorResponse(410, "コードの有効期限が切れました");
  }
  if (transferChromeBlocked(!!row.issued_chromebook, body.chromebook === true)) {
    return errorResponse(403, TRANSFER_CHROME_ERROR);
  }
  let profile = null;
  try { profile = JSON.parse(row.data); } catch { profile = null; }
  if (!profile || typeof profile !== "object") return errorResponse(404, "元のデータが見つかりませんでした");
  const stats = isPlainObject(profile.stats) ? profile.stats : {};
  return jsonResponse({
    ok: true,
    code,
    playerId: row.player_id,
    name: String(profile.name || "プレイヤー").slice(0, 24),
    level: clampInt(profile.level, 1, 9999, 1),
    coins: Math.floor(Number(profile.coins) || 0),
    gems: Math.floor(Number(profile.gems) || 0),
    bestScore: Math.floor(Math.max(Number(profile.bestScore) || 0, Number(stats.maxScore) || 0, 0)),
    updatedAt: Number(profile.updatedAt) || 0,
    issuerChromebook: !!row.issued_chromebook,
    expiresAt: row.expires_at,
  });
}

async function handleTransfer(env, request) {
  await ensureTransferTable(env);
  const body = await readJsonBody(request);
  const code = normalizeTicketCode(typeof body.code === "string" ? body.code : "");
  if (!code) {
    return errorResponse(400, "codeが不正です");
  }
  const now = Date.now();
  const ticketCols = schemaState(env).transferProfileToken
    ? "code, player_id, data, expires_at, consumed, issued_chromebook, profile_token"
    : "code, player_id, data, expires_at, consumed, issued_chromebook";
  const row = await env.DB.prepare(
    "SELECT " + ticketCols + " FROM transfer_tickets WHERE code = ?"
  )
    .bind(code)
    .first();
  if (!row) return errorResponse(404, "コードが見つかりません（期限切れかも）");
  if (row.consumed) return errorResponse(409, "このコードはもう使われています");
  if (row.expires_at <= now) {
    await env.DB.prepare("DELETE FROM transfer_tickets WHERE code = ?").bind(code).run();
    return errorResponse(410, "コードの有効期限が切れました");
  }
  /* v27: 発行元も受け取り先もChromebookなら連携（コピー・同期とも）を拒否 */
  if (transferChromeBlocked(!!row.issued_chromebook, body.chromebook === true)) {
    return errorResponse(403, TRANSFER_CHROME_ERROR);
  }
  const mode = body.mode === "sync" ? "sync" : (body.mode === "copy" ? "copy" : "move");
  // 消費は条件付きUPDATEで1回だけ成立させる（同時に使われても二重に渡さない）
  const consumed = await env.DB.prepare(
    "UPDATE transfer_tickets SET consumed = 1, consumed_at = ?, mode = ? WHERE code = ? AND consumed = 0 AND expires_at > ?"
  )
    .bind(now, mode, code, now)
    .run();
  if (changesOf(consumed) === 0) return errorResponse(409, "このコードはもう使われています");
  let profile = null;
  try {
    profile = JSON.parse(row.data);
  } catch {
    profile = null;
  }
  /* copy: 別プレイヤーIDを新しく振ってコピー（元の端末はそのまま） / sync: 同じIDを共有 */
  if (mode === "copy") {
    const newId = (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function")
      ? globalThis.crypto.randomUUID() : newRoomId();
    // copy は別IDになるのでトークンは渡さない（新しいIDで初回保存時に発行される）
    return jsonResponse({
      ok: true,
      mode,
      playerId: newId,
      sourcePlayerId: row.player_id,
      profile,
      transferCode: code,
    });
  }
  const transferBody = {
    ok: true,
    mode,
    playerId: row.player_id,
    profile,
    transferCode: code,
  };
  // 同じIDを引き継ぐ場合はプロフィールトークンも渡す（受け取り先が締め出されないように）
  if (row.profile_token) transferBody.profileToken = row.profile_token;
  return jsonResponse(transferBody);
}

// 発行した本人（コード＋トークン一致）だけが、未使用のコードを即座に無効化できる。
async function handleTransferCancel(env, request) {
  await ensureTransferTable(env);
  const body = await readJsonBody(request);
  const code = normalizeTicketCode(typeof body.code === "string" ? body.code : "");
  const token = typeof body.token === "string" ? body.token : "";
  if (!code) return errorResponse(400, "codeが不正です");
  const row = await env.DB.prepare(
    "SELECT code, token, consumed FROM transfer_tickets WHERE code = ?"
  )
    .bind(code)
    .first();
  if (!row || !validToken(token) || row.token !== token) {
    return errorResponse(404, "コードが見つかりません（期限切れかも）");
  }
  if (row.consumed) {
    return errorResponse(409, "このコードはもう使われています");
  }
  await env.DB.prepare("DELETE FROM transfer_tickets WHERE code = ? AND consumed = 0")
    .bind(code)
    .run();
  return jsonResponse({ ok: true, cancelled: true, code });
}

// --------------------------------------------------- transfer tickets
// 5分だけ有効なワンタイム引き継ぎコード。
// 発行時にスナップショットを保存し、使われたら consumed=1 にする。
// 発行した端末は status を見て、使われたことを知ったら自分のデータを消す。

const TRANSFER_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS transfer_tickets (" +
  "code TEXT PRIMARY KEY, player_id TEXT NOT NULL, token TEXT NOT NULL, " +
  "data TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, " +
  "consumed INTEGER NOT NULL DEFAULT 0, consumed_at INTEGER, " +
  "issued_chromebook INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT '')";
async function ensureTransferTable(env) {
  const st = schemaState(env);
  if (st.transfer) return;
  await env.DB.prepare(TRANSFER_TABLE_SQL).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_transfer_tickets_player ON transfer_tickets(player_id, created_at)"
  ).run();
  /* v27: Chromebook発行フラグと連携モード（既存DBには後から足す） */
  await tryExec(env, "ALTER TABLE transfer_tickets ADD COLUMN issued_chromebook INTEGER NOT NULL DEFAULT 0");
  await tryExec(env, "ALTER TABLE transfer_tickets ADD COLUMN mode TEXT NOT NULL DEFAULT ''");
  // 0006: プロフィールトークンの引き継ぎと、期限切れ掃除用の索引
  await tryExec(env, "ALTER TABLE transfer_tickets ADD COLUMN profile_token TEXT");
  st.transferProfileToken = await hasColumn(env, "transfer_tickets", "profile_token");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_transfer_tickets_expires ON transfer_tickets(expires_at)");
  st.transfer = true;
}

function normalizeTicketCode(input) {
  let code = String(input || "").trim().toUpperCase().replace(/\s+/g, "");
  if (/^[A-Z0-9]{8}$/.test(code)) code = "BB-" + code.slice(0, 4) + "-" + code.slice(4);
  if (!/^BB-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return null;
  return code;
}

function validToken(v) {
  return typeof v === "string" && v.length >= 8 && v.length <= 128 && /^[A-Za-z0-9._-]+$/.test(v);
}

async function handleTransferIssue(env, request) {
  await ensureTransferTable(env);
  const body = await readJsonBody(request, BODY_MAX_BYTES);
  const playerId = requirePlayerId(body);
  let serialized = null;
  if (isPlainObject(body.data)) {
    serialized = JSON.stringify(body.data);
    if (byteLength(serialized) > PROFILE_MAX_BYTES) {
      return errorResponse(413, "プロフィールが大きすぎます");
    }
  } else {
    const existing = await getProfileRow(env, playerId);
    if (!existing) {
      return errorResponse(400, "まだサーバーにデータが保存されていません。少し待ってからもう一度お試しください");
    }
    serialized = existing.data;
  }
  const now = Date.now();
  const expiresAt = now + TRANSFER_TTL_MS;
  const token = randomString(28);
  // 古いチケットを掃除（1日以上前のもの）
  await env.DB.prepare("DELETE FROM transfer_tickets WHERE expires_at < ?")
    .bind(now - 24 * 60 * 60 * 1000)
    .run();
  const issuedChromebook = body.chromebook === true ? 1 : 0;
  // 保存済みプロフィールのトークンがあればチケットに載せて受け取り先へ渡す
  let ticketProfileToken = null;
  try {
    await ensureProfileSchema(env);
    const profRow = await getProfileRow(env, playerId);
    if (profRow && profRow.profile_token) ticketProfileToken = profRow.profile_token;
  } catch { /* トークン無しでも発行は続ける */ }
  const withTokenCol = !!schemaState(env).transferProfileToken;
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = "BB-" + randomString(4) + "-" + randomString(4);
    try {
      if (withTokenCol) {
        await env.DB.prepare(
          "INSERT INTO transfer_tickets (code, player_id, token, data, created_at, expires_at, consumed, issued_chromebook, mode, profile_token) " +
            "VALUES (?, ?, ?, ?, ?, ?, 0, ?, '', ?)"
        )
          .bind(code, playerId, token, serialized, now, expiresAt, issuedChromebook, ticketProfileToken)
          .run();
      } else {
        await env.DB.prepare(
          "INSERT INTO transfer_tickets (code, player_id, token, data, created_at, expires_at, consumed, issued_chromebook, mode) " +
            "VALUES (?, ?, ?, ?, ?, ?, 0, ?, '')"
        )
          .bind(code, playerId, token, serialized, now, expiresAt, issuedChromebook)
          .run();
      }
      return jsonResponse({ ok: true, code, token, expiresAt, ttlMs: TRANSFER_TTL_MS });
    } catch (e) {
      // code衝突なら別コードで再試行
    }
  }
  return errorResponse(409, "コードを発行できませんでした。もう一度お試しください");
}

async function handleTransferStatus(env, url) {
  await ensureTransferTable(env);
  const code = normalizeTicketCode(url.searchParams.get("code") || "");
  const token = String(url.searchParams.get("token") || "");
  if (!code) return errorResponse(400, "codeが不正です");
  const row = await env.DB.prepare(
    "SELECT code, token, expires_at, consumed, mode FROM transfer_tickets WHERE code = ?"
  )
    .bind(code)
    .first();
  if (!row || !validToken(token) || row.token !== token) {
    return jsonResponse({ ok: true, state: "invalid" });
  }
  if (row.consumed) {
    return jsonResponse({ ok: true, state: "consumed", mode: row.mode || "", expiresAt: row.expires_at });
  }
  if (row.expires_at <= Date.now()) {
    return jsonResponse({ ok: true, state: "expired", expiresAt: row.expires_at });
  }
  return jsonResponse({ ok: true, state: "active", expiresAt: row.expires_at });
}

// ------------------------------------------------- rankings / redeem / reviews
// GAS版のスプレッドシート（Players / Rankings / RedeemCodes / RedeemLogs / Reviews）と同等のD1テーブル。

const SHEET_TABLES = [
  "CREATE TABLE IF NOT EXISTS rankings (player_id TEXT PRIMARY KEY, name TEXT NOT NULL, best_score INTEGER NOT NULL DEFAULT 0, " +
    "rating INTEGER NOT NULL DEFAULT 1000, level INTEGER NOT NULL DEFAULT 1, daily_date TEXT NOT NULL DEFAULT '', " +
    "daily_best INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS redeem_codes (code TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, rewards TEXT NOT NULL DEFAULT '', " +
    "start_at INTEGER NOT NULL DEFAULT 0, end_at INTEGER NOT NULL DEFAULT 0, max_uses INTEGER NOT NULL DEFAULT 0, " +
    "per_player_limit INTEGER NOT NULL DEFAULT 1, allowed_ids TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '')",
  "CREATE TABLE IF NOT EXISTS redeem_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL, player_id TEXT NOT NULL, used_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS reviews (player_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', stars INTEGER NOT NULL DEFAULT 0, " +
    "reason TEXT NOT NULL DEFAULT '', coin_awarded INTEGER NOT NULL DEFAULT 0, gem_awarded INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS rank_rewards (player_id TEXT NOT NULL, date TEXT NOT NULL, category TEXT NOT NULL, " +
    "rank INTEGER NOT NULL DEFAULT 0, reward TEXT NOT NULL DEFAULT '', claimed_at INTEGER NOT NULL DEFAULT 0, " +
    "PRIMARY KEY (player_id, date, category))",
  // v21: レビューは1日3回まで。日付ごとの送信回数を持つ
  "CREATE TABLE IF NOT EXISTS review_logs (player_id TEXT NOT NULL, date TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, " +
    "PRIMARY KEY (player_id, date))",
  // 0006: 名前の所有権（name_lower が主キー。重複禁止を原子的に強制する）
  "CREATE TABLE IF NOT EXISTS name_claims (name_lower TEXT PRIMARY KEY, player_id TEXT NOT NULL, " +
    "claimed_at INTEGER NOT NULL DEFAULT 0)",
];
async function ensureSheetTables(env) {
  const st = schemaState(env);
  if (st.sheet) return;
  for (const sql of SHEET_TABLES) await env.DB.prepare(sql).run();
  // v21: 7日間ランキング用の列（既存DBには後から足す）
  await tryExec(env, "ALTER TABLE rankings ADD COLUMN weekly_best INTEGER NOT NULL DEFAULT 0");
  // 0006: name_lower（migration 未適用でもここで足す）
  await tryExec(env, "ALTER TABLE rankings ADD COLUMN name_lower TEXT NOT NULL DEFAULT ''");
  st.rankingsNameLower = await hasColumn(env, "rankings", "name_lower");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rankings_best ON rankings(best_score DESC)");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rankings_daily ON rankings(daily_date, daily_best DESC)");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rankings_weekly ON rankings(weekly_best DESC)");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_redeem_logs_code ON redeem_logs(code, player_id)");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_redeem_codes_upper ON redeem_codes(upper(code))");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_review_logs_date ON review_logs(date)");
  if (st.rankingsNameLower) {
    await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rankings_name_lower ON rankings(name_lower)");
    // 旧コードで保存され name_lower が空のままの行を埋め直す
    await tryExec(env, "UPDATE rankings SET name_lower = lower(trim(name)) WHERE name_lower = ''");
  }
  // 名前クレームの初期移行: クレームが空のときだけ既存名から取り込む
  // （重複名は更新が古いほう＝先に使っていたほうが勝つ）
  try {
    const claimCount = await env.DB.prepare("SELECT COUNT(*) AS n FROM name_claims").first();
    if (!claimCount || Number(claimCount.n) === 0) {
      if (st.rankingsNameLower) {
        await tryExec(
          env,
          "INSERT OR IGNORE INTO name_claims (name_lower, player_id, claimed_at) " +
            "SELECT name_lower, player_id, updated_at FROM rankings " +
            "WHERE name_lower <> '' AND name_lower <> 'プレイヤー' ORDER BY updated_at ASC"
        );
      }
      await ensureProfileSchema(env);
      if (st.profileNameLower) {
        await tryExec(
          env,
          "INSERT OR IGNORE INTO name_claims (name_lower, player_id, claimed_at) " +
            "SELECT name_lower, player_id, updated_at FROM profiles " +
            "WHERE name_lower <> '' AND name_lower <> 'プレイヤー' ORDER BY updated_at ASC"
        );
      }
    }
  } catch { /* クレーム移行の失敗で本体を止めない */ }
  // 最初の1件だけサンプルの引換コードを入れておく（GAS版のシートと同じ中身）
  const any = await env.DB.prepare("SELECT code FROM redeem_codes LIMIT 1").first();
  if (!any) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO redeem_codes (code, enabled, rewards, start_at, end_at, max_uses, per_player_limit, allowed_ids, note) " +
        "VALUES (?, 1, ?, 0, 0, 0, 1, '', ?)"
    )
      .bind("GOBLOCK", "coin:2000;gem:20;item:item_revive_feather:1", "はじめての引換コード（サンプル）")
      .run();
  }
  st.sheet = true;
}

// 名前の所有権を原子的に取る。既定名・空名はクレーム対象外。
// 戻り値: { claimed } 自分が所有 / { takenByOther } 他人が所有
async function claimName(env, playerId, nameLower, now) {
  if (!nameLower || nameLower === normalizeName(DEFAULT_NAME) || nameLower.length > 64) {
    return { claimed: false, takenByOther: false };
  }
  try {
    const row = await env.DB.prepare(
      "INSERT INTO name_claims (name_lower, player_id, claimed_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(name_lower) DO UPDATE SET claimed_at = excluded.claimed_at " +
        "WHERE name_claims.player_id = excluded.player_id RETURNING player_id"
    )
      .bind(nameLower, playerId, now)
      .first();
    if (row) return { claimed: true, takenByOther: false };
    return { claimed: false, takenByOther: true };
  } catch {
    // クレーム表が使えない環境では名前チェック側の索引検索に任せる
    return { claimed: false, takenByOther: false };
  }
}

// 自分の古い名前のクレームを手放す（改名・既定名に戻したとき）
async function releaseOtherNameClaims(env, playerId, keepNameLower) {
  try {
    await env.DB.prepare("DELETE FROM name_claims WHERE player_id = ? AND name_lower <> ?")
      .bind(playerId, keepNameLower || "")
      .run();
  } catch { /* noop */ }
}

function jstDateStr(ms) {
  return new Date((ms == null ? Date.now() : ms) + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
function rankingFieldsFrom(data) {
  let d = {};
  if (isPlainObject(data)) {
    d = data;
  } else {
    try {
      d = JSON.parse(data) || {};
    } catch {
      d = {};
    }
  }
  const stats = isPlainObject(d.stats) ? d.stats : {};
  const best = Math.max(Number(d.bestScore) || 0, Number(stats.maxScore) || 0, 0);
  const daily = jstDateStr();
  const nowMs = Date.now();
  let dailyBest = 0;
  let weeklyBest = 0;
  if (Array.isArray(stats.scoreHistory)) {
    for (const h of stats.scoreHistory) {
      if (!h) continue;
      const at = Number(h.at) || 0;
      if (!at) continue;
      const sc = Number(h.score) || 0;
      if (jstDateStr(at) === daily) dailyBest = Math.max(dailyBest, sc);
      /* 直近7日（168時間）のベスト */
      if (nowMs - at <= 7 * 24 * 3600 * 1000) weeklyBest = Math.max(weeklyBest, sc);
    }
  }
  if (!weeklyBest) weeklyBest = Math.max(dailyBest, 0);
  const name = String(d.name || DEFAULT_NAME).slice(0, 24);
  return {
    name,
    nameLower: normalizeName(name),
    bestScore: Math.min(999999999, Math.floor(best)),
    rating: clampInt(d.rating, 0, 99999, 1000),
    level: clampInt(d.level, 1, 9999, 1),
    dailyDate: daily,
    dailyBest: Math.min(999999999, Math.floor(dailyBest)),
    weeklyBest: Math.min(999999999, Math.floor(weeklyBest)),
  };
}
async function updateRankingRow(env, playerId, data, now) {
  try {
    await ensureSheetTables(env);
    const f = rankingFieldsFrom(data);
    const st = schemaState(env);
    if (st.rankingsNameLower) {
      await env.DB.prepare(
        "INSERT INTO rankings (player_id, name, name_lower, best_score, rating, level, daily_date, daily_best, weekly_best, updated_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(player_id) DO UPDATE SET name = excluded.name, name_lower = excluded.name_lower, " +
          "best_score = excluded.best_score, rating = excluded.rating, level = excluded.level, " +
          /* v27: 今日枠の保護。古い端末からの保存(dailyBest=0)で同じ日の今日ベストを消さない */
          "daily_date = CASE WHEN excluded.daily_best > 0 THEN excluded.daily_date WHEN rankings.daily_date = excluded.daily_date THEN rankings.daily_date ELSE excluded.daily_date END, " +
          "daily_best = CASE WHEN excluded.daily_best <= 0 THEN (CASE WHEN rankings.daily_date = excluded.daily_date THEN COALESCE(rankings.daily_best,0) ELSE 0 END) " +
            "WHEN rankings.daily_date = excluded.daily_date THEN MAX(COALESCE(rankings.daily_best,0), excluded.daily_best) ELSE excluded.daily_best END, " +
          "weekly_best = CASE WHEN excluded.weekly_best > 0 THEN excluded.weekly_best ELSE COALESCE(rankings.weekly_best,0) END, " +
          "updated_at = excluded.updated_at"
      )
        .bind(
          playerId, f.name, f.nameLower, f.bestScore, f.rating, f.level,
          f.dailyDate, f.dailyBest, f.weeklyBest, now
        )
        .run();
      return;
    }
    await env.DB.prepare(
      "INSERT INTO rankings (player_id, name, best_score, rating, level, daily_date, daily_best, weekly_best, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(player_id) DO UPDATE SET name = excluded.name, best_score = excluded.best_score, rating = excluded.rating, " +
        "level = excluded.level, " +
        "daily_date = CASE WHEN excluded.daily_best > 0 THEN excluded.daily_date WHEN rankings.daily_date = excluded.daily_date THEN rankings.daily_date ELSE excluded.daily_date END, " +
        "daily_best = CASE WHEN excluded.daily_best <= 0 THEN (CASE WHEN rankings.daily_date = excluded.daily_date THEN COALESCE(rankings.daily_best,0) ELSE 0 END) " +
          "WHEN rankings.daily_date = excluded.daily_date THEN MAX(COALESCE(rankings.daily_best,0), excluded.daily_best) ELSE excluded.daily_best END, " +
        "weekly_best = CASE WHEN excluded.weekly_best > 0 THEN excluded.weekly_best ELSE COALESCE(rankings.weekly_best,0) END, updated_at = excluded.updated_at"
    )
      .bind(playerId, f.name, f.bestScore, f.rating, f.level, f.dailyDate, f.dailyBest, f.weeklyBest, now)
      .run();
  } catch {
    /* ランキング更新の失敗で本体の保存を止めない */
  }
}

// 既定名「プレイヤー」の行をランキングから除く条件（name_lower があれば索引に乗る形）
function notDefaultNameClause(env) {
  return schemaState(env).rankingsNameLower
    ? "COALESCE(name_lower, '') NOT IN ('', 'プレイヤー')"
    : "TRIM(COALESCE(name, '')) <> 'プレイヤー'";
}

async function handleRankings(env, url) {
  await ensureSheetTables(env);
  const limit = clampInt(url.searchParams.get("limit"), 1, 50, 10);
  const today = jstDateStr();
  const meId = validPlayerId(url.searchParams.get("playerId")) ? url.searchParams.get("playerId") : "";
  const NOT_DEFAULT = notDefaultNameClause(env);
  // playerId は応答に含めない（知られるとプロフィール上書きに使えるため）。
  // 自分の行かどうかは isMe フラグで返す（?playerId= を付けたときだけ true になり得る）。
  // v37: レートシーズン廃止に伴い、シーズン用のクエリとフィールドは返さない（通算レート rating は従来どおり）。
  const stmts = [
    env.DB.prepare(
      "SELECT player_id, name, best_score, weekly_best, rating, level, (player_id = ?) AS is_me FROM rankings " +
        "WHERE COALESCE(weekly_best,0) > 0 AND " + NOT_DEFAULT +
        " ORDER BY weekly_best DESC, updated_at ASC, player_id ASC LIMIT ?"
    ).bind(meId, limit),
    env.DB.prepare(
      "SELECT player_id, name, best_score, weekly_best, rating, level, daily_best, (player_id = ?) AS is_me FROM rankings " +
        "WHERE daily_date = ? AND daily_best > 0 AND " + NOT_DEFAULT +
        " ORDER BY daily_best DESC, updated_at ASC, player_id ASC LIMIT ?"
    ).bind(meId, today, limit),
  ];
  const [weeklyRows, dailyRows] = await dbBatchAll(env, stmts);
  // v44: ゴースト対戦の相手指定用に、player_id そのものではなく一方向ハッシュの gid を添える
  const toRow = async (r, scoreKey) => ({
    name: r.name || DEFAULT_NAME,
    score: Number(scoreKey === "daily" ? r.daily_best : r.weekly_best) || 0,
    bestScore: Number(r.best_score) || 0,
    weeklyBest: Number(r.weekly_best) || 0,
    rating: Number(r.rating) || 1000,
    level: Number(r.level) || 1,
    isMe: !!Number(r.is_me),
    gid: validPlayerId(r.player_id) ? await ghostGid(r.player_id) : "",
  });
  return jsonResponse({
    ok: true,
    date: today,
    latestVersion: APP_VERSION,
    weekly: await Promise.all((weeklyRows || []).map((r) => toRow(r, "weekly"))),
    daily: await Promise.all((dailyRows || []).map((r) => toRow(r, "daily"))),
  });
}

// ------------------------------------------------- ranking rewards
// 順位報酬: 通算ランキングと今日のランキングを別枠で判定し、1日1回（JSTの日付）だけ受け取れる。
//   1位: エメラルド10 / 2位: エメラルド5 / 3位: コイン1,000
// 受取履歴は rank_rewards テーブル（player_id, date, category が主キー）で二重受取を防ぐ。

function rankRewardForRank(rank) {
  if (rank === 1) return { gem: 10 };
  if (rank === 2) return { gem: 5 };
  if (rank === 3) return { coin: 1000 };
  return null;
}

// 自分の順位だけを数える（全件取得して JS ソートしない）。
// 並び順はランキング表示と同じ: スコア降順 → 更新が古い順 → player_id 順。
async function rankOfPlayer(env, playerId, scoreColumn, extraWhere, extraBinds, myRow) {
  const myScore = Number(myRow[scoreColumn]) || 0;
  if (myScore <= 0) return 0;
  const NOT_DEFAULT = notDefaultNameClause(env);
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS ahead FROM rankings WHERE " + extraWhere +
      " AND COALESCE(" + scoreColumn + ",0) > 0 AND " + NOT_DEFAULT +
      " AND (COALESCE(" + scoreColumn + ",0) > ?" +
      " OR (COALESCE(" + scoreColumn + ",0) = ? AND updated_at < ?)" +
      " OR (COALESCE(" + scoreColumn + ",0) = ? AND updated_at = ? AND player_id < ?))"
  )
    .bind(...extraBinds, myScore, myScore, myRow.updated_at || 0, myScore, myRow.updated_at || 0, playerId)
    .first();
  return (Number(row && row.ahead) || 0) + 1;
}

async function computeRankRewardInfo(env, playerId) {
  await ensureSheetTables(env);
  const today = jstDateStr();
  const myRow = await env.DB.prepare(
    "SELECT player_id, name, weekly_best, daily_date, daily_best, updated_at FROM rankings WHERE player_id = ?"
  )
    .bind(playerId)
    .first();
  const isDefault = !myRow || String(myRow.name == null ? "" : myRow.name).trim() === DEFAULT_NAME;
  let weeklyRank = 0;
  let dailyRank = 0;
  if (!isDefault) {
    weeklyRank = await rankOfPlayer(env, playerId, "weekly_best", "1 = 1", [], myRow);
    if (String(myRow.daily_date || "") === today) {
      dailyRank = await rankOfPlayer(env, playerId, "daily_best", "daily_date = ?", [today], myRow);
    }
  }
  const claimRes = await env.DB.prepare(
    "SELECT category FROM rank_rewards WHERE player_id = ? AND date = ?"
  )
    .bind(playerId, today)
    .all();
  const claimed = {};
  for (const c of claimRes.results || []) claimed[c.category] = true;
  const make = (category, rank) => {
    const reward = rankRewardForRank(rank);
    return {
      category,
      rank,
      reward: reward || null,
      eligible: !!reward,
      claimed: !!claimed[category],
      claimable: !!reward && !claimed[category],
    };
  };
  return { date: today, weekly: make("weekly", weeklyRank), daily: make("daily", dailyRank) };
}

async function handleRankRewardStatus(env, url) {
  const playerId = url.searchParams.get("playerId");
  if (!validPlayerId(playerId)) return errorResponse(400, "playerIdが不正です");
  const info = await computeRankRewardInfo(env, playerId);
  return jsonResponse({ ok: true, date: info.date, weekly: info.weekly, daily: info.daily });
}

async function handleRankRewardClaim(env, request) {
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const now = Date.now();
  const today = jstDateStr(now);
  const info = await computeRankRewardInfo(env, playerId);
  const granted = [];
  for (const cat of ["weekly", "daily"]) {
    const it = info[cat];
    if (!it || !it.claimable) continue;
    // 主キー (player_id, date, category) の INSERT OR IGNORE で同時リクエストでも一度だけ付与
    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO rank_rewards (player_id, date, category, rank, reward, claimed_at) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(playerId, today, cat, it.rank, JSON.stringify(it.reward), now)
      .run();
    if (changesOf(ins) < 1) continue;
    granted.push({ category: cat, rank: it.rank, reward: it.reward });
  }
  if (granted.length) {
    let addGem = 0, addCoin = 0;
    for (const g of granted) {
      addGem += Number(g.reward.gem) || 0;
      addCoin += Number(g.reward.coin) || 0;
    }
    // サーバー側の保存プロフィールにも加算しておく（クライアントが閉じても消えないように）
    try {
      await ensureProfileSchema(env);
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await getProfileRow(env, playerId);
        if (!row) break;
        const prof = JSON.parse(row.data);
        if (!isPlainObject(prof)) break;
        prof.gems = Math.max(0, Math.floor(Number(prof.gems) || 0)) + addGem;
        prof.coins = Math.max(0, Math.floor(Number(prof.coins) || 0)) + addCoin;
        prof.updatedAt = now;
        // 読み直しとの競合で通常保存を上書きしないよう、data 一致を条件にする
        const upd = await env.DB.prepare(
          "UPDATE profiles SET data = ?, updated_at = ? WHERE player_id = ? AND data = ?"
        )
          .bind(JSON.stringify(prof), now, playerId, row.data)
          .run();
        if (changesOf(upd) >= 1) break;
      }
    } catch {
      /* 受取記録は残っているので、クライアント側の save() で反映される */
    }
  }
  const after = await computeRankRewardInfo(env, playerId);
  return jsonResponse({ ok: true, date: after.date, granted, weekly: after.weekly, daily: after.daily });
}

// ---------------------------------------------------------------- v44: 日替わりカップ
// 毎日JST基準で1モードを自動ローテーション（全端末・全プレイヤー共通）。
//   CUP_MODES の並びはクライアント（app.js の CUP_MODES）と同じ順番にすること。
const CUP_MODES = ["solo", "chaos", "oneblock", "time", "giant", "reversal"];
const CUP_ENTRY_REWARD = { coin: 300, gem: 2, exp: 60 };
function cupRankReward(rank) {
  if (rank === 1) return { coin: 1000, gem: 15, exp: 100 };
  if (rank === 2) return { coin: 600, gem: 8, exp: 60 };
  if (rank === 3) return { coin: 400, gem: 3, exp: 40 };
  return null;
}
function cupDayNumber(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ""));
  if (!m) return 0;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.floor(t / 86400000);
}
function cupModeForDate(dateStr) {
  const n = cupDayNumber(dateStr);
  return CUP_MODES[((n % CUP_MODES.length) + CUP_MODES.length) % CUP_MODES.length];
}
const CUP_TABLES = [
  "CREATE TABLE IF NOT EXISTS daily_cup_scores (player_id TEXT NOT NULL, date TEXT NOT NULL, name TEXT NOT NULL DEFAULT 'プレイヤー', " +
    "score INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT 'solo', updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (player_id, date))",
  "CREATE INDEX IF NOT EXISTS idx_cup_scores_date_score ON daily_cup_scores(date, score DESC)",
  "CREATE TABLE IF NOT EXISTS daily_cup_rewards (player_id TEXT NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, " +
    "rank INTEGER NOT NULL DEFAULT 0, reward TEXT NOT NULL DEFAULT '', claimed_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (player_id, date, kind))",
  "CREATE TABLE IF NOT EXISTS ghost_replays (player_id TEXT PRIMARY KEY, gid TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT 'プレイヤー', " +
    "score INTEGER NOT NULL DEFAULT 0, mode TEXT NOT NULL DEFAULT '', replay TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL DEFAULT 0)",
  "CREATE INDEX IF NOT EXISTS idx_ghost_replays_gid ON ghost_replays(gid)",
];
async function ensureCupTables(env) {
  const st = schemaState(env);
  if (st.cup) return;
  for (const sql of CUP_TABLES) await tryExec(env, sql);
  st.cup = true;
}

// ゴースト対戦の相手ID（player_id を外部に出さないための一方向ハッシュ）。
// 同じ player_id からは常に同じ gid になる（端末・時刻に依存しない）。
async function ghostGid(playerId) {
  const s = String(playerId == null ? "" : playerId);
  try {
    const data = new TextEncoder().encode("bbghost-v44|" + s);
    const buf = await crypto.subtle.digest("SHA-256", data);
    const bytes = new Uint8Array(buf);
    let hex = "";
    for (let i = 0; i < 6; i++) hex += bytes[i].toString(16).padStart(2, "0");
    return "g" + hex;
  } catch {
    let h1 = 0x811c9dc5 >>> 0, h2 = 0x1b873593 >>> 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 2246822519) >>> 0;
    }
    return "g" + h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0").slice(0, 4);
  }
}

// カップの順位計算に使う「自分より上」の人数。並び順は スコア降順 → 更新が古い順 → player_id 順。
async function cupAheadCount(env, date, score, updatedAt, playerId) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS ahead FROM daily_cup_scores WHERE date = ? AND score > 0 " +
      "AND TRIM(COALESCE(name, '')) NOT IN ('', 'プレイヤー') " +
      "AND (score > ? OR (score = ? AND updated_at < ?) OR (score = ? AND updated_at = ? AND player_id < ?))"
  )
    .bind(date, score, score, updatedAt, score, updatedAt, playerId)
    .first();
  return Number(row && row.ahead) || 0;
}
async function cupRankOfPlayerOnDate(env, playerId, date) {
  const row = await env.DB.prepare(
    "SELECT name, score, updated_at FROM daily_cup_scores WHERE player_id = ? AND date = ?"
  )
    .bind(playerId, date)
    .first();
  if (!row) return { rank: 0, score: 0 };
  const name = String(row.name == null ? "" : row.name).trim();
  const score = Number(row.score) || 0;
  if (score <= 0 || !name || name === DEFAULT_NAME) return { rank: 0, score };
  const ahead = await cupAheadCount(env, date, score, Number(row.updated_at) || 0, playerId);
  return { rank: ahead + 1, score };
}

async function buildCupStatus(env, meId) {
  await ensureSheetTables(env);
  const today = jstDateStr();
  const yesterday = jstDateStr(Date.now() - 24 * 3600 * 1000);
  const mode = cupModeForDate(today);
  const NOT_DEFAULT = "TRIM(COALESCE(c.name, '')) NOT IN ('', 'プレイヤー')";
  const rows = (await env.DB.prepare(
    "SELECT c.player_id, c.name, c.score, COALESCE(r.level, 1) AS level, COALESCE(r.rating, 1000) AS rating " +
      "FROM daily_cup_scores c LEFT JOIN rankings r ON r.player_id = c.player_id " +
      "WHERE c.date = ? AND c.score > 0 AND " + NOT_DEFAULT +
      " ORDER BY c.score DESC, c.updated_at ASC, c.player_id ASC LIMIT 10"
  ).bind(today).all()).results || [];
  const ranking = await Promise.all(rows.map(async (r) => ({
    name: r.name || DEFAULT_NAME,
    score: Number(r.score) || 0,
    level: Number(r.level) || 1,
    isMe: !!meId && r.player_id === meId,
    gid: validPlayerId(r.player_id) ? await ghostGid(r.player_id) : "",
  })));
  let me = { score: 0, rank: 0, participated: false, best: 0 };
  if (meId) {
    const my = await cupRankOfPlayerOnDate(env, meId, today);
    me = { score: my.score, rank: my.rank, participated: my.score > 0, best: my.score };
  }
  const claimedRows = meId
    ? ((await env.DB.prepare("SELECT kind FROM daily_cup_rewards WHERE player_id = ? AND date = ?").bind(meId, today).all()).results || [])
    : [];
  const claimed = {};
  for (const c of claimedRows) claimed[c.kind] = true;
  const y = meId ? await cupRankOfPlayerOnDate(env, meId, yesterday) : { rank: 0, score: 0 };
  const yReward = cupRankReward(y.rank);
  return {
    date: today,
    yesterday,
    mode,
    ranking,
    me,
    rewards: {
      entry: { kind: "entry", eligible: me.participated, claimed: !!claimed.entry, reward: CUP_ENTRY_REWARD },
      rank: { kind: "rank", eligible: !!yReward, claimed: !!claimed.rank, reward: yReward || null, rank: y.rank, date: yesterday },
    },
  };
}

async function handleCupStatus(env, url) {
  await ensureCupTables(env);
  const meId = validPlayerId(url.searchParams.get("playerId")) ? url.searchParams.get("playerId") : "";
  const status = await buildCupStatus(env, meId);
  return jsonResponse({ ok: true, ...status });
}

async function handleCupScore(env, request) {
  await ensureCupTables(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name).slice(0, 24);
  const score = clampInt(body.score, 0, 999999999, 0);
  const now = Date.now();
  const today = jstDateStr(now);
  const mode = cupModeForDate(today);
  if (score <= 0) {
    return jsonResponse({ ok: true, date: today, mode, saved: false, score: 0, best: 0, rank: 0 });
  }
  await env.DB.prepare(
    "INSERT INTO daily_cup_scores (player_id, date, name, score, mode, updated_at) VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(player_id, date) DO UPDATE SET name = excluded.name, mode = excluded.mode, " +
      "updated_at = CASE WHEN excluded.score > daily_cup_scores.score THEN excluded.updated_at ELSE daily_cup_scores.updated_at END, " +
      "score = MAX(daily_cup_scores.score, excluded.score)"
  )
    .bind(playerId, today, name, score, mode, now)
    .run();
  const my = await cupRankOfPlayerOnDate(env, playerId, today);
  return jsonResponse({ ok: true, date: today, mode, saved: true, score, best: my.score, rank: my.rank });
}

async function handleCupClaim(env, request) {
  await ensureCupTables(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const now = Date.now();
  const today = jstDateStr(now);
  const yesterday = jstDateStr(now - 24 * 3600 * 1000);
  const granted = [];
  const my = await env.DB.prepare("SELECT score FROM daily_cup_scores WHERE player_id = ? AND date = ?")
    .bind(playerId, today)
    .first();
  if (my && Number(my.score) > 0) {
    // 主キー (player_id, date, kind) の INSERT OR IGNORE で同時リクエストでも一度だけ付与
    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO daily_cup_rewards (player_id, date, kind, rank, reward, claimed_at) VALUES (?, ?, 'entry', 0, ?, ?)"
    )
      .bind(playerId, today, JSON.stringify(CUP_ENTRY_REWARD), now)
      .run();
    if (changesOf(ins) >= 1) granted.push({ kind: "entry", rank: 0, reward: CUP_ENTRY_REWARD });
  }
  const y = await cupRankOfPlayerOnDate(env, playerId, yesterday);
  const yReward = cupRankReward(y.rank);
  if (yReward) {
    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO daily_cup_rewards (player_id, date, kind, rank, reward, claimed_at) VALUES (?, ?, 'rank', ?, ?, ?)"
    )
      .bind(playerId, today, y.rank, JSON.stringify(yReward), now)
      .run();
    if (changesOf(ins) >= 1) granted.push({ kind: "rank", rank: y.rank, reward: yReward });
  }
  if (granted.length) {
    let addGem = 0, addCoin = 0;
    for (const g of granted) {
      addGem += Number(g.reward.gem) || 0;
      addCoin += Number(g.reward.coin) || 0;
    }
    try {
      await ensureProfileSchema(env);
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await getProfileRow(env, playerId);
        if (!row) break;
        const prof = JSON.parse(row.data);
        if (!isPlainObject(prof)) break;
        prof.gems = Math.max(0, Math.floor(Number(prof.gems) || 0)) + addGem;
        prof.coins = Math.max(0, Math.floor(Number(prof.coins) || 0)) + addCoin;
        prof.updatedAt = now;
        const upd = await env.DB.prepare(
          "UPDATE profiles SET data = ?, updated_at = ? WHERE player_id = ? AND data = ?"
        )
          .bind(JSON.stringify(prof), now, playerId, row.data)
          .run();
        if (changesOf(upd) >= 1) break;
      }
    } catch {
      /* 受取記録は残っているので、クライアント側の save() で反映される */
    }
  }
  const status = await buildCupStatus(env, playerId);
  return jsonResponse({ ok: true, granted, ...status });
}

// ---------------------------------------------------------------- v44: ゴースト対戦
// 非同期1対1。相手はランキングにいる実在プレイヤー（実リプレイ or 実スコアから推定ペース）。
// 相手のプロフィールや通知には一切書き込まない（読み取り専用）。
const GHOST_REPLAY_MAX_BYTES = 16000;
const GHOST_REPLAY_MODES = ["solo", "chaos", "oneblock", "time", "giant", "reversal"];

async function handleGhostSaveReplay(env, request) {
  await ensureCupTables(env);
  const body = await readJsonBody(request, SMALL_BODY_MAX_BYTES);
  const playerId = requirePlayerId(body);
  const name = validName(body.name).slice(0, 24);
  const score = clampInt(body.score, 0, 999999999, 0);
  const mode = String(body.mode || "").slice(0, 16);
  const gid = await ghostGid(playerId);
  if (!GHOST_REPLAY_MODES.includes(mode)) return errorResponse(400, "modeが不正です");
  if (score <= 0) return jsonResponse({ ok: true, saved: false, gid, score: 0 });
  const durationMs = clampInt(body.durationMs, 0, 600000, 0);
  const timeline = [];
  if (Array.isArray(body.timeline)) {
    for (const p of body.timeline.slice(0, 48)) {
      if (!Array.isArray(p)) continue;
      const t = clampInt(p[0], 0, 600000, 0);
      const s = clampInt(p[1], 0, 999999999, 0);
      if (timeline.length && t < timeline[timeline.length - 1][0]) continue;
      timeline.push([t, s]);
    }
  }
  if (timeline.length < 2) return errorResponse(400, "タイムラインが不正です");
  const events = [];
  if (Array.isArray(body.events)) {
    for (const e of body.events.slice(0, 120)) {
      if (!Array.isArray(e)) continue;
      events.push([clampInt(e[0], 0, 600000, 0), clampInt(e[1], 0, 20, 0), clampInt(e[2], 0, 999, 0)]);
    }
  }
  const frames = [];
  if (Array.isArray(body.frames)) {
    for (const f of body.frames.slice(0, 24)) {
      if (!Array.isArray(f)) continue;
      const b = String(f[1] || "");
      if (!/^[0-9a-z]{64}$/.test(b)) continue;
      frames.push([clampInt(f[0], 0, 600000, 0), b]);
    }
  }
  const replay = {
    v: 1,
    mode,
    score,
    bestCombo: clampInt(body.bestCombo, 0, 99999, 0),
    durationMs,
    timeline,
    events,
    frames,
  };
  const json = JSON.stringify(replay);
  if (byteLength(json) > GHOST_REPLAY_MAX_BYTES) return errorResponse(413, "リプレイが大きすぎます");
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO ghost_replays (player_id, gid, name, score, mode, replay, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET gid = excluded.gid, name = excluded.name, score = excluded.score, " +
      "mode = excluded.mode, replay = excluded.replay, updated_at = excluded.updated_at"
  )
    .bind(playerId, gid, name, score, mode, json, now)
    .run();
  return jsonResponse({ ok: true, saved: true, gid, score, mode });
}

async function handleGhostList(env, url) {
  await ensureCupTables(env);
  await ensureSheetTables(env);
  const limit = clampInt(url.searchParams.get("limit"), 1, 30, 16);
  const meId = validPlayerId(url.searchParams.get("playerId")) ? url.searchParams.get("playerId") : "";
  const today = jstDateStr();
  const NOT_DEFAULT = notDefaultNameClause(env);
  const rows = (await env.DB.prepare(
    "SELECT r.player_id, r.name, r.weekly_best, r.daily_best, r.daily_date, r.rating, r.level, r.updated_at, " +
      "COALESCE(g.score, 0) AS ghost_score, COALESCE(g.mode, '') AS ghost_mode, COALESCE(g.updated_at, 0) AS ghost_updated, " +
      "LENGTH(COALESCE(g.replay, '')) AS replay_len " +
      "FROM rankings r LEFT JOIN ghost_replays g ON g.player_id = r.player_id " +
      "WHERE " + NOT_DEFAULT + " AND (COALESCE(r.weekly_best, 0) > 0 OR (r.daily_date = ? AND COALESCE(r.daily_best, 0) > 0) OR COALESCE(g.score, 0) > 0) " +
      "ORDER BY r.updated_at DESC LIMIT 200"
  ).bind(today).all()).results || [];
  const players = [];
  for (const r of rows) {
    if (!validPlayerId(r.player_id)) continue;
    if (meId && r.player_id === meId) continue;
    const dailyBest = r.daily_date === today ? (Number(r.daily_best) || 0) : 0;
    const rankScore = Math.max(Number(r.weekly_best) || 0, dailyBest);
    const hasReplay = (Number(r.replay_len) || 0) > 0;
    const ghostScore = Number(r.ghost_score) || 0;
    const score = hasReplay && ghostScore > 0 ? ghostScore : Math.max(rankScore, ghostScore);
    if (score <= 0) continue;
    players.push({
      gid: await ghostGid(r.player_id),
      name: r.name || DEFAULT_NAME,
      score,
      rankScore,
      rating: Number(r.rating) || 1000,
      level: Number(r.level) || 1,
      hasReplay,
      mode: r.ghost_mode || "",
      updatedAt: hasReplay ? (Number(r.ghost_updated) || 0) : (Number(r.updated_at) || 0),
    });
  }
  players.sort((a, b) => (Number(b.hasReplay) - Number(a.hasReplay)) || (b.score - a.score) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return jsonResponse({ ok: true, date: today, players: players.slice(0, limit) });
}

async function handleGhostOpponent(env, url) {
  await ensureCupTables(env);
  await ensureSheetTables(env);
  const gid = String(url.searchParams.get("gid") || "");
  if (!/^g[0-9a-f]{12}$/.test(gid)) return errorResponse(400, "gidが不正です");
  let found = "";
  const gRowDirect = await env.DB.prepare(
    "SELECT player_id, name, score, mode, replay, updated_at FROM ghost_replays WHERE gid = ?"
  ).bind(gid).first();
  if (gRowDirect && validPlayerId(gRowDirect.player_id) && (await ghostGid(gRowDirect.player_id)) === gid) {
    found = gRowDirect.player_id;
  }
  if (!found) {
    const rrows = (await env.DB.prepare("SELECT player_id FROM rankings LIMIT 500").all()).results || [];
    for (const rr of rrows) {
      if (validPlayerId(rr.player_id) && (await ghostGid(rr.player_id)) === gid) { found = rr.player_id; break; }
    }
  }
  if (!found) return errorResponse(404, "ゴーストが見つかりません");
  const rankRow = await env.DB.prepare(
    "SELECT name, weekly_best, daily_best, daily_date, rating, level FROM rankings WHERE player_id = ?"
  ).bind(found).first();
  const gRow = gRowDirect && gRowDirect.player_id === found
    ? gRowDirect
    : await env.DB.prepare("SELECT name, score, mode, replay, updated_at FROM ghost_replays WHERE player_id = ?").bind(found).first();
  let replay = null;
  let replayScore = 0;
  if (gRow && gRow.replay) {
    try {
      const parsed = JSON.parse(gRow.replay);
      if (isPlainObject(parsed) && Array.isArray(parsed.timeline)) {
        replay = parsed;
        replayScore = Number(parsed.score) || 0;
      }
    } catch { replay = null; }
  }
  const today = jstDateStr();
  const dailyBest = rankRow && rankRow.daily_date === today ? (Number(rankRow.daily_best) || 0) : 0;
  const rankScore = rankRow ? Math.max(Number(rankRow.weekly_best) || 0, dailyBest) : 0;
  const name = (rankRow && rankRow.name) || (gRow && gRow.name) || DEFAULT_NAME;
  return jsonResponse({
    ok: true,
    gid,
    name,
    score: replay ? replayScore : Math.max(rankScore, Number(gRow && gRow.score) || 0),
    rankScore,
    rating: Number((rankRow && rankRow.rating) || 1000),
    level: Number((rankRow && rankRow.level) || 1),
    hasReplay: !!replay,
    mode: replay ? (replay.mode || (gRow && gRow.mode) || "") : ((gRow && gRow.mode) || ""),
    replayScore,
    replay,
  });
}

// 引換コードの報酬文字列を配列へ（JSON配列 / {"coin":100} / "coin:100;gem:5;skin:skin_gold;item:item_revive_feather:2"）
function parseRewards(raw) {
  const out = [];
  const pushObj = (o) => {
    if (!isPlainObject(o)) return;
    const kind = String(o.kind || o.type || "").toLowerCase();
    if (kind) {
      const r = { kind };
      if (o.id != null) r.id = String(o.id);
      if (o.amount != null) r.amount = clampInt(o.amount, 0, 1000000, 0);
      out.push(r);
      return;
    }
    if (o.coin != null) out.push({ kind: "coin", amount: clampInt(o.coin, 0, 100000000, 0) });
    if (o.gem != null) out.push({ kind: "gem", amount: clampInt(o.gem, 0, 1000000, 0) });
  };
  const text = String(raw == null ? "" : raw).trim();
  if (!text) return out;
  if (text[0] === "[" || text[0] === "{") {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) parsed.forEach(pushObj);
      else pushObj(parsed);
      return out;
    } catch {
      /* 文字列形式へフォールバック */
    }
  }
  for (const part of text.split(/[;,\n]+/)) {
    const t = part.trim();
    if (!t) continue;
    const seg = t.split(":").map((x) => x.trim());
    const kind = (seg[0] || "").toLowerCase();
    if (!kind) continue;
    if (kind === "coin" || kind === "gem") out.push({ kind, amount: clampInt(seg[1], 0, 100000000, 0) });
    else {
      const r = { kind, id: seg[1] || "" };
      if (seg[2] != null && seg[2] !== "") r.amount = clampInt(seg[2], 0, 1000, 1);
      out.push(r);
    }
  }
  return out;
}

async function fetchWithTimeout(url, options, ms) {
  const ctrl = (typeof AbortController !== "undefined") ? new AbortController() : null;
  let timer = null;
  if (ctrl) timer = setTimeout(() => { try { ctrl.abort(); } catch { /* noop */ } }, ms);
  try {
    return await fetch(url, ctrl ? { ...options, signal: ctrl.signal } : options);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// シート管理の引換コードを GAS 側（/api/redeem・スプレッドシート判定）へ問い合わせる。
//   { handled: true, status, body } … シート側の判定結果をそのまま返す
//   { handled: false } … シートに無い / GAS に届かない → D1 の予備コードへフォールバック
async function redeemViaGasSheet(playerId, code) {
  try {
    const res = await fetchWithTimeout(GAS_EXEC_URL, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        method: "POST",
        path: "/api/redeem",
        body: { playerId, code, fromCloudflare: true },
      }),
      redirect: "follow",
    }, GAS_REDEEM_TIMEOUT_MS);
    const text = await res.text();
    let envelope = null;
    try { envelope = JSON.parse(text); } catch { envelope = null; }
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return { handled: false };
    if (typeof envelope.status !== "number" || !envelope.body || typeof envelope.body !== "object") return { handled: false };
    if (envelope.status === 200 && envelope.body.ok === true) {
      return { handled: true, status: 200, body: envelope.body };
    }
    // シートに無い(404)・GAS側の一時エラー(5xx) → D1 の予備コードを試す。
    // それ以外（403 無効・409 使用済み・400 期限切れ等）はシート側の確定判定として返す。
    if (envelope.status === 404 || envelope.status >= 500) return { handled: false };
    return { handled: true, status: envelope.status, body: envelope.body };
  } catch {
    return { handled: false };
  }
}

async function handleRedeem(env, request) {
  await ensureSheetTables(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const code = String(body.code == null ? "" : body.code).trim().toUpperCase();
  if (!code || code.length > 64) return errorResponse(400, "コードを入力してね");
  /* v34: スプレッドシート管理のコードを優先して判定（GASへ問い合わせ）。
     d1Only は GAS からのフォールバック呼び出し（ループ防止のため D1 だけを見る）。 */
  if (body.d1Only !== true) {
    const sheet = await redeemViaGasSheet(playerId, code);
    if (sheet.handled) {
      if (sheet.status === 200) return jsonResponse({ ...sheet.body, source: "sheet" });
      return jsonResponse(sheet.body, sheet.status);
    }
  }
  const row = await env.DB.prepare(
    "SELECT code, enabled, rewards, start_at, end_at, max_uses, per_player_limit, allowed_ids, note FROM redeem_codes WHERE UPPER(code) = ?"
  )
    .bind(code)
    .first();
  if (!row) return errorResponse(404, "そのコードは見つかりません");
  if (!Number(row.enabled)) return errorResponse(403, "このコードは今は使えないよ");
  const now = Date.now();
  if (Number(row.start_at) > 0 && now < Number(row.start_at)) return errorResponse(400, "このコードはまだ使えないよ");
  if (Number(row.end_at) > 0 && now > Number(row.end_at)) return errorResponse(400, "このコードは期限切れだよ");
  const allowed = String(row.allowed_ids || "")
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  if (allowed.length && allowed.indexOf(playerId) < 0) return errorResponse(403, "このコードは対象のプレイヤーだけが使えるよ");
  const maxUses = Number(row.max_uses) || 0;
  const perLimit = Number(row.per_player_limit);
  const limitN = Number.isFinite(perLimit) && perLimit >= 0 ? perLimit : 1;
  // 件数チェックと記録を1つの文で行う。同時リクエストでも上限を超えられない。
  // （0 は無制限。コードは大文字で記録されるので完全一致で索引が使える）
  const ins = await env.DB.prepare(
    "INSERT INTO redeem_logs (code, player_id, used_at) SELECT ?, ?, ? WHERE " +
      "(? <= 0 OR (SELECT COUNT(*) FROM redeem_logs WHERE code = ?) < ?) AND " +
      "(? <= 0 OR (SELECT COUNT(*) FROM redeem_logs WHERE code = ? AND player_id = ?) < ?)"
  )
    .bind(code, playerId, now, maxUses, code, maxUses, limitN, code, playerId, limitN)
    .run();
  if (changesOf(ins) < 1) {
    // どちらに当たったかだけ調べ直して理由を返す
    if (limitN > 0) {
      const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM redeem_logs WHERE code = ? AND player_id = ?")
        .bind(code, playerId).first();
      if (Number(mine && mine.n) >= limitN) return errorResponse(409, "このコードはもう使ったよ");
    }
    return errorResponse(409, "先着人数に達したよ");
  }
  return jsonResponse({ ok: true, code, rewards: parseRewards(row.rewards), note: row.note || "" });
}

async function handleReview(env, request) {
  await ensureSheetTables(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 24) : "";
  const starN = Number(body.stars);
  if (!Number.isFinite(starN) || Math.floor(starN) !== starN || starN < 1 || starN > 5) {
    return errorResponse(400, "星を1〜5から選んでね");
  }
  const reason = typeof body.reason === "string" ? String(body.reason).trim().slice(0, 300) : "";
  const now = Date.now();
  const today = jstDateStr(now);
  const REVIEW_DAILY_LIMIT = 3;
  const REVIEW_COIN = 500;
  // 回数を原子的に増やす。同時リクエストでも1日3回を超えられない。
  const counted = await env.DB.prepare(
    "INSERT INTO review_logs (player_id, date, count) VALUES (?, ?, 1) " +
      "ON CONFLICT(player_id, date) DO UPDATE SET count = review_logs.count + 1 " +
      "WHERE review_logs.count < ? RETURNING count"
  )
    .bind(playerId, today, REVIEW_DAILY_LIMIT)
    .first();
  if (!counted) {
    const row = await env.DB.prepare("SELECT count FROM review_logs WHERE player_id = ? AND date = ?")
      .bind(playerId, today)
      .first();
    return jsonResponse({
      ok: true,
      coinAwarded: 0,
      count: row ? Number(row.count) || REVIEW_DAILY_LIMIT : REVIEW_DAILY_LIMIT,
      remaining: 0,
      message: "今日はもう3回送ったよ。また明日ね",
    });
  }
  const nextCount = Number(counted.count) || 1;
  // レビュー本文は最新1件を残す（見返せるように）
  await env.DB.prepare(
    "INSERT INTO reviews (player_id, name, stars, reason, coin_awarded, gem_awarded, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?) " +
      "ON CONFLICT(player_id) DO UPDATE SET name = excluded.name, stars = excluded.stars, reason = excluded.reason, " +
      "coin_awarded = reviews.coin_awarded + excluded.coin_awarded, updated_at = excluded.updated_at"
  )
    .bind(playerId, name, starN, reason, REVIEW_COIN, now)
    .run();
  return jsonResponse({
    ok: true,
    coinAwarded: REVIEW_COIN,
    stars: starN,
    count: nextCount,
    remaining: Math.max(0, REVIEW_DAILY_LIMIT - nextCount),
  });
}

/* ------------------------------------------------------------- name check
   名前の重複禁止（要件7）。profiles と rankings の両方を見て、
   すでにほかの人が使っている名前は使えないようにする。 */
async function handleNameCheck(env, url) {
  await ensureSheetTables(env);
  await ensureProfileSchema(env);
  const raw = url.searchParams.get("name") || "";
  const playerId = url.searchParams.get("playerId") || "";
  const name = String(raw).trim();
  if (!name) return jsonResponse({ ok: true, available: false, reason: "名前を入力してね" });
  if (name.length > 12) return jsonResponse({ ok: true, available: false, reason: "12文字までだよ" });
  if (name === DEFAULT_NAME) return jsonResponse({ ok: true, available: false, reason: "「プレイヤー」以外の名前にしてね" });
  const lower = normalizeName(name);
  const st = schemaState(env);
  let taken = false;
  if (st.rankingsNameLower && st.profileNameLower) {
    // name_lower 索引で引く（全件スキャンなし。501人目以降の漏れも無い）
    const [claims, rankingRows, profileRows] = await dbBatchAll(env, [
      env.DB.prepare("SELECT player_id FROM name_claims WHERE name_lower = ? AND player_id <> ? LIMIT 1")
        .bind(lower, playerId),
      env.DB.prepare("SELECT player_id FROM rankings WHERE name_lower = ? AND player_id <> ? LIMIT 1")
        .bind(lower, playerId),
      env.DB.prepare("SELECT player_id FROM profiles WHERE name_lower = ? AND player_id <> ? LIMIT 1")
        .bind(lower, playerId),
    ]);
    taken = claims.length > 0 || rankingRows.length > 0 || profileRows.length > 0;
  } else {
    // name_lower 列を足せなかった環境向けのフォールバック（上限なしで全件見る）
    try {
      const rows = await env.DB.prepare("SELECT player_id, name FROM rankings").all();
      for (const r of rows.results || []) {
        if (String(r.player_id) === String(playerId)) continue;
        if (normalizeName(r.name) === lower) { taken = true; break; }
      }
    } catch { /* ランキングが無くても続ける */ }
    if (!taken) {
      try {
        const res = await env.DB.prepare("SELECT player_id, data FROM profiles").all();
        for (const r of res.results || []) {
          if (String(r.player_id) === String(playerId)) continue;
          let nm = "";
          try { nm = String((JSON.parse(r.data) || {}).name || ""); } catch { nm = ""; }
          if (nm.trim() !== "" && normalizeName(nm) === lower) { taken = true; break; }
        }
      } catch { /* profiles未作成でも続ける */ }
    }
  }
  return jsonResponse({ ok: true, available: !taken, reason: taken ? "その名前はほかの人が使っているよ。別の名前にしてね" : "" });
}

// ------------------------------------------------------------------ rooms

function makePlayer(playerId, name, stats, now, card) {
  return {
    id: playerId,
    name,
    card: card || null,
    board: new Array(64).fill(0),
    score: 0,
    combo: 0,
    pendingJunk: 0,
    junkCut: stats.junkCut,
    ready: false,
    startAckAt: 0, // 対戦画面に入った合図（両者そろったら開始時刻を確定する）
    lastSeq: 0,
    appliedSeqs: [],
    lastUpdateSeq: 0,
    sessionId: null,
    lastActionAt: 0,
    connectedAt: now,
    lastSeen: now,
    lastMoveAt: now,
  };
}

function makeRoomState(roomId, code, mode, host, now, gameMode) {
  return {
    roomId,
    code,
    mode,
    gameMode: gameMode || "solo",
    status: "waiting",
    round: 1,
    winner: null,
    startAt: null,
    startConfirmed: false, // 両者 ack で開始時刻が確定したか（false の間 startAt は仮時刻）
    version: 1,
    updatedAt: now,
    players: { host, guest: null },
    spectators: [],
  };
}

async function ensureRooms(env) {
  const st = schemaState(env);
  if (st.rooms) return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS rooms (room_id TEXT PRIMARY KEY, code TEXT UNIQUE, mode TEXT NOT NULL, " +
      "kind TEXT NOT NULL, status TEXT NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL)"
  ).run();
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rooms_match ON rooms(mode, kind, status, updated_at)");
  // 0006: TTL掃除用（updated_at 単独）
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rooms_updated ON rooms(updated_at)");
  st.rooms = true;
}

/* v37: 再戦招待の受信箱（プレイヤーごとに最新の招待を保持し、相手がホームや結果画面にいても受け取れる） */
async function ensureRematchTables(env) {
  const st = schemaState(env);
  if (st.rematch) return;
  await env.DB.prepare(
    "CREATE TABLE IF NOT EXISTS rematch_invites (id TEXT PRIMARY KEY, to_player_id TEXT NOT NULL, " +
      "from_player_id TEXT NOT NULL, from_name TEXT NOT NULL DEFAULT '', room_id TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', " +
      "mode TEXT NOT NULL DEFAULT 'normal', created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending')"
  ).run();
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rematch_to ON rematch_invites(to_player_id, status, expires_at)");
  await tryExec(env, "CREATE INDEX IF NOT EXISTS idx_rematch_room ON rematch_invites(room_id, status)");
  st.rematch = true;
}

/* 対戦相手宛てに再戦招待を保存する。同じ部屋・同じラウンド・同じ送り主なら同じIDで上書き（再送に強い）。 */
async function putRematchInvite(env, state, fromRole, toRole, now) {
  const me = state && state.players ? state.players[fromRole] : null;
  const opp = state && state.players ? state.players[toRole] : null;
  if (!me || !opp || !me.id || !opp.id) return null;
  await ensureRematchTables(env);
  const id = "ri-" + String(state.roomId || "").slice(0, 48) + "-" + (Number(state.round) || 1) + "-" + String(me.id).slice(0, 32);
  const expiresAt = now + REMATCH_INVITE_TTL_MS;
  await env.DB.prepare(
    "INSERT INTO rematch_invites (id, to_player_id, from_player_id, from_name, room_id, code, mode, created_at, expires_at, status) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending') " +
      "ON CONFLICT(id) DO UPDATE SET to_player_id = excluded.to_player_id, from_player_id = excluded.from_player_id, " +
      "from_name = excluded.from_name, room_id = excluded.room_id, code = excluded.code, mode = excluded.mode, " +
      "created_at = excluded.created_at, expires_at = excluded.expires_at, status = 'pending'"
  )
    .bind(
      id,
      opp.id,
      me.id,
      String(me.name || DEFAULT_NAME).slice(0, 24),
      state.roomId,
      String(state.code || "").slice(0, 12),
      state.mode || "normal",
      now,
      expiresAt
    )
    .run();
  return { id, expiresAt };
}

async function clearRematchInvitesForRoom(env, roomId) {
  await ensureRematchTables(env);
  await env.DB.prepare("UPDATE rematch_invites SET status = 'done' WHERE room_id = ? AND status = 'pending'").bind(roomId).run();
}

// 応答用にルーム状態を整える。playerId は含めない（相手・観戦者に知られると
// プロフィール上書きに使えるため）。id は役割名に置き換え、surrenderedBy も
// 役割名にするので、クライアントの surrenderedBy === opp.id 判定はそのまま動く。
function publicState(state) {
  if (!state || typeof state !== "object") return state;
  let out;
  try {
    out = JSON.parse(JSON.stringify(state));
  } catch {
    return state;
  }
  const idToRole = {};
  for (const role of ["host", "guest"]) {
    const p = out.players && out.players[role];
    if (!p) continue;
    if (p.id) idToRole[p.id] = role;
    p.id = role;
    p.role = role;
    delete p.sessionId;
    delete p.appliedSeqs;
    /* v45: オンライン通信の軽量化。盤面データ（64/256マス）はポーリング応答に含めない。
       相手盤面のミニ表示は全対戦で廃止し、自分の盤面復帰は端末側の退避データを使う。 */
    delete p.board;
  }
  if (out.surrenderedBy) out.surrenderedBy = idToRole[out.surrenderedBy] || null;
  if (Array.isArray(out.spectators)) {
    out.spectators = out.spectators.map((s) => ({ name: s.name || DEFAULT_NAME, joinedAt: s.joinedAt || 0 }));
    out.spectatorCount = out.spectators.length;
  } else {
    out.spectators = [];
    out.spectatorCount = 0;
  }
  return out;
}

async function insertRoom(env, state, kind, now) {
  await env.DB.prepare(
    "INSERT INTO rooms (room_id, code, mode, kind, status, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      state.roomId,
      state.code,
      state.mode,
      kind,
      state.status,
      JSON.stringify(state),
      now
    )
    .run();
}

async function getRoomRow(env, roomId) {
  return env.DB.prepare(
    "SELECT room_id, code, mode, kind, status, state, updated_at FROM rooms WHERE room_id = ?"
  )
    .bind(roomId)
    .first();
}

function isExpired(row, now) {
  return now - row.updated_at > ROOM_TTL_MS;
}

async function deleteRoom(env, roomId) {
  await env.DB.prepare("DELETE FROM rooms WHERE room_id = ?")
    .bind(roomId)
    .run();
}

function changesOf(result) {
  if (!result) return 0;
  if (result.meta && typeof result.meta.changes === "number") {
    return result.meta.changes;
  }
  if (typeof result.changes === "number") return result.changes;
  return 1;
}

// ルーム状態の楽観ロック更新。
// mutator(state, row) は次のいずれかを返す:
//   { kind: "apply", value }  … state を書き換えたので保存する（version が上がる）
//   { kind: "touch", value }  … lastSeen 等だけ保存する（version は上げない）
//   { kind: "noop",  value }  … 保存せず現在stateを返す
//   { kind: "delete", value } … ルーム行を削除する
//   { kind: "error", status, error }
// 条件付きUPDATEが競合したら最新stateを読み直して mutator を再実行する
// （同時攻撃が両方適用され、二重適用も起きない）。
async function mutateRoom(env, roomId, mutator) {
  for (let attempt = 0; attempt < MAX_MUTATION_ATTEMPTS; attempt++) {
    const row = await getRoomRow(env, roomId);
    if (!row) return { kind: "error", status: 404, error: "ルームが見つかりません" };
    const now = Date.now();
    if (isExpired(row, now)) {
      await deleteRoom(env, roomId);
      return { kind: "error", status: 404, error: "ルームの期限が切れました" };
    }
    let state;
    try {
      state = JSON.parse(row.state);
    } catch {
      return { kind: "error", status: 500, error: "ルームデータが壊れています" };
    }
    const result = mutator(state, row, now);
    if (result.kind === "error" || result.kind === "noop") {
      return { ...result, state };
    }
    if (result.kind !== "touch") state.version = (state.version || 0) + 1;
    state.updatedAt = now;
    if (result.kind === "delete") {
      const del = await env.DB.prepare(
        "DELETE FROM rooms WHERE room_id = ? AND updated_at = ? AND state = ?"
      )
        .bind(roomId, row.updated_at, row.state)
        .run();
      if (changesOf(del) === 0) continue; // 競合 → 読み直し
      return { ...result, state };
    }
    const upd = await env.DB.prepare(
      "UPDATE rooms SET state = ?, status = ?, updated_at = ? WHERE room_id = ? AND updated_at = ? AND state = ?"
    )
      .bind(JSON.stringify(state), state.status, now, roomId, row.updated_at, row.state)
      .run();
    if (changesOf(upd) === 0) continue; // 競合 → 読み直して再適用
    return { ...result, state };
  }
  return { kind: "error", status: 409, error: "競合しました。もう一度お試しください" };
}

function roleOf(state, playerId) {
  if (state.players.host && state.players.host.id === playerId) return "host";
  if (state.players.guest && state.players.guest.id === playerId) return "guest";
  return null;
}

function spectatorOf(state, playerId) {
  if (!Array.isArray(state.spectators)) return null;
  return state.spectators.find((s) => s && s.id === playerId) || null;
}

// 無通信の観戦者を落とす。落としたら true。
function pruneSpectators(state, now, keepPlayerId) {
  if (!Array.isArray(state.spectators)) {
    state.spectators = [];
    return false;
  }
  const before = state.spectators.length;
  state.spectators = state.spectators.filter(
    (s) => s && (s.id === keepPlayerId || now - (Number(s.lastSeen) || 0) <= SPECTATOR_STALE_MS)
  );
  return state.spectators.length !== before;
}

// 降参・切断・放置で終了した試合か（勝った側に報酬を出さない判定に使う）
function endedByForfeit(state) {
  return !!(state && state.surrenderedBy);
}

// 試合を降参で終了させる（winnerRole が勝ち、surrenderedBy が降参した側）
function finishByForfeit(state, winnerRole, loserRole, reason) {
  state.status = "finished";
  state.finishedAt = Date.now();
  state.winner = winnerRole;
  state.endReason = reason;
  state.surrenderedBy = state.players[loserRole] ? state.players[loserRole].id : null;
  if (state.players[loserRole]) state.players[loserRole].ready = false;
}

// 試合後の「相手が退出した」印を付ける（再戦待ちで固まらないため）
function markClosed(state, role, reason, now) {
  if (!state || state.closedBy) return false;
  state.closedBy = role;
  state.closedReason = reason;
  state.closedAt = now;
  return true;
}

// ポーリング/アクション時に見る自動終了（v21）。
// 方針: 自分が回線切れ・再読み込みをしても、相手が残っている限り試合は消さない。
// 終了するのは「降参/退出が明示されたとき」と「両者が長くいなくなったとき」だけ。
function checkForfeit(state, now, viewerRole) {
  const opponentRole = viewerRole === "host" ? "guest" : "host";
  const opponentForCheck = state.players ? state.players[opponentRole] : null;
  const meForCheck = state.players ? state.players[viewerRole] : null;
  /* v37: 試合終了後は、相手が結果画面のままでもホームや別の画面に戻っていても再戦の招待を待てるように、
     無通信だけで部屋を閉じない（明示的な leave と 30分の部屋TTLに任せる）。 */
  if (state.status === "finished") return false;
  if (state.status !== "playing") return false;
  if (!meForCheck || !opponentForCheck) return false;
  /* 両者が完全にいなくなった（10分以上どちらのポーリングも無い）ときだけ終了 */
  const meSeen = Number(meForCheck.lastSeen || meForCheck.connectedAt || 0);
  const oppSeen = Number(opponentForCheck.lastSeen || opponentForCheck.connectedAt || 0);
  const bothGoneMs = BOTH_GONE_MS;
  if (now - meSeen >= bothGoneMs && now - oppSeen >= bothGoneMs) {
    finishByForfeit(state, null, viewerRole, "abandoned");
    return true;
  }
  /* 切断・無操作では降参にしない（相手が残っている限り待つ）。
     一時的な回線切れやリロードから何度でも復帰できる。 */
  return false;
}

async function handleRoomCreate(env, request) {
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name);
  const mode = validMode(body.mode);
  const gameMode = validGameMode(body.gameMode);
  const stats = playerStats(mode, body);
  const now = Date.now();

  for (let attempt = 0; attempt < 10; attempt++) {
    const code = randomString(6);
    const roomId = newRoomId();
    const state = makeRoomState(
      roomId,
      code,
      mode,
      makePlayer(playerId, name, stats, now, sanitizeCard(body.card)),
      now,
      gameMode
    );
    try {
      await insertRoom(env, state, "code", now);
      return roomResponse({ ok: true, roomId, code, role: "host", state });
    } catch (e) {
      // code 衝突なら別コードで再試行
      const clash = await env.DB.prepare(
        "SELECT room_id FROM rooms WHERE code = ?"
      )
        .bind(code)
        .first();
      if (!clash && attempt === 9) throw e;
      if (!clash) continue;
    }
  }
  return errorResponse(409, "ルーム作成に失敗しました。もう一度お試しください");
}

// マッチ成立（初戦・再戦共通）: 仮の開始時刻だけ置き、両者の startAck を待つ。
// 参加側だけが即座に開始時刻を知って先行する非対称をなくすため、確定は
// 「両者が対戦画面に入った」あとに行う。ack がそろわなければ仮時刻で始まる。
function armMatchStart(state, now) {
  state.startConfirmed = false;
  state.startAt = now + MATCH_START_DELAY_MS;
  for (const role of ["host", "guest"]) {
    const p = state.players[role];
    if (!p) continue;
    p.startAckAt = 0;
    p.lastSeen = now;
    p.lastMoveAt = now;
  }
}

// 両者の startAck がそろったら開始時刻を確定する。確定したら true。
function maybeConfirmMatchStart(state, now) {
  if (state.status !== "playing" || state.startConfirmed) return false;
  const host = state.players.host;
  const guest = state.players.guest;
  if (!host || !guest) return false;
  if (!(Number(host.startAckAt) > 0) || !(Number(guest.startAckAt) > 0)) return false;
  state.startConfirmed = true;
  state.startAt = now + MATCH_START_LEAD_MS;
  host.lastSeen = now;
  guest.lastSeen = now;
  host.lastMoveAt = now;
  guest.lastMoveAt = now;
  return true;
}

// 待機中ルームに guest として入る（join / random 共通）
async function joinRoomAsGuest(env, roomId, playerId, name, body) {
  return mutateRoom(env, roomId, (state, row, now) => {
    if (state.players.host && state.players.host.id === playerId) {
      return { kind: "error", status: 409, error: "自分のルームには参加できません" };
    }
    if (state.players.guest && state.players.guest.id === playerId) {
      return { kind: "noop", value: { role: "guest" } }; // 再送は冪等に成功扱い
    }
    if (state.status !== "waiting" || state.players.guest) {
      return { kind: "error", status: 409, error: "このルームは満員か終了しています" };
    }
    const stats = playerStats(state.mode, body);
    if (Array.isArray(state.spectators)) {
      state.spectators = state.spectators.filter((s) => !s || s.id !== playerId);
    }
    state.players.guest = makePlayer(playerId, name, stats, now, sanitizeCard(body.card));
    state.status = "playing";
    // 開始時刻はまだ確定しない（ホストはポーリングで知るため、ここで確定すると
    // join 応答を即受け取る参加側が先行する）。両者の startAck で確定する。
    armMatchStart(state, now);
    return { kind: "apply", value: { role: "guest" } };
  });
}

async function handleRoomJoin(env, request) {
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name);
  if (typeof body.code !== "string") {
    return errorResponse(400, "codeが不正です");
  }
  const code = body.code.trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) {
    return errorResponse(400, "codeが不正です");
  }
  const row = await env.DB.prepare(
    "SELECT room_id, code, mode, kind, status, state, updated_at FROM rooms WHERE code = ?"
  )
    .bind(code)
    .first();
  if (!row) return errorResponse(404, "ルームが見つかりません");
  // 観戦として入る（フレンドコードは対戦参加と観戦の両方に使える）
  if (body.spectate === true) {
    return joinRoomAsSpectator(env, row.room_id, code, playerId, name);
  }
  const result = await joinRoomAsGuest(env, row.room_id, playerId, name, body);
  if (result.kind === "error") return errorResponse(result.status, result.error);
  return roomResponse({
    ok: true,
    roomId: row.room_id,
    code,
    role: "guest",
    state: result.state,
  });
}

// 観戦者として入る。対戦者本人ならその役割をそのまま返す。
async function joinRoomAsSpectator(env, roomId, code, playerId, name) {
  const result = await mutateRoom(env, roomId, (state, row, now) => {
    const role = roleOf(state, playerId);
    if (role) return { kind: "noop", value: { role } };
    pruneSpectators(state, now, playerId);
    const existing = spectatorOf(state, playerId);
    if (existing) {
      existing.name = name;
      existing.lastSeen = now;
      return { kind: "touch", value: { role: "spectator" } };
    }
    if ((state.spectators || []).length >= SPECTATOR_MAX) {
      return { kind: "error", status: 409, error: "観戦者がいっぱいだよ" };
    }
    state.spectators.push({ id: playerId, name, joinedAt: now, lastSeen: now });
    return { kind: "apply", value: { role: "spectator" } };
  });
  if (result.kind === "error") return errorResponse(result.status, result.error);
  return roomResponse({
    ok: true,
    roomId,
    code: code || null,
    role: result.value.role,
    spectatorCount: (result.state.spectators || []).length,
    state: result.state,
  });
}

async function handleRoomSpectate(env, request) {
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name);
  if (typeof body.code === "string" && body.code.trim()) {
    const code = body.code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) return errorResponse(400, "codeが不正です");
    const row = await env.DB.prepare("SELECT room_id FROM rooms WHERE code = ?").bind(code).first();
    if (!row) return errorResponse(404, "ルームが見つかりません");
    return joinRoomAsSpectator(env, row.room_id, code, playerId, name);
  }
  const roomId = requireRoomId(body);
  return joinRoomAsSpectator(env, roomId, null, playerId, name);
}

// フレンドコードの部屋を覗く（参加・観戦の前に相手と状態を確認するため）。
// playerId や roomId は返さない。
async function handleRoomByCode(env, url) {
  await ensureRooms(env);
  const code = String(url.searchParams.get("code") || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{6}$/.test(code)) return errorResponse(400, "codeが不正です");
  const row = await env.DB.prepare(
    "SELECT room_id, code, mode, status, state, updated_at FROM rooms WHERE code = ?"
  )
    .bind(code)
    .first();
  if (!row) return errorResponse(404, "ルームが見つかりません");
  const now = Date.now();
  if (isExpired(row, now)) {
    await deleteRoom(env, row.room_id);
    return errorResponse(404, "ルームが見つかりません");
  }
  let state = null;
  try { state = JSON.parse(row.state); } catch { state = null; }
  if (!state) return errorResponse(500, "ルームデータが壊れています");
  const spectators = Array.isArray(state.spectators) ? state.spectators : [];
  return roomResponse({
    ok: true,
    exists: true,
    code,
    mode: state.mode || row.mode,
    gameMode: gameModeOfState(state),
    status: state.status || row.status,
    round: state.round || 1,
    hostName: state.players && state.players.host ? state.players.host.name : null,
    guestName: state.players && state.players.guest ? state.players.guest.name : null,
    spectatorCount: spectators.filter((s) => s && now - (Number(s.lastSeen) || 0) <= SPECTATOR_STALE_MS).length,
    joinable: state.status === "waiting" && !(state.players && state.players.guest),
    spectatable: spectators.length < SPECTATOR_MAX,
  });
}

async function handleRoomRandom(env, request) {
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name);
  const mode = validMode(body.mode);
  const gameMode = validGameMode(body.gameMode);
  const now = Date.now();
  const cutoff = now - ROOM_TTL_MS;

  // 失効ルームの掃除
  await env.DB.prepare("DELETE FROM rooms WHERE updated_at < ?")
    .bind(cutoff)
    .run();

  // 同modeの待機中ランダムルームを探す（gachi / normal は混ざらない）。
  // v43: gameMode は state.JSON 内に保存しているので、mode(human vs gachi) で絞った候補を
  // ここで gameMode 完全一致のみに絞る（未指定の旧ルームは solo 扱い＝後方互換）。
  const { results } = await env.DB.prepare(
    "SELECT room_id, code, mode, kind, status, state, updated_at FROM rooms " +
      "WHERE mode = ? AND kind = 'random' AND status = 'waiting' AND updated_at >= ? " +
      "ORDER BY updated_at ASC LIMIT 100"
  )
    .bind(mode, cutoff)
    .all();
  const candidates = [];
  for (const row of results || []) {
    let state;
    try {
      state = JSON.parse(row.state);
    } catch {
      continue;
    }
    if (gameModeOfState(state) !== gameMode) continue;
    candidates.push({ row, state });
  }

  // 自分がホストの待機ルームがあればそれを返す（再送対策）
  for (const c of candidates) {
    if (c.state.players.host && c.state.players.host.id === playerId) {
      return roomResponse({
        ok: true,
        roomId: c.row.room_id,
        code: null,
        role: "host",
        state: c.state,
      });
    }
  }

  // 他人の待機ルームに参加を試みる（gameMode が一致する候補のみ）
  for (const c of candidates) {
    const result = await joinRoomAsGuest(env, c.row.room_id, playerId, name, body);
    if (result.kind !== "error") {
      return roomResponse({
        ok: true,
        roomId: c.row.room_id,
        code: null,
        role: "guest",
        state: result.state,
      });
    }
    // 満員・失効などは次の候補へ
  }

  // 前のモード待ちで残っていた、自分の待機中ランダムルーム（別gameMode）は片付ける
  try {
    const stale = await env.DB.prepare(
      "SELECT room_id, state FROM rooms WHERE kind = 'random' AND status = 'waiting' AND updated_at >= ?"
    )
      .bind(cutoff)
      .all();
    for (const r of stale.results || []) {
      let st = null;
      try { st = JSON.parse(r.state); } catch { continue; }
      if (st && st.players && st.players.host && st.players.host.id === playerId) {
        await deleteRoom(env, r.room_id);
      }
    }
  } catch { /* 掃除の失敗でマッチングは止めない */ }

  // なければ待機ルームを作成（code は null のまま、返さない）
  const stats = playerStats(mode, body);
  const roomId = newRoomId();
  const state = makeRoomState(
    roomId,
    null,
    mode,
    makePlayer(playerId, name, stats, now, sanitizeCard(body.card)),
    now,
    gameMode
  );
  await insertRoom(env, state, "random", now);
  return roomResponse({ ok: true, roomId, code: null, role: "host", state });
}

function requireRoomId(body) {
  if (typeof body.roomId !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(body.roomId)) {
    throw new HttpError(400, "roomIdが不正です");
  }
  return body.roomId;
}

// seq 追跡フィールドの初期化（旧形式の state には無いので補う）。
// appliedSeqs が無い旧 state では lastSeq 以下は適用済みとみなす。
function ensureSeqFields(player) {
  if (!Array.isArray(player.appliedSeqs)) {
    const last = Number(player.lastSeq) || 0;
    player.appliedSeqs = [];
    for (let s = Math.max(1, last - SEQ_WINDOW + 1); s <= last; s++) player.appliedSeqs.push(s);
  }
  if (typeof player.lastUpdateSeq !== "number") player.lastUpdateSeq = Number(player.lastSeq) || 0;
  if (typeof player.lastActionAt !== "number") player.lastActionAt = 0;
  if (player.sessionId === undefined) player.sessionId = null;
}

function resetSeqTracking(player) {
  player.lastSeq = 0;
  player.appliedSeqs = [];
  player.lastUpdateSeq = 0;
}

function validSessionId(v) {
  return typeof v === "string" && v.length >= 8 && v.length <= 128 && /^[A-Za-z0-9._-]+$/.test(v)
    ? v
    : null;
}

async function handleRoomPoll(env, request) {
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const roomId = requireRoomId(body);
  // 変化なし判定用。sinceVersion（別名 since）に前回受け取った state.version を送ると、
  // 変化が無ければ state 本体を返さない。送らない旧クライアントには常にフル state。
  const sinceRaw = body.sinceVersion !== undefined ? body.sinceVersion : body.since;
  const sinceVersion = Number.isInteger(sinceRaw) && sinceRaw >= 0 ? sinceRaw : null;
  const sessionId = validSessionId(body.sessionId);
  // ポーリング自体を「生きている証拠」として lastSeen を更新し、
  // 相手の途絶（切断）や無操作（放置）をここで自動降参として終了させる。
  // lastSeen だけの更新は version を上げず、書き込みも間引く。
  const result = await mutateRoom(env, roomId, (state, row, now) => {
    const role = roleOf(state, playerId);
    const spectator = role ? null : spectatorOf(state, playerId);
    if (!role && !spectator) {
      return { kind: "error", status: 403, error: "このルームの参加者ではありません" };
    }
    const pruned = pruneSpectators(state, now, playerId);
    if (spectator) {
      const touchNeeded = now - (Number(spectator.lastSeen) || 0) >= POLL_TOUCH_MS;
      if (touchNeeded) spectator.lastSeen = now;
      const value = { role: "spectator", yourLastSeq: null };
      if (pruned) return { kind: "apply", value };
      return { kind: touchNeeded ? "touch" : "noop", value };
    }
    const me = state.players[role];
    ensureSeqFields(me);
    let sessionChanged = false;
    if (sessionId && me.sessionId !== sessionId) {
      // 新しいセッション（再読み込み・復帰）: seq を振り直せるよう追跡をリセット
      resetSeqTracking(me);
      me.sessionId = sessionId;
      sessionChanged = true;
    }
    const beforeSig = state.status + "|" + (state.closedBy || "") + "|" + (state.winner || "");
    checkForfeit(state, now, role);
    const afterSig = state.status + "|" + (state.closedBy || "") + "|" + (state.winner || "");
    const meaningful = beforeSig !== afterSig || pruned;
    const touchNeeded = sessionChanged || now - (Number(me.lastSeen) || 0) >= POLL_TOUCH_MS;
    if (meaningful || touchNeeded) me.lastSeen = now;
    const value = { role, yourLastSeq: Number(me.lastSeq) || 0 };
    if (meaningful) return { kind: "apply", value };
    return { kind: touchNeeded ? "touch" : "noop", value };
  });
  if (result.kind === "error") return errorResponse(result.status, result.error);
  const version = Number(result.state.version) || 0;
  const base = {
    ok: true,
    version,
    role: result.value.role,
    yourLastSeq: result.value.yourLastSeq,
  };
  if (sinceVersion !== null && sinceVersion === version && result.kind !== "apply") {
    return roomResponse({ ...base, unchanged: true });
  }
  return roomResponse({ ...base, unchanged: false, state: result.state });
}

// ----------------------------------------------------------- room actions

function validateActionPayload(type, payload) {
  if (payload === undefined || payload === null) payload = {};
  if (!isPlainObject(payload)) throw new HttpError(400, "payloadが不正です");
  if (type === "update") {
    /* v45: 軽量ペイロード対応。score/combo だけの update を受け入れ、board は任意（旧クライアント互換で届いた場合だけ検証して保存）。 */
    const { board, score, combo } = payload;
    if (board !== undefined) {
      if (
        !Array.isArray(board) ||
        (board.length !== 64 && board.length !== 256) /* 64=8x8, 256=巨大盤面16x16 */ ||
        !board.every((c) => Number.isInteger(c) && c >= 0 && c <= 10) /* 1〜9=色, 10=おじゃま(JUNK) */
      ) {
        throw new HttpError(400, "boardが不正です");
      }
    }
    if (board === undefined && score === undefined && combo === undefined) {
      throw new HttpError(400, "updateが空です");
    }
    for (const v of [score, combo]) {
      if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) {
        throw new HttpError(400, "score/comboが不正です");
      }
    }
  } else if (type === "attack") {
    for (const key of ["damage", "junk", "heal"]) {
      const v = payload[key];
      if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) {
        throw new HttpError(400, key + "が不正です");
      }
    }
  } else if (type === "jam") {
    const v = payload.damage;
    if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) {
      throw new HttpError(400, "damageが不正です");
    }
  } else if (type === "consumeJunk") {
    const v = payload.count;
    if (v !== undefined && (typeof v !== "number" || !Number.isFinite(v) || v < 0)) {
      throw new HttpError(400, "countが不正です");
    }
  } else if (type === "ko") {
    /* v43: 時間切れなら "time"（それ以外は undefined で従来どおり stuck） */
    if (payload.reason !== undefined && payload.reason !== "time") {
      throw new HttpError(400, "reasonが不正です");
    }
  }
  return payload;
}

function resetPlayerForRound(player) {
  player.board = new Array(64).fill(0);
  player.score = 0;
  player.combo = 0;
  player.pendingJunk = 0;
  player.ready = false;
  player.startAckAt = 0;
  // lastSeq はラウンドをまたいでも保持（seq単調増加のため）
}

async function handleRoomAction(env, request) {
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const roomId = requireRoomId(body);
  if (!Number.isInteger(body.seq) || body.seq < 0) {
    return errorResponse(400, "seqが不正です");
  }
  if (!ACTION_TYPES.has(body.type)) {
    return errorResponse(400, "typeが不正です");
  }
  const seq = body.seq;
  const type = body.type;
  const payload = validateActionPayload(type, body.payload);
  const sessionId = validSessionId(body.sessionId);

  const result = await mutateRoom(env, roomId, (state, row, now) => {
    const role = roleOf(state, playerId);
    if (!role) {
      const spectator = spectatorOf(state, playerId);
      if (!spectator) {
        return { kind: "error", status: 403, error: "このルームの参加者ではありません" };
      }
      // 観戦者は読み取り専用。退出だけ許可する。
      if (type === "leave") {
        state.spectators = (state.spectators || []).filter((s) => !s || s.id !== playerId);
        return { kind: "apply", value: { applied: true, role: "spectator", yourLastSeq: null } };
      }
      return {
        kind: "error",
        status: 403,
        error: "観戦者は操作できないよ",
        code: "spectator_readonly",
      };
    }
    const me = state.players[role];
    const opponentRole = role === "host" ? "guest" : "host";
    const opponent = state.players[opponentRole];
    ensureSeqFields(me);
    pruneSpectators(state, now, playerId);

    if (sessionId && me.sessionId !== sessionId) {
      // 新しいセッション（再読み込み・復帰）: seq を振り直せるよう追跡をリセット。
      // これが無いと復帰直後のアクションが全部「適用済み」扱いで消えていた。
      resetSeqTracking(me);
      me.sessionId = sessionId;
    } else if (
      !sessionId &&
      seq === 1 &&
      (Number(me.lastSeq) || 0) > 1 &&
      now - (Number(me.lastActionAt) || 0) >= 4000
    ) {
      // sessionId を送らない旧クライアント向けの復帰判定。
      // 再送は数百ms間隔で来るので、4秒以上空いた seq=1 は振り直しとみなす。
      resetSeqTracking(me);
    }

    // 重複・再送は適用しない（順序が逆転して遅れて届いた未適用 seq は適用する）
    if (me.appliedSeqs.indexOf(seq) >= 0) {
      return { kind: "noop", value: { applied: false, duplicate: true, role, yourLastSeq: me.lastSeq } };
    }
    if (seq <= (Number(me.lastSeq) || 0) - SEQ_WINDOW) {
      return { kind: "noop", value: { applied: false, stale: true, role, yourLastSeq: me.lastSeq } };
    }

    const consumeSeq = () => {
      me.lastSeq = Math.max(Number(me.lastSeq) || 0, seq);
      if (me.appliedSeqs.indexOf(seq) < 0) me.appliedSeqs.push(seq);
      me.appliedSeqs = me.appliedSeqs
        .filter((s) => s > me.lastSeq - SEQ_WINDOW)
        .slice(-(SEQ_WINDOW * 2));
      me.connectedAt = now;
      me.lastSeen = now;
      me.lastActionAt = now;
    };
    const countMove = () => { me.lastMoveAt = now; };
    const appliedValue = (extra) => ({ applied: true, role, yourLastSeq: me.lastSeq, ...(extra || {}) });
    const noopValue = (extra) => ({ applied: false, role, yourLastSeq: me.lastSeq, ...(extra || {}) });

    // 相手が切断・放置していたら、この操作の前に試合を終わらせる
    if (checkForfeit(state, now, role)) {
      consumeSeq();
      return { kind: "apply", value: appliedValue({ forfeit: true }) };
    }

    // 同時スタートのサーバー側ゲート: 開始時刻（確定／仮どちらでも）より前は
    // 盤面・攻撃・KO を一切適用しない。時計ズレや旧クライアントで片側が早く
    // 動き出しても、相手に効く形では先行できない。seq だけ消費して捨てる
    // （クライアントは開始後に改めて update を送る）。
    if (
      state.status === "playing" &&
      Number(state.startAt) > now &&
      (type === "update" || type === "attack" || type === "jam" || type === "ko" || type === "consumeJunk")
    ) {
      consumeSeq();
      return { kind: "touch", value: noopValue({ prestart: true }) };
    }

    switch (type) {
      case "startAck": {
        // 対戦画面に入った合図。両者そろったら開始時刻を確定する（冪等）。
        if (state.status !== "playing") {
          return { kind: "noop", value: noopValue() };
        }
        if (!(Number(me.startAckAt) > 0)) me.startAckAt = now;
        const confirmed = maybeConfirmMatchStart(state, now);
        consumeSeq();
        return { kind: "apply", value: appliedValue({ startConfirmed: !!state.startConfirmed, confirmedNow: confirmed }) };
      }
      case "update": {
        if (state.status === "finished") {
          return { kind: "noop", value: noopValue() };
        }
        if (seq <= (Number(me.lastUpdateSeq) || 0)) {
          // 古い盤面で新しい盤面を上書きしない（seq だけ消費して記録する）
          consumeSeq();
          return { kind: "touch", value: noopValue({ stale: true }) };
        }
        me.lastUpdateSeq = seq;
        if (Array.isArray(payload.board)) me.board = payload.board.slice(); /* v45: boardは任意 */
        if (payload.score !== undefined) me.score = clampInt(payload.score, 0, 9999999, 0);
        if (payload.combo !== undefined) me.combo = clampInt(payload.combo, 0, 9999, 0);
        consumeSeq();
        countMove();
        return { kind: "apply", value: appliedValue() };
      }
      case "attack": {
        if (state.status !== "playing" || !opponent) {
          return { kind: "noop", value: noopValue() };
        }
        // HP制は廃止。送るのはおじゃまブロックだけ（相手の盤面をふさぐ）。
        const junk = clampInt(payload.junk, 0, 64, 0);
        const effectiveJunk = Math.max(0, junk - (opponent.junkCut || 0));
        opponent.pendingJunk = (opponent.pendingJunk || 0) + effectiveJunk;
        consumeSeq();
        countMove();
        return { kind: "apply", value: appliedValue() };
      }
      case "jam": {
        if (state.status !== "playing") {
          return { kind: "noop", value: noopValue() };
        }
        consumeSeq();
        countMove();
        return { kind: "apply", value: appliedValue() };
      }
      case "ko": {
        // 盤面にブロックを置けなくなった側の負け（サバイバルルール）
        // v43: タイムアタックの時間切れは payload.reason === "time" で区別する
        if (state.status !== "playing" || !opponent) {
          return { kind: "noop", value: noopValue() };
        }
        state.status = "finished";
        state.finishedAt = now;
        state.winner = opponentRole;
        state.endReason = payload && payload.reason === "time" ? "time" : "stuck";
        state.surrenderedBy = null;
        consumeSeq();
        return { kind: "apply", value: appliedValue() };
      }
      case "win": {
        // v43: 逆転モードの全消しなど、送信側の勝ちが確定したとき
        if (state.status !== "playing" || !opponent) {
          return { kind: "noop", value: noopValue() };
        }
        state.status = "finished";
        state.finishedAt = now;
        state.winner = role;
        state.endReason = "allclear";
        state.surrenderedBy = null;
        consumeSeq();
        return { kind: "apply", value: appliedValue() };
      }
      case "consumeJunk": {
        if (state.status === "finished") {
          return { kind: "noop", value: noopValue() };
        }
        const count = clampInt(payload.count, 0, 64, 0);
        me.pendingJunk = Math.max(0, (me.pendingJunk || 0) - count);
        consumeSeq();
        return { kind: "apply", value: appliedValue() };
      }
      case "surrender": {
        if (state.status === "waiting") {
          state.status = "finished";
          state.winner = null;
          consumeSeq();
          return { kind: "delete", value: appliedValue() };
        }
        if (state.status !== "playing") {
          return { kind: "noop", value: noopValue() };
        }
        finishByForfeit(state, opponentRole, role, "surrender");
        consumeSeq();
        return { kind: "apply", value: appliedValue() };
      }
      case "rematch": {
        if (state.status !== "finished" || !opponent) {
          return { kind: "noop", value: noopValue() };
        }
        me.ready = true;
        consumeSeq();
        if (state.players.host.ready && state.players.guest.ready) {
          state.round = (state.round || 1) + 1;
          resetPlayerForRound(state.players.host);
          resetPlayerForRound(state.players.guest);
          state.status = "playing";
          state.winner = null;
          state.endReason = null;
          state.surrenderedBy = null;
          state.closedBy = null;
          state.closedReason = null;
          state.closedAt = null;
          // 再戦も初戦と同じく、両者が対戦画面に入って ack してから開始時刻を確定
          // （2人目に ready を押した側だけが即知って先行しないように）
          armMatchStart(state, now);
          // 観戦者は次のラウンドもそのまま観戦できる
          pruneSpectators(state, now, playerId);
        }
        return { kind: "apply", value: appliedValue() };
      }
      case "leave": {
        if (state.status === "waiting") {
          state.status = "finished";
          state.winner = null;
          consumeSeq();
          return { kind: "delete", value: appliedValue() };
        }
        if (state.status === "playing") {
          finishByForfeit(state, opponentRole, role, "leave");
          consumeSeq();
          return { kind: "apply", value: appliedValue() };
        }
        // finished 中の leave は再戦待ちを解除し、相手に「退出した」ことを伝える
        me.ready = false;
        markClosed(state, role, "leave", now);
        consumeSeq();
        return { kind: "apply", value: appliedValue() };
      }
      default:
        return { kind: "error", status: 400, error: "typeが不正です" };
    }
  });

  if (result.kind === "error") {
    if (result.code) {
      return jsonResponse({ ok: false, error: result.error, code: result.code }, result.status);
    }
    return errorResponse(result.status, result.error);
  }
  /* v37: 再戦リクエストが成立したら、相手の受信箱へ招待（送り主名・部屋コード・部屋ID）を保存する。
     両者readyで次ラウンドが始まったとき・退出したときは、部屋の未処理招待を片付ける。 */
  if (type === "rematch" || type === "leave") {
    try {
      if (type === "rematch" && result.state && result.state.status === "finished") {
        const myRole = roleOf(result.state, playerId);
        if (myRole) {
          const oppRole = myRole === "host" ? "guest" : "host";
          await putRematchInvite(env, result.state, myRole, oppRole, Date.now());
        }
      } else if (type === "rematch" && result.state && result.state.status === "playing") {
        await clearRematchInvitesForRoom(env, roomId);
      } else if (type === "leave") {
        await clearRematchInvitesForRoom(env, roomId);
      }
    } catch (e) {
      /* 招待の保存に失敗しても対戦の進行は止めない */
    }
  }
  return roomResponse({
    ok: true,
    state: result.state,
    version: Number(result.state.version) || 0,
    applied: !!(result.value && result.value.applied),
    duplicate: !!(result.value && result.value.duplicate),
    stale: !!(result.value && result.value.stale),
    role: result.value ? result.value.role : null,
    yourLastSeq: result.value ? result.value.yourLastSeq : null,
  });
}

// ------------------------------------------------------------ TTL cleanup
// ----------------------------------------------------------- rematch invites (v37)

/* GET /api/rematch/inbox?playerId=xxx — 自分宛ての未処理・有効な再戦招待を1件返す（無ければ null） */
async function handleRematchInbox(env, url) {
  await ensureRematchTables(env);
  await ensureRooms(env);
  const playerId = String(url.searchParams.get("playerId") || "");
  if (!validPlayerId(playerId)) return errorResponse(400, "playerIdが不正です");
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT id, from_player_id, from_name, room_id, code, mode, created_at, expires_at FROM rematch_invites " +
      "WHERE to_player_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at DESC LIMIT 1"
  )
    .bind(playerId, now)
    .first();
  if (!row) return jsonResponse({ ok: true, now, invite: null });
  /* 部屋が消えた・終わっていない招待は返さない（古い招待はここで片付ける） */
  let roomOk = false;
  try {
    const room = await getRoomRow(env, row.room_id);
    if (room && !isExpired(room, now)) {
      const st = JSON.parse(room.state);
      const role = roleOf(st, playerId);
      if (role && st.status === "finished") roomOk = true;
    }
  } catch (e) {
    roomOk = false;
  }
  if (!roomOk) {
    await env.DB.prepare("UPDATE rematch_invites SET status = 'done' WHERE id = ?").bind(row.id).run();
    return jsonResponse({ ok: true, now, invite: null });
  }
  return jsonResponse({
    ok: true,
    now,
    invite: {
      id: row.id,
      fromName: row.from_name || DEFAULT_NAME,
      roomId: row.room_id,
      code: row.code || "",
      mode: row.mode || "normal",
      createdAt: Number(row.created_at) || 0,
      expiresAt: Number(row.expires_at) || 0,
    },
  });
}

/* POST /api/rematch/respond { playerId, inviteId, accept } — 招待を受ける／ことわる。
   受ける場合はルームに入り直して ready にし、招待主も準備完了なら次ラウンドを同時スタートする。 */
async function handleRematchRespond(env, request) {
  await ensureRematchTables(env);
  await ensureRooms(env);
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const inviteId = String(body.inviteId || "").slice(0, 160);
  const accept = body.accept === true;
  const now = Date.now();
  if (!inviteId) return errorResponse(400, "inviteIdが不正です");
  const inv = await env.DB.prepare(
    "SELECT id, to_player_id, from_player_id, from_name, room_id, code, mode, created_at, expires_at, status FROM rematch_invites WHERE id = ?"
  )
    .bind(inviteId)
    .first();
  if (!inv || inv.to_player_id !== playerId) return errorResponse(404, "招待が見つかりませんでした");
  if (inv.status !== "pending" || Number(inv.expires_at) < now) {
    return errorResponse(410, inv.status === "pending" ? "招待の期限が切れました" : "この招待はもう使えません");
  }
  if (!accept) {
    await env.DB.prepare("UPDATE rematch_invites SET status = 'declined' WHERE id = ? AND status = 'pending'").bind(inviteId).run();
    return jsonResponse({ ok: true, accepted: false });
  }
  const result = await mutateRoom(env, inv.room_id, (state, row, t) => {
    const role = roleOf(state, playerId);
    if (!role) return { kind: "error", status: 403, error: "このルームの参加者ではありません" };
    if (state.status === "playing") {
      /* すでに次ラウンドが始まっている（連打・再送）: そのまま現在の状態を返す */
      const meNow = state.players[role];
      if (meNow) meNow.lastSeen = t;
      return { kind: "touch", value: { role, already: true } };
    }
    if (state.status !== "finished") return { kind: "error", status: 409, error: "いまは再戦できません" };
    const me = state.players[role];
    const oppRole = role === "host" ? "guest" : "host";
    const opp = state.players[oppRole];
    ensureSeqFields(me);
    me.ready = true;
    me.lastSeen = t;
    me.connectedAt = t;
    state.closedBy = null;
    state.closedReason = null;
    state.closedAt = null;
    if (opp && opp.ready) {
      state.round = (state.round || 1) + 1;
      resetPlayerForRound(state.players.host);
      resetPlayerForRound(state.players.guest);
      state.status = "playing";
      state.winner = null;
      state.endReason = null;
      state.surrenderedBy = null;
      // 招待を受けた側だけが即知って先行しないよう、開始時刻は両者 ack で確定
      armMatchStart(state, t);
      pruneSpectators(state, t, playerId);
      return { kind: "apply", value: { role, started: true } };
    }
    return { kind: "apply", value: { role, started: false } };
  });
  if (result.kind === "error") {
    if (result.status === 404 || result.status === 403) {
      await env.DB.prepare("UPDATE rematch_invites SET status = 'done' WHERE id = ?").bind(inviteId).run();
    }
    return errorResponse(result.status, result.error);
  }
  await env.DB.prepare("UPDATE rematch_invites SET status = 'accepted' WHERE id = ?").bind(inviteId).run();
  if (result.state.status === "playing") await clearRematchInvitesForRoom(env, inv.room_id);
  const state = publicState(result.state);
  return jsonResponse({
    ok: true,
    accepted: true,
    roomId: inv.room_id,
    role: result.value.role,
    mode: state.mode || inv.mode || "normal",
    started: state.status === "playing",
    state,
    version: Number(result.state.version) || 0,
    serverNow: Date.now(),
  });
}

// 期限切れの掃除。索引（rooms.updated_at / transfer_tickets.expires_at /
// review_logs.date）を使って消す。cron トリガー（scheduled）から定期実行し、
// cron が未設定でも API アクセスついでに間引いて実行する。
// ルーム失効は最終更新から30分（ROOM_TTL_MS）。poll の lastSeen 更新で延びるので、
// 対戦・待機・観戦中は消えず、両者が離れて30分経つと消える。
// （GAS版の CacheService 600秒で部屋が消える挙動とは別物で、こちらは30分で統一）
async function cleanupExpired(env, now = Date.now()) {
  const counts = { rooms: 0, transferTickets: 0, reviewLogs: 0, rematchInvites: 0 };
  const runDelete = async (sql, bindValue) => {
    try {
      const res = await env.DB.prepare(sql).bind(bindValue).run();
      return changesOf(res);
    } catch {
      return 0;
    }
  };
  await ensureRooms(env);
  counts.rooms = await runDelete("DELETE FROM rooms WHERE updated_at < ?", now - ROOM_TTL_MS);
  await ensureTransferTable(env);
  // 消費済みチケットは status 確認用に期限後24時間残す
  counts.transferTickets = await runDelete(
    "DELETE FROM transfer_tickets WHERE expires_at < ?",
    now - 24 * 60 * 60 * 1000
  );
  await ensureSheetTables(env);
  counts.reviewLogs = await runDelete(
    "DELETE FROM review_logs WHERE date < ?",
    jstDateStr(now - 7 * 24 * 3600 * 1000)
  );
  await ensureRematchTables(env);
  counts.rematchInvites = await runDelete("DELETE FROM rematch_invites WHERE expires_at < ?", now - 60 * 60 * 1000);
  return counts;
}

let lastCleanupAt = 0;
function maybeCleanup(env, ctx) {
  const now = Date.now();
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastCleanupAt = now;
  const job = cleanupExpired(env, now).catch(() => { /* 掃除の失敗で本体を止めない */ });
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(job);
}

// ----------------------------------------------------------------- router

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/profile") {
    if (method === "GET") return handleGetProfile(env, request, url);
    if (method === "POST") return handleSaveProfile(env, request);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/transfer/status") {
    if (method === "GET") return handleTransferStatus(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/rankings") {
    if (method === "GET") return handleRankings(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/name-check") {
    if (method === "GET") return handleNameCheck(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/room/by-code") {
    if (method === "GET") return handleRoomByCode(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/rematch/inbox") {
    if (method === "GET") return handleRematchInbox(env, url);
    return errorResponse(405, "Method Not Allowed");
  }
  if (path === "/api/rank-reward") {
    if (method === "GET") return handleRankRewardStatus(env, url);
    if (method === "POST") return handleRankRewardClaim(env, request);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/cup/status") {
    if (method === "GET") return handleCupStatus(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/ghost/list") {
    if (method === "GET") return handleGhostList(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  if (path === "/api/ghost/opponent") {
    if (method === "GET") return handleGhostOpponent(env, url);
    return errorResponse(405, "メソッドが許可されていません");
  }
  const postRoutes = {
    "/api/transfer/peek": handleTransferPeek,
    "/api/redeem": handleRedeem,
    "/api/review": handleReview,
    "/api/transfer": handleTransfer,
    "/api/transfer/issue": handleTransferIssue,
    "/api/transfer/cancel": handleTransferCancel,
    "/api/room/create": handleRoomCreate,
    "/api/room/join": handleRoomJoin,
    "/api/room/random": handleRoomRandom,
    "/api/room/poll": handleRoomPoll,
    "/api/room/spectate": handleRoomSpectate,
    "/api/room/action": handleRoomAction,
    "/api/rematch/respond": handleRematchRespond,
    "/api/cup/score": handleCupScore,
    "/api/cup/claim": handleCupClaim,
    "/api/ghost/replay": handleGhostSaveReplay,
  };
  const handler = postRoutes[path];
  if (handler) {
    if (method !== "POST") return errorResponse(405, "メソッドが許可されていません");
    return handler(env, request);
  }
  return errorResponse(404, "APIが見つかりません");
}

export async function fetchHandler(request, env, ctx) {
  const url = new URL(request.url);
  const serverRecvAt = Date.now();
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    maybeCleanup(env, ctx);
    try {
      const res = await handleApi(request, env, url);
      // ルーム系応答には受信時刻と送信直前の時刻を添える。クライアントは
      // NTP 式（処理時間を除いた往復）で時計ズレを推定できる。旧方式
      // （serverNow + RTT/2）は join のような重い処理を含む応答でズレを
      // 過大評価し、参加側のカウントダウンが早く終わる原因になっていた。
      if (url.pathname.startsWith("/api/room/") || url.pathname.startsWith("/api/rematch/")) {
        try {
          const body = await res.clone().json();
          if (body && typeof body === "object" && !Array.isArray(body)) {
            body.serverRecvAt = serverRecvAt;
            body.serverNow = Date.now();
            return jsonResponse(body, res.status);
          }
        } catch { /* JSON でなければそのまま返す */ }
      }
      return res;
    } catch (e) {
      if (e instanceof HttpError) return errorResponse(e.status, e.message);
      console.error(e);
      return errorResponse(500, "サーバーエラーが発生しました");
    }
  }
  if (env && env.ASSETS && typeof env.ASSETS.fetch === "function") {
    return env.ASSETS.fetch(request);
  }
  return new Response("Not Found", { status: 404 });
}

// cron トリガー用（wrangler.toml に [triggers] crons を足すと定期実行される）
export async function scheduledHandler(event, env, ctx) {
  const job = cleanupExpired(env).catch((e) => console.error(e));
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(job);
  return job;
}

export { cleanupExpired, normalizeName, publicState, MATCH_START_LEAD_MS, MATCH_START_DELAY_MS };

export default {
  fetch: fetchHandler,
  scheduled: scheduledHandler,
};
