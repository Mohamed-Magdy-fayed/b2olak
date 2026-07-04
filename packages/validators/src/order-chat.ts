import { z } from "zod";

export const sendOrderMessageSchema = z.object({
  orderId: z.uuid(),
  body: z.string().trim().min(1).max(1000),
});

export const listOrderMessagesSchema = z.object({
  orderId: z.uuid(),
});

export type SendOrderMessageInput = z.infer<typeof sendOrderMessageSchema>;
