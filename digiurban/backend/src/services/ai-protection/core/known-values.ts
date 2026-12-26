/**
 * Valores que o sistema já conhece somem do texto primeiro: é a defesa mais
 * forte, porque não depende de adivinhar.
 */
import { EntityKind, KnownValue } from './types';
import { Masker, Span, Word, escapeRegExp, fold, mergeSpans, sanitize, splitWords } from './text';
import {
  AMBIGUOUS_FIRST, COMMON, PARTICLES, PLACE, RELATIONS, STOPWORDS, STREETS, TITLES_STRONG, TITLES_WEAK, isAmbiguousName, isVocabulary,
} from './vocabulary';
import { afterPlace, isMixedCase } from './names';
import { withHouseNumber } from './patterns';
import { buildIdentity, sound, type Identity } from './identity';

const PERSON_KINDS = new Set<EntityKind>(['PESSOA']);
const SEP = '[^a-z0-9\\n\\uE000-\\uF8FF]';

function allMatches(folded: string, re: RegExp, kind: EntityKind): Span[] {
  const spans: Span[] = [];
  for (const match of folded.matchAll(re)) {
    if (match[0]) spans.push({ start: match.index as number, end: (match.index as number) + match[0].length, kind });
  }
  return spans;
}

/** Entre os algarismos de um documento cabe qualquer sinal, até quebra de linha. */
const ANY_GAP = '[^a-z0-9\\uE000-\\uF8FF]{0,3}';

/** Letras e números do valor, aceitando pontuação diferente ("529.982..." = "529982..."). */
function looseCode(chars: string): RegExp {
  const long = chars.length >= 7;
  const body = [...chars].map(escapeRegExp).join(long ? ANY_GAP : '[ .,\\-/()]{0,3}');
  // número comprido some mesmo grudado em palavra ("cpf529982...")
  if (long && /^\d+$/.test(chars)) return new RegExp(`(?<!\\d)\\(?${body}(?!\\d)`, 'g');
  return new RegExp(`(?<![a-z0-9])\\(?${body}(?![a-z0-9])`, 'g');
}

/** Mesmas palavras, com qualquer pontuação entre elas. */
function phrase(tokens: string[]): string {
  return tokens.map(escapeRegExp).join(`${SEP}{1,4}`);
}

const words = (folded: string): string[] => folded.split(/[^a-z0-9]+/).filter(Boolean);

function numericPatterns(kind: EntityKind, value: string): RegExp[] {
  const chars = value.replace(/[^a-z0-9]/g, '');
  if (chars.length < 3) return [];
  const list = [looseCode(chars)];
  if (kind === 'TEL') {
    let digits = chars.replace(/\D/g, '');
    if (digits.length >= 12 && digits.startsWith('55')) digits = digits.slice(2);
    if (digits.length >= 8) {
      list.push(new RegExp(looseCode(digits).source.replace('(?<!\\d)', `(?<!\\d)(?:\\+?55${ANY_GAP})?0?`), 'g'));
      const local = digits.slice(-8);
      list.push(new RegExp(`(?<!\\d)(?:9${ANY_GAP})?${[...local].join(ANY_GAP)}(?!\\d)`, 'g'));
    }
  }
  return list;
}

function addressPatterns(value: string): RegExp[] {
  const list: RegExp[] = [];
  const parts = value.split(/[,;\n]|\s-\s/).map((p) => p.trim()).filter(Boolean);
  const all = words(value);
  if (all.length > 1) list.push(new RegExp(`(?<![a-z0-9])${phrase(all)}(?![a-z0-9])`, 'g'));
  // antes do resto: em "Rua X, 482" o número vem depois do nome
  let number = '';
  parts.forEach((part, index) => {
    const tokens = words(part);
    const last = tokens[tokens.length - 1] ?? '';
    if (/^\d{1,6}[a-z]?$/.test(last) && (tokens.length === 1 || index === 0)) number = number || last;
  });
  parts.forEach((part) => {
    const tokens = words(part);
    if (!tokens.length) return;
    const digits = part.replace(/\D/g, '');
    if (digits.length === 8 && tokens.every((t) => /^\d+$/.test(t) || t === 'cep')) {
      list.push(looseCode(digits));
      return;
    }
    const type = STREETS.has(tokens[0]) || tokens[0] === 'r' || tokens[0] === 'tv' || tokens[0] === 'al';
    let core = type ? tokens.slice(1) : tokens;
    if (core.length > 1 && core[core.length - 1] === number) core = core.slice(0, -1);
    core = core.filter((t, i) => i > 0 || !PARTICLES.has(t) || core.length < 2);
    const text = core.join('');
    if (!core.length || text.length < 3 || /^\d+$/.test(text)) {
      if (type && core.length) {
        list.push(new RegExp(`(?<![a-z0-9])(?:rua|r|avenida|av|travessa|tv|alameda|rodovia|estrada)${SEP}{1,3}${phrase(core)}(?![a-z0-9])`, 'g'));
      }
      return;
    }
    const prefix = `(?:(?:rua|r|avenida|av|travessa|tv|alameda|al|rodovia|rod|estrada|beco|viela${type ? `|${escapeRegExp(tokens[0])}` : ''})${SEP}{1,3})`;
    const link = `(?:(?:da|de|do|das|dos)${SEP}{1,3})?`;
    const tail = number
      ? `(?:${SEP}{1,4}(?:(?:n|no|nr|num|numero)?${SEP}{0,3})${escapeRegExp(number)}(?![a-z0-9]))`
      : '';
    const single = core.every((t) => isVocabulary(t) || PARTICLES.has(t) || isAmbiguousName(t));
    const body = `${link}${phrase(core)}(?![a-z0-9])`;
    if (single && core.length < 3) {
      // "Central", "das Flores": palavra comum só conta com "rua" antes ou o número depois
      list.push(new RegExp(`(?<![a-z0-9])${prefix}${body}${tail ? `${tail}?` : ''}`, 'g'));
      if (tail) list.push(new RegExp(`(?<![a-z0-9])${body}${tail}`, 'g'));
    } else {
      list.push(new RegExp(`(?<![a-z0-9])${prefix}?${body}${tail ? `${tail}?` : ''}`, 'g'));
    }
  });
  if (number) {
    list.push(new RegExp(`(?<![a-z0-9])(?:casa|numero|n[o\u00ba\u00b0]?|num|nr|apto|apartamento)${SEP}{0,3}${escapeRegExp(number)}(?![a-z0-9])`, 'g'));
  }
  return list;
}

/** Nome próprio não tem tamanho mínimo aqui; o resto precisa ser reconhecível. */
function genericPatterns(value: string): RegExp[] {
  const chars = value.replace(/[^a-z0-9]/g, '');
  if (chars.length < 3) return [];
  if (/\d/.test(chars) && !/\s/.test(value.trim())) return [looseCode(chars)];
  const tokens = words(value);
  return [new RegExp(`(?<![a-z0-9])${phrase(tokens)}(?![a-z0-9])`, 'g')];
}

/** `names`: "joana" de joana@... é o nome dela; quem esconde é a parte de nomes, inteira. */
function emailPatterns(value: string, names: ReadonlySet<string>): RegExp[] {
  const list = [new RegExp(`(?<![a-z0-9])${escapeRegExp(value)}(?![a-z0-9])`, 'g')];
  const local = value.split('@')[0];
  if (local.length >= 5 && !isVocabulary(local) && !names.has(local)) list.push(new RegExp(`(?<![a-z0-9])${escapeRegExp(local)}(?![a-z0-9])`, 'g'));
  return list;
}

const NUMERIC: ReadonlySet<EntityKind> = new Set<EntityKind>(['CPF', 'CNPJ', 'RG', 'SUS', 'PLACA', 'TEL', 'CEP', 'CARTAO']);

export interface KnownMatcher {
  /** documentos, contatos e endereços */
  maskExact(text: string, masker: Masker): string;
  /** nomes: completo, primeiro nome, sobrenomes, apelido comum e erro leve de digitação */
  maskPeople(text: string, masker: Masker): string;
  /** quando dois trechos são o mesmo valor; já leu `texts`, tudo o que a chamada vai enviar */
  identity(texts: string[]): Identity;
}

export function buildKnownMatcher(known: readonly KnownValue[]): KnownMatcher {
  const exact: Array<{ kind: EntityKind; re: RegExp }> = [];
  const people: string[][] = [];
  const seen = new Set<string>();
  const names = new Set(known.filter((item) => PERSON_KINDS.has(item.kind)).flatMap((item) => splitWords(fold(sanitize(String(item.value ?? '')))).map((w) => w.fold)));

  for (const item of known) {
    if (item.value === null || item.value === undefined) continue;
    const value = fold(sanitize(String(item.value))).trim();
    if (!value || seen.has(`${item.kind}|${value}`)) continue;
    seen.add(`${item.kind}|${value}`);
    if (PERSON_KINDS.has(item.kind)) {
      people.push(splitWords(value).map((w) => w.fold));
      continue;
    }
    const patterns =
      item.kind === 'ENDERECO' ? addressPatterns(value)
        : item.kind === 'EMAIL' ? emailPatterns(value, names)
          : NUMERIC.has(item.kind) ? numericPatterns(item.kind, value)
            : genericPatterns(value);
    for (const re of patterns) exact.push({ kind: item.kind, re });
  }

  return {
    maskExact(text, masker) {
      if (!exact.length) return text;
      const folded = fold(text);
      const spans: Span[] = [];
      for (const { kind, re } of exact) spans.push(...allMatches(folded, re, kind));
      if (spans.some((span) => span.kind === 'ENDERECO')) {
        const list = splitWords(text);
        spans.push(...mergeSpans(spans).filter((span) => span.kind === 'ENDERECO').map((span) => withHouseNumber(text, list, span)));
      }
      // o trecho maior dá o tipo e engole os menores
      return masker.apply(text, spans);
    },
    maskPeople(text, masker) {
      return people.length ? masker.apply(text, findPeople(text, people)) : text;
    },
    identity(texts) {
      const identity = buildIdentity(people, known.filter((item) => item.kind === 'TEL').map((item) => sanitize(String(item.value))));
      if (people.length) for (const text of texts) identity.scan(text, mergeSpans(findPeople(text, people)));
      return identity;
    },
  };
}

const NICKNAMES: Record<string, string[]> = {
  jose: ['ze', 'zeca', 'zezinho', 'zequinha'],
  francisco: ['chico', 'chiquinho'],
  francisca: ['chica', 'chiquinha'],
  antonio: ['toninho', 'tonho', 'tonico', 'toni', 'tony'],
  sebastiao: ['tiao', 'bastiao'],
  aparecida: ['cida', 'cidinha'],
  roberto: ['beto', 'betinho'],
  alberto: ['beto', 'betinho'],
  gilberto: ['beto', 'giba'],
  eduardo: ['edu', 'dudu'],
  eduarda: ['duda'],
  fernando: ['nando', 'nandinho'],
  fernanda: ['nanda', 'fe'],
  rafael: ['rafa'],
  rafaela: ['rafa'],
  gabriel: ['gabi', 'biel'],
  gabriela: ['gabi'],
  carolina: ['carol'],
  caroline: ['carol'],
  leonardo: ['leo'],
  luiz: ['lula', 'luizinho'],
  luis: ['luisinho'],
  manoel: ['mane', 'maneco'],
  manuel: ['mane', 'maneco'],
  terezinha: ['tereza', 'teca'],
  teresinha: ['teresa', 'teca'],
  beatriz: ['bia'],
  marcos: ['marquinhos'],
  marco: ['marquinho'],
  alexandre: ['xande', 'ale'],
  ricardo: ['cadu', 'rick'],
  rodrigo: ['digo'],
  patricia: ['pati', 'paty'],
  daniela: ['dani'],
  daniel: ['dani'],
  joao: ['jao', 'joaozinho'],
  raimundo: ['mundinho', 'dico'],
  pedro: ['pedrinho'],
  carlos: ['carlinhos'],
  joaquim: ['quim', 'quinzinho'],
};

function nicknames(first: string): string[] {
  const list = [...(NICKNAMES[first] ?? [])];
  if (first.length >= 3) {
    const stem = first.replace(/[aeiou]?s?$/, '');
    const end = /a$/.test(first) ? 'inha' : 'inho';
    if (stem.length >= 2) list.push(stem + end);
    list.push(`${first}z${end}`, first + end);
  }
  return list.filter((n) => !isVocabulary(n));
}

/** Uma letra trocada, a mais, a menos ou invertida. */
function oneTypo(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return a === b;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/** "marialuiza": só nomes conhecidos grudados, sem sobrar letra. */
function isGlued(word: string, sure: ReadonlySet<string>, weak: ReadonlySet<string>): boolean {
  if (word.length < 6 || word.length > 60) return false;
  // reach[i]: 0 = não chega, 1 = chega só com nome fraco, 2 = chega com nome certo
  const reach = new Array<number>(word.length + 1).fill(0);
  reach[0] = 1;
  for (let i = 0; i < word.length; i += 1) {
    if (!reach[i]) continue;
    for (const [set, strong] of [[sure, true], [weak, false]] as const) {
      for (const name of set) {
        if (name.length < 3 || !word.startsWith(name, i)) continue;
        reach[i + name.length] = Math.max(reach[i + name.length], strong ? 2 : reach[i]);
      }
    }
  }
  return reach[word.length] === 2;
}

/** "J.o.a.n.a", "G e n i v a l d o": letras soltas que formam um nome. */
function spelledNames(text: string, names: ReadonlySet<string>): Span[] {
  const spans: Span[] = [];
  for (const match of text.matchAll(/(?<![\p{L}\p{N}])\p{L}(?:[ ._*-]{1,2}\p{L}(?![\p{L}\p{N}])){2,60}/gu)) {
    const base = match.index as number;
    const at: number[] = [];
    let joined = '';
    for (let i = 0; i < match[0].length; i += 1) {
      if (!/\p{L}/u.test(match[0][i])) continue;
      at.push(base + i);
      joined += match[0][i];
    }
    const folded = fold(joined);
    for (const name of names) {
      if (name.length < 3) continue;
      const found = folded.indexOf(name);
      if (found >= 0) spans.push({ start: at[found], end: at[found + name.length - 1] + 1, kind: 'PESSOA' });
    }
  }
  return spans;
}

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '9': 'g', '@': 'a', $: 's', '!': 'i' };

/** "G3n1v4ld0": número no lugar de letra. */
function leetNames(text: string, names: ReadonlySet<string>): Span[] {
  const spans: Span[] = [];
  for (const match of text.matchAll(/(?<![\p{L}\p{N}@$])(?=[^\s]{0,30}\p{L})(?=\p{L}{0,30}[0-9@$!])[\p{L}\p{N}@$!]{4,30}(?![\p{L}\p{N}@$])/gu)) {
    const plain = fold(match[0]).replace(/!+$/, '').replace(/[0134578 9@$!]/g, (c) => LEET[c] ?? c);
    if (names.has(plain) || names.has(plain.replace(/i/g, 'l')) || (match[0].includes('1') && names.has(fold(match[0]).replace(/1/g, 'l').replace(/[034578 9@$!]/g, (c) => LEET[c] ?? c)))) {
      spans.push({ start: match.index as number, end: (match.index as number) + match[0].length, kind: 'PESSOA' });
    }
  }
  return spans;
}

/** "Geni\nvaldo", "Ge ni val do": nome partido em pedaços. */
function brokenNames(text: string, list: Word[], names: ReadonlySet<string>): Span[] {
  const spans: Span[] = [];
  for (let i = 0; i < list.length; i += 1) {
    let joined = list[i].fold;
    // "rosa na rua" não é "Rosana"
    let odd = !isVocabulary(joined) && !STOPWORDS.has(joined);
    for (let j = i + 1; j < list.length && j - i < 6; j += 1) {
      const gap = text.slice(list[j - 1].end, list[j].start);
      if (gap.length > 3 || /[\uE000-\uF8FF]/.test(gap)) break;
      joined += list[j].fold;
      if (joined.length > 30) break;
      odd = odd || (!isVocabulary(list[j].fold) && !STOPWORDS.has(list[j].fold));
      if (odd && joined.length >= 5 && names.has(joined)) spans.push({ start: list[i].start, end: list[j].end, kind: 'PESSOA' });
    }
  }
  return spans;
}

type Match = 'sure' | 'weak' | null;

function findPeople(text: string, people: string[][]): Span[] {
  const sure = new Set<string>();
  const weak = new Set<string>();
  for (const tokens of people) {
    const useful = tokens.filter((t) => !PARTICLES.has(t));
    useful.forEach((token, index) => {
      const common = STOPWORDS.has(token) || COMMON.has(token) || PLACE.has(token);
      const rosa = index === 0 && useful.length > 0 && AMBIGUOUS_FIRST.has(token) && token !== 'luz';
      if (token.length < 3 || (!rosa && (common || isAmbiguousName(token)))) weak.add(token);
      else sure.add(token);
      if (index === 0) nicknames(token).forEach((n) => (n.length < 3 ? weak : sure).add(n));
    });
  }
  const typoTargets = [...sure].filter((t) => t.length >= 5);
  const bySound = new Set([...sure].filter((t) => t.length >= 4).map(sound));

  const cache = new Map<string, Match>();
  const matchOf = (word: string): Match => {
    const cached = cache.get(word);
    if (cached !== undefined) return cached;
    let result: Match = null;
    if (sure.has(word)) result = 'sure';
    else if (weak.has(word)) result = 'weak';
    else if (word.length >= 4 && !isVocabulary(word) && !/\d/.test(word)) {
      if (bySound.has(sound(word)) || isGlued(word, sure, weak)) result = 'sure';
      else if (typoTargets.some((t) => t[0] === word[0] && oneTypo(t, word))) result = word.length >= 6 ? 'sure' : 'weak';
    }
    cache.set(word, result);
    return result;
  };

  const list = splitWords(text);
  const mixed = isMixedCase(text, list);
  const spans: Span[] = [...spelledNames(text, sure), ...leetNames(text, sure), ...brokenNames(text, list, sure)];
  let i = 0;
  while (i < list.length) {
    const first = matchOf(list[i].fold);
    if (!first) {
      i += 1;
      continue;
    }
    // junta "Maria da Silva" num código só
    let end = i;
    let hasSure = first === 'sure';
    let count = 1;
    for (let j = i + 1; j < list.length; j += 1) {
      if (!nameGap(text, list[j - 1], list[j])) break;
      const next = matchOf(list[j].fold);
      const following = list[j + 1];
      if (!next) {
        const skippable = (PARTICLES.has(list[j].fold) && list[j].fold !== 'e') || (list[j].raw.length === 1 && list[j].cap);
        const later = list[j + 2];
        const resumes = following && nameGap(text, list[j], following)
          && (matchOf(following.fold) || (following.raw.length === 1 && following.cap && later && nameGap(text, following, later) && matchOf(later.fold)));
        if (skippable && resumes) continue;
        break;
      }
      end = j;
      count += 1;
      hasSure = hasSure || next === 'sure';
    }
    if (hasSure || count > 1 || weakEvidence(text, list, i, mixed)) {
      spans.push({ start: list[i].start, end: list[end].end, kind: 'PESSOA' });
    }
    i = end + 1;
  }
  return spans;
}

/** Só espaço, hífen, apóstrofo ou ponto de abreviação entre as palavras. */
export function nameGap(text: string, a: Word, b: Word): boolean {
  const gap = text.slice(a.end, b.start);
  return /^[\s'’´`-]{1,4}$/.test(gap) || (a.raw.length <= 2 && /^\.\s{0,2}$/.test(gap));
}

function weakEvidence(text: string, list: Word[], index: number, mixed: boolean): boolean {
  const word = list[index];
  const before = list[index - 1];
  if (before && (TITLES_STRONG.has(before.fold) || TITLES_WEAK.has(before.fold) || RELATIONS.has(before.fold))) return true;
  if (!mixed || !word.cap || STOPWORDS.has(word.fold)) return false;
  const start = !before || /[.!?:\n]\s*$/.test(text.slice(before.end, word.start));
  return !start && !afterPlace(list, index);
}
