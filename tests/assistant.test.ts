import { describe, expect, it } from "vitest";
import { pickEntries } from "@/lib/assistant/knowledge";
import { systemPrompt } from "@/lib/assistant/prompt";

describe("assistant knowledge", () => {
  it("sends everything when it fits", () => {
    const e = [{ title: "Refunds", content: "x" }, { title: "Payment", content: "y" }];
    expect(pickEntries(e, "anything")).toEqual(e);
  });
  it("keeps the most relevant entries when over budget", () => {
    const e = [
      { title: "Refund policy", content: "Refunds within 7 days. ".repeat(20) },
      { title: "Payment methods", content: "Fonepay Khalti PayPal bank. ".repeat(20) },
      { title: "Certificates", content: "Certificate after passing. ".repeat(20) },
    ];
    const picked = pickEntries(e, "Can I pay with Khalti?", 700);
    expect(picked[0].title).toBe("Payment methods");
    expect(picked.length).toBeLessThan(3);
  });
  it("puts the rules, knowledge and catalogue in the prompt", () => {
    const p = systemPrompt({ botName: "Bot", adminInstructions: "Mention Dashain offer", catalog: "- Course A — link: /courses/a", knowledge: [{ title: "FAQ", content: "Hello" }], whatsapp: "+977", pageLang: "ne" });
    expect(p).toContain("Never invent");
    expect(p).toContain("Mention Dashain offer");
    expect(p).toContain("/courses/a");
    expect(p).toContain("use Nepali in Devanagari");
    expect(p).not.toContain("Nepanglish");
  });
});

describe("assistant replies", () => {
  it("keeps only same-site links", async () => {
    const { cleanReply } = await import("@/lib/assistant/chat");
    expect(cleanReply("See [AI Basics](/courses/ai-basics) or [scam](https://evil.com) https://evil.com/x")).toBe("See [AI Basics](/courses/ai-basics) or scam");
    expect(cleanReply("[x](//evil.com)")).toBe("x");
  });
  it("counts the day in Nepal time", async () => {
    const { nptDayStart } = await import("@/lib/assistant/chat");
    expect(nptDayStart(new Date("2026-12-02T20:00:00Z")).toISOString()).toBe("2026-12-02T18:15:00.000Z");
  });
});
