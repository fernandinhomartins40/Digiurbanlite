'use client'

/** Um campo do pedido, com a origem do valor e as outras opções encontradas */

import { useState, type MouseEvent } from 'react'
import { Label } from '@/components/ui/label'
import { Button } from '@/components/ui/button'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ServiceFormField } from '@/components/forms/ServiceFormField'
import { senseClass } from '@/lib/senses'
import { isEmpty, ORIGIN_LABEL, showValue, type FieldState, type FieldValue } from './counter-form'

interface CounterFieldRowProps {
  state: FieldState
  onType: (fieldId: string, value: FieldValue) => void
}

/** Mantém o cursor no campo: ao sair dele aparece um aviso, o botão desce e o clique se perdia */
export const keepFocus = (event: MouseEvent) => event.preventDefault()

export function CounterFieldRow({ state, onType }: CounterFieldRowProps) {
  const { field, value, suggestions, from, conflict } = state
  const change = (next: FieldValue) => onType(field.id, next)
  /** redesenha o campo ao usar uma opção, para sumir o aviso de "obrigatório" */
  const [uses, setUses] = useState(0)
  const use = (next: FieldValue) => {
    change(next)
    setUses((count) => count + 1)
  }
  const others = suggestions.filter((item) => item !== from)

  return (
    <div id={`balcao-field-${field.id}`} className="scroll-mt-24 space-y-1.5">
      {field.kind === 'boolean' ? (
        <div className="space-y-2">
          <Label id={`balcao-label-${field.id}`}>
            {field.title}
            {field.required && <span className="ml-1 text-red-500">*</span>}
          </Label>
          <RadioGroup
            aria-labelledby={`balcao-label-${field.id}`}
            value={value === true ? 'sim' : value === false ? 'nao' : ''}
            onValueChange={(answer) => change(answer === 'sim')}
            className="flex gap-3"
          >
            {[['sim', 'Sim'], ['nao', 'Não']].map(([answer, label]) => (
              <label key={answer} className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-4 text-sm text-gray-900">
                <RadioGroupItem value={answer} />
                {label}
              </label>
            ))}
          </RadioGroup>
        </div>
      ) : (
        <ServiceFormField key={uses} field={field.view} value={value ?? ''} onChange={change} />
      )}

      {from && (
        <p className="text-xs text-gray-600">
          Veio {ORIGIN_LABEL[from.origin]}.{from.confidence === 'LOW' ? ' Confira com a pessoa.' : ''}
        </p>
      )}

      {others.length > 0 && (
        <div className="space-y-2 rounded-xl bg-gray-50 p-3">
          {conflict ? <span className={senseClass('waiting')}>Pergunte qual está certo</span> : <p className="text-xs text-gray-600">Também encontrei:</p>}
          {others.map((item) => (
            <div key={`${item.origin}-${String(item.value)}`} className="flex items-center justify-between gap-3">
              <p className="min-w-0 break-words text-sm text-gray-900">
                {showValue(item.value)} <span className="text-gray-600">({ORIGIN_LABEL[item.origin]})</span>
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="shrink-0"
                onMouseDown={keepFocus}
                onClick={() => use(item.value)}
                aria-label={`Usar ${showValue(item.value)} em ${field.title}`}
              >
                Usar
              </Button>
            </div>
          ))}
          {conflict && !field.required && (
            <Button type="button" size="sm" variant="ghost" onMouseDown={keepFocus} onClick={() => use('')}>
              Deixar em branco
            </Button>
          )}
        </div>
      )}
      {!from && !isEmpty(value) && suggestions.length > 0 && <p className="text-xs text-gray-600">Vale o que você digitou.</p>}
    </div>
  )
}
