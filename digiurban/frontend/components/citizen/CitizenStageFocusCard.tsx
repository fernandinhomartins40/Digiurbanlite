'use client'

import { Button } from '@/components/ui/button'

interface CitizenStageFocusCardProps {
  citizenPendings: Array<{ id: string; type: string; title?: string; description: string }>
  onGoToPendings: () => void
}

/** Só aparece quando falta uma resposta da pessoa. Onde o pedido está e o prazo ficam no cabeçalho. */
export function CitizenStageFocusCard({ citizenPendings, onGoToPendings }: CitizenStageFocusCardProps) {
  if (!citizenPendings.length) return null
  const onlyDocuments = citizenPendings.every((pending) => pending.type === 'DOCUMENT')
  return (
    <section className="space-y-3 rounded-2xl border border-orange-200 bg-orange-50 p-4 sm:p-5">
      <h2 className="font-semibold text-orange-900">A prefeitura precisa de você</h2>
      <ul className="space-y-2">
        {citizenPendings.slice(0, 3).map((pending) => (
          <li key={pending.id} className="whitespace-pre-line break-words text-sm text-orange-900">{pending.description.length > 160 && pending.title ? pending.title : pending.description}</li>
        ))}
        {citizenPendings.length > 3 && <li className="text-sm text-orange-900">e mais {citizenPendings.length - 3}</li>}
      </ul>
      <Button onClick={onGoToPendings} className="w-full sm:w-auto">{onlyDocuments ? 'Enviar documento' : 'Responder'}</Button>
    </section>
  )
}
