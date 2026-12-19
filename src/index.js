// ブロックブラスト 超絶進化版 — Cloudflare Worker
// /api/* はここで処理し、それ以外は静的アセット（public/）に委譲する。
// D1 には env.DB の prepared statement 経由でのみアクセスする。
// ルーム状態は rooms.state の JSON に丸ごと保持し、更新は
// 「読み直し → 変更 → 条件付きUPDATE（state/updated_at 一致）」の
// 楽観ロック＋リトライで行うため、両者の同時攻撃も両方適用される。

const APP_VERSION = "v34"; // クライアントの APP_VERSION と一致させる（不一致なら強制更新）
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
// マッチ成立から実際に盤面が動き出すまでの猶予（両者のポーリングが届いてから同時に開始する）
const MATCH_START_DELAY_MS = 2500;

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
  if (body && typeof body === "object" && !Array.isArray(body) && body.serverNow === undefined) {
    body.serverNow = Date.now();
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
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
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

let profileSchemaReady = false;
async function ensureProfileSchema(env) {
  if (profileSchemaReady) return;
  try { await env.DB.prepare("ALTER TABLE profiles ADD COLUMN chromebook INTEGER NOT NULL DEFAULT 0").run(); } catch { /* 既にある */ }
  profileSchemaReady = true;
}

async function getProfileRow(env, playerId) {
  return env.DB.prepare(
    "SELECT player_id, transfer_code, data, updated_at FROM profiles WHERE player_id = ?"
  )
    .bind(playerId)
    .first();
}

async function handleGetProfile(env, url) {
  await ensureProfileSchema(env);
  const id = url.searchParams.get("id");
  if (!validPlayerId(id)) return errorResponse(400, "idが不正です");
  const row = await getProfileRow(env, id);
  if (!row) {
    return jsonResponse({ ok: true, profile: null, transferCode: null });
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

  for (let attempt = 0; attempt < 10; attempt++) {
    const existing = await getProfileRow(env, playerId);
    if (existing) {
      let code = existing.transfer_code || null;
      if (!code) code = "BB-" + randomString(4) + "-" + randomString(4);
      /* v27: ほかの端末のほうが新しいセーブなら上書きせず、そちらを返す（同期モード） */
      let existingParsed = null;
      try { existingParsed = JSON.parse(existing.data); } catch { existingParsed = null; }
      const existingUpdated = existingParsed ? (Number(existingParsed.updatedAt) || 0) : 0;
      if (incomingUpdated > 0 && existingUpdated > incomingUpdated) {
        try {
          await env.DB.prepare(
            "UPDATE profiles SET chromebook = CASE WHEN ? = 1 THEN ? ELSE COALESCE(chromebook, 0) END WHERE player_id = ?"
          ).bind(deviceKnown, deviceFlag, playerId).run();
        } catch { /* noop */ }
        return jsonResponse({ ok: true, transferCode: code, conflict: true, profile: existingParsed });
      }
      try {
        await env.DB.prepare(
          "UPDATE profiles SET data = ?, transfer_code = ?, updated_at = ?, chromebook = CASE WHEN ? = 1 THEN ? ELSE COALESCE(chromebook, 0) END WHERE player_id = ?"
        )
          .bind(serialized, code, now, deviceKnown, deviceFlag, playerId)
          .run();
        await updateRankingRow(env, playerId, serialized, now);
        return jsonResponse({ ok: true, transferCode: code });
      } catch (e) {
        // 引き継ぎコード衝突なら別コードで再試行
        if (existing.transfer_code) throw e;
        continue;
      }
    }
    const code = "BB-" + randomString(4) + "-" + randomString(4);
    try {
      await env.DB.prepare(
        "INSERT INTO profiles (player_id, transfer_code, data, updated_at, chromebook) VALUES (?, ?, ?, ?, ?)"
      )
        .bind(playerId, code, serialized, now, deviceFlag)
        .run();
      await updateRankingRow(env, playerId, serialized, now);
      return jsonResponse({ ok: true, transferCode: code });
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
  const row = await env.DB.prepare(
    "SELECT code, player_id, data, expires_at, consumed, issued_chromebook FROM transfer_tickets WHERE code = ?"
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
    return jsonResponse({
      ok: true,
      mode,
      playerId: newId,
      sourcePlayerId: row.player_id,
      profile,
      transferCode: code,
    });
  }
  return jsonResponse({
    ok: true,
    mode,
    playerId: row.player_id,
    profile,
    transferCode: code,
  });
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
let transferSchemaReady = false;

async function ensureTransferTable(env) {
  if (transferSchemaReady) return;
  await env.DB.prepare(TRANSFER_TABLE_SQL).run();
  await env.DB.prepare(
    "CREATE INDEX IF NOT EXISTS idx_transfer_tickets_player ON transfer_tickets(player_id, created_at)"
  ).run();
  /* v27: Chromebook発行フラグと連携モード（既存DBには後から足す） */
  try { await env.DB.prepare("ALTER TABLE transfer_tickets ADD COLUMN issued_chromebook INTEGER NOT NULL DEFAULT 0").run(); } catch { /* 既にある */ }
  try { await env.DB.prepare("ALTER TABLE transfer_tickets ADD COLUMN mode TEXT NOT NULL DEFAULT ''").run(); } catch { /* 既にある */ }
  transferSchemaReady = true;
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
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = "BB-" + randomString(4) + "-" + randomString(4);
    try {
      await env.DB.prepare(
        "INSERT INTO transfer_tickets (code, player_id, token, data, created_at, expires_at, consumed, issued_chromebook, mode) " +
          "VALUES (?, ?, ?, ?, ?, ?, 0, ?, '')"
      )
        .bind(code, playerId, token, serialized, now, expiresAt, issuedChromebook)
        .run();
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
];
let sheetTablesReady = false;
async function ensureSheetTables(env) {
  if (sheetTablesReady) return;
  for (const sql of SHEET_TABLES) await env.DB.prepare(sql).run();
  // v21: 7日間ランキング用の列（既存DBには後から足す）
  try { await env.DB.prepare("ALTER TABLE rankings ADD COLUMN weekly_best INTEGER NOT NULL DEFAULT 0").run(); } catch { /* 既にある */ }
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_rankings_best ON rankings(best_score DESC)").run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_rankings_daily ON rankings(daily_date, daily_best DESC)").run();
  try { await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_rankings_weekly ON rankings(weekly_best DESC)").run(); } catch { /* noop */ }
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS idx_redeem_logs_code ON redeem_logs(code, player_id)").run();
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
  sheetTablesReady = true;
}

function jstDateStr(ms) {
  return new Date((ms == null ? Date.now() : ms) + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
function rankingFieldsFrom(dataText) {
  let d = {};
  try {
    d = JSON.parse(dataText) || {};
  } catch {
    d = {};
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
  return {
    name: String(d.name || "プレイヤー").slice(0, 24),
    bestScore: Math.floor(best),
    rating: clampInt(d.rating, 0, 99999, 1000),
    level: clampInt(d.level, 1, 9999, 1),
    dailyDate: daily,
    dailyBest: Math.floor(dailyBest),
    weeklyBest: Math.floor(weeklyBest),
  };
}
async function updateRankingRow(env, playerId, dataText, now) {
  try {
    await ensureSheetTables(env);
    const f = rankingFieldsFrom(dataText);
    await env.DB.prepare(
      "INSERT INTO rankings (player_id, name, best_score, rating, level, daily_date, daily_best, weekly_best, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "ON CONFLICT(player_id) DO UPDATE SET name = excluded.name, best_score = excluded.best_score, rating = excluded.rating, " +
        "level = excluded.level, " +
        /* v27: 今日枠の保護。古い端末からの保存(dailyBest=0)で同じ日の今日ベストを消さない */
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

async function handleRankings(env, url) {
  await ensureSheetTables(env);
  const limit = clampInt(url.searchParams.get("limit"), 1, 50, 10);
  const today = jstDateStr();
  /* v27: 名前が「プレイヤー」（空白含む）のレコードはランキングから除外 */
  const NOT_DEFAULT_NAME = "TRIM(COALESCE(name, '')) <> 'プレイヤー'";
  const weekRes = await env.DB.prepare(
    "SELECT player_id, name, best_score, weekly_best, rating, level FROM rankings WHERE COALESCE(weekly_best,0) > 0 AND " + NOT_DEFAULT_NAME + " ORDER BY weekly_best DESC, updated_at ASC, player_id ASC LIMIT ?"
  )
    .bind(limit)
    .all();
  const dailyRes = await env.DB.prepare(
    "SELECT player_id, name, best_score, weekly_best, rating, level, daily_best FROM rankings WHERE daily_date = ? AND daily_best > 0 AND " + NOT_DEFAULT_NAME + " ORDER BY daily_best DESC, updated_at ASC, player_id ASC LIMIT ?"
  )
    .bind(today, limit)
    .all();
  const toRow = (r, scoreKey) => ({
    playerId: r.player_id,
    name: r.name || "プレイヤー",
    score: Number(scoreKey === "daily" ? r.daily_best : (scoreKey === "weekly" ? r.weekly_best : r.best_score)) || 0,
    bestScore: Number(r.best_score) || 0,
    weeklyBest: Number(r.weekly_best) || 0,
    rating: Number(r.rating) || 1000,
    level: Number(r.level) || 1,
  });
  return jsonResponse({
    ok: true,
    date: today,
    latestVersion: APP_VERSION,
    weekly: (weekRes.results || []).map((r) => toRow(r, "weekly")),
    daily: (dailyRes.results || []).map((r) => toRow(r, "daily")),
  });
}

// ------------------------------------------------- ranking rewards
// 順位報酬: 通算ランキングと今日のランキングを別枠で判定し、1日1回（JSTの日付）だけ受け取れる。
//   1位: ジェム10 / 2位: ジェム5 / 3位: コイン1,000
// 受取履歴は rank_rewards テーブル（player_id, date, category が主キー）で二重受取を防ぐ。

function rankRewardForRank(rank) {
  if (rank === 1) return { gem: 10 };
  if (rank === 2) return { gem: 5 };
  if (rank === 3) return { coin: 1000 };
  return null;
}

async function computeRankRewardInfo(env, playerId) {
  await ensureSheetTables(env);
  const today = jstDateStr();
  const res = await env.DB.prepare(
    "SELECT player_id, name, best_score, weekly_best, daily_date, daily_best, updated_at FROM rankings"
  ).all();
  /* v27: 名前が「プレイヤー」のレコードは集計からも除外 */
  const rows = (res.results || []).filter((r) => String(r.name == null ? "" : r.name).trim() !== "プレイヤー");
  const cmp = (scoreKey) => (a, b) => {
    const d = (Number(b[scoreKey]) || 0) - (Number(a[scoreKey]) || 0);
    if (d) return d;
    const dt = (Number(a.updated_at) || 0) - (Number(b.updated_at) || 0);
    if (dt) return dt;
    const ap = String(a.player_id), bp = String(b.player_id);
    return ap < bp ? -1 : ap > bp ? 1 : 0;
  };
  const weekList = rows.filter((r) => (Number(r.weekly_best) || 0) > 0).sort(cmp("weekly_best"));
  const dailyList = rows
    .filter((r) => String(r.daily_date || "") === today && (Number(r.daily_best) || 0) > 0)
    .sort(cmp("daily_best"));
  const weekIdx = weekList.findIndex((r) => r.player_id === playerId);
  const dailyIdx = dailyList.findIndex((r) => r.player_id === playerId);
  const claimRes = await env.DB.prepare(
    "SELECT category FROM rank_rewards WHERE player_id = ? AND date = ?"
  )
    .bind(playerId, today)
    .all();
  const claimed = {};
  for (const c of claimRes.results || []) claimed[c.category] = true;
  const make = (category, idx) => {
    const rank = idx >= 0 ? idx + 1 : 0;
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
  return { date: today, weekly: make("weekly", weekIdx), daily: make("daily", dailyIdx) };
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
      const row = await getProfileRow(env, playerId);
      if (row) {
        const prof = JSON.parse(row.data);
        if (isPlainObject(prof)) {
          prof.gems = Math.max(0, Math.floor(Number(prof.gems) || 0)) + addGem;
          prof.coins = Math.max(0, Math.floor(Number(prof.coins) || 0)) + addCoin;
          prof.updatedAt = now;
          await env.DB.prepare("UPDATE profiles SET data = ?, updated_at = ? WHERE player_id = ?")
            .bind(JSON.stringify(prof), now, playerId)
            .run();
        }
      }
    } catch {
      /* 受取記録は残っているので、クライアント側の save() で反映される */
    }
  }
  const after = await computeRankRewardInfo(env, playerId);
  return jsonResponse({ ok: true, date: after.date, granted, weekly: after.weekly, daily: after.daily });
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
  if (maxUses > 0) {
    const used = await env.DB.prepare("SELECT COUNT(*) AS n FROM redeem_logs WHERE UPPER(code) = ?").bind(code).first();
    if (Number(used && used.n) >= maxUses) return errorResponse(409, "先着人数に達したよ");
  }
  const perLimit = Number(row.per_player_limit);
  const limitN = Number.isFinite(perLimit) && perLimit >= 0 ? perLimit : 1;
  if (limitN > 0) {
    const mine = await env.DB.prepare("SELECT COUNT(*) AS n FROM redeem_logs WHERE UPPER(code) = ? AND player_id = ?").bind(code, playerId).first();
    if (Number(mine && mine.n) >= limitN) return errorResponse(409, "このコードはもう使ったよ");
  }
  await env.DB.prepare("INSERT INTO redeem_logs (code, player_id, used_at) VALUES (?, ?, ?)").bind(code, playerId, now).run();
  return jsonResponse({ ok: true, code, rewards: parseRewards(row.rewards), note: row.note || "", source: "d1" });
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
  const row = await env.DB.prepare("SELECT count FROM review_logs WHERE player_id = ? AND date = ?")
    .bind(playerId, today)
    .first();
  const count = row ? Number(row.count) || 0 : 0;
  if (count >= REVIEW_DAILY_LIMIT) {
    return jsonResponse({
      ok: true,
      coinAwarded: 0,
      count,
      remaining: 0,
      message: "今日はもう3回送ったよ。また明日ね",
    });
  }
  const nextCount = count + 1;
  await env.DB.prepare(
    "INSERT INTO review_logs (player_id, date, count) VALUES (?, ?, ?) " +
      "ON CONFLICT(player_id, date) DO UPDATE SET count = excluded.count"
  )
    .bind(playerId, today, nextCount)
    .run();
  // レビュー本文は最新1件を残す（見返せるように）
  const existing = await env.DB.prepare("SELECT player_id FROM reviews WHERE player_id = ?").bind(playerId).first();
  if (existing) {
    await env.DB.prepare("UPDATE reviews SET name = ?, stars = ?, reason = ?, coin_awarded = coin_awarded + ?, updated_at = ? WHERE player_id = ?")
      .bind(name, starN, reason, REVIEW_COIN, now, playerId)
      .run();
  } else {
    await env.DB.prepare("INSERT INTO reviews (player_id, name, stars, reason, coin_awarded, gem_awarded, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?)")
      .bind(playerId, name, starN, reason, REVIEW_COIN, now)
      .run();
  }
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
  const raw = url.searchParams.get("name") || "";
  const playerId = url.searchParams.get("playerId") || "";
  const name = String(raw).trim();
  if (!name) return jsonResponse({ ok: true, available: false, reason: "名前を入力してね" });
  if (name.length > 12) return jsonResponse({ ok: true, available: false, reason: "12文字までだよ" });
  if (name === "プレイヤー") return jsonResponse({ ok: true, available: false, reason: "「プレイヤー」以外の名前にしてね" });
  const lower = name.toLowerCase();
  let taken = false;
  try {
    const rows = await env.DB.prepare("SELECT player_id, name FROM rankings").all();
    for (const r of rows.results || []) {
      if (String(r.player_id) === String(playerId)) continue;
      if (String(r.name || "").trim().toLowerCase() === lower) { taken = true; break; }
    }
  } catch { /* ランキングが無くても続ける */ }
  if (!taken) {
    try {
      const res = await env.DB.prepare("SELECT player_id, data FROM profiles LIMIT 500").all();
      for (const r of res.results || []) {
        if (String(r.player_id) === String(playerId)) continue;
        let nm = "";
        try { nm = String((JSON.parse(r.data) || {}).name || ""); } catch { nm = ""; }
        if (nm.trim().toLowerCase() === lower && nm.trim() !== "") { taken = true; break; }
      }
    } catch { /* profiles未作成でも続ける */ }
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
    lastSeq: 0,
    connectedAt: now,
    lastSeen: now,
    lastMoveAt: now,
  };
}

function makeRoomState(roomId, code, mode, host, now) {
  return {
    roomId,
    code,
    mode,
    status: "waiting",
    round: 1,
    winner: null,
    startAt: null,
    version: 1,
    updatedAt: now,
    players: { host, guest: null },
  };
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
//   { kind: "apply", value }  … state を書き換えたので保存する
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
    state.version = (state.version || 0) + 1;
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
  /* 試合が終わったあと（リザルト・再戦待ち）に相手が閉じた／切れた場合。
     自分が再戦を押しているか、試合終了から15秒経っていれば部屋を閉じる印を付ける。 */
  if (state.status === "finished") {
    if (!state.closedBy && opponentForCheck) {
      const oppSeenFinished = Number(opponentForCheck.lastSeen || opponentForCheck.connectedAt || 0);
      const finishedAt = Number(state.finishedAt || 0) || now;
      const waitingRematch = !!(meForCheck && meForCheck.ready);
      if (oppSeenFinished && now - oppSeenFinished >= DISCONNECT_MS &&
          (waitingRematch || now - finishedAt >= 15000)) {
        markClosed(state, opponentRole, "disconnect", now);
        return false;
      }
    }
    return false;
  }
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
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name);
  const mode = validMode(body.mode);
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
      now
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
    state.players.guest = makePlayer(playerId, name, stats, now, sanitizeCard(body.card));
    state.status = "playing";
    // 両者が同じサーバー時刻でスタートできるよう、開始予定時刻を確定する
    state.startAt = now + MATCH_START_DELAY_MS;
    // 試合開始時点を活動・操作の起点にする（開始直後に放置判定されないように）
    if (state.players.host) {
      state.players.host.lastSeen = now;
      state.players.host.lastMoveAt = now;
    }
    state.players.guest.lastSeen = now;
    state.players.guest.lastMoveAt = now;
    return { kind: "apply", value: { role: "guest" } };
  });
}

async function handleRoomJoin(env, request) {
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

async function handleRoomRandom(env, request) {
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const name = validName(body.name);
  const mode = validMode(body.mode);
  const now = Date.now();
  const cutoff = now - ROOM_TTL_MS;

  // 失効ルームの掃除
  await env.DB.prepare("DELETE FROM rooms WHERE updated_at < ?")
    .bind(cutoff)
    .run();

  // 同modeの待機中ランダムルームを探す（gachi / normal は混ざらない）
  const { results } = await env.DB.prepare(
    "SELECT room_id, code, mode, kind, status, state, updated_at FROM rooms " +
      "WHERE mode = ? AND kind = 'random' AND status = 'waiting' AND updated_at >= ? " +
      "ORDER BY updated_at ASC LIMIT 20"
  )
    .bind(mode, cutoff)
    .all();
  const candidates = results || [];

  // 自分がホストの待機ルームがあればそれを返す（再送対策）
  for (const row of candidates) {
    let state;
    try {
      state = JSON.parse(row.state);
    } catch {
      continue;
    }
    if (state.players.host && state.players.host.id === playerId) {
      return roomResponse({
        ok: true,
        roomId: row.room_id,
        code: null,
        role: "host",
        state,
      });
    }
  }

  // 他人の待機ルームに参加を試みる
  for (const row of candidates) {
    const result = await joinRoomAsGuest(env, row.room_id, playerId, name, body);
    if (result.kind !== "error") {
      return roomResponse({
        ok: true,
        roomId: row.room_id,
        code: null,
        role: "guest",
        state: result.state,
      });
    }
    // 満員・失効などは次の候補へ
  }

  // なければ待機ルームを作成（code は null のまま、返さない）
  const stats = playerStats(mode, body);
  const roomId = newRoomId();
  const state = makeRoomState(
    roomId,
    null,
    mode,
    makePlayer(playerId, name, stats, now, sanitizeCard(body.card)),
    now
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

async function handleRoomPoll(env, request) {
  const body = await readJsonBody(request);
  const playerId = requirePlayerId(body);
  const roomId = requireRoomId(body);
  // ポーリング自体を「生きている証拠」として lastSeen を更新し、
  // 相手の途絶（切断）や無操作（放置）をここで自動降参として終了させる。
  const result = await mutateRoom(env, roomId, (state, row, now) => {
    const role = roleOf(state, playerId);
    if (!role) {
      return { kind: "error", status: 403, error: "このルームの参加者ではありません" };
    }
    const me = state.players[role];
    if (me) me.lastSeen = now;
    checkForfeit(state, now, role);
    return { kind: "apply", value: { role } };
  });
  if (result.kind === "error") return errorResponse(result.status, result.error);
  return roomResponse({ ok: true, state: result.state });
}

// ----------------------------------------------------------- room actions

function validateActionPayload(type, payload) {
  if (payload === undefined || payload === null) payload = {};
  if (!isPlainObject(payload)) throw new HttpError(400, "payloadが不正です");
  if (type === "update") {
    const { board, score, combo } = payload;
    if (
      !Array.isArray(board) ||
      board.length !== 64 ||
      !board.every((c) => Number.isInteger(c) && c >= 0 && c <= 10) /* 1〜9=色, 10=おじゃま(JUNK) */
    ) {
      throw new HttpError(400, "boardが不正です");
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
  }
  return payload;
}

function resetPlayerForRound(player) {
  player.board = new Array(64).fill(0);
  player.score = 0;
  player.combo = 0;
  player.pendingJunk = 0;
  player.ready = false;
  // lastSeq はラウンドをまたいでも保持（seq単調増加のため）
}

async function handleRoomAction(env, request) {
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

  const result = await mutateRoom(env, roomId, (state, row, now) => {
    const role = roleOf(state, playerId);
    if (!role) {
      return { kind: "error", status: 403, error: "このルームの参加者ではありません" };
    }
    const me = state.players[role];
    const opponentRole = role === "host" ? "guest" : "host";
    const opponent = state.players[opponentRole];

    // 重複・再送は適用しない
    if (seq <= me.lastSeq) return { kind: "noop", value: { applied: false } };

    const consumeSeq = () => {
      me.lastSeq = seq;
      me.connectedAt = now;
      me.lastSeen = now;
    };
    const countMove = () => { me.lastMoveAt = now; };

    // 相手が切断・放置していたら、この操作の前に試合を終わらせる
    if (checkForfeit(state, now, role)) {
      consumeSeq();
      return { kind: "apply", value: { applied: true, forfeit: true } };
    }

    switch (type) {
      case "update": {
        if (state.status === "finished") {
          return { kind: "noop", value: { applied: false } };
        }
        me.board = payload.board.slice();
        if (payload.score !== undefined) me.score = Math.round(payload.score);
        if (payload.combo !== undefined) me.combo = Math.round(payload.combo);
        consumeSeq();
        countMove();
        return { kind: "apply", value: { applied: true } };
      }
      case "attack": {
        if (state.status !== "playing" || !opponent) {
          return { kind: "noop", value: { applied: false } };
        }
        // HP制は廃止。送るのはおじゃまブロックだけ（相手の盤面をふさぐ）。
        const junk = clampInt(payload.junk, 0, 64, 0);
        const effectiveJunk = Math.max(0, junk - (opponent.junkCut || 0));
        opponent.pendingJunk = (opponent.pendingJunk || 0) + effectiveJunk;
        consumeSeq();
        countMove();
        return { kind: "apply", value: { applied: true } };
      }
      case "jam": {
        if (state.status !== "playing") {
          return { kind: "noop", value: { applied: false } };
        }
        consumeSeq();
        countMove();
        return { kind: "apply", value: { applied: true } };
      }
      case "ko": {
        // 盤面にブロックを置けなくなった側の負け（サバイバルルール）
        if (state.status !== "playing" || !opponent) {
          return { kind: "noop", value: { applied: false } };
        }
        state.status = "finished";
        state.finishedAt = now;
        state.winner = opponentRole;
        state.endReason = "stuck";
        state.surrenderedBy = null;
        consumeSeq();
        return { kind: "apply", value: { applied: true } };
      }
      case "consumeJunk": {
        if (state.status === "finished") {
          return { kind: "noop", value: { applied: false } };
        }
        const count = clampInt(payload.count, 0, 64, 0);
        me.pendingJunk = Math.max(0, (me.pendingJunk || 0) - count);
        consumeSeq();
        return { kind: "apply", value: { applied: true } };
      }
      case "surrender": {
        if (state.status === "waiting") {
          state.status = "finished";
          state.winner = null;
          consumeSeq();
          return { kind: "delete", value: { applied: true } };
        }
        if (state.status !== "playing") {
          return { kind: "noop", value: { applied: false } };
        }
        finishByForfeit(state, opponentRole, role, "surrender");
        consumeSeq();
        return { kind: "apply", value: { applied: true } };
      }
      case "rematch": {
        if (state.status !== "finished" || !opponent) {
          return { kind: "noop", value: { applied: false } };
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
          state.startAt = now + MATCH_START_DELAY_MS;
          state.players.host.lastSeen = now;
          state.players.host.lastMoveAt = now;
          state.players.guest.lastSeen = now;
          state.players.guest.lastMoveAt = now;
        }
        return { kind: "apply", value: { applied: true } };
      }
      case "leave": {
        if (state.status === "waiting") {
          state.status = "finished";
          state.winner = null;
          consumeSeq();
          return { kind: "delete", value: { applied: true } };
        }
        if (state.status === "playing") {
          finishByForfeit(state, opponentRole, role, "leave");
          consumeSeq();
          return { kind: "apply", value: { applied: true } };
        }
        // finished 中の leave は再戦待ちを解除し、相手に「退出した」ことを伝える
        me.ready = false;
        markClosed(state, role, "leave", now);
        consumeSeq();
        return { kind: "apply", value: { applied: true } };
      }
      default:
        return { kind: "error", status: 400, error: "typeが不正です" };
    }
  });

  if (result.kind === "error") return errorResponse(result.status, result.error);
  return jsonResponse({
    ok: true,
    state: result.state,
    applied: !!(result.value && result.value.applied),
  });
}

// ----------------------------------------------------------------- router

async function handleApi(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/profile") {
    if (method === "GET") return handleGetProfile(env, url);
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
  if (path === "/api/rank-reward") {
    if (method === "GET") return handleRankRewardStatus(env, url);
    if (method === "POST") return handleRankRewardClaim(env, request);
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
    "/api/room/action": handleRoomAction,
  };
  const handler = postRoutes[path];
  if (handler) {
    if (method !== "POST") return errorResponse(405, "メソッドが許可されていません");
    return handler(env, request);
  }
  return errorResponse(404, "APIが見つかりません");
}

export async function fetchHandler(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    try {
      return await handleApi(request, env, url);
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

export default {
  fetch: fetchHandler,
};
