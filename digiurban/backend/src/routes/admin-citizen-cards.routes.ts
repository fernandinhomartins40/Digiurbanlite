/**
 * Fichas do cidadão no BALCÃO, durante o atendimento (plano, 4.4 e 5.3).
 *
 *   GET  /api/admin/citizen-cards/:citizenId/for-service/:serviceId   { kinds, options: [{ card, suggestions }] }
 *   POST /api/admin/citizen-cards/:citizenId/drafts                   { serviceId, formData } → { drafts }
 *   POST /api/admin/citizen-cards/:citizenId                          { kind, label?, data, serviceId } → 201 { card }
 *   POST /api/admin/citizen-cards/:citizenId/:cardId/confirm          → { ok }
 *   POST /api/admin/citizen-cards/:citizenId/:cardId/used             { protocolId } → { ok }
 *
 * O servidor NÃO navega pelas fichas: só vê as que servem ao serviço escolhido,
 * e cada abertura fica registrada. Corrigir e apagar é só do cidadão.
 */

import { NextFunction, Request, Response, Router } from 'express';
import { prisma } from '../lib/prisma';
import { adminAuthMiddleware, requirePermission } from '../middleware/admin-auth';
import { CardKeyError } from '../services/citizen-cards/card-crypto';
import { CardError, cardDraftsForService, cardOptionsForService, confirmCard, createCard, recordCardUse } from '../services/citizen-cards/citizen-cards.service';
import { logAuditEvent } from '../utils/audit-logger';

const router = Router();
router.use(adminAuthMiddleware as any, requirePermission('protocols:create') as any);

type Handler = (ctx: { citizenId: string; userId: string }, req: Request, res: Response) => Promise<unknown>;

/** Pessoa do município da sessão + resposta de erro sem conteúdo */
function attend(fallback: string, handler: Handler) {
  return async (req: Request, res: Response, _next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const citizenId = String(req.params.citizenId || '');
      const citizen = await prisma.citizen.findFirst({ where: { id: citizenId, isActive: true }, select: { id: true } });
      if (!citizen) return res.status(404).json({ error: 'Pessoa não encontrada ou com a conta desativada.' });
      return await handler({ citizenId, userId: (req as any).user.id }, req, res);
    } catch (error) {
      if (error instanceof CardError) return res.status(error.statusCode).json({ error: error.message });
      if (error instanceof CardKeyError) return res.status(503).json({ error: 'As fichas não puderam ser abertas agora. Siga preenchendo normalmente.' });
      // só o tipo: a mensagem do Prisma repete os dados enviados
      console.error('[fichas-balcao] falha:', (error as any)?.code || (error as any)?.name || 'erro');
      return res.status(500).json({ error: fallback });
    }
  };
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

router.get('/:citizenId/for-service/:serviceId', attend('Não foi possível carregar as fichas', async ({ citizenId, userId }, req, res) => {
  const serviceId = String(req.params.serviceId);
  const result = await cardOptionsForService(citizenId, serviceId);
  if (result.options.length) {
    await logAuditEvent({
      citizenId,
      userId,
      action: 'CITIZEN_CARD_OPENED',
      resource: 'CITIZEN_DATA_CARD',
      details: { cardIds: result.options.map((option) => option.card.id), serviceId, channel: 'BALCAO' },
      success: true,
    });
  }
  // só o que este serviço usa: a ficha inteira não sai
  return res.json({
    kinds: result.kinds,
    options: result.options.map(({ card, suggestions }) => ({
      card: { id: card.id, kind: card.kind, label: card.label, needsConfirmation: card.needsConfirmation, confirmedAt: card.confirmedAt },
      suggestions,
    })),
  });
}));

router.post('/:citizenId/drafts', attend('Não foi possível conferir o que guardar', async ({ citizenId }, req, res) => {
  const serviceId = textOf(req.body?.serviceId);
  if (!serviceId) return res.status(400).json({ error: 'Serviço não informado' });
  return res.json({ drafts: await cardDraftsForService(citizenId, serviceId, req.body?.formData) });
}));

router.post('/:citizenId', attend('Não foi possível guardar a ficha', async ({ citizenId }, req, res) => {
  const serviceId = textOf(req.body?.serviceId);
  if (!serviceId) return res.status(400).json({ error: 'Serviço não informado' });
  const { kind, label, data } = req.body;
  return res.status(201).json({ card: await createCard(citizenId, { kind, label, data, source: 'STAFF', serviceId }) });
}));

router.post('/:citizenId/:cardId/confirm', attend('Não foi possível confirmar a ficha', async ({ citizenId }, req, res) => {
  await confirmCard(citizenId, String(req.params.cardId));
  return res.json({ ok: true });
}));

router.post('/:citizenId/:cardId/used', attend('Não foi possível registrar o uso da ficha', async ({ citizenId, userId }, req, res) => {
  const protocolId = textOf(req.body?.protocolId);
  if (!protocolId) return res.status(400).json({ error: 'Pedido não informado' });
  await recordCardUse({ citizenId, cardId: String(req.params.cardId), protocolId, staffUserId: userId });
  return res.json({ ok: true });
}));

export default router;
