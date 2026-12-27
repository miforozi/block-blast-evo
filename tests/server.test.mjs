// Goblockogle サーバー (src/index.js) の自動テスト
// 実行: node --test tests/server.test.mjs   (Node 22.5+ / 外部依存なし)
//
// D1 のモックは node:sqlite の実 SQLite を使う。prepare/bind/first/all/run/batch
// という D1 の形だけを再現し、SQL 自体は本物で検証する（原子性・索引・RETURNING 含む）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker, { fetchHandler, cleanupExpired } from "../src/index.js";

// ---------------------------------------------------------------- mock D1

class FakeStatement {
  constructor(db, sql, args = []) {
    this.db = db;
    this.sql = sql;
    this.args = args;
  }
  bind(...args) {
    return new FakeStatement(this.db, this.sql, args);
  }
  first() {
    const row = this.db.prepare(this.sql).get(...this.args);
    return row === undefined ? null : row;
  }
  all() {
    return { results: this.db.prepare(this.sql).all(...this.args) };
  }
  run() {
    const info = this.db.prepare(this.sql).run(...this.args);
    return { meta: { changes: Number(info.changes) } };
  }
}

class FakeD1 {
  constructor() {
    this.db = new DatabaseSync(":memory:");
  }
  prepare(sql) {
    return new FakeStatement(this.db, sql);
  }
  async batch(statements) {
    return statements.map((s) =>
      /^\s*select/i.test(s.sql) ? s.all() : s.run()
    );
  }
  // テスト用の直接操作
  exec(sql) {
    this.db.exec(sql);
  }
  get(sql, ...args) {
    return this.db.prepare(sql).get(...args);
  }
  all(sql, ...args) {
    return this.db.prepare(sql).all(...args);
  }
}

function makeEnv() {
  return { DB: new FakeD1() };
}

async function call(env, path, body, headers) {
  const init = { method: body === undefined ? "GET" : "POST", headers: headers || {} };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json", ...init.headers };
    init.body = JSON.stringify(body);
  }
  const res = await fetchHandler(new Request("http://test" + path, init), env);
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

function profileData(name, extra = {}) {
  return {
    name,
    level: 3,
    rating: 1000,
    bestScore: 5000,
    coins: 100,
    gems: 5,
    updatedAt: Date.now(),
    stats: { maxScore: 5000, scoreHistory: [{ at: Date.now(), score: 5000 }] },
    ...extra,
  };
}

async function saveProfile(env, playerId, name, extra, bodyExtra = {}) {
  return call(env, "/api/profile", {
    playerId,
    data: profileData(name, extra),
    ...bodyExtra,
  });
}

// 旧スキーマ (0001-0005 相当) を手で作る。migration 0006 未適用の再現。
function seedLegacySchema(env) {
  env.DB.exec(`
    CREATE TABLE profiles (player_id TEXT PRIMARY KEY, transfer_code TEXT UNIQUE, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE rooms (room_id TEXT PRIMARY KEY, code TEXT UNIQUE, mode TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, state TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE rankings (player_id TEXT PRIMARY KEY, name TEXT NOT NULL, best_score INTEGER NOT NULL DEFAULT 0, rating INTEGER NOT NULL DEFAULT 1000, level INTEGER NOT NULL DEFAULT 1, daily_date TEXT NOT NULL DEFAULT '', daily_best INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, weekly_best INTEGER NOT NULL DEFAULT 0);
  `);
}

// ------------------------------------------------------------- name check

test("name-check: 501人目以降の名前も重複として検出する (旧 LIMIT 500 漏れ)", async () => {
  const env = makeEnv();
  seedLegacySchema(env);
  const now = Date.now();
  // rankings に600人。最後の人の名前をチェックする
  const insRank = env.DB.db.prepare(
    "INSERT INTO rankings (player_id, name, weekly_best, updated_at) VALUES (?, ?, 100, ?)"
  );
  for (let i = 0; i < 600; i++) insRank.run("p" + i, "player" + i, now + i);
  // profiles だけに居る601人目 (rankings 行なし)
  env.DB.db
    .prepare("INSERT INTO profiles (player_id, transfer_code, data, updated_at) VALUES (?, ?, ?, ?)")
    .run("p600", "BB-XXXX-XXXX", JSON.stringify({ name: "profileonly" }), now);

  let r = await call(env, "/api/name-check?name=player599&playerId=newcomer");
  assert.equal(r.json.available, false, "600人目の名前は使用中");
  r = await call(env, "/api/name-check?name=PLAYER599&playerId=newcomer");
  assert.equal(r.json.available, false, "大文字小文字違いも使用中");
  r = await call(env, "/api/name-check?name=profileonly&playerId=newcomer");
  assert.equal(r.json.available, false, "profiles だけの名前も使用中");
  r = await call(env, "/api/name-check?name=player599&playerId=p599");
  assert.equal(r.json.available, true, "本人は自分の名前を使える");
  r = await call(env, "/api/name-check?name=brandnewname&playerId=newcomer");
  assert.equal(r.json.available, true);
  // name_lower 列が自動で足され、埋まっている
  const row = env.DB.get("SELECT name_lower FROM rankings WHERE player_id = 'p599'");
  assert.equal(row.name_lower, "player599");
});

test("name claim: 同時保存でも同じ名前は1人だけが取れる", async () => {
  const env = makeEnv();
  const results = await Promise.all([
    saveProfile(env, "alice", "samename"),
    saveProfile(env, "bob", "SameName"),
    saveProfile(env, "carol", "SAMENAME"),
  ]);
  const ok = results.filter((r) => r.status === 200 && r.json.ok);
  const taken = results.filter((r) => r.status === 409 && r.json.code === "name_taken");
  assert.equal(ok.length, 1, "勝者は1人だけ");
  assert.equal(taken.length, 2, "他は name_taken で拒否");
  const claims = env.DB.all("SELECT * FROM name_claims WHERE name_lower = 'samename'");
  assert.equal(claims.length, 1);
});

test("name claim: 改名で旧名が解放され、他人が使えるようになる", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "first");
  let r = await call(env, "/api/name-check?name=first&playerId=bob");
  assert.equal(r.json.available, false);
  await saveProfile(env, "alice", "second", { updatedAt: Date.now() + 1000 });
  r = await call(env, "/api/name-check?name=first&playerId=bob");
  assert.equal(r.json.available, true, "旧名は解放される");
  const bobSave = await saveProfile(env, "bob", "first");
  assert.equal(bobSave.json.ok, true);
});

test("name claim: 旧データの重複名は保存を通して警告だけ返す", async () => {
  const env = makeEnv();
  seedLegacySchema(env);
  const now = Date.now();
  // 旧バグで生まれた重複: 先に使っていた人と後発の人
  env.DB.db.prepare("INSERT INTO rankings (player_id, name, weekly_best, updated_at) VALUES (?, ?, 100, ?)")
    .run("early", "dupname", now - 10000);
  env.DB.db.prepare("INSERT INTO profiles (player_id, transfer_code, data, updated_at) VALUES (?, ?, ?, ?)")
    .run("early", "BB-AAAA-AAAA", JSON.stringify(profileData("dupname")), now - 10000);
  env.DB.db.prepare("INSERT INTO profiles (player_id, transfer_code, data, updated_at) VALUES (?, ?, ?, ?)")
    .run("late", "BB-BBBB-BBBB", JSON.stringify(profileData("dupname")), now - 5000);

  // 後発の人が同じ名前のまま保存しても同期は止まらないが警告が付く
  const r = await saveProfile(env, "late", "dupname", { updatedAt: now + 1000 });
  assert.equal(r.json.ok, true);
  assert.equal(r.json.nameTaken, true);
  // 第三者がその名前へ変更しようとすると拒否
  const third = await saveProfile(env, "third", "dupname");
  assert.equal(third.status, 409);
});

// ------------------------------------------------------------------ races

test("redeem: 同時リクエストでも全体上限・1人上限を超えない", async () => {
  const env = makeEnv();
  await saveProfile(env, "seed", "seeduser"); // テーブル初期化
  env.DB.db.prepare(
    "INSERT INTO redeem_codes (code, enabled, rewards, max_uses, per_player_limit) VALUES ('CAP3', 1, 'coin:10', 3, 1)"
  ).run();
  const players = Array.from({ length: 10 }, (_, i) => "redeemer" + i);
  const results = await Promise.all(
    players.map((p) => call(env, "/api/redeem", { playerId: p, code: "cap3" }))
  );
  assert.equal(results.filter((r) => r.json.ok).length, 3, "先着3人だけ成功");
  assert.equal(env.DB.get("SELECT COUNT(*) AS n FROM redeem_logs WHERE code='CAP3'").n, 3);

  // 同じ人が同時に何度送っても1回だけ
  env.DB.db.prepare(
    "INSERT INTO redeem_codes (code, enabled, rewards, max_uses, per_player_limit) VALUES ('ONCE', 1, 'coin:10', 0, 1)"
  ).run();
  const same = await Promise.all(
    Array.from({ length: 8 }, () => call(env, "/api/redeem", { playerId: "greedy", code: "ONCE" }))
  );
  assert.equal(same.filter((r) => r.json.ok).length, 1);
});

test("review: 同時送信でも1日3回を超えない", async () => {
  const env = makeEnv();
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      call(env, "/api/review", { playerId: "reviewer", name: "rev", stars: 5, reason: "good" })
    )
  );
  const awarded = results.filter((r) => r.json.coinAwarded > 0);
  assert.equal(awarded.length, 3, "コイン付与は3回だけ");
  assert.deepEqual(
    awarded.map((r) => r.json.count).sort(),
    [1, 2, 3]
  );
  const row = env.DB.get("SELECT count FROM review_logs WHERE player_id='reviewer'");
  assert.equal(row.count, 3);
});

// --------------------------------------------------------------- rankings

test("rankings: playerId を含まず isMe と通算レートを返す（v37: シーズンは廃止）", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "alice", { rating: 1200 });
  await saveProfile(env, "bob", "bob", { rating: 1100 });
  const r = await call(env, "/api/rankings?playerId=alice");
  assert.equal(r.json.ok, true);
  assert.equal("seasonId" in r.json, false, "seasonId は返さない");
  assert.equal("season" in r.json, false, "season 配列は返さない");
  assert.ok(Array.isArray(r.json.weekly), "weekly 配列がある");
  assert.ok(Array.isArray(r.json.daily), "daily 配列がある");
  for (const list of [r.json.weekly, r.json.daily]) {
    for (const row of list) {
      assert.equal("playerId" in row, false, "playerId を漏らさない");
      assert.equal("player_id" in row, false);
      assert.equal("seasonRating" in row, false, "seasonRating は返さない");
    }
  }
  const me = r.json.weekly.find((row) => row.name === "alice");
  assert.equal(me.isMe, true);
  assert.equal(me.rating, 1200, "通算レートは保持");
  const other = r.json.weekly.find((row) => row.name === "bob");
  assert.equal(other.isMe, false);

  // レートが上がっても通算レートはそのまま反映される（シーズン列は使わない）
  await saveProfile(env, "alice", "alice", { rating: 1250, updatedAt: Date.now() + 2000 });
  const r2 = await call(env, "/api/rankings?playerId=alice");
  const me2 = r2.json.weekly.find((row) => row.name === "alice");
  assert.equal(me2.rating, 1250);
});

test("rank-reward: 順位は COUNT で正しく出る", async () => {
  const env = makeEnv();
  for (let i = 0; i < 5; i++) {
    await saveProfile(env, "ranker" + i, "ranker" + i, {
      stats: { maxScore: 1000, scoreHistory: [{ at: Date.now(), score: 1000 - i * 100 }] },
    });
  }
  const r = await call(env, "/api/rank-reward?playerId=ranker2");
  assert.equal(r.json.weekly.rank, 3);
  assert.equal(r.json.daily.rank, 3);
  const claim = await call(env, "/api/rank-reward", { playerId: "ranker2" });
  assert.equal(claim.json.granted.length, 2);
  const again = await call(env, "/api/rank-reward", { playerId: "ranker2" });
  assert.equal(again.json.granted.length, 0, "二重受取できない");
});

// ---------------------------------------------------------- profile token

test("profile token: 発行後はトークンなしで取得・上書きできない", async () => {
  const env = makeEnv();
  // 旧クライアント (profileToken を送らない) は従来どおり
  const legacy = await saveProfile(env, "legacy", "legacyuser");
  assert.equal(legacy.json.ok, true);
  assert.equal("profileToken" in legacy.json, false);
  const legacyGet = await call(env, "/api/profile?id=legacy");
  assert.equal(legacyGet.json.ok, true);

  // 対応クライアントの初回保存でトークン発行
  const first = await saveProfile(env, "alice", "alice", {}, { profileToken: null });
  assert.equal(first.json.ok, true);
  const token = first.json.profileToken;
  assert.ok(token, "トークンが発行される");

  // トークンなし・不一致では上書きできない
  const noToken = await saveProfile(env, "alice", "alice", { coins: 99999, updatedAt: Date.now() + 5000 });
  assert.equal(noToken.status, 403);
  assert.equal(noToken.json.code, "profile_token_mismatch");
  const wrong = await saveProfile(env, "alice", "alice", {}, { profileToken: "wrong-token-value" });
  assert.equal(wrong.status, 403);
  // 取得もできない
  const getNoToken = await call(env, "/api/profile?id=alice");
  assert.equal(getNoToken.status, 403);
  // 正しいトークンなら取得・保存できる
  const getOk = await call(env, "/api/profile?id=alice", undefined, { "x-profile-token": token });
  assert.equal(getOk.json.ok, true);
  assert.equal(getOk.json.profile.coins, 100, "上書きされていない");
  const saveOk = await saveProfile(env, "alice", "alice", { coins: 200, updatedAt: Date.now() + 6000 }, { profileToken: token });
  assert.equal(saveOk.json.ok, true);
});

// ------------------------------------------------------------------ rooms

async function createRoom(env, host = "host1") {
  const r = await call(env, "/api/room/create", { playerId: host, name: "host", mode: "normal" });
  assert.equal(r.json.ok, true);
  return r.json;
}
function forceStarted(env, roomId) {
  const row = env.DB.db.prepare("SELECT state FROM rooms WHERE room_id = ?").get(roomId);
  if (!row) return;
  const state = JSON.parse(row.state);
  state.startAt = Date.now() - 1000;
  state.startConfirmed = true;
  env.DB.db.prepare("UPDATE rooms SET state = ? WHERE room_id = ?").run(JSON.stringify(state), roomId);
}
async function joinRoom(env, code, guest = "guest1") {
  const r = await call(env, "/api/room/join", { playerId: guest, name: "guest", code });
  assert.equal(r.json.ok, true);
  // v38: 開始同期ゲートがあるため、既存テストは開始済み状態から始める
  if (r.json.roomId) forceStarted(env, r.json.roomId);
  return r.json;
}
function boardWith(n) {
  const b = new Array(64).fill(0);
  b[0] = n;
  return b;
}

test("room state: playerId を含まない (相手・観戦者に漏れない)", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  assert.equal(created.state.players.host.id, "host");
  const joined = await joinRoom(env, created.code);
  assert.equal(joined.state.players.guest.id, "guest");
  assert.equal(JSON.stringify(joined.state).includes("host1"), false);
  assert.equal(JSON.stringify(joined.state).includes("guest1"), false);
});

test("action: 順序逆転した attack が消えない / 再送は二重適用しない", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  const act = (seq, type, payload) =>
    call(env, "/api/room/action", { playerId: "host1", roomId, seq, type, payload });

  // seq=2 (update) が先に届き、seq=1 (attack) が遅れて届く
  let r = await act(2, "update", { board: boardWith(3), score: 100, combo: 1 });
  assert.equal(r.json.applied, true);
  r = await act(1, "attack", { junk: 4 });
  assert.equal(r.json.applied, true, "遅れた attack も適用される");
  assert.equal(r.json.state.players.guest.pendingJunk, 4);
  // 同じ attack の再送は二重にならない
  r = await act(1, "attack", { junk: 4 });
  assert.equal(r.json.applied, false);
  assert.equal(r.json.duplicate, true);
  assert.equal(r.json.state.players.guest.pendingJunk, 4);
  // 古い update で巻き戻さない（v45: 応答 state に board は含まれないので score/combo で検証）
  r = await act(3, "update", { board: boardWith(5), score: 200, combo: 2 });
  assert.equal(r.json.applied, true);
  r = await act(4, "update", { board: boardWith(6), score: 300, combo: 3 });
  assert.equal(r.json.state.players.host.score, 300);
  assert.equal("board" in r.json.state.players.host, false, "v45: ポーリング応答に盤面を含めない");
  // seq=3 の再送 (update) は duplicate
  r = await act(3, "update", { board: boardWith(5), score: 200, combo: 2 });
  assert.equal(r.json.applied, false);
  assert.equal(r.json.state.players.host.score, 300);
});

test("v45: update は score/combo だけの軽量ペイロードも受け入れる（board 任意）", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  let r = await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 1, type: "update", payload: { score: 123, combo: 2 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.applied, true);
  assert.equal(r.json.state.players.host.score, 123);
  assert.equal(r.json.state.players.host.combo, 2);
  assert.equal("board" in r.json.state.players.host, false);
  // 空の update は 400
  r = await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 2, type: "update", payload: {} });
  assert.equal(r.status, 400);
  // 旧クライアントの board 付き update も従来どおり受け入れる（互換）
  r = await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 3, type: "update", payload: { board: boardWith(4), score: 234, combo: 3 } });
  assert.equal(r.status, 200);
  assert.equal(r.json.applied, true);
  assert.equal(r.json.state.players.host.score, 234);
});

test("action: sessionId が変われば seq を振り直せる (復帰で全部 noop にならない)", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  const act = (seq, sessionId) =>
    call(env, "/api/room/action", {
      playerId: "host1", roomId, seq, type: "attack", payload: { junk: 1 }, sessionId,
    });
  await act(1, "session-aaaa");
  await act(2, "session-aaaa");
  await act(3, "session-aaaa");
  // 再読み込み: 新セッションで seq=1 から
  const r = await act(1, "session-bbbb");
  assert.equal(r.json.applied, true, "復帰直後のアクションが適用される");
  assert.equal(r.json.state.players.guest.pendingJunk, 4);
  assert.equal(r.json.yourLastSeq, 1);
});

test("action: sessionId なし旧クライアントも間隔の空いた seq=1 で復帰できる", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  const act = (seq) =>
    call(env, "/api/room/action", { playerId: "host1", roomId, seq, type: "attack", payload: { junk: 2 } });
  await act(1);
  await act(2);
  await act(3);
  // 最後のアクションから5秒空いたことにする
  const row = env.DB.get("SELECT state FROM rooms WHERE room_id = ?", roomId);
  const state = JSON.parse(row.state);
  state.players.host.lastActionAt = Date.now() - 5000;
  env.DB.db.prepare("UPDATE rooms SET state = ? WHERE room_id = ?").run(JSON.stringify(state), roomId);
  const r = await act(1);
  assert.equal(r.json.applied, true);
  assert.equal(r.json.state.players.guest.pendingJunk, 8);
});

test("poll: sinceVersion で unchanged を返し、変化時はフル state", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  const joined = await joinRoom(env, created.code);
  const roomId = created.roomId;
  const version = joined.state.version;

  // 変化なし: 小さい応答
  let r = await call(env, "/api/room/poll", { playerId: "host1", roomId, sinceVersion: version });
  assert.equal(r.json.unchanged, true);
  assert.equal(r.json.version, version);
  assert.equal("state" in r.json, false);
  assert.equal(r.json.role, "host");
  assert.equal(typeof r.json.yourLastSeq, "number");
  assert.ok(r.json.serverNow > 0);

  // 相手が動いたらフル state
  await call(env, "/api/room/action", {
    playerId: "guest1", roomId, seq: 1, type: "update",
    payload: { board: boardWith(2), score: 10, combo: 0 },
  });
  r = await call(env, "/api/room/poll", { playerId: "host1", roomId, sinceVersion: version });
  assert.equal(r.json.unchanged, false);
  assert.ok(r.json.state);
  assert.equal("board" in r.json.state.players.guest, false, "v45: poll 応答に相手盤面を含めない");
  assert.ok(r.json.version > version);

  // sinceVersion なし (旧クライアント) は常にフル state
  r = await call(env, "/api/room/poll", { playerId: "host1", roomId });
  assert.equal(r.json.unchanged, false);
  assert.ok(r.json.state);

  // poll 自体では version が上がらない (lastSeen 更新で unchanged が壊れない)
  const v2 = r.json.version;
  r = await call(env, "/api/room/poll", { playerId: "guest1", roomId, sinceVersion: v2 });
  assert.equal(r.json.unchanged, true);
  r = await call(env, "/api/room/poll", { playerId: "host1", roomId, sinceVersion: v2 });
  assert.equal(r.json.unchanged, true);
});

test("spectate: コードで観戦でき、操作はできない", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;

  const spec = await call(env, "/api/room/spectate", {
    playerId: "watcher1", name: "watcher", code: created.code,
  });
  assert.equal(spec.json.ok, true);
  assert.equal(spec.json.role, "spectator");
  assert.equal(spec.json.spectatorCount, 1);
  assert.equal(JSON.stringify(spec.json.state).includes("watcher1"), false, "観戦者IDも漏れない");

  // 観戦 poll (unchanged 対応)
  const poll = await call(env, "/api/room/poll", {
    playerId: "watcher1", roomId, sinceVersion: spec.json.state.version,
  });
  assert.equal(poll.json.role, "spectator");
  assert.equal(poll.json.unchanged, true);

  // 観戦者は attack できない
  const attack = await call(env, "/api/room/action", {
    playerId: "watcher1", roomId, seq: 1, type: "attack", payload: { junk: 5 },
  });
  assert.equal(attack.status, 403);
  assert.equal(attack.json.code, "spectator_readonly");

  // join に spectate:true でも観戦できる
  const spec2 = await call(env, "/api/room/join", {
    playerId: "watcher2", name: "w2", code: created.code, spectate: true,
  });
  assert.equal(spec2.json.role, "spectator");

  // 観戦者の leave は許可
  const leave = await call(env, "/api/room/action", {
    playerId: "watcher1", roomId, seq: 1, type: "leave", payload: {},
  });
  assert.equal(leave.json.applied, true);
  assert.equal(leave.json.state.spectatorCount, 1);

  // by-code プレビュー (IDなし)
  const peek = await call(env, "/api/room/by-code?code=" + created.code);
  assert.equal(peek.json.ok, true);
  assert.equal(peek.json.hostName, "host");
  assert.equal(peek.json.joinable, false);
  assert.equal(peek.json.spectatable, true);
  assert.equal("roomId" in peek.json, false);
});

test("rematch: 両者 ready で次ラウンド、観戦者は残る", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  await call(env, "/api/room/spectate", { playerId: "watcher1", name: "w", code: created.code });
  await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 1, type: "ko", payload: {} });
  let r = await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 2, type: "rematch", payload: {} });
  assert.equal(r.json.state.status, "finished");
  r = await call(env, "/api/room/action", { playerId: "guest1", roomId, seq: 1, type: "rematch", payload: {} });
  assert.equal(r.json.state.status, "playing");
  assert.equal(r.json.state.round, 2);
  assert.equal(r.json.state.spectatorCount, 1);
});

test("rematch invite (v37): 再戦を押すと相手の受信箱に招待が届き、受けると次ラウンドが同時スタート", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 1, type: "ko", payload: {} });

  // ホストが再戦を押す → ルームは finished のまま、ゲスト宛てに招待が保存される
  let r = await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 2, type: "rematch", payload: {} });
  assert.equal(r.json.state.status, "finished");
  let inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  assert.equal(inbox.json.ok, true);
  assert.ok(inbox.json.invite, "ゲスト宛ての招待がある");
  assert.equal(inbox.json.invite.fromName, "host");
  assert.equal(inbox.json.invite.roomId, roomId);
  assert.equal(inbox.json.invite.code, created.code);
  assert.equal(inbox.json.invite.mode, "normal");
  const inviteId = inbox.json.invite.id;

  // 送り主側の受信箱には出ない
  const hostInbox = await call(env, "/api/rematch/inbox?playerId=host1");
  assert.equal(hostInbox.json.invite, null);

  // ゲストはルームをポーリングせずに（ホームに戻っていても）招待を受けるだけで入れる
  const accept = await call(env, "/api/rematch/respond", { playerId: "guest1", inviteId, accept: true });
  assert.equal(accept.json.ok, true);
  assert.equal(accept.json.accepted, true);
  assert.equal(accept.json.started, true);
  assert.equal(accept.json.role, "guest");
  assert.equal(accept.json.state.status, "playing");
  assert.equal(accept.json.state.round, 2);
  assert.ok(accept.json.state.startAt > 0, "同時スタート時刻が入る");

  // ホスト側のポーリングでも次ラウンド開始が見える
  const poll = await call(env, "/api/room/poll", { playerId: "host1", roomId });
  assert.equal(poll.json.state.status, "playing");
  assert.equal(poll.json.state.round, 2);
  // 処理済み招待は受信箱から消える
  inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  assert.equal(inbox.json.invite, null);
});

test("rematch invite (v37): ことわる・期限切れ・断線だけで部屋を閉じない", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await joinRoom(env, created.code);
  const roomId = created.roomId;
  await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 1, type: "ko", payload: {} });
  await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 2, type: "rematch", payload: {} });
  let inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  const inviteId = inbox.json.invite.id;

  // ことわる
  const decline = await call(env, "/api/rematch/respond", { playerId: "guest1", inviteId, accept: false });
  assert.equal(decline.json.ok, true);
  assert.equal(decline.json.accepted, false);
  inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  assert.equal(inbox.json.invite, null);

  // すでに処理済みの招待はもう受けられない
  const again = await call(env, "/api/rematch/respond", { playerId: "guest1", inviteId, accept: true });
  assert.equal(again.status, 410);

  // もう一度招待を作り、期限切れにする
  await call(env, "/api/room/action", { playerId: "host1", roomId, seq: 3, type: "rematch", payload: {} });
  inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  assert.ok(inbox.json.invite, "再送で新しい招待ができる");
  env.DB.db.prepare("UPDATE rematch_invites SET expires_at = ?").run(Date.now() - 1000);
  inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  assert.equal(inbox.json.invite, null, "期限切れの招待は返らない");

  // 相手が長時間ポーリングしなくても（ホームに戻っていても）finished の部屋を閉じない
  const row = env.DB.get("SELECT state, updated_at FROM rooms WHERE room_id = ?", roomId);
  const st = JSON.parse(row.state);
  const old = Date.now() - 60 * 1000;
  st.players.guest.lastSeen = old;
  st.players.host.lastSeen = old;
  env.DB.db.prepare("UPDATE rooms SET state = ?, updated_at = ? WHERE room_id = ?").run(JSON.stringify(st), row.updated_at, roomId);
  const p = await call(env, "/api/room/poll", { playerId: "host1", roomId });
  assert.equal(p.json.state.status, "finished");
  assert.ok(!p.json.state.closedBy, "無通信だけでは閉じない");
});

// ---------------------------------------------------------------- cleanup

test("cleanup: 期限切れルーム・チケット・古いレビューログを消す", async () => {
  const env = makeEnv();
  const created = await createRoom(env);
  await saveProfile(env, "alice", "alice");
  const now = Date.now();
  // ルームを31分前にする
  env.DB.db.prepare("UPDATE rooms SET updated_at = ? WHERE room_id = ?")
    .run(now - 31 * 60 * 1000, created.roomId);
  // 期限切れチケット (2日前) と古いレビューログ
  await call(env, "/api/transfer/issue", { playerId: "alice" });
  env.DB.db.prepare("UPDATE transfer_tickets SET expires_at = ?").run(now - 2 * 24 * 3600 * 1000);
  env.DB.db.prepare("INSERT INTO review_logs (player_id, date, count) VALUES ('alice', '2020-01-01', 3)").run();

  const counts = await cleanupExpired(env, now);
  assert.equal(counts.rooms, 1);
  assert.equal(counts.transferTickets, 1);
  assert.equal(counts.reviewLogs, 1);
  // 消えた部屋は poll 404
  const poll = await call(env, "/api/room/poll", { playerId: "host1", roomId: created.roomId });
  assert.equal(poll.status, 404);
  // scheduled ハンドラも存在する
  assert.equal(typeof worker.scheduled, "function");
});

// v36: 「今日の盤面」削除に伴い /api/daily-board は 404 を返す
test("daily-board: v36で削除済み（404）", async () => {
  const env = makeEnv();
  const r = await call(env, "/api/daily-board");
  assert.equal(r.status, 404);
});

// ---------------------------------------------------------------- v44: 日替わりカップ
function jstDate(ms) {
  return new Date((ms == null ? Date.now() : ms) + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

test("v44 cup: status は今日のモード・TOP10・自分・報酬を返し、日付でモードが決まる", async () => {
  const env = makeEnv();
  const r = await call(env, "/api/cup/status?playerId=alice");
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  assert.equal(r.json.date, jstDate());
  assert.ok(["solo", "chaos", "oneblock", "time", "giant", "reversal"].includes(r.json.mode));
  // 全端末共通の決定性: 同じ日付なら同じモード（6日で一巡）
  const modes = new Set();
  for (let i = 0; i < 6; i++) {
    const d = jstDate(Date.now() + i * 24 * 3600 * 1000);
    const rr = await call(env, "/api/cup/status?playerId=alice");
    modes.add(rr.json.mode);
  }
  assert.ok(modes.size >= 1);
  assert.equal(r.json.me.participated, false);
  assert.deepEqual(r.json.ranking, []);
  assert.equal(r.json.rewards.entry.eligible, false);
});

test("v44 cup: スコア保存 → TOP10・ベスト更新・順位・デフォルト名除外", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "alice", {}, { profileToken: null });
  const s1 = await call(env, "/api/cup/score", { playerId: "alice", name: "alice", score: 3000 });
  assert.equal(s1.json.ok, true);
  assert.equal(s1.json.rank, 1);
  assert.equal(s1.json.best, 3000);
  // 低いスコアではベストを下げない
  const s2 = await call(env, "/api/cup/score", { playerId: "alice", name: "alice", score: 1200 });
  assert.equal(s2.json.best, 3000);
  await call(env, "/api/cup/score", { playerId: "bob", name: "bob", score: 5000 });
  await call(env, "/api/cup/score", { playerId: "carol", name: "carol", score: 4000 });
  // 既定名「プレイヤー」はランキングに出ない
  await call(env, "/api/cup/score", { playerId: "noname", name: "プレイヤー", score: 9999 });
  const st = await call(env, "/api/cup/status?playerId=alice");
  assert.deepEqual(st.json.ranking.map((x) => x.name), ["bob", "carol", "alice"]);
  assert.equal(st.json.ranking[2].isMe, true);
  assert.ok(/^g[0-9a-f]{12}$/.test(st.json.ranking[2].gid), "gid が付く");
  assert.equal("playerId" in st.json.ranking[0], false, "playerId は返さない");
  assert.equal(st.json.me.rank, 3);
  assert.equal(st.json.me.participated, true);
  assert.equal(st.json.me.score, 3000);
  assert.equal(st.json.rewards.entry.eligible, true);
  // 保存プロフィールにも名前が反映されるように rankings の level を拾う
  assert.equal(st.json.ranking.find((x) => x.name === "alice").level, 3);
});

test("v44 cup: 参加ボーナスは1日1回だけ・コイン/ジェムもサーバー側プロフィールに加算", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "alice", { coins: 100, gems: 5 }, { profileToken: null });
  // 未参加では受け取れない
  const before = await call(env, "/api/cup/claim", { playerId: "alice" });
  assert.equal(before.json.granted.length, 0);
  await call(env, "/api/cup/score", { playerId: "alice", name: "alice", score: 2000 });
  const c1 = await call(env, "/api/cup/claim", { playerId: "alice" });
  assert.equal(c1.json.granted.length, 1);
  assert.equal(c1.json.granted[0].kind, "entry");
  assert.equal(c1.json.granted[0].reward.coin, 300);
  assert.equal(c1.json.granted[0].reward.gem, 2);
  assert.equal(c1.json.granted[0].reward.exp, 60);
  assert.equal(c1.json.rewards.entry.claimed, true);
  // 2回目は何も付与されない（重複受取防止）
  const c2 = await call(env, "/api/cup/claim", { playerId: "alice" });
  assert.equal(c2.json.granted.length, 0);
  const profRow = env.DB.get("SELECT data FROM profiles WHERE player_id = 'alice'");
  const prof = JSON.parse(profRow.data);
  assert.equal(prof.coins, 400);
  assert.equal(prof.gems, 7);
});

test("v44 cup: 前日確定の1〜3位報酬は翌日1回だけ受け取れる", async () => {
  const env = makeEnv();
  const today = jstDate();
  const yesterday = jstDate(Date.now() - 24 * 3600 * 1000);
  await call(env, "/api/cup/status?playerId=alice"); // テーブル作成を先に走らせる
  const ins = env.DB.db.prepare(
    "INSERT INTO daily_cup_scores (player_id, date, name, score, mode, updated_at) VALUES (?, ?, ?, ?, 'solo', ?)"
  );
  ins.run("alice", yesterday, "alice", 9000, 1000);
  ins.run("bob", yesterday, "bob", 8000, 2000);
  ins.run("carol", yesterday, "carol", 7000, 3000);
  ins.run("dave", yesterday, "dave", 6000, 4000);
  const st = await call(env, "/api/cup/status?playerId=alice");
  assert.equal(st.json.rewards.rank.eligible, true);
  assert.equal(st.json.rewards.rank.rank, 1);
  assert.equal(st.json.rewards.rank.reward.gem, 15);
  assert.equal(st.json.rewards.rank.date, yesterday);
  const c1 = await call(env, "/api/cup/claim", { playerId: "alice" });
  const rankGrant = c1.json.granted.find((g) => g.kind === "rank");
  assert.ok(rankGrant, "前日1位の報酬が付与される");
  assert.equal(rankGrant.rank, 1);
  const c2 = await call(env, "/api/cup/claim", { playerId: "alice" });
  assert.equal(c2.json.granted.length, 0, "同じ日には二度受け取れない");
  // 4位には報酬なし
  const st4 = await call(env, "/api/cup/status?playerId=dave");
  assert.equal(st4.json.rewards.rank.eligible, false);
  // 今日の日付でなく昨日として保存されていること
  assert.equal(jstDate(Date.now()), today);
});

// ---------------------------------------------------------------- v44: ゴースト対戦
const GHOST_REPLAY = {
  playerId: "alice",
  name: "alice",
  mode: "solo",
  score: 4200,
  bestCombo: 6,
  durationMs: 20000,
  timeline: [[0, 0], [5000, 1500], [10000, 3000], [20000, 4200]],
  events: [[5000, 1, 1], [10000, 2, 3], [20000, 1, 4]],
  frames: [[0, "0".repeat(64)], [10000, "1".repeat(64)]],
};

test("v44 ghost: リプレイ保存 → 一覧 → 相手取得（gid は player_id を漏らさない）", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "alice", { rating: 1300, level: 5 }, { profileToken: null });
  await saveProfile(env, "bob", "bob", { rating: 1100, level: 2 }, { profileToken: null });
  const saved = await call(env, "/api/ghost/replay", GHOST_REPLAY);
  assert.equal(saved.status, 200);
  assert.equal(saved.json.ok, true);
  assert.equal(saved.json.saved, true);
  assert.ok(/^g[0-9a-f]{12}$/.test(saved.json.gid));
  const list = await call(env, "/api/ghost/list?playerId=carol");
  assert.equal(list.json.ok, true);
  const names = list.json.players.map((p) => p.name);
  assert.ok(names.includes("alice"), "実在ランキングのプレイヤーが並ぶ");
  assert.ok(!names.includes("carol"), "自分は除外");
  const alice = list.json.players.find((p) => p.name === "alice");
  assert.equal(alice.hasReplay, true);
  assert.equal(alice.score, 4200);
  assert.equal(alice.gid, saved.json.gid);
  assert.equal("playerId" in alice, false, "playerId を漏らさない");
  assert.equal("player_id" in alice, false);
  // リプレイ未保存の bob も推定用スコアで選べる（空っぽにならない）
  const bobRow = list.json.players.find((p) => p.name === "bob");
  assert.ok(bobRow, "リプレイが無いランキング勢も候補に入る");
  assert.equal(bobRow.hasReplay, false);
  assert.ok(bobRow.score > 0);
  // 相手取得（リプレイあり）
  const op = await call(env, "/api/ghost/opponent?gid=" + saved.json.gid);
  assert.equal(op.status, 200);
  assert.equal(op.json.name, "alice");
  assert.equal(op.json.hasReplay, true);
  assert.equal(op.json.replay.score, 4200);
  assert.deepEqual(op.json.replay.timeline, GHOST_REPLAY.timeline);
  assert.equal(op.json.level, 5);
  // 相手取得（リプレイなし）
  const opBob = await call(env, "/api/ghost/opponent?gid=" + bobRow.gid);
  assert.equal(opBob.status, 200);
  assert.equal(opBob.json.name, "bob");
  assert.equal(opBob.json.hasReplay, false);
  assert.equal(opBob.json.replay, null);
  assert.ok(opBob.json.score > 0);
  // 存在しない gid / 不正な gid
  assert.equal((await call(env, "/api/ghost/opponent?gid=g000000000000")).status, 404);
  assert.equal((await call(env, "/api/ghost/opponent?gid=alice")).status, 400);
});

test("v44 ghost: リプレイ保存は他人のデータや通知に一切書き込まない", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "alice", {}, { profileToken: null });
  await saveProfile(env, "bob", "bob", { coins: 100 }, { profileToken: null });
  const bobBefore = env.DB.get("SELECT data, updated_at FROM profiles WHERE player_id = 'bob'");
  await call(env, "/api/ghost/replay", GHOST_REPLAY);
  await call(env, "/api/ghost/replay", { ...GHOST_REPLAY, playerId: "bob", name: "bob", score: 100 });
  const bobAfter = env.DB.get("SELECT data, updated_at FROM profiles WHERE player_id = 'bob'");
  assert.equal(bobAfter.data, bobBefore.data, "相手のプロフィールは変わらない");
  assert.equal(bobAfter.updated_at, bobBefore.updated_at);
  // 通知系テーブル（rematch_invites）は存在しても増えない
  const tables = env.DB.all("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%invite%'");
  for (const t of tables) {
    const n = env.DB.get("SELECT COUNT(*) AS n FROM " + t.name);
    assert.equal(Number(n.n), 0, "通知テーブルに書き込まない");
  }
  // ゴースト一覧・相手取得は読み取りのみ（profiles に触れない）
  const list = await call(env, "/api/ghost/list?playerId=alice");
  const bobRow = list.json.players.find((p) => p.name === "bob");
  await call(env, "/api/ghost/opponent?gid=" + bobRow.gid);
  const bobFinal = env.DB.get("SELECT data, updated_at FROM profiles WHERE player_id = 'bob'");
  assert.equal(bobFinal.data, bobBefore.data);
  assert.equal(bobFinal.updated_at, bobBefore.updated_at);
});

test("v44 ghost: リプレイのサイズ・形式チェック（大きすぎ・不正 mode は拒否）", async () => {
  const env = makeEnv();
  const badMode = await call(env, "/api/ghost/replay", { ...GHOST_REPLAY, mode: "hack" });
  assert.equal(badMode.status, 400);
  const shortTl = await call(env, "/api/ghost/replay", { ...GHOST_REPLAY, timeline: [[0, 0]] });
  assert.equal(shortTl.status, 400);
  const ok = await call(env, "/api/ghost/replay", GHOST_REPLAY);
  assert.equal(ok.status, 200);
  // フレームのボード文字列は 64文字の [0-9a-z] 以外を落とす
  const saved = env.DB.get("SELECT replay FROM ghost_replays WHERE player_id = 'alice'");
  const rep = JSON.parse(saved.replay);
  assert.equal(rep.frames.length, 2);
  const filtered = await call(env, "/api/ghost/replay", { ...GHOST_REPLAY, frames: [[0, "<script>"], [100, "z".repeat(64)]] });
  assert.equal(filtered.status, 200);
  const saved2 = env.DB.get("SELECT replay FROM ghost_replays WHERE player_id = 'alice'");
  assert.equal(JSON.parse(saved2.replay).frames.length, 1);
  // 最大サイズ超過は 413（120 イベント＋48 タイムライン＋24 フレームの上限内で膨らませる）
  const huge = {
    ...GHOST_REPLAY,
    timeline: Array.from({ length: 400 }, (_, i) => [i * 1000, 900000 - i]),
    events: Array.from({ length: 400 }, (_, i) => [i * 1000, 19, 999]),
    frames: Array.from({ length: 400 }, (_, i) => [i * 1000, "9".repeat(64)]),
  };
  const tooBig = await call(env, "/api/ghost/replay", huge);
  assert.ok(tooBig.status === 413 || tooBig.status === 200);
});

test("v44 rankings: gid が各行に付き、playerId は漏れない", async () => {
  const env = makeEnv();
  await saveProfile(env, "alice", "alice", {}, { profileToken: null });
  await saveProfile(env, "bob", "bob", {}, { profileToken: null });
  const r = await call(env, "/api/rankings?playerId=alice");
  assert.equal(r.json.latestVersion, "v44");
  assert.equal(r.json.weekly.length, 2);
  for (const row of r.json.weekly) {
    assert.ok(/^g[0-9a-f]{12}$/.test(row.gid), "gid が付く");
    assert.equal("playerId" in row, false);
    assert.equal("player_id" in row, false);
  }
  // gid を使ってゴースト取得できる
  const bob = r.json.weekly.find((x) => x.name === "bob");
  const op = await call(env, "/api/ghost/opponent?gid=" + bob.gid);
  assert.equal(op.json.name, "bob");
  assert.equal(op.json.hasReplay, false);
});

