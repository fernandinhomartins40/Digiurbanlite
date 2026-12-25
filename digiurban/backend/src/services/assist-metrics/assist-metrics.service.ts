/**
 * Medição do pedido assistido (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 8.4).
 * Só uma lista fechada de eventos e números. Não há campo para pessoa, pedido ou
 * texto, e a hora é arredondada para não dar para achar o pedido pelo horário.
 */

import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { assistModeOf } from '../readiness/readiness-input';

const HOUR_MS = 60 * 60 * 1000;
const durationMs = z.number().int().min(0).max(24 * HOUR_MS);
const amount = z.number().int().min(0).max(500);
const serviceId = z.string().min(1).max(64);

/** Do começo do preenchimento ao envio. Vale também em MANUAL, para comparar. */
const requestSent = {
  serviceId,
  durationMs,
  /** campos que a pessoa vê e pode preencher */
  fieldsTotal: amount,
  /** preenchidos à mão, do zero */
  fieldsTyped: amount,
  /** que receberam sugestão (cadastro, ficha, foto ou texto) */
  fieldsSuggested: amount,
  /** sugeridos que a pessoa mudou antes de enviar */
  fieldsCorrected: amount,
};
type Sent = { fieldsTotal: number; fieldsTyped: number; fieldsSuggested: number; fieldsCorrected: number };
const sane = (data: Sent) => data.fieldsTyped <= data.fieldsTotal && data.fieldsSuggested <= data.fieldsTotal && data.fieldsCorrected <= data.fieldsSuggested;

const sent = <E extends string>(event: E) => z.strictObject({ event: z.literal(event), ...requestSent }).refine(sane);

/** Eventos que a tela pode mandar e de quem cada um é aceito */
const EVENTS = {
  /** C1: o cidadão enviou o pedido */
  CITIZEN_REQUEST_SENT: { audience: 'CITIZEN', schema: sent('CITIZEN_REQUEST_SENT') },
  /** C3: o servidor enviou o pedido no balcão */
  COUNTER_REQUEST_SENT: { audience: 'STAFF', schema: sent('COUNTER_REQUEST_SENT') },
  /** C2: da abertura do pedido até concluir ou cancelar, sem contar a tela parada */
  STAFF_DECISION: { audience: 'STAFF', schema: z.strictObject({ event: z.literal('STAFF_DECISION'), serviceId, durationMs }) },
  /** C2: o servidor devolveu o pedido, pedindo algo ao cidadão */
  STAFF_ASKED_CITIZEN: { audience: 'STAFF', schema: z.strictObject({ event: z.literal('STAFF_ASKED_CITIZEN'), serviceId }) },
} as const;

export type ClientMetricEvent = keyof typeof EVENTS;
export type MetricAudience = 'CITIZEN' | 'STAFF';
/** Gravados pelo servidor quando o cartão é avaliado; a tela não pode mandar */
export type ServerMetricEvent = 'CARD_ACCEPTED' | 'CARD_CORRECTED';

export function audienceOf(event: unknown): MetricAudience | null {
  return typeof event === 'string' && Object.prototype.hasOwnProperty.call(EVENTS, event) ? EVENTS[event as ClientMetricEvent].audience : null;
}

interface MetricData {
  event: string;
  serviceId: string;
  durationMs?: number;
  fieldsTotal?: number;
  fieldsTyped?: number;
  fieldsSuggested?: number;
  fieldsCorrected?: number;
}

/** O modo é lido do serviço, nunca aceito da tela. false = serviço não existe neste município. */
async function store(data: MetricData): Promise<boolean> {
  const service = await prisma.serviceSimplified.findFirst({ where: { id: data.serviceId }, select: { assistMode: true } });
  if (!service) return false;
  const createdAt = new Date(Math.floor(Date.now() / HOUR_MS) * HOUR_MS);
  await prisma.assistMetricEvent.create({ data: { ...data, mode: assistModeOf(service.assistMode), createdAt } });
  return true;
}

/** Corpo fora do formato (campo a mais, texto, número impossível) é recusado inteiro */
export async function recordClientMetric(body: unknown): Promise<'SAVED' | 'INVALID' | 'NO_SERVICE'> {
  const event = (body as { event?: unknown } | null)?.event;
  if (!audienceOf(event)) return 'INVALID';
  const parsed = EVENTS[event as ClientMetricEvent].schema.safeParse(body);
  if (!parsed.success) return 'INVALID';
  return (await store(parsed.data)) ? 'SAVED' : 'NO_SERVICE';
}

export async function recordCardFeedback(service: string, feedback: 'ACCEPTED' | 'CORRECTED'): Promise<void> {
  const event: ServerMetricEvent = feedback === 'ACCEPTED' ? 'CARD_ACCEPTED' : 'CARD_CORRECTED';
  await store({ event, serviceId: service });
}
