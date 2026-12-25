'use client'

/**
 * Documentos do pedido, pela câmera ou por arquivo. Com a ajuda ligada, cada
 * FOTO é lida na hora e preenche campos; PDF ou leitura ruim não atrapalham.
 * Quem lê e guarda as sugestões é o CounterRequest; aqui só aparece o andamento.
 */

import { Loader2 } from 'lucide-react'
import { DocumentUpload } from '@/components/common/DocumentUpload'
import type { DocumentConfig } from '@/lib/document-utils'

export interface DocumentState {
  file: File | null
  reading?: boolean
  message?: string
}

/** Foto só para preencher: não vai com o pedido */
export const READ_ONLY_DOCUMENT: DocumentConfig = {
  name: 'Documento',
  required: false,
  acceptedFormats: ['jpg', 'jpeg', 'png', 'webp'],
  allowCameraUpload: true,
  maxSizeMB: 10,
}

interface CounterDocumentsProps {
  documents: DocumentConfig[]
  state: Record<string, DocumentState>
  onFile: (document: DocumentConfig, file: File | null) => void
  assisted: boolean
}

export function CounterDocuments({ documents, state, onFile, assisted }: CounterDocumentsProps) {
  const list = documents.length ? documents : assisted ? [READ_ONLY_DOCUMENT] : []
  if (!list.length) return null
  return (
    <section className="space-y-4 rounded-2xl border p-4" aria-labelledby="balcao-docs">
      <div>
        <h2 id="balcao-docs" className="text-base font-semibold text-gray-900">
          {documents.length ? 'Documentos' : 'A pessoa trouxe um documento?'}
        </h2>
        {assisted && (
          <p className="text-sm text-gray-600">
            {documents.length
              ? 'Comece por aqui: a foto do documento preenche parte dos campos.'
              : 'A foto preenche parte dos campos. Ela não é guardada nem vai com o pedido. Se preferir, siga sem foto.'}
          </p>
        )}
      </div>
      {list.map((document) => {
        const current = state[document.name]
        return (
          <div key={document.name} id={`balcao-doc-${document.name}`} className="scroll-mt-24 space-y-1.5">
            <DocumentUpload documentConfig={document} value={current?.file || null} onChange={(file) => onFile(document, file)} />
            <p role="status" className="flex items-center gap-2 text-sm text-gray-600 empty:hidden">
              {current?.reading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {current?.reading ? 'Lendo o documento. Você pode continuar preenchendo.' : current?.message}
            </p>
          </div>
        )
      })}
    </section>
  )
}
