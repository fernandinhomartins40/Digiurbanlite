/**
 * Apoio de texto do protetor: limpeza, comparação sem acento e troca de trechos.
 *
 * Cada valor trocado vira UM caractere reservado (área de uso privado do
 * Unicode), que não é letra, número nem espaço. Assim uma troca nunca estraga a
 * anterior, e o código final ([PESSOA_1]) só é escrito no fim.
 */
import { EntityKind, ProtectionError } from './types';

const PRIVATE_FIRST = 0xe000;
const PRIVATE_LAST = 0xf8ff;
const PRIVATE_RE = /[\uE000-\uF8FF]/g;

/** Letras de outros alfabetos iguais às nossas na tela. */
const LOOKALIKES = new Map<string, string>(
  ([
    ['аɑα', 'a'], ['вβ', 'b'], ['сϲ', 'c'], ['ԁ', 'd'], ['еєε', 'e'], ['ɡ', 'g'], ['һ', 'h'], ['іιı', 'i'], ['ј', 'j'], ['кκ', 'k'], ['ӏ', 'l'], ['м', 'm'],
    ['ոп', 'n'], ['оοσօ', 'o'], ['рρ', 'p'], ['ԛ', 'q'], ['г', 'r'], ['ѕ', 's'], ['тτ', 't'], ['υս', 'u'], ['νѵ', 'v'], ['ԝω', 'w'], ['хχ', 'x'], ['уγ', 'y'],
    ['АΑ', 'A'], ['ВΒ', 'B'], ['СϹ', 'C'], ['ЕΕ', 'E'], ['НΗ', 'H'], ['ІΙ', 'I'], ['Ј', 'J'], ['КΚ', 'K'], ['МΜ', 'M'], ['Ν', 'N'], ['ОΟ', 'O'],
    ['РΡ', 'P'], ['Ѕ', 'S'], ['ТΤ', 'T'], ['ХΧ', 'X'], ['УΥ', 'Y'], ['Ζ', 'Z'],
  ] as Array<[string, string]>).flatMap(([from, to]) => [...from].map((char): [string, string] => [char, to])),
);

/** Números em círculo que o Unicode não liga ao algarismo comum: início, fim, primeiro valor. */
const CIRCLED: Array<[number, number, number]> = [[0x2776, 0x277e, 1], [0x2780, 0x2788, 1], [0x278a, 0x2792, 1], [0x24f5, 0x24fd, 1], [0x24ff, 0x24ff, 0]];

const plainCache = new Map<string, string>();

/** "⁶", "٦", "⑥", "６" → "6"; "𝐆" → "G". O que não é letra nem número fica como está. */
function plainChar(char: string): string {
  const cached = plainCache.get(char);
  if (cached !== undefined) return cached;
  const out = findPlain(char);
  if (plainCache.size < 5000) plainCache.set(char, out);
  return out;
}

function findPlain(char: string): string {
  if (/[ºª]/.test(char)) return char;
  const look = LOOKALIKES.get(char);
  if (look) return look;
  const code = char.codePointAt(0) as number;
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCharCode(code - 0xfee0);
  for (const [from, to, first] of CIRCLED) if (code >= from && code <= to) return String(first + code - from);
  const plain = char.normalize('NFKC');
  if (plain !== char && !plain.includes('\u2044')) {
    const useful = plain.replace(/[^\p{L}\p{N}]/gu, '');
    if (useful) return useful;
  }
  if (/^\p{Nd}$/u.test(char)) {
    let back = 0;
    while (back < 9 && /^\p{Nd}$/u.test(String.fromCodePoint(code - back - 1))) back += 1;
    return String(back);
  }
  return char;
}

/** Tira o que não aparece na tela e serve para esconder ou imitar texto. */
export function sanitize(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\uE000-\uF8FF\u0300-\u036F\u20E3\p{Default_Ignorable_Code_Point}\p{Cf}]/gu, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    // "m²" é medida, não número disfarçado
    .replace(/(?<=[a-z])[²³](?![\p{L}\p{N}])|[^\u0000-\u00A0]/giu, (char, at: number, all: string) =>
      (/[²³]/.test(char) && /[a-z]/i.test(all[at - 1] ?? '') && !/[\p{L}\p{N}]/u.test(all[at + 1] ?? '') ? char : plainChar(char)));
}

const foldCache = new Map<string, string>();

function foldChar(char: string): string {
  const cached = foldCache.get(char);
  if (cached !== undefined) return cached;
  let out = char;
  if (/[\u2010-\u2015\u2212]/.test(char)) out = '-';
  else if (/[\u00A0\u2000-\u200A\u202F\u3000]/.test(char)) out = ' ';
  else {
    const base = char.normalize('NFD').replace(/[\u0300-\u036F]/g, '').toLowerCase();
    if (base.length === 1) out = base;
  }
  if (foldCache.size < 5000) foldCache.set(char, out);
  return out;
}

/** Minúsculas e sem acento, com o MESMO tamanho do original (posições iguais). */
export function fold(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 128) out += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : value[i];
    else out += foldChar(value[i]);
  }
  return out;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

export interface Word {
  start: number;
  end: number;
  raw: string;
  fold: string;
  /** começa com maiúscula (sigla curta não conta) */
  cap: boolean;
}

export function splitWords(text: string): Word[] {
  const folded = fold(text);
  const words: Word[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const raw = match[0];
    const start = match.index as number;
    const first = raw[0];
    const cap = first !== first.toLowerCase() && !(raw.length > 1 && raw.length <= 4 && raw === raw.toUpperCase());
    words.push({ start, end: start + raw.length, raw, fold: folded.slice(start, start + raw.length), cap });
  }
  return words;
}

export interface Span {
  start: number;
  end: number;
  kind: EntityKind;
}

/** Trechos em ordem; os que se sobrepõem viram um só. */
export function mergeSpans(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = merged[merged.length - 1];
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

/** Chave do valor quando ele pode ser escrito de vários jeitos (`identity.ts`). */
export type KeyOf = (kind: EntityKind, raw: string, text?: string, start?: number) => string | undefined;

/** Tabela de trocas de UMA chamada. Vive só na memória. */
export class Masker {
  constructor(private readonly keyOf: KeyOf = () => undefined) {}

  private readonly byChar = new Map<string, { kind: EntityKind; value: string }>();
  private readonly byValue = new Map<string, string>();
  private readonly codeOfChar = new Map<string, string>();
  private readonly counters = new Map<EntityKind, number>();
  private next = PRIVATE_FIRST;
  readonly valueOfCode = new Map<string, string>();
  readonly masked: Record<string, number> = {};

  /** Guarda o valor e devolve o caractere que fica no lugar dele. */
  hide(kind: EntityKind, raw: string, text?: string, start?: number): string {
    const value = raw.replace(PRIVATE_RE, (c) => this.byChar.get(c)?.value ?? '');
    const same = this.keyOf(kind, raw, text, start);
    const key = same === undefined ? `${kind}|${value}` : `${kind}#${same}`;
    const existing = this.byValue.get(key);
    if (existing) {
      // um código para várias grafias: volta a mais completa das que foram escritas
      const entry = this.byChar.get(existing) as { kind: EntityKind; value: string };
      if (value !== entry.value && isBetter(kind, value, entry.value)) entry.value = value;
      return existing;
    }
    if (this.next > PRIVATE_LAST) throw new ProtectionError('TOO_LONG', 'Conteúdo grande demais para proteger.');
    const char = String.fromCharCode(this.next);
    this.next += 1;
    this.byChar.set(char, { kind, value });
    this.byValue.set(key, char);
    return char;
  }

  kindOf(char: string | undefined): EntityKind | undefined {
    return char === undefined ? undefined : this.byChar.get(char)?.kind;
  }

  /** Troca os trechos; os que se sobrepõem viram um só (nunca sobra pedaço). */
  apply(text: string, spans: Span[]): string {
    if (!spans.length) return text;
    const merged = mergeSpans(spans);
    let out = '';
    let at = 0;
    for (const span of merged) {
      let { start, end } = span;
      while (start < end && /[\s,;:]/.test(text[start])) start += 1;
      while (end > start && /[\s,;:]/.test(text[end - 1])) end -= 1;
      if (start >= end) continue;
      out += text.slice(at, start) + this.hide(span.kind, text.slice(start, end), text, start);
      at = end;
    }
    return out + text.slice(at);
  }

  /** Escreve os códigos finais, numerados na ordem em que aparecem. */
  render(text: string): string {
    return text.replace(PRIVATE_RE, (char) => {
      const entry = this.byChar.get(char);
      if (!entry) throw new ProtectionError('INTERNAL', 'Falha ao proteger o conteúdo.');
      this.masked[entry.kind] = (this.masked[entry.kind] ?? 0) + 1;
      let code = this.codeOfChar.get(char);
      if (!code) {
        const number = (this.counters.get(entry.kind) ?? 0) + 1;
        this.counters.set(entry.kind, number);
        code = `${entry.kind}_${number}`;
        this.codeOfChar.set(char, code);
        this.valueOfCode.set(code, entry.value);
      }
      return `[${code}]`;
    });
  }
}

/** Nome sem disfarce e com mais letras; documento com a pontuação. */
function isBetter(kind: EntityKind, value: string, current: string): boolean {
  if (kind !== 'PESSOA') return value.length > current.length;
  const rank = (name: string): number[] => {
    const letters = name.replace(/[^\p{L}]/gu, '').length;
    return [/[^\p{L}\s'’.-]/u.test(name) ? 0 : 1, letters, letters - name.length];
  };
  const [a, b] = [rank(value), rank(current)];
  const at = a.findIndex((n, i) => n !== b[i]);
  // "Maria de Souza" x "Maria Souza": mais letras; "Joana" x "J o a n a": menos sinais
  return at >= 0 && a[at] > b[at];
}
