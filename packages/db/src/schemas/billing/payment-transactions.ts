import { relations } from "drizzle-orm";
import {
  index,
  jsonb,
  numeric,
  pgTable,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { UsersTable } from "../auth/users";
import { OrdersTable } from "../orders/orders";
import {
  paymentProviderEnum,
  paymentPurposeEnum,
  paymentStatusEnum,
} from "./enums";
import { UserSubscriptionsTable } from "./user-subscriptions";

/**
 * Provider-agnostic payment record — subscriptions today, orders later
 * (nullable subscriptionId AND orderId; `purpose` disambiguates). `amount`
 * is SIGNED: negative = refund. `providerTxnId` is UNIQUE and doubles as the
 * webhook idempotency key: the webhook route inserts with onConflictDoNothing
 * and stops on duplicates.
 */
export const PaymentTransactionsTable = pgTable(
  "payment_transactions",
  {
    id,
    userId: uuid()
      .notNull()
      .references(() => UsersTable.id, { onDelete: "cascade" }),
    subscriptionId: uuid().references(() => UserSubscriptionsTable.id, {
      onDelete: "set null",
    }),
    orderId: uuid().references(() => OrdersTable.id, { onDelete: "set null" }),
    provider: paymentProviderEnum().notNull(),
    purpose: paymentPurposeEnum().notNull(),
    amount: numeric({ precision: 10, scale: 2 }).notNull(),
    currency: varchar({ length: 3 }).notNull().default("EGP"),
    status: paymentStatusEnum().notNull().default("pending"),
    /** Provider's transaction id — unique, the webhook idempotency key. */
    providerTxnId: varchar(),
    /** Secondary provider reference (intention/subscription id). */
    providerRef: varchar(),
    rawPayload: jsonb(),
    ...auditColumns,
  },
  (table) => [
    uniqueIndex("payment_transactions_provider_txn_idx").on(
      table.providerTxnId,
    ),
    index("payment_transactions_user_idx").on(table.userId, table.createdAt),
    index("payment_transactions_subscription_idx").on(table.subscriptionId),
  ],
);

export const paymentTransactionsRelations = relations(
  PaymentTransactionsTable,
  ({ one }) => ({
    user: one(UsersTable, {
      fields: [PaymentTransactionsTable.userId],
      references: [UsersTable.id],
    }),
    subscription: one(UserSubscriptionsTable, {
      fields: [PaymentTransactionsTable.subscriptionId],
      references: [UserSubscriptionsTable.id],
    }),
    order: one(OrdersTable, {
      fields: [PaymentTransactionsTable.orderId],
      references: [OrdersTable.id],
    }),
  }),
);

export type PaymentTransaction = typeof PaymentTransactionsTable.$inferSelect;
