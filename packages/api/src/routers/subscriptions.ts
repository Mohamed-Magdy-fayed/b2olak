import { cached } from "@workspace/integrations/redis";
import {
  effectiveTier,
} from "@workspace/validators/subscription-status";
import { TIER_CREDITS } from "@workspace/validators/subscriptions";

import { baseProcedure, createTRPCRouter, customerProcedure } from "../init";
import { getSubscriptionConfig } from "../lib/settings";
import {
  getOrCreateSubscription,
  rollFreeWindowIfNeeded,
} from "../lib/subscription";

/**
 * Subscription surface — Stage 3 ships the free tier only (config / plans /
 * current). subscribe / upgrade / cancel / downgrade land with the Paymob
 * stages; nothing here calls a payment provider.
 */
export const subscriptionsRouter = createTRPCRouter({
  /** Public bootstrap: prices + the per-platform upgrade-button kill-switch. */
  config: baseProcedure.query(({ ctx }) =>
    cached("subscriptions:config", 60, () => getSubscriptionConfig(ctx.db)),
  ),

  /** Public tier table for pricing screens. */
  plans: baseProcedure.query(async ({ ctx }) => {
    const config = await cached("subscriptions:config", 60, () =>
      getSubscriptionConfig(ctx.db),
    );
    return [
      { tier: "free" as const, credits: TIER_CREDITS.free, priceEgp: 0 },
      {
        tier: "basic" as const,
        credits: TIER_CREDITS.basic,
        priceEgp: config.prices.basic,
      },
      {
        tier: "premium" as const,
        credits: TIER_CREDITS.premium,
        priceEgp: config.prices.premium,
      },
    ];
  }),

  /** The caller's subscription + live credit balance (rolls the free window lazily). */
  current: customerProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    await getOrCreateSubscription(ctx.db, userId);
    await rollFreeWindowIfNeeded(ctx.db, userId);
    const sub = await getOrCreateSubscription(ctx.db, userId);

    return {
      tier: sub.tier,
      status: sub.status,
      effectiveTier: effectiveTier({
        tier: sub.tier,
        status: sub.status,
        periodEnd: sub.periodEnd,
      }),
      creditsRemaining: sub.creditsRemaining,
      creditsTotal: TIER_CREDITS[sub.tier],
      windowEnd: sub.windowEnd,
      periodEnd: sub.periodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    };
  }),
});
