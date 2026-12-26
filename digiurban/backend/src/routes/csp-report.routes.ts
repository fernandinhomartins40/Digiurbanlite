/**
 * POST /api/csp-report — avisos do navegador sobre a regra de origens do site
 * (frontend/security-headers.js). Público: quem manda é o navegador, sem sessão.
 *
 * O aviso traz o endereço da página e do arquivo, que podem ter dado pessoal: só o
 * nome da regra e o site de origem são registrados, uma vez por hora cada.
 */
import express, { Request, Response, Router } from 'express';
import rateLimit from 'express-rate-limit';
import { logger } from '../config/logger.config';

const DIRECTIVES = new Set(['default-src', 'script-src', 'script-src-elem', 'script-src-attr', 'style-src', 'style-src-elem', 'style-src-attr', 'font-src', 'img-src', 'media-src', 'connect-src', 'worker-src', 'frame-src', 'form-action', 'manifest-src']);
const REPEAT_MS = 3_600_000;
const MAX_KNOWN = 200;
const seen = new Map<string, number>();

/** "https://site.exemplo/foto?cpf=..." → "https://site.exemplo"; "inline", "eval" e "data" ficam como estão. */
export function originOf(blocked: unknown): string {
  const value = String(blocked ?? '').slice(0, 2000);
  if (/^(?:inline|eval|wasm-eval|data|blob|self)$/.test(value)) return value;
  try {
    const url = new URL(value);
    return /^(?:https?|wss?):$/.test(url.protocol) ? `${url.protocol}//${url.host}`.slice(0, 120) : url.protocol.slice(0, 40);
  } catch {
    return 'desconhecido';
  }
}

const router = Router();
// limite próprio: aviso do navegador não pode gastar o limite de uso da pessoa
router.use(rateLimit({ windowMs: 60_000, max: 30, standardHeaders: false, legacyHeaders: false, handler: (_req, res) => void res.status(204).end() }));
router.post('/', express.json({ type: ['application/csp-report', 'application/json'], limit: '16kb' }), (req: Request, res: Response) => {
  res.status(204).end();
  const report = req.body?.['csp-report'];
  const directive = String(report?.['effective-directive'] || report?.['violated-directive'] || '').split(' ')[0];
  if (!DIRECTIVES.has(directive)) return;
  const origin = originOf(report['blocked-uri']);
  const key = `${directive} ${origin}`;
  const now = Date.now();
  if (now - (seen.get(key) ?? -REPEAT_MS) < REPEAT_MS) return;
  if (seen.size >= MAX_KNOWN) {
    for (const [old, at] of seen) if (now - at >= REPEAT_MS) seen.delete(old);
    if (seen.size >= MAX_KNOWN) return;
  }
  seen.set(key, now);
  logger.warn('CSP: origem fora da regra do site', { directive, origin });
});
// corpo inválido ou grande demais: ignora sem registrar o que veio
router.use((_error: unknown, _req: Request, res: Response, _next: express.NextFunction) => void res.status(204).end());

export default router;
