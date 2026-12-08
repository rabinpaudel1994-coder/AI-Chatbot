# AI Chatbot

The website AI assistant from the **Learn AI with Rabin** learning platform (Digital Solution, Nepal).
It answers visitors in English and Nepali (Devanagari), recommends courses from the live catalogue, collects
contact details, and, for signed-in learners, can read their own orders and offer actions that need a
**Confirm** click before anything changes.

> These files are extracted from a larger Next.js 16 app. They are shared to read and learn from; they import
> helpers (`@/lib/prisma`, `@/lib/student-auth`, `@/lib/pricing`, `@/lib/support`, rate limiting, i18n) that are
> not in this repo, so they do not run on their own.

## Stack
Next.js 16 (App Router) · TypeScript · Prisma 6 + PostgreSQL · Google Gemini (function calling) · Tailwind v4 · Vitest · Playwright

## How it works
- `src/lib/assistant/chat.ts` – the chat loop: builds the prompt, calls Gemini with tools, runs up to 4 tool rounds, saves messages.
- `src/lib/assistant/prompt.ts` – system prompt and rules (catalogue, tone, language, signed-in learner rules).
- `src/lib/assistant/knowledge.ts` – admin-written knowledge entries and the course catalogue the model may cite.
- `src/lib/assistant/gemini.ts` – small Gemini REST client.
- `src/lib/assistant/learner-tools.ts` – tools for signed-in learners: `my_account`, `offer_free_enrol`, `offer_cancel_order`, `offer_support_ticket`.
- `src/lib/assistant/action-token.ts` – HMAC-signed, 30-minute action tokens tied to the learner. The model can only *offer*; the learner presses Confirm.
- `src/app/api/assistant/route.ts` – chat endpoint. `src/app/api/assistant/action/route.ts` – runs a confirmed action after checking the token and session.
- `src/components/assistant/chat-widget.tsx` – the floating chat widget with links, action cards and Confirm / No thanks.
- `src/app/admin/assistant/**` – admin pages: settings and limits, chat history, knowledge base, AI tutor settings.
- `prisma/assistant-models.prisma` – the assistant's own Prisma models (it also uses Lead, SupportTicket, Registration, Course from the main app).

## Safety rules built in
- Reads only the signed-in learner's own orders; never other people's data.
- Never marks anything paid, never promises refunds; corrections and payment problems become a support ticket.
- Every change is a signed offer the learner confirms; forged or expired tokens are rejected.
- Daily and per-visitor limits, rate limits per learner.

## Environment
`GEMINI_API_KEY`, `NEXTAUTH_SECRET` (signs action tokens), `DATABASE_URL`. No keys are included in this repo.

## Tests
`tests/*.test.ts` (Vitest) and `e2e/*.spec.ts` (Playwright, with a fake Gemini server and made-up test users).
