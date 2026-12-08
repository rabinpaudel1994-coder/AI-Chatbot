import crypto from "node:crypto";

/**
 * A change the assistant offers (enrol, cancel, support ticket) is only a signed offer: it names the learner, the
 * exact change and a 30-minute expiry. Nothing happens until that learner presses Confirm in the chat.
 */
export type ActionKind = "free_enrol" | "cancel_order" | "support_ticket";
export type ActionPayload = { k: ActionKind; s: string; a: Record<string, string>; e: number };

const TTL = 30 * 60_000;

function secret() {
  const s = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!s) throw new Error("NEXTAUTH_SECRET is not set");
  return `assistant-action:${s}`;
}

const sign = (data: string) => crypto.createHmac("sha256", secret()).update(data).digest("base64url");

export function signAction(kind: ActionKind, studentId: string, args: Record<string, string>, now = Date.now()) {
  const body = Buffer.from(JSON.stringify({ k: kind, s: studentId, a: args, e: now + TTL } satisfies ActionPayload)).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** The offer if the signature is right, it has not expired and it was made for this learner; otherwise null. */
export function readAction(token: string, studentId: string, now = Date.now()): ActionPayload | null {
  const [body, sig] = String(token).split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as ActionPayload;
    if (p.s !== studentId || typeof p.e !== "number" || p.e < now) return null;
    if (!["free_enrol", "cancel_order", "support_ticket"].includes(p.k)) return null;
    return p;
  } catch {
    return null;
  }
}
