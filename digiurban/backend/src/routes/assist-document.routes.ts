/**
 * Foto do documento → sugestões para os campos do pedido.
 *
 *   POST /api/citizen/assist/read-document   (cidadão)
 *   POST /api/admin/assist/read-document     (servidor, no balcão)
 *
 * A foto fica só na memória, é lida pelo motor da rede interna e descartada: não
 * vai para disco, banco, log nem IA. Se não der para ler, a resposta é 200 com
 * `read: false`, e o pedido segue sem a leitura.
 *
 * O router é montado em /api; o acesso é conferido em cada rota, para não mexer
 * com as outras rotas de /assist.
 */

import '../lib/multer-keep-context';
import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import multer from 'multer';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { adminAuthMiddleware, requirePermission } from '../middleware/admin-auth';
import { citizenAuthMiddleware } from '../middleware/citizen-auth';
import { prisma } from '../lib/prisma';
import { readImageNow } from '../services/doc-reading/doc-reading.service';
import { extractDocument } from '../services/doc-reading/extract';
import { DOC_KIND_LABEL, expectedKindOf } from '../services/doc-reading/rules';
import { suggestFromDocument } from '../services/assist/document-suggestions';

const router = Router();

const MAX_MB = 10;
const NOT_READ = 'Não consegui ler esta foto. Você pode preencher os campos e continuar.';
const NOTHING_FOUND = 'Li o documento, mas não encontrei dados com segurança. Preencha os campos e continue.';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 1, fields: 10, fieldSize: 2000 },
}).single('file');

/** Erro de envio vira frase; o conteúdo do arquivo nunca aparece */
const receiveImage: RequestHandler = (req, res, next) => {
  upload(req, res, (error: any) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `A foto é maior que ${MAX_MB} MB. Tire outra foto ou escolha uma menor.` });
    return res.status(400).json({ error: 'Não consegui receber a foto. Envie uma foto por vez.' });
  });
};

/** É foto mesmo? Confere os primeiros bytes, não a extensão nem o tipo informado */
function isPhoto(buffer: Buffer): boolean {
  if (buffer.length < 100) return false;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true; // JPEG
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return true; // PNG
  return buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP';
}

/** Limite por pessoa (não por IP: a prefeitura inteira sai pela mesma internet) */
const perPerson = (max: number) =>
  rateLimit({
    windowMs: 10 * 60 * 1000,
    max,
    keyGenerator: (req: Request) => {
      const who = (req as any).citizenId || (req as any).userId;
      return `${(req as any).tenantId || 'no-tenant'}:${who || ipKeyGenerator(req.ip || '')}`;
    },
    message: { error: 'Muitas fotos em pouco tempo. Aguarde alguns minutos ou preencha os campos.' },
    standardHeaders: true,
    legacyHeaders: false,
  });

/** A sessão de cidadão também aceita servidor: aqui só o cidadão (o balcão tem a rota dele) */
const onlyCitizen = (req: Request, res: Response, next: NextFunction) => {
  if ((req as any).citizenId) return next();
  res.status(403).json({ error: 'Entre com a sua conta de cidadão para usar a leitura do documento.' });
};

const textOf = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

async function readDocument(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const file = (req as any).file as { buffer: Buffer } | undefined;
    if (!file) return res.status(400).json({ error: 'Envie a foto do documento.' });
    if (!isPhoto(file.buffer)) return res.status(400).json({ error: 'Envie uma foto (JPG, PNG ou WEBP). PDF não é lido aqui.' });
    const serviceId = textOf(req.body?.serviceId, 64);
    if (!serviceId) return res.status(400).json({ error: 'Escolha o serviço antes de enviar a foto.' });

    const service = await prisma.serviceSimplified.findFirst({
      where: { id: serviceId, isActive: true },
      select: { formSchema: true, requiresSpecificLocation: true },
    });
    if (!service) return res.status(404).json({ error: 'Serviço não encontrado.' });

    const documentLabel = textOf(req.body?.document, 200);
    const reading = await readImageNow(file.buffer);
    if (!reading || !reading.lines.length) {
      return res.json({ success: true, data: { read: false, documentKind: null, documentLabel: null, suggestions: [], message: NOT_READ } });
    }
    const extraction = extractDocument(reading.lines, { expectedKind: expectedKindOf(documentLabel) });
    const suggestions = suggestFromDocument({
      formSchema: service.formSchema,
      extraction,
      documentLabel,
      asksSpecificLocation: service.requiresSpecificLocation,
    });
    res.json({
      success: true,
      data: {
        read: true,
        documentKind: extraction.kind,
        documentLabel: DOC_KIND_LABEL[extraction.kind],
        suggestions,
        message: suggestions.length ? null : NOTHING_FOUND,
      },
    });
  } catch (error) {
    // só o tipo do erro: nada do que foi enviado ou lido vai para o log
    console.error('[assist] falha na leitura do documento:', error instanceof Error ? error.constructor.name : 'erro');
    res.status(500).json({ error: NOT_READ });
  }
}

router.post('/citizen/assist/read-document', citizenAuthMiddleware as any, onlyCitizen, perPerson(20), receiveImage, readDocument);
router.post('/admin/assist/read-document', adminAuthMiddleware as any, requirePermission('protocols:create') as any, perPerson(60), receiveImage, readDocument);

export default router;
