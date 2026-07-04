import { TRPCError } from "@trpc/server";
import { and, desc, eq, ilike, isNull, lt, ne, or } from "drizzle-orm";

import type { DbOrTx } from "@workspace/db/client";
import { ItemsTable } from "@workspace/db/schemas/catalog/items";
import { RecipeIngredientsTable } from "@workspace/db/schemas/recipes/recipe-ingredients";
import { RecipeMessagesTable } from "@workspace/db/schemas/recipes/recipe-messages";
import { RecipesTable, type Recipe } from "@workspace/db/schemas/recipes/recipes";
import {
  generateRecipe,
  mapIngredientsToCatalog,
  type GeneratedRecipe,
  type IngredientCandidate,
} from "@workspace/integrations/ai/recipes";
import { normalizeText } from "@workspace/validators/normalize";
import { canRecipeTransition } from "@workspace/validators/recipe-status";
import {
  recipeGenerateSchema,
  recipeGetSchema,
  recipeListSchema,
  recipeMarkOrderedSchema,
  recipeRefineSchema,
  type RecipeGenerateInput,
} from "@workspace/validators/recipes";

import { createTRPCRouter, customerProcedure } from "../init";
import { createOrMatchItem } from "../lib/create-item";
import {
  getDefaultUnitId,
  getUncategorizedCategoryId,
} from "../lib/settings";
import {
  refundRecipeCredit,
  reserveRecipeCredit,
  tagSpendWithRecipe,
} from "../lib/subscription";
import { getLimiter } from "../ratelimit";
import { attachUnits } from "./catalog";
import type { Context } from "../init";

const visibleItem = and(
  isNull(ItemsTable.deletedAt),
  ne(ItemsTable.status, "merged"),
);

/** Refine is free but not unlimited — caps total edits per recipe. */
const MAX_RECIPE_REVISIONS = 5;

/** Caps auto-created catalog items per single generate/refine call. */
const MAX_AUTO_CREATE_PER_RECIPE = 5;

/** Per-ingredient catalog candidates via the normalized bilingual search. */
async function candidatesFor(
  db: Context["db"],
  nameEn: string,
  nameAr: string,
): Promise<IngredientCandidate[]> {
  const terms = [normalizeText(nameAr), normalizeText(nameEn)].filter(Boolean);
  if (terms.length === 0) return [];

  const items = await db.query.ItemsTable.findMany({
    where: and(
      visibleItem,
      or(
        ...terms.flatMap((t) => [
          ilike(ItemsTable.normalizedEn, `%${t}%`),
          ilike(ItemsTable.normalizedAr, `%${t}%`),
        ]),
      ),
    ),
    columns: { id: true, nameEn: true, nameAr: true },
    limit: 5,
  });

  const enriched = await attachUnits(db, items);
  return enriched.map((item) => ({
    id: item.id,
    nameEn: item.nameEn,
    nameAr: item.nameAr,
    units: item.units.map((u) => ({
      id: u.id,
      code: u.code,
      nameEn: u.nameEn,
      kind: u.kind,
    })),
  }));
}

/** Generate → map → persist. Shared by `generate` and `refine`. */
async function runGeneration(
  db: Context["db"],
  userId: string,
  input: RecipeGenerateInput & {
    locale: "en" | "ar";
    priorRecipe?: GeneratedRecipe | null;
    seedMessages?: { role: "user" | "assistant"; content: string }[];
    avoidTitles?: string[];
  },
) {
  const generated = await generateRecipe({
    locale: input.locale,
    familySize: input.familySize,
    preferences: input.preferences,
    mealType: input.mealType,
    priorRecipe: input.priorRecipe,
    seedMessages: input.seedMessages,
    avoidTitles: input.avoidTitles,
  });

  const candidates = await Promise.all(
    generated.ingredients.map((ing) =>
      candidatesFor(db, ing.genericNameEn, ing.genericNameAr),
    ),
  );

  const mappings = await mapIngredientsToCatalog(
    generated.ingredients.map((ing, i) => ({
      genericNameEn: ing.genericNameEn,
      genericNameAr: ing.genericNameAr,
      quantity: ing.quantity,
      unitLabel: ing.unitLabel,
      candidates: candidates[i] ?? [],
    })),
  );

  return { generated, mappings };
}

/**
 * For ingredients Gemini couldn't map to an existing catalog item, add them
 * via the same dedup pipeline as the customer-facing "can't find it, add it"
 * flow (docs/05-item-dedup-pipeline.md) — deterministic function call, not a
 * live AI tool-calling loop. Capped per call; failures degrade gracefully to
 * "unmatched", exactly like today's silent-drop behavior.
 */
async function autoCreateUnmatchedIngredients(
  db: DbOrTx,
  userId: string,
  generated: GeneratedRecipe,
  mappings: Awaited<ReturnType<typeof runGeneration>>["mappings"],
): Promise<Awaited<ReturnType<typeof runGeneration>>["mappings"]> {
  const unmatchedIndexes = mappings
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => !m?.matchedItemId || !m.unitId)
    .slice(0, MAX_AUTO_CREATE_PER_RECIPE)
    .map(({ i }) => i);
  if (unmatchedIndexes.length === 0) return mappings;

  const [categoryId, unitId] = await Promise.all([
    getUncategorizedCategoryId(db),
    getDefaultUnitId(db),
  ]);

  const next = [...mappings];
  for (const i of unmatchedIndexes) {
    const ing = generated.ingredients[i];
    if (!ing) continue;
    try {
      const { item } = await createOrMatchItem(db, {
        name: ing.genericNameEn || ing.genericNameAr,
        categoryId,
        unitId,
        source: "ai_recipe",
        actorUserId: userId,
      });
      next[i] = {
        ...next[i],
        matchedItemId: item.id,
        unitId,
        mappedQuantity: ing.quantity,
      };
    } catch (error) {
      console.warn("recipe ingredient auto-create failed:", error);
    }
  }
  return next;
}

async function insertIngredients(
  db: DbOrTx,
  recipeId: string,
  userId: string,
  generated: GeneratedRecipe,
  mappings: Awaited<ReturnType<typeof runGeneration>>["mappings"],
) {
  const resolved = await autoCreateUnmatchedIngredients(
    db,
    userId,
    generated,
    mappings,
  );
  await db.insert(RecipeIngredientsTable).values(
    generated.ingredients.map((ing, i) => {
      const mapping = resolved[i];
      const matched = !!mapping?.matchedItemId && !!mapping.unitId;
      return {
        recipeId,
        genericNameEn: ing.genericNameEn,
        genericNameAr: ing.genericNameAr,
        quantity: String(matched ? mapping.mappedQuantity : ing.quantity),
        unitLabel: ing.unitLabel,
        itemId: matched ? mapping.matchedItemId : null,
        unitId: matched ? mapping.unitId : null,
        matchStatus: matched ? ("matched" as const) : ("unmatched" as const),
        sortOrder: i,
        createdBy: userId,
      };
    }),
  );
}

/** Full recipe DTO with cart-ready item + unit enrichment. */
async function recipeDto(db: Context["db"], recipe: Recipe) {
  const [ingredients, messages] = await Promise.all([
    db.query.RecipeIngredientsTable.findMany({
      where: eq(RecipeIngredientsTable.recipeId, recipe.id),
      orderBy: [RecipeIngredientsTable.sortOrder],
      with: {
        item: {
          columns: { id: true, nameEn: true, nameAr: true, imageUrl: true },
        },
        unit: { columns: { id: true, code: true } },
      },
    }),
    db.query.RecipeMessagesTable.findMany({
      where: eq(RecipeMessagesTable.recipeId, recipe.id),
      orderBy: [RecipeMessagesTable.createdAt],
    }),
  ]);

  const matchedItems = ingredients
    .filter((ing) => ing.item)
    .map((ing) => ({ id: ing.item!.id }));
  const enriched = await attachUnits(db, matchedItems);
  const unitsByItem = new Map(enriched.map((e) => [e.id, e]));

  return {
    id: recipe.id,
    status: recipe.status,
    revision: recipe.revision,
    titleEn: recipe.titleEn,
    titleAr: recipe.titleAr,
    descriptionEn: recipe.descriptionEn,
    descriptionAr: recipe.descriptionAr,
    servings: recipe.servings,
    mealType: recipe.mealType,
    stepsEn: recipe.stepsEn ?? [],
    stepsAr: recipe.stepsAr ?? [],
    orderId: recipe.orderId,
    createdAt: recipe.createdAt,
    ingredients: ingredients.map((ing) => ({
      id: ing.id,
      genericNameEn: ing.genericNameEn,
      genericNameAr: ing.genericNameAr,
      quantity: Number(ing.quantity),
      unitLabel: ing.unitLabel,
      matchStatus: ing.matchStatus,
      unitId: ing.unitId,
      item: ing.item
        ? {
            id: ing.item.id,
            nameEn: ing.item.nameEn,
            nameAr: ing.item.nameAr,
            imageUrl: ing.item.imageUrl,
            units: unitsByItem.get(ing.item.id)?.units ?? [],
            defaultUnit: unitsByItem.get(ing.item.id)?.defaultUnit ?? null,
          }
        : null,
    })),
    messages: messages.map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt,
    })),
  };
}

async function ownedRecipe(db: Context["db"], recipeId: string, userId: string) {
  const recipe = await db.query.RecipesTable.findFirst({
    where: and(
      eq(RecipesTable.id, recipeId),
      eq(RecipesTable.userId, userId),
      isNull(RecipesTable.deletedAt),
    ),
  });
  if (!recipe) throw new TRPCError({ code: "NOT_FOUND" });
  return recipe;
}

function toGeneratedRecipe(
  recipe: Recipe,
  ingredients: { genericNameEn: string; genericNameAr: string; quantity: string; unitLabel: string | null }[],
): GeneratedRecipe {
  return {
    titleEn: recipe.titleEn,
    titleAr: recipe.titleAr,
    descriptionEn: recipe.descriptionEn ?? "",
    descriptionAr: recipe.descriptionAr ?? "",
    servings: recipe.servings ?? 4,
    stepsEn: recipe.stepsEn ?? [],
    stepsAr: recipe.stepsAr ?? [],
    ingredients: ingredients.map((ing) => ({
      genericNameEn: ing.genericNameEn,
      genericNameAr: ing.genericNameAr,
      quantity: Number(ing.quantity),
      unitLabel: ing.unitLabel ?? "",
    })),
  };
}

export const recipesRouter = createTRPCRouter({
  /**
   * Generate a NEW recipe — consumes one credit (reserved up front; a
   * compensating ledger row refunds it if generation throws). Synchronous:
   * two flash calls ≈ 6–15s, within route limits.
   */
  generate: customerProcedure
    .input(recipeGenerateSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;

      const limiter =
        process.env.UPSTASH_REDIS_REST_URL || process.env.NODE_ENV === "production"
          ? getLimiter("recipes-generate", 10, "1 h")
          : null;
      const rl = await (limiter?.limit(userId) ?? Promise.resolve({ success: true }));
      if (!rl.success) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "errors.tooManyRequests" });
      }

      await reserveRecipeCredit(ctx.db, userId);

      try {
        // Avoid re-proposing today's earlier suggestions.
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const recent = await ctx.db.query.RecipesTable.findMany({
          where: and(
            eq(RecipesTable.userId, userId),
            isNull(RecipesTable.deletedAt),
          ),
          orderBy: [desc(RecipesTable.createdAt)],
          columns: { titleEn: true, createdAt: true },
          limit: 5,
        });

        const { generated, mappings } = await runGeneration(ctx.db, userId, {
          ...input,
          locale: ctx.locale === "ar" ? "ar" : "en",
          avoidTitles: recent
            .filter((r) => r.createdAt >= today)
            .map((r) => r.titleEn),
        });

        const recipe = await ctx.db.transaction(async (tx) => {
          const [inserted] = await tx
            .insert(RecipesTable)
            .values({
              userId,
              titleEn: generated.titleEn,
              titleAr: generated.titleAr,
              descriptionEn: generated.descriptionEn,
              descriptionAr: generated.descriptionAr,
              servings: generated.servings,
              mealType: input.mealType,
              stepsEn: generated.stepsEn,
              stepsAr: generated.stepsAr,
              prefsSnapshot: {
                familySize: input.familySize,
                preferences: input.preferences,
                mealType: input.mealType,
              },
              createdBy: userId,
            })
            .returning();
          if (!inserted) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

          // Everything below must land atomically with the recipe row: a
          // recipe with no purchasable ingredients is worthless to the
          // customer, so any failure here rolls the whole insert back
          // instead of leaving a title-only orphan (see incident where two
          // failed attempts still showed up in the recipe list).
          await insertIngredients(tx, inserted.id, userId, generated, mappings);
          await tagSpendWithRecipe(tx, userId, inserted.id);

          return inserted;
        });

        return recipeDto(ctx.db, recipe);
      } catch (error) {
        await refundRecipeCredit(ctx.db, userId);
        throw error instanceof TRPCError
          ? error
          : new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: "recipes.generationFailed",
            });
      }
    }),

  /**
   * Refine the SAME recipe via chat — free, no credit. Overwrites the row
   * (revision++) and replaces its ingredient lines.
   */
  refine: customerProcedure
    .input(recipeRefineSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const recipe = await ownedRecipe(ctx.db, input.recipeId, userId);
      if (recipe.status === "ordered") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "recipes.alreadyOrdered" });
      }
      if (recipe.revision >= MAX_RECIPE_REVISIONS) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "recipes.refineLimitReached" });
      }

      const limiter =
        process.env.UPSTASH_REDIS_REST_URL || process.env.NODE_ENV === "production"
          ? getLimiter("recipes-refine", 20, "1 h")
          : null;
      const rl = await (limiter?.limit(userId) ?? Promise.resolve({ success: true }));
      if (!rl.success) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "errors.tooManyRequests" });
      }

      const [priorIngredients, priorMessages] = await Promise.all([
        ctx.db.query.RecipeIngredientsTable.findMany({
          where: eq(RecipeIngredientsTable.recipeId, recipe.id),
          orderBy: [RecipeIngredientsTable.sortOrder],
        }),
        ctx.db.query.RecipeMessagesTable.findMany({
          where: eq(RecipeMessagesTable.recipeId, recipe.id),
          orderBy: [RecipeMessagesTable.createdAt],
        }),
      ]);

      await ctx.db.insert(RecipeMessagesTable).values({
        recipeId: recipe.id,
        role: "user",
        content: input.message,
        createdBy: userId,
      });

      const prefs = recipe.prefsSnapshot;
      const { generated, mappings } = await runGeneration(ctx.db, userId, {
        familySize: prefs?.familySize ?? recipe.servings ?? 4,
        preferences: prefs?.preferences ?? [],
        mealType: (prefs?.mealType ?? recipe.mealType ?? "dinner") as never,
        locale: ctx.locale === "ar" ? "ar" : "en",
        priorRecipe: toGeneratedRecipe(recipe, priorIngredients),
        seedMessages: [
          ...priorMessages.map((m) => ({ role: m.role, content: m.content })),
          { role: "user" as const, content: input.message },
        ],
      });

      // Replacing the ingredient set must be atomic with the recipe update:
      // if re-insert fails after the old rows are deleted, we'd otherwise
      // leave the recipe with a new title/description but zero purchasable
      // ingredients.
      const updated = await ctx.db.transaction(async (tx) => {
        const [row] = await tx
          .update(RecipesTable)
          .set({
            titleEn: generated.titleEn,
            titleAr: generated.titleAr,
            descriptionEn: generated.descriptionEn,
            descriptionAr: generated.descriptionAr,
            servings: generated.servings,
            stepsEn: generated.stepsEn,
            stepsAr: generated.stepsAr,
            revision: recipe.revision + 1,
            updatedBy: userId,
          })
          .where(eq(RecipesTable.id, recipe.id))
          .returning();
        if (!row) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        await tx
          .delete(RecipeIngredientsTable)
          .where(eq(RecipeIngredientsTable.recipeId, recipe.id));
        await insertIngredients(tx, recipe.id, userId, generated, mappings);

        return row;
      });

      await ctx.db.insert(RecipeMessagesTable).values({
        recipeId: recipe.id,
        role: "assistant",
        content:
          ctx.locale === "ar"
            ? `عدّلت الوصفة: ${generated.titleAr}`
            : `Updated the recipe: ${generated.titleEn}`,
        createdBy: userId,
      });

      return recipeDto(ctx.db, updated);
    }),

  get: customerProcedure.input(recipeGetSchema).query(async ({ ctx, input }) => {
    const recipe = await ownedRecipe(ctx.db, input.recipeId, ctx.session.user.id);
    return recipeDto(ctx.db, recipe);
  }),

  /** "My recipes" history — cursor = createdAt ISO string of the last row. */
  list: customerProcedure.input(recipeListSchema).query(async ({ ctx, input }) => {
    const userId = ctx.session.user.id;
    const rows = await ctx.db.query.RecipesTable.findMany({
      where: and(
        eq(RecipesTable.userId, userId),
        isNull(RecipesTable.deletedAt),
        input.cursor ? lt(RecipesTable.createdAt, new Date(input.cursor)) : undefined,
      ),
      orderBy: [desc(RecipesTable.createdAt)],
      limit: input.limit + 1,
    });

    const hasMore = rows.length > input.limit;
    const page = hasMore ? rows.slice(0, input.limit) : rows;
    return {
      recipes: page.map((r) => ({
        id: r.id,
        status: r.status,
        titleEn: r.titleEn,
        titleAr: r.titleAr,
        servings: r.servings,
        mealType: r.mealType,
        createdAt: r.createdAt,
      })),
      nextCursor: hasMore ? page[page.length - 1]!.createdAt.toISOString() : null,
    };
  }),

  /** Marks the recipe accepted when its lines are added to the cart. */
  accept: customerProcedure
    .input(recipeGetSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const recipe = await ownedRecipe(ctx.db, input.recipeId, userId);
      if (!canRecipeTransition(recipe.status, "accepted")) {
        return { ok: true };
      }
      await ctx.db
        .update(RecipesTable)
        .set({ status: "accepted", updatedBy: userId })
        .where(eq(RecipesTable.id, recipe.id));
      return { ok: true };
    }),

  /** Best-effort tag after orders.place — links the recipe to its order. */
  markOrdered: customerProcedure
    .input(recipeMarkOrderedSchema)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      const recipe = await ownedRecipe(ctx.db, input.recipeId, userId);
      if (!canRecipeTransition(recipe.status, "ordered")) {
        return { ok: true };
      }
      await ctx.db
        .update(RecipesTable)
        .set({ status: "ordered", orderId: input.orderId, updatedBy: userId })
        .where(eq(RecipesTable.id, recipe.id));
      return { ok: true };
    }),
});
