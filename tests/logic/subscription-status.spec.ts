import { expect, test } from "@playwright/test";

import {
  canSubscriptionTransition,
  effectiveTier,
  isPaidTier,
} from "@workspace/validators/subscription-status";

test.describe("subscription status machine", () => {
  test("happy path: subscribe → pay → renew", () => {
    expect(canSubscriptionTransition("none", "pending_payment", "customer")).toBe(true);
    expect(canSubscriptionTransition("pending_payment", "active", "system")).toBe(true);
    expect(canSubscriptionTransition("active", "active", "system")).toBe(true);
  });

  test("only the system activates payments", () => {
    expect(canSubscriptionTransition("pending_payment", "active", "customer")).toBe(false);
    expect(canSubscriptionTransition("pending_payment", "active", "admin")).toBe(false);
  });

  test("failed renewal path: past_due recovers or expires", () => {
    expect(canSubscriptionTransition("active", "past_due", "system")).toBe(true);
    expect(canSubscriptionTransition("past_due", "active", "system")).toBe(true);
    expect(canSubscriptionTransition("past_due", "expired", "system")).toBe(true);
    expect(canSubscriptionTransition("past_due", "expired", "customer")).toBe(false);
  });

  test("cancel path: customer cancels, period end expires, resubscribe allowed", () => {
    expect(canSubscriptionTransition("active", "cancelled", "customer")).toBe(true);
    expect(canSubscriptionTransition("cancelled", "expired", "system")).toBe(true);
    expect(canSubscriptionTransition("cancelled", "active", "customer")).toBe(true);
    expect(canSubscriptionTransition("expired", "pending_payment", "customer")).toBe(true);
  });

  test("no skipping into active from none or expired", () => {
    expect(canSubscriptionTransition("none", "active", "system")).toBe(false);
    expect(canSubscriptionTransition("expired", "active", "system")).toBe(false);
  });

  test("paid tiers are basic and premium", () => {
    expect(isPaidTier("free")).toBe(false);
    expect(isPaidTier("basic")).toBe(true);
    expect(isPaidTier("premium")).toBe(true);
  });
});

test.describe("effectiveTier", () => {
  const periodEnd = new Date("2026-08-01T00:00:00Z");
  const before = new Date("2026-07-15T00:00:00Z");
  const after = new Date("2026-08-02T00:00:00Z");

  test("active and past_due keep the paid tier", () => {
    expect(effectiveTier({ tier: "basic", status: "active", periodEnd, now: before })).toBe("basic");
    expect(effectiveTier({ tier: "premium", status: "past_due", periodEnd, now: after })).toBe("premium");
  });

  test("cancelled keeps the tier until period end, then free", () => {
    expect(effectiveTier({ tier: "basic", status: "cancelled", periodEnd, now: before })).toBe("basic");
    expect(effectiveTier({ tier: "basic", status: "cancelled", periodEnd, now: after })).toBe("free");
    expect(effectiveTier({ tier: "basic", status: "cancelled", periodEnd: null, now: before })).toBe("free");
  });

  test("none and expired are always free", () => {
    expect(effectiveTier({ tier: "free", status: "none", periodEnd: null, now: before })).toBe("free");
    expect(effectiveTier({ tier: "premium", status: "expired", periodEnd, now: before })).toBe("free");
  });
});
