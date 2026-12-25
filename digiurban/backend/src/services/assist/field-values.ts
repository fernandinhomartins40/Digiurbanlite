/**
 * Campos do pedido: lista, conferência de valor e junção das sugestões
 * (docs/produto/PLANO-PEDIDO-PRONTO.md, 5.1). Regras puras, sem banco e sem log.
 *
 * Valor que não cabe no campo é descartado: melhor não sugerir do que sugerir errado.
 */

import { normalizeText } from '../apps/app-intelligence.service';
import { normalizeFormSchema } from '../../utils/form-schema-normalize';
import { isValidCnpj, isValidCpf } from '../ai-protection/core/patterns';
import type { FieldSuggestion, SuggestionOrigin } from './types';

export interface FormField {
  id: string;
  title: string;
  required: boolean;
  /** definição completa do campo (lista `fields` + `properties`) */
  spec: any;
}

/** Campos próprios do serviço. Os do cadastro (`citizen_*`) a tela já preenche. */
export function formFieldsOf(formSchema: unknown): FormField[] {
  const schema = normalizeFormSchema(formSchema);
  if (!schema || typeof schema !== 'object') return [];
  const listed = new Map<string, any>((Array.isArray(schema.fields) ? schema.fields : []).map((field: any) => [field?.id, field]));
  const required = new Set<string>(schema.required || []);
  return Object.entries((schema.properties || {}) as Record<string, any>)
    .filter(([id, prop]) => id && id !== '_meta' && !id.startsWith('citizen_') && prop && typeof prop === 'object')
    .map(([id, prop]) => {
      const field = listed.get(id) || {};
      return { id, title: String(prop.title || field.label || id), required: required.has(id), spec: { ...field, ...prop, listedType: field.type } };
    });
}

const typesOf = (spec: any): string[] => [spec?.type, spec?.listedType].map((type) => String(type || ''));
const hasType = (spec: any, ...types: string[]) => typesOf(spec).some((type) => types.includes(type));

export function optionsOf(spec: any): Array<{ value: string | number | boolean; label: string }> {
  const list = [spec?.enum, spec?.options].find((item) => Array.isArray(item) && item.length) || [];
  return list.flatMap((item: any, index: number) => {
    const value = item && typeof item === 'object' ? item.value ?? item.label : item;
    if (!['string', 'number', 'boolean'].includes(typeof value) || value === '') return [];
    const label = item && typeof item === 'object' ? item.label ?? value : spec?.enumNames?.[index] ?? value;
    return [{ value, label: String(label) }];
  });
}

/** Lista de várias escolhas, arquivo e estrutura não recebem sugestão */
export const acceptsSuggestion = (spec: any): boolean => !hasType(spec, 'array', 'object', 'file', 'multiselect') && !spec?.readOnly;
export const isDateField = (spec: any): boolean => spec?.format === 'date' || spec?.widget === 'date' || hasType(spec, 'date');
export const isNumberField = (spec: any): boolean => hasType(spec, 'number', 'integer');
export const isBooleanField = (spec: any): boolean => hasType(spec, 'boolean', 'checkbox');
export const isPlainText = (spec: any): boolean =>
  acceptsSuggestion(spec) && !optionsOf(spec).length && !isDateField(spec) && !isNumberField(spec) && !isBooleanField(spec) && !spec?.format;

/** dd/mm/aaaa ou aaaa-mm-dd → aaaa-mm-dd, só se a data existir */
export function toIsoDate(value: string): string | null {
  const br = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  const iso = br ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}` : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

const limit = (spec: any, name: string): number | undefined => {
  const value = spec?.[name] ?? spec?.validation?.[name];
  return value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? undefined : Number(value);
};

function numberOf(value: unknown, spec: any): number | null {
  const text = typeof value === 'string' ? value.trim() : value;
  const number = typeof text === 'number' ? text : typeof text === 'string' && /^-?\d+(?:[.,]\d{1,2})?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
  if (!Number.isFinite(number)) return null;
  if (hasType(spec, 'integer') && !Number.isInteger(number)) return null;
  const min = limit(spec, 'minimum') ?? limit(spec, 'min');
  const max = limit(spec, 'maximum') ?? limit(spec, 'max');
  const above = limit(spec, 'exclusiveMinimum');
  const below = limit(spec, 'exclusiveMaximum');
  if ((min !== undefined && number < min) || (max !== undefined && number > max)) return null;
  if ((above !== undefined && number <= above) || (below !== undefined && number >= below)) return null;
  return number;
}

const compact = (value: string) => value.replace(/[^A-Za-z0-9]/g, '');

/** O título pede um número de documento? Então ele precisa ser possível. */
function documentIsValid(title: string, value: string): boolean {
  const words = ` ${normalizeText(title)} `;
  const asks = (word: string) => words.includes(` ${word} `);
  if (asks('cpf') || asks('cnpj')) return (asks('cpf') && isValidCpf(value)) || (asks('cnpj') && isValidCnpj(value));
  if (asks('cep')) return /^\d{8}$/.test(compact(value));
  if (words.startsWith(' placa ') && !asks('rua')) return /^[A-Za-z]{3}\d[A-Za-z0-9]\d{2}$/.test(compact(value));
  return true;
}

function textOf(value: string, field: FormField): string | null {
  const { spec } = field;
  const text = value.trim();
  if (!text || !documentIsValid(field.title, text)) return null;
  if (spec.format === 'email' || hasType(spec, 'email')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return null;
  } else if (spec.format === 'time') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return null;
  } else if (spec.format === 'date-time') return null;

  const isDocument = /\b(?:cpf|cnpj|cep|placa)\b/.test(normalizeText(field.title));
  const min = limit(spec, 'minLength');
  const max = limit(spec, 'maxLength');
  const pattern = spec.pattern ?? spec.validation?.pattern;
  for (const option of isDocument ? [text, compact(text)] : [text]) {
    if ((max && option.length > max) || (min && option.length < min)) continue;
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

/** O valor no formato que o campo aceita, ou null */
export function fitFieldValue(field: FormField, value: unknown): string | number | boolean | null {
  const { spec } = field;
  if (!acceptsSuggestion(spec) || !['string', 'number', 'boolean'].includes(typeof value)) return null;

  const options = optionsOf(spec);
  if (options.length) {
    const wanted = normalizeText(value);
    if (!wanted) return null;
    return (options.find((o) => o.value === value) ?? options.find((o) => normalizeText(o.value) === wanted || normalizeText(o.label) === wanted))?.value ?? null;
  }
  if (isBooleanField(spec)) {
    if (typeof value === 'boolean') return value;
    const answer = normalizeText(value);
    return answer === 'sim' || answer === 'true' ? true : answer === 'nao' || answer === 'false' ? false : null;
  }
  if (isNumberField(spec)) return typeof value === 'boolean' ? null : numberOf(value, spec);
  if (typeof value === 'boolean') return null;
  if (isDateField(spec)) return toIsoDate(String(value).trim());
  return textOf(String(value), field);
}

export interface SuggestedField {
  fieldId: string;
  title: string;
  /** valores diferentes para o mesmo campo: a pessoa escolhe */
  conflict: boolean;
  /** na ordem: ficha, cadastro, documento, texto */
  suggestions: FieldSuggestion[];
}

const ORDER: Record<SuggestionOrigin, number> = { CARD: 0, PROFILE: 1, DOCUMENT: 2, TEXT: 3 };

/** "123.456" e "123456" são o mesmo valor; maiúscula e acento não contam */
const sameValue = (a: unknown, b: unknown) => normalizeText(a).replace(/ /g, '') === normalizeText(b).replace(/ /g, '');

/** Confere e junta as sugestões. O que a pessoa já preencheu (`filled`) não recebe sugestão. */
export function mergeSuggestions(fields: FormField[], suggestions: FieldSuggestion[], filled: ReadonlySet<string>): SuggestedField[] {
  const ordered = [...suggestions].sort((a, b) => ORDER[a.origin] - ORDER[b.origin]);
  return fields.flatMap((field) => {
    if (filled.has(field.id)) return [];
    const kept: FieldSuggestion[] = [];
    for (const item of ordered) {
      if (item.fieldId !== field.id) continue;
      const value = fitFieldValue(field, item.value);
      if (value === null) continue;
      const same = kept.find((other) => sameValue(other.value, value));
      if (!same) kept.push({ fieldId: field.id, value, origin: item.origin, confidence: item.confidence });
      else if (item.confidence === 'HIGH') same.confidence = 'HIGH';
    }
    return kept.length ? [{ fieldId: field.id, title: field.title, conflict: kept.length > 1, suggestions: kept }] : [];
  });
}
