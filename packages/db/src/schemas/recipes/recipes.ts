import { relations } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { UsersTable } from "../auth/users";
import { OrdersTable } from "../orders/orders";

export const recipeStatusValues = ["suggested", "accepted", "ordered"] as const;
export const recipeStatusEnum = pgEnum("recipe_status", recipeStatusValues);

/**
 * An AI-generated recipe. Refinement chat turns overwrite the row in place
 * (`revision`++) — only generating a NEW recipe consumes a credit, so one row
 * = one credit spent. Bilingual snapshot fields keep the recipe readable even
 * if catalog items are later renamed.
 */
export const RecipesTable = pgTable(
  "recipes",
  {
    id,
    userId: uuid()
      .notNull()
      .references(() => UsersTable.id, { onDelete: "cascade" }),
    status: recipeStatusEnum().notNull().default("suggested"),
    revision: integer().notNull().default(0),
    titleEn: varchar().notNull(),
    titleAr: varchar().notNull(),
    descriptionEn: text(),
    descriptionAr: text(),
    servings: integer(),
    mealType: varchar(),
    /** string[] of cooking steps, per language. */
    stepsEn: jsonb().$type<string[]>(),
    stepsAr: jsonb().$type<string[]>(),
    /** The guided-flow inputs this recipe was generated from. */
    prefsSnapshot: jsonb().$type<{
      familySize: number;
      preferences: string[];
      mealType: string;
    }>(),
    orderId: uuid().references(() => OrdersTable.id, { onDelete: "set null" }),
    ...auditColumns,
  },
  (table) => [index("recipes_user_idx").on(table.userId, table.createdAt)],
);

export const recipesRelations = relations(RecipesTable, ({ one }) => ({
  user: one(UsersTable, {
    fields: [RecipesTable.userId],
    references: [UsersTable.id],
  }),
  order: one(OrdersTable, {
    fields: [RecipesTable.orderId],
    references: [OrdersTable.id],
  }),
}));

export type Recipe = typeof RecipesTable.$inferSelect;
