import { z } from "zod";

import { normalizeText } from "./normalize";

/**
 * "Message us first" sign-in codes (docs/06-security.md §2a).
 *
 * Meta will not approve a sign-in template for this WhatsApp account yet, so
 * the customer messages the business number and we answer inside the 24-hour
 * service window with a free-form text, which needs no template.
 *
 * The phrases below are what the sign-in page prefills. Gateling's webhook
 * uses the same phrases to route these messages here instead of to its own
 * assistant, so keep the two lists in step.
 */
export const CODE_REQUEST_PHRASES = {
  ar: "كود بقولك",
  en: "b2olak code",
} as const;

const ACCEPTED = [
  CODE_REQUEST_PHRASES.ar,
  CODE_REQUEST_PHRASES.en,
  "ba2olak code",
  "بقولك كود",
].map(normalizeText);

/** True when a WhatsApp text is a sign-in code request (prefilled phrase, any case or spacing). */
export function isCodeRequest(text: string): boolean {
  const normalized = normalizeText(text).replace(/\s+/g, " ");
  return ACCEPTED.some((phrase) => normalized.startsWith(phrase));
}

/** The wa.me link that opens WhatsApp with the request phrase ready to send. */
export function codeRequestLink(businessNumber: string, locale: "ar" | "en") {
  const digits = businessNumber.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(CODE_REQUEST_PHRASES[locale])}`;
}

const messageSchema = z.object({
  from: z.string().regex(/^\d{8,20}$/),
  id: z.string().min(1),
  timestamp: z.string().regex(/^\d+$/),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
});

const deliverySchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z
            .object({
              metadata: z
                .object({ phone_number_id: z.string().optional() })
                .optional(),
              messages: z.array(z.unknown()).optional(),
            })
            .passthrough(),
        }),
      ),
    }),
  ),
});

export type CodeRequest = {
  /** Sender's number as Meta reports it (digits, no +). Never taken from the text. */
  waId: string;
  messageId: string;
  sentAt: Date;
  phoneNumberId: string | null;
};

/** Code requests in a WhatsApp Cloud API webhook delivery. Anything else is ignored. */
export function extractCodeRequests(payload: unknown): CodeRequest[] {
  const delivery = deliverySchema.safeParse(payload);
  if (!delivery.success) return [];

  const out: CodeRequest[] = [];
  for (const entry of delivery.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const phoneNumberId = change.value.metadata?.phone_number_id ?? null;
      for (const raw of change.value.messages ?? []) {
        const message = messageSchema.safeParse(raw);
        if (!message.success) continue;
        const { from, id, timestamp, type, text } = message.data;
        if (type !== "text" || !text || !isCodeRequest(text.body)) continue;
        out.push({
          waId: from,
          messageId: id,
          sentAt: new Date(Number(timestamp) * 1000),
          phoneNumberId,
        });
      }
    }
  }
  return out;
}
