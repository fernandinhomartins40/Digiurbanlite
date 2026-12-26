/** Regra do navegador (frontend/security-headers.js) e os avisos que ele manda. */
import express from 'express';
import fs from 'fs';
import path from 'path';
import request from 'supertest';

const warn = jest.fn();
jest.mock('../../src/config/logger.config', () => ({ logger: { warn: (...args: any[]) => warn(...args) } }));
import cspReport, { originOf } from '../../src/routes/csp-report.routes';

const frontend = path.resolve(__dirname, '../../../frontend');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ENFORCED, REPORT_ONLY, securityHeaders } = require(path.join(frontend, 'security-headers.js'));

describe('cabeçalhos', () => {
  const [rule] = securityHeaders(true);
  const value = (name: string) => rule.headers.find((header: any) => header.key === name)?.value as string;

  it('aplica só o que não quebra nada; o resto só avisa', () => {
    expect(value('Content-Security-Policy')).toBe("object-src 'self' blob:; base-uri 'self'; frame-ancestors 'self'");
    for (const name of ['default-src', 'img-src', 'connect-src', 'script-src', 'frame-src']) expect(ENFORCED[name]).toBeUndefined();
    expect(value('Content-Security-Policy-Report-Only')).toContain('report-uri /api/csp-report');
  });

  it('a regra que avisa não libera qualquer site', () => {
    for (const values of Object.values(REPORT_ONLY) as string[][]) for (const item of values) expect(['https:', 'http:', '*', 'wss:', 'ws:']).not.toContain(item);
  });

  it('a API fica com a regra do backend', () => {
    const matches = (url: string) => new RegExp(`^${rule.source}$`).test(url);
    expect(matches('/api/protocols')).toBe(false);
    for (const url of ['/', '/cidadao', '/admin/protocolos/1', '/sw.js', '/apiario']) expect(matches(url)).toBe(true);
  });

  it('todo endereço externo que a tela busca está na regra', () => {
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) =>
      item.isDirectory() ? files(path.join(dir, item.name)) : /\.[jt]sx?$/.test(item.name) ? [path.join(dir, item.name)] : []);
    const source = ['app', 'components', 'hooks', 'lib', 'src'].map((dir) => path.join(frontend, dir)).filter(fs.existsSync).flatMap(files);
    expect(source.length).toBeGreaterThan(200);
    // endereços que são só link para a pessoa abrir, espaço de nomes ou exemplo: o navegador não busca nada deles
    const onlyLinks = /^(?:www\.gov\.br|www\.planalto\.gov\.br|www\.w3\.org|schema\.org|www\.openstreetmap\.org|exemplo\.com|nextjs\.org|localhost|\.\.\.|\$.*|\{(?!s\}).*)$/;
    const allowed = Object.values(REPORT_ONLY).flat() as string[];
    const isAllowed = (host: string) => allowed.some((item) => {
      const name = item.replace(/^\w+:\/\//, '');
      return name === host || (name.startsWith('*.') && host.endsWith(name.slice(1)));
    });
    const missing = new Set<string>();
    for (const file of source) {
      for (const [, host] of fs.readFileSync(file, 'utf8').matchAll(/(?:(?:https?|wss?):|['"`(])\/\/([A-Za-z0-9.{}$-]*[A-Za-z}][A-Za-z0-9.{}$-]*)/g)) {
        if (!onlyLinks.test(host) && !isAllowed(host)) missing.add(`${host} (${path.relative(frontend, file)})`);
      }
    }
    expect([...missing]).toEqual([]);
  });
});

describe('POST /api/csp-report', () => {
  const app = express().use('/r', cspReport);
  const send = (blocked: string, directive = 'img-src') => request(app).post('/r').type('application/csp-report')
    .send(JSON.stringify({ 'csp-report': { 'effective-directive': directive, 'blocked-uri': blocked, 'document-uri': 'https://x.test/cidadao?cpf=52998224725' } }));
  beforeEach(() => warn.mockClear());

  it('registra só a regra e o site, uma vez por hora', async () => {
    await send('https://fora.test/foto/52998224725.png?nome=Joana').expect(204);
    await send('https://fora.test/outra.png').expect(204);
    expect(warn.mock.calls).toEqual([[expect.any(String), { directive: 'img-src', origin: 'https://fora.test' }]]);
  });

  it('aviso estranho ou quebrado não registra nada', async () => {
    await send('https://fora2.test', 'Joana Prates').expect(204);
    await request(app).post('/r').type('application/csp-report').send('{quebrado').expect(204);
    await request(app).post('/r').type('application/csp-report').send(JSON.stringify({ x: 'a'.repeat(20000) })).expect(204);
    expect(warn).not.toHaveBeenCalled();
  });

  it('origem nunca leva caminho nem consulta', () => {
    expect(originOf('https://a.test/x?cpf=1')).toBe('https://a.test');
    expect(originOf('inline')).toBe('inline');
    expect(originOf('Joana Prates')).toBe('desconhecido');
    expect(originOf('chrome-extension://abc/x')).toBe('chrome-extension:');
    expect(originOf('https://joana:senha@a.test/x')).toBe('https://a.test');
  });

  it('excesso é ignorado sem erro', async () => {
    for (let i = 0; i < 40; i += 1) await send(`https://s${i}.test`).expect(204);
    expect(warn.mock.calls.length).toBeLessThan(31);
  });
});
