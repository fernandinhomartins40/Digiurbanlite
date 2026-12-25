/**
 * /api/admin/document-readings — resultado da leitura automática dos documentos
 * para a tela do servidor (aviso; quem decide é o servidor).
 */

import { Router } from 'express';
import { adminAuthMiddleware, hasPermission } from '../middleware/admin-auth';
import { prisma } from '../lib/prisma';
import { canAccessProtocol } from '../services/protocol-access.service';
import { getReadings, kickDocReading, ReadingSource } from '../services/doc-reading/doc-reading.service';

const router = Router();
router.use(adminAuthMiddleware as any);

const SOURCES: ReadingSource[] = ['CITIZEN_DOCUMENT', 'PROTOCOL_DOCUMENT'];

/** Documento do cadastro: quem confere cidadãos. Documento de pedido: quem pode abrir o pedido. */
async function canSeeAll(user: any, source: ReadingSource, ids: string[]): Promise<boolean> {
  if (source === 'CITIZEN_DOCUMENT') return hasPermission(user, 'citizens:verify');
  const documents = await prisma.protocolDocument.findMany({
    where: { id: { in: ids } },
    select: { protocol: { select: { departmentId: true, assignedUserId: true, currentAssignedUserId: true } } },
  });
  const actor = { id: user.id, role: user.role, departmentId: user.departmentId, departmentIds: user.departmentIds };
  return documents.every((document) => canAccessProtocol(actor, document.protocol));
}

router.get('/', async (req, res) => {
  try {
    const source = String(req.query.source || '') as ReadingSource;
    if (!SOURCES.includes(source)) return res.status(400).json({ error: 'Origem inválida' });
    const ids = String(req.query.ids || '')
      .split(',')
      .map((id) => id.trim())
      .filter((id) => /^[A-Za-z0-9_-]{6,64}$/.test(id));
    if (!(await canSeeAll((req as any).user, source, ids))) return res.status(403).json({ error: 'Você não tem acesso a este documento' });
    const readings = await getReadings(source, ids);
    // documento ainda sem leitura: pede para ler logo
    if (readings.length < ids.length) kickDocReading();
    res.json({ success: true, readings });
  } catch (error) {
    console.error('[document-readings]', (error as any)?.code || (error as any)?.name || 'erro');
    res.status(500).json({ error: 'Erro ao carregar a leitura dos documentos' });
  }
});

export default router;
