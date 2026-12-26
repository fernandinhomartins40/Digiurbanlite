import './lib/multer-keep-context'; // antes de tudo: upload de arquivos mantém o município (ver o arquivo)
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import http from 'http';
import { initializeSocket } from './socket';
import { requestLoggerMiddleware } from './middleware/request-logger.middleware';
import { logger } from './config/logger.config';
import { apiRateLimiter } from './middleware/rate-limit';

// Load environment variables
dotenv.config();

// SEGURANÇA CRÍTICA: Validar JWT_SECRET obrigatório
if (!process.env.JWT_SECRET) {
  logger.error('FATAL: JWT_SECRET environment variable is required. Set JWT_SECRET in .env file');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3001;

// Trust proxy - CRÍTICO para rate limiting funcionar corretamente atrás de Nginx
// Usar número em vez de true para compatibilidade com express-rate-limit (evita ERR_ERL_PERMISSIVE_TRUST_PROXY)
app.set('trust proxy', 1);

// Regra do navegador para o que o BACKEND devolve: JSON, PDF, planilha e imagem, nunca página.
// Um arquivo enviado que tente rodar script ou buscar algo fora não consegue. A regra das
// páginas fica em frontend/security-headers.js.
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      fontSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      frameSrc: ["'self'"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false, // Permitir iframes para preview de templates
}));

// CORS - aceitar múltiplos domínios com whitelist estrita
const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.CORS_ORIGIN,
  ...(process.env.ALLOWED_ORIGINS?.split(',') || []),
  'http://localhost:3000',
  'http://localhost:3060'
].filter(Boolean) as string[];

// Multi-tenant: cada município é servido em {slug}.TENANT_BASE_DOMAIN. Seria
// inviável cadastrar cada subdomínio na whitelist, então aceitamos DINAMICAMENTE
// qualquer subdomínio (e o apex) do domínio base — é o que o navegador envia como
// Origin ao logar por palmital.digiurban.com.br. Sem isto, o login pelo subdomínio
// morre no middleware CORS com 500 (achado: "Origin ... não permitido pelo CORS").
const tenantBaseDomain = (process.env.TENANT_BASE_DOMAIN || '').trim().toLowerCase();
const isTenantOrigin = (origin: string): boolean => {
  if (!tenantBaseDomain) return false;
  try {
    const host = new URL(origin).hostname.toLowerCase();
    // apex (digiurban.com.br) ou qualquer subdomínio (*.digiurban.com.br)
    return host === tenantBaseDomain || host.endsWith(`.${tenantBaseDomain}`);
  } catch {
    return false;
  }
};

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests sem origin: health checks (Nginx/Docker), SSR (Next.js), mobile apps, Postman
      // CORS é proteção de BROWSER — requests server-to-server nunca enviam Origin
      if (!origin) {
        return callback(null, true);
      }

      if (allowedOrigins.includes(origin) || isTenantOrigin(origin)) {
        callback(null, true);
      } else {
        logger.warn(`CORS bloqueado para origin não autorizado: ${origin}`);
        callback(new Error(`Origin ${origin} não permitido pelo CORS`));
      }
    },
    credentials: true,
    maxAge: 86400 // Cache preflight por 24h
  })
);
// O código da senha nunca sai em resposta nenhuma
import { withoutPasswordHash } from './utils/json-response-guard';
app.set('json replacer', withoutPasswordHash);

// Avisos do navegador sobre a regra de origens do site: antes do limite global, que é da pessoa
import cspReportRoutes from './routes/csp-report.routes';
app.use('/api/csp-report', cspReportRoutes);

// Rate limiting global — por pessoa logada, ou por IP sem sessão (rotas de auth têm limites próprios mais restritos)
app.use('/api', apiRateLimiter);

// Conector do super painel: guarda própria (HMAC), antes do parser global e do contexto de município
import fuseAdminRoutes from './routes/fuse-admin.routes';
app.use('/api/fuse-admin/v1', fuseAdminRoutes);

// Logging estruturado via Winston (substituiu Morgan)
app.use(requestLoggerMiddleware);

// Body parser condicional: pula multipart/form-data (Multer processa)
const conditionalBodyParser = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const contentType = req.headers['content-type'] || '';

  if (contentType.includes('multipart/form-data')) {
    return next();
  }

  express.json({
    limit: '50mb',
    verify: (request, _response, buffer) => {
      // webhooks assinados (VeloMail): a assinatura é calculada sobre os bytes originais
      if ((request as express.Request).url?.startsWith('/api/webhooks/')) (request as any).rawBody = Buffer.from(buffer);
    },
  })(req, res, (err) => {
    if (err) {
      logger.error('Body parser JSON error', { error: err.message, url: req.url });
      return next(err);
    }
    express.urlencoded({ extended: true, limit: '50mb' })(req, res, next);
  });
};

app.use(conditionalBodyParser);
app.use(cookieParser()); // Parser de cookies para httpOnly tokens

// Produção: não devolver consulta/estrutura interna do Prisma em mensagens de erro
import { sanitizeErrorResponse } from './middleware/sanitize-error-response';
app.use(sanitizeErrorResponse);

// Contexto de tenant (Fase 1 Multi-Tenant): popula AsyncLocalStorage + req.tenant
import { tenantContextMiddleware } from './middleware/tenant-context';
app.use(tenantContextMiddleware);

// Status do tenant (Fase 3/8): bloqueia acesso a município suspenso/inativo/
// inadimplente (reativa o achado P3, agora fail-closed e por tenant).
import { tenantStatusMiddleware } from './middleware/tenant-status';
app.use('/api', tenantStatusMiddleware);

// Servir arquivos de upload — acesso autenticado (Fase 0, achado S1 da auditoria)
// ⚠️ Serve de UPLOAD_BASE_DIR (mesma raiz onde os uploads GRAVAM). Antes era
// process.cwd()/uploads fixo — divergia de UPLOAD_BASE_PATH no container e o
// logo do município (gravado lá) nunca era servido (404 → não aparecia).
import { uploadsAccessMiddleware } from './middleware/uploads-access';
import { UPLOAD_BASE_DIR } from './config/upload';
app.use('/uploads', uploadsAccessMiddleware, express.static(UPLOAD_BASE_DIR));

// Health check
app.get('/health', (_req, res: express.Response) => {
  res.status(200).json({
    status: 'OK',
    message: 'DigiUrban Backend API is running',
    timestamp: new Date().toISOString()
        });
});

// ============================================================
// HANDLER REGISTRY - REMOVIDO
// ============================================================
// Sistema de handlers legado foi substituído pelo sistema de templates
// Handlers não são mais necessários - rotas geradas consomem ServiceSimplified.formSchema dinamicamente

// ============================================================
// CARREGAMENTO DE ROTAS - Single Tenant Mode
// ============================================================
logger.info('Loading routes...');

// Rota de teste
app.get('/api/test', (_req, res) => {
  res.json({ status: 'OK', message: 'DigiUrban Single-Tenant Backend', timestamp: new Date().toISOString() });
});

// Rotas de autenticação (ESSENCIAIS)
const adminAuthRoutes = require('./routes/admin-auth').default;
const citizenAuthRoutes = require('./routes/citizen-auth').default;

app.use('/api/admin/auth', adminAuthRoutes);
app.use('/api/citizen/auth', citizenAuthRoutes);

// Rotas de preferências do usuário admin
try {
  const adminPreferencesRoutes = require('./routes/admin-preferences').default;
  app.use('/api/admin/preferences', adminPreferencesRoutes);
} catch (error) {
  logger.error('Failed to load admin-preferences routes', { error });
}

// ============================================================
// REGISTRO DE ROTAS — helper para try/catch padronizado
// ============================================================
const failedRoutes: Array<{ prefix: string; modulePath: string }> = [];

function loadRoute(prefix: string, modulePath: string, ...middlewares: express.RequestHandler[]) {
  try {
    const loaded = require(modulePath);
    const router = loaded?.default || loaded;

    if (typeof router !== 'function') {
      throw new Error(`Route module "${modulePath}" does not export a router function`);
    }

    // Middlewares opcionais (ex.: requireFeature) rodam ANTES do router.
    if (middlewares.length > 0) {
      app.use(prefix, ...middlewares, router);
    } else {
      app.use(prefix, router);
    }
  } catch (error) {
    const normalizedError =
      error instanceof Error
        ? {
            name: error.name,
            message: error.message,
            stack: error.stack,
          }
        : { message: String(error) };

    failedRoutes.push({ prefix, modulePath });
    logger.error(`Failed to load route: ${prefix} (${modulePath})`, { error: normalizedError });
  }
}

import { requireFeature, requireAnyFeature } from './middleware/require-feature';

// Rotas internas (Messages Server)
loadRoute('/api/internal', './routes/internal.routes');
// Créditos de IA do município (painel do servidor)
loadRoute('/api/admin/ai-credits', './routes/admin-ai-credits.routes');
// Primeiros passos do município (lista de ativação + cartões do Início)
loadRoute('/api/admin/activation', './routes/activation.routes');
// Busca do painel (Ctrl+K): cidadão, pedido e processo interno no escopo da pessoa
loadRoute('/api/admin/search', './routes/admin-search.routes');
// Minha mesa (Início do servidor): tudo que espera pela pessoa, no escopo dela
loadRoute('/api/admin/workbench', './routes/workbench.routes');
loadRoute('/api/admin/readiness', './routes/readiness.routes'); // cartão "pronto para decidir"
loadRoute('/api/assist-metrics', './routes/assist-metrics.routes');
// Liga/desliga da página Prefeitura em números
try { app.use('/api/admin/city-numbers', require('./routes/public-city-numbers.routes').adminCityNumbersRouter); } catch (error) { logger.error('Failed to load city-numbers admin routes', { error }); }

// Registry — motor de dados orientado a metadados (F2: query + schema)
loadRoute('/api/registry', './routes/registry.routes');

// Pesquisa de preços (IN 65/2021): fontes oficiais na hora + documento do processo interno
loadRoute('/api/prices', './routes/price-research.routes');

// Módulo de Processos Internos (proxy → digiurban-flow)
// Processo interno (substitui o proxy /api/flow do antigo digiurban-flow)
loadRoute('/api/internal-processes', './routes/internal-processes.routes');

// Assistente de IA dos servidores (gateway da plataforma; substitui o proxy do digiurban-ai)
loadRoute('/api/ai', './routes/admin-ai-assistant.routes');

// Administração de fluxos do bot
loadRoute('/api/admin/flows', './routes/admin-flows.routes');

// Página DigiBot do painel (configuração sem JSON, perguntas, palavras, ensinar o bot)
loadRoute('/api/admin/digibot', './routes/admin-digibot.routes');

// Mensagens (conversas)

// Agenda centralizada
loadRoute('/api/agenda', './routes/agenda.routes');

// Avatar
loadRoute('/api/avatar', './routes/avatar.routes');

// Rotas públicas (sem autenticação)
loadRoute('/api/public/validate', './routes/public-validation.routes');
// Prefeitura em números (página pública, só agregados; desligada = 404)
loadRoute('/api/public/city-numbers', './routes/public-city-numbers.routes');

// Certificados e assinaturas digitais
try {
  app.use('/api/certificates', require('./routes/certificates.routes').default);
  app.use('/api', require('./routes/my-certificates.routes').default);
  app.use('/api/documents', require('./routes/external-documents.routes').default);
  app.use('/api/external-documents', require('./routes/external-documents.routes').default);
  app.use('/api/documents', require('./routes/document-signing.routes').default);
  app.use('/api/signatures', require('./routes/signatures.routes').default);
} catch (e) {
  logger.error('Failed to load certificates/signing routes', { error: e });
}

// Plataforma (Fase C Multi-Tenant): PlatformUser + gestão de municípios.
// Corte executado (plano 2026-07-13): /api/super-admin/tenants* responde 410.
// Formulários da landing institucional → Super-admin › Leads
loadRoute('/api/leads', './routes/public-leads.routes');
// IA da plataforma (chaves, modelos, cobrança, pacotes) — console /super-admin
loadRoute('/api/platform/ai', './routes/platform-ai.routes');
loadRoute('/api/platform/privacy', './routes/platform-privacy.routes');
loadRoute('/api/admin/document-readings', './routes/admin-document-readings.routes');
loadRoute('/api/platform', './routes/platform');
// Painel de plataforma completo (Fases 1/6 do plano 2026-07-13): detalhe de
// municípios, admins, billing, leads, métricas, schema, migrations, backups.
loadRoute('/api/platform', './routes/platform-panel.routes');

// Super Admin
const superAdminRoutes = require('./routes/super-admin').default;
app.use('/api/super-admin', superAdminRoutes);

// E-mail: só TRANSACIONAL, enviado pelo VeloMail (2026-10-05). O servidor de
// e-mail próprio (caixas, contas, planos, relay) foi desligado: era relay aberto
// e misturava a caixa de entrada de todos os municípios.
{
  const mail = require('./routes/transactional-mail.routes');
  app.use('/api/webhooks', mail.velomailWebhookRouter);
  app.use('/api/platform/mail', mail.platformMailRouter);
  app.use('/api/admin/mail', mail.tenantMailRouter);
}
// Google Maps (Super-admin › Mapas): chaves pelo painel; sem chave = OpenStreetMap
{
  const maps = require('./routes/maps-settings.routes');
  app.use('/api/platform/maps', maps.platformMapsRouter);
  app.use('/api/maps', maps.mapsConfigRouter);
}
// Apps nativos (Android/iOS): aparelhos que recebem push + Super-admin › Apps nativos
loadRoute('/api/native-push', './routes/native-push.routes');
try {
  app.use('/api/platform/native-apps', require('./routes/native-push.routes').platformNativeAppsRouter);
} catch (error) {
  console.error('❌ Falha ao carregar /api/platform/native-apps', error);
}
const mailboxRetired = (_req: express.Request, res: express.Response) =>
  res.status(410).json({ error: 'Caixas de e-mail desativadas. O DigiUrban envia apenas e-mails do sistema (notificações e senhas).' });
app.use(['/api/super-admin/email-subscriptions', '/api/super-admin/email-stats', '/api/super-admin/email/plans', '/api/super-admin/email-server'], mailboxRetired);

// Email Templates
const emailTemplatesRoutes = require('./routes/email-templates').default;
app.use('/api/email-templates', emailTemplatesRoutes);

// Rotas públicas
const publicRoutes = require('./routes/public').default;
app.use('/api/public', publicRoutes);

// ORDEM CRITICA: Rotas mais especificas ANTES de rotas genericas
try {
  const citizenServicesRoutes = require('./routes/citizen-services').default;
  app.use('/api/citizen/services', citizenServicesRoutes);
} catch (e) {
  logger.error('CRITICAL: Failed to load citizen-services routes', { error: e });
  throw e;
}

const serviceRoutes = require('./routes/services').default;
app.use('/api/services', serviceRoutes);

// Stats de departamentos
loadRoute('/api/departments', './routes/department-stats');

// Upload seguro de documentos
loadRoute('/api/document-upload', './routes/document-upload.routes');

// Rotas dinâmicas
loadRoute('/api', './routes/dynamic-services');

// Admin - rotas especificas antes de genericas
loadRoute('/api/admin/users', './routes/admin-users');
loadRoute('/api/admin/departments', './routes/admin-departments');
loadRoute('/api/admin', './routes/admin-management');

// Busca de cidadão
const citizenLookupRoutes = require('./routes/admin-citizen-lookup').default;
app.use('/api/admin/citizen-lookup', citizenLookupRoutes);

// Protocolos - ORDEM CRITICA: especificas antes de genericas
loadRoute('/api/protocols', './routes/protocol-sla');
loadRoute('/api/protocols', './routes/protocol-interactions');
loadRoute('/api/protocols', './routes/protocol-documents');
loadRoute('/api', './routes/protocol-data-fields');
loadRoute('/api/protocols', './routes/protocol-pendings');
loadRoute('/api/protocols', './routes/protocol-stages');
loadRoute('/api/protocols', './routes/protocol-citizen-links.routes');
loadRoute('/api', './routes/document-templates');

// Rotas genericas de protocolos POR ULTIMO (/:id captura tudo)
loadRoute('/api/protocols', './routes/protocols-simplified.routes');

// Rotas adicionais
loadRoute('/api/admin/chamados', './routes/admin-chamados');
loadRoute('/api/departments', './routes/departments-tickets');
loadRoute('/api/admin/relatorios', './routes/admin-reports');
loadRoute('/api/admin/gabinete/painel-prefeito', './routes/admin-gabinete-painel');
// Mapa dos pedidos para todo servidor (no escopo dele; Gabinete vê tudo)
loadRoute('/api/map', './routes/map.routes');
loadRoute('/api/admin/citizens', './routes/admin-citizens');
loadRoute('/api/admin/citizen-documents', './routes/admin-citizen-documents');
loadRoute('/api/admin/citizen-tags', './routes/admin-citizen-tags');
loadRoute('/api/citizens', './routes/citizens');

// Portal do cidadão
loadRoute('/api/citizen/protocols', './routes/citizen-protocols');
loadRoute('/api/citizen/family', './routes/citizen-family');
loadRoute('/api/citizen/family', './routes/family-invites');
loadRoute('/api/citizen/documents', './routes/citizen-documents');
loadRoute('/api/citizen/personal-documents', './routes/citizen-personal-documents');
loadRoute('/api/citizen/notifications', './routes/citizen-notifications');
loadRoute('/api/citizen/location', './routes/citizen-location.routes');
loadRoute('/api/citizen/data-cards', './routes/citizen-data-cards.routes');
loadRoute('/api', './routes/assist-understand.routes');
loadRoute('/api/admin/citizen-cards', './routes/admin-citizen-cards.routes'); // fichas no balcão
loadRoute('/api/admin/service-assist-mode', './routes/service-assist-mode.routes'); // modo de ajuda do serviço
loadRoute('/api/admin/assist-report', './routes/assist-report.routes'); // resultado do assistente
loadRoute('/api/admin/ai-receipts', './routes/admin-ai-receipts.routes'); // recibos do que foi enviado à IA
loadRoute('/api', './routes/assist-document.routes'); // /citizen/assist e /admin/assist (acesso conferido em cada rota)

// Sistema unificado de abas
loadRoute('/api/admin/secretarias', './routes/tab-modules');

// Analytics
loadRoute('/api/protocol-analytics', './routes/protocol-analytics.routes');
loadRoute('/api/analytics', './routes/analytics');

// Complementares
// REMOVIDO (Fase 0, achado do fail-fast): ./routes/custom-modules não existe
// no repositório — registro morto que falhava em todo boot (404 silencioso).
loadRoute('/api/admin/face-platform', './routes/face-platform.routes');
app.use(['/api/admin/email', '/api/admin/email-service', '/api/admin/email-accounts', '/api/admin/email-compose'], mailboxRetired);
loadRoute('/api/integrations', './routes/integrations');
loadRoute('/api/municipality', './routes/municipality-config');
loadRoute('/api/apresentacao', './routes/apresentacao-export');

// Workflows (fonte única: service-workflows)
loadRoute('/api/service-workflows', './routes/service-workflows.routes');

// Catálogo de Apps (ARQUITETURA-DE-PRODUTO.md 6.2)
loadRoute('/api/app-catalog', './routes/app-catalog.routes');

// Notificações
loadRoute('/api/notifications', './routes/notifications.routes');
loadRoute('/api/push', './routes/push-subscriptions.routes');
loadRoute('/api/notifications', './routes/notification-preferences.routes');

// Workers e cron jobs
try { require('./workers/notification.worker'); } catch (e) { logger.error('Failed to start notification worker', { error: e }); }
try { require('./workers/mail.worker').startMailWorker(); } catch (e) { logger.error('Failed to start transactional mail worker', { error: e }); }
try { require('./jobs/notification.jobs'); } catch (e) { logger.error('Failed to start notification cron jobs', { error: e }); }
// Monitoramento de SLA/pendências (marca atrasos, lembretes, expiração)
try { require('./jobs/sla-monitor.job').initSlaMonitorJob(); } catch (e) { logger.error('Failed to start SLA monitor job', { error: e }); }
// Reversão de delegações expiradas (o init existia mas nunca era chamado)
try { require('./jobs/revertExpiredDelegations.job').initRevertExpiredDelegationsJob(); } catch (e) { logger.error('Failed to start delegation revert job', { error: e }); }
// Prazo de guarda das conversas (LGPD) — só age se ativado em Super-admin › Privacidade
try { require('./jobs/privacy-retention.job').initPrivacyRetentionJob(); } catch (e) { logger.error('Failed to start privacy retention job', { error: e }); }
try { require('./jobs/citizen-field-crypto.job').initCitizenFieldCryptoJob(); } catch (e) { logger.error('Failed to start citizen field crypto job', { error: e }); }
try { require('./jobs/log-cleanup.job').initLogCleanupJob(); } catch (e) { logger.error('Failed to start log cleanup job', { error: e }); }
try { require('./jobs/doc-reading.job').initDocReadingJob(); } catch (e) { logger.error('Failed to start document reading job', { error: e }); }
try { require('./jobs/readiness.job').initReadinessJob(); } catch (e) { logger.error('Failed to start readiness job', { error: e }); }
try { require('./jobs/org-chart-startup.job').initOrgChartStartupSync(); } catch (e) { logger.error('Failed to start org chart sync', { error: e }); }
try { require('./jobs/signing-keys-startup.job').initSigningKeysStartup(); } catch (e) { logger.error('Failed to start signing keys setup', { error: e }); }
try { require('./jobs/protocol-geocoding.job').initProtocolGeocodingJob(); } catch (e) { logger.error('Failed to start protocol geocoding job', { error: e }); }
try { require('./jobs/document-templates-startup.job').initDocumentTemplatesStartup(); } catch (e) { logger.error('Failed to start document templates catalog', { error: e }); }
try { require('./jobs/required-documents-startup.job').initRequiredDocumentsStartup(); } catch (e) { logger.error('Failed to start required documents standardization', { error: e }); }
try { require('./jobs/internal-process-deadlines.job').initInternalProcessDeadlinesJob(); } catch (e) { logger.error('Failed to start internal process deadlines job', { error: e }); }
try { require('./jobs/weekly-summary.job').initWeeklySummaryJob(); } catch (e) { logger.error('Failed to start weekly summary job', { error: e }); }
try { require('./jobs/prices.job').initPricesJob(); } catch (e) { logger.error('Failed to start price research jobs', { error: e }); }

// Saúde - Apps integrados
// REMOVIDO (Fase 0, achado do fail-fast): ./routes/saude-atendimento.routes não
// existe no repositório (CLAUDE.md documenta ~52 endpoints — drift doc-código;
// o adapter saude-unified cobre o prefixo /api/saude). Registro morto removido.
try {
  const saudeFarmaciaRoutes = require('./routes/saude-farmacia.routes').default;
  app.use('/api/saude/farmacia', saudeFarmaciaRoutes);
  app.use('/api/apps/saude/farmacia', saudeFarmaciaRoutes);
} catch (e) { logger.error('Failed to load saude-farmacia routes', { error: e }); }
loadRoute('/api/saude/tfd', './routes/saude-tfd.routes', requireFeature('saude'));
loadRoute('/api/saude', './routes/saude', requireFeature('saude'));
loadRoute('/api/secretarias/saude', './routes/secretarias-saude', requireFeature('saude'));
loadRoute('/api/apps/saude/cadastros', './routes/saude-cadastros.routes', requireFeature('saude'));

// Dashboards: Educação e Assistência Social
loadRoute('/api/secretarias/educacao', './routes/secretarias-educacao', requireFeature('educacao'));
loadRoute('/api/secretarias/assistencia-social', './routes/secretarias-assistencia-social', requireFeature('assistencia-social'));

// Apps de secretaria (Fase 1 do plano de apps)
loadRoute('/api/apps/educacao', './routes/educacao', requireFeature('educacao'));
loadRoute('/api/apps/assistencia-social', './routes/assistencia-social', requireFeature('assistencia-social'));
// Apps da Fase 3 da auditoria de 2026-10-08 (mecanização vem ANTES de /api/agricultura)
loadRoute('/api/agricultura/mecanizacao', './routes/fase3/mecanizacao.routes', requireFeature('agricultura'));
loadRoute('/api/agricultura/pedidos-insumos', './routes/apps-gerais/insumos.routes', requireFeature('agricultura'));
// Apps gerais (2026-10-09): atendem várias secretarias; cada pessoa vê só as das suas
loadRoute('/api/apps/agenda-atendimentos', './routes/apps-gerais/agenda.routes');
loadRoute('/api/apps/cursos', './routes/apps-gerais/cursos.routes');
loadRoute('/api/apps/feiras-mercados', './routes/apps-gerais/feiras.routes');
loadRoute('/api/apps/cemiterios', './routes/apps-gerais/cemiterio.routes', requireFeature('servicos-publicos'));
loadRoute('/api/apps/desenvolvimento-economico', './routes/fase3/emprego.routes', requireFeature('desenvolvimento-economico'));
loadRoute('/api/apps/seguranca-publica', './routes/fase3/seguranca.routes', requireFeature('seguranca-publica'));
loadRoute('/api/apps/turismo', './routes/fase3/turismo.routes', requireFeature('turismo'));
loadRoute('/api/agricultura', './routes/agricultura.routes', requireFeature('agricultura')); // contrato da UI (use-agricultura-api.ts)
loadRoute('/api/apps/servicos-publicos', './routes/servicos-publicos', requireAnyFeature(['servicos-publicos', 'obras-publicas', 'transportes-transito', 'mobilidade-urbana', 'meio-ambiente']));
// Fase 2: Licenciamento Urbano é UM app para DUAS secretarias
loadRoute('/api/apps/licenciamento', './routes/licenciamento', requireAnyFeature(['obras-publicas', 'planejamento-urbano', 'desenvolvimento-economico']));
loadRoute('/api/apps/meio-ambiente', './routes/meio-ambiente', requireFeature('meio-ambiente'));
loadRoute('/api/apps/habitacao', './routes/habitacao', requireFeature('habitacao'));
loadRoute('/api/apps/defesa-civil', './routes/defesa-civil', requireFeature('defesa-civil'));
loadRoute('/api/apps/politicas-mulheres', './routes/politicas-mulheres', requireFeature('politicas-mulheres'));
loadRoute('/api/apps/esportes', './routes/esportes', requireFeature('esportes'));
// Fase 3: apps leves
loadRoute('/api/apps/cultura', './routes/cultura', requireFeature('cultura'));
loadRoute('/api/apps/transportes-transito', './routes/transito', requireFeature('transportes-transito'));
loadRoute('/api/apps/mobilidade-urbana', './routes/mobilidade', requireFeature('mobilidade-urbana'));

// Sistema Unificado de Vinculação de Servidores V2.0
try {
  app.use('/api/organizational-units', require('./routes/organizational-units.routes').default);
  app.use('/api/positions', require('./routes/positions.routes').default);
  app.use('/api/functions', require('./routes/functions.routes').default);
  app.use('/api/employee-assignments', require('./routes/employee-assignments.routes').default);
  app.use('/api/employee-hierarchies', require('./routes/employee-hierarchies.routes').default);
  app.use('/api/teams', require('./routes/teams.routes').default);
  app.use('/api/professional-data', require('./routes/professional-data.routes').default);
} catch (e) {
  logger.error('Failed to load organizational/employee routes', { error: e });
}

// Adaptadoras: Saúde → Sistema Unificado V2.0
loadRoute('/api/saude', './routes/saude-unified-adapter.routes', requireFeature('saude'));

// Fail-fast em produção (Fase 0, achado P2): deploy com rota quebrada não
// pode subir "com sucesso" — o erro viraria 404 silencioso para o cliente.
if (failedRoutes.length > 0) {
  logger.error(`${failedRoutes.length} route module(s) failed to load`, { failedRoutes });
  if (process.env.NODE_ENV === 'production') {
    logger.error('FATAL: aborting startup in production due to failed route modules');
    process.exit(1);
  }
} else {
  logger.info('All routes loaded successfully');
}

// ============================================================
// MIDDLEWARE DE TRATAMENTO DE ERROS (DEVE VIR POR ULTIMO)
// ============================================================
import { errorHandler } from './middleware/error-handler';

// 404 handler
app.use((_req, res: express.Response) => {
  res.status(404).json({
    success: false,
    error: 'Route not found',
    message: 'A rota solicitada não existe'
  });
});

// Error handling middleware global (SEMPRE retorna JSON)
app.use(errorHandler);

// ============================================================
// INICIALIZAR SERVIDOR COM WEBSOCKET
// ============================================================
const httpServer = http.createServer(app);

try {
  initializeSocket(httpServer);
  logger.info('WebSocket initialized');
} catch (error) {
  logger.warn('WebSocket initialization failed (non-critical)', { error });
}

const server = httpServer.listen(PORT, async () => {
  logger.info('Server started successfully', {
    port: PORT,
    environment: process.env.NODE_ENV || 'development',
    nodeVersion: process.version,
    healthCheck: `http://localhost:${PORT}/health`,
    websocket: `ws://localhost:${PORT}/api/socket`
  });

});

server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    logger.error(`Port ${PORT} is already in use`);
  } else {
    logger.error('Server error', { error });
  }
  process.exit(1);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received: closing HTTP server');
  server.close(() => {
    logger.info('HTTP server closed');
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received: closing HTTP server');
  server.close(() => {
    logger.info('HTTP server closed');
    process.exit(0);
  });
});
