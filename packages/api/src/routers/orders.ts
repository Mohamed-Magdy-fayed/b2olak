import { TRPCError } from "@trpc/server";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";

import { UsersTable } from "@workspace/db/schemas/auth/users";
import { AddressesTable } from "@workspace/db/schemas/orders/addresses";
import { ItemPriceStatsTable } from "@workspace/db/schemas/catalog/item-price-stats";
import { ItemUnitsTable } from "@workspace/db/schemas/catalog/item-units";
import { UnitsTable } from "@workspace/db/schemas/catalog/units";
import { inngest } from "@workspace/integrations/inngest/client";
import { getDeliveryFeeEgp } from "../lib/settings";
import { applyTransition } from "../lib/order-transitions";
import { resolveOrderLines } from "../lib/order-items";
import { OrderItemsTable } from "@workspace/db/schemas/orders/order-items";
import { OrderStatusEventsTable } from "@workspace/db/schemas/orders/order-status-events";
import { OrdersTable } from "@workspace/db/schemas/orders/orders";
import {
  canCustomerEditDuringShopping,
  canCustomerEditItems,
  canTransition,
  CUSTOMER_EDITABLE_STATUSES,
  type OrderStatus,
} from "@workspace/validators/order-status";
import {
  addItemSchema,
  cancelOrderSchema,
  placeOrderSchema,
  removeItemSchema,
  submitShoppingEditsSchema,
  swapItemSchema,
  updateItemQtySchema,
} from "@workspace/validators/orders";

import {
  createTRPCRouter,
  customerProcedure,
  protectedProcedure,
} from "../init";
import { getLimiter } from "../ratelimit";

type EditScope = "full" | "shoppingEdit" | "none";

/**
 * "full" (placed/assigned, pre-shopping): any line, no restrictions.
 * "shoppingEdit" (driver opened the window mid-shopping): same add/remove/
 * replace operations, but callers additionally restrict to `pending`/
 * `unavailable` lines — a `found`/`substituted` line means the driver already
 * paid for it in-store, so it stays locked.
 */
function editScopeFor(order: { status: OrderStatus; editUnlockedAt: Date | null }): EditScope {
  if (canCustomerEditItems(order.status)) return "full";
  if (canCustomerEditDuringShopping(order.status, order.editUnlockedAt)) return "shoppingEdit";
  return "none";
}

async function countOrderItems(db: Parameters<typeof applyTransition>[0], orderId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(OrderItemsTable)
    .where(eq(OrderItemsTable.orderId, orderId));
  return row?.count ?? 0;
}

/** Load an order scoped to its owning customer, or throw NOT_FOUND. */
async function ownedOrderForEdit(
  db: Parameters<typeof applyTransition>[0],
  orderId: string,
  customerId: string,
) {
  const order = await db.query.OrdersTable.findFirst({
    where: and(
      eq(OrdersTable.id, orderId),
      eq(OrdersTable.customerId, customerId),
      isNull(OrdersTable.deletedAt),
    ),
  });
  if (!order) throw new TRPCError({ code: "NOT_FOUND" });
  return order;
}

export const ordersRouter = createTRPCRouter({
  place: customerProcedure
    .input(placeOrderSchema)
    .mutation(async ({ ctx, input }) => {
      // Run rate-limit check in parallel with the first DB round-trip.
      // Rate-limited requests are rare; the wasted DB work is negligible.
      const rlLimiter =
        process.env.UPSTASH_REDIS_REST_URL || process.env.NODE_ENV === "production"
          ? getLimiter("order-place", 5, "1 h")
          : null;

      // Scam prevention: only phone-verified accounts may place orders.
      // OTP sign-ins are verified by definition; OAuth-created accounts must
      // link a phone first (auth.requestPhoneLink/confirmPhoneLink).
      const [rl, placer, address] = await Promise.all([
        rlLimiter?.limit(ctx.session.user.id) ?? Promise.resolve({ success: true }),
        ctx.db.query.UsersTable.findFirst({
          where: and(
            eq(UsersTable.id, ctx.session.user.id),
            isNull(UsersTable.deletedAt),
          ),
          columns: { phoneVerifiedAt: true },
        }),
        ctx.db.query.AddressesTable.findFirst({
          where: and(
            eq(AddressesTable.id, input.addressId),
            eq(AddressesTable.userId, ctx.session.user.id),
            isNull(AddressesTable.deletedAt),
          ),
        }),
      ]);
      if (!rl.success) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "errors.tooManyRequests" });
      }
      if (!placer?.phoneVerifiedAt) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "auth.phoneVerificationRequired",
        });
      }
      if (!address) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.addressNotFound" });
      }

      const [resolvedLines, deliveryFee] = await Promise.all([
        resolveOrderLines(ctx.db, input.items),
        getDeliveryFeeEgp(ctx.db),
      ]);

      const result = await ctx.db.transaction(async (tx) => {
        const [order] = await tx
          .insert(OrdersTable)
          .values({
            customerId: ctx.session.user.id,
            status: "placed",
            city: address.city,
            area: address.area,
            street: address.street,
            building: address.building,
            floor: address.floor,
            apartment: address.apartment,
            landmark: address.landmark,
            contactPhone: address.contactPhone,
            lat: address.lat,
            lng: address.lng,
            deliveryFee: deliveryFee.toFixed(2),
            customerNote: input.note,
            createdBy: ctx.session.user.id,
          })
          .returning();
        if (!order) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

        await tx.insert(OrderItemsTable).values(
          resolvedLines.map((line, i) => ({
            orderId: order.id,
            itemId: line.item.id,
            nameSnapshotEn: line.item.nameEn,
            nameSnapshotAr: line.item.nameAr,
            qty: String(input.items[i]!.qty),
            unit: line.unitCode,
            unitKind: line.unitKind,
            customerNote: input.items[i]!.note,
            createdBy: ctx.session.user.id,
          })),
        );

        await tx.insert(OrderStatusEventsTable).values({
          orderId: order.id,
          fromStatus: null,
          toStatus: "placed",
          actorUserId: ctx.session.user.id,
          actorRole: "customer",
          createdBy: ctx.session.user.id,
        });

        return order;
      });

      const placedEventId = `order:${result.id}:null:placed`;
      console.info(`[order:place] emit event=${placedEventId} order=${result.id}`);
      await Promise.all([
        inngest.send({
          id: placedEventId,
          name: "order/status.changed",
          data: { orderId: result.id, fromStatus: null, toStatus: "placed" },
        }),
        inngest.send({
          name: "order/placed",
          data: {
            orderId: result.id,
            userId: ctx.session.user.id,
            value: Number(deliveryFee),
            currency: "EGP",
          },
        }),
      ]).catch(() => {
        // notifications are best-effort
      });

      return { orderId: result.id, orderNumber: result.orderNumber };
    }),

  mine: customerProcedure
    .input(z.object({ cursor: z.number().int().min(0).default(0) }).optional())
    .query(async ({ ctx, input }) => {
      const orders = await ctx.db.query.OrdersTable.findMany({
        where: and(
          eq(OrdersTable.customerId, ctx.session.user.id),
          isNull(OrdersTable.deletedAt),
        ),
        with: { items: true },
        orderBy: [desc(OrdersTable.createdAt)],
        offset: input?.cursor ?? 0,
        limit: 21,
      });
      const hasMore = orders.length > 20;
      return {
        orders: hasMore ? orders.slice(0, 20) : orders,
        nextCursor: hasMore ? (input?.cursor ?? 0) + 20 : null,
      };
    }),

  /**
   * The customer's most recent still-editable order (placed/assigned), if
   * any — lets the catalog-browsing add-to-cart sheet offer "add to that
   * order instead" without every screen having to know order state.
   */
  myEditableOrder: customerProcedure.query(async ({ ctx }) => {
    const order = await ctx.db.query.OrdersTable.findFirst({
      where: and(
        eq(OrdersTable.customerId, ctx.session.user.id),
        inArray(OrdersTable.status, CUSTOMER_EDITABLE_STATUSES),
        isNull(OrdersTable.deletedAt),
      ),
      orderBy: [desc(OrdersTable.createdAt)],
      columns: { id: true, orderNumber: true },
    });
    return order ?? null;
  }),

  byId: protectedProcedure
    .input(z.object({ orderId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const order = await ctx.db.query.OrdersTable.findFirst({
        where: and(eq(OrdersTable.id, input.orderId), isNull(OrdersTable.deletedAt)),
        with: {
          items: true,
          statusEvents: true,
          driver: {
            columns: { id: true, name: true, phone: true },
            with: { driverProfile: { columns: { vehiclePlate: true } } },
          },
        },
      });
      if (!order) throw new TRPCError({ code: "NOT_FOUND" });

      const user = ctx.session.user;
      const allowed =
        user.role === "admin" ||
        (user.role === "customer" && order.customerId === user.id) ||
        (user.role === "driver" && order.driverId === user.id);
      if (!allowed) throw new TRPCError({ code: "FORBIDDEN" });

      // Attach the market-price average per line (itemId + snapshot unit code):
      // the customer's rough estimate and the driver's price sanity-check both
      // read this. Null when there's no data for that item/unit.
      const itemIds = [...new Set(order.items.map((line) => line.itemId))];
      const stats = itemIds.length
        ? await ctx.db.query.ItemPriceStatsTable.findMany({
            where: inArray(ItemPriceStatsTable.itemId, itemIds),
            columns: {
              itemId: true,
              unit: true,
              avgPrice: true,
              sampleCount: true,
            },
          })
        : [];
      const statByKey = new Map(
        stats.map((s) => [
          `${s.itemId}::${s.unit}`,
          {
            avgPrice: s.avgPrice != null ? Number(s.avgPrice) : null,
            sampleCount: s.sampleCount,
          },
        ]),
      );

      // The assigned driver's name + phone ride along so the customer can
      // reach them during an active delivery.
      return {
        ...order,
        items: order.items.map((line) => {
          const stat = statByKey.get(`${line.itemId}::${line.unit}`);
          return {
            ...line,
            marketAvgPrice: stat?.avgPrice ?? null,
            marketSampleCount: stat?.sampleCount ?? 0,
          };
        }),
      };
    }),

  /**
   * Allowed unit codes per line for an order the customer may still edit.
   * Returns `{}` once the order has left the editable window, so the UI hides
   * the unit picker. Codes map to i18n keys (`units.<code>`).
   */
  lineUnitOptions: customerProcedure
    .input(z.object({ orderId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const order = await ctx.db.query.OrdersTable.findFirst({
        where: and(
          eq(OrdersTable.id, input.orderId),
          eq(OrdersTable.customerId, ctx.session.user.id),
          isNull(OrdersTable.deletedAt),
        ),
        with: { items: { columns: { id: true, itemId: true } } },
      });
      if (!order) throw new TRPCError({ code: "NOT_FOUND" });
      if (!canCustomerEditItems(order.status)) return {};

      const itemIds = [...new Set(order.items.map((line) => line.itemId))];
      const [links, moneyUnits] = await Promise.all([
        ctx.db.query.ItemUnitsTable.findMany({
          where: inArray(ItemUnitsTable.itemId, itemIds),
          with: { unit: { columns: { code: true } } },
          orderBy: (t, { asc }) => [asc(t.sortOrder)],
        }),
        ctx.db.query.UnitsTable.findMany({
          where: and(
            eq(UnitsTable.kind, "money"),
            eq(UnitsTable.isActive, true),
            isNull(UnitsTable.deletedAt),
          ),
          columns: { code: true },
        }),
      ]);
      const moneyCodes = moneyUnits.map((u) => u.code);
      const codesByItem = new Map<string, string[]>();
      for (const link of links) {
        const list = codesByItem.get(link.itemId) ?? [];
        list.push(link.unit.code);
        codesByItem.set(link.itemId, list);
      }

      // Money units ("EGP worth") are orderable on every item — always allowed.
      const result: Record<string, string[]> = {};
      for (const line of order.items) {
        result[line.id] = [...(codesByItem.get(line.itemId) ?? []), ...moneyCodes];
      }
      return result;
    }),

  /**
   * Change a line's unit of measure while the order is still customer-editable
   * (before the driver starts shopping). The new unit must be an allowed unit
   * for that line's item; `unit` is the unit `code` snapshot.
   */
  updateLineUnit: customerProcedure
    .input(
      z.object({
        orderId: z.uuid(),
        orderItemId: z.uuid(),
        unit: z.string().min(1).max(32),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const order = await ctx.db.query.OrdersTable.findFirst({
        where: and(
          eq(OrdersTable.id, input.orderId),
          eq(OrdersTable.customerId, ctx.session.user.id),
          isNull(OrdersTable.deletedAt),
        ),
      });
      if (!order) throw new TRPCError({ code: "NOT_FOUND" });
      if (!canCustomerEditItems(order.status)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "orders.itemsLocked",
        });
      }

      const line = await ctx.db.query.OrderItemsTable.findFirst({
        where: and(
          eq(OrderItemsTable.id, input.orderItemId),
          eq(OrderItemsTable.orderId, order.id),
        ),
        columns: { id: true, itemId: true },
      });
      if (!line) throw new TRPCError({ code: "NOT_FOUND" });

      // The chosen unit must be linked to this line's item, OR be an active
      // money unit ("EGP worth", offered on every item). Capture its kind so
      // the order line's snapshot stays consistent with the new unit.
      const links = await ctx.db.query.ItemUnitsTable.findMany({
        where: eq(ItemUnitsTable.itemId, line.itemId),
        with: { unit: { columns: { code: true, kind: true } } },
      });
      const linked = links.find((link) => link.unit.code === input.unit);
      const moneyUnit = linked
        ? null
        : await ctx.db.query.UnitsTable.findFirst({
            where: and(
              eq(UnitsTable.code, input.unit),
              eq(UnitsTable.kind, "money"),
              eq(UnitsTable.isActive, true),
              isNull(UnitsTable.deletedAt),
            ),
            columns: { kind: true },
          });
      const kind = linked?.unit.kind ?? moneyUnit?.kind;
      if (!kind) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "orders.unitNotAllowed",
        });
      }

      await ctx.db
        .update(OrderItemsTable)
        .set({ unit: input.unit, unitKind: kind, updatedBy: ctx.session.user.id })
        .where(eq(OrderItemsTable.id, line.id));

      return { ok: true as const };
    }),

  /**
   * Returns order items enriched with full current unit data so the mobile
   * client can repopulate the cart in one tap ("Order Again"). Skips items
   * that were marked unavailable by the driver.
   */
  reorderData: customerProcedure
    .input(z.object({ orderId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const order = await ctx.db.query.OrdersTable.findFirst({
        where: and(
          eq(OrdersTable.id, input.orderId),
          eq(OrdersTable.customerId, ctx.session.user.id),
          isNull(OrdersTable.deletedAt),
        ),
        with: {
          items: {
            where: ne(OrderItemsTable.status, "unavailable"),
          },
        },
      });
      if (!order) throw new TRPCError({ code: "NOT_FOUND" });

      const itemIds = [...new Set(order.items.map((l) => l.itemId))];
      if (itemIds.length === 0) return [];

      const [links, moneyUnits] = await Promise.all([
        ctx.db.query.ItemUnitsTable.findMany({
          where: inArray(ItemUnitsTable.itemId, itemIds),
          with: {
            unit: {
              columns: { id: true, code: true, nameEn: true, nameAr: true, kind: true },
            },
          },
          orderBy: (t, { asc }) => [asc(t.sortOrder)],
        }),
        ctx.db.query.UnitsTable.findMany({
          where: and(
            eq(UnitsTable.kind, "money"),
            eq(UnitsTable.isActive, true),
            isNull(UnitsTable.deletedAt),
          ),
          columns: { id: true, code: true, nameEn: true, nameAr: true, kind: true },
        }),
      ]);

      // Build itemId → CartUnit[] (item-specific units + money units appended)
      const unitsByItem = new Map<string, { id: string; code: string; nameEn: string; nameAr: string; kind: string }[]>();
      for (const link of links) {
        const list = unitsByItem.get(link.itemId) ?? [];
        list.push(link.unit);
        unitsByItem.set(link.itemId, list);
      }

      return order.items.map((line) => {
        const itemUnits = [...(unitsByItem.get(line.itemId) ?? []), ...moneyUnits];
        const selectedUnit = itemUnits.find((u) => u.code === line.unit);
        return {
          itemId: line.itemId,
          nameEn: line.nameSnapshotEn,
          nameAr: line.nameSnapshotAr,
          qty: Number(line.qty),
          selectedUnitId: selectedUnit?.id ?? "",
          units: itemUnits,
          customerNote: line.customerNote ?? undefined,
        };
      });
    }),

  cancel: customerProcedure
    .input(cancelOrderSchema)
    .mutation(async ({ ctx, input }) => {
      const order = await ctx.db.query.OrdersTable.findFirst({
        where: and(
          eq(OrdersTable.id, input.orderId),
          eq(OrdersTable.customerId, ctx.session.user.id),
          isNull(OrdersTable.deletedAt),
        ),
      });
      if (!order) throw new TRPCError({ code: "NOT_FOUND" });
      if (!canTransition(order.status, "cancelled", "customer")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.cannotCancel" });
      }

      await applyTransition(
        ctx.db,
        order,
        "cancelled",
        { id: ctx.session.user.id, role: "customer" },
        {
          note: input.reason,
          extra: { cancelledBy: "customer", cancelReason: input.reason },
        },
      );

      return { ok: true as const };
    }),

  /**
   * Add a line to an order that's still editable (full scope, or a
   * driver-granted shopping-edit window). If the item is already on the
   * order, its qty/unit/note are updated in place instead — mirrors the
   * mobile cart's `add` semantics. New lines always start `pending`, so a
   * line added mid-shopping just re-enters the driver's checklist.
   */
  addItem: customerProcedure
    .input(addItemSchema)
    .mutation(async ({ ctx, input }) => {
      const order = await ownedOrderForEdit(ctx.db, input.orderId, ctx.session.user.id);
      if (editScopeFor(order) === "none") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.itemsLocked" });
      }

      const [resolved] = await resolveOrderLines(ctx.db, [
        { itemId: input.itemId, unitId: input.unitId },
      ]);
      const { item, unitCode, unitKind } = resolved!;

      const existing = await ctx.db.query.OrderItemsTable.findFirst({
        where: and(eq(OrderItemsTable.orderId, order.id), eq(OrderItemsTable.itemId, item.id)),
        columns: { id: true },
      });

      if (existing) {
        await ctx.db
          .update(OrderItemsTable)
          .set({
            qty: String(input.qty),
            unit: unitCode,
            unitKind,
            customerNote: input.note,
            updatedBy: ctx.session.user.id,
          })
          .where(eq(OrderItemsTable.id, existing.id));
      } else {
        await ctx.db.insert(OrderItemsTable).values({
          orderId: order.id,
          itemId: item.id,
          nameSnapshotEn: item.nameEn,
          nameSnapshotAr: item.nameAr,
          qty: String(input.qty),
          unit: unitCode,
          unitKind,
          customerNote: input.note,
          createdBy: ctx.session.user.id,
        });
      }

      return { ok: true as const };
    }),

  /** Change a line's quantity (full scope only). `qty <= 0` removes the line. */
  updateItemQty: customerProcedure
    .input(updateItemQtySchema)
    .mutation(async ({ ctx, input }) => {
      const order = await ownedOrderForEdit(ctx.db, input.orderId, ctx.session.user.id);
      if (editScopeFor(order) !== "full") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.itemsLocked" });
      }

      const line = await ctx.db.query.OrderItemsTable.findFirst({
        where: and(eq(OrderItemsTable.id, input.orderItemId), eq(OrderItemsTable.orderId, order.id)),
        columns: { id: true },
      });
      if (!line) throw new TRPCError({ code: "NOT_FOUND" });

      if (input.qty <= 0) {
        const count = await countOrderItems(ctx.db, order.id);
        if (count <= 1) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "orders.cannotRemoveLastItem" });
        }
        await ctx.db.delete(OrderItemsTable).where(eq(OrderItemsTable.id, line.id));
        return { ok: true as const };
      }

      await ctx.db
        .update(OrderItemsTable)
        .set({ qty: String(input.qty), updatedBy: ctx.session.user.id })
        .where(eq(OrderItemsTable.id, line.id));
      return { ok: true as const };
    }),

  /**
   * Remove a line. Full scope: any line. Shopping-edit scope (driver opened
   * the window during shopping): only a `pending`/`unavailable` line — one
   * the driver already marked `found`/`substituted` stays locked (they've
   * already paid for it in-store). Doesn't close the window — the customer
   * may keep editing until they call `submitShoppingEdits`.
   */
  removeItem: customerProcedure
    .input(removeItemSchema)
    .mutation(async ({ ctx, input }) => {
      const order = await ownedOrderForEdit(ctx.db, input.orderId, ctx.session.user.id);
      const scope = editScopeFor(order);
      if (scope === "none") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.itemsLocked" });
      }

      const line = await ctx.db.query.OrderItemsTable.findFirst({
        where: and(eq(OrderItemsTable.id, input.orderItemId), eq(OrderItemsTable.orderId, order.id)),
        columns: { id: true, status: true },
      });
      if (!line) throw new TRPCError({ code: "NOT_FOUND" });
      if (scope === "shoppingEdit" && line.status !== "pending" && line.status !== "unavailable") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.lineNotFlagged" });
      }

      const count = await countOrderItems(ctx.db, order.id);
      if (count <= 1) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.cannotRemoveLastItem" });
      }

      await ctx.db.delete(OrderItemsTable).where(eq(OrderItemsTable.id, line.id));

      return { ok: true as const };
    }),

  /**
   * Replace a `pending`/`unavailable` line with a different item — available
   * in full scope (any line) or once the driver opens the shopping-edit
   * window. Resets the line's status to `pending` so it (re-)enters the
   * shopping checklist. Doesn't close the window on its own.
   */
  swapItem: customerProcedure
    .input(swapItemSchema)
    .mutation(async ({ ctx, input }) => {
      const order = await ownedOrderForEdit(ctx.db, input.orderId, ctx.session.user.id);
      const scope = editScopeFor(order);
      if (scope === "none") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.itemsLocked" });
      }

      const line = await ctx.db.query.OrderItemsTable.findFirst({
        where: and(eq(OrderItemsTable.id, input.orderItemId), eq(OrderItemsTable.orderId, order.id)),
        columns: { id: true, status: true },
      });
      if (!line) throw new TRPCError({ code: "NOT_FOUND" });
      if (scope === "shoppingEdit" && line.status !== "pending" && line.status !== "unavailable") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.lineNotFlagged" });
      }

      const [resolved] = await resolveOrderLines(ctx.db, [
        { itemId: input.itemId, unitId: input.unitId },
      ]);
      const { item, unitCode, unitKind } = resolved!;

      await ctx.db
        .update(OrderItemsTable)
        .set({
          itemId: item.id,
          nameSnapshotEn: item.nameEn,
          nameSnapshotAr: item.nameAr,
          qty: String(input.qty),
          unit: unitCode,
          unitKind,
          customerNote: input.note,
          status: "pending",
          actualUnitPrice: null,
          actualLineTotal: null,
          updatedBy: ctx.session.user.id,
        })
        .where(eq(OrderItemsTable.id, line.id));

      return { ok: true as const };
    }),

  /**
   * Closes the driver-granted shopping-edit window once the customer is done
   * making changes, and notifies the driver so they can pick up every edit
   * at once instead of one at a time.
   */
  submitShoppingEdits: customerProcedure
    .input(submitShoppingEditsSchema)
    .mutation(async ({ ctx, input }) => {
      const order = await ownedOrderForEdit(ctx.db, input.orderId, ctx.session.user.id);
      if (editScopeFor(order) !== "shoppingEdit") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "orders.itemsLocked" });
      }

      await ctx.db
        .update(OrdersTable)
        .set({ editUnlockedAt: null, updatedBy: ctx.session.user.id })
        .where(eq(OrdersTable.id, order.id));

      try {
        await inngest.send({ name: "order/edit.applied", data: { orderId: order.id } });
      } catch {
        // notifications are best-effort
      }

      return { ok: true as const };
    }),
});
