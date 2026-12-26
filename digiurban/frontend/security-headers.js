/**
 * Regra do navegador (CSP): de onde a página pode carregar imagem, script etc.
 *
 * APLICADA: só o que dá para provar que não quebra nada.
 * SÓ AVISA (Report-Only): o resto. O navegador não bloqueia, conta para /api/csp-report,
 * e o registro do servidor mostra o que falta. Não dá para aplicar ainda porque:
 *   - img-src: o logo do município e as imagens dos modelos podem ser de qualquer site;
 *   - connect-src: município com domínio próprio, mapas do Google e endereços por CEP;
 *   - script-src: o Next escreve scripts na página e o app Android pode injetar a ponte dele.
 *
 * Endereço externo novo no site = acrescentar aqui (backend/__tests__/unit/csp.test.ts confere).
 */
const GOOGLE_MAPS = ['https://*.googleapis.com', 'https://*.gstatic.com', 'https://*.google.com', 'https://*.ggpht.com', 'https://*.googleusercontent.com'];
const OWN = ['https://digiurban.com.br', 'https://*.digiurban.com.br'];

const ENFORCED = {
  // PDF aberto na página é arquivo nosso ou montado no aparelho (blob:)
  'object-src': ["'self'", 'blob:'],
  'base-uri': ["'self'"],
  // ninguém põe o site dentro de outra página; o app do celular abre o site direto
  'frame-ancestors': ["'self'"],
};

const REPORT_ONLY = {
  'default-src': ["'self'"],
  // eval e wasm: leitor de PDF e motor da câmera; cdnjs: o PDFViewer busca lá o leitor
  'script-src': ["'self'", "'unsafe-inline'", "'unsafe-eval'", "'wasm-unsafe-eval'", 'blob:', 'https://cdnjs.cloudflare.com', ...GOOGLE_MAPS],
  'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  'font-src': ["'self'", 'data:', 'https://fonts.gstatic.com'],
  'img-src': ["'self'", 'data:', 'blob:', ...OWN, 'https://*.tile.openstreetmap.org', 'https://cdnjs.cloudflare.com', ...GOOGLE_MAPS],
  'media-src': ["'self'", 'data:', 'blob:'],
  'connect-src': [
    "'self'", 'data:', 'blob:', ...OWN, 'wss://digiurban.com.br', 'wss://*.digiurban.com.br',
    'https://viacep.com.br', 'https://nominatim.openstreetmap.org', 'https://api.bigdatacloud.net', ...GOOGLE_MAPS,
  ],
  'worker-src': ["'self'", 'blob:', 'https://cdnjs.cloudflare.com'],
  'frame-src': ["'self'", 'data:', 'blob:', 'https://*.google.com'],
  'form-action': ["'self'"],
  // igual à regra aplicada; sem ela valeria o default-src
  'object-src': ENFORCED['object-src'],
  'manifest-src': ["'self'"],
  'report-uri': ['/api/csp-report'],
};

const write = (rules) => Object.entries(rules).map(([name, values]) => `${name} ${values.join(' ')}`).join('; ');

/** Para `headers()` do next.config.js. /api fica de fora: o backend manda a regra dele. */
function securityHeaders(production) {
  const headers = [{ key: 'Content-Security-Policy', value: write(ENFORCED) }];
  // no computador de quem programa, o servidor de desenvolvimento usa outros endereços
  if (production) headers.push({ key: 'Content-Security-Policy-Report-Only', value: write(REPORT_ONLY) });
  return [{ source: '/((?!api/).*)', headers }];
}

module.exports = { ENFORCED, REPORT_ONLY, securityHeaders };
