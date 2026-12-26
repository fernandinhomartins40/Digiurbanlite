'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  User,
  FileText,
  MapPin,
  Phone,
  Mail,
  Users,
} from 'lucide-react'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { CitizenLinksDisplay } from '@/components/protocol/CitizenLinksDisplay'
import type { ProtocolPending, ProtocolStage } from '@/types/protocol-enhancements'
import { formatValue } from '@/components/ui/modern-masked-input'
import { protocolAnswers } from '@/lib/protocol-answers'
import { ProtocolStageHistorySection } from './ProtocolStageHistorySection'

interface AddressObject {
  uf?: string
  cep?: string
  bairro?: string
  cidade?: string
  numero?: string
  logradouro?: string
  complemento?: string
  pontoReferencia?: string
}

interface ProtocolSummaryTabProps {
  protocol: {
    id: string
    description?: string | null
    customData?: Record<string, unknown> | null
    status: string
    createdAt: Date | string
    updatedAt: Date | string
    citizen?: {
      id: string
      name: string
      email?: string
      cpf: string
      phone?: string
      address?: string | AddressObject
      city?: string
      state?: string
    }
    service?: {
      id: string
      name: string
      description?: string
      formSchema?: unknown
      department?: {
        id: string
        name: string
      }
    }
  }
  stages: ProtocolStage[]
  pendings: ProtocolPending[]
  citizenLinks?: any[]
  onRefresh: () => Promise<void> | void
}

export function ProtocolSummaryTab({ protocol, stages, pendings, citizenLinks, onRefresh }: ProtocolSummaryTabProps) {
  const formatDate = (date: Date | string | null | undefined): string => {
    if (!date) return 'Data não disponível'
    try {
      const dateObj = typeof date === 'string' ? new Date(date) : date
      if (isNaN(dateObj.getTime())) return 'Data inválida'
      return format(dateObj, "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })
    } catch {
      return 'Data inválida'
    }
  }

  const formatAddress = (address: string | AddressObject | undefined): string => {
    if (!address) return ''
    if (typeof address === 'string') return address

    const parts = []
    if (address.logradouro) parts.push(address.logradouro)
    if (address.numero) parts.push(address.numero)
    if (address.complemento) parts.push(address.complemento)
    if (address.bairro) parts.push(address.bairro)

    const line1 = parts.join(', ')
    const line2Parts = []
    if (address.cidade) line2Parts.push(address.cidade)
    if (address.uf) line2Parts.push(address.uf)
    if (address.cep) line2Parts.push(`CEP ${formatValue(address.cep, 'cep')}`)

    return line1 + (line2Parts.length > 0 ? `\n${line2Parts.join(' - ')}` : '')
  }

  const answers = protocolAnswers(protocol.service?.formSchema, protocol.customData)
  const ownText = protocol.description && protocol.description !== `Pedido de ${protocol.service?.name}` &&
    !answers.some((answer) => answer.value === protocol.description?.trim()) ? protocol.description : ''

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4" />
            O que a pessoa pediu
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {answers.length > 0 || ownText ? (
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {answers.map((answer) => (
                <div key={answer.key} className={answer.value.length > 80 ? 'sm:col-span-2' : ''}>
                  <dt className="mb-1 text-xs text-gray-600">{answer.label}</dt>
                  <dd className="whitespace-pre-line break-words text-sm text-gray-900">{answer.value}</dd>
                </div>
              ))}
              {ownText && (
                <div className="sm:col-span-2">
                  <dt className="mb-1 text-xs text-gray-600">Descrição</dt>
                  <dd className="whitespace-pre-line break-words text-sm text-gray-900">{ownText}</dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="text-sm text-gray-600">Este pedido não tem respostas de formulário.</p>
          )}

          <p className="border-t pt-3 text-xs text-gray-600">
            Pedido em {formatDate(protocol.createdAt)}. Última novidade em {formatDate(protocol.updatedAt)}.
          </p>
        </CardContent>
      </Card>

      {protocol.citizen && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <User className="h-4 w-4" />
              Dados do cidadão
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <p className="mb-1 text-xs text-gray-600">Nome completo</p>
              <p className="text-sm font-medium text-gray-900">{protocol.citizen.name}</p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <p className="mb-1 text-xs text-gray-600">CPF</p>
                <p className="text-sm text-gray-900">{formatValue(protocol.citizen.cpf, 'cpf')}</p>
              </div>

              {protocol.citizen.email && (
                <div>
                  <div className="mb-1 flex items-center gap-2">
                    <Mail className="h-3 w-3 text-gray-500" />
                    <p className="text-xs text-gray-600">E-mail</p>
                  </div>
                  <p className="break-words text-sm text-gray-900">{protocol.citizen.email}</p>
                </div>
              )}

              {protocol.citizen.phone && (
                <div>
                  <div className="mb-1 flex items-center gap-2">
                    <Phone className="h-3 w-3 text-gray-500" />
                    <p className="text-xs text-gray-600">Telefone</p>
                  </div>
                  <p className="text-sm text-gray-900">{protocol.citizen.phone}</p>
                </div>
              )}
            </div>

            {(protocol.citizen.address || protocol.citizen.city) && (
              <div>
                <div className="mb-1 flex items-center gap-2">
                  <MapPin className="h-3 w-3 text-gray-500" />
                  <p className="text-xs text-gray-600">Endereço</p>
                </div>
                {protocol.citizen.address && (
                  <p className="whitespace-pre-line text-sm text-gray-900">
                    {formatAddress(protocol.citizen.address)}
                  </p>
                )}
                {!protocol.citizen.address && (protocol.citizen.city || protocol.citizen.state) && (
                  <p className="text-sm text-gray-600">
                    {protocol.citizen.city}{protocol.citizen.state && `, ${protocol.citizen.state}`}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {citizenLinks && citizenLinks.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Users className="h-4 w-4" />
              Pessoas vinculadas ({citizenLinks.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <CitizenLinksDisplay protocolId={protocol.id} citizenLinks={citizenLinks} editable={false} />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileText className="h-4 w-4" />
            O que foi feito em cada etapa
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ProtocolStageHistorySection
            protocolId={protocol.id}
            serviceId={protocol.service?.id}
            stages={stages}
            pendings={pendings}
            closed={['CONCLUIDO', 'CANCELADO'].includes(protocol.status)}
            onRefresh={onRefresh}
          />
        </CardContent>
      </Card>
    </div>
  )
}
