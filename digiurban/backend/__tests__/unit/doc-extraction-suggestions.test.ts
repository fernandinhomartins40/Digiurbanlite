/** Do documento lido para os campos do serviço, e a rota que recebe a foto. Dados fictícios. */
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';

const mockSettings = jest.fn();
const mockService = jest.fn();
jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    docScannerSettings: { upsert: (...args: unknown[]) => mockSettings(...args) },
    serviceSimplified: { findFirst: (...args: unknown[]) => mockService(...args) },
  },
}));
jest.mock('../../src/middleware/citizen-auth', () => ({
  citizenAuthMiddleware: (req: any, res: any, next: any) => {
    const who = req.headers['x-test'];
    if (!who) return res.status(401).json({ error: 'sem sessão' });
    if (who !== 'servidor') req.citizenId = who;
    next();
  },
}));
jest.mock('../../src/middleware/admin-auth', () => ({
  adminAuthMiddleware: (req: any, res: any, next: any) => {
    if (req.headers['x-test'] !== 'servidor') return res.status(401).json({ error: 'sem sessão' });
    req.userId = 'servidor';
    next();
  },
  requirePermission: () => (_req: any, _res: any, next: any) => next(),
}));

import router from '../../src/routes/assist-document.routes';
import { DocumentExtraction, ExtractedKey } from '../../src/services/doc-reading/extract';
import { DocKind } from '../../src/services/doc-reading/rules';
import { meaningOfTitle, subjectOfDocument, suggestFromDocument } from '../../src/services/assist/document-suggestions';

const extraction = (kind: DocKind, holder: DocumentExtraction['holder'], data: Partial<Record<ExtractedKey, string>>): DocumentExtraction => ({
  kind,
  holder,
  fields: Object.fromEntries(Object.entries(data).map(([key, value]) => [key, { value, confidence: 'HIGH' }])),
});
const form = (properties: Record<string, any>) => ({ type: 'object', properties });
const picked = (input: Parameters<typeof suggestFromDocument>[0]) => Object.fromEntries(suggestFromDocument(input).map((item) => [item.fieldId, item.value]));

const rg = extraction('RG', 'PERSON', { name: 'Maria Souza', cpf: '529.982.247-25', birthDate: '1980-02-01', rg: '12.345.678-9' });
const certidao = extraction('CERTIDAO', 'CHILD', { name: 'Pedro Lima', birthDate: '2018-03-15', motherName: 'Ana Souza' });

const matricula = form({
  a: { type: 'string', title: 'Nome Completo do Aluno' },
  b: { type: 'string', title: 'Data de Nascimento do Aluno', format: 'date' },
  c: { type: 'string', title: 'CPF do Aluno (se tiver)', pattern: '^\\d{11}$', maxLength: 11 },
  d: { type: 'string', title: 'Nome do Responsável' },
  e: { type: 'string', title: 'CPF do Responsável' },
  f: { type: 'string', title: 'Nome da Mãe' },
  g: { type: 'string', title: 'Nome da Escola' },
});

describe('sugestões a partir do documento', () => {
  it('entende o dado e a pessoa do título', () => {
    expect(meaningOfTitle('CPF do Aluno (se tiver)')).toMatchObject({ key: 'cpf', subject: 'crianca' });
    expect(meaningOfTitle('Nome do Evento')).toMatchObject({ key: 'name', subject: 'evento' });
    expect(meaningOfTitle('Validade da CNH')).toMatchObject({ subject: 'validade' });
    expect(meaningOfTitle('CNPJ (se já formalizado)')).toMatchObject({ key: 'cnpj', subject: '' });
    expect(subjectOfDocument('Documento de identidade (RG, CIN ou CNH) — do responsável')).toBe('responsavel');
    expect(subjectOfDocument('Documento de identidade (RG, CIN ou CNH)')).toBe('');
    expect(subjectOfDocument('Comprovante de residência')).toBe('');
    expect(subjectOfDocument('Certidão de nascimento — da criança')).toBe('crianca');
  });

  it('documento do responsável só preenche o responsável', () => {
    expect(picked({ formSchema: matricula, extraction: rg, documentLabel: 'Documento de identidade (RG, CIN ou CNH) — do responsável' })).toEqual({
      d: 'Maria Souza',
      e: '529.982.247-25',
    });
  });

  it('sem saber de quem é o RG, um formulário com dados de outra pessoa fica vazio', () => {
    expect(picked({ formSchema: matricula, extraction: rg, documentLabel: 'Documento de identidade (RG, CIN ou CNH)' })).toEqual({});
  });

  it('certidão preenche a criança', () => {
    expect(picked({ formSchema: matricula, extraction: certidao, documentLabel: 'Certidão de nascimento' })).toEqual({ a: 'Pedro Lima', b: '2018-03-15', f: 'Ana Souza' });
  });

  it('formato do campo: só números quando ele pede, lista e sim/não ficam de fora, título repetido é dúvida', () => {
    const cnpj = extraction('CNPJ', 'COMPANY', { cnpj: '11.222.333/0001-81', legalName: 'MODELO LTDA', tradeName: 'MODELO', activity: '96.02-5-01 - Cabeleireiros' });
    const schema = form({
      cnpj: { type: 'string', title: 'CNPJ', pattern: '^\\d{14}$', minLength: 14, maxLength: 14 },
      tem: { type: 'boolean', title: 'CNPJ' },
      razao: { type: 'string', title: 'Razão Social', maxLength: 5 },
      ramo: { type: 'string', title: 'Ramo de Atividade', enum: ['Comércio'] },
      desejado: { type: 'string', title: 'Nome Fantasia Desejado' },
    });
    expect(picked({ formSchema: form({ cnpj: schema.properties.cnpj, razao: schema.properties.razao, ramo: schema.properties.ramo, desejado: schema.properties.desejado }), extraction: cnpj })).toEqual({
      cnpj: '11222333000181',
    });
    expect(picked({ formSchema: schema, extraction: cnpj })).toEqual({});
    expect(picked({ formSchema: { fields: [{ id: 'n', label: 'Data de nascimento', type: 'text' }] }, extraction: rg })).toEqual({ n: '01/02/1980' });
  });

  it('endereço da conta não vira o local da obra', () => {
    const conta = extraction('COMPROVANTE_RESIDENCIA', 'ADDRESS', { cep: '86900-000', address: 'Rua das Flores, 10' });
    const schema = form({ obra: { type: 'string', title: 'Endereço da Obra' }, solto: { type: 'string', title: 'Endereço' }, casa: { type: 'string', title: 'CEP residencial' } });
    expect(suggestFromDocument({ formSchema: schema, extraction: conta })).toEqual([
      { fieldId: 'solto', value: 'Rua das Flores, 10', origin: 'DOCUMENT', confidence: 'LOW' },
      { fieldId: 'casa', value: '86900-000', origin: 'DOCUMENT', confidence: 'HIGH' },
    ]);
    expect(picked({ formSchema: schema, extraction: conta, asksSpecificLocation: true })).toEqual({ casa: '86900-000' });
  });
});

describe('rota read-document', () => {
  const app = express().use('/api', router);
  const realFetch = global.fetch;
  const url = '/api/citizen/assist/read-document';
  let photo: Buffer;
  const send = (who = 'cidadao-1', path = url) =>
    request(app).post(path).set('x-test', who).field('serviceId', 'svc-1').field('document', 'Documento de identidade').attach('file', photo, 'rg.jpg');
  const lines = [
    { text: 'CARTEIRA DE IDENTIDADE', score: 0.98, x: 100, y: 10 },
    { text: 'NOME', score: 0.98, x: 10, y: 100 },
    { text: 'MARIA DA SILVA SOUZA', score: 0.98, x: 200, y: 100 },
  ];

  beforeAll(async () => {
    photo = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#fff' } }).jpeg().toBuffer();
  });
  beforeEach(() => {
    mockSettings.mockResolvedValue({ readingEnabled: true });
    mockService.mockResolvedValue({ formSchema: form({ nome: { type: 'string', title: 'Nome completo' } }), requiresSpecificLocation: false });
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ lines, codes: [], ms: 5 }) }) as any;
  });
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('devolve só as sugestões dos campos', async () => {
    for (const [who, path] of [['cidadao-1', url], ['servidor', '/api/admin/assist/read-document']]) {
      const r = await send(who, path);
      expect(r.status).toBe(200);
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.body.data).toEqual({
        read: true,
        documentKind: 'RG',
        documentLabel: 'RG (identidade)',
        message: null,
        suggestions: [{ fieldId: 'nome', value: 'Maria da Silva Souza', origin: 'DOCUMENT', confidence: 'HIGH' }],
      });
    }
  });

  it('motor fora do ar, lento, com erro ou desligado: 200 com aviso, sem travar', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failures = [
      () => (global.fetch = jest.fn().mockRejectedValue(new Error('MARIA DA SILVA SOUZA')) as any),
      () => (global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, json: async () => ({}) }) as any),
      () => mockSettings.mockResolvedValue({ readingEnabled: false }),
    ];
    for (const fail of failures) {
      fail();
      const r = await send();
      expect(r.status).toBe(200);
      expect(r.body.data).toMatchObject({ read: false, suggestions: [] });
      expect(r.body.data.message).toContain('Não consegui ler');
    }
    expect(JSON.stringify(warn.mock.calls)).not.toContain('MARIA');
  });

  it('confere o conteúdo do arquivo, não a extensão', async () => {
    for (const content of ['%PDF-1.7 '.padEnd(300, 'x'), '<svg xmlns="http://www.w3.org/2000/svg">'.padEnd(300, ' ')]) {
      const r = await request(app).post(url).set('x-test', 'cidadao-2').field('serviceId', 'svc-1').attach('file', Buffer.from(content), { filename: 'rg.jpg', contentType: 'image/jpeg' });
      expect(r.status).toBe(400);
    }
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('recusa sem sessão, servidor na rota do cidadão, serviço de fora e arquivo grande', async () => {
    expect((await request(app).post(url)).status).toBe(401);
    expect((await send('servidor')).status).toBe(403);
    expect((await send('cidadao-3', '/api/admin/assist/read-document')).status).toBe(401);
    mockService.mockResolvedValue(null);
    expect((await send('cidadao-3')).status).toBe(404);
    const big = await request(app).post(url).set('x-test', 'cidadao-3').attach('file', Buffer.alloc(11 * 1024 * 1024), 'rg.jpg');
    expect(big.status).toBe(413);
  });

  it('limita as fotos por pessoa', async () => {
    let last = 200;
    for (let i = 0; i < 21; i += 1) last = (await send('cidadao-4')).status;
    expect(last).toBe(429);
    expect((await send('cidadao-5')).status).toBe(200);
  });
});
