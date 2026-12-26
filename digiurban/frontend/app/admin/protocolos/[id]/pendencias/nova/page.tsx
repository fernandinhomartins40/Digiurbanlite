'use client'

import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAdminAuth } from '@/contexts/AdminAuthContext'
import { useToast } from '@/hooks/use-toast'
import {
  decodePendingCreationContext,
  PendingCreationContext,
} from '@/src/components/admin/protocol/protocol-pending-context'
import { ProtocolPendingCreationForm } from '@/src/components/admin/protocol/ProtocolPendingCreationForm'

export default function ProtocolPendingCreationPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { apiRequest } = useAdminAuth()
  const { toast } = useToast()

  const protocolId = params.id as string
  const encodedContext = searchParams.get('context')
  // o mesmo objeto entre um desenho e outro: um novo a cada vez apagava o que a pessoa escreveu
  const creationContext = useMemo<PendingCreationContext | null>(() => decodePendingCreationContext(encodedContext), [encodedContext])

  const [protocol, setProtocol] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  const backToProtocol = () => {
    router.push(`/admin/protocolos/${protocolId}?tab=pendencias`)
  }

  useEffect(() => {
    const loadProtocol = async () => {
      try {
        setLoading(true)
        const response = await apiRequest(`/protocols/${protocolId}`)
        if (!response?.success) {
          throw new Error(response?.error || 'Não foi possível abrir o pedido')
        }
        setProtocol(response.data)
      } catch (error) {
        toast({
          title: 'Não foi possível abrir o pedido',
          description: error instanceof Error ? error.message : 'Erro desconhecido',
          variant: 'destructive',
        })
      } finally {
        setLoading(false)
      }
    }

    if (protocolId) {
      loadProtocol()
    }
  }, [apiRequest, protocolId, toast])

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="container mx-auto max-w-5xl px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <Button variant="ghost" className="w-fit px-0 text-muted-foreground" onClick={backToProtocol}>
              <ArrowLeft className="mr-2 h-4 w-4" />
              Voltar para o pedido
            </Button>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Pedir ao cidadão</h1>
              <p className="text-sm text-muted-foreground">
                A pessoa recebe o aviso e responde pelo portal. O prazo do pedido fica parado até ela responder.
              </p>
            </div>
          </div>

          {protocol?.number && (
            <div className="rounded-lg border bg-white px-4 py-3 text-sm shadow-sm">
              <p className="font-medium text-foreground">{protocol.number}</p>
              <p className="text-muted-foreground">{protocol.service?.name || protocol.title || 'Protocolo'}</p>
            </div>
          )}
        </div>

        <Card>
          <CardContent className="pt-6">
            {loading ? (
              <div className="py-12 text-center text-sm text-muted-foreground">Carregando...</div>
            ) : (
              <ProtocolPendingCreationForm
                protocolId={protocolId}
                service={protocol?.service}
                creationContext={creationContext}
                onCancel={backToProtocol}
                onCreated={backToProtocol}
              />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}