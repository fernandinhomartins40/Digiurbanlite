/** Conferência dos códigos: texto que imita código na ida, código desconhecido na volta. */
import { EntityKind, ProtectionError } from './types';

export const ENTITY_KINDS: readonly EntityKind[] = [
  'PESSOA', 'ENDERECO', 'CPF', 'CNPJ', 'RG', 'SUS', 'PLACA', 'TEL', 'EMAIL', 'CEP', 'CARTAO', 'PROTOCOLO',
];

const KINDS = ENTITY_KINDS.join('|');

/** [QUALQUER_1], [ pessoa - 2 ] */
const FAKE_BRACKETED = /[[【〔⟦]\s{0,5}([\p{L}]{2,20})\s{0,5}[_\s-]\s{0,5}(\d{1,6})\s{0,5}[\]】〕⟧]/gu;
/** PESSOA_1 sem colchetes, ou com só um deles */
const FAKE_BARE = new RegExp(`[[\\]]?(${KINDS})_{1,3}(\\d{1,6})[\\]]?`, 'gi');

/** O texto da pessoa nunca pode conter algo com cara de código. */
export function neutralizeCodes(text: string): string {
  return text.replace(FAKE_BRACKETED, '($1 $2)').replace(FAKE_BARE, '($1 $2)');
}

const ANSWER_CODE = new RegExp(
  // [PESSOA_1], [servico_2] | [PESSOA 1], [PESSOA-1] | PESSOA_1
  `\\[\\s{0,3}([\\p{L}]{2,20})\\s{0,3}_\\s{0,3}(\\d{1,6})\\s{0,3}\\]|\\[\\s{0,3}(${KINDS})[\\s-]{1,3}(\\d{1,6})\\s{0,3}\\]|(?<![\\p{L}\\p{N}_])(${KINDS})_(\\d{1,6})(?!\\d)`,
  'giu',
);

/** Uma passada só: valor devolvido nunca é lido de novo como código. */
export function restoreCodes(text: string, values: ReadonlyMap<string, string>): string {
  return text.replace(ANSWER_CODE, (_all, k1, n1, k2, n2, k3, n3) => {
    const kind = String(k1 ?? k2 ?? k3).toUpperCase();
    const value = values.get(`${kind}_${Number(n1 ?? n2 ?? n3)}`);
    if (value === undefined) {
      throw new ProtectionError('UNKNOWN_CODE', 'A resposta trouxe um código que não existe nesta chamada.');
    }
    return value;
  });
}

export function restoreCodesDeep<T>(value: T, values: ReadonlyMap<string, string>, depth = 0): T {
  if (depth > 60) throw new ProtectionError('INTERNAL', 'Resposta com estrutura profunda demais.');
  if (typeof value === 'string') return restoreCodes(value, values) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => restoreCodesDeep(item, values, depth + 1)) as unknown as T;
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        restoreCodes(key, values),
        restoreCodesDeep(item, values, depth + 1),
      ]),
    ) as T;
  }
  return value;
}
