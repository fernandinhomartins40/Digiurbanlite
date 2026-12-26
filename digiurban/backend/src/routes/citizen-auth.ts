import { tenantPortalUrl } from '../services/mail/links';
import { Router, Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma';
import * as bcrypt from 'bcryptjs';
import * as jwt from 'jsonwebtoken';
import { DEFAULT_TENANT_ID, runAsPlatform, runAsTenant } from '../lib/tenant-context';
import { TenantService } from '../services/tenant.service';
import { z } from 'zod';
import { AuthenticatedRequest, SuccessResponse, ErrorResponse } from '../types';
import { validateCPF, validateStrongPassword } from '../utils/validators';
import { asyncHandler } from '../utils/express-helpers';
import { BCRYPT_ROUNDS, JWT as JWT_CONFIG } from '../config/security';
import { loginRateLimiter, registerRateLimiter } from '../middleware/rate-limit';
import { accountLockoutMiddleware, recordFailedLogin, resetFailedAttempts } from '../middleware/account-lockout';
import { logLoginSuccess, logLoginFailed, AUDIT_EVENTS, logAuditEvent } from '../utils/audit-logger';
import { sanitizeForLog } from '../utils/logger';
import { transactionalEmailService } from '../lib/email/TransactionalEmailService';
import messageNotificationService from '../lib/messages/MessageNotificationService';
import { getPlatformMail, getTenantMailSettings } from '../services/mail/mail-settings.service';

/** E-mail de contato mostrado ao cidadão: o de respostas do município, senão o da equipe */
async function contactEmailFor(tenantId: string | null) {
  const [tenant, platform] = await Promise.all([getTenantMailSettings(tenantId), getPlatformMail()]);
  return tenant?.replyTo || platform.settings.teamEmail || 'suporte@digiurban.com.br';
}
import { syncCitizenPersonIdentity } from '../services/person-identity.service';
import { keepUnreadable } from '../services/citizen-field-crypto/fields';
import { CardKeyError } from '../services/citizen-cards/card-crypto';
import { sendTemplatedMail } from '../services/mail/templated';
import { countOpenProtocols, cancelOpenProtocols, deleteCitizenAccount, exportCitizenData, ownedDependentIds } from '../services/citizen-privacy.service';
import { citizenTagsAndSuggestions } from '../services/citizen-tags.service';
import { isCpfLike, normalizeCpf, normalizeEmail, normalizeNullableString } from '../utils/identity';
import { citizenAuthMiddleware } from '../middleware/citizen-auth';
import { removeNativeDevices } from '../services/native-push/native-push.service';
import { getAiConsent, reportAnswer, setAiConsent } from '../services/digibot/assistant-privacy.service';
import facePlatformClientService from '../services/face-platform-client.service';
import { autoPromoteToGold, getCitizenAccessLevelSummary } from '../services/citizen-verification.service';

const router = Router();

// ============================================================================
// SESSÃO POR MUNICÍPIO (subdomínios white-label)
// ============================================================================
// Requisito de produto: um cidadão pode estar CADASTRADO em vários municípios
// (mesmo CPF → N vínculos Citizen, via Person global por CPF), mas cada SESSÃO
// pertence a UM município. O cookie é emitido SEM domain compartilhado — fica
// preso ao host que autenticou (saocarlos.digiurban.com.br não compartilha
// sessão com ribeirao.digiurban.com.br). A troca de município re-emite o token.

const CITIZEN_COOKIE = 'digiurban_citizen_token';

function citizenCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: 8 * 60 * 60 * 1000, // 8 horas
    path: '/',
    // SEM domain: sessão presa ao host (isolamento de sessão por município).
  };
}

/** Emite o cookie de sessão de cidadão para um município específico. */
function issueCitizenSession(res: Response, citizen: { id: string; tenantId: string | null }): string {
  const token = jwt.sign(
    {
      citizenId: citizen.id,
      userId: citizen.id, // compat ultrazend-messages
      type: 'citizen',
      userType: 'CITIZEN',
      tenantId: citizen.tenantId || DEFAULT_TENANT_ID,
    },
    process.env.JWT_SECRET!,
    { expiresIn: JWT_CONFIG.CITIZEN_EXPIRES_IN }
  );
  res.cookie(CITIZEN_COOKIE, token, citizenCookieOptions());
  return token;
}

/**
 * Vínculos de um CPF em todos os municípios (visão de plataforma).
 * Um item por município onde o CPF tem cadastro ativo.
 */
async function findCitizenLinksByCpf(cpf: string): Promise<
  Array<{ id: string; tenantId: string | null; name: string; email: string; password: string | null; isActive: boolean; personId: string | null }>
> {
  // inclui desativados só para dizer "procure a prefeitura" (nunca entram)
  return runAsPlatform(async () =>
    prisma.citizen.findMany({
      where: { cpf },
      select: { id: true, tenantId: true, name: true, email: true, password: true, isActive: true, personId: true },
    })
  );
}

/**
 * Vínculos de um EMAIL em todos os municípios (fallback para login por email).
 * Email pode repetir entre municípios; mesma semântica de escolha do CPF.
 */
async function findCitizenLinksByEmail(email: string): Promise<
  Array<{ id: string; tenantId: string | null; name: string; email: string; password: string | null; isActive: boolean; personId: string | null }>
> {
  return runAsPlatform(async () =>
    prisma.citizen.findMany({
      where: { email },
      select: { id: true, tenantId: true, name: true, email: true, password: true, isActive: true, personId: true },
    })
  );
}

// ✅ PADRONIZADO: Schemas de validação alinhados com nomenclatura do banco
const registerSchema = z.object({
  cpf: z.string().min(11, 'CPF deve ter 11 dígitos'),
  name: z.string().min(2, 'Nome deve ter pelo menos 2 caracteres'),
  email: z.string().email('Email inválido'),
  phone: z.string().optional(),
  password: z.string()
    .min(8, 'Senha deve ter pelo menos 8 caracteres')
    .regex(/[A-Z]/, 'Senha deve conter pelo menos uma letra maiúscula')
    .regex(/[a-z]/, 'Senha deve conter pelo menos uma letra minúscula')
    .regex(/\d/, 'Senha deve conter pelo menos um número')
    .regex(/[!@#$%^&*(),.?":{}|<>]/, 'Senha deve conter pelo menos um caractere especial'),
  municipioId: z.string().optional(),
  codigoIbge: z.string().optional(),
  nomeMunicipio: z.string().optional(),
  ufMunicipio: z.string().optional(),
  // ✅ Address com nomenclatura do banco (português)
  address: z
    .object({
      cep: z.string(),
      logradouro: z.string(),
      numero: z.string(),
      complemento: z.string().optional(),
      bairro: z.string(),
      cidade: z.string(),
      uf: z.string(),
      pontoReferencia: z.string().optional()
        })
    .optional()
        });

const loginSchema = z.object({
  login: z.string(), // CPF ou email
  password: z.string()
        });

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Senha atual é obrigatória'),
  newPassword: z.string()
    .min(8, 'Nova senha deve ter pelo menos 8 caracteres')
    .regex(/[A-Z]/, 'Nova senha deve conter pelo menos uma letra maiúscula')
    .regex(/[a-z]/, 'Nova senha deve conter pelo menos uma letra minúscula')
    .regex(/\d/, 'Nova senha deve conter pelo menos um número')
    .regex(/[!@#$%^&*(),.?":{}|<>]/, 'Nova senha deve conter pelo menos um caractere especial')
        });

// POST /api/auth/citizen/register - Cadastro de cidadão (com rate limiting)
router.post('/register', registerRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  try {

    const data = registerSchema.parse(req.body);
    const cleanCpf = normalizeCpf(data.cpf);
    const normalizedEmail = normalizeEmail(data.email) || data.email;
    const normalizedName = normalizeNullableString(data.name) || data.name;
    const normalizedPhone = normalizeNullableString(data.phone);

    // Validar CPF
    if (!cleanCpf || !validateCPF(cleanCpf)) {
      return res.status(400).json({ error: 'CPF inválido' });
    }

    // Verificar se já existe cidadão com esse CPF
    const existingCitizen = await prisma.citizen.findFirst({
      where: {
        cpf: cleanCpf
        }
        });

    if (existingCitizen) {
      // Conta excluída pelo titular: a volta é pelo balcão (com documento na
      // mão) — pelo cadastro, um estranho com o CPF herdaria os pedidos antigos
      if (!existingCitizen.isActive) {
        return res.status(400).json({ error: 'Este CPF tem um cadastro desativado. Para voltar a usar o portal, procure a prefeitura.' });
      }
      return res.status(400).json({ error: 'CPF já cadastrado' });
    }

    // Verificar se já existe cidadão com esse email
    const existingEmail = await prisma.citizen.findFirst({
      where: {
        email: {
          equals: normalizedEmail,
          mode: 'insensitive'
        }
        }
        });

    if (existingEmail) {
      return res.status(400).json({ error: 'Email já cadastrado' });
    }

    // Hash da senha com rounds padronizados (OWASP 2024)
    const hashedPassword = await bcrypt.hash(data.password, BCRYPT_ROUNDS);

    // Multi-tenant: o município (tenant) NÃO é escolhido pelo cidadão — vem do
    // HOST da requisição e é carimbado automaticamente pela Prisma tenant
    // extension no create abaixo. O campo legado `municipioId` (single-tenant)
    // não é mais preenchido no registro; será removido em limpeza futura.

    // Criar cidadão com status de verificação pendente (Bronze)
    const citizen = await prisma.$transaction(async (tx) => {
      const createdCitizen = await tx.citizen.create({
        data: {
          cpf: cleanCpf,
          name: normalizedName,
          email: normalizedEmail,
          phone: normalizedPhone,
          password: hashedPassword,
          address: data.address,
          isActive: true,
          verificationStatus: 'PENDING',
          registrationSource: 'SELF',
        }
      });

      await syncCitizenPersonIdentity(tx, {
        citizenId: createdCitizen.id,
        currentPersonId: createdCitizen.personId,
        cpf: createdCitizen.cpf,
        name: createdCitizen.name,
        email: createdCitizen.email,
        phone: createdCitizen.phone,
        birthDate: createdCitizen.birthDate,
        rg: createdCitizen.rg,
        isActive: createdCitizen.isActive,
      });

      return createdCitizen;
    });

    // Emitir sessão do município onde o cidadão se cadastrou (cookie por host,
    // sem domain compartilhado — sessão presa a este município).
    issueCitizenSession(res, { id: citizen.id, tenantId: citizen.tenantId });

    // Remover senha da resposta
    const { password: _, ...citizenData } = citizen;

    // Log de auditoria: registro de cidadão
    await logAuditEvent({
      citizenId: citizen.id,
      action: AUDIT_EVENTS.CITIZEN_REGISTERED,
      resource: '/api/auth/citizen/register',
      method: 'POST',
      details: {
        cpf: citizen.cpf,
        email: citizen.email
      },
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      success: true
        });

    // 📧 Enviar email de boas-vindas
    try {
      // Multi-tenant: nome do município vem do tenant do cidadão recém-criado
      // (carimbado pela extension), não do singleton legado.
      const tenantOfCitizen = citizen.tenantId
        ? await TenantService.getById(citizen.tenantId)
        : null;
      const portalUrl = await tenantPortalUrl(citizen.tenantId || null);

      // Fila do e-mail transacional (não bloqueia a resposta nem falha o cadastro)
      contactEmailFor(citizen.tenantId || null).then(supportEmail =>
        transactionalEmailService.sendWelcomeEmail(
          '',
          citizen.email,
          citizen.name,
          tenantOfCitizen?.nome || 'DigiUrban',
          portalUrl,
          supportEmail
        )
      ).catch(error => {
        console.error('Erro ao enviar email de boas-vindas:', error);
      });
    } catch (error) {
      console.error('Erro ao processar email de boas-vindas:', error);
      // Não falhamos o cadastro por erro de email
    }

    // ✅ FASE 1: Enviar mensagem de boas-vindas via mensageiro
    try {
      await messageNotificationService.sendWelcomeMessage(citizen.id);
      console.log('✅ Mensagem de boas-vindas enviada via mensageiro');
    } catch (msgError) {
      console.error('Erro ao enviar mensagem de boas-vindas:', msgError);
      // Não falhamos o cadastro por erro de mensagem
    }

    // ✅ Mensagem diferenciada para cidadãos não atribuídos
    const isUnassigned = (req as any).isUnassignedCitizen;
    const requestedMunicipio = (req as any).requestedMunicipio;

    return res.status(201).json({
      success: true,
      message: 'Cadastro realizado com sucesso!',
      data: {
        citizen: citizenData
      }
    });
  } catch (error: unknown) {
    console.error('Erro no cadastro:', sanitizeForLog(error));

    if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
      return res.status(400).json({
        error: 'Dados inválidos',
        details: 'issues' in error ? error.issues : []
        });
    }

    // ✅ Tratamento específico para erros do Prisma
    if (error && typeof error === 'object' && 'code' in error) {
      const prismaError = error as any;

      // P2002: Unique constraint violation
      if (prismaError.code === 'P2002') {
        const fields = prismaError.meta?.target || [];
        return res.status(400).json({
          success: false,
          error: 'DUPLICATE_ENTRY',
          message: `Já existe um registro com ${fields.includes('cpf') ? 'este CPF' : fields.includes('email') ? 'este email' : 'estes dados'} neste município`,
          details: { fields }
        });
      }

      // P2003: Foreign key constraint violation
      if (prismaError.code === 'P2003') {
        return res.status(400).json({
          success: false,
          error: 'INVALID_REFERENCE',
          message: 'Município selecionado não encontrado'
        });
      }
    }

    return res.status(500).json({
      success: false,
      error: 'SYSTEM_ERROR',
      message: 'Erro interno do servidor'
    });
  }
}));

// POST /api/auth/citizen/login - Login INTELIGENTE de cidadão (sem precisar especificar tenant)
router.post('/login', loginRateLimiter, accountLockoutMiddleware('citizen'), asyncHandler(async (req: Request, res: Response) => {
  try {
    const data = loginSchema.parse(req.body);
    const rawLogin = data.login.trim();
    const normalizedCpfLogin = isCpfLike(rawLogin) ? normalizeCpf(rawLogin) : null;
    const normalizedEmailLogin = normalizeEmail(rawLogin);
    const loginIdentifier = normalizedCpfLogin || normalizedEmailLogin || rawLogin;
    const loginConditions = [
      ...(normalizedCpfLogin ? [{ cpf: normalizedCpfLogin }] : []),
      ...(normalizedEmailLogin ? [{ email: normalizedEmailLogin }] : []),
    ];

    if (loginConditions.length === 0) {
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    // ========================================================================
    // RESOLUÇÃO MULTI-MUNICÍPIO (CPF pode ter cadastro em N municípios)
    // ========================================================================
    // Busca TODOS os vínculos do CPF/email (visão de plataforma), valida senha
    // e decide o município:
    //   1. Host de subdomínio identifica um município → login fixo nele
    //   2. Domínio raiz + seleção (X-Tenant-Slug/cookie) → o município escolhido
    //   3. Sem host e sem seleção, com 1 vínculo → esse município
    //   4. Sem host e sem seleção, com 2+ vínculos → 409 pede escolha (lista)
    const allLinks = normalizedCpfLogin
      ? await findCitizenLinksByCpf(normalizedCpfLogin)
      : await findCitizenLinksByEmail(normalizedEmailLogin!);

    // Vínculos cuja senha confere (o cidadão pode ter senhas diferentes por
    // município — só entram os que ele consegue autenticar)
    const authenticated: typeof allLinks = [];
    let inactiveMatch = false;
    for (const link of allLinks) {
      if (link.password && (await bcrypt.compare(data.password, link.password))) {
        if (link.isActive) authenticated.push(link);
        else inactiveMatch = true;
      }
    }

    if (authenticated.length === 0 && inactiveMatch) {
      await logLoginFailed(req, loginIdentifier, 'Cadastro desativado');
      return res.status(403).json({
        error: 'Seu cadastro está desativado. Procure a prefeitura para reativar.',
        code: 'ACCOUNT_INACTIVE',
      });
    }

    if (authenticated.length === 0) {
      await recordFailedLogin('citizen', loginIdentifier);
      await logLoginFailed(req, loginIdentifier, 'Credenciais inválidas');
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }

    // Município do host (subdomínio da prefeitura) — precedência absoluta.
    const requestTenant = req.tenantId && req.tenantId !== DEFAULT_TENANT_ID ? req.tenantId : null;

    let chosen: (typeof authenticated)[number] | undefined;
    if (requestTenant) {
      chosen = authenticated.find((l) => l.tenantId === requestTenant);
      if (!chosen) {
        // CPF válido, mas não tem cadastro NESTE município (subdomínio).
        await logLoginFailed(req, loginIdentifier, 'Sem cadastro neste município');
        return res.status(401).json({
          error: 'Você não possui cadastro nesta prefeitura',
          code: 'NO_LINK_IN_TENANT',
        });
      }
    } else if (authenticated.length === 1) {
      chosen = authenticated[0];
    } else {
      // Múltiplos municípios e nenhum fixado pelo host → o cidadão deve escolher.
      const tenants = await runAsPlatform(async () =>
        Promise.all(
          authenticated.map(async (l) => {
            const t = l.tenantId ? await TenantService.getById(l.tenantId) : null;
            return {
              tenantId: l.tenantId,
              slug: t?.slug || null,
              nome: t?.nome || 'Município',
              nomeMunicipio: t?.nomeMunicipio || '',
              ufMunicipio: t?.ufMunicipio || '',
            };
          })
        )
      );
      return res.status(409).json({
        error: 'Selecione o município',
        code: 'MUNICIPIO_SELECTION_REQUIRED',
        message: 'Seu CPF está cadastrado em mais de um município. Escolha qual deseja acessar.',
        municipios: tenants,
      });
    }

    // Sucesso: emitir sessão do município escolhido.
    await resetFailedAttempts('citizen', chosen.id);
    await logLoginSuccess(req, 'citizen', chosen.id);

    issueCitizenSession(res, { id: chosen.id, tenantId: chosen.tenantId });

    // Cadastro antigo sem a identidade única (Person): completa agora — a
    // biometria e a busca por CPF entre municípios dependem dela
    if (!chosen.personId && chosen.tenantId) {
      const linked = chosen;
      void runAsTenant(linked.tenantId!, async () => {
        const full = await prisma.citizen.findUnique({ where: { id: linked.id } });
        if (!full || full.personId) return;
        await prisma.$transaction((tx) =>
          syncCitizenPersonIdentity(tx, {
            citizenId: full.id,
            currentPersonId: null,
            cpf: full.cpf,
            name: full.name,
            email: full.email,
            phone: full.phone,
            birthDate: full.birthDate,
            rg: full.rg,
            isActive: full.isActive,
          })
        );
      }).catch((error: unknown) => console.warn('[citizen-auth] identidade não completada:', error instanceof Error ? error.message : error));
    }

    // Retornar o cidadão do município escolhido (sem senha)
    const citizenData = await runAsPlatform(async () =>
      prisma.citizen.findFirst({
        where: { id: chosen!.id },
        select: {
          id: true, name: true, email: true, cpf: true, phone: true,
          tenantId: true, isActive: true, verificationStatus: true,
        },
      })
    );

    return res.json({
      success: true,
      message: 'Login realizado com sucesso',
      citizen: citizenData,
      tenantId: chosen.tenantId,
    });
  } catch (error: unknown) {
    console.error('Erro no login:', sanitizeForLog(error));

    if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
      return res.status(400).json({
        error: 'Dados inválidos',
        details: 'issues' in error ? error.issues : []
        });
    }

    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}));

// GET /api/auth/citizen/me - Dados do cidadão logado
router.get('/me', asyncHandler(async (req: Request, res: Response) => {
  try {
    // ✅ Tentar obter token do cookie primeiro, depois do header (fallback)
    let token = req.cookies?.digiurban_citizen_token;

    // Fallback para header (compatibilidade temporária)
    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.substring(7);
      }
    }

    if (!token) {
      return res.status(401).json({ error: 'Token não fornecido' });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as jwt.JwtPayload & { type: string; tenantId: string; citizenId: string };

    if (decoded.type !== 'citizen') {
      return res.status(401).json({ error: 'Token inválido para cidadão' });
    }

    // Buscar dados do cidadão
    const citizen = await prisma.citizen.findFirst({
      where: {
        id: decoded.citizenId,
        isActive: true
      },
      include: {
        protocolsSimplified: {
          select: {
            id: true,
            number: true,
            status: true,
            createdAt: true,
            service: {
              select: {
                id: true,
                name: true
              }
            },
            department: {
              select: {
                id: true,
                name: true
              }
            }
          },
          orderBy: { createdAt: 'desc' },
          take: 10
        },
        familyAsHead: {
          select: {
            id: true,
            relationship: true,
            member: {
              select: {
                id: true,
                name: true,
                cpf: true
              }
            }
          }
        },
        notifications: {
          where: { isRead: false },
          select: {
            id: true,
            title: true,
            message: true,
            createdAt: true
          },
          orderBy: { createdAt: 'desc' },
          take: 10
        }
      }
    });

    if (!citizen) {
      return res.status(404).json({ error: 'Cidadão não encontrado' });
    }

    // Remover senha da resposta
    const { password: _, ...citizenData } = citizen;

    // Multi-tenant: o tenant do cidadão é o carimbado pela extension
    // (citizen.tenantId), resolvido via TenantService. NÃO usar mais o campo
    // legado municipioId nem o municipio_config singleton.
    let tenantInfo = null;
    const effectiveTenantId = citizen.tenantId || decoded.tenantId;
    if (effectiveTenantId) {
      const tenant = await TenantService.getById(effectiveTenantId);
      if (tenant) {
        tenantInfo = {
          id: tenant.id,
          name: tenant.nome,
          nomeMunicipio: tenant.nomeMunicipio,
          ufMunicipio: tenant.ufMunicipio,
          codigoIbge: tenant.codigoIbge,
          status: tenant.status === 'ACTIVE' ? 'active' : 'inactive'
        };
      }
    }

    return res.json({
      citizen: citizenData,
      tenantId: effectiveTenantId,
      tenant: tenantInfo
    });
  } catch (error: unknown) {
    console.error('Erro ao buscar dados do cidadão:', error);

    if (error && typeof error === 'object' && 'name' in error && error.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Token inválido' });
    }

    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}));

// GET /api/auth/citizen/access-level - Critérios reais dos níveis do cidadão
router.get(
  '/access-level',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;

    if (!citizenId) {
      return res.status(401).json({ error: 'Cidadão não autenticado' });
    }

    const accessLevel = await getCitizenAccessLevelSummary(citizenId);

    return res.json({
      success: true,
      data: { accessLevel },
    });
  })
);

// ===================== Biometria facial do cidadão =====================
// O rosto é analisado no servidor (UniFace). O navegador manda só as 3 fotos do
// desafio de prova de vida — antes mandava o vetor e a nota, e o servidor acreditava.

function citizenActor(req: Request) {
  return { type: 'CITIZEN' as const, id: (req as any).citizenId as string };
}

// GET /api/auth/citizen/face-biometry - Minha biometria e meus consentimentos
router.get(
  '/face-biometry',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
    const data = await facePlatformClientService.getCitizenBiometry(citizenId, citizenActor(req));
    return res.json({ success: true, data });
  })
);

// POST /api/auth/citizen/face-biometry/challenge - Desafio da prova de vida (lado sorteado)
router.post(
  '/face-biometry/challenge',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
    const mode = req.body?.mode === 'read' ? 'read' : 'enroll';
    const challenge = await facePlatformClientService.createChallenge(
      mode === 'read' ? `read:citizen:${citizenId}` : `enroll:${citizenId}`,
      citizenActor(req)
    );
    return res.status(201).json({ success: true, data: challenge });
  })
);

// POST /api/auth/citizen/face-biometry - Cadastro pelo próprio cidadão (com consentimento)
router.post(
  '/face-biometry',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    const { frames, challengeId, consentAccepted } = req.body as {
      frames?: string[];
      challengeId?: string;
      consentAccepted?: boolean;
    };

    if (!citizenId) {
      return res.status(401).json({ error: 'Cidadão não autenticado' });
    }

    if (consentAccepted !== true) {
      return res.status(400).json({ error: 'Para cadastrar a biometria é preciso aceitar o termo de uso.' });
    }

    if (!Array.isArray(frames) || frames.length !== 3 || !challengeId) {
      return res.status(400).json({ error: 'A validação ao vivo precisa ser feita de novo. Atualize a página e tente outra vez.' });
    }

    const enrollment: any = await facePlatformClientService.createEnrollment(
      citizenId,
      {
        purpose: 'IDENTITY_VERIFICATION',
        frames,
        challengeId,
        sourceType: 'SELF_SERVICE',
        sourceLabel: 'Autoatendimento do cidadão por vídeo ao vivo',
        consent: {
          relationship: 'TITULAR',
          channel: 'SELF_SERVICE',
          grantedByCitizenId: citizenId,
          evidence: { ip: req.ip, userAgent: String(req.headers['user-agent'] || '').slice(0, 200) },
        },
      },
      citizenActor(req)
    );

    const citizen = await prisma.citizen.findUnique({
      where: { id: citizenId },
      select: {
        verificationStatus: true,
        verifiedBy: true,
      },
    });

    let accessLevel = await getCitizenAccessLevelSummary(citizenId);
    let promotedToGold = false;
    let promotionMessage: string | null = null;

    if (citizen?.verificationStatus === 'VERIFIED' && accessLevel.goldCriteria.eligible) {
      const promotion = await autoPromoteToGold(citizenId, citizen.verifiedBy || null);
      promotedToGold = promotion.success;
      promotionMessage = promotion.message;
      accessLevel = await getCitizenAccessLevelSummary(citizenId);
    }

    return res.status(201).json({
      success: true,
      message: !enrollment?.approved
        ? 'Biometria enviada. Um servidor vai conferir antes de liberar.'
        : promotedToGold
          ? 'Biometria facial validada e nível Ouro liberado'
          : 'Biometria facial validada com sucesso',
      data: {
        enrollment,
        promotedToGold,
        promotionMessage,
        accessLevel,
      },
    });
  })
);

// POST /api/auth/citizen/face-biometry/read - Confirmar que sou eu (1:1)
router.post(
  '/face-biometry/read',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    const { frames, challengeId } = req.body as { frames?: string[]; challengeId?: string };

    if (!citizenId) {
      return res.status(401).json({ error: 'Cidadão não autenticado' });
    }

    if (!Array.isArray(frames) || frames.length !== 3 || !challengeId) {
      return res.status(400).json({ error: 'A validação ao vivo precisa ser feita de novo. Atualize a página e tente outra vez.' });
    }

    const result: any = await facePlatformClientService.verify(
      {
        frames,
        challengeId,
        challengeSubject: `read:citizen:${citizenId}`,
        expectedCitizenId: citizenId,
        purpose: 'IDENTITY_VERIFICATION',
        sourceType: 'SELF_SERVICE_LIVE_READ',
      },
      citizenActor(req)
    );

    return res.json({
      success: true,
      message: result.recognized
        ? 'Biometria confirmada: é você.'
        : result.reviewReason || 'Não foi possível confirmar a sua biometria nesta leitura.',
      data: result,
    });
  })
);

// DELETE /api/auth/citizen/face-biometry - Apagar minha biometria (LGPD art. 18 VI)
router.delete(
  '/face-biometry',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });

    const actor = citizenActor(req);
    for (const purpose of ['IDENTITY_VERIFICATION', 'SCHOOL_SECURITY'] as const) {
      await facePlatformClientService.revokeConsent(citizenId, purpose, 'Exclusão pedida pelo próprio cidadão', actor).catch(() => undefined);
    }
    await facePlatformClientService
      .deleteCitizenBiometry(citizenId, actor, 'Exclusão pedida pelo próprio cidadão')
      .catch((error: any) => {
        if (error?.status !== 404) throw error; // já tinha sido apagada pela revogação
      });

    const citizen = await prisma.citizen.findUnique({ where: { id: citizenId }, select: { verificationStatus: true } });
    let downgradedFromGold = false;
    if (citizen?.verificationStatus === 'GOLD') {
      await prisma.citizen.update({
        where: { id: citizenId },
        data: {
          verificationStatus: 'VERIFIED',
          verificationNotes: 'Biometria facial apagada a pedido do cidadão. Nível Prata até novo cadastro biométrico.',
        },
      });
      downgradedFromGold = true;
    }

    return res.json({
      success: true,
      message: downgradedFromGold
        ? 'Sua biometria foi apagada. Seu nível voltou para Prata; você pode cadastrar de novo quando quiser.'
        : 'Sua biometria foi apagada.',
      data: { downgradedFromGold },
    });
  })
);

// POST /api/auth/citizen/verification/resubmit - Pedir nova conferência depois de recusado
router.post(
  '/verification/resubmit',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });

    const citizen = await prisma.citizen.findUnique({ where: { id: citizenId }, select: { verificationStatus: true, verificationNotes: true } });
    if (!citizen || citizen.verificationStatus !== 'REJECTED') {
      return res.status(400).json({ error: 'Seu cadastro não está recusado.' });
    }

    await prisma.citizen.update({
      where: { id: citizenId },
      data: {
        verificationStatus: 'PENDING',
        verificationNotes: `Nova conferência pedida pelo cidadão em ${new Date().toLocaleDateString('pt-BR')}. Motivo anterior: ${citizen.verificationNotes || '-'}`.slice(0, 500),
      },
    });
    await logAuditEvent({
      citizenId,
      action: 'CITIZEN_VERIFICATION_RESUBMITTED',
      resource: '/api/auth/citizen/verification/resubmit',
      method: 'POST',
      details: { previousReason: citizen.verificationNotes || null },
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      success: true,
    });

    return res.json({ success: true, message: 'Pronto! A prefeitura vai conferir o seu cadastro de novo.' });
  })
);

// POST /api/auth/citizen/change-password - Trocar senha
router.post('/change-password', asyncHandler(async (req: Request, res: Response) => {
  try {
    // ✅ Tentar obter token do cookie primeiro, depois do header (fallback)
    let token = req.cookies?.digiurban_citizen_token;

    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.substring(7);
      }
    }

    if (!token) {
      return res.status(401).json({ error: 'Token não fornecido' });
    }
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as jwt.JwtPayload & { type: string; tenantId: string; citizenId: string };

    if (decoded.type !== 'citizen') {
      return res.status(401).json({ error: 'Token inválido para cidadão' });
    }

    const data = changePasswordSchema.parse(req.body);
    // Buscar cidadão
    const citizen = await prisma.citizen.findFirst({
      where: {
        id: decoded.citizenId,
        isActive: true
      }
    });

    if (!citizen) {
      return res.status(404).json({ error: 'Cidadão não encontrado' });
    }

    // Verificar senha atual
    const validPassword = await bcrypt.compare(data.currentPassword, citizen.password);
    if (!validPassword) {
      // 400 (não 401): o portal trata 401 como sessão vencida e desconectaria a pessoa
      return res.status(400).json({ error: 'Senha atual incorreta' });
    }

    // Verificar se a nova senha é diferente da atual
    const isSamePassword = await bcrypt.compare(data.newPassword, citizen.password);
    if (isSamePassword) {
      return res.status(400).json({ error: 'A nova senha deve ser diferente da senha atual' });
    }

    // Hash da nova senha
    const hashedPassword = await bcrypt.hash(data.newPassword, BCRYPT_ROUNDS);

    // Atualizar senha
    await prisma.citizen.update({
      where: { id: citizen.id },
      data: { password: hashedPassword }
        });

    // Log de auditoria: troca de senha
    await logAuditEvent({
      citizenId: citizen.id,
      action: AUDIT_EVENTS.PASSWORD_CHANGE,
      resource: '/api/auth/citizen/change-password',
      method: 'POST',
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      success: true
        });

    return res.json({
      success: true,
      message: 'Senha alterada com sucesso'
        });
  } catch (error: unknown) {
    console.error('Erro ao trocar senha:', error);

    if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
      return res.status(400).json({
        error: 'Validation error',
        details: error
        });
    }

    if (error && typeof error === 'object' && 'name' in error && error.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Token inválido' });
    }

    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}));

// PUT /api/auth/citizen/profile - Atualizar dados do perfil
// ✅ PADRONIZADO: Schema aceita null para permitir limpeza de dados
const updateProfileSchema = z.object({
  name: z.string().min(2, 'Nome deve ter pelo menos 2 caracteres').optional(),
  email: z.string().email('Email inválido').optional(),
  phone: z.string().nullable().optional(),
  phoneSecondary: z.string().nullable().optional(),
  birthDate: z.string().nullable().optional(),
  rg: z.string().nullable().optional(),
  motherName: z.string().nullable().optional(),
  maritalStatus: z.string().nullable().optional(),
  occupation: z.string().nullable().optional(),
  familyIncome: z.string().nullable().optional(),
  address: z
    .object({
      cep: z.string().optional(),
      logradouro: z.string().optional(),
      numero: z.string().optional(),
      complemento: z.string().optional(),
      bairro: z.string().optional(),
      cidade: z.string().optional(),
      uf: z.string().optional(),
      pontoReferencia: z.string().optional()
        })
    .optional()
        });

router.put('/profile', asyncHandler(async (req: Request, res: Response) => {
  try {
    // ✅ Tentar obter token do cookie primeiro, depois do header (fallback)
    let token = req.cookies?.digiurban_citizen_token;

    if (!token) {
      const authHeader = req.headers.authorization;
      if (authHeader?.startsWith('Bearer ')) {
        token = authHeader.substring(7);
      }
    }

    if (!token) {
      return res.status(401).json({ error: 'Token não fornecido' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as jwt.JwtPayload & { type: string; tenantId: string; citizenId: string };

    if (decoded.type !== 'citizen') {
      return res.status(401).json({ error: 'Token inválido para cidadão' });
    }

    const data = updateProfileSchema.parse(req.body);
    // Buscar cidadão
    const citizen = await prisma.citizen.findFirst({
      where: {
        id: decoded.citizenId,
        isActive: true
      }
    });

    if (!citizen) {
      return res.status(404).json({ error: 'Cidadão não encontrado' });
    }

    // Verificar se o email já está em uso por outro cidadão do mesmo tenant
    if (data.email && data.email !== citizen.email) {
      const normalizedEmail = normalizeEmail(data.email) || data.email;
      const existingEmail = await prisma.citizen.findFirst({
        where: {
          email: {
            equals: normalizedEmail,
            mode: 'insensitive'
          },
          id: { not: citizen.id }
        }
      });

      if (existingEmail) {
        return res.status(400).json({ error: 'Email já está em uso por outro cidadão' });
      }
    }

    // Preparar dados para atualização
    console.log('📝 Dados recebidos para atualização:', sanitizeForLog(data));

    const updateData: any = {};

    // ✅ Campos obrigatórios
    if (data.name) updateData.name = data.name.trim();
    if (data.email) updateData.email = normalizeEmail(data.email) || data.email;

    // ✅ Campos opcionais - aceita null para limpar valores
    if (data.phone !== undefined) updateData.phone = normalizeNullableString(data.phone) || null;
    if (data.phoneSecondary !== undefined) updateData.phoneSecondary = data.phoneSecondary || null;
    if (data.birthDate !== undefined) updateData.birthDate = data.birthDate ? new Date(data.birthDate) : null;
    if (data.rg !== undefined) updateData.rg = normalizeNullableString(data.rg) || null;
    if (data.motherName !== undefined) updateData.motherName = data.motherName || null;
    if (data.maritalStatus !== undefined) updateData.maritalStatus = data.maritalStatus || null;
    if (data.occupation !== undefined) updateData.occupation = data.occupation || null;
    if (data.familyIncome !== undefined) updateData.familyIncome = data.familyIncome || null;
    // Guardado mas ilegível agora (cifra): a tela mostrou vazio; não apagar o que está lá
    await keepUnreadable(citizen, updateData);

    console.log('✅ Dados preparados para Prisma:', sanitizeForLog(updateData));

    // Nome, nascimento, RG e nome da mãe já conferidos pela prefeitura: mudar
    // é permitido, mas o cadastro volta para nova conferência (antes continuava
    // Prata/Ouro com dados que ninguém conferiu)
    const dayOf = (value: Date | string | null | undefined) => (value ? new Date(value).toISOString().slice(0, 10) : '');
    const plain = (value: string | null | undefined) => String(value || '').trim().toLowerCase();
    const identityChanged =
      (updateData.name !== undefined && plain(updateData.name) !== plain(citizen.name)) ||
      (updateData.birthDate !== undefined && dayOf(updateData.birthDate) !== dayOf(citizen.birthDate)) ||
      (updateData.rg !== undefined && plain(updateData.rg).replace(/\W/g, '') !== plain(citizen.rg).replace(/\W/g, '')) ||
      (updateData.motherName !== undefined && plain(updateData.motherName) !== plain(citizen.motherName));
    const needsReview = identityChanged && (citizen.verificationStatus === 'VERIFIED' || citizen.verificationStatus === 'GOLD');
    if (needsReview) {
      updateData.verificationStatus = 'PENDING';
      updateData.verificationNotes = `Dados conferidos alterados pelo cidadão em ${new Date().toLocaleDateString('pt-BR')} (era ${citizen.verificationStatus === 'GOLD' ? 'Ouro' : 'Prata'}).`;
    }
    const previousEmail = citizen.email;
    const emailChanged = updateData.email !== undefined && plain(updateData.email) !== plain(previousEmail);

    // Mesclar endereço existente com novos dados
    if (data.address) {
      updateData.address = {
        ...citizen.address as any,
        ...data.address
        };
    }

    // Atualizar cidadão
    const updatedCitizen = await prisma.$transaction(async (tx) => {
      const updated = await tx.citizen.update({
        where: { id: citizen.id },
        data: updateData
      });

      await syncCitizenPersonIdentity(tx, {
        citizenId: citizen.id,
        currentPersonId: citizen.personId,
        cpf: citizen.cpf,
        name: updated.name,
        email: updated.email,
        phone: updated.phone,
        rg: updated.rg,
        birthDate: updated.birthDate,
        isActive: updated.isActive,
      });

      return updated;
    });

    // Log de auditoria: atualização de perfil
    await logAuditEvent({
      citizenId: citizen.id,
      action: AUDIT_EVENTS.CITIZEN_UPDATED,
      resource: '/api/auth/citizen/profile',
      method: 'PUT',
      details: {
        updatedFields: Object.keys(updateData)
        },
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      success: true
        });

    // E-mail trocado: avisa o endereço antigo (se não foi a pessoa, ela fica sabendo)
    if (emailChanged && previousEmail) {
      sendTemplatedMail({
        template: 'notification',
        to: previousEmail,
        priority: 'critical',
        variables: {
          recipientName: (updatedCitizen.name || '').split(' ')[0],
          title: 'O e-mail do seu cadastro foi trocado',
          message: `O e-mail do seu cadastro no Portal do Cidadão foi trocado para ${updatedCitizen.email}. Se não foi você, troque a sua senha e procure a prefeitura.`,
        },
      }).catch((error) => console.warn('[citizen-auth] aviso de troca de e-mail não enviado:', error?.message || error));
    }

    // Remover senha da resposta
    const { password: _, ...citizenData } = updatedCitizen;

    return res.json({
      success: true,
      message: needsReview
        ? 'Dados salvos. Como você mudou dados já conferidos, a prefeitura vai conferir de novo o seu cadastro.'
        : 'Perfil atualizado com sucesso',
      reviewRequired: needsReview,
      citizen: citizenData
        });
  } catch (error: unknown) {
    // proteção ligada e chave que não abre: recusa, em vez de gravar em texto comum
    if (error instanceof CardKeyError) {
      console.error('[citizen-auth] perfil não gravado: a chave da cifra não abre');
      return res.status(503).json({ error: 'RG, nome da mãe e renda não podem ser alterados agora. Deixe esses campos como estavam para salvar o resto, e avise a prefeitura.' });
    }
    console.error('Erro ao atualizar perfil:', error);

    if (error && typeof error === 'object' && 'name' in error && error.name === 'ZodError') {
      return res.status(400).json({
        error: 'Dados inválidos',
        details: 'issues' in error ? error.issues : []
        });
    }

    if (error && typeof error === 'object' && 'name' in error && error.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Token inválido' });
    }

    return res.status(500).json({ error: 'Erro interno do servidor' });
  }
}));

// GET /api/auth/citizen/my-tags - Minhas etiquetas e serviços sugeridos a partir delas
router.get(
  '/my-tags',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
    const result = await citizenTagsAndSuggestions(citizenId);
    return res.json({ success: true, data: result });
  })
);

// GET /api/auth/citizen/my-data - Baixar uma cópia dos meus dados (LGPD art. 18)
router.get(
  '/my-data',
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
    const data = await exportCitizenData(citizenId);
    if (!data) return res.status(404).json({ error: 'Cidadão não encontrado' });
    await logAuditEvent({
      citizenId,
      action: 'CITIZEN_DATA_EXPORTED',
      resource: '/api/auth/citizen/my-data',
      method: 'GET',
      ip: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
      success: true,
    });
    res.setHeader('Content-Disposition', 'attachment; filename="meus-dados.json"');
    return res.json(data);
  })
);

// POST /api/auth/citizen/delete-account - Excluir a minha conta (LGPD art. 18, VI)
router.post(
  '/delete-account',
  loginRateLimiter,
  citizenAuthMiddleware,
  asyncHandler(async (req: Request, res: Response) => {
    const citizenId = (req as any).citizenId as string | undefined;
    if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });

    const citizen = await prisma.citizen.findUnique({ where: { id: citizenId }, select: { password: true } });
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!citizen || !password || !(await bcrypt.compare(password, citizen.password))) {
      return res.status(400).json({ error: 'Senha incorreta.' });
    }

    // pedidos em andamento não impedem a exclusão (regra das lojas): a tela avisa
    // que serão cancelados e a pessoa confirma (cancelOpenProtocols: true)
    // dependentes sem conta própria saem junto (a política promete apagar a família)
    const dependents = await ownedDependentIds(citizenId);
    const ids = [citizenId, ...dependents];
    const open = (await Promise.all(ids.map(countOpenProtocols))).reduce((sum, n) => sum + n, 0);
    if (open > 0 && req.body?.cancelOpenProtocols !== true) {
      const who = dependents.length ? ' (seus e dos seus dependentes)' : '';
      return res.status(409).json({
        error: `Você tem ${open} pedido${open > 1 ? 's' : ''} em andamento${who}. Ao excluir a conta, ${open > 1 ? 'eles serão cancelados' : 'ele será cancelado'}.`,
        code: 'OPEN_PROTOCOLS',
        openProtocols: open,
      });
    }
    if (open > 0) for (const id of ids) await cancelOpenProtocols(id);

    const context = { ip: req.ip, userAgent: String(req.headers['user-agent'] || '') };
    for (const id of dependents) await deleteCitizenAccount(id, context);
    await deleteCitizenAccount(citizenId, context);

    res.clearCookie(CITIZEN_COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
    if (process.env.NODE_ENV === 'production') {
      res.clearCookie(CITIZEN_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', domain: '.digiurban.com.br' });
    }
    return res.json({ success: true, message: 'Sua conta foi excluída.' });
  })
);

// GET/PUT /api/citizen/auth/ai-consent - Assistente com IA: a escolha do cidadão (null = ainda não respondeu)
router.get('/ai-consent', citizenAuthMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const citizenId = (req as any).citizenId as string | undefined;
  if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
  return res.json(await getAiConsent(citizenId));
}));

router.put('/ai-consent', citizenAuthMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const citizenId = (req as any).citizenId as string | undefined;
  if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
  if (typeof req.body?.accepted !== 'boolean') return res.status(400).json({ error: 'Escolha sim ou não.' });
  return res.json(await setAiConsent(citizenId, req.body.accepted));
}));

// POST /api/citizen/auth/assistant/report - Denunciar uma resposta do assistente
router.post('/assistant/report', citizenAuthMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const citizenId = (req as any).citizenId as string | undefined;
  if (!citizenId) return res.status(401).json({ error: 'Cidadão não autenticado' });
  const messageId = typeof req.body?.messageId === 'string' ? req.body.messageId : '';
  if (!messageId) return res.status(400).json({ error: 'Resposta não informada.' });
  try {
    await reportAnswer({ citizenId, messageId, reason: typeof req.body?.reason === 'string' ? req.body.reason : null });
    return res.json({ success: true, message: 'Obrigado. A prefeitura vai revisar esta resposta.' });
  } catch (error: any) {
    return res.status(error?.status || 500).json({ error: error?.status ? error.message : 'Não foi possível enviar agora.' });
  }
}));

// POST /api/auth/citizen/logout - Logout (limpar cookie)
router.post('/logout', asyncHandler(async (req: Request, res: Response) => {
  // Limpar o cookie novo (por host, sem domain) E o legado (com domain
  // compartilhado) — cobre sessões emitidas antes da mudança de escopo.
  res.clearCookie(CITIZEN_COOKIE, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
  if (process.env.NODE_ENV === 'production') {
    res.clearCookie(CITIZEN_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', domain: '.digiurban.com.br' });
  }

  res.json({
    success: true,
    message: 'Logout realizado com sucesso'
  });
}));

// GET /api/auth/citizen/municipios - Municípios onde o CPF logado tem cadastro
// Base do botão "trocar de município": lista os vínculos do CPF do cidadão
// autenticado, marcando o município atual (o da sessão).
router.get('/municipios', citizenAuthMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const cpf = (req as any).citizen?.cpf as string | undefined;
  const currentTenant = (req as any).tenantId as string | undefined;
  if (!cpf) {
    return res.status(401).json({ error: 'Não autenticado' });
  }

  const links = await findCitizenLinksByCpf(cpf);
  const municipios = await runAsPlatform(async () =>
    Promise.all(
      links.map(async (l) => {
        const t = l.tenantId ? await TenantService.getById(l.tenantId) : null;
        return {
          citizenId: l.id,
          tenantId: l.tenantId,
          slug: t?.slug || null,
          nome: t?.nome || 'Município',
          nomeMunicipio: t?.nomeMunicipio || '',
          ufMunicipio: t?.ufMunicipio || '',
          status: t?.status || 'ACTIVE',
          current: l.tenantId === currentTenant,
        };
      })
    )
  );

  // Só municípios operáveis
  res.json({ success: true, municipios: municipios.filter((m) => m.status === 'ACTIVE' || m.current) });
}));

// POST /api/auth/citizen/switch-municipio - Troca a sessão para outro município
// do mesmo CPF, SEM redigitar senha. Re-emite o cookie com o citizenId do
// vínculo no município alvo. Só permite alvos onde o CPF tem cadastro (o CPF
// da sessão atual é a prova de identidade — a senha já foi validada no login).
router.post('/switch-municipio', citizenAuthMiddleware, asyncHandler(async (req: Request, res: Response) => {
  const cpf = (req as any).citizen?.cpf as string | undefined;
  if (!cpf) {
    return res.status(401).json({ error: 'Não autenticado' });
  }

  const { tenantId } = z.object({ tenantId: z.string().min(1) }).parse(req.body);

  const links = await findCitizenLinksByCpf(cpf);
  const target = links.find((l) => l.tenantId === tenantId);
  if (!target) {
    return res.status(403).json({ error: 'Você não possui cadastro neste município', code: 'NO_LINK_IN_TENANT' });
  }

  const targetTenant = await TenantService.getById(tenantId);
  if (!targetTenant || targetTenant.status !== 'ACTIVE') {
    return res.status(403).json({ error: 'Município indisponível', code: 'TENANT_UNAVAILABLE' });
  }

  // o celular com o app deixa de receber os avisos do município anterior (o app registra de novo no novo)
  if (typeof req.body?.nativePushToken === 'string' && req.body.nativePushToken) {
    await removeNativeDevices({ token: req.body.nativePushToken, citizenId: (req as any).citizen?.id }).catch(() => undefined);
  }
  issueCitizenSession(res, { id: target.id, tenantId: target.tenantId });

  await logAuditEvent({
    citizenId: target.id,
    action: 'citizen_switch_municipio',
    resource: '/api/auth/citizen/switch-municipio',
    method: 'POST',
    details: { fromTenant: (req as any).tenantId, toTenant: tenantId, cpf },
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    success: true,
  }).catch(() => undefined);

  const citizenData = await runAsPlatform(async () =>
    prisma.citizen.findFirst({
      where: { id: target.id },
      select: { id: true, name: true, email: true, cpf: true, tenantId: true },
    })
  );

  res.json({
    success: true,
    message: `Sessão trocada para ${targetTenant.nome}`,
    citizen: citizenData,
    tenantId,
    slug: targetTenant.slug,
  });
}));

// ======================================================================
// RECUPERAÇÃO DE SENHA
// ======================================================================

import { PasswordResetService } from '../services/password-reset.service';
const passwordResetService = new PasswordResetService();

/**
 * POST /api/auth/citizen/forgot-password
 * Solicita recuperação de senha
 */
router.post('/forgot-password', loginRateLimiter, asyncHandler(async (req: Request, res: Response) => {
  try {
    const { email } = z.object({
      email: z.string().email('Email inválido')
    }).parse(req.body);

    const result = await passwordResetService.createResetToken({
      email,
      userType: 'citizen'
    });

    res.json(result);

  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        message: error.issues[0]?.message || 'Dados inválidos'
      });
      return;
    }

    console.error('Error in forgot-password:', error);
    res.status(500).json({
      success: false,
      message: 'Erro ao processar solicitação'
    });
  }
}));

/**
 * POST /api/auth/citizen/validate-reset-token
 * Valida token de recuperação
 */
router.post('/validate-reset-token', asyncHandler(async (req: Request, res: Response) => {
  try {
    const { token } = z.object({
      token: z.string().min(1, 'Token é obrigatório')
    }).parse(req.body);

    const result = await passwordResetService.validateToken({
      token,
      userType: 'citizen'
    });

    res.json(result);

  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        valid: false,
        message: error.issues[0]?.message || 'Dados inválidos'
      });
      return;
    }

    console.error('Error in validate-reset-token:', error);
    res.json({ valid: false });
  }
}));

/**
 * POST /api/auth/citizen/reset-password
 * Redefine senha usando token
 */
router.post('/reset-password', asyncHandler(async (req: Request, res: Response) => {
  try {
    const data = z.object({
      token: z.string().min(1, 'Token é obrigatório'),
      newPassword: z.string()
        .min(8, 'Nova senha deve ter pelo menos 8 caracteres')
        .regex(/[A-Z]/, 'Nova senha deve conter pelo menos uma letra maiúscula')
        .regex(/[a-z]/, 'Nova senha deve conter pelo menos uma letra minúscula')
        .regex(/\d/, 'Nova senha deve conter pelo menos um número')
        .regex(/[!@#$%^&*(),.?":{}|<>]/, 'Nova senha deve conter pelo menos um caractere especial')
    }).parse(req.body);

    const result = await passwordResetService.resetPassword({
      token: data.token,
      newPassword: data.newPassword,
      userType: 'citizen'
    });

    if (!result.success) {
      res.status(400).json(result);
      return;
    }

    // Log de auditoria
    await logAuditEvent({
      action: AUDIT_EVENTS.PASSWORD_CHANGE,
      citizenId: undefined,
      ip: req.ip || 'unknown',
      userAgent: req.get('User-Agent') || 'unknown',
      success: true,
      details: {
        method: 'password_reset',
        userType: 'citizen'
      }
    });

    res.json(result);

  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({
        success: false,
        message: error.issues[0]?.message || 'Dados inválidos'
      });
      return;
    }

    console.error('Error in reset-password:', error);
    res.status(500).json({
      success: false,
      message: 'Erro ao redefinir senha'
    });
  }
}));

export default router;
