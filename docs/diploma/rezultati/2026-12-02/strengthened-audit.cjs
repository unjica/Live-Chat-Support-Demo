#!/usr/bin/env node
// Local benchmark for diploma hypotheses H1/H3. Never run against production.
// Limits: N_LATENCY <= 110 and VISITORS <= 110 (120 events/socket/min).
// Usage: API_URL=http://127.0.0.1:43201 OPERATOR_SECRET=... node scripts/bench/latency-and-concurrency.cjs
// The backend must run with CLIENT_IP_HEADER=x-real-ip so each simulated visitor gets
// its own handshake bucket (60/min per IP); every client sends a distinct X-Real-IP.
const assert = require("node:assert/strict");
const { io } = require("socket.io-client");
const { randomUUID } = require("crypto");
const { performance } = require("perf_hooks");
const API = process.env.API_URL || "http://127.0.0.1:43201";
const ORIGIN = process.env.ORIGIN || "http://localhost:3000";
const SECRET = process.env.OPERATOR_SECRET;
const N_LAT = Number(process.env.N_LATENCY || 100);
const VISITORS = Number(process.env.VISITORS || 100);
const PER_VISITOR = Number(process.env.PER_VISITOR || 5);
if (!SECRET) throw new Error("OPERATOR_SECRET required");
{
  const u = new URL(API);
  if (u.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) throw new Error("Local API only");
}
let ip = 0;
const mk = () => {
  ip++;
  return io(API, { transports: ["websocket"], forceNew: true, reconnection: false,
    extraHeaders: { Origin: ORIGIN, "X-Real-IP": `10.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}` } });
};
const conn = (s) => new Promise((r, j) => { s.once("connect", r); s.once("connect_error", j); });
const ack = (s, e, d) => s.timeout(10000).emitWithAck(e, d);
const stats = (a) => {
  const s = [...a].sort((x, y) => x - y), q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, min: s[0], p50: q(0.5), p95: q(0.95), p99: q(0.99), max: s[s.length - 1],
    mean: s.reduce((x, y) => x + y, 0) / s.length };
};
const fmt = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "number" ? +v.toFixed(2) : v]));
(async () => {
  const op = mk(); await conn(op);
  if (!(await ack(op, "user_join", { role: "admin", secret: SECRET })).ok) throw new Error("operator join failed");
  // 1) Latency: visitor send -> operator receive_message, and operator reply -> visitor receive.
  const v = mk(); await conn(v);
  const cid = (await ack(v, "user_join", { role: "visitor" })).identity.conversationId;
  const waitFor = (s, content) => new Promise((r) => {
    const h = (m) => { if (m.content === content) { s.off("receive_message", h); r(performance.now()); } };
    s.on("receive_message", h);
  });
  const up = [], down = [], ackT = [];
  for (let i = 0; i < N_LAT; i++) {
    const c = `bench-${i}-${randomUUID()}`;
    const t0 = performance.now(); const got = waitFor(op, c);
    if (!(await ack(v, "send_message", { conversationId: cid, clientMessageId: randomUUID(), content: c })).ok) throw new Error(`visitor send ${i} rejected`);
    ackT.push(performance.now() - t0); up.push((await got) - t0);
    const r = `reply-${c}`; const t1 = performance.now(); const back = waitFor(v, r);
    if (!(await ack(op, "send_message", { conversationId: cid, clientMessageId: randomUUID(), content: r })).ok) throw new Error(`operator reply ${i} rejected`);
    down.push((await back) - t1);
  }
  v.disconnect(); op.disconnect();
  // Fresh operator socket: the server allows 120 events per socket per minute.
  const op2 = mk(); await conn(op2);
  if (!(await ack(op2, "user_join", { role: "admin", secret: SECRET })).ok) throw new Error("operator join failed");
  // 2) Concurrency + isolation: VISITORS connect at once, all send in parallel; operator replies to each.
  const vs = Array.from({ length: VISITORS }, mk);
  const t2 = performance.now();
  await Promise.all(vs.map(conn));
  const joins = await Promise.all(vs.map((s) => ack(s, "user_join", { role: "visitor" })));
  const connectMs = performance.now() - t2;
  const ids = joins.map((j) => j.identity.conversationId);
  const seen = vs.map(() => []);
  const operatorMessages = [];
  vs.forEach((s, i) => s.on("receive_message", (m) => seen[i].push(m)));
  op2.on("receive_message", (m) => operatorMessages.push(m));
  const t3 = performance.now();
  const sends = await Promise.all(vs.flatMap((s, i) => Array.from({ length: PER_VISITOR }, (_, k) =>
    ack(s, "send_message", { conversationId: ids[i], clientMessageId: randomUUID(), content: `c${i}-${k}` }))));
  const replies = await Promise.all(ids.map((id, i) =>
    ack(op2, "send_message", { conversationId: id, clientMessageId: randomUUID(), content: `r${i}` })));
  await new Promise((r) => setTimeout(r, 1500));
  const burstMs = performance.now() - t3;
  const reader = mk();
  await conn(reader);
  assert((await ack(reader, "user_join", { role: "admin", secret: SECRET })).ok);
  const histories = [];
  for (const id of ids) histories.push(await ack(reader, "select_conversation", { conversationId: id }));
  console.log(JSON.stringify({ date: new Date().toISOString(), node: process.version, ids, sends, replies,
    seen, operatorMessages, histories, latency: { up, down, ackT }, connectMs, burstMs }));
  assert.equal(new Set(ids).size, VISITORS);
  assert.equal(operatorMessages.length, VISITORS * (PER_VISITOR + 1));
  assert.equal(new Set(operatorMessages.map(m => m.id)).size, operatorMessages.length);
  for (const [i, id] of ids.entries()) {
    const expected = [...sends.slice(i * PER_VISITOR, (i + 1) * PER_VISITOR), replies[i]];
    assert(expected.every(r => r.ok));
    const ordered = expected.map(r => r.message).sort((a, b) => a.sequence - b.sequence);
    assert.equal(new Set(ordered.map(m => m.id)).size, PER_VISITOR + 1);
    assert(ordered.every((m, j) => m.conversationId === id && (!j || m.sequence > ordered[j - 1].sequence)));
    for (const rows of [seen[i], operatorMessages.filter(m => m.conversationId === id), histories[i].history]) {
      assert.deepEqual(rows.map(m => [m.id, m.sequence, m.conversationId, m.content]),
        ordered.map(m => [m.id, m.sequence, m.conversationId, m.content]));
    }
    assert(histories[i].ok && !histories[i].hasMore);
  }
  vs.forEach(s => s.disconnect()); op2.disconnect(); reader.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
