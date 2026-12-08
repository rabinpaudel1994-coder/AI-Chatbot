import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { getStudent } from "@/lib/student";
import { allowShared } from "@/lib/rate-limit";
import { readAction } from "@/lib/assistant/action-token";
import { cancelOwnOrder } from "@/lib/order-cancel";
import { enrollFreeCourse } from "@/lib/actions/free-enroll";
import { alertTicket } from "@/lib/support";

/**
 * The learner pressed Confirm on an offer from the website assistant. The signed offer names the learner and the exact
 * change; it is checked again here against the signed-in learner and the current data before anything changes.
 */
export async function POST(request: Request) {
  const student = await getStudent();
  if (!student) return NextResponse.json({ result: "signin" }, { status: 401 });
  if (!(await allowShared(`ai-action:${student.id}`, 20, 60 * 60_000))) return NextResponse.json({ result: "limit" }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { token?: unknown; sessionId?: unknown } | null;
  const offer = typeof body?.token === "string" ? readAction(body.token, student.id) : null;
  if (!offer) return NextResponse.json({ result: "expired" }, { status: 400 });

  let result: { result: string; url?: string; orderId?: string | null };
  if (offer.k === "free_enrol") {
    const r = await enrollFreeCourse(offer.a.courseId);
    result = r.url ? { result: "enrolled", url: r.url } : { result: r.error === "rate" ? "limit" : "failed" };
  } else if (offer.k === "cancel_order") {
    const r = await cancelOwnOrder(student, { orderId: offer.a.orderId }, "assistant");
    result = r.ok ? { result: "cancelled", orderId: r.orderId } : { result: "closed" };
    if (r.ok) {
      revalidatePath("/account");
      revalidatePath("/admin/registrations");
    }
  } else {
    // One ticket per offer: the same offer pressed twice does not open a second ticket.
    const marker = `[AI chat ${offer.e}]`;
    const dup = await prisma.supportTicket.findFirst({ where: { studentId: student.id, messages: { some: { body: { endsWith: marker } } } }, select: { id: true } });
    if (dup) result = { result: "ticket" };
    else {
      const text = `${offer.a.message}\n\n${marker}`;
      const ticket = await prisma.supportTicket.create({
        data: { studentId: student.id, subject: offer.a.subject, category: offer.a.category, messages: { create: { body: text, authorName: student.name } } },
      });
      after(() => alertTicket(ticket.id, text, true));
      revalidatePath("/account");
      result = { result: "ticket" };
    }
  }

  // The chat keeps a note, so the assistant knows what was done if the conversation goes on.
  const visitorId = (await cookies()).get("ds_vid")?.value;
  if (typeof body?.sessionId === "string" && visitorId) {
    const session = await prisma.chatSession.findFirst({ where: { id: body.sessionId, visitorId }, select: { id: true } });
    if (session) await prisma.chatMessage.create({ data: { sessionId: session.id, role: "assistant", content: `(The learner confirmed: ${offer.k} → ${result.result}.)` } });
  }
  return NextResponse.json(result);
}
