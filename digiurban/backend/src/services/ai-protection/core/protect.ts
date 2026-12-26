/**
 * Decide e transforma o que pode ir para a IA.
 * Qualquer falha lança ProtectionError e quem chama segue sem IA.
 */
import { EntityKind, FieldRule, KnownValue, ProtectField, ProtectInput, Protected, ProtectionError, ProtectionLevel } from './types';
import { Masker, fold, sanitize } from './text';
import { buildKnownMatcher, KnownMatcher } from './known-values';
import { maskAddresses, maskDocuments } from './patterns';
import { maskProbableNames } from './names';
import { blurAges, fieldWords, isAgeField, parseAmount, parseDay, toRange } from './ranges';
import { ENTITY_KINDS, neutralizeCodes, restoreCodes, restoreCodesDeep } from './validate';
import { isVocabulary } from './vocabulary';

export interface PurposeDefinition {
  level: ProtectionLevel;
  /** aceita texto livre (filtrado) */
  allowsText: boolean;
  /** limite do texto, em caracteres */
  maxTextChars: number;
  maxFields: number;
  /** soma dos valores dos campos, em caracteres */
  maxFieldChars: number;
  /** dados que identificam indiretamente, por chamada */
  maxQuasi: number;
}

export interface ProtectorOptions {
  purposes: Readonly<Record<string, PurposeDefinition>>;
  /** só para teste */
  now?: () => Date;
}

/** Acima disso, um campo liberado é tratado como texto livre. */
const LONG_FIELD = 160;
const MAX_KNOWN = 500;
const MAX_KNOWN_CHARS = 500;
const RULES: readonly FieldRule[] = ['BLOCK', 'CODE', 'RANGE', 'ALLOW'];

const QUASI_WORDS = /\b(?:idade|nascimento|nasc|bairro|profissao|ocupacao|escolaridade|sexo|genero|estado civil|naturalidade|nacionalidade|faixa etaria|quantos anos|distrito|localidade|comunidade|setor|povoado|vila|loteamento)\b/;

export function createProtector(options: ProtectorOptions): (input: ProtectInput) => Protected {
  const now = options.now ?? (() => new Date());
  return function protect(input: ProtectInput): Protected {
    try {
      return run(input, options.purposes, now());
    } catch (error) {
      if (error instanceof ProtectionError) throw error;
      // sem a causa: ela poderia carregar o conteúdo
      throw new ProtectionError('INTERNAL', 'Falha ao proteger o conteúdo.');
    }
  };
}

function run(input: ProtectInput, purposes: ProtectorOptions['purposes'], now: Date): Protected {
  const purpose = input && typeof input.purpose === 'string' && Object.prototype.hasOwnProperty.call(purposes, input.purpose)
    ? purposes[input.purpose]
    : undefined;
  if (!purpose) throw new ProtectionError('UNKNOWN_PURPOSE', 'Finalidade não registrada.');

  if (input.text !== undefined && input.text !== null && typeof input.text !== 'string') {
    throw new ProtectionError('INTERNAL', 'Texto em formato inválido.');
  }
  const rawText = input.text ?? '';
  const fields = input.fields ?? [];
  const given = input.known ?? [];
  if (!Array.isArray(fields) || !Array.isArray(given)) throw new ProtectionError('INTERNAL', 'Campos em formato inválido.');
  if (rawText.trim() && !purpose.allowsText) throw new ProtectionError('TEXT_NOT_ALLOWED', 'Esta finalidade não aceita texto livre.');
  if (rawText.length > purpose.maxTextChars) throw new ProtectionError('TOO_LONG', 'Texto maior que o limite da finalidade.');
  if (fields.length > purpose.maxFields || given.length > MAX_KNOWN) throw new ProtectionError('TOO_LONG', 'Campos demais para a finalidade.');

  const known: KnownValue[] = [];
  for (const item of given) {
    if (!item || item.value === null || item.value === undefined || item.value === '') continue;
    if (!ENTITY_KINDS.includes(item.kind)) throw new ProtectionError('INTERNAL', 'Tipo de valor conhecido inválido.');
    if (String(item.value).length > MAX_KNOWN_CHARS) throw new ProtectionError('TOO_LONG', 'Valor conhecido grande demais.');
    known.push({ value: String(item.value), kind: item.kind });
  }

  const report: Protected['report'] = { fields: [], masked: {}, blocked: [] };
  const allowed: Array<{ field: ProtectField; rule: Exclude<FieldRule, 'BLOCK'> }> = [];
  let quasi = 0;
  for (const field of fields) {
    if (!field || typeof field.key !== 'string') throw new ProtectionError('INTERNAL', 'Campo em formato inválido.');
    // campo declarado também é valor conhecido: não pode reaparecer no texto
    known.push(...knownFromField(field, rawText));
    if (!RULES.includes(field.rule) || field.rule === 'BLOCK') {
      report.blocked.push(field.key);
      continue;
    }
    if (field.rule !== 'CODE' && !isEmpty(field.value) && (field.quasi || QUASI_WORDS.test(fieldWords(field.key, labelOf(field))))) quasi += 1;
    allowed.push({ field, rule: field.rule });
  }
  if (quasi > purpose.maxQuasi) {
    throw new ProtectionError('TOO_MANY_QUASI', 'Dados demais que, juntos, podem identificar a pessoa.');
  }

  const matcher = buildKnownMatcher(known);
  const safeText = rawText.trim() ? neutralizeCodes(sanitize(rawText)) : '';
  const readable = allowed.filter((item) => item.rule === 'ALLOW').flatMap(({ field }) => (scalars(field.value) ?? []).map((part) => sanitize(part)));
  const masker = new Masker(matcher.identity([...readable, safeText]).keyOf);
  const lines: string[] = [];
  let size = 0;
  for (const { field, rule } of allowed) {
    const value = purpose.level === 1 ? (isEmpty(field.value) ? 'falta' : 'disponível') : fieldValue(field, rule, purpose, masker, now);
    if (value === null) {
      report.blocked.push(field.key);
      continue;
    }
    size += value.length;
    if (size > purpose.maxFieldChars) throw new ProtectionError('TOO_LONG', 'Campos maiores que o limite da finalidade.');
    const label = oneLine(neutralizeCodes(sanitize(labelOf(field)))).slice(0, 120);
    lines.push(filter(`${label}: ${value}`, matcher, masker, false));
    report.fields.push({ key: field.key, rule });
  }

  const text = safeText ? filter(safeText, matcher, masker, true) : '';
  const body = lines.length && text ? `${lines.join('\n')}\n\nTexto:\n${text}` : lines.join('\n') || text;
  const payload = masker.render(body);
  report.masked = masker.masked;
  const values: ReadonlyMap<string, string> = masker.valueOfCode;

  return {
    payload,
    report,
    restore: (answer: string) => restoreCodes(String(answer ?? ''), values),
    restoreDeep: <T>(answer: T) => restoreCodesDeep(answer, values),
  };
}

/** A ordem importa: o que é mais certo primeiro. Trecho já trocado não é lido de novo. */
function filter(input: string, matcher: KnownMatcher, masker: Masker, loose: boolean): string {
  let text = matcher.maskExact(input, masker);
  text = maskDocuments(text, masker);
  if (loose) text = blurAges(text);
  text = maskAddresses(text, masker);
  text = matcher.maskPeople(text, masker);
  return maskProbableNames(text, masker, loose);
}

function fieldValue(field: ProtectField, rule: Exclude<FieldRule, 'BLOCK'>, purpose: PurposeDefinition, masker: Masker, now: Date): string | null {
  if (isEmpty(field.value)) return 'não informado';
  if (rule === 'RANGE') return toRange({ key: field.key, label: labelOf(field), value: field.value }, now);

  const parts = scalars(field.value);
  if (!parts) return null;
  if (rule === 'CODE') {
    const kind = field.kind ?? guessKind(field);
    if (!kind || !ENTITY_KINDS.includes(kind)) return null;
    return parts.map((part) => masker.hide(kind, sanitize(part).trim())).join(', ');
  }
  const value = oneLine(neutralizeCodes(sanitize(parts.join(', '))));
  if (value.length > LONG_FIELD && !purpose.allowsText) return null;
  return value;
}

const labelOf = (field: ProtectField): string => String(field.label || field.key);
const oneLine = (value: string): string => value.replace(/\s+/g, ' ').trim();

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && value.length === 0);
}

/** Texto, número, sim/não ou lista deles; estrutura desconhecida não sai. */
function scalars(value: unknown): string[] | null {
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item === 'string') out.push(item);
    else if (typeof item === 'number' && Number.isFinite(item)) out.push(String(item));
    else if (typeof item === 'boolean') out.push(item ? 'sim' : 'não');
    else return null;
  }
  return out;
}

const KIND_WORDS: Array<[RegExp, EntityKind]> = [
  [/\bcnpj\b/, 'CNPJ'],
  [/\bcpf\b/, 'CPF'],
  [/\b(?:sus|cns)\b/, 'SUS'],
  [/\b(?:rg|identidade)\b/, 'RG'],
  [/\bplaca\b/, 'PLACA'],
  [/\b(?:telefone|celular|whatsapp|fone|phone|phonesecondary)\b/, 'TEL'],
  [/\be ?mail\b/, 'EMAIL'],
  [/\b(?:cep|zipcode)\b/, 'CEP'],
  [/\bcartao de (?:credito|debito)\b/, 'CARTAO'],
  [/\b(?:endereco|logradouro|address|rua|bairro|neighborhood)\b/, 'ENDERECO'],
  [/\b(?:protocolo|nis|pis|cnh|matricula|inscricao|prontuario|renavam|crea|crm)\b/, 'PROTOCOLO'],
];

/** Tipo do dado pelo nome do campo ("Placa do Veículo" → PLACA). */
export function guessKind(field: Pick<ProtectField, 'key' | 'label'>): EntityKind | null {
  const text = fieldWords(field.key, String(field.label || ''));
  for (const [re, kind] of KIND_WORDS) if (re.test(text)) return kind;
  if (/\bnome\b|\bname\b|\bmothername\b|\brazao social\b/.test(text)
    && !/\b(?:evento|projeto|programa|escola|curso|produto|medicamento|unidade|praca|rua)\b/.test(text)) return 'PESSOA';
  return null;
}

function knownFromField(field: ProtectField, text: string): KnownValue[] {
  if (field.rule === 'ALLOW' || isEmpty(field.value) || typeof field.value === 'boolean') return [];
  const kind = field.kind && ENTITY_KINDS.includes(field.kind) ? field.kind : guessKind(field);
  if (field.value instanceof Date || isAgeField(field.key, labelOf(field))) {
    const day = parseDay(field.value);
    return day === null ? [] : dateForms(day).map((value) => ({ value, kind: 'PROTOCOLO' as const }));
  }
  if (field.rule === 'RANGE' && parseDay(field.value) !== null) return [];

  const out: KnownValue[] = [];
  for (const part of scalars(field.value) ?? nested(field.value)) {
    const value = part.trim();
    if (!value || value.length > MAX_KNOWN_CHARS) continue;
    if (kind) {
      out.push({ value, kind });
      continue;
    }
    // valor em dinheiro ou quantidade: 1850 = 1.850 = 1.850,00
    const amount = parseAmount(value);
    if (amount !== null && amount >= 100) {
      out.push({ value: String(Math.trunc(amount)), kind: 'PROTOCOLO' }, { value: amount.toFixed(2).replace('.', ''), kind: 'PROTOCOLO' });
      continue;
    }
    // sem tipo: só some do texto o que é específico; descrição inteira e palavra comum ficam para o filtro
    const folded = fold(sanitize(value));
    if (value.length > 80 || folded === fold(sanitize(text)).trim()) continue;
    const words = folded.split(/[^a-z0-9]+/).filter((w) => w && !isVocabulary(w));
    if (folded.length >= 4 && words.length && (/\d{3}/.test(folded) || words.some((w) => w.length >= 4 && !/^\d+$/.test(w)))) {
      out.push({ value, kind: 'PROTOCOLO' });
    }
  }
  return out;
}

/** Valores dentro de listas e objetos de campo barrado. */
function nested(value: unknown, depth = 0): string[] {
  if (depth > 5 || value === null || value === undefined || value instanceof Date) return [];
  if (typeof value === 'string') return [value];
  if (typeof value === 'number') return [String(value)];
  if (typeof value !== 'object') return [];
  return Object.values(value as object).flatMap((item) => nested(item, depth + 1));
}

const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

function dateForms(day: number): string[] {
  const date = new Date(day);
  const y = String(date.getUTCFullYear());
  const d = date.getUTCDate();
  const m = date.getUTCMonth() + 1;
  const two = (n: number) => String(n).padStart(2, '0');
  return [
    `${two(d)}${two(m)}${y}`, `${two(d)}${two(m)}${y.slice(2)}`, `${d}/${m}/${y}`, `${d}/${m}/${y.slice(2)}`, `${y}${two(m)}${two(d)}`,
    `${d} de ${MONTH_NAMES[m - 1]} de ${y}`, `${two(d)} de ${MONTH_NAMES[m - 1]} de ${y}`, `${d} de ${MONTH_NAMES[m - 1]}`,
  ];
}
