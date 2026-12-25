/**
 * Liga o que foi lido no documento aos campos do serviço
 * (docs/produto/PLANO-PEDIDO-PRONTO.md, 5.2). Regras puras, sem banco e sem log.
 *
 * Cada campo pede um dado (CPF, nome, CEP...) DE ALGUÉM ("do aluno", "do
 * responsável"). A sugestão só sai quando o dado e a pessoa são os mesmos do
 * documento. O que sobra no título depois de tirar o dado e as palavras de
 * ligação é a pessoa: "Nome do Evento" sobra "evento", e nenhum documento é dele.
 */

import { formProperties, normalizeText } from '../apps/app-intelligence.service';
import { normalizeFormSchema } from '../../utils/form-schema-normalize';
import { DocumentExtraction, ExtractedKey } from '../doc-reading/extract';
import { FieldSuggestion } from './types';

export interface DocumentSuggestionInput {
  formSchema: unknown;
  extraction: DocumentExtraction;
  /** documento como o serviço pede: "Documento de identidade (RG, CIN ou CNH) — do responsável" */
  documentLabel?: string | null;
  /** o serviço pede o local do problema/obra: endereço solto não é o da casa */
  asksSpecificLocation?: boolean;
}

/** Título → dado. A ordem importa: do mais específico para o mais solto */
const DATA_PHRASES: Array<[ExtractedKey, string[]]> = [
  ['cnpj', ['numero do cnpj', 'cnpj']],
  ['legalName', ['razao social', 'nome empresarial', 'nome da empresa']],
  ['tradeName', ['nome fantasia', 'nome de fantasia']],
  ['activity', ['atividade economica principal', 'atividade principal', 'ramo de atividade', 'cnae principal', 'cnae']],
  ['cnhNumber', ['numero de registro da cnh', 'numero do registro da cnh', 'registro da cnh', 'numero da cnh', 'cnh']],
  ['cpf', ['numero do cpf', 'cpf']],
  ['rg', ['numero do rg', 'numero da identidade', 'registro geral', 'rg']],
  ['birthDate', ['data de nascimento', 'data do nascimento', 'data nascimento', 'nascimento']],
  ['cep', ['cep']],
  ['address', ['endereco']],
  ['street', ['logradouro', 'nome da rua', 'rua']],
  ['neighborhood', ['nome do bairro', 'bairro']],
  ['houseNumber', ['numero da casa', 'numero']],
  ['parents', ['filiacao', 'nome dos pais']],
  ['motherName', ['nome completo da mae', 'nome da mae']],
  ['fatherName', ['nome completo do pai', 'nome do pai']],
  ['name', ['nome completo', 'nome']],
];

const COMPANY_KEYS = new Set<ExtractedKey>(['cnpj', 'legalName', 'tradeName', 'activity']);
const ADDRESS_KEYS = new Set<ExtractedKey>(['cep', 'address', 'street', 'neighborhood', 'houseNumber']);
const PARENT_KEYS = new Set<ExtractedKey>(['motherName', 'fatherName', 'parents']);
const LINK_WORDS = ['a', 'o', 'as', 'os', 'da', 'de', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'seu', 'sua'];
const FILLERS = new Set([...LINK_WORDS, 'completo', 'completa', 'civil', 'opcional', 'se', 'tiver', 'houver', 'aplicavel']);
const COMPANY_FILLERS = new Set(['empresa', 'estabelecimento', 'negocio', 'possuir', 'ja', 'formalizado', 'constituida', 'cnae', 'mei', 'numero']);
const HOME_WORDS = new Set(['residencial', 'residencia', 'casa', 'moradia', 'atual', 'atualizado']);

const CHILD_WORDS = new Set(['crianca', 'aluno', 'aluna', 'menor', 'filho', 'filha', 'bebe', 'dependente', 'estudante']);
const CHILD = 'crianca';

/** "do(a) aluno(a)" → "crianca"; "do evento" → "evento"; nada = quem pede */
function subjectOf(words: string[]): string {
  const rest = words.filter((word) => word && !FILLERS.has(word));
  // "aluno(a)" vira "aluno a": o "a" já saiu nas palavras de ligação
  if (rest.length === 1 && CHILD_WORDS.has(rest[0])) return CHILD;
  return rest.join(' ');
}

interface FieldMeaning {
  key: ExtractedKey;
  subject: string;
  home: boolean;
}

/** Que dado o campo pede e de quem */
export function meaningOfTitle(title: string): FieldMeaning | null {
  const text = ` ${normalizeText(title)} `;
  for (const [key, phrases] of DATA_PHRASES) {
    const phrase = phrases.find((item) => text.includes(` ${item} `));
    if (!phrase) continue;
    let words = text.replace(` ${phrase} `, '  ').split(' ').filter(Boolean);
    if (COMPANY_KEYS.has(key)) words = words.filter((word) => !COMPANY_FILLERS.has(word));
    const home = ADDRESS_KEYS.has(key) && words.some((word) => HOME_WORDS.has(word));
    if (ADDRESS_KEYS.has(key)) words = words.filter((word) => !HOME_WORDS.has(word));
    return { key, subject: subjectOf(words), home };
  }
  return null;
}

/** Palavras que dizem qual é o documento, e não de quem ele é */
const DOCUMENT_WORDS = new Set(
  (
    'documento documentos identidade nacional carteira motorista cnh rg cin cpf ou certidao nascimento comprovante residencia endereco moradia ' +
    'cartao cnpj copia foto frente verso digital registro geral cadastro recente conta luz agua energia telefone oficial com ' +
    'dentro validade valida categoria b c d ou superior'
  ).split(' ')
);

/** De quem é o documento, pelo nome com que ele foi pedido ("" = de quem pede) */
export function subjectOfDocument(label: string | null | undefined): string {
  return subjectOf(normalizeText(String(label || '').replace(/[—–()]/g, ' ')).split(' ').filter((word) => !DOCUMENT_WORDS.has(word)));
}

const SKIP_TYPES = new Set(['boolean', 'checkbox', 'select', 'radio', 'multiselect', 'array', 'object', 'file', 'email', 'phone', 'tel']);

/** Valor no formato que o campo aceita; não coube = sem sugestão */
function fitValue(key: ExtractedKey, value: string, prop: any): string | number | null {
  const type = String(prop?.type || 'string');
  const isDateField = prop?.format === 'date' || type === 'date';
  if (key === 'birthDate') {
    if (isDateField) return value;
    if (type !== 'string' && type !== 'text') return null;
    value = value.split('-').reverse().join('/');
  } else if (isDateField || (prop?.format && prop.format !== key)) return null;
  if (type === 'number' || type === 'integer') return key === 'houseNumber' && /^\d+$/.test(value) ? Number(value) : null;

  const plain = ['cpf', 'cnpj', 'cep', 'rg'].includes(key) ? value.replace(/[^A-Za-z0-9]/g, '') : value;
  for (const option of [...new Set([value, plain])]) {
    const max = Number(prop?.maxLength ?? prop?.validation?.maxLength);
    const min = Number(prop?.minLength ?? prop?.validation?.minLength);
    if (max > 0 && option.length > max) continue;
    if (min > 0 && option.length < min) continue;
    const pattern = prop?.pattern ?? prop?.validation?.pattern;
    if (typeof pattern === 'string' && pattern) {
      try {
        if (!new RegExp(pattern).test(option)) continue;
      } catch {
        continue; // regra do campo ilegível: não arrisca
      }
    }
    return option;
  }
  return null;
}

export function suggestFromDocument(input: DocumentSuggestionInput): FieldSuggestion[] {
  const { extraction } = input;
  if (!extraction.holder || !Object.keys(extraction.fields).length) return [];
  const schema = normalizeFormSchema(input.formSchema);
  const listed = new Map<string, any>((Array.isArray(schema?.fields) ? schema.fields : []).map((field: any) => [field?.id, field]));

  let docSubject = extraction.holder === 'COMPANY' ? '' : subjectOfDocument(input.documentLabel);
  if (extraction.holder === 'CHILD' && !docSubject) docSubject = CHILD;

  const fields = formProperties(schema).flatMap((prop) => {
    const meaning = meaningOfTitle(prop.title);
    const raw = { ...(listed.get(prop.id) || {}), ...(schema.properties?.[prop.id] || {}) };
    return meaning ? [{ id: prop.id, listedType: listed.get(prop.id)?.type, raw, ...meaning }] : [];
  });

  // formulário com dados de outra pessoa e documento sem dizer de quem é: não dá para saber
  const mentionsOther = fields.some(
    (field) => field.subject && (['cpf', 'rg', 'birthDate', 'cnhNumber'].includes(field.key) || (field.key === 'name' && field.subject === CHILD))
  );
  if (extraction.holder === 'PERSON' && !docSubject && mentionsOther) return [];

  const suggestions: FieldSuggestion[] = [];
  for (const field of fields) {
    const extracted = extraction.fields[field.key];
    if (!extracted) continue;
    // "Nome da mãe" sem dizer de quem: na certidão da criança é a mãe dela
    const parentOfChild = PARENT_KEYS.has(field.key) && !field.subject && docSubject === CHILD;
    if (field.subject !== docSubject && !parentOfChild) continue;
    if (field.raw.enum || field.raw.options?.length || SKIP_TYPES.has(field.raw.type) || SKIP_TYPES.has(field.listedType)) continue;
    // dois campos iguais: não há como saber qual
    if (fields.filter((other) => other.key === field.key && other.subject === field.subject).length > 1) continue;
    const isAddress = ADDRESS_KEYS.has(field.key);
    if (isAddress && input.asksSpecificLocation && !field.home) continue;
    const value = fitValue(field.key, extracted.value, field.raw);
    if (value === null) continue;
    suggestions.push({
      fieldId: field.id,
      value,
      origin: 'DOCUMENT',
      // "Endereço" solto pode ser outro lugar: a pessoa confere
      confidence: isAddress && !field.home ? 'LOW' : extracted.confidence,
    });
  }
  return suggestions;
}
