-- Só acréscimos.
-- Motivo do envio barrado (código de lista fechada; vazio nos recibos antigos).
ALTER TABLE "ai_egress_receipts" ADD COLUMN IF NOT EXISTS "blockedReason" TEXT;
-- Versão das regras da leitura de documentos: o que já existe é versão 1 e será lido de novo aos poucos.
ALTER TABLE "document_readings" ADD COLUMN IF NOT EXISTS "rulesVersion" INTEGER NOT NULL DEFAULT 1;
