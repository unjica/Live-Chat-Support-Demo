# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: chat.spec.ts >> H3: ordered two-way display and reconnect without page reload
- Location: e2e/chat.spec.ts:48:5

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText('H3 after reconnect', { exact: true })
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" getByText('H3 after reconnect', { exact: true }) with timeout 5000ms
  - waiting for getByText('H3 after reconnect', { exact: true })

```

```yaml
- status: Connected
- main:
  - heading "Welcome to Our Demo Site" [level=1]
  - paragraph: Experience our real-time chat support system in action. Click the chat button in the bottom-right corner to reach a member of our support team.
  - button "Toggle dark mode":
    - img
  - img
  - heading "Real-time Chat" [level=3]
  - paragraph: Instant messaging with real-time updates and notifications.
  - img
  - heading "Secure & Private" [level=3]
  - paragraph: Your conversations are protected and private.
  - img
  - heading "Lightning Fast" [level=3]
  - paragraph: Get instant responses with our optimized system.
  - paragraph: © 2026 Live Chat Support Demo. All rights reserved.
  - img
  - heading "Support Team" [level=3]
  - paragraph: Support team
  - button "End chat"
  - button:
    - img
  - region "Conversation history":
    - list:
      - listitem: H3 first 08:51 PM
      - listitem: H3 second 08:51 PM
      - listitem: H3 third 08:51 PM
      - listitem: Missed while offline 1 08:51 PM
      - listitem: Missed while offline 2 08:51 PM
      - listitem: Missed while offline 3 08:51 PM
      - listitem: Missed while offline 4 08:51 PM
      - listitem: Missed while offline 5 08:51 PM
      - listitem: Missed while offline 6 08:51 PM
      - listitem: Missed while offline 7 08:51 PM
      - listitem: Missed while offline 8 08:51 PM
      - listitem: Missed while offline 9 08:51 PM
      - listitem: Missed while offline 10 08:51 PM
      - listitem: Missed while offline 11 08:51 PM
      - listitem: Missed while offline 12 08:51 PM
      - listitem: Missed while offline 13 08:51 PM
  - button:
    - img
  - textbox "Type a message"
  - button [disabled]:
    - img
  - button "Open chat": V 3
- alert
```

# Test source

```ts
  29  |         if (content) values.set(Number(row.getAttribute("aria-posinset")), content.textContent ?? "");
  30  |       }
  31  |       if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1) break;
  32  |       scroller.scrollTop += scroller.clientHeight * 0.8;
  33  |     }
  34  |     scroller.scrollTop = pinned ? scroller.scrollHeight : previous;
  35  |     await frame();
  36  |     return [...values].sort(([a], [b]) => a - b).map(([, text]) => text);
  37  |   });
  38  |   expect(actual).toEqual(expected);
  39  | }
  40  | async function loginOperator(page: Page) {
  41  |   await page.goto("/admin");
  42  |   await page.getByLabel("Operator secret").fill(process.env.OPERATOR_SECRET!);
  43  |   await page.getByRole("button", { name: "Connect", exact: true }).click();
  44  |   await expect(page.getByLabel("Operator secret")).toHaveCount(0);
  45  |   await expect(page.locator("h2:visible", { hasText: "Conversations" })).toBeVisible();
  46  | }
  47  | 
  48  | test("H3: ordered two-way display and reconnect without page reload", async ({ browser }) => {
  49  |   const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  50  |   const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  51  |   const visitor = await visitorContext.newPage();
  52  |   const operator = await operatorContext.newPage();
  53  |   let token: string | null = null;
  54  |   try {
  55  |     let interrupted = false;
  56  |     let transport: WebSocketRoute | undefined;
  57  |     let operatorTransport: WebSocketRoute | undefined;
  58  |     let holdRecovery = false;
  59  |     let releaseRecovery: (() => void) | undefined;
  60  |     await operatorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  61  |       if (interrupted) { void route.close(); return; }
  62  |       operatorTransport = route;
  63  |       route.connectToServer();
  64  |     });
  65  |     await visitorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
  66  |       if (interrupted) { void route.close(); return; }
  67  |       transport = route;
  68  |       const server = route.connectToServer();
  69  |       let recoveryAck: string | undefined;
  70  |       route.onMessage((message) => {
  71  |         if (holdRecovery && recoveryAck === undefined && typeof message === "string")
  72  |           recoveryAck = /^42(\d+)\["select_conversation",.*"after":/.exec(message)?.[1];
  73  |         server.send(message);
  74  |       });
  75  |       server.onMessage((message) => {
  76  |         if (recoveryAck !== undefined && typeof message === "string" &&
  77  |             message.startsWith(`43${recoveryAck}[`) && !releaseRecovery) {
  78  |           releaseRecovery = () => route.send(message);
  79  |         } else route.send(message);
  80  |       });
  81  |     });
  82  |     await visitor.goto("/visitor");
  83  |     await expect.poll(() => visitor.evaluate(() => localStorage.getItem("chat-token"))).toBeTruthy();
  84  |     token = await visitor.evaluate(() => localStorage.getItem("chat-token"));
  85  |     await visitor.getByRole("button", { name: "Open chat" }).click();
  86  |     await expect(composer(visitor)).toBeEnabled();
  87  |     await loginOperator(operator);
  88  |     let visitorLoads = 0, operatorLoads = 0;
  89  |     visitor.on("load", () => visitorLoads++);
  90  |     operator.on("load", () => operatorLoads++);
  91  |     await send(visitor, "H3 first");
  92  |     await operator.getByText("H3 first", { exact: true }).click();
  93  |     await expect(composer(operator)).toBeEnabled();
  94  |     await send(operator, "H3 second");
  95  |     await expect(visitor.getByText("H3 second", { exact: true })).toBeVisible();
  96  |     await send(visitor, "H3 third");
  97  |     await expect(operator.getByText("H3 third", { exact: true }).last()).toBeVisible();
  98  |     for (const page of [visitor, operator]) {
  99  |       await expect(page.getByTestId("message-content")).toHaveText(["H3 first", "H3 second", "H3 third"]);
  100 |     }
  101 |     await expect.poll(() => Boolean(transport && operatorTransport)).toBe(true);
  102 |     interrupted = true;
  103 |     await Promise.all([transport!, operatorTransport!].map((route) =>
  104 |       route.close({ code: 1012, reason: "E2E transport interruption" }),
  105 |     ));
  106 |     await expect(composer(visitor)).toBeDisabled();
  107 |     await expect(composer(operator)).toBeDisabled();
  108 |     const missed = Array.from({ length: 106 }, (_, i) => `Missed while offline ${i + 1}`);
  109 |     const db = new PrismaClient();
  110 |     try {
  111 |       const { id: conversationId } = await db.conversation.findUniqueOrThrow({
  112 |         where: { tokenHash: createHash("sha256").update(token!).digest("hex") },
  113 |       });
  114 |       await db.message.createMany({
  115 |         data: missed.map((content) => ({
  116 |           conversationId, content, senderId: "operator", clientMessageId: randomUUID(),
  117 |         })),
  118 |       });
  119 |     } finally { await db.$disconnect(); }
  120 |     holdRecovery = true;
  121 |     interrupted = false;
  122 |     await expect.poll(() => Boolean(releaseRecovery), { timeout: 8000 }).toBe(true);
  123 |     await send(visitor, "Sent during catch-up");
  124 |     await expect(visitor.getByTestId("message-content").last()).toHaveText("Sent during catch-up");
  125 |     releaseRecovery!();
  126 |     for (const page of [visitor, operator])
  127 |       await expectHistory(page, ["H3 first", "H3 second", "H3 third", ...missed, "Sent during catch-up"]);
  128 |     await send(operator, "H3 after reconnect");
> 129 |     await expect(visitor.getByText("H3 after reconnect", { exact: true })).toBeVisible();
      |                                                                            ^ Error: expect(locator).toBeVisible() failed
  130 |     await send(visitor, "H3 reconnect reply");
  131 |     await expect(operator.getByText("H3 reconnect reply", { exact: true }).last()).toBeVisible();
  132 |     expect(visitorLoads).toBe(0);
  133 |     expect(operatorLoads).toBe(0);
  134 |   } finally {
  135 |     await visitorContext.close();
  136 |     await operatorContext.close();
  137 |     if (token) {
  138 |       const db = new PrismaClient();
  139 |       try {
  140 |         await db.conversation.deleteMany({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } });
  141 |       } finally { await db.$disconnect(); }
  142 |     }
  143 |   }
  144 | });
  145 | 
  146 | test("expired visitor token recovers with a new conversation", async ({ page }) => {
  147 |   await page.addInitScript(() => localStorage.setItem("chat-token", "invalid-stale-token"));
  148 |   await page.goto("/visitor");
  149 |   await expect.poll(() => page.evaluate(() => localStorage.getItem("chat-token"))).not.toBe("invalid-stale-token");
  150 |   await page.getByRole("button", { name: "Open chat" }).click();
  151 |   await expect(composer(page)).toBeEnabled();
  152 |   const token = await page.evaluate(() => localStorage.getItem("chat-token"));
  153 |   const db = new PrismaClient();
  154 |   try {
  155 |     await db.conversation.deleteMany({ where: { tokenHash: createHash("sha256").update(token!).digest("hex") } });
  156 |   } finally { await db.$disconnect(); }
  157 | });
  158 | 
  159 | test("admin sort, mark-read persists, leave notice, visitor localStorage return", async ({ browser }) => {
  160 |   const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  161 |   const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  162 |   const tokens: string[] = [];
  163 |   const db = new PrismaClient();
  164 |   try {
  165 |     const visitorA = await visitorContext.newPage();
  166 |     await visitorA.goto("/visitor");
  167 |     await expect.poll(() => visitorA.evaluate(() => localStorage.getItem("chat-token"))).toBeTruthy();
  168 |     tokens.push((await visitorA.evaluate(() => localStorage.getItem("chat-token")))!);
  169 |     await visitorA.getByRole("button", { name: "Open chat" }).click();
  170 |     await send(visitorA, "sort-older");
  171 | 
  172 |     // Second visitor in a fresh context (separate localStorage)
  173 |     const visitorBContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  174 |     const visitorB = await visitorBContext.newPage();
  175 |     await visitorB.goto("/visitor");
  176 |     await expect.poll(() => visitorB.evaluate(() => localStorage.getItem("chat-token"))).toBeTruthy();
  177 |     tokens.push((await visitorB.evaluate(() => localStorage.getItem("chat-token")))!);
  178 |     await visitorB.getByRole("button", { name: "Open chat" }).click();
  179 |     await send(visitorB, "sort-newer");
  180 | 
  181 |     const operator = await operatorContext.newPage();
  182 |     await loginOperator(operator);
  183 |     await expect(operator.getByTestId("conversation-row").first()).toContainText("sort-newer");
  184 |     const rows = operator.getByTestId("conversation-row");
  185 |     await expect(rows).toHaveCount(2);
  186 |     await expect(rows.nth(0)).toContainText("sort-newer");
  187 |     await expect(rows.nth(1)).toContainText("sort-older");
  188 | 
  189 |     // Unread badge on older (not opened); open it and badge clears; survives reload via DB
  190 |     await expect(rows.nth(1).getByTestId("unread-badge")).toBeVisible();
  191 |     await rows.nth(1).click();
  192 |     await expect(composer(operator)).toBeEnabled();
  193 |     await expect(rows.nth(1).getByTestId("unread-badge")).toHaveCount(0);
  194 |     const id = (await rows.nth(1).getAttribute("data-conversation-id"))!;
  195 |     await expect.poll(async () => {
  196 |       const row = await db.conversation.findUniqueOrThrow({ where: { id } });
  197 |       return row.operatorLastReadSequence ?? 0;
  198 |     }).toBeGreaterThan(0);
  199 |     await operator.reload();
  200 |     await loginOperator(operator);
  201 |     await expect(operator.getByTestId("conversation-row")).toHaveCount(2);
  202 |     // After reload nothing is selected; the previously opened older chat should stay without unread
  203 |     const older = operator.getByTestId("conversation-row").filter({ hasText: "sort-older" });
  204 |     await expect(older.getByTestId("unread-badge")).toHaveCount(0);
  205 |     const newer = operator.getByTestId("conversation-row").filter({ hasText: "sort-newer" });
  206 |     await expect(newer.getByTestId("unread-badge")).toBeVisible();
  207 |     await older.click();
  208 |     await expect(composer(operator)).toBeEnabled();
  209 | 
  210 |     // Leave notice: close visitor A (disconnect)
  211 |     await visitorA.close();
  212 |     await expect(operator.getByTestId("presence-notice")).toContainText("left the chat", { timeout: 15000 });
  213 |     await expect(operator.getByTestId("offline-composer-hint")).toBeVisible();
  214 |     await send(operator, "for-offline-visitor");
  215 | 
  216 |     // Visitor returns in a NEW context page with same localStorage storageState
  217 |     const storage = await visitorContext.storageState();
  218 |     // visitorA closed but context may still hold storage — use new page on same context
  219 |     const visitorBack = await visitorContext.newPage();
  220 |     await visitorBack.goto("/visitor");
  221 |     await expect.poll(() => visitorBack.evaluate(() => localStorage.getItem("chat-token"))).toBe(tokens[0]);
  222 |     await visitorBack.getByRole("button", { name: "Open chat" }).click();
  223 |     await expect(visitorBack.getByText("sort-older", { exact: true })).toBeVisible();
  224 |     await expect(visitorBack.getByText("for-offline-visitor", { exact: true })).toBeVisible();
  225 |     await expect(operator.getByTestId("presence-notice").last()).toContainText("returned", { timeout: 15000 });
  226 | 
  227 |     await visitorBack.close();
  228 |     await visitorBContext.close();
  229 |     void storage;
```