/**
 * Pedido assistido (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 5): formatos das
 * rotas /api/citizen/assist/* e palavras mostradas à pessoa.
 */

import type { CardKind, CardSuggestion } from '@/components/citizen/cards/card-kinds';

export type FieldValue = string | number | boolean;

/** FAMILY só existe na tela: dado do dependente que a pessoa escolheu */
export type Origin = CardSuggestion['origin'] | 'FAMILY';

export const ORIGIN_TEXT: Record<Origin, string> = {
  PROFILE: 'do seu cadastro',
  CARD: 'da sua ficha',
  DOCUMENT: 'do documento',
  TEXT: 'do que você escreveu',
  FAMILY: 'do cadastro da sua família',
};

export interface UnderstoodService {
  id: string;
  name: string;
  description: string | null;
  department: { id: string; name: string } | null;
  /** false = serviço sem ajuda (MANUAL) */
  assisted: boolean;
  fields: Array<{ fieldId: string; title: string; conflict: boolean; suggestions: CardSuggestion[] }>;
  usedCards: Array<{ id: string; kind: CardKind; label: string }>;
}

export interface UnderstandResponse {
  chosenServiceId: string | null;
  services: UnderstoodService[];
  usedAi: boolean;
  message: string | null;
}

/** Pergunta do serviço, já preparada por prepareFields() */
export interface AssistField {
  id: string;
  type: string;
  label: string;
  required: boolean;
  options?: string[];
  mask?: string;
  [key: string]: any;
}

export const isOwnField = (field: { id: string }) => !field.id.toLowerCase().startsWith('citizen_');
