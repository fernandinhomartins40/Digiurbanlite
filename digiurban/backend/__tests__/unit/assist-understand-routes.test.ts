/** Rotas de entender o pedido: quem pode, o que entra e erro sem conteúdo. */

import express from 'express';
import request from 'supertest';

const session: { citizenId?: string; allowed?: boolean } = {};
jest.mock('../../src/middleware/citizen-auth', () => ({
  citizenAuthMiddleware: (req: any, _res: any, next: any) => {
    req.citizenId = session.citizenId;
    next();
  },
}));
jest.mock('../../src/middleware/admin-auth', () => ({
  adminAuthMiddleware: (req: any, _res: any, next: any) => {
    req.user = { id: 'servidor-1' };
    next();
  },
  requirePermission: (permission: string) => (_req: any, res: any, next: any) =>
    session.allowed && permission === 'protocols:create' ? next() : res.status(403).json({ error: 'Acesso negado' }),
}));
jest.mock('../../src/lib/prisma', () => ({ prisma: {} }));
const understand = jest.fn();
jest.mock('../../src/services/assist/understand.service', () => ({
  MIN_TEXT: 3,
  MAX_TEXT: 1000,
  UnderstandError: class UnderstandError extends Error {
    constructor(readonly statusCode: number, message: string) {
      super(message);
    }
  },
  understandRequest: (...args: any[]) => understand(...args),
}));

import router from '../../src/routes/assist-understand.routes';

const app = express().use(express.json()).use('/api', router);
const CITIZEN = '/api/citizen/assist/understand';
const STAFF = '/api/admin/assist/understand';

beforeEach(() => {
  session.citizenId = 'ana';
  session.allowed = true;
  understand.mockReset().mockResolvedValue({ chosenServiceId: null, services: [], usedAi: false, message: null });
});

it('cidadão: o dono vem da sessão, nunca do corpo', async () => {
  const body = { text: ' poda ', citizenId: 'bia', filled: ['a', 5], documentSuggestions: [{ fieldId: 'x', value: 'v', origin: 'CARD' }, { fieldId: 'y', value: {} }] };
  const res = await request(app).post(CITIZEN).send(body).expect(200);
  expect(res.headers['cache-control']).toBe('no-store');
  expect(understand).toHaveBeenCalledWith(
    'ana',
    { text: 'poda', serviceId: undefined, cardIds: [], filled: ['a'], documentSuggestions: [{ fieldId: 'x', value: 'v', origin: 'DOCUMENT', confidence: 'LOW' }] },
    { kind: 'CITIZEN' }
  );
});

it('sessão de servidor não usa a rota do cidadão', async () => {
  session.citizenId = undefined;
  await request(app).post(CITIZEN).send({ text: 'poda' }).expect(403);
  expect(understand).not.toHaveBeenCalled();
});

it('balcão: exige permissão e a pessoa identificada', async () => {
  await request(app).post(STAFF).send({ text: 'poda' }).expect(400);
  session.allowed = false;
  await request(app).post(STAFF).send({ text: 'poda', citizenId: 'ana' }).expect(403);
  expect(understand).not.toHaveBeenCalled();
  session.allowed = true;
  await request(app).post(STAFF).send({ text: 'poda', citizenId: 'ana' }).expect(200);
  expect(understand).toHaveBeenCalledWith('ana', expect.objectContaining({ text: 'poda' }), { kind: 'STAFF', userId: 'servidor-1' });
});

it('texto vazio ou longo demais é recusado com frase', async () => {
  await request(app).post(CITIZEN).send({}).expect(400);
  await request(app).post(CITIZEN).send({ text: 'a'.repeat(1001) }).expect(400);
});

it('erro inesperado não leva o relato para a resposta nem para o log', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  understand.mockRejectedValue(new Error('falhou: segredo da Ana'));
  const res = await request(app).post(CITIZEN).send({ text: 'segredo da Ana' }).expect(500);
  expect(JSON.stringify([res.body, log.mock.calls])).not.toContain('segredo');
  log.mockRestore();
});

it('passou do limite: 429 por pessoa', async () => {
  session.citizenId = 'carla';
  for (let i = 0; i < 30; i += 1) await request(app).post(CITIZEN).send({ text: 'poda' }).expect(200);
  await request(app).post(CITIZEN).send({ text: 'poda' }).expect(429);
  session.citizenId = 'dora';
  await request(app).post(CITIZEN).send({ text: 'poda' }).expect(200);
});
