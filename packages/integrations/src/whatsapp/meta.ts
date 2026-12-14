import "server-only";

/**
 * WhatsApp Cloud API (Meta) sender, no SDK.
 * Business-initiated messages need an approved template; free text only
 * reaches someone who messaged the number in the last 24 hours.
 */

export interface MetaWhatsAppConfig {
  phoneNumberId: string;
  accessToken: string;
  apiVersion: string;
  otpTemplate: string;
  otpTemplateLang: string;
  /** Authentication templates carry a copy-code button that needs the code too. */
  otpTemplateHasButton: boolean;
}

async function post(cfg: MetaWhatsAppConfig, payload: Record<string, unknown>) {
  const url = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...payload }),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; code?: number };
    };
    throw new Error(
      `Meta WhatsApp error ${res.status}: ${body.error?.message ?? res.statusText}${
        body.error?.code ? ` (code ${body.error.code})` : ""
      }`,
    );
  }
}

const toDigits = (phoneE164: string) => phoneE164.replace(/[^0-9]/g, "");

/** Sends the approved OTP template with the code filled in. */
export function sendMetaOtp(cfg: MetaWhatsAppConfig, phoneE164: string, code: string) {
  const components: Record<string, unknown>[] = [
    { type: "body", parameters: [{ type: "text", text: code }] },
  ];
  if (cfg.otpTemplateHasButton) {
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: code }],
    });
  }
  return post(cfg, {
    to: toDigits(phoneE164),
    type: "template",
    template: {
      name: cfg.otpTemplate,
      language: { code: cfg.otpTemplateLang },
      components,
    },
  });
}

/** Free text. Meta rejects it outside the 24-hour customer service window. */
export function sendMetaText(cfg: MetaWhatsAppConfig, phoneE164: string, text: string) {
  return post(cfg, {
    to: toDigits(phoneE164),
    type: "text",
    text: { body: text, preview_url: false },
  });
}
