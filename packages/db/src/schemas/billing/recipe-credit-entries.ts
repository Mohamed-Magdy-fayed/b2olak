import { relations } from "drizzle-orm";
import { index, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { UsersTable } from "../auth/users";
import { RecipesTable } from "../recipes/recipes";
import { recipeCreditReasonEnum } from "./enums";

/**
 * Append-only recipe-credit ledger — the source of truth for a user's recipe
 * credits (wallet pattern). `amount` is SIGNED: positive = granted (monthly
 * free allotment, subscription activation/renewal, admin comp), negative =
 * spent (one per generated recipe) or clawed back. The denormalized counter
 * lives on `user_subscriptions.creditsRemaining`, updated in the same
 * transaction as each entry. A failed generation writes a compensating +1
 * `comp` row so it nets to zero.
 */
export const RecipeCreditEntriesTable = pgTable(
  "recipe_credit_entries",
  {
    id,
    userId: uuid()
      .notNull()
      .references(() => UsersTable.id, { onDelete: "cascade" }),
    amount: integer().notNull(),
    reason: recipeCreditReasonEnum().notNull(),
    recipeId: uuid().references(() => RecipesTable.id, {
      onDelete: "set null",
    }),
    note: text(),
    ...auditColumns,
  },
  (table) => [
    index("recipe_credit_entries_user_idx").on(table.userId, table.createdAt),
  ],
);

export const recipeCreditEntriesRelations = relations(
  RecipeCreditEntriesTable,
  ({ one }) => ({
    user: one(UsersTable, {
      fields: [RecipeCreditEntriesTable.userId],
      references: [UsersTable.id],
    }),
    recipe: one(RecipesTable, {
      fields: [RecipeCreditEntriesTable.recipeId],
      references: [RecipesTable.id],
    }),
  }),
);

export type RecipeCreditEntry = typeof RecipeCreditEntriesTable.$inferSelect;
