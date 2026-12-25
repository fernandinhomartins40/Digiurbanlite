/**
 * Fichas do cidadão: cifra presa ao dono, chave criada uma vez só, isolamento
 * por cidadão e município, limite, uso sem conteúdo. Banco simulado em memória.
 */

process.env.JWT_SECRET = 'segredo-de-teste';

const db = {
  secrets: new Map<string, { key: string; valueEnc: string }>(),
  cards: [] as any[],
  audits: [] as any[],
  services: [] as any[],
  protocols: [] as any[],
  sealedFields: false,
};

/** Só o que o serviço usa: igualdade e { in } */
const matches = (row: any, where: any) =>
  Object.entries(where).every(([key, value]: [string, any]) => (value && typeof value === 'object' && 'in' in value ? value.in.includes(row[key]) : row[key] === value));

const citizenDataCard = {
  count: async ({ where }: any = {}) => db.cards.filter((row) => matches(row, where || {})).length,
  findMany: async ({ where }: any) => db.cards.filter((row) => matches(row, where)).map((row) => ({ ...row })),
  findFirst: async ({ where }: any) => {
    const row = db.cards.find((item) => matches(item, where));
    return row ? { ...row } : null;
  },
  create: async ({ data }: any) => {
    const now = new Date();
    const row = { confirmedAt: now, createdAt: now, updatedAt: now, ...data };
    db.cards.push(row);
    return { ...row };
  },
  updateMany: async ({ where, data }: any) => {
    const rows = db.cards.filter((row) => matches(row, where));
    rows.forEach((row) => Object.assign(row, data));
    return { count: rows.length };
  },
  deleteMany: async ({ where }: any) => {
    const before = db.cards.length;
    db.cards = db.cards.filter((row) => !matches(row, where));
    return { count: before - db.cards.length };
  },
};
const executeRaw = jest.fn().mockResolvedValue(1);

jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    platformSecret: {
      findUnique: async ({ where }: any) => db.secrets.get(where.key) || null,
      create: async ({ data }: any) => {
        await new Promise((resolve) => setImmediate(resolve));
        if (db.secrets.has(data.key)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        db.secrets.set(data.key, data);
        return data;
      },
    },
    get citizenDataCard() {
      return citizenDataCard;
    },
    serviceSimplified: { findFirst: async ({ where }: any) => db.services.find((row) => matches(row, where)) || null },
    protocolSimplified: { findFirst: async ({ where }: any) => db.protocols.find((row) => matches(row, where)) || null },
    familyComposition: { findFirst: async () => null },
    auditLog: {
      create: async ({ data }: any) => db.audits.push({ createdAt: new Date(), ...data }),
      findMany: async ({ where }: any) => db.audits.filter((row) => matches(row, where)),
      findFirst: async ({ where: { AND, ...where } }: any) =>
        db.audits.find((row) => matches(row, where) && AND.every((item: any) => row.details[item.details.path[0]] === item.details.equals)) || null,
    },
    // campos do cadastro já cifrados com a mesma chave (services/citizen-field-crypto)
    $queryRaw: async () => [{ found: db.sealedFields }],
    $transaction: async (fn: any) => fn({ citizenDataCard, $executeRaw: (...args: any[]) => executeRaw(...args) }),
  },
}));

import { runAsTenant } from '../../src/lib/tenant-context';
import { CardKeyError, CARDS_KEY_NAME, openField, sealField, SealedContentError } from '../../src/services/citizen-cards/card-crypto';
import * as service from '../../src/services/citizen-cards/citizen-cards.service';

const inTown = <T>(tenant: string, fn: () => Promise<T>) => runAsTenant(tenant, async () => fn());
const CAR = { placa: 'abc-1d23', marcaModelo: 'Fiat Uno' };
const newCar = (citizenId = 'ana', tenant = 'cidade-a') => inTown(tenant, () => service.createCard(citizenId, { kind: 'VEICULO', data: CAR }));

beforeEach(() => {
  db.cards = [];
  db.audits = [];
  db.services = [
    { id: 's-taxi', isActive: true, name: 'Credenciamento de Táxi', moduleType: 'TAXI', formSchema: { properties: { placa: { type: 'string', title: 'Placa do Veículo' } } } },
    { id: 's-denuncia', isActive: true, name: 'Denúncia de Veículo Abandonado', moduleType: null, formSchema: { properties: { placa: { type: 'string', title: 'Placa do Veículo' } } } },
  ];
  db.protocols = [
    { id: 'p1', number: '2026-000001', citizenId: 'ana', serviceId: 's-taxi', service: db.services[0] },
    { id: 'p2', number: '2026-000002', citizenId: 'bia', serviceId: 's-taxi', service: db.services[0] },
  ];
});

describe('cifra', () => {
  it('abre só com o mesmo dono e não repete o texto cifrado', async () => {
    const one = await sealField('segredo', ['x', 't1', 'ana']);
    const two = await sealField('segredo', ['x', 't1', 'ana']);
    expect(one).not.toBe(two);
    expect(one).not.toContain('segredo');
    await expect(openField(one, ['x', 't1', 'ana'])).resolves.toBe('segredo');
    await expect(openField(one, ['x', 't1', 'bia'])).rejects.toBeInstanceOf(SealedContentError);
    await expect(openField(one, ['x', 't1a', 'na'])).rejects.toBeInstanceOf(SealedContentError);
  });

  it('conteúdo alterado ou sem cifra não abre', async () => {
    const sealed = await sealField('segredo', ['x']);
    const raw = Buffer.from(sealed.slice(3), 'base64');
    raw[raw.length - 1] ^= 1;
    await expect(openField('f1:' + raw.toString('base64'), ['x'])).rejects.toBeInstanceOf(SealedContentError);
    await expect(openField('segredo', ['x'])).rejects.toBeInstanceOf(SealedContentError);
    await expect(sealField('segredo', ['x', ''])).rejects.toThrow('Cifra sem dono');
  });
});

describe('chave', () => {
  const freshProcess = () => {
    let mod: any;
    jest.isolateModules(() => {
      mod = require('../../src/services/citizen-cards/card-crypto');
    });
    return mod;
  };
  let saved: any;
  beforeEach(async () => {
    await sealField('x', ['x']);
    saved = db.secrets.get(CARDS_KEY_NAME);
  });
  afterEach(() => {
    db.secrets.set(CARDS_KEY_NAME, saved);
  });

  it('dois processos começando juntos ficam com a mesma chave', async () => {
    db.secrets.clear();
    const [a, b] = [freshProcess(), freshProcess()];
    const [one, two] = await Promise.all([a.sealField('um', ['x']), b.sealField('dois', ['x'])]);
    await expect(b.openField(one, ['x'])).resolves.toBe('um');
    await expect(a.openField(two, ['x'])).resolves.toBe('dois');
  });

  it('chave que não abre dá erro claro e não é trocada', async () => {
    const broken = { key: CARDS_KEY_NAME, valueEnc: 'v1:' + Buffer.alloc(60, 7).toString('base64') };
    db.secrets.set(CARDS_KEY_NAME, broken);
    await expect(freshProcess().sealField('um', ['x'])).rejects.toMatchObject({ name: 'CardKeyError', statusCode: 503 });
    expect(db.secrets.get(CARDS_KEY_NAME)).toBe(broken);
  });

  it('chave sumida com fichas guardadas: erro, sem criar outra', async () => {
    await newCar();
    db.secrets.clear();
    await expect(freshProcess().sealField('um', ['x'])).rejects.toMatchObject({ name: 'CardKeyError' });
    expect(db.secrets.size).toBe(0);
    expect(CardKeyError).toBeDefined();
  });

  it('chave sumida com campos do cadastro cifrados, sem ficha nenhuma: erro, sem criar outra', async () => {
    db.secrets.clear();
    db.sealedFields = true;
    await expect(freshProcess().sealField('um', ['x'])).rejects.toMatchObject({ name: 'CardKeyError' });
    db.sealedFields = false;
    expect(db.secrets.size).toBe(0);
  });
});

describe('fichas', () => {
  it('o banco só guarda conteúdo cifrado', async () => {
    const card = await newCar();
    expect(card.data).toEqual({ placa: 'ABC1D23', marcaModelo: 'Fiat Uno' });
    const stored = JSON.stringify(db.cards[0]);
    expect(stored).not.toMatch(/ABC1D23|Fiat/i);
    expect(db.cards[0]).toMatchObject({ tenantId: 'cidade-a', citizenId: 'ana', source: 'CITIZEN' });
  });

  it('outro cidadão e outro município não alcançam a ficha', async () => {
    const { id } = await newCar();
    for (const [tenant, citizen] of [['cidade-a', 'bia'], ['cidade-b', 'ana']]) {
      await expect(inTown(tenant, () => service.listCards(citizen))).resolves.toEqual([]);
      await expect(inTown(tenant, () => service.updateCard(citizen, id, { label: 'X' }))).rejects.toMatchObject({ statusCode: 404 });
      await expect(inTown(tenant, () => service.confirmCard(citizen, id))).rejects.toMatchObject({ statusCode: 404 });
      await expect(inTown(tenant, () => service.deleteCard(citizen, id))).rejects.toMatchObject({ statusCode: 404 });
      await expect(inTown(tenant, () => service.recordCardUse({ citizenId: citizen, cardId: id, protocolId: 'p1' }))).rejects.toMatchObject({ statusCode: 404 });
    }
    expect(db.cards).toHaveLength(1);
  });

  it('linha copiada para outro cidadão não abre, e as outras fichas continuam', async () => {
    const silence = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await newCar('ana');
    await newCar('bia');
    db.cards.push({ ...db.cards[0], id: 'copia', citizenId: 'bia' });
    const cards = await inTown('cidade-a', () => service.listCards('bia'));
    expect(cards.map((card) => card.data)).toEqual([{ placa: 'ABC1D23', marcaModelo: 'Fiat Uno' }, null]);
    silence.mockRestore();
  });

  it('sem dono na sessão, nada é consultado', async () => {
    await newCar();
    await expect(inTown('cidade-a', () => service.listCards(undefined as any))).rejects.toMatchObject({ statusCode: 403 });
  });

  it('limite de 10 por tipo', async () => {
    for (let i = 0; i < 10; i++) await newCar();
    await expect(newCar()).rejects.toMatchObject({ statusCode: 409 });
    await expect(inTown('cidade-a', () => service.createCard('ana', { kind: 'IMOVEL', data: { endereco: 'Rua A, 1' } }))).resolves.toBeDefined();
    expect(executeRaw).toHaveBeenCalled();
  });

  it('mais de 12 meses sem confirmar: pede confirmação; confirmar ou editar renova', async () => {
    expect(service.needsConfirmation(new Date('2025-12-24T12:00:00Z'), new Date('2026-12-25T12:00:00Z'))).toBe(true);
    expect(service.needsConfirmation(new Date('2025-12-26T12:00:00Z'), new Date('2026-12-25T12:00:00Z'))).toBe(false);
    const { id } = await newCar();
    db.cards[0].confirmedAt = new Date('2020-01-01');
    const options = await inTown('cidade-a', () => service.cardOptionsForService('ana', 's-taxi'));
    expect(options.options[0].card.needsConfirmation).toBe(true);
    expect(options.options[0].suggestions).toEqual([{ fieldId: 'placa', value: 'ABC1D23', origin: 'CARD', confidence: 'LOW' }]);
    await expect(inTown('cidade-a', () => service.confirmCard('ana', id))).resolves.toMatchObject({ needsConfirmation: false });
    db.cards[0].confirmedAt = new Date('2020-01-01');
    await expect(inTown('cidade-a', () => service.updateCard('ana', id, { label: 'Carro' }))).resolves.toMatchObject({ needsConfirmation: true, label: 'Carro' });
    await expect(inTown('cidade-a', () => service.updateCard('ana', id, { data: { placa: 'XYZ9A88' } }))).resolves.toMatchObject({
      needsConfirmation: false,
      data: { placa: 'XYZ9A88' },
    });
  });

  it('denúncia não oferece, não propõe guardar e não grava ficha', async () => {
    await newCar();
    await inTown('cidade-a', async () => {
      await expect(service.cardOptionsForService('ana', 's-denuncia')).resolves.toEqual({ kinds: [], options: [] });
      await expect(service.cardDraftsForService('ana', 's-denuncia', { placa: 'XYZ9A88' })).resolves.toEqual([]);
      await expect(service.createCard('ana', { kind: 'VEICULO', data: CAR, serviceId: 's-denuncia' })).rejects.toMatchObject({ statusCode: 400 });
    });
    expect(db.cards).toHaveLength(1);
  });

  it('só propõe guardar o que a pessoa ainda não tem', async () => {
    await newCar();
    await inTown('cidade-a', async () => {
      await expect(service.cardDraftsForService('ana', 's-taxi', { placa: 'ABC-1D23' })).resolves.toEqual([]);
      await expect(service.cardDraftsForService('ana', 's-taxi', { placa: 'XYZ9A88' })).resolves.toEqual([
        { kind: 'VEICULO', label: 'Meu veículo', data: { placa: 'XYZ9A88' } },
      ]);
    });
  });

  it('uso registrado uma vez, sem conteúdo, e só em pedido da própria pessoa', async () => {
    const { id } = await newCar();
    await inTown('cidade-a', async () => {
      await service.recordCardUse({ citizenId: 'ana', cardId: id, protocolId: 'p1' });
      await service.recordCardUse({ citizenId: 'ana', cardId: id, protocolId: 'p1' });
      await expect(service.recordCardUse({ citizenId: 'ana', cardId: id, protocolId: 'p2' })).rejects.toMatchObject({ statusCode: 404 });
      expect(db.audits).toHaveLength(1);
      expect(db.audits[0].action).toBe('CITIZEN_CARD_USED');
      expect(JSON.stringify(db.audits)).not.toMatch(/ABC1D23|Fiat/i);
      const [card] = await service.listCardsWithUses('ana');
      expect(card.uses).toEqual([{ usedAt: expect.any(Date), serviceName: 'Credenciamento de Táxi', protocolNumber: '2026-000001', channel: 'PORTAL' }]);
    });
  });
});
