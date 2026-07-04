import { TRPCError } from "@trpc/server";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import { ItemMergeSuggestionsTable } from "@workspace/db/schemas/catalog/item-merge-suggestions";
import { ItemUnitsTable } from "@workspace/db/schemas/catalog/item-units";
import { ItemsTable } from "@workspace/db/schemas/catalog/items";
import { mergeItemInto, unmergeItem } from "@workspace/integrations/catalog/merge";
import { translateItemName } from "@workspace/integrations/ai/gemini";
import { itemNameSchema } from "@workspace/validators/catalog";
import { normalizeText } from "@workspace/validators/normalize";

import { adminProcedure, createTRPCRouter } from "../../init";
import { enforceRateLimit } from "../../ratelimit";

/** Item review queue — the human end of the dedup pipeline (journey A5). */
export const adminReviewRouter = createTRPCRouter({
  queue: adminProcedure.query(async ({ ctx }) => {
    const items = await ctx.db.query.ItemsTable.findMany({
      where: and(
        eq(ItemsTable.status, "pending_review"),
        isNull(ItemsTable.deletedAt),
      ),
      with: {
        category: true,
        itemUnits: { with: { unit: true } },
      },
      orderBy: [asc(ItemsTable.createdAt)],
      limit: 50,
    });

    // One batched query for every pending item's suggestions, grouped in memory
    // (no per-item round-trip). Global order-by keeps each item's list sorted.
    const itemIds = items.map((item) => item.id);
    const suggestions = itemIds.length
      ? await ctx.db.query.ItemMergeSuggestionsTable.findMany({
          where: and(
            inArray(ItemMergeSuggestionsTable.newItemId, itemIds),
            eq(ItemMergeSuggestionsTable.status, "pending"),
          ),
          with: { candidate: true },
          orderBy: (t, { desc }) => [desc(t.similarityScore)],
        })
      : [];

    const byItem = new Map<string, typeof suggestions>();
    for (const suggestion of suggestions) {
      const list = byItem.get(suggestion.newItemId) ?? [];
      list.push(suggestion);
      byItem.set(suggestion.newItemId, list);
    }

    return items.map((item) => ({
      ...item,
      suggestions: byItem.get(item.id) ?? [],
    }));
  }),

  merge: adminProcedure
    .input(z.object({ itemId: z.uuid(), intoItemId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await mergeItemInto(
        ctx.db,
        input.itemId,
        input.intoItemId,
        ctx.session.user.id,
      );
      await ctx.db
        .update(ItemMergeSuggestionsTable)
        .set({
          status: "accepted",
          resolvedByUserId: ctx.session.user.id,
          updatedBy: ctx.session.user.id,
        })
        .where(eq(ItemMergeSuggestionsTable.newItemId, input.itemId));
      return { ok: true as const };
    }),

  approve: adminProcedure
    .input(
      z.object({
        itemId: z.uuid(),
        nameEn: itemNameSchema.optional(),
        nameAr: itemNameSchema.optional(),
        categoryId: z.uuid().optional(),
        unitId: z.uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [row] = await ctx.db
        .update(ItemsTable)
        .set({
          status: "approved",
          ...(input.nameEn
            ? { nameEn: input.nameEn, normalizedEn: normalizeText(input.nameEn) }
            : {}),
          ...(input.nameAr
            ? { nameAr: input.nameAr, normalizedAr: normalizeText(input.nameAr) }
            : {}),
          ...(input.categoryId ? { categoryId: input.categoryId } : {}),
          updatedBy: ctx.session.user.id,
        })
        .where(eq(ItemsTable.id, input.itemId))
        .returning();
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });

      if (input.unitId) {
        await ctx.db
          .update(ItemUnitsTable)
          .set({ unitId: input.unitId, updatedBy: ctx.session.user.id })
          .where(
            and(
              eq(ItemUnitsTable.itemId, input.itemId),
              eq(ItemUnitsTable.isDefault, true),
            ),
          );
      }

      await ctx.db
        .update(ItemMergeSuggestionsTable)
        .set({
          status: "rejected",
          resolvedByUserId: ctx.session.user.id,
          updatedBy: ctx.session.user.id,
        })
        .where(eq(ItemMergeSuggestionsTable.newItemId, input.itemId));
      return row;
    }),

  unmerge: adminProcedure
    .input(z.object({ itemId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      await unmergeItem(ctx.db, input.itemId, ctx.session.user.id);
      return { ok: true as const };
    }),

  /** On-demand AI fill for a missing name field (review queue + item form). */
  generateName: adminProcedure
    .input(
      z.object({
        knownName: itemNameSchema,
        knownLocale: z.enum(["en", "ar"]),
        categoryNameEn: z.string().trim().max(128).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimit(
        "admin-ai-generate-name",
        ctx.session.user.id,
        30,
        "1 h",
      );
      const result = await translateItemName(input);
      return {
        name: input.knownLocale === "en" ? result.nameAr : result.nameEn,
      };
    }),
});
