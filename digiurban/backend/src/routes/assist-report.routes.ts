/**
 * /api/admin/assist-report: resultado do assistente, só com números agregados.
 * Montagem: loadRoute('/api/admin/assist-report', './routes/assist-report.routes')
 *
 *   GET /            ?days=30|90|180|365
 *   GET /export.csv  o mesmo, em planilha
 *
 * Coordenador ou acima, como em Análises. Coordenador e gerente veem as próprias
 * secretarias; os créditos de IA, só o administrador.
 */
import { Request, Response, Router } from 'express';
import { UserRole } from '@prisma/client';
import { adminAuthMiddleware, requireMinRole } from '../middleware/admin-auth';
import { tryGetTenantId } from '../lib/tenant-context';
import { DEFAULT_REPORT_DAYS, getAssistReport, REPORT_DAYS, reportToCsv, type AssistReport } from '../services/assist-report';

const router = Router();
router.use(adminAuthMiddleware, requireMinRole(UserRole.COORDINATOR));

const answer = (send: (res: Response, report: AssistReport) => unknown) => async (req: Request, res: Response) => {
  try {
    const tenantId = tryGetTenantId() || (req as any).tenantId;
    if (!tenantId) return res.status(400).json({ error: 'Município não identificado.' });
    const days = req.query.days === undefined ? DEFAULT_REPORT_DAYS : Number(req.query.days);
    if (!(REPORT_DAYS as readonly number[]).includes(days)) return res.status(400).json({ error: 'Escolha um dos períodos da lista.' });
    return send(res, await getAssistReport(tenantId, (req as any).user, days));
  } catch (error: any) {
    console.error('[assist-report]', error?.code || error?.name || 'erro');
    return res.status(500).json({ error: 'Não foi possível montar o relatório. Tente de novo.' });
  }
};

router.get('/', answer((res, report) => res.json({ success: true, data: report })));

router.get('/export.csv', answer((res, report) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="resultado-assistente-${report.days}-dias.csv"`);
  return res.send(reportToCsv(report));
}));

export default router;
