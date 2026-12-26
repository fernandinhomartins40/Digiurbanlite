/**
 * Cifra de RG, nome da mãe e renda pela extensão do Prisma. O banco é a última
 * camada da cadeia, simulada em memória; as extensões são as de verdade.
 */

process.env.JWT_SECRET = 'segredo-de-teste';

const secrets = new Map<string, any>();
const secretReads = jest.fn();
jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    platformSecret: {
      findUnique: async ({ where }: any) => {
        secretReads();
        return secrets.get(where.key) || null;
      },
      create: async ({ data }: any) => secrets.set(data.key, data),
    },
    citizenDataCard: { count: async () => 0 },
    $queryRaw: async () => [{ found: false }],
  },
}));

import * as fs from 'fs';
import * as path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { tenantExtension } from '../../src/lib/prisma-tenant-extension';
import { runAsTenant } from '../../src/lib/tenant-context';
import { isSealed } from '../../src/services/citizen-cards/card-crypto';
import { citizenFieldCipherExtension, tolerateUnreadable } from '../../src/services/citizen-field-crypto/extension';
import { isSealedValue, keepUnreadable, sealValue, unreadableFields } from '../../src/services/citizen-field-crypto/fields';
import { forgetOptions } from '../../src/services/citizen-field-crypto/options';

/** O que chegou ao "banco" e o que ele responde */
const calls: Array<{ model: string; operation: string; args: any }> = [];
let reply: (call: { model: string; operation: string; args: any }) => any;
let writeOn = false;

const fakeDatabase = Prisma.defineExtension({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }: any) {
        // o tenant troca findUnique por findFirst: deixa passar para testar essa troca
        if (operation === 'findUnique' && model === 'Citizen') return query(args);
        calls.push({ model, operation, args });
        return reply({ model, operation, args });
      },
    },
  },
});
/** Consultas que a própria extensão faz (vão ao cliente da camada de baixo) */
const optionReads = jest.fn();
let idOf: { id: string } | null = null;
const underneath = Prisma.defineExtension({
  query: {
    privacyRetentionSettings: { findUnique: async () => (optionReads(), { fieldCipherWrite: writeOn }) as any },
    person: { findUnique: async () => idOf as any },
  },
});
const db = new PrismaClient({ datasources: { db: { url: 'postgresql://x:x@127.0.0.1:1/x' } } })
  .$extends(underneath)
  .$extends(citizenFieldCipherExtension)
  .$extends(fakeDatabase)
  .$extends(tenantExtension) as unknown as PrismaClient;

const last = () => calls[calls.length - 1];
const ANA = { rg: '12.345.678-9', motherName: 'Maria de Teste', familyIncome: 'Até 1 salário mínimo' };
const sealedAna = async (id = 'ana') => ({
  id,
  name: 'Ana',
  rg: await sealValue('Citizen', 'rg', id, ANA.rg),
  motherName: await sealValue('Citizen', 'motherName', id, ANA.motherName),
  familyIncome: await sealValue('Citizen', 'familyIncome', id, ANA.familyIncome),
});

beforeEach(() => {
  calls.length = 0;
  writeOn = false;
  forgetOptions();
  secretReads.mockClear();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  reply = () => {
    throw new Error('resposta não preparada');
  };
});

describe('desligada e sem nada cifrado: tudo como antes', () => {
  it('grava e lê texto comum, sem carregar a chave', async () => {
    reply = ({ args }) => ({ id: 'ana', ...args.data });
    await expect(db.citizen.update({ where: { id: 'ana' }, data: ANA })).resolves.toMatchObject(ANA);
    expect(last().args).toEqual({ where: { id: 'ana' }, data: ANA });
    reply = () => [{ id: 'ana', ...ANA, tenantId: null }];
    await expect(db.citizen.findMany({ where: { name: 'Ana' } })).resolves.toEqual([{ id: 'ana', ...ANA, tenantId: null }]);
    expect(secretReads).not.toHaveBeenCalled();
  });

  it('create não ganha id nem muda os dados', async () => {
    reply = ({ args }) => args.data;
    await db.person.create({ data: { name: 'Ana', rg: '1' } });
    expect(last().args).toEqual({ data: { name: 'Ana', rg: '1' } });
  });

  it('gravação que não cita os campos nem consulta a opção', async () => {
    optionReads.mockClear();
    reply = () => ({ id: 'ana', rg: null });
    await db.citizen.update({ where: { id: 'ana' }, data: { phone: '1', rg: null } });
    expect(optionReads).not.toHaveBeenCalled();
    expect(last().args.data).toEqual({ phone: '1', rg: null });
  });

  it('opção que não pôde ser lida não impede o cadastro: texto comum, e a leitura não passa pela transação', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    optionReads.mockImplementationOnce(() => {
      throw new Error('banco ocupado');
    });
    reply = ({ args }) => ({ id: 'ana', ...args.data });
    await expect(db.citizen.update({ where: { id: 'ana' }, data: ANA })).resolves.toMatchObject(ANA);
    expect(last().args.data).toEqual(ANA);
    // a consulta foi ao cliente de baixo, não ao que recebeu a gravação
    expect(calls.map((call) => call.model)).toEqual(['Citizen']);
  });

  it('o prefixo digitado por alguém não vira cifra falsa', async () => {
    reply = ({ args }) => ({ id: 'ana', ...args.data });
    await db.citizen.update({ where: { id: 'ana' }, data: { rg: 'f1:f1:123' } });
    expect(last().args.data.rg).toBe('123');
  });
});

describe('leitura dos dois formatos', () => {
  it('registro inteiro, lista misturada e nulos', async () => {
    const sealed = await sealedAna();
    reply = () => [sealed, { id: 'bia', ...ANA, rg: null }];
    const rows = await db.citizen.findMany();
    expect(rows[0]).toMatchObject(ANA);
    expect(rows[1]).toMatchObject({ ...ANA, rg: null });
  });

  it('aninhada em vários níveis, e só nas relações: customData e User.rg não são tocados', async () => {
    const sealed = await sealedAna();
    const custom = { rg: 'f1:nada', motherName: 'x' };
    reply = () => ({ id: 'p', customData: custom, assignedUser: { rg: 'f1:servidor' }, citizen: { ...sealed }, citizenLinks: [{ linkedCitizen: { id: 'ana', rg: sealed.rg } }] });
    const row: any = await db.protocolSimplified.findFirst({
      include: { citizen: true, assignedUser: true, citizenLinks: { include: { linkedCitizen: { select: { id: true, rg: true } } } } },
    } as any);
    expect(row.citizen).toMatchObject(ANA);
    expect(row.citizenLinks[0].linkedCitizen.rg).toBe(ANA.rg);
    expect(row.customData).toEqual({ rg: 'f1:nada', motherName: 'x' });
    expect(row.assignedUser.rg).toBe('f1:servidor');
  });

  it('select sem id: o id entra na consulta, sai da resposta e o select original não muda', async () => {
    const sealed = await sealedAna();
    const select = { name: true, rg: true } as const;
    reply = () => ({ id: 'ana', name: 'Ana', rg: sealed.rg });
    await expect(db.citizen.findFirst({ select })).resolves.toEqual({ name: 'Ana', rg: ANA.rg });
    expect(last().args.select).toEqual({ name: true, rg: true, id: true });
    expect(select).toEqual({ name: true, rg: true });
  });

  it('findUnique, que a extensão de município troca por findFirst', async () => {
    const sealed = await sealedAna();
    reply = () => ({ ...sealed });
    await expect(runAsTenant('t1', async () => db.citizen.findUnique({ where: { id: 'ana' } }))).resolves.toMatchObject(ANA);
    reply = () => ({ id: 'ana', rg: sealed.rg });
    await expect(runAsTenant('t1', async () => db.citizen.findUnique({ where: { id: 'ana' }, select: { rg: true } }))).resolves.toEqual({ rg: ANA.rg });
    expect(last().operation).toBe('findFirst');
  });

  it('em lib/prisma.ts a cifra vem antes da extensão de município', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/lib/prisma.ts'), 'utf8');
    const cipher = source.indexOf('.$extends(citizenFieldCipherExtension)');
    expect(cipher).toBeGreaterThan(0);
    expect(cipher).toBeLessThan(source.indexOf('.$extends(tenantExtension)'));
  });
});

describe('valor que não abre', () => {
  const stolen = async () => ({ ...(await sealedAna('ana')), id: 'bia' });

  it('registro inteiro e lista: undefined, reconhecível; nada de texto cifrado para fora', async () => {
    const row = await stolen();
    reply = () => ({ ...row });
    const read: any = await db.citizen.findFirst();
    expect(read.rg).toBeUndefined();
    expect(unreadableFields(read)).toEqual(['rg', 'motherName', 'familyIncome']);
    expect(unreadableFields({ id: 'x', rg: null, motherName: 'M' })).toEqual([]);
    reply = () => [{ ...row }];
    await expect(db.citizen.findMany({ select: { id: true, rg: true } })).resolves.toMatchObject([{ id: 'bia', rg: undefined }]);
  });

  it('um registro com o campo citado no select: erro (a proteção da IA não segue sem o valor)', async () => {
    const row = await stolen();
    reply = () => ({ citizen: { ...row } });
    await expect(db.protocolSimplified.findFirst({ select: { citizen: { select: { rg: true } } } })).rejects.toMatchObject({ name: 'SealedContentError' });
  });

  it('tela com tolerateUnreadable: o campo vem undefined, e só dentro dela', async () => {
    const { id, rg } = await stolen();
    reply = () => ({ citizen: { id, rg } });
    const read = () => db.protocolSimplified.findFirst({ select: { citizen: { select: { rg: true } } } });
    await expect(tolerateUnreadable(read)).resolves.toEqual({ citizen: { rg: undefined } });
    await expect(read()).rejects.toMatchObject({ name: 'SealedContentError' });
  });

  it('gravar por cima: vazio não apaga o ilegível; valor novo entra se o estragado é só aquele', async () => {
    const changes: Record<string, unknown> = { rg: '', motherName: null, familyIncome: 'Sem renda', phone: '' };
    await keepUnreadable({ id: 'ana', rg: undefined, motherName: undefined, familyIncome: undefined } as any, changes);
    expect(changes).toEqual({ familyIncome: 'Sem renda', phone: '' });
    const readable = { rg: '' };
    await keepUnreadable({ id: 'ana', rg: '1' } as any, readable);
    expect(readable).toEqual({ rg: '' });
  });
});

describe('gravação ligada', () => {
  beforeEach(() => {
    writeOn = true;
    reply = ({ args }) => ({ ...args.create, id: args.where?.id ?? args.data?.id, ...(args.data || args.update) });
  });

  it('update e create: cifrado no banco, texto comum para quem gravou; null e vazio ficam', async () => {
    await expect(db.citizen.update({ where: { id: 'ana' }, data: { ...ANA, occupation: 'x' } })).resolves.toMatchObject(ANA);
    for (const field of ['rg', 'motherName', 'familyIncome']) expect(isSealed(last().args.data[field])).toBe(true);
    expect(last().args.data.occupation).toBe('x');
    const input = { cpf: '1', name: 'Ana', email: '', password: 'x', rg: '9', motherName: null, familyIncome: '' };
    await expect(db.citizen.create({ data: input })).resolves.toMatchObject({ rg: '9' });
    expect(last().args.data).toMatchObject({ id: expect.any(String), motherName: null, familyIncome: '' });
    expect(input).not.toHaveProperty('id');
  });

  it('createMany, upsert e { set }', async () => {
    await db.person.createMany({ data: [{ name: 'A', rg: '1' }, { name: 'B' }] });
    expect(isSealed(last().args.data[0].rg)).toBe(true);
    expect(last().args.data[1]).toEqual({ name: 'B' });
    await db.person.upsert({ where: { id: 'p' }, create: { name: 'A', rg: '1' }, update: { rg: { set: '2' } } });
    expect(isSealed(last().args.create.rg) && isSealed(last().args.update.rg)).toBe(true);
  });

  it('update por outra chave descobre o id; sem cadastro, erro claro', async () => {
    idOf = { id: 'ana' };
    reply = () => ({ id: 'ana' });
    await db.person.update({ where: { cpf: '1' }, data: { rg: '7' } });
    const stored = last().args.data.rg;
    reply = () => ({ id: 'ana', rg: stored });
    await expect(db.person.findFirst()).resolves.toMatchObject({ rg: '7' });
    idOf = null;
    await expect(db.person.update({ where: { cpf: '1' }, data: { rg: '7' } })).rejects.toThrow('informe o id');
  });

  it('updateMany e gravação aninhada recusam valor, mas aceitam apagar', async () => {
    reply = () => ({ count: 1 });
    await expect(db.citizen.updateMany({ data: { rg: '1' } })).rejects.toThrow('um cadastro por vez');
    await expect(db.citizen.updateMany({ data: { rg: null } })).resolves.toEqual({ count: 1 });
    const nested = (rg: string | null) => db.protocolSimplified.update({ where: { id: 'p' }, data: { citizen: { update: { rg } } } });
    await expect(nested('1')).rejects.toThrow('grave Citizen direto');
    await expect(nested(null)).resolves.toBeDefined();
  });

  it('o tamanho guardado não revela a faixa de renda', async () => {
    const [short, long] = await Promise.all(['Sem renda', 'Mais de 10 salários mínimos'].map((value) => sealValue('Citizen', 'familyIncome', 'ana', value)));
    expect(short.length).toBe(long.length);
  });
});

describe('busca e ordem pelo conteúdo', () => {
  it('são recusadas em qualquer nível; saber se está vazio continua valendo', async () => {
    reply = () => [];
    await expect(db.citizen.findMany({ where: { OR: [{ rg: '1' }] } })).rejects.toThrow('não serve para busca');
    await expect(db.citizen.findMany({ orderBy: { motherName: 'asc' } })).rejects.toThrow('não serve para busca');
    await expect(db.protocolSimplified.findMany({ where: { citizen: { is: { rg: { contains: '1' } } } } })).rejects.toThrow('não serve para busca');
    await expect(db.citizen.groupBy({ by: ['familyIncome'] } as any)).rejects.toThrow('não serve para agrupar');
    await expect(db.citizen.findMany({ where: { rg: { not: null }, motherName: null } })).resolves.toEqual([]);
  });
});

it('o prefixo é o mesmo das fichas', async () => {
  const sealed = await sealValue('Person', 'rg', 'p', '1');
  expect(isSealedValue(sealed) && isSealed(sealed)).toBe(true);
});
