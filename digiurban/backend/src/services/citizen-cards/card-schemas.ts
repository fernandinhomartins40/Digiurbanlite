/**
 * O que cabe em cada ficha. Lista fechada: campo fora dela é recusado (dado de
 * saúde ou de assistência social nunca entra em ficha).
 * As mensagens nunca repetem o que a pessoa digitou.
 */

import { z } from 'zod';

export const CARD_KINDS = ['IMOVEL', 'VEICULO', 'NEGOCIO'] as const;
export type CardKind = (typeof CARD_KINDS)[number];
export type CardData = Record<string, string | number>;

export const DEFAULT_LABEL: Record<CardKind, string> = {
  IMOVEL: 'Meu imóvel',
  VEICULO: 'Meu veículo',
  NEGOCIO: 'Meu negócio',
};

/** Campo apagado na tela chega como "" ou null: é o mesmo que não informado */
const blankToUndefined = (value: unknown) => (value === null || (typeof value === 'string' && !value.trim()) ? undefined : value);

const text = (label: string, max: number) =>
  z.preprocess(
    blankToUndefined,
    z.string({ error: `${label}: informe um texto` }).trim().max(max, { error: `${label}: use até ${max} letras` }).optional()
  );

const area = (label: string) =>
  z.preprocess(
    blankToUndefined,
    z
      .number({ error: `${label}: informe só o número, em m²` })
      .positive({ error: `${label}: o número precisa ser maior que zero` })
      .max(1_000_000_000, { error: `${label}: número grande demais` })
      .optional()
  );

const compact = (value: string) => value.toUpperCase().replace(/[\s.\-/]/g, '');

/** CNPJ só de números ou com letras (formato em uso desde julho de 2026) */
export function isValidCnpj(value: string): boolean {
  const cnpj = compact(value);
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const digit = (length: number) => {
    let sum = 0;
    let weight = 2;
    for (let i = length - 1; i >= 0; i--) {
      sum += (cnpj.charCodeAt(i) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(cnpj[12]) && digit(13) === Number(cnpj[13]);
}

const cnpj = z.preprocess(
  blankToUndefined,
  z.string({ error: 'CNPJ inválido' }).refine(isValidCnpj, { error: 'CNPJ inválido: confira os números' }).transform(compact).optional()
);

const placa = z.preprocess(
  blankToUndefined,
  z
    .string({ error: 'Placa inválida' })
    .transform(compact)
    .refine((value) => /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(value), { error: 'Placa inválida. Exemplo: ABC1D23' })
    .optional()
);

const cep = z.preprocess(
  blankToUndefined,
  z
    .string({ error: 'CEP inválido' })
    .transform((value) => value.replace(/[\s.-]/g, ''))
    .refine((value) => /^\d{8}$/.test(value), { error: 'CEP inválido: são 8 números' })
    .optional()
);

export const CARD_SHAPES = {
  IMOVEL: {
    endereco: text('Endereço', 300),
    bairro: text('Bairro', 120),
    cep,
    inscricaoImobiliaria: text('Inscrição imobiliária', 40),
    areaTerreno: area('Área do terreno'),
    areaConstruida: area('Área construída'),
  },
  VEICULO: {
    placa,
    marcaModelo: text('Marca e modelo', 80),
  },
  NEGOCIO: {
    cnpj,
    razaoSocial: text('Razão social', 200),
    nomeFantasia: text('Nome fantasia', 200),
    ramo: text('Ramo de atividade', 120),
    endereco: text('Endereço', 300),
  },
} as const satisfies Record<CardKind, Record<string, z.ZodType>>;

export type CardParse<T> = { ok: true; value: T } | { ok: false; error: string };

export function isCardKind(value: unknown): value is CardKind {
  return CARD_KINDS.includes(value as CardKind);
}

export function parseCardData(kind: CardKind, input: unknown): CardParse<CardData> {
  const parsed = z.strictObject(CARD_SHAPES[kind] as Record<string, z.ZodType>).safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue.code === 'unrecognized_keys') return { ok: false, error: 'Esta ficha não guarda um dos dados enviados' };
    return { ok: false, error: issue.path.length ? issue.message : 'Preencha os dados da ficha' };
  }
  const value = Object.fromEntries(Object.entries(parsed.data).filter(([, item]) => item !== undefined)) as CardData;
  if (!Object.keys(value).length) return { ok: false, error: 'Preencha pelo menos um dado da ficha' };
  return { ok: true, value };
}

/** Um campo só, ou undefined se não servir (usado ao montar a ficha a partir do pedido) */
export function parseCardField(kind: CardKind, key: string, input: unknown): string | number | undefined {
  const schema = (CARD_SHAPES[kind] as Record<string, z.ZodType>)[key];
  const parsed = schema?.safeParse(input);
  return parsed?.success ? (parsed.data as string | number | undefined) : undefined;
}

/**
 * O nome da ficha fica legível no banco (só o conteúdo é cifrado): por isso
 * não aceita placa nem número de documento.
 */
export function parseCardLabel(kind: CardKind, input: unknown): CardParse<string> {
  if (input === undefined || input === null || input === '') return { ok: true, value: DEFAULT_LABEL[kind] };
  if (typeof input !== 'string') return { ok: false, error: 'Nome da ficha inválido' };
  const label = input.replace(/\s+/g, ' ').trim();
  if (!label) return { ok: true, value: DEFAULT_LABEL[kind] };
  if (label.length > 60) return { ok: false, error: 'Use um nome de até 60 letras para a ficha' };
  if (label.replace(/\D/g, '').length >= 5 || /[A-Za-z]{3}[\s-]?\d[A-Za-z0-9]\d{2}(?![A-Za-z0-9])/.test(label)) {
    return { ok: false, error: 'Dê um nome simples à ficha, sem placa nem número de documento. Exemplo: Minha loja' };
  }
  return { ok: true, value: label };
}
