// Minimal Gemini API client (REST generateContent). The key stays on the server (GEMINI_API_KEY).
// GEMINI_API_BASE is only for local end-to-end tests against a fake service.
const BASE = process.env.GEMINI_API_BASE || "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_MODEL = "gemini-3.8-flash";

export const geminiConfigured = () => Boolean(process.env.GEMINI_API_KEY);

export type Part = { text?: string; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: { name: string; response: Record<string, unknown> } };
export type Content = { role: "user" | "model"; parts: Part[] };
export type FunctionDeclaration = { name: string; description: string; parameters: Record<string, unknown> };

export type GenerateResult = { parts: Part[]; text: string; finishReason?: string; tokensIn?: number; tokensOut?: number; blocked?: boolean };

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = ((json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`).slice(0, 200);
    throw new Error(`Gemini: ${msg}`);
  }
  return json;
}

export async function generate(opts: {
  model: string;
  system: string;
  contents: Content[];
  tools?: FunctionDeclaration[];
  maxOutputTokens: number;
  temperature?: number;
}): Promise<GenerateResult> {
  const json = (await call(`/models/${encodeURIComponent(opts.model)}:generateContent`, {
    method: "POST",
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: opts.contents,
      ...(opts.tools?.length ? { tools: [{ functionDeclarations: opts.tools }] } : {}),
      generationConfig: { maxOutputTokens: opts.maxOutputTokens, temperature: opts.temperature ?? 0.4 },
    }),
  })) as {
    candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
    promptFeedback?: { blockReason?: string };
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const cand = json.candidates?.[0];
  const parts = cand?.content?.parts ?? [];
  return {
    parts,
    text: parts.map((p) => p.text ?? "").join("").trim(),
    finishReason: cand?.finishReason,
    tokensIn: json.usageMetadata?.promptTokenCount,
    tokensOut: json.usageMetadata?.candidatesTokenCount,
    blocked: Boolean(json.promptFeedback?.blockReason) || cand?.finishReason === "SAFETY",
  };
}

/** Models this key can use for text generation (for the admin picker), newest-looking first. */
export async function listModels(): Promise<string[]> {
  const json = (await call("/models?pageSize=200")) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  return (json.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent") && /gemini/i.test(m.name) && !/embedding|image|tts|audio|live/i.test(m.name))
    .map((m) => m.name.replace(/^models\//, ""))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}
