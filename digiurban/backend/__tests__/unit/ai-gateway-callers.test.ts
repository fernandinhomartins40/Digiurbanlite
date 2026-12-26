/** Quem usa o portão: processo interno (P3), assistente (P4), painel (P5), bot (P6), recibos e guarda. */
import express from 'express';
import request from 'supertest';
import { prisma, provider, receipts, reset, sent, state, TENANT } from '../fixtures/ai-gateway/fake';

jest.mock('../../src/lib/prisma', () => ({ prisma: require('../fixtures/ai-gateway/fake').prisma }));
const session: any = {};
const withUser = (req: any, _res: any, next: any) => {
  req.user = session.user;
  const { runAsTenant } = jest.requireActual('../../src/lib/tenant-context');
  runAsTenant('municipio-teste', () => next());
};
jest.mock('../../src/middleware/admin-auth', () => ({
  adminAuthMiddleware: (req: any, res: any, next: any) => withUser(req, res, next),
  requireMinRole: () => (req: any, res: any, next: any) => (req.user.role === 'ADMIN' ? next() : res.status(403).json({ error: 'Nível de acesso insuficiente' })),
}));
jest.mock('../../src/middleware/platform-auth', () => ({ platformAuthMiddleware: (_q: any, _s: any, next: any) => next(), requirePlatformRole: () => (_q: any, _s: any, next: any) => next() }));
jest.mock('../../src/utils/audit-logger', () => ({ logAuditEvent: async () => undefined }));
jest.mock('../../src/middleware/internal-auth', () => ({ internalAuthMiddleware: (_q: any, _s: any, next: any) => next() }));
const getProcess = jest.fn();
jest.mock('../../src/services/internal-process/internal-process.service', () => ({
  getProcess: (...args: any[]) => getProcess(...args),
  InternalProcessError: class InternalProcessError extends Error {
    constructor(message: string, readonly status = 400) {
      super(message);
    }
  },
}));

import { runAsTenant } from '../../src/lib/tenant-context';
import { summarizeProcess } from '../../src/services/internal-process/internal-process-extras.service';
import { runRetention } from '../../src/services/privacy-retention.service';
import assistant from '../../src/routes/admin-ai-assistant.routes';
import receiptsRoute from '../../src/routes/admin-ai-receipts.routes';
import internal from '../../src/routes/internal.routes';
import platformAi from '../../src/routes/platform-ai.routes';

const app = express().use(express.json()).use('/ai', assistant).use('/receipts', receiptsRoute).use('/internal', internal).use('/platform', platformAi);

const citizen = {
  id: 'joana', name: 'Joana Prates Lima', cpf: '529.982.247-25', rg: null, email: 'joana@exemplo.com', phone: '(42) 99999-1234', phoneSecondary: null,
  motherName: 'Benedita Prates', address: { logradouro: 'Rua das Acácias', numero: '45', cep: '85010-000' }, aiConsent: true as boolean | null,
};
const protocol = (department: { code: string; name: string }) => ({
  id: 'p1', number: '2026-000123', departmentId: 'd1', assignedUserId: null, currentAssignedUserId: null, customData: {}, moduleType: 'PODA', address: null, specificLocation: null,
  department, service: { name: 'Poda de árvore', moduleType: 'PODA', formSchema: {} }, citizen,
});
const OBRAS = { code: 'OBRAS', name: 'Secretaria de Obras' };
const SAUDE = { code: 'SAUDE', name: 'Secretaria de Saúde' };
let units: any[];
let found: any;

beforeEach(() => {
  reset();
  provider('eua', 'https://api.exemplo.com/v1', 'US');
  session.user = { id: 'u1', name: 'Genivaldo Teixeira', email: 'g@exemplo.com', role: 'MANAGER', departmentId: 'd1', departmentIds: ['d1'] };
  units = [{ nome: 'Setor de Compras', department: OBRAS }];
  found = protocol(OBRAS);
  citizen.aiConsent = true;
  prisma.organizationalUnit = { findMany: async () => units };
  prisma.internalProcess = { findFirst: jest.fn(async () => null), update: jest.fn(async () => ({})) };
  prisma.protocolSimplified = { findFirst: jest.fn(async () => found) };
  prisma.familyComposition = { findMany: async () => [{ head: { name: citizen.name }, member: { name: 'Quitéria Prates' } }] };
  prisma.department = { findMany: jest.fn(async () => [OBRAS]) };
  prisma.citizen = { findFirst: jest.fn(async ({ where }: any) => (where.id === citizen.id && where.tenantId === TENANT ? citizen : null)) };
});

describe('P3: resumo do processo interno', () => {
  const actor = { id: 'u1', name: 'Genivaldo Teixeira', role: 'MANAGER', unitIds: [], departmentIds: [] } as any;
  const process = (extra = {}) => ({
    id: 'i1', number: 'MEM-2026-00001', type: { name: 'Memorando' }, subject: 'Pedido de Joana Prates Lima', body: 'A interessada mora na Rua das Acácias, 45. CPF 529.982.247-25.',
    confidential: false, protocolId: 'p1', parentId: null, originUnitId: 'a', originUnitName: 'Setor de Compras', currentUnitId: 'a', currentUnitName: 'Setor de Compras',
    createdByName: 'Genivaldo Teixeira', documents: [], fields: { fornecedor: 'Zanatta Podas' },
    movements: [{ action: 'DESPACHO', note: 'Quitéria ligou. Genivaldo respondeu. Contratar Zanatta Podas.', fromUnitName: 'Setor de Compras', userName: 'Genivaldo Teixeira', toUserName: null }],
    ...extra,
  });
  const run = () => runAsTenant(TENANT, async () => summarizeProcess(actor, 'i1'));

  it('interessado, família, servidores, unidade e fornecedor viram código', async () => {
    getProcess.mockResolvedValue(process());
    state.replies = ['[PESSOA_1] pediu poda.'];
    expect(await run()).toContain('Joana Prates Lima pediu poda.');
    expect(sent[0].raw).not.toMatch(/Joana|Ac[áa]cias|529|Genivaldo|Quit[ée]ria|Zanatta|Setor de Compras/);
    expect(receipts[0]).toMatchObject({ purpose: 'resumir_processo_interno', outcome: 'OK', protocolId: 'p1', citizenId: 'joana' });
  });

  it('sigiloso, ou nascido de um sigiloso, não vai', async () => {
    getProcess.mockResolvedValue(process({ confidential: true }));
    await expect(run()).rejects.toMatchObject({ status: 422 });
    getProcess.mockResolvedValue(process({ parentId: 'pai' }));
    prisma.internalProcess.findFirst.mockResolvedValue({ confidential: true });
    await expect(run()).rejects.toMatchObject({ status: 422 });
    expect(sent).toHaveLength(0);
  });

  it('unidade ou pedido de área bloqueada não vai', async () => {
    getProcess.mockResolvedValue(process());
    units = [{ nome: 'Setor de Compras', department: OBRAS }, { nome: 'Almoxarifado', department: SAUDE }];
    await expect(run()).rejects.toMatchObject({ status: 422 });
    units = [];
    found = protocol(SAUDE);
    await expect(run()).rejects.toMatchObject({ status: 422 });
    expect(sent).toHaveLength(0);
    expect(receipts.every((r) => r.outcome === 'BLOCKED')).toBe(true);
  });
});

describe('P4: assistente dos servidores', () => {
  let history: any[];
  beforeEach(() => {
    history = [];
    prisma.aiAssistantConversation = { findFirst: async () => ({ id: 'c1', title: 'x' }), update: async () => ({}) };
    prisma.aiAssistantMessage = { findMany: async () => history, create: async ({ data }: any) => ({ id: 'm', ...data }), delete: jest.fn(async () => ({})) };
  });
  const ask = (content: string, extra = {}) => request(app).post('/ai/conversations/c1/messages').send({ content, ...extra });

  it('filtra mensagem, histórico e anexos', async () => {
    history = [{ role: 'USER', content: 'O telefone é (42) 99999-1234' }];
    await ask('Responda ao pedido 2026-000123 da Quitéria', { attachments: [{ name: 'carta.txt', contentText: 'Eu, Joana Prates Lima, CPF 529.982.247-25, moro na Rua das Acácias, 45.' }] }).expect(200);
    expect(sent[0].raw).not.toMatch(/Joana|529|Ac[áa]cias|99999|Quit[ée]ria/);
    expect(receipts[0]).toMatchObject({ purpose: 'assistente_servidor', protocolId: 'p1' });
  });

  it('pedido que o servidor não pode abrir não entra como conhecido nem no recibo', async () => {
    found.departmentId = 'outra';
    await ask('Resuma o 2026-000123').expect(200);
    expect(receipts[0]).toMatchObject({ protocolId: null, citizenId: null });
  });

  it('pedido ou servidor de área bloqueada: não chama, explica e não deixa a pergunta solta', async () => {
    found = protocol(SAUDE);
    const res = await ask('Resuma o 2026-000123').expect(422);
    expect(res.body.error).toMatch(/não são enviados para a IA/);
    prisma.department.findMany.mockResolvedValue([SAUDE]);
    await ask('Escreva um ofício').expect(422);
    expect(prisma.aiAssistantMessage.delete).toHaveBeenCalledTimes(2);
    expect(sent).toHaveLength(0);
  });

  it('histórico longo perde as mensagens antigas em vez de falhar', async () => {
    history = Array.from({ length: 8 }, () => ({ role: 'USER', content: 'texto comum '.repeat(400) }));
    const contentText = 'anexo comum '.repeat(900);
    await ask('pergunta '.repeat(800), { attachments: [1, 2, 3].map((n) => ({ name: `a${n}`, contentText })) }).expect(200);
  });
});

describe('P5: painel da plataforma', () => {
  it('recusa desligar a proteção e sempre a mostra ligada', async () => {
    state.settings.redactPii = false;
    await request(app).put('/platform/billing').send({ redactPii: false }).expect(400);
    const saved = await request(app).put('/platform/billing').send({ redactPii: true, markup: 4 }).expect(200);
    expect(saved.body.settings).toMatchObject({ redactPii: true, markup: 4 });
    expect(state.settings.redactPii).toBe(false); // a coluna não é mais usada
  });
});

describe('P6: rotas internas do bot', () => {
  const post = (path: string, body: any, citizenId?: string) => {
    const call = request(app).post(`/internal/ai/${path}`).set('X-Tenant-Id', TENANT);
    return (citizenId ? call.set('X-Citizen-Id', citizenId) : call).send(body);
  };
  const body = { purpose: 'bot_orientacao', prompt: 'Joana aqui, quero podar a árvore' };

  it('sem cidadão, de outro município ou sem o "sim": 403 e nada sai', async () => {
    await post('complete', body).expect(403);
    await post('complete', body, 'de-outro-municipio').expect(403);
    for (const answer of [null, false]) {
      citizen.aiConsent = answer;
      const res = await post('complete', body, 'joana').expect(403);
      expect(res.body.code).toBe('AI_NO_CONSENT');
    }
    expect(sent).toHaveLength(0);
    // um recibo por dia, sem dizer de quem
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ tenantId: TENANT, outcome: 'BLOCKED', blockedReason: 'SEM_CONSENTIMENTO', citizenId: null });
  });

  it('exige finalidade da lista do bot', async () => {
    await post('complete', { prompt: 'oi' }, 'joana').expect(403);
    await post('complete', { prompt: 'oi', task: 'inventada' }, 'joana').expect(403);
    await post('complete', { ...body, purpose: 'assistente_servidor' }, 'joana').expect(400);
    expect(sent).toHaveLength(0);
  });

  it('bot antigo, só com task, tem a mesma proteção', async () => {
    await post('complete', { task: 'guidance', prompt: 'Sou Joana, moro na Rua das Acácias, 45' }, 'joana').expect(200);
    expect(sent[0].raw).not.toMatch(/Joana|Ac[áa]cias/);
    expect(receipts[0]).toMatchObject({ purpose: 'bot_orientacao', citizenId: 'joana', tenantId: TENANT });
  });

  it('valores conhecidos do bot somem; área bloqueada responde sem enviar', async () => {
    await post('complete', { ...body, prompt: 'fale com Zuleide Kowalski', known: [{ value: 'Zuleide Kowalski', kind: 'PESSOA' }] }, 'joana').expect(200);
    expect(sent[0].raw).not.toMatch(/Zuleide|Kowalski/);
    const res = await post('decide', { purpose: 'bot_intencao', state: 'oi', instructions: 'qual?', choices: { a: 'a', b: 'b' }, area: { departmentCode: 'SAUDE' } }, 'joana').expect(422);
    expect(res.body).toMatchObject({ code: 'AI_BLOCKED', reason: 'BLOCKED_AREA' });
    expect(sent).toHaveLength(1);
  });

  it('limita quantidade e tamanho dos valores conhecidos', async () => {
    await post('complete', { ...body, known: Array(301).fill({ value: 'x', kind: 'PESSOA' }) }, 'joana').expect(400);
    await post('complete', { ...body, known: [{ value: 'x'.repeat(501), kind: 'PESSOA' }] }, 'joana').expect(400);
  });
});

describe('recibos', () => {
  beforeEach(() => {
    prisma.aiEgressReceipt.count = jest.fn(async () => 31);
    prisma.aiEgressReceipt.findMany = jest.fn(async () => [{ id: 'r', tenantId: TENANT, purpose: 'bot_intencao' }]);
  });

  it('só administrador, só do próprio município, com filtro e página', async () => {
    await request(app).get('/receipts').expect(403);
    session.user.role = 'ADMIN';
    const res = await request(app).get('/receipts?outcome=BLOCKED&purpose=&from=2026-12-01&to=2026-12-01&page=2&tenantId=outro').expect(200);
    expect(prisma.aiEgressReceipt.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tenantId: TENANT, outcome: 'BLOCKED', createdAt: { gte: new Date('2026-12-01T03:00:00Z'), lt: new Date('2026-12-02T03:00:00Z') } }, skip: 30, take: 30,
    }));
    expect(res.body).toMatchObject({ total: 31, pages: 2, page: 2, receipts: [{ id: 'r', purposeLabel: 'DigiBot: entender a mensagem' }] });
    await request(app).get('/receipts?from=ontem').expect(400);
  });

  it('barrado traz o motivo em uma frase; texto estranho no banco e recibo antigo não aparecem', async () => {
    session.user.role = 'ADMIN';
    const row = { purpose: 'bot_intencao', outcome: 'BLOCKED', protocolId: 'p1', citizenId: 'joana' };
    prisma.aiEgressReceipt.findMany = async () => [
      { ...row, id: 'a', blockedReason: 'AREA_SEM_IA' }, { ...row, id: 'b', blockedReason: 'Joana Prates' }, { ...row, id: 'c', blockedReason: null },
    ];
    const { body } = await request(app).get('/receipts').expect(200);
    expect(body.receipts.map((r: any) => [r.blockedReason, r.blockedReasonLabel])).toEqual([['AREA_SEM_IA', 'Esta área da prefeitura não usa IA.'], [null, null], [null, null]]);
    expect(JSON.stringify(body)).not.toMatch(/Joana|joana|"p1"/);
    expect(Object.keys(body.blockedReasons)).toContain('SEM_CONSENTIMENTO');
  });

  it('entram na rotina de guarda pelo prazo do painel', async () => {
    const many = { count: 0 };
    for (const model of ['message', 'conversation', 'flowExecution', 'botMessage', 'aiAssistantConversation']) prisma[model] = { updateMany: async () => many, deleteMany: async () => many };
    prisma.aiEgressReceipt.deleteMany = jest.fn(async () => ({ count: 7 }));
    prisma.privacyRetentionSettings = { findUnique: async () => ({ botChatDays: 1, humanChatDays: 1, assistantDays: 1, aiReceiptDays: 365 }), update: async () => ({}) };
    expect((await runRetention()).aiReceipts).toBe(7);
    const cut = prisma.aiEgressReceipt.deleteMany.mock.calls[0][0].where.createdAt.lt.getTime();
    expect(Math.round((Date.now() - cut) / 86400000)).toBe(365);
  });
});
