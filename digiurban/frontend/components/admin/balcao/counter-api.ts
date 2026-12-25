'use client'

/**
 * Chamadas do balcão. A ajuda (relato, foto, fichas) nunca trava o atendimento:
 * tem tempo máximo e quem chama segue sem ela. Nada vai para o console nem para
 * o armazenamento do navegador.
 */

import { useCallback, useRef } from 'react'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { getFullApiUrl } from '@/lib/api-config'
import type { CardSuggestion } from '@/components/citizen/cards/card-kinds'

export type Suggestion = CardSuggestion

export interface CounterCitizen {
  id: string
  name: string
  cpf?: string
  email?: string
  phone?: string
}

/** Item de GET /api/services (só o que o balcão usa) */
export interface CounterService {
  id: string
  name: string
  description?: string | null
  department?: { id: string; name: string; code?: string }
  destination?: 'FILA' | 'APP'
  appAction?: string | null
  moduleType?: string | null
  assistMode?: string | null
  formSchema?: any
  formFieldsConfig?: any
  enabledFields?: any
  requiresDocuments?: boolean
  requiredDocuments?: any
}

export interface UnderstoodService {
  id: string
  name: string
  description: string | null
  department: { id: string; name: string } | null
  assisted: boolean
  fields: Array<{ fieldId: string; title: string; conflict: boolean; suggestions: Suggestion[] }>
  usedCards: Array<{ id: string }>
  cardChoices: Array<{ id: string }>
}

export interface UnderstandResult {
  chosenServiceId: string | null
  services: UnderstoodService[]
  usedAi: boolean
  message: string | null
}

export const MIN_TEXT = 3
export const MAX_TEXT = 1000

interface CallOptions {
  method?: string
  body?: unknown
  timeoutMs?: number
}

export type CounterApi = (path: string, options?: CallOptions) => Promise<any>

/** apiRequest muda a cada atualização do contexto; aqui a função fica estável */
export function useCounterApi(): CounterApi {
  const { apiRequest } = useAdminAuth()
  const ref = useRef(apiRequest)
  ref.current = apiRequest
  return useCallback(async (path, { method = 'GET', body, timeoutMs = 20000 } = {}) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const payload = body === undefined ? {} : { body: body instanceof FormData ? body : JSON.stringify(body) }
      return await ref.current(path, { method, signal: controller.signal, ...payload })
    } finally {
      clearTimeout(timer)
    }
  }, [])
}

/** Frase para mostrar. Sem `status` é falha de conexão ou demora, com texto do navegador em inglês. */
export function messageOf(error: any, fallback: string): string {
  if (error?.status === 401) return 'Sua sessão terminou. Entre de novo para continuar.'
  return error?.status && error.status < 500 && error.message && error.message !== 'Erro desconhecido' ? error.message : fallback
}

const cardsPath = (citizenId: string, rest = '') => `/api/admin/citizen-cards/${encodeURIComponent(citizenId)}${rest}`

export const counterCalls = {
  understand: (
    api: CounterApi,
    body: { citizenId: string; text: string; serviceId?: string; documentSuggestions?: Suggestion[]; filled?: string[] }
  ): Promise<UnderstandResult> => api('/api/admin/assist/understand', { method: 'POST', body }).then((response) => response.data),

  readDocument: (
    api: CounterApi,
    input: { file: File; serviceId: string; document: string }
  ): Promise<{ read: boolean; documentLabel: string | null; suggestions: Suggestion[]; message: string | null }> => {
    const body = new FormData()
    body.append('serviceId', input.serviceId)
    body.append('document', input.document)
    body.append('file', input.file)
    return api('/api/admin/assist/read-document', { method: 'POST', body, timeoutMs: 45000 }).then((response) => response.data)
  },

  cardsForService: (api: CounterApi, citizenId: string, serviceId: string) => api(cardsPath(citizenId, `/for-service/${encodeURIComponent(serviceId)}`)),
  confirmCard: (api: CounterApi, citizenId: string, cardId: string) => api(cardsPath(citizenId, `/${encodeURIComponent(cardId)}/confirm`), { method: 'POST' }),
  cardUsed: (api: CounterApi, citizenId: string, cardId: string, protocolId: string) =>
    api(cardsPath(citizenId, `/${encodeURIComponent(cardId)}/used`), { method: 'POST', body: { protocolId } }),
  cardDrafts: (api: CounterApi, citizenId: string, serviceId: string, formData: Record<string, unknown>) =>
    api(cardsPath(citizenId, '/drafts'), { method: 'POST', body: { serviceId, formData } }),
  saveCard: (api: CounterApi, citizenId: string, body: { serviceId: string; kind: string; label: string; data: unknown }) =>
    api(cardsPath(citizenId), { method: 'POST', body }),
}

export interface CounterMetric {
  serviceId: string
  durationMs: number
  fieldsTotal: number
  fieldsTyped: number
  fieldsSuggested: number
  fieldsCorrected: number
}

/** Medição sem dado pessoal. Falha aqui nunca aparece nem atrapalha o atendimento. */
export function sendCounterMetric(metric: CounterMetric): void {
  void fetch(getFullApiUrl('/api/assist-metrics'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'COUNTER_REQUEST_SENT', ...metric, durationMs: Math.max(0, Math.round(metric.durationMs)) }),
  }).catch(() => undefined)
}

export class SendError extends Error {}

const SEND_FAILED = 'O pedido não foi aceito agora. Tente de novo em alguns instantes.'

/** Envia o pedido em nome da pessoa (canal BALCAO), pela mesma rota do formulário comum */
export async function sendCounterRequest(input: {
  serviceId: string
  citizenId: string
  description: string
  formData: Record<string, unknown>
  files: Array<{ name: string; file: File }>
  /** troca o código do campo pelo nome nas frases de erro */
  titles: Record<string, string>
}): Promise<{ id: string; number: string }> {
  const body = new FormData()
  body.append('description', input.description)
  body.append('priority', '3')
  body.append('adminCitizenId', input.citizenId)
  if (Object.keys(input.formData).length) body.append('customFormData', JSON.stringify(input.formData))
  // o servidor liga cada arquivo ao documento pedido por esta lista, na mesma ordem
  if (input.files.length) body.append('documentTypes', JSON.stringify(input.files.map((item) => item.name)))
  input.files.forEach((item) => body.append('documents', item.file))

  let response: Response
  try {
    response = await fetch(getFullApiUrl(`/api/citizen/services/${encodeURIComponent(input.serviceId)}/request`), { method: 'POST', body, credentials: 'include' })
  } catch {
    throw new SendError('A conexão caiu durante o envio. Antes de enviar de novo, veja em Protocolos se o pedido já entrou.')
  }
  const data = await response.json().catch(() => null)
  if (response.ok && data?.protocol?.number) return { id: String(data.protocol.id), number: String(data.protocol.number) }
  if (response.ok) throw new SendError('O pedido pode ter entrado, mas o número não chegou. Veja em Protocolos antes de enviar de novo.')
  if (response.status === 401) throw new SendError('Sua sessão terminou. Entre de novo para continuar.')

  const details: string[] = Array.isArray(data?.details) ? data.details.filter((item: unknown) => typeof item === 'string') : []
  if (response.status === 400 && details.length) {
    const said = details.slice(0, 2).map((item) => item.replace(/'([^']+)'/g, (_all, id) => `"${input.titles[id] || id}"`))
    throw new SendError(`${said.join('. ')}.`)
  }
  const message = typeof data?.error === 'string' ? data.error : ''
  // algumas frases antigas do servidor têm letras trocadas ("inv+ílido"): não mostrar
  throw new SendError(response.status < 500 && message && !/\+[^\s\d]|�/.test(message) ? message : SEND_FAILED)
}
