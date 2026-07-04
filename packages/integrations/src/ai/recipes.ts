import "server-only";

import { chat } from "@tanstack/ai";
import { createGeminiChat } from "@tanstack/ai-gemini";
import { z } from "zod";

/**
 * AI recipe assistant — Gemini (via TanStack AI) proposes Egyptian home
 * meals and maps their ingredients onto the catalog. Called ONLY from the
 * recipes tRPC router (latency-sensitive, user-facing — allowed per rule 8),
 * never client-side. Follows the gemini.ts idiom: structured Zod output +
 * post-validation that returned ids were actually offered.
 */

const MODEL = "gemini-3.5-flash";

function getAdapter() {
  const apiKey = process.env.AI_API_KEY;
  if (!apiKey) {
    throw new Error("AI_API_KEY is not set.");
  }
  return createGeminiChat(MODEL, apiKey);
}

export type GeneratedIngredient = {
  genericNameEn: string;
  genericNameAr: string;
  /** Numeric amount in `unitLabel` terms, scaled to the family size. */
  quantity: number;
  /** Everyday market unit as the AI phrased it: "kg", "gram", "piece", "bunch"… */
  unitLabel: string;
};

export type GeneratedRecipe = {
  titleEn: string;
  titleAr: string;
  descriptionEn: string;
  descriptionAr: string;
  servings: number;
  stepsEn: string[];
  stepsAr: string[];
  ingredients: GeneratedIngredient[];
};

const GeneratedRecipeSchema = z.object({
  titleEn: z.string(),
  titleAr: z.string(),
  descriptionEn: z.string(),
  descriptionAr: z.string(),
  servings: z.number(),
  stepsEn: z.array(z.string()),
  stepsAr: z.array(z.string()),
  ingredients: z
    .array(
      z.object({
        genericNameEn: z.string(),
        genericNameAr: z.string(),
        quantity: z.number().min(0),
        unitLabel: z.string(),
      }),
    )
    .min(1)
    .max(20),
});

export type RecipeSeedMessage = { role: "user" | "assistant"; content: string };

export async function generateRecipe(input: {
  locale: "en" | "ar";
  familySize: number;
  preferences: string[];
  mealType: string;
  /** Present when refining: the recipe being revised. */
  priorRecipe?: GeneratedRecipe | null;
  /** Present when refining: the refinement conversation so far (last = the new request). */
  seedMessages?: RecipeSeedMessage[];
  /** Avoid proposing these again ("new recipe" alternatives). */
  avoidTitles?: string[];
}): Promise<GeneratedRecipe> {
  const refining = !!input.priorRecipe && !!input.seedMessages?.length;

  const prompt = `You are a home-cooking assistant for Egyptian families using a grocery-delivery app.

Task: ${
    refining
      ? "REVISE the recipe below according to the customer's refinement conversation. Keep everything they did not ask to change."
      : `Propose ONE ${input.mealType} recipe an Egyptian mom can cook today.`
  }

Family size: ${input.familySize} people — scale ingredient quantities accordingly.
Customer preferences: ${input.preferences.length ? input.preferences.join(", ") : "(none)"}
${input.avoidTitles?.length ? `Do NOT propose any of these again: ${input.avoidTitles.join(" | ")}` : ""}
${
  refining
    ? `\nCurrent recipe (JSON):\n${JSON.stringify(input.priorRecipe)}\n\nRefinement conversation (last message is the new request):\n${input.seedMessages!.map((m) => `${m.role}: ${m.content}`).join("\n")}`
    : ""
}
Use online sources to ensure that the recipe is 100% accurate with detailed steps and ingredients.

Rules:
- Real Egyptian home cooking — dishes and ingredients found in local markets.
- ALL text fields in BOTH English and Egyptian Arabic (natural, not literal translation).
- Ingredients are GENERIC grocery names ("tomatoes", "طماطم") — no brands.
- Quantities in everyday market units (kg, gram, piece, bunch, pack, liter) an Egyptian grocer sells by. No cups/tablespoons for things one buys (spices in grams are fine).
- Skip pantry staples the family certainly has (salt, water). Include oil/butter/spices only when a meaningful quantity must be bought.
- 5 to 20 ingredients. Steps concise, max 10.
- servings = the family size you scaled for.`;

  return await chat({
    adapter: getAdapter(),
    messages: [{ role: "user", content: prompt }],
    outputSchema: GeneratedRecipeSchema,
  });
}

export type IngredientCandidate = {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
  /** Purchasable units for THIS item. */
  units: { id: string; code: string; nameEn: string; kind: string }[];
};

export type IngredientToMap = {
  genericNameEn: string;
  genericNameAr: string;
  quantity: number;
  unitLabel: string;
  candidates: IngredientCandidate[];
};

export type IngredientMapping = {
  matchedItemId: string | null;
  unitId: string | null;
  /** Quantity converted into the chosen unit (e.g. 500 gram → 0.5 kg). */
  mappedQuantity: number;
};

const MappingSchema = z.object({
  mappings: z.array(
    z.object({
      index: z.number(),
      matchedItemId: z.string().nullable(),
      unitId: z.string().nullable(),
      mappedQuantity: z.number().min(0),
    }),
  ),
});

/**
 * One batched call maps every ingredient to a catalog item + purchasable
 * unit. Only per-ingredient candidates are offered (never the catalog), so
 * the prompt stays bounded. Hallucinated ids are dropped in post-validation
 * — an unmapped ingredient degrades to a note line, never an error.
 */
export async function mapIngredientsToCatalog(
  ingredients: IngredientToMap[],
): Promise<IngredientMapping[]> {
  if (ingredients.length === 0) return [];

  const prompt = `You match recipe ingredients to a bilingual (Arabic/English) Egyptian grocery catalog.

For EACH ingredient below, pick the candidate catalog item that is the SAME product (or null if none is), pick the best purchasable unit FROM THAT ITEM'S OWN unit list, and convert the recipe quantity into that unit.

Ingredients:
${ingredients
  .map(
    (ing, i) => `#${i} need: ${ing.quantity} ${ing.unitLabel} of en=${JSON.stringify(ing.genericNameEn)} ar=${JSON.stringify(ing.genericNameAr)}
  candidates:${
    ing.candidates.length === 0
      ? " (none)"
      : ing.candidates
          .map(
            (c) =>
              `\n  - id=${c.id} en=${JSON.stringify(c.nameEn)} ar=${JSON.stringify(c.nameAr)} units=[${c.units.map((u) => `${u.id}:${u.code}(${u.kind})`).join(", ")}]`,
          )
          .join("")
  }`,
  )
  .join("\n")}

Rules:
- matchedItemId/unitId must come from that ingredient's own candidate list, or both null.
- Never pick a "money" kind unit.
- mappedQuantity: the amount to BUY in the chosen unit (round up to a sensible purchasable amount, e.g. 0.25 kg steps for produce, whole pieces/packs).
- Return one mapping per ingredient with its index.`;

  const parsed = await chat({
    adapter: getAdapter(),
    messages: [{ role: "user", content: prompt }],
    outputSchema: MappingSchema,
  });

  // Post-validate: ids must belong to the offered candidates (and the unit to
  // the matched item); anything else degrades to unmatched.
  return ingredients.map((ing, i) => {
    const m = parsed.mappings.find((x) => x.index === i);
    if (!m) return { matchedItemId: null, unitId: null, mappedQuantity: ing.quantity };

    const item = m.matchedItemId
      ? ing.candidates.find((c) => c.id === m.matchedItemId)
      : undefined;
    const unit =
      item && m.unitId
        ? item.units.find((u) => u.id === m.unitId && u.kind !== "money")
        : undefined;

    if (!item || !unit) {
      return { matchedItemId: null, unitId: null, mappedQuantity: ing.quantity };
    }
    return {
      matchedItemId: item.id,
      unitId: unit.id,
      mappedQuantity: m.mappedQuantity,
    };
  });
}
