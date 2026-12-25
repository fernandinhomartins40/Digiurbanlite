import { checkServiceLevel } from '../services/service-access-level';
import { Router, Response } from 'express';
import { prisma } from '../lib/prisma';
import { citizenAuthMiddleware } from '../middleware/citizen-auth';
import { uploadDocuments } from '../config/upload';
import { AuthenticatedRequest, SuccessResponse, ErrorResponse, WhereCondition } from '../types';
import { validateServiceFormData } from '../lib/json-schema-validator';
import { DocumentUploadService } from '../services/document-upload.service';
import { validateProtocolUniqueness } from '../services/protocol-uniqueness.service';
import { ensureRequiredProtocolDocuments } from '../services/required-protocol-documents.service';
import { situationsForServices } from '../catalog/life-situations';
import { searchServicesForBot } from '../services/digibot/digibot.service';

// REMOVED: generateProtocolNumber - agora usa protocolModuleService.createProtocolWithModule
// REMOVED: ModuleHandler - agora usa protocolModuleService.createProtocolWithModule

// FASE 2 - Interface para serviços de cidadãos
// WhereClause interface removida - usando WhereCondition do sistema centralizado

// Classe de erro para validações de negócio
class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const router = Router();
const documentUploadService = new DocumentUploadService();


// GET /api/services - Listar serviços ativos
router.get('/', async (req, res) => {
  try {
    const { category, search, page = 1, limit = 1000 } = req.query;

    const skip = (Number(page) - 1) * Number(limit);

    // Construir filtros
    const where: WhereCondition = {
      isActive: true
        };

    if (category) {
      where.category = category;
    }

    if (search) {
      where.OR = [
        { name: { contains: search as string } },
        { description: { contains: search as string } },
      ];
    }

    // Buscar serviços com paginação
    const [services, total] = await Promise.all([
      prisma.serviceSimplified.findMany({
        where,
        include: {
          department: {
            select: {
              id: true,
              name: true,
              code: true,
              description: true
        }
      }
        },
        orderBy: [{ priority: 'desc' }, { name: 'asc' }],
        skip,
        take: Number(limit)
        }),
      prisma.serviceSimplified.count({ where }),
    ]);

    return res.json({
      services,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        pages: Math.ceil(total / Number(limit))
        }
        });
  } catch (error) {
    console.error('Erro ao buscar serviços:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// GET /api/services/categories - Listar categorias de serviços
router.get('/categories', async (req, res) => {
  try {
    const categories = await prisma.serviceSimplified.findMany({
      where: {
        isActive: true,
        category: { not: null }
        },
      select: {
        category: true
        },
      distinct: ['category'],
      orderBy: {
        category: 'asc'
        }
        });

    const categoriesWithCount = await Promise.all(
      categories.map(async cat => {
        const count = await prisma.serviceSimplified.count({
          where: {
            isActive: true,
            category: cat.category
        }
        });

        return {
          name: cat.category,
          count
        };
      })
    );

    return res.json({
      categories: categoriesWithCount
        });
  } catch (error) {
    console.error('Erro ao buscar categorias:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// GET /api/services/popular - Serviços mais utilizados
router.get('/popular', async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    // Buscar serviços com mais protocolos
    const popularServices = await prisma.serviceSimplified.findMany({
      where: {
        isActive: true
        },
      include: {
        department: {
          select: {
            id: true,
            name: true
        }
      },
        _count: {
          select: {
            protocols: true
        }
      }
        },
      orderBy: {
        protocols: {
          _count: 'desc'
        }
        },
      take: Number(limit)
        });

    return res.json({
      services: popularServices
        });
  } catch (error) {
    console.error('Erro ao buscar serviços populares:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// GET /api/citizen/services/situations - Situações de vida com serviço ativo no município (Plano M3)
router.get('/situations', async (_req, res) => {
  try {
    const services = await prisma.serviceSimplified.findMany({
      where: { isActive: true },
      select: { id: true, name: true, catalogKey: true },
    });
    return res.json({ situations: situationsForServices(services) });
  } catch (error) {
    console.error('Erro ao buscar situações de vida:', error);
    return res.status(500).json({ error: 'Erro ao buscar situações' });
  }
});

// GET /api/citizen/services/search?q= - Busca tolerante (a mesma do DigiBot: erro de digitação, sinônimos)
router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').slice(0, 200);
    if (q.trim().length < 2) return res.json({ services: [] });
    const services = await prisma.serviceSimplified.findMany({
      where: { isActive: true },
      select: {
        id: true, name: true, description: true, category: true, serviceSubtype: true,
        department: { select: { id: true, name: true } },
      },
    });
    return res.json({ services: await searchServicesForBot(q, services, 8) });
  } catch (error) {
    console.error('Erro na busca de serviços:', error);
    return res.status(500).json({ error: 'Erro ao buscar serviços' });
  }
});

// GET /api/citizen/services/departments/:department/no-data - Buscar serviços SEM_DADOS de um departamento
router.get('/departments/:department/no-data', async (req, res) => {
  try {
    const { department } = req.params;

    // Converter slug para code (saude  SAUDE, assistencia-social  ASSISTENCIA_SOCIAL)
    const departmentCode = department.toUpperCase().replace(/-/g, '_');

    // Buscar departamento pelo code
    // findFirst: unique agora é composta [tenantId, code]; a extension escopa pelo tenant
    const dept = await prisma.department.findFirst({
      where: { code: departmentCode }
    });

    if (!dept) {
      return res.status(404).json({
        success: false,
        error: 'Departamento não encontrado'
      });
    }

    // Buscar serviços SEM_DADOS do departamento
    const services = await prisma.serviceSimplified.findMany({
      where: {
        departmentId: dept.id,
        serviceType: 'SEM_DADOS',
        isActive: true
      },
      include: {
        department: {
          select: {
            id: true,
            name: true,
            code: true
          }
        }
      },
      orderBy: {
        name: 'asc'
      }
    });

    return res.json({
      success: true,
      services
    });
  } catch (error) {
    console.error('Erro ao buscar serviços SEM_DADOS:', error);
    return res.status(500).json({
      success: false,
      error: 'Erro interno do servidor'
    });
  }
});


// GET /api/services/:id - Detalhes de um serviço específico
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const service = await prisma.serviceSimplified.findFirst({
      where: {
        id,
        isActive: true
        },
      include: {
        department: {
          select: {
            id: true,
            name: true,
            description: true
        }
      },
        _count: {
          select: {
            protocols: true
        }
      }
        }
        });

    if (!service) {
      return res.status(404).json({ error: 'Serviço não encontrado' });
    }

    // Buscar estatísticas do serviço
    const stats = await prisma.protocolSimplified.groupBy({
      by: ['status'],
      where: {
        serviceId: id
        },
      _count: {
        status: true
        }
        });

    // Calcular tempo médio de conclusão
    const completedProtocols = await prisma.protocolSimplified.findMany({
      where: {
        serviceId: id,
        status: 'CONCLUIDO',
        concludedAt: { not: null }
        },
      select: {
        createdAt: true,
        concludedAt: true
        }
      });

    let averageCompletionDays = null;
    if (completedProtocols.length > 0) {
      const totalDays = completedProtocols.reduce((acc, protocol) => {
        const diffTime = protocol.concludedAt!.getTime() - protocol.createdAt.getTime();
        const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        return acc + diffDays;
      }, 0);
      averageCompletionDays = Math.round(totalDays / completedProtocols.length);
    }

    // Converter formSchema de JSON Schema para formato fields[] do frontend
    let formSchemaConverted = service.formSchema;
    if (service.formSchema && typeof service.formSchema === 'object' && 'properties' in service.formSchema) {
      const properties = (service.formSchema as any).properties || {};
      const required = (service.formSchema as any).required || [];

      // Filtrar campos habilitados se formFieldsConfig existir
      let enabledFieldIds: string[] | null = null;
      if (service.formFieldsConfig && Array.isArray(service.formFieldsConfig)) {
        // Se tiver formFieldsConfig, usar apenas campos com enabled: true
        enabledFieldIds = (service.formFieldsConfig as any[])
          .filter((field: any) => field.enabled === true)
          .map((field: any) => field.id);
      } else if (service.enabledFields && Array.isArray(service.enabledFields)) {
        // Fallback: usar enabledFields se existir
        enabledFieldIds = service.enabledFields as string[];
      }

      // SEPARAR: citizen fields de custom fields para evitar duplicação
      const citizenFields: string[] = [];
      const customFields: any[] = [];

      // Lista completa de campos citizen (legacy + prefixados)
      const citizenFieldNames = [
        // Formato legacy (sem prefixo)
        'nome', 'cpf', 'rg', 'dataNascimento', 'email', 'telefone',
        'telefoneSecundario', 'cep', 'logradouro', 'numero', 'complemento',
        'bairro', 'cidade', 'uf', 'nomeMae', 'estadoCivil', 'profissao', 'rendaFamiliar',
        // Formato com prefixo citizen_*
        'citizen_name', 'citizen_cpf', 'citizen_rg', 'citizen_birthdate',
        'citizen_email', 'citizen_phone', 'citizen_phonesecondary',
        'citizen_zipcode', 'citizen_address', 'citizen_addressnumber',
        'citizen_addresscomplement', 'citizen_neighborhood', 'citizen_city',
        'citizen_state', 'citizen_mothername', 'citizen_maritalstatus',
        'citizen_occupation', 'citizen_familyincome'
      ];

      Object.entries(properties)
        .filter(([id]) => {
          // Aplicar filtro de campos habilitados se existir
          if (!enabledFieldIds) return true;
          return enabledFieldIds.includes(id);
        })
        .forEach(([id, prop]: [string, any]) => {
          const lowerCaseId = id.toLowerCase();

          // SEPARAÇÃO: Identificar se é campo citizen (legacy OU prefixado)
          if (lowerCaseId.startsWith('citizen_') || citizenFieldNames.includes(lowerCaseId)) {
            citizenFields.push(id);
          } else {
            // Campo customizado do serviço
            customFields.push({
              id,
              label: prop.title || id,
              type: prop.enum ? 'select' : (prop.type === 'number' ? 'number' : (prop.type === 'string' ? 'text' : prop.type)),
              required: required.includes(id),
              placeholder: prop.description,
              options: prop.enum || undefined,
              mask: prop.mask || undefined,
              // Incluir regras de validação para o frontend
              minLength: prop.minLength,
              maxLength: prop.maxLength,
              min: prop.minimum,
              max: prop.maximum,
              pattern: prop.pattern,
              format: prop.format,
              widget: prop.widget,
              items: prop.items
            });
          }
        });

      // FORMATO FINAL: Separado e sem duplicação
      // citizenFields pode vir de properties OU de formSchema.citizenFields (formato legado)
      const legacyCitizenFields = (service.formSchema as any).citizenFields || [];
      const allCitizenFields = Array.from(new Set([...citizenFields, ...legacyCitizenFields]));

      formSchemaConverted = {
        fields: customFields,  // Apenas campos customizados do serviço
        citizenFields: allCitizenFields  // Lista unificada de citizen_* (sem duplicação)
      };

    }

    // Normalizar requiredDocuments para array
    let normalizedRequiredDocuments = service.requiredDocuments
    if (typeof service.requiredDocuments === 'string') {
      try {
        normalizedRequiredDocuments = JSON.parse(service.requiredDocuments)
      } catch (e) {
        console.error('Erro ao parsear requiredDocuments:', e)
        normalizedRequiredDocuments = []
      }
    }


    // etiqueta exigida para pedir (o portal avisa antes do formulário)
    const requiredTag = service.requiredTagId
      ? await prisma.citizenCategory.findFirst({ where: { id: service.requiredTagId, active: true }, select: { id: true, name: true } })
      : null;

    return res.json({
      service: {
        ...service,
        requiredTag,
        requiredDocuments: normalizedRequiredDocuments,
        formSchema: formSchemaConverted,
        stats: {
          protocolsCount: service._count?.protocols || 0,
          statusDistribution: stats,
          averageCompletionDays
        }
        }
        });
  } catch (error) {
    console.error('Erro ao buscar detalhes do serviço:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// GET /api/services/:id/requirements - Requisitos do serviço
router.get('/:id/requirements', async (req, res) => {
  try {
    const { id } = req.params;

    const service = await prisma.serviceSimplified.findFirst({
      where: {
        id,
        isActive: true
        },
      select: {
        id: true,
        name: true,
        requiredDocuments: true,
        estimatedDays: true
        }
      });

    if (!service) {
      return res.status(404).json({ error: 'Serviço não encontrado' });
    }

    return res.json({
      service: {
        id: service.id,
        name: service.name,
        requiredDocuments: service.requiredDocuments || [],
        estimatedDays: service.estimatedDays
        }
        });
  } catch (error) {
    console.error('Erro ao buscar requisitos do serviço:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// GET /api/services/:id/similar - Serviços similares
router.get('/:id/similar', async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 5 } = req.query;

    // Buscar o serviço atual
    const currentService = await prisma.serviceSimplified.findFirst({
      where: {
        id,
        isActive: true
        },
      select: {
        category: true,
        departmentId: true
        }
      });

    if (!currentService) {
      return res.status(404).json({ error: 'Serviço não encontrado' });
    }

    // Buscar serviços similares (mesma categoria ou departamento)
    const similarServices = await prisma.serviceSimplified.findMany({
      where: {
        isActive: true,
        id: { not: id },
        OR: [{ category: currentService.category }, { departmentId: currentService.departmentId }]
        },
      include: {
        department: {
          select: {
            id: true,
            name: true
        }
      },
        _count: {
          select: {
            protocols: true
        }
      }
        },
      orderBy: {
        protocols: {
          _count: 'desc'
        }
        },
      take: Number(limit)
        });

    return res.json({
      services: similarServices
        });
  } catch (error) {
    console.error('Erro ao buscar serviços similares:', error);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// Middleware de autenticação para rota de solicitação (outras rotas não precisam de auth)
// POST /api/services/:id/request - Solicitar um serviço
// IMPORTANTE: Aplicar middlewares na ordem: upload -> auth -> validação

router.post('/:id/request', (req, res, next) => {
  uploadDocuments(req, res, (err) => {
    if (err) {
      console.error('Erro no Multer:', err);
      return res.status(400).json({
        error: 'Erro ao processar upload de arquivos',
        details: err.message
      });
    }
    next();
  });
}, citizenAuthMiddleware, async (req, res) => {
  try {
    const { id: serviceId } = req.params;
    // ✅ SUPORTE ADMIN: Aceitar adminCitizenId quando admin cria protocolo para cidadão
    let citizenId = (req as any).citizen?.id;
    const adminCitizenId = req.body.adminCitizenId;

    // Se é admin criando para cidadão, usar o adminCitizenId
    if (adminCitizenId && (req as any).user) {
      citizenId = adminCitizenId;
    }

    if (!citizenId) {
      return res.status(401).json({ error: 'Cidadão não autenticado' });
    }

    const service = await prisma.serviceSimplified.findFirst({
      where: {
        id: serviceId,
        isActive: true
      }
      });

    if (!service) {
      return res.status(404).json({ error: 'Serviço não encontrado ou inativo' });
    }

    // Processar arquivos enviados (se houver)
    const uploadedFiles = (req as any).files || [];


    // ✅ EXTRAÇÃO ROBUSTA: Aceitar múltiplos formatos
    let documentTypes: string[] = [];

    // Formato 1: Array documentTypes (preferido)
    if (req.body.documentTypes) {
      documentTypes = typeof req.body.documentTypes === 'string'
        ? JSON.parse(req.body.documentTypes)
        : req.body.documentTypes;
    }
    // Formato 2: Indexed fields documents[i][id]
    else if (uploadedFiles.length > 0) {
      documentTypes = uploadedFiles.map((_: Express.Multer.File, index: number) =>
        (req.body as any)[`documents[${index}][id]`] ||
        (req.body as any)[`documents[${index}][documentId]`] ||
        ''
      ).filter(Boolean);
    }


    // Mapear arquivos para estrutura de attachments
    const attachments = uploadedFiles.map((file: Express.Multer.File, index: number) => {
      const documentType = documentTypes[index];

      if (!documentType) {
        console.warn(`[Service Request] arquivo ${index} sem tipo de documento`);
      }


      return {
        filename: file.filename,
        originalName: file.originalname,
        mimetype: file.mimetype,
        size: file.size,
        path: file.path,
        documentId: documentType || file.originalname
      };
    });


    // Parse customFormData se for string (vindo de FormData)
    let customFormData = req.body.customFormData;
    if (typeof customFormData === 'string') {
      try {
        customFormData = JSON.parse(customFormData);
      } catch (e) {
        console.warn('[Service Request] customFormData ilegível');
        customFormData = {};
      }
    }


    // ============================================================================
    // DOCUMENTAÇÃO: Estrutura do customFormData
    // ============================================================================
    // customFormData deve conter APENAS:
    // 1. Campos específicos do serviço (ex: cartaoSUS, tipoAtendimento, descricao)
    // 2. programId (se for inscrição em programa)
    // 3. linkedCitizens (se houver vinculação de cidadãos estruturada)
    //    Formato: [{ linkedCitizenId, linkType, role, contextData }]
    //
    // customFormData NÃO deve conter:
    // - citizen_name, citizen_cpf, citizen_email, etc. (preenchidos automaticamente pelo backend via citizenId)
    // - Dados do cidadão autenticado (vêm do token JWT httpOnly)
    //
    // O backend enriquece automaticamente com:
    // - citizenId (do token de autenticação)
    // - Dados de composição familiar (familyStatsService)
    // ============================================================================

    // Validar customFormData contra o JSON Schema do serviço (se houver)
    if (customFormData && Object.keys(customFormData).length > 0) {
      const validation = validateServiceFormData(service, customFormData);

      if (!validation.valid) {
        console.warn('[Service Request] Validação falhou:', {
          errorCount: validation.errors.length,
          receivedFields: Object.keys(customFormData),
          serviceName: service.name,
          serviceId: service.id
        });

        return res.status(400).json({
          error: 'Dados do formulário inválidos',
          details: validation.errors,
          // DEBUG INFO: Ajuda a identificar qual campo está falhando
          debug: process.env.NODE_ENV === 'development' ? {
            receivedFields: Object.keys(customFormData),
            failedFields: validation.errors
              .map(e => e.match(/'([^']+)'/)?.[1])
              .filter(Boolean),
            serviceName: service.name
          } : undefined
        });
      }
    }

    const {
      description,
      schedulingData,
      priority = 3
        } = req.body;

    // Parse locationData se for string (vindo de FormData)
    let locationData = req.body.locationData;
    if (typeof locationData === 'string') {
      try {
        locationData = JSON.parse(locationData);
      } catch (e) {
        console.warn('[Service Request] locationData ilegível');
        locationData = undefined;
      }
    }

    if (!description || description.trim().length === 0) {
      return res.status(400).json({ error: 'Descrição é obrigatória' });
    }
    const { protocolModuleService } = await import('../services/protocol-module.service');

    // Preparar formData com citizenId
    const moduleFormData = {
      citizenId,
      ...customFormData
        };


    // Nível mínimo do serviço (Bronze/Prata/Ouro)
    const levelBlock = await checkServiceLevel(citizenId, serviceId);
    if (levelBlock) {
      return res.status(403).json({ error: levelBlock.message, reason: levelBlock.reason || 'LEVEL_REQUIRED', minLevel: levelBlock.minLevel });
    }

    // ✅ VALIDAÇÃO DE UNICIDADE: Verificar se cidadão pode criar este protocolo
    const uniquenessValidation = await validateProtocolUniqueness(
      citizenId,
      serviceId,
      moduleFormData
    );

    if (!uniquenessValidation.canCreate) {
      return res.status(400).json({
        error: uniquenessValidation.errorMessage || 'Não é possível criar este protocolo',
        reason: uniquenessValidation.reason,
        existingProtocolNumber: uniquenessValidation.existingProtocolNumber
      });
    }


    const result = await protocolModuleService.createProtocolWithModule({
      citizenId,
      serviceId,
      formData: moduleFormData,
      description, // Descrição fornecida pelo cidadão
      // No balcão, registra o servidor que atendeu (rastreabilidade)
      createdById: adminCitizenId && (req as any).user ? (req as any).user.id : undefined,
      latitude: locationData?.latitude,
      longitude: locationData?.longitude,
      address: locationData?.address,
      locationSource: locationData?.source === 'PIN' ? 'PIN' : locationData?.source === 'GPS' || locationData?.isGPS ? 'GPS' : undefined,
      attachments: attachments as any,
      // Servidor pedindo em nome do cidadão = balcão; senão, o próprio cidadão no portal
      channel: adminCitizenId && (req as any).user ? 'BALCAO' : 'PORTAL'
        });

    // Persistir documentos reais na tabela protocol_documents
    let uploadedDocsResult: any[] = [];
    if (uploadedFiles.length > 0) {
      try {
        const uploadResult = await documentUploadService.uploadDocumentsToProtocol({
          protocolId: result.protocol.id,
          files: uploadedFiles,
          uploadedBy: citizenId,
          documentTypes
        });
        uploadedDocsResult = uploadResult.uploadedDocuments || [];
      } catch (docErr) {
        console.error('Erro ao salvar documentos do protocolo:', docErr);
      }
    }

    // Criar pendentes para documentos obrigatórios que não foram enviados
    await ensureRequiredProtocolDocuments(result.protocol.id, service, uploadedDocsResult);

    // Buscar protocolo completo
    const fullProtocol = await prisma.protocolSimplified.findUnique({
      where: { id: result.protocol.id },
      include: {
        service: {
          select: {
            id: true,
            name: true,
            description: true,
            estimatedDays: true
        }
      },
        department: {
          select: {
            id: true,
            name: true
        }
      }
      }
        });

    return res.status(201).json({
      success: true,
      message: `Protocolo ${result.protocol.number} gerado com sucesso!`,
      protocol: fullProtocol
        });
  } catch (error) {
    // só o tipo: a mensagem do Prisma repete os dados do pedido
    console.error('Erro ao solicitar serviço:', (error as any)?.code || (error as any)?.name || 'erro');

    // Verificar se é erro de validação de negócio
    if (error instanceof Error) {
      const errorMessage = error.message.toLowerCase();

      // Erros de duplicação/validação devem retornar 400 (Bad Request) ou 409 (Conflict)
      if (
        errorMessage.includes('já está cadastrado') ||
        errorMessage.includes('já existe') ||
        errorMessage.includes('duplicado') ||
        errorMessage.includes('não encontrado') ||
        errorMessage.includes('obrigatório') ||
        errorMessage.includes('inválido')
      ) {
        return res.status(400).json({
          error: error.message,
          details: 'Erro de validação'
        });
      }
    }

    // Outros erros são 500
    return res.status(500).json({
      error: 'Não foi possível enviar o pedido agora. Tente de novo em alguns minutos.'
    });
  }
});

// POST /api/services/:id/favorite - Favoritar serviço (futuro)
router.post('/:id/favorite', async (req, res) => {
  try {
    // Implementação futura para favoritos
    res.json({ message: 'Funcionalidade de favoritos em desenvolvimento' });
  } catch (error) {
    console.error('Erro ao favoritar serviço:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Calcula distância entre dois pontos (fórmula de Haversine)
 * Retorna distância em km
 */
function calculateDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371; // Raio da Terra em km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

export default router;






