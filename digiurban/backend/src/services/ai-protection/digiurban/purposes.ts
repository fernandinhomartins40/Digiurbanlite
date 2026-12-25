/** Finalidades registradas da primeira versão (plano, seção 3.4). Sem registro aqui, a IA não é chamada. */
import type { PurposeDefinition } from '../core/protect';
import { AreaInput, isAiBlockedArea } from './field-policy';

export type AiPurpose =
  | 'entender_pedido'
  | 'extrair_campos'
  | 'bot_intencao'
  | 'bot_orientacao'
  | 'resumir_pedido'
  | 'rascunhar_resposta'
  | 'resumir_processo_interno'
  | 'assistente_servidor';

/** Áreas de cada finalidade: as da seção 3.5 ficam sempre de fora. */
export interface DigiurbanPurpose extends PurposeDefinition {
  areas: 'EXCETO_BLOQUEADAS';
}

const purpose = (level: 2 | 3, allowsText: boolean, maxTextChars: number, maxFields: number, maxFieldChars: number): DigiurbanPurpose =>
  Object.freeze({ level, allowsText, maxTextChars, maxFields, maxFieldChars, maxQuasi: 2, areas: 'EXCETO_BLOQUEADAS' as const });

export const AI_PURPOSES: Readonly<Record<AiPurpose, DigiurbanPurpose>> = Object.freeze({
  entender_pedido: purpose(3, true, 2_000, 60, 6_000),
  extrair_campos: purpose(3, true, 4_000, 60, 6_000),
  bot_intencao: purpose(3, true, 4_000, 40, 6_000),
  bot_orientacao: purpose(3, true, 6_000, 40, 6_000),
  resumir_pedido: purpose(2, true, 4_000, 60, 6_000),
  rascunhar_resposta: purpose(2, false, 0, 60, 6_000),
  // assunto + texto (4.000) + despachos de até 600 cada
  resumir_processo_interno: purpose(3, true, 24_000, 40, 6_000),
  // mensagem + histórico + até 3 anexos de 6.000
  assistente_servidor: purpose(3, true, 40_000, 60, 10_000),
});

export function isAiPurpose(value: unknown): value is AiPurpose {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AI_PURPOSES, value);
}

/** A finalidade existe e a área do pedido não é bloqueada? */
export function isPurposeAllowedInArea(value: unknown, area: AreaInput): boolean {
  return isAiPurpose(value) && !isAiBlockedArea(area);
}
