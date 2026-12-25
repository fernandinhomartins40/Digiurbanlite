/** Fichas no balcão: permissão, pessoa do município, abertura registrada e nada de navegar. */
import express from 'express';
import request from 'supertest';

const session = { allowed: true };
jest.mock('../../src/middleware/admin-auth', () => ({
  adminAuthMiddleware: (req: any, _res: any, next: any) => { req.user = { id: 'servidor' }; next(); },
  requirePermission: (name: string) => (_req: any, res: any, next: any) => (session.allowed && name === 'protocols:create' ? next() : res.status(403).json({ error: 'sem permissão' })),
}));
const service = { cardOptionsForService: jest.fn(), createCard: jest.fn(), recordCardUse: jest.fn(), confirmCard: jest.fn(), cardDraftsForService: jest.fn() };
jest.mock('../../src/services/citizen-cards/citizen-cards.service', () => ({
  CardError: class CardError extends Error {},
  ...Object.fromEntries(['cardOptionsForService', 'createCard', 'recordCardUse', 'confirmCard', 'cardDraftsForService'].map((name) => [name, (...args: any[]) => (service as any)[name](...args)])),
}));
const findCitizen = jest.fn();
jest.mock('../../src/lib/prisma', () => ({ prisma: { citizen: { findFirst: (...args: any[]) => findCitizen(...args) } } }));
const audit = jest.fn();
jest.mock('../../src/utils/audit-logger', () => ({ logAuditEvent: async (event: any) => audit(event) }));

import router from '../../src/routes/admin-citizen-cards.routes';

const app = express().use(express.json()).use('/f', router);
beforeEach(() => {
  jest.clearAllMocks();
  session.allowed = true;
  findCitizen.mockResolvedValue({ id: 'ana' });
});

it('sem permissão ou pessoa de fora: não abre nada', async () => {
  session.allowed = false;
  await request(app).get('/f/ana/for-service/s1').expect(403);
  session.allowed = true;
  findCitizen.mockResolvedValue(null);
  await request(app).get('/f/ana/for-service/s1').expect(404);
  expect(service.cardOptionsForService).not.toHaveBeenCalled();
});

it('abrir fica registrado, sem conteúdo', async () => {
  service.cardOptionsForService.mockResolvedValue({ kinds: ['VEICULO'], options: [{ card: { id: 'c1', data: { placa: 'ABC1D23' } }, suggestions: [] }] });
  await request(app).get('/f/ana/for-service/s1').expect(200);
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ citizenId: 'ana', userId: 'servidor', action: 'CITIZEN_CARD_OPENED' }));
  expect(JSON.stringify(audit.mock.calls)).not.toContain('ABC1D23');
});

it('guardar exige o serviço e marca que foi o servidor; usar registra quem usou', async () => {
  await request(app).post('/f/ana').send({ kind: 'VEICULO', data: {} }).expect(400);
  service.createCard.mockResolvedValue({ id: 'c1' });
  await request(app).post('/f/ana').send({ kind: 'VEICULO', data: { placa: 'ABC1D23' }, serviceId: 's1', source: 'CITIZEN' }).expect(201);
  expect(service.createCard).toHaveBeenCalledWith('ana', expect.objectContaining({ source: 'STAFF', serviceId: 's1' }));
  await request(app).post('/f/ana/c1/used').send({ protocolId: 'p1' }).expect(200);
  expect(service.recordCardUse).toHaveBeenCalledWith({ citizenId: 'ana', cardId: 'c1', protocolId: 'p1', staffUserId: 'servidor' });
});

it('não existe lista geral, correção nem exclusão pelo servidor', async () => {
  await request(app).get('/f/ana').expect(404);
  await request(app).put('/f/ana/c1').send({}).expect(404);
  await request(app).delete('/f/ana/c1').expect(404);
});
