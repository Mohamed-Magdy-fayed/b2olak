import { eq } from "drizzle-orm";

import { db } from "@workspace/db/client";
import { OrdersTable } from "@workspace/db/schemas/orders/orders";

import { isExpoPushToken, sendExpoPush } from "../../expo/push";
import { getWhatsAppConfig } from "../../whatsapp/config";
import { sendWhatsAppMessage } from "../../whatsapp/send";
import { customerMessages, driverMessages } from "../../whatsapp/templates";
import { inngest } from "../client";

type Locale = "en" | "ar";

function pushEditAllowed(orderNumber: number, locale: Locale) {
  return locale === "ar"
    ? { title: "محتاجين تراجع صنف", body: `طلب #${orderNumber} — الطيّار في انتظارك` }
    : { title: "Review needed", body: `Order #${orderNumber} — your driver is waiting` };
}

function pushEditApplied(orderNumber: number, locale: Locale) {
  return locale === "ar"
    ? { title: "العميل حدّث الطلب", body: `طلب #${orderNumber}` }
    : { title: "Customer updated the order", body: `Order #${orderNumber}` };
}

async function loadOrderForNotify(orderId: string) {
  return db.query.OrdersTable.findFirst({
    where: eq(OrdersTable.id, orderId),
    with: {
      customer: {
        columns: {
          phone: true,
          preferredLocale: true,
          pushToken: true,
          notificationChannel: true,
        },
      },
      driver: {
        columns: { phone: true, preferredLocale: true, pushToken: true },
      },
      items: { columns: { id: true } },
    },
  });
}

/** Driver opened the flagged-line edit window — tell the customer to go review it. */
export const onOrderEditAllowed = inngest.createFunction(
  { id: "order-edit-allowed", retries: 2 },
  { event: "order/edit.allowed" },
  async ({ event, step }) => {
    const orderId = event.data.orderId;
    const order = await step.run("load-order", () => loadOrderForNotify(orderId));
    if (!order) return { skipped: true as const };

    const locale = order.customer.preferredLocale;
    const info = { orderNumber: order.orderNumber, area: order.area, itemsCount: order.items.length };
    const canPush =
      order.customer.notificationChannel === "push" && isExpoPushToken(order.customer.pushToken);

    if (canPush) {
      await step.run("notify-customer-push", () =>
        sendExpoPush(order.customer.pushToken, {
          ...pushEditAllowed(order.orderNumber, locale),
          data: { orderId },
        }),
      );
    } else if (order.customer.phone) {
      const config = await step.run("load-wa-config", () => getWhatsAppConfig(db));
      await step.run("notify-customer-whatsapp", () =>
        sendWhatsAppMessage(
          config,
          order.customer.phone!,
          customerMessages.editAllowed(info, locale),
          `order:${orderId}:edit-allowed`,
        ),
      );
    }

    return { ok: true as const };
  },
);

/** Customer applied a flagged-line edit — tell the driver to recheck the checklist. */
export const onOrderEditApplied = inngest.createFunction(
  { id: "order-edit-applied", retries: 2 },
  { event: "order/edit.applied" },
  async ({ event, step }) => {
    const orderId = event.data.orderId;
    const order = await step.run("load-order", () => loadOrderForNotify(orderId));
    if (!order?.driver) return { skipped: true as const };

    const locale = order.driver.preferredLocale ?? "ar";
    const info = { orderNumber: order.orderNumber, area: order.area, itemsCount: order.items.length };

    await step.run("notify-driver-push", () =>
      sendExpoPush(order.driver!.pushToken, {
        ...pushEditApplied(order.orderNumber, locale),
        data: { orderId },
      }),
    );
    if (order.driver.phone) {
      const config = await step.run("load-wa-config", () => getWhatsAppConfig(db));
      await step.run("notify-driver-whatsapp", () =>
        sendWhatsAppMessage(
          config,
          order.driver!.phone!,
          driverMessages.editApplied(info, locale),
          `order:${orderId}:edit-applied`,
        ),
      );
    }

    return { ok: true as const };
  },
);
