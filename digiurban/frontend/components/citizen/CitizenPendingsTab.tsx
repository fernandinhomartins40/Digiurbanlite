'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { CitizenPendingCard, CitizenPendingUploadFile, ProtocolPending } from './CitizenPendingCard'
import { toast } from 'sonner'

interface CitizenPendingsTabProps {
  protocolId: string
  apiRequest: (url: string, options?: RequestInit) => Promise<any>
  /** a resposta foi enviada: quem está em volta atualiza a situação do pedido */
  onAnswered?: () => void
}

export function CitizenPendingsTab({ protocolId, apiRequest, onAnswered }: CitizenPendingsTabProps) {
  const [pendings, setPendings] = useState<ProtocolPending[]>([])
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    loadPendings()
  }, [protocolId])

  const loadPendings = async () => {
    try {
      const response = await apiRequest(`/citizen/protocols/${protocolId}/pendings`)

      if (response.success) {
        setPendings(response.data || response.pendings || [])
      }
    } catch (error) {
      console.error('Erro ao carregar pendências:', error)
      toast.error('Não foi possível abrir o que falta. Tente de novo.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleResolvePending = async (
    pendingId: string,
    resolution: string,
    file?: File,
    files?: CitizenPendingUploadFile[]
  ) => {
    try {
      if ((Array.isArray(files) && files.length > 0) || file) {
        // Resolver com documento (upload)
        const formData = new FormData()
        const uploadFiles = Array.isArray(files) && files.length > 0
          ? files
          : file
            ? [{ docId: undefined, documentType: file.name, required: true, file }]
            : []

        uploadFiles.forEach(({ file: uploadFile }) => {
          formData.append('documents', uploadFile)
        })
        formData.append(
          'fileMetadata',
          JSON.stringify(
            uploadFiles.map(({ docId, documentType, required }) => ({
              docId,
              documentType,
              required,
            }))
          )
        )

        const response = await apiRequest(
          `/citizen/protocols/${protocolId}/pendings/${pendingId}/resolve-with-document`,
          {
            method: 'PATCH',
            body: formData,
            // Não adicionar Content-Type - o browser define automaticamente com boundary
          }
        )

        if (response.success) {
          toast.success('Documento enviado. A prefeitura vai conferir.')
          await loadPendings()
          onAnswered?.()
        } else {
          throw new Error(response.error || 'Erro ao enviar documento')
        }
      } else {
        // Resolver com texto ou campos dinâmicos
        const response = await apiRequest(
          `/citizen/protocols/${protocolId}/pendings/${pendingId}/resolve`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ resolution }),
          }
        )

        if (response.success) {
          toast.success('Resposta enviada. A prefeitura vai conferir.')
          await loadPendings()
          onAnswered?.()
        } else {
          throw new Error(response.error || 'Erro ao enviar resolução')
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível enviar. Tente de novo.'
      toast.error(message)
      throw error
    }
  }

  // primeiro o que espera a pessoa, depois o que a prefeitura está conferindo, por fim o que já terminou
  const rank = (status: ProtocolPending['status']) =>
    ['PENDING', 'OPEN', 'IN_PROGRESS'].includes(status) ? 0 : status === 'UNDER_REVIEW' ? 1 : 2
  const ordered = [...pendings].sort((a, b) => rank(a.status) - rank(b.status))

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-12 text-center">
          <Loader2 className="h-12 w-12 text-gray-400 mx-auto mb-4 animate-spin" />
          <p className="text-gray-600">Carregando...</p>
        </CardContent>
      </Card>
    )
  }

  if (pendings.length === 0) {
    return (
      <Card>
        <CardContent className="p-12 text-center">
          <CheckCircle2 className="h-12 w-12 text-green-400 mx-auto mb-4" />
          <p className="text-gray-600 font-medium mb-1">Nada falta da sua parte</p>
          <p className="text-sm text-gray-500">
            Se a prefeitura precisar de algo, aparece aqui.
          </p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      {ordered.map((pending) => (
        <CitizenPendingCard
          key={pending.id}
          pending={pending}
          onResolve={(resolution, file) => handleResolvePending(pending.id, resolution, file)}
          onResolveWithDocument={(files) => handleResolvePending(pending.id, '', undefined, files)}
        />
      ))}
    </div>
  )
}
