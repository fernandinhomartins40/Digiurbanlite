-- Pedido pronto para decidir (docs/produto/PLANO-PEDIDO-PRONTO.md): recibos de IA, fichas do cidadão,
-- cartão de conferência e medição. Só acrescenta: a versão anterior continua funcionando com este banco.

-- AlterTable
ALTER TABLE "services_simplified" ADD COLUMN     "assistMode" TEXT NOT NULL DEFAULT 'MANUAL';

-- AlterTable
ALTER TABLE "privacy_retention_settings" ADD COLUMN     "aiReceiptDays" INTEGER NOT NULL DEFAULT 365;

-- CreateTable
CREATE TABLE "ai_egress_receipts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "purpose" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "departmentCode" TEXT,
    "provider" TEXT,
    "modelId" TEXT,
    "fields" JSONB,
    "maskedCounts" JSONB,
    "blocked" JSONB,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "outcome" TEXT NOT NULL DEFAULT 'PENDING',
    "protocolId" TEXT,
    "citizenId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_egress_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "citizen_data_cards" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "citizenId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "dataEncrypted" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'CITIZEN',
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "citizen_data_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "protocol_readiness" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "protocolId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "checks" JSONB NOT NULL,
    "summary" TEXT,
    "nextStep" TEXT,
    "suggestedReply" TEXT,
    "usedAi" BOOLEAN NOT NULL DEFAULT false,
    "inputHash" TEXT NOT NULL,
    "feedback" TEXT,
    "feedbackById" TEXT,
    "feedbackAt" TIMESTAMP(3),
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "protocol_readiness_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assist_metric_events" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "event" TEXT NOT NULL,
    "mode" TEXT,
    "serviceId" TEXT,
    "durationMs" INTEGER,
    "fieldsTotal" INTEGER,
    "fieldsTyped" INTEGER,
    "fieldsSuggested" INTEGER,
    "fieldsCorrected" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assist_metric_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_egress_receipts_tenantId_idx" ON "ai_egress_receipts"("tenantId");

-- CreateIndex
CREATE INDEX "ai_egress_receipts_tenantId_createdAt_idx" ON "ai_egress_receipts"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_egress_receipts_citizenId_idx" ON "ai_egress_receipts"("citizenId");

-- CreateIndex
CREATE INDEX "ai_egress_receipts_protocolId_idx" ON "ai_egress_receipts"("protocolId");

-- CreateIndex
CREATE INDEX "citizen_data_cards_tenantId_idx" ON "citizen_data_cards"("tenantId");

-- CreateIndex
CREATE INDEX "citizen_data_cards_citizenId_kind_idx" ON "citizen_data_cards"("citizenId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "protocol_readiness_protocolId_key" ON "protocol_readiness"("protocolId");

-- CreateIndex
CREATE INDEX "protocol_readiness_tenantId_idx" ON "protocol_readiness"("tenantId");

-- CreateIndex
CREATE INDEX "protocol_readiness_tenantId_status_idx" ON "protocol_readiness"("tenantId", "status");

-- CreateIndex
CREATE INDEX "assist_metric_events_tenantId_idx" ON "assist_metric_events"("tenantId");

-- CreateIndex
CREATE INDEX "assist_metric_events_tenantId_serviceId_createdAt_idx" ON "assist_metric_events"("tenantId", "serviceId", "createdAt");

-- AddForeignKey
ALTER TABLE "citizen_data_cards" ADD CONSTRAINT "citizen_data_cards_citizenId_fkey" FOREIGN KEY ("citizenId") REFERENCES "citizens"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocol_readiness" ADD CONSTRAINT "protocol_readiness_protocolId_fkey" FOREIGN KEY ("protocolId") REFERENCES "protocols_simplified"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- RLS (mesma política permissiva das demais tabelas multi-tenant). Tolerante.
DO $OUTER$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_egress_receipts', 'citizen_data_cards', 'protocol_readiness', 'assist_metric_events'] LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
      EXECUTE format($f$CREATE POLICY tenant_isolation ON %I USING (current_tenant_id() IS NULL OR current_tenant_id() = '__platform__' OR "tenantId" IS NULL OR "tenantId" = current_tenant_id()) WITH CHECK (current_tenant_id() IS NULL OR current_tenant_id() = '__platform__' OR "tenantId" IS NULL OR "tenantId" = current_tenant_id())$f$, t);
    EXCEPTION
      WHEN insufficient_privilege THEN RAISE WARNING 'RLS não aplicado em % (sem privilégio)', t;
      WHEN undefined_function THEN RAISE WARNING 'current_tenant_id() ausente ao proteger %', t;
    END;
  END LOOP;
END $OUTER$;
