/**
 * Fichas "Meus dados" do cidadão (imóvel, veículo, negócio).
 *
 *   GET    /api/citizen/data-cards                       minhas fichas, com os usos
 *   POST   /api/citizen/data-cards                       guardar { kind, label?, data, source?, serviceId? }
 *   GET    /api/citizen/data-cards/for-service/:serviceId  fichas que preenchem este serviço
 *   POST   /api/citizen/data-cards/drafts                o que dá para guardar deste pedido { serviceId, formData }
 *   PUT    /api/citizen/data-cards/:id                   alterar { label?, data? }
 *   POST   /api/citizen/data-cards/:id/confirm           "Ainda está certo"
 *   POST   /api/citizen/data-cards/:id/used              usada no pedido { protocolId }
 *   DELETE /api/citizen/data-cards/:id                   apagar
 *
 * O dono vem SEMPRE da sessão do cidadão. Sessão de servidor é recusada: ele
 * não navega pelas fichas. Nada do conteúdo vai para o log.
 */

import { Router, Request, Response } from 'express';
import { citizenAuthMiddleware } from '../middleware/citizen-auth';
import { CardKeyError } from '../services/citizen-cards/card-crypto';
import {
  CardError,
  cardDraftsForService,
  cardOptionsForService,
  confirmCard,
  createCard,
  deleteCard,
  listCardsWithUses,
  MAX_CARDS_PER_KIND,
  recordCardUse,
  updateCard,
} from '../services/citizen-cards/citizen-cards.service';

const router = Router();
router.use(citizenAuthMiddleware as any);

type Handler = (citizenId: string, req: Request, res: Response) => Promise<unknown>;

/** Dono da sessão + resposta de erro sem conteúdo */
function own(fallback: string, handler: Handler) {
  return async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(403).json({ error: 'Somente o próprio cidadão acessa as fichas' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      return await handler(citizenId, req, res);
    } catch (error) {
      if (error instanceof CardError) return res.status(error.statusCode).json({ error: error.message });
      if (error instanceof CardKeyError) {
        console.error('[fichas]', error.message);
        return res.status(503).json({ error: 'Suas fichas não puderam ser abertas agora. Você pode fazer o pedido normalmente.' });
      }
      // só o tipo: a mensagem do Prisma repete os dados enviados
      console.error('[fichas] falha:', (error as any)?.code || (error as any)?.name || 'erro');
      return res.status(500).json({ error: fallback });
    }
  };
}

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

router.get('/', own('Não foi possível carregar as fichas', async (citizenId, _req, res) =>
  res.json({ cards: await listCardsWithUses(citizenId), maxPerKind: MAX_CARDS_PER_KIND })
));

router.post('/', own('Não foi possível guardar a ficha', async (citizenId, req, res) => {
  const { kind, label, data, source, serviceId } = req.body || {};
  const card = await createCard(citizenId, {
    kind,
    label,
    data,
    source: source === 'DOCUMENT' ? 'DOCUMENT' : 'CITIZEN',
    serviceId: textOf(serviceId) || undefined,
  });
  return res.status(201).json({ card });
}));

router.get('/for-service/:serviceId', own('Não foi possível carregar as fichas', async (citizenId, req, res) =>
  res.json(await cardOptionsForService(citizenId, String(req.params.serviceId)))
));

router.post('/drafts', own('Não foi possível conferir o que guardar', async (citizenId, req, res) => {
  const serviceId = textOf(req.body?.serviceId);
  if (!serviceId) return res.status(400).json({ error: 'Serviço não informado' });
  return res.json({ drafts: await cardDraftsForService(citizenId, serviceId, req.body?.formData) });
}));

router.put('/:id', own('Não foi possível alterar a ficha', async (citizenId, req, res) =>
  res.json({ card: await updateCard(citizenId, String(req.params.id), { label: req.body?.label, data: req.body?.data }) })
));

router.post('/:id/confirm', own('Não foi possível confirmar a ficha', async (citizenId, req, res) =>
  res.json({ card: await confirmCard(citizenId, String(req.params.id)) })
));

router.post('/:id/used', own('Não foi possível registrar o uso da ficha', async (citizenId, req, res) => {
  const protocolId = textOf(req.body?.protocolId);
  if (!protocolId) return res.status(400).json({ error: 'Pedido não informado' });
  await recordCardUse({ citizenId, cardId: String(req.params.id), protocolId });
  return res.json({ ok: true });
}));

router.delete('/:id', own('Não foi possível apagar a ficha', async (citizenId, req, res) => {
  await deleteCard(citizenId, String(req.params.id));
  return res.json({ ok: true });
}));

export default router;
