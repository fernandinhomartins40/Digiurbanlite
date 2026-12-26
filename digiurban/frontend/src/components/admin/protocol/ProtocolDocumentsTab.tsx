'use client'

import { useState, useEffect } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  FileText,
  Upload,
  Download,
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  Eye,
  Trash2,
} from 'lucide-react'
import {
  ProtocolDocument,
  DocumentStatus,
} from '@/types/protocol-enhancements'
import { useToast } from '@/hooks/use-toast'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { getFullApiUrl } from '@/lib/api-config'
import { DocumentReadingInfo } from '@/components/admin/DocumentReadingInfo'
import { isImageDoc, isPdfDoc, resolvePreviewUrl } from '@/lib/document-preview'

interface ProtocolDocumentsTabProps {
  protocolId: string
  documents: ProtocolDocument[]
  onRefresh: () => void
}

export function ProtocolDocumentsTab({
  protocolId,
  documents,
  onRefresh,
}: ProtocolDocumentsTabProps) {
  const [isUploading, setIsUploading] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null)
  const [rejectionReason, setRejectionReason] = useState('')
  const [viewingDoc, setViewingDoc] = useState<ProtocolDocument | null>(null)
  const { toast } = useToast()

  const uploadFile = async (doc: ProtocolDocument) => {
    if (!selectedFile) return

    const formData = new FormData()
    formData.append("documents", selectedFile)
    formData.append("documentTypes", JSON.stringify([doc.documentType]))

    const uploadUrl = getFullApiUrl(`/document-upload/admin/protocol/${protocolId}`)

    const response = await fetch(uploadUrl, {
      method: "POST",
      body: formData,
      credentials: "include"
    })

    if (!response.ok) {
      throw new Error("Falha no upload do documento")
    }
  }

  // Função para gerar URL de download correta
  // SEMPRE usa a rota de download do backend para garantir resolução correta de caminhos
  const getDownloadUrl = (doc: ProtocolDocument, inline = false) => {
    // Para URLs externas (http/https), usar diretamente
    if (doc.fileUrl && doc.fileUrl.startsWith('http')) {
      return doc.fileUrl
    }

    // Para todos os outros casos (caminhos locais), usar a rota de download do backend
    // que tem toda a lógica de resolução de caminhos (legacy, protocols, etc)
    const baseUrl = getFullApiUrl(`/protocols/${protocolId}/documents/${doc.id}/download`)
    return inline ? `${baseUrl}?inline=true` : baseUrl
  }

  const getPreviewUrl = (doc: ProtocolDocument) => {
    return resolvePreviewUrl(doc, (d) => getDownloadUrl(d, true))
  }

  const getStatusBadge = (status: DocumentStatus) => {
    const statusConfig = {
      [DocumentStatus.PENDING]: {
        icon: Clock,
        label: 'Não enviado',
        className: 'bg-gray-100 text-gray-700 border-gray-200',
      },
      [DocumentStatus.UPLOADED]: {
        icon: Upload,
        label: 'Para conferir',
        className: 'bg-blue-100 text-blue-700 border-blue-200',
      },
      [DocumentStatus.UNDER_REVIEW]: {
        icon: Eye,
        label: 'Em análise',
        className: 'bg-yellow-100 text-yellow-700 border-yellow-200',
      },
      [DocumentStatus.APPROVED]: {
        icon: CheckCircle2,
        label: 'Aprovado',
        className: 'bg-green-100 text-green-700 border-green-200',
      },
      [DocumentStatus.REJECTED]: {
        icon: XCircle,
        label: 'Recusado',
        className: 'bg-red-100 text-red-700 border-red-200',
      },
      [DocumentStatus.EXPIRED]: {
        icon: AlertCircle,
        label: 'Vencido',
        className: 'bg-orange-100 text-orange-700 border-orange-200',
      },
    }

    const config = statusConfig[status]
    const Icon = config.icon

    return (
      <Badge variant="outline" className={config.className}>
        <Icon className="h-3 w-3 mr-1" />
        {config.label}
      </Badge>
    )
  }

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, docId: string) => {
    const file = e.target.files?.[0]
    if (file) {
      setSelectedFile(file)
      setSelectedDocId(docId)
    }
  }

  const handleUpload = async (documentId: string) => {
    if (!selectedFile) return

    try {
      setIsUploading(true)
      const targetDoc = documents.find((d) => d.id === documentId)
      if (!targetDoc) {
        throw new Error('Documento nao encontrado para upload')
      }

      await uploadFile(targetDoc)

      toast({
        title: 'Documento enviado',
        description: 'O documento foi enviado com sucesso',
      })

      setSelectedFile(null)
      setSelectedDocId(null)
      onRefresh()
    } catch (error) {
      toast({
        title: 'Erro ao enviar documento',
        description:
          error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive',
      })
    } finally {
      setIsUploading(false)
    }
  }

  const handleApprove = async (documentId: string) => {
    try {
      const url = getFullApiUrl(`/protocols/${protocolId}/documents/${documentId}/approve`)
      const response = await fetch(url, {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
      })

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload?.error || 'Erro ao aprovar documento')
      }

      toast({
        title: 'Documento aprovado',
        description: 'O documento foi aprovado com sucesso',
      })
      onRefresh()
    } catch (error) {
      toast({
        title: 'Erro ao aprovar documento',
        description:
          error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive',
      })
    }
  }

  const handleReject = async (documentId: string) => {
    if (!rejectionReason.trim()) {
      toast({
        title: 'Motivo obrigatório',
        description: 'Informe o motivo da rejeição',
        variant: 'destructive',
      })
      return
    }

    try {
      const url = getFullApiUrl(`/protocols/${protocolId}/documents/${documentId}/reject`)
      const response = await fetch(url, {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ rejectionReason }),
      })

      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload?.error || 'Erro ao recusar documento')
      }

      toast({
        title: 'Documento recusado',
        description: 'A pessoa foi avisada para enviar outro.',
      })
      setRejectionReason('')
      onRefresh()
    } catch (error) {
      toast({
        title: 'Erro ao recusar documento',
        description:
          error instanceof Error ? error.message : 'Erro desconhecido',
        variant: 'destructive',
      })
    }
  }

  const requiredDocs = documents.filter((d) => d.isRequired)
  const optionalDocs = documents.filter((d) => !d.isRequired)
  const missingCount = documents.filter((d) => d.status === DocumentStatus.PENDING).length
  const awaitingReviewCount = documents.filter(
    (d) => d.status === DocumentStatus.UPLOADED || d.status === DocumentStatus.UNDER_REVIEW
  ).length
  const rejectedCount = documents.filter((d) => d.status === DocumentStatus.REJECTED).length

  return (
    <div className="space-y-4">
      {/* Cabecalho */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-muted-foreground" />
          <h3 className="text-lg font-semibold">Documentos</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {missingCount > 0 && (
            <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-700">
              {missingCount} {missingCount === 1 ? 'não enviado' : 'não enviados'}
            </Badge>
          )}
          {awaitingReviewCount > 0 && (
            <Badge variant="outline" className="border-blue-300 bg-blue-50 text-blue-700">
              {awaitingReviewCount} para conferir
            </Badge>
          )}
          {rejectedCount > 0 && (
            <Badge variant="outline" className="border-red-300 bg-red-50 text-red-700">
              {rejectedCount} {rejectedCount === 1 ? 'recusado' : 'recusados'}
            </Badge>
          )}
        </div>
      </div>

      {/* Documentos obrigatórios */}
      {requiredDocs.length > 0 && (
        <div>
          <h4 className="text-sm font-medium mb-3 flex items-center gap-2">
            Documentos obrigatórios
          </h4>
          <div className="space-y-3">
            {requiredDocs.map((doc) => (
              <Card key={doc.id}>
                <CardContent className="p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <h5 className="font-medium">{doc.documentType}</h5>
                        {getStatusBadge(doc.status)}
                      </div>

                      {/* Informacoes do documento */}
                      <div className="text-sm text-muted-foreground space-y-1">
                        {doc.uploadedAt && (
                          <p>
                            <strong>Enviado em:</strong>{' '}
                            {format(new Date(doc.uploadedAt), "dd/MM/yyyy 'às' HH:mm", {
                              locale: ptBR,
                            })}
                          </p>
                        )}
                        {doc.validatedAt && (
                          <p>
                            <strong>Conferido em:</strong>{' '}
                            {format(new Date(doc.validatedAt), "dd/MM/yyyy 'às' HH:mm", {
                              locale: ptBR,
                            })}
                          </p>
                        )}
                        {doc.rejectionReason && (
                          <p className="text-red-600">
                            <strong>Motivo da recusa:</strong> {doc.rejectionReason}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Acoes */}
                    <div className="flex flex-col gap-2 sm:ml-4 sm:max-w-[50%]">
                      {doc.fileUrl && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setViewingDoc(doc)}
                          >
                            <Eye className="h-4 w-4 mr-2" />
                            Visualizar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            asChild
                          >
                            <a
                              href={getDownloadUrl(doc)}
                              download={doc.fileName}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Download className="h-4 w-4 mr-2" />
                              Baixar
                            </a>
                          </Button>
                        </div>
                      )}

                      {doc.status === DocumentStatus.PENDING && (
                        <div className="flex flex-col gap-2">
                          <Input
                            type="file"
                            onChange={(e) => handleFileSelect(e, doc.id)}
                            className="text-sm"
                          />
                          <Button
                            size="sm"
                            onClick={() => handleUpload(doc.id)}
                            disabled={isUploading || !selectedFile || selectedDocId !== doc.id}
                          >
                            <Upload className="h-4 w-4 mr-2" />
                            Enviar
                          </Button>
                        </div>
                      )}

                      {doc.fileName && doc.status === DocumentStatus.UPLOADED && (
                        <DocumentReadingInfo source="PROTOCOL_DOCUMENT" documentId={doc.id} className="mb-3" />
                      )}

                      {doc.status === DocumentStatus.UPLOADED && (
                        <div className="flex gap-2">
                          <Button size="sm" variant="default" onClick={() => handleApprove(doc.id)}>
                            <CheckCircle2 className="h-4 w-4 mr-2" />
                            Aprovar
                          </Button>
                          <Dialog>
                            <DialogTrigger asChild>
                              <Button size="sm" variant="outline">
                                <XCircle className="h-4 w-4 mr-2" />
                                Recusar
                              </Button>
                            </DialogTrigger>
                            <DialogContent>
                              <DialogHeader>
                                <DialogTitle>Recusar documento</DialogTitle>
                                <DialogDescription>
                                  Escreva o motivo. A pessoa vai ler e enviar outro.
                                </DialogDescription>
                              </DialogHeader>
                              <div className="space-y-4">
                                <div>
                                  <Label>Motivo</Label>
                                  <Textarea
                                    value={rejectionReason}
                                    onChange={(e) => setRejectionReason(e.target.value)}
                                    placeholder="Ex.: a foto está escura, o documento venceu"
                                    rows={3}
                                  />
                                </div>
                              </div>
                              <DialogFooter>
                                <Button
                                  variant="destructive"
                                  onClick={() => handleReject(doc.id)}
                                >
                                  Recusar documento
                                </Button>
                              </DialogFooter>
                            </DialogContent>
                          </Dialog>
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Documentos opcionais */}
      {optionalDocs.length > 0 && (
        <div>
          <h4 className="text-sm font-medium mb-3">Documentos opcionais</h4>
          <div className="space-y-3">
            {optionalDocs.map((doc) => (
              <Card key={doc.id}>
                <CardContent className="p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <h5 className="font-medium">{doc.documentType}</h5>
                        {getStatusBadge(doc.status)}
                      </div>
                      {doc.uploadedAt && (
                        <p className="text-sm text-muted-foreground">
                          <strong>Enviado em:</strong>{' '}
                          {format(new Date(doc.uploadedAt), "dd/MM/yyyy 'às' HH:mm", {
                            locale: ptBR,
                          })}
                        </p>
                      )}
                    </div>

                    {/* Acoes */}
                    <div className="flex flex-col gap-2 sm:ml-4 sm:max-w-[50%]">
                      {doc.fileUrl && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setViewingDoc(doc)}
                          >
                            <Eye className="h-4 w-4 mr-2" />
                            Visualizar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            asChild
                          >
                            <a
                              href={getDownloadUrl(doc)}
                              download={doc.fileName}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Download className="h-4 w-4 mr-2" />
                              Baixar
                            </a>
                          </Button>
                        </div>
                      )}

                      {doc.status === DocumentStatus.PENDING && (
                        <div className="flex flex-col gap-2">
                          <Input
                            type="file"
                            onChange={(e) => handleFileSelect(e, doc.id)}
                            className="text-sm"
                          />
                          <Button
                            size="sm"
                            onClick={() => handleUpload(doc.id)}
                            disabled={isUploading || !selectedFile || selectedDocId !== doc.id}
                          >
                            <Upload className="h-4 w-4 mr-2" />
                            Enviar
                          </Button>
                        </div>
                      )}

                      {doc.fileName && doc.status === DocumentStatus.UPLOADED && (
                        <DocumentReadingInfo source="PROTOCOL_DOCUMENT" documentId={doc.id} className="mb-3" />
                      )}

                      {doc.status === DocumentStatus.UPLOADED && (
                        <div className="flex gap-2">
                          <Button size="sm" variant="default" onClick={() => handleApprove(doc.id)}>
                            <CheckCircle2 className="h-4 w-4 mr-2" />
                            Aprovar
                          </Button>
                          <Dialog>
                            <DialogTrigger asChild>
                              <Button size="sm" variant="outline">
                                <XCircle className="h-4 w-4 mr-2" />
                                Recusar
                              </Button>
                            </DialogTrigger>
                            <DialogContent>
                              <DialogHeader>
                                <DialogTitle>Recusar documento</DialogTitle>
                                <DialogDescription>
                                  Escreva o motivo. A pessoa vai ler e enviar outro.
                                </DialogDescription>
                              </DialogHeader>
                              <div className="space-y-4">
                                <div>
                                  <Label>Motivo</Label>
                                  <Textarea
                                    value={rejectionReason}
                                    onChange={(e) => setRejectionReason(e.target.value)}
                                    placeholder="Ex.: a foto está escura, o documento venceu"
                                    rows={3}
                                  />
                                </div>
                              </div>
                              <DialogFooter>
                                <Button
                                  variant="destructive"
                                  onClick={() => handleReject(doc.id)}
                                >
                                  Recusar documento
                                </Button>
                              </DialogFooter>
                            </DialogContent>
                          </Dialog>
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {documents.length === 0 && (
        <Card>
          <CardContent className="p-8 text-center text-muted-foreground">
            <FileText className="h-12 w-12 mx-auto mb-2 opacity-50" />
            <p>Este pedido não tem documentos</p>
          </CardContent>
        </Card>
      )}

      {/* Modal de Visualizacao */}
      <Dialog open={!!viewingDoc} onOpenChange={(open) => !open && setViewingDoc(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>
              {viewingDoc?.documentType}
            </DialogTitle>
            <div>{getStatusBadge(viewingDoc?.status || DocumentStatus.PENDING)}</div>
          </DialogHeader>

          <div className="space-y-4">
            {/* Preview do documento */}
            <div className="border rounded-lg p-4 bg-muted/30 min-h-[400px] flex items-center justify-center">
              {isImageDoc(viewingDoc) ? (
                <img
                  src={getPreviewUrl(viewingDoc!)}
                  alt={viewingDoc?.fileName || 'Documento'}
                  className="max-w-full max-h-[500px] object-contain"
                  onError={(e) => {
                    const fallbackUrl = viewingDoc ? getDownloadUrl(viewingDoc, true) : ''
                    if (fallbackUrl && e.currentTarget.src !== fallbackUrl) {
                      e.currentTarget.src = fallbackUrl
                      return
                    }
                    console.error('Não foi possível abrir a imagem do documento')
                  }}
                />
              ) : isPdfDoc(viewingDoc) ? (
                <iframe
                  src={getPreviewUrl(viewingDoc!)}
                  className="w-full h-[500px] rounded"
                  title={viewingDoc?.fileName || 'Documento'}
                />
              ) : (
                <div className="text-center text-muted-foreground">
                  <FileText className="h-16 w-16 mx-auto mb-4 opacity-50" />
                  <p>Este arquivo não abre aqui. Use o botão Baixar.</p>
                </div>
              )}
            </div>

            {/* Informacoes */}
            {viewingDoc && (
              <div className="grid grid-cols-2 gap-4 text-sm">
                {viewingDoc.uploadedAt && (
                  <div>
                    <p className="text-muted-foreground">Enviado em</p>
                    <p className="font-medium">
                      {format(new Date(viewingDoc.uploadedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                    </p>
                  </div>
                )}
                {viewingDoc.validatedAt && (
                  <div>
                    <p className="text-muted-foreground">Conferido em</p>
                    <p className="font-medium">
                      {format(new Date(viewingDoc.validatedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          <DialogFooter className="gap-2">
            {viewingDoc?.status === DocumentStatus.UPLOADED && viewingDoc && (
              <>
                <Button
                  variant="default"
                  onClick={() => {
                    if (viewingDoc) {
                      handleApprove(viewingDoc.id)
                      setViewingDoc(null)
                    }
                  }}
                >
                  <CheckCircle2 className="h-4 w-4 mr-2" />
                  Aprovar
                </Button>
                <Dialog>
                  <DialogTrigger asChild>
                    <Button variant="outline">
                      <XCircle className="h-4 w-4 mr-2" />
                      Recusar
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Recusar documento</DialogTitle>
                      <DialogDescription>
                        Escreva o motivo. A pessoa vai ler e enviar outro.
                      </DialogDescription>
                    </DialogHeader>
                    <div>
                      <Label>Motivo</Label>
                      <Textarea
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                        placeholder="Ex.: a foto está escura, o documento venceu"
                        rows={3}
                      />
                    </div>
                    <DialogFooter>
                      <Button
                        variant="destructive"
                        onClick={() => {
                          if (viewingDoc) {
                            handleReject(viewingDoc.id)
                            setViewingDoc(null)
                          }
                        }}
                      >
                        Recusar documento
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              </>
            )}
            {viewingDoc && (
              <Button
                variant="outline"
                asChild
              >
                <a
                  href={getDownloadUrl(viewingDoc)}
                  download={viewingDoc.fileName}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Download className="h-4 w-4 mr-2" />
                  Baixar
                </a>
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}





