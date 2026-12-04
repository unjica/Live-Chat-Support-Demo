# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: chat.spec.ts >> both interfaces page older history while live messages keep arriving
- Location: e2e/chat.spec.ts:242:5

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
  226 |     await visitorBack.close();
  227 |     await visitorBContext.close();
  228 |     void storage;
  229 |   } finally {
  230 |     await visitorContext.close();
  231 |     await operatorContext.close();
  232 |     try {
  233 |       for (const token of tokens) {
  234 |         await db.conversation.deleteMany({
  235 |           where: { tokenHash: createHash("sha256").update(token).digest("hex") },
  236 |         });
  237 |       }
  238 |     } finally { await db.$disconnect(); }
  239 |   }
  240 | });
  241 | 
  242 | test("both interfaces page older history while live messages keep arriving", async ({ browser }) => {
  243 |   const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  244 |   const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  245 |   const token = randomUUID();
  246 |   const db = new PrismaClient();
  247 |   const conversation = await db.conversation.create({
  248 |     data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  249 |   });
  250 |   try {
  251 |     const history = Array.from({ length: 121 }, (_, i) => `Paginated message ${i + 1}`);
  252 |     await db.message.createMany({
  253 |       data: history.map((content) => ({
  254 |         conversationId: conversation.id, content,
  255 |         senderId: conversation.visitorId, clientMessageId: randomUUID(),
  256 |       })),
  257 |     });
  258 |     await visitorContext.addInitScript((value) => localStorage.setItem("chat-token", value), token);
  259 |     let visitorUpgraded = false;
  260 |     let operatorUpgraded = false;
  261 |     let releaseOlder: (() => void) | undefined;
  262 |     let olderAckId: string | undefined;
  263 |     await visitorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  264 |       const server = route.connectToServer();
  265 |       route.onMessage((message) => {
  266 |         if (message === "5") visitorUpgraded = true;
  267 |         if (typeof message === "string") {
  268 |           const historyRequest = /^42(\d+)\["select_conversation",.*"cursor":/.exec(message);
  269 |           if (historyRequest && olderAckId === undefined) olderAckId = historyRequest[1];
  270 |         }
  271 |         server.send(message);
  272 |       });
  273 |       server.onMessage((message) => {
  274 |         if (olderAckId !== undefined && typeof message === "string" &&
  275 |             message.startsWith(`43${olderAckId}[`) && releaseOlder === undefined) {
  276 |           releaseOlder = () => route.send(message);
  277 |         } else route.send(message);
  278 |       });
  279 |     });
  280 |     const operatorEvents: string[] = [];
  281 |     await operatorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  282 |       const server = route.connectToServer();
  283 |       route.onMessage((message) => {
  284 |         if (message === "5") operatorUpgraded = true;
  285 |         if (typeof message === "string") {
  286 |           const event = /^42\d+\["([^"]+)"/.exec(message);
  287 |           if (event) operatorEvents.push(event[1]);
  288 |         }
  289 |         server.send(message);
  290 |       });
  291 |     });
  292 | 
  293 |     const visitor = await visitorContext.newPage();
  294 |     const operator = await operatorContext.newPage();
  295 |     await visitor.goto("/visitor");
  296 |     await visitor.getByRole("button", { name: "Open chat" }).click();
  297 |     await loginOperator(operator);
  298 |     await expect.poll(() => visitorUpgraded && operatorUpgraded).toBe(true);
  299 |     await operator.getByTestId("conversation-row").filter({ hasText: history.at(-1)! }).click();
  300 | 
  301 |     const older = (page: Page) => page.getByRole("button", { name: "Load older messages" });
  302 |       for (const page of [visitor, operator])
  303 |       await expectHistory(page, history.slice(-50));
  304 | 
  305 |     await older(visitor).click();
  306 |     await expect.poll(() => Boolean(releaseOlder)).toBe(true);
  307 |     await send(visitor, "Live during pagination");
  308 |     await expectHistory(visitor, [...history.slice(-50), "Live during pagination"]);
  309 |     await expectHistory(operator, [...history.slice(-50), "Live during pagination"]);
  310 |     await expect.poll(() => operatorEvents.filter((event) => event === "mark_read").length).toBe(2);
  311 |     expect(operatorEvents.filter((event) => event === "select_conversation")).toHaveLength(1);
  312 | 
  313 |     const visitorHistory = historyRegion(visitor);
  314 |     await visitorHistory.evaluate((node) => { node.scrollTop = node.clientHeight / 2; });
  315 |     const anchorText = await visitorHistory.evaluate((node) => {
  316 |       const top = node.getBoundingClientRect().top;
  317 |       return [...node.querySelectorAll('[data-testid="message-content"]')]
  318 |         .find((message) => message.getBoundingClientRect().top >= top)?.textContent;
  319 |     });
  320 |     expect(anchorText).toBeTruthy();
  321 |     const anchor = visitorHistory.getByText(anchorText!, { exact: true });
  322 |     await expect(anchor).toBeVisible();
  323 |     const beforePrepend = (await anchor.boundingBox())!.y;
  324 |     releaseOlder!();
  325 |     await expect(visitorHistory.getByRole("list")).toHaveAttribute("data-item-count", "101");
> 326 |     await expect.poll(async () => Math.abs(((await anchor.boundingBox())?.y ?? -1000) - beforePrepend)).toBeLessThan(4);
      |                                                                                                         ^ Error: expect(received).toBeLessThan(expected)
  327 |     await expectHistory(visitor, [...history.slice(-100), "Live during pagination"]);
  328 |     await older(visitor).click();
  329 |     await older(operator).click();
  330 |     await expectHistory(operator, [...history.slice(-100), "Live during pagination"]);
  331 |     await older(operator).click();
  332 |     for (const page of [visitor, operator]) {
  333 |       await expectHistory(page, [...history, "Live during pagination"]);
  334 |       await expect(older(page)).toHaveCount(0);
  335 |     }
  336 |   } finally {
  337 |     await visitorContext.close();
  338 |     await operatorContext.close();
  339 |     try {
  340 |       await db.conversation.delete({ where: { id: conversation.id } });
  341 |     } finally { await db.$disconnect(); }
  342 |   }
  343 | });
  344 | 
  345 | test("large reconnect gap pauses at the socket limit and resumes its remaining pages", async ({ context, page }) => {
  346 |   test.setTimeout(90000);
  347 |   let transport: WebSocketRoute | undefined;
  348 |   let interrupted = false;
  349 |   await context.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  350 |     if (interrupted) { void route.close(); return; }
  351 |     transport = route;
  352 |     route.connectToServer();
  353 |   });
  354 | 
  355 |   const token = randomUUID();
  356 |   const db = new PrismaClient();
  357 |   const conversation = await db.conversation.create({
  358 |     data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  359 |   });
  360 |   try {
  361 |     await page.addInitScript((value) => localStorage.setItem("chat-token", value), token);
  362 |     await page.goto("/visitor");
  363 |     await page.getByRole("button", { name: "Open chat" }).click();
  364 |     await send(page, "Before large gap");
  365 |     await expect.poll(() => Boolean(transport)).toBe(true);
  366 |     interrupted = true;
  367 |     await transport!.close({ code: 1012, reason: "Large gap test" });
  368 |     await expect(composer(page)).toBeDisabled();
  369 |     await db.message.createMany({
  370 |       data: Array.from({ length: 6001 }, (_, i) => ({
  371 |         conversationId: conversation.id, clientMessageId: randomUUID(),
  372 |         senderId: "operator", content: `Gap message ${i + 1}`,
  373 |       })),
  374 |     });
  375 |     interrupted = false;
  376 |     await expect(page.getByText("History recovery paused at the server rate limit. Resuming automatically."))
  377 |       .toBeVisible({ timeout: 20000 });
  378 |     const region = historyRegion(page);
  379 |     await expect(region.getByRole("list")).toHaveAttribute("data-item-count", "6002", { timeout: 70000 });
  380 |     await expect(region.getByText("Gap message 6001", { exact: true })).toBeVisible();
  381 |     expect(await region.getByRole("listitem").count()).toBeLessThan(100);
  382 |     await region.press("Home");
  383 |     await expect(region.getByText("Before large gap", { exact: true })).toBeVisible();
  384 |     await expect(region.getByText("Gap message 1", { exact: true })).toBeVisible();
  385 |     await region.press("End");
  386 |     await expect(region.getByText("Gap message 6001", { exact: true })).toBeVisible();
  387 |   } finally {
  388 |     await db.conversation.delete({ where: { id: conversation.id } });
  389 |     await db.$disconnect();
  390 |   }
  391 | });
  392 | 
  393 | test("operator receives a targeted update for a visitor joining after login", async ({ browser }) => {
  394 |   const ops = await browser.newContext();
  395 |   const visitors = await browser.newContext();
  396 |   const db = new PrismaClient();
  397 |   let token: string | null = null;
  398 |   try {
  399 |     const operator = await ops.newPage();
  400 |     await loginOperator(operator);
  401 |     const visitor = await visitors.newPage();
  402 |     await visitor.goto("/visitor");
  403 |     await expect.poll(async () => {
  404 |       token = await visitor.evaluate(() => localStorage.getItem("chat-token"));
  405 |       return token;
  406 |     }).toBeTruthy();
  407 |     const conversation = await db.conversation.findUniqueOrThrow({
  408 |       where: { tokenHash: createHash("sha256").update(token!).digest("hex") },
  409 |     });
  410 |     const row = operator.locator(`[data-conversation-id="${conversation.id}"]`);
  411 |     await expect(row.getByText("online", { exact: true })).toBeVisible();
  412 |     await visitor.getByRole("button", { name: "Open chat" }).click();
  413 |     await send(visitor, "arrived after operator login");
  414 |     await expect(row).toContainText("arrived after operator login");
  415 |   } finally {
  416 |     await visitors.close();
  417 |     await ops.close();
  418 |     if (token) await db.conversation.deleteMany({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } });
  419 |     await db.$disconnect();
  420 |   }
  421 | });
  422 | 
  423 | test("read receipts coalesce delayed ACKs, retry rate limits and recover after disconnect", async ({ browser }) => {
  424 |   const ops = await browser.newContext();
  425 |   const visitors = await browser.newContext();
  426 |   const db = new PrismaClient();
```