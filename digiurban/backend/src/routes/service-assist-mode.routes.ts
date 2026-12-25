/**
 * /api/admin/service-assist-mode/:serviceId — modo de ajuda do serviço
 * (Manual, Assistido ou Pronto). Só administradores. A regra de "Pronto" é
 * conferida aqui, não só na tela; /api/services ignora este campo.
 */
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { UserRole } from '@prisma/client';
import { adminAuthMiddleware, requireMinRole } from '../middleware/admin-auth';
import { tryGetTenantId } from '../lib/tenant-context';
import { logAuditEvent } from '../utils/audit-logger';
import { ASSIST_MODES, AssistModeError, getAssistMode, setAssistMode } from '../services/service-assist-mode.service';

const router = Router();
router.use(adminAuthMiddleware, requireMinRole(UserRole.ADMIN));

const BodySchema = z.object({ mode: z.enum(ASSIST_MODES) });

function tenantOf(req: Request): string {
  const tenantId = tryGetTenantId() || (req as any).tenantId;
  if (!tenantId) throw new AssistModeError('Município não identificado.', 400);
  return tenantId;
}

function fail(res: Response, error: any) {
  if (error instanceof z.ZodError) return res.status(400).json({ error: 'Escolha Manual, Assistido ou Pronto.' });
  if (error instanceof AssistModeError) return res.status(error.status).json({ error: error.message, ...(error.ready ? { ready: error.ready } : {}) });
  console.error('[service-assist-mode]', error?.code || error?.name);
  return res.status(500).json({ error: 'Não foi possível concluir agora. Tente de novo.' });
}

router.get('/:serviceId', async (req: Request, res: Response) => {
  try {
    res.json({ success: true, ...(await getAssistMode(tenantOf(req), req.params.serviceId)) });
  } catch (error) {
    fail(res, error);
  }
});

router.put('/:serviceId', async (req: Request, res: Response) => {
  try {
    const { mode } = BodySchema.parse(req.body);
    const { serviceId } = req.params;
    const { from, view } = await setAssistMode(tenantOf(req), serviceId, mode);
    if (from !== mode) {
      await logAuditEvent({
        userId: (req as any).user?.id,
        action: 'SERVICE_ASSIST_MODE_CHANGED',
        resource: 'SERVICE',
        method: req.method,
        details: { serviceId, from, to: mode, evaluated: view.ready.evaluated, accepted: view.ready.accepted },
        ip: req.ip,
        userAgent: req.headers['user-agent'],
        success: true,
      });
    }
    res.json({ success: true, ...view });
  } catch (error) {
    fail(res, error);
  }
});

export default router;
