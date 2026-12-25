/** Contrato do portão da IA (docs/produto/PLANO-PEDIDO-PRONTO.md, seções 3.4 a 3.7). */
import type { AiPurpose, AreaInput, KnownValue, ProtectField } from '../ai-protection';

export type { AiPurpose, AreaInput, KnownValue, ProtectField } from '../ai-protection';

export interface CallContext {
  /** null = uso da própria plataforma (não cobra) */
  tenantId: string | null;
  /** finalidade registrada; sem ela a IA não é chamada */
  purpose: AiPurpose;
  /** rótulo no extrato de créditos (padrão: a finalidade) */
  task?: string;
  source: 'bot' | 'admin' | 'citizen' | 'api' | 'platform';
  /** nomes, endereços e documentos que o sistema já conhece: somem do texto */
  known?: KnownValue[];
  /** campos do pedido com a regra já resolvida (`protectServiceData`) */
  fields?: ProtectField[];
  departmentCode?: string;
  /** o que se sabe do pedido; área bloqueada não vai para IA */
  area?: AreaInput | string | null;
  protocolId?: string;
  citizenId?: string;
}

export interface CompleteInput extends CallContext {
  /** texto FIXO do código. Vai como está: nunca coloque aqui dado de pessoa */
  system?: string;
  /** instruções e dados dinâmicos: protegido antes de sair. Pode faltar se houver `fields` */
  prompt?: string;
  json?: boolean;
  tier?: 'fast' | 'smart';
  maxTokens?: number;
}

export interface CompleteResult {
  /** já com os valores de volta */
  content: string;
  json?: any;
  provider: string;
  model: string;
  credits: number;
}

export interface DecideInput extends CallContext {
  /** mensagem e contexto: protegido antes de sair */
  state: string;
  /** texto FIXO do código, sem dado de pessoa */
  instructions: string;
  /** id → descrição */
  choices: Record<string, string>;
  /** abaixo disto, confirma com um LLM (padrão 0.75) */
  minConfidence?: number;
  /** com confiança baixa, devolve as 3 mais prováveis em vez de chamar o LLM (mais barato) */
  returnTopOnLowConfidence?: boolean;
}

export interface DecideResult {
  choice: string | null;
  confidence: number;
  via: string;
  credits: number;
  top: Array<{ id: string; p: number }>;
}

export type AiBlockedCode =
  /** área que nunca vai para IA externa */
  | 'BLOCKED_AREA'
  | 'UNKNOWN_PURPOSE'
  | 'TEXT_NOT_ALLOWED'
  | 'TOO_LONG'
  | 'TOO_MANY_QUASI'
  /** a IA devolveu, duas vezes, código que não existe */
  | 'UNKNOWN_CODE'
  /** o recibo não pôde ser gravado antes do envio */
  | 'RECEIPT_FAILED'
  | 'INTERNAL';

/** A IA não foi usada por proteção. Quem chama segue sem IA. A mensagem nunca leva conteúdo. */
export class AiBlockedError extends Error {
  readonly status = 422;
  constructor(readonly code: AiBlockedCode, message = 'Esta tarefa não pode usar a IA. Siga sem ela.') {
    super(message);
    this.name = 'AiBlockedError';
  }
}
