import { expect, test } from "@playwright/test";

import {
  creditsForTier,
  DEFAULT_PRICES_EGP,
  grantForTier,
  priceForTier,
  refundCredit,
  reserveCredit,
  rollWindowIfNeeded,
  windowFor,
  type CreditState,
} from "@workspace/validators/subscriptions";

const midJuly = new Date("2026-07-15T12:00:00Z");
const july = {
  windowStart: new Date("2026-07-01T00:00:00Z"),
  windowEnd: new Date("2026-08-01T00:00:00Z"),
};

function freeState(creditsRemaining: number): CreditState {
  return { tier: "free", creditsRemaining, ...july };
}

test.describe("tiers and prices", () => {
  test("credit allotments are 5/30/90", () => {
    expect(creditsForTier("free")).toBe(5);
    expect(creditsForTier("basic")).toBe(30);
    expect(creditsForTier("premium")).toBe(90);
  });

  test("prices come from the map, free is always 0", () => {
    expect(priceForTier("free")).toBe(0);
    expect(priceForTier("basic")).toBe(DEFAULT_PRICES_EGP.basic);
    expect(priceForTier("premium", { basic: 60, premium: 120 })).toBe(120);
  });
});

test.describe("credit windows", () => {
  test("free tier windows are calendar months (UTC)", () => {
    const w = windowFor("free", midJuly);
    expect(w.windowStart.toISOString()).toBe("2026-07-01T00:00:00.000Z");
    expect(w.windowEnd.toISOString()).toBe("2026-08-01T00:00:00.000Z");
  });

  test("december rolls into january of the next year", () => {
    const w = windowFor("free", new Date("2026-12-20T00:00:00Z"));
    expect(w.windowEnd.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  test("paid tier windows follow the billing period", () => {
    const period = {
      start: new Date("2026-07-10T00:00:00Z"),
      end: new Date("2026-08-10T00:00:00Z"),
    };
    const w = windowFor("basic", midJuly, period);
    expect(w.windowStart).toEqual(period.start);
    expect(w.windowEnd).toEqual(period.end);
  });

  test("lazy roll: free window resets with a full allotment after month end", () => {
    const august = new Date("2026-08-03T09:00:00Z");
    const rolled = rollWindowIfNeeded(freeState(0), august);
    expect(rolled.creditsRemaining).toBe(5);
    expect(rolled.windowStart.toISOString()).toBe("2026-08-01T00:00:00.000Z");
    expect(rolled.windowEnd.toISOString()).toBe("2026-09-01T00:00:00.000Z");
  });

  test("no roll mid-window returns the same reference", () => {
    const state = freeState(2);
    expect(rollWindowIfNeeded(state, midJuly)).toBe(state);
  });

  test("paid windows never roll lazily", () => {
    const state: CreditState = { tier: "basic", creditsRemaining: 0, ...july };
    expect(rollWindowIfNeeded(state, new Date("2026-09-15T00:00:00Z"))).toBe(state);
  });
});

test.describe("credit reserve / refund", () => {
  test("reserve decrements by one", () => {
    const r = reserveCredit(freeState(5), midJuly);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.state.creditsRemaining).toBe(4);
  });

  test("reserve at zero rejects", () => {
    const r = reserveCredit(freeState(0), midJuly);
    expect(r.ok).toBe(false);
  });

  test("reserve rolls the free window first — exhausted last month works again", () => {
    const r = reserveCredit(freeState(0), new Date("2026-08-01T00:00:01Z"));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.rolled).toBe(true);
      expect(r.state.creditsRemaining).toBe(4);
    }
  });

  test("failed-generation compensation nets to zero", () => {
    const r = reserveCredit(freeState(3), midJuly);
    expect(r.ok).toBe(true);
    if (r.ok) expect(refundCredit(r.state).creditsRemaining).toBe(3);
  });

  test("refund never exceeds the tier allotment", () => {
    expect(refundCredit(freeState(5)).creditsRemaining).toBe(5);
  });

  test("upgrade grants the new tier's full allotment on the new period", () => {
    const period = {
      start: new Date("2026-07-15T00:00:00Z"),
      end: new Date("2026-08-15T00:00:00Z"),
    };
    const s = grantForTier("premium", midJuly, period);
    expect(s.creditsRemaining).toBe(90);
    expect(s.windowEnd).toEqual(period.end);
  });
});
