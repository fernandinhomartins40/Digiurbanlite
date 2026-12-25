/**
 * Nomes prováveis que o sistema não conhecia: pelo contexto ("meu nome é",
 * "minha filha"), por uma lista curta e, no texto livre, pela maiúscula.
 */
import { Masker, Span, Word } from './text';
import { splitWords } from './text';
import {
  PARTICLES, PLACE, RELATIONS, TITLES_STRONG, TITLES_WEAK,
  isFirstName, isListedName, isStop, isSureFirstName, isSureSurname, isSurname, isVocabulary, looksCommon, looksLikeTerm,
} from './vocabulary';

const POSSESSIVE = new Set(['meu', 'minha', 'nosso', 'nossa', 'seu', 'sua', 'meus', 'minhas']);
const BETWEEN = new Set(['mais', 'velho', 'velha', 'novo', 'nova', 'menor', 'maior', 'querido', 'querida', 'falecido', 'falecida', 'finado', 'finada', 'materna', 'paterna', 'materno', 'paterno']);
const ARTICLES = new Set(['o', 'a', 'do', 'da', 'ao', 'com', 'pelo', 'pela', 'pro', 'pra', 'dos', 'das', 'para', 'por']);
const PLACE_MIDDLE = new Set('municipal estadual publica publico professor professora prof doutor doutora dr dra padre presidente governador prefeito vereador dom dona coronel general marechal nossa senhora da de do das dos infantil fundamental basica rural'.split(' '));

/** Maiúsculas e minúsculas dizem algo? (texto todo em maiúscula, ou Todo Em Título, não diz) */
export function isMixedCase(text: string, words: Word[] = splitWords(text)): boolean {
  let lower = 0;
  let upper = 0;
  for (const char of text) {
    if (char === char.toLowerCase()) {
      if (char !== char.toUpperCase()) lower += 1;
    } else upper += 1;
  }
  if (lower === 0 || lower < upper) return false;
  // quem escreve tudo em minúsculas também não dá pista
  if (!words.some((w, i) => w.cap && i > 0 && !/[.!?:\n]/.test(text.slice(words[i - 1].end, w.start)))) return false;
  const long = words.filter((w) => w.raw.length > 2);
  return long.length < 6 || long.filter((w) => w.cap).length / long.length < 0.9;
}

/** O nome vem logo depois de "rua", "escola municipal", "bairro"...? */
export function afterPlace(words: Word[], index: number): boolean {
  for (let j = index - 1; j >= 0 && index - j <= 5; j -= 1) {
    if (words[j + 1].start - words[j].end > 3) return false;
    if (PLACE.has(words[j].fold)) return true;
    if (!PLACE_MIDDLE.has(words[j].fold)) return false;
  }
  return false;
}

type Level = 'strong' | 'weak' | 'listed';

export function maskProbableNames(input: string, masker: Masker, loose: boolean): string {
  const words = splitWords(input);
  const mixed = isMixedCase(input, words);
  const gap = (a: number, b: number) => input.slice(words[a].end, words[b].start);
  const joined = (a: number, b: number) =>
    /^[\s'’´`-]{1,4}$/.test(gap(a, b)) || (words[a].raw.length <= 2 && /^\.\s{0,2}$/.test(gap(a, b)));
  const isWord = (i: number) => Boolean(words[i]) && !/\d/.test(words[i].fold);
  const sentenceStart = (i: number) => i === 0 || /[.!?:\n•*–—]\s*$/.test(gap(i - 1, i)) || /\n/.test(gap(i - 1, i));
  const capName = (i: number) =>
    mixed && words[i].cap && words[i].raw.length > 1 && !isVocabulary(words[i].fold)
    && !(sentenceStart(i) ? looksCommon(words[i].fold) : looksLikeTerm(words[i].fold));

  const accepts = (i: number, level: Level): boolean => {
    if (!isWord(i)) return false;
    const { fold: word } = words[i];
    if (isStop(word)) return false;
    if (isListedName(word) || capName(i)) return true;
    if (level === 'listed' || word.length < 2) return false;
    if (level === 'strong') return !looksCommon(word) || (mixed && words[i].cap);
    return word.length >= 4 && !looksCommon(word);
  };

  const extend = (from: number, strong: boolean): number => {
    let end = from;
    for (let j = from + 1; j < words.length && j - from <= 8; j += 1) {
      if (!joined(j - 1, j)) break;
      const { fold: word, raw, cap } = words[j];
      const next = j + 1;
      const nextOk = Boolean(words[next]) && joined(j, next);
      if (PARTICLES.has(word)) {
        if (!nextOk || !isWord(next)) break;
        if (words[next].raw.length === 1 && words[next].cap && word !== 'e') continue;
        const follow = word === 'e'
          ? !isFirstName(words[next].fold) && isSurname(words[next].fold) && (!mixed || words[next].cap) && end > from
          : !isStop(words[next].fold) && (isListedName(words[next].fold) || capName(next) || (strong && !looksCommon(words[next].fold)));
        if (!follow) break;
        end = next;
        j = next;
        continue;
      }
      if (raw.length === 1 && cap && nextOk && isWord(next) && (isListedName(words[next].fold) || capName(next))) continue;
      if (raw.length === 1 && /^\./.test(input.slice(words[j].end, words[j].end + 1)) && cap) {
        end = j;
        continue;
      }
      if (!isWord(j) || isStop(word)) break;
      const ok = mixed && !cap
        ? isSureSurname(word) || isSureFirstName(word)
        : isListedName(word) || (!mixed && word.length >= 4 && !looksCommon(word));
      if (!ok && !capName(j) && !(strong && !looksCommon(word))) break;
      end = j;
    }
    return end;
  };

  const spans: Span[] = [];
  let i = 0;
  const take = (from: number, strong: boolean): void => {
    const end = extend(from, strong);
    spans.push({ start: words[from].start, end: words[end].end, kind: 'PESSOA' });
    i = end + 1;
  };

  while (i < words.length) {
    const context = nameAfterContext(words, input, i);
    if (context && accepts(context.at, context.level)) {
      take(context.at, context.level === 'strong');
      continue;
    }
    if (!isWord(i)) {
      i += 1;
      continue;
    }
    const word = words[i];

    // sobrenome colado num nome já trocado: "[PESSOA_1] Taborda"
    if (followsHiddenPerson(input, word, masker) && !isStop(word.fold) && (isSureSurname(word.fold) || capName(i) || ((!mixed || word.cap) && isSurname(word.fold)))) {
      take(i, false);
      continue;
    }

    // "Vitória, 45 anos", "Rosa, brasileira, casada"
    const described = Boolean(words[i + 1]) && /^\s?,\s{0,2}$/.test(gap(i, i + 1)) && (capName(i) || isFirstName(word.fold))
      && (/^(?:brasileir|casad|solteir|viuv|divorciad|portador|inscrit)/.test(words[i + 1].fold)
        || (/^\d{1,3}$/.test(words[i + 1].fold) && words[i + 2]?.fold === 'anos'));
    const sure = described || isSureFirstName(word.fold) || isSureSurname(word.fold);
    const pair = isFirstName(word.fold) && !isStop(word.fold) && Boolean(words[i + 1]) && joined(i, i + 1)
      && (isSureSurname(words[i + 1].fold) || (isSurname(words[i + 1].fold) && mixed && word.cap && words[i + 1].cap));
    if (sure || pair) {
      if (afterPlace(words, i)) i = extend(i, false) + 1;
      else take(i, false);
      continue;
    }

    if (loose && capName(i)) {
      const end = extend(i, false);
      const place = afterPlace(words, i);
      const article = i > 0 && !sentenceStart(i) && ARTICLES.has(words[i - 1].fold) && word.raw.length > 2;
      if (!place && (end > i || article)) {
        take(i, false);
        continue;
      }
      i = end + 1;
      continue;
    }
    i += 1;
  }
  return masker.apply(input, spans);
}

function followsHiddenPerson(text: string, word: Word, masker: Masker): boolean {
  const before = /([\uE000-\uF8FF])(?:\s{1,2}(?:da|de|do|das|dos))?\s{1,2}$/i.exec(text.slice(Math.max(0, word.start - 8), word.start));
  return Boolean(before) && masker.kindOf((before as RegExpExecArray)[1]) === 'PESSOA';
}

/** Se a palavra `i` abre um contexto de nome, diz onde o nome deveria começar. */
function nameAfterContext(words: Word[], text: string, i: number): { at: number; level: Level } | null {
  const f = (n: number): string => words[n]?.fold ?? '';
  const gapAfter = (n: number): string => (words[n + 1] ? text.slice(words[n].end, words[n + 1].start) : '\n\n');
  const clean = (from: number, to: number): boolean => {
    for (let n = from; n < to; n += 1) if (/[.!?;\uE000-\uF8FF]/.test(gapAfter(n)) && words[n].raw.length > 4) return false;
    return Boolean(words[to]);
  };
  const skip = (n: number, list: string[]): number => (list.includes(f(n)) ? n + 1 : n);
  const word = f(i);

  if (word === 'nome') {
    let j = i + 1;
    while (['completo', 'dela', 'dele', 'social', 'civil'].includes(f(j)) || (/^d[aeo]$/.test(f(j)) && RELATIONS.has(f(j + 1)))) j += /^d[aeo]$/.test(f(j)) ? 2 : 1;
    const is = f(j) === 'e';
    if (is) j += 1;
    if (j > i && (is || /[:=]/.test(gapAfter(j - 1)) || (POSSESSIVE.has(f(i - 1)) && j === i + 1)) && !/\n/.test(gapAfter(j - 1)) && clean(i, j)) return { at: j, level: 'strong' };
    return null;
  }
  if ((word === 'me' && f(i + 1) === 'chamo') || (word === 'se' && /^cham(?:a|ava)$/.test(f(i + 1))) || (word === 'chamo' && f(i + 1) === 'me')) {
    const at = skip(i + 2, ['o', 'a']);
    return clean(i, at) ? { at, level: 'strong' } : null;
  }
  if (word === 'chamado' || word === 'chamada' || word === 'apelido' || word === 'assinado' || word === 'ass' || word === 'att' || word === 'atenciosamente') {
    const at = skip(i + 1, ['o', 'a', 'e', 'de', 'por']);
    return clean(i, at) ? { at, level: word.startsWith('chamad') ? 'weak' : 'listed' } : null;
  }
  // despedida no fim do texto: "Obrigada, Lurdes"
  if (/^(?:obrigad[oa]|grat[oa]|abraco|abracos)$/.test(word) && words.length - i <= 5 && words[i + 1]) {
    return { at: i + 1, level: 'strong' };
  }
  if (word === 'sou' || (word === 'aqui' && f(i + 1) === 'e') || (word === 'fala' && f(i + 1) === 'o')) {
    const j = word === 'sou' ? i + 1 : i + 2;
    const at = skip(j, ['o', 'a', 'eu']);
    if (!clean(i, at)) return null;
    return { at, level: at > j ? 'weak' : 'listed' };
  }
  if (RELATIONS.has(word)) {
    const mine = POSSESSIVE.has(f(i - 1));
    let j = i + 1;
    while (BETWEEN.has(f(j)) && j - i < 4) j += 1;
    if (f(j) === 'de' && /^\d{1,3}$/.test(f(j + 1)) && /^(?:anos?|meses|mes)$/.test(f(j + 2))) j += 3;
    let named = false;
    if (f(j) === 'e' && isListedName(f(j + 1))) j += 1;
    else if (f(j) === 'se' && /^cham/.test(f(j + 1))) {
      j += 2;
      named = true;
    } else if (/^chamad[oa]$/.test(f(j))) {
      j += 1;
      named = true;
    }
    if (!clean(i, j)) return null;
    const lead = gapAfter(j - 1);
    if (named) return { at: j, level: 'strong' };
    return { at: j, level: mine && /^\s{1,2}$/.test(lead) ? 'weak' : 'listed' };
  }
  if (TITLES_STRONG.has(word) && clean(i, i + 1) && !/,/.test(gapAfter(i))) return { at: i + 1, level: 'weak' };
  if (TITLES_WEAK.has(word) && clean(i, i + 1)) return { at: i + 1, level: 'listed' };
  return null;
}
