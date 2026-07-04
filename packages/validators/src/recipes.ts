import { z } from "zod";

/** Guided-flow inputs for AI recipe generation. Meal types are a closed set —
 * rendered as chips, translated via i18n keys `recipes.mealType.*`. */

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "dessert"] as const;

export type MealType = (typeof MEAL_TYPES)[number];

export const recipeGenerateSchema = z.object({
  familySize: z.number().int().min(1).max(20),
  preferences: z.array(z.string().trim().min(1).max(60)).max(5).default([]),
  mealType: z.enum(MEAL_TYPES),
});

export const recipeRefineSchema = z.object({
  recipeId: z.uuid(),
  message: z.string().trim().min(1).max(500),
});

export const recipeGetSchema = z.object({
  recipeId: z.uuid(),
});

export const recipeListSchema = z.object({
  cursor: z.string().optional(),
  limit: z.number().int().min(1).max(50).default(20),
});

export const recipeMarkOrderedSchema = z.object({
  recipeId: z.uuid(),
  orderId: z.uuid(),
});

export type RecipeGenerateInput = z.infer<typeof recipeGenerateSchema>;
export type RecipeRefineInput = z.infer<typeof recipeRefineSchema>;
