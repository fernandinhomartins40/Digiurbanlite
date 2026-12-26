'use client'

/**
 * Resultado do assistente: em cada serviço, os pedidos do modo Manual ao lado
 * dos pedidos com ajuda. Todo número vem com a quantidade que o sustenta.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAdminAuth, useAdminPermissions } from '@/contexts/AdminAuthContext'
import { AppEmpty, AppState } from '@/components/apps/AppShell'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getFullApiUrl } from '@/lib/api-config'
import { senseClass } from '@/lib/senses'

interface Side { text: string; count: number; countText: string }

interface Measure {
  key: string
  label: string
  manual: Side | null
  assisted: Side
  enough: boolean
  conclusion: string
  better: boolean | null
  goal: string | null
}

interface ServiceResult {
  serviceId: string
  name: string
  departmentName: string
  currentMode: 'MANUAL' | 'ASSISTED' | 'READY'
  sentManual: number
  sentAssisted: number
  measures: Measure[]
}

interface Credits {
  total: number
  filling: number
  summary: number
  prepared: number
  preparedWithAi: number
  perPrepared: number | null
  enough: boolean
}

interface Report { days: number; services: ServiceResult[]; credits: Credits | null; withoutMode: number }

const PERIODS = [
  { days: 30, label: 'Últimos 30 dias' },
  { days: 90, label: 'Últimos 3 meses' },
  { days: 180, label: 'Últimos 6 meses' },
  { days: 365, label: 'Último ano' },
]
const MODE = { MANUAL: 'Manual', ASSISTED: 'Assistido', READY: 'Pronto' }
const TOO_FEW = 'Ainda é pouco para concluir'
const PAGE = 20

const number = (value: number, digits = 2) => value.toLocaleString('pt-BR', { maximumFractionDigits: digits })
const many = (value: number, one: string, more: string) => `${number(value)} ${value === 1 ? one : more}`
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export default function AssistResultPage() {
  const { apiRequest } = useAdminAuth()
  const { hasMinRole } = useAdminPermissions()
  const allowed = hasMinRole('COORDINATOR')
  const [days, setDays] = useState(180)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const lastCall = useRef(0)

  const load = useCallback(async () => {
    if (!allowed) return
    const call = ++lastCall.current
    setLoading(true)
    setError(null)
    try {
      const { data } = await apiRequest(`/api/admin/assist-report?days=${days}`)
      if (call === lastCall.current) setReport(data)
    } catch (failure: any) {
      if (call === lastCall.current) setError(failure?.message || 'Confira a internet e tente de novo.')
    } finally {
      if (call === lastCall.current) setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, allowed])

  useEffect(() => {
    void load()
  }, [load])

  const download = async () => {
    setSaving(true)
    try {
      const response = await fetch(getFullApiUrl(`/admin/assist-report/export.csv?days=${days}`), { credentials: 'include' })
      if (!response.ok) throw new Error()
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = `resultado-assistente-${days}-dias.csv`
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch {
      toast.error('Não foi possível baixar a planilha. Tente de novo.')
    } finally {
      setSaving(false)
    }
  }

  if (!allowed) return <AppEmpty title="Esta tela é para coordenadores, gerentes e administradores." />

  const services = report?.services ?? []
  const found = services.filter((service) => plain(`${service.name} ${service.departmentName}`).includes(plain(search.trim())))

  return (
    <div className="space-y-6">
      <div>
        <h1>Resultado do assistente</h1>
        <p className="mt-1 text-sm text-gray-600">Veja se a ajuda no pedido poupa tempo e trabalho em cada serviço.</p>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="space-y-1 sm:w-56">
          <Label htmlFor="result-days">Período</Label>
          <select id="result-days" className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {PERIODS.map((period) => <option key={period.days} value={period.days}>{period.label}</option>)}
          </select>
        </div>
        {services.length > 5 && (
          <div className="space-y-1 sm:w-72">
            <Label htmlFor="result-search">Procurar serviço</Label>
            <Input id="result-search" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(PAGE) }} placeholder="Nome do serviço ou da secretaria" />
          </div>
        )}
        <Button variant="outline" className="sm:ml-auto" onClick={download} disabled={saving || loading || Boolean(error) || !report}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Download className="mr-2 h-4 w-4" />}
          Baixar planilha
        </Button>
      </div>

      <AppState
        loading={loading}
        error={error}
        onRetry={load}
        isEmpty={!services.length && !report?.credits?.prepared && !report?.credits?.total}
        empty={<AppEmpty title="Ainda não há medição neste período." hint="Os números aparecem quando pedidos novos são enviados e decididos." />}
      >
        {report?.credits && <CreditsCard credits={report.credits} />}

        <Card>
          <CardContent className="space-y-1 pt-6 text-sm text-gray-600">
            <p>“Com ajuda” são os modos Assistido e Pronto. Tempo e campos mostram o valor do meio: metade dos pedidos ficou abaixo, metade acima.</p>
            <p>A comparação aparece com 30 ou mais de cada lado. A diferença também pode ter outras causas, como uma época de mais movimento.</p>
            <p>Nas decisões, vale o modo do serviço no dia em que o servidor decidiu. Nas primeiras semanas depois de ligar a ajuda, alguns pedidos antigos entram em “Com ajuda”.</p>
            {Boolean(report?.withoutMode) && <p>{many(report!.withoutMode, 'medição ficou', 'medições ficaram')} de fora por não ter o modo gravado.</p>}
          </CardContent>
        </Card>

        {!services.length && <AppEmpty title="Nenhum serviço medido neste período." />}
        {services.length > 0 && !found.length && <AppEmpty title="Nenhum serviço com esse nome." />}
        {found.slice(0, limit).map((service) => <ServiceCard key={service.serviceId} service={service} />)}
        {found.length > limit && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={() => setLimit(limit + PAGE)}>Mostrar mais serviços ({found.length - limit})</Button>
          </div>
        )}
      </AppState>
    </div>
  )
}

function CreditsCard({ credits }: { credits: Credits }) {
  return (
    <Card>
      <CardContent className="space-y-2 pt-6">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="font-semibold">Créditos de IA por pedido preparado</h2>
          {!credits.enough && <span className={senseClass('off')}>{TOO_FEW}</span>}
        </div>
        <p>
          <span className="text-2xl font-semibold">{credits.perPrepared === null ? 'Sem medição' : number(credits.perPrepared)}</span>{' '}
          <span className="text-sm text-gray-600">em {many(credits.prepared, 'pedido preparado', 'pedidos preparados')}</span>
        </p>
        <p className="text-sm text-gray-600">
          Ao todo, {many(credits.total, 'crédito', 'créditos')}: {number(credits.filling)} para ajudar a preencher e {number(credits.summary)} para resumir pedidos.
          A IA escreveu em {number(credits.preparedWithAi)} dos {number(credits.prepared)}; nos outros, a conferência não gastou crédito com resumo.
        </p>
        <p className="text-sm text-gray-600">Soma de todos os serviços da prefeitura, sem o DigiBot.</p>
      </CardContent>
    </Card>
  )
}

function ServiceCard({ service }: { service: ServiceResult }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <h2 className="break-words font-semibold">{service.name}</h2>
        <p className="text-sm text-gray-600">{[service.departmentName, `Hoje no modo ${MODE[service.currentMode]}`].filter(Boolean).join(' · ')}</p>
        <p className="text-sm text-gray-600">
          Pedidos medidos: {number(service.sentManual)} no Manual e {number(service.sentAssisted)} com ajuda
        </p>
        <ul className="mt-4 divide-y">
          {service.measures.map((measure) => <MeasureRow key={measure.key} measure={measure} />)}
        </ul>
      </CardContent>
    </Card>
  )
}

function MeasureRow({ measure }: { measure: Measure }) {
  return (
    <li className="grid gap-3 py-4 last:pb-0 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.4fr)_minmax(0,1fr)] lg:items-center">
      <div>
        <h3 className="text-sm font-medium">{measure.label}</h3>
        {measure.goal && <p className="text-xs text-gray-600">{measure.goal}</p>}
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <SideValue title="Manual" side={measure.manual} />
        <SideValue title="Com ajuda" side={measure.assisted} />
      </dl>
      <div className="lg:text-right">
        <span className={senseClass(measure.better ? 'done' : 'off')}>{measure.conclusion}</span>
      </div>
    </li>
  )
}

function SideValue({ title, side }: { title: string; side: Side | null }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-gray-600">{title}</dt>
      <dd className="break-words">
        <span className="block font-semibold">{side ? side.text : 'Não se aplica'}</span>
        {side && <span className="block text-xs text-gray-600">{side.countText}</span>}
      </dd>
    </div>
  )
}
