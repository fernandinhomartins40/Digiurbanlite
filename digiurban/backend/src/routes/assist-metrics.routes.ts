/**
 * POST /api/assist-metrics — medição sem dado pessoal.
 * Montagem: loadRoute('/api/assist-metrics', './routes/assist-metrics.routes')
 *
 * Corpo (JSON, sem nenhum campo a mais; números inteiros):
 *   cidadão   { event: 'CITIZEN_REQUEST_SENT', serviceId, durationMs, fieldsTotal, fieldsTyped, fieldsSuggested, fieldsCorrected }
 *   servidor  { event: 'COUNTER_REQUEST_SENT', ...os mesmos números }
 *   servidor  { event: 'STAFF_DECISION', serviceId, durationMs }
 *   servidor  { event: 'STAFF_ASKED_CITIZEN', serviceId }
 * Limites: durationMs até 24 h; typed e suggested <= total; corrected <= suggested.
 *
 * 204 gravado | 400 fora do formato | 401/403 sessão errada para o evento |
 * 404 serviço não existe aqui | 429 muitos envios | 500. A tela deve ignorar
 * qualquer erro: a medição nunca atrapalha o pedido.
 */

import { NextFunction, Request, Response, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { adminAuthMiddleware } from '../middleware/admin-auth';
import { citizenAuthMiddleware } from '../middleware/citizen-auth';
import { audienceOf, recordClientMetric } from '../services/assist-metrics/assist-metrics.service';

const router = Router();

/** O evento diz qual sessão vale: no mesmo navegador pode haver as duas */
const authByEvent = (req: Request, res: Response, next: NextFunction) => {
  const audience = audienceOf(req.body?.event);
  if (!audience) return res.status(400).json({ error: 'Medição em formato inválido.' });
  return audience === 'STAFF' ? adminAuthMiddleware(req, res, next) : citizenAuthMiddleware(req, res, next);
};

/** A sessão de cidadão também aceita servidor: aqui não */
const onlyOwnAudience = (req: Request, res: Response, next: NextFunction) => {
  if (audienceOf(req.body.event) === 'CITIZEN' && !(req as any).citizenId) return res.status(403).json({ error: 'Esta medição é do portal do cidadão.' });
  return next();
};

const limiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 60,
  keyGenerator: (req: Request) => {
    const who = (req as any).citizenId || (req as any).userId;
    return `${(req as any).tenantId || 'no-tenant'}:${who || ipKeyGenerator(req.ip || '')}`;
  },
  message: { error: 'Muitos envios em pouco tempo.' },
  standardHeaders: true,
  legacyHeaders: false,
});

router.post('/', authByEvent, onlyOwnAudience, limiter, async (req: Request, res: Response) => {
  try {
    const result = await recordClientMetric(req.body);
    if (result === 'INVALID') return res.status(400).json({ error: 'Medição em formato inválido.' });
    if (result === 'NO_SERVICE') return res.status(404).json({ error: 'Serviço não encontrado.' });
    return res.status(204).end();
  } catch (error: any) {
    console.error('[medição] não gravada:', error?.name || 'erro');
    return res.status(500).json({ error: 'Não foi possível gravar a medição.' });
  }
});

export default router;
