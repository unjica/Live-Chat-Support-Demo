import { test, expect, Page, WebSocketRoute } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";

const composer = (page: Page) => page.getByPlaceholder("Type a message");
async function send(page: Page, content: string) {
  await expect(composer(page)).toBeEnabled();
  await expect(composer(page)).toBeEditable();
  await composer(page).fill(content);
  await composer(page).press("Enter");
  await expect(composer(page)).toHaveValue("");
  await expect(composer(page)).toBeFocused();
}
async function loginOperator(page: Page) {
  await page.goto("/admin");
  await page.getByLabel("Operator secret").fill(process.env.OPERATOR_SECRET!);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByLabel("Operator secret")).toHaveCount(0);
  await expect(page.locator("h2:visible", { hasText: "Conversations" })).toBeVisible();
}

test("H3: ordered two-way display and reconnect without page reload", async ({ browser }) => {
  const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  const visitor = await visitorContext.newPage();
  const operator = await operatorContext.newPage();
  let token: string | null = null;
  try {
    let interrupted = false;
    let transport: WebSocketRoute | undefined;
    let operatorTransport: WebSocketRoute | undefined;
    let holdRecovery = false;
    let releaseRecovery: (() => void) | undefined;
    await operatorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
      if (interrupted) { void route.close(); return; }
      operatorTransport = route;
      route.connectToServer();
    });
    await visitorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
      if (interrupted) { void route.close(); return; }
      transport = route;
      const server = route.connectToServer();
      let recoveryAck: string | undefined;
      route.onMessage((message) => {
        if (holdRecovery && recoveryAck === undefined && typeof message === "string")
          recoveryAck = /^42(\d+)\["select_conversation",.*"after":/.exec(message)?.[1];
        server.send(message);
      });
      server.onMessage((message) => {
        if (recoveryAck !== undefined && typeof message === "string" &&
            message.startsWith(`43${recoveryAck}[`) && !releaseRecovery) {
          releaseRecovery = () => route.send(message);
        } else route.send(message);
      });
    });
    await visitor.goto("/visitor");
    await expect.poll(() => visitor.evaluate(() => localStorage.getItem("chat-token"))).toBeTruthy();
    token = await visitor.evaluate(() => localStorage.getItem("chat-token"));
    await visitor.getByRole("button", { name: "Open chat" }).click();
    await expect(composer(visitor)).toBeEnabled();
    await loginOperator(operator);
    let visitorLoads = 0, operatorLoads = 0;
    visitor.on("load", () => visitorLoads++);
    operator.on("load", () => operatorLoads++);
    await send(visitor, "H3 first");
    await operator.getByText("H3 first", { exact: true }).click();
    await expect(composer(operator)).toBeEnabled();
    await send(operator, "H3 second");
    await expect(visitor.getByText("H3 second", { exact: true })).toBeVisible();
    await send(visitor, "H3 third");
    await expect(operator.getByText("H3 third", { exact: true }).last()).toBeVisible();
    for (const page of [visitor, operator]) {
      await expect(page.getByTestId("message-content")).toHaveText(["H3 first", "H3 second", "H3 third"]);
    }
    await expect.poll(() => Boolean(transport && operatorTransport)).toBe(true);
    interrupted = true;
    await Promise.all([transport!, operatorTransport!].map((route) =>
      route.close({ code: 1012, reason: "E2E transport interruption" }),
    ));
    await expect(composer(visitor)).toBeDisabled();
    await expect(composer(operator)).toBeDisabled();
    const missed = Array.from({ length: 106 }, (_, i) => `Missed while offline ${i + 1}`);
    const db = new PrismaClient();
    try {
      const { id: conversationId } = await db.conversation.findUniqueOrThrow({
        where: { tokenHash: createHash("sha256").update(token!).digest("hex") },
      });
      await db.message.createMany({
        data: missed.map((content) => ({
          conversationId, content, senderId: "operator", clientMessageId: randomUUID(),
        })),
      });
    } finally { await db.$disconnect(); }
    holdRecovery = true;
    interrupted = false;
    await expect.poll(() => Boolean(releaseRecovery), { timeout: 8000 }).toBe(true);
    await send(visitor, "Sent during catch-up");
    await expect(visitor.getByTestId("message-content").last()).toHaveText("Sent during catch-up");
    releaseRecovery!();
    for (const page of [visitor, operator])
      await expect(page.getByTestId("message-content")).toHaveText(
        ["H3 first", "H3 second", "H3 third", ...missed, "Sent during catch-up"],
        { timeout: 20000 },
      );
    await send(operator, "H3 after reconnect");
    await expect(visitor.getByText("H3 after reconnect", { exact: true })).toBeVisible();
    await send(visitor, "H3 reconnect reply");
    await expect(operator.getByText("H3 reconnect reply", { exact: true }).last()).toBeVisible();
    expect(visitorLoads).toBe(0);
    expect(operatorLoads).toBe(0);
  } finally {
    await visitorContext.close();
    await operatorContext.close();
    if (token) {
      const db = new PrismaClient();
      try {
        await db.conversation.deleteMany({ where: { tokenHash: createHash("sha256").update(token).digest("hex") } });
      } finally { await db.$disconnect(); }
    }
  }
});

test("expired visitor token recovers with a new conversation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("chat-token", "invalid-stale-token"));
  await page.goto("/visitor");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("chat-token"))).not.toBe("invalid-stale-token");
  await page.getByRole("button", { name: "Open chat" }).click();
  await expect(composer(page)).toBeEnabled();
  const token = await page.evaluate(() => localStorage.getItem("chat-token"));
  const db = new PrismaClient();
  try {
    await db.conversation.deleteMany({ where: { tokenHash: createHash("sha256").update(token!).digest("hex") } });
  } finally { await db.$disconnect(); }
});

test("admin sort, mark-read persists, leave notice, visitor localStorage return", async ({ browser }) => {
  const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  const tokens: string[] = [];
  const db = new PrismaClient();
  try {
    const visitorA = await visitorContext.newPage();
    await visitorA.goto("/visitor");
    await expect.poll(() => visitorA.evaluate(() => localStorage.getItem("chat-token"))).toBeTruthy();
    tokens.push((await visitorA.evaluate(() => localStorage.getItem("chat-token")))!);
    await visitorA.getByRole("button", { name: "Open chat" }).click();
    await send(visitorA, "sort-older");

    // Second visitor in a fresh context (separate localStorage)
    const visitorBContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
    const visitorB = await visitorBContext.newPage();
    await visitorB.goto("/visitor");
    await expect.poll(() => visitorB.evaluate(() => localStorage.getItem("chat-token"))).toBeTruthy();
    tokens.push((await visitorB.evaluate(() => localStorage.getItem("chat-token")))!);
    await visitorB.getByRole("button", { name: "Open chat" }).click();
    await send(visitorB, "sort-newer");

    const operator = await operatorContext.newPage();
    await loginOperator(operator);
    await expect(operator.getByTestId("conversation-row").first()).toContainText("sort-newer");
    const rows = operator.getByTestId("conversation-row");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("sort-newer");
    await expect(rows.nth(1)).toContainText("sort-older");

    // Unread badge on older (not opened); open it and badge clears; survives reload via DB
    await expect(rows.nth(1).getByTestId("unread-badge")).toBeVisible();
    await rows.nth(1).click();
    await expect(composer(operator)).toBeEnabled();
    await expect(rows.nth(1).getByTestId("unread-badge")).toHaveCount(0);
    const id = (await rows.nth(1).getAttribute("data-conversation-id"))!;
    await expect.poll(async () => {
      const row = await db.conversation.findUniqueOrThrow({ where: { id } });
      return row.operatorLastReadSequence ?? 0;
    }).toBeGreaterThan(0);
    await operator.reload();
    await loginOperator(operator);
    await expect(operator.getByTestId("conversation-row")).toHaveCount(2);
    // After reload nothing is selected; the previously opened older chat should stay without unread
    const older = operator.getByTestId("conversation-row").filter({ hasText: "sort-older" });
    await expect(older.getByTestId("unread-badge")).toHaveCount(0);
    const newer = operator.getByTestId("conversation-row").filter({ hasText: "sort-newer" });
    await expect(newer.getByTestId("unread-badge")).toBeVisible();
    await older.click();
    await expect(composer(operator)).toBeEnabled();

    // Leave notice: close visitor A (disconnect)
    await visitorA.close();
    await expect(operator.getByTestId("presence-notice")).toContainText("left the chat", { timeout: 15000 });
    await expect(operator.getByTestId("offline-composer-hint")).toBeVisible();
    await send(operator, "for-offline-visitor");

    // Visitor returns in a NEW context page with same localStorage storageState
    const storage = await visitorContext.storageState();
    // visitorA closed but context may still hold storage — use new page on same context
    const visitorBack = await visitorContext.newPage();
    await visitorBack.goto("/visitor");
    await expect.poll(() => visitorBack.evaluate(() => localStorage.getItem("chat-token"))).toBe(tokens[0]);
    await visitorBack.getByRole("button", { name: "Open chat" }).click();
    await expect(visitorBack.getByText("sort-older", { exact: true })).toBeVisible();
    await expect(visitorBack.getByText("for-offline-visitor", { exact: true })).toBeVisible();
    await expect(operator.getByTestId("presence-notice").last()).toContainText("returned", { timeout: 15000 });

    await visitorBack.close();
    await visitorBContext.close();
    void storage;
  } finally {
    await visitorContext.close();
    await operatorContext.close();
    try {
      for (const token of tokens) {
        await db.conversation.deleteMany({
          where: { tokenHash: createHash("sha256").update(token).digest("hex") },
        });
      }
    } finally { await db.$disconnect(); }
  }
});

test("both interfaces page older history while live messages keep arriving", async ({ browser }) => {
  const visitorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  const operatorContext = await browser.newContext({ baseURL: "http://127.0.0.1:43100" });
  const token = randomUUID();
  const db = new PrismaClient();
  const conversation = await db.conversation.create({
    data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  });
  try {
    const history = Array.from({ length: 121 }, (_, i) => `Paginated message ${i + 1}`);
    await db.message.createMany({
      data: history.map((content) => ({
        conversationId: conversation.id, content,
        senderId: conversation.visitorId, clientMessageId: randomUUID(),
      })),
    });
    await visitorContext.addInitScript((value) => localStorage.setItem("chat-token", value), token);
    let visitorUpgraded = false;
    let operatorUpgraded = false;
    let releaseOlder: (() => void) | undefined;
    let olderAckId: string | undefined;
    await visitorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
      const server = route.connectToServer();
      route.onMessage((message) => {
        if (message === "5") visitorUpgraded = true;
        if (typeof message === "string") {
          const historyRequest = /^42(\d+)\["select_conversation",.*"cursor":/.exec(message);
          if (historyRequest && olderAckId === undefined) olderAckId = historyRequest[1];
        }
        server.send(message);
      });
      server.onMessage((message) => {
        if (olderAckId !== undefined && typeof message === "string" &&
            message.startsWith(`43${olderAckId}[`) && releaseOlder === undefined) {
          releaseOlder = () => route.send(message);
        } else route.send(message);
      });
    });
    const operatorEvents: string[] = [];
    await operatorContext.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
      const server = route.connectToServer();
      route.onMessage((message) => {
        if (message === "5") operatorUpgraded = true;
        if (typeof message === "string") {
          const event = /^42\d+\["([^"]+)"/.exec(message);
          if (event) operatorEvents.push(event[1]);
        }
        server.send(message);
      });
    });

    const visitor = await visitorContext.newPage();
    const operator = await operatorContext.newPage();
    await visitor.goto("/visitor");
    await visitor.getByRole("button", { name: "Open chat" }).click();
    await loginOperator(operator);
    await expect.poll(() => visitorUpgraded && operatorUpgraded).toBe(true);
    await operator.getByTestId("conversation-row").filter({ hasText: history.at(-1)! }).click();

    const older = (page: Page) => page.getByRole("button", { name: "Load older messages" });
    const thread = (page: Page) => page.getByTestId("message-content");
    for (const page of [visitor, operator])
      await expect(thread(page)).toHaveText(history.slice(-50));

    await older(visitor).click();
    await expect.poll(() => Boolean(releaseOlder)).toBe(true);
    await send(visitor, "Live during pagination");
    await expect(thread(visitor)).toHaveText([...history.slice(-50), "Live during pagination"]);
    await expect(thread(operator)).toHaveText([...history.slice(-50), "Live during pagination"]);
    await expect.poll(() => operatorEvents.filter((event) => event === "mark_read").length).toBe(2);
    expect(operatorEvents.filter((event) => event === "select_conversation")).toHaveLength(1);

    releaseOlder!();
    await expect(thread(visitor)).toHaveText([...history.slice(-100), "Live during pagination"]);
    await older(visitor).click();
    await older(operator).click();
    await expect(thread(operator)).toHaveText([...history.slice(-100), "Live during pagination"]);
    await older(operator).click();
    for (const page of [visitor, operator]) {
      await expect(thread(page)).toHaveText([...history, "Live during pagination"]);
      await expect(older(page)).toHaveCount(0);
    }
  } finally {
    await visitorContext.close();
    await operatorContext.close();
    try {
      await db.conversation.delete({ where: { id: conversation.id } });
    } finally { await db.$disconnect(); }
  }
});

test("large reconnect gap pauses at the socket limit and resumes its remaining pages", async ({ context, page }) => {
  test.setTimeout(90000);
  let transport: WebSocketRoute | undefined;
  let interrupted = false;
  await context.routeWebSocket("ws://127.0.0.1:43101/**", (route) => {
    if (interrupted) { void route.close(); return; }
    transport = route;
    route.connectToServer();
  });

  const token = randomUUID();
  const db = new PrismaClient();
  const conversation = await db.conversation.create({
    data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  });
  try {
    await page.addInitScript((value) => localStorage.setItem("chat-token", value), token);
    await page.goto("/visitor");
    await page.getByRole("button", { name: "Open chat" }).click();
    await send(page, "Before large gap");
    await expect.poll(() => Boolean(transport)).toBe(true);
    interrupted = true;
    await transport!.close({ code: 1012, reason: "Large gap test" });
    await expect(composer(page)).toBeDisabled();
    await db.message.createMany({
      data: Array.from({ length: 6001 }, (_, i) => ({
        conversationId: conversation.id, clientMessageId: randomUUID(),
        senderId: "operator", content: `Gap message ${i + 1}`,
      })),
    });
    interrupted = false;
    await expect(page.getByText("History recovery paused at the server rate limit. Resuming automatically."))
      .toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("message-content")).toHaveCount(6002, { timeout: 70000 });
    await expect(page.getByTestId("message-content").nth(1)).toHaveText("Gap message 1");
    await expect(page.getByTestId("message-content").last()).toHaveText("Gap message 6001");
  } finally {
    await db.conversation.delete({ where: { id: conversation.id } });
    await db.$disconnect();
  }
});
