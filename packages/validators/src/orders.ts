import { z } from "zod";

/** A single order line as submitted by the client. Unit must be one of the
 * item's linked units — enforced server-side. */
export const orderLineInputSchema = z.object({
  itemId: z.uuid(),
  qty: z.number().positive().max(1000),
  unitId: z.uuid(),
  note: z.string().trim().max(200).optional(),
});

export const placeOrderSchema = z.object({
  addressId: z.uuid(),
  note: z.string().trim().max(500).optional(),
  items: z.array(orderLineInputSchema).min(1, { error: "validation.cartEmpty" }).max(100),
});

export const cancelOrderSchema = z.object({
  orderId: z.uuid(),
  reason: z.string().trim().max(300).optional(),
});

/** Closes the driver-granted shopping edit window once the customer is done editing. */
export const submitShoppingEditsSchema = z.object({
  orderId: z.uuid(),
});

/** Full-scope (placed/assigned): add a new line, or update an existing one for the same item. */
export const addItemSchema = z.object({
  orderId: z.uuid(),
  itemId: z.uuid(),
  qty: z.number().positive().max(1000),
  unitId: z.uuid(),
  note: z.string().trim().max(200).optional(),
});

/** Full-scope: change a line's quantity. `qty <= 0` removes the line. */
export const updateItemQtySchema = z.object({
  orderId: z.uuid(),
  orderItemId: z.uuid(),
  qty: z.number().max(1000),
});

/** Full scope (any line) or shopping-edit scope (must be `pending`/`unavailable`). */
export const removeItemSchema = z.object({
  orderId: z.uuid(),
  orderItemId: z.uuid(),
});

/** Full scope (any line) or shopping-edit scope (must be `pending`/`unavailable`). */
export const swapItemSchema = z.object({
  orderId: z.uuid(),
  orderItemId: z.uuid(),
  itemId: z.uuid(),
  qty: z.number().positive().max(1000),
  unitId: z.uuid(),
  note: z.string().trim().max(200).optional(),
});

export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
