/** Regra RANGE: idade em faixa, data em intervalo, valor em faixa. Sem entender o valor, devolve null (não sai). */
import { fold } from './text';

const DAY = 86_400_000;

/** Dia do calendário em UTC, a partir de data escrita, ISO ou Date. */
export function parseDay(value: unknown): number | null {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return dayOfInstant(value);
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (br) return makeDay(Number(br[3]), Number(br[2]), Number(br[1]));
  const iso = /^(\d{4})-(\d{2})-(\d{2})(T.*)?$/.exec(text);
  if (!iso) return null;
  if (!iso[4]) return makeDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const instant = new Date(text);
  return Number.isNaN(instant.getTime()) ? null : dayOfInstant(instant);
}

/** Meia-noite UTC é data sem hora (coluna de data); o resto é visto em Brasília (UTC-3). */
function dayOfInstant(date: Date): number {
  const time = date.getTime();
  return Math.floor((time % DAY === 0 ? time : time - 3 * 3_600_000) / DAY) * DAY;
}

function makeDay(year: number, month: number, day: number): number | null {
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (year < 1850 || year > 2200 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return time;
}

export function ageRange(age: number): string | null {
  if (!Number.isFinite(age) || age < 0 || age > 130) return null;
  if (age < 18) return 'menor de 18 anos';
  if (age < 20) return '18-19 anos';
  if (age >= 80) return '80 anos ou mais';
  const start = Math.floor(age / 10) * 10;
  return `${start}-${start + 9} anos`;
}

function ageOn(birth: number, today: number): number {
  const b = new Date(birth);
  const t = new Date(today);
  const before = t.getUTCMonth() < b.getUTCMonth() || (t.getUTCMonth() === b.getUTCMonth() && t.getUTCDate() < b.getUTCDate());
  return t.getUTCFullYear() - b.getUTCFullYear() - (before ? 1 : 0);
}

export function dateInterval(day: number, today: number): string {
  const days = Math.round((today - day) / DAY);
  const size = Math.abs(days);
  // o dia certo, junto com o resto, apontaria para a pessoa
  let text: string;
  if (size < 7) text = 'menos de 1 semana';
  else if (size < 30) text = 'menos de 1 mês';
  else if (size < 45) text = 'cerca de 1 mês';
  else if (size < 730) text = `cerca de ${Math.round(size / 30.4)} meses`;
  else text = `cerca de ${Math.round(size / 365.25)} anos`;
  return days >= 0 ? `há ${text}` : `em ${text}`;
}

const STEPS = [100, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 500_000, 1_000_000];

export function amountRange(amount: number): string | null {
  if (!Number.isFinite(amount)) return null;
  if (amount < 0) return 'menor que zero';
  const format = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/g, '.');
  if (amount < STEPS[0]) return `até ${format(STEPS[0])}`;
  for (let i = 1; i < STEPS.length; i += 1) {
    if (amount < STEPS[i]) return `de ${format(STEPS[i - 1])} a ${format(STEPS[i])}`;
  }
  return `acima de ${format(STEPS[STEPS.length - 1])}`;
}

export function parseAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.replace(/r\$|\s/gi, '');
  if (/^-?\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(text)) return Number(text.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d{1,15}([.,]\d{1,4})?$/.test(text)) return Number(text.replace(',', '.'));
  return null;
}

const AGE_WORDS = /\bidade\b|\bnasc/;

export function isAgeField(key: string, label: string): boolean {
  return AGE_WORDS.test(fieldWords(key, label));
}

/** "dataNascimento" + "Data de Nascimento" → "data nascimento data de nascimento" */
export function fieldWords(key: string, label: string): string {
  const spaced = `${key.replace(/([a-z0-9])([A-Z])/g, '$1 $2')} ${label}`;
  return fold(spaced.normalize('NFC')).replace(/[^a-z0-9]+/g, ' ').trim();
}

const SPOKEN_AGE = [
  /(?<=\b(?:tenho|completei|idade|idade de|idade e|idade:) {1,2})(\d{1,3})(?= ?(?:anos|aninhos)?\b)/g,
  /(?<![\d.,/-])(\d{1,3})(?= ?(?:anos de idade|aninhos)\b)/g,
  /(?<=\b(?:mae|pai|avo|avos|sogra|sogro|tia|tio|irma|irmao|esposa|esposo|marido|mulher|senhora?|idos[oa]|vizinh[oa]|el[ea]|filh[oa]|net[oa]|sobrinh[oa])(?: (?:ja|que|so))? (?:tem|com|de|fez|completou) {1,2})(\d{1,3})(?= ?anos\b)/g,
];

/** "tenho 47 anos" → "tenho 40-49 anos". Árvore de 30 anos e rua sem asfalto há 10 anos ficam. */
export function blurAges(text: string): string {
  let out = text;
  for (const re of SPOKEN_AGE) {
    const folded = fold(out);
    let result = '';
    let at = 0;
    for (const match of folded.matchAll(re)) {
      const start = match.index as number;
      const range = ageRange(Number(match[1]));
      if (!range || start < at) continue;
      const unit = /^ ?(?:anos|aninhos)/.exec(folded.slice(start + match[1].length))?.[0].length ?? 0;
      result += out.slice(at, start) + range;
      at = start + match[1].length + unit;
    }
    out = result + out.slice(at);
  }
  return out;
}

export function toRange(field: { key: string; label: string; value: unknown }, now: Date): string | null {
  const age = isAgeField(field.key, field.label);
  const day = parseDay(field.value);
  if (day !== null) {
    const today = dayOfInstant(now);
    return age ? ageRange(ageOn(day, today)) : dateInterval(day, today);
  }
  if (age) {
    const number = parseAmount(typeof field.value === 'string' ? field.value.replace(/\s*anos?\s*$/i, '') : field.value);
    return number === null ? null : ageRange(number);
  }
  const amount = parseAmount(field.value);
  return amount === null ? null : amountRange(amount);
}
