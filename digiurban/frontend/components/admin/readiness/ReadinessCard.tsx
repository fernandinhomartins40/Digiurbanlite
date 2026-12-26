'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertCircle, CheckCircle2, ChevronDown, Info, MessageSquare, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { StageTodo } from '@/lib/stage-todo'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import {
  AI_NOTICE,
  CardFeedback,
  citizenAsk,
  CitizenAsk,
  groupChecks,
  MISSING_REASON,
  ReadinessCardData,
  readinessKey,
  readinessSense,
  ReadinessView,
} from './readiness'

interface ReadinessCardProps {
  protocolId: string
  card: ReadinessCardData
  onAskCitizen: (ask: CitizenAsk) => void
  onReply: () => void
  /** a pessoa respondeu: leva até a resposta */
  onReviewAnswer?: () => void
  /** o que a equipe faz antes de concluir a etapa; vale mais que "concluir a etapa" */
  todo?: StageTodo | null
  onOpenTab?: (tab: string) => void
}

/** Cartão no topo do pedido: em que pé está, o que falta e o que fazer agora */
export function ReadinessCard({ protocolId, card, onAskCitizen, onReply, onReviewAnswer, todo, onOpenTab }: ReadinessCardProps) {
  const sense = readinessSense(card.status)
  const { review, notices, ok, waiting } = groupChecks(card.checks)
  const ask = citizenAsk(card)

  return (
    <Card data-testid="readiness-card">
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className={sense.className}>{sense.label}</span>
          <h2 className="text-sm font-semibold text-foreground">Conferência do pedido</h2>
        </div>

        {card.nextStep && (
          <div>
            <p className="text-xs font-medium text-muted-foreground">Próximo passo</p>
            <p className="text-base font-semibold text-foreground">{todo?.text || card.nextStep.text}</p>
          </div>
        )}

        {card.summary && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Resumo do pedido</p>
            <p className="whitespace-pre-line text-sm text-foreground">{card.summary}</p>
          </div>
        )}

        {(card.missing.length > 0 || waiting.length > 0) && (
          <Points
            title="O que falta"
            icon={<AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lg-orange)]" />}
            items={[
              ...card.missing.map((item) => ({ label: item.label, detail: MISSING_REASON[item.reason] })),
              ...waiting,
            ]}
          />
        )}
        {review.length > 0 && (
          <Points
            title="Confira antes de decidir"
            icon={<AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--lg-blue)]" />}
            items={review}
          />
        )}
        {notices.length > 0 && (
          <Points
            title="Avisos (não impedem a decisão)"
            icon={<Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />}
            items={notices}
          />
        )}
        {ok.length > 0 && (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--lg-green)]" />
              {ok.length === 1 ? '1 item conferido está certo' : `${ok.length} itens conferidos estão certos`}
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
            <ul className="mt-2 space-y-1 pl-6 text-sm text-foreground">
              {ok.map((check) => (
                <li key={check.code}>
                  {check.label}
                  {check.detail && <span className="text-muted-foreground">: {check.detail}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}

        <div className="flex flex-wrap gap-2">
          {ask && (
            <Button size="sm" onClick={() => onAskCitizen(ask)}>
              Pedir ao cidadão
            </Button>
          )}
          {todo && onOpenTab && (
            <Button size="sm" onClick={() => onOpenTab(todo.tab)}>
              {todo.action}
            </Button>
          )}
          {onReviewAnswer && card.nextStep?.code === 'REVIEW_ANSWER' && (
            <Button size="sm" onClick={onReviewAnswer}>
              Ver o que a pessoa respondeu
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onReply}>
            <MessageSquare className="mr-2 h-4 w-4" />
            Ver resposta sugerida
          </Button>
        </div>

        <Feedback protocolId={protocolId} card={card} />
      </CardContent>
    </Card>
  )
}

function Points({ title, icon, items }: { title: string; icon: React.ReactNode; items: Array<{ label: string; detail?: string }> }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="space-y-1.5">
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex items-start gap-2 text-sm">
            {icon}
            <span className="min-w-0 break-words text-foreground">
              <span className="font-medium">{item.label}</span>
              {item.detail && <span className="text-muted-foreground">: {item.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Feedback({ protocolId, card }: { protocolId: string; card: ReadinessCardData }) {
  const { apiRequest } = useAdminAuth()
  const queryClient = useQueryClient()
  const [saving, setSaving] = useState(false)

  const save = async (feedback: CardFeedback) => {
    setSaving(true)
    try {
      await apiRequest(`/api/admin/readiness/${protocolId}/feedback`, { method: 'POST', body: JSON.stringify({ feedback }) })
      queryClient.setQueryData<ReadinessView>(readinessKey(protocolId), (view) =>
        view?.card ? { ...view, card: { ...view.card, feedback } } : view
      )
    } catch (error: any) {
      // 409: o cartão deixou de existir (pedido encerrado ou serviço voltou ao modo manual)
      if (error?.status === 409) void queryClient.invalidateQueries({ queryKey: readinessKey(protocolId) })
      else toast.error('Não foi possível guardar a sua avaliação. Tente de novo.')
    } finally {
      setSaving(false)
    }
  }

  const option = (feedback: CardFeedback, label: string) => (
    <Button
      size="sm"
      variant="outline"
      aria-pressed={card.feedback === feedback}
      disabled={saving || card.feedback === feedback}
      onClick={() => save(feedback)}
    >
      {card.feedback === feedback && <CheckCircle2 className="mr-2 h-4 w-4" />}
      {label}
    </Button>
  )

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3">
      <p className="mr-auto min-w-0 text-sm text-muted-foreground">
        {card.usedAi && (
          <span className="flex items-start gap-2">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
            {AI_NOTICE}
          </span>
        )}
        {card.feedback === 'ACCEPTED'
          ? 'Você marcou que a conferência está certa.'
          : card.feedback === 'CORRECTED'
            ? 'Anotado. Siga pelo que você conferiu.'
            : 'Esta conferência está certa?'}
      </p>
      <div className="flex gap-2">
        {option('ACCEPTED', 'Está certo')}
        {option('CORRECTED', 'Corrigir')}
      </div>
    </div>
  )
}
