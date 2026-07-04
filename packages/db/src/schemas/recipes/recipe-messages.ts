import { relations } from "drizzle-orm";
import { index, pgEnum, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { auditColumns, id } from "../../helpers";
import { RecipesTable } from "./recipes";

export const recipeMessageRoleValues = ["user", "assistant"] as const;
export const recipeMessageRoleEnum = pgEnum(
  "recipe_message_role",
  recipeMessageRoleValues,
);

/**
 * Refinement conversation for one recipe (modeled on order_messages).
 * Seeds subsequent refine calls so the AI keeps context; refine turns are
 * free — they never consume a credit.
 */
export const RecipeMessagesTable = pgTable(
  "recipe_messages",
  {
    id,
    recipeId: uuid()
      .notNull()
      .references(() => RecipesTable.id, { onDelete: "cascade" }),
    role: recipeMessageRoleEnum().notNull(),
    content: text().notNull(),
    ...auditColumns,
  },
  (table) => [
    index("recipe_messages_recipe_idx").on(table.recipeId, table.createdAt),
  ],
);

export const recipeMessagesRelations = relations(
  RecipeMessagesTable,
  ({ one }) => ({
    recipe: one(RecipesTable, {
      fields: [RecipeMessagesTable.recipeId],
      references: [RecipesTable.id],
    }),
  }),
);

export type RecipeMessage = typeof RecipeMessagesTable.$inferSelect;
