import { z } from "zod";

import {
  isPaidTier,
  type SubscriptionTier,
} from "./subscription-status";

/**
 * Subscription tiers — source of truth for credit allotments. Prices are
 * admin-tunable via the `subscription_prices` system setting; these are the
 * fallbacks seeded there. One credit = one generated recipe (refining an
 * existing recipe is free).
 */

export const TIER_CREDITS: Record<SubscriptionTier, number> = {
  free: 5,
  basic: 30,
  premium: 90,
};

export function creditsForTier(tier: SubscriptionTier): number {
  return TIER_CREDITS[tier];
}

export type SubscriptionPriceMap = { basic: number; premium: number };

/** Fallback monthly prices in EGP; live values come from system_settings. */
export const DEFAULT_PRICES_EGP: SubscriptionPriceMap = {
  basic: 49,
  premium: 99,
};

export function priceForTier(
  tier: SubscriptionTier,
  prices: SubscriptionPriceMap = DEFAULT_PRICES_EGP,
): number {
  return tier === "free" ? 0 : prices[tier];
}

/**
 * Credit window bounds. Free tier meters per calendar month (UTC) and rolls
 * lazily — no cron; paid tiers meter per Paymob billing period, reset by the
 * renewal webhook.
 */
export function windowFor(
  tier: SubscriptionTier,
  now: Date,
  period?: { start: Date; end: Date } | null,
): { windowStart: Date; windowEnd: Date } {
  if (isPaidTier(tier) && period) {
    return { windowStart: period.start, windowEnd: period.end };
  }
  const windowStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const windowEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  return { windowStart, windowEnd };
}

/**
 * Pure, DB-free credit state logic. The router wraps these in a transaction:
 * the ledger row is the audit truth, the denormalized counter on
 * user_subscriptions is updated in the same transaction (wallet pattern).
 */
export type CreditState = {
  tier: SubscriptionTier;
  creditsRemaining: number;
  windowStart: Date;
  windowEnd: Date;
};

/**
 * Free tier only: if `now` fell past the window, start a fresh calendar-month
 * window with a full allotment. Paid windows only move on renewal webhooks.
 * Returns the state unchanged (same reference) when no roll is needed, so
 * callers can detect whether a grant ledger row must be written.
 */
export function rollWindowIfNeeded(state: CreditState, now: Date): CreditState {
  if (isPaidTier(state.tier)) return state;
  if (now < state.windowEnd) return state;
  const { windowStart, windowEnd } = windowFor("free", now);
  return {
    ...state,
    creditsRemaining: creditsForTier("free"),
    windowStart,
    windowEnd,
  };
}

export type ReserveResult =
  | { ok: true; state: CreditState; rolled: boolean }
  | { ok: false; reason: "exhausted" };

/** Reserve one credit (rolling the free window first). */
export function reserveCredit(state: CreditState, now: Date): ReserveResult {
  const rolled = rollWindowIfNeeded(state, now);
  if (rolled.creditsRemaining <= 0) return { ok: false, reason: "exhausted" };
  return {
    ok: true,
    state: { ...rolled, creditsRemaining: rolled.creditsRemaining - 1 },
    rolled: rolled !== state,
  };
}

/** Compensating refund after a failed generation — never exceeds the allotment. */
export function refundCredit(state: CreditState): CreditState {
  return {
    ...state,
    creditsRemaining: Math.min(
      state.creditsRemaining + 1,
      creditsForTier(state.tier),
    ),
  };
}

/** Activation/renewal/upgrade: full allotment of the (new) tier, window = billing period. */
export function grantForTier(
  tier: SubscriptionTier,
  now: Date,
  period?: { start: Date; end: Date } | null,
): CreditState {
  return {
    tier,
    creditsRemaining: creditsForTier(tier),
    ...windowFor(tier, now, period),
  };
}

// ---- Zod inputs (subscriptions router) ----

export const subscribeSchema = z.object({
  tier: z.enum(["basic", "premium"]),
});

export const downgradeSchema = z.object({
  tier: z.enum(["free", "basic"]),
});

export type SubscribeInput = z.infer<typeof subscribeSchema>;
export type DowngradeInput = z.infer<typeof downgradeSchema>;
