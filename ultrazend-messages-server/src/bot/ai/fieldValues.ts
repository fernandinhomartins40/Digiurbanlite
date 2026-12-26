/**
 * Respostas do cidadão aos campos do pedido (regras puras, sem IA).
 *
 * Toda resposta passa por aqui, tenha vindo da pessoa ou da IA: só entra no
 * pedido valor que existe na lista ou que é possível para o tipo do campo. O
 * resultado já sai no formato que o backend valida (data ISO, CPF só números).
 */

export type FieldOption = { id?: string; label?: string; value?: string };
export type FieldValue = string | number | boolean | string[];
export type FieldDef = {
  id: string;
  label: string;
  type?: string;
  required?: boolean;
  placeholder?: string;
  options?: FieldOption[];
  validation?: { minLength?: number; maxLength?: number; min?: number; max?: number; pattern?: string; integer?: boolean };
};

export type ParsedField = { ok: true; value: FieldValue } | { ok: false; reason: string };

const ORDINALS: Record<string, string> = {
  primeiro: '1', primeira: '1', segundo: '2', segunda: '2', terceiro: '3', terceira: '3', quarto: '4', quarta: '4', quinto: '5', quinta: '5',
  sexto: '6', sexta: '6', setimo: '7', setima: '7', oitavo: '8', oitava: '8', nono: '9', nona: '9', decimo: '10', decima: '10',
};
const NUMBER_WORDS: Record<string, number> = { zero: 0, nenhum: 0, nenhuma: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const STOP = new Set(['de', 'da', 'do', 'das', 'dos', 'a', 'o', 'as', 'os', 'e', 'em', 'no', 'na', 'um', 'uma', 'para', 'por', 'com', 'que', 'meu', 'minha', 'favor', 'quero', 'opcao']);
const UNSURE = /\b(?:nao sei|nao lembro|nao tenho certeza|nao conheco|talvez|sei la)\b/;
const YES = new Set(['sim', 's', 'ss', 'claro', 'isso', 'positivo', 'ok', 'confirmo', 'confirmar', 'true', 'com certeza']);
const NO = new Set(['nao', 'n', 'nn', 'negativo', 'nunca', 'false', 'de jeito nenhum']);
const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

export const fold = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/(\d)[ºª°]/g, '$1 ')
    .replace(/(\d)[oa]\b/g, '$1')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const foldOrdinals = (value: unknown): string => fold(value).split(' ').map((w) => (Object.hasOwn(ORDINALS, w) ? ORDINALS[w] : w)).join(' ');

/** `phrase` aparece inteira em `text` (palavras completas, já sem acento) */
export const hasPhrase = (text: string, phrase: string): boolean => Boolean(phrase) && ` ${text} `.includes(` ${phrase} `);

export const optionLabel = (option: FieldOption): string => String(option.label ?? option.value ?? option.id ?? '');
export const optionValueOf = (option: FieldOption): string => String(option.value ?? option.id ?? option.label ?? '');

/** Distância de edição (troca de letras vizinhas conta 1) */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 99;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
const isTypo = (typed: string, word: string) => typed.length >= 4 && word.length >= 4 && distance(typed, word) <= (typed.length >= 8 ? 2 : 1);

/** Formas de dizer a mesma opção: "Tio(a)" → tio, tia; "Avô/Avó" → avo */
function namesOf(option: FieldOption): string[] {
  const label = optionLabel(option);
  const names = [foldOrdinals(label)];
  const gender = label.match(/^(\S+)\((a|ã|as)\)$/i);
  if (gender) {
    const base = fold(gender[1]);
    names.push(base, base.endsWith('ao') ? base.slice(0, -1) : base.replace(/[oe]?$/, fold(gender[2])));
  }
  if (/^\S+(?:\s*\/\s*\S+)+$/.test(label)) names.push(...label.split('/').map(fold));
  return [...new Set(names)].filter(Boolean);
}

const only = <T>(list: T[]): T | undefined => (list.length === 1 ? list[0] : undefined);

/** Texto igual ao valor, ao código ou ao nome da opção (é o que chega ao tocar no botão) */
export function exactOption<T extends FieldOption>(input: unknown, options: T[] | undefined): T | undefined {
  const raw = String(input ?? '').trim();
  if (!raw || !options?.length) return undefined;
  const same = options.find((o) => [o.value, o.id, o.label].some((v) => v !== undefined && String(v) === raw));
  if (same) return same;
  const text = foldOrdinals(raw);
  if (!text) return undefined;
  return only(options.filter((o) => fold(o.id) === text || fold(o.value) === text || namesOf(o).includes(text)));
}

/**
 * Opção que a pessoa quis dizer: nome, número da posição, parte do nome ou erro
 * pequeno de digitação. Se servir a mais de uma opção, devolve undefined.
 */
export function matchOption<T extends FieldOption>(input: unknown, options: T[] | undefined, cfg: { byNumber?: boolean; numbered?: boolean } = {}): T | undefined {
  if (!options?.length) return undefined;
  const raw = String(input ?? '').trim();
  const exact = exactOption(raw, options);
  if (exact) return exact;
  const text = foldOrdinals(raw);
  if (!text || UNSURE.test(text)) return undefined;

  // "2", "opção 2", "a segunda"
  const position = !/-\s*\d/.test(raw) ? text.match(/^(?:[ao] )?(?:opcao |numero |item |n )?(\d{1,3})$/)?.[1] : undefined;
  if (position) {
    if (cfg.byNumber === false) return undefined;
    const startsWithNumber = options.filter((o) => /^\d/.test(optionLabel(o).trim()));
    // "2" para "2º Ano" é o segundo ano, não a segunda opção (menos quando a lista foi mostrada numerada)
    if (startsWithNumber.length && !cfg.numbered) return only(startsWithNumber.filter((o) => foldOrdinals(optionLabel(o)).split(' ')[0] === String(Number(position))));
    return options[Number(position) - 1];
  }

  const words = text.split(' ');
  // sim/não: só quando a resposta começa por aí
  if (options.some((o) => fold(optionLabel(o)) === 'sim') && options.some((o) => fold(optionLabel(o)) === 'nao')) {
    const answer = yesNo(raw);
    if (answer !== undefined) return options.find((o) => fold(optionLabel(o)) === (answer ? 'sim' : 'nao'));
  }

  // nome inteiro dentro da frase ("é na calçada mesmo"); o nome mais completo vence
  const negated = /\b(?:nao|exceto|menos|nem|sem)\b/.test(text);
  const found = options
    .map((option) => ({ option, name: namesOf(option).filter((n) => n.length > 1 && hasPhrase(text, n)).sort((a, b) => b.length - a.length)[0] }))
    .filter((f) => f.name)
    .filter((f) => !/^(?:outr[oa]s?|sim|nao)$/.test(f.name) || (words[0] === f.name && words.length <= 3));
  if (found.length) {
    const longest = found.filter((f) => !found.some((g) => g !== f && g.name.length > f.name.length && hasPhrase(g.name, f.name)));
    const hit = only(longest);
    return hit && (!negated || /\b(?:nao|exceto|menos|nem|sem)\b/.test(hit.name)) ? hit.option : undefined;
  }
  if (negated) return undefined;

  // parte do nome ("galhos" → "Galhos Baixos")
  const meaningful = words.filter((w) => w.length >= 3 && !STOP.has(w));
  if (!meaningful.length) return undefined;
  const nameWords = options.map((o) => namesOf(o).join(' ').split(' '));
  const covers = (match: (typed: string, word: string) => boolean) =>
    options.filter((_, i) => meaningful.every((w) => nameWords[i].some((n) => match(w, n))));
  const partial = covers((w, n) => n === w || (w.length >= 4 && n.startsWith(w)));
  if (partial.length) return only(partial);

  // erro pequeno de digitação
  const whole = options.filter((o) => namesOf(o).some((n) => isTypo(text, n)));
  if (whole.length) return only(whole);
  return only(covers((w, n) => n === w || isTypo(w, n)));
}

function yesNo(input: unknown): boolean | undefined {
  if (typeof input === 'boolean') return input;
  const text = fold(input);
  if (!text || UNSURE.test(text)) return undefined;
  if (YES.has(text)) return true;
  if (NO.has(text)) return false;
  const first = text.split(' ')[0];
  if (first === 'sim') return true;
  if (first === 'nao') return false;
  return undefined;
}

/** Várias opções: "1, 3", "poda e limpeza". Uma parte não reconhecida = pergunta de novo, para não perder dado calado. */
function matchMany(input: unknown, options: FieldOption[], byNumber: boolean): string[] | undefined {
  if (Array.isArray(input)) {
    const list = input.map((item) => matchOption(item, options, { byNumber }));
    return list.length && list.every(Boolean) ? [...new Set(list.map((o) => optionValueOf(o!)))] : undefined;
  }
  const raw = String(input ?? '').trim();
  const single = exactOption(raw, options);
  if (single) return [optionValueOf(single)];
  if (/^(?:todas?|todos)(?: (?:as|os) (?:opcoes|itens))?$/.test(fold(raw))) return options.map(optionValueOf);
  if (/^[\d\s,;.e]+$/i.test(raw)) {
    if (!byNumber) return undefined;
    const picked = (raw.match(/\d+/g) || []).map((n) => options[Number(n) - 1]);
    return picked.length && picked.every(Boolean) ? [...new Set(picked.map(optionValueOf))] : undefined;
  }
  const cfg = { byNumber, numbered: true };
  const out: FieldOption[] = [];
  for (const part of raw.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean)) {
    if (/^(?:por favor|obrigad[oa]|so isso)$/.test(fold(part))) continue;
    const pieces = part.split(/\s+e\s+/i);
    const one = matchOption(part, options, cfg);
    // "poda e pintura" com só "Poda" na lista: pergunta de novo; "Limpeza e Conservação" é um nome só
    if (one && (pieces.length === 1 || exactOption(part, [one]) || /\se\s/i.test(optionLabel(one)))) {
      out.push(one);
      continue;
    }
    const each = pieces.map((p) => matchOption(p, options, cfg));
    if (pieces.length < 2 || !each.every(Boolean)) return undefined;
    out.push(...(each as FieldOption[]));
  }
  return out.length ? [...new Set(out.map(optionValueOf))] : undefined;
}

// ------------------------------------------------------------------- formatos

const pad = (n: string | number) => String(n).padStart(2, '0');

/** Data que existe no calendário, em ISO (AAAA-MM-DD) */
export function parseDate(input: unknown, birth = false): string | undefined {
  const text = String(input ?? '');
  const now = new Date();
  const found = new Set<string>();
  const add = (y: string, m: string | number, d: string) => {
    let year = Number(y);
    if (y.length === 2) year += birth && 2000 + year > now.getFullYear() ? 1900 : 2000;
    const month = Number(m);
    const day = Number(d);
    const date = new Date(Date.UTC(year, month - 1, day));
    const real = y.length !== 3 && year >= 1900 && year <= 2100 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
    found.add(real && !(birth && date.getTime() > now.getTime()) ? `${year}-${pad(month)}-${pad(day)}` : 'invalid');
  };
  for (const m of text.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g)) add(m[1], m[2], m[3]);
  for (const m of text.matchAll(/(?<![\d/.-])(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{2,4})(?!\d)/g)) add(m[3], m[2], m[1]);
  for (const m of fold(text).matchAll(/\b(\d{1,2}) (?:de )?([a-z]{4,9}) (?:de )?(\d{4})\b/g)) {
    const month = MONTHS.indexOf(m[2]);
    if (month >= 0) add(m[3], month + 1, m[1]);
  }
  const value = found.size === 1 ? [...found][0] : undefined;
  return value === 'invalid' ? undefined : value;
}

/** Horário possível, em HH:MM ("14h30", "9 horas", "14:30") */
export function parseTime(input: unknown): string | undefined {
  const matches = [...String(input ?? '').matchAll(/(?<![\d:])(\d{1,2})\s?(?:(?::|h)\s?(\d{2})(?!\d)|h(?:oras?)?\b)/gi)];
  if (matches.length !== 1) return undefined;
  const [, h, m = '00'] = matches[0];
  return Number(h) <= 23 && Number(m) <= 59 ? `${pad(h)}:${m}` : undefined;
}

/** Um único número na resposta, no jeito brasileiro ("1.500,50", "uns 20 m²", "três") */
export function parseNumber(input: unknown): number | undefined {
  if (typeof input === 'number') return Number.isFinite(input) ? input : undefined;
  const text = String(input ?? '');
  const tokens = [...text.matchAll(/(?<![\p{L}\d.,])-?\d[\d.,]*/gu)].map((m) => m[0].replace(/[.,]+$/, ''));
  if (tokens.length > 1) return undefined;
  if (!tokens.length) {
    const plain = fold(text);
    if (/\b(?:mil|cem|cento|vinte|trinta|meio|meia|pouco|pouca|monte|par)\b/.test(plain)) return undefined;
    const found = plain.split(' ').filter((w) => Object.hasOwn(NUMBER_WORDS, w));
    // "uma árvore" é 1; "uma ou duas" e "tem mais de uma" não dizem quantas
    return found.length === 1 && (!/^uma?$/.test(found[0]) || /^uma?\b/.test(plain)) ? NUMBER_WORDS[found[0]] : undefined;
  }
  let n = tokens[0];
  if (/^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(n)) n = n.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d+,\d+$/.test(n)) n = n.replace(',', '.');
  else if (!/^-?\d+(?:\.\d+)?$/.test(n)) return undefined;
  const value = Number(n);
  if (/\d\s*mil\b/i.test(text)) return value * 1000;
  return /\d\s*(?:milh|bilh)/i.test(text) ? undefined : value;
}

export function isCpf(digits: string): boolean {
  if (!/^\d{11}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(digits[i]) * (len + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  return check(9) === Number(digits[9]) && check(10) === Number(digits[10]);
}

export function isCnpj(digits: string): boolean {
  if (!/^\d{14}$/.test(digits) || /^(\d)\1+$/.test(digits)) return false;
  const check = (len: number) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(digits[i]) * (((len - 1 - i) % 8) + 2);
    return sum % 11 < 2 ? 0 : 11 - (sum % 11);
  };
  return check(12) === Number(digits[12]) && check(13) === Number(digits[13]);
}

/** Telefone brasileiro com DDD, só números */
export function parsePhone(input: unknown): string | undefined {
  let digits = String(input ?? '').match(/(?:\+?\d[\d\s().-]{8,}\d)/)?.[0].replace(/\D/g, '') || '';
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  if (digits.length === 12 || digits.length === 11) digits = digits.replace(/^0(?=\d{10,11}$)/, '');
  if (!/^[1-9][1-9](?:9\d{8}|[2-5]\d{7})$/.test(digits)) return undefined;
  return /^(\d)\1+$/.test(digits.slice(2)) ? undefined : digits;
}

const EMAIL = /[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?![\w@-])/i;

type Kind = 'date' | 'date-time' | 'time' | 'number' | 'boolean' | 'email' | 'phone' | 'cpf' | 'cnpj' | 'cpf-cnpj' | 'cep' | 'text';

/** Tipo do dado pelo tipo do campo; em campo de texto, só quando o nome COMEÇA pelo dado pedido */
export function fieldKind(field: FieldDef): Kind {
  const type = String(field.type || '').toLowerCase();
  if (type === 'date' || type === 'time' || type === 'number' || type === 'email' || type === 'cpf' || type === 'cnpj' || type === 'cep') return type;
  if (type === 'date-time' || type === 'datetime' || type === 'datetime-local') return 'date-time';
  if (type === 'boolean' || type === 'checkbox') return 'boolean';
  if (type === 'tel' || type === 'phone') return 'phone';
  if (type && !['text', 'string'].includes(type)) return 'text';
  const name = fold(field.label || field.id);
  // "Nome e CPF", "Telefone ou e-mail": texto livre
  const kinds = [/\bcpf\b/, /\bcnpj\b/, /\b(?:telefone|celular|whatsapp)\b/, /\be ?mail\b/, /\bcep\b/].map((re) => re.test(name));
  if (/^(?:n |numero (?:de |do )?)?(?:cpf|cnpj) (?:ou|e) (?:cpf|cnpj)\b/.test(name)) return 'cpf-cnpj';
  if (kinds.filter(Boolean).length !== 1 || /\bnome\b/.test(name)) return 'text';
  const start = name.replace(/^(?:seu |sua |n |numero (?:de |do )?)/, '');
  if (/^cpf\b/.test(start)) return 'cpf';
  if (/^cnpj\b/.test(start)) return 'cnpj';
  if (/^(?:telefone|celular|whatsapp)\b/.test(start)) return 'phone';
  if (/^e ?mail\b/.test(start)) return 'email';
  if (/^cep\b/.test(start)) return 'cep';
  return 'text';
}

const isBirth = (field: FieldDef) => /\bnascimento\b/.test(fold(`${field.label} ${field.id}`));

const no = (reason: string): ParsedField => ({ ok: false, reason });
const yes = (value: FieldValue): ParsedField => ({ ok: true, value });

function list(options: FieldOption[]): string {
  const names = options.map(optionLabel);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} ou ${names[names.length - 1]}` : names[0] || '';
}

/** Frase simples para perguntar de novo um campo de lista */
function optionsReason(field: FieldDef): string {
  const options = field.options || [];
  if (field.type === 'multiselect') return 'Não encontrei todas essas opções na lista.';
  return options.length <= 8 ? `Não encontrei essa opção. Escolha uma destas: ${list(options)}.` : 'Não encontrei essa opção. Toque em uma da lista abaixo ou escreva o nome dela.';
}

function checkText(field: FieldDef, input: unknown): ParsedField {
  if (Array.isArray(input) || (input && typeof input === 'object')) return no('Não entendi essa resposta. Pode escrever de outro jeito?');
  const text = String(input ?? '').trim();
  const rule = field.validation || {};
  if (!/[\p{L}\d]/u.test(text)) return no('Preciso dessa informação por escrito.');
  let value = text;
  if (rule.pattern) {
    let re: RegExp | null = null;
    try {
      re = new RegExp(rule.pattern, 'u');
    } catch {
      re = null; // regra escrita errada no cadastro não prende a pessoa
    }
    if (re) {
      const fits = [text, text.replace(/\D/g, ''), parseTime(text), parseDate(text)].find((c) => c && re!.test(c));
      if (!fits) return no(`Esse valor não está no formato esperado.${field.placeholder ? ` ${field.placeholder}.` : ''}`);
      value = fits;
    }
  }
  if (rule.minLength && value.length < rule.minLength) return no(`Escreva um pouco mais, com pelo menos ${rule.minLength} letras.`);
  if (rule.maxLength && value.length > rule.maxLength) return no(`Ficou longo demais. Use até ${rule.maxLength} letras.`);
  return yes(value);
}

/**
 * Valor pronto para o pedido, ou o motivo (em frase simples) para perguntar de
 * novo. `fromAi`: resposta da IA, em que um número solto não é posição da lista.
 */
export function parseField(field: FieldDef, input: unknown, cfg: { fromAi?: boolean } = {}): ParsedField {
  const kind = fieldKind(field);
  if (kind === 'boolean') {
    const picked = field.options?.length ? matchOption(input, field.options, { byNumber: !cfg.fromAi }) : undefined;
    const value = yesNo(picked ? optionValueOf(picked) : input);
    return value === undefined ? no('Responda só com sim ou não.') : yes(value);
  }
  if (field.type === 'multiselect' && field.options?.length) {
    const many = matchMany(input, field.options, !cfg.fromAi);
    return many ? yes(many) : no(optionsReason(field));
  }
  if (field.options?.length) {
    const picked = Array.isArray(input) || typeof input === 'object' ? undefined : matchOption(input, field.options, { byNumber: !cfg.fromAi });
    return picked ? yes(optionValueOf(picked)) : no(optionsReason(field));
  }

  const text = String(input ?? '');
  const rule = field.validation || {};
  switch (kind) {
    case 'number': {
      const value = parseNumber(input);
      if (value === undefined) return no('Escreva só um número, por exemplo: 3.');
      if (rule.integer && !Number.isInteger(value)) return no('Escreva um número inteiro, sem vírgula.');
      const min = rule.min ?? (/\b(?:latitude|longitude|altitude|temperatura)\b/.test(fold(field.label)) ? -Infinity : 0);
      if (value < min) return no(`O número precisa ser ${min} ou mais.`);
      if (rule.max !== undefined && value > rule.max) return no(`O número precisa ser ${rule.max} ou menos.`);
      return yes(value);
    }
    case 'date': {
      const value = parseDate(text, isBirth(field));
      return value ? yes(value) : no('Não reconheci essa data. Escreva dia, mês e ano, por exemplo: 25/03/2026.'.replace('2026', isBirth(field) ? '1990' : '2026'));
    }
    case 'time': {
      const value = parseTime(text);
      return value ? yes(value) : no('Não reconheci esse horário. Escreva assim: 14:30.');
    }
    case 'date-time': {
      const day = parseDate(text);
      const time = parseTime(text.replace(/T(?=\d{2}:)/, ' ').replace(/(:\d{2}):\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?/, '$1'));
      return day && time ? yes(`${day}T${time}`) : no('Preciso da data e do horário. Escreva assim: 25/03/2026 14:30.');
    }
    case 'email': {
      const value = text.match(EMAIL)?.[0];
      return value && !/@.*@/.test(text) ? yes(value.toLowerCase()) : no('Esse e-mail não parece completo. Escreva assim: maria@exemplo.com.');
    }
    case 'phone': {
      const value = parsePhone(text);
      return value ? yes(value) : no('Escreva o telefone com o DDD, por exemplo: (43) 99999-1234.');
    }
    case 'cep': {
      const value = text.match(/(?<!\d)\d{2}\.?\d{3}-?\d{3}(?!\d)/)?.[0].replace(/\D/g, '');
      return value && !/^(\d)\1+$/.test(value) ? yes(value) : no('O CEP tem 8 números, por exemplo: 86000-123.');
    }
    case 'cpf':
    case 'cnpj':
    case 'cpf-cnpj': {
      const cpf = kind !== 'cnpj' ? text.match(/(?<!\d)\d{3}[.\s]?\d{3}[.\s]?\d{3}[-\s]?\d{2}(?!\d)/)?.[0].replace(/\D/g, '') : undefined;
      if (cpf && isCpf(cpf)) return yes(cpf);
      const cnpj = kind !== 'cpf' ? text.match(/(?<!\d)\d{2}[.\s]?\d{3}[.\s]?\d{3}[/\s]?\d{4}[-\s]?\d{2}(?!\d)/)?.[0].replace(/\D/g, '') : undefined;
      if (cnpj && isCnpj(cnpj)) return yes(cnpj);
      const name = kind === 'cpf' ? 'CPF' : kind === 'cnpj' ? 'CNPJ' : 'CPF ou CNPJ';
      return no(`Esse ${name} não confere. Digite de novo os ${kind === 'cpf' ? '11 números' : kind === 'cnpj' ? '14 números' : 'números'}.`);
    }
    default:
      return checkText(field, input);
  }
}

/** Como o valor aparece na revisão do pedido */
export function displayValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
  if (Array.isArray(value)) return value.map(displayValue).join(', ');
  if (typeof value === 'number') return String(value).replace('.', ',');
  const text = String(value ?? '');
  const date = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?$/);
  if (date) return `${date[3]}/${date[2]}/${date[1]}${date[4] ? ` ${date[4]}` : ''}`;
  return text;
}
