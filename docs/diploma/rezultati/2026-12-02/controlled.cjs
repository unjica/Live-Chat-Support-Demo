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
  async function mark(sequence) {
    return ack(op,"mark_read",{conversationId:id,sequence});
  }
  async function open(warmup) {
    await db.conversation.update({where:{id},data:{operatorLastReadSequence:null}});
    const begin = ms();
    const history = await select();
    const read = variant === "A" ? null : await mark(highest);
    const total = ms()-begin;
    assert.deepEqual(history.result.history.map(m=>m.id),seed.slice(variant==="C"?-50:0).map(m=>m.id));
    assert.equal(await current(id),highest);
    write({kind:"open",warmup,total,history:item(history),read:read&&item(read)});
  }
  async function live(i,warmup) {
    const content = `audit-live-${String(i).padStart(3,"0")}`;
    const before = await current(id);
    const received = new Promise((resolve,reject) => {
      const t = setTimeout(()=>reject(new Error("delivery timeout")),15000);
      op.once("receive_message",m=>{clearTimeout(t);resolve([m,ms()]);});
    });
    const begin = ms();
    const send = await ack(v,"send_message",{conversationId:id,clientMessageId:randomUUID(),content});
    const [message,t] = await received;
    assert.equal(message.id,send.result.message.id);
    assert.equal(message.content,content);
    if (phase==="gate") assert.equal(await current(id),before);
    const startRead = ms();
    const read = variant==="A" ? await select() : await mark(message.sequence);
    const complete = ms();
    assert.equal(read.result.operatorLastReadSequence,message.sequence);
    assert.equal(await current(id),message.sequence);
    write({kind:"live",warmup,deliveryMs:t-begin,send:item(send),read:item(read),
      deliveryBytes:Buffer.byteLength(JSON.stringify(message)),total:complete-begin,deliveryAndReadMs:t-begin+complete-startRead});
    return message;
  }
  if (phase==="gate") {
    await open(false);
    const liveMessage = await live(0,false);
    await mark(highest);
    assert.equal(await current(id),liveMessage.sequence);
    const bad = await op.timeout(5000).emitWithAck("mark_read",{conversationId:id,sequence:liveMessage.sequence+10000});
    assert.equal(bad.ok,false);
    assert.equal(await current(id),liveMessage.sequence);
    const [reader] = await connect("admin");
    let page = await select(null,reader);
    let list = page.result.history;
    while (page.result.hasMore) {
      page = await select(page.result.nextCursor,reader,true);
      list = [...page.result.history,...list];
    }
    assert.deepEqual(list.map(m=>m.id),[...seed.map(m=>m.id),liveMessage.id]);
    assert.equal(await current(id),liveMessage.sequence);
    write({kind:"gate",pass:true,verifiedRows:list.length});
  } else {
    for(let i=0;i<8;i++) await open(i<2);
    for(let i=0;i<32;i++) await live(i,i<2);
    if (phase==="profile") {
      const expected = await db.message.findMany({where:{conversationId:id},orderBy:{sequence:"asc"}});
      const [reader] = await connect("admin");
      const begin = ms();
      let page = await select(null,reader,true);
      let list = page.result.history;
      const pages = [item(page)];
      while (page.result.hasMore) {
        page = await select(page.result.nextCursor,reader,true);
        list = [...page.result.history,...list];
        pages.push(item(page));
      }
      const elapsed = ms()-begin;
      assert.deepEqual(list.map(m=>m.id),expected.map(m=>m.id));
      write({kind:"full-traversal",elapsed,pages,verifiedRows:list.length});
    }
  }
}
main().catch(e=>{write({kind:"failed", error:e.stack});console.error(e);process.exitCode=1;})
  .finally(async()=>{for(const socket of sockets) socket.disconnect(); await db.$disconnect();});
