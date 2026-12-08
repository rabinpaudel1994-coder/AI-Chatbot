import { expect, test } from "@playwright/test";
import { prisma } from "./helpers";

test("AI assistant recommends a course with a site link and saves a contact the visitor offers", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Ask our AI assistant" }).click();
  const chat = page.getByRole("dialog");
  await chat.getByRole("button", { name: "Which course is right for me?" }).click();
  const link = chat.getByRole("link", { name: "E2E Prompting Course" });
  await expect(link).toBeVisible();
  await expect(chat.getByText("**[", { exact: false })).toHaveCount(0); // a bold link is a link, not raw Markdown
  await expect(chat.getByRole("link", { name: "this" })).toHaveCount(0); // outside links are removed

  await chat.getByLabel("Type your question…").fill("Please contact me, I am Hari 9800000099");
  await chat.getByRole("button", { name: "Send" }).click();
  await expect(chat.getByText("Our team will message you on WhatsApp")).toBeVisible();
  await expect.poll(async () => (await prisma.lead.findFirst({ where: { source: "AI_CHAT", phone: "9800000099" } }))?.name).toBe("E2E Hari");

  await link.click();
  await page.waitForURL(/\/courses\/e2e-course/);
});
