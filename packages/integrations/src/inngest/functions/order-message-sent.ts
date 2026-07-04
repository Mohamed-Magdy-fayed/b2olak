import { eq } from "drizzle-orm";

import { db } from "@workspace/db/client";
import { OrdersTable } from "@workspace/db/schemas/orders/orders";

import { sendExpoPush } from "../../expo/push";
import { inngest } from "../client";

type Locale = "en" | "ar";

// Generic "new message" copy only — never echo the message body into a push
// payload, since it can show up on a locked screen.
function pushNewMessage(orderNumber: number, locale: Locale) {
  return locale === "ar"
    ? { title: "رسالة جديدة", body: `طلب #${orderNumber}` }
    : { title: "New message", body: `Order #${orderNumber}` };
}

/** Chat message sent — push-notify whichever party did NOT send it. */
export const onOrderMessageSent = inngest.createFunction(
  { id: "order-message-sent", retries: 2 },
  { event: "order/message.sent" },
  async ({ event, step }) => {
    const { orderId, senderId, senderRole } = event.data;

    const order = await step.run("load-order", () =>
      db.query.OrdersTable.findFirst({
        where: eq(OrdersTable.id, orderId),
        with: {
          customer: { columns: { id: true, pushToken: true, preferredLocale: true } },
          driver: { columns: { id: true, pushToken: true, preferredLocale: true } },
        },
      }),
    );
    if (!order) return { skipped: true as const };

    const recipient = senderRole === "customer" ? order.driver : order.customer;
    if (!recipient || recipient.id === senderId) return { skipped: true as const };

    const locale: Locale = recipient.preferredLocale ?? "ar";

    await step.run("notify-recipient-push", () =>
      sendExpoPush(recipient.pushToken, {
        ...pushNewMessage(order.orderNumber, locale),
        data: { orderId, type: "chat" },
      }),
    );

    return { ok: true as const };
  },
);
