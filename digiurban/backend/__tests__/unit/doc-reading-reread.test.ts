/** Leitura feita com regras antigas é refeita aos poucos, uma vez só. Dados fictícios, motor de mentira. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';

const readings = new Map<string, any>();
const citizenDocs = new Map<string, any>();
const matches = (row: any, where: any): boolean =>
  (!where.status || row.status === where.status)
  && (!where.rulesVersion || row.rulesVersion < where.rulesVersion.lt)
  && (!where.id || where.id.in.includes(row.id))
  && (!where.documentId || where.documentId.in.includes(row.documentId));
const db: any = {
  docScannerSettings: { upsert: async () => ({ readingEnabled: true }) },
  citizenDocument: {
    findMany: async ({ where }: any) => (where.id ? where.id.in.map((id: string) => citizenDocs.get(id)).filter(Boolean) : [...citizenDocs.values()].filter((doc) => doc.recent)),
  },
  protocolDocument: { findMany: async () => [] },
  documentReading: {
    findFirst: async ({ where }: any) => [...readings.values()].find((row) => matches(row, where)) ?? null,
    findMany: async ({ where, take }: any) => [...readings.values()].filter((row) => matches(row, where)).slice(0, take),
    updateMany: async ({ where, data }: any) => { for (const row of readings.values()) if (matches(row, where)) Object.assign(row, data); return {}; },
    upsert: async ({ where, create, update }: any) => {
      const id = where.source_documentId.documentId;
      const row = readings.get(id);
      readings.set(id, row ? Object.assign(row, update) : { id: `r-${id}`, rulesVersion: 1, ...create });
    },
  },
};
jest.mock('../../src/lib/prisma', () => ({ get prisma() { return db; } }));
jest.mock('../../src/lib/tenant-iterator', () => ({
  forEachActiveTenant: async (_label: string, fn: any) => {
    try { await fn({ id: 'cidade-teste' }); } catch { /* o iterador real registra e segue */ }
  },
}));

import { runDocReadingSweep } from '../../src/services/doc-reading/doc-reading.service';
import { READING_RULES_VERSION } from '../../src/services/doc-reading/rules';

const CNH = ['CARTEIRA NACIONAL DE HABILITACAO', 'NOME JOANA PRATES LIMA', 'CPF 529.982.247-25', '01/02/1980'];
let photo = '';
let engineCalls = 0;
let engineUp = true;

const addOld = (id: string, over: any = {}) => {
  citizenDocs.set(id, { id, filePath: photo, mimeType: 'image/jpeg', documentType: 'IDENTIDADE', citizen: { name: 'Joana Prates Lima', cpf: '52998224725', birthDate: new Date('1980-02-01T00:00:00Z') } });
  readings.set(id, { id: `r-${id}`, source: 'CITIZEN_DOCUMENT', documentId: id, fileKey: photo, status: 'DONE', rulesVersion: 1, detectedKind: 'CNH', expectedKind: 'RG', kindMatches: false, ...over });
};

beforeAll(async () => {
  photo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'leitura-')), 'cnh.jpg');
  await sharp({ create: { width: 40, height: 30, channels: 3, background: '#fff' } }).jpeg().toFile(photo);
});
afterAll(() => fs.rmSync(path.dirname(photo), { recursive: true, force: true }));
beforeEach(() => {
  readings.clear();
  citizenDocs.clear();
  engineCalls = 0;
  engineUp = true;
  (global as any).fetch = async () => {
    engineCalls += 1;
    if (!engineUp) throw new Error('fora do ar');
    return { ok: true, status: 200, json: async () => ({ lines: CNH.map((text) => ({ text, score: 0.9 })), codes: [], ms: 5 }) };
  };
});

it('a CNH acusada como documento errado é lida de novo e passa a servir como identidade', async () => {
  addOld('a');
  expect(await runDocReadingSweep({ reread: true })).toEqual({ read: 0, reread: 1, skipped: false });
  expect(readings.get('a')).toMatchObject({ detectedKind: 'CNH', kindMatches: true, nameMatch: 'MATCH', cpfMatch: 'MATCH', rulesVersion: READING_RULES_VERSION });
});

it('rodar de novo não repete nada', async () => {
  addOld('a');
  await runDocReadingSweep({ reread: true });
  expect((await runDocReadingSweep({ reread: true })).reread).toBe(0);
  expect(engineCalls).toBe(1);
});

it('vai aos poucos: até 10 por volta, até acabar', async () => {
  for (let i = 0; i < 23; i += 1) addOld(`d${i}`);
  const rounds: number[] = [];
  for (let i = 0; i < 4; i += 1) rounds.push((await runDocReadingSweep({ reread: true })).reread);
  expect(rounds).toEqual([10, 10, 3, 0]);
});

it('a leitura logo depois de um envio não refaz as antigas', async () => {
  addOld('a');
  await runDocReadingSweep();
  expect(engineCalls).toBe(0);
});

it('motor fora do ar: a leitura antiga fica como está e volta para a fila', async () => {
  addOld('a');
  engineUp = false;
  await runDocReadingSweep({ reread: true });
  expect(readings.get('a')).toMatchObject({ status: 'DONE', rulesVersion: 1 });
  engineUp = true;
  expect((await runDocReadingSweep({ reread: true })).reread).toBe(1);
});

it('documento apagado sai da fila sem chamar o motor; PDF e falha não entram', async () => {
  addOld('a');
  citizenDocs.delete('a');
  addOld('pdf', { status: 'SKIPPED' });
  addOld('falhou', { status: 'FAILED' });
  expect((await runDocReadingSweep({ reread: true })).reread).toBe(0);
  expect(readings.get('a').rulesVersion).toBe(READING_RULES_VERSION);
  expect(engineCalls).toBe(0);
});

it('leitura nova já nasce com a versão atual', async () => {
  addOld('novo');
  readings.clear();
  citizenDocs.get('novo').recent = true;
  expect(await runDocReadingSweep({ reread: true })).toMatchObject({ read: 1, reread: 0 });
  expect(readings.get('novo').rulesVersion).toBe(READING_RULES_VERSION);
});
