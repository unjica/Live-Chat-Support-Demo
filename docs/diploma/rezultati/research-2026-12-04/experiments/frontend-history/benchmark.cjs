const assert=require("node:assert/strict");
const {createRequire}=require("node:module");
const {writeFileSync}=require("node:fs");
const {chromium}=createRequire(process.env.WORKTREE+"/package.json")("playwright");
const [size,rep,variant,out]=process.argv.slice(2);
const result={size:+size,rep:+rep,variant,phases:{}};
let browser;
async function main(){
  browser=await chromium.launch();
  result.chromium=browser.version();
  const page=await browser.newPage();
  await page.addInitScript(()=>{
    window.commits=0;
    window.audioCalls=0;
    window.audioReady=false;
    HTMLMediaElement.prototype.load=function(){window.audioReady=true;};
    HTMLMediaElement.prototype.play=function(){window.audioCalls++;return Promise.resolve();};
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__={
      supportsFiber:true,inject:()=>1,onCommitFiberRoot:()=>window.commits++,
      onCommitFiberUnmount:()=>{}
    };
  });
  const cdp=await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await page.goto("http://127.0.0.1:43610/history-probe");
  await page.waitForFunction(()=>window.historyProbe);
  await page.evaluate(()=>{
    const store=window.historyProbe;
    store.getState().setUser({id:"operator",role:"admin",name:"Operator"});
    store.getState().setSelectedVisitorId("bench");
    window.longTasks=[];
    new PerformanceObserver(list=>window.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration}))))
      .observe({entryTypes:["longtask"]});
  });
  const metrics=async()=>Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(x=>[x.name,x.value]));
  for(const name of ["append","duplicate_ack","out_of_order","older_page"]){
    await page.evaluate(({n,name})=>{
      const store=window.historyProbe;
      const make=(seq,id="m-"+seq)=>({id,sequence:seq,conversationId:"bench",senderId:"visitor",content:id,timestamp:seq});
      const seeds=Array.from({length:n},(_,i)=>make(20000+i*2));
      store.getState().clearChat();
      store.getState().mergeHistory("bench",seeds);
      window.expected=seeds;
      window.work=Array.from({length:12},(_,i)=>{
        if(name==="append") return [make(20000+n*2+i)];
        if(name==="duplicate_ack") return [seeds[(i*53)%n]];
        if(name==="out_of_order") return [make(20001+i*2)];
        return Array.from({length:50},(_,j)=>make(19950-i*50+j));
      });
    },{n:+size,name});
    await page.locator('[data-testid="message-content"]').last().waitFor();
    assert.equal(await page.getByTestId("message-content").count(),+size);
    const cpu0=await metrics(), heap0=await cdp.send("Runtime.getHeapUsage");
    const measured=await page.evaluate(async(name)=>{
      const store=window.historyProbe;
      const start=performance.now(), renderedBefore=window.commits;
      let updates=0;
      const unsubscribe=store.subscribe(()=>updates++);
      const times=[];
      for(const incoming of window.work){
        const id=incoming[0].id;
        let visible;
        const observer=name==="duplicate_ack"?null:new MutationObserver(()=>{
          if(!visible && [...document.querySelectorAll('[data-testid="message-content"]')].some(el=>el.textContent===id))
            visible=performance.now();
        });
        observer?.observe(document.body,{childList:true,subtree:true,characterData:true});
        const t=performance.now(), before=updates, commitsBefore=window.commits;
        if(name==="older_page") store.getState().mergeHistory("bench",incoming);
        else store.getState().receiveMessage(incoming[0]);
        const storeMs=performance.now()-t;
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        observer?.disconnect();
        times.push({storeMs,domMs:visible===undefined?null:visible-t,updates:updates-before,commits:window.commits-commitsBefore});
      }
      unsubscribe();
      const expected=[...new Map([...window.expected,...window.work.flat()].map(m=>[m.id,m])).values()].sort((a,b)=>a.sequence-b.sequence);
      const actual=store.getState().conversations.bench;
      return {times,updates,reactCommits:window.commits-renderedBefore,
        expected:expected.map(m=>[m.id,m.sequence]),actual:actual.map(m=>[m.id,m.sequence]),
        dom:[...document.querySelectorAll('[data-testid="message-content"]')].map(e=>e.textContent),
        longTasks:window.longTasks.filter(e=>e.start>=start)};
    },name);
    const cpu1=await metrics(),heap1=await cdp.send("Runtime.getHeapUsage");
    result.phases[name]={...measured,scriptCpuMs:(cpu1.ScriptDuration-cpu0.ScriptDuration)*1000,
      taskMs:(cpu1.TaskDuration-cpu0.TaskDuration)*1000,heapBefore:heap0.usedSize,heapAfter:heap1.usedSize};
    assert.deepEqual(measured.actual,measured.expected);
    assert.deepEqual(measured.dom,measured.expected.map(([id])=>id));
    if(variant==="optimized"&&name==="duplicate_ack") assert.equal(measured.updates,0);
    if(name==="append"){
      await page.evaluate(()=>window.historyProbe.getState().setSelectedVisitorId(null));
      const row=page.locator('[data-conversation-id="bench"]');
      await row.getByTestId("unread-badge").waitFor();
      await page.evaluate(()=>window.historyProbe.getState().setOperatorLastRead("bench",2147483647));
      await row.getByTestId("unread-badge").waitFor({state:"detached"});
      await page.evaluate(()=>window.historyProbe.getState().setSelectedVisitorId("bench"));
    }
  }
  await page.evaluate(()=>window.historyProbe.getState().setIsChatFocused(false));
  await page.mouse.click(10,10);
  await page.waitForFunction(()=>window.audioReady);
  const notices=await page.evaluate(async()=>{
    const store=window.historyProbe;
    const message={id:"notification-one",sequence:90000,conversationId:"bench",senderId:"visitor",content:"notification-one",timestamp:90000};
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    await frame();
    const before=window.audioCalls;
    store.getState().receiveMessage(message);await frame();
    const live=window.audioCalls-before;
    store.getState().receiveMessage({...message});await frame();
    const duplicate=window.audioCalls-before-live;
    store.getState().mergeHistory("bench",[{...message,id:"notification-old",sequence:1}]);await frame();
    return {live,duplicate,history:window.audioCalls-before-live-duplicate};
  });
  result.notifications=notices;
  if(variant==="optimized") assert.deepEqual(notices,{live:1,duplicate:0,history:0});
  result.correct=true;
}
main().catch(e=>{result.failure=e.message;process.exitCode=2;}).finally(async()=>{
  writeFileSync(out,JSON.stringify(result));await browser?.close();
});
