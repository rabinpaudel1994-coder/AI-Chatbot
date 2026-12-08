import type { Prisma } from "@prisma/client";

// Which orders a learner may act on. Kept free of server-only imports so the website assistant can use it too.

/** Orders whose price can still change: unpaid, nothing uploaded, and not sent to PayPal, Khalti or eSewa. */
export const openOrder = { status: "PAYMENT_PENDING", paymentScreenshot: null, paypalOrderId: null, khaltiPidx: null, esewaUuid: null } satisfies Prisma.RegistrationWhereInput;

export type Owner = { id: string; email: string; emailVerified: boolean };

/** The order belongs to this learner: linked to the account, or made with its confirmed email. */
export const ownOrder = (s: Owner): Prisma.RegistrationWhereInput => ({
  OR: [{ studentId: s.id }, ...(s.emailVerified ? [{ studentId: null, email: { equals: s.email, mode: "insensitive" as const } }] : [])],
});
