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

/** Tira o que não aparece na tela e serve para esconder ou imitar texto. */
export function sanitize(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\uE000-\uF8FF\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u00AD\u0300-\u036F]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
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

/** Tabela de trocas de UMA chamada. Vive só na memória. */
export class Masker {
  private readonly byChar = new Map<string, { kind: EntityKind; value: string }>();
  private readonly byValue = new Map<string, string>();
  private readonly codeOfChar = new Map<string, string>();
  private readonly counters = new Map<EntityKind, number>();
  private next = PRIVATE_FIRST;
  readonly valueOfCode = new Map<string, string>();
  readonly masked: Record<string, number> = {};

  /** Guarda o valor e devolve o caractere que fica no lugar dele. */
  hide(kind: EntityKind, raw: string): string {
    const value = raw.replace(PRIVATE_RE, (c) => this.byChar.get(c)?.value ?? '');
    const key = `${kind}|${value}`;
    const existing = this.byValue.get(key);
    if (existing) return existing;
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
    const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start || b.end - a.end);
    const merged: Span[] = [];
    for (const span of sorted) {
      const last = merged[merged.length - 1];
      if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
      else merged.push({ ...span });
    }
    let out = '';
    let at = 0;
    for (const span of merged) {
      let { start, end } = span;
      while (start < end && /[\s,;:]/.test(text[start])) start += 1;
      while (end > start && /[\s,;:]/.test(text[end - 1])) end -= 1;
      if (start >= end) continue;
      out += text.slice(at, start) + this.hide(span.kind, text.slice(start, end));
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
