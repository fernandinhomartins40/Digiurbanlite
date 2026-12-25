'use client'

/** Pedido registrado: número para entregar e, se a pessoa quiser, guardar os dados */

import { CheckCircle, Printer, RotateCcw, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SaveCardPrompt } from '@/components/citizen/cards/SaveCardPrompt'
import type { CardDraft } from '@/components/citizen/cards/card-kinds'

interface CounterDoneProps {
  number: string
  citizenName: string
  serviceName: string
  drafts: CardDraft[]
  onSaveCard: (draft: CardDraft) => Promise<unknown>
  onSamePerson: () => void
  onNextPerson: () => void
}

export function CounterDone(props: CounterDoneProps) {
  return (
    <div className="mx-auto max-w-xl space-y-5 text-center">
      <CheckCircle className="mx-auto h-14 w-14 text-green-600" aria-hidden="true" />
      <div role="status">
        <p className="text-sm text-gray-600">Pedido registrado para {props.citizenName}</p>
        <p className="text-sm text-gray-600">{props.serviceName}</p>
        <div className="mt-4 rounded-2xl border bg-gray-50 py-4">
          <p className="text-sm text-gray-600">Número do pedido</p>
          <p className="break-words px-2 text-2xl font-bold text-gray-900 sm:text-3xl">{props.number}</p>
        </div>
      </div>
      <p className="text-sm text-gray-600">
        Entregue este número à pessoa. Ela acompanha em &quot;Meus pedidos&quot; no portal do cidadão ou pelo atendimento.
      </p>
      <div className="print:hidden">
        <SaveCardPrompt audience="staff" drafts={props.drafts} onSave={props.onSaveCard} />
      </div>
      <div className="flex flex-col justify-center gap-2 sm:flex-row sm:flex-wrap print:hidden">
        <Button type="button" variant="outline" onClick={() => window.print()}>
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
          Imprimir comprovante
        </Button>
        <Button type="button" variant="outline" onClick={props.onSamePerson}>
          <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
          Outro serviço para esta pessoa
        </Button>
        <Button type="button" onClick={props.onNextPerson}>
          <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
          Atender outra pessoa
        </Button>
      </div>
    </div>
  )
}
