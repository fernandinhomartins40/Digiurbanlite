/**
 * Cartão "pronto para decidir".
 * Montagem: loadRoute('/api/admin/readiness', './routes/readiness.routes')
 *
 * GET  /:protocolId           cartão
 * POST /:protocolId/refresh   refaz agora e devolve o mesmo formato (10 a cada 10 min por servidor)
 * POST /:protocolId/feedback  { feedback: 'ACCEPTED' | 'CORRECTED' } → { success: true }
 *
 * GET e refresh, 200:
 * {
 *   success: true,
 *   data: {
 *     mode: 'MANUAL' | 'ASSISTED' | 'READY',
 *     reason: null | 'MANUAL' | 'CLOSED' | 'NOT_PREPARED',   // por que não há cartão
 *     card: null | {
 *       status: 'READY' | 'MISSING' | 'REVIEW',              // Pronto | Falta algo | Precisa conferir
 *       checks: Array<{ code, label, result: 'OK' | 'MISSING' | 'WARN', detail? }>,
 *       missing: Array<{ kind: 'DOCUMENT' | 'FIELD' | 'LOCATION', label, reason: 'NOT_SENT' | 'REJECTED' | 'EXPIRED' }>,
 *       nextStep: null | { code, text, targetStatus: string | null },  // já considera o que este servidor pode fazer
 *       summary: string | null,                              // só da IA; linhas separadas por \n
 *       reply: { text, blanks: string[], source: 'AI' | 'TEMPLATE' },  // blanks = trechos a completar antes de enviar
 *       askCitizenText: string | null,                       // texto para a pendência; null se não falta nada
 *       templates: Array<{ kind, label, text, blanks }>,     // modelos prontos, para trocar a resposta
 *       usedAi: boolean,                                     // mostrar "Sugestão do assistente. Confira antes de usar."
 *       feedback: null | 'ACCEPTED' | 'CORRECTED',           // avaliação DESTE cartão
 *       generatedAt: string
 *     }
 *   }
 * }
 * Erros: { error } com 400, 401, 403 (sem acesso ao pedido), 404, 409 (sem cartão para avaliar), 429, 500.
 */

import { NextFunction, Request, Response, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { adminAuthMiddleware } from '../middleware/admin-auth';
import { assertProtocolAccess } from '../services/protocol-access.service';
import { getCardView, refreshCard, saveCardFeedback } from '../services/readiness';

const router = Router();
router.use(adminAuthMiddleware);

const fail = (res: Response, error: any, message: string) => {
  if (error?.statusCode === 403 || error?.statusCode === 404) return res.status(error.statusCode).json({ error: error.message });
  console.error('[preparo do pedido]', error?.name || 'erro', error?.code || '');
  return res.status(500).json({ error: message });
};

const checkAccess = async (req: Request, res: Response, next: NextFunction) => {
  try {
    await assertProtocolAccess((req as any).user, req.params.protocolId);
    return next();
  } catch (error) {
    return fail(res, error, 'Não foi possível abrir este pedido agora.');
  }
};

const refreshLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  keyGenerator: (req: Request) => `${(req as any).tenantId || 'no-tenant'}:${(req as any).userId || ipKeyGenerator(req.ip || '')}`,
  message: { error: 'Você já refez a conferência várias vezes. Aguarde alguns minutos.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const sendCard = async (req: Request, res: Response) => {
  const view = await getCardView(req.params.protocolId, (req as any).user.role);
  if (!view) return res.status(404).json({ error: 'Protocolo não encontrado' });
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ success: true, data: view });
};

router.get('/:protocolId', checkAccess, async (req: Request, res: Response) => {
  try {
    return await sendCard(req, res);
  } catch (error) {
    return fail(res, error, 'Não foi possível carregar a conferência agora.');
  }
});

router.post('/:protocolId/refresh', refreshLimiter, checkAccess, async (req: Request, res: Response) => {
  try {
    await refreshCard(req.params.protocolId);
    return await sendCard(req, res);
  } catch (error) {
    return fail(res, error, 'Não foi possível refazer a conferência agora.');
  }
});

router.post('/:protocolId/feedback', checkAccess, async (req: Request, res: Response) => {
  try {
    const feedback = req.body?.feedback;
    if (feedback !== 'ACCEPTED' && feedback !== 'CORRECTED') return res.status(400).json({ error: 'Escolha "Está certo" ou "Corrigir".' });
    const saved = await saveCardFeedback(req.params.protocolId, (req as any).user.id, feedback);
    if (!saved) return res.status(409).json({ error: 'Este pedido ainda não tem conferência para avaliar.' });
    return res.json({ success: true });
  } catch (error) {
    return fail(res, error, 'Não foi possível guardar a sua avaliação agora.');
  }
});

export default router;
