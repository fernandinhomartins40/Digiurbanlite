/**
 * Situação do pedido com as MESMAS palavras e cores em todo o portal do cidadão
 * (início, lista de pedidos e detalhe). Vem da tabela de sentidos (lib/senses.ts).
 */
import { protocolSense } from './senses';

export interface CitizenStatusInfo {
  label: string;
  className: string;
}

/**
 * `openCitizenPendings` manda: > 0 mostra "Aguardando você" mesmo com outro status; 0 num pedido
 * em pendência = a pessoa já respondeu e a prefeitura está conferindo
 */
export function citizenStatusInfo(status: string, openCitizenPendings = 0): CitizenStatusInfo {
  if (status === 'PENDENCIA' && openCitizenPendings === 0) return protocolSense('PROGRESSO', 'citizen');
  return protocolSense(status, 'citizen', openCitizenPendings > 0);
}
