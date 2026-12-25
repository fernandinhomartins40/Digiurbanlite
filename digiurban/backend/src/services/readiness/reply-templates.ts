/**
 * Textos prontos para responder ao cidadão sem IA. O servidor lê, completa o
 * que está entre colchetes e só então envia.
 *
 * Regras: não prometem prazo nem decisão, não citam nome de servidor e não
 * repetem dado pessoal além do primeiro nome.
 */

import type { ProtocolStatus } from '@prisma/client';
import type { MissingItem, ReadinessResult } from './rules';

export type ReplyTemplateKind = 'RECEIVED' | 'MISSING_DOCUMENT' | 'CONCLUDED' | 'NOT_ATTENDED';

export interface ReplyTemplateData {
  serviceName: string;
  protocolNumber: string;
  citizenName?: string | null;
  /** `ReadinessResult.missing` (usado em MISSING_DOCUMENT) */
  missing?: MissingItem[];
}

export interface RenderedReply {
  kind: ReplyTemplateKind;
  text: string;
  /** trechos que o servidor ainda precisa completar, como aparecem no texto */
  blanks: string[];
}

export const REPLY_TEMPLATE_LABEL: Record<ReplyTemplateKind, string> = {
  RECEIVED: 'Pedido recebido',
  MISSING_DOCUMENT: 'Falta documento ou informação',
  CONCLUDED: 'Pedido concluído',
  NOT_ATTENDED: 'Pedido não atendido',
};

const BLANKS = {
  missing: '[escreva o que está faltando]',
  result: '[escreva o que foi feito]',
  delivery: '[escreva como receber ou acompanhar o resultado, se houver]',
  reason: '[escreva o motivo]',
  options: '[escreva o que o cidadão pode fazer agora]',
} as const;

const REASON_TEXT: Record<MissingItem['reason'], string> = {
  NOT_SENT: '',
  REJECTED: ' (precisa corrigir ou enviar de novo)',
  EXPIRED: ' (vencido: envie um atual)',
};

function greeting(name?: string | null): string {
  const first = String(name || '').trim().split(/\s+/)[0];
  return first ? `Olá, ${first}!` : 'Olá!';
}

export function renderReply(kind: ReplyTemplateKind, data: ReplyTemplateData): RenderedReply {
  const request = `pedido ${data.protocolNumber} (${data.serviceName})`;
  let body: string[];
  let blanks: string[] = [];

  switch (kind) {
    case 'RECEIVED':
      body = [
        `Recebemos o seu ${request}.`,
        'A equipe vai conferir as informações. Se faltar alguma coisa, avisaremos por aqui.',
      ];
      break;
    case 'MISSING_DOCUMENT': {
      const items = [...new Set((data.missing || []).map((item) => `- ${item.label}${REASON_TEXT[item.reason]}`))];
      if (!items.length) blanks = [BLANKS.missing];
      body = [
        `Para continuar o seu ${request}, precisamos de:`,
        items.length ? items.join('\n') : `- ${BLANKS.missing}`,
        'Abra o pedido no portal ou no aplicativo e envie por lá. Se tiver dúvida, responda esta mensagem.',
      ];
      break;
    }
    case 'CONCLUDED':
      blanks = [BLANKS.result, BLANKS.delivery];
      body = [`O seu ${request} foi concluído.`, `O que foi feito: ${BLANKS.result}`, BLANKS.delivery];
      break;
    case 'NOT_ATTENDED':
      blanks = [BLANKS.reason, BLANKS.options];
      body = [`O seu ${request} não pôde ser atendido.`, `Motivo: ${BLANKS.reason}`, `O que você pode fazer: ${BLANKS.options}`];
      break;
  }

  return { kind, text: [greeting(data.citizenName), ...body].join('\n\n'), blanks };
}

/** Trechos que ainda não foram completados (a tela não deve enviar enquanto houver algum) */
export function openBlanks(text: string): string[] {
  return Object.values(BLANKS).filter((blank) => text.includes(blank));
}

/**
 * Modelo que combina com o cartão. Pedido aberto nunca recebe "concluído" nem
 * "não atendido": essa decisão é do servidor, que escolhe o modelo na tela.
 */
export function pickReplyTemplate(protocolStatus: ProtocolStatus, result: Pick<ReadinessResult, 'missing'>): ReplyTemplateKind {
  if (protocolStatus === 'CONCLUIDO') return 'CONCLUDED';
  if (protocolStatus === 'CANCELADO') return 'NOT_ATTENDED';
  return result.missing.length ? 'MISSING_DOCUMENT' : 'RECEIVED';
}
