'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import {
  CheckCircle2,
  Circle,
  Clock,
  XCircle,
  SkipForward
} from 'lucide-react'
import { StageStatus } from '@/types/protocol-enhancements'

interface WorkflowStage {
  id: string
  stageName: string
  stageOrder: number
  status: string
  startedAt: string | null
  completedAt: string | null
}

interface CitizenWorkflowProgressProps {
  protocolId: string
  apiRequest: (url: string) => Promise<any>
  protocolStatus?: string // Status do protocolo para verificar se está concluído
}

export function CitizenWorkflowProgress({ protocolId, apiRequest, protocolStatus }: CitizenWorkflowProgressProps) {
  const [stages, setStages] = useState<WorkflowStage[]>([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    loadWorkflow()
  }, [protocolId])

  const loadWorkflow = async () => {
    try {
      setIsLoading(true)
      const response = await apiRequest(`/citizen/protocols/${protocolId}/stages`)

      if (response.success) {
        let loadedStages = response.data || []

        // Se o protocolo está CONCLUIDO, marcar todas as etapas como COMPLETED
        if (protocolStatus === 'CONCLUIDO') {
          loadedStages = loadedStages.map((stage: WorkflowStage) => ({
            ...stage,
            status: StageStatus.COMPLETED,
            completedAt: stage.completedAt || new Date().toISOString()
          }))
        }

        setStages(loadedStages)
      }
    } catch (error) {
      console.error('Erro ao carregar workflow:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const getStatusIcon = (status: string) => {
    const sizeClass = 'h-4 w-4'

    switch (status) {
      case StageStatus.COMPLETED:
        return <CheckCircle2 className={`${sizeClass} text-green-600`} />
      case StageStatus.IN_PROGRESS:
        return <Clock className={`${sizeClass} text-blue-600`} />
      case StageStatus.FAILED:
        return <XCircle className={`${sizeClass} text-red-600`} />
      case StageStatus.SKIPPED:
        return <SkipForward className={`${sizeClass} text-gray-400`} />
      default:
        return <Circle className={`${sizeClass} text-gray-300`} />
    }
  }

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-6 text-center">
          <Clock className="h-8 w-8 mx-auto mb-2 text-gray-400 animate-spin" />
          <p className="text-sm text-gray-500">Carregando etapas...</p>
        </CardContent>
      </Card>
    )
  }

  if (stages.length === 0) return null

  const sortedStages = [...stages].sort((a, b) => a.stageOrder - b.stageOrder)
  const currentIndex = sortedStages.findIndex((stage) => stage.status === StageStatus.IN_PROGRESS)
  const isProtocolCompleted = protocolStatus === 'CONCLUIDO'
  const summary = isProtocolCompleted
    ? 'Todas as etapas concluídas'
    : currentIndex >= 0
      ? `Etapa ${currentIndex + 1} de ${sortedStages.length}: ${sortedStages[currentIndex].stageName}`
      : `${sortedStages.length} etapas`

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-6">
        <div>
          <h2 className="font-semibold text-gray-900">Andamento</h2>
          <p className="text-sm text-gray-600">{summary}</p>
        </div>
        <ol className="flex items-start">
          {sortedStages.map((stage, index) => {
            const done = isProtocolCompleted || stage.status === StageStatus.COMPLETED
            const current = !isProtocolCompleted && index === currentIndex
            return (
              <li key={stage.id} aria-current={current ? 'step' : undefined} className="relative flex min-w-0 flex-1 flex-col items-center gap-2 px-0.5">
                {index > 0 && <span aria-hidden className={`absolute right-1/2 top-[15px] h-0.5 w-full ${done || current ? 'bg-emerald-500' : 'bg-gray-200'}`} />}
                <span className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 bg-white ${current ? 'border-blue-500' : done ? 'border-emerald-500' : 'border-gray-300'}`}>
                  {isProtocolCompleted ? <CheckCircle2 className="h-4 w-4 text-green-600" /> : getStatusIcon(stage.status)}
                </span>
                <span className={`w-full hyphens-auto break-words text-center text-xs ${current ? 'font-semibold text-blue-700' : 'text-gray-600'}`}>{stage.stageName}</span>
              </li>
            )
          })}
        </ol>
      </CardContent>
    </Card>
  )
}
