'use client'

/** "Leia para a pessoa e confirme": o pedido inteiro em texto, antes de enviar */

import { ArrowLeft, Loader2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { isEmpty, ORIGIN_LABEL, showValue, type FieldState } from './counter-form'

interface CounterReviewProps {
  citizenName: string
  serviceName: string
  departmentName?: string
  description: string
  states: FieldState[]
  documents: string[]
  missingDocuments: string[]
  sending: boolean
  error: string | null
  onBack: () => void
  onSend: () => void
}

function Line({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="py-2.5">
      <dt className="text-sm text-gray-600">{label}</dt>
      <dd className="whitespace-pre-line break-words text-base text-gray-900">
        {value}
        {note && <span className="block text-xs text-gray-600">{note}</span>}
      </dd>
    </div>
  )
}

export function CounterReview(props: CounterReviewProps) {
  const { states, sending, error } = props
  const own = states.filter((state) => !state.field.personal)
  const filled = own.filter((state) => !isEmpty(state.value) && showValue(state.value).trim() !== props.description)
  const blank = own.filter((state) => isEmpty(state.value)).map((state) => state.field.title)
  const personal = states.filter((state) => state.field.personal && !isEmpty(state.value))

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-gray-900">Leia para a pessoa e confirme</h2>
        <p className="text-sm text-gray-600">Se algo estiver errado, volte e corrija. O pedido só é enviado no botão abaixo.</p>
      </div>

      <dl className="divide-y rounded-2xl border px-4">
        <Line label="Pedido de" value={props.citizenName} />
        <Line label="Serviço" value={props.serviceName} note={props.departmentName} />
        <Line label="O que a pessoa precisa" value={props.description} />
        {filled.map(({ field, value, from }) => (
          <Line
            key={field.id}
            label={field.title}
            value={showValue(value)}
            note={from ? `Veio ${ORIGIN_LABEL[from.origin]}${from.confidence === 'LOW' ? '. Confira com atenção.' : ''}` : undefined}
          />
        ))}
        {props.documents.length > 0 && <Line label="Documentos anexados" value={props.documents.join('\n')} />}
        {props.missingDocuments.length > 0 && <Line label="Documentos que não foram anexados" value={props.missingDocuments.join('\n')} />}
        {blank.length > 0 && <Line label="Ficou em branco" value={blank.join(', ')} />}
      </dl>

      {personal.length > 0 && (
        <details className="rounded-2xl border px-4">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-gray-900">Dados da pessoa que vão no pedido ({personal.length})</summary>
          <dl className="divide-y border-t">
            {personal.map(({ field, value }) => <Line key={field.id} label={field.title} value={showValue(value)} />)}
          </dl>
        </details>
      )}

      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button type="button" variant="outline" onClick={props.onBack} disabled={sending}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          Voltar e corrigir
        </Button>
        <Button type="button" onClick={props.onSend} disabled={sending}>
          {sending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="mr-2 h-4 w-4" aria-hidden="true" />}
          {sending ? 'Enviando…' : 'A pessoa confirmou, enviar'}
        </Button>
      </div>
    </div>
  )
}
