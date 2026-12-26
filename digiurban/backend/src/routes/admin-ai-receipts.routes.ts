/**
 * /api/admin/ai-receipts — o que o PRÓPRIO município enviou à IA (sem conteúdo).
 * Só administradores.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { adminAuthMiddleware, requireMinRole } from '../middleware/admin-auth';
import { tryGetTenantId } from '../lib/tenant-context';
import { BLOCK_REASONS, listReceipts, PURPOSE_LABEL } from '../services/ai-receipts';

const router = Router();
router.use(adminAuthMiddleware, requireMinRole(UserRole.ADMIN));

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00-03:00`)));
const text = z.string().trim().min(1).max(80);
const QuerySchema = z.object({
  purpose: text.optional(),
  outcome: z.enum(['PENDING', 'OK', 'FAILED', 'BLOCKED']).optional(),
  source: text.optional(),
  departmentCode: text.optional(),
  protocolId: text.optional(),
  from: day.optional(),
  to: day.optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(30),
});

/** Dia em horário de Brasília */
const startOf = (value: string) => new Date(`${value}T00:00:00-03:00`);

router.get('/', async (req: Request, res: Response) => {
  try {
    const tenantId = tryGetTenantId() || (req as any).tenantId;
    if (!tenantId) return res.status(400).json({ error: 'Município não identificado' });
    // filtro vazio na tela = sem filtro
    const query = QuerySchema.parse(Object.fromEntries(Object.entries(req.query).filter(([, value]) => value !== '')));
    const result = await listReceipts(tenantId, {
      ...query,
      from: query.from ? startOf(query.from) : undefined,
      to: query.to ? new Date(startOf(query.to).getTime() + 86400000) : undefined,
    });
    res.json({ success: true, ...result, purposes: PURPOSE_LABEL, blockedReasons: BLOCK_REASONS });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: 'Confira os filtros escolhidos.' });
    console.error('[ai-receipts]', error?.code || error?.name);
    res.status(500).json({ error: 'Não foi possível carregar os recibos. Tente de novo.' });
  }
});

export default router;
