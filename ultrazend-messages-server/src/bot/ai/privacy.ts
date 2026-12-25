/**
 * Proteção de dados do lado do bot (docs/produto/PLANO-PEDIDO-PRONTO.md, 3.5 e 3.6).
 *
 * O filtro de verdade fica no backend. Aqui o bot só faz a parte dele:
 *   - junta os valores que já conhece (cadastro, família, respostas do pedido)
 *     para o backend trocar por código antes de chamar a IA;
 *   - diz de que serviço é o pedido, e não chama a IA quando já sabe que a área
 *     fica de fora;
 *   - esconde opção de lista que seja dado de uma pessoa ("opção 2").
 */
import { getDigiUrbanIntegration } from '../DigiUrbanIntegration';

export type AiPurpose = 'bot_intencao' | 'bot_orientacao' | 'entender_pedido' | 'extrair_campos';

/** Mesmos tipos de backend/src/services/ai-protection/core/types.ts */
export type KnownKind = 'PESSOA' | 'CPF' | 'CNPJ' | 'RG' | 'SUS' | 'PLACA' | 'TEL' | 'EMAIL' | 'CEP' | 'ENDERECO' | 'CARTAO' | 'PROTOCOLO';
export interface KnownValue {
  value: string;
  kind: KnownKind;
}

export interface AiArea {
  departmentCode?: string;
  departmentName?: string;
  moduleType?: string;
  serviceName?: string;
}

/** O que acompanha cada chamada, além do texto */
export interface AiCallContext {
  citizenId: string;
  /** respostas já dadas neste atendimento; o cadastro e a família entram sozinhos */
  known?: KnownValue[];
  area?: AiArea;
  /** já se sabe que a área não usa IA: só regras locais */
  blocked?: boolean;
}

type FormField = { id: string; label: string; type?: string; options?: unknown[] };
export type ChoiceOption = { id?: string; label?: string; value?: string };

export const MAX_KNOWN = 200;
const MAX_KNOWN_CHARS = 300;

export const fold = (value: unknown): string =>
  String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Sem repetidos, sem vazios, dentro dos limites que o backend aceita */
export function compactKnown(list: KnownValue[]): KnownValue[] {
  const seen = new Set<string>();
  const out: KnownValue[] = [];
  for (const item of list) {
    const text = String(item.value ?? '').trim();
    const parts = text.length > MAX_KNOWN_CHARS ? text.split(/[,;\n]/) : [text];
    for (const part of parts) {
      const value = part.trim().slice(0, MAX_KNOWN_CHARS);
      const key = `${item.kind}|${value.toLowerCase()}`;
      if (value.length < 2 || seen.has(key)) continue;
      seen.add(key);
      out.push({ value, kind: item.kind });
      if (out.length >= MAX_KNOWN) return out;
    }
  }
  return out;
}

function dateForms(value: unknown): string[] {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '');
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const br = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!iso && !br) return [];
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : [br![3], br![2].padStart(2, '0'), br![1].padStart(2, '0')];
  return [`${d}/${m}/${y}`, `${y}-${m}-${d}`, `${d}-${m}-${y}`, `${d}/${m}/${y.slice(2)}`];
}

const dates = (value: unknown): KnownValue[] => dateForms(value).map((v) => ({ value: v, kind: 'PROTOCOLO' as const }));

/**
 * Cadastro e família do cidadão. Se não der para ler, o erro sobe e quem chama
 * NÃO usa a IA: sem esses valores a proteção fica mais fraca.
 */
export async function loadCitizenKnown(citizenId: string): Promise<KnownValue[]> {
  const integration = getDigiUrbanIntegration();
  const [profile, family] = await Promise.all([integration.getCitizen(citizenId), integration.getFamilyMembers(citizenId)]);
  if (!profile || typeof profile !== 'object') throw new Error('cadastro indisponível');

  const out: KnownValue[] = [];
  const add = (value: unknown, kind: KnownKind) => {
    if (typeof value === 'string' || typeof value === 'number') out.push({ value: String(value), kind });
  };
  add(profile.name, 'PESSOA');
  add(profile.motherName, 'PESSOA');
  add(profile.cpf, 'CPF');
  add(profile.rg, 'RG');
  add(profile.email, 'EMAIL');
  add(profile.phone, 'TEL');
  add(profile.phoneSecondary, 'TEL');
  out.push(...dates(profile.birthDate));
  const address = profile.address;
  if (address && typeof address === 'object') {
    const street = [address.logradouro ?? address.street, address.numero ?? address.number, address.complemento ?? address.complement].filter(Boolean).join(', ');
    add(street, 'ENDERECO');
    add(address.bairro ?? address.neighborhood, 'ENDERECO');
    add(address.cep ?? address.zipCode, 'CEP');
  } else {
    add(address, 'ENDERECO');
  }
  for (const link of Array.isArray(family) ? family : []) {
    for (const person of [link?.member, link?.head]) {
      if (!person) continue;
      add(person.name, 'PESSOA');
      add(person.cpf, 'CPF');
      out.push(...dates(person.birthDate));
    }
  }
  return compactKnown(out);
}

const KIND_WORDS: Array<[RegExp, KnownKind]> = [
  // antes de "local": "Nome do contato no local" é uma pessoa
  [/\bnome\b(?!.*\b(?:rua|bairro|logradouro|praca)\b)/, 'PESSOA'],
  [/\bcnpj\b/, 'CNPJ'],
  [/\bcpf\b/, 'CPF'],
  [/\b(?:sus|cns)\b/, 'SUS'],
  [/\b(?:rg|identidade)\b/, 'RG'],
  [/\bplaca\b/, 'PLACA'],
  [/\b(?:telefone|celular|whatsapp|fone)\b/, 'TEL'],
  [/\be ?mail\b/, 'EMAIL'],
  [/\bcep\b/, 'CEP'],
  [/\b(?:endereco|logradouro|rua|bairro|local|localizacao)\b/, 'ENDERECO'],
  [/\b(?:dependente|familiar|responsavel|filho|filha|mae|pai|conjuge|proprietario|titular)\b/, 'PESSOA'],
];

/** Respostas já dadas no pedido. Sim/não e opção de lista não entram; texto longo o backend filtra. */
export function knownFromForm(fields: FormField[], values: Record<string, unknown> | undefined): KnownValue[] {
  const out: KnownValue[] = [];
  for (const [id, raw] of Object.entries(values || {})) {
    const field = fields.find((f) => f.id === id);
    if (raw === null || raw === undefined || typeof raw === 'boolean' || field?.options?.length || field?.type === 'textarea') continue;
    const name = fold(`${id} ${field?.label ?? ''}`);
    const kind = KIND_WORDS.find(([re]) => re.test(name))?.[1] ?? 'PROTOCOLO';
    for (const item of Array.isArray(raw) ? raw : [raw]) {
      if (typeof item !== 'string' && typeof item !== 'number') continue;
      const day = dateForms(item);
      if (day.length) out.push(...dates(item));
      else if (String(item).trim().length >= 3) out.push({ value: String(item), kind });
    }
  }
  return out;
}

// ------------------------------------------------------------------- áreas

const BLOCKED_DEPARTMENT = /\b(?:saude|assistencia social|acao social|mulher|mulheres|seguranca publica|seguranca municipal)\b/;
const BLOCKED_SERVICE = /\b(?:denuncias?|anonim[oa]s?|criancas?|adolescentes?|alun[oa]s?|bebes?|creche|matricula escolar|transporte escolar|menor(?:es)? de idade)\b/;
const CHILD_FIELD = /\b(?:criancas?|adolescentes?|alun[oa]s?|bebes?|menor(?:es)? de idade)\b/;
const COUNT = /\b(?:quantidade|quantas|quantos|numero de|total de)\b/;

export function areaOfService(service: any): AiArea {
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : undefined);
  return {
    departmentCode: text(service?.department?.code),
    departmentName: text(service?.department?.name),
    moduleType: text(service?.moduleType),
    serviceName: text(service?.name),
  };
}

/**
 * O bot já sabe que este pedido não pode usar IA? A decisão completa é do
 * backend; aqui entram os casos claros e o que só o bot vê (campos do formulário).
 */
export function isBlockedForAi(area: AiArea, fields: FormField[] = [], values: Record<string, unknown> = {}): boolean {
  if (BLOCKED_DEPARTMENT.test(fold(area.departmentCode)) || BLOCKED_DEPARTMENT.test(fold(area.departmentName))) return true;
  if (BLOCKED_SERVICE.test(fold(`${area.moduleType ?? ''} ${area.serviceName ?? ''}`))) return true;
  return fields.some((field) => {
    const name = fold(`${field.id} ${field.label}`);
    if (CHILD_FIELD.test(name) && !COUNT.test(name)) return true;
    return /anonim/.test(name) && !/^(?:false|nao)$/.test(fold(values[field.id]));
  });
}

// ------------------------------------------------------------------- opções com dado pessoal

const PERSONAL_FORMAT = /\d{3}\.?\d{3}\.?\d{3}-?\d{2}|[^\s@]+@[^\s@]+\.[a-z]{2,}|\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}/i;

/** A opção mostra dado de alguém (nome de dependente, CPF, endereço)? */
export function isPersonalOption(label: string, known: KnownValue[]): boolean {
  if (PERSONAL_FORMAT.test(label)) return true;
  const text = ` ${fold(label)} `;
  const words = text.trim().split(' ').filter((w) => w.length >= 3);
  return known.some((item) => {
    if (item.kind === 'PROTOCOLO') return false; // texto qualquer do pedido, não identifica a opção
    const value = fold(item.value);
    if (value.length >= 3 && text.includes(` ${value} `)) return true;
    if (item.kind !== 'PESSOA' || !words.length) return false;
    const name = value.split(' ');
    return (name[0].length >= 3 && words.includes(name[0])) || words.every((w) => name.includes(w));
  });
}

/**
 * Prepara as opções para a IA: as pessoais viram "opção N". Antes disso, tenta
 * achar a escolha aqui mesmo ("é para o Pedro"), sem gastar IA.
 */
export function shieldOptions(options: ChoiceOption[], message: string, known: KnownValue[]): { labels: string[]; personal: boolean[]; localIndex?: number } {
  const names = options.map((o, i) => String(o.label || o.value || o.id || `opção ${i + 1}`));
  const personal = names.map((name) => isPersonalOption(name, known));
  const labels = names.map((name, i) => (personal[i] ? `opção ${i + 1}` : name));
  if (!personal.some(Boolean)) return { labels, personal };

  const text = ` ${fold(message)} `;
  const words = names.map((name) => fold(name).split(' ').filter((w) => w.length >= 3));
  const full = names.map((_, i) => i).filter((i) => fold(names[i]) && text.includes(` ${fold(names[i])} `));
  // palavra que só aparece em uma das opções ("Pedro" e não o sobrenome da família)
  const byWord = names.map((_, i) => i).filter((i) => personal[i] && words[i].some((w) => text.includes(` ${w} `) && !words.some((other, j) => j !== i && other.includes(w))));
  const found = full.length === 1 ? full : byWord;
  return { labels, personal, localIndex: found.length === 1 ? found[0] : undefined };
}
