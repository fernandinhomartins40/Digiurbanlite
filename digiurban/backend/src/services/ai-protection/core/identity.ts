/**
 * Diz quando dois trechos diferentes são O MESMO valor e podem ter um código só:
 * "Joana Prates Lima", "Joana" e "J.o.a.n.a"; "529.982.247-25" e "52998224725".
 * Na dúvida, não junta: dois códigos para uma pessoa só confundem um pouco a IA;
 * um código para duas pessoas troca uma pela outra.
 */
import { EntityKind } from './types';
import { Span, Word, fold, splitWords } from './text';
import { PARTICLES, RELATIONS, isVocabulary, looksCommon } from './vocabulary';

export interface Identity {
  /** Lê todos os textos da chamada antes das trocas, para achar menção duvidosa. */
  scan(text: string, spans: Span[]): void;
  /** Chave do valor; undefined = só é o mesmo se estiver escrito igual. */
  keyOf(kind: EntityKind, raw: string, text?: string, start?: number): string | undefined;
}

const HIDDEN = /[\uE000-\uF8FF]/;
/** Pai e filho com o mesmo nome */
const SUFFIXES = new Set(['junior', 'jr', 'filho', 'filha', 'neto', 'neta', 'sobrinho', 'segundo', 'pai', 'senior']);
const OTHERS = new Set(['outra', 'outro', 'tal', 'certa', 'certo']);
const AFTER = new Set(['da', 'de', 'do', 'das', 'dos', 'del', 'di', 'que', 'ali', 'la', 'aqui']);

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', $: 's', '!': 'i' };

/** Mesma pronúncia aproximada: Gonçalves/Gonsalves, Luiz/Luis, Thiago/Tiago. */
export function sound(word: string): string {
  return word
    .replace(/ph/g, 'f').replace(/[ck]h/g, 'x').replace(/(?<![ln])h/g, '')
    .replace(/qu(?=[ei])/g, 'k').replace(/c(?=[ei])/g, 's').replace(/[cq]/g, 'k')
    .replace(/g(?=[ei])/g, 'j').replace(/z/g, 's').replace(/y/g, 'i').replace(/w/g, 'v')
    .replace(/(.)\1/g, '$1');
}

const nameParts = (folded: string): string[] => splitWords(folded).map((w) => w.fold).filter((t) => !PARTICLES.has(t));

/** Como está e, se houver número no lugar de letra, como se lê ("g3n1v4ld0"). */
function readings(raw: string): string[][] {
  const plain = fold(raw);
  if (!/[0-9@$!]/.test(plain)) return [nameParts(plain)];
  const read = (one: string) => nameParts(plain.replace(/[0-9@$!]/g, (c) => (c === '1' ? one : LEET[c] ?? c)));
  return [read('i'), read('l')];
}

const sameWord = (part: string, token: string): boolean =>
  part === token || (part.length === 1 && token[0] === part) || (part.length >= 4 && token.length >= 4 && sound(part) === sound(token));

/** Quantas palavras do nome o trecho cobre, a partir do primeiro nome; 0 = não é ele. */
function covers(parts: string[], tokens: string[], letters: string): number {
  if (!parts.length || !tokens.length) return 0;
  // "Ge ni val do", "joanaprates"; em "J.o.a.n.a" as letras que parecem ligação ("e") também contam
  const joined = [parts.join(''), letters];
  let glued = '';
  for (let i = 0; i < tokens.length; i += 1) {
    glued += tokens[i];
    if (joined.includes(glued)) return i + 1;
  }
  if (parts[0].length < 2 || !sameWord(parts[0], tokens[0])) return 0;
  let at = 1;
  for (const part of parts.slice(1)) {
    while (at < tokens.length && !sameWord(part, tokens[at])) at += 1;
    if (at >= tokens.length) return 0;
    at += 1;
  }
  return parts.length;
}

interface Reading {
  key: string;
  /** nome completo: vale em qualquer contexto */
  full: boolean;
  /** o texto ao redor pode estar falando de outra pessoa */
  doubtful: boolean;
}

export function buildIdentity(names: readonly string[][], phones: readonly string[]): Identity {
  const people = new Map<string, string[]>();
  for (const name of names) {
    const tokens = name.filter((t) => !PARTICLES.has(t));
    if (tokens.length) people.set(tokens.join(' '), tokens);
  }
  const knownPhones = [...new Set(phones.map(phoneDigits).filter((d) => d.length >= 10))];
  /** nome curto que, em algum ponto da chamada, pode ser de outra pessoa */
  const held = new Set<string>();
  let cached: { text: string; words: Word[] } | null = null;
  const wordsOf = (text: string): Word[] => {
    if (cached?.text !== text) cached = { text, words: splitWords(text) };
    return cached.words;
  };

  function read(raw: string, text: string, start: number): Reading | null {
    if (HIDDEN.test(raw)) return null;
    const options = readings(raw);
    const letters = fold(raw).replace(/[^a-z]/g, '');
    const matches: Array<{ key: string; tokens: string[]; covered: number }> = [];
    for (const [key, tokens] of people) {
      const covered = Math.max(...options.map((parts) => covers(parts, tokens, letters)));
      if (covered) matches.push({ key, tokens, covered });
    }
    const around = neighbours(wordsOf(text), text, start, start + raw.length);
    const exact = matches.filter((m) => m.covered === m.tokens.length && m.tokens.length > 1);
    if (exact.length === 1) return SUFFIXES.has(around.next) ? null : { key: exact[0].key, full: true, doubtful: false };
    if (matches.length !== 1) return null;
    const [{ key, tokens }] = matches;
    const doubtful = around.doubt || tokens.slice(1).some((t) => SUFFIXES.has(t) && !options.some((parts) => parts.includes(t)));
    return { key, full: false, doubtful };
  }

  return {
    scan(text, spans) {
      for (const span of spans) {
        if (span.kind !== 'PESSOA') continue;
        const raw = text.slice(span.start, span.end);
        const found = read(raw, text, span.start);
        if (found?.doubtful) held.add(found.key);
        if (found) continue;
        // "Maria Taborda" no texto: "Maria" sozinha pode ser ela, e não a do cadastro
        const parts = readings(raw)[0];
        if (parts.length > 1) for (const [key, tokens] of people) if (sameWord(parts[0], tokens[0])) held.add(key);
      }
    },
    keyOf(kind, raw, text = raw, start = 0) {
      if (kind === 'PESSOA') {
        const found = read(raw, text, start);
        return found && (found.full || (!found.doubtful && !held.has(found.key))) ? found.key : undefined;
      }
      if (HIDDEN.test(raw)) return undefined;
      const digits = raw.replace(/\D/g, '');
      const compact = fold(raw).replace(/[^a-z0-9]/g, '');
      switch (kind) {
        case 'CPF': return digits.length === 11 ? digits : undefined;
        case 'CNPJ': return digits.length === 14 ? digits : undefined;
        case 'CEP': return digits.length === 8 ? digits : undefined;
        case 'SUS': return digits.length === 15 ? digits : undefined;
        case 'CARTAO': return digits.length >= 13 ? digits : undefined;
        case 'PLACA': return compact.length === 7 ? compact : undefined;
        case 'RG': return digits.length >= 5 && !/[a-z]{2}/.test(compact) ? compact : undefined;
        case 'EMAIL': return raw.includes('@') ? fold(raw) : undefined;
        case 'ENDERECO': return fold(raw).split(/[^a-z0-9]+/).filter(Boolean).join(' ') || undefined;
        case 'TEL': {
          const phone = phoneDigits(raw);
          if (phone.length >= 10) return phone;
          // sem DDD: só se for de UM telefone conhecido
          const owners = phone.length >= 8 ? knownPhones.filter((known) => known.endsWith(phone)) : [];
          return owners.length === 1 ? owners[0] : undefined;
        }
        default: return undefined;
      }
    },
  };
}

/** Só algarismos, sem o 55 do país nem o 0 da operadora. */
function phoneDigits(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
  return digits.length >= 11 && digits.startsWith('0') ? digits.slice(1) : digits;
}

/** O que vem antes e depois do nome sugere outra pessoa? ("minha vizinha Maria", "Maria da esquina", "Ana Maria") */
function neighbours(words: Word[], text: string, start: number, end: number): { doubt: boolean; next: string } {
  let low = 0;
  let high = words.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (words[middle].start < start) low = middle + 1;
    else high = middle;
  }
  const first = low;
  let after = first;
  while (after < words.length && words[after].start < end) after += 1;

  const stop = /[.!?;\n]/;
  const near = /^[\s'’´`-]{1,4}$/;
  let doubt = false;
  for (let i = first - 1; i >= 0 && first - i <= 3 && !stop.test(text.slice(words[i].end, words[i + 1].start)); i -= 1) {
    if (RELATIONS.has(words[i].fold) || OTHERS.has(words[i].fold)) doubt = true;
  }
  const before = words[first - 1];
  const isNameLike = (w: Word) => !isVocabulary(w.fold) && !looksCommon(w.fold) && !/\d/.test(w.fold);
  if (before && near.test(text.slice(before.end, start)) && isNameLike(before)) doubt = true;

  let from = end;
  for (let i = after; i < words.length && i - after < 3 && !stop.test(text.slice(from, words[i].start)); i += 1) {
    if (RELATIONS.has(words[i].fold)) doubt = true;
    from = words[i].end;
  }
  const following = words[after];
  const joined = following && near.test(text.slice(end, following.start));
  if (joined && (AFTER.has(following.fold) || SUFFIXES.has(following.fold) || isNameLike(following))) doubt = true;
  return { doubt, next: joined ? following.fold : '' };
}
