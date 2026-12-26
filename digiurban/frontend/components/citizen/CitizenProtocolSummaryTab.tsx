'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import {
  FileText,
  Building2,
  Calendar,
  Clock,
  User,
  Info
} from 'lucide-react'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { formatValue } from '@/components/ui/modern-masked-input'
import { protocolAnswers } from '@/lib/protocol-answers'

interface CitizenProtocolSummaryTabProps {
  protocol: {
    number: string
    title: string
    description?: string | null
    status: string
    createdAt: string
    updatedAt: string
    service: {
      name: string
      description?: string | null
      formSchema?: any
    }
    department: {
      name: string
    }
    citizen: {
      name: string
      cpf?: string
    }
    customData?: Record<string, any>
  }
}

export function CitizenProtocolSummaryTab({ protocol }: CitizenProtocolSummaryTabProps) {
  const answers = protocolAnswers(protocol.service.formSchema, protocol.customData)
  return (
    <div className="space-y-6">
      {/* Respostas do pedido */}
      {answers.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">O que você respondeu</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {answers.map(({ key, label, value }) => (
                <div key={key} className="space-y-1">
                  <dt className="text-sm text-gray-600">{label}</dt>
                  <dd className="whitespace-pre-line break-words text-base text-gray-900">{value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      )}

      {/* Informações Principais */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileText className="h-5 w-5" />
            Sobre o pedido
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Building2 className="h-4 w-4" />
                <span className="font-medium">Secretaria</span>
              </div>
              <p className="text-base text-gray-900 ml-6">{protocol.department.name}</p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <User className="h-4 w-4" />
                <span className="font-medium">Quem pediu</span>
              </div>
              <p className="text-base text-gray-900 ml-6">{protocol.citizen.name}</p>
              {protocol.citizen.cpf && (
                <p className="text-sm text-gray-600 ml-6">CPF: {formatValue(protocol.citizen.cpf, 'cpf')}</p>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Calendar className="h-4 w-4" />
                <span className="font-medium">Pedido em</span>
              </div>
              <p className="text-base text-gray-900 ml-6">
                {format(new Date(protocol.createdAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
              </p>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <Clock className="h-4 w-4" />
                <span className="font-medium">Última novidade</span>
              </div>
              <p className="text-base text-gray-900 ml-6">
                {format(new Date(protocol.updatedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
              </p>
            </div>
          </div>

          {protocol.description && protocol.description !== `Pedido de ${protocol.service.name}` && (
            <>
              <Separator />
              <div className="space-y-2">
                <p className="text-sm font-medium text-gray-600">O que você escreveu</p>
                <p className="text-base text-gray-900">{protocol.description}</p>
              </div>
            </>
          )}

        </CardContent>
      </Card>

      {/* Descrição do Serviço */}
      {protocol.service.description && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Info className="h-5 w-5" />
              Sobre este serviço
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-gray-700">{protocol.service.description}</p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
