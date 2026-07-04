import { and, desc, eq, isNull, ne, or, sql } from "drizzle-orm";

import type { DbOrTx } from "@workspace/db/client";
import { ItemAliasesTable } from "@workspace/db/schemas/catalog/item-aliases";
import { ItemMergeSuggestionsTable } from "@workspace/db/schemas/catalog/item-merge-suggestions";
import { ItemUnitsTable } from "@workspace/db/schemas/catalog/item-units";
import { ItemsTable, type Item, type ItemSource } from "@workspace/db/schemas/catalog/items";
import { inngest } from "@workspace/integrations/inngest/client";
import { detectScript, normalizeText } from "@workspace/validators/normalize";

/** Dedup thresholds (docs/05 stage 2) — tune with real data. */
const SAME_ITEM_SIMILARITY = 0.85;
const CANDIDATE_SIMILARITY = 0.45;

/**
 * Core of the item-dedup pipeline (docs/05-item-dedup-pipeline.md), shared by
 * the customer-facing "can't find it, add it" flow (`itemsRouter.create`) and
 * any other caller that needs to resolve a name to a catalog item —
 * e.g. AI recipe generation auto-creating unmatched ingredients. Callers own
 * their own rate limiting and unit validation; this only does dedup + insert.
 */
export async function createOrMatchItem(
  db: DbOrTx,
  input: {
    name: string;
    categoryId: string;
    unitId: string;
    source: ItemSource;
    actorUserId: string;
  },
): Promise<{ item: Item; matched: boolean }> {
  const normalized = normalizeText(input.name);
  const script = detectScript(input.name);

  // 1. Exact match on canonical names or aliases → return existing
  const aliasHit = await db.query.ItemAliasesTable.findFirst({
    where: eq(ItemAliasesTable.normalizedAlias, normalized),
    with: { item: true },
  });
  const exact =
    aliasHit?.item ??
    (await db.query.ItemsTable.findFirst({
      where: and(
        isNull(ItemsTable.deletedAt),
        or(
          eq(ItemsTable.normalizedEn, normalized),
          eq(ItemsTable.normalizedAr, normalized),
        ),
      ),
    }));
  if (exact) {
    const canonical =
      exact.status === "merged" && exact.mergedIntoItemId
        ? await db.query.ItemsTable.findFirst({
            where: eq(ItemsTable.id, exact.mergedIntoItemId),
          })
        : exact;
    if (canonical) return { item: canonical, matched: true as const };
  }

  // 2. Fuzzy candidates via pg_trgm
  const score = sql<number>`greatest(
    coalesce(similarity(${ItemsTable.normalizedEn}, ${normalized}), 0),
    coalesce(similarity(${ItemsTable.normalizedAr}, ${normalized}), 0)
  )`;
  const candidates = await db
    .select({
      id: ItemsTable.id,
      nameEn: ItemsTable.nameEn,
      nameAr: ItemsTable.nameAr,
      similarity: score,
    })
    .from(ItemsTable)
    .where(
      and(
        isNull(ItemsTable.deletedAt),
        ne(ItemsTable.status, "merged"),
        sql`${score} >= ${CANDIDATE_SIMILARITY}`,
      ),
    )
    .orderBy(desc(score))
    .limit(5);

  const best = candidates[0];
  if (best && best.similarity >= SAME_ITEM_SIMILARITY) {
    await db
      .insert(ItemAliasesTable)
      .values({
        itemId: best.id,
        alias: input.name,
        normalizedAlias: normalized,
        locale: script,
        createdBy: input.actorUserId,
      })
      .onConflictDoNothing({ target: ItemAliasesTable.normalizedAlias });
    const item = await db.query.ItemsTable.findFirst({
      where: eq(ItemsTable.id, best.id),
    });
    return { item: item!, matched: true as const };
  }

  // 3. Insert as pending review — usable immediately
  const [item] = await db
    .insert(ItemsTable)
    .values({
      categoryId: input.categoryId,
      nameEn: script === "en" ? input.name : null,
      nameAr: script === "ar" ? input.name : null,
      normalizedEn: script === "en" ? normalized : null,
      normalizedAr: script === "ar" ? normalized : null,
      status: "pending_review",
      source: input.source,
      createdByUserId: input.actorUserId,
      createdBy: input.actorUserId,
    })
    .returning();

  if (item) {
    await db.insert(ItemUnitsTable).values({
      itemId: item.id,
      unitId: input.unitId,
      isDefault: true,
      sortOrder: 0,
      createdBy: input.actorUserId,
    });
  }

  if (item && candidates.length > 0) {
    await db.insert(ItemMergeSuggestionsTable).values(
      candidates.map((candidate) => ({
        newItemId: item.id,
        candidateItemId: candidate.id,
        similarityScore: candidate.similarity.toFixed(3),
        createdBy: input.actorUserId,
      })),
    );
  }

  if (item) {
    try {
      await inngest.send({
        name: "catalog/item.created",
        data: { itemId: item.id },
      });
    } catch (error) {
      // Inngest down/dev without dev-server: item stays pending, admin
      // queue still catches it.
      console.warn("inngest send failed:", error);
    }
  }

  return { item: item!, matched: false as const };
}
