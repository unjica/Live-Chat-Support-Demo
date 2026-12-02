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

test("recovers 6002 missed messages with exact ordered content", async ({ context, page }) => {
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
      data: Array.from({ length: 6002 }, (_, i) => ({
        conversationId: conversation.id, clientMessageId: randomUUID(),
        senderId: "operator", content: `Gap message ${i + 1}`,
      })),
    });
    interrupted = false;
    await expect(page.getByText("History recovery paused at the server rate limit. Resuming automatically."))
      .toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId("message-content")).toHaveText([
      "Before large gap",
      ...Array.from({ length: 6002 }, (_, i) => `Gap message ${i + 1}`),
    ], { timeout: 70000 });
  } finally {
    await db.conversation.delete({ where: { id: conversation.id } });
    await db.$disconnect();
  }
});
