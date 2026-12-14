-- Custom SQL migration file, put your code below! --
-- Seed the non-secret defaults for the Meta WhatsApp Cloud API provider.
-- Phone number ID and access token are entered in admin settings (encrypted).
INSERT INTO "provider_config" ("key", "value", "created_by") VALUES
  ('whatsapp_meta_otp_template_lang', 'ar', 'migration'),
  ('whatsapp_meta_otp_template_has_button', 'true', 'migration')
ON CONFLICT ("key") DO NOTHING;
