import { pgEnum } from "drizzle-orm/pg-core";

/** Shared billing-domain enums — separate module to avoid circular imports.
 * Value lists mirror packages/validators/src/subscription-status.ts. */

export const subscriptionTierValues = ["free", "basic", "premium"] as const;
export const subscriptionTierEnum = pgEnum(
  "subscription_tier",
  subscriptionTierValues,
);

export const subscriptionStatusValues = [
  "none",
  "pending_payment",
  "active",
  "past_due",
  "cancelled",
  "expired",
] as const;
export const subscriptionStatusEnum = pgEnum(
  "subscription_status",
  subscriptionStatusValues,
);

export const recipeCreditReasonValues = [
  "grant_free_monthly",
  "grant_subscription",
  "spend",
  "comp",
  "adjustment",
] as const;
export const recipeCreditReasonEnum = pgEnum(
  "recipe_credit_reason",
  recipeCreditReasonValues,
);

export const paymentProviderValues = ["paymob"] as const;
export const paymentProviderEnum = pgEnum(
  "payment_provider",
  paymentProviderValues,
);

/** `order` is reserved for the Paymob-for-orders phase — same table, no schema change. */
export const paymentPurposeValues = [
  "subscription_initial",
  "subscription_renewal",
  "refund",
  "order",
] as const;
export const paymentPurposeEnum = pgEnum(
  "payment_purpose",
  paymentPurposeValues,
);

export const paymentStatusValues = [
  "pending",
  "succeeded",
  "failed",
  "refunded",
] as const;
export const paymentStatusEnum = pgEnum("payment_status", paymentStatusValues);
