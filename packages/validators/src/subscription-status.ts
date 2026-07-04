/**
 * Subscription status machine — single source of truth for the paid-plan
 * lifecycle. Enforced server-side in the subscriptions router and the Paymob
 * Inngest handlers; the free tier never enters this machine (status stays
 * "none"). Mirrors the order-status idiom (order-status.ts).
 */

export const SUBSCRIPTION_STATUSES = [
  "none",
  "pending_payment",
  "active",
  "past_due",
  "cancelled",
  "expired",
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const SUBSCRIPTION_TIERS = ["free", "basic", "premium"] as const;

export type SubscriptionTier = (typeof SUBSCRIPTION_TIERS)[number];

export const PAID_TIERS: SubscriptionTier[] = ["basic", "premium"];

export function isPaidTier(tier: SubscriptionTier): boolean {
  return PAID_TIERS.includes(tier);
}

export type SubscriptionActor = "customer" | "system" | "admin";

type Transition = {
  from: SubscriptionStatus;
  to: SubscriptionStatus;
  actors: SubscriptionActor[];
};

const TRANSITIONS: Transition[] = [
  // subscribe issues a Paymob checkout url
  { from: "none", to: "pending_payment", actors: ["customer"] },
  // abandoned / failed initial checkout
  { from: "pending_payment", to: "none", actors: ["system", "admin"] },
  // initial payment webhook
  { from: "pending_payment", to: "active", actors: ["system"] },
  // renewal success, or immediate upgrade re-charge
  { from: "active", to: "active", actors: ["system", "customer"] },
  // renewal payment failed
  { from: "active", to: "past_due", actors: ["system"] },
  // retry succeeded within grace
  { from: "past_due", to: "active", actors: ["system"] },
  // grace elapsed → drops to free
  { from: "past_due", to: "expired", actors: ["system", "admin"] },
  // user cancel — effective at period end (cancelAtPeriodEnd)
  { from: "active", to: "cancelled", actors: ["customer", "admin"] },
  // resubscribe before the paid period ran out
  { from: "cancelled", to: "active", actors: ["customer"] },
  // paid period ended after a cancel → drops to free
  { from: "cancelled", to: "expired", actors: ["system", "admin"] },
  // expired users start a fresh checkout
  { from: "expired", to: "pending_payment", actors: ["customer"] },
] as const;

export function canSubscriptionTransition(
  from: SubscriptionStatus,
  to: SubscriptionStatus,
  actor: SubscriptionActor,
): boolean {
  return TRANSITIONS.some(
    (t) => t.from === from && t.to === to && t.actors.includes(actor),
  );
}

/**
 * The tier whose benefits the user actually enjoys right now. A cancelled
 * subscription keeps its paid tier until the period ends; past_due keeps it
 * through the grace window (expiry is an explicit transition, not a clock
 * read); expired/none always mean free.
 */
export function effectiveTier(sub: {
  tier: SubscriptionTier;
  status: SubscriptionStatus;
  periodEnd: Date | null;
  now?: Date;
}): SubscriptionTier {
  const now = sub.now ?? new Date();
  if (sub.status === "active" || sub.status === "past_due") return sub.tier;
  if (sub.status === "cancelled") {
    return sub.periodEnd !== null && now < sub.periodEnd ? sub.tier : "free";
  }
  return "free";
}
