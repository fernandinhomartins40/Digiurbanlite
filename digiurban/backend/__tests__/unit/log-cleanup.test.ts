import fs from 'fs';
import os from 'os';
import path from 'path';
import { removeOldLogs } from '../../src/jobs/log-cleanup.job';

const root = path.resolve(__dirname, '../../../..');
const now = Date.now();
let dir: string;
const add = (name: string, days: number) => {
  fs.writeFileSync(path.join(dir, name), 'x');
  const when = new Date(now - days * 86_400_000);
  fs.utimesSync(path.join(dir, name), when, when);
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'registros-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

it('apaga o que passou do prazo, também o que o winston não anotou, e nada além de registro', () => {
  for (const name of ['combined.log', 'exceptions-2026-10-01.log', 'error-2026-10-01.log.1', 'antigo.log.gz']) add(name, 8);
  add('http-2026-12-01.log', 4);
  for (const name of ['combined-hoje.log', 'http-hoje.log']) add(name, 1);
  add('error-recente.log', 6);
  add('.abc-audit.json', 90);
  add('leia.txt', 90);
  fs.mkdirSync(path.join(dir, 'pasta.log'));
  expect(removeOldLogs(dir, now)).toEqual({ removed: 5, failed: 0 });
  expect(fs.readdirSync(dir).sort()).toEqual(['.abc-audit.json', 'combined-hoje.log', 'error-recente.log', 'http-hoje.log', 'leia.txt', 'pasta.log']);
  expect(removeOldLogs(dir, now)).toEqual({ removed: 0, failed: 0 });
});

it('pasta que não existe não derruba o servidor', () => {
  expect(removeOldLogs(path.join(dir, 'nao-existe'))).toEqual({ removed: 0, failed: 0 });
});

it('todo contêiner tem limite de tamanho e de quantidade no registro do Docker', () => {
  const compose = `\n${fs.readFileSync(path.join(root, 'docker-compose.vps.yml'), 'utf8').replace(/\r/g, '')}`;
  const services = compose.slice(compose.indexOf('\nservices:'), compose.indexOf('\nvolumes:')).split(/\n(?=  [a-z][\w-]*:\n)/).slice(1);
  expect(services.length).toBeGreaterThanOrEqual(7);
  for (const service of services) {
    expect(service).toMatch(/max-size: "10m"/);
    expect(service).toMatch(/max-file: "3"/);
  }
});

it('o nginx não guarda arquivo próprio: escreve na saída, que o Docker limita', () => {
  const nginx = fs.readFileSync(path.join(root, 'docker/nginx.conf'), 'utf8');
  expect(nginx).toMatch(/^\s*access_log \/dev\/stdout main;/m);
  expect(nginx).toMatch(/^\s*error_log \/dev\/stderr warn;/m);
  expect(nginx).not.toMatch(/_log \/var\/log/);
});
