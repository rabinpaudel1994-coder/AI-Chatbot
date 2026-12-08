import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/admin-ui";
import { prisma } from "@/lib/prisma";
import { formatNpt } from "@/lib/time";
import { paging, type SearchParams } from "@/lib/paging";
import { Pager } from "@/components/admin/list-ui";
import { adminPage } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function ChatsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await adminPage("ai"); // checked here too: a layout alone does not guard a page (it can be skipped on navigation)
  const sp = await searchParams;
  const { page, size, skip, take } = paging(sp);
  const where = { visitorId: { not: { startsWith: "admin-" } } };
  const total = await prisma.chatSession.count({ where });
  const sessions = await prisma.chatSession.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip,
    take,
    include: { _count: { select: { messages: true } }, messages: { where: { role: "user" }, orderBy: { createdAt: "asc" }, take: 1, select: { content: true } } },
  });
  return (
    <div className="max-w-4xl">
      <AdminPageHeader title="Conversations" description="What visitors ask. Use it to improve the knowledge base. Contacts they shared are in Learners → Leads & messages." />
      <ul className="divide-y divide-line rounded-2xl border border-line bg-surface">
        {sessions.map((s) => (
          <li key={s.id}>
            <Link href={`/admin/assistant/chats/${s.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-canvas">
              <div className="min-w-0">
                <p className="truncate text-sm text-fg">{s.messages[0]?.content ?? "—"}</p>
                <p className="text-xs text-fg/50">{s.page ?? ""} · {s.lang === "ne" ? "Nepali page" : "English page"}{s.leadId ? " · shared contact" : ""}</p>
              </div>
              <span className="shrink-0 text-xs text-fg/50">{s._count.messages} msgs · {formatNpt(s.updatedAt)}</span>
            </Link>
          </li>
        ))}
        {sessions.length === 0 ? <li className="px-4 py-8 text-center text-sm text-fg/50">No conversations yet.</li> : null}
      </ul>
      <Pager sp={sp} total={total} page={page} size={size} noun="conversations" />
    </div>
  );
}
