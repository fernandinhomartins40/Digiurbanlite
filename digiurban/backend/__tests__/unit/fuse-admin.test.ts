/** Conector do super painel: assinatura, só administradores de município, sem dado sensível. */
jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    tenant: { findFirst: jest.fn().mockResolvedValue({ id: 't1' }) },
    user: { count: jest.fn().mockResolvedValue(1), findMany: jest.fn(), findFirst: jest.fn() },
    platformUser: { findFirst: jest.fn() },
    lead: { findMany: jest.fn(), update: jest.fn() },
  },
}));
jest.mock('../../src/services/tenant-provisioning.service', () => ({ setTenantUserActive: jest.fn() }));
jest.mock('../../src/utils/audit-logger', () => ({ logAuditEvent: jest.fn().mockResolvedValue(undefined) }));

import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import router, { signFuse } from '../../src/routes/fuse-admin.routes';
import { prisma } from '../../src/lib/prisma';
import { setTenantUserActive } from '../../src/services/tenant-provisioning.service';
import { logAuditEvent } from '../../src/utils/audit-logger';

const KEY = 'k'.repeat(32);
const db = prisma as any;
const row = {
  id: 'u1', name: 'Ana', email: 'ana@prefeitura.gov.br', isActive: true, createdAt: new Date('2026-01-01'),
  tenantId: 't1', tenant: { nomeMunicipio: 'Palmital', ufMunicipio: 'PR', plan: 'basic', status: 'ACTIVE' },
  password: 'hash', cpf: '000',
};
let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use('/api/fuse-admin/v1', router);
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }));
beforeEach(() => {
  process.env.FUSE_ADMIN_KEY = KEY;
  jest.clearAllMocks();
  db.user.findMany.mockResolvedValue([row]);
  db.user.findFirst.mockResolvedValue(row);
});

const call = (path: string, o: { body?: unknown; key?: string; ts?: number; sent?: string } = {}) => {
  const method = o.body ? 'POST' : 'GET';
  const raw = o.body ? JSON.stringify(o.body) : '';
  const ts = String(o.ts ?? Date.now());
  const url = `/fuse-admin/v1${path}`;
  return fetch(base + url, {
    method,
    headers: {
      'x-fuse-timestamp': ts,
      'x-fuse-signature': signFuse(o.key ?? KEY, ts, method, url, raw),
      ...(raw ? { 'content-type': 'application/json' } : {}),
    },
    ...(raw ? { body: o.sent ?? raw } : {}),
  });
};

describe('Fuse Admin v1', () => {
  it('exige assinatura válida e dentro do prazo; sem chave responde 404', async () => {
    expect((await fetch(`${base}/fuse-admin/v1/health`)).status).toBe(401);
    expect((await call('/health', { key: 'outra' })).status).toBe(401);
    expect((await call('/health', { ts: Date.now() - 6 * 60_000 })).status).toBe(401);
    expect(await (await call('/health')).json()).toMatchObject({ ok: true, checks: { db: 'ok' } });
    expect((await call('/nao-existe')).status).toBe(404);
    for (const key of ['', 'curta']) {
      process.env.FUSE_ADMIN_KEY = key;
      expect((await call('/health')).status).toBe(404);
    }
  });

  it('lista só administradores de município, sem campo sensível', async () => {
    const res = await call('/users?q=ana&per_page=999');
    expect(await res.json()).toEqual({
      total: 1, page: 1,
      users: [{
        id: 'u1', name: 'Ana', email: 'ana@prefeitura.gov.br', phone: null, plan: 'basic',
        status: 'active', created_at: '2026-01-01T00:00:00.000Z',
      }],
    });
    const { where, select, take } = db.user.findMany.mock.calls[0][0];
    expect(where).toMatchObject({ role: 'ADMIN', tenantId: { not: null } });
    expect(take).toBe(200);
    expect(Object.keys(select)).not.toEqual(expect.arrayContaining(['cpf']));
    expect(select).not.toHaveProperty('password');
  });

  it('bloqueia com auditoria; recusa ação, motivo e alvo inválidos', async () => {
    const body = { action: 'block', reason: 'pedido', actor: 'painel' };
    expect((await call('/users/u1/actions', { body })).status).toBe(200);
    expect(setTenantUserActive).toHaveBeenCalledWith('t1', 'u1', false);
    expect((logAuditEvent as jest.Mock).mock.calls[0][0]).toMatchObject({
      action: 'fuse_admin_block', details: { via: 'fuse-control', ator: 'painel', motivo: 'pedido' },
    });
    expect((await call('/users/u1/actions', { body, sent: '{"action":"unblock"}' })).status).toBe(401);
    expect((await call('/users/u1/actions', { body: { ...body, action: 'reset_access' } })).status).toBe(400);
    expect((await call('/users/u1/actions', { body: { ...body, reason: ' ' } })).status).toBe(400);
    db.user.findFirst.mockResolvedValue(null); // cidadão, servidor comum ou super-admin
    expect((await call('/users/u2/actions', { body })).status).toBe(404);
    expect(setTenantUserActive).toHaveBeenCalledTimes(1);
  });

  it('console completo: só com assinatura, como administrador da equipe, sem login nem senha própria', async () => {
    const leads = '/internal/platform/leads';
    expect((await fetch(`${base}/fuse-admin/v1${leads}`)).status).toBe(401);
    db.platformUser.findFirst.mockResolvedValue(null);
    expect((await call(leads)).status).toBe(503);

    db.platformUser.findFirst.mockResolvedValue({ id: 'p1', email: 'dono@fuse', name: 'Dono', role: 'PLATFORM_ADMIN', mustChangePassword: false });
    db.lead.findMany.mockResolvedValue([{ id: 'l1', name: 'Bia' }]);
    expect(await (await call(leads)).json()).toEqual({ success: true, leads: [{ id: 'l1', name: 'Bia' }] });
    expect((await call('/internal/super-admin/system-logs')).status).toBe(200);
    expect((await call('/internal/platform/plans', { body: { code: 'x' } })).status).toBe(400);
    expect((await call('/internal/platform/tenants/t1/logo', { body: { logo: 'data:text/html;base64,AAAA' } })).status).toBe(400);

    expect((await call('/internal/platform/auth/me')).status).toBe(404);
    expect((await call('/internal/platform/me/password', { body: { newPassword: 'x' } })).status).toBe(404);
    expect((await call('/internal/super-admin/login', { body: { email: 'a@b.c' } })).status).toBe(404);
  });
});
