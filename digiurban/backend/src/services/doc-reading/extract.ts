/**
 * O que dá para aproveitar de um documento lido, para sugerir no pedido
 * (docs/produto/PLANO-PEDIDO-PRONTO.md, 5.2). Regras puras: sem banco, sem IA,
 * sem log. Nada daqui é gravado.
 *
 * Regra de ouro: é melhor não devolver do que devolver errado. Um valor só sai
 * quando está junto do rótulo dele, tem formato válido e é o único candidato.
 */

import {
  DocKind,
  EngineLine,
  compareName,
  detectKind,
  findCpfs,
  isValidCpf,
  normalizeText,
  parseMrzTd1,
} from './rules';

export type ExtractedKey =
  | 'name'
  | 'cpf'
  | 'birthDate'
  | 'rg'
  | 'cnhNumber'
  | 'motherName'
  | 'fatherName'
  | 'parents'
  | 'cep'
  | 'address'
  | 'street'
  | 'houseNumber'
  | 'neighborhood'
  | 'cnpj'
  | 'legalName'
  | 'tradeName'
  | 'activity';

export interface ExtractedValue {
  /** CPF, CNPJ e CEP com pontuação; datas em AAAA-MM-DD */
  value: string;
  confidence: 'HIGH' | 'LOW';
}

/** De quem são os dados do documento */
export type DocumentHolder = 'PERSON' | 'CHILD' | 'ADDRESS' | 'COMPANY';

export interface DocumentExtraction {
  kind: DocKind;
  holder: DocumentHolder | null;
  fields: Partial<Record<ExtractedKey, ExtractedValue>>;
}

export interface ExtractOptions {
  /** documento pedido: usado só quando a foto não diz qual documento é */
  expectedKind?: DocKind | null;
  today?: Date;
}

const MIN_TEXT_SCORE = 0.85;
const GOOD_TEXT_SCORE = 0.92;
/** CPF e CNPJ têm dígito conferido: aceitam leitura um pouco pior */
const MIN_CHECKED_SCORE = 0.6;

interface Line {
  raw: string;
  norm: string;
  score: number;
  x: number;
  y: number;
}

interface Doc {
  lines: Line[];
  positioned: boolean;
  today: string;
}

function prepare(lines: EngineLine[], today: Date): Doc {
  const prepared = lines
    .map((line) => ({ ...line, text: String(line.text || '').slice(0, 300) }))
    .map((line) => ({
      raw: line.text.normalize('NFC').replace(/\s+/g, ' ').trim(),
      norm: normalizeText(line.text),
      score: Number(line.score) || 0,
      x: Number(line.x ?? NaN),
      y: Number(line.y ?? NaN),
    }))
    .filter((line) => line.norm);
  // pedaços do texto original são cortados pela posição no texto sem acento
  for (const line of prepared) if (line.raw.length !== line.norm.length) line.raw = line.norm;
  return {
    lines: prepared,
    positioned: prepared.length > 0 && prepared.every((line) => Number.isFinite(line.x) && Number.isFinite(line.y)),
    today: today.toISOString().slice(0, 10),
  };
}

// ----------------------------------------------------------------- achar o valor de um rótulo

const LABEL =
  /^(\d{1,2}[A-Z]?\s+)?(NOMES?|NAME|FILIACAO|DATA|DATE|NASCIMENTO|NATURALIDADE|NACIONALIDADE|SEXO|SEX|VALIDADE|VALIDA|CPF|C\.P\.F|CNPJ|RG|REGISTRO|DOC|DOCUMENTO|ASSINATURA|ORGAO|EMISSAO|EXPEDICAO|EMITIDO|LOCAL|CAT|CATEGORIA|PERMISSAO|OBSERVACOES|MATRICULA|HORA|MUNICIPIO|UF|AVOS|GEMEO|GEMEOS|DIA|MES|ANO|MAE|PAI|GENITORA?|DECLARANTE|CARTEIRA|REPUBLICA|ESTADO|SECRETARIA|MINISTERIO|INSTITUTO|DEPARTAMENTO|LEI|TITULO|PORTE|CODIGO|LOGRADOURO|NUMERO|COMPLEMENTO|CEP|BAIRRO|SITUACAO|MOTIVO|ENDERECO|TELEFONE|ENTE|CADASTRO|COMPROVANTE|CERTIDAO|OFICIAL|VIA|POLEGAR|FATOR|ESTADO CIVIL|CLIENTE)\b/;

const isLabel = (line: Line) => LABEL.test(line.norm);

const ROW = 12;
const BELOW = 160;
const ALIGN = 120;

/**
 * Valor escrito ao lado ou logo abaixo do rótulo. Com a posição das linhas, só
 * vale o vizinho mais próximo: se ele não serve, não procura mais longe (seria o
 * dado de outro campo).
 */
function valueNear(doc: Doc, index: number, accept: (line: Line) => boolean, stop?: RegExp): Line | null {
  const label = doc.lines[index];
  if (doc.positioned) {
    const others = doc.lines.filter((line) => line !== label);
    const right = others
      .filter((line) => Math.abs(line.y - label.y) <= ROW && line.x > label.x)
      .sort((a, b) => a.x - b.x)[0];
    if (right && accept(right)) return right;
    const below = others.filter((line) => line.y - label.y > ROW && line.y - label.y <= BELOW && Math.abs(line.x - label.x) <= ALIGN);
    if (!below.length) return null;
    const top = Math.min(...below.map((line) => line.y));
    const nearest = below.filter((line) => line.y - top <= ROW).sort((a, b) => Math.abs(a.x - label.x) - Math.abs(b.x - label.x))[0];
    return accept(nearest) ? nearest : null;
  }
  for (const line of doc.lines.slice(index + 1, index + 4)) {
    if (stop?.test(line.norm)) return null;
    if (accept(line)) return line;
    if (!isLabel(line)) return null;
  }
  return null;
}

/** Um candidato só; dois valores diferentes = dúvida = nada */
function single(values: ExtractedValue[]): ExtractedValue | undefined {
  const distinct = new Set(values.map((item) => normalizeText(item.value)));
  if (distinct.size !== 1) return undefined;
  return values.find((item) => item.confidence === 'HIGH') || values[0];
}

const byScore = (value: string, score: number): ExtractedValue => ({ value, confidence: score >= GOOD_TEXT_SCORE ? 'HIGH' : 'LOW' });

// ----------------------------------------------------------------- nomes

const LINKS = new Set(['DA', 'DE', 'DO', 'DAS', 'DOS', 'E', 'D']);
const NOT_A_NAME =
  /REPUBLICA|FEDERATIVA|TERRITORIO|MINISTERIO|SECRETARIA|IDENTIDADE|HABILITACAO|SEGURANCA PUBLICA|REGISTRO|CARTORIO|CERTIDAO|ASSINATURA|TITULAR|DOCUMENTO|MASCULINO|FEMININO|BRASILEIR|DATA DE|SOCIAL|IGNORAD|DECLARAD/;

export function isPersonName(text: string): boolean {
  const norm = normalizeText(text);
  if (norm.length < 5 || norm.length > 100 || !/^[A-Z][A-Z .'’-]+$/.test(norm)) return false;
  if (LABEL.test(norm) || NOT_A_NAME.test(norm)) return false;
  // "CURITIBA - PR" é cidade
  if (/\s-\s|-\s?[A-Z]{2}$/.test(norm)) return false;
  return norm.split(' ').filter((word) => word.replace(/[^A-Z]/g, '').length >= 2 && !LINKS.has(word)).length >= 2;
}

/** "MARIA DA SILVA" → "Maria da Silva" */
export function properName(text: string): string {
  return text
    .trim()
    .split(/\s+/)
    .map((word, index) => {
      const norm = normalizeText(word);
      if (index > 0 && LINKS.has(norm)) return word.toLowerCase();
      if (/^[IVX]{2,}$/.test(norm)) return norm;
      return word.toLowerCase().replace(/(^|['’-])(\p{L})/gu, (_all, before: string, letter: string) => before + letter.toUpperCase());
    })
    .join(' ');
}

const NAME_LABEL = /^(\d{1,2}[A-Z]?\s+)?(E\s+\d\s+)?NOME(\s+COMPLETO|\s+CIVIL|\s+E\s+SOBRENOME)?(\s*\/\s*NAME)?\s*[:.]?$/;
const NAME_INLINE = /^NOME(?:\s+COMPLETO|\s+CIVIL|\s+E\s+SOBRENOME)?(?:\s*\/\s*NAME)?\s*[:.]?\s+(?!(?:DA|DO|DE|DOS|DAS|E|SOCIAL|PAI|MAE|FANTASIA|EMPRESARIAL)\b)([A-Z].+)$/;
const NAME_STOP = /^(FILIACAO|MAE|PAI|GENITOR|NOME SOCIAL|NATURALIDADE|CONJUGE|AVOS|MUNICIPIO|RESPONSAVEL|DECLARANTE)/;

function labelledNames(doc: Doc, label: RegExp, inline: RegExp, stop?: RegExp): ExtractedValue[] {
  const found: ExtractedValue[] = [];
  doc.lines.forEach((line, index) => {
    const match = line.norm.match(inline);
    if (match) {
      const raw = line.raw.slice(line.raw.length - match[1].length);
      if (line.score >= MIN_TEXT_SCORE && isPersonName(raw)) found.push(byScore(properName(raw), line.score));
      return;
    }
    if (!label.test(line.norm)) return;
    const value = valueNear(doc, index, (candidate) => candidate.score >= MIN_TEXT_SCORE && isPersonName(candidate.raw), stop);
    if (value) found.push(byScore(properName(value.raw), value.score));
  });
  return found;
}

/** Nome pela faixa MRZ: SOBRENOME<<NOMES. Faixa cheia pode ter cortado o nome: não serve */
function mrzName(texts: string[]): string | null {
  for (const text of texts) {
    const line = normalizeText(text).replace(/\s+/g, '').replace(/[«‹]/g, '<');
    if (line.length < 28 || line.length > 32) continue;
    const match = line.match(/^([A-Z][A-Z0<]*?)<<([A-Z][A-Z0]*(?:<[A-Z0]+)*)<+$/);
    if (!match) continue;
    const name = `${match[2]} ${match[1]}`.replace(/0/g, 'O').replace(/<+/g, ' ').trim();
    if (isPersonName(name)) return name;
  }
  return null;
}

// ----------------------------------------------------------------- datas

function realDate(day: number, month: number, year: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

const DATE = /(?<!\d)(\d{2})\s?[/.-]\s?(\d{2})\s?[/.-]\s?(\d{4})(?!\d)/;

function datesIn(text: string): string[] {
  const dates: string[] = [];
  for (const match of text.matchAll(new RegExp(DATE.source, 'g'))) {
    const date = realDate(Number(match[1]), Number(match[2]), Number(match[3]));
    if (date) dates.push(date);
  }
  return dates;
}

const BIRTH_LABEL = /\bNASC(IMENTO|\.)?(?=\W|$)|DATE OF BIRTH/;
const OTHER_DATE = /EMISSAO|EXPEDICAO|EXPEDIDO|VALIDADE|EXPIRY|HABILITACAO|REGISTRO|CASAMENTO/;

/** Data de nascimento em RG, CIN, CNH e CPF. Emissão e validade nunca entram */
function personBirthDate(doc: Doc): ExtractedValue | undefined {
  const found: ExtractedValue[] = [];
  doc.lines.forEach((line, index) => {
    const label = line.norm.match(BIRTH_LABEL);
    if (!label) return;
    const after = line.norm.slice((label.index || 0) + label[0].length);
    const inline = after.match(DATE);
    if (inline) {
      const between = after.slice(0, inline.index);
      if (between.length <= 25 && !OTHER_DATE.test(between) && line.score >= MIN_TEXT_SCORE) {
        datesIn(inline[0]).forEach((date) => found.push(byScore(date, line.score)));
      }
      return;
    }
    // sem a posição das linhas não dá para saber de qual rótulo é a data
    if (!doc.positioned && doc.lines.slice(Math.max(0, index - 2), index + 4).some((near) => near !== line && OTHER_DATE.test(near.norm))) return;
    const value = valueNear(
      doc,
      index,
      (candidate) => candidate.score >= MIN_TEXT_SCORE && candidate.norm.search(DATE) === 0 && datesIn(candidate.norm).length === 1
    );
    if (value) found.push(byScore(datesIn(value.norm)[0], value.score));
  });
  return single(found);
}

/** O nascimento é sempre a data mais antiga do documento: se não for, algo foi lido errado */
function plausibleBirth(doc: Doc, birth: ExtractedValue | undefined): ExtractedValue | undefined {
  if (!birth || birth.value > doc.today) return undefined;
  const older = doc.lines.some((line) => datesIn(line.norm).some((date) => date < birth.value));
  return older ? undefined : birth;
}

const UNITS = ['ZERO', 'UM', 'DOIS', 'TRES', 'QUATRO', 'CINCO', 'SEIS', 'SETE', 'OITO', 'NOVE', 'DEZ', 'ONZE', 'DOZE', 'TREZE', 'QUATORZE', 'QUINZE', 'DEZESSEIS', 'DEZESSETE', 'DEZOITO', 'DEZENOVE'];
const NUMBER_WORDS = new Map<string, number>([
  ...UNITS.map((word, value) => [word, value] as [string, number]),
  ['PRIMEIRO', 1],
  ['CATORZE', 14],
  ['VINTE', 20],
  ['TRINTA', 30],
  ['QUARENTA', 40],
  ['CINQUENTA', 50],
  ['SESSENTA', 60],
  ['SETENTA', 70],
  ['OITENTA', 80],
  ['NOVENTA', 90],
  ['NOVECENTOS', 900],
]);
const MONTHS = ['JANEIRO', 'FEVEREIRO', 'MARCO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

function wordsToNumber(text: string): number | null {
  let total = 0;
  for (const word of text.split(' ').filter((item) => item && item !== 'E')) {
    if (word === 'MIL') {
      total = (total || 1) * 1000;
      continue;
    }
    const value = NUMBER_WORDS.get(word);
    if (value === undefined) return null;
    total += value;
  }
  return total || null;
}

/** "quinze de março de dois mil e dezoito" (certidão), também com números: "15 de março de 2018" */
export function writtenDate(text: string): string | null {
  const norm = normalizeText(text).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const match = norm.match(new RegExp(`^(?:AOS? |NO DIA |DIA )?(.+?)(?: DIAS?)? (?:DE|DO MES DE) (${MONTHS.join('|')}) (?:DE|DO ANO DE) (.+)$`));
  if (!match) return null;
  const day = /^\d{1,2}$/.test(match[1]) ? Number(match[1]) : wordsToNumber(match[1]);
  const year = /^\d{4}$/.test(match[3]) ? Number(match[3]) : wordsToNumber(match[3]);
  return day && year ? realDate(day, MONTHS.indexOf(match[2]) + 1, year) : null;
}

/** Nascimento na certidão: por extenso, em colunas dia/mês/ano ou 00/00/0000 */
function certificateBirthDate(doc: Doc): ExtractedValue | undefined {
  const start = doc.lines.findIndex((line) => /DATA (DE|DO) NASCIMENTO|^NASCIMENTO\b/.test(line.norm));
  if (start < 0) return undefined;
  const window: Line[] = [];
  for (const line of doc.lines.slice(start, start + 12)) {
    if (window.length && /REGISTRO|CASAMENTO|OBITO|EMISSAO|AVERBAC|^HORA|^MUNICIPIO|^FILIACAO|^AVOS|^LOCAL/.test(line.norm)) break;
    window.push(line);
  }
  if (OTHER_DATE.test(doc.lines[start].norm.replace(/POR EXTENSO/, ''))) return undefined;
  const usable = window.filter((line) => line.score >= MIN_TEXT_SCORE);
  const found: string[] = [];
  for (const line of usable) {
    found.push(...datesIn(line.norm));
    const written = writtenDate(line.norm.replace(/^.*NASCIMENTO( POR EXTENSO)?\s*:?\s*/, ''));
    if (written) found.push(written);
  }
  const numbers = usable.filter((line) => /^\d{1,4}$/.test(line.norm)).map((line) => line.norm);
  if (numbers.length === 3 && numbers[0].length <= 2 && numbers[1].length <= 2 && numbers[2].length === 4) {
    const date = realDate(Number(numbers[0]), Number(numbers[1]), Number(numbers[2]));
    if (date) found.push(date);
  }
  const worst = Math.min(1, ...usable.map((line) => line.score));
  const birth = single(found.map((value) => byScore(value, worst)));
  // escrito de dois jeitos que combinam = certeza
  return birth && found.length > 1 ? { ...birth, confidence: 'HIGH' } : birth;
}

// ----------------------------------------------------------------- números

const digitsOf = (value: string) => value.replace(/\D/g, '');
const formatCpf = (digits: string) => digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');

const OTHER_PERSON = /RESPONSAVEL|\bMAE\b|\bPAI\b|GENITOR|FILIACAO|CONJUGE|REPRESENTANTE|DECLARANTE|TUTOR/;

/** CPF do titular: com pontuação ou perto do rótulo, e o único do documento */
function holderCpf(doc: Doc): ExtractedValue | undefined {
  const found = new Set<string>();
  doc.lines.forEach((line, index) => {
    if (line.score < MIN_CHECKED_SCORE) return;
    const cpfs = findCpfs(line.norm);
    if (!cpfs.length) return;
    if (OTHER_PERSON.test(line.norm) || (index > 0 && OTHER_PERSON.test(doc.lines[index - 1].norm) && !/\bCPF\b/.test(line.norm))) {
      cpfs.forEach((cpf) => found.add(`outro:${cpf}`));
      return;
    }
    const punctuated = /\d{3}[.,]\s?\d{3}[.,]\s?\d{3}\s?[-–.]\s?\d{2}/.test(line.norm);
    const labelled = doc.lines.slice(Math.max(0, index - 2), index + 1).some((near) => /\bCPF\b/.test(near.norm));
    if (punctuated || labelled) cpfs.forEach((cpf) => found.add(cpf));
  });
  if (found.size !== 1) return undefined;
  const [cpf] = found;
  return /^\d{11}$/.test(cpf) ? { value: formatCpf(cpf), confidence: 'HIGH' } : undefined;
}

export function isValidCnh(value: string): boolean {
  const digits = digitsOf(value);
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
  const sum = (weight: (i: number) => number) => [...digits.slice(0, 9)].reduce((total, digit, i) => total + Number(digit) * weight(i), 0) % 11;
  const first = sum((i) => 9 - i);
  let second = sum((i) => i + 1) - (first >= 10 ? 2 : 0);
  if (second < 0) second += 11;
  return Number(digits[9]) === (first >= 10 ? 0 : first) && Number(digits[10]) === (second >= 10 ? 0 : second);
}

function cnhNumber(doc: Doc): ExtractedValue | undefined {
  const pattern = /(?<!\d)\d{11}(?!\d)/;
  const valid = (line: Line) => line.score >= MIN_CHECKED_SCORE && isValidCnh(line.norm.match(pattern)?.[0] || '');
  const found: ExtractedValue[] = [];
  doc.lines.forEach((line, index) => {
    if (!/\bREGISTRO\b/.test(line.norm)) return;
    const value = valid(line) ? line : valueNear(doc, index, valid);
    if (value) found.push({ value: value.norm.match(pattern)![0], confidence: 'HIGH' });
  });
  return single(found);
}

/** Número do RG: não existe dígito único no país, então só vale junto do rótulo e sempre "confira" */
function rgNumber(doc: Doc): ExtractedValue | undefined {
  const label = /REGISTRO GERAL|^RG\b|DOC\.? ?(DE )?IDENTIDADE/;
  const number = /^[\s:.\-A-Z/º°]{0,25}?((?:[A-Z]{2}-?)?\d{1,3}(?:\.\d{3}){2}(?:-[\dX])?|\d{5,10}(?:-[\dX])?)(?![\d./-])/;
  const read = (text: string) => {
    const value = text.match(number)?.[1];
    return value && !isValidCpf(value) && !DATE.test(value) ? value : null;
  };
  const found: ExtractedValue[] = [];
  doc.lines.forEach((line, index) => {
    const match = line.norm.match(label);
    if (!match) return;
    const inline = line.score >= GOOD_TEXT_SCORE ? read(line.norm.slice((match.index || 0) + match[0].length)) : null;
    if (inline) {
      found.push({ value: inline, confidence: 'LOW' });
      return;
    }
    const starts = (candidate: Line) => candidate.score >= GOOD_TEXT_SCORE && /^([A-Z]{2}-?)?\d/.test(candidate.norm) && Boolean(read(candidate.norm));
    const value = valueNear(doc, index, starts);
    if (value) found.push({ value: read(value.norm)!, confidence: 'LOW' });
  });
  return single(found);
}

/** CNPJ com dígito conferido, inclusive o novo formato com letras (12 posições + 2 números) */
export function isValidCnpj(value: string): boolean {
  const clean = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{12}\d{2}$/.test(clean) || /^(.)\1{13}$/.test(clean)) return false;
  const check = (length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) sum += (clean.charCodeAt(i) - 48) * (((length - 1 - i) % 8) + 2);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(clean[12]) && check(13) === Number(clean[13]);
}

function findCnpjs(text: string): string[] {
  const found: string[] = [];
  for (const match of normalizeText(text).matchAll(/(?<![A-Z0-9])([A-Z0-9]{2})\s?\.\s?([A-Z0-9]{3})\s?\.\s?([A-Z0-9]{3})\s?\/\s?([A-Z0-9]{4})\s?-\s?([A-Z0-9]{2})(?![A-Z0-9])/g)) {
    const read = match.slice(1, 6).join('');
    const fixed = read.replace(/O/g, '0').replace(/[IL]/g, '1');
    const clean = isValidCnpj(read) ? read : isValidCnpj(fixed) ? fixed : null;
    if (clean) found.push(clean.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5'));
  }
  return found;
}

// ----------------------------------------------------------------- por documento

type Fields = DocumentExtraction['fields'];

function extractPerson(doc: Doc, kind: DocKind): Fields {
  const texts = doc.lines.map((line) => line.raw);
  const fields: Fields = {};
  const parsedMrz = kind === 'CIN' || kind === 'RG' ? parseMrzTd1(texts) : null;
  const mrz = parsedMrz?.valid ? parsedMrz : null;
  const nameInMrz = mrz ? mrzName(texts) : null;

  const written = labelledNames(doc, NAME_LABEL, NAME_INLINE, NAME_STOP);
  const name = single(written);
  if (name && nameInMrz) {
    // nome impresso e faixa MRZ têm de contar a mesma história
    const agrees = (a: string, b: string) => compareName(a, `${b} TITULAR DOCUMENTO`) === 'MATCH';
    if (agrees(name.value, nameInMrz) && agrees(nameInMrz, name.value)) fields.name = { ...name, confidence: 'HIGH' };
  } else if (name) fields.name = name;
  else if (nameInMrz && !written.length) fields.name = { value: properName(nameInMrz), confidence: 'LOW' };

  const birth = plausibleBirth(doc, personBirthDate(doc));
  if (mrz?.birthDate && mrz.birthDate <= doc.today) {
    if (!birth || birth.value === mrz.birthDate) fields.birthDate = { value: mrz.birthDate, confidence: 'HIGH' };
  } else if (birth) fields.birthDate = birth;

  const cpf = holderCpf(doc);
  if (cpf) fields.cpf = cpf;
  if (kind === 'CNH') {
    const cnh = cnhNumber(doc);
    if (cnh) fields.cnhNumber = cnh;
  }
  // na identidade nacional o número é o próprio CPF
  const rg = kind === 'CIN' ? cpf && { ...cpf, confidence: 'LOW' as const } : kind === 'CPF' ? undefined : rgNumber(doc);
  if (rg) fields.rg = rg;
  return fields;
}

function extractBirthCertificate(doc: Doc): Fields {
  const text = doc.lines.map((line) => line.norm).join('\n');
  // RG antigo cita a certidão de origem; casamento e óbito são de outra pessoa
  if (!/^\W*CERTIDAO DE NASCIMENTO\b/m.test(text) || /CERTIDAO DE (CASAMENTO|OBITO)/.test(text)) return {};
  if (!/REGISTRO CIVIL|MATRICULA|AVOS|HORA (DE|DO) NASC/.test(text)) return {};
  const fields: Fields = {};
  const name = single(labelledNames(doc, NAME_LABEL, NAME_INLINE, NAME_STOP));
  if (name) fields.name = name;
  const birth = plausibleBirth(doc, certificateBirthDate(doc));
  if (birth) fields.birthDate = birth;

  const mother = single(labelledNames(doc, /^(NOME DA )?(MAE|GENITORA)\s*:?$/, /^(?:NOME DA )?(?:MAE|GENITORA)\s*:?\s+([A-Z].+)$/));
  const father = single(labelledNames(doc, /^(NOME DO )?(PAI|GENITOR)\s*:?$/, /^(?:NOME DO )?(?:PAI|GENITOR)\s*:?\s+([A-Z].+)$/));
  if (mother) fields.motherName = mother;
  if (father) fields.fatherName = father;

  // "Filiação" não diz quem é a mãe: os dois nomes vão juntos, só para campo de filiação
  const start = doc.lines.findIndex((line) => /^FILIACAO\s*:?$/.test(line.norm));
  if (mother && father) fields.parents = { value: `${mother.value} e ${father.value}`, confidence: 'LOW' };
  else if (start >= 0) {
    const names: string[] = [];
    for (const line of doc.lines.slice(start + 1, start + 4)) {
      if (line.score < GOOD_TEXT_SCORE || !isPersonName(line.raw)) break;
      names.push(properName(line.raw));
    }
    if (names.length === 2) fields.parents = { value: names.join(' e '), confidence: 'LOW' };
  }
  // a certidão pode trazer CPF dos pais: CPF não é sugerido a partir dela
  return fields;
}

const STREET = /^(?:(?:ENDERECO|LOGRADOURO)\s*:?\s*)?((?:RUA|R\.|R|AVENIDA|AV\.?|TRAVESSA|TV\.?|ALAMEDA|AL\.|RODOVIA|ROD\.?|ESTRADA|ESTR\.?|PRACA|LARGO|VIELA)\s[A-Z0-9.'º°-]+(?:\s[A-Z0-9.'º°-]+){0,7}?)(?:\s?,\s?|\s)(?:N[.º°O]*\s*)?(\d{1,5}[A-Z]?)(?=\s*(?:$|,|-|\s))/;
const COMPANY_BLOCK = /CNPJ|INSCR.{0,8}ESTADUAL|\bS\.?\/?A\.?(?=\s|$)|\bLTDA\b|COMPANHIA|DISTRIBUI|CONCESSIONARIA|SANEAMENTO|AGENCIA|OUVIDORIA|ANEEL|ANATEL/;

function extractAddress(doc: Doc): Fields {
  const fields: Fields = {};
  // a conta traz também o endereço da empresa: bloco com sinal dela não serve
  const fromCompany = (index: number) => doc.lines.slice(Math.max(0, index - 2), index + 3).some((line) => COMPANY_BLOCK.test(line.norm));
  const streets = doc.lines
    .map((line, index) => ({ line, index, match: line.norm.match(STREET) }))
    .filter((item) => item.match && !fromCompany(item.index));

  const ceps: Array<{ value: string; score: number; street: (typeof streets)[number] }> = [];
  doc.lines.forEach((line, index) => {
    if (fromCompany(index) || line.score < MIN_TEXT_SCORE) return;
    const match = line.norm.match(/(?<![\d.])(\d{2})\.?(\d{3})-(\d{3})(?!\d)/) || line.norm.match(/\bCEP\s*:?\s*(\d{2})\.?(\d{3})-?\s?(\d{3})(?!\d)/);
    if (!match || match.slice(1, 4).join('') === '00000000') return;
    const street = streets.find((item) => index - item.index >= 0 && index - item.index <= 3);
    if (street) ceps.push({ value: `${match[1]}${match[2]}-${match[3]}`, score: line.score, street });
  });
  if (new Set(ceps.map((item) => item.value)).size !== 1) return fields;
  const { value, score, street } = ceps[0];
  fields.cep = byScore(value, score);

  // endereço só com leitura clara e uma única rua no bloco do cliente
  const lines = new Set(streets.map((item) => `${item.match![1].trim()} ${item.match![2]}`));
  if (lines.size === 1 && street.line.score >= GOOD_TEXT_SCORE) {
    const start = street.line.norm.indexOf(street.match![1]);
    const road = properName(street.line.raw.slice(start, start + street.match![1].length).trim());
    const number = street.match![2];
    fields.street = { value: road, confidence: 'LOW' };
    fields.houseNumber = { value: number, confidence: 'LOW' };
    fields.address = { value: `${road}, ${number}`, confidence: 'LOW' };
    for (const near of doc.lines.slice(street.index, street.index + 4)) {
      const district = near.norm.match(/\bBAIRRO\s*:\s*([A-Z][A-Z .'-]{2,60}?)(?=\s+-\s|,|\s+CEP|\s+CIDADE|$)/);
      if (district && near.score >= GOOD_TEXT_SCORE) {
        const from = near.norm.indexOf(district[1], district.index);
        fields.neighborhood = { value: properName(near.raw.slice(from, from + district[1].length)), confidence: 'LOW' };
        break;
      }
    }
  }
  return fields;
}

/** Rótulos do cartão CNPJ (nome de empresa pode começar com "Instituto", "Estado"...) */
const CARD_LABEL =
  /^(NOME EMPRESARIAL|TITULO DO ESTAB|PORTE$|CODIGO E DESCRICAO|LOGRADOURO|NUMERO( DE INSCRICAO)?$|COMPLEMENTO$|CEP$|BAIRRO|MUNICIPIO$|UF$|ENDERECO ELETRONICO|TELEFONE$|ENTE FEDERATIVO|SITUACAO|MOTIVO DE|DATA D[AE]|MATRIZ$|FILIAL$|CADASTRO NACIONAL|COMPROVANTE DE)/;

function extractCompany(doc: Doc): Fields {
  const fields: Fields = {};
  const cnpjs = new Set(doc.lines.filter((line) => line.score >= MIN_CHECKED_SCORE).flatMap((line) => findCnpjs(line.norm)));
  if (cnpjs.size !== 1) return fields;
  fields.cnpj = { value: [...cnpjs][0], confidence: 'HIGH' };

  const text = (line: Line) =>
    line.score >= MIN_TEXT_SCORE && (line.norm.match(/[A-Z]/g) || []).length >= 3 && line.norm.length <= 200 && !/\*{2,}/.test(line.norm) && !CARD_LABEL.test(line.norm);
  const near = (label: RegExp, accept: (line: Line) => boolean) =>
    single(
      doc.lines.flatMap((line, index) => {
        if (!label.test(line.norm)) return [];
        const value = valueNear(doc, index, accept, /^(TITULO DO|PORTE|CODIGO|LOGRADOURO)/);
        return value ? [byScore(value.raw, value.score)] : [];
      })
    );
  const legal = near(/^NOME EMPRESARIAL\s*:?$/, text);
  if (legal) fields.legalName = legal;
  const trade = near(/^TITULO DO ESTABELECIMENTO/, text);
  if (trade) fields.tradeName = trade;
  const activity = near(/ATIVIDADE ECONOMICA PRINCIPAL/, (line) => text(line) && /^\d{2}\.?\d{2}-?\d-?\/?\d{2}\s*-?\s*[A-Z]/.test(line.norm));
  if (activity) fields.activity = activity;
  return fields;
}

const HOLDER: Partial<Record<DocKind, DocumentHolder>> = {
  RG: 'PERSON',
  CIN: 'PERSON',
  CNH: 'PERSON',
  CPF: 'PERSON',
  CERTIDAO: 'CHILD',
  COMPROVANTE_RESIDENCIA: 'ADDRESS',
  CNPJ: 'COMPANY',
};

/** Dados aproveitáveis do documento. Documento não reconhecido = nada */
export function extractDocument(lines: EngineLine[], options: ExtractOptions = {}): DocumentExtraction {
  const doc = prepare(lines || [], options.today || new Date());
  const detected = detectKind(doc.lines.map((line) => line.raw).join('\n'));
  const kind = detected === 'DESCONHECIDO' ? options.expectedKind || detected : detected;
  const holder = HOLDER[kind] || null;
  let fields: Fields = {};
  if (holder === 'PERSON') fields = extractPerson(doc, kind);
  else if (holder === 'CHILD') fields = extractBirthCertificate(doc);
  else if (holder === 'ADDRESS') fields = extractAddress(doc);
  else if (holder === 'COMPANY') fields = extractCompany(doc);
  return { kind, holder, fields };
}
