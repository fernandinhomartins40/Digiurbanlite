'use client'

/**
 * Ajuda no pedido: Manual, Assistido ou Pronto. Só o administrador escolhe e a
 * troca vale na hora (rota própria, com a regra de "Pronto" conferida no
 * servidor). Não faz parte do botão "Salvar" do cadastro.
 */

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Lock, ShieldCheck } from 'lucide-react'
import { useAdminAuth, useAdminPermissions } from '@/contexts/AdminAuthContext'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'

type Mode = 'MANUAL' | 'ASSISTED' | 'READY'

interface ModeView {
  mode: Mode
  ready: { allowed: boolean; evaluated: number; accepted: number; minEvaluated: number; message: string }
  aiBlocked: boolean
}

const OPTIONS: Array<{ value: Mode; title: string; text: string }> = [
  { value: 'MANUAL', title: 'Manual', text: 'O pedido funciona como hoje, sem sugestões.' },
  { value: 'ASSISTED', title: 'Assistido', text: 'O sistema sugere respostas ao cidadão e mostra ao servidor o que conferir.' },
  { value: 'READY', title: 'Pronto', text: 'Igual ao Assistido, e o pedido completo entra em "Prontos para decidir", na Minha mesa.' },
]

export function ServiceAssistModeField({ serviceId }: { serviceId?: string }) {
  const { apiRequest } = useAdminAuth()
  const { hasMinRole } = useAdminPermissions()
  const { toast } = useToast()
  const isAdmin = hasMinRole('ADMIN')
  const [view, setView] = useState<ModeView | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState<Mode | null>(null)

  const load = useCallback(async () => {
    if (!serviceId || !isAdmin) return
    setFailed(false)
    try {
      setView(await apiRequest(`/api/admin/service-assist-mode/${serviceId}`))
    } catch {
      setFailed(true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviceId, isAdmin])

  useEffect(() => {
    void load()
  }, [load])

  const choose = async (mode: Mode) => {
    if (!view || saving || mode === view.mode) return
    setSaving(mode)
    try {
      setView(await apiRequest(`/api/admin/service-assist-mode/${serviceId}`, { method: 'PUT', body: JSON.stringify({ mode }) }))
      toast({ title: `Este serviço agora está em "${OPTIONS.find((option) => option.value === mode)!.title}".` })
    } catch (error: any) {
      toast({ title: 'O modo não foi mudado', description: error?.message, variant: 'destructive' })
      void load()
    } finally {
      setSaving(null)
    }
  }

  // gerente e coordenador não mudam o modo: nada a mostrar
  if (!isAdmin) return null

  return (
    <fieldset className="space-y-3 rounded-lg border p-4" aria-busy={Boolean(saving)}>
      <legend className="px-1 text-sm font-medium">Ajuda no pedido</legend>

      {!serviceId ? (
        <p className="text-sm text-gray-600">Esta escolha aparece depois de salvar o serviço. Ele começa em Manual, sem sugestões.</p>
      ) : failed ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-gray-600">
          Não foi possível carregar esta escolha.
          <Button type="button" variant="outline" size="sm" onClick={load}>Tentar de novo</Button>
        </div>
      ) : !view ? (
        <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" />Carregando…</p>
      ) : (
        <>
          <p className="text-xs text-gray-500">A troca vale na hora, sem precisar salvar o serviço. Dá para voltar para Manual quando quiser.</p>
          <div className="space-y-2">
            {OPTIONS.map((option) => {
              const active = view.mode === option.value
              const locked = option.value === 'READY' && !active && !view.ready.allowed
              return (
                <label
                  key={option.value}
                  className={`flex items-start gap-3 rounded-lg border p-3 ${active ? 'border-primary bg-primary/5' : ''} ${locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                >
                  <input
                    type="radio"
                    name="assist-mode"
                    className="mt-1 h-4 w-4 shrink-0 accent-[hsl(var(--primary))]"
                    checked={active}
                    disabled={locked || Boolean(saving)}
                    onChange={() => choose(option.value)}
                  />
                  <span className="min-w-0 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      {option.title}
                      {saving === option.value && <Loader2 className="h-4 w-4 animate-spin" aria-label="Salvando" />}
                      {locked && <Lock className="h-3.5 w-3.5 text-gray-500" aria-label="Ainda bloqueado" />}
                    </span>
                    <span className="block text-gray-600">{option.text}</span>
                    {option.value === 'READY' && !view.ready.allowed && (
                      <span className="mt-1 block text-gray-600">
                        {active ? <><strong>Continua ligado, mas vale conferir.</strong> {view.ready.message}</> : <><strong>O que falta:</strong> {view.ready.message}</>}
                        {' '}A avaliação é feita pelo servidor, no cartão de cada pedido
                        {view.mode === 'MANUAL' ? ', com o serviço em Assistido.' : '.'}
                      </span>
                    )}
                  </span>
                </label>
              )
            })}
          </div>
          {view.aiBlocked && (
            <p className="flex items-start gap-2 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span><strong>Esta área não usa IA externa.</strong> Os dados salvos do cidadão, a leitura de documentos e a conferência funcionam sem ela.</span>
            </p>
          )}
        </>
      )}
    </fieldset>
  )
}
