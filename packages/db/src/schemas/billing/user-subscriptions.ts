import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { UsersTable } from "../auth/users";
import { subscriptionStatusEnum, subscriptionTierEnum } from "./enums";

/**
 * One row per user, lazily created on first read. `status` tracks the PAID
 * lifecycle only (free users stay "none"); the tier a user actually enjoys is
 * derived via effectiveTier() in @workspace/validators/subscription-status.
 *
 * Credits: `creditsRemaining` is the denormalized counter over the
 * recipe_credit_entries ledger, updated in the same transaction (wallet
 * pattern). Free windows are calendar months rolled lazily; paid windows
 * follow the Paymob billing period set by the renewal webhook.
 */
export const UserSubscriptionsTable = pgTable(
  "user_subscriptions",
  {
    id,
    userId: uuid()
      .notNull()
      .references(() => UsersTable.id, { onDelete: "cascade" }),
    tier: subscriptionTierEnum().notNull().default("free"),
    status: subscriptionStatusEnum().notNull().default("none"),
    periodStart: timestamp({ withTimezone: true }),
    periodEnd: timestamp({ withTimezone: true }),
    creditsRemaining: integer().notNull().default(5),
    windowStart: timestamp({ withTimezone: true }).notNull(),
    windowEnd: timestamp({ withTimezone: true }).notNull(),
    cancelAtPeriodEnd: boolean().notNull().default(false),
    /** Downgrade target applied by the next renewal webhook. */
    scheduledTier: subscriptionTierEnum(),
    /** Once-ever "didn't like it" full-refund flag — set on first paid cancel. */
    refundUsedAt: timestamp({ withTimezone: true }),
    paymobSubscriptionId: varchar(),
    paymobCardTokenRef: varchar(),
    paymobPlanId: varchar(),
    ...auditColumns,
  },
  (table) => [
    uniqueIndex("user_subscriptions_user_idx").on(table.userId),
    index("user_subscriptions_status_period_idx").on(
      table.status,
      table.periodEnd,
    ),
  ],
);

export const userSubscriptionsRelations = relations(
  UserSubscriptionsTable,
  ({ one }) => ({
    user: one(UsersTable, {
      fields: [UserSubscriptionsTable.userId],
      references: [UsersTable.id],
    }),
  }),
);

export type UserSubscription = typeof UserSubscriptionsTable.$inferSelect;
