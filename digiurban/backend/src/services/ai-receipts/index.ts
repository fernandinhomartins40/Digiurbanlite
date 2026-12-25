/**
 * Recibo de cada envio à IA (plano, seção 3.7): o que saiu, para quem e com qual
 * regra. NUNCA guarda o conteúdo, nem pedaço dele.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { runAsPlatform } from '../../lib/tenant-context';
import { AI_PURPOSES, isAiPurpose, type AiPurpose, type ProtectionReport } from '../ai-protection';

export type ReceiptOutcome = 'PENDING' | 'OK' | 'FAILED' | 'BLOCKED';

export const PURPOSE_LABEL: Record<AiPurpose, string> = {
  entender_pedido: 'Entender o pedido',
  extrair_campos: 'Preencher campos',
  bot_intencao: 'DigiBot: entender a mensagem',
  bot_orientacao: 'DigiBot: orientar o cidadão',
  resumir_pedido: 'Resumir o pedido',
  rascunhar_resposta: 'Sugerir resposta',
  resumir_processo_interno: 'Resumir processo interno',
  assistente_servidor: 'Assistente dos servidores',
};

export interface ReceiptBase {
  tenantId: string | null;
  purpose: string;
  source: string;
  departmentCode?: string | null;
  protocolId?: string | null;
  citizenId?: string | null;
  report?: ProtectionReport;
}

function rowOf(base: ReceiptBase) {
  const known = isAiPurpose(base.purpose);
  return {
    tenantId: base.tenantId,
    purpose: known ? base.purpose : 'nao_registrada',
    level: known ? AI_PURPOSES[base.purpose as AiPurpose].level : 0,
    source: base.source,
    departmentCode: base.departmentCode || null,
    protocolId: base.protocolId || null,
    citizenId: base.citizenId || null,
    ...(base.report
      ? {
          fields: base.report.fields.map(({ key, rule }) => ({ key, rule })) as Prisma.InputJsonValue,
          maskedCounts: { ...base.report.masked } as Prisma.InputJsonValue,
          blocked: [...base.report.blocked] as Prisma.InputJsonValue,
        }
      : {}),
  };
}

/** Antes do envio. Se falhar, lança: sem recibo não há envio. */
export async function openReceipt(base: ReceiptBase & { provider: string; modelId: string }): Promise<string> {
  const row = await runAsPlatform(async () =>
    prisma.aiEgressReceipt.create({
      data: { ...rowOf(base), provider: base.provider, modelId: base.modelId, outcome: 'PENDING' },
      select: { id: true },
    })
  );
  return row.id;
}

/** Depois do retorno. O envio já aconteceu: falha aqui só fica no log. */
export async function closeReceipt(id: string, outcome: 'OK' | 'FAILED', usage: { inputTokens?: number; outputTokens?: number } = {}): Promise<void> {
  try {
    await runAsPlatform(async () =>
      prisma.aiEgressReceipt.update({
        where: { id },
        data: { outcome, inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 },
      })
    );
  } catch {
    console.error('[ai-receipts] resultado do recibo não gravado', id);
  }
}

/** Nada saiu; o registro mostra que a proteção agiu. */
export async function recordBlocked(base: ReceiptBase): Promise<void> {
  try {
    await runAsPlatform(async () => prisma.aiEgressReceipt.create({ data: { ...rowOf(base), outcome: 'BLOCKED' }, select: { id: true } }));
  } catch {
    console.error('[ai-receipts] bloqueio não registrado');
  }
}

export interface ReceiptFilter {
  purpose?: string;
  outcome?: ReceiptOutcome;
  source?: string;
  departmentCode?: string;
  protocolId?: string;
  from?: Date;
  /** exclusivo */
  to?: Date;
  page: number;
  pageSize: number;
}

/** Recibos de UM município. */
export async function listReceipts(tenantId: string, filter: ReceiptFilter) {
  const where: Prisma.AiEgressReceiptWhereInput = {
    tenantId,
    ...(filter.purpose ? { purpose: filter.purpose } : {}),
    ...(filter.outcome ? { outcome: filter.outcome } : {}),
    ...(filter.source ? { source: filter.source } : {}),
    ...(filter.departmentCode ? { departmentCode: filter.departmentCode } : {}),
    ...(filter.protocolId ? { protocolId: filter.protocolId, NOT: { outcome: 'BLOCKED' } } : {}),
    ...(filter.from || filter.to ? { createdAt: { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lt: filter.to } : {}) } } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.aiEgressReceipt.count({ where }),
    prisma.aiEgressReceipt.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (filter.page - 1) * filter.pageSize,
      take: filter.pageSize,
    }),
  ]);
  return {
    // sem o cidadão; e envio barrado não diz de qual pedido era (contaria que o assunto é delicado)
    receipts: rows.map(({ tenantId: _tenant, citizenId: _citizen, ...row }) => ({ ...row, protocolId: row.outcome === 'BLOCKED' ? null : row.protocolId, purposeLabel: PURPOSE_LABEL[row.purpose as AiPurpose] ?? 'Finalidade não registrada' })),
    total,
    page: filter.page,
    pageSize: filter.pageSize,
    pages: Math.max(1, Math.ceil(total / filter.pageSize)),
  };
}
