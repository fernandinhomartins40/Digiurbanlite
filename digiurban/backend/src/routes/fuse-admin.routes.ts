/**
 * Conector Fuse Admin v1 — /api/fuse-admin/v1 (super painel da empresa).
 *
 * Cada chamada vem assinada: X-Fuse-Timestamp (ms) e X-Fuse-Signature =
 * hex(HMAC-SHA256(FUSE_ADMIN_KEY, ts + "\n" + MÉTODO + "\n" + caminho com query + "\n" + corpo cru)),
 * com o caminho a partir de /fuse-admin/v1. Sem FUSE_ADMIN_KEY (32+ caracteres) responde 404.
 *
 * LGPD: só contas ADMIN de município. Cidadãos, demais servidores, super-admins e biometria nunca
 * passam pelas rotas básicas. Montado antes do contexto de tenant: roda como plataforma, em runAsPlatform.
 *
 * /internal traz o console /super-admin inteiro (as mesmas rotas) para o painel operar sem outro
 * login. Fica de fora o que é da sessão da pessoa (login, sair, trocar a própria senha).
 */
import { createHmac, timingSafeEqual } from 'crypto';
import express, { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { panelOperators } from '../middleware/platform-auth';
import { runAsPlatform } from '../lib/tenant-context';
import { setTenantUserActive } from '../services/tenant-provisioning.service';
import { logAuditEvent } from '../utils/audit-logger';

const WINDOW_MS = 5 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

const MUNICIPAL_ADMIN = { role: 'ADMIN', tenantId: { not: null } } satisfies Prisma.UserWhereInput;
const FIELDS = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  createdAt: true,
  tenantId: true,
  tenant: { select: { nomeMunicipio: true, ufMunicipio: true, plan: true, status: true } },
} satisfies Prisma.UserSelect;
type Admin = Prisma.UserGetPayload<{ select: typeof FIELDS }>;

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function signFuse(key: string, ts: string, method: string, path: string, rawBody: string): string {
  return createHmac('sha256', key).update(`${ts}\n${method}\n${path}\n${rawBody}`).digest('hex');
}

const toUser = (u: Admin) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  phone: null, // telefone de servidor não sai daqui
  plan: u.tenant?.plan ?? null,
  status: u.isActive ? 'active' : 'blocked',
  created_at: u.createdAt.toISOString(),
});

async function findAdmin(id: string): Promise<Admin> {
  const user = await prisma.user.findFirst({ where: { ...MUNICIPAL_ADMIN, id }, select: FIELDS });
  if (!user) throw new HttpError(404, 'Usuário não encontrado');
  return user;
}

function toDate(value: unknown, fallback: Date): Date {
  if (!value) return fallback;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new HttpError(400, 'Data inválida');
  return date;
}

const router = Router();

router.use(
  express.json({
    limit: '4mb', // modelos de e-mail e o logo do município (em base64)
    verify: (req, _res, buffer) => {
      (req as any).fuseRawBody = buffer.toString();
    },
  })
);

router.use((req: Request, _res: Response, next: NextFunction) => {
  const key = process.env.FUSE_ADMIN_KEY ?? '';
  if (key.length < 32) throw new HttpError(404, 'Não encontrado');

  const ts = req.get('x-fuse-timestamp') ?? '';
  if (!/^\d{13}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > WINDOW_MS) {
    throw new HttpError(401, 'Assinatura expirada ou ausente');
  }
  const path = req.originalUrl.slice('/api'.length);
  const expected = Buffer.from(signFuse(key, ts, req.method, path, (req as any).fuseRawBody ?? ''));
  const received = Buffer.from(req.get('x-fuse-signature') ?? '');
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new HttpError(401, 'Assinatura inválida');
  }
  next();
});

/** Responde o JSON do handler, que roda como plataforma. */
const handle = (fn: (req: Request) => Promise<unknown>) => async (req: Request, res: Response) => {
  res.json(await runAsPlatform(async () => fn(req)));
};

router.get(
  '/capabilities',
  handle(async () => ({ version: '1', app: 'digiurban', features: ['health', 'metrics', 'users', 'actions', 'super_admin'] }))
);

router.get(
  '/health',
  handle(async () => {
    const ok = await prisma.tenant.findFirst({ select: { id: true } }).then(
      () => true,
      () => false
    );
    return { ok, version: process.env.npm_package_version ?? '1', checks: { db: ok ? 'ok' : 'fail' } };
  })
);

/** Cadastro = município novo; pagante = município ativo com fatura paga; receita = faturas pagas no período. */
router.get(
  '/metrics/summary',
  handle(async (req) => {
    const end = toDate(req.query.to, new Date());
    const start = toDate(req.query.from, new Date(end.getTime() - 30 * DAY_MS));
    const activeSince = (days: number) =>
      prisma.user.count({ where: { ...MUNICIPAL_ADMIN, lastLogin: { gte: new Date(Date.now() - days * DAY_MS) } } });

    const [signups, active_daily, active_monthly, paid, revenue] = await Promise.all([
      prisma.tenant.count({ where: { createdAt: { gte: start, lt: end } } }),
      activeSince(1),
      activeSince(30),
      prisma.invoice.findMany({ where: { status: 'PAID' }, distinct: ['tenantId'], select: { tenantId: true } }),
      prisma.invoice.aggregate({
        where: { status: 'PAID', paidAt: { gte: start, lt: end } },
        _sum: { amount: true },
      }),
    ]);
    const paying = await prisma.tenant.count({
      where: { status: 'ACTIVE', id: { in: paid.flatMap((i) => i.tenantId ?? []) } },
    });
    return {
      signups,
      active_daily,
      active_monthly,
      paying,
      revenue_cents: Math.round((revenue._sum.amount ?? 0) * 100),
      currency: 'BRL',
    };
  })
);

router.get(
  '/users',
  handle(async (req) => {
    const page = Math.min(100_000, Math.max(1, Math.floor(Number(req.query.page) || 1)));
    const take = Math.min(200, Math.max(1, Math.floor(Number(req.query.per_page) || 50)));
    const q = String(req.query.q ?? '').trim();
    const { status } = req.query;
    if (status === 'pending') return { total: 0, page, users: [] }; // não existe conta pendente

    const where: Prisma.UserWhereInput = {
      ...MUNICIPAL_ADMIN,
      ...(status === 'active' || status === 'blocked' ? { isActive: status === 'active' } : {}),
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
              { tenant: { is: { nomeMunicipio: { contains: q, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        select: FIELDS,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * take,
        take,
      }),
    ]);
    return { total, page, users: rows.map(toUser) };
  })
);

router.get(
  '/users/:id',
  handle(async (req) => {
    const user = await findAdmin(String(req.params.id));
    return {
      user: toUser(user),
      extra: {
        municipio: user.tenant && `${user.tenant.nomeMunicipio}/${user.tenant.ufMunicipio}`,
        situacao_municipio: user.tenant?.status ?? null,
      },
    };
  })
);

// reset_access fica de fora: o reset do painel devolve senha provisória, que não pode sair por aqui.
router.post(
  '/users/:id/actions',
  handle(async (req) => {
    const { action, reason, actor } = (req.body ?? {}) as Record<string, unknown>;
    if (action !== 'block' && action !== 'unblock') throw new HttpError(400, 'Ação não suportada neste app');
    const motivo = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
    const ator = typeof actor === 'string' ? actor.trim().slice(0, 200) : '';
    if (!motivo || !ator) throw new HttpError(400, 'reason e actor são obrigatórios');

    const user = await findAdmin(String(req.params.id));
    await setTenantUserActive(user.tenantId!, user.id, action === 'unblock');
    await logAuditEvent({
      action: `fuse_admin_${action}`,
      resource: req.originalUrl,
      method: req.method,
      details: { via: 'fuse-control', ator, motivo, tenantId: user.tenantId, targetUserId: user.id },
      ip: req.ip,
      success: true,
    });
    return { ok: true, user: toUser(await findAdmin(user.id)) };
  })
);

// ---------------------------------------------------------------- console da plataforma

/** O painel manda o logo dentro do JSON: a assinatura cobre o corpo como texto. */
const LOGO = /^data:(image\/(?:png|jpeg|svg\+xml|webp));base64,([A-Za-z0-9+/=]+)$/;

/** Carrega os roteadores do console só no primeiro uso, depois que o servidor já subiu. */
let consoleRouter: Router | undefined;
function getConsoleRouter(): Router {
  if (consoleRouter) return consoleRouter;
  const load = (file: string) => require(file); // eslint-disable-line @typescript-eslint/no-var-requires
  const internal = Router();
  internal.use(['/platform/auth', '/platform/me', '/super-admin/login', '/super-admin/logout', '/super-admin/auth'], () => {
    throw new HttpError(404, 'Não encontrado');
  });
  internal.post('/platform/tenants/:id/logo', async (req: Request, res: Response) => {
    const match = LOGO.exec(String(req.body?.logo ?? ''));
    if (!match) throw new HttpError(400, 'Formato inválido: use PNG, JPG, SVG ou WEBP');
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 2 * 1024 * 1024) throw new HttpError(400, 'O logo pode ter até 2 MB');
    const logoUrl = await load('./platform-panel.routes').saveTenantLogo(String(req.params.id), { buffer, mimetype: match[1] });
    if (!logoUrl) throw new HttpError(404, 'Município não encontrado');
    res.json({ success: true, logoUrl });
  });
  // Mesma ordem do index.ts: os caminhos específicos antes de /platform.
  internal.use('/platform/ai', load('./platform-ai.routes').default);
  internal.use('/platform/privacy', load('./platform-privacy.routes').default);
  internal.use('/platform/mail', load('./transactional-mail.routes').platformMailRouter);
  internal.use('/platform/maps', load('./maps-settings.routes').platformMapsRouter);
  internal.use('/platform/native-apps', load('./native-push.routes').platformNativeAppsRouter);
  internal.use('/platform', load('./platform').default);
  internal.use('/platform', load('./platform-panel.routes').default);
  internal.use('/super-admin', load('./super-admin').default);
  internal.use('/email-templates', load('./email-templates').default);
  consoleRouter = internal;
  return internal;
}

/** Em nome de quem o painel age: o administrador ativo mais antigo da Equipe da plataforma. */
const asPanelOperator: RequestHandler = async (req, _res, next) => {
  const operator = await runAsPlatform(async () =>
    prisma.platformUser.findFirst({
      where: { role: 'PLATFORM_ADMIN', isActive: true },
      orderBy: { createdAt: 'asc' },
      select: { id: true, email: true, name: true, role: true, mustChangePassword: true },
    })
  );
  if (!operator) throw new HttpError(503, 'Nenhum administrador ativo na equipe da plataforma');
  panelOperators.set(req, operator);
  if (req.method !== 'GET') console.log(`[fuse-admin] ${req.get('x-fuse-actor') ?? '?'} ${req.method} ${req.path}`);
  runAsPlatform(() => next());
};

router.use('/internal', asPanelOperator, (req, res, next) => getConsoleRouter()(req, res, next));

router.use((_req: Request, _res: Response) => {
  throw new HttpError(404, 'Não encontrado');
});

// Quatro parâmetros: é assim que o Express reconhece o tratador de erros.
router.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: err.issues[0]?.message || 'Dados inválidos' });
    return;
  }
  const status = err instanceof HttpError ? err.status : err?.status === 400 || err?.status === 413 ? err.status : 500;
  if (status === 500) console.error('[fuse-admin] erro:', err);
  res.status(status).json({ error: err instanceof HttpError ? err.message : status === 500 ? 'Erro interno' : 'Corpo inválido' });
});

export default router;
