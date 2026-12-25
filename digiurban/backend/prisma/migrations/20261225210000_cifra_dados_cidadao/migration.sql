-- Opções da cifra de RG, nome da mãe e renda (tudo desligado). Só acréscimos.
ALTER TABLE "privacy_retention_settings" ADD COLUMN IF NOT EXISTS "fieldCipherWrite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "privacy_retention_settings" ADD COLUMN IF NOT EXISTS "fieldCipherConvert" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "privacy_retention_settings" ADD COLUMN IF NOT EXISTS "fieldCipherLastRunAt" TIMESTAMP(3);
ALTER TABLE "privacy_retention_settings" ADD COLUMN IF NOT EXISTS "fieldCipherLastRunSummary" JSONB;
