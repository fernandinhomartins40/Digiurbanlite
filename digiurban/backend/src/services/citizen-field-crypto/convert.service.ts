/**
 * Conversão dos cadastros já gravados (RG, nome da mãe, renda) e a volta.
 *
 *  - Em lotes; cada linha é gravada só se ainda tiver o valor lido, então
 *    pode parar, continuar e conviver com quem está editando o cadastro.
 *  - SQL direto de propósito: não muda `updatedAt` de todo mundo e enxerga o
 *    que está de fato guardado (a extensão mostraria tudo aberto).
 *  - Todos os municípios, inclusive inativos e cadastros sem município.
 *  - Nada daqui registra valor, só quantidades.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { runAsPlatform } from '../../lib/tenant-context';
import { openSecret } from '../platform-secrets.service';
import { CARDS_KEY_NAME } from '../citizen-cards/card-crypto';
import { isSealedValue, openValue, sealValue, SEALED_PREFIX, SENSITIVE_FIELDS, withoutPrefix } from './fields';
import { forgetOptions } from './options';

type Direction = 'SEAL' | 'OPEN';
type Row = { id: string } & Record<string, string | null>;

const TABLES = [
  { model: 'Citizen', table: 'citizens' },
  { model: 'Person', table: 'people' },
] as const;
const BATCH = 200;
const LIKE = `${SEALED_PREFIX}%`;

export class FieldCipherError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
    this.name = 'FieldCipherError';
  }
}

/** Nomes de coluna vêm da lista fixa de SENSITIVE_FIELDS, nunca de fora */
const column = (field: string) => Prisma.raw(`"${field}"`);
const isSealedSql = (field: string) => Prisma.sql`${column(field)} LIKE ${LIKE}`;
const isPlainSql = (field: string) => Prisma.sql`(${column(field)} <> '' AND ${column(field)} NOT LIKE ${LIKE})`;
const anyOf = (model: string, test: (field: string) => Prisma.Sql) => Prisma.join(SENSITIVE_FIELDS[model].map(test), ' OR ');

export interface FieldCipherCounts {
  /** cadastros com ao menos um valor em texto comum / cifrado */
  plain: number;
  sealed: number;
}

export interface FieldCipherRun {
  direction: Direction;
  changed: number;
  failed: number;
  /** false = parou no limite de lotes e continua na próxima rodada */
  finished: boolean;
}

async function countRows(): Promise<Record<'citizens' | 'people', FieldCipherCounts>> {
  const out = {} as Record<'citizens' | 'people', FieldCipherCounts>;
  for (const { model, table } of TABLES) {
    const [row] = await prisma.$queryRaw<Array<{ plain: number; sealed: number }>>(Prisma.sql`
      SELECT COUNT(*) FILTER (WHERE ${anyOf(model, isPlainSql)})::int AS plain,
             COUNT(*) FILTER (WHERE ${anyOf(model, isSealedSql)})::int AS sealed
      FROM ${Prisma.raw(table)}`);
    out[table] = { plain: row.plain, sealed: row.sealed };
  }
  return out;
}

/** Padrão do docker-compose, público no repositório: com ele, quem copiar o banco abre a chave */
const PUBLIC_JWT_SECRET = 'digiurban-super-secret-change-in-production';

/** null = ainda não existe chave; false = existe, mas não abre com o JWT_SECRET atual */
async function isKeyReadable(): Promise<boolean | null> {
  const stored = await prisma.platformSecret.findUnique({ where: { key: CARDS_KEY_NAME }, select: { valueEnc: true } });
  if (!stored) return null;
  try {
    openSecret(stored.valueEnc);
    return true;
  } catch {
    return false;
  }
}

async function readStatus() {
  return { options: await readOptions(), counts: await countRows(), running, keyReadable: await isKeyReadable() };
}

async function readOptions() {
  return prisma.privacyRetentionSettings.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton' },
    update: {},
    select: { fieldCipherWrite: true, fieldCipherConvert: true, fieldCipherLastRunAt: true, fieldCipherLastRunSummary: true },
  });
}

export async function getFieldCipherStatus() {
  return runAsPlatform(readStatus);
}

/** Liga/desliga. Só liga a gravação se a chave cifra e abre de verdade. */
export async function setFieldCipherOptions(input: { write?: boolean; convert?: boolean }) {
  return runAsPlatform(async () => {
    const current = await readOptions();
    const write = input.write ?? current.fieldCipherWrite;
    if (input.convert && !write) throw new FieldCipherError(409, 'Ligue primeiro a proteção dos cadastros novos');
    if (write && running === 'OPEN') throw new FieldCipherError(409, 'A volta para texto comum está em andamento. Espere terminar.');
    if (write && !current.fieldCipherWrite) {
      if (process.env.JWT_SECRET === PUBLIC_JWT_SECRET) {
        throw new FieldCipherError(409, 'O servidor está usando o JWT_SECRET padrão, que é público. Peça ao responsável técnico para trocá-lo antes de ligar a proteção.');
      }
      await checkKey();
    }
    await prisma.privacyRetentionSettings.update({
      where: { id: 'singleton' },
      // sem a gravação ligada, converter não faz sentido: o próximo cadastro sairia em texto comum
      data: { fieldCipherWrite: write, fieldCipherConvert: write && (input.convert ?? current.fieldCipherConvert) },
    });
    forgetOptions();
    return readStatus();
  });
}

async function checkKey(): Promise<void> {
  const sample = await sealValue('Citizen', 'rg', 'teste', 'teste');
  if ((await openValue('Citizen', 'rg', 'teste', sample)) !== 'teste') throw new FieldCipherError(503, 'A chave não abriu o que ela mesma cifrou');
}

/** Tenta abrir tudo o que está cifrado. É a conferência a fazer antes de confiar na cópia de segurança. */
export async function verifySealed(): Promise<{ checked: number; failed: number }> {
  return runAsPlatform(async () => {
    let checked = 0;
    let failed = 0;
    for (const { model, table } of TABLES) {
      await eachBatch(model, table, isSealedSql, Infinity, async (row) => {
        for (const field of SENSITIVE_FIELDS[model]) {
          const value = row[field];
          if (!isSealedValue(value)) continue;
          checked += 1;
          await openValue(model, field, row.id, value).catch(onlyThisValue(() => (failed += 1)));
        }
      });
    }
    return { checked, failed };
  });
}

/** Um valor estragado não para a rodada; a chave com problema para (vale para todos) */
const onlyThisValue = (count: () => void) => (error: unknown) => {
  if ((error as Error)?.name !== 'SealedContentError') throw error;
  count();
  return undefined;
};

/** Percorre por id. Devolve false quando parou antes do fim: limite de lotes, ou `handle` respondeu 'STOP'. */
async function eachBatch(model: string, table: string, test: (field: string) => Prisma.Sql, maxBatches: number, handle: (row: Row) => Promise<void | 'STOP'>): Promise<boolean> {
  const columns = Prisma.join(SENSITIVE_FIELDS[model].map(column));
  let after = '';
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
      SELECT id, ${columns} FROM ${Prisma.raw(table)}
      WHERE id > ${after} AND (${anyOf(model, test)})
      ORDER BY id LIMIT ${BATCH}`);
    for (const row of rows) if ((await handle(row)) === 'STOP') return false;
    if (rows.length < BATCH) return true;
    after = rows[rows.length - 1].id;
  }
  return false;
}

let running: Direction | null = null;

async function convert(direction: Direction, maxBatches: number, shouldStop: () => Promise<boolean>): Promise<FieldCipherRun> {
  if (running) throw new FieldCipherError(409, 'Já há uma rodada em andamento');
  running = direction;
  try {
    return await runAsPlatform(async () => {
      const result: FieldCipherRun = { direction, changed: 0, failed: 0, finished: true };
      if (direction === 'SEAL') await checkKey();
      let sinceCheck = 0;
      let stopped = false;
      for (const { model, table } of TABLES) {
        const finished = await eachBatch(model, table, direction === 'SEAL' ? isPlainSql : isSealedSql, maxBatches, async (row) => {
          if ((sinceCheck += 1) >= BATCH) {
            sinceCheck = 0;
            stopped = await shouldStop();
            if (stopped) return 'STOP';
          }
          const changes: Record<string, string> = {};
          for (const field of SENSITIVE_FIELDS[model]) {
            const value = row[field];
            if (!value || isSealedValue(value) === (direction === 'SEAL')) continue;
            const next =
              direction === 'SEAL'
                ? await sealValue(model, field, row.id, withoutPrefix(value))
                : await openValue(model, field, row.id, value).catch(onlyThisValue(() => (result.failed += 1)));
            if (typeof next === 'string') changes[field] = next;
          }
          const fields = Object.keys(changes);
          if (!fields.length) return;
          result.changed += await prisma.$executeRaw(Prisma.sql`
            UPDATE ${Prisma.raw(table)}
            SET ${Prisma.join(fields.map((field) => Prisma.sql`${column(field)} = ${changes[field]}`))}
            WHERE id = ${row.id} AND ${Prisma.join(fields.map((field) => Prisma.sql`${column(field)} = ${row[field]}`), ' AND ')}`);
        });
        result.finished = result.finished && finished;
        if (stopped) break;
      }
      await prisma.privacyRetentionSettings.update({
        where: { id: 'singleton' },
        data: { fieldCipherLastRunAt: new Date(), fieldCipherLastRunSummary: { ...result } },
      });
      return result;
    });
  } finally {
    running = null;
  }
}

/** Uma rodada da rotina: só age com as DUAS opções ligadas. null = nada a fazer. */
export async function runFieldCipherConversion(maxBatches = 50): Promise<FieldCipherRun | null> {
  if (running) return null;
  const { options, counts } = await getFieldCipherStatus();
  if (!options.fieldCipherWrite || !options.fieldCipherConvert) return null;
  if (!counts.citizens.plain && !counts.people.plain) return null;
  const off = async () => !(await readOptions()).fieldCipherConvert;
  return convert('SEAL', maxBatches, off);
}

/** A volta: tudo para texto comum. Exige a gravação desligada, senão os novos voltariam cifrados. */
export async function openAllFieldCiphers(): Promise<FieldCipherRun> {
  const { options } = await getFieldCipherStatus();
  if (options.fieldCipherWrite) throw new FieldCipherError(409, 'Desligue primeiro a proteção dos cadastros novos e espere 1 minuto');
  const turnedOn = async () => (await readOptions()).fieldCipherWrite;
  return convert('OPEN', Infinity, turnedOn);
}

/** Ao subir: a chave já fica na memória, para nenhuma transação ter de buscá-la no meio */
export async function warmFieldCipherKey(): Promise<void> {
  const { options, counts } = await getFieldCipherStatus();
  if (options.fieldCipherWrite || counts.citizens.sealed || counts.people.sealed) await runAsPlatform(checkKey);
}
