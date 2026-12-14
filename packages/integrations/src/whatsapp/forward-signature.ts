import "server-only";

import crypto from "node:crypto";

/**
 * Gateling's webhook receives every WhatsApp delivery for the business number
 * and forwards sign-in code requests here. It signs the exact body it sends
 * with a secret shared by the two apps (WHATSAPP_FORWARD_SECRET), in the same
 * `sha256=<hex>` form Meta uses, so the Meta app secret stays in one place.
 */
export function verifyForwardSignature(
  secret: string,
  body: string,
  header: string | null,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  const expected = crypto.createHmac("sha256", secret).update(body).digest();
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
