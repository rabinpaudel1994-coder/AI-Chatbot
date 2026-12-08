// What the assistant knows: the admin's knowledge entries plus live courses, paths and events.
import { prisma } from "@/lib/prisma";
import { payablePrice, offerCountdown } from "@/lib/pricing";
import { formatNpt } from "@/lib/time";
import { toJsonArray } from "@/lib/utils";

export const KNOWLEDGE_BUDGET = 40_000; // characters of admin knowledge sent per question

const words = (s: string) => new Set(s.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}]{3,}/gu) ?? []);

/** When the knowledge base is larger than the budget, keep the entries that share the most words with the question. */
export function pickEntries<T extends { title: string; content: string }>(entries: T[], question: string, budget = KNOWLEDGE_BUDGET): T[] {
  const total = entries.reduce((a, e) => a + e.title.length + e.content.length, 0);
  if (total <= budget) return entries;
  const q = words(question);
  const scored = entries.map((e, i) => {
    const w = words(`${e.title} ${e.title} ${e.content}`);
    let score = 0;
    for (const x of q) if (w.has(x)) score++;
    return { e, i, score };
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  const out: T[] = [];
  let used = 0;
  for (const { e } of scored) {
    const size = e.title.length + e.content.length;
    if (used + size > budget) continue;
    out.push(e);
    used += size;
  }
  return out;
}

const npr = (n: number) => (n > 0 ? `NPR ${n.toLocaleString("en-IN")}` : "Free");

/** Live catalogue as compact text. Links are site paths the assistant may share. */
export async function catalogText() {
  const now = new Date();
  const [courses, events, paths] = await Promise.all([
    prisma.course.findMany({
      where: { published: true, unlisted: false, status: { not: "CLOSED" } },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { title: true, slug: true, subtitle: true, summary: true, level: true, mode: true, regularPrice: true, offerPrice: true, offerEndsAt: true, duration: true, outcomes: true, audience: true, accessDays: true, certificateAvailable: true, ratingValue: true, ratingCount: true, lessons: { where: { isPreview: true, draft: false }, select: { id: true }, take: 1 } },
    }),
    prisma.training.findMany({
      where: { published: true, status: { not: "CLOSED" }, OR: [{ startDate: null }, { startDate: { gte: new Date(now.getTime() - 86_400_000) } }] },
      orderBy: { startDate: "asc" },
      take: 20,
      select: { title: true, slug: true, summary: true, mode: true, regularPrice: true, offerPrice: true, offerEndsAt: true, startDate: true, duration: true },
    }),
    prisma.learningPath.findMany({ where: { published: true }, select: { title: true, slug: true, summary: true, courses: { orderBy: { order: "asc" }, select: { course: { select: { title: true } } } } } }),
  ]);
  const lines: string[] = ["## Courses (self-paced or live)"];
  for (const c of courses) {
    const price = payablePrice(c);
    const offer = c.offerPrice != null && price === c.offerPrice && c.regularPrice > price ? ` (regular ${npr(c.regularPrice)}${offerCountdown(c) ? `, ${offerCountdown(c)!.toLowerCase()}` : ""})` : "";
    lines.push(
      `- ${c.title} — link: /courses/${c.slug} — ${c.level.toLowerCase()}, ${c.mode.toLowerCase()} — price ${npr(price)}${offer}` +
        `${c.duration ? ` — ${c.duration}` : ""}${c.accessDays ? ` — access ${c.accessDays} days` : " — lifetime access"}${c.certificateAvailable ? " — certificate" : ""}` +
        `${c.ratingCount ? ` — rated ${c.ratingValue}/5 by ${c.ratingCount}` : ""}` +
        `${c.lessons.length ? ` — free demo lesson: /courses/${c.slug}#demo` : ""}\n  ${(c.subtitle ?? c.summary).slice(0, 220)}` +
        `${toJsonArray(c.audience).length ? `\n  For: ${toJsonArray(c.audience).slice(0, 4).join("; ")}` : ""}` +
        `${toJsonArray(c.outcomes).length ? `\n  You learn: ${toJsonArray(c.outcomes).slice(0, 5).join("; ")}` : ""}`
    );
  }
  if (!courses.length) lines.push("- (no published courses right now)");
  lines.push("\n## Events and live trainings");
  for (const e of events) {
    lines.push(`- ${e.title} — link: /events/${e.slug} — ${e.mode.toLowerCase()} — price ${npr(payablePrice(e))}${e.startDate ? ` — starts ${formatNpt(e.startDate)} (Nepal time)` : ""}${e.duration ? ` — ${e.duration}` : ""}\n  ${e.summary.slice(0, 200)}`);
  }
  if (!events.length) lines.push("- (no upcoming events right now)");
  if (paths.length) {
    lines.push("\n## Learning paths (several courses in order)");
    for (const p of paths) lines.push(`- ${p.title} — link: /paths/${p.slug} — ${p.summary} — courses: ${p.courses.map((x) => x.course.title).join(" → ")}`);
  }
  lines.push("\n## Free campaign\n- सबैका लागि AI (Sabaika Lagi AI): free AI training for everyone, by profession — link: /sabaika-lagi-ai");
  return lines.join("\n");
}
