import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNull } from "drizzle-orm";

import { OrderMessagesTable } from "@workspace/db/schemas/orders/order-messages";
import { OrdersTable } from "@workspace/db/schemas/orders/orders";
import { inngest } from "@workspace/integrations/inngest/client";
import {
  listOrderMessagesSchema,
  sendOrderMessageSchema,
} from "@workspace/validators/order-chat";

import { createTRPCRouter, protectedProcedure } from "../init";
import type { Context } from "../init";

const MESSAGE_LIMIT = 50;

/** Load an order and verify the requester is its customer, its driver, or an admin. */
async function loadOrderAndAssertAccess(
  db: Context["db"],
  orderId: string,
  user: { id: string; role: string },
) {
  const order = await db.query.OrdersTable.findFirst({
    where: and(eq(OrdersTable.id, orderId), isNull(OrdersTable.deletedAt)),
    columns: { id: true, customerId: true, driverId: true, status: true, orderNumber: true },
  });
  if (!order) throw new TRPCError({ code: "NOT_FOUND" });

  const allowed =
    user.role === "admin" ||
    (user.role === "customer" && order.customerId === user.id) ||
    (user.role === "driver" && order.driverId === user.id);
  if (!allowed) throw new TRPCError({ code: "FORBIDDEN" });

  return order;
}

export const orderChatRouter = createTRPCRouter({
  list: protectedProcedure
    .input(listOrderMessagesSchema)
    .query(async ({ ctx, input }) => {
      await loadOrderAndAssertAccess(ctx.db, input.orderId, ctx.session.user);

      const messages = await ctx.db.query.OrderMessagesTable.findMany({
        where: eq(OrderMessagesTable.orderId, input.orderId),
        orderBy: [asc(OrderMessagesTable.createdAt)],
        limit: MESSAGE_LIMIT,
        columns: { id: true, senderId: true, senderRole: true, body: true, createdAt: true },
      });

      return messages.map((message) => ({
        ...message,
        isOwn: message.senderId === ctx.session.user.id,
      }));
    }),

  send: protectedProcedure
    .input(sendOrderMessageSchema)
    .mutation(async ({ ctx, input }) => {
      const user = ctx.session.user;
      const order = await loadOrderAndAssertAccess(ctx.db, input.orderId, user);

      // Admins may read for support but don't post as a chat party.
      if (user.role !== "customer" && user.role !== "driver") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      // No driver assigned yet, or the order is cancelled, means there's no
      // one on the other end to chat with.
      if (!order.driverId || order.status === "cancelled") {
        throw new TRPCError({ code: "BAD_REQUEST", message: "chat.notAvailable" });
      }

      const [message] = await ctx.db
        .insert(OrderMessagesTable)
        .values({
          orderId: order.id,
          senderId: user.id,
          senderRole: user.role,
          body: input.body,
          createdBy: user.id,
        })
        .returning();
      if (!message) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });

      await inngest
        .send({
          name: "order/message.sent",
          data: {
            orderId: order.id,
            messageId: message.id,
            senderId: user.id,
            senderRole: user.role,
          },
        })
        .catch(() => {
          // notification is best-effort
        });

      return { ...message, isOwn: true as const };
    }),
});
