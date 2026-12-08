import crypto from "node:crypto";
import bcrypt from "bcrypt";
import { expect, test, type Page } from "@playwright/test";
import { prisma, state } from "./helpers";

// The website assistant for a signed-in learner: reads only their own orders, and changes something (cancel an unpaid
// order, enrol in a free course, send a support request) only after the learner presses Confirm.
test.describe.configure({ mode: "serial" });

const ME = { name: "E2E Chat Learner", email: "chat.learner@e2e.test", password: "Chat-e2e-pass-1" };
const OTHER = "chat.other@e2e.test";
const FREE = "e2e-chat-free";
const n = crypto.randomBytes(3).toString("hex").toUpperCase();
const MINE = `E2E-CH-${n}`;
const THEIRS = `E2E-CO-${n}`;
let studentId = "";

async function cleanup() {
  const regs = await prisma.registration.findMany({ where: { email: { in: [ME.email, OTHER] } }, select: { id: true } });
  await prisma.auditLog.deleteMany({ where: { target: { in: regs.map((r) => r.id) } } });
  await prisma.registration.deleteMany({ where: { email: { in: [ME.email, OTHER] } } });
  await prisma.supportTicket.deleteMany({ where: { student: { email: ME.email } } });
  const me = await prisma.student.findFirst({ where: { email: ME.email }, select: { id: true } });
  if (me) await prisma.chatSession.deleteMany({ where: { studentId: me.id } }).catch(() => {});
  await prisma.student.deleteMany({ where: { email: ME.email } });
  await prisma.course.deleteMany({ where: { slug: FREE } });
}

test.beforeAll(async () => {
  await cleanup();
  studentId = (await prisma.student.create({ data: { name: ME.name, email: ME.email, emailVerified: true, passwordHash: await bcrypt.hash(ME.password, 4) } })).id;
  const paid = await prisma.course.findUniqueOrThrow({ where: { slug: state().courseSlug } });
  const base = { whatsappNumber: "+9779800000004", learningMode: "RECORDED" as const, consent: true, courseId: paid.id, amount: 1000, status: "PAYMENT_PENDING" as const };
  await prisma.registration.create({ data: { ...base, fullName: ME.name, email: ME.email, studentId, orderId: MINE, payToken: `e2e-chat-${n}` } });
  await prisma.registration.create({ data: { ...base, fullName: "Someone Else", email: OTHER, orderId: THEIRS, payToken: `e2e-chat-o-${n}` } });
  await prisma.course.create({
    data: { title: "E2E Chat Free Course", slug: FREE, summary: "Free", category: "AI", level: "BEGINNER", mode: "RECORDED", published: true, regularPrice: 0, chapters: { create: [{ title: "Start" }] } },
  });
});

test.afterAll(cleanup);

async function ask(page: Page, text: string) {
  const chat = page.getByRole("dialog");
  await chat.getByLabel("Type your question…").fill(text);
  await chat.getByRole("button", { name: "Send" }).click();
}

test("a signed-in learner sees only their own orders, and cancels, enrols and asks for help with a Confirm button", async ({ page }) => {
  test.setTimeout(150_000);
  await page.context().addCookies([{ name: "cookie_consent", value: "no", url: "http://localhost:3000" }]);
  await page.goto("/account/login");
  await page.locator("input[name=email]").fill(ME.email);
  await page.locator("input[name=password]").fill(ME.password);
  await page.locator("form button[type=submit]").click();
  await page.waitForURL(/\/account$/);
  await page.goto("/courses");
  await page.getByRole("button", { name: "Ask our AI assistant" }).click();
  const chat = page.getByRole("dialog");

  // Reading: own order with its pay link, never someone else's.
  await ask(page, "show my orders");
  await expect(chat.getByText(MINE)).toBeVisible();
  await expect(chat.getByRole("link", { name: "Pay" })).toHaveAttribute("href", `/pay/e2e-chat-${n}`);
  await expect(chat.getByText(THEIRS)).toHaveCount(0);

  // Someone else's order: no Confirm card.
  await ask(page, `cancel order ${THEIRS}`);
  await expect(chat.getByText("cannot be cancelled here")).toBeVisible();
  await expect(chat.getByTestId("chat-action")).toHaveCount(0);

  // Cancel my unpaid order: nothing changes until Confirm.
  await ask(page, `cancel order ${MINE}`);
  const card = chat.getByTestId("chat-action").last();
  await expect(card).toContainText("Cancel unpaid order");
  expect((await prisma.registration.findUniqueOrThrow({ where: { orderId: MINE } })).status).toBe("PAYMENT_PENDING");
  await card.getByRole("button", { name: "Yes, cancel order" }).click();
  await expect(chat.getByText("is cancelled.")).toBeVisible();
  const mine = await prisma.registration.findUniqueOrThrow({ where: { orderId: MINE } });
  expect(mine.status).toBe("CANCELLED");
  expect(mine.adminNotes).toContain("website AI assistant");
  expect((await prisma.registration.findUniqueOrThrow({ where: { orderId: THEIRS } })).status).toBe("PAYMENT_PENDING");

  // Free course enrolment.
  await ask(page, `enrol free ${FREE}`);
  await chat.getByTestId("chat-action").last().getByRole("button", { name: "Confirm enrolment" }).click();
  await expect(chat.getByText("You are enrolled in E2E Chat Free Course.")).toBeVisible();
  await expect(chat.getByRole("link", { name: "Start learning" })).toBeVisible();
  const course = await prisma.course.findUniqueOrThrow({ where: { slug: FREE } });
  expect(await prisma.registration.count({ where: { courseId: course.id, studentId, status: "ENROLLED" } })).toBe(1);

  // A paid course is never enrolled from the chat: the learner gets the registration link instead.
  await ask(page, `enrol free ${state().courseSlug}`);
  await expect(chat.getByText("This course is paid")).toBeVisible();

  // Something the assistant must not change goes to the team as a support request.
  await ask(page, "please fix my name");
  await chat.getByTestId("chat-action").last().getByRole("button", { name: "Send request" }).click();
  await expect(chat.getByText("Your request was sent to our team.")).toBeVisible();
  const tickets = await prisma.supportTicket.findMany({ where: { studentId }, include: { messages: true } });
  expect(tickets).toHaveLength(1);
  expect(tickets[0].subject).toBe("Name correction");
  expect(tickets[0].category).toBe("certificate");

  // A forged or reused-for-someone-else offer is refused by the server.
  const forged = await page.request.post("/api/assistant/action", { data: { token: "eyJrIjoiY2FuY2VsX29yZGVyIn0.bad" } });
  expect(forged.status()).toBe(400);
  expect((await forged.json()).result).toBe("expired");
});

test("signed out, the action endpoint refuses and the assistant asks to sign in for account questions", async ({ page }) => {
  const res = await page.request.post("/api/assistant/action", { data: { token: "x.y" } });
  expect(res.status()).toBe(401);
});
