/** Cartão "pronto para decidir" (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 6) */

/** READY tudo certo | MISSING falta obrigatório | REVIEW há divergência para conferir */
export type ReadinessStatus = 'READY' | 'MISSING' | 'REVIEW';

export interface ReadinessCheck {
  code: string;
  label: string;
  result: 'OK' | 'MISSING' | 'WARN';
  detail?: string;
}

/** Modo de ajuda do serviço (ServiceSimplified.assistMode) */
export type AssistMode = 'MANUAL' | 'ASSISTED' | 'READY';
