/** Só o pedido de demonstração vai ao painel de campanhas, e só com o contato e o anúncio. */
jest.mock('../../src/lib/prisma', () => ({ prisma: { lead: { create: jest.fn(), findFirst: jest.fn() } } }));
jest.mock('../../src/lib/tenant-context', () => ({ runAsPlatform: (fn: () => unknown) => fn() }));
jest.mock('../../src/types', () => ({ convertLeadToService: (l: unknown) => l }));
jest.mock('../../src/lib/email/LeadNotificationService', () => ({
  LeadNotificationService: class {
    notifyDemoRequest = jest.fn().mockResolvedValue(undefined);
    notifyContactForm = jest.fn().mockResolvedValue(undefined);
  },
}));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import router from '../../src/routes/public-leads.routes';
import { prisma } from '../../src/lib/prisma';
import { notifyDemoToSalesPanel } from '../../src/lib/sales-panel';

const realFetch = global.fetch;
const panel = jest.fn();
let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/leads', router);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/leads`;
});
afterAll(() => {
  global.fetch = realFetch;
  delete process.env.SALES_PANEL_KEY;
  return new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
});
beforeEach(() => {
  process.env.SALES_PANEL_KEY = 'chave';
  panel.mockReset().mockResolvedValue(new Response('{}'));
  global.fetch = panel as unknown as typeof fetch;
  (prisma as any).lead.create.mockImplementation(({ data }: any) => Promise.resolve({ id: 'l1', ...data }));
});

const post = (body: object) =>
  realFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const person = { name: 'Ana', email: 'ana@prefeitura.pr.gov.br', phone: '42999990000', company: 'Palmital', position: 'Prefeita', message: 'segredo' };

it('demonstração: manda contato e anúncio, sem nome, cargo, município nem mensagem', async () => {
  const res = await post({ kind: 'demo', ...person, fbc: 'fb.1.1.abc', campaign: '123' });
  expect(res.status).toBe(201);
  expect(panel).toHaveBeenCalledTimes(1);
  const [, init] = panel.mock.calls[0];
  expect(init.headers.authorization).toBe('Bearer chave');
  expect(JSON.parse(init.body)).toEqual({
    origem: 'digiurban', evento: 'cadastro', event_id: 'digiurban-demo-l1', cliente_id: 'l1',
    email: person.email, telefone: person.phone, url: 'https://digiurban.com.br/landing',
    fbc: 'fb.1.1.abc', campanha: '123',
  });
});

it('contato, novidades e robô não vão ao painel', async () => {
  await post({ kind: 'contact', ...person });
  await post({ kind: 'newsletter', email: person.email });
  await post({ kind: 'demo', ...person, website: 'robo' });
  expect(panel).not.toHaveBeenCalled();
});

it('painel fora do ar não atrapalha o pedido', async () => {
  panel.mockRejectedValue(new Error('fora'));
  expect((await post({ kind: 'demo', ...person })).status).toBe(201);
});

it('repete em falha do painel, desiste na recusa e fica quieto sem chave', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const demo = { id: 'x', email: 'a@b.com' };
  const flaky = jest.fn().mockResolvedValueOnce(new Response('', { status: 500 })).mockResolvedValueOnce(new Response('{}'));
  expect(await notifyDemoToSalesPanel(demo, { fetch: flaky, pauseMs: 0 })).toBe(true);
  const refused = jest.fn().mockResolvedValue(new Response('', { status: 401 }));
  expect(await notifyDemoToSalesPanel(demo, { fetch: refused, pauseMs: 0 })).toBe(false);
  expect(refused).toHaveBeenCalledTimes(1);
  delete process.env.SALES_PANEL_KEY;
  expect(await notifyDemoToSalesPanel(demo, { fetch: refused })).toBe(false);
  expect(refused).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});
