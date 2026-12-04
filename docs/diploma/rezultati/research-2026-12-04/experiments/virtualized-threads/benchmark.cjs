const assert=require("node:assert/strict");
const {createRequire}=require("node:module");
const {writeFileSync}=require("node:fs");
const {chromium}=createRequire(process.env.WORKTREE+"/package.json")("playwright");
const [size,rep,variant,out]=process.argv.slice(2);
const result={size:+size,rep:+rep,variant,interfaces:{}};
let browser;
async function scenario(role) {
  const page=await browser.newPage({viewport:role==="visitor"?{width:390,height:844}:{width:1280,height:800}});
  const cdp=await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics=async()=>Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(x=>[x.name,x.value]));
  await page.goto("http://127.0.0.1:43610/history-probe?role="+role);
  await page.waitForFunction(()=>window.historyProbe);
  const before=await metrics(), heapBefore=await cdp.send("Runtime.getHeapUsage");
  const data=await page.evaluate(async({n,role,variant})=>{
    const store=window.historyProbe;
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const make=number=>({id:"m-"+number,sequence:number,conversationId:"bench",senderId:role==="admin"?"visitor":"operator",
      content:"m-"+number+(number%7===0?"\nMultiline fixture\nA taller chat bubble":""),timestamp:1700000000000+number});
    const messageNodes=()=>[...document.querySelectorAll('[data-testid="message-content"]')];
    const scrollRegion=()=>document.querySelector('[aria-label="Conversation history"]')||
      messageNodes()[0]?.closest(".overflow-y-auto");
    const seeds=Array.from({length:n},(_,i)=>make(20000+i));
    const launch=performance.now();
    const longTasks=[];
    const observer=new PerformanceObserver(list=>longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))));
    observer.observe({entryTypes:["longtask"]});
    store.getState().setUser({id:role==="admin"?"operator":"visitor",role,name:"Bench"});
    store.getState().setSelectedVisitorId("bench");
    store.getState().mergeHistory("bench",seeds);
    await frame();
    const initializedMs=performance.now()-launch;
    const region=scrollRegion();
    if(!region) throw Error("history scroller missing");
    region.scrollTop=region.scrollHeight;
    await frame();
    const mounted={messageCount:messageNodes().length,domNodes:document.querySelectorAll("*").length};
    const live=[];
    const find=message=>messageNodes().find(el=>el.textContent===message.content);
    for(let i=0;i<8;i++){
      const m=make(20000+n+i);
      region.scrollTop=region.scrollHeight;
      await frame();
      let rendered;
      const selector='[data-testid="message-content"]';
      const hasMessage=node=>node.nodeType===Node.ELEMENT_NODE && (
        (node.matches(selector)&&node.textContent===m.content) ||
        [...node.querySelectorAll(selector)].some(el=>el.textContent===m.content)
      );
      const watch=new MutationObserver(records=>{
        if(rendered===undefined && records.some(record=>
          [...record.addedNodes].some(hasMessage) ||
          record.target.parentElement?.closest(selector)?.textContent===m.content
        )) rendered=performance.now();
      });
      watch.observe(region,{childList:true,subtree:true,characterData:true});
      const t=performance.now();
      store.getState().receiveMessage(m);
      const storeMs=performance.now()-t;
      await frame();await frame();
      watch.disconnect();
      live.push({storeMs,domMs:rendered===undefined?null:rendered-t});
      if(rendered===undefined) throw Error("pinned message was not observed");
    }

    region.scrollTop=Math.max(0,region.scrollHeight*0.25);
    await frame();
    const awayBefore=region.scrollTop;
    const offscreen=make(20000+n+8);
    const offStart=performance.now();
    store.getState().receiveMessage(offscreen);
    const offscreenStoreMs=performance.now()-offStart;
    await frame();
    const offscreenMounted=Boolean(find(offscreen));
    const offscreenScrollDelta=region.scrollTop-awayBefore;

    region.scrollTop=Math.max(0,region.scrollHeight*0.3);
    await frame();
    const rect=region.getBoundingClientRect();
    const anchor=messageNodes().find(el=>el.getBoundingClientRect().bottom>=rect.top);
    const anchorText=anchor?.textContent;
    const anchorY=anchor?.getBoundingClientRect().top;
    const older=Array.from({length:50},(_,i)=>make(19950+i));
    const insert=performance.now();
    store.getState().mergeHistory("bench",older);
    const prependStoreMs=performance.now()-insert;
    await frame();
    const prependMs=performance.now()-insert;
    const sameAnchor=messageNodes().find(el=>el.textContent===anchorText);
    const anchorShiftPx=sameAnchor && anchorY!==undefined ? sameAnchor.getBoundingClientRect().top-anchorY : null;
    const scrollFrames=[];
    for(let i=0;i<10;i++){
      const start=performance.now();
      region.scrollTop=Math.min(region.scrollHeight,region.scrollTop+140);
      await new Promise(resolve=>requestAnimationFrame(resolve));
      scrollFrames.push(performance.now()-start);
    }
    const beforeDuplicate=store.getState();
    store.getState().receiveMessage({...offscreen});
    const duplicateNoop=store.getState()===beforeDuplicate;
    const actual=role==="admin"?store.getState().conversations.bench:store.getState().messages;
    const sequence=actual.map(m=>[m.id,m.sequence,m.content]);
    const expected=[...older,...seeds,...Array.from({length:9},(_,i)=>make(20000+n+i))].map(m=>[m.id,m.sequence,m.content]);
    observer.disconnect();
    return {initializedMs,mounted,live,offscreenStoreMs,offscreenMounted,offscreenScrollDelta,prependStoreMs,prependMs,
      anchorShiftPx,scrollFrames,longTasks,duplicateNoop,correct:JSON.stringify(sequence)===JSON.stringify(expected)};
  },{n:+size,role,variant});
  const after=await metrics(), heapAfter=await cdp.send("Runtime.getHeapUsage");
  result.interfaces[role]={...data,scriptCpuMs:(after.ScriptDuration-before.ScriptDuration)*1000,
    taskMs:(after.TaskDuration-before.TaskDuration)*1000,heapBefore:heapBefore.usedSize,heapAfter:heapAfter.usedSize};
  assert(data.correct&&data.duplicateNoop,"history ordering or deduplication changed");
  if(variant==="optimized"){
    assert(data.mounted.messageCount<50,"viewport unexpectedly renders the whole history");
    // Scroll metrics can include subpixel corrections due to dynamic row measurement.
    assert(!data.offscreenMounted&&Math.abs(data.offscreenScrollDelta)<4,"live append moved a reader");
    assert(data.anchorShiftPx!==null&&Math.abs(data.anchorShiftPx)<4,"prepending moved the visible anchor");
  }
  await page.close();
}
async function run(){
  browser=await chromium.launch();
  result.chromium=browser.version();
  await scenario("admin");
  await scenario("visitor");
  result.correct=true;
}
run().catch(e=>{result.failure=e.message;console.error(e.message);process.exitCode=2;}).finally(async()=>{
  writeFileSync(out,JSON.stringify(result));await browser?.close();
});
