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

/** Por que nada saiu. Lista fechada: só o código é gravado, nunca texto. */
export const BLOCK_REASONS = {
  AREA_SEM_IA: 'Esta área da prefeitura não usa IA.',
  SEM_CONSENTIMENTO: 'O cidadão não autorizou o uso de IA.',
  ASSUNTO_DELICADO: 'O texto parecia tratar de um assunto delicado, que não vai para a IA.',
  CAMPO_NAO_PERMITIDO: 'As informações deste pedido não podem ir para a IA.',
  TEXTO_GRANDE: 'O texto era grande demais para proteger com segurança.',
  DADOS_DEMAIS: 'Havia informações que, juntas, poderiam mostrar quem é a pessoa.',
  FINALIDADE_NAO_REGISTRADA: 'Este uso da IA não está na lista de usos permitidos.',
  FALHA_PROTECAO: 'A proteção não conseguiu conferir o conteúdo. Por segurança, nada foi enviado.',
} as const;
export type BlockReason = keyof typeof BLOCK_REASONS;

const isBlockReason = (value: unknown): value is BlockReason => typeof value === 'string' && Object.prototype.hasOwnProperty.call(BLOCK_REASONS, value);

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
export async function recordBlocked(base: ReceiptBase, reason: BlockReason): Promise<void> {
  // valor fora da lista (erro de programação) não pode virar texto no recibo
  const blockedReason = isBlockReason(reason) ? reason : 'FALHA_PROTECAO';
  try {
    await runAsPlatform(async () => prisma.aiEgressReceipt.create({ data: { ...rowOf(base), outcome: 'BLOCKED', blockedReason }, select: { id: true } }));
  } catch {
    console.error('[ai-receipts] bloqueio não registrado');
  }
}

const DAY_MS = 86_400_000;
const refusals = new Map<string, number>();

/**
 * O assistente tenta a IA a cada mensagem: sem o "sim" do cidadão, um registro por
 * dia basta. O recibo não leva o cidadão (a recusa é escolha dele).
 */
export async function recordNoConsent(tenantId: string, citizenId: string, purpose: string): Promise<void> {
  const key = `${tenantId}|${citizenId}`;
  const now = Date.now();
  if (now - (refusals.get(key) ?? -DAY_MS) < DAY_MS) return;
  if (refusals.size >= 5000) refusals.clear();
  refusals.set(key, now);
  await recordBlocked({ tenantId, purpose, source: 'bot' }, 'SEM_CONSENTIMENTO');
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
    receipts: rows.map(({ tenantId: _tenant, citizenId: _citizen, ...row }) => {
      const blockedReason = row.outcome === 'BLOCKED' && isBlockReason(row.blockedReason) ? row.blockedReason : null;
      return {
        ...row,
        protocolId: row.outcome === 'BLOCKED' ? null : row.protocolId,
        purposeLabel: PURPOSE_LABEL[row.purpose as AiPurpose] ?? 'Finalidade não registrada',
        blockedReason,
        // recibo antigo não tem motivo: a tela mostra só que foi barrado
        blockedReasonLabel: blockedReason && BLOCK_REASONS[blockedReason],
      };
    }),
    total,
    page: filter.page,
    pageSize: filter.pageSize,
    pages: Math.max(1, Math.ceil(total / filter.pageSize)),
  };
}
