import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { createOtp } from "@workspace/auth/otp";
import type { Db } from "@workspace/db/client";
import { UsersTable } from "@workspace/db/schemas/auth/users";
import { getRedis } from "@workspace/integrations/redis";
import { getMetaSenderConfig } from "@workspace/integrations/whatsapp/config";
import { sendMetaText } from "@workspace/integrations/whatsapp/meta";
import { egyptianPhoneSchema } from "@workspace/validators/auth";
import type { CodeRequest } from "@workspace/validators/whatsapp-code";

import { getLimiter } from "../ratelimit";

/**
 * Answers a "message us first" sign-in code request (docs/06-security.md §2a).
 *
 * The phone number is the sender Meta reported, never anything in the text,
 * so a code only ever goes to the WhatsApp that asked for it, and only that
 * number can sign in with it. Same rules as the request-a-code flow: the
 * latest code wins, 10-minute expiry, 5 attempts, suspended accounts get none.
 */

/** Requests older than this are ignored: the 24-hour window aside, a late code is useless. */
const MAX_AGE_MS = 10 * 60 * 1000;
const DEDUPE_SECONDS = 60 * 60 * 24;

export type CodeRequestOutcome =
  | "sent"
  | "stale"
  | "duplicate"
  | "unsupported_number"
  | "rate_limited"
  | "suspended"
  | "meta_not_configured";

const hasRedis = () =>
  Boolean(process.env.UPSTASH_REDIS_REST_URL) ||
  process.env.NODE_ENV === "production";

function codeReply(code: string) {
  return [
    `بقولك: كود الدخول بتاعك هو ${code}`,
    "صالح لمدة ١٠ دقايق. متشاركوش مع أي حد.",
    "",
    `ba2olak: ${code} is your sign-in code.`,
    "Valid for 10 minutes. Never share it.",
  ].join("\n");
}

const UNSUPPORTED_REPLY = [
  "بقولك متاح حالياً لأرقام الموبايل المصرية بس.",
  "",
  "ba2olak sign-in currently works with Egyptian mobile numbers only.",
].join("\n");

/** Last 4 digits only, for logs (§2). */
export function maskPhone(digits: string) {
  return `***${digits.slice(-4)}`;
}

/** Finds the live account for a phone, or creates a customer account for it. */
export async function findOrCreateCustomerByPhone(
  db: Db,
  phone: string,
  locale: "ar" | "en",
) {
  const existing = await db.query.UsersTable.findFirst({
    where: and(eq(UsersTable.phone, phone), isNull(UsersTable.deletedAt)),
  });
  if (existing) return existing;

  const [created] = await db
    .insert(UsersTable)
    .values({
      phone,
      role: "customer",
      preferredLocale: locale,
      createdBy: "self-signup",
    })
    .returning();
  return created;
}

async function overLimit(waId: string): Promise<boolean> {
  if (!hasRedis()) return false;
  const [short, daily] = await Promise.all([
    getLimiter("wa-code", 3, "15 m").limit(waId),
    getLimiter("wa-code-day", 8, "24 h").limit(waId),
  ]);
  return !short.success || !daily.success;
}

export async function handleCodeRequest(
  db: Db,
  request: CodeRequest,
  now: Date = new Date(),
): Promise<CodeRequestOutcome> {
  if (now.getTime() - request.sentAt.getTime() > MAX_AGE_MS) return "stale";

  // Meta and Gateling both retry; one message gets one code.
  const dedupeKey = `wa-code:msg:${request.messageId}`;
  if (hasRedis()) {
    const first = await getRedis().set(dedupeKey, 1, {
      nx: true,
      ex: DEDUPE_SECONDS,
    });
    if (first === null) return "duplicate";
  }

  const sender = await getMetaSenderConfig(db);
  if (!sender) return "meta_not_configured";

  if (await overLimit(request.waId)) return "rate_limited";

  try {
    const phone = egyptianPhoneSchema.safeParse(`+${request.waId}`);
    if (!phone.success) {
      await sendMetaText(sender, request.waId, UNSUPPORTED_REPLY);
      return "unsupported_number";
    }

    const user = await findOrCreateCustomerByPhone(db, phone.data, "ar");
    if (!user || user.status !== "active") return "suspended";

    const code = await createOtp(db, user.id);
    await sendMetaText(sender, phone.data, codeReply(code));
    return "sent";
  } catch (error) {
    // Let the forwarder retry this message.
    if (hasRedis()) await getRedis().del(dedupeKey);
    throw error;
  }
}
