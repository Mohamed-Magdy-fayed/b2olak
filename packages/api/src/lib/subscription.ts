import { TRPCError } from "@trpc/server";
import { and, eq, gt, lte, sql } from "drizzle-orm";

import type { Db, DbOrTx } from "@workspace/db/client";
import { RecipeCreditEntriesTable } from "@workspace/db/schemas/billing/recipe-credit-entries";
import {
  UserSubscriptionsTable,
  type UserSubscription,
} from "@workspace/db/schemas/billing/user-subscriptions";
import {
  creditsForTier,
  windowFor,
} from "@workspace/validators/subscriptions";

/**
 * Credit accounting over user_subscriptions + the recipe_credit_entries
 * ledger (wallet pattern: ledger is truth, counter updated in the same
 * transaction). All writes are race-safe conditional UPDATEs — never
 * read-then-write.
 */

/** Lazily create the free-tier row on first touch. */
export async function getOrCreateSubscription(
  db: Db,
  userId: string,
): Promise<UserSubscription> {
  const existing = await db.query.UserSubscriptionsTable.findFirst({
    where: eq(UserSubscriptionsTable.userId, userId),
  });
  if (existing) return existing;

  const now = new Date();
  const { windowStart, windowEnd } = windowFor("free", now);
  const [inserted] = await db
    .insert(UserSubscriptionsTable)
    .values({
      userId,
      creditsRemaining: creditsForTier("free"),
      windowStart,
      windowEnd,
      createdBy: userId,
    })
    .onConflictDoNothing({ target: UserSubscriptionsTable.userId })
    .returning();
  if (inserted) {
    await db.insert(RecipeCreditEntriesTable).values({
      userId,
      amount: creditsForTier("free"),
      reason: "grant_free_monthly",
      createdBy: userId,
    });
    return inserted;
  }
  // Lost a concurrent-create race — the other writer's row is there.
  const row = await db.query.UserSubscriptionsTable.findFirst({
    where: eq(UserSubscriptionsTable.userId, userId),
  });
  if (!row) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
  return row;
}

/**
 * Free tier only: start a fresh calendar-month window with a full allotment
 * once the old window lapsed. The conditional UPDATE (`windowEnd <= now`)
 * means exactly one concurrent caller wins and writes the grant ledger row.
 */
export async function rollFreeWindowIfNeeded(
  db: Db,
  userId: string,
  now = new Date(),
): Promise<void> {
  const { windowStart, windowEnd } = windowFor("free", now);
  const [rolled] = await db
    .update(UserSubscriptionsTable)
    .set({
      creditsRemaining: creditsForTier("free"),
      windowStart,
      windowEnd,
      updatedBy: userId,
    })
    .where(
      and(
        eq(UserSubscriptionsTable.userId, userId),
        eq(UserSubscriptionsTable.tier, "free"),
        lte(UserSubscriptionsTable.windowEnd, now),
      ),
    )
    .returning({ id: UserSubscriptionsTable.id });
  if (rolled) {
    await db.insert(RecipeCreditEntriesTable).values({
      userId,
      amount: creditsForTier("free"),
      reason: "grant_free_monthly",
      note: "lazy calendar-month roll",
      createdBy: userId,
    });
  }
}

/**
 * Reserve one credit before generating (reserve-then-generate). Throws
 * FORBIDDEN `recipes.creditsExhausted` when the counter is at zero — the
 * conditional decrement is the race guard.
 */
export async function reserveRecipeCredit(
  db: Db,
  userId: string,
): Promise<void> {
  await getOrCreateSubscription(db, userId);
  await rollFreeWindowIfNeeded(db, userId);

  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(UserSubscriptionsTable)
      .set({
        creditsRemaining: sql`${UserSubscriptionsTable.creditsRemaining} - 1`,
        updatedBy: userId,
      })
      .where(
        and(
          eq(UserSubscriptionsTable.userId, userId),
          gt(UserSubscriptionsTable.creditsRemaining, 0),
        ),
      )
      .returning({ id: UserSubscriptionsTable.id });
    if (!row) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "recipes.creditsExhausted",
      });
    }
    await tx.insert(RecipeCreditEntriesTable).values({
      userId,
      amount: -1,
      reason: "spend",
      createdBy: userId,
    });
  });
}

/** Compensating +1 after a failed generation — the credit nets to zero. */
export async function refundRecipeCredit(
  db: Db,
  userId: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(UserSubscriptionsTable)
      .set({
        creditsRemaining: sql`${UserSubscriptionsTable.creditsRemaining} + 1`,
        updatedBy: userId,
      })
      .where(eq(UserSubscriptionsTable.userId, userId));
    await tx.insert(RecipeCreditEntriesTable).values({
      userId,
      amount: 1,
      reason: "comp",
      note: "generation failed",
      createdBy: userId,
    });
  });
}

/** Attribute the spend ledger row to the recipe once it exists. */
export async function tagSpendWithRecipe(
  db: DbOrTx,
  userId: string,
  recipeId: string,
): Promise<void> {
  const spend = await db.query.RecipeCreditEntriesTable.findMany({
    where: and(
      eq(RecipeCreditEntriesTable.userId, userId),
      eq(RecipeCreditEntriesTable.reason, "spend"),
    ),
    orderBy: (t, { desc }) => [desc(t.createdAt)],
    limit: 1,
  });
  const latest = spend[0];
  if (latest && latest.recipeId === null) {
    await db
      .update(RecipeCreditEntriesTable)
      .set({ recipeId, updatedBy: userId })
      .where(eq(RecipeCreditEntriesTable.id, latest.id));
  }
}
