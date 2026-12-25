/**
 * O relato da lista de serviços até a tela do pedido. Fica SÓ na memória desta
 * aba: nunca no endereço da página nem no armazenamento do navegador. Recarregou
 * a página, perde a ajuda e o pedido segue normalmente.
 */

import type { UnderstoodService } from './types';

interface AssistDraft {
  citizenId: string;
  serviceId: string;
  text: string;
  /** quando a pessoa começou a escrever, para a medição */
  startedAt: number;
  /** sugestões já recebidas */
  service: UnderstoodService | null;
  /** o servidor já preparou este serviço por inteiro; false = vale perguntar de novo */
  complete: boolean;
}

const MAX_AGE_MS = 30 * 60 * 1000;
let draft: (AssistDraft & { savedAt: number }) | null = null;

export function saveDraft(next: AssistDraft): void {
  draft = { ...next, savedAt: Date.now() };
}

export function readDraft(serviceId: string, citizenId: string | undefined): AssistDraft | null {
  if (draft && (Date.now() - draft.savedAt > MAX_AGE_MS || (citizenId && draft.citizenId !== citizenId))) draft = null;
  return draft && citizenId && draft.serviceId === serviceId ? draft : null;
}

export function clearDraft(): void {
  draft = null;
}
