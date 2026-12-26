'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { MessageSquare, XCircle, Download, Clock } from 'lucide-react'
import { CitizenProtocolViewMode } from '@/lib/citizen-protocol-view-mode'
import { citizenStatusInfo } from '@/lib/citizen-protocol-status'
import { CancelProtocolDialog } from './CancelProtocolDialog'

interface CitizenProtocolHeaderProps {
  protocolId: string
  protocolNumber: string
  serviceName: string
  departmentName: string
  status: string
  mode: CitizenProtocolViewMode
  currentStage?: {
    id: string
    stageName: string
  }
  unreadMessagesCount: number
  hasGeneratedDocuments: boolean
  canCancel: boolean
  onViewMessages?: () => void
  onDownloadDocument?: () => void
  onRefresh: () => void
  /** data prevista (ProtocolSLA.expectedEndDate), vem da API do pedido */
  expectedEndDate?: string | null
  isLate?: boolean
  slaPaused?: boolean
  waitingCitizen?: boolean
  concludedAt?: string | null
}

const brDate = (value: string) =>
  new Date(value).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })

export function CitizenProtocolHeader({
  protocolId,
  protocolNumber,
  serviceName,
  departmentName,
  status,
  mode,
  currentStage,
  unreadMessagesCount,
  hasGeneratedDocuments,
  canCancel,
  onViewMessages,
  onDownloadDocument,
  onRefresh,
  expectedEndDate,
  isLate = false,
  slaPaused = false,
  waitingCitizen = false,
  concludedAt
}: CitizenProtocolHeaderProps) {
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false)

  const situation = citizenStatusInfo(status, mode === CitizenProtocolViewMode.WAITING ? 1 : 0)

  const handleCancelSuccess = () => {
    setCancelDialogOpen(false)
    onRefresh()
  }

  return (
    <>
      <div className="space-y-3">
          <div className="space-y-1">
            <h1 className="break-words text-2xl font-bold text-gray-900">{serviceName}</h1>
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-600">
              <span className={situation.className}>{situation.label}</span>
              <span>Pedido {protocolNumber}</span>
            </p>
          </div>

          {/* Linha 2: onde está e quando sai — uma frase só (nunca o nome do servidor) */}
          {(() => {
            if (status === 'CANCELADO') return null
            if (status === 'CONCLUIDO') {
              return (
                <p className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm font-medium text-green-900">
                  Pedido concluído{concludedAt ? ` em ${brDate(concludedAt)}` : ''}.
                </p>
              )
            }
            // respondido, o prazo só volta quando a equipe conferir: não cobrar a pessoa de novo
            const waitingYou = waitingCitizen || mode === CitizenProtocolViewMode.WAITING
            const where = `${departmentName} está com o seu pedido${currentStage ? `, na etapa “${currentStage.stageName}”` : ''}.`
            const when = waitingYou
              ? ' Falta uma resposta sua; o prazo volta a contar quando você responder.'
              : slaPaused
                ? ' O prazo está parado enquanto a equipe confere a sua resposta.'
              : isLate && expectedEndDate
                ? ` Era para ficar pronto até ${brDate(expectedEndDate)} e está atrasado.`
                : expectedEndDate
                  ? ` Previsão: até ${brDate(expectedEndDate)}.`
                  : ''
            const tone = waitingYou
              ? 'border-orange-200 bg-orange-50 text-orange-900'
              : isLate
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-blue-200 bg-blue-50 text-blue-900'
            return (
              <div className={`flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center ${tone}`}>
                <p className="flex-1 text-sm font-medium">
                  <Clock className="mr-1.5 inline h-4 w-4 align-[-2px]" />
                  {where}
                  {when}
                </p>
                {isLate && !waitingYou && onViewMessages && (
                  <Button size="sm" variant="outline" onClick={onViewMessages} className="shrink-0 bg-white">
                    <MessageSquare className="mr-2 h-4 w-4" />
                    Falar com a prefeitura
                  </Button>
                )}
              </div>
            )
          })()}

          {/* Ações do cidadão */}
          <div className="flex flex-wrap gap-2">
            {/* Mensagens */}
            {onViewMessages && (
              <Button
                size="sm"
                variant="outline"
                onClick={onViewMessages}
              >
                <MessageSquare className="h-4 w-4 mr-2" />
                Mensagens
                {unreadMessagesCount > 0 && (
                  <Badge variant="secondary" className="ml-2 bg-blue-600 text-white">
                    {unreadMessagesCount}
                  </Badge>
                )}
              </Button>
            )}

            {/* Baixar Documento (se ARCHIVED e houver docs) */}
            {mode === CitizenProtocolViewMode.ARCHIVED && hasGeneratedDocuments && onDownloadDocument && (
              <Button
                size="sm"
                variant="default"
                onClick={onDownloadDocument}
              >
                <Download className="h-4 w-4 mr-2" />
                Baixar documento
              </Button>
            )}

            {/* Cancelar Protocolo */}
            {canCancel && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCancelDialogOpen(true)}
                className="text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
              >
                <XCircle className="h-4 w-4 mr-2" />
                Cancelar pedido
              </Button>
            )}
          </div>
      </div>

      {/* Modal de Cancelamento */}
      <CancelProtocolDialog
        open={cancelDialogOpen}
        onOpenChange={setCancelDialogOpen}
        protocolId={protocolId}
        protocolNumber={protocolNumber}
        onSuccess={handleCancelSuccess}
      />
    </>
  )
}
