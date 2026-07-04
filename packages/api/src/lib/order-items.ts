import { TRPCError } from "@trpc/server";
import { and, eq, inArray, isNull } from "drizzle-orm";

import type { Db } from "@workspace/db/client";
import { type Item, ItemsTable } from "@workspace/db/schemas/catalog/items";
import { ItemUnitsTable } from "@workspace/db/schemas/catalog/item-units";
import { UnitsTable } from "@workspace/db/schemas/catalog/units";
import type { UnitKind } from "@workspace/validators/units";

/** Resolve merged items to their canonical target (follows one merge hop). */
export async function resolveItemIds(
  db: Db,
  itemIds: string[],
): Promise<Map<string, Item>> {
  const items = await db.query.ItemsTable.findMany({
    where: and(inArray(ItemsTable.id, itemIds), isNull(ItemsTable.deletedAt)),
  });

  const mergedTargetIds = items
    .filter((i) => i.status === "merged" && i.mergedIntoItemId)
    .map((i) => i.mergedIntoItemId!);

  const targets =
    mergedTargetIds.length > 0
      ? await db.query.ItemsTable.findMany({
          where: inArray(ItemsTable.id, mergedTargetIds),
        })
      : [];
  const targetMap = new Map(targets.map((t) => [t.id, t]));

  const map = new Map(items.map((item) => [item.id, item]));
  for (const item of items) {
    if (item.status === "merged" && item.mergedIntoItemId) {
      const target = targetMap.get(item.mergedIntoItemId);
      if (target) map.set(item.id, target);
    }
  }
  return map;
}

export type ResolvedOrderLine = {
  itemId: string;
  unitId: string;
  item: Item;
  unitCode: string;
  unitKind: UnitKind;
};

/**
 * Resolve + validate a batch of (itemId, unitId) lines — shared by `place`
 * and the order-editing mutations. A unit may only be ordered if it is
 * linked to the (canonical) item, EXCEPT money-kind units ("EGP worth"),
 * which are offered on every item and so are allowed globally.
 *
 * Returns one resolved entry per input line, in the same order — a plain
 * array (not keyed by itemId) since a batch may legitimately contain two
 * lines for the same item in different units.
 */
export async function resolveOrderLines(
  db: Db,
  lines: { itemId: string; unitId: string }[],
): Promise<ResolvedOrderLine[]> {
  const itemMap = await resolveItemIds(
    db,
    lines.map((line) => line.itemId),
  );
  for (const line of lines) {
    if (!itemMap.has(line.itemId)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "orders.itemNotFound" });
    }
  }

  const canonicalIds = [...new Set([...itemMap.values()].map((item) => item.id))];
  const [links, moneyUnits] = await Promise.all([
    db.query.ItemUnitsTable.findMany({
      where: inArray(ItemUnitsTable.itemId, canonicalIds),
      with: { unit: { columns: { code: true, kind: true } } },
    }),
    db.query.UnitsTable.findMany({
      where: and(
        eq(UnitsTable.kind, "money"),
        eq(UnitsTable.isActive, true),
        isNull(UnitsTable.deletedAt),
      ),
      columns: { id: true, code: true, kind: true },
    }),
  ]);
  const unitInfoByKey = new Map(
    links.map((link) => [
      `${link.itemId}:${link.unitId}`,
      { code: link.unit.code, kind: link.unit.kind as UnitKind },
    ]),
  );
  const moneyUnitById = new Map(
    moneyUnits.map((u) => [u.id, { code: u.code, kind: u.kind as UnitKind }]),
  );

  return lines.map((line) => {
    const item = itemMap.get(line.itemId)!;
    const info =
      unitInfoByKey.get(`${item.id}:${line.unitId}`) ?? moneyUnitById.get(line.unitId);
    if (!info) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "orders.unitNotAllowed" });
    }
    return { itemId: line.itemId, unitId: line.unitId, item, unitCode: info.code, unitKind: info.kind };
  });
}
