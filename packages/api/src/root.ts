import "server-only";

import { createTRPCRouter } from "./init";
import { addressesRouter } from "./routers/addresses";
import { adminRouter } from "./routers/admin/index";
import { analyticsRouter } from "./routers/analytics";
import { authRouter } from "./routers/auth";
import { catalogRouter } from "./routers/catalog";
import { driverRouter } from "./routers/driver";
import { geoRouter } from "./routers/geo";
import { healthRouter } from "./routers/health";
import { itemsRouter } from "./routers/items";
import { orderChatRouter } from "./routers/order-chat";
import { ordersRouter } from "./routers/orders";
import { recipesRouter } from "./routers/recipes";
import { subscriptionsRouter } from "./routers/subscriptions";
import { waitlistRouter } from "./routers/waitlist";
import { walletRouter } from "./routers/wallet";

export const appRouter = createTRPCRouter({
  health: healthRouter,
  auth: authRouter,
  analytics: analyticsRouter,
  catalog: catalogRouter,
  geo: geoRouter,
  items: itemsRouter,
  addresses: addressesRouter,
  orders: ordersRouter,
  orderChat: orderChatRouter,
  recipes: recipesRouter,
  subscriptions: subscriptionsRouter,
  driver: driverRouter,
  admin: adminRouter,
  waitlist: waitlistRouter,
  wallet: walletRouter,
});

export type AppRouter = typeof appRouter;
