import { prisma } from "@/lib/prisma";
import { ownOrder } from "@/lib/order-scope";
import { isFreeCourse } from "@/lib/pricing";
import type { TicketCategory } from "@/lib/support";
import { signAction, type ActionKind } from "@/lib/assistant/action-token";

// Same list as TICKET_CATEGORIES in support.ts (that module loads server-only code the chat must not pull in).
const TICKET_CATEGORIES = ["course", "payment", "certificate", "account", "other"] as const satisfies readonly TicketCategory[];

// Tools the website assistant gets only when the visitor is signed in. Reading is limited to this learner's own
// orders; every change is an offer the learner must confirm with a button (see action-token.ts and /api/assistant/action).

export type Learner = { id: string; name: string; email: string; emailVerified: boolean };

/** Shown under the assistant's reply as a card with Confirm / No thanks. */
export type ChatAction = { kind: ActionKind; title: string; detail: string; token: string };

export const LEARNER_TOOLS = [
  {
    name: "my_account",
    description: "Read the signed-in learner's own orders, enrolments, payment status, payment links and certificates. Use it before answering any question about their account.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "offer_free_enrol",
    description: "Offer to enrol the signed-in learner in a FREE course. Shows a Confirm button; nothing happens until they press it.",
    parameters: { type: "object", properties: { course_slug: { type: "string", description: "The course slug from the catalogue link /courses/<slug>" } }, required: ["course_slug"] },
  },
  {
    name: "offer_cancel_order",
    description: "Offer to cancel one of the learner's own UNPAID orders (no payment, no screenshot). Shows a Confirm button.",
    parameters: { type: "object", properties: { order_id: { type: "string", description: "The order ID from my_account" } }, required: ["order_id"] },
  },
  {
    name: "offer_support_ticket",
    description: "Offer to send a support request to the Digital Solution team, for anything the assistant must not change itself: name or details correction, payment made but not confirmed, access, refund, certificate problems, सबैका लागि AI registration problems. Shows a Confirm button.",
    parameters: {
      type: "object",
      properties: {
        category: { type: "string", description: `One of: ${TICKET_CATEGORIES.join(", ")}` },
        subject: { type: "string", description: "Short subject, under 100 characters" },
        message: { type: "string", description: "What the learner needs, in their words, with order IDs and details they gave" },
      },
      required: ["category", "subject", "message"],
    },
  },
];

const STATUS_TEXT: Record<string, string> = {
  NEW: "registered, waiting for the team",
  CONTACTED: "registered, the team has been in touch",
  PAYMENT_PENDING: "waiting for payment",
  PAYMENT_VERIFIED: "paid and confirmed",
  ENROLLED: "enrolled",
  CANCELLED: "cancelled",
  WAITLISTED: "on the waiting list",
};

/** The learner's own account, compact, for the model. Never includes other people's data. */
export async function accountSummary(student: Learner) {
  const rows = await prisma.registration.findMany({
    where: ownOrder(student),
    orderBy: { createdAt: "desc" },
    take: 15,
    select: {
      orderId: true, status: true, amount: true, payToken: true, paymentScreenshot: true, khaltiPidx: true, esewaUuid: true, paypalOrderId: true, refundedAt: true, createdAt: true,
      course: { select: { title: true, slug: true } },
      training: { select: { title: true, slug: true } },
      certificate: { select: { code: true, revoked: true } },
    },
  });
  return {
    learner: { name: student.name, email: student.email, emailConfirmed: student.emailVerified },
    orders: rows.map((r) => {
      const unpaid = r.status === "PAYMENT_PENDING" && !r.paymentScreenshot;
      const open = unpaid && !r.khaltiPidx && !r.esewaUuid && !r.paypalOrderId;
      return {
        orderId: r.orderId,
        program: r.course?.title ?? r.training?.title ?? "",
        programLink: r.course ? `/courses/${r.course.slug}` : r.training ? `/events/${r.training.slug}` : null,
        status: STATUS_TEXT[r.status] ?? r.status,
        amountNpr: r.amount ?? 0,
        orderedOn: r.createdAt.toISOString().slice(0, 10),
        ...(r.status === "PAYMENT_PENDING" && r.paymentScreenshot ? { note: "payment screenshot received, the team is checking it" } : {}),
        ...(unpaid && r.payToken ? { payLink: `/pay/${r.payToken}` } : {}),
        ...(open ? { canCancel: true } : {}),
        ...(r.refundedAt ? { refunded: true } : {}),
        ...((r.status === "ENROLLED" || r.status === "PAYMENT_VERIFIED") && r.course ? { learnLink: `/learn/${r.course.slug}` } : {}),
        ...(r.certificate && !r.certificate.revoked ? { certificateLink: `/certificates/${r.certificate.code}` } : {}),
      };
    }),
    notes: [
      "सबैका लागि AI (free 4-day training) registrations are separate: the learner checks them at /sabaika-lagi-ai#verify; problems go to a support ticket.",
      "My Learning page: /account",
    ],
  };
}

type Offer = { ok: true; action: ChatAction; forModel: string } | { ok: false; forModel: string };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Checks an offer the model wants to make. Only valid, allowed offers become a Confirm card. */
export async function prepareOffer(student: Learner, tool: string, args: Record<string, unknown>): Promise<Offer> {
  if (tool === "offer_free_enrol") {
    const slug = str(args.course_slug, 120).replace(/^\/?courses\//, "");
    const course = await prisma.course.findUnique({
      where: { slug },
      select: { id: true, slug: true, title: true, published: true, unlisted: true, status: true, regularPrice: true, offerPrice: true, offerEndsAt: true },
    });
    if (!course?.published || course.unlisted) return { ok: false, forModel: "No such course. Use a slug from the catalogue." };
    if (!isFreeCourse(course)) return { ok: false, forModel: `This course is paid. The learner registers and pays on the course page: [${course.title}](/courses/${course.slug}#register). Do not offer to enrol them.` };
    if (course.status !== "OPEN") return { ok: false, forModel: "This course is not open for enrolment right now." };
    const has = await prisma.registration.findFirst({ where: { courseId: course.id, status: { in: ["ENROLLED", "PAYMENT_VERIFIED"] }, ...ownOrder(student) }, select: { id: true } });
    if (has) return { ok: false, forModel: `Already enrolled. They can continue here: [${course.title}](/learn/${course.slug}).` };
    return {
      ok: true,
      action: { kind: "free_enrol", title: course.title, detail: "free", token: signAction("free_enrol", student.id, { courseId: course.id }) },
      forModel: "A Confirm button is shown under your reply. Tell the learner to press it to enrol. It is NOT done yet.",
    };
  }
  if (tool === "offer_cancel_order") {
    const orderId = str(args.order_id, 60);
    const reg = await prisma.registration.findFirst({
      where: { orderId, status: "PAYMENT_PENDING", paymentScreenshot: null, khaltiPidx: null, esewaUuid: null, paypalOrderId: null, ...ownOrder(student) },
      select: { orderId: true, amount: true, course: { select: { title: true } }, training: { select: { title: true } } },
    });
    if (!reg?.orderId) return { ok: false, forModel: "That order cannot be cancelled here (not theirs, already paid, a screenshot was sent, or an online payment was started). Offer a support ticket instead." };
    return {
      ok: true,
      action: { kind: "cancel_order", title: reg.course?.title ?? reg.training?.title ?? reg.orderId, detail: `${reg.orderId} · Rs. ${reg.amount ?? 0}`, token: signAction("cancel_order", student.id, { orderId: reg.orderId }) },
      forModel: "A Confirm button is shown under your reply. Tell the learner to press it to cancel the order. It is NOT cancelled yet.",
    };
  }
  if (tool === "offer_support_ticket") {
    const category = (TICKET_CATEGORIES as readonly string[]).includes(str(args.category, 20)) ? str(args.category, 20) : "other";
    const subject = str(args.subject, 150);
    const message = str(args.message, 2000);
    if (subject.length < 4 || message.length < 10) return { ok: false, forModel: "Ask the learner for a little more detail first." };
    return {
      ok: true,
      action: { kind: "support_ticket", title: subject, detail: message.slice(0, 160), token: signAction("support_ticket", student.id, { category, subject, message }) },
      forModel: "A Send button is shown under your reply. Tell the learner to press it to send the request to the team. It is NOT sent yet.",
    };
  }
  return { ok: false, forModel: "Unknown tool." };
}
