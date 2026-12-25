/** Modo de ajuda do serviço: quem muda, a regra de "Pronto" e o isolamento por município. */
import express from 'express';
import request from 'supertest';

const session = { role: 'ADMIN', tenantId: 'cidade-a' };
jest.mock('../../src/middleware/admin-auth', () => {
  const { requireMinRole } = jest.requireActual('../../src/middleware/admin-auth');
  return { requireMinRole, adminAuthMiddleware: (req: any, _res: any, next: any) => { req.user = { id: 'pessoa-1', role: session.role }; next(); } };
});
jest.mock('../../src/lib/tenant-context', () => ({ ...jest.requireActual('../../src/lib/tenant-context'), tryGetTenantId: () => session.tenantId }));
const audit = jest.fn();
jest.mock('../../src/utils/audit-logger', () => ({ logAuditEvent: async (event: any) => audit(event) }));

const db = { services: [] as any[], evaluated: 0, accepted: 0 };
const updateMany = jest.fn(async ({ where, data }: any) => {
  const found = db.services.filter((s) => s.id === where.id && s.tenantId === where.tenantId && s.assistMode === where.assistMode);
  found.forEach((s) => Object.assign(s, data));
  return { count: found.length };
});
jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    serviceSimplified: {
      findFirst: async ({ where }: any) => {
        const found = db.services.find((s) => s.id === where.id && s.tenantId === where.tenantId);
        return found ? { ...found } : null;
      },
      updateMany: (args: any) => updateMany(args),
    },
    protocolReadiness: { count: async ({ where }: any) => (where.feedback.in.includes('CORRECTED') ? db.evaluated : db.accepted) },
  },
}));

import router from '../../src/routes/service-assist-mode.routes';

const app = express().use(express.json()).use('/m', router);
const put = (id: string, body: unknown) => request(app).put(`/m/${id}`).send(body as object);
const modeOf = (id: string) => db.services.find((s) => s.id === id).assistMode;

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(session, { role: 'ADMIN', tenantId: 'cidade-a' });
  const base = { moduleType: null, formSchema: null, assistMode: 'MANUAL', tenantId: 'cidade-a' };
  Object.assign(db, {
    evaluated: 0,
    accepted: 0,
    services: [
      { ...base, id: 'poda', name: 'Poda de árvore', department: { code: 'MEIO_AMBIENTE', name: 'Meio Ambiente' } },
      { ...base, id: 'consulta', name: 'Consulta', department: { code: 'SAUDE', name: 'Saúde' } },
      { ...base, id: 'de-fora', name: 'Poda', tenantId: 'cidade-b', department: { code: 'MEIO_AMBIENTE', name: 'Meio Ambiente' } },
    ],
  });
});

it.each(['USER', 'COORDINATOR', 'MANAGER'])('%s não vê nem muda', async (role) => {
  session.role = role;
  await request(app).get('/m/poda').expect(403);
  await put('poda', { mode: 'ASSISTED' }).expect(403);
  expect(modeOf('poda')).toBe('MANUAL');
});

it('mostra o modo e o que falta para "Pronto"', async () => {
  db.evaluated = 12;
  db.accepted = 11;
  const { body } = await request(app).get('/m/poda').expect(200);
  expect(body).toMatchObject({ mode: 'MANUAL', aiBlocked: false, ready: { allowed: false, evaluated: 12, accepted: 11, minEvaluated: 30 } });
});

it.each([[0, 0], [29, 29], [30, 26]])('"Pronto" recusado com %i avaliados e %i aceitos, mesmo chamando a rota direto', async (evaluated, accepted) => {
  Object.assign(db, { evaluated, accepted });
  const { body } = await put('poda', { mode: 'READY', ready: { allowed: true }, allowed: true }).expect(409);
  expect(body.error).toContain('Ainda não dá');
  expect(body.ready.allowed).toBe(false);
  expect(updateMany).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
});

it('"Pronto" aceito quando cumpre a regra, com registro de quem, de e para', async () => {
  Object.assign(db, { evaluated: 30, accepted: 27 });
  await put('poda', { mode: 'READY' }).expect(200);
  expect(modeOf('poda')).toBe('READY');
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'pessoa-1', action: 'SERVICE_ASSIST_MODE_CHANGED', details: expect.objectContaining({ serviceId: 'poda', from: 'MANUAL', to: 'READY' }),
  }));
});

it('voltar para Manual é sempre aceito; ver ou repetir o modo não muda nada', async () => {
  db.services[0].assistMode = 'READY'; // a regra já não vale (0 avaliações)
  expect((await request(app).get('/m/poda').expect(200)).body.mode).toBe('READY');
  await put('poda', { mode: 'READY' }).expect(200);
  expect(updateMany).not.toHaveBeenCalled();
  expect(audit).not.toHaveBeenCalled();
  await put('poda', { mode: 'MANUAL' }).expect(200);
  expect(modeOf('poda')).toBe('MANUAL');
});

it('área sem IA externa pode ser Assistida e a resposta avisa', async () => {
  const { body } = await put('consulta', { mode: 'ASSISTED' }).expect(200);
  expect(body).toMatchObject({ mode: 'ASSISTED', aiBlocked: true });
});

it.each([{ mode: 'AUTO' }, { mode: 'ready' }, { mode: null }, {}, { mode: ['READY'] }])('valor inválido: %j', async (body) => {
  await put('poda', body).expect(400);
  expect(modeOf('poda')).toBe('MANUAL');
});

it('serviço de outro município não existe para este', async () => {
  await request(app).get('/m/de-fora').expect(404);
  await put('de-fora', { mode: 'ASSISTED' }).expect(404);
  expect(modeOf('de-fora')).toBe('MANUAL');
});

it('duas trocas ao mesmo tempo: a segunda é avisada', async () => {
  updateMany.mockResolvedValueOnce({ count: 0 });
  await put('poda', { mode: 'ASSISTED' }).expect(409);
  expect(audit).not.toHaveBeenCalled();
});
