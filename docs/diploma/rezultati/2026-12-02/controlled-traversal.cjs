const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { io } = require("socket.io-client");
const { PrismaClient } = require("@prisma/client");
const { appendFileSync } = require("node:fs");
const timer = require("node:timers/promises");
const db = new PrismaClient();
const variant = process.env.AUDIT_VARIANT;
const size = Number(process.env.AUDIT_SIZE);
const phase = process.env.AUDIT_PHASE;
const out = process.env.AUDIT_RAW;
const api = "http://127.0.0.1:43202";
const sockets = [];
const write = data => appendFileSync(out, JSON.stringify({ variant, size, phase, ...data }) + "\n");
const ms = () => performance.now();
async function connect(role) {
  const s = io(api, { autoConnect: false, transports: ["websocket"], reconnection: false,
    extraHeaders: { Origin: "http://localhost:3000" } });
  sockets.push(s);
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("connect timeout")), 5000);
    s.once("connect", () => { clearTimeout(t); resolve(); });
    s.once("connect_error", err => { clearTimeout(t); reject(err); });
    s.connect();
  });
  const result = await ack(s, "user_join", { role, ...(role === "admin" ? {secret: process.env.OPERATOR_SECRET} : {}) });
  return [s, result.result];
}
async function ack(socket, event, body, allowThrottle = false) {
  const start = ms();
  const result = await socket.timeout(15000).emitWithAck(event, body);
  const duration = ms() - start;
  if (!result.ok && allowThrottle && result.code === "RATE_LIMITED") {
    const wait = ms();
    await timer.setTimeout(result.retryAfterMs + 50);
    write({kind:"throttle", event, duration, waited:ms()-wait, reply:result});
    return ack(socket, event, body, allowThrottle);
  }
  assert.equal(result.ok, true, JSON.stringify({event, result}));
  const {auditReadMs, ...application} = result;
  return { result, duration, bytes: Buffer.byteLength(JSON.stringify(application)), auditReadMs };
}
function item(op) {
  const page = op.result;
  return {ms:op.duration, bytes:op.bytes, historyRows:page.history ?
    page.history.length + Number(page.hasMore) : 0, embeddedReadMs:op.auditReadMs ?? null};
}
async function current(id) {
  return (await db.conversation.findUniqueOrThrow({where:{id}})).operatorLastReadSequence;
}
async function main() {
  const [v, visitor] = await connect("visitor");
  const [op] = await connect("admin");
  const id = visitor.identity.conversationId;
  const seed = await db.message.createManyAndReturn({data:Array.from({length:size}, (_,i) => ({
    id: `seed-${i}`, conversationId:id, clientMessageId:`seed-${i}`, senderId:visitor.identity.id,
    content:`seed ${String(i).padStart(5,"0")} ${"x".repeat(80)}`, createdAt:new Date(1760000000000 + i)
  }))});
  seed.sort((a,b)=>a.sequence-b.sequence);
  const highest = seed.at(-1).sequence;
  async function select(cursor, socket = op, allowThrottle = false) {
    return ack(socket,"select_conversation",{conversationId:id,...(cursor==null?{}:{cursor})},allowThrottle);
  }
    const warm = await select();
  assert.equal(warm.result.history.at(-1).sequence, highest);
  await db.conversation.update({where:{id},data:{operatorLastReadSequence:null}});
  const [reader] = await connect("admin");
  const begin = ms();
  let page = await select(null,reader,true);
  const read = variant === "A" ? null : await ack(reader,"mark_read",{conversationId:id,sequence:highest});
  let list = page.result.history;
  const pages = [item(page)];
  while (page.result.hasMore) {
    page = await select(page.result.nextCursor,reader,true);
    list = [...page.result.history,...list];
    pages.push(item(page));
  }
  const elapsed = ms()-begin;
  assert.deepEqual(list.map(m=>m.id),seed.map(m=>m.id));
  assert.equal(await current(id),highest);
  write({kind:"full-traversal",elapsed,pages,read:read&&item(read),verifiedRows:list.length});
}
main().catch(e=>{write({kind:"failed", error:e.stack});console.error(e);process.exitCode=1;})
  .finally(async()=>{for(const socket of sockets) socket.disconnect(); await db.$disconnect();});
