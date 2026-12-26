/**
 * Ensaio completo da cifra de RG, nome da mãe e renda (docs/CIFRA-DADOS-CIDADAO.md).
 *
 *   SMOKE_ADMIN_URL=postgresql://postgres@127.0.0.1:PORTA/postgres npm run smoke:cifra
 *
 * SMOKE_ADMIN_URL = superusuário de um PostgreSQL LOCAL e descartável. O teste
 * cria bancos e um usuário próprios, só com dados fictícios, e apaga tudo no fim.
 * A aplicação roda com o usuário SEM superpoderes, como em produção (RLS valendo).
 * Precisa de pg_dump e pg_restore no PATH, ou da pasta deles em PG_BIN.
 * Não precisa de Redis nem de internet, e não usa segredo de verdade.
 *
 * SMOKE_LOG_FILE=arquivo grava o que o produto escreveu. Sai com 1 se falhar, 2 se não puder rodar.
 */
import { fork, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import net, { type AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { PrismaClient } from '@prisma/client';
import { FakeQueue } from './pedido-pronto/fakes';
import { lockNetwork, refuseDatabaseUrl } from './pedido-pronto/safety';

type Message = { label: string; ok: boolean; detail?: unknown };
const BACKEND = path.resolve(__dirname, '..');

// ------------------------------------------------------------------ processo de uma etapa

async function runPhase(name: string) {
  const queue = new FakeQueue();
  process.env.REDIS_URL = `redis://127.0.0.1:${await queue.start()}`;
  lockNetwork(new Set([queue.port, Number(process.env.SMOKE_CIFRA_PORT)]));
  const { PHASES } = require('./cifra/phases') as typeof import('./cifra/phases');
  await PHASES[name]((label, ok, detail) => process.send?.({ label, ok, detail: ok ? undefined : JSON.stringify(detail)?.slice(0, 600) } satisfies Message));
}

// ------------------------------------------------------------------ processo principal

const say = (text: string) => process.stdout.write(`${text}\n`);
const failures: string[] = [];
let checks = 0;
let title = '';
let productLog = '';

function check({ label, ok, detail }: Message) {
  checks += 1;
  if (!ok) failures.push(`${title} › ${label}`);
  say(`  ${ok ? '✅' : '❌'} ${label}${ok || detail === undefined ? '' : ` ${detail}`}`);
}

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

function tool(name: string, args: string[]) {
  const file = process.env.PG_BIN ? path.join(process.env.PG_BIN, name) : name;
  const run = spawnSync(file, args, { encoding: 'utf8' });
  if (run.error || run.status !== 0) throw new Error(`${name} falhou: ${(run.error as any)?.code || run.stderr.split('\n')[0]}`);
}

async function main(): Promise<number> {
  const adminUrl = process.env.SMOKE_ADMIN_URL;
  const refusal = refuseDatabaseUrl(adminUrl)?.replace(/DATABASE_URL/g, 'SMOKE_ADMIN_URL');
  if (refusal) {
    say(`Não rodou: ${refusal}`);
    return 2;
  }
  const stamp = Date.now();
  const role = `smoke_cifra_${stamp}`;
  const urlOf = (database: string, user?: string) => {
    const url = new URL(adminUrl as string);
    url.pathname = `/${database}`;
    if (user) [url.username, url.password] = [user, 'smoke'];
    return url.toString();
  };
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl } }, log: [] });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-cifra-'));
  const databases: string[] = [];
  const children = new Set<ChildProcess>();
  const SECRET = 'segredo-ficticio-do-smoke-da-cifra-0001';
  const OTHER = 'segredo-ficticio-do-smoke-da-cifra-0002';

  /** Uma etapa num processo novo. `kill`: derruba quando a condição valer. */
  const phase = async (name: string, database: string, secret = SECRET, kill?: () => Promise<boolean>) => {
    const child = fork(__filename, [`--etapa=${name}`], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_URL: urlOf(database, role),
        MIGRATE_DATABASE_URL: urlOf(database),
        JWT_SECRET: secret,
        TENANT_STRICT: '0',
        DIGIURBAN_SERVICE_TOKEN: 'token-ficticio-do-smoke-da-cifra',
        UPLOAD_BASE_PATH: path.join(root, 'uploads'),
        LOGS_DIR: path.join(root, 'logs'),
        SMOKE_CIFRA_STATE: path.join(root, 'state.json'),
        SMOKE_CIFRA_PORT: String(await freePort()),
        SMOKE_CIFRA_OLD: SECRET,
        SMOKE_CIFRA_NEW: OTHER,
        TS_NODE_PROJECT: path.join(BACKEND, 'tsconfig.json'),
      },
    });
    children.add(child);
    let ready = false;
    const keep = (part: Buffer) => {
      productLog += part;
      if (productLog.endsWith('PRONTO\n')) ready = true;
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    child.on('message', (message) => check(message as Message));
    let killed = false;
    const ended = new Promise<number | null>((resolve) => child.on('exit', resolve));
    if (kill) {
      const timer = setInterval(async () => {
        if (!killed && ready && (await kill())) killed = child.kill('SIGKILL');
      }, 25);
      await ended;
      clearInterval(timer);
      check({ label: 'o servidor foi derrubado no meio do trabalho', ok: killed });
    } else if ((await ended) !== 0) check({ label: `a etapa ${name} chegou ao fim`, ok: false });
    children.delete(child);
  };

  const count = async (database: string, where: string) => {
    const client = clients.get(database) || new PrismaClient({ datasources: { db: { url: urlOf(database) } }, log: [] });
    clients.set(database, client);
    const [row] = (await client.$queryRawUnsafe(`SELECT count(*)::int AS n FROM citizens WHERE ${where}`)) as Array<{ n: number }>;
    return row.n;
  };
  const clients = new Map<string, PrismaClient>();
  const create = async (suffix: string) => {
    const name = `${role}_${suffix}`;
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    databases.push(name);
    return name;
  };
  const section = (name: string) => {
    title = name;
    say(`\n${name}`);
  };

  try {
    const inUse = (await admin.$queryRawUnsafe(`SELECT 1 FROM pg_database WHERE datname IN ('digiurban') UNION SELECT 1 FROM pg_roles WHERE rolname = 'digiurban_app'`)) as unknown[];
    if (inUse.length) {
      say('Não rodou: este PostgreSQL tem um banco "digiurban" ou o usuário do sistema. Use um PostgreSQL só para o teste.');
      return 2;
    }

    section('Banco novo, com o usuário sem superpoderes');
    const main = await create('origem');
    const migrate = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], { cwd: BACKEND, encoding: 'utf8', env: { ...process.env, DATABASE_URL: urlOf(main) } });
    check({ label: 'migrations aplicadas', ok: migrate.status === 0, detail: migrate.stderr?.slice(-300) });
    if (migrate.status !== 0) return 1;
    await admin.$executeRawUnsafe(`CREATE ROLE "${role}" LOGIN PASSWORD 'smoke' NOSUPERUSER NOBYPASSRLS`);
    const grant = async (database: string) => {
      const client = new PrismaClient({ datasources: { db: { url: urlOf(database) } }, log: [] });
      // as mesmas permissões de scripts/setup-app-role.sql
      for (const sql of [
        `GRANT USAGE ON SCHEMA public TO "${role}"`,
        `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${role}"`,
        `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${role}"`,
        `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "${role}"`,
      ]) await client.$executeRawUnsafe(sql);
      const [rls] = (await client.$queryRawUnsafe(`SELECT relrowsecurity AND relforcerowsecurity AS ok FROM pg_class WHERE relname = 'citizens'`)) as Array<{ ok: boolean }>;
      await client.$disconnect();
      return rls.ok;
    };
    check({ label: 'proteção por município (RLS) ativa em citizens', ok: await grant(main) });

    section('Desligada (como vem)');
    await phase('prepare', main);
    if (failures.length) throw new Error('sem os dados de teste não há o que conferir');
    section('Ligada para os novos');
    await phase('turnOn', main);
    section('Conversão dos antigos, interrompida e retomada');
    await phase('partial', main);
    const sealedBefore = await count(main, `"motherName" LIKE 'f1:%'`);
    await phase('untilKilled', main, SECRET, async () => (await count(main, `"motherName" LIKE 'f1:%'`)) > sealedBefore + 100);
    await phase('finish', main);
    section('Sistema em uso com tudo cifrado');
    await phase('use', main);

    section('Cópia de segurança e restauração');
    const dump = path.join(root, 'copia.dump');
    // os mesmos parâmetros do backup do painel (services/database-backup.service.ts)
    tool('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', '--file', dump, '--dbname', urlOf(main)]);
    const restore = async (suffix: string) => {
      const name = await create(suffix);
      tool('pg_restore', ['--no-owner', '--dbname', urlOf(name), dump]);
      await grant(name);
      return name;
    };
    const copy = await restore('copia');
    await phase('restored', copy);
    section('A mesma cópia com OUTRO JWT_SECRET');
    await phase('otherSecret', copy, OTHER);
    section('Troca do JWT_SECRET pelo caminho certo');
    const changed = await restore('troca');
    await phase('changeSecret', changed);
    await phase('afterChange', changed, OTHER);
    section('Cópia sem a tabela das chaves');
    await phase('lostKey', copy);

    section('Voltar ao texto comum, interrompido e retomado');
    await phase('undoPrepare', main);
    const plainBefore = await count(main, `"motherName" NOT LIKE 'f1:%'`);
    await phase('undoUntilKilled', main, SECRET, async () => (await count(main, `"motherName" NOT LIKE 'f1:%'`)) > plainBefore + 100);
    await phase('undoFinish', main);

    section('Registros do produto');
    const { expected, people } = JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'));
    const values = [...Object.values<any>(expected).flatMap((item) => [item.values.rg, item.values.motherName]), ...Object.values<string>(people)].filter(Boolean);
    check({ label: 'nenhum RG, nome da mãe ou texto cifrado no que o produto escreveu', ok: !values.some((value) => productLog.includes(value)) && !/f1:[A-Za-z0-9+/]{20}/.test(productLog) });
  } catch (error: any) {
    check({ label: `o teste parou: ${error?.code || error?.message || 'erro'}`, ok: false });
  } finally {
    for (const child of children) child.kill('SIGKILL');
    for (const client of clients.values()) await client.$disconnect().catch(() => undefined);
    for (const name of databases) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`).catch(() => say(`Limpeza: sobrou o banco ${name}`));
    await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${role}"`).catch(() => say(`Limpeza: sobrou o usuário ${role}`));
    await admin.$disconnect();
    if (process.env.SMOKE_LOG_FILE) fs.writeFileSync(path.resolve(process.env.SMOKE_LOG_FILE), productLog);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  say(failures.length ? `\n${failures.length} de ${checks} conferências falharam:\n- ${failures.join('\n- ')}` : `\n${checks} conferências, todas certas.`);
  return failures.length ? 1 : 0;
}

const requested = process.argv.find((arg) => arg.startsWith('--etapa='))?.slice(8);
(requested ? runPhase(requested).then(() => 0) : main())
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error('Não rodou:', requested ? error : error?.code || error?.message || 'erro');
    process.exit(2);
  });
