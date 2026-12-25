import { useQuery } from '@tanstack/react-query'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import type { SenseInfo } from '@/lib/senses'
import { senseClass } from '@/lib/senses'

// Formato de GET /api/admin/readiness/:protocolId (backend/src/routes/readiness.routes.ts)
export type ReadinessStatus = 'READY' | 'MISSING' | 'REVIEW'
export type CardFeedback = 'ACCEPTED' | 'CORRECTED'

export interface ReadinessCheck {
  code: string
  label: string
  result: 'OK' | 'MISSING' | 'WARN'
  detail?: string
}

export interface MissingItem {
  kind: 'DOCUMENT' | 'FIELD' | 'LOCATION'
  label: string
  reason: 'NOT_SENT' | 'REJECTED' | 'EXPIRED'
}

export interface ReadinessCardData {
  status: ReadinessStatus
  checks: ReadinessCheck[]
  missing: MissingItem[]
  nextStep: { code: string; text: string; targetStatus: string | null } | null
  summary: string | null
  reply: { text: string; blanks: string[]; source: 'AI' | 'TEMPLATE' }
  askCitizenText: string | null
  templates: Array<{ kind: string; label: string; text: string; blanks: string[] }>
  usedAi: boolean
  feedback: CardFeedback | null
  generatedAt: string
}

export interface ReadinessView {
  mode: 'MANUAL' | 'ASSISTED' | 'READY'
  reason: 'MANUAL' | 'CLOSED' | 'NOT_PREPARED' | null
  card: ReadinessCardData | null
}

export const AI_NOTICE = 'Sugestão do assistente. Confira antes de usar.'

export const readinessKey = (protocolId: string) => ['protocol-readiness', protocolId]

/** Sem cartão (serviço manual, preparo pendente ou falha) devolve null e a tela fica como sempre foi */
export function useReadinessCard(protocolId: string): ReadinessCardData | null {
  const { apiRequest } = useAdminAuth()
  const query = useQuery<ReadinessView>({
    queryKey: readinessKey(protocolId),
    queryFn: async () => (await apiRequest(`/api/admin/readiness/${protocolId}`)).data,
    enabled: Boolean(protocolId),
    retry: false,
    // nunca mostrar "Pronto" guardado de uma visita anterior
    staleTime: 0,
    gcTime: 0,
    // o cidadão pode responder com a tela aberta, e o preparo sai a cada 2 minutos
    refetchInterval: ({ state }) => {
      const reason = state.data?.reason
      return state.status === 'error' || reason === 'MANUAL' || reason === 'CLOSED' ? false : 60_000
    },
  })
  return query.isError ? null : query.data?.card ?? null
}

// Mesmos códigos de NOTICE_CODES (backend/src/services/readiness/rules.ts):
// só avisam, não tiram o pedido de "Pronto"
const NOTICE_CODES = new Set(['DOCUMENTS_TO_CONFIRM', 'PENDINGS_OPTIONAL', 'DEADLINE', 'POSSIBLE_DUPLICATE'])

export function groupChecks(checks: ReadinessCheck[]) {
  const warnings = checks.filter((check) => check.result === 'WARN')
  return {
    review: warnings.filter((check) => !NOTICE_CODES.has(check.code)),
    notices: warnings.filter((check) => NOTICE_CODES.has(check.code)),
    ok: checks.filter((check) => check.result === 'OK'),
    // o que falta já vem item a item em `missing`; só a espera pelo cidadão não está lá
    waiting: checks.filter((check) => check.result === 'MISSING' && check.code === 'PENDINGS'),
  }
}

const STATUS_SENSE: Record<ReadinessStatus, SenseInfo> = {
  READY: { sense: 'done', label: 'Pronto', className: senseClass('done') },
  MISSING: { sense: 'waiting', label: 'Falta algo', className: senseClass('waiting') },
  REVIEW: { sense: 'progress', label: 'Precisa conferir', className: senseClass('progress') },
}

export const readinessSense = (status: ReadinessStatus) => STATUS_SENSE[status] ?? STATUS_SENSE.REVIEW

export const MISSING_REASON: Record<MissingItem['reason'], string> = {
  NOT_SENT: 'não enviado',
  REJECTED: 'recusado, precisa enviar de novo',
  EXPIRED: 'vencido, precisa de um atual',
}

/** O botão da etapa (cabeçalho) só fica em destaque quando ele É o próximo passo */
const STAGE_STEPS = new Set(['START', 'RESUME', 'ADVANCE_STAGE', 'DECIDE'])
export const isStageNextStep = (card: ReadinessCardData | null) => !card?.nextStep || STAGE_STEPS.has(card.nextStep.code)

export interface CitizenAsk {
  title: string
  text: string
  documents: string[]
  fields: string[]
  /** falta o local: não há campo do formulário para marcar, o pedido vai só no texto */
  textOnly: boolean
  /** o pedido inclui o local: a resposta tira o cartão de "Falta algo" */
  asksLocation: boolean
}

/**
 * O que pedir agora ao cidadão; null quando nada falta ou já foi pedido.
 * Uma pendência pede documentos OU informações: faltando os dois, os documentos
 * vão primeiro e o cartão continua sugerindo o resto.
 */
export function citizenAsk(card: ReadinessCardData | null): CitizenAsk | null {
  if (!card?.askCitizenText || card.nextStep?.code !== 'ASK_CITIZEN') return null
  const notAsked = card.missing.filter((item) => card.nextStep!.text.includes(item.label))
  const pool = notAsked.length ? notAsked : card.missing
  const wantsDocuments = pool.some((item) => item.kind === 'DOCUMENT')
  const now = pool.filter((item) => (item.kind === 'DOCUMENT') === wantsDocuments)
  const keep = new Set(now.map((item) => item.label))
  const later = card.missing.filter((item) => !keep.has(item.label))
  const text = card.askCitizenText
    .split('\n')
    .filter((line) => !later.some((item) => line === `- ${item.label}` || line.startsWith(`- ${item.label} (`)))
    .join('\n')
  const fields = now.filter((item) => item.kind === 'FIELD').map((item) => item.label)
  return {
    title: wantsDocuments ? 'Enviar documentos que faltam' : 'Completar informações do pedido',
    text,
    documents: wantsDocuments ? now.map((item) => item.label) : [],
    fields,
    textOnly: !wantsDocuments && fields.length === 0,
    asksLocation: now.some((item) => item.kind === 'LOCATION'),
  }
}

/** Trechos dos textos prontos que ainda precisam ser completados: "[escreva o motivo]" */
export const openBlanks = (text: string): string[] => [...new Set(text.match(/\[escreva[^\]]*\]/gi) || [])]
