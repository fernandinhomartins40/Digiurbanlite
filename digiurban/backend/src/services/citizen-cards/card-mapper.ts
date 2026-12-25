/**
 * Liga a ficha aos campos do serviço pelo TÍTULO do campo. Regra pura, sem IA.
 *
 * Na dúvida, não liga: o título (sem as palavras de ligação) precisa ser IGUAL
 * a um dos nomes conhecidos. "Endereço" sozinho é da pessoa, não do imóvel;
 * "Nome Fantasia Desejado" e "Endereço Comercial Atualizado" pedem dado novo.
 */

import { containsPhrase, formProperties, normalizeText } from '../apps/app-intelligence.service';
import { normalizeFormSchema } from '../../utils/form-schema-normalize';
import type { FieldSuggestion } from '../assist/types';
import { CARD_KINDS, CardData, CardKind, parseCardField } from './card-schemas';

export interface CardService {
  name?: string | null;
  moduleType?: string | null;
  formSchema?: unknown;
}

/** Títulos aceitos, já limpos por cleanTitle() */
const TITLES: Record<CardKind, Record<string, string[]>> = {
  IMOVEL: {
    endereco: ['endereco imovel', 'endereco terreno'],
    bairro: ['bairro imovel', 'bairro terreno'],
    cep: ['cep imovel', 'cep terreno'],
    inscricaoImobiliaria: ['inscricao imobiliaria', 'inscricao imobiliaria imovel', 'inscricao imobiliaria iptu', 'inscricao iptu'],
    areaTerreno: ['area terreno', 'area total terreno'],
    areaConstruida: ['area construida', 'area construida imovel', 'area total construida'],
  },
  VEICULO: {
    placa: ['placa', 'placa veiculo', 'placa carro', 'placa moto', 'placa motocicleta'],
    marcaModelo: ['marca modelo', 'marca modelo veiculo', 'marca modelo carro', 'marca modelo moto', 'marca modelo motocicleta'],
  },
  NEGOCIO: {
    cnpj: ['cnpj', 'cnpj empresa', 'cnpj estabelecimento', 'cnpj negocio'],
    razaoSocial: ['razao social', 'razao social empresa', 'razao social estabelecimento'],
    nomeFantasia: ['nome fantasia', 'nome fantasia empresa', 'nome fantasia estabelecimento'],
    ramo: ['ramo atividade', 'ramo atividade empresa', 'ramo atividade estabelecimento', 'ramo negocio'],
    endereco: ['endereco empresa', 'endereco estabelecimento', 'endereco negocio', 'endereco comercial'],
  },
};

const AREA_KEYS = new Set(['areaTerreno', 'areaConstruida']);
const FILLER = new Set(['o', 'a', 'de', 'do', 'da', 'e', 'seu', 'sua', 'numero', 'completo', 'completa']);

/** Observações entre parênteses que não mudam de quem ou do que é o dado */
const HARMLESS_NOTES = new Set([
  'opcional', 'obrigatorio', 'm', 'm2', 'iptu', 'se possuir', 'se tiver', 'se houver', 'se aplicavel', 'se empresa',
  'se pessoa juridica', 'se ja constituida', 'se ja formalizado', 'se diferente do cadastro', 'apenas numeros', 'somente numeros', 'so numeros',
]);

/** Serviço que fala de outra pessoa: a ficha é de quem pede, então não entra */
const ABOUT_OTHERS = ['denuncia', 'reclamacao', 'ouvidoria', 'ocorrencia', 'abandonad'];
/** Formulário com outra empresa no meio: "CNPJ" sozinho pode ser o dela */
const OTHER_COMPANY = ['empregador', 'contratad', 'contratante', 'reclamad', 'denunciad'];

function cleanTitle(title: string): string {
  const withoutNotes = title.replace(/\(([^)]*)\)/g, (whole, note) => (HARMLESS_NOTES.has(normalizeText(note)) ? ' ' : whole));
  return normalizeText(withoutNotes)
    .split(' ')
    .filter((word) => !FILLER.has(word))
    .join(' ');
}

/** Denúncia, reclamação ou formulário que permite ficar anônimo: não oferece nem grava ficha */
export function serviceAcceptsCards(service: CardService): boolean {
  const names = [normalizeText(service.name), normalizeText(service.moduleType)];
  if (names.some((name) => ABOUT_OTHERS.some((word) => containsPhrase(name, word)))) return false;
  if (names.some((name) => containsPhrase(name, 'anonim'))) return false;
  return !formProperties(service.formSchema).some(
    (prop) => containsPhrase(normalizeText(prop.title), 'anonim') || containsPhrase(normalizeText(prop.id), 'anonim')
  );
}

interface FormField {
  id: string;
  title: string;
  spec: { type?: string; format?: string; enum?: unknown[]; pattern?: string; maxLength?: number };
}

/** Dado da ficha → campo do formulário. Dois campos para o mesmo dado = dúvida = nenhum. */
function mapKind(kind: CardKind, service: CardService): Map<string, FormField> {
  const schema = normalizeFormSchema(service.formSchema);
  const fields: FormField[] = formProperties(schema).map((prop) => ({ id: prop.id, title: prop.title, spec: schema.properties?.[prop.id] || {} }));
  const mapped = new Map<string, FormField>();
  if (kind === 'NEGOCIO' && fields.some((field) => OTHER_COMPANY.some((word) => containsPhrase(normalizeText(field.title), word)))) return mapped;

  for (const [key, titles] of Object.entries(TITLES[kind])) {
    const matches = fields.filter((field) => {
      if (field.spec.type === 'boolean' || field.spec.type === 'array' || field.spec.type === 'object' || field.spec.format === 'date') return false;
      if (AREA_KEYS.has(key) && !/m[²2](?![a-z0-9])/i.test(field.title)) return false; // sem unidade pode ser hectare
      return titles.includes(cleanTitle(field.title));
    });
    if (matches.length === 1) mapped.set(key, matches[0]);
  }
  return mapped;
}

/** Tipos de ficha que ajudam neste serviço */
export function cardKindsForService(service: CardService): CardKind[] {
  if (!serviceAcceptsCards(service)) return [];
  return CARD_KINDS.filter((kind) => mapKind(kind, service).size > 0);
}

const formatted: Record<string, (value: string) => string> = {
  cnpj: (value) => value.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5'),
  cep: (value) => value.replace(/^(\d{5})(\d{3})$/, '$1-$2'),
};

function fits(value: string, spec: FormField['spec']): boolean {
  if (spec.maxLength && value.length > spec.maxLength) return false;
  if (!spec.pattern) return true;
  try {
    return new RegExp(spec.pattern).test(value);
  } catch {
    return false;
  }
}

/** O valor no jeito que o campo aceita, ou undefined se não couber */
function valueFor(key: string, value: string | number, spec: FormField['spec']): string | number | undefined {
  if (Array.isArray(spec.enum)) {
    const wanted = normalizeText(value);
    const option = spec.enum.find((item) => typeof item === 'string' && normalizeText(item) === wanted);
    return option as string | undefined;
  }
  if (spec.type === 'number' || spec.type === 'integer') {
    if (typeof value !== 'number') return undefined;
    return spec.type === 'integer' && !Number.isInteger(value) ? undefined : value;
  }
  const plain = typeof value === 'number' ? String(value).replace('.', ',') : value;
  return [formatted[key]?.(plain) ?? plain, plain].find((candidate) => fits(candidate, spec));
}

/** Ficha → sugestões para os campos do serviço. Ficha por confirmar sai com confiança baixa. */
export function suggestionsFromCard(
  card: { kind: CardKind; data: CardData; needsConfirmation: boolean },
  service: CardService
): FieldSuggestion[] {
  if (!serviceAcceptsCards(service)) return [];
  const suggestions: FieldSuggestion[] = [];
  for (const [key, field] of mapKind(card.kind, service)) {
    const stored = card.data[key];
    if (stored === undefined) continue;
    const value = valueFor(key, stored, field.spec);
    if (value !== undefined) {
      suggestions.push({ fieldId: field.id, value, origin: 'CARD', confidence: card.needsConfirmation ? 'LOW' : 'HIGH' });
    }
  }
  return suggestions;
}

/** O que identifica cada ficha: sem isso não vale a pena guardar */
export const CARD_ANCHORS: Record<CardKind, string[]> = {
  IMOVEL: ['inscricaoImobiliaria', 'endereco'],
  VEICULO: ['placa'],
  NEGOCIO: ['cnpj', 'razaoSocial', 'nomeFantasia'],
};

/** Caminho de volta: do pedido preenchido, as fichas que a pessoa pode querer guardar */
export function cardDraftsFromForm(service: CardService, formData: unknown): Array<{ kind: CardKind; data: CardData }> {
  if (!formData || typeof formData !== 'object' || !serviceAcceptsCards(service)) return [];
  const values = formData as Record<string, unknown>;
  const drafts: Array<{ kind: CardKind; data: CardData }> = [];
  for (const kind of CARD_KINDS) {
    const data: CardData = {};
    for (const [key, field] of mapKind(kind, service)) {
      let value = values[field.id];
      if (AREA_KEYS.has(key) && typeof value === 'string' && /^\s*\d+(,\d+|\.\d{1,2})?\s*$/.test(value)) value = Number(value.replace(',', '.'));
      const parsed = parseCardField(kind, key, value);
      if (parsed !== undefined) data[key] = parsed;
    }
    if (CARD_ANCHORS[kind].some((key) => data[key] !== undefined)) drafts.push({ kind, data });
  }
  return drafts;
}
