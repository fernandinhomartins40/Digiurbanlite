/** Sugestão de valor para um campo do pedido (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 5) */
export type SuggestionOrigin = 'PROFILE' | 'CARD' | 'DOCUMENT' | 'TEXT';

export interface FieldSuggestion {
  fieldId: string;
  value: string | number | boolean;
  origin: SuggestionOrigin;
  confidence: 'HIGH' | 'LOW';
}
