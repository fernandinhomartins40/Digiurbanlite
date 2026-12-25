/** Super-admin › Privacidade: prazo de guarda dos recibos da IA. */
import express from 'express';
import request from 'supertest';

const session = { role: 'PLATFORM_ADMIN' };
jest.mock('../../src/middleware/platform-auth', () => ({
  platformAuthMiddleware: (req: any, _res: any, next: any) => { req.platformUser = { id: 'plataforma-1' }; next(); },
  requirePlatformRole: (role: string) => (_req: any, res: any, next: any) => (session.role === role ? next() : res.status(403).json({ error: 'sem permissão' })),
}));
const update = jest.fn(async (data: any) => ({ enabled: false, ...data }));
jest.mock('../../src/services/privacy-retention.service', () => ({
  getRetentionSettings: async () => ({ enabled: false, aiReceiptDays: 365 }),
  updateRetentionSettings: (data: any) => update(data),
  runRetention: async () => ({ aiReceipts: 4 }),
}));
jest.mock('../../src/utils/audit-logger', () => ({ logAuditEvent: async () => undefined }));
jest.mock('../../src/lib/prisma', () => ({ prisma: {} }));
jest.mock('../../src/services/face-platform-client.service', () => ({ __esModule: true, default: {} }));
jest.mock('../../src/services/doc-reading/doc-reading.service', () => ({ getDocScannerSettings: jest.fn() }));

import router from '../../src/routes/platform-privacy.routes';

const app = express().use(express.json()).use('/p', router);
const put = (aiReceiptDays: unknown) => request(app).put('/p/retention').send({ aiReceiptDays });
beforeEach(() => { jest.clearAllMocks(); session.role = 'PLATFORM_ADMIN'; });

it.each([30, 365, 1825])('aceita %i dias', async (days) => {
  const { body } = await put(days).expect(200);
  expect(update).toHaveBeenCalledWith({ aiReceiptDays: days });
  expect(body.pending.aiReceipts).toBe(4);
});

it.each([29, 0, -1, 1826, 90.5, '365', null])('recusa %p', async (days) => {
  await put(days).expect(400);
  expect(update).not.toHaveBeenCalled();
});

it('só o administrador da plataforma muda', async () => {
  session.role = 'PLATFORM_SUPPORT';
  await put(90).expect(403);
  expect(update).not.toHaveBeenCalled();
});
