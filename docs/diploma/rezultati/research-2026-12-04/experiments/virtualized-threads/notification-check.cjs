const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { chromium } = createRequire(process.env.WORKTREE + "/package.json")("playwright");

(async () => {
  const browser = await chromium.launch();
  try {
    for (const role of ["admin", "visitor"]) {
      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:43610/history-probe?role=" + role);
      await page.waitForFunction(() => window.historyProbe);
      const events = await page.evaluate(async (role) => {
        const store = window.historyProbe;
        const id = role === "admin" ? "operator" : "visitor";
        const senderId = role === "admin" ? "visitor" : "operator";
        const item = (sequence) => ({
          id: String(sequence), sequence, senderId, conversationId: "bench",
          content: "Message " + sequence, timestamp: 1700000000000 + sequence,
        });
        store.getState().setUser({ id, role, name: "Bench" });
        store.getState().setSelectedVisitorId("bench");
        const events = [];
        const unsubscribe = store.subscribe((state, previous) => {
          if (state.liveNotification !== previous.liveNotification) events.push(state.liveNotification.id);
        });
        const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        store.getState().mergeHistory("bench", Array.from({ length: 100 }, (_, i) => item(i + 100)));
        await frame();
        const region = document.querySelector('[aria-label="Conversation history"]');
        if (!region) throw new Error("Missing virtualized region");
        region.scrollTop = 0;
        await frame();
        store.getState().mergeHistory("bench", Array.from({ length: 50 }, (_, i) => item(i + 50)));
        await frame();
        store.getState().receiveMessage(item(200));
        await frame();
        store.getState().receiveMessage(item(200));
        region.scrollTop = region.scrollHeight;
        await frame();
        unsubscribe();
        return events;
      }, role);
      assert.deepEqual(events, ["200"]);
      console.log(role + " notification source events: " + JSON.stringify(events));
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
