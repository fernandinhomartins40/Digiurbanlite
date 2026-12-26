'use client';

import { useState, useEffect, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { CitizenLayout } from '@/components/citizen/CitizenLayout';
import { TabsContent } from '@/components/ui/tabs';
import { Loader2, XCircle, ArrowLeft, History } from 'lucide-react';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';

// Imports dos novos componentes modernos
import { getCitizenProtocolViewMode, CitizenProtocolViewMode } from '@/lib/citizen-protocol-view-mode';
import { CitizenProtocolHeader } from '@/components/citizen/CitizenProtocolHeader';
import { CitizenStageFocusCard } from '@/components/citizen/CitizenStageFocusCard';
import { CitizenProtocolTabs } from '@/components/citizen/CitizenProtocolTabs';
import { CitizenProtocolSummaryTab } from '@/components/citizen/CitizenProtocolSummaryTab';
import { CitizenDocumentsTab } from '@/components/citizen/CitizenDocumentsTab';
import { CitizenGeneratedDocumentsTab } from '@/components/citizen/CitizenGeneratedDocumentsTab';
import { CitizenWorkflowProgress } from '@/components/citizen/CitizenWorkflowProgress';
import { CitizenPendingsTab } from '@/components/citizen/CitizenPendingsTab';
import { CitizenProtocolInteractionsTab } from '@/components/citizen/CitizenProtocolInteractionsTab';
import { CitizenLinksDisplay } from '@/components/protocol/CitizenLinksDisplay';
import { CitizenDocumentUploadModal } from '@/components/citizen/CitizenDocumentUploadModal';
import { CitizenDocumentViewer } from '@/components/citizen/CitizenDocumentViewer';

// Tipos
import {
  CitizenProtocol,
  CitizenWorkflowStage,
  CitizenPending,
  CitizenDocument,
  CitizenGeneratedDocument
} from '@/types/citizen-protocol';

export default function ProtocolDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { apiRequest } = useCitizenAuth();

  // Estados principais
  const [protocol, setProtocol] = useState<CitizenProtocol | null>(null);
  const [stages, setStages] = useState<CitizenWorkflowStage[]>([]);
  const [pendings, setPendings] = useState<CitizenPending[]>([]);
  const [documents, setDocuments] = useState<CitizenDocument[]>([]);
  const [generatedDocuments, setGeneratedDocuments] = useState<CitizenGeneratedDocument[]>([]);
  const [unreadMessagesCount, setUnreadMessagesCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<string>('resumo');
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadDocumentType, setUploadDocumentType] = useState<string>('');
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewingDocument, setViewingDocument] = useState<CitizenDocument | null>(null);

  // Carregar dados do protocolo
  useEffect(() => {
    fetchProtocolDetails();
  }, [params.id]);

  // `quiet`: atualiza sem trocar a tela pelo carregamento (a pessoa acabou de responder)
  const fetchProtocolDetails = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      setError(null);

      // Buscar protocolo básico
      const data = await apiRequest(`/citizen/protocols/${params.id}`);


      if (data.protocol) {
        const protocolWithHistory: CitizenProtocol = {
          ...data.protocol,
          history: data.history || [],
          _count: {
            history: data.history?.length || 0,
            evaluations: 0,
          },
        };
        setProtocol(protocolWithHistory);

        // Buscar stages do workflow
        try {
          const stagesData = await apiRequest(`/citizen/protocols/${params.id}/stages`);
          setStages(stagesData.stages || stagesData.data || []);
        } catch (err) {
          console.warn('[ProtocolDetails] Erro ao buscar stages:', err);
          setStages([]);
        }

        // Buscar pendências
        try {
          const pendingsData = await apiRequest(`/citizen/protocols/${params.id}/pendings`);
          setPendings(pendingsData.pendings || pendingsData.data || []);
        } catch (err) {
          console.warn('[ProtocolDetails] Erro ao buscar pendings:', err);
          setPendings([]);
        }

        // Buscar documentos enviados
        try {
          const docsData = await apiRequest(`/citizen/protocols/${params.id}/documents`);
          setDocuments(docsData.documents || []);
        } catch (err) {
          console.warn('[ProtocolDetails] Erro ao buscar documentos:', err);
          setDocuments([]);
        }

        // Buscar documentos gerados
        try {
          const genDocsData = await apiRequest(`/citizen/protocols/${params.id}/generated-documents`);
          setGeneratedDocuments(genDocsData.documents || []);
        } catch (err) {
          console.warn('[ProtocolDetails] Erro ao buscar documentos gerados:', err);
          setGeneratedDocuments([]);
        }

        // Buscar contagem de mensagens não lidas
        try {
          const unreadData = await apiRequest(`/citizen/protocols/${params.id}/interactions/unread-count`);
          setUnreadMessagesCount(unreadData.unreadCount || 0);
        } catch (err) {
          console.warn('[ProtocolDetails] Erro ao buscar mensagens não lidas:', err);
          setUnreadMessagesCount(0);
        }
      } else {
        throw new Error('Pedido não encontrado');
      }
    } catch (err: any) {
      console.error('[ProtocolDetails] Erro ao buscar protocolo:', err);
      const errorMessage = err.message || 'Não foi possível abrir o pedido agora.';
      setError(errorMessage);
      toast.error(errorMessage);

      if (err.message?.includes('401') || err.message?.includes('autenticação')) {
        return;
      }
    } finally {
      setLoading(false);
    }
  };

  // Calcular viewMode usando useMemo
  const viewModeResult = useMemo(() => {
    if (!protocol) {
      return {
        mode: CitizenProtocolViewMode.ACTIVE,
        currentStage: undefined,
        isLastStage: false,
        availableTabs: ['resumo'],
        primaryTab: 'resumo',
        message: 'Carregando...',
        actionRequired: false
      };
    }

    return getCitizenProtocolViewMode(
      protocol.status,
      stages,
      pendings
    );
  }, [protocol, stages, pendings]);

  // Definir tab ativa inicial baseado no primaryTab do viewMode
  useEffect(() => {
    if (viewModeResult.primaryTab && activeTab === 'resumo') {
      setActiveTab(viewModeResult.primaryTab);
    }
  }, [viewModeResult.primaryTab]);

  // Callbacks para ações
  const handleBack = () => {
    router.push('/cidadao/protocolos');
  };

  const handleViewMessages = () => {
    setActiveTab('messages');
    document.getElementById('protocol-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleGoToGenerated = () => {
    // ✅ CORREÇÃO: Baixar primeiro documento automaticamente
    if (generatedDocuments.length > 0) {
      handleDownloadGeneratedDocument(generatedDocuments[0]);
    } else {
      // Se não houver documentos, apenas mudar de aba
      setActiveTab('generated');
    }
  };

  const handleGoToPendings = () => {
    setActiveTab('pendings');
    document.getElementById('protocol-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Callbacks para ações de documentos
  const handleViewDocument = (doc: CitizenDocument) => {
    if (!protocol) return;

    // Abrir visualizador de documento
    setViewingDocument(doc);
    setViewerOpen(true);
  };

  const handleDownloadDocument = (doc: CitizenDocument) => {
    if (!protocol) return;

    // Fazer download do documento
    const downloadUrl = `/api/citizen/protocols/${protocol.id}/documents/${doc.id}/download`;
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = doc.fileName || 'documento';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Baixando: ${doc.fileName}`);
  };

  const handleUploadDocument = (type: string) => {
    setUploadDocumentType(type);
    setUploadModalOpen(true);
  };

  const handleUploadSuccess = () => {
    // Recarregar documentos após upload bem-sucedido
    fetchProtocolDetails();
    toast.success('Documento enviado com sucesso!');
  };

  // Callbacks para documentos gerados
  const handleViewGeneratedDocument = (doc: CitizenGeneratedDocument) => {
    if (!protocol) return;

    // Abrir documento gerado em nova aba
    const viewUrl = `/api/citizen/protocols/${protocol.id}/generated-documents/${doc.id}/download?inline=true`;
    window.open(viewUrl, '_blank');
    toast.info(`Abrindo: ${doc.name}`);
  };

  const handleDownloadGeneratedDocument = (doc: CitizenGeneratedDocument) => {
    if (!protocol) return;

    // Fazer download do documento gerado
    const downloadUrl = `/api/citizen/protocols/${protocol.id}/generated-documents/${doc.id}/download`;
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = doc.name || 'documento';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success(`Baixando: ${doc.name}`);
  };

  const handlePrintGeneratedDocument = (doc: CitizenGeneratedDocument) => {
    if (!protocol) return;

    // Abrir documento em nova janela e acionar impressão
    const printUrl = `/api/citizen/protocols/${protocol.id}/generated-documents/${doc.id}/download?inline=true`;
    const printWindow = window.open(printUrl, '_blank');

    if (printWindow) {
      printWindow.onload = () => {
        printWindow.print();
      };
      toast.info(`Preparando impressão: ${doc.name}`);
    } else {
      toast.error('Não foi possível abrir janela de impressão');
    }
  };

  const canCancelProtocol = () => {
    if (!protocol) return false;
    return protocol.status === 'VINCULADO' || protocol.status === 'PROGRESSO';
  };

  // Contadores para badges
  const citizenPendingsCount = pendings.filter(
    p => ['OPEN', 'IN_PROGRESS'].includes(p.status) && p.requiresCitizenAction === true
  ).length;

  // Estados de loading e erro
  if (loading) {
    return (
      <CitizenLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="text-center">
            <Loader2 className="h-12 w-12 text-gray-400 mx-auto mb-4 animate-spin" />
            <p className="text-gray-600">Carregando o pedido...</p>
          </div>
        </div>
      </CitizenLayout>
    );
  }

  if (error || !protocol) {
    return (
      <CitizenLayout>
        <div className="flex items-center justify-center min-h-[60vh]">
          <div className="text-center">
            <XCircle className="h-12 w-12 text-red-400 mx-auto mb-4" />
            <p className="text-gray-600 mb-2">Não foi possível abrir o pedido</p>
            <p className="text-sm text-gray-500 mb-4">{error || 'Pedido não encontrado'}</p>
            <Button onClick={handleBack}>
              <ArrowLeft className="h-4 w-4 mr-2" />
              Voltar para Meus pedidos
            </Button>
          </div>
        </div>
      </CitizenLayout>
    );
  }

  return (
    <CitizenLayout>
      <div className="space-y-6">
        {/* Header Sticky Moderno */}
        <CitizenProtocolHeader
          protocolId={protocol.id}
          protocolNumber={protocol.number}
          serviceName={protocol.service.name}
          departmentName={protocol.department.name}
          status={protocol.status}
          mode={viewModeResult.mode}
          currentStage={viewModeResult.currentStage}
          unreadMessagesCount={unreadMessagesCount}
          hasGeneratedDocuments={generatedDocuments.length > 0}
          canCancel={canCancelProtocol()}
          onViewMessages={handleViewMessages}
          onDownloadDocument={handleGoToGenerated}
          onRefresh={fetchProtocolDetails}
          expectedEndDate={(protocol as any).expectedEndDate}
          isLate={(protocol as any).isLate}
          slaPaused={(protocol as any).slaPaused}
          waitingCitizen={citizenPendingsCount > 0}
          concludedAt={(protocol as any).concludedAt}
        />

        {/* Andamento */}
        {stages.length > 0 && (
          <CitizenWorkflowProgress
            protocolId={protocol.id}
            apiRequest={apiRequest}
            protocolStatus={protocol.status}
          />
        )}

        {/* O que a pessoa precisa fazer agora (só quando há algo) */}
        <CitizenStageFocusCard
          citizenPendings={pendings.filter(
            p => ['OPEN', 'IN_PROGRESS'].includes(p.status) && p.requiresCitizenAction === true
          )}
          onGoToPendings={handleGoToPendings}
        />

        <div>
          <div id="protocol-tabs" className="scroll-mt-24">
            <CitizenProtocolTabs
              activeTab={activeTab}
              onTabChange={setActiveTab}
              availableTabs={viewModeResult.availableTabs}
              primaryTab={viewModeResult.primaryTab}
              badges={{
                pendings: citizenPendingsCount,
                messages: unreadMessagesCount,
                generated: generatedDocuments.length
              }}
            >
              {/* Tab: Resumo */}
              <TabsContent value="resumo">
                <CitizenProtocolSummaryTab protocol={protocol} />
              </TabsContent>

              {/* Tab: Pendências */}
              {viewModeResult.availableTabs.includes('pendings') && (
                <TabsContent value="pendings">
                  <CitizenPendingsTab
                    protocolId={protocol.id}
                    apiRequest={apiRequest}
                    onAnswered={() => fetchProtocolDetails(true)}
                  />
                </TabsContent>
              )}

              {/* Tab: Documentos Enviados */}
              {viewModeResult.availableTabs.includes('documents') && (
                <TabsContent value="documents">
                  <CitizenDocumentsTab
                    protocolId={protocol.id}
                    documents={documents}
                    onViewDocument={handleViewDocument}
                    onDownloadDocument={handleDownloadDocument}
                    onUploadDocument={handleUploadDocument}
                  />
                </TabsContent>
              )}

              {/* Tab: Documentos Gerados */}
              {viewModeResult.availableTabs.includes('generated') && (
                <TabsContent value="generated">
                  <CitizenGeneratedDocumentsTab
                    generatedDocuments={generatedDocuments}
                    onView={handleViewGeneratedDocument}
                    onDownload={handleDownloadGeneratedDocument}
                    onPrint={handlePrintGeneratedDocument}
                  />
                </TabsContent>
              )}

              {/* Tab: Mensagens */}
              {viewModeResult.availableTabs.includes('messages') && (
                <TabsContent value="messages">
                  <CitizenProtocolInteractionsTab protocolId={protocol.id} />
                </TabsContent>
              )}

              {/* Tab: Histórico / Timeline */}
              {viewModeResult.availableTabs.includes('timeline') && (
                <TabsContent value="timeline">
                  <Card>
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <History className="h-5 w-5" />
                        Histórico de Ações
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      {protocol.history && protocol.history.length > 0 ? (
                        <div className="space-y-4">
                          {protocol.history.map((item) => (
                            <div
                              key={item.id}
                              className="relative pl-6 pb-4 border-l-2 border-gray-200 last:border-l-0 last:pb-0"
                            >
                              <div className="absolute left-0 top-0 -translate-x-1/2 bg-white">
                                <div className="h-3 w-3 rounded-full bg-blue-500 border-2 border-white"></div>
                              </div>
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <p className="font-medium text-gray-900">{item.action}</p>
                                  <span className="text-xs text-gray-500">
                                    {format(new Date(item.timestamp), "dd/MM/yyyy 'às' HH:mm", {
                                      locale: ptBR
                                    })}
                                  </span>
                                </div>
                                {item.comment && <p className="text-sm text-gray-600">{item.comment}</p>}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="text-center py-8 text-gray-500">
                          <History className="h-12 w-12 mx-auto mb-2 opacity-50" />
                          <p>Nenhum histórico disponível</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
              )}

              {/* Tab: Cidadãos Vinculados (se disponível) */}
              <TabsContent value="citizens">
                <CitizenLinksDisplay protocolId={protocol.id} editable={false} />
              </TabsContent>
            </CitizenProtocolTabs>
          </div>
        </div>

        {/* Modal de Upload de Documentos */}
        {protocol && (
          <CitizenDocumentUploadModal
            isOpen={uploadModalOpen}
            onClose={() => setUploadModalOpen(false)}
            protocolId={protocol.id}
            documentType={uploadDocumentType}
            onUploadSuccess={handleUploadSuccess}
            apiRequest={apiRequest}
          />
        )}

        {/* Visualizador de Documentos */}
        {protocol && viewingDocument && (
          <CitizenDocumentViewer
            isOpen={viewerOpen}
            onClose={() => {
              setViewerOpen(false);
              setViewingDocument(null);
            }}
            documentUrl={viewingDocument.fileUrl || ''}
            documentName={viewingDocument.fileName}
            mimeType={viewingDocument.mimeType || undefined}
            protocolId={protocol.id}
            documentId={viewingDocument.id}
          />
        )}
      </div>
    </CitizenLayout>
  );
}
