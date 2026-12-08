import { AdminPageHeader } from "@/components/admin/admin-ui";
import { AssistantSettingsForm, TestChat } from "@/components/admin/assistant-forms";
import { prisma } from "@/lib/prisma";
import { getAssistantSettings, nptDayStart } from "@/lib/assistant/chat";
import { DEFAULT_MODEL, geminiConfigured, listModels } from "@/lib/assistant/gemini";
import { adminPage } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function AssistantPage() {
  await adminPage("ai"); // checked here too: a layout alone does not guard a page (it can be skipped on navigation)
  const s = await getAssistantSettings();
  const configured = geminiConfigured();
  const models = configured ? await listModels().catch(() => [] as string[]) : [];
  const today = nptDayStart();
  const month = new Date(today.getTime() - 29 * 86_400_000);
  const [todayMsgs, monthMsgs, tokens, leads, knowledge] = await Promise.all([
    prisma.chatMessage.count({ where: { role: "user", createdAt: { gte: today } } }),
    prisma.chatMessage.count({ where: { role: "user", createdAt: { gte: month } } }),
    prisma.chatMessage.aggregate({ where: { role: "assistant", createdAt: { gte: month } }, _sum: { tokensIn: true, tokensOut: true } }),
    prisma.lead.count({ where: { source: "AI_CHAT", createdAt: { gte: month } } }),
    prisma.knowledgeEntry.count({ where: { active: true } }),
  ]);
  const stats = [
    { label: "Messages today", value: `${todayMsgs} / ${s.dailyLimit}` },
    { label: "Messages (30 days)", value: monthMsgs },
    { label: "Tokens in / out (30 days)", value: `${(tokens._sum.tokensIn ?? 0).toLocaleString()} / ${(tokens._sum.tokensOut ?? 0).toLocaleString()}` },
    { label: "Contacts collected (30 days)", value: leads },
    { label: "Knowledge entries in use", value: knowledge },
  ];
  return (
    <div className="max-w-4xl">
      <AdminPageHeader title="AI sales assistant" description="A Gemini-powered chat on the website that answers questions, recommends courses with links, and collects WhatsApp contacts (shown in Leads & messages)." />
      {!configured ? (
        <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">Gemini API key needed</p>
          <p className="mt-1">Create a key at Google AI Studio (aistudio.google.com → Get API key), then on the server run the command from the setup guide (docs/AI-ASSISTANT.md). The key is never shown on this page.</p>
        </div>
      ) : null}
      <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {stats.map((x) => (
          <div key={x.label} className="rounded-2xl border border-line bg-surface p-3">
            <p className="text-xs text-fg/50">{x.label}</p>
            <p className="mt-1 text-lg font-bold text-fg">{x.value}</p>
          </div>
        ))}
      </div>
      <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
        <AssistantSettingsForm s={s} models={models} defaultModel={DEFAULT_MODEL} />
        <section className="rounded-2xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-sm font-bold text-fg">Test it (works even while it is off)</h2>
          <TestChat available={configured} />
        </section>
      </div>
    </div>
  );
}
