/**
 * Etapas do smoke da cifra. Cada uma roda num processo próprio, como um servidor
 * que acabou de subir: a chave e as opções ficam na memória do processo, então
 * só assim o "outro JWT_SECRET" e o "servidor caiu no meio" são de verdade.
 * Importa o produto: só carregar depois das travas (ver smoke-cifra.ts).
 */
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import http from 'http';
import jwt from 'jsonwebtoken';
import { call, createCity, createPerson, newCpf, useApi, type City, type Person } from '../pedido-pronto/world';
import { prisma } from '../../src/lib/prisma';
import { runAsPlatform, runAsTenant } from '../../src/lib/tenant-context';
import { tenantContextMiddleware } from '../../src/middleware/tenant-context';
import { tenantStatusMiddleware } from '../../src/middleware/tenant-status';
import { runFieldCipherConversion } from '../../src/services/citizen-field-crypto/convert.service';
import { changeJwtSecret } from '../../src/services/citizen-field-crypto/jwt-secret-change';
import { deleteCitizenAccount } from '../../src/services/citizen-privacy.service';
import { protocolAiContext } from '../../src/services/ai-gateway/known-people';

export type Check = (label: string, ok: boolean, detail?: unknown) => void;

const FIELDS = ['rg', 'motherName', 'familyIncome'] as const;
type Values = Record<(typeof FIELDS)[number], string | null>;
const INCOMES = ['Até 1 salário mínimo', '1 a 3 salários mínimos', '3 a 5 salários mínimos'];

interface State {
  cities: City[];
  /** id → valores certos agora */
  expected: Record<string, { tenantId: string; values: Values }>;
  people: Record<string, string>;
  ana: Person;
  /** sem nenhum dos três campos */
  vazio: Person;
  outraCidade: Person;
  familiar: Person;
  protocolId: string;
  operatorToken: string;
  hashes?: Record<string, string>;
}

const file = () => process.env.SMOKE_CIFRA_STATE as string;
const load = (): State => JSON.parse(fs.readFileSync(file(), 'utf8'));
const save = (state: State) => fs.writeFileSync(file(), JSON.stringify(state));

// ------------------------------------------------------------------ banco como ele está

const raw = (sql: string, ...values: unknown[]) => runAsPlatform(async () => (await prisma.$queryRawUnsafe(sql, ...values)) as any[]);
const storedRow = async (id: string) => (await raw('SELECT rg, "motherName", "familyIncome", phone, "verificationStatus"::text AS level, "updatedAt" FROM citizens WHERE id = $1', id))[0];
const isSealed = (value: unknown) => typeof value === 'string' && value.startsWith('f1:');

/** Resumo do conteúdo: qualquer gravação nos três campos muda o resultado */
const digest = async () =>
  (await raw(`SELECT
    (SELECT md5(string_agg(id || coalesce(rg,'-') || coalesce("motherName",'-') || coalesce("familyIncome",'-'), '|' ORDER BY id)) FROM citizens) || '/' ||
    (SELECT md5(string_agg(id || coalesce(rg,'-'), '|' ORDER BY id)) FROM people) AS d`))[0].d as string;
const updatedAtDigest = async () => (await raw(`SELECT md5(string_agg(id || "updatedAt"::text, '|' ORDER BY id)) AS d FROM citizens`))[0].d as string;

/** Lê tudo pelo produto, município por município, e compara com o que deveria estar lá */
async function wrongReadings(state: State): Promise<number> {
  let wrong = 0;
  const seen = new Set<string>();
  const compare = (row: any) => {
    seen.add(row.id);
    const item = state.expected[row.id];
    if (!item || FIELDS.some((field) => (row[field] ?? null) !== item.values[field])) wrong += 1;
  };
  for (const city of state.cities) (await runAsTenant(city.id, async () => prisma.citizen.findMany())).forEach(compare);
  const people = await runAsPlatform(async () => prisma.person.findMany({ select: { id: true, rg: true } }));
  for (const [id, rg] of Object.entries(state.people)) if (people.find((row) => row.id === id)?.rg !== rg) wrong += 1;
  return wrong + (Object.keys(state.expected).length - seen.size);
}

// ------------------------------------------------------------------ rotas

async function startApi(): Promise<void> {
  const app = express();
  app.use(express.json(), cookieParser(), tenantContextMiddleware as any);
  const mount = (prefix: string, name: string) => app.use(prefix, require(`../../src/routes/${name}`).default);
  mount('/api/internal', 'internal.routes'); // o bot diz o município no cabeçalho, não pelo endereço
  app.use('/api', tenantStatusMiddleware);
  mount('/api/citizen/auth', 'citizen-auth');
  mount('/api/citizen/family', 'citizen-family');
  mount('/api/citizen/protocols', 'citizen-protocols');
  mount('/api/admin/citizens', 'admin-citizens');
  mount('/api/protocols', 'protocol-citizen-links.routes');
  mount('/api/protocols', 'protocols-simplified.routes');
  mount('/api/platform/privacy', 'platform-privacy.routes');
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(Number(process.env.SMOKE_CIFRA_PORT), '127.0.0.1', resolve));
  useApi(Number(process.env.SMOKE_CIFRA_PORT));
}

const panel = (state: State, method: string, path = '', body?: unknown) => call(state.operatorToken, method, `/api/platform/privacy/field-cipher${path}`, body);
const profile = (person: Person, body: unknown) => call(person.token, 'PUT', '/api/citizen/auth/profile', body);
const internal = (city: City, method: string, path: string, body?: unknown) =>
  call(process.env.DIGIURBAN_SERVICE_TOKEN as string, method, `/api/internal${path}`, body, { 'X-Tenant-Id': city.id });

/** As telas e saídas que usam os três campos. Devolve o que cada uma mostrou. */
async function screens(state: State) {
  const [a] = state.cities;
  const { ana } = state;
  const admin = a.admin.token;
  const [me, data, search, pending, detail, links, protocol, bot, level, family, stats] = await Promise.all([
    call(ana.token, 'GET', '/api/citizen/auth/me'),
    call(ana.token, 'GET', '/api/citizen/auth/my-data'),
    call(admin, 'GET', `/api/admin/citizens/search?q=${ana.cpf}`),
    call(admin, 'GET', '/api/admin/citizens/pending'),
    call(admin, 'GET', `/api/admin/citizens/${ana.id}`),
    call(admin, 'GET', `/api/protocols/${state.protocolId}/citizen-links`),
    call(admin, 'GET', `/api/protocols/${state.protocolId}`),
    internal(a, 'GET', `/citizens/${ana.id}`),
    call(ana.token, 'GET', '/api/citizen/auth/access-level'),
    call(ana.token, 'GET', '/api/citizen/family'),
    call(ana.token, 'GET', '/api/citizen/family/stats'),
  ]);
  return { me, data, search, pending, detail, links, protocol, bot, level, family, stats };
}

const statuses = (all: Record<string, { status: number }>) => Object.fromEntries(Object.entries(all).map(([key, value]) => [key, value.status]));

// ------------------------------------------------------------------ etapas

async function prepare(check: Check) {
  const cities = [await createCity('a'), await createCity('b')];
  const expected: State['expected'] = {};
  const people: State['people'] = {};
  const amount = Number(process.env.SMOKE_CIFRA_ROWS || 1500);

  for (const [c, city] of cities.entries()) {
    const rows = Array.from({ length: amount }, (_, i) => {
      const values: Values = {
        rg: i % 3 === 0 ? null : `${10 + c}.${String(100_000 + i)}-${i % 10}`,
        motherName: i % 4 === 0 ? null : `Mãe Fictícia Ünica ${c}-${i}`,
        familyIncome: i % 5 === 0 ? null : INCOMES[i % 3],
      };
      const id = `massa-${c}-${String(i).padStart(5, '0')}`;
      expected[id] = { tenantId: city.id, values };
      return { id, name: `Pessoa Fictícia ${c}-${i}`, cpf: newCpf(), email: '', password: 'x', ...values };
    });
    await runAsTenant(city.id, async () => prisma.citizen.createMany({ data: rows as any }));
  }
  // registros do cadastro único com a cópia antiga do RG
  await runAsPlatform(async () => {
    for (let i = 0; i < 350; i += 1) people[`pessoa-${i}`] = `55.${100_000 + i}-1`;
    await prisma.person.createMany({ data: Object.entries(people).map(([id, rg]) => ({ id, name: `Cadastro único ${id}`, rg })) });
  });

  const ana = await createPerson(cities[0]);
  const familiar = await createPerson(cities[0], { birthDate: '2015-03-02' });
  const vazio = await createPerson(cities[0]);
  const outraCidade = await createPerson(cities[1]);
  await runAsTenant(cities[0].id, async () => {
    await prisma.citizen.update({ where: { id: vazio.id }, data: { rg: null, motherName: null } });
    await prisma.citizen.update({ where: { id: ana.id }, data: { familyIncome: INCOMES[0] } });
    await prisma.familyComposition.create({ data: { headId: ana.id, memberId: familiar.id, relationship: 'SON', status: 'ACTIVE', isDependent: true } as any });
  });
  for (const [person, city] of [[ana, 0], [familiar, 0], [vazio, 0], [outraCidade, 1]] as const) {
    const row = await storedRow(person.id);
    expected[person.id] = { tenantId: cities[city].id, values: { rg: row.rg, motherName: row.motherName, familyIncome: row.familyIncome } };
  }
  const service = await runAsTenant(cities[0].id, async () => prisma.serviceSimplified.findFirstOrThrow({ where: { id: cities[0].services.PODA_CANTEIRO.id } }));
  const protocol = await runAsTenant(cities[0].id, async () => {
    const created = await prisma.protocolSimplified.create({ data: { number: 'CIFRA-1', title: service.name, citizenId: ana.id, serviceId: service.id, departmentId: service.departmentId } as any });
    await prisma.protocolCitizenLink.create({ data: { protocolId: created.id, linkedCitizenId: familiar.id, linkType: 'STUDENT', role: 'BENEFICIARY' } as any });
    return created;
  });
  const operator = await runAsPlatform(async () => prisma.platformUser.create({ data: { email: 'operador@teste.invalid', name: 'Operador de Teste', password: 'x' } }));
  const state: State = {
    cities, expected, people, ana, vazio, outraCidade, familiar, protocolId: protocol.id,
    operatorToken: jwt.sign({ platformUserId: operator.id, type: 'platform', role: operator.role }, process.env.JWT_SECRET as string, { expiresIn: '2h' }),
  };

  await startApi();
  const status = await panel(state, 'GET');
  check('nasce desligada, nada cifrado e sem chave', status.body?.options?.fieldCipherWrite === false && status.body.counts.citizens.sealed === 0 && status.body.keyReadable === null, status);
  const saved = await profile(ana, { familyIncome: INCOMES[1] });
  expected[ana.id].values.familyIncome = INCOMES[1];
  check('desligada: grava em texto comum', saved.status === 200 && (await storedRow(ana.id)).familyIncome === INCOMES[1], saved);
  check('desligada: tudo se lê', (await wrongReadings(state)) === 0);
  check('a rotina não faz nada', (await runFieldCipherConversion()) === null);
  save(state);
}

async function turnOn(check: Check) {
  const state = load();
  await startApi();
  const { ana, vazio, expected } = state;
  check('converter antes de proteger os novos é recusado', (await panel(state, 'PUT', '', { convert: true })).status === 409);
  const secret = process.env.JWT_SECRET;
  const publicSecret = 'digiurban-super-secret-change-in-production';
  process.env.JWT_SECRET = publicSecret;
  const operator = jwt.sign(jwt.verify(state.operatorToken, secret as string) as object, publicSecret);
  const refused = await call(operator, 'PUT', '/api/platform/privacy/field-cipher', { write: true });
  process.env.JWT_SECRET = secret;
  check('com o JWT_SECRET público do repositório não liga', refused.status === 409 && (await panel(state, 'GET')).body.options.fieldCipherWrite === false, refused);
  check('liga pelo painel', (await panel(state, 'PUT', '', { write: true })).body?.options?.fieldCipherWrite === true);
  check('desfazer com a opção ligada é recusado', (await panel(state, 'POST', '/undo')).status === 409);

  const before = await storedRow(ana.id);
  const change = { rg: '77.123.456-X', motherName: 'Conceição Fictícia', familyIncome: INCOMES[2] };
  // a mesma identidade não pode rebaixar o cadastro; mudar de verdade, sim
  const same = await profile(ana, { rg: before.rg, motherName: before.motherName, familyIncome: change.familyIncome });
  const afterSame = await storedRow(ana.id);
  check('salvar sem mudar a identidade cifra e mantém o nível Prata', same.status === 200 && FIELDS.every((field) => isSealed(afterSame[field])) && afterSame.level === 'VERIFIED', same.status);
  await internal(state.cities[0], 'PUT', `/citizens/${ana.id}`, { motherName: 'Nome Pelo Bot' });
  check('gravação pelo bot também sai cifrada', isSealed((await storedRow(ana.id)).motherName));
  await profile(ana, change);
  expected[ana.id].values = change;
  await profile(vazio, { motherName: 'Só a Mãe' });
  expected[vazio.id].values.motherName = 'Só a Mãe';
  const row = await storedRow(vazio.id);
  check('campo vazio continua vazio no banco', isSealed(row.motherName) && row.rg === null, { rg: row.rg });
  check('mistura de antigos e novos: tudo se lê', (await wrongReadings(state)) === 0);

  const fresh = await createPerson(state.cities[1]);
  const secretRg = fresh.secrets.find((item) => item.label === 'RG')!.value;
  const freshRow = await storedRow(fresh.id);
  const opened = await runAsTenant(state.cities[1].id, async () => prisma.citizen.findUniqueOrThrow({ where: { id: fresh.id } }));
  check('cadastro novo nasce cifrado e se lê', isSealed(freshRow.rg) && isSealed(freshRow.motherName) && opened.rg === secretRg);
  expected[fresh.id] = { tenantId: state.cities[1].id, values: { rg: opened.rg, motherName: opened.motherName, familyIncome: null } };
  const foreign = await runAsTenant(state.cities[0].id, async () => prisma.citizen.findUnique({ where: { id: fresh.id } }));
  check('outro município não enxerga o cadastro', foreign === null);
  save(state);
}

async function partial(check: Check) {
  const state = load();
  await startApi();
  check('liga a conversão pelo painel', (await panel(state, 'PUT', '', { convert: true })).body?.options?.fieldCipherConvert === true);
  const updated = await updatedAtDigest();
  const run = await runFieldCipherConversion(1);
  const status = (await panel(state, 'GET')).body;
  check('uma rodada curta para no meio e avisa que falta', run?.finished === false && run.changed > 0 && status.counts.citizens.plain > 0, run);
  check('no meio da conversão, tudo se lê', (await wrongReadings(state)) === 0);
  check('a data de alteração dos cadastros não muda', updated === (await updatedAtDigest()));
}

/** Roda até ser derrubada pelo processo de fora */
async function untilKilled() {
  process.stdout.write('PRONTO\n');
  await runFieldCipherConversion();
}

async function undoUntilKilled() {
  const { openAllFieldCiphers } = await import('../../src/services/citizen-field-crypto/convert.service');
  process.stdout.write('PRONTO\n');
  await openAllFieldCiphers();
}

async function finish(check: Check) {
  const state = load();
  await startApi();
  check('depois da queda, tudo se lê', (await wrongReadings(state)) === 0);
  const status = (await panel(state, 'GET')).body;
  check('a queda deixou parte cifrada e parte em texto', status.counts.citizens.plain > 0 && status.counts.citizens.sealed > 0, status.counts);
  // pessoas alterando o cadastro enquanto a rotina passa: vale a alteração delas
  const running = runFieldCipherConversion();
  for (let i = 1; i < 1400; i += 23) {
    const id = `massa-1-${String(i).padStart(5, '0')}`;
    const motherName = `Alterada Durante ${i}`;
    await runAsTenant(state.cities[1].id, async () => prisma.citizen.update({ where: { id }, data: { motherName } }));
    state.expected[id].values.motherName = motherName;
  }
  await running;
  for (let round = 0; round < 5 && (await runFieldCipherConversion()); round += 1);
  const done = (await panel(state, 'GET')).body;
  check('retomou e terminou: nada em texto comum', done.counts.citizens.plain === 0 && done.counts.people.plain === 0, done.counts);
  check('valem as alterações feitas durante a conversão, e tudo se lê', (await wrongReadings(state)) === 0);
  const before = await digest();
  check('repetir não tem efeito', (await runFieldCipherConversion()) === null && before === (await digest()));
  const verify = await panel(state, 'POST', '/verify');
  check('"Conferir se tudo abre" não acha falha', verify.body?.failed === 0 && verify.body.checked > 1000, verify.body);
  save(state);
}

async function use(check: Check) {
  const state = load();
  await startApi();
  const [a] = state.cities;
  const mine = state.expected[state.ana.id].values;
  const child = state.expected[state.familiar.id].values;
  const all = await screens(state);
  const text = (key: keyof typeof all) => JSON.stringify(all[key].body);
  check('as telas e saídas respondem', Object.values(all).every((item) => item.status === 200), statuses(all));
  check('nenhuma mostra texto cifrado', !Object.values(all).some((item) => JSON.stringify(item.body).includes('f1:')));
  check('o cidadão vê o próprio cadastro', FIELDS.every((field) => (all.me.body.citizen ?? all.me.body)[field] === mine[field]));
  check('"meus dados" sai aberto', text('data').includes(mine.rg!) && text('data').includes(mine.motherName!));
  check('o balcão acha e vê o cadastro', text('search').includes(mine.motherName!));
  check('o bot recebe o cadastro aberto', all.bot.body.rg === mine.rg);
  check('pessoas ligadas ao pedido saem abertas', text('protocol').includes(child.rg!) && text('links').includes(child.rg!));
  check('a regra do Ouro enxerga os campos', !JSON.stringify(all.level.body).includes('Nome da mãe'), all.level.body);
  const byRg = await runAsTenant(a.id, async () => prisma.citizen.findFirst({ where: { rg: '1' } })).catch((error) => error.name);
  const byMother = await runAsTenant(a.id, async () => prisma.citizen.findMany({ orderBy: { motherName: 'asc' } })).catch((error) => error.name);
  check('procurar e ordenar por eles é recusado, não dá resultado errado', byRg === 'FieldCipherUsageError' && byMother === 'FieldCipherUsageError');

  // cópias: nenhuma coluna de texto ou JSON do banco pode ter o valor aberto
  const needles = [mine.rg, mine.motherName, child.rg, child.motherName, state.expected['massa-0-00001'].values.motherName, state.people['pessoa-7']] as string[];
  const columns = await raw(`SELECT c.table_name AS t, c.column_name AS c FROM information_schema.columns c JOIN information_schema.tables b USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND b.table_type = 'BASE TABLE' AND c.data_type IN ('text','jsonb','json','character varying','ARRAY')`);
  const copies: string[] = [];
  const tables = [...new Set(columns.map((item) => item.t))];
  for (const table of tables) {
    const own = columns.filter((item) => item.t === table).map((item) => `coalesce("${item.c}"::text, '')`);
    const [found] = await raw(`SELECT count(*)::int AS n FROM "${table}" WHERE concat_ws(' ', ${own.join(', ')}) LIKE ANY($1::text[])`, needles.map((value) => `%${value}%`));
    if (found.n) copies.push(`${table}: ${found.n}`);
  }
  check(`nenhuma cópia em texto comum em ${tables.length} tabelas`, copies.length === 0, copies);

  await runAsTenant(a.id, async () => deleteCitizenAccount(state.vazio.id, {}));
  const gone = await storedRow(state.vazio.id);
  check('excluir a conta apaga os campos', FIELDS.every((field) => gone[field] === null));
  state.expected[state.vazio.id].values = { rg: null, motherName: null, familyIncome: null };
  save(state);
}

async function restored(check: Check) {
  const state = load();
  await startApi();
  check('banco restaurado com o mesmo JWT_SECRET: tudo se lê', (await wrongReadings(state)) === 0);
  check('"Conferir se tudo abre" não acha falha', (await panel(state, 'POST', '/verify')).body?.failed === 0);
}

async function otherSecret(check: Check) {
  const state = load();
  // sessões do segredo antigo não valem: as mesmas pessoas entram de novo
  const again = (token: string) => {
    const { iat, exp, ...claims } = jwt.decode(token) as any;
    return jwt.sign(claims, process.env.JWT_SECRET as string, { expiresIn: '1h' });
  };
  state.ana.token = again(state.ana.token);
  state.operatorToken = again(state.operatorToken);
  for (const city of state.cities) city.admin.token = again(city.admin.token);
  await startApi();
  const before = await digest();
  const keyBefore = await raw('SELECT "valueEnc" FROM platform_secrets ORDER BY key');

  const status = await panel(state, 'GET');
  check('o painel abre e diz que a chave não abre', status.status === 200 && status.body.keyReadable === false, status);
  const all = await screens(state);
  const { bot, ...people } = all;
  check('as telas continuam abrindo, com o campo vazio', Object.values(people).every((item) => item.status === 200), statuses(all));
  check('nenhuma mostra texto cifrado', !Object.values(all).some((item) => JSON.stringify(item.body).includes('f1:')));
  check('o bot não recebe cadastro incompleto (a proteção da IA depende dele)', bot.status === 500, bot.status);
  const ai = await runAsTenant(state.cities[0].id, async () => protocolAiContext({ id: state.protocolId })).then(() => 'seguiu', () => 'parou');
  check('a proteção da IA para em vez de seguir sem os valores', ai === 'parou');

  const phone = await profile(state.ana, { phone: '(42) 90000-1234', rg: '', motherName: null, familyIncome: '' });
  check('salvar o resto do cadastro funciona e não apaga os campos', phone.status === 200 && (await storedRow(state.ana.id)).phone.includes('90000') && before === (await digest()), phone);
  const byBot = await internal(state.cities[0], 'PUT', `/citizens/${state.ana.id}`, { rg: '', motherName: '', occupation: 'Teste' });
  check('pelo bot também não apaga', byBot.status === 200 && before === (await digest()), byBot.status);
  const typed = await profile(state.ana, { rg: '11.111.111-1' });
  check('gravar valor novo é recusado com uma frase clara', typed.status === 503 && /avise a prefeitura/.test(typed.body.error) && before === (await digest()), typed);
  const verify = await panel(state, 'POST', '/verify');
  check('"Conferir se tudo abre" explica o problema', verify.status === 503 && /JWT_SECRET/.test(verify.body.error), verify);
  // um cadastro em texto comum para a rotina ter o que converter
  await raw(`UPDATE citizens SET rg = '1' WHERE id = 'massa-0-00000'`);
  const loose = await digest();
  check('a rotina não converte nem estraga nada', (await runFieldCipherConversion().then(() => 'converteu', (error) => error.name)) === 'CardKeyError' && loose === (await digest()));
  await raw(`UPDATE citizens SET rg = NULL WHERE id = 'massa-0-00000'`);
  await panel(state, 'PUT', '', { write: false });
  const typedOff = await profile(state.ana, { rg: '11.111.111-1' });
  check('desligada, também não grava por cima do que está cifrado', typedOff.status === 503 && before === (await digest()), typedOff.status);
  const undo = await panel(state, 'POST', '/undo');
  check('desfazer é recusado sem mudar nada', undo.status === 503 && before === (await digest()), undo);
  check('ligar de novo é recusado', (await panel(state, 'PUT', '', { write: true })).status === 503);
  check('nenhuma chave nova foi criada', JSON.stringify(keyBefore) === JSON.stringify(await raw('SELECT "valueEnc" FROM platform_secrets ORDER BY key')));
}

/** Mesmo banco, com o segredo trocado do jeito certo */
async function changeSecret(check: Check) {
  const [older, newer] = [process.env.SMOKE_CIFRA_OLD as string, process.env.SMOKE_CIFRA_NEW as string];
  const wrong = await changeJwtSecret('segredo-errado-que-nao-abre-nada-0000', newer, true);
  check('segredo antigo errado: nada é gravado', !wrong.written && wrong.unreadable.length > 0);
  const dry = await changeJwtSecret(older, newer, false);
  check('a conferência não grava', !dry.written && dry.relocked > 0 && !dry.unreadable.length, dry);
  const real = await changeJwtSecret(older, newer, true);
  check('grava com o segredo novo', real.written && real.relocked === dry.relocked, real);
  const repeated = await changeJwtSecret(older, newer, true);
  check('repetir não tem efeito', repeated.relocked === 0 && repeated.already === real.relocked, repeated);
}

async function afterChange(check: Check) {
  check('com o segredo novo, tudo se lê', (await wrongReadings(load())) === 0);
}

async function undoPrepare(check: Check) {
  const state = load();
  await startApi();
  const off = await panel(state, 'PUT', '', { write: false });
  check('desligar a proteção desliga a conversão junto', off.body?.options?.fieldCipherWrite === false && off.body.options.fieldCipherConvert === false);
  check('desligada, o que está cifrado continua legível', (await wrongReadings(state)) === 0);
}

async function undoFinish(check: Check) {
  const state = load();
  await startApi();
  const middle = (await panel(state, 'GET')).body;
  check('a queda no meio da volta deixou os dois formatos, e tudo se lê', middle.counts.citizens.sealed > 0 && middle.counts.citizens.plain > 0 && (await wrongReadings(state)) === 0, middle.counts);
  await panel(state, 'POST', '/undo');
  let status = (await panel(state, 'GET')).body;
  for (let i = 0; i < 120 && status.running; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    status = (await panel(state, 'GET')).body;
  }
  check('desfeita: nada cifrado', status.counts.citizens.sealed === 0 && status.counts.people.sealed === 0, status);
  check('todos os valores voltaram iguais', (await wrongReadings(state)) === 0);
  const rows = await raw('SELECT rg, "motherName", "familyIncome" FROM citizens WHERE id = $1', state.ana.id);
  check('no banco é o texto comum de antes', FIELDS.every((field) => rows[0][field] === state.expected[state.ana.id].values[field]));
}

/** Backup em que a tabela das chaves se perdeu */
async function lostKey(check: Check) {
  const state = load();
  await startApi();
  await raw(`DELETE FROM platform_secrets WHERE key = 'citizen_cards_master_key'`);
  const before = await digest();
  const typed = await profile(state.ana, { rg: '22.222.222-2' });
  const me = await call(state.ana.token, 'GET', '/api/citizen/auth/me');
  const keys = await raw(`SELECT 1 FROM platform_secrets WHERE key = 'citizen_cards_master_key'`);
  check('sem a chave: não cria outra, não grava por cima, a tela abre', typed.status === 503 && before === (await digest()) && me.status === 200 && keys.length === 0, { typed: typed.status, me: me.status });
}

export const PHASES: Record<string, (check: Check) => Promise<void>> = {
  prepare, turnOn, partial, untilKilled, finish, use, restored, otherSecret, changeSecret, afterChange, undoPrepare, undoUntilKilled, undoFinish, lostKey,
};
