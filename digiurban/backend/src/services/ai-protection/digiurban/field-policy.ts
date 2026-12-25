/**
 * Regra de cada campo dos serviços (plano, seção 3.3) e áreas que nunca vão
 * para IA externa (seção 3.5). Na dúvida, o campo não sai.
 */
import type { EntityKind, FieldRule, KnownValue, ProtectField } from '../core/types';
import { guessKind } from '../core/protect';
import { fieldWords } from '../core/ranges';
import { hasPersonalSensitiveText, sensitiveForms } from './sensitive-text';

/** Nomes que o catálogo dá aos dados do cadastro, sem o prefixo citizen_ */
const CITIZEN_IDS = new Set([
  'nome', 'cpf', 'rg', 'dataNascimento', 'email', 'telefone', 'telefoneSecundario', 'cep', 'logradouro', 'numero', 'complemento',
  'bairro', 'cidade', 'uf', 'nomeMae', 'estadoCivil', 'profissao', 'rendaFamiliar', 'endereco',
]);

/** Saúde, violência, raça, religião, deficiência, renda, criança e outros temas sensíveis. */
const SENSITIVE = new RegExp(
  '\\b(?:' +
    [
      'saude', 'medic[oa]s?', 'medicament', 'remedio', 'doenc', 'diagnos', 'laudo', 'cid\\b', 'sus\\b', 'cns\\b', 'vacin', 'gestant', 'gravid', 'gestac', 'exame', 'tratamento',
      'internac', 'sangu', 'alerg', 'sintoma', 'dosagem', 'cirurg', 'terap', 'psic', 'odonto', 'hospital', 'obito', 'dependencia quimica', 'droga', 'alcool',
      'violenc', 'agress', 'abus', 'vitim', 'ameac', 'maus tratos', 'risco de vida', 'assedio', 'medida protetiva', 'abrigo', 'denuncia', 'anonim',
      'raca', 'racial', 'etni', 'indigen', 'quilomb', 'cor(?! d[aeo] (?:veiculo|imovel|fachada|muro|carro|moto|animal|predio))\\b', 'cigan', 'relig', 'crenca', 'culto',
      'deficien', 'pcd', 'necessidades? especia', 'autis', 'cadeirant', 'mobilidade reduzida', 'transtorno',
      'renda', 'salari', 'remunerac', 'benefici[oa]', 'cadunico', 'nis\\b', 'bolsa', 'vulnerab', 'pobreza', 'desempreg', 'endivid',
      'crianc', 'menor(?:es)? de', 'alun[oa]', 'filh[oa]', 'bebe', 'adolescen', 'dependentes?\\b', 'infan', 'escolar', 'creche', 'idos[oa]',
      'sexo', 'sexual', 'genero', 'politic[oa]', 'partid', 'sindica(?:to|l)', 'biometr', 'antecedent', 'criminal', 'pris[ao]', 'preso', 'judicial',
    ].join('|') +
    ')',
);

export const isSensitiveTopic = (...parts: Array<string | undefined>): boolean => {
  const text = parts.filter(Boolean).join(' ');
  return sensitiveForms(text).some((form) => SENSITIVE.test(form)) || hasPersonalSensitiveText(text);
};

export interface FieldPolicy {
  key: string;
  label: string;
  rule: FieldRule;
  kind?: EntityKind;
  quasi?: boolean;
  /** texto longo: não sai como campo, mas pode ir como `text`, filtrado */
  freeText?: boolean;
}

/** Quanto mais alto, mais fechado. */
const STRICTNESS: Record<FieldRule, number> = { ALLOW: 0, RANGE: 1, CODE: 2, BLOCK: 3 };
const QUASI = /\b(?:idade|bairro|profissao|ocupacao|escolaridade|estado civil|naturalidade|cargo|faixa etaria|quantos anos|distrito|localidade|comunidade|setor|povoado|vila|loteamento)\b/;

/** Regra de todos os campos do formulário, a partir do `formSchema` do serviço. */
export function deriveFieldPolicies(formSchema: unknown): FieldPolicy[] {
  if (!formSchema || typeof formSchema !== 'object') return [];
  const schema = formSchema as any;
  const props: Record<string, any> = {};
  if (schema.properties && typeof schema.properties === 'object') Object.assign(props, schema.properties);
  for (const field of Array.isArray(schema.fields) ? schema.fields : []) {
    if (field?.id) props[field.id] = { ...field, title: field.label, enum: field.options, ...clean(props[field.id]), 'x-ai-rule': stricter(field['x-ai-rule'], props[field.id]?.['x-ai-rule']) };
  }
  for (const id of Array.isArray(schema.citizenFields) ? schema.citizenFields : []) {
    if (typeof id === 'string' && !props[id]) props[id] = { title: id };
  }
  return Object.entries(props)
    .filter(([key]) => key !== '_meta')
    .map(([key, prop]) => deriveFieldPolicy(key, prop));
}

const clean = (prop: any): any => Object.fromEntries(Object.entries(prop ?? {}).filter(([, value]) => value !== undefined));

export function deriveFieldPolicy(key: string, prop: any): FieldPolicy {
  const label = String(prop?.title || prop?.label || key);
  const base = { key, label };
  const kind = guessKind(base) ?? undefined;
  const block: FieldPolicy = { ...base, rule: 'BLOCK', ...(kind ? { kind } : {}) };
  if (!prop || typeof prop !== 'object') return block;
  if (key.startsWith('citizen_') || CITIZEN_IDS.has(key)) return block;

  const options = optionsOf(prop);
  if (isSensitiveTopic(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2'), label, ...options)) return block;

  let policy: FieldPolicy = block;
  const type = String(prop.type ?? '');
  if (type === 'textarea' || prop.widget === 'textarea') policy = { ...block, kind: undefined, freeText: true };
  else if (options.length || type === 'boolean' || type === 'checkbox') policy = { ...base, rule: 'ALLOW' };
  else if (type === 'date' || prop.format === 'date' || prop.format === 'date-time' || prop.widget === 'date') policy = { ...base, rule: 'RANGE' };
  if (policy.rule !== 'BLOCK' && QUASI.test(fieldWords(key, label))) policy.quasi = true;

  const wanted = prop['x-ai-rule'] as FieldRule | undefined;
  if (wanted === undefined || wanted === null) return policy;
  // marcação que não se entende fecha o campo; a que se entende só pode fechar mais
  if (!(wanted in STRICTNESS)) return block;
  if (wanted === 'BLOCK') return { ...block, freeText: undefined };
  if (STRICTNESS[wanted] <= STRICTNESS[policy.rule]) return policy;
  if (wanted === 'CODE') return kind ? { ...base, rule: 'CODE', kind } : block;
  return { ...policy, rule: wanted };
}

function stricter(a: unknown, b: unknown): unknown {
  if (a === undefined || a === null) return b;
  if (b === undefined || b === null) return a;
  const level = (value: unknown) => STRICTNESS[value as FieldRule] ?? 3;
  return level(a) >= level(b) ? a : b;
}

function optionsOf(prop: any): string[] {
  const source = [prop.enum, prop.enumNames, prop.options, prop.items?.enum].filter(Array.isArray).flat();
  return source.map((o: any) => (o && typeof o === 'object' ? String(o.label ?? o.value ?? '') : String(o ?? ''))).filter(Boolean);
}

export interface ServiceProtection {
  /** prontos para `protect({ fields })` */
  fields: ProtectField[];
  /** textos longos preenchidos, para `protect({ text })` em finalidade que aceite */
  freeTexts: Array<{ key: string; label: string; value: string }>;
  /** valores do pedido que devem sumir dos textos */
  known: KnownValue[];
}

/** Junta a regra de cada campo com o que foi preenchido. Dado fora do formulário fica barrado. */
export function protectServiceData(formSchema: unknown, data: Record<string, unknown> | null | undefined): ServiceProtection {
  const values = data && typeof data === 'object' ? data : {};
  const policies = deriveFieldPolicies(formSchema);
  const schemaProps = ((formSchema as any)?.properties ?? {}) as Record<string, any>;
  const result: ServiceProtection = { fields: [], freeTexts: [], known: [] };
  const seen = new Set<string>();

  for (const policy of policies) {
    seen.add(policy.key);
    const value = values[policy.key];
    if (value === undefined) continue;
    if (policy.freeText) {
      if (typeof value === 'string' && value.trim()) result.freeTexts.push({ key: policy.key, label: policy.label, value });
      continue;
    }
    // opção liberada precisa ser uma das opções do cadastro; "outro: texto livre" não passa
    const options = optionsOf(schemaProps[policy.key] ?? findField(formSchema, policy.key) ?? {});
    const offList = policy.rule === 'ALLOW' && options.length > 0 && !(Array.isArray(value) ? value : [value]).every((v) => v === '' || v === null || options.includes(String(v)));
    push(result, { key: policy.key, label: policy.label, value, rule: offList ? 'BLOCK' : policy.rule, kind: policy.kind, quasi: policy.quasi });
  }
  for (const [key, value] of Object.entries(values)) {
    if (!seen.has(key) && key !== '_meta') push(result, { key, label: key, value, rule: 'BLOCK', kind: guessKind({ key, label: key }) ?? undefined });
  }
  return result;
}

function push(result: ServiceProtection, field: ProtectField): void {
  result.fields.push(field);
  if (field.kind && field.rule !== 'ALLOW' && (typeof field.value === 'string' || typeof field.value === 'number') && String(field.value).trim()) {
    result.known.push({ value: String(field.value), kind: field.kind });
  }
}

const findField = (schema: any, id: string): any => (Array.isArray(schema?.fields) ? schema.fields.find((f: any) => f?.id === id) : undefined);

// ------------------------------------------------------------------- áreas

/** Códigos reais das secretarias bloqueadas (catalog/services e tenant-provisioning). */
export const AI_BLOCKED_DEPARTMENTS: ReadonlySet<string> = new Set(['SAUDE', 'ASSISTENCIA_SOCIAL', 'POLITICAS_MULHERES', 'SEGURANCA_PUBLICA']);

/** Secretaria criada à mão ou com código antigo ("ASSISTENCIA", "Secretaria da Mulher") */
const BLOCKED_NAME = /\b(?:saude|assistencia social|acao social|desenvolvimento social|promocao social|bem estar social|mulher|mulheres|seguranca publica|seguranca municipal|guarda municipal|conselho tutelar|cras|creas)\b|^(?:assistencia|seguranca)$/;

const ANONYMOUS = /anonim/;
const CHILD = /\b(?:aluno|aluna|alunos|crianca|criancas|adolescente|adolescentes|bebe|infantil|infancia|creche|bercario|matricula escolar|transporte escolar|passe escolar|menor de idade)\b/;
const SCHOOL = /\b(?:escola|escolas|escolar|matricula|estudante|estudantil|merenda|aee|historico|rematricula|uniforme)\b/;
const COUNT = /\b(?:quantidade|quantas|quantos|numero de|total de)\b/;

export interface AreaInput {
  departmentCode?: string | null;
  departmentName?: string | null;
  /** código técnico do serviço */
  moduleType?: string | null;
  serviceName?: string | null;
  formSchema?: unknown;
  /** o que a pessoa preencheu */
  formData?: unknown;
  /** já se sabe que é denúncia ou manifestação anônima */
  anonymous?: boolean | null;
  /** já se sabe que o assunto é criança ou adolescente */
  involvesMinor?: boolean | null;
}

/**
 * Verdadeiro = nada deste pedido vai para IA externa, nem filtrado.
 * Informe tudo o que souber: sem secretaria nem serviço não há como bloquear.
 */
export function isAiBlockedArea(input: AreaInput | string | null | undefined): boolean {
  const area: AreaInput = typeof input === 'string' ? { departmentCode: input } : input ?? {};
  if (area.anonymous === true || area.involvesMinor === true) return true;

  const code = String(area.departmentCode ?? '').trim().toUpperCase();
  if (AI_BLOCKED_DEPARTMENTS.has(code)) return true;
  const department = [area.departmentCode, area.departmentName].map((v) => plain(v));
  if (department.some((name) => BLOCKED_NAME.test(name))) return true;

  const service = `${plain(area.moduleType)} ${plain(area.serviceName)}`.trim();
  if (ANONYMOUS.test(service) || CHILD.test(service)) return true;
  const education = code === 'EDUCACAO' || department.some((name) => /\beducacao\b/.test(name));
  if (education && SCHOOL.test(service)) return true;

  const titles = fieldTitles(area.formSchema);
  if (titles.some(({ text }) => CHILD.test(text) && !COUNT.test(text))) return true;
  return isAnonymousRequest(titles, area.formData);
}

/** Existe o marcador de anonimato e ele não está claramente desmarcado? */
function isAnonymousRequest(titles: Array<{ id: string; text: string }>, data: unknown): boolean {
  const values = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  for (const { id, text } of titles) {
    if (ANONYMOUS.test(text) && !isNo(findValue(values, id))) return true;
  }
  return hasAnonymousMark(values, 0);
}

function hasAnonymousMark(value: unknown, depth: number): boolean {
  if (!value || typeof value !== 'object' || depth > 5) return false;
  return Object.entries(value as object).some(([key, item]) => {
    if (ANONYMOUS.test(plain(key)) && item !== undefined && item !== null && !isNo(item)) return true;
    return hasAnonymousMark(item, depth + 1);
  });
}

function findValue(value: unknown, id: string, depth = 0): unknown {
  if (!value || typeof value !== 'object' || depth > 5) return undefined;
  if (Object.prototype.hasOwnProperty.call(value, id)) return (value as any)[id];
  for (const item of Object.values(value as object)) {
    const found = findValue(item, id, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

const isNo = (value: unknown): boolean => value === false || value === 0 || /^(?:false|nao|n|0|off|no)$/.test(typeof value === 'string' ? plain(value) : '');
const plain = (value: unknown): string => fieldWords(String(value ?? ''), '');

function fieldTitles(schema: any): Array<{ id: string; text: string }> {
  if (!schema || typeof schema !== 'object') return [];
  const list = Object.entries((schema.properties ?? {}) as Record<string, any>).map(([id, prop]) => ({ id, text: fieldWords(id, String(prop?.title ?? '')) }));
  for (const field of Array.isArray(schema.fields) ? schema.fields : []) {
    if (field?.id) list.push({ id: String(field.id), text: fieldWords(String(field.id), String(field.label ?? '')) });
  }
  return list.filter(({ id }) => !id.startsWith('citizen_'));
}
