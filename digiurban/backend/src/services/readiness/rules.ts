/**
 * "Pronto para decidir": confere o pedido sem IA, sem banco e sem relógio
 * escondido (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 6).
 *
 * - Falta algo obrigatório = MISSING. Divergência = REVIEW. O resto = READY.
 * - A leitura automática do documento é indício, nunca prova: o que ela acha
 *   vira REVIEW ("confira"), nunca recusa. Documento já aprovado por uma
 *   pessoa não é questionado pela leitura.
 * - Avisos (NOTICE_CODES) aparecem como WARN e NÃO mudam a situação.
 * - Os textos citam campos e documentos, nunca o valor preenchido.
 */

import { createHash } from 'crypto';
import type {
  DataFieldStatus,
  DocumentStatus,
  PendingStatus,
  PendingType,
  ProtocolStatus,
  ServiceType,
  StageStatus,
} from '@prisma/client';
import { isTerminalStatus, isTransitionAllowed } from '../../config/protocol-status.config';
import { DOCUMENT_CATALOG, expandRequiredDocument } from '../../shared/constants/required-documents';
import type { ActorRole } from '../../types/protocol-status.types';
import { resolveCanonicalDocumentType } from '../../utils/document-mapping';
import { normalizeDocumentConfigs } from '../../utils/document-validation';
import { normalizeFormSchema } from '../../utils/form-schema-normalize';
import { resolveDocumentName } from '../../catalog/documents/normalize';
import { citizenProtocolEta } from '../citizen-protocol-eta';
import { DOC_KIND_LABEL, DocKind, isValidCpf, normalizeText } from '../doc-reading/rules';
import type { ReadinessCheck, ReadinessStatus } from './types';

/** Mudou uma regra? Aumente: o `inputHash` muda e os cartões são refeitos. */
export const READINESS_RULES_VERSION = 1;

// ------------------------------------------------------------------ entrada

type DateLike = Date | string;

export interface ReadinessProtocol {
  id: string;
  status: ProtocolStatus;
  description?: string | null;
  customData?: unknown;
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  specificLocation?: string | null;
  /** GPS | MANUAL_PIN | SPECIFIC_LOCATION | CITIZEN_ADDRESS | '' | null */
  locationType?: string | null;
  dueDate?: DateLike | null;
  currentStageId?: string | null;
}

export interface ReadinessService {
  id: string;
  name: string;
  description?: string | null;
  serviceType?: ServiceType;
  moduleType?: string | null;
  formSchema?: unknown;
  requiresDocuments?: boolean | null;
  requiredDocuments?: unknown;
  requiresSpecificLocation?: boolean | null;
}

export interface ReadinessDocument {
  id: string;
  documentType: string;
  isRequired: boolean;
  status: DocumentStatus;
  fileName?: string | null;
  fileUrl?: string | null;
}

/** `DocumentReading` com source = PROTOCOL_DOCUMENT */
export interface ReadinessReading {
  documentId: string;
  /** se for diferente do `fileUrl` atual, a leitura é de um envio antigo e é ignorada */
  fileKey: string;
  /** DONE | SKIPPED | FAILED */
  status: string;
  detectedKind?: string | null;
  nameMatch?: string | null;
  cpfMatch?: string | null;
  textQuality?: number | null;
  lineCount?: number | null;
}

export interface ReadinessPending {
  id: string;
  type: PendingType;
  status: PendingStatus;
  title: string;
  dueDate?: DateLike | null;
  blocksProgress: boolean;
  metadata?: unknown;
}

export interface ReadinessStage {
  id: string;
  stageName: string;
  stageOrder: number;
  status: StageStatus;
  metadata?: unknown;
}

export interface ReadinessDataField {
  fieldKey: string;
  fieldLabel: string;
  fieldValue?: string | null;
  status: DataFieldStatus;
}

/** Outros pedidos da MESMA pessoa para o MESMO serviço (os encerrados são ignorados aqui) */
export interface ReadinessSimilarProtocol {
  id: string;
  number: string;
  status: ProtocolStatus;
}

export interface ReadinessInput {
  now: Date;
  protocol: ReadinessProtocol;
  service: ReadinessService;
  citizen: { name?: string | null; cpf?: string | null };
  documents: ReadinessDocument[];
  readings: ReadinessReading[];
  pendings: ReadinessPending[];
  stages?: ReadinessStage[];
  dataFields?: ReadinessDataField[];
  sla?: { expectedEndDate: DateLike; isPaused?: boolean | null } | null;
  similarProtocols?: ReadinessSimilarProtocol[];
  /** quem vai agir; padrão: servidor comum (USER), o de menor permissão */
  actorRole?: ActorRole;
}

// ------------------------------------------------------------------ saída

export type ReadinessCheckCode =
  | 'REQUIRED_FIELDS'
  | 'FIELDS_REJECTED'
  | 'FIELD_VALUES'
  | 'REQUIRED_DOCUMENTS'
  | 'DOCUMENTS_REJECTED'
  | 'DOCUMENTS_ILLEGIBLE'
  | 'DOCUMENT_KIND'
  | 'DOCUMENTS_TO_CONFIRM'
  | 'IDENTITY'
  | 'LOCATION'
  | 'PENDINGS'
  | 'PENDINGS_TO_REVIEW'
  | 'PENDINGS_OPTIONAL'
  | 'DEADLINE'
  | 'POSSIBLE_DUPLICATE';

/** WARN nestes códigos é só aviso: não tira o pedido de "Pronto" */
export const NOTICE_CODES: ReadonlySet<string> = new Set<ReadinessCheckCode>([
  'DOCUMENTS_TO_CONFIRM',
  'PENDINGS_OPTIONAL',
  'DEADLINE',
  'POSSIBLE_DUPLICATE',
]);

/** O que pedir ao cidadão */
export interface MissingItem {
  kind: 'DOCUMENT' | 'FIELD' | 'LOCATION';
  label: string;
  reason: 'NOT_SENT' | 'REJECTED' | 'EXPIRED';
}

export type NextStepCode =
  | 'ASK_CITIZEN'
  | 'WAIT_CITIZEN'
  | 'REVIEW_ANSWER'
  | 'REVIEW_POINTS'
  | 'START'
  | 'RESUME'
  | 'ADVANCE_STAGE'
  | 'DECIDE';

export interface NextStep {
  code: NextStepCode;
  text: string;
  /** situação para onde o passo leva; null = o passo não muda a situação */
  targetStatus: ProtocolStatus | null;
}

export interface ReadinessResult {
  status: ReadinessStatus;
  checks: ReadinessCheck[];
  missing: MissingItem[];
  /** null quando o pedido está encerrado */
  nextStep: NextStep | null;
  inputHash: string;
}

// ------------------------------------------------------------------ apoio

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function asObject(value: unknown): Record<string, any> {
  const parsed = parseJson(value);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, any>) : {};
}

/** false e 0 são respostas válidas */
function isFilled(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (value instanceof Date) return true;
  if (typeof value === 'object') return Object.keys(value as object).length > 0;
  return true;
}

const listOf = (items: string[]) => [...new Set(items)].join('; ');

// ------------------------------------------------------------------ campos

/**
 * Dados do cadastro que o formulário só mostra (não ficam no pedido).
 * Mesma lista de `validateServiceFormData` (lib/json-schema-validator.ts).
 */
const CITIZEN_FIELDS = new Set([
  'nome', 'cpf', 'rg', 'datanascimento', 'email', 'telefone', 'telefonesecundario', 'cep', 'logradouro',
  'numero', 'complemento', 'bairro', 'cidade', 'uf', 'nomemae', 'estadocivil', 'profissao', 'rendafamiliar',
]);

const isCitizenField = (id: string) => id.toLowerCase().startsWith('citizen_') || CITIZEN_FIELDS.has(id.toLowerCase());

interface FormField {
  id: string;
  title: string;
  type?: string;
  hasOptions: boolean;
  required: boolean;
}

function formFields(service: ReadinessService): FormField[] {
  if (service.serviceType === 'SEM_DADOS') return [];
  const schema = normalizeFormSchema(asObject(service.formSchema));
  const required = new Set<string>(schema.required);
  return Object.entries(schema.properties as Record<string, any>)
    .filter(([id]) => !id.startsWith('_') && !isCitizenField(id))
    .map(([id, prop]) => ({
      id,
      title: String(prop?.title || prop?.label || id),
      type: prop?.type,
      hasOptions: Array.isArray(prop?.enum),
      required: required.has(id),
    }));
}

function fieldValue(input: ReadinessInput, data: Record<string, any>, id: string): unknown {
  if (isFilled(data[id])) return data[id];
  const corrected = input.dataFields?.find((field) => field.fieldKey === id)?.fieldValue;
  if (isFilled(corrected)) return corrected;
  // o assistente guarda a descrição só no pedido, fora do formulário; sem texto
  // do cidadão, o pedido recebe a descrição do próprio serviço, que não conta
  if (id === 'descricao' || id === 'description') {
    const text = input.protocol.description;
    if (isFilled(text) && text !== input.service.description) return text;
  }
  return undefined;
}

/** CNPJ com dígitos conferidos; aceita o formato com letras (Receita, 2026) */
function isValidCnpj(value: string): boolean {
  const code = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{12}\d{2}$/.test(code) || /^(.)\1+$/.test(code)) return false;
  const digit = (length: number) => {
    let sum = 0;
    let weight = 2;
    for (let i = length - 1; i >= 0; i -= 1) {
      sum += (code.charCodeAt(i) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(code[12]) && digit(13) === Number(code[13]);
}

/** O campo pede um CPF/CNPJ? Só quando o nome COMEÇA por isso ("CPF do aluno"), não "Nome e CPF das testemunhas" */
function numberKindOf(field: FormField): { cpf: boolean; cnpj: boolean } | null {
  if (field.hasOptions || field.type === 'boolean') return null;
  const title = normalizeText(field.title);
  const start = title.match(/^(?:N(?:UMERO|[.Oº°])? (?:DO |DE )?)?(CPF|CNPJ)\b(?: ?(?:\/|OU) ?(CPF|CNPJ)\b)?/);
  const byId = field.id.match(/^(cpf|cnpj)(?![a-z])/i);
  const found = [start?.[1], start?.[2], start ? undefined : byId?.[1]?.toUpperCase()];
  const cpf = found.includes('CPF');
  const cnpj = found.includes('CNPJ');
  return cpf || cnpj ? { cpf, cnpj } : null;
}

// ------------------------------------------------------------------ documentos

interface DocumentRequirement {
  name: string;
  required: boolean;
}

/** Mesma regra de `required-protocol-documents.service.ts` (lista do serviço + documentos das etapas) */
function documentRequirements(input: ReadinessInput): DocumentRequirement[] {
  const { service } = input;
  if (service.requiresDocuments === false) return [];
  const raw = parseJson(service.requiredDocuments);
  const merged = new Map<string, DocumentRequirement>();
  for (const config of normalizeDocumentConfigs(Array.isArray(raw) ? raw.filter(Boolean) : [])) {
    const name = typeof config.name === 'string' ? config.name.trim() : '';
    if (name) merged.set(name.toUpperCase(), { name, required: config.required });
  }
  for (const stage of sortedStages(input)) {
    const types = asObject(stage.metadata).requiredDocumentTypes;
    for (const type of Array.isArray(types) ? types : []) {
      const name = typeof type === 'string' ? type.trim() : '';
      if (name && !merged.has(name.toUpperCase())) merged.set(name.toUpperCase(), { name, required: true });
    }
  }
  return [...merged.values()];
}

/** A quais documentos pedidos o envio atende (nome atual, parecido ou nome antigo do catálogo) */
function requirementsMetBy(document: ReadinessDocument, names: string[]): string[] {
  const direct = resolveCanonicalDocumentType(document.documentType, names);
  if (direct) return [direct];
  const legacy = (resolveDocumentName(document.documentType) || [])
    .map((ref) => resolveCanonicalDocumentType(expandRequiredDocument(ref).name, names))
    .filter((name): name is string => Boolean(name));
  if (legacy.length) return legacy;
  const byFile = document.fileName ? resolveCanonicalDocumentType(document.fileName, names) : undefined;
  return byFile ? [byFile] : [];
}

const isRefused = (document: ReadinessDocument) => document.status === 'REJECTED' || document.status === 'EXPIRED';
const isSent = (document: ReadinessDocument) => Boolean(document.fileUrl) && !isRefused(document);

const PERSONAL_KINDS: DocKind[] = ['RG', 'CIN', 'CNH', 'CPF', 'TITULO_ELEITOR', 'CTPS', 'SUS'];

const KINDS_BY_NAME: Array<[RegExp, DocKind[]]> = [
  [/IDENTIDADE|\bRG\b|\bCIN\b/, ['RG', 'CIN', 'CNH']],
  [/\bCNH\b|HABILITACAO|CARTEIRA DE MOTORISTA/, ['CNH']],
  [/\bCPF\b/, ['CPF', 'RG', 'CIN', 'CNH']],
  [/CERTIDAO DE (NASCIMENTO|CASAMENTO|OBITO)/, ['CERTIDAO']],
  [/COMPROVANTE DE (RESIDENCIA|ENDERECO|MORADIA)/, ['COMPROVANTE_RESIDENCIA']],
  [/TITULO DE ELEITOR|TITULO ELEITORAL/, ['TITULO_ELEITOR']],
  [/\bCTPS\b|CARTEIRA DE TRABALHO/, ['CTPS']],
  [/CARTAO (DO )?SUS|CARTAO NACIONAL DE SAUDE/, ['SUS']],
];

/**
 * Que tipos servem para o documento pedido. Não usa `DocumentReading.kindMatches`:
 * em "Documento de identidade (RG, CIN ou CNH)" ele espera só a CIN e acusaria a CNH.
 */
function acceptedKinds(documentType: string): DocKind[] | null {
  const name = normalizeText(documentType.replace(/_/g, ' '));
  // soma tudo o que o nome aceita: "Identidade — criança sem RG: certidão de nascimento"
  const kinds = new Set<DocKind>();
  for (const [pattern, accepted] of KINDS_BY_NAME) if (pattern.test(name)) accepted.forEach((kind) => kinds.add(kind));
  return kinds.size ? [...kinds] : null;
}

/**
 * O documento é de quem fez o pedido? A leitura compara com o cadastro do
 * solicitante: na dúvida ("da criança", "de cada sócio", "RG do aluno"), não compara.
 */
function belongsToApplicant(documentType: string): boolean {
  const [base, ...rest] = normalizeText(documentType.replace(/_/g, ' ')).split(/ [—–-] /);
  const note = rest.join(' ').trim();
  if (note) {
    return /^(DO|DA) (RESPONSAVEL|RESPONSAVEL LEGAL|SOLICITANTE|REQUERENTE|TITULAR|CIDADAO)$|^DENTRO DA VALIDADE|^CATEGORIA /.test(note);
  }
  const owner = base.match(/\bD[OA]S? (?!RG\b|CPF\b|CIN\b|CNH\b|SUS\b|DOCUMENTO\b|CARTAO\b|CARTEIRA\b|TITULO\b)(\w+)(?: (\w+))?/);
  if (!owner) return true;
  return /^(RESPONSAVEL|SOLICITANTE|REQUERENTE|TITULAR|CIDADAO)$/.test(owner[1]) && owner[2] !== 'TECNICO';
}

const TEXTLESS_NAMES = new Set(
  Object.values(DOCUMENT_CATALOG)
    .filter((item) => ['scene', 'photo-3x4', 'drawing'].includes(item.scan))
    .map((item) => normalizeText(item.name))
);

/** Foto de lugar, 3x4 e planta podem não ter texto: isso não é "ilegível" */
function mayHaveNoText(documentType: string): boolean {
  const name = normalizeText(documentType.replace(/_/g, ' '));
  return TEXTLESS_NAMES.has(name.split(/ [—–-] /)[0]) || /\bFOTOS?\b|\bPLANTA\b|\bCROQUI\b|\bPROJETO\b/.test(name);
}

const MIN_TEXT_QUALITY = 0.6;

// ------------------------------------------------------------------ local

/**
 * O portal e o `geolocation.service` decidem pelo código do serviço, não pela
 * coluna `requiresSpecificLocation`; aqui valem os dois.
 */
const LOCATION_MODULES = new Set([
  'SOLICITACAO_REPARO_VIA', 'VISTORIA_TECNICA_OBRAS', 'APROVACAO_PROJETO_CONSTRUCAO', 'DESOBSTRUCAO_BUEIRO',
  'SOLICITACAO_PODA', 'SOLICITACAO_ILUMINACAO', 'SOLICITACAO_SINALIZACAO', 'SOLICITACAO_SEMAFORO', 'COLETA_ENTULHO',
  'LIMPEZA_TERRENO', 'DENUNCIA_AMBIENTAL', 'SOLICITACAO_ANALISE_AMBIENTAL', 'FISCALIZACAO_OBRA',
  'FISCALIZACAO_POSTURA', 'FISCALIZACAO_SANITARIA',
]);

type LocationState = 'NOT_REQUIRED' | 'INFORMED' | 'HOME_ADDRESS' | 'ANSWERED' | 'MISSING';

/** A resposta é texto: tira de "Falta algo", mas o ponto no mapa quem marca é a equipe */
const answeredLocation = (pending: ReadinessPending) =>
  asObject(pending.metadata).asksLocation === true && (pending.status === 'UNDER_REVIEW' || pending.status === 'RESOLVED');

function locationState({ protocol, service, pendings }: ReadinessInput): LocationState {
  if (!service.requiresSpecificLocation && !LOCATION_MODULES.has(service.moduleType || '')) return 'NOT_REQUIRED';
  if (isFilled(protocol.specificLocation)) return 'INFORMED';
  const hasPlace = (protocol.latitude != null && protocol.longitude != null) || isFilled(protocol.address);
  if (!hasPlace) return pendings.some(answeredLocation) ? 'ANSWERED' : 'MISSING';
  return ['GPS', 'MANUAL_PIN', 'SPECIFIC_LOCATION'].includes(protocol.locationType || '') ? 'INFORMED' : 'HOME_ADDRESS';
}

// ------------------------------------------------------------------ pendências

const ACTIVE_PENDING = new Set<PendingStatus>(['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW']);
const CITIZEN_PENDING_TYPES = new Set<PendingType>(['DOCUMENT', 'INFORMATION', 'CORRECTION', 'VALIDATION', 'PAYMENT']);

/** Mesma regra de `isCitizenActionPending` (protocol-pending.service.ts, que abre banco) */
function dependsOnCitizen(pending: ReadinessPending): boolean {
  const flag = asObject(pending.metadata).requiresCitizenAction;
  return typeof flag === 'boolean' ? flag : CITIZEN_PENDING_TYPES.has(pending.type);
}

const isPast = (date: DateLike | null | undefined, now: Date) => Boolean(date) && now.getTime() > new Date(date as DateLike).getTime();

interface PendingGroups {
  waitingCitizen: ReadinessPending[];
  toReview: ReadinessPending[];
  optional: ReadinessPending[];
}

function groupPendings(pendings: ReadinessPending[]): PendingGroups {
  const groups: PendingGroups = { waitingCitizen: [], toReview: [], optional: [] };
  for (const pending of pendings) {
    if (!ACTIVE_PENDING.has(pending.status)) continue;
    if (!pending.blocksProgress) groups.optional.push(pending);
    else if (pending.status !== 'UNDER_REVIEW' && dependsOnCitizen(pending)) groups.waitingCitizen.push(pending);
    else groups.toReview.push(pending); // resposta que chegou ou tarefa da equipe
  }
  return groups;
}

function pendingNames(pendings: ReadinessPending[], now: Date): string {
  return listOf(pendings.map((item) => (isPast(item.dueDate, now) ? `${item.title} (prazo vencido)` : item.title)));
}

// ------------------------------------------------------------------ prazo

function deadlineState(input: ReadinessInput): 'NONE' | 'PAUSED' | 'LATE' | 'ON_TIME' {
  const { protocol, sla, now } = input;
  if (isTerminalStatus(protocol.status)) return 'NONE';
  const expected = sla?.expectedEndDate ?? protocol.dueDate;
  if (!expected) return 'NONE';
  const eta = citizenProtocolEta(protocol.status, { expectedEndDate: new Date(expected), isPaused: sla?.isPaused }, now);
  return eta.slaPaused ? 'PAUSED' : eta.isLate ? 'LATE' : 'ON_TIME';
}

// ------------------------------------------------------------------ etapa e próximo passo

function sortedStages(input: ReadinessInput): ReadinessStage[] {
  return [...(input.stages || [])].sort((a, b) => a.stageOrder - b.stageOrder || (a.id < b.id ? -1 : 1));
}

const isOpenStage = (stage: ReadinessStage) => ['PENDING', 'IN_PROGRESS', 'PAUSED'].includes(stage.status);

function suggestNextStep(input: ReadinessInput, status: ReadinessStatus, missing: MissingItem[], pendings: PendingGroups): NextStep | null {
  const current = input.protocol.status;
  if (isTerminalStatus(current)) return null;
  const actor: ActorRole = input.actorRole ?? 'USER';
  const goTo = (target: ProtocolStatus) => (target !== current && isTransitionAllowed(current, target, actor) ? target : null);
  const waitingCitizen = current === 'PENDENCIA' || current === 'ATUALIZACAO';

  if (status === 'MISSING') {
    const askedDocuments = pendings.waitingCitizen.some((item) => item.type === 'DOCUMENT');
    const askedOthers = pendings.waitingCitizen.some((item) => item.type !== 'DOCUMENT');
    const notAsked = missing.filter((item) => (item.kind === 'DOCUMENT' ? !askedDocuments : !askedOthers));
    if (notAsked.length) {
      return {
        code: 'ASK_CITIZEN',
        text: `Pedir ao cidadão o que falta: ${listOf(notAsked.map((item) => item.label))}.`,
        targetStatus: waitingCitizen ? null : goTo('PENDENCIA'),
      };
    }
    return pendings.waitingCitizen.some((item) => isPast(item.dueDate, input.now))
      ? { code: 'WAIT_CITIZEN', text: 'O prazo de resposta do cidadão venceu. Lembre o cidadão ou encerre a pendência.', targetStatus: null }
      : { code: 'WAIT_CITIZEN', text: 'Aguardar a resposta do cidadão. A pendência já está aberta.', targetStatus: null };
  }

  if (status === 'REVIEW') {
    return pendings.toReview.length
      ? { code: 'REVIEW_ANSWER', text: `Conferir e encerrar a pendência: ${listOf(pendings.toReview.map((item) => item.title))}.`, targetStatus: null }
      : { code: 'REVIEW_POINTS', text: 'Conferir os pontos marcados antes de seguir.', targetStatus: null };
  }

  if (current === 'VINCULADO' && goTo('PROGRESSO')) {
    return { code: 'START', text: 'Está tudo aqui. Começar a análise do pedido.', targetStatus: 'PROGRESSO' };
  }
  if (waitingCitizen && goTo('PROGRESSO')) {
    return { code: 'RESUME', text: 'Nada mais está faltando. Retomar o andamento do pedido.', targetStatus: 'PROGRESSO' };
  }

  const open = sortedStages(input).filter(isOpenStage);
  const stage = open.find((item) => item.id === input.protocol.currentStageId) ?? open[0];
  const following = stage && open.find((item) => item.stageOrder > stage.stageOrder);
  if (stage && following) {
    return {
      code: 'ADVANCE_STAGE',
      text: `Concluir a etapa "${stage.stageName}" e seguir para "${following.stageName}".`,
      targetStatus: null,
    };
  }
  return goTo('CONCLUIDO')
    ? { code: 'DECIDE', text: 'Decidir o pedido: concluir ou, se não puder ser atendido, explicar o motivo.', targetStatus: 'CONCLUIDO' }
    : null;
}

// ------------------------------------------------------------------ conferência

export function evaluateReadiness(input: ReadinessInput): ReadinessResult {
  const { protocol, citizen, now } = input;
  const data = asObject(protocol.customData);
  const checks: ReadinessCheck[] = [];
  const missing: MissingItem[] = [];
  const add = (code: ReadinessCheckCode, label: string, result: ReadinessCheck['result'], detail?: string) =>
    checks.push({ code, label, result, ...(detail ? { detail } : {}) });

  // --- campos
  const fields = formFields(input.service);
  const required = fields.filter((field) => field.required);
  const empty = required.filter((field) => !isFilled(fieldValue(input, data, field.id)));
  if (required.length) {
    if (empty.length) add('REQUIRED_FIELDS', 'Campos obrigatórios', 'MISSING', `Falta preencher: ${listOf(empty.map((field) => field.title))}.`);
    else add('REQUIRED_FIELDS', 'Campos obrigatórios', 'OK');
  }
  missing.push(...empty.map((field) => ({ kind: 'FIELD' as const, label: field.title, reason: 'NOT_SENT' as const })));

  const refusedFields = (input.dataFields || []).filter((field) => field.status === 'REJECTED' && !empty.some((item) => item.id === field.fieldKey));
  if (refusedFields.length) {
    const labels = refusedFields.map((field) => fields.find((item) => item.id === field.fieldKey)?.title || field.fieldLabel).sort();
    add('FIELDS_REJECTED', 'Campos recusados', 'MISSING', `Precisa de correção do cidadão: ${listOf(labels)}.`);
    missing.push(...labels.map((label) => ({ kind: 'FIELD' as const, label, reason: 'REJECTED' as const })));
  }

  const invalid: string[] = [];
  let numbersChecked = 0;
  for (const field of fields) {
    const kind = numberKindOf(field);
    const value = kind ? fieldValue(input, data, field.id) : undefined;
    if (!kind || !isFilled(value)) continue;
    numbersChecked += 1;
    const text = String(value);
    if (!(kind.cpf && isValidCpf(text)) && !(kind.cnpj && isValidCnpj(text))) invalid.push(field.title);
  }
  if (invalid.length) add('FIELD_VALUES', 'Números informados', 'WARN', `O número parece errado: ${listOf(invalid)}.`);
  else if (numbersChecked) add('FIELD_VALUES', 'Números informados', 'OK');

  // --- documentos
  const requirements = documentRequirements(input);
  const names = requirements.map((item) => item.name);
  const documents = [...input.documents].sort((a, b) => (a.id < b.id ? -1 : 1));
  const byName = new Map<string, ReadinessDocument[]>(names.map((name) => [name, []]));
  const isMandatory = new Map(requirements.map((item) => [item.name, item.required]));
  for (const document of documents) {
    const met = requirementsMetBy(document, names);
    for (const name of met.length ? met : [document.documentType]) {
      byName.set(name, [...(byName.get(name) || []), document]);
      // pedido pela equipe, fora da lista do serviço
      if (!met.length && document.isRequired) isMandatory.set(name, true);
    }
  }

  const notSent: string[] = [];
  const refused: string[] = [];
  const toConfirm: string[] = [];
  const readable: Array<{ name: string; document: ReadinessDocument }> = [];
  for (const [name, sent] of byName) {
    const valid = sent.filter(isSent);
    readable.push(...valid.map((document) => ({ name, document })));
    if (valid.length) continue;
    const refusal = sent.find(isRefused);
    if (!isMandatory.get(name)) {
      if (refusal) toConfirm.push(`${name} (recusado, não é obrigatório)`);
      continue;
    }
    const reason = !refusal ? 'NOT_SENT' : refusal.status === 'EXPIRED' ? 'EXPIRED' : 'REJECTED';
    (refusal ? refused : notSent).push(name);
    missing.push({ kind: 'DOCUMENT', label: name, reason });
  }
  if ([...isMandatory.values()].some(Boolean)) {
    if (notSent.length) add('REQUIRED_DOCUMENTS', 'Documentos obrigatórios', 'MISSING', `Falta enviar: ${listOf(notSent)}.`);
    else if (!refused.length) add('REQUIRED_DOCUMENTS', 'Documentos obrigatórios', 'OK');
  }
  if (refused.length) add('DOCUMENTS_REJECTED', 'Documentos recusados ou vencidos', 'MISSING', `Precisa enviar de novo: ${listOf(refused)}.`);

  // --- leitura automática: só indício
  const illegible: string[] = [];
  const wrongKind: string[] = [];
  const identityIssues: string[] = [];
  let kindOk = 0;
  let identityOk = false;
  for (const { name, document } of readable) {
    if (document.status === 'APPROVED') continue; // uma pessoa já conferiu
    const reading = input.readings.find((item) => item.documentId === document.id && item.fileKey === document.fileUrl);
    if (!reading || reading.status === 'SKIPPED') {
      toConfirm.push(name);
      continue;
    }
    if (reading.status !== 'DONE') {
      illegible.push(name);
      continue;
    }
    if (mayHaveNoText(name)) continue;
    if (!reading.lineCount || (reading.textQuality ?? 1) < MIN_TEXT_QUALITY) {
      illegible.push(name);
      continue;
    }
    const kinds = acceptedKinds(name);
    if (!kinds) continue; // a leitura não conhece este tipo de documento
    const detected = (reading.detectedKind || 'DESCONHECIDO') as DocKind;
    if (detected === 'DESCONHECIDO') {
      toConfirm.push(name);
    } else if (!kinds.includes(detected)) {
      wrongKind.push(`${name} (parece ser ${DOC_KIND_LABEL[detected] || 'outro documento'})`);
      continue; // comparar nome e CPF no documento errado não ajuda
    } else {
      kindOk += 1;
    }
    if (!belongsToApplicant(name)) continue;
    if (kinds.some((kind) => PERSONAL_KINDS.includes(kind))) {
      if (reading.cpfMatch === 'NO_MATCH') identityIssues.push(`CPF diferente em ${name}`);
      if (reading.nameMatch === 'NO_MATCH') identityIssues.push(`nome diferente em ${name}`);
      else if (reading.nameMatch === 'PARTIAL' && reading.cpfMatch !== 'MATCH') identityIssues.push(`nome confere só em parte em ${name}`);
      if (reading.nameMatch === 'MATCH' || reading.cpfMatch === 'MATCH') identityOk = true;
    } else if (kinds.includes('COMPROVANTE_RESIDENCIA') && reading.nameMatch === 'NO_MATCH') {
      // conta em nome do cônjuge ou do dono da casa é comum: aviso, não divergência
      toConfirm.push(`${name} (parece estar em nome de outra pessoa)`);
    }
  }
  if (illegible.length) add('DOCUMENTS_ILLEGIBLE', 'Leitura dos documentos', 'WARN', `Não deu para ler. Veja se está legível: ${listOf(illegible)}.`);
  if (wrongKind.length) add('DOCUMENT_KIND', 'Tipo dos documentos', 'WARN', `Pode ser o documento errado: ${listOf(wrongKind)}.`);
  else if (kindOk) add('DOCUMENT_KIND', 'Tipo dos documentos', 'OK');
  if (toConfirm.length) add('DOCUMENTS_TO_CONFIRM', 'Documentos para você conferir', 'WARN', `Confira: ${listOf(toConfirm)}.`);

  // --- nome e CPF
  if (!isFilled(citizen.name)) identityIssues.push('cadastro sem nome');
  if (!isValidCpf(citizen.cpf || '')) identityIssues.push('CPF do cadastro ausente ou inválido');
  if (identityIssues.length) add('IDENTITY', 'Nome e CPF', 'WARN', `Confira: ${listOf(identityIssues)}.`);
  else add('IDENTITY', 'Nome e CPF', 'OK', identityOk ? 'Conferem com o documento enviado.' : 'Conforme o cadastro. Não houve comparação com documento.');

  // --- local
  const place = locationState(input);
  if (place === 'MISSING') {
    add('LOCATION', 'Local', 'MISSING', 'Falta dizer onde é.');
    missing.push({ kind: 'LOCATION', label: 'Local do pedido', reason: 'NOT_SENT' });
  } else if (place === 'HOME_ADDRESS') {
    add('LOCATION', 'Local', 'WARN', 'O local é o endereço do cadastro. Confira se é lá mesmo.');
  } else if (place === 'ANSWERED') {
    add('LOCATION', 'Local', 'WARN', 'O cidadão respondeu onde é. Confira e marque o ponto no mapa.');
  } else if (place === 'INFORMED') {
    add('LOCATION', 'Local', 'OK');
  }

  // --- pendências (encerrado: já foram fechadas pelo motor de status)
  const closed = isTerminalStatus(protocol.status);
  const pendings = groupPendings(closed ? [] : [...input.pendings].sort((a, b) => (a.id < b.id ? -1 : 1)));
  if (pendings.waitingCitizen.length) add('PENDINGS', 'Pendências', 'MISSING', `Esperando o cidadão: ${pendingNames(pendings.waitingCitizen, now)}.`);
  if (pendings.toReview.length) add('PENDINGS_TO_REVIEW', 'Pendências para a equipe', 'WARN', `Confira e encerre: ${pendingNames(pendings.toReview, now)}.`);
  if (pendings.optional.length) add('PENDINGS_OPTIONAL', 'Pendências que não travam', 'WARN', `${pendingNames(pendings.optional, now)}.`);
  if (!pendings.waitingCitizen.length && !pendings.toReview.length && !pendings.optional.length) add('PENDINGS', 'Pendências', 'OK');

  // --- prazo
  const deadline = deadlineState(input);
  if (deadline === 'LATE') add('DEADLINE', 'Prazo', 'WARN', 'O prazo deste pedido já venceu.');
  else if (deadline === 'PAUSED') add('DEADLINE', 'Prazo', 'OK', 'Prazo parado, esperando o cidadão.');
  else if (deadline === 'ON_TIME') add('DEADLINE', 'Prazo', 'OK');

  // --- pedido repetido
  const similar = activeSimilar(input);
  if (similar.length) {
    add('POSSIBLE_DUPLICATE', 'Pedido repetido', 'WARN', `A mesma pessoa tem outro pedido aberto deste serviço: ${listOf(similar.map((item) => item.number))}.`);
  } else if (input.similarProtocols) {
    add('POSSIBLE_DUPLICATE', 'Pedido repetido', 'OK');
  }

  const status = statusFromChecks(checks);
  return { status, checks, missing, nextStep: suggestNextStep(input, status, missing, pendings), inputHash: readinessInputHash(input) };
}

/** Situação a partir das conferências: falta > divergência > pronto (avisos não contam) */
export function statusFromChecks(checks: ReadinessCheck[]): ReadinessStatus {
  if (checks.some((check) => check.result === 'MISSING')) return 'MISSING';
  if (checks.some((check) => check.result === 'WARN' && !NOTICE_CODES.has(check.code))) return 'REVIEW';
  return 'READY';
}

function activeSimilar(input: ReadinessInput): ReadinessSimilarProtocol[] {
  return (input.similarProtocols || [])
    .filter((item) => item.id !== input.protocol.id && !isTerminalStatus(item.status))
    .sort((a, b) => (a.number < b.number ? -1 : 1));
}

// ------------------------------------------------------------------ impressão da entrada

/** JSON com as chaves em ordem (a ordem em que o banco devolve não importa) */
function stableStringify(value: unknown): string {
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item ?? null)).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined && item !== null)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const sortedRows = (rows: unknown[]) => rows.map(stableStringify).sort();

/**
 * SHA-256 do que influencia o cartão. O relógio só entra como "venceu / não
 * venceu" (prazo do pedido e das pendências): o resto do tempo não muda nada.
 */
export function readinessInputHash(input: ReadinessInput): string {
  const { protocol, service, citizen, now } = input;
  // "_meta" e "_geoSource" são controle interno do sistema, não resposta do cidadão
  const answers = Object.fromEntries(Object.entries(asObject(protocol.customData)).filter(([key]) => !key.startsWith('_')));
  const currentFiles = new Map(input.documents.map((item) => [item.id, item.fileUrl]));
  const relevant = {
    version: READINESS_RULES_VERSION,
    actorRole: input.actorRole ?? 'USER',
    protocol: {
      id: protocol.id,
      status: protocol.status,
      description: protocol.description,
      answers,
      specificLocation: protocol.specificLocation,
      currentStageId: protocol.currentStageId,
    },
    service: {
      id: service.id,
      name: service.name,
      description: service.description,
      fields: sortedRows(formFields(service)),
      documents: documentRequirements(input),
    },
    citizen: { name: citizen.name, cpf: citizen.cpf },
    location: locationState(input),
    documents: sortedRows(
      input.documents.map(({ id, documentType, isRequired, status, fileName, fileUrl }) => ({ id, documentType, isRequired, status, fileName, fileUrl }))
    ),
    readings: sortedRows(
      input.readings
        .filter((item) => item.fileKey === currentFiles.get(item.documentId))
        .map(({ documentId, status, detectedKind, nameMatch, cpfMatch, textQuality, lineCount }) => ({
          documentId, status, detectedKind, nameMatch, cpfMatch, textQuality, lineCount,
        }))
    ),
    pendings: sortedRows(
      input.pendings
        .filter((item) => ACTIVE_PENDING.has(item.status))
        .map((item) => ({
          id: item.id,
          type: item.type,
          status: item.status,
          title: item.title,
          blocks: item.blocksProgress,
          citizen: dependsOnCitizen(item),
          expired: isPast(item.dueDate, now),
        }))
    ),
    stages: sortedRows((input.stages || []).map(({ id, stageName, stageOrder, status }) => ({ id, stageName, stageOrder, status }))),
    dataFields: sortedRows(
      (input.dataFields || []).map(({ fieldKey, fieldLabel, fieldValue: value, status }) => ({ fieldKey, fieldLabel, value, status }))
    ),
    deadline: deadlineState(input),
    similar: input.similarProtocols ? activeSimilar(input).map((item) => item.number) : null,
  };
  return createHash('sha256').update(stableStringify(relevant)).digest('hex');
}
