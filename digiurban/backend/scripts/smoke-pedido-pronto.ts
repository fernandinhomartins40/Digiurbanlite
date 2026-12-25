/**
 * Smoke "pedido pronto para decidir", de ponta a ponta (docs/produto/AGENTES-PEDIDO-PRONTO.md, D3).
 *
 *   DATABASE_URL=postgresql://usuario@127.0.0.1:PORTA/banco_so_do_teste npm run smoke:pedido-pronto
 *
 * Só roda em banco LOCAL, novo e com as migrations aplicadas
 * (`npx prisma migrate deploy`). Cria dois municípios fictícios, faz os pedidos
 * dos três serviços pelas rotas de verdade e apaga tudo no fim.
 *
 * Não precisa de Redis, leitor de documentos nem chave de IA: os três são
 * simulados aqui, e qualquer outra saída de rede é recusada. A IA simulada grava
 * o que recebeu; achar um valor pessoal do teste ali é falha.
 *
 * Sai com código 1 se alguma conferência falhar e 2 se não puder rodar.
 * SMOKE_LOG_FILE=arquivo grava o que o produto escreveu na tela (para investigar).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FakeAi, FakeQueue, FakeReader, LogCapture } from './pedido-pronto/fakes';
import { findPersonal, type PersonalValue } from './pedido-pronto/leak';
import { lockNetwork, refusedConnections, refuseDatabaseUrl } from './pedido-pronto/safety';

const logs = new LogCapture();
const failures: string[] = [];
let checks = 0;
let title = '';

const section = (name: string) => {
  title = name;
  logs.say(`\n${name}`);
};

function check(label: string, ok: boolean, detail?: unknown) {
  checks += 1;
  if (!ok) failures.push(`${title} › ${label}`);
  logs.say(`  ${ok ? '✅' : '❌'} ${label}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`);
}

async function main(): Promise<number> {
  const refusal = refuseDatabaseUrl(process.env.DATABASE_URL);
  if (refusal) {
    logs.say(`Não rodou: ${refusal}`);
    return 2;
  }

  const queue = new FakeQueue();
  const reader = new FakeReader();
  const ai = new FakeAi();
  const allowed = new Set([await queue.start(), await reader.start(), await ai.start()]);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-pp-'));
  const startedIn = process.cwd();
  // o produto grava envios e registros na pasta atual: aqui, numa pasta só do teste
  process.chdir(root);
  Object.assign(process.env, {
    NODE_ENV: 'production', // fora disso o Prisma escreve cada consulta na tela
    JWT_SECRET: 'segredo-so-do-smoke-pedido-pronto',
    REDIS_URL: `redis://127.0.0.1:${queue.port}`,
    DOC_ENGINE_URL: `http://127.0.0.1:${reader.port}`,
    UPLOAD_BASE_PATH: path.join(root, 'uploads'),
    LOGS_DIR: path.join(root, 'logs'),
  });
  for (const name of ['MIGRATE_DATABASE_URL', 'AI_KEYS_ENCRYPTION_KEY', 'DOC_ENGINE_TOKEN']) delete process.env[name];
  lockNetwork(allowed);

  logs.start();
  const secrets: PersonalValue[] = [];
  let api: { port: number; stop: () => void } | undefined;
  let world: typeof import('./pedido-pronto/world') | undefined;
  let ready = false;
  try {
    // só agora o produto é carregado: ele lê o ambiente ao ser importado
    world = require('./pedido-pronto/world') as typeof import('./pedido-pronto/world');
    const used = await world.refuseUsedDatabase();
    if (used) {
      logs.say(`Não rodou: ${used}`);
      return 2;
    }
    ready = true;
    await world.cleanDatabase(); // sobra de uma volta interrompida
    api = await world.startApi();
    allowed.add(api.port);
    world.useApi(api.port);
    await world.connectAi(ai.port);
    const { runScenarios } = require('./pedido-pronto/scenarios') as typeof import('./pedido-pronto/scenarios');
    await runScenarios({ ai, reader, root, section, check, secrets });

    await new Promise((resolve) => setTimeout(resolve, 1500)); // avisos em segundo plano
    section('Registros do produto (console)');
    const found = new Map<string, number>();
    const examples = new Set<string>();
    for (const line of logs.lines) {
      const labels = findPersonal(line, secrets).filter((label) => !['número do pedido', 'identificador do pedido', 'identificador da pessoa'].includes(label));
      labels.forEach((label) => found.set(label, (found.get(label) || 0) + 1));
      // o começo da linha diz quem escreveu, sem repetir o valor
      if (labels.length) examples.add(line.trim().slice(0, 28));
    }
    check('nenhum dado pessoal nos registros', found.size === 0, { achados: Object.fromEntries(found), linhas: [...examples].slice(0, 8) });
    section('Rede');
    logs.say(`  Tentativas de sair recusadas: ${[...refusedConnections].sort().join(', ') || 'nenhuma'}`);
  } catch (error: any) {
    failures.push(`${title} › o teste parou no meio`);
    logs.say(`  ❌ o teste parou: ${error?.code || error?.name || 'erro'} ${String(error?.stack || '').split('\n').filter((line) => /^\s+at .*(scripts|src)[\\/]/.test(line)).slice(0, 4).join(' ')}`);
  } finally {
    if (process.env.SMOKE_LOG_FILE) fs.writeFileSync(path.resolve(startedIn, process.env.SMOKE_LOG_FILE), logs.lines.join('\n'));
    if (world && ready) {
      const left = await world.cleanDatabase().catch(() => ['banco inteiro']);
      logs.say(left.length ? `\nLimpeza: sobrou algo em ${left.join(', ')}` : '\nLimpeza: municípios de teste apagados.');
      await world.prisma.$disconnect().catch(() => undefined);
    }
    api?.stop();
    [queue, reader, ai].forEach((item) => item.stop());
    // solta os arquivos de registro: no Windows, abertos, impedem apagar a pasta
    try {
      (require('../src/config/logger.config').default as { close: () => void }).close();
      await new Promise((resolve) => setTimeout(resolve, 500));
    } catch {
      // o produto nem chegou a ser carregado
    }
    process.chdir(startedIn);
    // o registro em arquivo pode ainda estar aberto no Windows: a pasta é temporária
    try {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      logs.say(`Pasta temporária ainda em uso: ${root}`);
    }
  }
  logs.say(failures.length ? `\n${failures.length} de ${checks} conferências falharam:\n- ${failures.join('\n- ')}` : `\n${checks} conferências, todas certas.`);
  return failures.length ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    logs.stop();
    console.error('Não rodou:', error?.code || error?.name || 'erro');
    process.exit(2);
  });
