/**
 * Regras puras das respostas do pedido: como cada campo é digitado, conferido e
 * enviado. O servidor confere tudo de novo; aqui o objetivo é a pessoa saber O QUE
 * corrigir antes de enviar.
 */

import { formatValue } from '@/components/ui/modern-masked-input';
import type { AssistField, FieldValue } from './types';

export const plain = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const compact = (value: string) => value.replace(/[^A-Za-z0-9]/g, '');

/** "123.456" e "123456" são o mesmo valor */
export const sameValue = (a: unknown, b: unknown) => plain(a).replace(/ /g, '') === plain(b).replace(/ /g, '');

/** 0 é o valor inicial de campo de número: ninguém respondeu (o zero digitado chega como texto) */
export const isFilled = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== 0 && value !== false && !(typeof value === 'string' && !value.trim()) && !(Array.isArray(value) && !value.length);

interface Rules {
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  min?: number;
  max?: number;
}
const rulesOf = (field: AssistField): Rules => field.rules || field;

function isDate(field: AssistField): boolean {
  if (field.format) return field.format === 'date';
  if (field.type === 'date') return true;
  // o detalhe do serviço ainda não informa o formato: reconhece pelo título
  const title = plain(field.label);
  return ['text', 'string'].includes(field.type) && !field.options?.length && /^(data|validade|prazo judicial)\b/.test(title) && !/\bhora/.test(title);
}

/**
 * Ajusta o campo para a pessoa digitar do jeito que conhece (data dd/mm/aaaa, CPF e
 * CNPJ com pontos). A regra original fica em `rules`, usada para conferir e enviar.
 */
export function prepareFields(fields: AssistField[]): AssistField[] {
  return fields.map((field) => {
    if (field.id.toLowerCase().startsWith('citizen_')) return field;
    const { pattern, minLength, maxLength, min, max } = field;
    const next: AssistField = { ...field, rules: { pattern, minLength, maxLength, min, max } };
    const typed = { minLength: undefined, maxLength: undefined };
    if (field.options?.length) return next;
    if (field.type === 'integer') next.type = 'number';
    if (field.type === 'array' && field.items?.enum) next.type = 'select';
    if (field.mask || !['text', 'string', 'date'].includes(field.type)) return next;

    const title = plain(field.label);
    const digits = Number(/^\^\\d\{(\d+)\}\$$/.exec(pattern || '')?.[1] || (!pattern && maxLength) || 0);
    if (isDate(field)) return { ...next, ...typed, type: 'text', mask: 'date' };
    if (digits === 11 && /\bcpf\b/.test(title) && !/\bcnpj\b/.test(title)) return { ...next, ...typed, mask: 'cpf' };
    if (digits === 8 && /\bcep\b/.test(title)) return { ...next, ...typed, mask: 'cep' };
    if (/^\^\\d\{10,11\}\$$/.test(pattern || '')) return { ...next, ...typed, mask: 'phone' };
    if (digits === 14 && /\bcnpj\b/.test(title)) return { ...next, minLength: undefined, maxLength: 18, placeholder: field.placeholder || '00.000.000/0000-00' };
    return next;
  });
}

/** Do servidor (data aaaa-mm-dd) para o campo da tela */
export function toScreen(field: AssistField, value: FieldValue): FieldValue {
  const iso = field.mask === 'date' && /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return field.mask && typeof value !== 'boolean' ? formatValue(String(value), field.mask as any) : value;
}

/** dd/mm/aaaa → aaaa-mm-dd, só se a data existir */
function toIso(value: string): string | null {
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  if (!br) return null;
  const iso = `${br[3]}-${br[2]}-${br[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function matches(pattern: string | undefined, value: string): boolean {
  if (!pattern) return true;
  try {
    return new RegExp(pattern).test(value);
  } catch {
    return true; // regra ilegível: quem confere é o servidor
  }
}

/** O valor como o servidor espera. undefined = sem resposta, não vai no pedido */
export function toServer(field: AssistField, value: any): any {
  if (value === false) return false;
  if (!isFilled(value)) return undefined;
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (field.mask === 'date') return toIso(text) ?? text;
  const { pattern, maxLength } = rulesOf(field);
  const fits = (option: string) => matches(pattern, option) && !(maxLength && option.length > maxLength);
  return [text, compact(text), compact(text).toUpperCase(), formatValue(text, 'cnpj')].find(fits) ?? text;
}

/** O que falta ou está errado nesta resposta, em frase; null = tudo certo */
export function fieldProblem(field: AssistField, value: any): string | null {
  if (!isFilled(value)) return field.required ? `Falta preencher: ${field.label}` : null;
  if (typeof value === 'boolean' || Array.isArray(value)) return null;
  const sent = String(toServer(field, value));
  if (field.mask === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(sent) ? null : `Confira a data: ${field.label}`;
  const { pattern, minLength, maxLength, min, max } = rulesOf(field);
  if (field.type === 'number') {
    const number = Number(sent);
    if (!Number.isFinite(number)) return `Escreva só o número: ${field.label}`;
    if (min !== undefined && min !== null && number < min) return `${field.label}: o menor valor aceito é ${min}`;
    if (max !== undefined && max !== null && number > max) return `${field.label}: o maior valor aceito é ${max}`;
    return null;
  }
  if (!matches(pattern, sent)) return `Confira se está completo: ${field.label}`;
  if (minLength && sent.length < minLength) return `Escreva um pouco mais: ${field.label}`;
  if (maxLength && sent.length > maxLength) return `Texto longo demais: ${field.label}`;
  return null;
}

/** Para ler na tela de conferir */
export function showValue(field: AssistField, value: any): string {
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (Array.isArray(value)) return value.join(', ');
  const text = String(value ?? '');
  return /\bcnpj\b/.test(plain(field.label)) && /^\d{14}$/.test(text) ? formatValue(text, 'cnpj') : text;
}

/** Denúncia que pode ser anônima: sem ficha, sem assistente e sem gravação (mesma regra do servidor) */
export function allowsAnonymous(service: { name?: string | null; moduleType?: string | null }, fields: AssistField[]): boolean {
  return [service.name, service.moduleType, ...fields.flatMap((field) => [field.id, field.label])].some((text) => plain(text).includes('anonim'));
}

// ------------------------------------------------------------ foto que responde

const READABLE: Array<[RegExp, RegExp]> = [
  [/\bcnpj\b/, /\b(cnpj|razao social|nome fantasia|atividade|cnae)\b/],
  [/\bcertidao de nascimento\b/, /\b(nome|nascimento|filiacao)\b/],
  [/\b(comprovante de (residencia|endereco)|conta de (luz|agua))\b/, /\b(endereco|cep|bairro|rua|logradouro)\b/],
  [/\b(identidade|rg|cin|cnh|cpf|carteira de motorista)\b/, /\b(nome|cpf|rg|nascimento|cnh)\b/],
];

/** A foto deste documento pode preencher alguma pergunta? Então ela vem antes. */
export function photoAnswersFields(documentName: string, fields: AssistField[]): boolean {
  const name = plain(documentName);
  const asks = READABLE.find(([document]) => document.test(name))?.[1];
  if (!asks) return false;
  const aboutOther = name.includes('responsavel');
  return fields.some((field) => !field.options?.length && asks.test(plain(field.label)) && (!aboutOther || plain(field.label).includes('responsavel')));
}
