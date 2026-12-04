const assert=require("node:assert/strict");
const {createRequire}=require("node:module");
const {writeFileSync}=require("node:fs");
const {setTimeout:sleep}=require("node:timers/promises");
const {io}=createRequire(process.env.WORKTREE+"/package.json")("socket.io-client");
const [size,file]=process.argv.slice(2);
const url="http://127.0.0.1:43519", origin="http://127.0.0.1:43520";
const result={size:+size,handshakes:[]};
const tracked=new Map();
const ip=i=>`10.6.${i>>8}.${i&255}`;
const half=Math.floor(+size/2);
function expected(address,now,validOrigin){
  for(const [key,value] of tracked) if(value.reset<=now) tracked.delete(key);
  let bucket=tracked.get(address);
  if(!bucket && tracked.size<10000){
    bucket={reset:now+60000,count:0};
    tracked.set(address,bucket);
  }
  return Boolean(bucket && ++bucket.count<=60 && validOrigin);
}
async function handshake(label,address,now,validOrigin=true){
  const id=String(result.handshakes.length+1), allowed=expected(address,now,validOrigin);
  const rec={label,id,address,clock:now,expected:allowed};
  result.handshakes.push(rec);
  const start=performance.now();
  const socket=io(url,{forceNew:true,reconnection:false,transports:["websocket"],timeout:5000,
    extraHeaders:{Origin:validOrigin?origin:"http://127.0.0.1:49999","X-Real-IP":address,"X-Bench-Clock":String(now),"X-Bench-Id":id}});
  try{
    rec.accepted=await new Promise(resolve=>{socket.once("connect",()=>resolve(true));socket.once("connect_error",()=>resolve(false));});
    rec.latencyMs=performance.now()-start;
  }finally{socket.disconnect();}
}
async function main(){
  const init=await fetch(url+"/socket.io/?EIO=4&transport=polling",{headers:{"X-Bench-Seed":size}});
  assert.equal(init.status,403);
  for(let i=0;i<+size;i++) assert(expected(ip(i),i<half?1000:2000,true));
  await sleep(350);
  result.startEpochMs=Date.now();
  // Same bursts for every size; reuse 64 IPs so the tracked population stays fixed.
  for(let k=0;k<4;k++) await Promise.all(Array.from({length:32},(_,i)=>handshake("steady",ip(i+32*(k%2)),5000)));
  for(let i=0;i<61;i++) await handshake("repeat_and_boundary_before",ip(0),60999);
  await handshake("bad_origin",ip(1),60999,false);
  await handshake("capacity",ip(10001),60999);
  await handshake("first_expiry_boundary",ip(0),61000);
  for(let k=0;k<4;k++) await Promise.all(Array.from({length:32},(_,i)=>handshake("reconnect_after_expiry",ip(i+32*(k%2)),61000)));
  await handshake("second_expiry_boundary",ip(+size-1),62000);
  result.endEpochMs=Date.now();
  await sleep(300);
  assert(result.handshakes.every(r=>r.accepted===r.expected),"client decision diverged from scan oracle");
  result.correct=true;
}
main().catch(e=>{result.failure=e.message;console.error(e.message);process.exitCode=2;}).finally(()=>writeFileSync(file,JSON.stringify(result)));
