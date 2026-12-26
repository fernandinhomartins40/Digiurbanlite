'use client'

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { useToast } from '@/hooks/use-toast'
import {
  CheckCircle,
  XCircle,
  AlertCircle,
  Clock,
  FileText,
  Loader2,
  ArrowLeft,
  MessageSquare,
  Download,
  MoreVertical,
  UserPlus,
  UserCheck,
  ArrowRightLeft,
  Users,
  RefreshCw
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu'
import { PendingCreationContext, savePendingDraft } from './protocol-pending-context'
import { protocolSense } from '@/lib/senses'
import { stageTodo } from '@/lib/stage-todo'
import { ReadinessCard } from '@/components/admin/readiness/ReadinessCard'
import { BlanksNotice, ReplyTextPicker } from '@/components/admin/readiness/ReplyTextPicker'
import { CitizenAsk, isStageNextStep, openBlanks, readinessKey, useReadinessCard } from '@/components/admin/readiness/readiness'
import { useDecisionMetric } from '@/components/admin/readiness/staff-metrics'

interface StageValidation {
  canProgress: boolean
  blockers: string[]
  warnings: string[]
  missingDocuments: string[]
  missingFormFields: string[]
}

interface ProtocolHeaderProps {
  protocolId: string
  protocolNumber: string
  serviceName: string
  status: string
  citizenName?: string
  currentStage?: {
    id: string
    stageName: string
    status: string
    metadata?: any
  }
  departmentId?: string
  onActionComplete: () => void
  onBack: () => void
  onAssignAction?: (action: 'assign' | 'delegate' | 'forward' | 'team') => void
  onRealignWorkflow?: () => void
  onCreatePendingRequest?: (context: PendingCreationContext) => void
  /** abre a aba do pedido onde o próximo passo é feito */
  onOpenTab?: (tab: string) => void
  /** o que ainda falta para concluir a etapa */
  stageCheck?: Parameters<typeof stageTodo>[0]
}

export function ProtocolHeader({
  protocolId,
  protocolNumber,
  serviceName,
  status,
  citizenName,
  currentStage,
  departmentId,
  onActionComplete,
  onBack,
  onAssignAction,
  onRealignWorkflow,
  onCreatePendingRequest,
  onOpenTab,
  stageCheck
}: ProtocolHeaderProps) {
  const { apiRequest } = useAdminAuth()
  const { toast } = useToast()

  const [validation, setValidation] = useState<StageValidation | null>(null)
  const [isValidating, setIsValidating] = useState(false)
  const [showApproveModal, setShowApproveModal] = useState(false)
  const [showRejectModal, setShowRejectModal] = useState(false)
  const [showMessageModal, setShowMessageModal] = useState(false)
  const [notes, setNotes] = useState('')
  const [message, setMessage] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const stageType = currentStage?.metadata?.stageType
  const approveLabel = currentStage?.metadata?.actionLabels?.APPROVE || 'Aprovar'
  // na recepção o botão termina a etapa; "Iniciar protocolo" não dizia isso
  const approveActionLabel = approveLabel === 'Iniciar protocolo' ? 'Concluir etapa' : approveLabel
  const createPendingActionLabel = currentStage?.metadata?.actionLabels?.CREATE_PENDING || 'Criar Pendência'
  const requestInfoActionLabel = currentStage?.metadata?.actionLabels?.REQUEST_INFO || 'Solicitar informações'
  const isConclusionStage = stageType === 'CONCLUSION'

  const queryClient = useQueryClient()
  const isClosed = status === 'CONCLUIDO' || status === 'CANCELADO'
  const readinessCard = useReadinessCard(protocolId)
  const card = isClosed ? null : readinessCard
  useDecisionMetric(protocolId, status)
  // "Concluir a etapa" só é o próximo passo quando nada impede; antes o botão dava erro
  const todo = isClosed || (card?.nextStep && card.nextStep.code !== 'ADVANCE_STAGE') ? null : stageTodo(stageCheck)
  const blockedTodo = stageTodo(validation)

  // toda ação da tela recarrega o pedido e entrega uma etapa nova: refaz a conferência junto
  const firstLoad = useRef(true)
  useEffect(() => {
    if (firstLoad.current) {
      firstLoad.current = false
      return
    }
    void queryClient.invalidateQueries({ queryKey: readinessKey(protocolId) })
  }, [queryClient, protocolId, status, currentStage])

  // Validar etapa atual
  const loadValidation = async () => {
    if (!currentStage) return

    try {
      setIsValidating(true)
      const response = await apiRequest(`/protocols/${protocolId}/stages/${currentStage.id}/validate`)

      if (response.success) {
        setValidation(response.data.validation)
        return response.data.validation
      }
    } catch (error) {
      console.error('Erro ao validar etapa:', error)
    } finally {
      setIsValidating(false)
    }
  }

  // Aprovar etapa
  const handleApprove = async () => {
    if (!currentStage) return

    if (isConclusionStage) {
      await handleCompleteProtocol()
      return
    }

    try {
      setIsSubmitting(true)

      const response = await apiRequest(`/protocols/${protocolId}/stages/${currentStage.id}/complete`, {
        method: 'PUT',
        body: JSON.stringify({
          result: 'APPROVED',
          notes
        })
      })

      if (response.success) {
        toast({
          title: 'Etapa concluída',
          description: 'O pedido seguiu para a próxima etapa.'
        })
        setShowApproveModal(false)
        setNotes('')
        onActionComplete()
      }
    } catch (error) {
      toast({
        title: 'Erro ao aprovar etapa',
        description: error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive'
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleCompleteProtocol = async () => {
    if (!currentStage) return

    try {
      setIsSubmitting(true)

      const response = await apiRequest(`/protocols/${protocolId}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          finalNotes: notes
        })
      })

      if (response.success) {
        toast({
          title: 'Protocolo concluído',
          description: 'O protocolo foi concluído com sucesso.'
        })
        setShowApproveModal(false)
        setNotes('')
        onActionComplete()
      }
    } catch (error) {
      toast({
        title: 'Erro ao concluir protocolo',
        description: error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive'
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  // Rejeitar etapa
  const handleReject = async () => {
    if (!currentStage) return

    if (!notes.trim()) {
      toast({
        title: 'Motivo obrigatório',
        description: 'Por favor, informe o motivo da rejeição',
        variant: 'destructive'
      })
      return
    }

    try {
      setIsSubmitting(true)

      const response = await apiRequest(`/protocols/${protocolId}/stages/${currentStage.id}/complete`, {
        method: 'PUT',
        body: JSON.stringify({
          result: 'REJECTED',
          notes
        })
      })

      if (response.success) {
        toast({
          title: 'Etapa rejeitada',
          description: 'A etapa foi rejeitada e o protocolo foi movido para pendências.'
        })
        setShowRejectModal(false)
        setNotes('')
        onActionComplete()
      }
    } catch (error) {
      toast({
        title: 'Erro ao rejeitar etapa',
        description: error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive'
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  // Enviar mensagem ao cidadão
  const handleSendMessage = async () => {
    if (!message.trim()) {
      toast({
        title: 'Mensagem obrigatória',
        description: 'Por favor, escreva uma mensagem',
        variant: 'destructive'
      })
      return
    }

    try {
      setIsSubmitting(true)

      const response = await apiRequest(`/protocols/${protocolId}/interactions`, {
        method: 'POST',
        body: JSON.stringify({
          interactionType: 'MESSAGE',
          message,
          visibility: 'PUBLIC'
        })
      })

      if (response.success) {
        toast({
          title: 'Mensagem enviada',
          description: 'A mensagem foi enviada ao cidadão com sucesso.'
        })
        setShowMessageModal(false)
        setMessage('')
        onActionComplete()
      }
    } catch (error) {
      toast({
        title: 'Erro ao enviar mensagem',
        description: error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive'
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  const statusInfo = protocolSense(status)

  const allowedActions = currentStage?.metadata?.allowedActions || []
  const showActions = currentStage?.status === 'IN_PROGRESS' && allowedActions.length > 0

  const requestPendingCreation = async (sourceAction: PendingCreationContext['sourceAction']) => {
    if (!currentStage) return

    let nextValidation = validation
    if (!nextValidation) {
      nextValidation = await loadValidation()
    }

    if (!onCreatePendingRequest) {
      toast({
        title: 'Ação indisponível',
        description: 'A criação contextual de pendência não está configurada nesta tela.',
        variant: 'destructive'
      })
      return
    }

    onCreatePendingRequest({
      sourceAction,
      stageId: currentStage.id,
      stageName: currentStage.stageName,
      stageMetadata: currentStage.metadata,
      validation: nextValidation,
    })
  }

  // mesma tela de pendência de sempre, já com os itens marcados e o texto pronto para ajustar
  const handleAskCitizen = (ask: CitizenAsk) => {
    savePendingDraft(protocolId, { title: ask.title, text: ask.text })
    onCreatePendingRequest?.({
      sourceAction: 'CREATE_PENDING',
      stageId: currentStage?.id,
      stageName: currentStage?.stageName,
      validation: { missingDocuments: ask.documents, missingFormFields: ask.fields },
      fromCard: true,
      textOnly: ask.textOnly,
      asksLocation: ask.asksLocation,
    })
  }

  const handleSuggestedReply = () => {
    if (card && !message.trim()) setMessage(card.reply.text)
    setShowMessageModal(true)
  }

  return (
    <>
      <div className="sticky top-0 z-30 bg-white border-b border-gray-200 shadow-sm">
        <div className="px-4 sm:px-6 py-4">
          {/* Linha 1: Voltar + Título + Status */}
          <div className="flex items-start justify-between gap-4 mb-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={onBack}
                className="shrink-0 mt-1"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 truncate">
                  {protocolNumber}
                </h1>
                <p className="text-sm text-gray-600 truncate mt-1">
                  {serviceName}
                </p>
                {citizenName && (
                  <p className="text-xs text-gray-500 truncate mt-0.5">
                    Cidadão: {citizenName}
                  </p>
                )}
              </div>
            </div>
            <span className={`shrink-0 ${statusInfo.className}`}>{statusInfo.label}</span>
          </div>

          {/* Agora: a etapa e UM botão de destaque; o resto espera em "Mais opções" */}
          <div className="flex flex-wrap items-center gap-2">
            {currentStage && (
              <p className="mr-auto min-w-0 truncate text-sm text-gray-700">
                <span className="font-semibold text-gray-900">Agora:</span> {currentStage.stageName}
              </p>
            )}

            {showActions && allowedActions.includes('APPROVE') && (
              <Button
                size="sm"
                variant={isStageNextStep(card) && !todo ? 'default' : 'outline'}
                onClick={() => {
                  loadValidation().then(() => setShowApproveModal(true))
                }}
                disabled={isValidating}
              >
                <CheckCircle className="h-4 w-4 mr-2" />
                {approveActionLabel}
              </Button>
            )}

            {showActions && allowedActions.includes('CREATE_PENDING') && (
              <Button size="sm" variant="outline" onClick={() => requestPendingCreation('CREATE_PENDING')}>
                <AlertCircle className="h-4 w-4 mr-2" />
                {createPendingActionLabel}
              </Button>
            )}

            <Button size="sm" variant="outline" onClick={() => setShowMessageModal(true)}>
              <MessageSquare className="h-4 w-4 mr-2" />
              Mensagem
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" aria-label="Mais opções">
                  <MoreVertical className="h-4 w-4 sm:mr-2" />
                  <span className="hidden sm:inline">Mais opções</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                {showActions && allowedActions.includes('REQUEST_INFO') && (
                  <DropdownMenuItem onClick={() => requestPendingCreation('REQUEST_INFO')}>
                    <FileText className="mr-2 h-4 w-4" />
                    <span>{requestInfoActionLabel}</span>
                  </DropdownMenuItem>
                )}
                {onAssignAction && (
                  <>
                    <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Passar para…</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => onAssignAction('assign')}>
                      <UserPlus className="mr-2 h-4 w-4" />
                      <span>Outra pessoa</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onAssignAction('team')}>
                      <Users className="mr-2 h-4 w-4" />
                      <span>Uma equipe</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onAssignAction('forward')}>
                      <ArrowRightLeft className="mr-2 h-4 w-4" />
                      <span>Outra secretaria</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onAssignAction('delegate')}>
                      <UserCheck className="mr-2 h-4 w-4" />
                      <span>Alguém por um tempo (férias, folga)</span>
                    </DropdownMenuItem>
                  </>
                )}
                {onRealignWorkflow && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={onRealignWorkflow}>
                      <RefreshCw className="mr-2 h-4 w-4" />
                      <span>Corrigir as etapas deste protocolo</span>
                    </DropdownMenuItem>
                  </>
                )}
                {showActions && allowedActions.includes('REJECT') && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setShowRejectModal(true)} className="text-[var(--lg-red)] focus:text-[var(--lg-red)]">
                      <XCircle className="mr-2 h-4 w-4" />
                      <span>Rejeitar</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      {card && (
        <div className="container mx-auto max-w-7xl px-4 pt-6 sm:px-6">
          <ReadinessCard protocolId={protocolId} card={card} onAskCitizen={handleAskCitizen} onReply={handleSuggestedReply} onReviewAnswer={onOpenTab && (() => onOpenTab('pendencias'))} todo={todo} onOpenTab={onOpenTab} />
        </div>
      )}

      {/* Modal de Aprovação */}
      <Dialog open={showApproveModal} onOpenChange={setShowApproveModal}>
        <DialogContent className="overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{approveActionLabel}: {currentStage?.stageName}</DialogTitle>
            <DialogDescription>
              {isConclusionStage
                ? 'Ao confirmar, o pedido é encerrado e a pessoa é avisada.'
                : validation?.canProgress
                ? 'Está tudo certo nesta etapa. Ao confirmar, o pedido segue para a próxima.'
                : 'Ainda falta resolver o que está abaixo.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {card && isConclusionStage && (
              <ReplyTextPicker card={card} value={notes} onChange={setNotes} kinds={['CONCLUDED']} />
            )}
            <div>
              <Label htmlFor="approve-notes">
                {card && isConclusionStage ? 'Resposta ao cidadão (opcional)' : 'Observações (opcional)'}
              </Label>
              <Textarea
                id="approve-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Escreva aqui se quiser deixar algo registrado"
                rows={card && isConclusionStage ? 7 : 3}
              />
            </div>
            <BlanksNotice text={notes} />

            {validation && !validation.canProgress && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md">
                <p className="text-sm text-amber-900 font-medium mb-1">Falta resolver:</p>
                <ul className="list-disc list-inside space-y-1 text-xs text-amber-800">
                  {validation.blockers.map((blocker, i) => (
                    <li key={i}>{blocker}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowApproveModal(false)} disabled={isSubmitting}>
              Cancelar
            </Button>
            {blockedTodo && onOpenTab ? (
              <Button onClick={() => { setShowApproveModal(false); onOpenTab(blockedTodo.tab) }}>{blockedTodo.action}</Button>
            ) : (
            <Button onClick={handleApprove} disabled={isSubmitting || openBlanks(notes).length > 0}>
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Salvando...
                </>
              ) : (
                'Confirmar'
              )}
            </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Rejeição */}
      <Dialog open={showRejectModal} onOpenChange={setShowRejectModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rejeitar Etapa: {currentStage?.stageName}</DialogTitle>
            <DialogDescription>
              Informe o motivo da rejeição. O protocolo será movido para pendências.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div>
              <Label htmlFor="reject-notes">Motivo da Rejeição *</Label>
              <Textarea
                id="reject-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Descreva o motivo da rejeição..."
                rows={4}
                required
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRejectModal(false)} disabled={isSubmitting}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleReject} disabled={isSubmitting || !notes.trim()}>
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Rejeitando...
                </>
              ) : (
                'Confirmar Rejeição'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de Mensagem */}
      <Dialog open={showMessageModal} onOpenChange={setShowMessageModal}>
        <DialogContent className="overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Enviar Mensagem ao Cidadão</DialogTitle>
            <DialogDescription>
              A mensagem será visível para o cidadão no portal.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            {card && <ReplyTextPicker card={card} value={message} onChange={setMessage} />}
            <div>
              <Label htmlFor="message">Mensagem *</Label>
              <Textarea
                id="message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Escreva a mensagem..."
                rows={card ? 9 : 4}
                required
              />
            </div>
            <BlanksNotice text={message} />
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowMessageModal(false)} disabled={isSubmitting}>
              Cancelar
            </Button>
            <Button onClick={handleSendMessage} disabled={isSubmitting || !message.trim() || openBlanks(message).length > 0}>
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Enviando...
                </>
              ) : (
                'Enviar Mensagem'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
