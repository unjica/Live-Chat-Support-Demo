const assert = require("node:assert/strict");
const {createRequire} = require("node:module");
const {writeFileSync} = require("node:fs");
const {randomUUID} = require("node:crypto");
const {setTimeout:sleep} = require("node:timers/promises");
const load=createRequire(process.env.BENCH_SOURCE+"/package.json");
const {io}=load("socket.io-client");
const {chromium}=load("playwright");
const {PrismaClient}=load("@prisma/client");
const db=new PrismaClient();
const [count,tabs,delay,file]=process.argv.slice(2);
const total=+count, api="http://127.0.0.1:43519", origin="http://127.0.0.1:43105";
assert.equal(new URL(process.env.DATABASE_URL).hostname,"127.0.0.1");
const result={total,tabs:+tabs,delayMs:+delay,pacing:"100 messages/window, 10ms spacing, 60.25s between full windows",clients:[],sends:[]};
let browser;
const callers=[];
function write(){writeFileSync(file+".json",JSON.stringify(result));}
function enrich(t,data){
  t.bytes+=Buffer.byteLength(data.slice(data.indexOf("[")));
}
async function waitUntil(check,message,limit=12000){
  const expires=Date.now()+limit;
  while (!check() && Date.now()<expires) await sleep(20);
  assert(check(),message);
}
async function visitor(ip){
  const s=io(api,{autoConnect:false,transports:["websocket"],reconnection:false,forceNew:true,
    extraHeaders:{Origin:origin,"X-Real-IP":`10.4.0.${ip}`}});
  callers.push(s);
  await new Promise((ok,no)=>{s.once("connect",ok);s.once("connect_error",no);s.connect();});
  const reply=await s.timeout(5000).emitWithAck("user_join",{role:"visitor"});
  assert(reply.ok);
  return {s,id:reply.identity.conversationId};
}
async function operator(id){
  const ctx=await browser.newContext();
  const t={received:[],receipts:[],readEvents:[],ackFailures:[],bytes:0,deliveryBySequence:{},pending:0,upgraded:false};
  result.clients.push(t);
  const offered=new Set(),pending=new Map();
  await ctx.routeWebSocket("ws://127.0.0.1:43519/**",route=>{
    const server=route.connectToServer();
    route.onMessage(message=>{
      if(message==="5") t.upgraded=true;
      const match=typeof message==="string"&&/^42(\d+)\["([^"]+)",(.+)\]$/.exec(message);
      if(match){
        const body=JSON.parse(match[3]);
        pending.set(match[1],match[2]);
        if(match[2]==="mark_read" && result.startEpochMs && body.conversationId===id){
          t.pending++;
          t.receipts.push({sequence:body.sequence,at:Date.now(),offered:offered.has(body.sequence)});
          enrich(t,message);
        }
      }
      server.send(message);
    });
    server.onMessage(message=>{
      const ack=typeof message==="string"&&/^43(\d+)\[(.+)\]$/.exec(message);
      if(ack){
        const operation=pending.get(ack[1]);pending.delete(ack[1]);
        const reply=JSON.parse(ack[2]);
        if(operation==="select_conversation") for(const m of reply.history??[]) if(m.conversationId===id) offered.add(m.sequence);
        if(operation==="mark_read" && result.startEpochMs && t.pending>0){
          enrich(t,message);
          if(!reply.ok) t.ackFailures.push(reply.code||"rejected");
          const deliver=()=>{t.pending--;route.send(message);};
          if(+delay) setTimeout(deliver,+delay);
          else deliver();
          return;
        }
      }
      const event=typeof message==="string"&&/^42\["([^"]+)",(.+)\]$/.exec(message);
      if(event){
        const body=JSON.parse(event[2]);
        if(body.conversationId===id && event[1]==="receive_message"){
          offered.add(body.sequence);
          if(result.startEpochMs){
            const at=performance.now();
            t.received.push({sequence:body.sequence,content:body.content,at});
            t.deliveryBySequence[body.sequence]=at;
            enrich(t,message);
          }
        }
        if(body.conversationId===id && event[1]==="conversation_read" && result.startEpochMs){
          t.readEvents.push({sequence:body.operatorLastReadSequence,at:performance.now()});
          enrich(t,message);
        }
      }
      route.send(message);
    });
  });
  const page=await ctx.newPage();
  await page.goto(origin+"/admin");
  await page.getByLabel("Operator secret").fill(process.env.OPERATOR_SECRET);
  await page.getByRole("button",{name:"Connect",exact:true}).click();
  await waitUntil(()=>t.upgraded,"operator did not upgrade");
  await page.locator(`[data-conversation-id="${id}"]`).click({timeout:10000});
  await page.locator('[placeholder="Type a message"]:enabled').waitFor({timeout:10000});
  return page;
}
async function sql(){
  return db.$queryRaw`
    SELECT queryid::text,query,calls::text,rows::text FROM pg_stat_statements
    WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
      AND query NOT LIKE '%pg_stat_statements%'
  `;
}
async function main(){
  browser=await chromium.launch();
  const v=await visitor(1), other=await visitor(2);
  const pages=await Promise.all(Array.from({length:+tabs},()=>operator(v.id)));
  await sleep(300);
  const before=await sql();
  writeFileSync(file+".sql-before.json",JSON.stringify(before));
  result.startEpochMs=Date.now();
  const initial=performance.now();
  for(let offset=0;offset<total;offset+=100){
    const waiting=[];
    const start=performance.now();
    for(let i=offset;i<Math.min(offset+100,total);i++){
      const target=start+(i-offset)*10;
      if(target>performance.now()) await sleep(target-performance.now());
      const content="receipt-"+i;
      const record={content,at:performance.now()};
      result.sends.push(record);
      waiting.push(v.s.timeout(10000).emitWithAck("send_message",{conversationId:v.id,clientMessageId:randomUUID(),content})
        .then(reply=>{assert(reply.ok,reply.code||"send rejected");record.sequence=reply.message.sequence;}));
    }
    await Promise.all(waiting);
    if(offset+100<total) await sleep(60250);
  }
  const last=result.sends.at(-1), max=last.sequence;
  await waitUntil(()=>result.clients.every(t=>t.received.length>=total && t.readEvents.some(m=>m.sequence===max) && t.pending===0),"final receipt did not converge");
  result.endEpochMs=Date.now();
  const after=await sql();
  writeFileSync(file+".sql-after.json",JSON.stringify(after));
  const map=new Map(before.map(x=>[x.queryid,x]));
  result.statements=after.map(row=>({query:row.query,calls:+row.calls-(+(map.get(row.queryid)?.calls??0)),
    rows:+row.rows-(+(map.get(row.queryid)?.rows??0))})).filter(row=>row.calls>0);
  const persisted=await db.conversation.findUniqueOrThrow({where:{id:v.id}});
  result.persisted=persisted.operatorLastReadSequence;
  assert.equal(result.persisted,max);
  const dbRows=await db.message.findMany({where:{conversationId:v.id},orderBy:{sequence:"asc"}});
  assert.deepEqual(dbRows.map(m=>m.content),result.sends.map(m=>m.content));
  for (const [i,t] of result.clients.entries()){
    assert.deepEqual(t.received.map(m=>m.content),result.sends.map(m=>m.content));
    assert(t.receipts.every(m=>m.offered),"receipt exceeds delivered messages");
    assert.deepEqual(t.ackFailures,[]);
    const rows=pages[i].getByTestId("message-content");
    assert.deepEqual(await rows.allTextContents(),result.sends.map(m=>m.content));
    await pages[i].locator(`[data-conversation-id="${other.id}"]`).click();
    assert.equal(await pages[i].locator(`[data-conversation-id="${v.id}"]`).getByTestId("unread-badge").count(),0);
  }
  const observed=Math.min(...result.clients.flatMap(t=>t.readEvents.filter(m=>m.sequence===max).map(m=>m.at)));
  result.finalReadFromLastEmitMs=observed-last.at;
  result.finalReadFromStartMs=observed-initial;
  result.deliverySamples=result.clients.flatMap(t=>result.sends.map(m=>t.deliveryBySequence[m.sequence]-m.at));
  result.correct=true;
}
main().catch(e=>{result.failure=e.message;console.error(e.message);process.exitCode=2;}).finally(async()=>{
  write();callers.forEach(s=>s.disconnect());await browser?.close();await db.$disconnect();
});
