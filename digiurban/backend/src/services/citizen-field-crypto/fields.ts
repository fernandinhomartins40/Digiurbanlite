/**
 * Quais campos são cifrados e como cada valor é guardado.
 *
 * ⚠️ Este arquivo é carregado por lib/prisma.ts: não importar card-crypto nem
 * nada que use o banco no topo (seria um ciclo).
 */

export const SENSITIVE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Citizen: ['rg', 'motherName', 'familyIncome'],
  Person: ['rg'],
};

/** O mesmo prefixo de card-crypto (conferido em teste) */
export const SEALED_PREFIX = 'f1:';
/** Completa até múltiplos deste tamanho: a faixa de renda não é descoberta pelo comprimento */
const BLOCK_BYTES = 64;

export const isSealedValue = (value: unknown): value is string => typeof value === 'string' && value.startsWith(SEALED_PREFIX);

/** Preso ao registro: a cifra copiada para outra pessoa ou outro campo não abre */
const ownerOf = (model: string, field: string, id: string) => [`${model.toLowerCase()}.${field}`, id];

/** Ninguém digita o prefixo de verdade; sem isto, o texto digitado pareceria cifra e não abriria */
export const withoutPrefix = (value: string) => value.replace(/^(f1:)+/, '');

export async function sealValue(model: string, field: string, id: string, plain: string): Promise<string> {
  const { sealField } = await import('../citizen-cards/card-crypto');
  const spare = Buffer.byteLength(plain, 'utf8') % BLOCK_BYTES;
  return sealField(spare ? plain + '\0'.repeat(BLOCK_BYTES - spare) : plain, ownerOf(model, field, id));
}

export async function openValue(model: string, field: string, id: string, stored: string): Promise<string> {
  const { openField } = await import('../citizen-cards/card-crypto');
  return (await openField(stored, ownerOf(model, field, id))).replace(/\0+$/, '');
}

/**
 * Campos deste registro que estão guardados mas não puderam ser abertos.
 * A leitura os devolve como `undefined` (vazio de verdade é `null`): quem vai
 * gravar por cima precisa conferir, para não apagar o que só está ilegível.
 */
export function unreadableFields(row: object, model: 'Citizen' | 'Person' = 'Citizen'): string[] {
  return SENSITIVE_FIELDS[model].filter((field) => field in row && (row as Record<string, unknown>)[field] === undefined);
}

/**
 * Antes de gravar por cima: tira de `changes` o vazio de um campo que só está
 * ilegível. Valor novo digitado vale quando o estragado é só aquele; se é a
 * chave que não abre, lança CardKeyError: o que está guardado ainda pode voltar.
 */
export async function keepUnreadable(stored: { id: string }, changes: Record<string, unknown>): Promise<void> {
  const unreadable = unreadableFields(stored).filter((field) => changes[field] !== undefined);
  for (const field of unreadable) if (!changes[field]) delete changes[field];
  if (unreadable.some((field) => changes[field])) await sealValue('Citizen', 'rg', stored.id, 'teste');
}
