import type { Db } from "@workspace/db/client";
import { getMetaSenderConfig } from "@workspace/integrations/whatsapp/config";
import { sendMetaText } from "@workspace/integrations/whatsapp/meta";
import { ownerCopyText, ownerDigits } from "@workspace/validators/otp-owner-copy";

/**
 * Every sign-in code is logged on the server and copied to the owner's own
 * WhatsApp from the 012 business number, with a wa.me link that opens a chat
 * with the customer and the code already typed, so the owner can pass it on
 * in one tap while Meta won't approve a sign-in template.
 *
 * Free text reaches the owner only within 24 hours of them writing to 012
 * (Meta error 131047 otherwise). This never throws: the customer's own send
 * and the sign-in itself go on whatever happens here.
 */

export type OtpOwnerCopyStatus =
  | "sent"
  | "no_owner_number"
  | "meta_not_configured"
  | "outside_window"
  | "failed";

export type OtpOwnerCopyDeps = {
  ownerNumber: () => string | null;
  loadSender: (db: Db) => ReturnType<typeof getMetaSenderConfig>;
  send: typeof sendMetaText;
  log: (line: string) => void;
};

export const otpOwnerCopyDeps: OtpOwnerCopyDeps = {
  ownerNumber: () => ownerDigits(process.env.OTP_COPY_WHATSAPP_NUMBER),
  loadSender: getMetaSenderConfig,
  send: sendMetaText,
  log: (line) => console.info(line),
};

export async function sendOtpOwnerCopy(
  db: Db,
  input: { phone: string; code: string; context: string },
  deps: OtpOwnerCopyDeps = otpOwnerCopyDeps,
): Promise<OtpOwnerCopyStatus> {
  const status = await deliver(db, input, deps);
  deps.log(
    `[otp] ${input.context} code ${input.code} for ${input.phone} | owner copy: ${status}`,
  );
  return status;
}

async function deliver(
  db: Db,
  input: { phone: string; code: string; context: string },
  deps: OtpOwnerCopyDeps,
): Promise<OtpOwnerCopyStatus> {
  const owner = deps.ownerNumber();
  if (!owner) return "no_owner_number";
  let sender: Awaited<ReturnType<typeof getMetaSenderConfig>>;
  try {
    sender = await deps.loadSender(db);
  } catch {
    return "meta_not_configured";
  }
  if (!sender) return "meta_not_configured";
  try {
    await deps.send(sender, `+${owner}`, ownerCopyText(input.phone, input.code, input.context));
    return "sent";
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes("(code 131047)") ? "outside_window" : "failed";
  }
}
