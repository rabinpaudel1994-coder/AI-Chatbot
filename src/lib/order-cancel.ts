import { prisma } from "@/lib/prisma";
import { openOrder, ownOrder } from "@/lib/order-scope";

type Owner = { id: string; email: string; emailVerified: boolean };

/**
 * A learner cancels their own unpaid order (the popup, or the website assistant after the learner confirms). Only an
 * open order (nothing paid, uploaded or sent to a gateway) can be cancelled; the row is kept (status CANCELLED, a note
 * for admins, an audit entry naming the learner), so an admin can restore it.
 */
export async function cancelOwnOrder(student: Owner, where: { id: string } | { orderId: string }, via: "website" | "assistant"): Promise<{ ok: true; orderId: string | null } | { ok: false }> {
  const reg = await prisma.registration.findFirst({ where: { ...where, ...openOrder, ...ownOrder(student) }, select: { id: true, orderId: true, adminNotes: true } });
  if (!reg) return { ok: false };
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const note = `[${stamp} UTC] Cancelled by the learner from the ${via === "assistant" ? "website AI assistant" : "website"} (unpaid).`;
  const done = await prisma.registration.updateMany({
    where: { id: reg.id, ...openOrder },
    data: { status: "CANCELLED", adminNotes: `${reg.adminNotes ? `${reg.adminNotes}\n` : ""}${note}` },
  });
  if (!done.count) return { ok: false };
  await prisma.auditLog
    .create({ data: { adminId: null, adminEmail: `learner:${student.email}`, action: "registration.cancelled_by_learner", target: reg.id, meta: { orderId: reg.orderId, via } } })
    .catch(() => {});
  return { ok: true, orderId: reg.orderId };
}
