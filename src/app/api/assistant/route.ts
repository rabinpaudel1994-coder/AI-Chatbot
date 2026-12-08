import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { cookies, headers } from "next/headers";
import { allowShared } from "@/lib/rate-limit";
import { assistantReply } from "@/lib/assistant/chat";
import { getStudent } from "@/lib/student";
import { ATTR_COOKIE, attributionFields, decodeAttribution } from "@/lib/attribution";
import { parseLang } from "@/lib/i18n/core";

const VISITOR = "ds_vid";

export async function POST(request: Request) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  // Counted in the database, so the limit holds across all app processes (the visitor cookie can simply be dropped).
  if (!await allowShared(`ai-ip:${ip}`, 300, 60 * 60_000)) return NextResponse.json({ error: "limit" }, { status: 429 });
  const body = (await request.json().catch(() => null)) as { message?: unknown; sessionId?: unknown; page?: unknown } | null;
  if (!body || typeof body.message !== "string") return NextResponse.json({ error: "failed" }, { status: 400 });

  const jar = await cookies();
  let visitorId = jar.get(VISITOR)?.value;
  const fresh = !visitorId || !/^[\w-]{20,40}$/.test(visitorId);
  if (fresh) visitorId = crypto.randomBytes(16).toString("base64url");

  const student = await getStudent();
  const result = await assistantReply({
    message: body.message,
    sessionId: typeof body.sessionId === "string" ? body.sessionId : undefined,
    visitorId: visitorId!,
    page: typeof body.page === "string" && body.page.startsWith("/") ? body.page : undefined,
    lang: parseLang(jar.get("lang")?.value),
    studentId: student?.id ?? null,
    attribution: attributionFields(decodeAttribution(jar.get(ATTR_COOKIE)?.value)),
  });
  const res = result.ok ? NextResponse.json({ sessionId: result.sessionId, reply: result.reply, actions: result.actions }) : NextResponse.json({ error: result.error }, { status: result.error === "failed" ? 502 : 429 });
  if (fresh) res.cookies.set(VISITOR, visitorId!, { httpOnly: true, sameSite: "lax", secure: (process.env.NEXTAUTH_URL ?? "").startsWith("https://"), maxAge: 365 * 86400, path: "/" });
  return res;
}
