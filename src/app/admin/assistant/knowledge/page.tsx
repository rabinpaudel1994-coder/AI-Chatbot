import { AdminPageHeader } from "@/components/admin/admin-ui";
import { KnowledgeList } from "@/components/admin/knowledge-list";
import { prisma } from "@/lib/prisma";
import { KNOWLEDGE_BUDGET } from "@/lib/assistant/knowledge";
import { adminPage } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

export default async function KnowledgePage() {
  await adminPage("ai"); // checked here too: a layout alone does not guard a page (it can be skipped on navigation)
  const entries = await prisma.knowledgeEntry.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }] });
  const size = entries.filter((e) => e.active).reduce((a, e) => a + e.title.length + e.content.length, 0);
  return (
    <div className="max-w-4xl">
      <AdminPageHeader
        title="Knowledge base"
        description="Facts the assistant may use besides the live course list: FAQs, refund and payment policy, who each course suits, class timings, offers, company info. It answers only from this and the catalogue."
      />
      <p className="mb-4 text-xs text-fg/60">
        {entries.length} entries · {size.toLocaleString()} characters in use.{" "}
        {size > KNOWLEDGE_BUDGET ? `Over ${KNOWLEDGE_BUDGET.toLocaleString()} characters, so each question uses only the most relevant entries.` : "Everything is sent with each question."}
      </p>
      <KnowledgeList entries={entries} />
    </div>
  );
}
