// start-sync.test.mjs — オンライン対戦の同時スタート（参加側先行の修正）
// 実行: node --test tests/start-sync.test.mjs
//
// ユーザー報告（2026-12-21）: 対戦開始時に参加側が先に始まってしまう。
// 原因は2つ:
//  1. startAt が join 確定時刻+固定遅延で、join 応答で即知る参加側に対し
//     ホストは待機ポーリング（間隔+RTT）で知るぶん遅れた（再戦でも
//     「受けた側は即時／招待した側はポーリング待ち」の非対称があった）。
//  2. 時計ズレ推定 serverNow + RTT/2 が、join のような重い処理を含む応答で
//     ズレを過大評価し、参加側のカウントダウンが早く終わっていた。
// 修正: 両者が対戦画面に入って startAck を送ってから開始時刻を確定し、
// それまでは両者とも凍結＋サーバー側でも開始前の操作を適用しない。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  fetchHandler,
  MATCH_START_LEAD_MS,
  MATCH_START_DELAY_MS,
} from "../src/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appJs = readFileSync(join(root, "public/js/app.js"), "utf8");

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
}
const makeEnv = () => ({ DB: new FakeD1() });

async function call(env, path, body) {
  const init = { method: body === undefined ? "GET" : "POST", headers: {} };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await fetchHandler(new Request("http://test" + path, init), env);
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

// 部屋を作って guest を入れる。seq はプレイヤーごとに採番する小さなヘルパー。
async function makeMatch(env) {
  const seq = { host1: 0, guest1: 0 };
  const act = (playerId, roomId, type, payload = {}) =>
    call(env, "/api/room/action", {
      playerId, roomId, seq: ++seq[playerId], type, payload,
    });
  const created = await call(env, "/api/room/create", {
    playerId: "host1", name: "host", mode: "normal",
  });
  assert.equal(created.json.ok, true);
  const roomId = created.json.roomId;
  const joined = await call(env, "/api/room/join", {
    playerId: "guest1", name: "guest", code: created.json.code,
  });
  assert.equal(joined.json.ok, true);
  return { roomId, code: created.json.code, joined, act };
}

// 開始時刻を過去へずらして「開始済み」にする（実時間で待たないため）
function forceStarted(env, roomId) {
  const row = env.DB.db
    .prepare("SELECT state FROM rooms WHERE room_id = ?")
    .get(roomId);
  const state = JSON.parse(row.state);
  state.startAt = Date.now() - 1000;
  state.startConfirmed = true;
  env.DB.db
    .prepare("UPDATE rooms SET state = ? WHERE room_id = ?")
    .run(JSON.stringify(state), roomId);
}

// ------------------------------------------------------------- サーバー側

test("join直後は開始時刻が未確定（仮時刻）で、参加側だけでは確定しない", async () => {
  const env = makeEnv();
  const before = Date.now();
  const { roomId, joined, act } = await makeMatch(env);
  const st = joined.json.state;
  assert.equal(st.status, "playing");
  assert.equal(st.startConfirmed, false, "join時点では未確定");
  assert.ok(
    st.startAt >= before + MATCH_START_DELAY_MS - 1000 &&
      st.startAt <= Date.now() + MATCH_START_DELAY_MS + 1000,
    "仮時刻は now+PROVISIONAL"
  );
  // 参加側（guest）が先に入場 ack しても確定しない＝先行できない
  let r = await act("guest1", roomId, "startAck");
  assert.equal(r.json.state.startConfirmed, false);
  assert.equal(r.json.state.startAt, st.startAt, "仮時刻のまま");
  // ホストも入場して初めて確定し、確定時刻は ack 時刻+LEAD
  const ackAt = Date.now();
  r = await act("host1", roomId, "startAck");
  assert.equal(r.json.state.startConfirmed, true);
  assert.ok(r.json.state.startAt >= ackAt + MATCH_START_LEAD_MS - 1000);
  assert.ok(r.json.state.startAt <= Date.now() + MATCH_START_LEAD_MS + 1000);
  // 再送 ack は冪等（開始時刻が後ろへずれない）
  const confirmedAt = r.json.state.startAt;
  r = await act("host1", roomId, "startAck");
  assert.equal(r.json.state.startAt, confirmedAt);
});

test("開始前は attack/update/ko がサーバーで適用されない（どちらも先行できない）", async () => {
  const env = makeEnv();
  const { roomId, act } = await makeMatch(env);
  // 未確定の間
  let r = await act("guest1", roomId, "attack", { junk: 10 });
  assert.equal(r.json.state.players.host.pendingJunk, 0, "おじゃまは届かない");
  const board = new Array(64).fill(1);
  r = await act("guest1", roomId, "update", { board, score: 999, combo: 9 });
  assert.equal(r.json.state.players.guest.score, 0, "スコアも進まない");
  assert.ok(r.json.state.players.guest.board.every((c) => c === 0));
  r = await act("guest1", roomId, "ko");
  assert.equal(r.json.state.status, "playing", "開始前KOで終わらない");
  // 両者 ack で確定したあと、開始時刻まではまだ適用されない
  await act("guest1", roomId, "startAck");
  await act("host1", roomId, "startAck");
  r = await act("host1", roomId, "attack", { junk: 10 });
  assert.equal(r.json.state.players.guest.pendingJunk, 0, "確定後・開始前も不可");
  // 開始時刻を過ぎれば通常どおり適用される
  forceStarted(env, roomId);
  r = await act("host1", roomId, "attack", { junk: 10 });
  assert.ok(r.json.state.players.guest.pendingJunk > 0, "開始後は攻撃が通る");
});

test("再戦（両者ready）でも開始時刻は両者ackで確定する", async () => {
  const env = makeEnv();
  const { roomId, act } = await makeMatch(env);
  forceStarted(env, roomId);
  let r = await act("guest1", roomId, "ko");
  assert.equal(r.json.state.status, "finished");
  await act("host1", roomId, "rematch");
  r = await act("guest1", roomId, "rematch");
  assert.equal(r.json.state.status, "playing");
  assert.equal(r.json.state.round, 2);
  assert.equal(r.json.state.startConfirmed, false, "2人目のreadyだけでは確定しない");
  // 先に ack した側だけでは確定せず、両者そろって確定する
  r = await act("guest1", roomId, "startAck");
  assert.equal(r.json.state.startConfirmed, false);
  const ackAt = Date.now();
  r = await act("host1", roomId, "startAck");
  assert.equal(r.json.state.startConfirmed, true);
  assert.ok(r.json.state.startAt >= ackAt + MATCH_START_LEAD_MS - 1000);
});

test("再戦招待を受けた側も、両者ackまでは開始時刻が確定しない", async () => {
  const env = makeEnv();
  const { roomId, act } = await makeMatch(env);
  forceStarted(env, roomId);
  await act("guest1", roomId, "ko");
  await act("host1", roomId, "rematch"); // 招待を送る側
  const inbox = await call(env, "/api/rematch/inbox?playerId=guest1");
  assert.ok(inbox.json.invite && inbox.json.invite.id, "招待が届く");
  const accept = await call(env, "/api/rematch/respond", {
    playerId: "guest1", inviteId: inbox.json.invite.id, accept: true,
  });
  assert.equal(accept.json.state.status, "playing");
  assert.equal(
    accept.json.state.startConfirmed, false,
    "受けた側が即座に開始時刻を確定させて先行しない"
  );
  let r = await act("guest1", roomId, "startAck");
  assert.equal(r.json.state.startConfirmed, false, "招待した側の入場待ち");
  r = await act("host1", roomId, "startAck");
  assert.equal(r.json.state.startConfirmed, true);
});

test("ルーム応答に serverRecvAt/serverNow が付き、処理時間を除いて推定できる", async () => {
  const env = makeEnv();
  const { joined } = await makeMatch(env);
  assert.ok(Number(joined.json.serverRecvAt) > 0);
  assert.ok(Number(joined.json.serverNow) >= Number(joined.json.serverRecvAt));
});

// ------------------------------------------- 時計ズレ推定（app.js の写し）
// noteServerTime と同じ規則の純粋版。app.js 側の実装が変わったらここも合わせる。
function makeOffsetEstimator() {
  const s = { offset: 0, has: false, bestRtt: Infinity, bestAt: 0 };
  return {
    get offset() { return s.offset; },
    note(serverNow, sentAt, serverRecvAt, receipt) {
      const rtt = Math.max(0, receipt - sentAt);
      let est;
      let netRtt = rtt;
      const recv = Number(serverRecvAt || 0);
      const nowS = Number(serverNow);
      if (recv > 0 && nowS >= recv) {
        est = ((recv - sentAt) + (nowS - receipt)) / 2;
        netRtt = Math.max(0, rtt - (nowS - recv));
      } else {
        est = nowS + rtt / 2 - receipt;
      }
      const stale = !s.has || receipt - s.bestAt > 60000;
      if (stale || netRtt <= s.bestRtt * 1.25 + 40) {
        s.offset = !s.has ? Math.round(est) : Math.round(s.offset * 0.5 + est * 0.5);
        if (stale || netRtt < s.bestRtt) s.bestRtt = netRtt;
        s.bestAt = receipt;
        s.has = true;
      }
    },
  };
}

test("時計推定: 重いjoin応答でも参加側のカウントダウンが早く終わらない", () => {
  // サーバー時計はクライアントより 2000ms 進んでいる（真のズレ +2000）
  const skew = 2000;
  const sentAt = 100000; // クライアント時刻
  const uplink = 100, processing = 2000, downlink = 100;
  const serverRecvAt = sentAt + uplink + skew;
  const serverNow = serverRecvAt + processing;
  const receipt = sentAt + uplink + processing + downlink;

  // 旧方式: serverNow + RTT/2 - 受信 = 真のズレ + 処理時間/2 だけ過大評価
  const oldEst = serverNow + (receipt - sentAt) / 2 - receipt;
  assert.equal(oldEst - skew, processing / 2, "旧方式は1000ms早く始まる偏り");

  // 新方式（NTP式）: 処理時間を除くので真のズレちょうど
  const est = makeOffsetEstimator();
  est.note(serverNow, sentAt, serverRecvAt, receipt);
  assert.equal(est.offset, skew);

  // 軽いポーリングで推定したあと、重い応答（serverRecvAt無しの旧サーバー形式）
  // が来ても推定は引っ張られない
  const est2 = makeOffsetEstimator();
  est2.note(sentAt + 50 + skew + 10, sentAt, sentAt + 50 + skew, sentAt + 110);
  assert.equal(est2.offset, skew);
  est2.note(serverNow, sentAt, 0, receipt); // 旧形式の重いサンプル
  assert.equal(est2.offset, skew, "重いサンプルは推定に使わない");
});

// ------------------------------- ポーリング遅延・時計ズレ下の同時開始シミュレーション
test("参加側が先に知っても、両者の実開始時刻（サーバー時刻）は同じ", () => {
  // サーバー時刻のタイムラインで再現する。
  const tJoin = 0; // join 確定（参加側はこの瞬間に部屋を知る）
  const hostLearnsAt = tJoin + 450 + 800; // 待機ポーリング間隔+RTT でホストが知る
  const guestAckAt = tJoin + 150; // 参加側は即 ack
  const hostAckAt = hostLearnsAt + 150; // ホストは知ってから ack
  // 開始時刻は両者 ack のあとに確定する（旧方式の join+固定遅延ではない）
  const startAt = Math.max(guestAckAt, hostAckAt) + MATCH_START_LEAD_MS;
  assert.ok(startAt > hostLearnsAt, "ホストが知る前に開始時刻が来ない");

  // 各クライアントは自分の時計ズレを推定で補正して startAt に凍結解除する。
  // ズレ ±1500ms、推定誤差 ±30ms でも実開始時刻の差は誤差ぶんだけ。
  const clients = [
    { name: "guest(参加側)", skew: -1500, estErr: 30, learnsAt: tJoin },
    { name: "host", skew: 1500, estErr: -30, learnsAt: hostLearnsAt },
  ];
  const effectiveStarts = clients.map((c) => {
    // クライアント時計 = サーバー時刻 - skew。推定ズレ = skew + estErr。
    // 凍結解除条件: クライアント時刻 + 推定ズレ >= startAt
    const unfreezeServerTime = startAt - c.estErr;
    // 知る前には始められないし、開始前にも始められない
    return Math.max(c.learnsAt, unfreezeServerTime);
  });
  assert.ok(
    Math.abs(effectiveStarts[0] - effectiveStarts[1]) <= 60,
    "実開始時刻の差は推定誤差ぶんだけ: " + effectiveStarts.join(",")
  );
  assert.ok(effectiveStarts[0] >= startAt - 60, "参加側が先行しない");
});

test("開始前は配置できない（クライアント側ゲートの確認）", () => {
  // doPlace / onPieceDown / bindBoardTap / useItem / onlineSendUpdate が
  // すべて onlineFrozen で止まること（凍結中はどちらも動けない）
  for (const fn of ["function doPlace", "function onPieceDown", "function useItem", "function onlineSendUpdate"]) {
    const i = appJs.indexOf(fn);
    assert.ok(i >= 0, fn + " がある");
    assert.ok(
      appJs.slice(i, i + 400).includes("onlineFrozen"),
      fn + " は凍結中に止まる"
    );
  }
  // 旧サーバー（startConfirmed 無し）では従来どおり startAt で数える後方互換
  assert.ok(appJs.includes("state.startConfirmed !== false"));
  // 対戦画面に入ったら ack を送り、確定時刻はポーリングで反映する
  assert.ok(appJs.includes("onlineSendStartAck"));
  assert.ok(appJs.includes("G.onlineStartConfirmed"));
});
