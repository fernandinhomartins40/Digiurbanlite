/**
 * Rotas Internas - API para chamadas de serviços internos (UltraZend)
 */

import { checkServiceLevel } from '../services/service-access-level';
import { Router, Request, Response } from 'express';
import { ensureDefaultFaqs, getPublishedConfig, listFaqs, matchFaq, recordUnanswered, searchServicesForBot } from '../services/digibot/digibot.service';
import { Prisma } from '@prisma/client';
import { internalAuthMiddleware } from '../middleware/internal-auth';
import { internalTenantContextMiddleware } from '../middleware/internal-tenant-context';
import { ensureProtocolDir, getProtocolFileUrl, uploadDocuments } from '../config/upload';
import { recordNoConsent } from '../services/ai-receipts';
import { AiBlockedError, AiUnavailableError, complete as aiComplete, decide as aiDecide, type KnownValue } from '../services/ai-gateway';
import { NoCreditsError } from '../services/ai-gateway/billing';
import { CITIZEN_KNOWN_SELECT, citizenKnownValues } from '../services/ai-gateway/known-people';
import { runAsTenant, tryGetTenantId } from '../lib/tenant-context';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { validateServiceFormData } from '../lib/json-schema-validator';
import { DocumentUploadService } from '../services/document-upload.service';
import { validateProtocolUniqueness } from '../services/protocol-uniqueness.service';
import { ensureRequiredProtocolDocuments } from '../services/required-protocol-documents.service';
import { protocolModuleService } from '../services/protocol-module.service';
import { syncCitizenPersonIdentity } from '../services/person-identity.service';
import notificationService from '../services/notification.service';
import {
  getProtocolDocuments as getProtocolDocumentsForProtocol,
  uploadDocument as uploadProtocolDocument,
} from '../services/protocol-document.service';
import * as pendingService from '../services/protocol-pending.service';
import {
  PendingResponseError,
  loadAnswerablePending,
  submitPendingDocuments,
  submitPendingText,
} from '../services/pending-response.service';
import * as dataFieldService from '../services/protocol-data-field.service';
import { sanitizeDocumentId, mapUploadedFilesToDocuments } from '../utils/document-mapping';
import { normalizeEmail, normalizeNullableString } from '../utils/identity';
import { keepUnreadable } from '../services/citizen-field-crypto/fields';
import { CardKeyError } from '../services/citizen-cards/card-crypto';
import fs from 'fs';
import path from 'path';


const router = Router();
const documentUploadService = new DocumentUploadService();

// Aplicar middleware de autenticação em todas as rotas
router.use(internalAuthMiddleware);
// Fase 6 Multi-Tenant: corrige o contexto por requisicao (header X-Tenant-Id
// ou derivacao pelo citizenId) — o host interno resolveria sempre p/ default.
router.use(internalTenantContextMiddleware);

const coerceObject = (value: any) => {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }

  return {};
};

// ========================================
// CITIZENS
// ========================================

// GET /api/internal/citizens/:citizenId - Buscar cidadão por ID
router.get('/citizens/:citizenId', async (req: Request, res: Response) => {
  try {
    const { citizenId } = req.params;

    const citizen = await prisma.citizen.findUnique({
      where: { id: citizenId },
      select: {
        id: true,
        name: true,
        cpf: true,
        email: true,
        phone: true,
        phoneSecondary: true,
        birthDate: true,
        address: true,
        municipioId: true,
        isActive: true,
        verificationStatus: true,
        rg: true,
        motherName: true,
        maritalStatus: true,
        occupation: true,
        familyIncome: true,
        avatar: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!citizen) {
      return res.status(404).json({ error: 'Citizen not found' });
    }

    res.json(citizen);
  } catch (error) {
    console.error('[internal.routes] Error in GET /citizens/:citizenId', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/internal/citizens/:citizenId - Atualizar perfil do cidadão
router.put('/citizens/:citizenId', async (req: Request, res: Response) => {
  try {
    const { citizenId } = req.params;
    const updates = req.body;

    // Campos permitidos para atualização
    const allowedFields = [
      'name', 'email', 'phone', 'phoneSecondary', 'birthDate',
      'address', 'rg', 'motherName', 'maritalStatus', 'occupation', 'familyIncome'
    ];

    const dataToUpdate: any = {};
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        dataToUpdate[field] = updates[field];
      }
    }

    // Guardado mas ilegível agora (cifra): quem leu viu vazio; não apagar o que está lá
    if (['rg', 'motherName', 'familyIncome'].some((field) => field in dataToUpdate)) {
      const stored = await prisma.citizen.findFirst({ where: { id: citizenId } });
      if (stored) await keepUnreadable(stored, dataToUpdate);
    }

    // Endereço é um JSON: fazer merge com o endereço atual para permitir atualizações parciais
    // e suportar "pular" no complemento (fluxo envia sem o campo em vez de sobrescrever com "pular").
    if (dataToUpdate.address !== undefined) {
      const incomingAddress = coerceObject(dataToUpdate.address);

      if (incomingAddress && Object.keys(incomingAddress).length > 0) {
        const existing = await prisma.citizen.findUnique({
          where: { id: citizenId },
          select: { address: true },
        });

        const baseAddress = coerceObject(existing?.address);
        dataToUpdate.address = {
          ...(baseAddress as any),
          ...(incomingAddress as any),
        };
      } else {
        // Evita sobrescrever com objeto vazio
        delete dataToUpdate.address;
      }
    }

    const citizen = await prisma.$transaction(async (tx) => {
      const updatedCitizen = await tx.citizen.update({
        where: { id: citizenId },
        data: {
          ...dataToUpdate,
          name:
            dataToUpdate.name !== undefined
              ? normalizeNullableString(dataToUpdate.name) || dataToUpdate.name
              : dataToUpdate.name,
          email:
            dataToUpdate.email !== undefined
              ? normalizeEmail(dataToUpdate.email) || dataToUpdate.email
              : dataToUpdate.email,
          phone:
            dataToUpdate.phone !== undefined
              ? normalizeNullableString(dataToUpdate.phone) || null
              : dataToUpdate.phone,
          rg:
            dataToUpdate.rg !== undefined
              ? normalizeNullableString(dataToUpdate.rg) || null
              : dataToUpdate.rg,
        },
      });

      await syncCitizenPersonIdentity(tx, {
        citizenId,
        currentPersonId: updatedCitizen.personId,
        cpf: updatedCitizen.cpf,
        name: updatedCitizen.name,
        email: updatedCitizen.email,
        phone: updatedCitizen.phone,
        rg: updatedCitizen.rg,
        birthDate: updatedCitizen.birthDate,
        isActive: updatedCitizen.isActive,
      });

      return updatedCitizen;
    });

    res.json(citizen);
  } catch (error) {
    if (error instanceof CardKeyError) return res.status(503).json({ error: 'RG, nome da mãe e renda não podem ser alterados agora.' });
    console.error('[internal.routes] Error in PUT /citizens/:citizenId', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/citizens/:citizenId/family - Composição familiar
router.get('/citizens/:citizenId/family', async (req: Request, res: Response) => {
  try {
    const { citizenId } = req.params;

    const familyMembers = await prisma.familyComposition.findMany({
      where: {
        OR: [
          { headId: citizenId },
          { memberId: citizenId },
        ],
      },
      include: {
        head: {
          select: {
            id: true,
            name: true,
            cpf: true,
            birthDate: true,
          },
        },
        member: {
          select: {
            id: true,
            name: true,
            cpf: true,
            birthDate: true,
          },
        },
      },
    });

    res.json(familyMembers);
  } catch (error) {
    console.error('[internal.routes] Error in GET /citizens/:citizenId/family', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// SERVICES
// ========================================

// GET /api/internal/services/search - Buscar serviços
router.get('/services/search', async (req: Request, res: Response) => {
  try {
    const { query, category, limit = '10' } = req.query;
    const limitNum = parseInt(limit as string, 10);

    let services;
    const selectFields = {
      id: true,
      name: true,
      description: true,
      category: true,
      estimatedDays: true,
      requiresDocuments: true,
      requiredDocuments: true,
      formSchema: true,
      formFieldsConfig: true,
      enabledFields: true,
      moduleType: true,
      department: {
        select: {
          id: true,
          name: true,
        },
      },
    };

    if (query) {
      // Busca tolerante do DigiBot (sem IA): palavras de enchimento, variações,
      // erros de digitação, sinônimos e palavras cadastradas pelo município.
      // Antes era "contém a frase inteira" e "quero o cartão do estudante" não
      // achava "Cartão do Estudante".
      const all = await prisma.serviceSimplified.findMany({
        where: { isActive: true },
        take: 500,
        select: selectFields,
      });
      services = await searchServicesForBot(String(query), all as any[], limitNum);
    } else if (category) {
      // Busca por categoria
      services = await prisma.serviceSimplified.findMany({
        where: {
          isActive: true,
          category: category as string,
        },
        take: limitNum,
        orderBy: { name: 'asc' },
        select: selectFields,
      });
    } else {
      // Listar serviços populares
      services = await prisma.serviceSimplified.findMany({
        where: { isActive: true },
        take: limitNum,
        orderBy: { name: 'asc' },
        select: selectFields,
      });
    }

    res.json(services);
  } catch (error) {
    console.error('[internal.routes] Error in GET /services/search', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/services - Listar serviços
router.get('/services', async (req: Request, res: Response) => {
  try {
    const { limit = '50' } = req.query;
    const limitNum = parseInt(limit as string, 10);

    console.log('[internal.routes] GET /services - limit:', limitNum);

    const services = await prisma.serviceSimplified.findMany({
      where: { isActive: true },
      take: limitNum,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        category: true,
        estimatedDays: true,
        requiresDocuments: true,
        requiredDocuments: true,
        formSchema: true,
        formFieldsConfig: true,
        enabledFields: true,
        moduleType: true,
        department: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    console.log('[internal.routes] GET /services - found:', services.length, 'services');

    if (services.length === 0) {
      console.warn('[internal.routes] GET /services - AVISO: Nenhum serviço ativo encontrado no banco!');
    }

    res.json(services);
  } catch (error) {
    console.error('[internal.routes] Error in GET /services', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ---------------------------------------------------------------- DigiBot: configuração e conhecimento

// GET /api/internal/bot/knowledge — configuração publicada + perguntas frequentes do município
router.get('/bot/knowledge', async (_req: Request, res: Response) => {
  try {
    await ensureDefaultFaqs();
    const [config, faqs] = await Promise.all([getPublishedConfig(), listFaqs(true)]);
    res.json({ config, faqs: faqs.map((f) => ({ id: f.id, question: f.question, answer: f.answer })) });
  } catch (error) {
    console.error('[internal.routes] Error in GET /bot/knowledge', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/internal/bot/faq-match — pergunta frequente que responde ao texto
router.post('/bot/faq-match', async (req: Request, res: Response) => {
  try {
    const query = String(req.body?.query || '').slice(0, 500);
    res.json({ faq: query ? await matchFaq(query) : null });
  } catch (error) {
    console.error('[internal.routes] Error in POST /bot/faq-match', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/internal/bot/unanswered — o bot não entendeu (texto com dados pessoais mascarados)
router.post('/bot/unanswered', async (req: Request, res: Response) => {
  try {
    await recordUnanswered(String(req.body?.text || ''));
    res.json({ success: true });
  } catch (error) {
    console.error('[internal.routes] Error in POST /bot/unanswered', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/services/categories - Listar categorias
router.get('/services/categories', async (req: Request, res: Response) => {
  try {
    const categories = await prisma.serviceSimplified.findMany({
      where: { isActive: true },
      distinct: ['category'],
      select: { category: true },
    });

    const categoryList = categories
      .map(c => c.category)
      .filter(c => c !== null && c !== '')
      .sort();

    res.json(categoryList);
  } catch (error) {
    console.error('[internal.routes] Error in GET /services/categories', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/services/:serviceId - Obter serviço
router.get('/services/:serviceId', async (req: Request, res: Response) => {
  try {
    const { serviceId } = req.params;

    const service = await prisma.serviceSimplified.findUnique({
      where: { id: serviceId },
      include: {
        department: true,
      },
    });

    if (!service) {
      return res.status(404).json({ error: 'Service not found' });
    }

    res.json(service);
  } catch (error) {
    console.error('[internal.routes] Error in GET /services/:serviceId', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// PROTOCOLS
// ========================================

/**
 * Recebe os anexos (multer) e devolve o controle DENTRO do município da
 * chamada. O multer processa o envio em eventos de stream e perde o contexto
 * do município: com arquivos anexados, a busca do serviço caía no município
 * padrão e o bot respondia "Não encontrado" ao confirmar o pedido.
 */
function uploadWithinTenant(req: Request, res: Response, next: (err?: unknown) => void, onError?: (err: any) => void) {
  uploadDocuments(req, res, (err?: unknown) => {
    if (err) return onError ? onError(err) : next(err);
    const tenantId = (req as any).tenantId as string | undefined;
    if (tenantId) return runAsTenant(tenantId, () => next());
    next();
  });
}

// POST /api/internal/protocols - Criar protocolo
router.post(
  '/protocols',
  (req, res, next) => {
    uploadWithinTenant(req, res, next, (err) => {
      console.error('[internal.routes] Multer error in POST /protocols:', err);
      res.status(400).json({
        error: 'Erro ao processar upload de arquivos',
        details: err?.message,
      });
    });
  },
  async (req: Request, res: Response) => {
    try {
      const { citizenId, serviceId, description, customData } = req.body as any;

      if (!citizenId || !serviceId) {
        return res.status(400).json({ error: 'citizenId and serviceId are required' });
      }

      const service = await prisma.serviceSimplified.findUnique({
        where: { id: serviceId },
        include: { department: true },
      });

      if (!service) {
        return res.status(404).json({ error: 'Service not found' });
      }

      // Extrair e limpar dados do formulário (description é campo separado)
      const baseCustomData = coerceObject(customData);
      const cleanedCustomData: Record<string, any> = { ...(baseCustomData as any) };
      delete cleanedCustomData.description;
      delete cleanedCustomData.descricao;

      // Validar formData contra o JSON Schema do serviço (se houver)
      if (Object.keys(cleanedCustomData).length > 0) {
        const validation = validateServiceFormData(service as any, cleanedCustomData);
        if (!validation.valid) {
          return res.status(400).json({
            error: 'Dados do formulário inválidos',
            details: validation.errors,
          });
        }
      }

      const moduleFormData = {
        citizenId,
        ...cleanedCustomData,
      };

      // Nível mínimo do serviço (Bronze/Prata/Ouro) — mesma regra do portal
      const levelBlock = await checkServiceLevel(citizenId, serviceId);
      if (levelBlock) {
        // 400 (não 403): o assistente mostra o texto do erro ao cidadão
        return res.status(400).json({ error: levelBlock.message, reason: levelBlock.reason || 'LEVEL_REQUIRED', minLevel: levelBlock.minLevel });
      }

      // Validação de unicidade (mesma regra do painel do cidadão)
      const uniquenessValidation = await validateProtocolUniqueness(
        citizenId,
        serviceId,
        moduleFormData
      );

      if (!uniquenessValidation.canCreate) {
        return res.status(400).json({
          error: uniquenessValidation.errorMessage || 'Não é possível criar este protocolo',
          reason: uniquenessValidation.reason,
          existingProtocolNumber: uniquenessValidation.existingProtocolNumber,
        });
      }

      // Criar protocolo usando o mesmo pipeline do painel do cidadão
      const result = await protocolModuleService.createProtocolWithModule({
        citizenId,
        serviceId,
        formData: moduleFormData,
        description: description || '',
        createdById: undefined,
        channel: 'BOT',
      });

      const uploadedFiles = ((req as any).files || []) as Express.Multer.File[];

      let documentTypes: string[] = [];
      if ((req.body as any).documentTypes) {
        const raw = (req.body as any).documentTypes;
        if (Array.isArray(raw)) {
          documentTypes = raw;
        } else if (typeof raw === 'string') {
          try {
            const parsed = JSON.parse(raw);
            documentTypes = Array.isArray(parsed) ? parsed : [raw];
          } catch {
            documentTypes = [raw];
          }
        }
      }

      let uploadedDocsResult: any[] = [];
      let uploadErrors: string[] = [];

      if (uploadedFiles.length > 0) {
        try {
          const uploadResult = await documentUploadService.uploadDocumentsToProtocol({
            protocolId: result.protocol.id,
            files: uploadedFiles,
            uploadedBy: citizenId,
            documentTypes,
          });
          uploadedDocsResult = uploadResult.uploadedDocuments || [];
          uploadErrors = uploadResult.errors || [];
        } catch (docErr: any) {
          console.error('[internal.routes] Error uploading protocol documents:', docErr);
          uploadErrors = [docErr?.message || 'Erro ao salvar documentos do protocolo'];
        }
      }

      // Criar pendentes para documentos obrigatórios que não foram enviados
      await ensureRequiredProtocolDocuments(result.protocol.id, service as any, uploadedDocsResult);

      const fullProtocol = await prisma.protocolSimplified.findUnique({
        where: { id: result.protocol.id },
        include: { service: true, department: true },
      });

      // Registrar uma interação pública no protocolo (visível ao cidadão)
      // Isso ajuda a manter o histórico consistente no painel.
      try {
        const citizen = await prisma.citizen.findUnique({
          where: { id: citizenId },
          select: { name: true },
        });

        await prisma.protocolInteraction.create({
          data: {
            protocolId: result.protocol.id,
            type: 'MESSAGE',
            authorType: 'CITIZEN',
            authorId: citizenId,
            authorName: citizen?.name || 'Cidadão',
            message: `Protocolo ${result.protocol.number} criado via DigiBot`,
            isInternal: false,
            isRead: false,
          },
        });
      } catch (interactionErr) {
        console.warn('[internal.routes] Failed to create protocol interaction:', interactionErr);
      }

      const warnings = uploadErrors.filter(Boolean);
      if (warnings.length > 0) {
        console.warn('[internal.routes] Protocol created with warnings:', warnings);
      }

      res.json({ protocol: fullProtocol, warnings });
    } catch (error) {
      console.error('[internal.routes] Error in POST /protocols', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// GET /api/internal/protocols - Listar protocolos do cidadão
router.get('/protocols', async (req: Request, res: Response) => {
  try {
    const { citizenId, limit = '10' } = req.query;
    const limitNum = parseInt(limit as string, 10);

    console.log('[internal.routes] GET /protocols - citizenId:', citizenId, 'limit:', limitNum);

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    const protocols = await prisma.protocolSimplified.findMany({
      where: { citizenId: citizenId as string },
      take: limitNum,
      orderBy: { createdAt: 'desc' },
      include: {
        service: {
          select: {
            id: true,
            name: true,
            category: true,
            estimatedDays: true,
          },
        },
        department: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    console.log('[internal.routes] GET /protocols - found:', protocols.length, 'protocols');

    if (protocols.length === 0) {
      console.warn('[internal.routes] GET /protocols - AVISO: Nenhum protocolo encontrado para o cidadão');
    }

    res.json(protocols);
  } catch (error) {
    console.error('[internal.routes] Error in GET /protocols', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/protocols/number/:protocolNumber - Buscar por número
router.get('/protocols/number/:protocolNumber', async (req: Request, res: Response) => {
  try {
    const { protocolNumber } = req.params;
    const { citizenId } = req.query;

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    const protocol = await prisma.protocolSimplified.findFirst({
      where: {
        number: protocolNumber,
        citizenId: citizenId as string,
      },
      include: {
        service: {
          select: {
            id: true,
            name: true,
            category: true,
            estimatedDays: true,
          },
        },
        department: {
          select: {
            id: true,
            name: true,
          },
        },
        stages: {
          orderBy: { stageOrder: 'asc' },
          select: {
            id: true,
            stageName: true,
            stageOrder: true,
            status: true,
            startedAt: true,
            completedAt: true,
          },
        },
        sla: {
          select: {
            expectedEndDate: true,
            isOverdue: true,
            daysOverdue: true,
          },
        },
        _count: {
          select: {
            pendings: {
              where: {
                status: { in: ['OPEN', 'IN_PROGRESS'] },
                type: { in: ['DOCUMENT', 'INFORMATION', 'CORRECTION', 'VALIDATION', 'PAYMENT'] },
              },
            },
          },
        },
      },
    });

    if (!protocol) {
      return res.status(404).json({ error: 'Protocol not found' });
    }

    res.json(protocol);
  } catch (error) {
    console.error('[internal.routes] Error in GET /protocols/number/:protocolNumber', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/protocols/:protocolId/pendings - Pendencias do protocolo para o bot/canais internos
router.get('/protocols/:protocolId/pendings', async (req: Request, res: Response) => {
  try {
    const { protocolId } = req.params;
    const { citizenId } = req.query;

    const protocol = await prisma.protocolSimplified.findFirst({
      where: {
        id: protocolId,
        ...(citizenId ? { citizenId: citizenId as string } : {}),
      },
    });

    if (!protocol) {
      return res.status(404).json({ error: 'Protocol not found' });
    }

    const pendings = await pendingService.getCitizenPendings(protocolId);
    res.json({ pendings });
  } catch (error) {
    console.error('[internal.routes] Error in GET /protocols/:protocolId/pendings', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/internal/protocols/:protocolId/pendings/:pendingId/resolve - Resolver pendencia textual
router.post('/protocols/:protocolId/pendings/:pendingId/resolve', async (req: Request, res: Response) => {
  try {
    const { protocolId, pendingId } = req.params;
    const { citizenId, resolution } = req.body;

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    const protocol = await prisma.protocolSimplified.findFirst({
      where: { id: protocolId, citizenId },
    });

    if (!protocol) {
      return res.status(404).json({ error: 'Protocolo não encontrado' });
    }

    const pending = await loadAnswerablePending(protocolId, pendingId);
    const updatedPending = await submitPendingText(protocolId, pending, citizenId, resolution);

    res.json({ pending: updatedPending ? pendingService.serializePendingForCitizen(updatedPending as any) : null });
  } catch (error) {
    if (error instanceof PendingResponseError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[internal.routes] Error in POST /protocols/:protocolId/pendings/:pendingId/resolve', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/internal/protocols/:protocolId/pendings/:pendingId/resolve-document - Resolver pendencia com documento
router.post('/protocols/:protocolId/pendings/:pendingId/resolve-document', (req, res, next) => uploadWithinTenant(req, res, next), async (req: Request, res: Response) => {
  const files = Array.isArray(req.files) ? req.files as Express.Multer.File[] : [];
  const discard = () => files.forEach((file) => fs.promises.unlink(file.path).catch(() => undefined));

  try {
    const { protocolId, pendingId } = req.params;
    const citizenId = String(req.body?.citizenId || '');

    if (!citizenId) {
      discard();
      return res.status(400).json({ error: 'citizenId is required' });
    }

    if (files.length === 0) {
      return res.status(400).json({ error: 'Envie o documento solicitado.' });
    }

    const protocol = await prisma.protocolSimplified.findFirst({
      where: { id: protocolId, citizenId },
    });

    if (!protocol) {
      discard();
      return res.status(404).json({ error: 'Protocolo não encontrado' });
    }

    const pending = await loadAnswerablePending(protocolId, pendingId).catch((error) => {
      discard();
      throw error;
    });

    const updatedPending = await submitPendingDocuments(protocolId, pending, citizenId, files, req.body?.fileMetadata);
    res.json({ pending: updatedPending ? pendingService.serializePendingForCitizen(updatedPending as any) : null });
  } catch (error) {
    if (error instanceof PendingResponseError) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    console.error('[internal.routes] Error in POST /protocols/:protocolId/pendings/:pendingId/resolve-document', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});
// POST /api/internal/protocols/:protocolId/comments - Adicionar comentário
router.post('/protocols/:protocolId/comments', async (req: Request, res: Response) => {
  try {
    const { protocolId } = req.params;
    const { citizenId, comment } = req.body;

    if (!comment) {
      return res.status(400).json({ error: 'comment is required' });
    }

    // Atualizar protocolo com comentário no metadata ou criar sistema de comentários
    const protocol = await prisma.protocolSimplified.findUnique({
      where: { id: protocolId },
      select: { customData: true },
    });

    const existingCustomData = coerceObject(protocol?.customData);
    const existingComments = Array.isArray((existingCustomData as any).comments)
      ? (existingCustomData as any).comments
      : [];

    const newComment = {
      citizenId,
      comment,
      createdAt: new Date().toISOString(),
    };

    const updatedCustomData = {
      ...existingCustomData,
      comments: [...existingComments, newComment],
    };

    const updated = await prisma.protocolSimplified.update({
      where: { id: protocolId },
      data: {
        customData: updatedCustomData,
      },
    });

    await prisma.protocolInteraction.create({
      data: {
        protocolId,
        type: 'MESSAGE',
        authorType: 'CITIZEN',
        authorId: citizenId,
        authorName: 'Cidadao',
        message: comment,
        isInternal: false,
        isRead: false,
      },
    });

    res.json({ success: true, protocol: updated, comment: newComment });
  } catch (error) {
    console.error('[internal.routes] Error in POST /protocols/:protocolId/comments', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// NOTIFICATIONS
// ========================================

// GET /api/internal/notifications - Listar notificações
router.get('/notifications', async (req: Request, res: Response) => {
  try {
    const { citizenId, unreadOnly = 'false', limit = '20' } = req.query;
    const limitNum = parseInt(limit as string, 10);

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    const where: any = { citizenId: citizenId as string };
    if (unreadOnly === 'true') {
      where.isRead = false;
    }

    const notifications = await prisma.notification.findMany({
      where,
      take: limitNum,
      orderBy: { createdAt: 'desc' },
    });

    res.json(notifications);
  } catch (error) {
    console.error('[internal.routes] Error in GET /notifications', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// PUT /api/internal/notifications/read - Marcar como lidas
router.put('/notifications/read', async (req: Request, res: Response) => {
  try {
    const { citizenId, notificationIds } = req.body;

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    const where: any = { citizenId };
    if (notificationIds && Array.isArray(notificationIds)) {
      where.id = { in: notificationIds };
    }

    await prisma.notification.updateMany({
      where,
      data: { isRead: true, readAt: new Date() },
    });

    res.json({ success: true });
  } catch (error) {
    console.error('[internal.routes] Error in PUT /notifications/read', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/internal/notifications/dispatch - Enfileirar notificação interna
router.post('/notifications/dispatch', async (req: Request, res: Response) => {
  try {
    const { recipientType, recipientId, type, title, message, data, channels, priority } = req.body || {};

    if (!recipientType || !recipientId || !type || !title || !message) {
      return res.status(400).json({
        error: 'recipientType, recipientId, type, title and message are required',
      });
    }

    if (recipientType !== 'user' && recipientType !== 'citizen') {
      return res.status(400).json({ error: 'recipientType must be user or citizen' });
    }

    await notificationService.notify({
      recipientType,
      recipientId,
      type,
      title,
      message,
      data,
      channels,
      priority,
    });

    res.status(202).json({ success: true });
  } catch (error) {
    console.error('[internal.routes] Error in POST /notifications/dispatch', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// PROTOCOL INTERACTIONS
// ========================================

// GET /api/internal/protocols/:protocolId/interactions - Histórico de interações
router.get('/protocols/:protocolId/interactions', async (req: Request, res: Response) => {
  try {
    const { protocolId } = req.params;
    const { citizenId } = req.query;

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    // Verificar se o protocolo pertence ao cidadão
    const protocol = await prisma.protocolSimplified.findFirst({
      where: { id: protocolId, citizenId: citizenId as string },
    });

    if (!protocol) {
      return res.status(404).json({ error: 'Protocol not found' });
    }

    const interactions = await prisma.protocolInteraction.findMany({
      where: {
        protocolId,
        isInternal: false, // Não mostrar interações internas ao cidadão
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    res.json(interactions);
  } catch (error) {
    console.error('[internal.routes] Error in GET /protocols/:protocolId/interactions', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// DOCUMENTS
// ========================================

// GET /api/internal/citizens/:citizenId/documents - Documentos do cidadão
router.get('/citizens/:citizenId/documents', async (req: Request, res: Response) => {
  try {
    const { citizenId } = req.params;
    const { limit = '20' } = req.query;
    const limitNum = parseInt(limit as string, 10);

    console.log('[internal.routes] GET /citizens/:citizenId/documents - citizenId:', citizenId, 'limit:', limitNum);

    const documents = await prisma.protocolDocument.findMany({
      where: {
        protocol: {
          citizenId,
        },
      },
      include: {
        protocol: {
          select: {
            id: true,
            number: true,
            title: true,
          },
        },
      },
      orderBy: { uploadedAt: 'desc' },
      take: limitNum,
    });

    console.log('[internal.routes] GET /citizens/:citizenId/documents - found:', documents.length, 'documents');

    if (documents.length === 0) {
      console.warn('[internal.routes] GET /citizens/:citizenId/documents - AVISO: Nenhum documento encontrado para o cidadão');
    }

    res.json(documents);
  } catch (error) {
    console.error('[internal.routes] Error in GET /citizens/:citizenId/documents', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/protocols/:protocolId/documents - Documentos de um protocolo
router.get('/protocols/:protocolId/documents', async (req: Request, res: Response) => {
  try {
    const { protocolId } = req.params;
    const { citizenId } = req.query;

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    // Verificar se o protocolo pertence ao cidadão
    const protocol = await prisma.protocolSimplified.findFirst({
      where: { id: protocolId, citizenId: citizenId as string },
    });

    if (!protocol) {
      return res.status(404).json({ error: 'Protocol not found' });
    }

    const documents = await getProtocolDocumentsForProtocol(protocolId);

    res.json(documents);
  } catch (error) {
    console.error('[internal.routes] Error in GET /protocols/:protocolId/documents', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// EVALUATIONS
// ========================================

// GET /api/internal/evaluations/pending - Protocolos concluídos sem avaliação
router.get('/evaluations/pending', async (req: Request, res: Response) => {
  try {
    const { citizenId } = req.query;

    if (!citizenId) {
      return res.status(400).json({ error: 'citizenId is required' });
    }

    // Buscar protocolos concluídos do cidadão que ainda não foram avaliados
    const protocols = await prisma.protocolSimplified.findMany({
      where: {
        citizenId: citizenId as string,
        status: 'CONCLUIDO',
        evaluations: {
          none: {},
        },
      },
      include: {
        service: {
          select: {
            id: true,
            name: true,
          },
        },
        department: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: { concludedAt: 'desc' },
    });

    res.json(protocols);
  } catch (error) {
    console.error('[internal.routes] Error in GET /evaluations/pending', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// POST /api/internal/evaluations - Submeter avaliação
router.post('/evaluations', async (req: Request, res: Response) => {
  try {
    const { protocolId, citizenId, rating, comment } = req.body;

    if (!protocolId || !citizenId || rating === undefined) {
      return res.status(400).json({ error: 'protocolId, citizenId and rating are required' });
    }

    // Verificar se o protocolo pertence ao cidadão e está concluído
    const protocol = await prisma.protocolSimplified.findFirst({
      where: {
        id: protocolId,
        citizenId,
        status: 'CONCLUIDO',
      },
    });

    if (!protocol) {
      return res.status(404).json({ error: 'Protocol not found or not completed' });
    }

    // Verificar se já existe avaliação
    const existingEval = await prisma.protocolEvaluationSimplified.findFirst({
      where: { protocolId },
    });

    if (existingEval) {
      return res.status(400).json({ error: 'Protocol already evaluated' });
    }

    const evaluation = await prisma.protocolEvaluationSimplified.create({
      data: {
        protocolId,
        rating: Math.min(5, Math.max(0, parseInt(String(rating), 10))),
        comment: comment || '',
      },
    });

    res.json(evaluation);
  } catch (error) {
    console.error('[internal.routes] Error in POST /evaluations', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ========================================
// DEPARTMENTS
// ========================================

// GET /api/internal/departments - Listar departamentos (apenas os que têm serviços ativos)
router.get('/departments', async (req: Request, res: Response) => {
  try {
    const departments = await prisma.department.findMany({
      where: {
        isActive: true,
        servicesSimplified: {
          some: { isActive: true },
        },
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        description: true,
        _count: {
          select: {
            servicesSimplified: true,
          },
        },
      },
    });

    res.json(departments);
  } catch (error) {
    console.error('[internal.routes] Error in GET /departments', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// GET /api/internal/departments/:deptId/services - Serviços de um departamento agrupados por categoria
router.get('/departments/:deptId/services', async (req: Request, res: Response) => {
  try {
    const { deptId } = req.params;

    const department = await prisma.department.findUnique({
      where: { id: deptId },
      select: { id: true, name: true, description: true },
    });

    if (!department) {
      return res.status(404).json({ error: 'Department not found' });
    }

    const services = await prisma.serviceSimplified.findMany({
      where: {
        departmentId: deptId,
        isActive: true,
      },
      orderBy: [
        { category: 'asc' },
        { priority: 'desc' },
        { name: 'asc' },
      ],
      select: {
        id: true,
        name: true,
        description: true,
        category: true,
        estimatedDays: true,
        requiresDocuments: true,
        requiredDocuments: true,
        formSchema: true,
        formFieldsConfig: true,
        enabledFields: true,
        moduleType: true,
        serviceType: true,
        icon: true,
        color: true,
        requiresSpecificLocation: true,
        locationLabel: true,
      },
    });

    // Agrupar por categoria
    const grouped: Record<string, any[]> = {};
    for (const service of services) {
      const cat = service.category || 'Geral';
      if (!grouped[cat]) grouped[cat] = [];
      grouped[cat].push(service);
    }

    const categories = Object.entries(grouped).map(([name, items]) => ({
      name,
      count: items.length,
      services: items,
    }));

    res.json({
      department,
      totalServices: services.length,
      categories,
    });
  } catch (error) {
    console.error('[internal.routes] Error in GET /departments/:deptId/services', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================================
// IA (gateway da plataforma) — usada pelo DigiBot. Cobra da carteira do
// município da conversa (tenant resolvido pelo X-Tenant-Id do bot).
// 402 = município sem créditos; 503 = nenhum provedor configurado. Nos dois
// casos o bot segue no caminho determinístico (menus), sem travar o cidadão.
// ============================================================================

function aiError(res: Response, error: any) {
  if (error instanceof z.ZodError) return res.status(400).json({ error: 'Pedido de IA inválido' });
  if (error instanceof AiBlockedError) return res.status(error.status).json({ error: error.message, code: 'AI_BLOCKED', reason: error.code });
  if (error instanceof NoCreditsError) return res.status(402).json({ error: error.message, code: 'NO_CREDITS' });
  if (error instanceof AiUnavailableError) return res.status(503).json({ error: error.message, code: 'AI_UNAVAILABLE' });
  // só o tipo: a mensagem de um erro inesperado pode trazer conteúdo
  console.error('[internal-ai]', error?.code || error?.name);
  return res.status(500).json({ error: 'Não foi possível usar a IA agora.', code: 'AI_ERROR' });
}

/** Finalidades que o bot pode usar */
const BOT_PURPOSES = ['bot_intencao', 'bot_orientacao', 'entender_pedido', 'extrair_campos'] as const;
type BotPurpose = (typeof BOT_PURPOSES)[number];

/** Bot de versão anterior, durante a troca: `task` vira finalidade, com a mesma proteção */
const PURPOSE_OF_TASK: Record<string, BotPurpose> = {
  intent: 'bot_intencao',
  match_service: 'entender_pedido',
  select_option: 'bot_intencao',
  extract_option: 'extrair_campos',
  extract_fields: 'extrair_campos',
  correction_field: 'extrair_campos',
  correction_option: 'extrair_campos',
  correction_value: 'extrair_campos',
  guidance: 'bot_orientacao',
};

const shortText = z.string().max(200).nullish();
const aiBase = {
  purpose: z.enum(BOT_PURPOSES).optional(),
  task: z.string().min(2).max(60).optional(),
  known: z
    .array(
      z.object({
        value: z.string().min(1).max(500),
        kind: z.enum(['PESSOA', 'ENDERECO', 'CPF', 'CNPJ', 'RG', 'SUS', 'PLACA', 'TEL', 'EMAIL', 'CEP', 'CARTAO', 'PROTOCOLO']),
      })
    )
    .max(300)
    .optional(),
  area: z
    .union([
      z.string().max(200),
      z.object({
        departmentCode: shortText,
        departmentName: shortText,
        moduleType: shortText,
        serviceName: shortText,
        formSchema: z.unknown(),
        formData: z.unknown(),
        anonymous: z.boolean().nullish(),
        involvesMinor: z.boolean().nullish(),
      }).partial(),
    ])
    .optional(),
};

const DecideBody = z.object({
  ...aiBase,
  state: z.string().min(1).max(6000),
  instructions: z.string().min(3).max(1000),
  choices: z.record(z.string(), z.string().max(300)).refine((c) => Object.keys(c).length >= 2 && Object.keys(c).length <= 250),
  minConfidence: z.number().min(0).max(1).optional(),
  returnTopOnLowConfidence: z.boolean().optional(),
});

const CompleteBody = z.object({
  ...aiBase,
  system: z.string().max(4000).optional(),
  prompt: z.string().min(1).max(8000),
  json: z.boolean().optional(),
  tier: z.enum(['fast', 'smart']).optional(),
  maxTokens: z.number().int().min(16).max(1200).optional(),
});

/**
 * O cidadão escolhe antes do 1º uso se o assistente pode usar IA (provedores de
 * outras empresas). O bot manda o cidadão da conversa em X-Citizen-Id: sem ele,
 * de outro município ou sem o "sim" → 403 e o bot segue sem IA (menus).
 */
async function botAiContext(req: Request, res: Response) {
  const tenantId = tryGetTenantId();
  const citizenId = req.header('x-citizen-id');
  if (!tenantId || !citizenId) {
    res.status(403).json({ error: 'Falta identificar o cidadão ou o município da conversa', code: 'AI_NO_CITIZEN' });
    return null;
  }
  const citizen = await prisma.citizen.findFirst({
    where: { id: citizenId, tenantId },
    select: { aiConsent: true, ...CITIZEN_KNOWN_SELECT },
  });
  if (citizen?.aiConsent !== true) {
    if (citizen) await recordNoConsent(tenantId, citizenId, String(req.body?.purpose ?? PURPOSE_OF_TASK[String(req.body?.task)] ?? ''));
    res.status(403).json({ error: 'O cidadão não autorizou o uso de IA', code: 'AI_NO_CONSENT' });
    return null;
  }
  // o cadastro dele some do texto mesmo que o bot não o tenha mandado
  return { tenantId, citizenId, known: citizenKnownValues(citizen) };
}

/** Junta corpo e contexto. null = finalidade não reconhecida. */
function botCall<T extends { purpose?: BotPurpose; task?: string; known?: Array<{ value: string; kind: KnownValue['kind'] }> }>(body: T, ctx: { tenantId: string; citizenId: string; known: KnownValue[] }) {
  const purpose = body.purpose ?? (body.task && Object.prototype.hasOwnProperty.call(PURPOSE_OF_TASK, body.task) ? PURPOSE_OF_TASK[body.task] : undefined);
  if (!purpose) return null;
  return { ...body, purpose, known: [...(body.known ?? []), ...ctx.known], tenantId: ctx.tenantId, citizenId: ctx.citizenId, source: 'bot' as const };
}

const NO_PURPOSE = { error: 'Informe para que a IA será usada', code: 'AI_NO_PURPOSE' };

router.post('/ai/decide', async (req: Request, res: Response) => {
  try {
    const ctx = await botAiContext(req, res);
    if (!ctx) return;
    const call = botCall(DecideBody.parse(req.body), ctx);
    if (!call) return res.status(403).json(NO_PURPOSE);
    res.json({ success: true, ...(await aiDecide(call)) });
  } catch (error) {
    aiError(res, error);
  }
});

router.post('/ai/complete', async (req: Request, res: Response) => {
  try {
    const ctx = await botAiContext(req, res);
    if (!ctx) return;
    const call = botCall(CompleteBody.parse(req.body), ctx);
    if (!call) return res.status(403).json(NO_PURPOSE);
    res.json({ success: true, ...(await aiComplete(call)) });
  } catch (error) {
    aiError(res, error);
  }
});

export default router;
