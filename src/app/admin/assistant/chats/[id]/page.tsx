import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { prisma } from "@/lib/prisma";
import { formatNpt } from "@/lib/time";
import { adminPage } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  await adminPage("ai"); // checked here too: a layout alone does not guard a page (it can be skipped on navigation)
  const { id } = await params;
  const s = await prisma.chatSession.findUnique({ where: { id }, include: { messages: { orderBy: { createdAt: "asc" } } } });
  if (!s) notFound();
  const lead = s.leadId ? await prisma.lead.findUnique({ where: { id: s.leadId }, select: { name: true, phone: true } }) : null;
  return (
    <div className="max-w-3xl">
      <Link href="/admin/assistant/chats" className="text-sm text-brand-purple-700">← Conversations</Link>
      <AdminPageHeader title="Conversation" description={`${formatNpt(s.createdAt)} · started on ${s.page ?? "—"}`} />
      {lead ? <p className="mb-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Shared contact: {lead.name}, {lead.phone}</p> : null}
      <div className="space-y-3">
        {s.messages.map((m) => (
          <div key={m.id} className={`rounded-2xl p-3 text-sm ${m.role === "user" ? "ml-auto max-w-[85%] bg-primary text-white" : "max-w-[85%] bg-surface text-fg ring-1 ring-line"}`}>
            <p className="whitespace-pre-line">{m.content}</p>
            <p className={`mt-1 text-[11px] ${m.role === "user" ? "text-white/70" : "text-fg/40"}`}>{formatNpt(m.createdAt)}{m.tokensOut ? ` · ${m.tokensIn}/${m.tokensOut} tokens` : ""}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
