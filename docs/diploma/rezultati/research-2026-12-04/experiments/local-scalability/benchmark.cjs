const assert = require("node:assert/strict");
const {createRequire} = require("node:module");
const {randomUUID} = require("node:crypto");
const {writeFileSync, appendFileSync} = require("node:fs");
const {execFileSync} = require("node:child_process");
const {setTimeout: sleep} = require("node:timers/promises");
const {join} = require("node:path");
const load = createRequire(join(process.env.BENCH_SOURCE,"package.json"));
const {io} = load("socket.io-client");
const {PrismaClient} = load("@prisma/client");
const [kind,arg,file] = process.argv.slice(2);
const n=Number(arg), api="http://127.0.0.1:43519", origin="http://127.0.0.1:43520";
assert.equal(new URL(process.env.DATABASE_URL).origin, "null");
assert.equal(new URL(process.env.DATABASE_URL).hostname, "127.0.0.1");
assert.equal(new URL(process.env.DATABASE_URL).port, "55519");
assert.equal(process.env.FRONTEND_URL,origin);
const db=new PrismaClient();
const sockets=[], messages=[], clients=[], pages=[];
const result={kind,level:n,api,origin,postgresHost:"127.0.0.1:55519"};
let ip=0, closing=false, disconnections=0, stopped=false, sampleBusy=false, swaps=0, swapStreak=0;
const started=performance.now();
const clock=()=>performance.now();
function stats(a) {
  a=a.filter(Number.isFinite).sort((a,b)=>a-b);
  if (!a.length) return null;
  const q=p=>a[Math.ceil(a.length*p)-1];
  return {n:a.length,p50:q(.5),p95:q(.95),p99:q(.99),max:a.at(-1),mean:a.reduce((x,y)=>x+y,0)/a.length};
}
function output() {
  result.elapsedMs=clock()-started;
  result.unexpectedDisconnects=disconnections;
  writeFileSync(file+".json",JSON.stringify(result,null,2));
  writeFileSync(file+".raw.json",JSON.stringify({clients,messages,pages}));
}
function abort(message) {
  if (stopped) return;
  stopped=true; result.failure=message; output(); process.exit(4);
}
const profiled=process.env.RESOURCE_PROFILE==="1";
const deadlineMs=Math.min(180,Number(process.env.STAGE_SECONDS||180))*1000;
const deadline=setTimeout(()=>{result.failure="Stage deadline";output();process.exit(2);},deadlineMs);
function read(cmd,args) {return execFileSync(cmd,args,{encoding:"utf8",timeout:2500}).trim();}
function sample() {
  const values=read("/bin/ps",["-o","pid=,pcpu=,rss=,time=","-p",process.pid+","+process.env.BACKEND_PID]);
  const processes=values.split("\n").map(line=>line.trim().split(/\s+/)).map(([pid,cpu,rss,time])=>({pid:+pid,cpuPercent:+cpu,rssKiB:+rss,cpuTime:time}));
  const pressure=read("/usr/bin/memory_pressure",["-Q"]);
  const free=Number(pressure.match(/percentage:\s*(\d+)%/)?.[1]);
  const v=read("/usr/bin/vm_stat",[]);
  const swapOut=Number(v.match(/^Swapouts:\s*(\d+)/m)?.[1]);
  if (swaps && swapOut-swaps>=(profiled?128:1024)) swapStreak++; else swapStreak=0;
  swaps=swapOut;
  const datum={ms:clock()-started,freeMemoryPercent:free,swapOut,processes};
  appendFileSync(file+".resources.jsonl",JSON.stringify(datum)+"\n");
  if (free<=10 || swapStreak>=(profiled?10:3) || processes.some(p=>p.rssKiB>1572864)) abort("Resource guard: critical memory, sustained swap-outs, or process RSS above 1.5 GiB");
  if (processes.length<2) abort("Backend process exited");
}
function pgSample() {
  if(sampleBusy) return;
  sampleBusy=true;
  const {execFile}=require("node:child_process");
  execFile(join(process.env.PG18_BIN,"psql"),["-X",process.env.DATABASE_URL,"-Atc","select coalesce(state,'unknown'),count(*) from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() group by state"],{timeout:2500},(err,stdout)=>{
    sampleBusy=false;
    appendFileSync(file+".database.jsonl",JSON.stringify({ms:clock()-started,states:stdout.trim().split("\n").filter(Boolean),error:err?.message??null})+"\n");
  });
}
sample();
if(profiled) pgSample();
const monitoring=setInterval(()=>{try{sample();pgSample();}catch(e){abort(e.message);}},profiled?500:5000);
async function socket(role) {
  const id=++ip, t=clock();
  // Same trusted test-client IP convention as the December audit. All traffic is loopback.
  const s=io(api,{autoConnect:false,forceNew:true,reconnection:false,transports:["websocket"],timeout:15000,
    extraHeaders:{Origin:origin,"X-Real-IP":`10.1.${id>>8}.${id&255}`}});
  sockets.push(s);
  s.on("disconnect",()=>{if(!closing) disconnections++;});
  const rec={role,index:id}; clients.push(rec);
  try {
    await new Promise((ok,no)=>{s.once("connect",ok);s.once("connect_error",no);s.connect();});
    rec.handshakeMs=clock()-t;
  } catch(e) {rec.connectionError=e.message; return null;}
  return {s,rec};
}
async function auth(pair) {
  if (!pair) return null;
  const {s,rec}=pair;
  const t=clock();
  try {
    const reply=await s.timeout(25000).emitWithAck("user_join",{role:rec.role,...(rec.role==="admin"?{secret:process.env.OPERATOR_SECRET}:{})});
    rec.joinMs=clock()-t;
    if(!reply.ok) {rec.joinError=reply.code||"rejected";return null;}
    rec.id=reply.identity.conversationId;
    return {s,id:rec.id,sender:reply.identity.id,seen:[]};
  } catch(e){rec.joinError=e.message;return null;}
}
async function visitors(count) {
  const connected=await Promise.all(Array.from({length:count},()=>socket("visitor")));
  const joined=[];
  for(let i=0;i<connected.length;i+=25) joined.push(...await Promise.all(connected.slice(i,i+25).map(auth)));
  return joined.filter(Boolean);
}
async function admin() {const op=await auth(await socket("admin"));assert(op,"Operator login failed");return op;}
function capture(who) {who.s.on("receive_message",m=>who.seen.push({id:m.id,content:m.content,conversationId:m.conversationId,sequence:m.sequence,t:clock()}));}
function prepare(who,id,content) {return {who,conversationId:id,content,clientMessageId:randomUUID()};}
function dispatch(p,expected) {
  const {who,...body}=p;
  const row={...body,sender:who.sender,sent:clock(),expected};
  messages.push(row);
  return who.s.timeout(20000).emitWithAck("send_message",body).then(reply=>{
    row.ackAt=clock();row.ok=reply.ok;row.code=reply.code;
    row.messageId=reply.message?.id;
  },e=>{row.ackAt=clock();row.timeout=true;row.error=e.message;});
}
async function verify(op, visitors, mode) {
  const start=clock();
  const ids=visitors.map(v=>v.id);
  const rows=await db.message.findMany({where:{conversationId:{in:ids}},orderBy:{sequence:"asc"}});
  const persisted=new Map(rows.map(r=>[r.clientMessageId,r]));
  const sent=new Map(messages.map(r=>[r.content,r]));
  const valid=(m,r)=>m.id===r.id&&m.content===r.content&&m.conversationId===r.conversationId&&m.sequence===r.sequence;
  let missing=0, duplicate=0, cross=0, ordering=0, mismatches=0;
  const track=(seen,owner)=>{
    let prev=0;
    const ids=new Set(), previous=new Map();
    for(const m of seen) {
      const expected=sent.get(m.content);
      if(owner && owner!==m.conversationId) cross++;
      if(ids.has(m.id)) duplicate++;
      ids.add(m.id);
      if(m.sequence<=(previous.get(m.conversationId)||0)) ordering++;
      previous.set(m.conversationId,m.sequence);
      const row=expected&&persisted.get(expected.clientMessageId);
      if(!row||!valid(m,row)) mismatches++;
      prev=m.sequence;
      if(expected){
        if(!owner) expected.deliveredAt ??= m.t;
        else expected.visitorDeliveredAt ??= m.t;
      }
    }
  };
  track(op.seen);
  if(mode==="visitors") visitors.forEach(v=>track(v.seen,v.id));
  const perConversation=new Map();
  for(const row of rows) {
    if(!perConversation.has(row.conversationId)) perConversation.set(row.conversationId,[]);
    perConversation.get(row.conversationId).push(row);
  }
  for(const r of messages) {
    const dbRow=persisted.get(r.clientMessageId);
    r.persisted=Boolean(dbRow);
    if(dbRow){
      r.persistedId=dbRow.id;r.sequence=dbRow.sequence;
      if(dbRow.senderId!==r.sender||dbRow.content!==r.content||dbRow.conversationId!==r.conversationId||(r.ok&&dbRow.id!==r.messageId)) mismatches++;
    }
    if(!dbRow||!r.deliveredAt||(mode==="visitors"&&!r.visitorDeliveredAt)) missing++;
  }
  const full=ids.filter(id=>perConversation.get(id)?.length===6).length;
  duplicate += rows.length-persisted.size;
  if(mode==="visitors"){
    const observedOrder=new Map();
    for(const r of messages){
      if(r.sequence===undefined) continue;
      if(r.sequence<=(observedOrder.get(r.conversationId)||0)) ordering++;
      observedOrder.set(r.conversationId,r.sequence);
    }
  }
  result.correctness={missing,duplicate,cross,ordering,mismatches,persisted:rows.length,verifiedSixMessageConversations:mode==="visitors"?full:null,
    verificationMs:clock()-start};
  writeFileSync(file+".deliveries.json",JSON.stringify({operator:op.seen,visitors:mode==="visitors"?visitors.map(({id,seen})=>({id,seen})):[]}));
  const timedMessages=messages.filter(r=>r.content!=="warmup");
  result.messages={sent:timedMessages.length,accepted:timedMessages.filter(r=>r.ok).length,acks:timedMessages.filter(r=>r.ackAt&&!r.timeout).length,
    persisted:timedMessages.filter(r=>r.persisted).length,delivered:timedMessages.filter(r=>r.deliveredAt).length,
    rejected:timedMessages.filter(r=>r.ok===false).length,rateLimited:timedMessages.filter(r=>r.code==="RATE_LIMITED").length,
    timedOut:timedMessages.filter(r=>r.timeout).length,
    ackLatencyMs:stats(timedMessages.filter(r=>r.ok).map(r=>r.ackAt-r.sent)),
    deliveryLatencyMs:stats(timedMessages.map(r=>r.deliveredAt-r.sent)),
    operatorToVisitorMs:stats(timedMessages.filter(r=>r.content.startsWith("reply-")).map(r=>r.visitorDeliveredAt-r.sent))};
}
async function throughput() {
  const window=4;
  const lanes=Math.max(10,Math.ceil(n*window/100));
  const vs=await visitors(lanes);
  result.requestedSockets=lanes;result.joined=vs.length;
  assert.equal(vs.length,lanes);
  const op=await admin();capture(op);
  await dispatch(prepare(vs[0],vs[0].id,"warmup"));
  const payloads=Array.from({length:n*window},(_,i)=>prepare(vs[i%lanes],vs[i%lanes].id,"burst-"+i));
  const base=clock();
  let idx=0;
  const pending=[];
  while(idx<payloads.length){
    const due=base+idx*1000/n;
    if(due>clock()) await sleep(Math.max(1,due-clock()));
    const cutoff=clock();
    while(idx<payloads.length && base+idx*1000/n<=cutoff) {
      pending.push(dispatch(payloads[idx],base+idx*1000/n));
      idx++;
    }
    if(clock()-base>12000) break;
  }
  result.sendWindowMs=clock()-base;
  result.targetWindowSeconds=window;
  result.offeredRate=n;
  result.plannedMessages=payloads.length;
  result.achievedSendRate=idx/(result.sendWindowMs/1000);
  result.messagesEmittedInTargetWindow=messages.filter(r=>r.content!=="warmup"&&r.sent<base+window*1000).length;
  await Promise.all(pending);await sleep(250);
  const delivered=op.seen.filter(m=>m.content!=="warmup");
  const latest=Math.max(base,...delivered.map(m=>m.t));
  result.drainMs=Math.max(0,latest-base-result.sendWindowMs);
  result.goodputPerSecond=delivered.length/(Math.max(latest-base,result.sendWindowMs)/1000);
  result.deliveredDuringOffer=delivered.filter(m=>m.t<base+window*1000).length;
  result.schedulingLagMs=stats(messages.map(r=>r.sent-r.expected));
  await verify(op,vs,"throughput");
}
async function concurrency(){
  const vs=await visitors(n);
  result.joined=vs.length;
  result.connectedAtWorkStart=vs.filter(v=>v.s.connected).length;
  result.handshakeMs=stats(clients.filter(c=>c.role==="visitor").map(c=>c.handshakeMs));
  result.joinAckMs=stats(clients.filter(c=>c.role==="visitor").map(c=>c.joinMs));
  result.connectionFailures=clients.filter(c=>c.connectionError).length;
  result.joinFailures=clients.filter(c=>c.joinError).length;
  assert(vs.length>0);
  const op=await admin();capture(op);vs.forEach(capture);
  const sendStart=clock();
  await Promise.all(vs.map(async(v,i)=>{
    for(let k=0;k<5;k++) await dispatch(prepare(v,v.id,`visitor-${i}-${k}`));
  }));
  result.activeVisitorSeconds=(clock()-sendStart)/1000;
  // Shard replies across real authenticated operators. Max 100 replies/socket.
  const workers=[op];
  for(let i=100;i<vs.length;i+=100) workers.push(await admin());
  await Promise.all(vs.map((v,i)=>dispatch(prepare(workers[Math.floor(i/100)],v.id,`reply-${i}`))));
  await sleep(250);
  result.activeWorkMs=clock()-sendStart;
  await verify(op,vs,"visitors");
}
async function history(){
  const [v,control]=await visitors(2);
  assert(v&&control);
  const op=await admin();capture(op);
  const start=clock();
  for(let i=0;i<n;i+=2500){
    await db.message.createMany({data:Array.from({length:Math.min(2500,n-i)},(_,k)=>({
      conversationId:v.id,senderId:v.sender,clientMessageId:randomUUID(),content:`seed-${i+k}`
    }))});
  }
  result.seedMs=clock()-start;
  const special=prepare(control,control.id,"isolation-control");await dispatch(special);
  async function measure(label,event,params){
    const t=clock();
    const r=await op.s.timeout(5000).emitWithAck(event,params);
    const ms=clock()-t;
    const row={label,ms,bytes:Buffer.byteLength(JSON.stringify(r)),ok:r.ok,rows:r.history?.length};
    pages.push(row);
    assert(r.ok,`${label}: ${r.code||"rejected"}`);
    return r;
  }
  let p=await measure("warmup","select_conversation",{conversationId:v.id});
  for(const depth of [0,50,Math.floor(n/2),n-50]){
    const anchor=depth===0?null:(await db.message.findFirstOrThrow({where:{conversationId:v.id,content:`seed-${n-depth}`},select:{sequence:true}}));
    const criteria={conversationId:v.id,...(anchor?{cursor:anchor.sequence}:{})};
    for(let iteration=0;iteration<3;iteration++){
      p=await measure(depth===0?"open/latest50":`older depth ${depth}`,"select_conversation",criteria);
      assert.deepEqual(p.history.map(m=>m.content),Array.from({length:50},(_,k)=>`seed-${n-depth-50+k}`));
      assert(p.history.every((m,i)=>m.conversationId===v.id&&(!i||m.sequence>p.history[i-1].sequence)));
      assert.equal(new Set(p.history.map(m=>m.id)).size,50);
      assert.equal(p.hasMore,depth<n-50);
      assert.equal(p.nextCursor,p.hasMore?p.history[0].sequence:null);
    }
  }
  const vStart=clock();
  const send=prepare(v,v.id,"new-large-history-message");await dispatch(send);
  assert(messages.at(-1).ok);const row=await db.message.findUniqueOrThrow({where:{conversationId_senderId_clientMessageId:{conversationId:v.id,senderId:v.sender,clientMessageId:send.clientMessageId}}});
  result.sendAckMs=messages.at(-1).ackAt-messages.at(-1).sent;
  result.sendToOperatorMs=op.seen.find(m=>m.id===row.id).t-vStart;
  await measure("mark_read","mark_read",{conversationId:v.id,sequence:row.sequence});
  assert.equal((await db.conversation.findUniqueOrThrow({where:{id:v.id}})).operatorLastReadSequence,row.sequence);
  p=await measure("latest50 after send","select_conversation",{conversationId:v.id});
  assert.equal(p.history.at(-1).id,row.id);
  assert(p.history.every(m=>m.conversationId===v.id));
  result.pages=pages;result.correctness={sampledPages:13,orderUniqueIsolationAndReadState:"passed",totalPersisted:await db.message.count({where:{conversationId:v.id}})};
}
(async()=>{
  try{
    if(kind==="throughput") await throughput();
    else if(kind==="visitors") await concurrency();
    else await history();
    result.connections={successful:clients.filter(c=>c.role==="visitor"&&c.handshakeMs!==undefined).length,
      failed:clients.filter(c=>c.role==="visitor"&&c.connectionError).length};
    const c=result.correctness;
    if(disconnections||c.missing||c.duplicate||c.cross||c.ordering||c.mismatches||
       (kind==="visitors"&&(result.joined!==n||c.verifiedSixMessageConversations!==n))){
      result.failure="Incomplete or incorrect end-to-end result";process.exitCode=2;
    }
  } catch(e){result.failure=e.stack;process.exitCode=2;}
  finally{
    closing=true;clearTimeout(deadline);clearInterval(monitoring);
    if(profiled) {try{sample();}catch(e){result.resourceError=e.message;}}
    output();sockets.forEach(s=>s.disconnect());await db.$disconnect();
  }
})();
