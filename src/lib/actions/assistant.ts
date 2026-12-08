"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { audit, requireAdmin } from "@/lib/admin-auth";
import { assistantReply } from "@/lib/assistant/chat";
import { geminiConfigured } from "@/lib/assistant/gemini";

export type AdminFormState = { error?: string; message?: string };

const int = (v: FormDataEntryValue | null, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function saveAssistantSettings(_: AdminFormState, data: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin("ai");
  const enabled = data.get("enabled") === "on";
  if (enabled && !geminiConfigured()) return { error: "Add the Gemini API key on the server first (see the box at the top)." };
  const botName = String(data.get("botName") ?? "").trim().slice(0, 40) || "Digital Solution AI";
  const greeting = String(data.get("greeting") ?? "").trim().slice(0, 400);
  if (greeting.length < 5) return { error: "Write a greeting." };
  const model = String(data.get("model") ?? "").trim();
  if (model && !/^[\w.-]{3,60}$/.test(model)) return { error: "Model name looks wrong." };
  await prisma.assistantSettings.upsert({
    where: { id: "singleton" },
    create: { id: "singleton" },
    update: {
      enabled,
      botName,
      greeting,
      instructions: String(data.get("instructions") ?? "").trim().slice(0, 4000) || null,
      model: model || null,
      dailyLimit: int(data.get("dailyLimit"), 10, 20000, 800),
      perVisitorLimit: int(data.get("perVisitorLimit"), 3, 200, 30),
      maxReplyTokens: int(data.get("maxReplyTokens"), 200, 2000, 700),
      includeCatalog: data.get("includeCatalog") === "on",
    },
  });
  await audit(admin, "assistant.settings", "singleton", { enabled, model: model || "default" });
  revalidatePath("/admin/assistant");
  revalidatePath("/", "layout");
  return { message: enabled ? "Saved. The chat is live on the website." : "Saved. The chat is off on the website." };
}

export async function saveKnowledge(id: string | null, _: AdminFormState, data: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin("ai");
  const title = String(data.get("title") ?? "").trim().slice(0, 120);
  const content = String(data.get("content") ?? "").trim().slice(0, 20000);
  if (title.length < 2 || content.length < 10) return { error: "Add a title and some content." };
  const fields = { title, content, category: String(data.get("category") ?? "").trim().slice(0, 40) || null, active: data.get("active") === "on", order: int(data.get("order"), 0, 9999, 0) };
  if (id) await prisma.knowledgeEntry.update({ where: { id }, data: fields });
  else await prisma.knowledgeEntry.create({ data: fields });
  await audit(admin, id ? "knowledge.update" : "knowledge.create", id ?? title);
  revalidatePath("/admin/assistant/knowledge");
  return { message: "Saved." };
}

export async function deleteKnowledge(id: string) {
  const admin = await requireAdmin("ai");
  await prisma.knowledgeEntry.delete({ where: { id } });
  await audit(admin, "knowledge.delete", id);
  revalidatePath("/admin/assistant/knowledge");
}

/** Admin test chat: works while the public chat is off, without the visitor limits. */
export async function testAssistant(sessionId: string | null, message: string) {
  const admin = await requireAdmin("ai");
  return assistantReply({ message, sessionId: sessionId ?? undefined, visitorId: `admin-${admin.id}`, page: "/admin/assistant", lang: "en", preview: true });
}
