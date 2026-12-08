import Link from "next/link";
import { adminPage } from "@/lib/admin-auth";
import { prisma } from "@/lib/prisma";
import { getAssistantSettings, nptDayStart } from "@/lib/assistant/chat";
import { geminiConfigured } from "@/lib/assistant/gemini";
import { flag } from "@/lib/flags";
import { estimateUsd } from "@/lib/tutor-prompt";
import { StateForm } from "@/components/admin/state-form";
import { Field, TextInput } from "@/components/admin/form-fields";
import { saveTutorSettings } from "@/lib/actions/tutor-admin";
import { formatNpt } from "@/lib/time";

export const dynamic = "force-dynamic";

// AI tutor inside lessons: usage, cost (tokens), limits, and the latest questions for a quality check.
export default async function TutorAdmin() {
  await adminPage("ai");
  const s = await getAssistantSettings();
  const today = nptDayStart();
  const month = new Date(today.getTime() - 29 * 86_400_000);
  const [todayCount, monthCount, learners, tokens, failed, latest, live] = await Promise.all([
    prisma.tutorQuestion.count({ where: { createdAt: { gte: today } } }),
    prisma.tutorQuestion.count({ where: { createdAt: { gte: month } } }),
    prisma.tutorQuestion.groupBy({ by: ["studentId"], where: { createdAt: { gte: month } } }).then((r) => r.length),
    prisma.tutorQuestion.aggregate({ where: { createdAt: { gte: month } }, _sum: { tokensIn: true, tokensOut: true } }),
    prisma.tutorQuestion.count({ where: { createdAt: { gte: month }, failed: true } }),
    prisma.tutorQuestion.findMany({ orderBy: { createdAt: "desc" }, take: 25, select: { id: true, question: true, answer: true, failed: true, createdAt: true, lessonId: true } }),
    flag("aiTutor"),
  ]);
  const tin = tokens._sum.tokensIn ?? 0;
  const tout = tokens._sum.tokensOut ?? 0;
  const usd = estimateUsd(tin, tout, s.usdPerMillionIn, s.usdPerMillionOut);
  const stats = [
    { label: "Questions today", value: `${todayCount} / ${s.tutorDailyLimit}` },
    { label: "Questions (30 days)", value: monthCount },
    { label: "Learners who asked (30 days)", value: learners },
    { label: "Tokens in / out (30 days)", value: `${tin.toLocaleString()} / ${tout.toLocaleString()}` },
    { label: "Estimated cost (30 days)", value: usd == null ? "Add prices below" : `US$ ${usd.toFixed(2)}` },
    { label: "No answer (30 days)", value: failed },
  ];
  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-fg">AI tutor</h1>
        <p className="mt-1 text-sm text-fg/60">
          Learners ask about the lesson they are on; answers use only that lesson. It is {live ? <b>on for everyone</b> : <b>off (or only for test learners)</b>}: turn it on in{" "}
          <Link href="/admin/settings/features" className="font-semibold text-brand-purple-700 underline">Feature switches</Link>.
          {!geminiConfigured() ? " The Gemini API key is not set on the server, so it cannot answer yet." : ""}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3" data-testid="tutor-stats">
        {stats.map((x) => (
          <div key={x.label} className="rounded-2xl border border-line bg-surface p-3">
            <p className="text-xs text-fg/50">{x.label}</p>
            <p className="mt-1 text-lg font-bold text-fg">{x.value}</p>
          </div>
        ))}
      </div>
      <section className="rounded-2xl border border-line bg-surface p-4">
        <h2 className="text-sm font-bold text-fg">Limits and cost</h2>
        <StateForm action={saveTutorSettings} className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Questions per learner per day"><TextInput name="tutorPerLearnerDaily" type="number" min={1} max={200} defaultValue={s.tutorPerLearnerDaily} /></Field>
          <Field label="Questions per day, whole site"><TextInput name="tutorDailyLimit" type="number" min={10} defaultValue={s.tutorDailyLimit} /></Field>
          <Field label="US$ per million input tokens" hint="Optional, from the model's price page"><TextInput name="usdPerMillionIn" inputMode="decimal" defaultValue={s.usdPerMillionIn ?? ""} /></Field>
          <Field label="US$ per million output tokens" hint="Optional"><TextInput name="usdPerMillionOut" inputMode="decimal" defaultValue={s.usdPerMillionOut ?? ""} /></Field>
          <div><button className="rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white">Save</button></div>
        </StateForm>
      </section>
      <section className="rounded-2xl border border-line bg-surface">
        <h2 className="border-b border-line p-4 text-sm font-bold text-fg">Latest questions</h2>
        {latest.length ? (
          <ul className="divide-y divide-line">
            {latest.map((q) => (
              <li key={q.id} className="p-4 text-sm">
                <p className="font-semibold text-fg">{q.question}</p>
                <p className="mt-1 whitespace-pre-line text-fg/70">{q.failed ? <i>No answer</i> : q.answer}</p>
                <p className="mt-1 text-xs text-fg/40">{formatNpt(q.createdAt)}</p>
              </li>
            ))}
          </ul>
        ) : <p className="p-4 text-sm text-fg/60">No questions yet.</p>}
      </section>
    </div>
  );
}
