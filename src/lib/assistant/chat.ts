import { alertNewLead } from "@/lib/leads";
import { prisma } from "@/lib/prisma";
import { getSiteSettings } from "@/lib/settings";
import { DEFAULT_MODEL, generate, geminiConfigured, type Content } from "@/lib/assistant/gemini";
import { catalogText, pickEntries } from "@/lib/assistant/knowledge";
import { SAVE_CONTACT, systemPrompt } from "@/lib/assistant/prompt";
import { LEARNER_TOOLS, accountSummary, prepareOffer, type ChatAction } from "@/lib/assistant/learner-tools";

export const MAX_MESSAGE = 1000;
const HISTORY = 12;

export function getAssistantSettings() {
  return prisma.assistantSettings.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });
}

export async function assistantAvailable() {
  if (!geminiConfigured()) return false;
  return (await getAssistantSettings()).enabled;
}

/** Start of today in Nepal time, as a UTC Date. */
export function nptDayStart(now = new Date()) {
  const npt = new Date(now.getTime() + 345 * 60_000);
  npt.setUTCHours(0, 0, 0, 0);
  return new Date(npt.getTime() - 345 * 60_000);
}

/** Only https-free, same-site links survive: [text](/path). Anything else becomes plain text. */
export function cleanReply(text: string) {
  return text
    .replace(/\[([^\]]{1,120})\]\((?!\/(?!\/))[^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, (u) => (/^https?:\/\/learn\.digitalsolutionnepal\.com(\/\S*)?$/.test(u) ? u : ""))
    .trim();
}

const phoneOk = (p: string) => /^\+?[\d\s-]{7,18}$/.test(p) && p.replace(/\D/g, "").length >= 7;

export type ChatResult = { ok: true; sessionId: string; reply: string; actions: ChatAction[] } | { ok: false; error: "disabled" | "busy" | "limit" | "too_long" | "failed" };

export async function assistantReply(input: { sessionId?: string; visitorId: string; message: string; page?: string; lang: "en" | "ne"; studentId?: string | null; preview?: boolean; attribution?: { utmSource?: string; utmMedium?: string; utmCampaign?: string | null; referrer?: string | null } }): Promise<ChatResult> {
  const message = input.message.trim();
  if (!message) return { ok: false, error: "failed" };
  if (message.length > MAX_MESSAGE) return { ok: false, error: "too_long" };
  const settings = await getAssistantSettings();
  if ((!settings.enabled && !input.preview) || !geminiConfigured()) return { ok: false, error: "disabled" };

  const today = nptDayStart();
  const [allToday, mineToday] = await Promise.all([
    prisma.chatMessage.count({ where: { role: "user", createdAt: { gte: today } } }),
    prisma.chatMessage.count({ where: { role: "user", createdAt: { gte: today }, session: { visitorId: input.visitorId } } }),
  ]);
  if (!input.preview && allToday >= settings.dailyLimit) return { ok: false, error: "busy" };
  if (!input.preview && mineToday >= settings.perVisitorLimit) return { ok: false, error: "limit" };

  let session = input.sessionId ? await prisma.chatSession.findFirst({ where: { id: input.sessionId, visitorId: input.visitorId } }) : null;
  if (!session) {
    session = await prisma.chatSession.create({ data: { visitorId: input.visitorId, studentId: input.studentId ?? null, page: input.page?.slice(0, 200), lang: input.lang } });
  }
  const history = await prisma.chatMessage.findMany({ where: { sessionId: session.id }, orderBy: { createdAt: "desc" }, take: HISTORY });
  const contents: Content[] = history.reverse().map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  contents.push({ role: "user", parts: [{ text: message }] });

  const [entries, catalog, site] = await Promise.all([
    prisma.knowledgeEntry.findMany({ where: { active: true }, orderBy: [{ order: "asc" }, { createdAt: "asc" }], select: { title: true, content: true } }),
    settings.includeCatalog ? catalogText() : Promise.resolve(null),
    getSiteSettings(),
  ]);
  // Signed in: the assistant may read this learner's own account and offer changes they confirm with a button.
  const learner = input.studentId
    ? await prisma.student.findUnique({ where: { id: input.studentId }, select: { id: true, name: true, email: true, emailVerified: true } })
    : null;
  const system = systemPrompt({ botName: settings.botName, adminInstructions: settings.instructions, catalog, knowledge: pickEntries(entries, message), whatsapp: site.whatsappNumber, pageLang: input.lang, learnerName: learner?.name ?? null });

  await prisma.chatMessage.create({ data: { sessionId: session.id, role: "user", content: message } });
  let tokensIn = 0;
  let tokensOut = 0;
  let reply = "";
  const actions: ChatAction[] = [];
  try {
    for (let round = 0; round < 4; round++) {
      const r = await generate({ model: settings.model || DEFAULT_MODEL, system, contents, tools: learner ? [SAVE_CONTACT, ...LEARNER_TOOLS] : [SAVE_CONTACT], maxOutputTokens: settings.maxReplyTokens });
      tokensIn += r.tokensIn ?? 0;
      tokensOut += r.tokensOut ?? 0;
      const call = r.parts.find((p) => p.functionCall)?.functionCall;
      if (call && round < 3) {
        let response: Record<string, unknown>;
        if (call.name === "save_contact") {
          const a = (call.args ?? {}) as { name?: string; phone?: string; email?: string; interest?: string };
          if (a.name && a.name.trim().length >= 2 && a.phone && phoneOk(a.phone)) {
            const lead = await prisma.lead.create({
              data: {
                name: a.name.trim().slice(0, 80),
                phone: a.phone.trim().slice(0, 20),
                email: a.email && /^[^\s@]+@[^\s@]+$/.test(a.email) ? a.email.trim().slice(0, 120) : null,
                interestedTopic: a.interest?.slice(0, 200) ?? null,
                sourcePage: input.page?.slice(0, 200) ?? "AI chat",
                source: "AI_CHAT",
                notes: `From the website AI chat (session ${session.id}).`,
                ...(input.attribution ?? {}),
              },
            });
            await prisma.chatSession.update({ where: { id: session.id }, data: { leadId: lead.id } });
            void alertNewLead(lead);
            response = { ok: true, message: "Saved. The team will contact them on WhatsApp." };
          } else response = { ok: false, message: "Need a name and a valid phone number." };
        } else if (learner && call.name === "my_account") {
          response = await accountSummary(learner);
        } else if (learner && call.name.startsWith("offer_") && actions.length < 2) {
          const offer = await prepareOffer(learner, call.name, (call.args ?? {}) as Record<string, unknown>);
          if (offer.ok) actions.push(offer.action);
          response = { ok: offer.ok, message: offer.forModel };
        } else {
          response = { ok: false, message: learner ? "Not available." : "The visitor is not signed in. Ask them to sign in first: [Sign in](/account/login)." };
        }
        contents.push({ role: "model", parts: [{ functionCall: call }] });
        contents.push({ role: "user", parts: [{ functionResponse: { name: call.name, response } }] });
        continue;
      }
      reply = r.blocked ? "" : cleanReply(r.text);
      break;
    }
  } catch (error) {
    console.error(`[assistant] ${(error as Error).message.slice(0, 160)}`);
    return { ok: false, error: "failed" };
  }
  if (!reply) reply = `Sorry, I can't help with that here. You can message our team on WhatsApp: ${site.whatsappNumber}`;
  await prisma.chatMessage.create({ data: { sessionId: session.id, role: "assistant", content: reply, tokensIn, tokensOut } });
  await prisma.chatSession.update({ where: { id: session.id }, data: { updatedAt: new Date() } });
  return { ok: true, sessionId: session.id, reply, actions };
}
