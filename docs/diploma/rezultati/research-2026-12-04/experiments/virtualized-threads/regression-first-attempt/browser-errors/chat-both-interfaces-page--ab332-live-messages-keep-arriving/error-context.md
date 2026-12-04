# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: chat.spec.ts >> both interfaces page older history while live messages keep arriving
- Location: e2e/chat.spec.ts:243:5

# Error details

```
Error: expect(received).toBeLessThan(expected)

Expected: < 4
Received:   8

Call Log:
- Timeout 5000ms exceeded while waiting on the predicate
```

# Test source

```ts
  221 |     await expect.poll(() => visitorBack.evaluate(() => localStorage.getItem("chat-token"))).toBe(tokens[0]);
  222 |     await visitorBack.getByRole("button", { name: "Open chat" }).click();
  223 |     await expect(visitorBack.getByText("sort-older", { exact: true })).toBeVisible();
  224 |     await expect(visitorBack.getByText("for-offline-visitor", { exact: true })).toBeVisible();
  225 |     await expect(operator.getByTestId("presence-notice").last()).toContainText("returned", { timeout: 15000 });
  226 | 
  227 |     await visitorBack.close();
  228 |     await visitorBContext.close();
  229 |     void storage;
  230 |   } finally {
  231 |     await visitorContext.close();
  232 |     await operatorContext.close();
  233 |     try {
  234 |       for (const token of tokens) {
  235 |         await db.conversation.deleteMany({
  236 |           where: { tokenHash: createHash("sha256").update(token).digest("hex") },
  237 |         });
  238 |       }
  239 |     } finally { await db.$disconnect(); }
  240 |   }
  241 | });
  242 | 
  243 | test("both interfaces page older history while live messages keep arriving", async ({ browser }) => {
  244 |   const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  245 |   const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  246 |   const token = randomUUID();
  247 |   const db = new PrismaClient();
  248 |   const conversation = await db.conversation.create({
  249 |     data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  250 |   });
  251 |   try {
  252 |     const history = Array.from({ length: 121 }, (_, i) => `Paginated message ${i + 1}`);
  253 |     await db.message.createMany({
  254 |       data: history.map((content) => ({
  255 |         conversationId: conversation.id, content,
  256 |         senderId: conversation.visitorId, clientMessageId: randomUUID(),
  257 |       })),
  258 |     });
  259 |     await visitorContext.addInitScript((value) => localStorage.setItem("chat-token", value), token);
  260 |     let visitorUpgraded = false;
  261 |     let operatorUpgraded = false;
  262 |     let releaseOlder: (() => void) | undefined;
  263 |     let olderAckId: string | undefined;
  264 |     await visitorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  265 |       const server = route.connectToServer();
  266 |       route.onMessage((message) => {
  267 |         if (message === "5") visitorUpgraded = true;
  268 |         if (typeof message === "string") {
  269 |           const historyRequest = /^42(\d+)\["select_conversation",.*"cursor":/.exec(message);
  270 |           if (historyRequest && olderAckId === undefined) olderAckId = historyRequest[1];
  271 |         }
  272 |         server.send(message);
  273 |       });
  274 |       server.onMessage((message) => {
  275 |         if (olderAckId !== undefined && typeof message === "string" &&
  276 |             message.startsWith(`43${olderAckId}[`) && releaseOlder === undefined) {
  277 |           releaseOlder = () => route.send(message);
  278 |         } else route.send(message);
  279 |       });
  280 |     });
  281 |     const operatorEvents: string[] = [];
  282 |     await operatorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  283 |       const server = route.connectToServer();
  284 |       route.onMessage((message) => {
  285 |         if (message === "5") operatorUpgraded = true;
  286 |         if (typeof message === "string") {
  287 |           const event = /^42\d+\["([^"]+)"/.exec(message);
  288 |           if (event) operatorEvents.push(event[1]);
  289 |         }
  290 |         server.send(message);
  291 |       });
  292 |     });
  293 | 
  294 |     const visitor = await visitorContext.newPage();
  295 |     const operator = await operatorContext.newPage();
  296 |     await visitor.goto("/visitor");
  297 |     await visitor.getByRole("button", { name: "Open chat" }).click();
  298 |     await loginOperator(operator);
  299 |     await expect.poll(() => visitorUpgraded && operatorUpgraded).toBe(true);
  300 |     await operator.getByTestId("conversation-row").filter({ hasText: history.at(-1)! }).click();
  301 | 
  302 |     const older = (page: Page) => page.getByRole("button", { name: "Load older messages" });
  303 |       for (const page of [visitor, operator])
  304 |       await expectHistory(page, history.slice(-50));
  305 | 
  306 |     await older(visitor).click();
  307 |     await expect.poll(() => Boolean(releaseOlder)).toBe(true);
  308 |     await send(visitor, "Live during pagination");
  309 |     await expectHistory(visitor, [...history.slice(-50), "Live during pagination"]);
  310 |     await expectHistory(operator, [...history.slice(-50), "Live during pagination"]);
  311 |     await expect.poll(() => operatorEvents.filter((event) => event === "mark_read").length).toBe(2);
  312 |     expect(operatorEvents.filter((event) => event === "select_conversation")).toHaveLength(1);
  313 | 
  314 |     const visitorHistory = historyRegion(visitor);
  315 |     await visitorHistory.press("Home");
  316 |     const anchor = visitorHistory.getByText(history[71], { exact: true });
  317 |     await expect(anchor).toBeVisible();
  318 |     const beforePrepend = (await anchor.boundingBox())!.y;
  319 |     releaseOlder!();
  320 |     await expect(visitorHistory.getByRole("list")).toHaveAttribute("data-item-count", "101");
> 321 |     await expect.poll(async () => Math.abs(((await anchor.boundingBox())?.y ?? -1000) - beforePrepend)).toBeLessThan(4);
      |                                                                                                         ^ Error: expect(received).toBeLessThan(expected)
  322 |     await expectHistory(visitor, [...history.slice(-100), "Live during pagination"]);
  323 |     await older(visitor).click();
  324 |     await older(operator).click();
  325 |     await expectHistory(operator, [...history.slice(-100), "Live during pagination"]);
  326 |     await older(operator).click();
  327 |     for (const page of [visitor, operator]) {
  328 |       await expectHistory(page, [...history, "Live during pagination"]);
  329 |       await expect(older(page)).toHaveCount(0);
  330 |     }
  331 |   } finally {
  332 |     await visitorContext.close();
  333 |     await operatorContext.close();
  334 |     try {
  335 |       await db.conversation.delete({ where: { id: conversation.id } });
  336 |     } finally { await db.$disconnect(); }
  337 |   }
  338 | });
  339 | 
  340 | test("large reconnect gap pauses at the socket limit and resumes its remaining pages", async ({ context, page }) => {
  341 |   test.setTimeout(90000);
  342 |   let transport: WebSocketRoute | undefined;
  343 |   let interrupted = false;
  344 |   await context.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  345 |     if (interrupted) { void route.close(); return; }
  346 |     transport = route;
  347 |     route.connectToServer();
  348 |   });
  349 | 
  350 |   const token = randomUUID();
  351 |   const db = new PrismaClient();
  352 |   const conversation = await db.conversation.create({
  353 |     data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  354 |   });
  355 |   try {
  356 |     await page.addInitScript((value) => localStorage.setItem("chat-token", value), token);
  357 |     await page.goto("/visitor");
  358 |     await page.getByRole("button", { name: "Open chat" }).click();
  359 |     await send(page, "Before large gap");
  360 |     await expect.poll(() => Boolean(transport)).toBe(true);
  361 |     interrupted = true;
  362 |     await transport!.close({ code: 1012, reason: "Large gap test" });
  363 |     await expect(composer(page)).toBeDisabled();
  364 |     await db.message.createMany({
  365 |       data: Array.from({ length: 6001 }, (_, i) => ({
  366 |         conversationId: conversation.id, clientMessageId: randomUUID(),
  367 |         senderId: "operator", content: `Gap message ${i + 1}`,
  368 |       })),
  369 |     });
  370 |     interrupted = false;
  371 |     await expect(page.getByText("History recovery paused at the server rate limit. Resuming automatically."))
  372 |       .toBeVisible({ timeout: 20000 });
  373 |     const region = historyRegion(page);
  374 |     await expect(region.getByRole("list")).toHaveAttribute("data-item-count", "6002", { timeout: 70000 });
  375 |     await expect(region.getByText("Gap message 6001", { exact: true })).toBeVisible();
  376 |     expect(await region.getByRole("listitem").count()).toBeLessThan(100);
  377 |     await region.press("Home");
  378 |     await expect(region.getByText("Before large gap", { exact: true })).toBeVisible();
  379 |     await expect(region.getByText("Gap message 1", { exact: true })).toBeVisible();
  380 |     await region.press("End");
  381 |     await expect(region.getByText("Gap message 6001", { exact: true })).toBeVisible();
  382 |   } finally {
  383 |     await db.conversation.delete({ where: { id: conversation.id } });
  384 |     await db.$disconnect();
  385 |   }
  386 | });
  387 | 
  388 | test("operator receives a targeted update for a visitor joining after login", async ({ browser }) => {
  389 |   const ops = await browser.newContext();
  390 |   const visitors = await browser.newContext();
  391 |   const db = new PrismaClient();
  392 |   let token: string | null = null;
  393 |   try {
  394 |     const operator = await ops.newPage();
  395 |     await loginOperator(operator);
  396 |     const visitor = await visitors.newPage();
  397 |     await visitor.goto("/visitor");
  398 |     await expect.poll(async () => {
  399 |       token = await visitor.evaluate(() => localStorage.getItem("chat-token"));
  400 |       return token;
  401 |     }).toBeTruthy();
  402 |     const conversation = await db.conversation.findUniqueOrThrow({
  403 |       where: { tokenHash: createHash("sha256").update(token!).digest("hex") },
  404 |     });
  405 |     const row = operator.locator(`[data-conversation-id="${conversation.id}"]`);
  406 |     await expect(row.getByText("online", { exact: true })).toBeVisible();
  407 |     await visitor.getByRole("button", { name: "Open chat" }).click();
  408 |     await send(visitor, "arrived after operator login");
  409 |     await expect(row).toContainText("arrived after operator login");
  410 |   } finally {
  411 |     await visitors.close();
  412 |     await ops.close();
  413 |     if (token) await db.conversation.deleteMany({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } });
  414 |     await db.$disconnect();
  415 |   }
  416 | });
  417 | 
  418 | test("read receipts coalesce delayed ACKs, retry rate limits and recover after disconnect", async ({ browser }) => {
  419 |   const ops = await browser.newContext();
  420 |   const visitors = await browser.newContext();
  421 |   const db = new PrismaClient();
```