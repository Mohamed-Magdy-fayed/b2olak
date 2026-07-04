import { relations } from "drizzle-orm";
import { index, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { UsersTable } from "../auth/users";
import { actorRoleEnum } from "./enums";
import { OrdersTable } from "./orders";

/**
 * In-app chat between the customer and the assigned driver, scoped to a
 * single order. No realtime transport — clients poll like they do for order
 * status (docs/03-data-model.md).
 */
export const OrderMessagesTable = pgTable(
  "order_messages",
  {
    id,
    orderId: uuid()
      .notNull()
      .references(() => OrdersTable.id, { onDelete: "cascade" }),
    senderId: uuid()
      .notNull()
      .references(() => UsersTable.id),
    senderRole: actorRoleEnum().notNull(),
    body: text().notNull(),
    ...auditColumns,
  },
  (table) => [index("order_messages_order_idx").on(table.orderId, table.createdAt)],
);

export const orderMessagesRelations = relations(OrderMessagesTable, ({ one }) => ({
  order: one(OrdersTable, {
    fields: [OrderMessagesTable.orderId],
    references: [OrdersTable.id],
  }),
  sender: one(UsersTable, {
    fields: [OrderMessagesTable.senderId],
    references: [UsersTable.id],
  }),
}));

export type OrderMessage = typeof OrderMessagesTable.$inferSelect;
