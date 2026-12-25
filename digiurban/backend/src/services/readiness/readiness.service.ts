/**
 * Cartão "pronto para decidir" (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 6).
 *
 * As regras rodam sempre primeiro e já gravam um cartão completo. Só depois, se
 * tudo permitir, a IA acrescenta resumo e resposta. Nada aqui muda a situação do
 * pedido, avisa alguém ou grava em pedido encerrado.
 */

import { prisma } from '../../lib/prisma';
import { getTenantId } from '../../lib/tenant-context';
import { forEachActiveTenant } from '../../lib/tenant-iterator';
import type { ActorRole } from '../../types/protocol-status.types';
import { assertHasCredits } from '../ai-gateway/billing';
import { ACTIVE_PROTOCOL_STATUSES } from '../protocol-access.service';
import { recordCardFeedback } from '../assist-metrics/assist-metrics.service';
import { canUseAi, writeWithAi } from './readiness-ai';
import { ASSISTED_MODES, isOpenProtocol, loadReadinessSnapshot, ReadinessSnapshot } from './readiness-input';
import { openBlanks, pickReplyTemplate, renderReply, RenderedReply, REPLY_TEMPLATE_LABEL, ReplyTemplateKind } from './reply-templates';
import { evaluateReadiness, MissingItem, NextStep, ReadinessResult } from './rules';
import type { AssistMode, ReadinessCheck, ReadinessStatus } from './types';

/** Só o tipo do erro: a mensagem do banco ou da IA pode trazer dado do pedido */
export const errorKind = (error: unknown): string => {
  const { code, name } = (error || {}) as { code?: unknown; name?: unknown };
  return [name, code].filter((item) => typeof item === 'string').join(' ') || 'erro';
};

// ------------------------------------------------------------------ gravação

const templateReply = (snapshot: ReadinessSnapshot, result: ReadinessResult, kind?: ReplyTemplateKind): RenderedReply =>
  renderReply(kind ?? pickReplyTemplate(snapshot.row.status, result), {
    serviceName: snapshot.row.service.name,
    protocolNumber: snapshot.row.number,
    citizenName: snapshot.row.citizen.name,
    missing: result.missing,
  });

const findCard = (protocolId: string) => prisma.protocolReadiness.findFirst({ where: { protocolId } });

/** Só grava se, no momento da gravação, o pedido segue aberto e o serviço segue com ajuda */
const stillOpen = { status: { in: ACTIVE_PROTOCOL_STATUSES }, service: { assistMode: { in: ASSISTED_MODES } } };

type PrepareOutcome = 'SAVED' | 'UNCHANGED' | 'SKIPPED';

interface Prepared {
  outcome: PrepareOutcome;
  snapshot: ReadinessSnapshot | null;
}

/** Passo 1: regras. Sem IA, o cartão já sai completo. */
export async function prepareCard(protocolId: string, now = new Date()): Promise<Prepared> {
  const snapshot = await loadReadinessSnapshot(protocolId, now);
  if (!snapshot || snapshot.mode === 'MANUAL' || !isOpenProtocol(snapshot.row.status)) return { outcome: 'SKIPPED', snapshot };

  const result = evaluateReadiness(snapshot.input);
  const existing = await findCard(protocolId);
  if (existing?.inputHash === result.inputHash) return { outcome: 'UNCHANGED', snapshot };

  // a avaliação anterior fica: ela conta para liberar o modo READY e a tela
  // sabe que é de outro cartão porque `feedbackAt` é anterior a `generatedAt`
  const data = {
    status: result.status,
    checks: result.checks as any,
    nextStep: result.nextStep?.text ?? null,
    summary: null,
    suggestedReply: templateReply(snapshot, result).text,
    usedAi: false,
    inputHash: result.inputHash,
    generatedAt: now,
  };
  const update = async () => (await prisma.protocolReadiness.updateMany({ where: { protocolId, protocol: stillOpen }, data })).count > 0;
  if (existing) return { outcome: (await update()) ? 'SAVED' : 'SKIPPED', snapshot };
  try {
    await prisma.protocolReadiness.create({ data: { ...data, protocolId, tenantId: getTenantId() } });
  } catch (error: any) {
    if (error?.code !== 'P2002') throw error; // outro processo criou agora há pouco
    if (!(await update())) return { outcome: 'SKIPPED', snapshot };
  }
  return { outcome: 'SAVED', snapshot };
}

const writing = new Set<string>();

/** Passo 2: resumo e resposta. Falhou = fica o cartão das regras. */
export async function enrichCard(protocolId: string, now = new Date()): Promise<boolean> {
  if (writing.has(protocolId)) return false;
  writing.add(protocolId);
  try {
    const snapshot = await loadReadinessSnapshot(protocolId, now);
    if (!snapshot || !canUseAi(snapshot)) return false;
    const result = evaluateReadiness(snapshot.input);
    const card = await findCard(protocolId);
    if (!card || card.usedAi || card.inputHash !== result.inputHash) return false;

    const tenantId = getTenantId();
    await assertHasCredits(tenantId);
    const text = await writeWithAi(snapshot, result, tenantId);
    if (!text) return false;
    // o pedido pode ter mudado ou sido encerrado enquanto a IA escrevia
    const saved = await prisma.protocolReadiness.updateMany({
      where: { protocolId, inputHash: result.inputHash, protocol: stillOpen },
      data: { summary: text.summary, ...(text.reply ? { suggestedReply: text.reply } : {}), usedAi: true, generatedAt: new Date() },
    });
    return saved.count > 0;
  } catch (error) {
    console.warn('[preparo do pedido] seguiu sem IA:', errorKind(error));
    return false;
  } finally {
    writing.delete(protocolId);
  }
}

// ------------------------------------------------------------------ rotina

const BATCH_NEW = 40;
const BATCH_CHANGED = 60;
/** Volta completa, aos poucos: pega o que muda com o tempo (prazo) e o que escapou dos outros filtros */
const BATCH_ROUND = 25;
const CHANGED_WINDOW_MS = 10 * 60 * 1000;
const RETRY_AFTER_MS = 30 * 60 * 1000;
const AI_BUDGET_MS = 60 * 1000;

const roundCursor = new Map<string, string>();
const failedUntil = new Map<string, number>();
/** Pedidos com cartão novo esperando a IA, por município (o que não couber fica para a próxima volta) */
const aiQueue = new Map<string, Set<string>>();

async function candidates(tenantId: string, now: Date): Promise<string[]> {
  const services = await prisma.serviceSimplified.findMany({ where: { assistMode: { in: ASSISTED_MODES } }, select: { id: true } });
  if (!services.length) return [];
  for (const [id, until] of failedUntil) if (until <= now.getTime()) failedUntil.delete(id);
  const open = {
    status: { in: ACTIVE_PROTOCOL_STATUSES },
    serviceId: { in: services.map((service) => service.id) },
    ...(failedUntil.size ? { id: { notIn: [...failedUntil.keys()] } } : {}),
  };
  const since = { gte: new Date(now.getTime() - CHANGED_WINDOW_MS) };
  const cursor = roundCursor.get(tenantId);

  // a leitura do documento não tem ligação com o pedido no banco
  const read = await prisma.documentReading.findMany({ where: { source: 'PROTOCOL_DOCUMENT', updatedAt: since }, select: { documentId: true }, take: 200 });
  const [fresh, changed, round] = await Promise.all([
    prisma.protocolSimplified.findMany({ where: { ...open, readiness: { is: null } }, orderBy: { createdAt: 'desc' }, take: BATCH_NEW, select: { id: true } }),
    prisma.protocolSimplified.findMany({
      where: {
        ...open,
        OR: [
          { updatedAt: since },
          { documentFiles: { some: { updatedAt: since } } },
          { pendings: { some: { updatedAt: since } } },
          { dataFields: { some: { updatedAt: since } } },
          { stages: { some: { OR: [{ startedAt: since }, { completedAt: since }] } } },
          { sla: { is: { updatedAt: since } } },
          ...(read.length ? [{ documentFiles: { some: { id: { in: read.map((item) => item.documentId) } } } }] : []),
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: BATCH_CHANGED,
      select: { id: true },
    }),
    prisma.protocolSimplified.findMany({
      where: cursor ? { AND: [open, { id: { gt: cursor } }] } : open,
      orderBy: { id: 'asc' },
      take: BATCH_ROUND,
      select: { id: true },
    }),
  ]);
  if (round.length < BATCH_ROUND) roundCursor.delete(tenantId);
  else roundCursor.set(tenantId, round[round.length - 1].id);
  return [...new Set([...fresh, ...changed, ...round].map((row) => row.id))];
}

async function sweepTenant(tenantId: string): Promise<{ prepared: number; failed: number }> {
  let prepared = 0;
  let failed = 0;
  const queue = aiQueue.get(tenantId) ?? new Set<string>();
  for (const id of await candidates(tenantId, new Date())) {
    try {
      const { outcome, snapshot } = await prepareCard(id);
      if (outcome !== 'SAVED') continue;
      prepared += 1;
      if (snapshot && canUseAi(snapshot)) queue.add(id);
    } catch (error) {
      failed += 1;
      failedUntil.set(id, Date.now() + RETRY_AFTER_MS);
      console.error('[preparo do pedido] um pedido não foi preparado:', errorKind(error));
    }
  }
  const deadline = Date.now() + AI_BUDGET_MS;
  for (const id of [...queue]) {
    if (Date.now() >= deadline) break;
    queue.delete(id);
    await enrichCard(id);
  }
  if (queue.size) aiQueue.set(tenantId, queue);
  else aiQueue.delete(tenantId);
  return { prepared, failed };
}

let running = false;

/** Uma volta em todos os municípios. Se a anterior ainda está rodando, não faz nada. */
export async function runReadinessSweep(): Promise<{ prepared: number; failed: number; skipped: boolean }> {
  if (running) return { prepared: 0, failed: 0, skipped: true };
  running = true;
  const total = { prepared: 0, failed: 0, skipped: false };
  try {
    await forEachActiveTenant('readiness', async (tenant) => {
      const result = await sweepTenant(tenant.id);
      total.prepared += result.prepared;
      total.failed += result.failed;
    });
  } finally {
    running = false;
  }
  return total;
}

// ------------------------------------------------------------------ tela

export type CardFeedback = 'ACCEPTED' | 'CORRECTED';

export interface ReadinessCardView {
  status: ReadinessStatus;
  checks: ReadinessCheck[];
  missing: MissingItem[];
  nextStep: NextStep | null;
  /** só existe quando veio da IA */
  summary: string | null;
  reply: { text: string; blanks: string[]; source: 'AI' | 'TEMPLATE' };
  /** texto pronto para a pendência; null quando não falta nada */
  askCitizenText: string | null;
  templates: Array<{ kind: ReplyTemplateKind; label: string; text: string; blanks: string[] }>;
  usedAi: boolean;
  feedback: CardFeedback | null;
  generatedAt: Date;
}

export interface ReadinessView {
  mode: AssistMode;
  /** por que não há cartão; null quando há */
  reason: 'MANUAL' | 'CLOSED' | 'NOT_PREPARED' | null;
  card: ReadinessCardView | null;
}

/**
 * As conferências são refeitas na leitura (sem gravar): a tela nunca mostra
 * "Pronto" para um pedido que mudou há um minuto. Resumo e resposta gravados só
 * aparecem se ainda são deste mesmo pedido.
 */
export async function getCardView(protocolId: string, actorRole: ActorRole, now = new Date()): Promise<ReadinessView | null> {
  const snapshot = await loadReadinessSnapshot(protocolId, now);
  if (!snapshot) return null;
  const { mode } = snapshot;
  if (mode === 'MANUAL') return { mode, reason: 'MANUAL', card: null };
  if (!isOpenProtocol(snapshot.row.status)) return { mode, reason: 'CLOSED', card: null };
  const stored = await findCard(protocolId);
  if (!stored) return { mode, reason: 'NOT_PREPARED', card: null };

  const result = evaluateReadiness(snapshot.input);
  const current = stored.inputHash === result.inputHash;
  // o próximo passo depende do que a pessoa que abriu a tela pode fazer
  const { nextStep } = evaluateReadiness({ ...snapshot.input, actorRole });
  const template = templateReply(snapshot, result);
  const text = (current && stored.suggestedReply) || template.text;
  const evaluated = current && stored.feedback && stored.feedbackAt && stored.feedbackAt >= stored.generatedAt;

  return {
    mode,
    reason: null,
    card: {
      status: result.status,
      checks: result.checks,
      missing: result.missing,
      nextStep,
      summary: current ? stored.summary : null,
      reply: { text, blanks: openBlanks(text), source: text === template.text ? 'TEMPLATE' : 'AI' },
      askCitizenText: result.missing.length ? templateReply(snapshot, result, 'MISSING_DOCUMENT').text : null,
      templates: (Object.keys(REPLY_TEMPLATE_LABEL) as ReplyTemplateKind[]).map((kind) => ({
        ...templateReply(snapshot, result, kind),
        label: REPLY_TEMPLATE_LABEL[kind],
      })),
      usedAi: current && stored.usedAi,
      feedback: evaluated ? (stored.feedback as CardFeedback) : null,
      generatedAt: stored.generatedAt,
    },
  };
}

/** Refazer agora. Pedido igual e com texto da IA não gasta outra chamada. */
export async function refreshCard(protocolId: string): Promise<void> {
  const { outcome } = await prepareCard(protocolId);
  if (outcome !== 'SKIPPED') await enrichCard(protocolId);
}

/** false = não há cartão para avaliar */
export async function saveCardFeedback(protocolId: string, userId: string, feedback: CardFeedback): Promise<boolean> {
  const card = await prisma.protocolReadiness.findFirst({
    where: { protocolId, protocol: { service: { assistMode: { in: ASSISTED_MODES } } } },
    select: { feedback: true, feedbackAt: true, generatedAt: true, protocol: { select: { serviceId: true } } },
  });
  if (!card) return false;
  if (card.feedback === feedback && card.feedbackAt && card.feedbackAt >= card.generatedAt) return true; // clique repetido
  await prisma.protocolReadiness.updateMany({ where: { protocolId }, data: { feedback, feedbackById: userId, feedbackAt: new Date() } });
  await recordCardFeedback(card.protocol.serviceId, feedback).catch((error) => console.warn('[preparo do pedido] medição não gravada:', errorKind(error)));
  return true;
}

// ------------------------------------------------------------------ modo READY

export const READY_MIN_EVALUATED = 30;
export const READY_MIN_ACCEPTED = 0.9;

export interface ReadyModeCheck {
  allowed: boolean;
  /** pedidos do serviço, neste município, com o cartão avaliado (vale a última avaliação de cada um) */
  evaluated: number;
  accepted: number;
  /** 0 a 1; null sem nenhuma avaliação */
  acceptedRate: number | null;
  minEvaluated: number;
  minAcceptedRate: number;
  message: string;
}

/** O serviço já pode passar para "Prontos para decidir"? (seção 6.3) */
export async function checkReadyMode(serviceId: string): Promise<ReadyModeCheck> {
  const count = (feedback: CardFeedback[]) => prisma.protocolReadiness.count({ where: { feedback: { in: feedback }, protocol: { serviceId } } });
  const [evaluated, accepted] = await Promise.all([count(['ACCEPTED', 'CORRECTED']), count(['ACCEPTED'])]);
  const enough = evaluated >= READY_MIN_EVALUATED;
  // conta com inteiros: 27 de 30 é exatamente 90%
  const good = accepted * 100 >= evaluated * READY_MIN_ACCEPTED * 100;
  const message = !enough
    ? `Faltam ${READY_MIN_EVALUATED - evaluated} avaliações. São necessários ${READY_MIN_EVALUATED} pedidos avaliados; hoje há ${evaluated}.`
    : !good
      ? `De ${evaluated} conferências, ${accepted} foram aceitas sem correção. São necessárias pelo menos 90%.`
      : `Pode ligar: ${accepted} de ${evaluated} conferências foram aceitas sem correção.`;
  return {
    allowed: enough && good,
    evaluated,
    accepted,
    acceptedRate: evaluated ? accepted / evaluated : null,
    minEvaluated: READY_MIN_EVALUATED,
    minAcceptedRate: READY_MIN_ACCEPTED,
    message,
  };
}
