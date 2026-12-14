import { and, eq, isNull } from "drizzle-orm";

import type { Db, DbOrTx } from "@workspace/db/client";
import { CategoriesTable } from "@workspace/db/schemas/catalog/categories";
import { UnitsTable } from "@workspace/db/schemas/catalog/units";
import { ProviderConfigTable } from "@workspace/db/schemas/system/provider-config";
import { SystemSettingsTable } from "@workspace/db/schemas/system/system-settings";
import {
  PROVIDER_CONFIG_KEYS,
  type WhatsAppProvider,
} from "@workspace/integrations/whatsapp/config";
import {
  decryptCredential,
  encryptCredential,
} from "@workspace/integrations/whatsapp/crypto";
import type { whatsappSettingsUpdateSchema } from "@workspace/validators/catalog";
import { DEFAULT_PRICES_EGP } from "@workspace/validators/subscriptions";
import type { z } from "zod";

export const SETTING_KEYS = {
  deliveryFee: "delivery_fee_egp",
  supportWhatsapp: "support_whatsapp_number",
  playStoreUrl: "play_store_url",
  appStoreUrl: "app_store_url",
  subscriptionPrices: "subscription_prices",
  subscriptionUpgradeButtons: "subscription_upgrade_buttons",
  subscriptionManageUrl: "subscription_manage_url",
  paymentsEnabled: "payments_enabled",
} as const;

export async function getDeliveryFeeEgp(db: Db): Promise<number> {
  const row = await db.query.SystemSettingsTable.findFirst({
    where: eq(SystemSettingsTable.key, SETTING_KEYS.deliveryFee),
  });
  const amount = (row?.value as { amount?: number } | null)?.amount;
  return typeof amount === "number" ? amount : 25;
}

export async function getSupportWhatsapp(db: Db): Promise<string> {
  const row = await db.query.SystemSettingsTable.findFirst({
    where: eq(SystemSettingsTable.key, SETTING_KEYS.supportWhatsapp),
  });
  const value = (row?.value as { value?: string } | null)?.value;
  return value ?? "";
}

/** Master payments kill-switch — off by default until a payment provider is ready. */
export async function getPaymentsEnabled(db: Db): Promise<boolean> {
  const row = await db.query.SystemSettingsTable.findFirst({
    where: eq(SystemSettingsTable.key, SETTING_KEYS.paymentsEnabled),
  });
  return (row?.value as { enabled?: boolean } | null)?.enabled === true;
}

/** Fallback category for AI-created recipe ingredients — admin re-categorizes via the review queue. */
export async function getUncategorizedCategoryId(db: DbOrTx): Promise<string> {
  const row = await db.query.CategoriesTable.findFirst({
    where: eq(CategoriesTable.slug, "uncategorized"),
    columns: { id: true },
  });
  if (!row) throw new Error("Uncategorized category not seeded");
  return row.id;
}

/** Fallback unit for AI-created recipe ingredients — admin corrects units via the catalog UI. */
export async function getDefaultUnitId(db: DbOrTx): Promise<string> {
  const row = await db.query.UnitsTable.findFirst({
    where: and(
      eq(UnitsTable.code, "piece"),
      eq(UnitsTable.isActive, true),
      isNull(UnitsTable.deletedAt),
    ),
    columns: { id: true },
  });
  if (!row) throw new Error("Default 'piece' unit not seeded");
  return row.id;
}

export async function upsertSetting(
  db: Db,
  key: string,
  value: unknown,
  updatedBy: string,
) {
  await db
    .insert(SystemSettingsTable)
    .values({ key, value, createdBy: updatedBy })
    .onConflictDoUpdate({
      target: SystemSettingsTable.key,
      set: { value, updatedBy },
    });
}

export async function getStoreLinks(
  db: Db,
): Promise<{ playStoreUrl: string | null; appStoreUrl: string | null }> {
  const [playRow, appRow] = await Promise.all([
    db.query.SystemSettingsTable.findFirst({
      where: eq(SystemSettingsTable.key, SETTING_KEYS.playStoreUrl),
    }),
    db.query.SystemSettingsTable.findFirst({
      where: eq(SystemSettingsTable.key, SETTING_KEYS.appStoreUrl),
    }),
  ]);
  const playStoreUrl =
    (playRow?.value as { url?: string } | null)?.url ?? null;
  const appStoreUrl =
    (appRow?.value as { url?: string } | null)?.url ?? null;
  return {
    playStoreUrl: playStoreUrl || null,
    appStoreUrl: appStoreUrl || null,
  };
}

/**
 * Subscription config for the public `subscriptions.config` procedure.
 * `upgradeButtons` is the per-platform app-store kill-switch — defaults OFF
 * until the owner flips it in system_settings, so the mobile app falls back
 * to "manage at ba2olak.com" out of the box.
 */
export async function getSubscriptionConfig(db: Db): Promise<{
  prices: { basic: number; premium: number };
  paymentsEnabled: boolean;
  upgradeButtonEnabled: { ios: boolean; android: boolean };
  manageUrl: string;
}> {
  const [pricesRow, buttonsRow, manageRow, paymentsEnabled] = await Promise.all([
    db.query.SystemSettingsTable.findFirst({
      where: eq(SystemSettingsTable.key, SETTING_KEYS.subscriptionPrices),
    }),
    db.query.SystemSettingsTable.findFirst({
      where: eq(SystemSettingsTable.key, SETTING_KEYS.subscriptionUpgradeButtons),
    }),
    db.query.SystemSettingsTable.findFirst({
      where: eq(SystemSettingsTable.key, SETTING_KEYS.subscriptionManageUrl),
    }),
    getPaymentsEnabled(db),
  ]);

  const prices = (pricesRow?.value ?? null) as {
    basic?: number;
    premium?: number;
  } | null;
  const buttons = (buttonsRow?.value ?? null) as {
    ios?: boolean;
    android?: boolean;
  } | null;
  const manageUrl = (manageRow?.value as { url?: string } | null)?.url;

  return {
    prices: {
      basic:
        typeof prices?.basic === "number" ? prices.basic : DEFAULT_PRICES_EGP.basic,
      premium:
        typeof prices?.premium === "number"
          ? prices.premium
          : DEFAULT_PRICES_EGP.premium,
    },
    paymentsEnabled,
    upgradeButtonEnabled: {
      ios: paymentsEnabled && buttons?.ios === true,
      android: paymentsEnabled && buttons?.android === true,
    },
    manageUrl: manageUrl ?? "https://ba2olak.com/pricing",
  };
}

// ── Provider config helpers ──────────────────────────────────────────────────

async function getProviderConfigRow(db: Db, key: string): Promise<string | null> {
  const row = await db.query.ProviderConfigTable.findFirst({
    where: eq(ProviderConfigTable.key, key),
  });
  return row?.value ?? null;
}

async function upsertProviderConfig(
  db: Db,
  key: string,
  value: string,
  actorId: string,
) {
  await db
    .insert(ProviderConfigTable)
    .values({ key, value, createdBy: actorId })
    .onConflictDoUpdate({
      target: ProviderConfigTable.key,
      set: { value, updatedBy: actorId },
    });
}

export async function getWhatsAppProvider(
  db: Db,
): Promise<WhatsAppProvider | null> {
  const value = await getProviderConfigRow(
    db,
    PROVIDER_CONFIG_KEYS.whatsappProvider,
  );
  if (value === "wapilot" || value === "twilio" || value === "meta" || value === "console") {
    return value;
  }
  return null;
}

export async function getWhatsAppCredentialsMasked(db: Db): Promise<{
  wapilot: { configured: boolean };
  twilio: { configured: boolean };
  meta: {
    configured: boolean;
    otpTemplate: string;
    otpTemplateLang: string;
    otpTemplateHasButton: boolean;
  };
}> {
  const [
    wapilotInstance,
    wapilotToken,
    twilioSid,
    twilioAuth,
    metaId,
    metaToken,
    metaTemplate,
    metaLang,
    metaButton,
  ] = await Promise.all([
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.wapilotInstanceId),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.wapilotApiToken),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.twilioAccountSid),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.twilioAuthToken),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.metaPhoneNumberId),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.metaAccessToken),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.metaOtpTemplate),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.metaOtpTemplateLang),
    getProviderConfigRow(db, PROVIDER_CONFIG_KEYS.metaOtpTemplateHasButton),
  ]);

  return {
    wapilot: {
      configured:
        !!(wapilotInstance && decryptCredential(wapilotInstance)) &&
        !!(wapilotToken && decryptCredential(wapilotToken)),
    },
    twilio: {
      configured:
        !!(twilioSid && decryptCredential(twilioSid)) &&
        !!(twilioAuth && decryptCredential(twilioAuth)),
    },
    meta: {
      configured:
        !!(metaId && decryptCredential(metaId)) &&
        !!(metaToken && decryptCredential(metaToken)) &&
        !!metaTemplate,
      otpTemplate: metaTemplate ?? "",
      otpTemplateLang: metaLang ?? "ar",
      otpTemplateHasButton: metaButton !== "false",
    },
  };
}

export async function upsertWhatsappConfig(
  db: Db,
  input: z.infer<typeof whatsappSettingsUpdateSchema>,
  actorId: string,
): Promise<void> {
  await upsertProviderConfig(
    db,
    PROVIDER_CONFIG_KEYS.whatsappProvider,
    input.provider,
    actorId,
  );

  if (input.wapilot) {
    await Promise.all([
      upsertProviderConfig(
        db,
        PROVIDER_CONFIG_KEYS.wapilotInstanceId,
        encryptCredential(input.wapilot.instanceId),
        actorId,
      ),
      upsertProviderConfig(
        db,
        PROVIDER_CONFIG_KEYS.wapilotApiToken,
        encryptCredential(input.wapilot.token),
        actorId,
      ),
    ]);
  }

  if (input.twilio) {
    await Promise.all([
      upsertProviderConfig(
        db,
        PROVIDER_CONFIG_KEYS.twilioAccountSid,
        encryptCredential(input.twilio.accountSid),
        actorId,
      ),
      upsertProviderConfig(
        db,
        PROVIDER_CONFIG_KEYS.twilioAuthToken,
        encryptCredential(input.twilio.authToken),
        actorId,
      ),
      upsertProviderConfig(
        db,
        PROVIDER_CONFIG_KEYS.twilioFromNumber,
        input.twilio.fromNumber,
        actorId,
      ),
    ]);
  }

  if (input.meta) {
    const m = input.meta;
    const writes = [
      upsertProviderConfig(db, PROVIDER_CONFIG_KEYS.metaOtpTemplate, m.otpTemplate, actorId),
      upsertProviderConfig(db, PROVIDER_CONFIG_KEYS.metaOtpTemplateLang, m.otpTemplateLang, actorId),
      upsertProviderConfig(
        db,
        PROVIDER_CONFIG_KEYS.metaOtpTemplateHasButton,
        String(m.otpTemplateHasButton),
        actorId,
      ),
    ];
    // Secrets are only overwritten when a new value is typed.
    if (m.phoneNumberId) {
      writes.push(
        upsertProviderConfig(db, PROVIDER_CONFIG_KEYS.metaPhoneNumberId, encryptCredential(m.phoneNumberId), actorId),
      );
    }
    if (m.accessToken) {
      writes.push(
        upsertProviderConfig(db, PROVIDER_CONFIG_KEYS.metaAccessToken, encryptCredential(m.accessToken), actorId),
      );
    }
    await Promise.all(writes);
  }
}
