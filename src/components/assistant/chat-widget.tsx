"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { Bot, Check, Loader2, MessageCircle, RotateCcw, Send, X } from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { track } from "@/lib/analytics";

type Action = { kind: "free_enrol" | "cancel_order" | "support_ticket"; title: string; detail: string; token: string; state?: "busy" | "done" | "dismissed" | "failed" };
type Msg = { role: "user" | "assistant"; text: string; actions?: Action[] };
const STORE = "ds.chat";

function loadSaved(): { sessionId: string; messages: Msg[] } | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as { sessionId: string; messages: Msg[] } | null;
    return saved?.messages?.length ? saved : null;
  } catch {
    return null;
  }
}

/** Same-site [text](/path) links in a piece of text; anything else stays plain text. */
function links(text: string) {
  return text.split(/(\[[^\]]+\]\(\/[^)\s]*\))/g).filter(Boolean).map((p, k) => {
    const link = /^\[([^\]]+)\]\((\/[^)\s]*)\)$/.exec(p);
    return link && !link[2].startsWith("//")
      ? <Link key={k} href={link[2]} className="font-semibold text-brand-purple-700 underline">{link[1]}</Link>
      : <Fragment key={k}>{p}</Fragment>;
  });
}

/** Very small Markdown: [text](/path) links (same site only), **bold** (links inside it too), bullet lines. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => {
        const bullet = /^\s*[-*•]\s+/.test(line);
        const body = line.replace(/^\s*[-*•]\s+/, "");
        const parts = body.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
        // Bold may wrap a link (**[Course](/courses/x)**): links are read inside bold text too.
        const content = parts.map((p, j) => {
          const bold = /^\*\*([^*]+)\*\*$/.exec(p);
          return bold ? <b key={j}>{links(bold[1])}</b> : <span key={j}>{links(p)}</span>;
        });
        return line.trim() === "" ? <br key={i} /> : <p key={i} className={bullet ? "flex gap-1.5" : ""}>{bullet ? <><span>•</span><span>{content}</span></> : content}</p>;
      })}
    </>
  );
}

export function ChatWidget({ botName, greeting }: { botName: string; greeting: string }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // The panel starts closed, so restoring the chat from this tab's storage cannot cause a hydration mismatch.
  const [messages, setMessages] = useState<Msg[]>(() => loadSaved()?.messages.slice(-30) ?? []);
  const [sessionId, setSessionId] = useState<string | null>(() => loadSaved()?.sessionId ?? null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      if (sessionId) sessionStorage.setItem(STORE, JSON.stringify({ sessionId, messages: messages.slice(-30) }));
    } catch {
      /* ignore */
    }
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, sessionId, open]);

  if (pathname.startsWith("/admin")) return null;

  async function send(text: string) {
    const message = text.trim();
    if (!message || busy) return;
    setInput("");
    setError(null);
    setMessages((m) => [...m, { role: "user", text: message }]);
    setBusy(true);
    track("chat_message", { page_path: pathname });
    try {
      const res = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, sessionId, page: pathname }) });
      const data = (await res.json()) as { reply?: string; sessionId?: string; error?: string; actions?: Action[] };
      if (data.reply && data.sessionId) {
        setSessionId(data.sessionId);
        setMessages((m) => [...m, { role: "assistant", text: data.reply!, ...(data.actions?.length ? { actions: data.actions } : {}) }]);
      } else {
        setError(data.error === "busy" ? t("assistant.errBusy") : data.error === "limit" ? t("assistant.errLimit") : data.error === "too_long" ? t("assistant.errLong") : t("assistant.errFailed"));
      }
    } catch {
      setError(t("assistant.errFailed"));
    } finally {
      setBusy(false);
    }
  }

  const setAction = (mi: number, ai: number, state: Action["state"]) =>
    setMessages((all) => all.map((m, i) => (i === mi && m.actions ? { ...m, actions: m.actions.map((a, j) => (j === ai ? { ...a, state } : a)) } : m)));

  /** The learner pressed Confirm on an offer: the server checks it again and makes the change. */
  async function confirm(mi: number, ai: number, action: Action) {
    setAction(mi, ai, "busy");
    try {
      const res = await fetch("/api/assistant/action", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: action.token, sessionId }) });
      const data = (await res.json()) as { result?: string; url?: string };
      const ok = data.result === "enrolled" || data.result === "cancelled" || data.result === "ticket";
      setAction(mi, ai, ok ? "done" : "failed");
      const text =
        data.result === "enrolled" ? t("assistant.doneEnrol", { title: action.title }) + (data.url ? ` [${t("assistant.startLearning")}](${data.url})` : "")
        : data.result === "cancelled" ? t("assistant.doneCancel", { title: action.title })
        : data.result === "ticket" ? t("assistant.doneTicket")
        : data.result === "expired" ? t("assistant.actionExpired")
        : data.result === "signin" ? t("assistant.actionSignin")
        : t("assistant.actionFailed");
      setMessages((m) => [...m, { role: "assistant", text }]);
      track("chat_action", { page_path: pathname, kind: action.kind, result: data.result ?? "error" });
    } catch {
      setAction(mi, ai, "failed");
      setMessages((m) => [...m, { role: "assistant", text: t("assistant.actionFailed") }]);
    }
  }

  function reset() {
    setMessages([]);
    setSessionId(null);
    setError(null);
    try {
      sessionStorage.removeItem(STORE);
    } catch {
      /* ignore */
    }
  }

  return (
    <>
      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            track("chat_open", { page_path: pathname });
          }}
          aria-label={t("assistant.open")}
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white shadow-lg hover:bg-primary-dark md:bottom-6"
        >
          <MessageCircle className="h-6 w-6" />
        </button>
      ) : (
        <div
          role="dialog"
          aria-label={botName}
          className="fixed inset-x-0 bottom-0 z-50 flex h-[80dvh] flex-col rounded-t-2xl border border-line bg-surface shadow-2xl sm:inset-x-auto sm:bottom-6 sm:right-6 sm:h-[600px] sm:w-[380px] sm:rounded-2xl"
        >
          <div className="flex items-center gap-3 border-b border-line px-4 py-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-purple-50 text-brand-purple-700 dark:bg-white/10"><Bot className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-fg">{botName}</p>
              <p className="truncate text-xs text-fg/60">{t("assistant.subtitle")}</p>
            </div>
            {messages.length ? (
              <button type="button" onClick={reset} aria-label={t("assistant.newChat")} title={t("assistant.newChat")} className="rounded-lg p-2 text-fg/60 hover:bg-canvas"><RotateCcw className="h-4 w-4" /></button>
            ) : null}
            <button type="button" onClick={() => setOpen(false)} aria-label={t("assistant.close")} className="rounded-lg p-2 text-fg/60 hover:bg-canvas"><X className="h-5 w-5" /></button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
            <div className="max-w-[85%] rounded-2xl rounded-tl-sm bg-canvas px-3 py-2 text-fg"><Rich text={greeting} /></div>
            {messages.length === 0 ? (
              <div className="flex flex-col items-start gap-2">
                {(["s1", "s2", "s3"] as const).map((k) => (
                  <button key={k} type="button" onClick={() => send(t(`assistant.${k}`))} className="rounded-full border border-line px-3 py-1.5 text-left text-xs font-medium text-fg hover:border-brand-purple-300">
                    {t(`assistant.${k}`)}
                  </button>
                ))}
              </div>
            ) : null}
            {messages.map((m, i) => (
              <Fragment key={i}>
                <div className={m.role === "user" ? "ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-primary px-3 py-2 text-white" : "max-w-[85%] space-y-1 rounded-2xl rounded-tl-sm bg-canvas px-3 py-2 text-fg"}>
                  {m.role === "user" ? m.text : <Rich text={m.text} />}
                </div>
                {m.actions?.map((a, j) => (
                  <div key={j} data-testid="chat-action" className="max-w-[85%] rounded-2xl border-2 border-brand-purple-200 bg-surface p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand-purple-700">{t(`assistant.kind_${a.kind}`)}</p>
                    <p className="mt-0.5 text-sm font-semibold text-fg">{a.title}</p>
                    {a.detail && a.kind !== "free_enrol" ? <p className="mt-0.5 text-xs text-fg/65">{a.detail}</p> : null}
                    {a.state === "done" ? (
                      <p className="mt-2 flex items-center gap-1 text-xs font-semibold text-emerald-700"><Check className="h-3.5 w-3.5" /> {t("assistant.actionDone")}</p>
                    ) : a.state === "dismissed" ? (
                      <p className="mt-2 text-xs text-fg/55">{t("assistant.actionDismissed")}</p>
                    ) : a.state === "failed" ? null : (
                      <div className="mt-2 flex gap-2">
                        <button type="button" disabled={a.state === "busy"} onClick={() => void confirm(i, j, a)}
                          className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-full bg-primary px-3 text-xs font-semibold text-white disabled:opacity-60">
                          {a.state === "busy" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          {t(a.kind === "support_ticket" ? "assistant.confirmSend" : a.kind === "cancel_order" ? "assistant.confirmCancel" : "assistant.confirmEnrol")}
                        </button>
                        <button type="button" disabled={a.state === "busy"} onClick={() => setAction(i, j, "dismissed")} className="inline-flex h-9 items-center rounded-full border border-line px-3 text-xs font-semibold text-fg/70">
                          {t("assistant.notNow")}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </Fragment>
            ))}
            {busy ? <p className="flex items-center gap-2 text-xs text-fg/60"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("assistant.thinking")}</p> : null}
            {error ? <p role="alert" className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{error}</p> : null}
            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
            className="border-t border-line p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
          >
            <div className="flex items-end gap-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={1}
                maxLength={1000}
                placeholder={t("assistant.placeholder")}
                aria-label={t("assistant.placeholder")}
                className="max-h-28 min-h-[44px] flex-1 resize-none rounded-xl border border-line bg-canvas px-3 py-2.5 text-sm text-fg focus:border-brand-purple-400 focus:outline-none"
              />
              <button type="submit" disabled={busy || !input.trim()} aria-label={t("assistant.send")} className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary text-white disabled:opacity-50">
                <Send className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-fg/50">{t("assistant.disclaimer")}</p>
          </form>
        </div>
      )}
    </>
  );
}
