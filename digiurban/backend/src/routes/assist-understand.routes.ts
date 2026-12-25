/**
 * "O que você precisa?" → serviço e campos sugeridos.
 *
 *   POST /api/citizen/assist/understand   (cidadão)
 *   POST /api/admin/assist/understand     (servidor, no balcão, com a pessoa identificada)
 *
 * Só devolve sugestões; não grava nada. O relato não vai para log nem banco.
 * O router é montado em /api; o acesso é conferido em cada rota, para não mexer
 * com as outras rotas de /assist.
 */

import { NextFunction, Request, Response, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { adminAuthMiddleware, requirePermission } from '../middleware/admin-auth';
import { citizenAuthMiddleware } from '../middleware/citizen-auth';
import type { FieldSuggestion } from '../services/assist/types';
import { logAuditEvent } from '../utils/audit-logger';
import { Channel, MAX_TEXT, MIN_TEXT, UnderstandError, UnderstandInput, understandRequest } from '../services/assist/understand.service';

const router = Router();
const FAILED = 'Não consegui ajudar agora. Escolha o serviço na lista e preencha os campos.';

/** Limite por pessoa (não por IP: a prefeitura inteira sai pela mesma internet) */
const perPerson = (max: number) =>
  rateLimit({
    windowMs: 10 * 60 * 1000,
    max,
    keyGenerator: (req: Request) => {
      const who = (req as any).citizenId || (req as any).userId || (req as any).user?.id;
      return `${(req as any).tenantId || 'no-tenant'}:${who || ipKeyGenerator(req.ip || '')}`;
    },
    message: { error: 'Muitas buscas em pouco tempo. Aguarde alguns minutos ou escolha o serviço na lista.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

/** A sessão de cidadão também aceita servidor: aqui só o cidadão (o balcão tem a rota dele) */
const onlyCitizen = (req: Request, res: Response, next: NextFunction) => {
  if ((req as any).citizenId) return next();
  res.status(403).json({ error: 'Entre com a sua conta de cidadão para usar esta ajuda.' });
};

const idOf = (value: unknown): string => (typeof value === 'string' && value.length <= 100 ? value.trim() : '');
const idsOf = (value: unknown, max: number): string[] => (Array.isArray(value) ? value.slice(0, max).map(idOf).filter(Boolean) : []);

/** O que veio de `read-document`. O valor é conferido de novo contra o formulário. */
function documentSuggestionsOf(value: unknown): FieldSuggestion[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 60).flatMap((item: any): FieldSuggestion[] => {
    const fieldId = idOf(item?.fieldId);
    if (!fieldId || !['string', 'number', 'boolean'].includes(typeof item.value) || String(item.value).length > 2000) return [];
    return [{ fieldId, value: item.value, origin: 'DOCUMENT', confidence: item.confidence === 'HIGH' ? 'HIGH' : 'LOW' }];
  });
}

async function answer(req: Request, res: Response, citizenId: string, channel: Channel) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (text.length < MIN_TEXT) return res.status(400).json({ error: 'Escreva em poucas palavras o que você precisa.' });
    if (text.length > MAX_TEXT) return res.status(400).json({ error: `O texto ficou longo demais. Use até ${MAX_TEXT} letras.` });
    const input: UnderstandInput = {
      text,
      serviceId: idOf(body.serviceId) || undefined,
      cardIds: idsOf(body.cardIds, 10),
      documentSuggestions: documentSuggestionsOf(body.documentSuggestions),
      filled: idsOf(body.filled, 200),
    };
    const data = await understandRequest(citizenId, input, channel);
    // o servidor recebe dados do cadastro da pessoa: fica registrado
    if (channel.kind === 'STAFF') await logAuditEvent({ citizenId, userId: channel.userId, action: 'CITIZEN_ASSIST_PREFILL', resource: 'CITIZEN', success: true });
    res.json({ success: true, data });
  } catch (error) {
    if (error instanceof UnderstandError) return res.status(error.statusCode).json({ error: error.message });
    // só o tipo do erro: nada do que foi escrito vai para o log
    console.error('[assist] falha ao entender o pedido:', error instanceof Error ? error.name : 'erro');
    res.status(500).json({ error: FAILED });
  }
}

router.post('/citizen/assist/understand', citizenAuthMiddleware as any, onlyCitizen, perPerson(30), (req: Request, res: Response) =>
  answer(req, res, (req as any).citizenId, { kind: 'CITIZEN' })
);

router.post('/admin/assist/understand', adminAuthMiddleware as any, requirePermission('protocols:create') as any, perPerson(90), (req: Request, res: Response) => {
  const citizenId = idOf(req.body?.citizenId);
  if (!citizenId) return res.status(400).json({ error: 'Identifique primeiro a pessoa que está sendo atendida.' });
  return answer(req, res, citizenId, { kind: 'STAFF', userId: (req as any).user.id });
});

export default router;
