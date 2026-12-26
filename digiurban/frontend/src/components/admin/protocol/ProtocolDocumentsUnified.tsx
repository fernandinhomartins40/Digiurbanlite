'use client'

import { ProtocolDocumentsTab } from './ProtocolDocumentsTab'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AlertCircle, CheckCircle2, AlertTriangle, Clock } from 'lucide-react'
import { ProtocolDocument, DocumentStatus } from '@/types/protocol-enhancements'
import { matchProtocolDocumentLabel } from '@/lib/protocol-document-matching'

interface ProtocolDocumentsUnifiedProps {
  protocolId: string
  documents: ProtocolDocument[]
  currentStageMetadata?: {
    requiredDocumentTypes?: string[]
  }
  onRefresh: () => void
}

type StageDocumentState = 'approved' | 'awaiting_review' | 'rejected' | 'missing'

interface StageDocumentMatch {
  requiredType: string
  state: StageDocumentState
  document?: ProtocolDocument
}

export function ProtocolDocumentsUnified({
  protocolId,
  documents,
  currentStageMetadata,
  onRefresh,
}: ProtocolDocumentsUnifiedProps) {
  const requiredForCurrentStage = currentStageMetadata?.requiredDocumentTypes || []

  const documentMatchesStageRequirement = (document: ProtocolDocument, requiredType: string) =>
    matchProtocolDocumentLabel(document.documentType, requiredType)

  const stageDocumentStatus: StageDocumentMatch[] = requiredForCurrentStage.map((requiredType) => {
    const matchingDocuments = documents.filter((document) =>
      documentMatchesStageRequirement(document, requiredType)
    )

    const approvedDocument = matchingDocuments.find((document) => document.status === DocumentStatus.APPROVED)
    if (approvedDocument) {
      return { requiredType, state: 'approved', document: approvedDocument }
    }

    const awaitingReviewDocument = matchingDocuments.find((document) =>
      [DocumentStatus.UPLOADED, DocumentStatus.UNDER_REVIEW].includes(document.status)
    )
    if (awaitingReviewDocument) {
      return { requiredType, state: 'awaiting_review', document: awaitingReviewDocument }
    }

    const rejectedDocument = matchingDocuments.find((document) => document.status === DocumentStatus.REJECTED)
    if (rejectedDocument) {
      return { requiredType, state: 'rejected', document: rejectedDocument }
    }

    return { requiredType, state: 'missing' }
  })

  const approvedRequiredDocs = stageDocumentStatus.filter((item) => item.state === 'approved')
  const awaitingReviewRequiredDocs = stageDocumentStatus.filter((item) => item.state === 'awaiting_review')
  const rejectedRequiredDocs = stageDocumentStatus.filter((item) => item.state === 'rejected')
  const missingRequiredDocs = stageDocumentStatus.filter((item) => item.state === 'missing')

  const stageComplete =
    missingRequiredDocs.length === 0 &&
    awaitingReviewRequiredDocs.length === 0 &&
    rejectedRequiredDocs.length === 0

  return (
    <div className="space-y-4">
      {requiredForCurrentStage.length > 0 && (
        <Alert
          variant={stageComplete ? 'default' : 'destructive'}
          className={stageComplete ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}
        >
          {stageComplete ? (
            <>
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              <AlertTitle className="text-green-900">Documentos desta etapa: tudo certo</AlertTitle>
              <AlertDescription className="mt-2 space-y-2 text-green-800">
                <p className="font-medium">
                  Todos os {requiredForCurrentStage.length} documentos obrigatórios desta etapa foram aprovados.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {requiredForCurrentStage.map((documentType) => (
                    <Badge key={documentType} variant="outline" className="border-green-300 bg-green-100 text-green-800">
                      <CheckCircle2 className="mr-1 h-3 w-3" />
                      {documentType}
                    </Badge>
                  ))}
                </div>
              </AlertDescription>
            </>
          ) : (
            <>
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <AlertTitle className="text-amber-900">O que falta nesta etapa</AlertTitle>
              <AlertDescription className="mt-2 space-y-3 text-amber-800">
                {missingRequiredDocs.length > 0 && (
                  <div>
                    <p className="mb-2 font-medium">{missingRequiredDocs.length} ainda não enviados:</p>
                    <div className="flex flex-wrap gap-2">
                      {missingRequiredDocs.map(({ requiredType }) => (
                        <Badge key={requiredType} variant="outline" className="border-amber-300 bg-amber-100 text-amber-800">
                          <AlertCircle className="mr-1 h-3 w-3" />
                          {requiredType}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {awaitingReviewRequiredDocs.length > 0 && (
                  <div className="border-t border-amber-200 pt-2">
                    <p className="mb-1 text-sm font-medium text-blue-800">
                      Para você conferir ({awaitingReviewRequiredDocs.length}):
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {awaitingReviewRequiredDocs.map(({ requiredType }) => (
                        <Badge
                          key={requiredType}
                          variant="outline"
                          className="border-blue-300 bg-blue-100 text-xs text-blue-800"
                        >
                          <Clock className="mr-1 h-3 w-3" />
                          {requiredType}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {approvedRequiredDocs.length > 0 && (
                  <div className="border-t border-amber-200 pt-2">
                    <p className="mb-1 text-sm font-medium">Aprovados ({approvedRequiredDocs.length}):</p>
                    <div className="flex flex-wrap gap-2">
                      {approvedRequiredDocs.map(({ requiredType }) => (
                        <Badge key={requiredType} variant="outline" className="border-green-300 bg-green-100 text-xs text-green-800">
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                          {requiredType}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {rejectedRequiredDocs.length > 0 && (
                  <div className="border-t border-amber-200 pt-2">
                    <p className="mb-1 text-sm font-medium text-red-800">
                      Recusados ({rejectedRequiredDocs.length}) - precisam ser reenviados:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {rejectedRequiredDocs.map(({ requiredType }) => (
                        <Badge key={requiredType} variant="outline" className="border-red-300 bg-red-100 text-xs text-red-800">
                          <AlertCircle className="mr-1 h-3 w-3" />
                          {requiredType}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </AlertDescription>
            </>
          )}
        </Alert>
      )}

      <div className="space-y-4">
        <ProtocolDocumentsTab
          protocolId={protocolId}
          documents={documents}
          onRefresh={onRefresh}
        />
      </div>
    </div>
  )
}
