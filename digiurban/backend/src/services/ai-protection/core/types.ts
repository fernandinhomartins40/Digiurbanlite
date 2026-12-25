/**
 * Contrato do protetor de dados para IA (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 3).
 *
 * `core/` não pode importar nada de fora dele: será publicado como biblioteca.
 * Isto é pseudonimização: reduz e controla o que sai, não torna o dado anônimo.
 */

/** BLOCK nunca sai | CODE vira [PESSOA_1] | RANGE vira faixa | ALLOW pode sair nesta finalidade */
export type FieldRule = 'BLOCK' | 'CODE' | 'RANGE' | 'ALLOW';

export type EntityKind =
  | 'PESSOA'
  | 'ENDERECO'
  | 'CPF'
  | 'CNPJ'
  | 'RG'
  | 'SUS'
  | 'PLACA'
  | 'TEL'
  | 'EMAIL'
  | 'CEP'
  | 'CARTAO'
  | 'PROTOCOLO';

/** 1 só estrutura | 2 ficha com códigos | 3 texto filtrado */
export type ProtectionLevel = 1 | 2 | 3;

export interface ProtectField {
  key: string;
  label: string;
  value: unknown;
  rule: FieldRule;
  /** tipo do código quando a regra é CODE */
  kind?: EntityKind;
  /** identifica indiretamente (idade, bairro, profissão): no máximo dois por chamada */
  quasi?: boolean;
}

export interface KnownValue {
  value: string;
  kind: EntityKind;
}

export interface ProtectInput {
  /** finalidade registrada; desconhecida é recusada */
  purpose: string;
  /** campos estruturados, com a regra já resolvida */
  fields?: ProtectField[];
  /** texto livre: só aceito em finalidade que permita */
  text?: string;
  /** valores que o sistema já conhece e devem sumir do texto */
  known?: KnownValue[];
}

export interface ProtectionReport {
  /** campos que saíram e com qual regra (só nomes) */
  fields: Array<{ key: string; rule: FieldRule }>;
  /** quantidade de trocas por tipo */
  masked: Record<string, number>;
  /** nomes dos campos barrados */
  blocked: string[];
}

export interface Protected {
  /** único conteúdo que pode ser enviado à IA */
  payload: string;
  report: ProtectionReport;
  /** devolve o texto com os valores; lança ProtectionError se houver código desconhecido */
  restore(text: string): string;
  restoreDeep<T>(value: T): T;
}

export type ProtectionErrorCode =
  | 'UNKNOWN_PURPOSE'
  | 'TEXT_NOT_ALLOWED'
  | 'TOO_LONG'
  | 'TOO_MANY_QUASI'
  | 'UNKNOWN_CODE'
  | 'INTERNAL';

/** Quem chama segue sem IA. A mensagem nunca leva o conteúdo. */
export class ProtectionError extends Error {
  constructor(readonly code: ProtectionErrorCode, message: string) {
    super(message);
    this.name = 'ProtectionError';
  }
}
