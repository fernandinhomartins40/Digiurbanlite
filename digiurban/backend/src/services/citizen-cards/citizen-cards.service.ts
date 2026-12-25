/**
 * Fichas "Meus dados" do cidadão: imóvel, veículo e negócio.
 *
 * Toda função recebe o DONO (`citizenId`), que vem da sessão, e consulta sempre
 * por município + dono. O conteúdo só existe cifrado no banco e nunca vai para
 * log, mensagem de erro ou AuditLog.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../lib/prisma';
import { DEFAULT_TENANT_ID, tryGetTenantContext } from '../../lib/tenant-context';
import { logAuditEvent } from '../../utils/audit-logger';
import { canActForFamilyMember } from '../family-access';
import type { FieldSuggestion } from '../assist/types';
import { openField, sealField, SealedContentError } from './card-crypto';
import { CARD_ANCHORS, cardDraftsFromForm, cardKindsForService, serviceAcceptsCards, suggestionsFromCard } from './card-mapper';
import { CardData, CardKind, DEFAULT_LABEL, isCardKind, parseCardData, parseCardLabel } from './card-schemas';

export const MAX_CARDS_PER_KIND = 10;
export const CONFIRM_AFTER_MONTHS = 12;
export const CARD_USED_ACTION = 'CITIZEN_CARD_USED';

export type CardSource = 'CITIZEN' | 'DOCUMENT' | 'STAFF';

export class CardError extends Error {
  constructor(public readonly statusCode: number, message: string) {
    super(message);
    this.name = 'CardError';
  }
}

export interface CardUse {
  usedAt: Date;
  serviceName: string | null;
  protocolNumber: string | null;
  channel: 'PORTAL' | 'BALCAO';
}

export interface CitizenCard {
  id: string;
  kind: CardKind;
  label: string;
  /** null = o conteúdo não pôde ser aberto; a pessoa ainda pode apagar */
  data: CardData | null;
  source: CardSource;
  confirmedAt: Date;
  /** mais de 12 meses sem confirmar: "Ainda está certo?" */
  needsConfirmation: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface CardRow {
  id: string;
  tenantId: string | null;
  citizenId: string;
  kind: string;
  label: string;
  dataEncrypted: string;
  source: string;
  confirmedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

function currentTenant(): string {
  const context = tryGetTenantContext();
  if (context?.isPlatform) throw new Error('Ficha do cidadão exige o contexto de um município');
  return context?.tenantId || DEFAULT_TENANT_ID;
}

const ownerOf = (card: { id: string; kind: string; citizenId: string }, tenantId: string) => ['citizen_data_card', tenantId, card.citizenId, card.kind, card.id];

const mine = (citizenId: string) => {
  // sem dono, o Prisma ignoraria o filtro e traria as fichas de todo mundo
  if (!citizenId) throw new CardError(403, 'Somente o próprio cidadão acessa as fichas');
  return { tenantId: currentTenant(), citizenId };
};

export function needsConfirmation(confirmedAt: Date, now = new Date()): boolean {
  const limit = new Date(now);
  limit.setMonth(limit.getMonth() - CONFIRM_AFTER_MONTHS);
  return confirmedAt < limit;
}

async function openCard(row: CardRow): Promise<CitizenCard> {
  let data: CardData | null = null;
  try {
    data = JSON.parse(await openField(row.dataEncrypted, ownerOf(row, row.tenantId || ''))) as CardData;
  } catch (error) {
    // problema só desta ficha: as outras continuam. Falha da chave sobe.
    if (!(error instanceof SealedContentError)) throw error;
    console.error('[fichas] conteúdo não abre', row.id);
  }
  return {
    id: row.id,
    kind: row.kind as CardKind,
    label: row.label,
    data,
    source: row.source as CardSource,
    confirmedAt: row.confirmedAt,
    needsConfirmation: needsConfirmation(row.confirmedAt),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listCards(citizenId: string, kinds?: CardKind[]): Promise<CitizenCard[]> {
  const rows = await prisma.citizenDataCard.findMany({
    where: { ...mine(citizenId), ...(kinds ? { kind: { in: kinds } } : {}) },
    orderBy: { createdAt: 'asc' },
  });
  return Promise.all(rows.map(openCard));
}

async function findRow(citizenId: string, cardId: string): Promise<CardRow> {
  const row = await prisma.citizenDataCard.findFirst({ where: { ...mine(citizenId), id: cardId } });
  if (!row) throw new CardError(404, 'Ficha não encontrada');
  return row;
}

async function loadService(serviceId: string) {
  const service = await prisma.serviceSimplified.findFirst({
    where: { id: serviceId, isActive: true },
    select: { id: true, name: true, moduleType: true, formSchema: true },
  });
  if (!service) throw new CardError(404, 'Serviço não encontrado');
  return service;
}

export async function createCard(
  citizenId: string,
  input: { kind: unknown; label?: unknown; data: unknown; source?: CardSource; serviceId?: string }
): Promise<CitizenCard> {
  const scope = mine(citizenId);
  if (!isCardKind(input.kind)) throw new CardError(400, 'Escolha o tipo da ficha: imóvel, veículo ou negócio');
  const kind = input.kind;
  const label = parseCardLabel(kind, input.label);
  if (label.ok === false) throw new CardError(400, label.error);
  const data = parseCardData(kind, input.data);
  if (data.ok === false) throw new CardError(400, data.error);
  if (input.serviceId && !serviceAcceptsCards(await loadService(input.serviceId))) {
    throw new CardError(400, 'Os dados deste tipo de pedido não são guardados em ficha');
  }

  // o id entra na cifra: precisa existir antes de gravar
  const id = randomUUID();
  const dataEncrypted = await sealField(JSON.stringify(data.value), ownerOf({ id, kind, citizenId }, scope.tenantId));
  const row = await prisma.$transaction(async (tx) => {
    // um por vez por cidadão: dois toques juntos não passam do limite
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'citizen_cards:' + citizenId}))`;
    if ((await tx.citizenDataCard.count({ where: { ...scope, kind } })) >= MAX_CARDS_PER_KIND) {
      throw new CardError(409, `Você já tem ${MAX_CARDS_PER_KIND} fichas deste tipo. Apague uma para guardar outra.`);
    }
    return tx.citizenDataCard.create({ data: { ...scope, id, kind, label: label.value, dataEncrypted, source: input.source || 'CITIZEN' } });
  });
  return openCard(row);
}

/** `data` troca o conteúdo inteiro e conta como confirmação; só `label` = só o nome */
export async function updateCard(citizenId: string, cardId: string, input: { label?: unknown; data?: unknown }): Promise<CitizenCard> {
  const row = await findRow(citizenId, cardId);
  const kind = row.kind as CardKind;
  const changes: { label?: string; dataEncrypted?: string; confirmedAt?: Date; source?: CardSource } = {};
  if (input.label !== undefined) {
    const label = parseCardLabel(kind, input.label);
    if (label.ok === false) throw new CardError(400, label.error);
    changes.label = label.value;
  }
  if (input.data !== undefined) {
    const data = parseCardData(kind, input.data);
    if (data.ok === false) throw new CardError(400, data.error);
    changes.dataEncrypted = await sealField(JSON.stringify(data.value), ownerOf(row, row.tenantId || ''));
    changes.confirmedAt = new Date();
    changes.source = 'CITIZEN';
  }
  if (!Object.keys(changes).length) throw new CardError(400, 'Nada para alterar');
  await writeMine(citizenId, cardId, changes);
  return openCard(await findRow(citizenId, cardId));
}

async function writeMine(citizenId: string, cardId: string, data: Record<string, unknown>): Promise<void> {
  const { count } = await prisma.citizenDataCard.updateMany({ where: { ...mine(citizenId), id: cardId }, data });
  if (!count) throw new CardError(404, 'Ficha não encontrada');
}

/** "Ainda está certo" */
export async function confirmCard(citizenId: string, cardId: string): Promise<CitizenCard> {
  await writeMine(citizenId, cardId, { confirmedAt: new Date() });
  return openCard(await findRow(citizenId, cardId));
}

export async function deleteCard(citizenId: string, cardId: string): Promise<void> {
  const { count } = await prisma.citizenDataCard.deleteMany({ where: { ...mine(citizenId), id: cardId } });
  if (!count) throw new CardError(404, 'Ficha não encontrada');
}

export interface CardOption {
  card: CitizenCard;
  suggestions: FieldSuggestion[];
}

/** Fichas da pessoa que preenchem algum campo deste serviço (com mais de uma, ela escolhe) */
export async function cardOptionsForService(citizenId: string, serviceId: string): Promise<{ kinds: CardKind[]; options: CardOption[] }> {
  mine(citizenId);
  const service = await loadService(serviceId);
  const kinds = cardKindsForService(service);
  if (!kinds.length) return { kinds, options: [] };
  const options: CardOption[] = [];
  for (const card of await listCards(citizenId, kinds)) {
    if (!card.data) continue;
    const suggestions = suggestionsFromCard({ ...card, data: card.data }, service);
    if (suggestions.length) options.push({ card, suggestions });
  }
  return { kinds, options };
}

/** "Quer guardar para o próximo pedido?": só o que a pessoa ainda não tem guardado. Não grava nada. */
export async function cardDraftsForService(
  citizenId: string,
  serviceId: string,
  formData: unknown
): Promise<Array<{ kind: CardKind; label: string; data: CardData }>> {
  mine(citizenId);
  const drafts = cardDraftsFromForm(await loadService(serviceId), formData);
  if (!drafts.length) return [];
  const existing = await listCards(citizenId, drafts.map((draft) => draft.kind));
  const same = (a: string | number, b: string | number) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  return drafts
    .filter((draft) => {
      const cards = existing.filter((card) => card.kind === draft.kind);
      if (cards.length >= MAX_CARDS_PER_KIND) return false;
      return !cards.some((card) => {
        // compara pelo dado mais forte que as duas têm (inscrição antes do endereço)
        const key = CARD_ANCHORS[draft.kind].find((name) => draft.data[name] !== undefined && card.data?.[name] !== undefined);
        return key ? same(draft.data[key], card.data![key]) : false;
      });
    })
    .map((draft) => ({ ...draft, label: DEFAULT_LABEL[draft.kind] }));
}

/**
 * Registra que a ficha foi usada num pedido já enviado (AuditLog, sem conteúdo).
 * `staffUserId` = usada por um servidor no balcão, durante o atendimento.
 */
export async function recordCardUse(input: { citizenId: string; cardId: string; protocolId: string; staffUserId?: string }): Promise<void> {
  const card = await findRow(input.citizenId, input.cardId);
  const protocol = await prisma.protocolSimplified.findFirst({
    where: { id: input.protocolId },
    select: { id: true, number: true, citizenId: true, serviceId: true, service: { select: { name: true, moduleType: true, formSchema: true } } },
  });
  if (!protocol || !(await canActForFamilyMember(input.citizenId, protocol.citizenId))) throw new CardError(404, 'Pedido não encontrado');
  if (!protocol.service || !serviceAcceptsCards(protocol.service)) throw new CardError(400, 'Este tipo de pedido não usa ficha');

  const already = await prisma.auditLog.findFirst({
    where: {
      citizenId: input.citizenId,
      action: CARD_USED_ACTION,
      AND: [{ details: { path: ['cardId'], equals: card.id } }, { details: { path: ['protocolId'], equals: protocol.id } }],
    },
    select: { id: true },
  });
  if (already) return;

  await logAuditEvent({
    citizenId: input.citizenId,
    userId: input.staffUserId,
    action: CARD_USED_ACTION,
    resource: 'CITIZEN_DATA_CARD',
    details: {
      cardId: card.id,
      kind: card.kind,
      serviceId: protocol.serviceId,
      serviceName: protocol.service.name,
      protocolId: protocol.id,
      protocolNumber: protocol.number,
      channel: input.staffUserId ? 'BALCAO' : 'PORTAL',
    },
    success: true,
  });
}

/** Quando e em qual pedido cada ficha foi usada, da mais recente para a mais antiga */
export async function cardUses(citizenId: string): Promise<Map<string, CardUse[]>> {
  mine(citizenId);
  const rows = await prisma.auditLog.findMany({
    where: { citizenId, action: CARD_USED_ACTION },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: { createdAt: true, details: true },
  });
  const uses = new Map<string, CardUse[]>();
  for (const row of rows) {
    const details = (row.details || {}) as Record<string, unknown>;
    if (typeof details.cardId !== 'string') continue;
    const list = uses.get(details.cardId) || [];
    list.push({
      usedAt: row.createdAt,
      serviceName: typeof details.serviceName === 'string' ? details.serviceName : null,
      protocolNumber: typeof details.protocolNumber === 'string' ? details.protocolNumber : null,
      channel: details.channel === 'BALCAO' ? 'BALCAO' : 'PORTAL',
    });
    uses.set(details.cardId, list);
  }
  return uses;
}

export async function listCardsWithUses(citizenId: string): Promise<Array<CitizenCard & { uses: CardUse[] }>> {
  const [cards, uses] = await Promise.all([listCards(citizenId), cardUses(citizenId)]);
  return cards.map((card) => ({ ...card, uses: uses.get(card.id) || [] }));
}

const KIND_NAMES: Record<CardKind, string> = { IMOVEL: 'Imóvel', VEICULO: 'Veículo', NEGOCIO: 'Negócio' };

/** Fichas para a cópia dos dados (LGPD). Falha da chave não impede o resto da cópia. */
export async function exportCards(citizenId: string) {
  try {
    return (await listCardsWithUses(citizenId)).map((card) => ({
      tipo: KIND_NAMES[card.kind] || card.kind,
      nome: card.label,
      dados: card.data,
      ...(card.data ? {} : { aviso: 'O conteúdo desta ficha não pôde ser aberto.' }),
      criadaEm: card.createdAt,
      confirmadaEm: card.confirmedAt,
      usos: card.uses.map((use) => ({ quando: use.usedAt, servico: use.serviceName, pedido: use.protocolNumber })),
    }));
  } catch (error) {
    console.error('[fichas] cópia dos dados sem as fichas:', error instanceof Error ? error.name : 'erro');
    return { aviso: 'Não foi possível abrir as suas fichas agora. Tente baixar a cópia mais tarde.' };
  }
}
