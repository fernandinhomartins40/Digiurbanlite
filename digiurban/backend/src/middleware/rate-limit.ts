/**
 * Middleware de Rate Limiting
 * Proteção contra ataques de força bruta e DDoS
 */

import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { Request } from 'express';
import jwt from 'jsonwebtoken';
import { RATE_LIMIT } from '../config/security';
import { logger } from '../config/logger.config';

/**
 * Fase F Multi-Tenant: chave composta {tenantId}:{ip} em todos os limiters.
 * Sem isso a cota é GLOBAL por IP — um município sob abuso esgota o limite de
 * todos (risco R9), e municípios atrás do mesmo NAT/proxy dividem a cota.
 * ipKeyGenerator normaliza IPv6 (exigência do express-rate-limit v8 para
 * keyGenerators customizados).
 */
const tenantIpKey = (req: Request): string =>
  `${(req as any).tenantId || 'no-tenant'}:${ipKeyGenerator(req.ip || '')}`;

/**
 * Rate limiter para rotas de login
 * Limita tentativas de login para prevenir força bruta
 */
export const loginRateLimiter = rateLimit({
  windowMs: RATE_LIMIT.WINDOW_MS,
  max: RATE_LIMIT.MAX_ATTEMPTS,
  message: {
    error: 'Too many requests',
    message: RATE_LIMIT.MESSAGE,
    retryAfter: Math.ceil(RATE_LIMIT.WINDOW_MS / 1000 / 60), // em minutos
  },
  keyGenerator: tenantIpKey,
  standardHeaders: true, // Retorna rate limit info nos headers `RateLimit-*`
  legacyHeaders: false,  // Desabilita headers `X-RateLimit-*`
  skipSuccessfulRequests: false,
  skipFailedRequests: false,
  handler: (req, res) => {
    logger.warn('Rate limit exceeded', { ip: req.ip, path: req.path });
    res.status(429).json({
      success: false,
      error: 'Too many requests',
      message: RATE_LIMIT.MESSAGE,
      retryAfter: Math.ceil(RATE_LIMIT.WINDOW_MS / 1000 / 60),
    });
  },
});

/**
 * Quem está logado, pela sessão assinada (cookie de servidor ou de cidadão). Uma
 * prefeitura inteira sai pelo mesmo IP e abrir um pedido gasta umas 25 chamadas: com
 * a cota só por IP, dois servidores trabalhando já bloqueavam a repartição toda.
 */
const SESSION_COOKIE = /(?:^|;\s*)digiurban_(?:admin|citizen)_token=([^;]+)/g;
export function sessionRateKey(req: Pick<Request, 'headers'>): string | null {
  const secret = process.env.JWT_SECRET;
  if (!secret) return null;
  for (const [, token] of (req.headers.cookie || '').matchAll(SESSION_COOKIE)) {
    try {
      const { userId, citizenId } = jwt.verify(decodeURIComponent(token), secret) as { userId?: string; citizenId?: string };
      const id = userId || citizenId;
      if (id) return `sessao:${id}`;
    } catch {
      // sessão vencida ou falsa conta na cota do IP
    }
  }
  return null;
}

/**
 * Chamada do servidor do chat, que fala com o backend direto pela rede interna. A cota
 * de 100/min valia para as conversas de TODOS os cidadãos somadas. Quem vem de fora
 * passa pelo nginx, que sempre põe o X-Forwarded-For, e segue na cota comum. A senha
 * interna é conferida depois, na rota.
 */
export const isInternalNetworkCall = (req: Pick<Request, 'headers' | 'originalUrl'>): boolean =>
  req.originalUrl.startsWith('/api/internal/') && !req.headers['x-forwarded-for'];

/**
 * Rate limiter das rotas gerais: 600/min por pessoa logada; 100/min por IP sem sessão;
 * 6000/min para o servidor do chat
 */
export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minuto
  max: (req) => (isInternalNetworkCall(req) ? 6000 : sessionRateKey(req) ? 600 : 100),
  message: {
    error: 'Too many requests',
    message: 'Muitas requisições. Por favor, aguarde um momento.',
  },
  keyGenerator: (req) => (isInternalNetworkCall(req) ? `interno:${ipKeyGenerator(req.ip || '')}` : sessionRateKey(req) || tenantIpKey(req)),
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter para rotas de registro
 * Mais restritivo para prevenir spam
 */
export const registerRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 10, // 10 registros por 15 minutos
  message: {
    error: 'Too many registrations',
    message: 'Muitas tentativas de cadastro. Tente novamente em 15 minutos.',
  },
  keyGenerator: tenantIpKey,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter para operações sensíveis (mudança de senha, etc)
 */
export const sensitiveOperationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hora
  max: 5, // 5 operações por hora
  message: {
    error: 'Too many sensitive operations',
    message: 'Muitas operações sensíveis. Tente novamente em 1 hora.',
  },
  keyGenerator: tenantIpKey,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter para reset de senha
 */
export const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 3, // 3 tentativas
  message: {
    error: 'Too many password reset attempts',
    message: 'Muitas tentativas de reset de senha. Tente novamente em 15 minutos.',
  },
  keyGenerator: tenantIpKey,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Rate limiter para exportação de dados (LGPD)
 */
export const dataExportLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, // 24 horas
  max: 5, // 5 exportações por dia
  message: {
    error: 'Too many export requests',
    message: 'Limite de exportações diárias atingido. Tente novamente amanhã.',
  },
  keyGenerator: tenantIpKey,
  standardHeaders: true,
  legacyHeaders: false,
});
