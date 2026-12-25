/** Rotas do cartão e da medição, e a fila "Prontos para decidir" da Mesa. Dados fictícios. */

import express from 'express';
import request from 'supertest';

const session: any = {};
const guard = (kind: string) => (req: any, res: any, next: any) => {
  if (kind === 'admin' && !session.user) return res.status(401).json({ error: 'sessão' });
  if (kind === 'citizen' && !session.citizenId && !session.user) return res.status(401).json({ error: 'sessão' });
  if (session.user) Object.assign(req, { user: session.user, userId: session.user.id });
  if (kind === 'citizen') req.citizenId = session.citizenId;
  next();
};
jest.mock('../../src/middleware/admin-auth', () => ({ adminAuthMiddleware: (...a: any[]) => (guard('admin') as any)(...a), getRolePermissions: () => [] }));
jest.mock('../../src/middleware/citizen-auth', () => ({ citizenAuthMiddleware: (...a: any[]) => (guard('citizen') as any)(...a) }));
const db: any = {
  protocolSimplified: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  serviceSimplified: { findFirst: jest.fn() },
  assistMetricEvent: { create: jest.fn() },
};
jest.mock('../../src/lib/prisma', () => ({ prisma: db }));
const readiness = { getCardView: jest.fn(), refreshCard: jest.fn(), saveCardFeedback: jest.fn() };
jest.mock('../../src/services/readiness', () => ({
  getCardView: (...a: any[]) => readiness.getCardView(...a),
  refreshCard: (...a: any[]) => readiness.refreshCard(...a),
  saveCardFeedback: (...a: any[]) => readiness.saveCardFeedback(...a),
}));

import metrics from '../../src/routes/assist-metrics.routes';
import card from '../../src/routes/readiness.routes';
import { getWorkbench } from '../../src/services/workbench/workbench.service';

const app = express().use(express.json()).use('/card', card).use('/metrics', metrics);
const manager = { id: 'g1', role: 'MANAGER', name: 'Gerente', departmentIds: ['obras'] };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  session.user = manager;
  session.citizenId = undefined;
  db.protocolSimplified.findUnique.mockResolvedValue({ id: 'p1', departmentId: 'obras' });
  db.serviceSimplified.findFirst.mockResolvedValue({ assistMode: 'MANUAL' });
  readiness.getCardView.mockResolvedValue({ mode: 'ASSISTED', reason: 'NOT_PREPARED', card: null });
  readiness.saveCardFeedback.mockResolvedValue(true);
});

describe('cartão', () => {
  it('sem sessão, de outra secretaria ou inexistente: nenhuma rota responde', async () => {
    const all = async (status: number) => {
      await request(app).get('/card/p1').expect(status);
      await request(app).post('/card/p1/refresh').expect(status);
      await request(app).post('/card/p1/feedback').send({ feedback: 'ACCEPTED' }).expect(status);
    };
    db.protocolSimplified.findUnique.mockResolvedValue({ id: 'p1', departmentId: 'saude' });
    await all(403);
    db.protocolSimplified.findUnique.mockResolvedValue(null);
    await all(404);
    session.user = undefined;
    await all(401);
    for (const fn of Object.values(readiness)) expect(fn).not.toHaveBeenCalled();
  });

  it('com acesso: lê com o papel da pessoa e valida a avaliação', async () => {
    const answer = await request(app).get('/card/p1').expect(200);
    expect(answer.body).toEqual({ success: true, data: { mode: 'ASSISTED', reason: 'NOT_PREPARED', card: null } });
    expect(readiness.getCardView).toHaveBeenCalledWith('p1', 'MANAGER');
    await request(app).post('/card/p1/feedback').send({ feedback: 'qualquer texto' }).expect(400);
    await request(app).post('/card/p1/feedback').send({ feedback: 'CORRECTED' }).expect(200);
    readiness.saveCardFeedback.mockResolvedValue(false);
    await request(app).post('/card/p1/feedback').send({ feedback: 'ACCEPTED' }).expect(409);
  });

  it('refazer tem limite de frequência', async () => {
    session.user = { ...manager, id: 'apressado' };
    for (let i = 0; i < 10; i += 1) await request(app).post('/card/p1/refresh').expect(200);
    await request(app).post('/card/p1/refresh').expect(429);
    expect(readiness.refreshCard).toHaveBeenCalledTimes(10);
  });
});

describe('medição', () => {
  const sent = { event: 'CITIZEN_REQUEST_SENT', serviceId: 's1', durationMs: 90_000, fieldsTotal: 8, fieldsTyped: 3, fieldsSuggested: 5, fieldsCorrected: 1 };

  it('grava só números, com o modo do serviço e a hora cheia', async () => {
    Object.assign(session, { user: undefined, citizenId: 'c1' });
    await request(app).post('/metrics').send(sent).expect(204);
    const { data } = db.assistMetricEvent.create.mock.calls[0][0];
    expect(data).toEqual({ ...sent, mode: 'MANUAL', createdAt: expect.any(Date) });
    expect(data.createdAt.getTime() % 3_600_000).toBe(0);
  });

  it('recusa evento desconhecido, campo a mais, texto e número impossível', async () => {
    Object.assign(session, { user: undefined, citizenId: 'c1' });
    const bad = [{ ...sent, event: 'OUTRO' }, { ...sent, event: 'constructor' }, { ...sent, event: 'CARD_ACCEPTED' }, { ...sent, citizenId: 'c1' }, { ...sent, durationMs: 'muito' }, { ...sent, fieldsTyped: 9 }, { ...sent, durationMs: -1 }, {}];
    for (const body of bad) await request(app).post('/metrics').send(body).expect(400);
    db.serviceSimplified.findFirst.mockResolvedValue(null);
    await request(app).post('/metrics').send(sent).expect(404);
    expect(db.assistMetricEvent.create).not.toHaveBeenCalled();
  });

  it('cada evento só com a sessão certa', async () => {
    await request(app).post('/metrics').send(sent).expect(403);
    await request(app).post('/metrics').send({ event: 'STAFF_DECISION', serviceId: 's1', durationMs: 1000 }).expect(204);
    Object.assign(session, { user: undefined, citizenId: 'c1' });
    await request(app).post('/metrics').send({ event: 'STAFF_ASKED_CITIZEN', serviceId: 's1' }).expect(401);
  });
});

it('Mesa: "Prontos para decidir" usa o mesmo escopo, no máximo 20, sem mexer na contagem', async () => {
  const isReady = (args: any) => JSON.stringify(args.where).includes('"assistMode":"READY"');
  db.protocolSimplified.findMany.mockImplementation(async (args: any) => (isReady(args) ? [{ id: 'p1', number: '1', title: 'Poda', citizen: null, sla: null }] : []));
  db.protocolSimplified.count.mockImplementation(async (args: any) => (isReady(args) ? 7 : 0));
  const mesa = await getWorkbench(manager as any, null);
  expect(mesa.prontosParaDecidir).toMatchObject({ total: 7, itens: [{ id: 'p1', tipo: 'pedido', link: '/admin/protocolos/p1' }] });
  expect(mesa.itens).toHaveLength(0);
  expect(mesa.contagem.pedido).toBe(0);
  const args = db.protocolSimplified.findMany.mock.calls.map(([call]: any[]) => call).find(isReady);
  expect(args.take).toBe(20);
  expect(args.where.AND).toEqual(expect.arrayContaining([{ departmentId: 'obras' }, { readiness: { is: { status: 'READY' } } }]));
});
