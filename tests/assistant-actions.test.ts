import { beforeAll, describe, expect, it } from "vitest";
import { readAction, signAction } from "@/lib/assistant/action-token";

beforeAll(() => {
  process.env.NEXTAUTH_SECRET ||= "test-secret-for-assistant-actions";
});

describe("assistant action offers", () => {
  it("reads back an offer for the same learner before it expires", () => {
    const token = signAction("cancel_order", "s1", { orderId: "DS-1" }, 1_000);
    expect(readAction(token, "s1", 2_000)).toMatchObject({ k: "cancel_order", s: "s1", a: { orderId: "DS-1" } });
  });

  it("refuses another learner, an expired offer, and any change to the offer", () => {
    const token = signAction("cancel_order", "s1", { orderId: "DS-1" }, 1_000);
    expect(readAction(token, "s2", 2_000)).toBeNull();
    expect(readAction(token, "s1", 1_000 + 31 * 60_000)).toBeNull();
    const [body, sig] = token.split(".");
    const changed = Buffer.from(Buffer.from(body, "base64url").toString().replace("DS-1", "DS-2")).toString("base64url");
    expect(readAction(`${changed}.${sig}`, "s1", 2_000)).toBeNull();
    expect(readAction("garbage", "s1", 2_000)).toBeNull();
  });
});
