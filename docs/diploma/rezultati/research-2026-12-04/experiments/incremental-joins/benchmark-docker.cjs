const assert = require("node:assert/strict");
const {createRequire} = require("node:module");
const {writeFileSync} = require("node:fs");
const {setTimeout:sleep} = require("node:timers/promises");
const load=createRequire(process.env.BENCH_SOURCE+"/package.json");
const {io}=load("socket.io-client");
const {PrismaClient}=load("@prisma/client");
const db=new PrismaClient();
const [seed,operatorCount,file]=process.argv.slice(2);
assert.equal(new URL(process.env.DATABASE_URL).hostname,"127.0.0.1");
const sockets=[], clients=[], operators=[], phases={}, failures=[], checks=[];
const started=performance.now();
let phase="operators",ip=0;
const wire={};
const origin="http://127.0.0.1:43520";
function write(failure){
  writeFileSync(file+".json",JSON.stringify({
    seed:+seed,operators:+operatorCount,phases,wire,clients,failures,checks,failure,elapsedMs:performance.now()-started
  },null,2));
}
const deadline=setTimeout(()=>{write("Stage deadline");process.exit(2);},180000);
function change(state,event,item){
  if (event==="conversations") for(const c of item) state.list.set(c.id,c);
  if (event==="conversation_updated") state.list.set(item.id,item);
  if (event==="visitors_online") state.online=new Set(item);
  if (event==="visitor_presence") {
    if(item.online) state.online.add(item.conversationId);
    else state.online.delete(item.conversationId);
  }
}
function connect(role,token){
  const index=++ip;
  const s=io("http://127.0.0.1:43519",{autoConnect:false,forceNew:true,reconnection:false,
    transports:["websocket"],timeout:20000,extraHeaders:{Origin:origin,"X-Real-IP":`10.2.${index>>8}.${index&255}`}});
  sockets.push(s);
  const rec={role,phase,index};
  clients.push(rec);
  const state={s,list:new Map(),online:new Set(),buffer:[]};
  const timer=performance.now();
  s.io.on("open",()=>{
    s.io.engine.on("packet",p=>{
      if(p.type!=="message"||typeof p.data!=="string") return;
      const start=p.data.indexOf("[");
      if(start<0) return;
      const type=p.data[0]==="3"?"ack":"event";
      const r=wire[phase]??=( {});
      const key=role+"_"+type;
      const v=r[key]??={bytes:0,packets:0};
      v.bytes+=Buffer.byteLength(p.data.slice(start));v.packets++;
    });
  });
  if(role==="admin") s.onAny((event,item)=>{
    if(!["conversations","conversation_updated","visitors_online","visitor_presence"].includes(event)) return;
    if(state.buffer) state.buffer.push([event,item]);
    else change(state,event,item);
  });
  const joined=new Promise((resolve,reject)=>{
    s.once("connect_error",reject);
    s.once("connect",async()=>{
      rec.handshakeMs=performance.now()-timer;
      const begin=performance.now();
      try{
        const reply=await s.timeout(90000).emitWithAck("user_join",{role,...(role==="admin"?{secret:process.env.OPERATOR_SECRET}:token?{token}:{})});
        rec.joinMs=performance.now()-begin;rec.totalMs=performance.now()-timer;
        assert(reply.ok,reply.code||"join rejected");
        if(role==="admin"){
          change(state,"conversations",reply.conversations);
          change(state,"visitors_online",reply.online);
          for(const [event,item] of state.buffer) change(state,event,item);
          state.buffer=null;
          operators.push(state);
        }
        resolve({s,id:reply.identity.conversationId,token:reply.token});
      }catch(e){reject(e);}
    });
    s.connect();
  });
  return joined.catch(e=>{rec.error=e.message;failures.push(rec);return null;});
}
async function sql(){
  return db.$queryRaw`
    SELECT queryid::text,query,calls::text,rows::text FROM pg_stat_statements
    WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
      AND query NOT LIKE '%pg_stat_statements%'
  `;
}
async function measured(name,fn){
  phase=name;
  const before=await sql();
  const startEpochMs=Date.now();
  const result=await fn();
  // Keep the 250 ms minimum. At the high-fanout point, wait for the full receiver count.
  await sleep(250);
  if (process.env.BENCH_DRAIN_BARRIER==="1" && +operatorCount===2 && name!=="operators") {
    const target=200*(process.env.BENCH_VERSION==="baseline" ? 3 : name==="reconnect" ? 1 : 2);
    const deadline=Date.now()+30000;
    while ((wire[name]?.admin_event?.packets??0)<target && Date.now()<deadline) await sleep(50);
    assert.equal(wire[name]?.admin_event?.packets??0,target,`Operator event drain: ${name}`);
  }
  const endEpochMs=Date.now();
  const after=await sql();
  const prev=new Map(before.map(r=>[r.queryid,r]));
  const statements=after.map(r=>({
    query:r.query,calls:+r.calls-(+(prev.get(r.queryid)?.calls??0)),
    rows:+r.rows-(+(prev.get(r.queryid)?.rows??0))
  })).filter(r=>r.calls>0);
  phases[name]={startEpochMs,endEpochMs,statements};
  return result;
}
const normalize = c => ({id:c.id,visitorId:c.visitorId,status:c.status,createdAt:new Date(c.createdAt).toISOString(),
  lastActivityAt:new Date(c.lastActivityAt).toISOString(),operatorLastReadSequence:c.operatorLastReadSequence,
  lastMessage:c.lastMessage?{sequence:c.lastMessage.sequence,content:c.lastMessage.content,senderId:c.lastMessage.senderId,createdAt:new Date(c.lastMessage.createdAt).toISOString()}:null});
async function verify(check,expectedOnline){
  if(!operators.length) return;
  const expected=await db.conversation.findMany({select:{id:true,visitorId:true,status:true,createdAt:true,
    operatorLastReadSequence:true,messages:{orderBy:{sequence:"desc"},take:1,select:{sequence:true,createdAt:true,content:true,senderId:true}}}});
  const canonical=expected.map(({messages,...c})=>normalize({...c,lastActivityAt:messages[0]?.createdAt??c.createdAt,lastMessage:messages[0]??null})).sort((a,b)=>a.id.localeCompare(b.id));
  const expectedList=JSON.stringify(canonical);
  const expectedPresence=[...expectedOnline].sort().join(",");
  for (const [i,op] of operators.entries()){
    const list=JSON.stringify([...op.list.values()].map(normalize).sort((a,b)=>a.id.localeCompare(b.id)));
    checks.push({check,operator:i+1,listCorrect:list===expectedList,presenceCorrect:[...op.online].sort().join(",")===expectedPresence,
      observedConversations:op.list.size,expectedConversations:canonical.length,observedOnline:op.online.size,expectedOnline:expectedOnline.length});
  }
}
async function main(){
  await measured("operators",async()=>Promise.all(Array.from({length:+operatorCount},()=>connect("admin"))));
  assert.equal(operators.length,+operatorCount);
  await verify("operator snapshot",[]);
  const first=await measured("join",()=>Promise.all(Array.from({length:100},()=>connect("visitor"))));
  assert(first.every(Boolean));
  await verify("burst join",first.map(v=>v.id));
  await measured("disconnect",async()=>first.forEach(v=>v.s.disconnect()));
  await verify("burst disconnect",[]);
  const again=await measured("reconnect",()=>Promise.all(first.map(v=>connect("visitor",v.token))));
  assert(again.every(Boolean));
  assert.deepEqual(again.map(v=>v.id),first.map(v=>v.id));
  await verify("burst reconnect",first.map(v=>v.id));
  phase="multi_tab";
  if (+operatorCount===0) {
    // An observer joins after all zero-operator measurement windows.
    assert(await connect("admin"));
    await verify("after-run snapshot",first.map(v=>v.id));
  }
  const extra=await connect("visitor",first[0].token);
  assert(extra&&extra.id===again[0].id);
  extra.s.disconnect();
  await sleep(250);
  await verify("one tab remains",first.map(v=>v.id));
  again[0].s.disconnect();
  await sleep(250);
  await verify("last tab closes",first.slice(1).map(v=>v.id));
  phase="done";
}
main().then(()=>{
  const failed=checks.some(c=>!c.listCorrect||!c.presenceCorrect);
  if(failed) process.exitCode=2;
  write(failed?"Snapshot or presence mismatch":null);
},e=>{write(e.message);console.error(e.message);process.exitCode=2;}).finally(async()=>{
  clearTimeout(deadline);
  sockets.forEach(s=>s.disconnect());
  await db.$disconnect();
});
