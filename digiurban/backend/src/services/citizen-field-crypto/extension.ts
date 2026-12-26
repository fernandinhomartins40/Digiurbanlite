/**
 * Extensão do Prisma que cifra e abre RG, nome da mãe e renda (Citizen) e RG
 * (Person). Quem consulta não percebe: lê e grava texto comum.
 *
 *  - LEITURA: aceita texto comum e cifrado, em qualquer nível de
 *    include/select. Sem valor cifrado, a chave nem é carregada.
 *  - GRAVAÇÃO: só cifra com a opção ligada (Super-admin › Privacidade);
 *    desligada, grava texto comum como sempre.
 *
 * ⚠️ Em lib/prisma.ts tem de vir ANTES da tenantExtension: ela troca findUnique
 *    por findFirst no cliente da camada anterior, e só o que já foi aplicado
 *    roda ali. Nessa ordem a leitura passa duas vezes; a segunda não acha nada.
 * ⚠️ SQL direto e `new PrismaClient()` avulso NÃO passam por aqui.
 *
 * Valor que não abre: ao pedir UM registro citando o campo no select, é erro
 * (assim a proteção da IA nunca segue sem o valor). Em lista, ou com o
 * registro inteiro, o campo vem `undefined`: ver unreadableFields().
 * Tela que só mostra o dado usa tolerateUnreadable(): sem a chave, o campo sai
 * vazio em vez de derrubar a tela inteira.
 */

import { AsyncLocalStorage } from 'async_hooks';
import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { isSealedValue, openValue, sealValue, SENSITIVE_FIELDS, withoutPrefix } from './fields';
import { isWriteEnabled } from './options';

type Dict = Record<string, any>;

/** model → campo de relação → model do outro lado */
const RELATIONS: Record<string, Record<string, string>> = Object.fromEntries(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    Object.fromEntries(model.fields.filter((field) => field.kind === 'object').map((field) => [field.name, field.type])),
  ])
);

const isDict = (value: unknown): value is Dict => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]);

export class FieldCipherUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FieldCipherUsageError';
  }
}

const tolerant = new AsyncLocalStorage<true>();

/** Para telas: valor que não abre vem `undefined` mesmo citado no select. NUNCA usar no que vai para a IA. */
export function tolerateUnreadable<T>(work: () => PromiseLike<T>): Promise<T> {
  // o await fica dentro: a consulta do Prisma só começa quando alguém espera por ela
  return tolerant.run(true, async () => await work());
}

// ------------------------------------------------------------ filtro e ordem

/** Vazio ou preenchido dá para saber mesmo cifrado; o conteúdo, não */
const isNullCheck = (filter: unknown): boolean =>
  filter === null || filter === undefined || (isDict(filter) && Object.values(filter).every((value) => value === null || value === undefined));

function assertNoFilter(model: string, value: unknown): void {
  for (const item of asList(value)) {
    if (!isDict(item)) continue;
    for (const [key, inner] of Object.entries(item)) {
      if (SENSITIVE_FIELDS[model]?.includes(key)) {
        if (!isNullCheck(inner)) throw new FieldCipherUsageError(`${model}.${key} é guardado cifrado: não serve para busca nem ordenação`);
      } else if (key === 'AND' || key === 'OR' || key === 'NOT') {
        assertNoFilter(model, inner);
      } else if (RELATIONS[model]?.[key] && isDict(inner)) {
        const target = RELATIONS[model][key];
        // { some/every/none/is/isNot: {...} } ou direto { campo: ... }
        for (const wrapper of ['some', 'every', 'none', 'is', 'isNot']) if (inner[wrapper]) assertNoFilter(target, inner[wrapper]);
        assertNoFilter(target, inner);
      }
    }
  }
}

function assertUsage(model: string, args: Dict): void {
  if (args.where) assertNoFilter(model, args.where);
  if (args.orderBy) assertNoFilter(model, args.orderBy);
  const fields = SENSITIVE_FIELDS[model];
  if (!fields) return;
  if (args.having) assertNoFilter(model, args.having);
  const used = [...asList(args.by), ...asList(args.distinct), ...Object.keys(args._min || {}), ...Object.keys(args._max || {})];
  const wrong = used.find((field) => fields.includes(field as string));
  if (wrong) throw new FieldCipherUsageError(`${model}.${String(wrong)} é guardado cifrado: não serve para agrupar nem comparar`);
}

// ------------------------------------------------------------------- leitura

interface ReadPlan {
  model: string;
  fields: readonly string[];
  /** campo citado no select: quem pediu precisa dele */
  explicit: boolean;
  /** o id não foi pedido: entra na consulta (é o dono da cifra) e sai da resposta */
  dropId: boolean;
  children: Array<[string, ReadPlan]>;
}

/** Segue só as relações pedidas. null = nada sensível na resposta (args intactos). */
function planRead(model: string, args: Dict): { plan: ReadPlan; args: Dict } | null {
  const { select, include, omit } = args;
  let fields: readonly string[] = [];
  let dropId = false;
  let next = args;

  if (SENSITIVE_FIELDS[model]) {
    fields = SENSITIVE_FIELDS[model].filter((field) => (select ? select[field] : !omit?.[field]));
    if (fields.length && select && !select.id) {
      dropId = true;
      next = { ...next, select: { ...select, id: true } };
    } else if (fields.length && omit?.id) {
      dropId = true;
      next = { ...next, omit: { ...omit, id: false } };
    }
  }

  const children: Array<[string, ReadPlan]> = [];
  for (const kind of ['select', 'include'] as const) {
    if (!isDict(args[kind])) continue;
    for (const [key, value] of Object.entries(args[kind])) {
      const target = RELATIONS[model]?.[key];
      if (!target || !value) continue;
      const inner = isDict(value) ? value : {};
      assertUsage(target, inner);
      const child = planRead(target, inner);
      if (!child) continue;
      children.push([key, child.plan]);
      if (child.args !== inner) next = { ...next, [kind]: { ...next[kind], [key]: child.args } };
    }
  }

  if (!fields.length && !children.length) return null;
  return { plan: { model, fields, explicit: Boolean(select), dropId, children }, args: next };
}

let lastWarning = 0;
function warnUnreadable(model: string, field: string): void {
  if (Date.now() - lastWarning < 60_000) return;
  lastWarning = Date.now();
  console.error(`[cifra] ${model}.${field} guardado não pôde ser aberto. Confira a chave em Super-admin › Privacidade.`);
}

function openRows(plan: ReadPlan, value: unknown, strict: boolean, pending: Promise<void>[]): void {
  for (const row of asList(value)) {
    if (!isDict(row)) continue;
    const id = row.id;
    for (const field of plan.fields) {
      const stored = row[field];
      if (!isSealedValue(stored)) continue;
      row[field] = undefined;
      pending.push(
        openValue(plan.model, field, id, stored).then(
          (plain) => {
            row[field] = plain;
          },
          (error) => {
            warnUnreadable(plan.model, field);
            if (strict && plan.explicit) throw error;
          }
        )
      );
    }
    for (const [key, child] of plan.children) openRows(child, row[key], strict, pending);
    if (plan.dropId) delete row.id;
  }
}

// ------------------------------------------------------------------ gravação

/** Texto gravado no campo: 'x' ou { set: 'x' }. null/vazio não são segredo. */
function writtenText(value: unknown): string | null {
  const text = isDict(value) ? value.set : value;
  return typeof text === 'string' && text ? text : null;
}

const touches = (model: string, data: unknown) =>
  isDict(data) && Boolean(SENSITIVE_FIELDS[model]?.some((field) => writtenText(data[field]) !== null));

/** Gravação de Citizen/Person dentro da gravação de outro model: não há id para prender a cifra */
function nestedWrite(model: string, data: unknown): string | null {
  for (const item of asList(data)) {
    if (!isDict(item)) continue;
    for (const [key, value] of Object.entries(item)) {
      const target = RELATIONS[model]?.[key];
      if (!target || !isDict(value)) continue;
      const payloads: unknown[] = [];
      for (const [operation, content] of Object.entries(value)) {
        for (const entry of asList(content)) {
          if (!isDict(entry)) continue;
          if (operation === 'create') payloads.push(entry);
          else if (operation === 'connectOrCreate') payloads.push(entry.create);
          else if (operation === 'upsert') payloads.push(entry.create, entry.update);
          else if (operation === 'createMany') payloads.push(...asList(entry.data));
          else if (operation === 'update' || operation === 'updateMany') payloads.push(entry, entry.data);
        }
      }
      for (const payload of payloads) {
        if (touches(target, payload)) return target;
        const deeper = nestedWrite(target, payload);
        if (deeper) return deeper;
      }
    }
  }
  return null;
}

async function sealRow(model: string, id: string | null, data: Dict): Promise<Dict> {
  const sealed: Dict = { ...data };
  for (const field of SENSITIVE_FIELDS[model]) {
    const text = writtenText(data[field]);
    if (text === null) continue;
    const plain = withoutPrefix(text);
    sealed[field] = id && plain ? await sealValue(model, field, id, plain) : plain;
  }
  return sealed;
}

/** id sorteado aqui: precisa existir antes de cifrar */
async function sealNew(model: string, data: unknown, enabled: boolean): Promise<unknown> {
  if (!isDict(data) || !touches(model, data)) return data;
  if (!enabled) return sealRow(model, null, data);
  const id = typeof data.id === 'string' ? data.id : randomUUID();
  return { ...(await sealRow(model, id, data)), id };
}

const delegateOf = (client: unknown, model: string) => (client as Dict)[model.charAt(0).toLowerCase() + model.slice(1)];

async function sealArgs(client: unknown, model: string, operation: string, args: Dict): Promise<Dict> {
  const nested = nestedWrite(model, operation === 'upsert' ? [args.create, args.update] : args.data);
  const direct = operation === 'upsert' ? [args.create, args.update] : asList(args.data);
  if (!nested && !direct.some((data) => touches(model, data))) return args;

  const enabled = await isWriteEnabled(client);
  if (nested && enabled) {
    throw new FieldCipherUsageError(`RG, nome da mãe e renda (${nested}) não podem ser gravados por dentro de ${model}: grave ${nested} direto`);
  }

  if (operation === 'create') return { ...args, data: await sealNew(model, args.data, enabled) };
  if (operation === 'createMany' || operation === 'createManyAndReturn') {
    const rows = await Promise.all(asList(args.data).map((data) => sealNew(model, data, enabled)));
    return { ...args, data: Array.isArray(args.data) ? rows : rows[0] };
  }

  const changes = operation === 'upsert' ? args.update : args.data;
  let id: string | null = null;
  if (enabled && touches(model, changes)) {
    if (operation !== 'update' && operation !== 'upsert') {
      throw new FieldCipherUsageError(`${model}: RG, nome da mãe e renda não podem ser gravados com ${operation}; grave um cadastro por vez`);
    }
    id = typeof args.where?.id === 'string' ? args.where.id : null;
    if (!id) {
      const found = await delegateOf(client, model).findUnique({ where: args.where, select: { id: true } });
      id = found?.id ?? null;
    }
    // update: sem o id não há como cifrar. upsert: o registro não existe, vale o create
    if (!id && operation === 'update') {
      throw new FieldCipherUsageError(`${model}: para gravar RG, nome da mãe ou renda, informe o id do cadastro`);
    }
  }
  const sealedChanges = touches(model, changes) ? await sealRow(model, id, changes) : changes;
  return operation === 'upsert'
    ? { ...args, update: sealedChanges, create: await sealNew(model, args.create, enabled) }
    : { ...args, data: sealedChanges };
}

// ------------------------------------------------------------------ extensão

const WRITES = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'updateManyAndReturn', 'upsert']);
const ONE_ROW = new Set(['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow']);
const NO_ROWS = new Set(['count', 'aggregate', 'groupBy', 'createMany', 'updateMany', 'deleteMany']);

async function run(client: unknown, model: string, operation: string, args: Dict, query: (args: any) => Promise<any>): Promise<any> {
  assertUsage(model, args);
  const read = NO_ROWS.has(operation) ? null : planRead(model, args);
  let next = read?.args ?? args;
  if (WRITES.has(operation)) next = await sealArgs(client, model, operation, next);

  const result = await query(next);
  if (read) {
    const pending: Promise<void>[] = [];
    openRows(read.plan, result, ONE_ROW.has(operation) && !tolerant.getStore(), pending);
    if (pending.length) await Promise.all(pending);
  }
  return result;
}

/** O que não passa perto de Citizen/Person sai na primeira checagem */
function isUnrelated(model: string, operation: string, args: Dict): boolean {
  if (SENSITIVE_FIELDS[model] || args.select || args.include || args.where || args.orderBy) return false;
  return !WRITES.has(operation);
}

export const citizenFieldCipherExtension = Prisma.defineExtension((client) =>
  client.$extends({
    name: 'citizen-field-cipher',
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          const input = (args || {}) as Dict;
          if (isUnrelated(model, operation, input)) return query(args);
          return run(client, model, operation, input, query as any);
        },
      },
    },
  })
);
