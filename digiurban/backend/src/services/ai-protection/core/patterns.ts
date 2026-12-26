/**
 * Padrões de documento, contato e endereço (seção 3.6 do plano).
 * Documento sem pontuação só conta com dígito válido ou palavra de contexto.
 * Toda repetição tem limite: o tempo cresce em linha reta com o texto.
 */
import { EntityKind } from './types';
import { Masker, Span, Word, fold, splitWords } from './text';
import { PARTICLES, STOPWORDS, STREETS, isVocabulary, looksCommon } from './vocabulary';

const digitsOf = (value: string): string => value.replace(/\D/g, '');

export function isValidCpf(value: string): boolean {
  const d = digitsOf(value);
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const check = (size: number) => {
    let sum = 0;
    for (let i = 0; i < size; i += 1) sum += Number(d[i]) * (size + 1 - i);
    return ((sum * 10) % 11) % 10;
  };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}

/** Aceita também o CNPJ com letras. */
export function isValidCnpj(value: string): boolean {
  const d = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{12}\d{2}$/.test(d) || /^(.)\1+$/.test(d)) return false;
  const check = (size: number) => {
    let sum = 0;
    let weight = size - 7;
    for (let i = 0; i < size; i += 1) {
      sum += (d.charCodeAt(i) - 48) * weight;
      weight = weight === 2 ? 9 : weight - 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(d[12]) && check(13) === Number(d[13]);
}

export function isValidSus(value: string): boolean {
  const d = digitsOf(value);
  if (d.length !== 15 || !/^[12789]/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i += 1) sum += Number(d[i]) * (15 - i);
  return sum % 11 === 0;
}

export function isValidCard(value: string): boolean {
  const d = digitsOf(value);
  if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i += 1) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) n = n > 4 ? n * 2 - 9 : n * 2;
    sum += n;
  }
  return sum % 10 === 0;
}

interface Rule {
  kind: EntityKind;
  re: RegExp;
  /** grupo que é o dado; 0 = tudo */
  group?: number;
  test?: (match: string, all: RegExpMatchArray, original: string) => boolean;
}

const L = '(?<![a-z0-9])';
const R = '(?![a-z0-9])';
/** número com pontuação livre */
const NUM = (min: number, max: number) => `\\d(?:[ .\\-/]{0,2}\\d){${min - 1},${max - 1}}`;
const FILL = '[^\\d\\n\\uE000-\\uF8FF]{0,40}?';
const between = (min: number, max: number) => (m: string) => digitsOf(m).length >= min && digitsOf(m).length <= max;

/** Quase tudo número, com alguma letra no meio. */
const lookalike = (min: number) => (m: string) => /[a-z]/.test(m) && digitsOf(m).length >= min;

const YEARISH = /^(?:19|20)\d{2}$/;
const DDD = '(?:1[1-9]|2[12478]|3[1-8]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])';
const MONTHS = 'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';

const RULES: Rule[] = [
  // endereços da internet que apontam para uma pessoa ou um lugar
  { kind: 'ENDERECO', re: /(?:https?:\/\/)?(?:www\.)?(?:maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.[a-z.]{2,6}|google\.[a-z.]{2,6}\/maps|waze\.com|ul\.waze\.com|openstreetmap\.org)[^\s\uE000-\uF8FF]{0,300}/g },
  { kind: 'PESSOA', re: /(?:https?:\/\/)?(?:[a-z]{1,3}\.)?(?:facebook|fb|instagram|tiktok|linkedin|twitter|x)\.com(?:\.br)?\/[^\s\uE000-\uF8FF]{1,200}/g },
  { kind: 'TEL', re: /(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com|t\.me)\/[^\s\uE000-\uF8FF]{1,200}/g },
  { kind: 'ENDERECO', re: new RegExp(`${L}[2-9cfghjmpqrvwx]{4,8}\\+[2-9cfghjmpqrvwx]{2,3}${R}`, 'g'), test: (m) => /\d/.test(m) },
  // chave PIX aleatória, processo na justiça
  { kind: 'PROTOCOLO', re: new RegExp(`${L}[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}${R}`, 'g') },
  { kind: 'PROTOCOLO', re: /(?<!\d)\d{7} ?- ?\d{2} ?\. ?\d{4} ?\. ?\d ?\. ?\d{2} ?\. ?\d{4}(?!\d)/g },

  { kind: 'EMAIL', re: /[a-z0-9._%+-]{1,100}@[a-z0-9.-]{1,100}\.[a-z]{2,15}/g },
  { kind: 'EMAIL', re: new RegExp(`${L}[a-z0-9._-]{2,64} {0,2}[([]? ?(?:arroba|@) ?[)\\]]? {0,2}[a-z0-9-]{2,30}(?: ?(?:\\.| ponto ) ?[a-z]{2,10}){1,3}${R}`, 'g') },
  { kind: 'EMAIL', re: new RegExp(`${L}[a-z0-9._-]{2,64} {0,2}(?:arroba|@) {0,2}(?:gmail|hotmail|outlook|yahoo|icloud|uol|bol)${R}`, 'g') },
  { kind: 'PESSOA', re: /(?<![a-z0-9@.])@[a-z0-9._]{3,30}/g },
  { kind: 'ENDERECO', re: /(?<![\d.,])-? ?\d{1,2}[.,]\d{4,12}[\s,;/|]{1,4}-? ?\d{1,3}[.,]\d{4,12}(?!\d)/g },
  { kind: 'ENDERECO', re: /(?<![\d.,])-? ?\d{1,2}[.,]\d{4,12}[^\d\uE000-\uF8FF]{1,25}?-? ?\d{1,3}[.,]\d{4,12}(?!\d)/g },

  // com pontuação própria
  { kind: 'CNPJ', re: new RegExp(`${L}[a-z0-9]{2}\\.[a-z0-9]{3}\\.[a-z0-9]{3} ?/ ?[a-z0-9]{4} ?- ?\\d{2}${R}`, 'g') },
  { kind: 'CPF', re: /(?<!\d)\d{3}[. ]\d{3}[. ]\d{3} ?[-. /] ?\d{2}(?!\d)/g },
  { kind: 'CPF', re: /(?<!\d)\d{9} ?- ?\d{2}(?!\d)/g },

  // com a palavra antes
  { kind: 'CNPJ', group: 1, re: new RegExp(`${L}cnpj${R}${FILL}(${NUM(8, 16)})(?!\\d)`, 'g') },
  { kind: 'CNPJ', group: 1, re: new RegExp(`${L}cnpj${R}[ :.nºo°]{0,6}([a-z0-9]{2}[.]?[a-z0-9]{3}[.]?[a-z0-9]{3}/?[a-z0-9]{4}-?\\d{2})${R}`, 'g') },
  { kind: 'CPF', group: 1, re: new RegExp(`${L}(?:cpf|c\\.p\\.f\\.?|cic)${R}${FILL}(${NUM(6, 13)})(?!\\d)`, 'g') },
  { kind: 'SUS', group: 1, re: new RegExp(`${L}(?:sus|cns)${R}${FILL}(${NUM(8, 17)})(?!\\d)`, 'g') },
  { kind: 'RG', group: 1, re: new RegExp(`${L}(?:rg|r\\.g\\.?|identidade|cin)${R}${FILL}((?:[a-z]{2}[ -]?)?${NUM(5, 12)}(?: ?- ?[x\\d])?)${R}`, 'g') },
  { kind: 'CEP', group: 1, re: new RegExp(`${L}cep${R}${FILL}(${NUM(7, 8)})(?!\\d)`, 'g') },
  { kind: 'CARTAO', group: 1, re: new RegExp(`${L}(?:cartao|credito|debito)${R}${FILL}(${NUM(12, 19)})(?!\\d)`, 'g') },
  { kind: 'TEL', group: 1, re: new RegExp(`${L}(?:tel|telefone|telefones|fone|celular|cel|whats|whatsapp|zap|zapzap|contato|contatos|recado|ligar|ligue|liga)${R}${FILL}((?:\\+ ?)?\\(?${'\\d(?:[ .\\-/()_|]{0,3}\\d){7,13}'})(?!\\d)`, 'g') },
  { kind: 'PLACA', group: 1, re: new RegExp(`${L}placas?${R}[^\\d\\n\\uE000-\\uF8FF]{0,25}?${L}([a-z]{3}[ .-]{0,3}\\d ?[a-z0-9] ?\\d ?\\d)${R}`, 'g') },
  { kind: 'PROTOCOLO', group: 1, re: new RegExp(`${L}(?:nis|pis|pasep|nit|cnh|ctps|cadunico|habilitacao|titulo de eleitor|titulo eleitoral|titulo|passaporte|renavam|chassi|matricula|inscricao|protocolo|prontuario|pix)${R}${FILL}((?:[a-z]{1,6}[ -]?)?${NUM(4, 20)})${R}`, 'g') },

  { kind: 'PROTOCOLO', group: 1, re: new RegExp(`${L}(?:agencia|ag|conta corrente|conta poupanca|conta|c/c|cc|poupanca)${R}[ :.nºo°-]{0,6}(\\d(?:[ .]?\\d){2,12}(?: ?- ?[x\\d])?)${R}(?! ?(?:reais|real|dias?|mes|meses|[,/]))`, 'g') },
  { kind: 'PROTOCOLO', group: 1, re: new RegExp(`${L}oab${R}[ :./nºo°-]{0,6}((?:[a-z]{2}[ :./nºo°-]{0,4})?\\d(?:\\.?\\d){2,6})${R}`, 'g') },

  // com a palavra depois ("52998224725 é meu cpf")
  { kind: 'CPF', group: 1, re: new RegExp(`(?<!\\d)(${NUM(9, 11)})[^\\d\\n\\uE000-\\uF8FF]{1,15}?${L}cpf${R}`, 'g') },
  { kind: 'RG', group: 1, re: new RegExp(`(?<!\\d)(${NUM(5, 10)})[^\\d\\n\\uE000-\\uF8FF]{1,15}?${L}rg${R}`, 'g') },
  { kind: 'TEL', group: 1, re: new RegExp(`(?<!\\d)(${NUM(8, 13)})[^\\d\\n\\uE000-\\uF8FF]{1,15}?${L}(?:whats|whatsapp|zap|telefone|celular)${R}`, 'g') },

  // telefone escrito como telefone
  {
    kind: 'TEL',
    re: /(?<![\d.,/-])(?:\+? ?55[ ._|-]{0,2})?\(? ?0?[1-9]\d ?\)?[ ._|-]{0,3}(?:9[ ._|-]{0,2})?\d{4}[ ._|-]{1,3}\d{4}(?![\d/]|-\d)/g,
    test: between(10, 14),
  },
  { kind: 'TEL', re: new RegExp(`(?<![\\d.,/-])(?:\\+? ?55 ?)?\\(? ?0?${DDD} ?\\)?[ .-]{0,3}(?:9[ .-]?\\d{8}|[2-5]\\d{7})(?![\\d/]|-\\d)`, 'g'), test: (m) => !isValidCpf(m) },
  { kind: 'TEL', re: /(?<![\d.,/-])9[ .-]?\d{4}[ .-]?\d{4}(?![\d/]|-\d)/g },
  {
    kind: 'TEL',
    re: /(?<![\d.,/-])[2-9]\d{3} ?- ?\d{4}(?![\d/]|-\d)/g,
    test: (m) => !m.split('-').every((part) => YEARISH.test(part.trim())),
  },

  // vários dados colados por barra: "11999998888/85015-000"
  { kind: 'TEL', re: new RegExp(`(?<![\\d.,-])${DDD}9\\d{8}(?!\\d|-\\d)`, 'g') },
  { kind: 'CEP', re: /(?<![\d.,-])\d{5}-\d{3}(?![\d]|-\d)/g },

  // letra parecida no lugar de número: "9984I-73O5"
  { kind: 'TEL', re: new RegExp(`${L}(?:\\(?\\d{2}\\)? ?)?[\\doil]{4,5}[ -][\\doil]{4}${R}`, 'g'), test: lookalike(6) },
  { kind: 'CPF', re: new RegExp(`${L}[a-z\\d]{3}\\.[a-z\\d]{3}\\.[a-z\\d]{3} ?- ?[a-z\\d]{2}${R}`, 'g'), test: lookalike(7) },
  { kind: 'CPF', re: new RegExp(`${L}[\\doil]{10,11}${R}`, 'g'), test: lookalike(7) },

  // RG com pontuação, CEP, placa
  { kind: 'RG', re: new RegExp(`${L}(?:[a-z]{2}[ -]?)?\\d{1,2}\\.\\d{3}\\.\\d{3} ?- ?[\\dx]${R}`, 'g') },
  { kind: 'CEP', re: /(?<![\d.,/-])\d{2}\.?\d{3} ?- ?\d{3}(?![\d/]|-\d)/g },
  { kind: 'PLACA', re: new RegExp(`${L}[a-z]{3}(?:\\d[a-j]\\d{2}|\\d{4}|[-.] ?\\d[a-j0-9]\\d{2})(?![a-z0-9]|[-/]\\d)`, 'g'), test: (m) => !/^(?:art|lei|ano|lic|dis|inx|srp|ada)/.test(m) },
  {
    kind: 'PLACA',
    re: new RegExp(`${L}[a-z]{3} \\d ?[a-j0-9] ?\\d{2}(?![a-z0-9]|[-/]\\d)`, 'g'),
    test: (m, _all, original) => original.slice(0, 3) === original.slice(0, 3).toUpperCase() && !isVocabulary(m.slice(0, 3)) && !/^(?:art|lei|ano|iso|nbr)/.test(m),
  },
];

/** Qualquer sequência longa de números que ainda sobrou: só com dígito válido. */
function classifyRun(value: string): EntityKind | null {
  const d = digitsOf(value);
  if (d.length === 11 && isValidCpf(d)) return 'CPF';
  if (d.length === 14 && isValidCnpj(d)) return 'CNPJ';
  if (d.length === 15 && isValidSus(d)) return 'SUS';
  if (isValidCard(d)) return 'CARTAO';
  // digitado de um em um ou em blocos: "4 1 9 9 9 8 8 ..."
  if (/^\d(?:[ .-]{1,2}\d){7,}$/.test(value)) return d.length === 11 ? 'CPF' : 'TEL';
  if (/^\d{4}(?: \d{4}){3}$/.test(value)) return 'CARTAO';
  if (/^\d{3}(?: \d{4}){3}$/.test(value)) return 'SUS';
  return null;
}

const NUMBER_WORDS = new Set(
  ('zero um uma dois duas tres quatro cinco seis meia sete oito nove dez onze doze treze quatorze catorze quinze dezesseis dezessete dezoito dezenove ' +
    'vinte trinta quarenta cinquenta sessenta setenta oitenta noventa cem cento duzentos trezentos quatrocentos quinhentos seiscentos setecentos oitocentos novecentos mil').split(' '),
);

const BIRTH_DATES = [
  new RegExp(`${L}(?:nasc[a-z]{0,9}|dn|aniversario)${R}${FILL}(\\d{1,2} ?[/.-] ?\\d{1,2} ?[/.-] ?\\d{2,4})(?!\\d)`, 'g'),
  new RegExp(`${L}(?:nasc[a-z]{0,9}|dn|aniversario)${R}${FILL}(\\d{1,2}º? (?:de )?(?:${MONTHS})(?: (?:de )?\\d{2,4})?)${R}`, 'g'),
];

/** Data antiga sem explicação costuma ser nascimento; data de lei fica. */
function maskOldDates(text: string, masker: Masker): string {
  const folded = fold(text);
  const limit = new Date().getUTCFullYear() - 12;
  const spans: Span[] = [];
  for (const match of folded.matchAll(/(?<![\d.,/-])\d{1,2} ?[/.-] ?\d{1,2} ?[/.-] ?((?:19|20)\d{2})(?![\d/]|-\d)/g)) {
    const start = match.index as number;
    if (Number(match[1]) > limit || /(?:lei|decreto|portaria|resolucao|instrucao normativa)[^\n]{0,40}$/.test(folded.slice(Math.max(0, start - 60), start))) continue;
    spans.push({ start, end: start + match[0].length, kind: 'PROTOCOLO' });
  }
  return masker.apply(text, spans);
}

function collect(text: string, rule: Rule): Span[] {
  const folded = fold(text);
  const spans: Span[] = [];
  for (const match of folded.matchAll(rule.re)) {
    const value = match[rule.group ?? 0];
    if (!value) continue;
    // o grupo é sempre o último trecho igual dentro do que casou
    const offset = rule.group ? match[0].lastIndexOf(value) : 0;
    const start = (match.index as number) + offset;
    if (rule.test && !rule.test(value, match, text.slice(start, start + value.length))) continue;
    spans.push({ start, end: start + value.length, kind: rule.kind });
  }
  return spans;
}

export function maskDocuments(input: string, masker: Masker): string {
  let text = input;
  if (/\d/.test(text)) {
    for (const re of BIRTH_DATES) text = masker.apply(text, collect(text, { kind: 'PROTOCOLO', re, group: 1 }));
    text = maskOldDates(text, masker);
  }
  // documento válido vem antes de tudo: não pode ser confundido com telefone
  text = maskRuns(text, masker, true);
  text = maskSplitDocuments(text, masker);
  for (const rule of RULES) text = masker.apply(text, collect(text, rule));
  text = maskRuns(text, masker, false);
  return maskSpokenNumbers(text, masker);
}

function maskRuns(text: string, masker: Masker, compactOnly: boolean): string {
  const spans: Span[] = [];
  const folded = fold(text);
  const re = compactOnly ? /(?<![\d.,-])(?:[a-z0-9]{14}|\d{11}|\d{13,19})(?![a-z0-9])/g : /(?<!\d)\d(?:[ .\-/]{0,2}\d){7,40}(?!\d)/g;
  for (const match of folded.matchAll(re)) {
    const start = match.index as number;
    let kind = compactOnly || match[0].length <= 60 ? classifyRun(match[0]) : null;
    if (!kind && /^(?=.*[a-z])(?=.*\d)[a-z0-9]{14}$/.test(match[0]) && !/[a-z0-9]/.test(folded[start - 1] ?? ' ') && isValidCnpj(match[0])) kind = 'CNPJ';
    if (kind) spans.push({ start, end: start + match[0].length, kind });
  }
  return masker.apply(text, spans);
}

/** "602|847|139|96", um bloco por linha: qualquer sinal entre os blocos, desde que o dígito confira. */
function maskSplitDocuments(text: string, masker: Masker): string {
  const blocks = [...text.matchAll(/[0-9]+/g)].map((m) => ({ start: m.index as number, end: (m.index as number) + m[0].length, digits: m[0] }));
  const spans: Span[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    let joined = blocks[i].digits;
    for (let j = i + 1; j < blocks.length && joined.length < 14; j += 1) {
      const gap = text.slice(blocks[j - 1].end, blocks[j].start);
      if (gap.length > 3 || /[\p{L}\uE000-\uF8FF]/u.test(gap)) break;
      joined += blocks[j].digits;
      const kind = joined.length === 11 && isValidCpf(joined) ? 'CPF' : joined.length === 14 && isValidCnpj(joined) ? 'CNPJ' : null;
      if (kind) {
        spans.push({ start: blocks[i].start, end: blocks[j].end, kind });
        break;
      }
    }
  }
  return masker.apply(text, spans);
}

/** "nove nove oito sete seis..." */
function maskSpokenNumbers(text: string, masker: Masker): string {
  const words = splitWords(text);
  const spans: Span[] = [];
  let i = 0;
  while (i < words.length) {
    if (!isSpoken(words[i])) {
      i += 1;
      continue;
    }
    let end = i;
    let count = 1;
    for (let j = i + 1; j < words.length && words[j].start - words[j - 1].end <= 3; j += 1) {
      if (isSpoken(words[j])) {
        end = j;
        count += 1;
      } else if (words[j].fold !== 'e') break;
    }
    const before = words.slice(Math.max(0, i - 6), i).map((w) => w.fold);
    const kind: EntityKind = before.includes('cpf') ? 'CPF' : before.includes('rg') ? 'RG' : before.includes('cep') ? 'CEP' : 'TEL';
    const context = kind !== 'TEL' || before.some((w) => /^(?:telefone|fone|celular|whats|whatsapp|zap|contato|numero)$/.test(w));
    const unit = words[end + 1]?.fold ?? '';
    if ((count >= 7 || (context && count >= 4)) && !/^(?:real|reais|metros?|anos?|dias?)$/.test(unit)) {
      spans.push({ start: words[i].start, end: words[end].end, kind });
    }
    i = end + 1;
  }
  return masker.apply(text, spans);
}

const isSpoken = (word: Word): boolean => NUMBER_WORDS.has(word.fold) || /^\d{1,4}$/.test(word.fold);

// ---------------------------------------------------------------- endereço

const HOUSE = /^\d{1,5}[a-z]?$/;
const NUMBER_LABEL = new Set(['n', 'no', 'nº', 'nr', 'num', 'numero']);
const EXTRA = new Set('casa apto ap apartamento bloco bl fundos sala lote quadra qd lt km sobrado andar edificio condominio linha'.split(' '));
const EXTRA_NAMED = new Set('bairro jardim vila residencial loteamento conjunto centro'.split(' '));
const UNITS = new Set(
  ('dia dias mes meses ano anos hora horas h metro metros m km quilometros vez vezes buraco buracos arvore arvores galho galhos poste postes lampada lampadas ' +
    'casa casas pessoa pessoas carro carros semana semanas quarto quartos comodo comodos minutos reais lote lotes quadras').split(' '),
);
const RESIDENCE = new Set('moro moramos mora morava moram moravam morando resido residimos reside residem residindo residente morador moradora domiciliado domiciliada'.split(' '));
const PREPOSITIONS = new Set('na no nas nos em ao a perto atras depois antes proximo proxima do da de dos das junto ali la'.split(' '));
const NOT_PLACE = new Set('area municipio cidade regiao brasil aluguel aqui'.split(' '));
const RURAL = new Set('sitio chacara fazenda rancho estancia granja assentamento'.split(' '));
const NEAR = new Set('perto proximo proxima frente lado atras fundos depois antes esquina'.split(' '));
const CLAUSE_END = new Set(
  ('e mas que porque pq pois preciso precisa precisamos quero queria gostaria solicito peco tem tenho temos esta estou estamos ta ha onde quando para pra pro desde com sem ' +
    'e sou nao meu minha se entao ja faz fica ficou caiu queria venho por').split(' '),
);

/** "Rua Pará": o estado, não a preposição */
const isPara = (word: Word, afterStreet: boolean): boolean => afterStreet && word.fold === 'para' && (word.cap || word.raw.toLowerCase() === 'pará');

const gapOf = (text: string, a: Word, b: Word): string => text.slice(a.end, b.start);
const softGap = (gap: string, a: Word): boolean => /^[ \t'’-]{0,4}$/.test(gap) || (a.raw.length <= 4 && /^\.[ \t]{0,2}$/.test(gap));
const commaGap = (gap: string): boolean => /^[ \t]*[,.-]?[ \t]*(?:n?[°.:]{0,2})?[ \t]*$/.test(gap) && gap.length <= 6;

/** Se em `j` começa um número de casa, devolve a última palavra dele. */
function houseNumber(text: string, words: Word[], j: number): number | null {
  const word = words[j];
  if (!word) return null;
  if (HOUSE.test(word.fold)) return UNITS.has(words[j + 1]?.fold ?? '') && !EXTRA.has(words[j + 1].fold) && softGap(gapOf(text, word, words[j + 1]), word) ? null : j;
  if (word.fold === 's' && words[j + 1]?.fold === 'n' && /^[/. ]{1,2}$/.test(gapOf(text, word, words[j + 1]))) return j + 1;
  if (word.fold === 'sem' && words[j + 1]?.fold === 'numero') return j + 1;
  if (!NUMBER_LABEL.has(word.fold)) return null;
  const next = words[j + 1];
  if (!next || gapOf(text, word, next).length > 4) return null;
  if (HOUSE.test(next.fold)) return j + 1;
  let end = j;
  for (let k = j + 1; k < words.length && (NUMBER_WORDS.has(words[k].fold) || (words[k].fold === 'e' && end > j)); k += 1) {
    if (words[k].fold !== 'e') end = k;
  }
  return word.fold !== 'no' && end > j ? end : null;
}

/** ", casa 2, fundos, bairro Vila Nova" */
function addressTail(text: string, words: Word[], from: number): number {
  let end = from;
  for (let guard = 0; guard < 5; guard += 1) {
    const next = words[end + 1];
    if (!next || !commaGap(gapOf(text, words[end], next))) return end;
    const named = EXTRA_NAMED.has(next.fold);
    if (!named && !EXTRA.has(next.fold)) return end;
    end += 1;
    let taken = 0;
    while (taken < (named ? 4 : 1)) {
      const word = words[end + 1];
      if (!word || !softGap(gapOf(text, words[end], word), words[end])) break;
      const value = named ? !STOPWORDS.has(word.fold) || PARTICLES.has(word.fold) && word.fold !== 'e' : /^(?:\d{1,5}[a-z]?|[a-z])$/.test(word.fold) && word.fold !== 'e' && word.fold !== 'a' && word.fold !== 'o';
      if (!value || (named && looksCommon(word.fold) && !word.cap && !PARTICLES.has(word.fold) && taken > 0)) break;
      end += 1;
      taken += 1;
    }
    while (end > from && PARTICLES.has(words[end].fold)) end -= 1;
  }
  return end;
}

/**
 * Rua já conhecida seguida do número da casa: ", 300, fundos". O número sai junto com a rua:
 * sozinho, ele ajuda a achar a casa e a IA o esquece ao devolver o código.
 * "12 sacos" e "12 de março" não são número de casa e continuam no texto.
 */
export function withHouseNumber(text: string, words: Word[], span: Span): Span {
  const first = words.findIndex((w) => w.start >= span.start);
  if (first < 0 || !(STREETS.has(words[first].fold) || /^(?:r|tv|al)$/.test(words[first].fold))) return span;
  let last = first;
  while (words[last + 1] && words[last + 1].end <= span.end) last += 1;
  const next = words[last + 1];
  // já tem número: "Rua X, 482" (mas "Rua 7" é o nome da rua)
  if (!next || last === first || (last - first > 1 && /^\d/.test(words[last].fold)) || !commaGap(gapOf(text, words[last], next))) return span;
  const house = houseNumber(text, words, last + 1);
  if (house === null) return span;
  const after = words[house + 1];
  if (HOUSE.test(next.fold) && after && softGap(gapOf(text, words[house], after), words[house])) {
    if (after.fold === 'de' || !(STOPWORDS.has(after.fold) || EXTRA.has(after.fold) || EXTRA_NAMED.has(after.fold))) return span;
  }
  return { ...span, end: words[addressTail(text, words, house)].end };
}

/** "Rua X, 123" → última palavra; sem número devolve null: nome de rua sozinho não identifica ninguém. */
function streetEnd(text: string, words: Word[], i: number): number | null {
  let names = 0;
  for (let j = i + 1; j < words.length && names < 9; j += 1) {
    const gap = gapOf(text, words[j - 1], words[j]);
    const soft = softGap(gap, words[j - 1]);
    if (!soft && !commaGap(gap)) return null;
    const word = words[j].fold;
    if (names > 0) {
      const dated = /^\d{1,2}$/.test(word) && words[j + 1]?.fold === 'de' && new RegExp(`^(?:${MONTHS})$`).test(words[j + 2]?.fold ?? '');
      const house = dated ? null : houseNumber(text, words, j);
      if (house !== null) return addressTail(text, words, house);
      if (EXTRA.has(word) && HOUSE.test(words[j + 1]?.fold ?? '')) return addressTail(text, words, j - 1);
      if (/^\d/.test(word) && !dated) return null;
    }
    if (!soft) return null;
    if (STOPWORDS.has(word) && !isPara(words[j], names === 0) && !PARTICLES.has(word) && !/^(?:primeiro|segundo|terceiro|nova|novo|velha|velho|boa|bom)$/.test(word)) return null;
    if (word === 'e') return null;
    names += 1;
  }
  return null;
}

/** "moro na/no/perto de ...": vai até o fim da ideia. */
function residenceSpan(text: string, words: Word[], from: number): Span | null {
  let i = from;
  if (words[i] && /^(?:aqui|la|ali|bem)$/.test(words[i].fold)) i += 1;
  if (!words[i] || !PREPOSITIONS.has(words[i].fold)) return null;
  while (words[i] && PREPOSITIONS.has(words[i].fold) && i - from < 4) i += 1;
  return placeSpan(text, words, i);
}

function placeSpan(text: string, words: Word[], i: number): Span | null {
  const first = words[i];
  if (!first || NOT_PLACE.has(first.fold) || (CLAUSE_END.has(first.fold) && !first.cap)) return null;
  if (first.fold === 'casa' && /^(?:alugada|propria|de|cedida)$/.test(words[i + 1]?.fold ?? '')) return null;
  let end = i;
  for (let j = i + 1; j < words.length && j - i < 22; j += 1) {
    const gap = gapOf(text, words[j - 1], words[j]);
    const word = words[j].fold;
    if (/[\n;!?()\uE000-\uF8FF]/.test(gap)) break;
    const continues = houseNumber(text, words, j) !== null || EXTRA.has(word) || EXTRA_NAMED.has(word) || NEAR.has(word) || STREETS.has(word) || RURAL.has(word)
      || (PREPOSITIONS.has(word) && NEAR.has(words[j + 1]?.fold ?? ''));
    if (/[,.:]/.test(gap) && !softGap(gap, words[j - 1]) && !continues) break;
    if (CLAUSE_END.has(word) && !isPara(words[j], STREETS.has(words[j - 1].fold))) break;
    end = j;
  }
  while (end > i && (PARTICLES.has(words[end].fold) || PREPOSITIONS.has(words[end].fold))) end -= 1;
  if (end === i && /^(?:rua|casa|bairro|centro|mesma|mesmo)$/.test(first.fold)) return null;
  return { start: first.start, end: words[end].end, kind: 'ENDERECO' };
}

export function maskAddresses(input: string, masker: Masker): string {
  const words = splitWords(input);
  const spans: Span[] = [];
  let skipUntil = -1;
  const push = (span: Span | null) => {
    if (!span) return;
    spans.push(span);
    skipUntil = span.end;
  };

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (word.start < skipUntil) continue;
    const next = words[i + 1];
    const gap = next ? gapOf(input, word, next) : '';

    if (STREETS.has(word.fold) || (/^(?:r|tv|al)$/.test(word.fold) && /^\.\s{0,2}$/.test(gap))) {
      const end = streetEnd(input, words, i);
      if (end !== null) push({ start: word.start, end: words[end].end, kind: 'ENDERECO' });
      continue;
    }
    if (RESIDENCE.has(word.fold)) {
      push(residenceSpan(input, words, i + 1));
      continue;
    }
    if (/^enderecos?$/.test(word.fold)) {
      let j = i + 1;
      while (words[j] && /^(?:completo|residencial|atual|dele|dela|e|fica|novo|comercial)$/.test(words[j].fold) && j - i < 4) j += 1;
      const mine = /^(?:meu|minha|nosso|seu|o)$/.test(words[i - 1]?.fold ?? '') && j > i + 1;
      const lead = words[j] ? input.slice(word.end, words[j].start) : '';
      if (words[j] && (mine || /:\s*$/.test(lead)) && !/[\n]/.test(lead) && !STOPWORDS.has(words[j].fold)) push(placeSpan(input, words, j));
      continue;
    }
    if (word.fold === 'casa' && /^(?:minha|nossa)$/.test(words[i - 1]?.fold ?? '')) {
      const j = next && /^(?:fica|e)$/.test(next.fold) ? i + 2 : i + 1;
      if (words[j] && /^(?:na|no|em|perto|ao|atras)$/.test(words[j].fold)) push(residenceSpan(input, words, j));
      continue;
    }
    if (RURAL.has(word.fold) && next && softGap(gap, word)) {
      let j = i + 1;
      while (words[j] && PARTICLES.has(words[j].fold) && j - i < 3) j += 1;
      const first = words[j];
      if (first && !/^\d/.test(first.fold) && ((first.cap && !isVocabulary(first.fold)) || !looksCommon(first.fold) || /^(?:sao|santo|santa|boa|bom|nossa|bela|novo|nova)$/.test(first.fold))) {
        let end = j;
        for (let k = j + 1; words[k] && k - j < 4 && softGap(gapOf(input, words[k - 1], words[k]), words[k - 1]); k += 1) {
          const f = words[k].fold;
          if (PARTICLES.has(f) && f !== 'e') continue;
          if (STOPWORDS.has(f) || (looksCommon(f) && !words[k].cap)) break;
          end = k;
        }
        push({ start: word.start, end: words[end].end, kind: 'ENDERECO' });
      }
      continue;
    }
    if (/^(?:quadra|qd|lote|lt)$/.test(word.fold) && next && /^[a-z]?\d{0,4}[a-z]?$/.test(next.fold) && gap.length <= 3) {
      const other = words[i + 2];
      const last = words[i + 3];
      if (other && last && /^(?:quadra|qd|lote|lt)$/.test(other.fold) && other.fold[0] !== word.fold[0] && /^[a-z]?\d{0,4}[a-z]?$/.test(last.fold) && last.start - next.end < 14) {
        push({ start: word.start, end: last.end, kind: 'ENDERECO' });
      }
      continue;
    }
    // "número 340 da rua X"
    if (NUMBER_LABEL.has(word.fold) && word.fold !== 'no') {
      const house = houseNumber(input, words, i);
      if (house !== null && /^(?:da|na|do|no)$/.test(words[house + 1]?.fold ?? '') && STREETS.has(words[house + 2]?.fold ?? '')) {
        let end = house + 2;
        for (let k = end + 1; words[k] && k - house < 8 && softGap(gapOf(input, words[k - 1], words[k]), words[k - 1]); k += 1) {
          if (PARTICLES.has(words[k].fold) && words[k].fold !== 'e') continue;
          if (STOPWORDS.has(words[k].fold)) break;
          end = k;
        }
        push({ start: word.start, end: words[end].end, kind: 'ENDERECO' });
        continue;
      }
    }
    if (/^(?:apto|apartamento|casa)$/.test(word.fold)) {
      const house = houseNumber(input, words, i + 1);
      if (house !== null && gap.length <= 4 && (word.fold !== 'casa' || words[house].raw.length >= 2)) {
        push({ start: word.start, end: words[addressTail(input, words, house)].end, kind: 'ENDERECO' });
      }
    }
  }
  return masker.apply(input, spans);
}
