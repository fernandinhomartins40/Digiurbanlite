/** Rotas das fichas: dono só pela sessão, servidor recusado, erro sem conteúdo. */

import express from 'express';
import request from 'supertest';

const session: { citizenId?: string } = {};
jest.mock('../../src/middleware/citizen-auth', () => ({
  citizenAuthMiddleware: (req: any, _res: any, next: any) => {
    req.citizenId = session.citizenId;
    next();
  },
}));
const mocks = { listCardsWithUses: jest.fn(), createCard: jest.fn() };
jest.mock('../../src/services/citizen-cards/citizen-cards.service', () => ({
  CardError: class CardError extends Error {},
  MAX_CARDS_PER_KIND: 10,
  listCardsWithUses: (...args: any[]) => mocks.listCardsWithUses(...args),
  createCard: (...args: any[]) => mocks.createCard(...args),
}));
jest.mock('../../src/lib/prisma', () => ({ prisma: {} }));

import router from '../../src/routes/citizen-data-cards.routes';
import { CardKeyError } from '../../src/services/citizen-cards/card-crypto';

const app = express().use(express.json()).use('/cards', router);

beforeEach(() => {
  session.citizenId = 'ana';
  mocks.createCard.mockReset();
  mocks.listCardsWithUses.mockReset();
});

it('ignora o dono e a origem STAFF mandados no corpo', async () => {
  mocks.createCard.mockResolvedValue({ id: 'f1' });
  await request(app).post('/cards').send({ citizenId: 'bia', kind: 'VEICULO', data: { placa: 'ABC1D23' }, source: 'STAFF' }).expect(201);
  expect(mocks.createCard).toHaveBeenCalledWith('ana', { kind: 'VEICULO', label: undefined, data: { placa: 'ABC1D23' }, source: 'CITIZEN', serviceId: undefined });
});

it('sessão de servidor (sem cidadão) é recusada', async () => {
  session.citizenId = undefined;
  await request(app).get('/cards?citizenId=ana').expect(403);
  expect(mocks.listCardsWithUses).not.toHaveBeenCalled();
});

it('erro inesperado não leva conteúdo para a resposta nem para o log', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mocks.createCard.mockRejectedValue(new Error('Invalid create: placa ABC1D23'));
  const failed = await request(app).post('/cards').send({ kind: 'VEICULO', data: { placa: 'ABC1D23' } }).expect(500);
  mocks.listCardsWithUses.mockRejectedValue(new CardKeyError('chave não abre'));
  await request(app).get('/cards').expect(503);
  expect(JSON.stringify([failed.body, log.mock.calls])).not.toContain('ABC1D23');
  log.mockRestore();
});
