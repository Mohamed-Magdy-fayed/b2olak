/** Pure helpers for the sign-in code copy sent to the owner on WhatsApp. */

/** "+20 10 1234 5678" → "201012345678"; null unless 10 to 15 digits. */
export function ownerDigits(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "").replace(/^00/, "");
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
}

/** wa.me link to the customer with the code message ready to send. */
export function forwardLink(customerPhone: string, code: string): string {
  const text = `كود الدخول لبقولك: ${code}\nYour ba2olak sign-in code: ${code}`;
  return `https://wa.me/${customerPhone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}`;
}

export function ownerCopyText(
  customerPhone: string,
  code: string,
  context: string,
): string {
  return [
    `🔑 ba2olak code for ${customerPhone}: ${code}`,
    `(${context}, valid 10 minutes)`,
    "",
    `Send it to them: ${forwardLink(customerPhone, code)}`,
  ].join("\n");
}
