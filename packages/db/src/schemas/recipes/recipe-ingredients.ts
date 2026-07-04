import { relations } from "drizzle-orm";
import {
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { ItemsTable } from "../catalog/items";
import { UnitsTable } from "../catalog/units";
import { RecipesTable } from "./recipes";

export const recipeIngredientMatchValues = [
  "matched",
  "unmatched",
  "manual",
] as const;
export const recipeIngredientMatchEnum = pgEnum(
  "recipe_ingredient_match",
  recipeIngredientMatchValues,
);

/**
 * One ingredient line of a recipe. Generic bilingual names come from the AI;
 * `itemId`/`unitId` are the catalog mapping (null when nothing matched —
 * surfaced as a note line, never blocking add-to-cart). Quantities use
 * numeric(10,3) like order lines (fractional kg).
 */
export const RecipeIngredientsTable = pgTable(
  "recipe_ingredients",
  {
    id,
    recipeId: uuid()
      .notNull()
      .references(() => RecipesTable.id, { onDelete: "cascade" }),
    genericNameEn: varchar().notNull(),
    genericNameAr: varchar().notNull(),
    quantity: numeric({ precision: 10, scale: 3 }).notNull(),
    /** Free-text unit as the AI phrased it ("cup", "ملعقة") — display fallback. */
    unitLabel: varchar(),
    itemId: uuid().references(() => ItemsTable.id, { onDelete: "set null" }),
    unitId: uuid().references(() => UnitsTable.id, { onDelete: "set null" }),
    matchStatus: recipeIngredientMatchEnum().notNull().default("unmatched"),
    sortOrder: integer().notNull().default(0),
    ...auditColumns,
  },
  (table) => [index("recipe_ingredients_recipe_idx").on(table.recipeId)],
);

export const recipeIngredientsRelations = relations(
  RecipeIngredientsTable,
  ({ one }) => ({
    recipe: one(RecipesTable, {
      fields: [RecipeIngredientsTable.recipeId],
      references: [RecipesTable.id],
    }),
    item: one(ItemsTable, {
      fields: [RecipeIngredientsTable.itemId],
      references: [ItemsTable.id],
    }),
    unit: one(UnitsTable, {
      fields: [RecipeIngredientsTable.unitId],
      references: [UnitsTable.id],
    }),
  }),
);

export type RecipeIngredient = typeof RecipeIngredientsTable.$inferSelect;
