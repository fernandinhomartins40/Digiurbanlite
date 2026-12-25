import { useEffect, useRef } from 'react'
import { getFullApiUrl } from '@/lib/api-config'

/** Sem mexer na tela por este tempo, o relógio para */
const IDLE_MS = 60_000
const MAX_MS = 24 * 60 * 60 * 1000

/** Tempo ativo por pedido. Só em memória: sobrevive à ida até "Criar pendência" e volta. */
const activeMs = new Map<string, number>()

/** Medição sem dado pessoal. Qualquer erro é ignorado: nunca atrapalha o pedido. */
function send(body: { event: 'STAFF_DECISION' | 'STAFF_ASKED_CITIZEN'; serviceId: string; durationMs?: number }) {
  return fetch(getFullApiUrl('/assist-metrics'), {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => undefined)
}

export function reportAskedCitizen(serviceId?: string) {
  if (serviceId) void send({ event: 'STAFF_ASKED_CITIZEN', serviceId })
}

async function reportDecision(protocolId: string) {
  const durationMs = Math.min(Math.round(activeMs.get(protocolId) || 0), MAX_MS)
  activeMs.delete(protocolId)
  try {
    const response = await fetch(getFullApiUrl(`/protocols/${protocolId}`), { credentials: 'include' })
    const serviceId = (await response.json())?.data?.service?.id
    if (serviceId) await send({ event: 'STAFF_DECISION', serviceId, durationMs })
  } catch {
    // medição nunca atrapalha
  }
}

/** Conta só com a aba à vista e a pessoa mexendo na tela */
export function useActiveTime(protocolId: string, enabled = true) {
  useEffect(() => {
    if (!enabled || !protocolId) return
    let last = Date.now()
    let lastActivity = last
    let visible = !document.hidden

    const count = () => {
      const now = Date.now()
      if (visible) {
        const until = Math.min(now, lastActivity + IDLE_MS)
        if (until > last) activeMs.set(protocolId, (activeMs.get(protocolId) || 0) + until - last)
      }
      last = now
    }
    const onActivity = () => {
      count()
      lastActivity = last
    }
    const onVisibility = () => {
      count()
      visible = !document.hidden
      if (visible) lastActivity = last
    }

    const events = ['pointerdown', 'pointermove', 'keydown', 'scroll'] as const
    events.forEach((name) => window.addEventListener(name, onActivity, { passive: true, capture: true }))
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      count()
      events.forEach((name) => window.removeEventListener(name, onActivity, { capture: true }))
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [protocolId, enabled])
}

const isClosed = (status: string) => status === 'CONCLUIDO' || status === 'CANCELADO'

/** Da abertura à decisão: envia quando o pedido aberto nesta tela passa a concluído ou cancelado */
export function useDecisionMetric(protocolId: string, status: string) {
  useActiveTime(protocolId, !isClosed(status))
  const previous = useRef({ protocolId, status })
  // depois do useActiveTime: a última contagem já entrou quando este efeito roda
  useEffect(() => {
    const before = previous.current
    previous.current = { protocolId, status }
    if (before.protocolId === protocolId && !isClosed(before.status) && isClosed(status)) void reportDecision(protocolId)
  }, [protocolId, status])
}
