'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { CitizenLayout } from '@/components/citizen/CitizenLayout';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { ArrowLeft, Send, Loader2, CheckCircle, FileText, Clock, UserCheck, Info, File, Upload, X, FileCheck, Search, User } from 'lucide-react';
import { toast } from 'sonner';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import { api } from '@/lib/services/api';
import { useFormPrefill } from '@/hooks/useFormPrefill';
import { ProgramSelector } from '@/components/citizen/ProgramSelector';
import { ModernMaskedInput as MaskedInput, getMaskPlaceholder } from '@/components/ui/modern-masked-input';
import { normalizeRequiredDocuments } from '@/lib/normalize-documents'
import { DocumentUpload } from '@/components/common/DocumentUpload'
import { normalizeDocumentConfig } from '@/lib/document-utils';
import { ServiceFormRenderer } from '@/components/forms/ServiceFormRenderer';
import { extractFieldsFromSchema, extractCitizenFields } from '@/lib/schema-field-extractor';
import { LocationPicker, type LocationData } from '@/components/common/LocationPicker';
import { getFullApiUrl } from '@/lib/api-config';
import { DOCUMENT_CATALOG } from '@/shared/constants/required-documents';
import { pickReusableDocument, type PersonalDocumentLite } from '@/components/citizen/protocol/reuse-documents';
import { CardPicker } from '@/components/citizen/cards/CardPicker';
import { SaveCardPrompt } from '@/components/citizen/cards/SaveCardPrompt';
import type { CardDraft } from '@/components/citizen/cards/card-kinds';
import { clearDraft, readDraft } from '@/components/citizen/assist/assist-draft';
import { AssistedQuestions } from '@/components/citizen/assist/AssistedQuestions';
import { DependentPicker } from '@/components/citizen/assist/DependentPicker';
import { asksForChild } from '@/components/citizen/assist/dependents';
import { allowsAnonymous, fieldProblem, photoAnswersFields, prepareFields, sameValue, showValue, toServer } from '@/components/citizen/assist/field-values';
import { sendRequestMetric } from '@/components/citizen/assist/metrics';
import { StoryInput } from '@/components/citizen/assist/StoryInput';
import { ORIGIN_TEXT } from '@/components/citizen/assist/types';
import { useAssist } from '@/components/citizen/assist/useAssist';

interface Service {
  id: string;
  name: string;
  description: string | null;
  estimatedDays: number | null;
  /** nível mínimo para pedir: BRONZE | SILVER | GOLD */
  minLevel?: string;
  serviceSubtype?: string | null;
  /** só quem tem esta etiqueta pode pedir */
  requiredTag?: { id: string; name: string } | null;
  department: {
    name: string;
  };
  serviceType: 'INFORMATIVO' | 'COM_DADOS';
  moduleType?: string;
  /** MANUAL (padrão) = sem ajuda; ASSISTED e READY ajudam a preencher */
  assistMode?: string;
  requiresDocuments?: boolean;
  requiredDocuments?: any[];
  formSchema?: {
    type: string;
    fields: Array<{
      id: string;
      type: string;
      label: string;
      placeholder?: string;
      required: boolean;
      options?: string[];
    }>;
    properties?: any;
  };
}

type StepKey = 'fotos' | 'sobre' | 'local' | 'documentos' | 'conferir';
const STEP_TITLE: Record<StepKey, string> = { fotos: 'Fotos que já preenchem', sobre: 'Sobre o pedido', local: 'Onde é', documentos: 'Documentos', conferir: 'Conferir e enviar' };

const docIdOf = (doc: any, index = 0): string => (typeof doc === 'string' ? doc : doc.id || doc.name || `doc-${index}`);
const docNameOf = (doc: any): string => (typeof doc === 'string' ? doc : doc.name || '');

// Mapeamento de moduleType para tipo de API de programas
const MODULE_TO_API_TYPE: Record<string, string> = {
  INSCRICAO_PROGRAMA_RURAL: 'programas-rurais',
  INSCRICAO_CURSO_RURAL: 'cursos-rurais',
  INSCRICAO_OFICINA_CULTURAL: 'oficinas-culturais',
};

export default function SolicitarServicoPage() {
  const router = useRouter();
  const params = useParams();
  const serviceId = params.id as string;
  const { apiRequest, citizen } = useCitizenAuth();

  const [service, setService] = useState<Service | null>(null);
  // etiquetas do cidadão (para serviço exclusivo de quem tem a etiqueta)
  const [myTagIds, setMyTagIds] = useState<string[] | null>(null);
  useEffect(() => {
    apiRequest('/citizen/auth/my-tags')
      .then((response: any) => setMyTagIds((response?.data?.tags || []).map((tag: any) => tag.id)))
      .catch(() => setMyTagIds([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Meus documentos (para "Usar o que já enviei": só aprovado, só do próprio cidadão)
  const [myDocuments, setMyDocuments] = useState<PersonalDocumentLite[]>([]);
  const [reusingDocId, setReusingDocId] = useState<string | null>(null);
  useEffect(() => {
    apiRequest('/citizen/personal-documents')
      .then((response: any) => setMyDocuments(response?.documents || []))
      .catch(() => setMyDocuments([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [description, setDescription] = useState('');
  const [selectedProgram, setSelectedProgram] = useState<any>(null);
  const [uploadedFiles, setUploadedFiles] = useState<Record<string, File>>({});
  const [locationData, setLocationData] = useState<LocationData | null>(null);
  const [showLocation, setShowLocation] = useState(false);
  /** o aparelho não achou o lugar: vale o endereço escrito, para ninguém ficar sem pedir */
  const [locationSkipped, setLocationSkipped] = useState(false);
  // null = primeiro passo do serviço
  const [step, setStep] = useState<StepKey | null>(null);
  const [sent, setSent] = useState<{ id?: string; number?: string } | null>(null);

  // Determinar quais campos usar: do programa selecionado ou do serviço
  // useMemo para evitar recriar array em cada render
  // extractFieldsFromSchema já inclui citizenFields automaticamente
  const activeFormFields = useMemo(() => {
    const schema = selectedProgram?.formSchema || service?.formSchema;
    return prepareFields(extractFieldsFromSchema(schema));
  }, [selectedProgram?.formSchema, service?.formSchema]);

  // Determinar se serviço requer geolocalização específica
  const requiresSpecificLocation = useMemo(() => {
    const REQUIRES_LOCATION_MODULES = [
      'SOLICITACAO_REPARO_VIA',
      'VISTORIA_TECNICA_OBRAS',
      'DESOBSTRUCAO_BUEIRO',
      'SOLICITACAO_PODA',
      'PODA_CANTEIRO',
      'APROVACAO_PROJETO_CONSTRUCAO',
      'SOLICITACAO_ILUMINACAO',
      'SOLICITACAO_SINALIZACAO',
      'SOLICITACAO_SEMAFORO',
      'COLETA_ENTULHO',
      'LIMPEZA_TERRENO',
      'DENUNCIA_AMBIENTAL',
      'SOLICITACAO_ANALISE_AMBIENTAL',
      'FISCALIZACAO_OBRA',
      'FISCALIZACAO_POSTURA',
      'FISCALIZACAO_SANITARIA',
    ];

    if (service?.moduleType && REQUIRES_LOCATION_MODULES.includes(service.moduleType)) {
      return true;
    }

    // Fallback por categoria
    const LOCATION_CATEGORIES = ['Manutenção', 'Vistoria', 'Fiscalização', 'Limpeza', 'Poda', 'Iluminação', 'Pavimentação', 'Obras'];
    return service?.formSchema?.properties?.categoria && LOCATION_CATEGORIES.includes(service.formSchema.properties.categoria);
  }, [service?.moduleType, service?.formSchema]);

  // denúncia que pode ser anônima: nada do cadastro entra nas perguntas
  const anonymous = useMemo(() => !!service && allowsAnonymous(service, activeFormFields), [service, activeFormFields]);

  // Hook de pré-preenchimento (será inicializado depois que o serviço carregar)
  const {
    formData: customFormData,
    updateField,
    hasPrefilledData,
    isReady,
    profileFields
  } = useFormPrefill({ fields: activeFormFields, onlyCitizenFields: anonymous });

  // Pedido assistido: só com o serviço nesse modo. Denúncia que pode ser anônima e
  // inscrição em programa ficam sempre no caminho manual
  const assistOn =
    !!service && (service.assistMode === 'ASSISTED' || service.assistMode === 'READY') && !anonymous && !(service.moduleType && MODULE_TO_API_TYPE[service.moduleType]);
  const assist = useAssist({
    serviceId,
    citizenId: citizen?.id,
    enabled: assistOn,
    ready: !!service && !!citizen?.id && (isReady || activeFormFields.length === 0),
    fields: activeFormFields,
    profileFields,
    formData: customFormData,
    updateField,
  });
  // dados de criança: a família é escolhida no aparelho e não há caixa de relato
  const forChild = assistOn && asksForChild(activeFormFields);
  const [story, setStory] = useState('');
  /** último relato enviado para a ajuda */
  const [told, setTold] = useState('');
  const [drafts, setDrafts] = useState<CardDraft[]>([]);
  const startedAt = useRef(0);

  // o que a pessoa escreveu na lista de serviços continua com ela aqui
  const storyTaken = useRef(false);
  useEffect(() => {
    if (!service || !citizen?.id || storyTaken.current) return;
    storyTaken.current = true;
    startedAt.current = Date.now();
    const draft = readDraft(serviceId, citizen.id);
    if (!draft) return;
    if (anonymous) return clearDraft();
    startedAt.current = draft.startedAt || startedAt.current;
    setStory(draft.text);
    setTold(draft.text);
    setDescription((current) => current || draft.text);
  }, [service, citizen?.id, serviceId, anonymous]);

  const tellStory = () => {
    const text = story.trim();
    setDescription((current) => (!current.trim() || current === told ? text : current));
    setTold(text);
    void assist.tell(text);
  };
  // o relato já entrou numa pergunta do serviço ("Descrição"): não vai repetido
  const storyLanded = !!told && Object.values(assist.offers).some((list) => list.some((offer) => offer.origin === 'TEXT' && sameValue(offer.value, told)));
  const extraText = storyLanded && description === told ? '' : description;

  useEffect(() => {
    loadService();
  }, [serviceId]);

  const loadService = async () => {
    try {
      // ✅ SEGURANÇA: Usar apiRequest do context (httpOnly cookies)
      const data = await apiRequest(`/citizen/services/${serviceId}`);

      // Garantir que requiredDocuments seja um array
      data.service.requiredDocuments = normalizeRequiredDocuments(data.service.requiredDocuments);

      // o mesmo serviço carregado de novo não apaga as respostas
      setService((current) => (current?.id === data.service.id ? current : data.service));

      // ✅ O pré-preenchimento será feito automaticamente pelo hook useFormPrefill
      // quando o service.formSchema.fields estiver disponível
    } catch (error) {
      toast.error('Não foi possível abrir este serviço. Tente de novo.');
      router.push('/cidadao/servicos');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectProgram = (program: any) => {
    setSelectedProgram(program);
  };

  const handleFileUpload = (documentId: string, file: File) => {
    setUploadedFiles(prev => ({
      ...prev,
      [documentId]: file
    }));
    const photo = photoDocs.find((doc) => docIdOf(doc) === documentId);
    if (photo) void assist.readDocument(documentId, docNameOf(photo), file);
  };

  // copia o arquivo aprovado de Meus documentos para este pedido (vai no envio como os demais)
  const handleReuseDocument = async (documentId: string, mine: PersonalDocumentLite) => {
    setReusingDocId(documentId);
    try {
      const response = await fetch(getFullApiUrl(`/citizen/personal-documents/${mine.id}/download`), { credentials: 'include' });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      handleFileUpload(documentId, new window.File([blob], mine.fileName || 'documento', { type: mine.mimeType || blob.type }));
    } catch {
      toast.error('Não foi possível usar o documento salvo. Envie a foto ou o arquivo.');
    } finally {
      setReusingDocId(null);
    }
  };

  const handleRemoveFile = (documentId: string) => {
    setUploadedFiles(prev => {
      const newFiles = { ...prev };
      delete newFiles[documentId];
      return newFiles;
    });
    assist.dropDocument(documentId);
  };

  const docsToSend: any[] = selectedProgram
    ? normalizeRequiredDocuments(selectedProgram.requiredDocuments)
    : service?.requiresDocuments
      ? normalizeRequiredDocuments(service.requiredDocuments)
      : [];
  // na ajuda, a foto que responde perguntas vem antes delas
  const ownFields = activeFormFields.filter((field) => !field.id.toLowerCase().startsWith('citizen_'));
  const photoDocs = assistOn ? docsToSend.filter((doc) => photoAnswersFields(docNameOf(doc), ownFields)) : [];
  const otherDocs = docsToSend.filter((doc) => !photoDocs.includes(doc));

  /** primeira coisa que falta, e em que passo ela fica */
  const firstProblem = (skipPhotos = false): { step: StepKey; message: string; at?: string } | null => {
    if (isProgramEnrollment && !selectedProgram) return { step: 'sobre', message: 'Escolha um programa' };
    const own = activeFormFields.some((field) => !field.id.toLowerCase().startsWith('citizen_'));
    if (!extraText.trim() && !own) return { step: 'sobre', message: 'Conte o que você precisa', at: 'description' };
    for (const field of activeFormFields) {
      // na ajuda, os dados do cadastro são só mostrados: o servidor já os tem
      if (field.id.toLowerCase().startsWith('citizen_')) {
        if (!assistOn && field.required && !customFormData[field.id]) return { step: 'sobre', message: `Falta preencher: ${field.label}`, at: field.id };
        continue;
      }
      const message = fieldProblem(field, customFormData[field.id]);
      if (message) return { step: 'sobre', message, at: field.id };
    }
    if (requiresSpecificLocation && !locationData && !locationSkipped) return { step: 'local', message: 'Marque no mapa onde é' };
    if (locationData && !locationData.confirmed && !locationData.isGPS) {
      return { step: requiresSpecificLocation ? 'local' : 'sobre', message: 'Toque no alfinete do mapa para confirmar o local' };
    }
    for (const [index, doc] of docsToSend.entries()) {
      const required = typeof doc === 'string' || doc.required;
      const isPhoto = photoDocs.includes(doc);
      if (skipPhotos && isPhoto) continue;
      if (required && !uploadedFiles[docIdOf(doc, index)]) return { step: isPhoto ? 'fotos' : 'documentos', message: `Falta o documento: ${docNameOf(doc)}`, at: docIdOf(doc, index) };
    }
    return null;
  };

  /** Diz o que falta e leva até lá: o aviso sozinho deixava a pessoa procurando na página */
  const showProblem = ({ step: where, message, at }: { step: StepKey; message: string; at?: string }) => {
    setStep(where);
    toast.error(message);
    // espera o passo certo aparecer
    window.setTimeout(() => {
      const place = at && document.querySelector<HTMLElement>(`[data-ask="${CSS.escape(at)}"]`);
      if (!place) return;
      place.scrollIntoView({ behavior: 'smooth', block: 'center' });
      place.querySelector<HTMLElement>('input:not([type=file]), select, textarea')?.focus({ preventScroll: true });
    }, 80);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const problem = firstProblem();
    if (problem) {
      showProblem(problem);
      return;
    }

    setSubmitting(true);

    try {
      // Preparar FormData para upload de arquivos
      const formData = new FormData();
      // o servidor exige descrição; quando o serviço tem perguntas próprias, ela é opcional para a pessoa
      formData.append('description', extraText.trim() || `Pedido de ${service?.name || 'serviço'}`);
      formData.append('priority', '3');

      // ✅ FILTRAR: Remover campos citizen_* do customFormData
      // Os campos citizen são preenchidos automaticamente pelo backend via token JWT
      // e NÃO devem ser enviados no customFormData
      const finalCustomFormData = Object.keys(customFormData)
        .filter(key => !key.toLowerCase().startsWith('citizen_'))
        .reduce((obj, key) => {
          const field = activeFormFields.find((item) => item.id === key);
          // resposta vazia não vai: o servidor recusaria "" num campo opcional com formato próprio
          const value = field ? toServer(field, customFormData[key]) : customFormData[key];
          if (value !== undefined) obj[key] = value;
          return obj;
        }, {} as Record<string, any>);

      // Adicionar programId se houver
      if (selectedProgram?.id) {
        finalCustomFormData.programId = selectedProgram.id;
      }


      if (activeFormFields.length > 0 || selectedProgram?.id) {
        const jsonString = JSON.stringify(finalCustomFormData);
        formData.append('customFormData', jsonString);
      }

      // ✅ NOVO: Adicionar locationData se existir
      // só vai o ponto confirmado (GPS ou toque no alfinete); sugestão não confirmada
      // fica de fora e o sistema usa o endereço do cadastro
      if (locationData && (locationData.confirmed || locationData.isGPS)) {
        formData.append('locationData', JSON.stringify(locationData));
      }

      // ✅ FORMATO CORRETO: Enviar com índices para compatibilidade com Multer .any()
      const filesArray = Object.entries(uploadedFiles);

      // Enviar documentTypes como array
      const documentTypesArray = filesArray.map(([docId]) => docId);
      formData.append('documentTypes', JSON.stringify(documentTypesArray));

      // Adicionar arquivos com formato indexado que funciona com upload.any()
      filesArray.forEach(([docId, file], index) => {
        formData.append(`documents[${index}][id]`, docId);
        formData.append(`documents[${index}][file]`, file);
      });


      // ✅ SEGURANÇA: Fazer request com FormData
      const response = await fetch(getFullApiUrl(`/citizen/services/${serviceId}/request`), {
        method: 'POST',
        body: formData,
        credentials: 'include',
        // Não definir Content-Type para que o navegador defina automaticamente com boundary
      });

      if (!response.ok) {
        // Tentar extrair erro em JSON, se falhar usar status HTTP
        let errorMessage = 'Não foi possível enviar o pedido agora. Tente de novo em alguns minutos.';
        try {
          const contentType = response.headers.get('content-type');
          if (contentType && contentType.includes('application/json')) {
            const errorData = await response.json();
            const names = (Array.isArray(errorData.details) ? errorData.details : [])
              .map((detail: string) => activeFormFields.find((field) => String(detail).includes(`'${field.id}'`))?.label)
              .filter(Boolean);
            if (names.length) errorMessage = `Confira estas respostas: ${[...new Set(names)].join(', ')}`;
            else if (response.status < 500) errorMessage = errorData.error || errorData.message || errorMessage;
          } else {
            // Resposta não é JSON (provavelmente HTML de erro)
            errorMessage = 'Não foi possível enviar o pedido agora. Tente de novo em alguns minutos.';
          }
        } catch (parseError) {
          console.error('Erro ao processar resposta de erro:', parseError);
          errorMessage = 'Não foi possível enviar o pedido agora. Tente de novo em alguns minutos.';
        }
        throw new Error(errorMessage);
      }

      const data = await response.json();

      setSent({ id: data.protocol?.id, number: data.protocol?.number });
      window.scrollTo({ top: 0 });
      clearDraft();

      // daqui em diante o pedido já foi: nada pode virar erro para a pessoa
      const { usedCards, ...numbers } = assist.summary();
      if (!anonymous) sendRequestMetric({ serviceId, durationMs: Date.now() - startedAt.current, ...numbers });
      if (assistOn) {
        if (data.protocol?.id) usedCards.forEach((cardId) => void assist.cards.registerUse(cardId, data.protocol.id));
        void assist.cards.findDrafts(finalCustomFormData).then(setDrafts);
      }
    } catch (error) {
      console.error('Erro ao solicitar serviço:', error);
      toast.error(
        error instanceof Error
          ? error.message
          : 'Não foi possível enviar o pedido. Tente de novo.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <CitizenLayout>
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          <span className="ml-2 text-gray-600">Carregando serviço...</span>
        </div>
      </CitizenLayout>
    );
  }

  if (!service) {
    return (
      <CitizenLayout>
        <div className="text-center py-12">
          <p className="text-gray-600">Serviço não encontrado</p>
          <Button className="mt-4" onClick={() => router.push('/cidadao/servicos')}>
            Voltar para serviços
          </Button>
        </div>
      </CitizenLayout>
    );
  }

  // Verificar se é um serviço de inscrição em programas
  const isProgramEnrollment = service?.moduleType && MODULE_TO_API_TYPE[service.moduleType];
  const programApiType = isProgramEnrollment && service?.moduleType ? MODULE_TO_API_TYPE[service.moduleType] : null;

  const hasOwnQuestions = activeFormFields.some((field) => !field.id.toLowerCase().startsWith('citizen_'));
  // nível do cidadão x nível pedido pelo serviço
  const levelRank: Record<string, number> = { BRONZE: 1, SILVER: 2, GOLD: 3 };
  const myRank = citizen?.verificationStatus === 'GOLD' ? 3 : citizen?.verificationStatus === 'VERIFIED' ? 2 : 1;
  const levelBlocked = !!service && (levelRank[service.minLevel || 'BRONZE'] || 1) > myRank;
  // item só de informação (consulta): não abre pedido
  const informationOnly = service?.serviceSubtype === 'CONSULTA_PUBLICA' || service?.serviceSubtype === 'CONSULTA_AUTENTICADA';
  const tagBlocked = !!service?.requiredTag && myTagIds !== null && !myTagIds.includes(service.requiredTag.id);
  const showForm = !informationOnly && !tagBlocked && !levelBlocked && (!isProgramEnrollment || selectedProgram);
  // passos: só os que este serviço tem; serviço simples (só "sobre") envia direto
  const middle: StepKey[] = [...(requiresSpecificLocation ? (['local'] as StepKey[]) : []), ...(otherDocs.length > 0 ? (['documentos'] as StepKey[]) : [])];
  const steps: StepKey[] = [...(photoDocs.length ? (['fotos'] as StepKey[]) : []), 'sobre', ...middle, ...(assistOn || middle.length > 0 ? (['conferir'] as StepKey[]) : [])];
  const stepIndex = Math.max(0, step ? steps.indexOf(step) : 0);
  const current = steps[stepIndex];
  const isLast = stepIndex === steps.length - 1;
  const nextStep = () => {
    setStep(steps[stepIndex + 1]);
    window.scrollTo({ top: 0 });
  };
  const goNext = () => {
    // as fotos podem ficar para depois: só o envio cobra
    const problem = firstProblem(true);
    if (problem && steps.indexOf(problem.step) <= stepIndex) {
      showProblem(problem);
      return;
    }
    nextStep();
  };
  const answered = activeFormFields.filter((field) => !field.id.toLowerCase().startsWith('citizen_') && customFormData[field.id] !== undefined && customFormData[field.id] !== '' && customFormData[field.id] !== 0);
  const pendingPhotos = photoDocs.filter((doc) => typeof doc !== 'string' && doc.required && !uploadedFiles[docIdOf(doc)]);

  const originOf = (fieldId: string): string | null => {
    const offer = assist.offers[fieldId]?.find((item) => sameValue(item.value, customFormData[fieldId]));
    return offer ? ORIGIN_TEXT[offer.origin] : null;
  };
  const renderDocument = (doc: any, index: number) => {
    const docId = docIdOf(doc, index);
    const reading = assist.reads[docId];
    const code = typeof doc === 'string' ? undefined : doc.code;
    const reusable = !uploadedFiles[docId] && typeof doc !== 'string'
      ? pickReusableDocument(doc, (DOCUMENT_CATALOG as Record<string, { name: string }>)[code]?.name, myDocuments)
      : null;
    return (
      <div key={docId} data-ask={docId} className="space-y-2">
        <DocumentUpload
          documentConfig={normalizeDocumentConfig(doc)}
          value={uploadedFiles[docId] || null}
          onChange={(file) => (file ? handleFileUpload(docId, file) : handleRemoveFile(docId))}
        />
        {reading && (
          <p role="status" className="flex items-start gap-2 text-sm text-gray-700">
            {reading.state === 'reading' && <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />}
            {reading.state === 'done' && <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />}
            {reading.text}
          </p>
        )}
        {reusable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={reusingDocId === docId}
            onClick={() => handleReuseDocument(docId, reusable)}
            className="w-full"
          >
            {reusingDocId === docId ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileCheck className="mr-2 h-4 w-4" />}
            Usar o que já enviei (enviado em {new Date(reusable.uploadedAt).toLocaleDateString('pt-BR')})
          </Button>
        )}
      </div>
    );
  };

  if (sent) {
    return (
      <CitizenLayout>
        <div className="mx-auto w-full max-w-md space-y-6 py-6 text-center">
          <CheckCircle className="mx-auto h-16 w-16 text-[var(--lg-green)]" />
          <div className="space-y-1">
            <h1 className="text-2xl font-bold text-gray-900">Pedido recebido</h1>
            <p className="text-gray-600">{service.name}</p>
          </div>
          <div className="rounded-2xl border bg-white p-5">
            <p className="text-sm text-gray-500">Número do pedido</p>
            <p className="mt-1 text-3xl font-bold tracking-wide text-gray-900">{sent.number || '—'}</p>
            {!!service.estimatedDays && (
              <p className="mt-3 text-sm text-gray-600">
                A prefeitura tem até {service.estimatedDays} {service.estimatedDays > 1 ? 'dias úteis' : 'dia útil'} para responder.
              </p>
            )}
          </div>
          <div className="rounded-2xl border bg-white p-5 text-left">
            <p className="font-medium text-gray-900">O que acontece agora</p>
            <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-sm text-gray-600">
              <li>{service.department.name} recebe e analisa o seu pedido.</li>
              <li>Se faltar alguma coisa, você recebe um aviso aqui no app.</li>
              <li>Quando ficar pronto, a resposta aparece em Meus pedidos.</li>
            </ol>
          </div>
          <SaveCardPrompt drafts={drafts} onSave={assist.cards.saveDraft} />
          <div className="space-y-2">
            <Button size="lg" className="h-12 w-full text-base" onClick={() => router.push(sent.id ? `/cidadao/protocolos/${sent.id}` : '/cidadao/protocolos')}>
              Acompanhar o pedido
            </Button>
            <Button variant="ghost" className="w-full" onClick={() => router.push('/cidadao')}>
              Voltar ao início
            </Button>
          </div>
        </div>
      </CitizenLayout>
    );
  }

  return (
    <CitizenLayout>
      <div className="mx-auto w-full max-w-2xl space-y-5">
        {/* serviço */}
        <div className="space-y-1">
          <p className="text-sm text-gray-500">{service.department.name}</p>
          <h1 className="text-2xl font-bold text-gray-900">{service.name}</h1>
          {service.description && <p className="text-sm leading-6 text-gray-600">{service.description}</p>}
          {!!service.estimatedDays && (
            <p className="inline-flex items-center gap-1.5 pt-1 text-sm text-gray-500">
              <Clock className="h-4 w-4" />
              Prazo de até {service.estimatedDays} {service.estimatedDays > 1 ? 'dias úteis' : 'dia útil'}
            </p>
          )}
        </div>

        {informationOnly && (
          <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900">
            <p className="font-medium">Este item é de informação e não abre pedido.</p>
            <p className="mt-1">
              {/protocolo|solicita|manifesta|atendimentos/i.test(service.name)
                ? 'Os seus pedidos e o andamento de cada um ficam em "Meus pedidos".'
                : 'Tem dúvida ou quer saber mais? Pergunte ao assistente ou procure a secretaria.'}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {/protocolo|solicita|manifesta|atendimentos/i.test(service.name) ? (
                <Button size="sm" onClick={() => router.push('/cidadao/protocolos')}>Abrir Meus pedidos</Button>
              ) : (
                <Button size="sm" onClick={() => router.push('/cidadao/assistente')}>Perguntar ao assistente</Button>
              )}
            </div>
          </div>
        )}

        {!informationOnly && tagBlocked && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-medium">Este serviço é para quem já é &quot;{service.requiredTag?.name}&quot; no cadastro da prefeitura.</p>
            <p className="mt-1">Se acha que é o seu caso, procure a secretaria responsável.</p>
          </div>
        )}

        {!informationOnly && !tagBlocked && levelBlocked && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-medium">
              {service.minLevel === 'GOLD' ? 'Este serviço pede cadastro nível Ouro.' : 'Este serviço pede cadastro conferido (nível Prata).'}
            </p>
            <p className="mt-1">
              {service.minLevel === 'GOLD'
                ? 'Envie os seus documentos e cadastre a biometria facial para liberar.'
                : 'Complete o seu perfil e aguarde a prefeitura conferir o seu cadastro.'}{' '}
              Se preferir, peça este serviço no balcão da prefeitura.
            </p>
            <Button size="sm" className="mt-3" onClick={() => router.push('/cidadao/perfil')}>
              Ver o que falta
            </Button>
          </div>
        )}

        {/* inscrição em programa: primeiro escolhe o programa */}
        {isProgramEnrollment && !selectedProgram && programApiType && (
          <ProgramSelector serviceType={programApiType} onSelectProgram={handleSelectProgram} />
        )}

        {isProgramEnrollment && selectedProgram && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-green-200 bg-green-50 px-4 py-3">
            <div className="min-w-0">
              <p className="text-xs text-green-700">Programa escolhido</p>
              <p className="truncate font-medium text-green-900">{selectedProgram.name}</p>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setSelectedProgram(null)} className="text-green-800">
              Trocar
            </Button>
          </div>
        )}

        {showForm && (
          <form onSubmit={handleSubmit} noValidate className="space-y-5 rounded-2xl border bg-white p-4 sm:p-6">
            {steps.length > 1 && (
              <div className="space-y-2">
                <p className="text-sm text-gray-500">
                  Passo {stepIndex + 1} de {steps.length} · <span className="font-medium text-gray-900">{STEP_TITLE[current]}</span>
                </p>
                <div className="h-1.5 overflow-hidden rounded-full bg-gray-100" aria-hidden>
                  <div className="h-full rounded-full bg-[var(--lg-blue)] transition-all" style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }} />
                </div>
              </div>
            )}

            {photoDocs.length > 0 && (
              <div hidden={current !== 'fotos'} className="space-y-3">
                <p className="text-sm text-gray-600">Com a foto, preenchemos parte do pedido para você. Sem ela agora? Toque em Continuar e envie no final.</p>
                {photoDocs.map(renderDocument)}
              </div>
            )}

            <div hidden={current !== 'sobre'} className="space-y-5">
            {assistOn && (
              <>
                {forChild ? (
                  <DependentPicker selected={assist.dependentId} onChange={assist.selectDependent} />
                ) : (
                  <details className="rounded-2xl border p-4" open={assist.story.busy || !!assist.story.message || undefined}>
                    <summary className="cursor-pointer text-sm font-medium text-gray-900">Prefere contar com as suas palavras?</summary>
                    <div className="mt-3">
                      <StoryInput
                        title="O que está acontecendo?"
                        hint="Preenchemos o que der com o que você escrever. Se preferir, vá direto às perguntas."
                        placeholder="Ex.: onde fica e por que você precisa"
                        action="Preencher para mim"
                        variant="outline"
                        value={story}
                        onChange={setStory}
                        onSend={tellStory}
                        busy={assist.story.busy}
                        message={assist.story.message}
                      />
                    </div>
                  </details>
                )}
                <CardPicker options={assist.cards.options} selected={assist.selectedCards} onChange={assist.selectCard} onConfirm={assist.cards.confirmCard} disabled={submitting} />
              </>
            )}
            {!assistOn && hasPrefilledData && (
              <p className="flex items-start gap-2 text-sm text-gray-600">
                <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                Já preenchemos o que temos do seu cadastro. Confira e complete o resto.
              </p>
            )}

            {/* dados básicos para inscrição em programa */}
            {selectedProgram && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="applicantName">Nome completo *</Label>
                  <Input id="applicantName" value={customFormData.applicantName || citizen?.name || ''} onChange={(e) => updateField('applicantName', e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="applicantCpf">CPF *</Label>
                  <MaskedInput id="applicantCpf" type="cpf" value={customFormData.applicantCpf || citizen?.cpf || ''} onChange={(e) => updateField('applicantCpf', e.target.value)} placeholder={getMaskPlaceholder('cpf')} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="applicantPhone">Telefone *</Label>
                  <MaskedInput id="applicantPhone" type="phone" value={customFormData.applicantPhone || citizen?.phone || ''} onChange={(e) => updateField('applicantPhone', e.target.value)} placeholder={getMaskPlaceholder('phone')} required />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="applicantEmail">E-mail *</Label>
                  <Input id="applicantEmail" type="email" value={customFormData.applicantEmail || citizen?.email || ''} onChange={(e) => updateField('applicantEmail', e.target.value)} required />
                </div>
              </div>
            )}

            {/* perguntas do serviço */}
            {assistOn && ownFields.length > 0 && <AssistedQuestions fields={activeFormFields} formData={customFormData} assist={assist} />}
            {assistOn && (
              <p className="flex items-start gap-2 text-sm text-gray-600">
                <UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  Seu nome, contato e endereço vão junto, do seu cadastro.{' '}
                  <button type="button" onClick={() => router.push('/cidadao/perfil')} className="font-medium text-blue-600 hover:underline">Ver meu cadastro</button>
                </span>
              </p>
            )}
            {!assistOn && activeFormFields.length > 0 && (
              <ServiceFormRenderer
                fields={activeFormFields}
                formData={customFormData}
                onChange={assist.answer}
                isFieldPrefilled={(fieldId) => profileFields.includes(fieldId) && !assist.touched.has(fieldId)}
                title={selectedProgram ? 'Mais informações' : 'Sobre o pedido'}
              />
            )}

            {/* descrição: obrigatória só quando o serviço não tem perguntas próprias */}
            <div data-ask="description" className="space-y-1.5">
              <Label htmlFor="description">
                {hasOwnQuestions ? 'Quer acrescentar algo? (opcional)' : 'Conte o que você precisa *'}
              </Label>
              <Textarea
                id="description"
                placeholder={hasOwnQuestions ? 'Algum detalhe que ajude a equipe' : 'Ex.: onde fica, desde quando acontece, o que você precisa'}
                value={extraText}
                onChange={(e) => setDescription(e.target.value)}
                rows={hasOwnQuestions ? 3 : 5}
                className="resize-none"
              />
            </div>

            {/* localização opcional: só se a pessoa quiser */}
            {!requiresSpecificLocation && (showLocation ? (
              <LocationPicker value={locationData} onChange={setLocationData} required={false} serviceName={service?.name} />
            ) : (
              <button type="button" onClick={() => setShowLocation(true)} className="text-sm font-medium text-blue-600 hover:underline">
                + Marcar o local no mapa (opcional)
              </button>
            ))}
            </div>

            {/* localização obrigatória: passo próprio */}
            {requiresSpecificLocation && (
              <div hidden={current !== 'local'}>
                <LocationPicker value={locationData} onChange={setLocationData} required serviceName={service?.name} onSkip={() => { setLocationSkipped(true); nextStep(); }} />
              </div>
            )}

            {/* documentos */}
            {otherDocs.length > 0 && (
              <div hidden={current !== 'documentos'} className="space-y-3">
                <div>
                  <h3 className="font-medium text-gray-900">Documentos</h3>
                  <p className="text-sm text-gray-500">Foto ou arquivo de cada um.</p>
                </div>
                {otherDocs.map(renderDocument)}
              </div>
            )}

            {/* conferir: o que vai ser enviado, antes de enviar */}
            {current === 'conferir' && (
              <>
              {pendingPhotos.length > 0 && (
                <div className="rounded-xl border p-4 text-sm">
                  <p className="font-medium text-gray-900">Falta enviar</p>
                  <p className="mt-1 text-gray-700">{pendingPhotos.map(docNameOf).join(', ')}</p>
                  <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => setStep('fotos')}>Enviar agora</Button>
                </div>
              )}
              <dl className="divide-y rounded-xl border text-sm">
                {answered.map((field) => (
                  <div key={field.id} className="flex justify-between gap-4 px-4 py-2.5">
                    <dt className="text-gray-500">{field.label}</dt>
                    <dd className="min-w-0 break-words text-right font-medium text-gray-900">
                      {showValue(field, customFormData[field.id])}
                      {assistOn && originOf(field.id) && <span className="block text-xs font-normal text-gray-600">Veio {originOf(field.id)}</span>}
                    </dd>
                  </div>
                ))}
                {extraText.trim() && (
                  <div className="px-4 py-2.5">
                    <dt className="text-gray-500">O que você escreveu</dt>
                    <dd className="mt-1 whitespace-pre-line text-gray-900">{extraText.trim()}</dd>
                  </div>
                )}
                {(locationData || locationSkipped) && (
                  <div className="flex justify-between gap-4 px-4 py-2.5">
                    <dt className="text-gray-500">Local</dt>
                    <dd className="font-medium text-gray-900">{locationData ? 'Marcado no mapa' : 'Sem marcação no mapa'}</dd>
                  </div>
                )}
                {Object.keys(uploadedFiles).length > 0 && (
                  <div className="flex justify-between gap-4 px-4 py-2.5">
                    <dt className="text-gray-500">Documentos</dt>
                    <dd className="font-medium text-gray-900">{Object.keys(uploadedFiles).length} enviado{Object.keys(uploadedFiles).length > 1 ? 's' : ''}</dd>
                  </div>
                )}
              </dl>
              </>
            )}

            <div className="space-y-2 border-t pt-5">
              {/* key: sem ela o botão "Continuar" vira "Enviar" no meio do toque e o pedido sai sem conferir */}
              {isLast ? (
                <Button key="enviar" type="submit" size="lg" disabled={submitting} className="h-12 w-full text-base">
                  {submitting ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : <Send className="mr-2 h-5 w-5" />}
                  {submitting ? 'Enviando...' : 'Enviar pedido'}
                </Button>
              ) : (
                <Button key="continuar" type="button" size="lg" onClick={goNext} className="h-12 w-full text-base">
                  Continuar
                </Button>
              )}
              {stepIndex > 0 && (
                <Button type="button" variant="ghost" className="w-full" disabled={submitting} onClick={() => setStep(steps[stepIndex - 1])}>
                  Voltar
                </Button>
              )}
              {isLast && <p className="text-center text-xs text-gray-500">Você recebe um número e acompanha tudo em Meus pedidos.</p>}
            </div>
          </form>
        )}
      </div>
    </CitizenLayout>
  );
}
