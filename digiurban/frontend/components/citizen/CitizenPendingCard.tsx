'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import {
  AlertCircle,
  Calendar,
  Send,
  CheckCircle2,
  XCircle,
  Clock,
  Check,
} from 'lucide-react'
import { format } from 'date-fns'
import { ptBR } from 'date-fns/locale'
import { senseClass } from '@/lib/senses'
import { DocumentUpload } from '@/components/common/DocumentUpload'

export interface ProtocolPending {
  id: string
  protocolId: string
  stageId?: string
  pendingType?: string
  type: string
  title: string
  description: string
  status: 'PENDING' | 'RESOLVED' | 'CANCELLED' | 'OPEN' | 'IN_PROGRESS' | 'UNDER_REVIEW' | 'EXPIRED'
  priority: number
  dueDate?: string
  createdAt: string
  submittedAt?: string
  resolvedAt?: string
  resolution?: string
  reviewedAt?: string
  reviewNotes?: string
  requiresReview?: boolean
  sourceType?: string
  metadata?: any
  blocksProgress?: boolean
}

export interface CitizenPendingUploadFile {
  docId?: string
  documentType: string
  required: boolean
  file: File
}

interface PendingDocumentRequest {
  id: string
  documentType: string
  label: string
  required: boolean
}

interface CitizenPendingCardProps {
  pending: ProtocolPending
  onResolve: (resolution: string, file?: File) => Promise<void>
  onResolveWithDocument?: (files: CitizenPendingUploadFile[]) => Promise<void>
  isResolving?: boolean
}

export function CitizenPendingCard({ pending, onResolve, onResolveWithDocument, isResolving = false }: CitizenPendingCardProps) {
  const [resolution, setResolution] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState<Record<string, File | null>>({})
  const [dynamicFieldValues, setDynamicFieldValues] = useState<Record<string, any>>({})

  const pendingType = pending.pendingType || pending.type || 'OTHER'
  const isDocumentType = pendingType === 'DOCUMENT'
  const isInformationType = ['INFORMATION', 'CORRECTION', 'VALIDATION', 'PAYMENT'].includes(pendingType)
  const isPending = ['PENDING', 'OPEN', 'IN_PROGRESS'].includes(pending.status)
  const isUnderReview = pending.status === 'UNDER_REVIEW'
  const isOverdue = Boolean(pending.dueDate && new Date(pending.dueDate) < new Date())
  const documentRequests: PendingDocumentRequest[] = Array.isArray(pending.metadata?.documentRequests) && pending.metadata.documentRequests.length > 0
    ? pending.metadata.documentRequests.map((document: any, index: number) => ({
        id: String(document?.id || document?.documentId || document?.documentType || `pending-doc-${index}`),
        documentType: String(document?.documentType || document?.name || document?.label || pending.metadata?.documentLabel || pending.title || `Documento ${index + 1}`),
        label: String(document?.label || document?.name || document?.documentType || pending.metadata?.documentLabel || pending.title || `Documento ${index + 1}`),
        required: document?.required !== false,
      }))
    : [{
        id: String(pending.metadata?.documentId || pending.metadata?.documentType || pending.id),
        documentType: String(pending.metadata?.documentType || pending.metadata?.documentLabel || pending.title || 'Documento solicitado'),
        label: String(pending.metadata?.documentLabel || pending.metadata?.documentType || pending.title || 'Documento solicitado'),
        required: true,
      }]
  const uploadedCount = documentRequests.filter((document) => uploadedFiles[document.id]).length
  const requiredCount = documentRequests.filter((document) => document.required).length
  const requiredUploadedCount = documentRequests.filter((document) => document.required && uploadedFiles[document.id]).length
  const allRequiredDocumentsProvided = requiredCount === 0 || requiredUploadedCount >= requiredCount

  const handleSubmit = async () => {
    try {
      setIsSubmitting(true)

      if (isDocumentType) {
        const files = documentRequests
          .map((document) => {
            const file = uploadedFiles[document.id]
            if (!file) return null
            return {
              docId: document.id,
              documentType: document.documentType,
              required: document.required !== false,
              file,
            }
          })
          .filter(Boolean) as CitizenPendingUploadFile[]

        if (files.length === 0) {
          return
        }

        if (onResolveWithDocument) {
          await onResolveWithDocument(files)
        } else {
          await onResolve(`Documentos enviados: ${files.map((item) => item.file.name).join(', ')}`, files[0].file)
        }
        setUploadedFiles({})
        return
      }

      if (isInformationType && Object.keys(dynamicFieldValues).length > 0) {
        await onResolve(JSON.stringify(dynamicFieldValues, null, 2))
        setDynamicFieldValues({})
        return
      }

      if (!resolution.trim()) {
        return
      }

      await onResolve(resolution)
      setResolution('')
    } catch (error) {
      console.error('Erro ao resolver pendência:', error)
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDynamicFieldChange = (fieldId: string, value: any) => {
    setDynamicFieldValues((prev) => ({
      ...prev,
      [fieldId]: value,
    }))
  }

  const handleDocumentFileChange = (documentId: string, file: File | null) => {
    setUploadedFiles((prev) => ({
      ...prev,
      [documentId]: file,
    }))
  }

  const getStatusIcon = () => {
    switch (pending.status) {
      case 'RESOLVED':
        return <CheckCircle2 className="h-5 w-5 text-green-600" />
      case 'CANCELLED':
      case 'EXPIRED':
        return <XCircle className="h-5 w-5 text-gray-600" />
      case 'IN_PROGRESS':
        return <Clock className="h-5 w-5 text-orange-600" />
      case 'UNDER_REVIEW':
        return <Clock className="h-5 w-5 text-blue-600" />
      default:
        return <AlertCircle className="h-5 w-5 text-orange-600" />
    }
  }

  const situation: { className: string; label: string } =
    pending.status === 'RESOLVED' ? { className: senseClass('done'), label: 'Resolvido' }
    : isUnderReview ? { className: senseClass('progress'), label: 'A prefeitura está conferindo' }
    : isPending ? (isOverdue ? { className: senseClass('late'), label: 'Prazo vencido' } : { className: senseClass('waiting'), label: 'Aguardando você' })
    : { className: senseClass('off'), label: pending.status === 'EXPIRED' ? 'Prazo encerrado' : 'Não é mais necessário' }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-start justify-between gap-3">
          <div className="flex flex-1 items-start gap-2">
            {getStatusIcon()}
            <div className="flex-1 space-y-2">
              <h3 className="text-base font-semibold leading-tight">
                {pending.title || pending.metadata?.title || 'A prefeitura precisa de você'}
              </h3>
              <span className={situation.className}>{situation.label}</span>
            </div>
          </div>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <p className="text-sm leading-relaxed whitespace-pre-line break-words text-gray-700">{pending.description}</p>
        </div>

        <div className="flex flex-wrap gap-4 text-sm text-gray-600">
          <div className="flex items-center gap-1">
            <Clock className="h-4 w-4" />
            <span>
              Pedido em {format(new Date(pending.createdAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
            </span>
          </div>
          {pending.dueDate && (
            <div className={`flex items-center gap-1 ${isOverdue ? 'font-medium text-red-600' : ''}`}>
              <Calendar className="h-4 w-4" />
              <span>
                Prazo: {format(new Date(pending.dueDate), 'dd/MM/yyyy', { locale: ptBR })}
                {isOverdue && ' (vencido)'}
              </span>
            </div>
          )}
        </div>

        {isUnderReview && (
          <div className="rounded-lg border border-blue-300 bg-blue-100 p-3">
            <p className="mb-1 flex items-center gap-1 text-sm font-medium text-blue-900">
              <Clock className="h-4 w-4" />
              Sua resposta foi enviada
            </p>
            <p className="text-sm text-blue-800">
              A prefeitura vai conferir e continuar o seu pedido.
            </p>
            {pending.submittedAt && (
              <p className="mt-2 text-xs text-blue-700">
                Enviado em {format(new Date(pending.submittedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
              </p>
            )}
            {pending.resolution && (
              <p className="mt-2 text-sm text-blue-800">{pending.resolution}</p>
            )}
          </div>
        )}

        {pending.status === 'RESOLVED' && pending.resolution && (
          <div className="rounded-lg border border-green-300 bg-green-100 p-3">
            <p className="mb-1 flex items-center gap-1 text-sm font-medium text-green-900">
              <Check className="h-4 w-4" />
              Sua resposta
            </p>
            <p className="text-sm text-green-800">{pending.resolution}</p>
            {pending.resolvedAt && (
              <p className="mt-2 text-xs text-green-700">
                Resolvido em {format(new Date(pending.resolvedAt), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}
              </p>
            )}
          </div>
        )}

        {isPending && (
          <div className="space-y-3 border-t pt-2">
            {isDocumentType ? (
              <>
                <div className="space-y-3">
                  {documentRequests.map((document) => (
                    <DocumentUpload
                      key={document.id}
                      documentConfig={{
                        name: document.label,
                        required: document.required !== false,
                        acceptedFormats: ['pdf', 'jpg', 'jpeg', 'png'],
                        allowCameraUpload: true,
                        maxSizeMB: 10,
                      }}
                      value={uploadedFiles[document.id] || null}
                      onChange={(file) => handleDocumentFileChange(document.id, file)}
                    />
                  ))}
                </div>
                <Button
                  onClick={handleSubmit}
                  disabled={uploadedCount === 0 || !allRequiredDocumentsProvided || isSubmitting || isResolving}
                  className="w-full"
                  size="lg"
                >
                  {isSubmitting || isResolving ? (
                    <>
                      <Clock className="mr-2 h-5 w-5 animate-spin" />
                      Enviando documento...
                    </>
                  ) : (
                    <>
                      <Send className="mr-2 h-5 w-5" />
                      Enviar{uploadedCount > 1 ? ' documentos' : ' documento'}
                    </>
                  )}
                </Button>
                {!allRequiredDocumentsProvided && uploadedCount > 0 && (
                  <p className="text-xs text-amber-600">
                    Envie todos os documentos obrigatórios para continuar.
                  </p>
                )}
              </>
            ) : isInformationType && Array.isArray(pending.metadata?.fields) && pending.metadata.fields.length > 0 ? (
              <>
                <div className="mb-3 text-sm font-medium text-gray-700">
                  Preencha o que a prefeitura pediu:
                </div>
                <div className="space-y-4">
                  {pending.metadata.fields.map((field: any) => (
                    <div key={field.id} className="space-y-2">
                      <Label htmlFor={field.id}>
                        {field.label}
                        {field.required && <span className="ml-1 text-red-500">*</span>}
                      </Label>
                      {field.type === 'textarea' ? (
                        <Textarea
                          id={field.id}
                          placeholder={field.placeholder || ''}
                          value={dynamicFieldValues[field.id] || ''}
                          onChange={(e) => handleDynamicFieldChange(field.id, e.target.value)}
                          rows={3}
                        />
                      ) : Array.isArray(field.options) && field.options.length > 0 ? (
                        <Select value={dynamicFieldValues[field.id] || ''} onValueChange={(value) => handleDynamicFieldChange(field.id, value)}>
                          <SelectTrigger id={field.id}><SelectValue placeholder="Escolha uma opção" /></SelectTrigger>
                          <SelectContent>
                            {field.options.map((option: string) => <SelectItem key={option} value={option}>{option}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id={field.id}
                          type={['number', 'date', 'email', 'tel'].includes(field.type) ? field.type : 'text'}
                          placeholder={field.placeholder || ''}
                          value={dynamicFieldValues[field.id] || ''}
                          onChange={(e) => handleDynamicFieldChange(field.id, e.target.value)}
                        />
                      )}
                      {field.description && (
                        <p className="text-xs text-gray-500">{field.description}</p>
                      )}
                    </div>
                  ))}
                </div>
                <Button
                  onClick={handleSubmit}
                  disabled={Object.keys(dynamicFieldValues).length === 0 || isSubmitting || isResolving}
                  className="w-full"
                  size="lg"
                >
                  {isSubmitting || isResolving ? (
                    <>
                      <Clock className="mr-2 h-5 w-5 animate-spin" />
                      Enviando...
                    </>
                  ) : (
                    <>
                      <Send className="mr-2 h-5 w-5" />
                      Enviar resposta
                    </>
                  )}
                </Button>
              </>
            ) : (
              <>
                <div>
                  <label className="mb-2 block text-sm font-medium text-gray-700">
                    Sua resposta
                  </label>
                  <Textarea
                    placeholder="Escreva aqui"
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    rows={4}
                    className="resize-none"
                  />
                </div>
                <Button
                  onClick={handleSubmit}
                  disabled={!resolution.trim() || isSubmitting || isResolving}
                  className="w-full"
                >
                  {isSubmitting || isResolving ? (
                    <>
                      <Clock className="mr-2 h-4 w-4 animate-spin" />
                      Enviando...
                    </>
                  ) : (
                    <>
                      <Send className="mr-2 h-4 w-4" />
                      Enviar resposta
                    </>
                  )}
                </Button>
              </>
            )}
            <p className="text-center text-xs text-gray-500">
              Depois de enviar, a prefeitura confere e continua o pedido.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
