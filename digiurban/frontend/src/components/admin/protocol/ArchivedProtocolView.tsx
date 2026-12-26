'use client'

import { useState, useEffect } from 'react'
import type { ChangeEvent } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  Clock,
  FileText,
  FilePlus,
  MessageSquare,
  RotateCcw,
  Download,
  Calendar,
  Eye
} from 'lucide-react'
import { ProtocolSummaryTab } from './ProtocolSummaryTab'
import { ProtocolTimeline } from './ProtocolTimeline'
import { DocumentViewerModal } from './DocumentViewerModal'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { useToast } from '@/hooks/use-toast'

interface ArchivedProtocolViewProps {
  protocol: {
    id: string
    protocolNumber: string
    status: string
    createdAt: Date | string
    updatedAt: Date | string
    concludedAt?: Date | string
    cancelledAt?: Date | string
    citizen?: {
      id: string
      name: string
      email?: string
      cpf: string
    }
    service?: {
      id: string
      name: string
      department?: {
        id: string
        name: string
      }
    }
  }
  stages: any[]
  documents: any[]
  generatedDocuments?: any[]
  pendings: any[]
  interactions: any[]
  citizenLinks: any[]
  onReopen?: () => void
}

export function ArchivedProtocolView({
  protocol,
  stages = [],
  documents = [],
  generatedDocuments = [],
  pendings = [],
  interactions = [],
  citizenLinks = [],
  onReopen
}: ArchivedProtocolViewProps) {
  const { apiRequest } = useAdminAuth()
  const { toast } = useToast()
  const [activeTab, setActiveTab] = useState<'resumo' | 'documentos' | 'documentos-gerados' | 'comunicacao' | 'timeline'>('resumo')
  const [isReopening, setIsReopening] = useState(false)
  const [showReopenModal, setShowReopenModal] = useState(false)
  const [reopenMode, setReopenMode] = useState<'restart' | 'append'>('append')
  const [showReopenPendingModal, setShowReopenPendingModal] = useState(false)
  const [dataFields, setDataFields] = useState<Array<{ id: string; fieldKey: string; fieldLabel: string }>>([])
  const [isLoadingDataFields, setIsLoadingDataFields] = useState(false)
  const [selectedDocumentTypes, setSelectedDocumentTypes] = useState<string[]>([])
  const [customDocumentTypes, setCustomDocumentTypes] = useState<Array<{ label: string; kind: string }>>([
    { label: '', kind: 'OUTRO' }
  ])
  const [selectedDataFieldIds, setSelectedDataFieldIds] = useState<string[]>([])
  const [customDataFields, setCustomDataFields] = useState<Array<{ label: string; fieldType: string }>>([
    { label: '', fieldType: 'text' }
  ])
  const [otherPendingTitle, setOtherPendingTitle] = useState('')
  const [otherPendingDescription, setOtherPendingDescription] = useState('')
  const [viewerState, setViewerState] = useState<{
    isOpen: boolean
    documentUrl: string
    documentName: string
    documentType?: string
    downloadUrl?: string
  }>({
    isOpen: false,
    documentUrl: '',
    documentName: '',
    documentType: undefined,
    downloadUrl: undefined
  })

  const isCancelled = protocol.status === 'CANCELADO'

  const closedAt = protocol.concludedAt || protocol.cancelledAt || protocol.updatedAt
  const totalDays = Math.ceil((new Date(closedAt).getTime() - new Date(protocol.createdAt).getTime()) / 86400000)
  const receivedDocuments = documents

  const handleReopen = async (
    mode: 'restart' | 'append',
    pendingOptions?: {
      documents?: { selected: string[]; custom: Array<{ label: string; kind: string }> }
      dataFields?: { selected: string[]; custom: Array<{ label: string; fieldType: string }> }
      other?: { title: string; description: string }
    }
  ) => {
    if (!onReopen) return

    setIsReopening(true)
    try {
      const result = await apiRequest(`/protocols/${protocol.id}/reopen`, {
        method: 'POST',
        body: JSON.stringify({
          mode,
          pendingOptions: pendingOptions || undefined
        })
      })

      if (result.success) {
        toast({
          title: 'Pedido reaberto',
          description: 'O pedido voltou para a equipe.'
        })
        setShowReopenModal(false)
        setShowReopenPendingModal(false)
        onReopen()
      } else {
        throw new Error(result.error || 'Erro ao reabrir')
      }
    } catch (error: any) {
      toast({
        title: 'Erro ao reabrir',
        description: error.message,
        variant: 'destructive'
      })
    } finally {
      setIsReopening(false)
    }
  }

  const loadDataFields = async () => {
    if (isLoadingDataFields) return
    setIsLoadingDataFields(true)
    try {
      const response = await apiRequest(`/protocols/${protocol.id}/data-fields`)
      if (response.success) {
        setDataFields(response.data.fields || [])
      }
    } catch (error) {
      console.error('Erro ao carregar campos de dados:', error)
    } finally {
      setIsLoadingDataFields(false)
    }
  }

  useEffect(() => {
    if (showReopenPendingModal) {
      loadDataFields()
    }
  }, [showReopenPendingModal])

  const toggleSelection = (value: string, selected: string[], setSelected: (next: string[]) => void) => {
    if (selected.includes(value)) {
      setSelected(selected.filter(item => item !== value))
      return
    }
    setSelected([...selected, value])
  }

  const normalizedCustomDocuments = customDocumentTypes
    .map(entry => ({ label: entry.label.trim(), kind: entry.kind }))
    .filter(entry => entry.label.length > 0)
  const normalizedCustomDataFields = customDataFields
    .map(entry => ({ label: entry.label.trim(), fieldType: entry.fieldType }))
    .filter(entry => entry.label.length > 0)

  const canSubmitPending =
    selectedDocumentTypes.length > 0 ||
    normalizedCustomDocuments.length > 0 ||
    selectedDataFieldIds.length > 0 ||
    normalizedCustomDataFields.length > 0 ||
    otherPendingDescription.trim().length > 0

  const resetPendingSelections = () => {
    setSelectedDocumentTypes([])
    setCustomDocumentTypes([{ label: '', kind: 'OUTRO' }])
    setSelectedDataFieldIds([])
    setCustomDataFields([{ label: '', fieldType: 'text' }])
    setOtherPendingTitle('')
    setOtherPendingDescription('')
  }

  const handleDownloadReport = async () => {
    try {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL || '/api'
      const reportUrl = `${apiUrl}/protocols/${protocol.id}/report?format=pdf`

      // Fazer requisição autenticada
      const response = await fetch(reportUrl, {
        credentials: 'include' // Incluir cookies de autenticação
      })

      if (!response.ok) {
        throw new Error('Erro ao gerar relatório')
      }

      // Obter o blob do arquivo
      const blob = await response.blob()

      // Criar URL temporária e fazer download
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `pedido-${(protocol as any).number || protocol.protocolNumber || protocol.id}.pdf`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)

      toast({
        title: 'Relatório gerado',
        description: 'O relatório completo foi baixado com sucesso'
      })
    } catch (error: any) {
      console.error('Erro ao baixar relatório:', error)
      toast({
        title: 'Erro ao gerar relatório',
        description: error.message || 'Não foi possível gerar o relatório',
        variant: 'destructive'
      })
    }
  }

  const handleViewDocument = (doc: any, isGenerated: boolean = false) => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || '/api'
    const viewUrl = isGenerated
      ? `${apiUrl}/generated-documents/${doc.id}/download?inline=true`
      : `${apiUrl}/protocols/${protocol.id}/documents/${doc.id}/download?inline=true`

    const downloadUrl = isGenerated
      ? `${apiUrl}/generated-documents/${doc.id}/download`
      : `${apiUrl}/protocols/${protocol.id}/documents/${doc.id}/download`

    setViewerState({
      isOpen: true,
      documentUrl: viewUrl,
      documentName: doc.fileName || doc.documentType || 'Documento',
      documentType: doc.mimeType,
      downloadUrl: downloadUrl
    })
  }

  const handleCloseViewer = () => {
    setViewerState({
      isOpen: false,
      documentUrl: '',
      documentName: '',
      documentType: undefined,
      downloadUrl: undefined
    })
  }

  const handleDownloadDocument = () => {
    if (viewerState.downloadUrl) {
      window.open(viewerState.downloadUrl, '_blank')
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-base font-semibold text-gray-900">
              Pedido {isCancelled ? 'cancelado' : 'concluído'} em {format(new Date(closedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
            </p>
            <p className="text-sm text-gray-600">
              {totalDays <= 1 ? 'Levou até um dia, contando do envio.' : `Levou ${totalDays} dias, contando do envio.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={handleDownloadReport}>
              <Download className="mr-2 h-4 w-4" />
              Baixar relatório
            </Button>
            {onReopen && (
              <Button variant="outline" size="sm" onClick={() => setShowReopenModal(true)} disabled={isReopening}>
                <RotateCcw className="mr-2 h-4 w-4" />
                {isReopening ? 'Reabrindo...' : 'Reabrir'}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      <Dialog open={showReopenModal} onOpenChange={setShowReopenModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reabrir o pedido</DialogTitle>
            <DialogDescription>
              O que você precisa fazer com este pedido?
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setReopenMode('append')}
              className={`w-full text-left rounded-md border p-3 transition ${
                reopenMode === 'append' ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <p className="text-sm font-medium text-gray-900">Pedir algo que faltou</p>
              <p className="text-xs text-gray-600 mt-1">
                A pessoa recebe o pedido de mais informações ou documentos. O que já foi feito continua valendo.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setReopenMode('restart')}
              className={`w-full text-left rounded-md border p-3 transition ${
                reopenMode === 'restart' ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <p className="text-sm font-medium text-gray-900">Começar de novo</p>
              <p className="text-xs text-gray-600 mt-1">
                O pedido volta para a primeira etapa. O que já foi feito fica guardado no histórico.
              </p>
            </button>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowReopenModal(false)} disabled={isReopening}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                if (reopenMode === 'append') {
                  setShowReopenModal(false)
                  setShowReopenPendingModal(true)
                  return
                }
                handleReopen(reopenMode)
              }}
              disabled={isReopening}
            >
              {isReopening ? 'Reabrindo...' : 'Continuar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showReopenPendingModal} onOpenChange={(open) => {
        setShowReopenPendingModal(open)
        if (!open) {
          resetPendingSelections()
        }
      }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto p-6">
          <DialogHeader>
            <DialogTitle>O que a pessoa precisa enviar?</DialogTitle>
            <DialogDescription>
              Marque o que faltou. A pessoa recebe um aviso.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-6">
            <div>
              <h4 className="text-sm font-semibold text-gray-900 mb-2">Documentos</h4>
              <div className="grid gap-2 sm:grid-cols-2">
                {Array.from(new Set(documents.map(doc => doc.documentType))).map((docType) => (
                  <label key={docType} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selectedDocumentTypes.includes(docType)}
                      onChange={() => toggleSelection(docType, selectedDocumentTypes, setSelectedDocumentTypes)}
                    />
                    <span>{docType}</span>
                  </label>
                ))}
              </div>
              <div className="mt-3 space-y-2">
                {customDocumentTypes.map((value, index) => (
                  <div key={`custom-doc-${index}`} className="grid gap-2 sm:grid-cols-[1fr_200px]">
                    <Input
                      placeholder="Outro documento"
                      value={value.label}
                      onChange={(event: ChangeEvent<HTMLInputElement>) => {
                        const next = [...customDocumentTypes]
                        next[index] = { ...next[index], label: event.target.value }
                        setCustomDocumentTypes(next)
                      }}
                    />
                    <select
                      className="h-10 rounded-md border border-gray-200 bg-white px-3 text-sm"
                      value={value.kind}
                      onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                        const next = [...customDocumentTypes]
                        next[index] = { ...next[index], kind: event.target.value }
                        setCustomDocumentTypes(next)
                      }}
                    >
                      <option value="OFICIAL">Documento Oficial</option>
                      <option value="COMPROVANTE">Comprovante</option>
                      <option value="LAUDO">Laudo/Exame</option>
                      <option value="FOTO">Foto</option>
                      <option value="OUTRO">Outro</option>
                    </select>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCustomDocumentTypes([...customDocumentTypes, { label: '', kind: 'OUTRO' }])}
                >
                  Mais um documento
                </Button>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-gray-900 mb-2">Informações</h4>
              {isLoadingDataFields ? (
                <p className="text-sm text-gray-500">Carregando...</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {dataFields.map((field) => (
                    <label key={field.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={selectedDataFieldIds.includes(field.id)}
                        onChange={() => toggleSelection(field.id, selectedDataFieldIds, setSelectedDataFieldIds)}
                      />
                      <span>{field.fieldLabel}</span>
                    </label>
                  ))}
                </div>
              )}
              <div className="mt-3 space-y-2">
                {customDataFields.map((value, index) => (
                  <div key={`custom-data-${index}`} className="grid gap-2 sm:grid-cols-[1fr_200px]">
                    <Input
                      placeholder="Outra informação"
                      value={value.label}
                      onChange={(event: ChangeEvent<HTMLInputElement>) => {
                        const next = [...customDataFields]
                        next[index] = { ...next[index], label: event.target.value }
                        setCustomDataFields(next)
                      }}
                    />
                    <select
                      className="h-10 rounded-md border border-gray-200 bg-white px-3 text-sm"
                      value={value.fieldType}
                      onChange={(event: ChangeEvent<HTMLSelectElement>) => {
                        const next = [...customDataFields]
                        next[index] = { ...next[index], fieldType: event.target.value }
                        setCustomDataFields(next)
                      }}
                    >
                      <option value="text">Texto</option>
                      <option value="textarea">Texto longo</option>
                      <option value="number">Número</option>
                      <option value="date">Data</option>
                      <option value="boolean">Sim/Não</option>
                      <option value="select">Seleção</option>
                      <option value="email">Email</option>
                      <option value="phone">Telefone</option>
                    </select>
                  </div>
                ))}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCustomDataFields([...customDataFields, { label: '', fieldType: 'text' }])}
                >
                  Mais uma informação
                </Button>
              </div>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-gray-900 mb-2">Outro assunto</h4>
              <div className="space-y-2">
                <Input
                  placeholder="Título (opcional)"
                  value={otherPendingTitle}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => setOtherPendingTitle(event.target.value)}
                />
                <Textarea
                  placeholder="Explique o que a pessoa precisa fazer"
                  value={otherPendingDescription}
                  onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setOtherPendingDescription(event.target.value)}
                  rows={3}
                />
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowReopenPendingModal(false)
                resetPendingSelections()
              }}
              disabled={isReopening}
            >
              Cancelar
            </Button>
            <Button
              onClick={() => {
                if (!canSubmitPending) {
                  toast({
                    title: 'Marque ao menos um item',
                    description: 'Escolha um documento, uma informação ou explique o que falta.',
                    variant: 'destructive'
                  })
                  return
                }
                handleReopen('append', {
                  documents: {
                    selected: selectedDocumentTypes,
                    custom: normalizedCustomDocuments
                  },
                  dataFields: {
                    selected: selectedDataFieldIds,
                    custom: normalizedCustomDataFields
                  },
                  other: {
                    title: otherPendingTitle.trim(),
                    description: otherPendingDescription.trim()
                  }
                })
              }}
              disabled={isReopening}
            >
              {isReopening ? 'Reabrindo...' : 'Reabrir e avisar a pessoa'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)} className="w-full">
        <div role="tablist" aria-label="Assuntos do pedido" className="lg-glass lg-bar mb-4 flex w-full gap-1 overflow-x-auto rounded-full p-1">
          {([
            ['resumo', 'Pedido', 0],
            ['documentos', 'Documentos do cidadão', documents.length],
            ['documentos-gerados', 'Documentos da prefeitura', generatedDocuments.length],
            ['comunicacao', 'Conversa', interactions.length],
            ['timeline', 'Histórico', 0],
          ] as const).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              onClick={() => setActiveTab(id)}
              className={`lg-tab ${activeTab === id ? 'lg-tab-on' : ''} flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 text-sm font-medium`}
            >
              {label}
              {count > 0 && <span className="sense sense-off">{count}</span>}
            </button>
          ))}
        </div>

        <TabsContent value="resumo" className="mt-0">
          <ProtocolSummaryTab
            protocol={protocol as any}
            stages={stages}
            pendings={pendings}
            citizenLinks={citizenLinks}
            onRefresh={() => onReopen?.()}
          />
        </TabsContent>

        {/* Tab: Timeline */}
        <TabsContent value="timeline">
          <ProtocolTimeline
            protocol={protocol}
            stages={stages}
            documents={documents}
            pendings={pendings}
            interactions={interactions}
            citizenLinks={citizenLinks}
            exportable={true}
          />
        </TabsContent>

        {/* Tab: Documentos Recebidos */}
        <TabsContent value="documentos" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="h-4 w-4" />
                Documentos do cidadão
              </CardTitle>
            </CardHeader>
            <CardContent>
              {receivedDocuments.length === 0 ? (
                <p className="text-sm text-gray-600 text-center py-8">
                  Nenhum documento foi recebido
                </p>
              ) : (
                <div className="space-y-3">
                  {receivedDocuments.map(doc => (
                    <div
                      key={doc.id}
                      className={`p-4 rounded-lg border ${
                        doc.status === 'APPROVED'
                          ? 'bg-green-50 border-green-200'
                          : doc.status === 'REJECTED'
                          ? 'bg-red-50 border-red-200'
                          : 'bg-gray-50 border-gray-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <FileText className="h-4 w-4 text-gray-600" />
                            <p className="text-sm font-medium text-gray-900">
                              {doc.documentType}
                            </p>
                            <Badge
                              variant="outline"
                              className={`text-xs ${
                                doc.status === 'APPROVED'
                                  ? 'bg-green-100 text-green-700'
                                  : doc.status === 'REJECTED'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-gray-100 text-gray-700'
                              }`}
                            >
                              {doc.status === 'APPROVED' ? 'Aprovado' : doc.status === 'REJECTED' ? 'Recusado' : 'Não conferido'}
                            </Badge>
                          </div>
                          {doc.uploadedAt && (
                            <p className="text-xs text-gray-600 flex items-center gap-1 mb-1">
                              <Calendar className="h-3 w-3" />
                              Enviado em: {format(new Date(doc.uploadedAt), 'dd/MM/yyyy HH:mm', { locale: ptBR })}
                            </p>
                          )}
                          {doc.rejectionReason && (
                            <Alert variant="destructive" className="mt-2">
                              <AlertDescription className="text-xs">
                                Motivo da recusa: {doc.rejectionReason}
                              </AlertDescription>
                            </Alert>
                          )}
                        </div>
                        {doc.fileUrl && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleViewDocument(doc, false)}
                          >
                            <Eye className="h-4 w-4 mr-2" />
                            Ver
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab: Documentos Gerados */}
        <TabsContent value="documentos-gerados" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FilePlus className="h-4 w-4" />
                Documentos da prefeitura
              </CardTitle>
            </CardHeader>
            <CardContent>
              {generatedDocuments.length === 0 ? (
                <p className="text-sm text-gray-600 text-center py-8">
                  Nenhum documento foi gerado
                </p>
              ) : (
                <div className="space-y-3">
                  {generatedDocuments.map(doc => (
                    <div
                      key={doc.id}
                      className="p-4 rounded-lg border bg-purple-50 border-purple-200"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 mb-1">
                            <FilePlus className="h-4 w-4 text-purple-600" />
                            <p className="text-sm font-medium text-gray-900">
                              {doc.documentType}
                            </p>
                            <Badge variant="outline" className="text-xs bg-purple-100 text-purple-700">
                              Gerado
                            </Badge>
                          </div>
                          {doc.createdAt && (
                            <p className="text-xs text-gray-600 flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              Gerado em: {format(new Date(doc.createdAt), 'dd/MM/yyyy HH:mm', { locale: ptBR })}
                            </p>
                          )}
                        </div>
                        <div className="flex gap-2">
                          {(doc.fileUrl || doc.filePath) && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => handleViewDocument(doc, true)}
                              >
                                <Eye className="h-4 w-4 mr-2" />
                                Ver
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                  const apiUrl = process.env.NEXT_PUBLIC_API_URL || '/api'
                                  const downloadUrl = `${apiUrl}/generated-documents/${doc.id}/download`
                                  window.open(downloadUrl, '_blank')
                                }}
                              >
                                <Download className="h-4 w-4 mr-2" />
                                Baixar
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab: Comunicação */}
        <TabsContent value="comunicacao" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <MessageSquare className="h-4 w-4" />
                Conversa
              </CardTitle>
            </CardHeader>
            <CardContent>
              {interactions.length === 0 ? (
                <p className="text-sm text-gray-600 text-center py-8">
                  Nenhuma mensagem
                </p>
              ) : (
                <div className="space-y-3">
                  {interactions
                    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                    .map(interaction => (
                      <div
                        key={interaction.id}
                        className={`p-4 rounded-lg border ${
                          interaction.isFromCitizen
                            ? 'bg-blue-50 border-blue-200'
                            : 'bg-gray-50 border-gray-200'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <MessageSquare className={`h-5 w-5 shrink-0 ${
                            interaction.isFromCitizen ? 'text-blue-600' : 'text-gray-600'
                          }`} />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <p className="text-sm font-medium text-gray-900">
                                {interaction.sender?.name || (interaction.isFromCitizen ? 'Cidadão' : 'Sistema')}
                              </p>
                              <Badge variant="outline" className="text-xs">
                                {interaction.isFromCitizen ? 'Cidadão' : 'Servidor'}
                              </Badge>
                            </div>
                            <p className="text-sm text-gray-700 whitespace-pre-wrap mb-2">
                              {interaction.message}
                            </p>
                            <p className="text-xs text-gray-600 flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {format(new Date(interaction.createdAt), 'dd/MM/yyyy HH:mm', { locale: ptBR })}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Modal de Visualização de Documentos */}
      <DocumentViewerModal
        isOpen={viewerState.isOpen}
        onClose={handleCloseViewer}
        documentUrl={viewerState.documentUrl}
        documentName={viewerState.documentName}
        documentType={viewerState.documentType}
        onDownload={viewerState.downloadUrl ? handleDownloadDocument : undefined}
      />
    </div>
  )
}
