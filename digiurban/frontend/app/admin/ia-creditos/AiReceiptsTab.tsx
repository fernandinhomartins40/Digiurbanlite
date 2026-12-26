'use client'

/**
 * "O que foi enviado para a IA": um registro por envio, sem o conteúdo. Mostra
 * quando, para quê, qual serviço de IA, quais campos e o que foi barrado.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight, Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { senseClass, type Sense } from '@/lib/senses'

type Outcome = 'PENDING' | 'OK' | 'FAILED' | 'BLOCKED'

interface Receipt {
  id: string
  purposeLabel: string
  source: string
  departmentCode: string | null
  provider: string | null
  fields: Array<{ key: string; rule: string }> | null
  maskedCounts: Record<string, number> | null
  blocked: string[] | null
  /** Por que foi barrado, em frase simples (recibo antigo não tem) */
  blockedReasonLabel?: string | null
  outcome: Outcome
  protocolId: string | null
  createdAt: string
}

interface Result {
  receipts: Receipt[]
  total: number
  page: number
  pages: number
  purposes: Record<string, string>
}

const OUTCOME: Record<Outcome, { label: string; sense: Sense }> = {
  OK: { label: 'Enviado', sense: 'done' },
  BLOCKED: { label: 'Barrado pela proteção', sense: 'off' },
  FAILED: { label: 'Não respondeu', sense: 'waiting' },
  PENDING: { label: 'Em andamento', sense: 'progress' },
}

const RULE: Record<string, string> = { CODE: 'Trocado por código', RANGE: 'Só a faixa', ALLOW: 'Enviado como está', BLOCK: 'Não enviado' }

const SOURCE: Record<string, string> = {
  bot: 'DigiBot', admin: 'Painel do servidor', citizen: 'Portal do cidadão', api: 'Integração', platform: 'Equipe da plataforma',
}

const PROVIDER: Record<string, string> = {
  jev: 'JEV', deepseek: 'DeepSeek', qwen: 'Qwen', minimax: 'MiniMax', moonshot: 'Kimi', zhipu: 'GLM', deepinfra: 'DeepInfra', openrouter: 'OpenRouter',
}

/** Trocas feitas dentro do texto livre: [um, vários] */
const MASKED: Record<string, [string, string]> = {
  PESSOA: ['nome', 'nomes'], ENDERECO: ['endereço', 'endereços'], CPF: ['CPF', 'CPFs'], CNPJ: ['CNPJ', 'CNPJs'], RG: ['RG', 'RGs'],
  SUS: ['cartão do SUS', 'cartões do SUS'], PLACA: ['placa', 'placas'], TEL: ['telefone', 'telefones'], EMAIL: ['e-mail', 'e-mails'], CEP: ['CEP', 'CEPs'],
  CARTAO: ['cartão', 'cartões'], PROTOCOLO: ['número de protocolo', 'números de protocolo'],
}

/** Palavras que perdem o acento ou a caixa no nome guardado */
const WORDS: Record<string, string> = {
  cpf: 'CPF', cnpj: 'CNPJ', rg: 'RG', cep: 'CEP', uf: 'UF', nis: 'NIS', cnh: 'CNH', iptu: 'IPTU', email: 'e-mail', mae: 'mãe', numero: 'número', endereco: 'endereço',
  descricao: 'descrição', observacao: 'observação', observacoes: 'observações', situacao: 'situação', localizacao: 'localização', veiculo: 'veículo', imovel: 'imóvel',
  area: 'área', especie: 'espécie', arvore: 'árvore', arvores: 'árvores', referencia: 'referência', solicitacao: 'solicitação', servico: 'serviço', periodo: 'período',
  horario: 'horário', publico: 'público', publica: 'pública', orgao: 'órgão', responsavel: 'responsável', profissao: 'profissão', matricula: 'matrícula', codigo: 'código',
  inscricao: 'inscrição', construcao: 'construção', justificativa: 'justificativa', razao: 'razão', atuacao: 'atuação', nao: 'não', secundario: 'secundário',
}

/** "citizen_nomeMae" → "Nome mãe"; código gerado ("campo_17123") não diz nada a ninguém */
/** Dados que o sistema junta ao pedido, sem nome de pergunta */
const SYSTEM_FIELD: Record<string, string> = {
  citizenid: 'Número interno da pessoa', geosource: 'Origem do ponto no mapa', name: 'Nome', phone: 'Telefone', latitude: 'Ponto no mapa', longitude: 'Ponto no mapa',
}

function fieldName(key: string): string {
  const known = SYSTEM_FIELD[key.replace(/^citizen_/, '').replace(/[\s_.-]/g, '').toLowerCase()]
  if (known) return known
  if (/^(?:campo|field)[_-]?\d+/i.test(key)) return 'Campo do formulário'
  const words = key.replace(/^citizen_/, '').replace(/([a-zà-ú])([A-Z])/g, '$1 $2').split(/[\s_.-]+/).filter(Boolean)
  const text = words.map((word) => WORDS[word.toLowerCase()] ?? word.toLowerCase()).join(' ')
  return text ? text[0].toUpperCase() + text.slice(1) : 'Campo do formulário'
}

/** Nomes iguais viram um só, com a quantidade */
function names(keys: string[]): string {
  const count = new Map<string, number>()
  for (const key of keys) count.set(fieldName(key), (count.get(fieldName(key)) ?? 0) + 1)
  return [...count].map(([name, n]) => (n > 1 ? `${name} (${n})` : name)).join(', ')
}

const NO_FILTER = { purpose: '', outcome: '', from: '', to: '' }

export function AiReceiptsTab() {
  const [filter, setFilter] = useState(NO_FILTER)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Result | null>(null)
  const [departments, setDepartments] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const lastCall = useRef(0)

  const load = useCallback(async () => {
    const call = ++lastCall.current
    setLoading(true)
    setError('')
    try {
      const query = new URLSearchParams({ ...filter, page: String(page), pageSize: '20' })
      const res = await fetch(`/api/admin/ai-receipts?${query}`, { credentials: 'include' })
      const json = await res.json().catch(() => ({}))
      if (call !== lastCall.current) return // chegou depois de um filtro mais novo
      if (res.ok) setData(json)
      else setError(json.error || 'Não foi possível carregar agora.')
    } catch {
      if (call === lastCall.current) setError('Não foi possível carregar agora. Confira a internet.')
    } finally {
      if (call === lastCall.current) setLoading(false)
    }
  }, [filter, page])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    fetch('/api/admin/departments', { credentials: 'include' })
      .then((res) => res.json())
      .then((json) => {
        const list: Array<{ code?: string; name: string }> = json.departments || json.data?.departments || []
        setDepartments(Object.fromEntries(list.filter((item) => item.code).map((item) => [item.code, item.name])))
      })
      .catch(() => undefined)
  }, [])

  const change = (patch: Partial<typeof NO_FILTER>) => {
    setPage(1)
    setFilter((current) => ({ ...current, ...patch }))
  }
  const filtered = Object.values(filter).some(Boolean)
  const select = 'h-10 w-full rounded-md border border-input bg-background px-2 text-sm'

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-4 pt-6">
          <p className="flex items-start gap-2 text-sm text-gray-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            Cada uso da IA deixa um registro aqui. O que foi escrito não é guardado: só os nomes dos campos e como cada um foi protegido.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="receipt-purpose">Para quê</Label>
              <select id="receipt-purpose" className={select} value={filter.purpose} onChange={(e) => change({ purpose: e.target.value })}>
                <option value="">Tudo</option>
                {Object.entries(data?.purposes ?? {}).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="receipt-outcome">Situação</Label>
              <select id="receipt-outcome" className={select} value={filter.outcome} onChange={(e) => change({ outcome: e.target.value })}>
                <option value="">Todas</option>
                {Object.entries(OUTCOME).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="receipt-from">De</Label>
              <Input id="receipt-from" type="date" value={filter.from} max={filter.to || undefined} onChange={(e) => change({ from: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="receipt-to">Até</Label>
              <Input id="receipt-to" type="date" value={filter.to} min={filter.from || undefined} onChange={(e) => change({ to: e.target.value })} />
            </div>
          </div>
          {filtered && <Button variant="outline" size="sm" onClick={() => change(NO_FILTER)}>Limpar filtros</Button>}
        </CardContent>
      </Card>

      {error ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 pt-6 text-sm text-gray-600">
            {error}
            <Button variant="outline" onClick={load}>Tentar de novo</Button>
          </CardContent>
        </Card>
      ) : !data ? (
        <p className="flex items-center justify-center py-10 text-gray-500"><Loader2 className="mr-2 h-5 w-5 animate-spin" />Carregando…</p>
      ) : data.receipts.length === 0 ? (
        <Card>
          <CardContent className="pt-6 text-center text-sm text-gray-600">
            {filtered ? 'Nenhum registro com estes filtros.' : 'Nada foi enviado para a IA até agora.'}
          </CardContent>
        </Card>
      ) : (
        <>
          <p className="text-sm text-gray-500" aria-live="polite">
            {data.total.toLocaleString('pt-BR')} {data.total === 1 ? 'registro' : 'registros'}
          </p>
          <ul className={`space-y-3 ${loading ? 'opacity-60' : ''}`}>
            {data.receipts.map((receipt) => <ReceiptItem key={receipt.id} receipt={receipt} departments={departments} />)}
          </ul>
          {data.pages > 1 && (
            <nav aria-label="Páginas" className="flex items-center justify-between gap-2">
              <Button variant="outline" size="sm" disabled={loading || page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft className="mr-1 h-4 w-4" />Anterior</Button>
              <span className="text-sm text-gray-600">Página {data.page} de {data.pages}</span>
              <Button variant="outline" size="sm" disabled={loading || page >= data.pages} onClick={() => setPage(page + 1)}>Próxima<ChevronRight className="ml-1 h-4 w-4" /></Button>
            </nav>
          )}
        </>
      )}
    </div>
  )
}

function ReceiptItem({ receipt, departments }: { receipt: Receipt; departments: Record<string, string> }) {
  const outcome = OUTCOME[receipt.outcome] ?? OUTCOME.PENDING
  const nothingSent = receipt.outcome === 'BLOCKED'
  const fields = receipt.fields ?? []
  const barred = [...new Set([...(receipt.blocked ?? []), ...fields.filter((field) => field.rule === 'BLOCK').map((field) => field.key)])]
  const groups = (['ALLOW', 'RANGE', 'CODE'] as const)
    .map((rule) => ({ label: RULE[rule], keys: fields.filter((field) => field.rule === rule).map((field) => field.key) }))
    .filter((group) => group.keys.length)
  const masked = Object.entries(receipt.maskedCounts ?? {}).filter(([, n]) => n > 0)
    .map(([kind, n]) => `${n} ${(MASKED[kind] ?? ['outro dado', 'outros dados'])[n === 1 ? 0 : 1]}`)
  const where = [
    SOURCE[receipt.source],
    receipt.departmentCode && departments[receipt.departmentCode],
    !nothingSent && receipt.provider && `IA: ${PROVIDER[receipt.provider] ?? receipt.provider}`,
  ].filter(Boolean)

  return (
    <li className="rounded-2xl border bg-[var(--lg-surface)] p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{receipt.purposeLabel}</p>
          <p className="text-xs text-gray-500">
            {[new Date(receipt.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }), ...where].join(' · ')}
          </p>
        </div>
        <span className={senseClass(outcome.sense)}>{outcome.label}</span>
      </div>
      <dl className="mt-3 space-y-1.5 break-words">
        {nothingSent && <div>Nada saiu para a IA. {receipt.blockedReasonLabel}</div>}
        {!nothingSent && groups.map((group) => (
          <div key={group.label}><dt className="inline font-medium">{group.label}: </dt><dd className="inline text-gray-600">{names(group.keys)}</dd></div>
        ))}
        {barred.length > 0 && (
          <div><dt className="inline font-medium">{RULE.BLOCK}: </dt><dd className="inline text-gray-600">{names(barred)}</dd></div>
        )}
        {!nothingSent && masked.length > 0 && (
          <div><dt className="inline font-medium">Dados pessoais trocados por código: </dt><dd className="inline text-gray-600">{masked.join(', ')}</dd></div>
        )}
        {!nothingSent && !groups.length && !barred.length && !masked.length && (
          <div className="text-gray-600">Só texto, sem campos do formulário e sem dado pessoal reconhecido.</div>
        )}
      </dl>
      {receipt.protocolId && (
        <Link href={`/admin/protocolos/${receipt.protocolId}`} className="mt-2 inline-block text-sm font-medium text-blue-600 hover:underline">Abrir o pedido</Link>
      )}
    </li>
  )
}
