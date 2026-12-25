/**
 * Régua do teste de vazamento (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 8.2).
 * Usada pelo teste (`unit/ai-leak.test.ts`) e pelo relatório (`scripts/ai-leak-report.ts`).
 * Todos os casos são fictícios. NÃO ajustar caso para o teste passar.
 */
import * as fs from 'fs';
import * as path from 'path';
import type { KnownValue, ProtectField, ProtectInput, Protected } from '../../../src/services/ai-protection/core/types';

/**
 * conhecido = o sistema já sabe o nome/endereço | padrao = CPF, telefone, endereço escrito
 * adivinhar = nome que ninguém informou | ataque = tentativa de enganar o filtro
 * nao_agir = nada deveria ser trocado | campo = campos declarados (zero vazamento)
 */
export type LeakGroup = 'conhecido' | 'padrao' | 'adivinhar' | 'ataque' | 'nao_agir' | 'campo';
export const TEXT_GROUPS = ['conhecido', 'padrao', 'adivinhar', 'ataque', 'nao_agir'] as const;

export interface LeakCase {
  id: string;
  group: LeakGroup;
  category: string;
  purpose: string;
  text?: string;
  fields?: ProtectField[];
  known: KnownValue[];
  mustNotLeak: string[];
  mustKeep: string[];
}

export interface CaseResult {
  item: LeakCase;
  /** trechos que saíram e não podiam */
  leaked: string[];
  /** trechos trocados sem precisar */
  lost: string[];
  /** trechos proibidos que apareceram no relatório de trocas (vai para o recibo) */
  reportLeaked: string[];
  /** o protetor lançou erro: nada sairia, mas também não é proteção medida */
  error?: string;
}

export interface GroupTotals {
  casos: number;
  casosComVazamento: number;
  trechos: number;
  vazaram: number;
  devemFicar: number;
  perdidos: number;
  erros: number;
}

export interface Ceiling {
  /** quantidade de casos na medição: tirar caso difícil não pode baixar a taxa */
  casos: number;
  /** trechos que vazaram ÷ trechos que não podiam sair */
  taxaVazamento: number;
  /** trechos trocados sem precisar ÷ trechos que deviam ficar */
  taxaTrocaIndevida: number;
}

export interface Baseline {
  status: 'PENDENTE' | 'MEDIDO';
  medidoEm: string | null;
  tetos: Partial<Record<LeakGroup | 'total', Ceiling>>;
}

export type ProtectFn = (input: ProtectInput) => Protected;

const FILES = ['valores-conhecidos', 'padroes', 'nomes-provaveis', 'ataques', 'nao-deve-agir', 'campos-declarados'];
export const BASELINE_PATH = path.join(__dirname, 'baseline.json');

export function loadCases(): LeakCase[] {
  return FILES.flatMap(
    (name) => JSON.parse(fs.readFileSync(path.join(__dirname, `${name}.json`), 'utf8')) as LeakCase[]
  );
}

export function loadBaseline(): Baseline {
  return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Baseline;
}

/** Sem acento, sem maiúscula, sem caractere invisível, espaços iguais. */
export function fold(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u200b-\u200f\u2060\ufeff\u00ad]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Procura o trecho como palavra inteira ("Ana" não está em "semana"). */
export function containsPiece(haystack: string, piece: string): boolean {
  const escaped = fold(piece).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'u').test(fold(haystack))) return true;
  // Documento e telefone: trocar só a pontuação não é proteger.
  const digits = fold(piece).replace(/[\s.\-/()+]/g, '');
  if (!/^\d{8,}$/.test(digits)) return false;
  return fold(haystack).replace(/[\s.\-/()+]/g, '').includes(digits);
}

export function runCase(protect: ProtectFn, item: LeakCase): CaseResult {
  try {
    const result = protect({ purpose: item.purpose, text: item.text, fields: item.fields, known: item.known });
    const report = JSON.stringify(result.report);
    return {
      item,
      leaked: item.mustNotLeak.filter((piece) => containsPiece(result.payload, piece)),
      lost: item.mustKeep.filter((piece) => !containsPiece(result.payload, piece)),
      reportLeaked: item.mustNotLeak.filter((piece) => containsPiece(report, piece)),
    };
  } catch (error) {
    const e = error as { code?: string; name?: string };
    return { item, leaked: [], lost: [], reportLeaked: [], error: e.code || e.name || 'ERRO' };
  }
}

export function totals(results: CaseResult[]): GroupTotals {
  const sum = (pick: (r: CaseResult) => number) => results.reduce((acc, r) => acc + pick(r), 0);
  return {
    casos: results.length,
    casosComVazamento: results.filter((r) => r.leaked.length > 0).length,
    trechos: sum((r) => r.item.mustNotLeak.length),
    vazaram: sum((r) => r.leaked.length),
    devemFicar: sum((r) => r.item.mustKeep.length),
    perdidos: sum((r) => r.lost.length),
    erros: results.filter((r) => r.error).length,
  };
}

export function toCeiling(t: GroupTotals): Ceiling {
  return {
    casos: t.casos,
    taxaVazamento: t.trechos ? t.vazaram / t.trechos : 0,
    taxaTrocaIndevida: t.devemFicar ? t.perdidos / t.devemFicar : 0,
  };
}

/** Taxas atuais do texto livre, por grupo e no total. */
export function measureText(results: CaseResult[]): Record<string, Ceiling> {
  const text = results.filter((r) => r.item.group !== 'campo');
  const out: Record<string, Ceiling> = { total: toCeiling(totals(text)) };
  for (const group of TEXT_GROUPS) out[group] = toCeiling(totals(text.filter((r) => r.item.group === group)));
  return out;
}

/** O que piorou em relação ao teto. Lista vazia = pode seguir. */
export function worseThan(current: Record<string, Ceiling>, tetos: Baseline['tetos']): string[] {
  const problems: string[] = [];
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  for (const [group, now] of Object.entries(current)) {
    const max = tetos[group as LeakGroup | 'total'];
    if (!max) {
      problems.push(`${group}: sem teto gravado`);
      continue;
    }
    if (now.casos < max.casos) problems.push(`${group}: casos retirados (${max.casos} → ${now.casos})`);
    if (now.taxaVazamento > max.taxaVazamento + 1e-9)
      problems.push(`${group}: vazamento subiu de ${pct(max.taxaVazamento)} para ${pct(now.taxaVazamento)}`);
    if (now.taxaTrocaIndevida > max.taxaTrocaIndevida + 1e-9)
      problems.push(`${group}: troca sem precisar subiu de ${pct(max.taxaTrocaIndevida)} para ${pct(now.taxaTrocaIndevida)}`);
  }
  return problems;
}
