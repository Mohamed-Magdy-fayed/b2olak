import { and, eq, isNull } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { UnitsTable } from "@workspace/db/schemas/catalog/units";
import { itemNameSchema } from "@workspace/validators/catalog";

import { createTRPCRouter, customerProcedure } from "../init";
import { createOrMatchItem } from "../lib/create-item";
import { enforceRateLimit } from "../ratelimit";

export const itemsRouter = createTRPCRouter({
  /**
   * "Can't find it? Add it" (journey C4). New items are immediately usable;
   * normalization + trgm + an async AI judge keep the catalog deduped
   * (dedup core lives in `../lib/create-item`, shared with AI recipe
   * ingredient auto-creation).
   */
  create: customerProcedure
    .input(
      z.object({
        name: itemNameSchema,
        categoryId: z.uuid(),
        unitId: z.uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await enforceRateLimit("item-create", ctx.session.user.id, 10, "1 h");

      // Validate the chosen unit exists and is active before linking it.
      const unit = await ctx.db.query.UnitsTable.findFirst({
        where: and(
          eq(UnitsTable.id, input.unitId),
          eq(UnitsTable.isActive, true),
          isNull(UnitsTable.deletedAt),
        ),
        columns: { id: true },
      });
      if (!unit) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "validation.unitNotFound",
        });
      }

      return createOrMatchItem(ctx.db, {
        name: input.name,
        categoryId: input.categoryId,
        unitId: input.unitId,
        source: "customer",
        actorUserId: ctx.session.user.id,
      });
    }),
});
