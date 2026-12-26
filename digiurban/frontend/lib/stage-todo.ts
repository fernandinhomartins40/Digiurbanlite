/**
 * O que a equipe precisa fazer antes de concluir a etapa, em uma frase, e a aba onde se faz.
 * Vem da conferência da etapa (validateStageConditions no backend), que recusa a conclusão.
 */
export interface StageTodo { text: string; tab: 'documentos' | 'dados' | 'documentos-gerados' | 'pendencias'; action: string }

interface StageCheck {
  canProgress?: boolean
  missingDocuments?: string[]
  awaitingReviewDocuments?: string[]
  rejectedDocuments?: string[]
  missingFormFields?: string[]
  missingGeneratedDocuments?: string[]
}

export function stageTodo(check?: StageCheck | null): StageTodo | null {
  if (!check || check.canProgress !== false) return null
  if (check.awaitingReviewDocuments?.length) return { text: 'Conferir os documentos que a pessoa enviou.', tab: 'documentos', action: 'Ver os documentos' }
  if (check.rejectedDocuments?.length || check.missingDocuments?.length) return { text: 'Faltam documentos da pessoa para concluir esta etapa.', tab: 'documentos', action: 'Ver os documentos' }
  if (check.missingFormFields?.length) return { text: 'Conferir as respostas da pessoa.', tab: 'dados', action: 'Ver as respostas' }
  if (check.missingGeneratedDocuments?.length) return { text: 'Gerar e assinar o documento desta etapa.', tab: 'documentos-gerados', action: 'Gerar documento' }
  return { text: 'Há pendências sem resposta.', tab: 'pendencias', action: 'Ver as pendências' }
}
