/**
 * Recipe lifecycle — suggested (AI proposed) → accepted (added to cart) →
 * ordered (linked to a placed order). Refinements revise a recipe in place
 * (revision++) and never change its status.
 */

export const RECIPE_STATUSES = ["suggested", "accepted", "ordered"] as const;

export type RecipeStatus = (typeof RECIPE_STATUSES)[number];

const TRANSITIONS: { from: RecipeStatus; to: RecipeStatus }[] = [
  { from: "suggested", to: "accepted" },
  { from: "accepted", to: "ordered" },
  // cart added + order placed in one sitting may skip the accepted step
  { from: "suggested", to: "ordered" },
];

export function canRecipeTransition(
  from: RecipeStatus,
  to: RecipeStatus,
): boolean {
  return TRANSITIONS.some((t) => t.from === from && t.to === to);
}
