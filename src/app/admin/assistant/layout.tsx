import Link from "next/link";
import { adminPage } from "@/lib/admin-auth";

const TABS = [
  { href: "/admin/assistant", label: "Settings & test" },
  { href: "/admin/assistant/knowledge", label: "Knowledge base" },
  { href: "/admin/assistant/chats", label: "Conversations" },
  { href: "/admin/assistant/tutor", label: "AI tutor" },
];

export default async function Layout({ children }: { children: React.ReactNode }) {
  await adminPage("ai");
  return (
    <div>
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="AI assistant">
        {TABS.map((t) => (
          <Link key={t.href} href={t.href} className="rounded-full border border-line px-4 py-1.5 text-sm font-semibold text-fg/80 hover:bg-canvas">{t.label}</Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
