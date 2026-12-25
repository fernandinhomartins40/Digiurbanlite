'use client'

/**
 * "O que a pessoa precisa?" — o servidor escreve o relato e o sistema acha o
 * serviço. A lista de serviços continua logo abaixo, sempre à vista.
 * O relato fica só na memória desta tela.
 */

import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Loader2, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { counterCalls, MAX_TEXT, messageOf, MIN_TEXT, useCounterApi, type UnderstandResult, type UnderstoodService } from './counter-api'

interface NeedBoxProps {
  citizenId: string
  text: string
  onText: (text: string) => void
  /** false = serviço de outra secretaria, que este servidor não atende */
  canServe: (serviceId: string) => boolean
  onPick: (service: UnderstoodService, chosen: boolean, usedAi: boolean) => void
}

export function NeedBox({ citizenId, text, onText, canServe, onPick }: NeedBoxProps) {
  const api = useCounterApi()
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<UnderstandResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** só a última busca vale; ao sair da tela, nenhuma */
  const turn = useRef(0)
  useEffect(() => () => { turn.current++ }, [])

  const search = async () => {
    const mine = ++turn.current
    setLoading(true)
    setError(null)
    setResult(null)
    try {
      const data = await counterCalls.understand(api, { citizenId, text: text.trim() })
      if (mine === turn.current) setResult(data)
    } catch (failure) {
      if (mine === turn.current) setError(messageOf(failure, 'Não consegui ajudar agora. Escolha o serviço na lista abaixo.'))
    } finally {
      if (mine === turn.current) setLoading(false)
    }
  }

  const change = (value: string) => {
    turn.current++
    setLoading(false)
    setResult(null)
    setError(null)
    onText(value)
  }

  const options = result?.services.filter((service) => canServe(service.id)) || []
  const others = result?.services.filter((service) => !canServe(service.id)) || []
  const chosen = options.find((service) => service.id === result?.chosenServiceId)

  return (
    <section className="space-y-3 rounded-2xl border p-4" aria-label="Achar o serviço pelo que a pessoa precisa">
      <div className="space-y-1.5">
        <Label htmlFor="balcao-need">O que a pessoa precisa?</Label>
        <Textarea
          id="balcao-need"
          value={text}
          onChange={(event) => change(event.target.value)}
          placeholder="Exemplo: quer podar a árvore na frente da casa, os galhos estão na fiação"
          rows={3}
          maxLength={MAX_TEXT}
          autoComplete="off"
          className="resize-none"
          aria-describedby="balcao-need-hint"
        />
        <p id="balcao-need-hint" className="text-xs text-gray-500">Escreva com as palavras da pessoa. Se preferir, escolha direto na lista abaixo.</p>
      </div>
      <Button
        type="button"
        variant={options.length ? 'outline' : 'default'}
        className="w-full sm:w-auto"
        onClick={search}
        disabled={loading || text.trim().length < MIN_TEXT}
      >
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="mr-2 h-4 w-4" aria-hidden="true" />}
        {loading ? 'Procurando…' : 'Achar o serviço'}
      </Button>

      <div aria-live="polite" className="space-y-2">
        {error && <p className="text-sm text-gray-700">{error}</p>}
        {result && !options.length && (
          <p className="text-sm text-gray-700">
            {others.length
              ? `Isto parece ser com ${others[0].department?.name || 'outra secretaria'}: "${others[0].name}". Oriente a pessoa a procurar esse setor ou escolha na lista abaixo.`
              : 'Não encontrei um serviço para isso. Escreva de outro jeito ou escolha na lista abaixo.'}
          </p>
        )}
        {options.length > 0 && (
          <>
            <p className="text-sm font-medium text-gray-900">{chosen ? 'Achei este serviço:' : 'Pode ser um destes. Confirme com a pessoa:'}</p>
            {options.map((service) => (
              <div key={service.id} className="flex flex-col gap-3 rounded-xl border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="break-words font-medium text-gray-900">{service.name}</p>
                  <p className="break-words text-sm text-gray-600">{service.department?.name}</p>
                </div>
                <Button
                  type="button"
                  variant={service === chosen ? 'default' : 'outline'}
                  className="shrink-0"
                  onClick={() => onPick(service, service === chosen, Boolean(result?.usedAi))}
                  aria-label={`Preencher o pedido: ${service.name}`}
                >
                  Preencher o pedido
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  )
}
