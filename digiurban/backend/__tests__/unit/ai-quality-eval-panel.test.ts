import http from 'http';
import type { AddressInfo } from 'net';
import { limitFrom, runEval, type Io } from '../../scripts/ai-quality-eval';
import { loadTasks, runModel, type Model } from '../../scripts/pedido-pronto/eval-core';
import { choosePanelProvider, PanelError, type PanelDeps } from '../../scripts/pedido-pronto/eval-panel';
import { chatCompletion } from '../../src/services/ai-gateway/providers';

const KEY = 'chave-de-mentira-0001';
const credential = (extra: object = {}) => ({ provider: 'deepinfra', baseUrl: 'http://127.0.0.1', dataRegion: 'US', isEnabled: true, apiKeyEnc: 'cifrada', ...extra });
const row = (extra: object = {}) => ({ provider: 'deepinfra', modelId: 'modelo-a', tier: 'fast', inputPricePerMUsd: 0.1, outputPricePerMUsd: 0.4, ...extra });
const deps = (credentials: any[], models: any[] = [row()], decrypt = () => KEY): PanelDeps => ({
  credentials: async () => credentials,
  models: async (provider) => models.filter((item) => item.provider === provider),
  decrypt,
  isChinaHosted: (item) => item.dataRegion === 'CN',
});

describe('chave do painel', () => {
  it('usa o único provedor ligado, com os preços do painel', async () => {
    const chosen = await choosePanelProvider(deps([credential(), credential({ provider: 'jev' }), credential({ provider: 'qwen', isEnabled: false })], [row(), row({ modelId: 'decide', tier: 'decision' })]));
    expect(chosen.apiKey).toBe(KEY);
    expect(chosen.models).toEqual([{ provider: 'deepinfra', baseUrl: 'http://127.0.0.1', modelId: 'modelo-a', inputPricePerMUsd: 0.1, outputPricePerMUsd: 0.4 }]);
  });
  it.each([
    ['sem chave nenhuma', deps([credential({ apiKeyEnc: null })]), undefined, undefined, 'Nenhuma chave'],
    ['provedor sem chave', deps([credential({ apiKeyEnc: null })]), 'deepinfra', undefined, 'Não há chave'],
    ['desligado', deps([credential({ isEnabled: false })]), 'deepinfra', undefined, 'desligado'],
    ['na China', deps([credential({ dataRegion: 'CN' })]), 'deepinfra', undefined, 'China'],
    ['mais de um', deps([credential(), credential({ provider: 'qwen' })]), undefined, undefined, 'deepinfra, qwen'],
    ['modelo fora do painel', deps([credential()]), undefined, 'outro', '"outro"'],
    ['modelo sem preço', deps([credential()], [row({ inputPricePerMUsd: 0 })]), undefined, undefined, 'sem preço'],
    ['chave ilegível', deps([credential()], [row()], () => { throw new Error('bad'); }), undefined, undefined, 'não pôde ser lida'],
  ] as Array<[string, PanelDeps, string | undefined, string | undefined, string]>)('%s: recado claro', async (_name, input, provider, model, text) => {
    const error = await choosePanelProvider(input, provider, model).catch((e) => e);
    expect(error).toBeInstanceOf(PanelError);
    expect(error.message).toContain(text);
  });
});

describe('rodada com um provedor de mentira (HTTP local)', () => {
  const tasks = loadTasks();
  let server: http.Server;
  let received: Array<{ auth?: string; body: any }>;
  let reply: (res: http.ServerResponse) => void;
  let model: Model;
  const ok = (usage: object) => (res: http.ServerResponse) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '{"campos":{}}' } }], usage }));
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (part) => (raw += part));
      req.on('end', () => {
        received.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
        reply(res);
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    model = { provider: 'deepinfra', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, modelId: 'modelo-a', inputPricePerMUsd: 1, outputPricePerMUsd: 1 };
  });
  afterAll(() => new Promise((done) => server.close(done)));
  beforeEach(() => {
    received = [];
    reply = ok({ prompt_tokens: 100, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 40 } });
  });

  const run = async (args: string[], extra: Partial<Io> = {}) => {
    const lines: string[] = [];
    const panel = jest.fn(async () => ({ apiKey: KEY, models: [model] }));
    const code = await runEval(args, {
      say: (line) => lines.push(line),
      ask: async () => 'SIM',
      chat: (question, item, apiKey) => chatCompletion({ baseUrl: item.baseUrl, apiKey, model: item.modelId, ...question, json: true, maxTokens: 500 }),
      panel,
      ...extra,
    }, '');
    return { code, screen: lines.join('\n'), panel };
  };

  it('envia só as tarefas fictícias com a chave do painel e resume acerto, custo, tempo e tokens', async () => {
    const { screen } = await run(['--chave-do-painel', '--enviar']);
    expect(received).toHaveLength(tasks.length * 2);
    expect(new Set(received.map((item) => item.auth))).toEqual(new Set([`Bearer ${KEY}`]));
    expect(screen).not.toContain(KEY);
    for (const text of ['Qualidade:', 'Tokens de entrada:', 'economizados', 'Tempo por chamada:', `Tokens reaproveitados pelo provedor: ${received.length * 40}`, `Gasto total: US$ ${((received.length * 120) / 1e6).toFixed(4).replace('.', ',')}`]) expect(screen).toContain(text);
  });

  it('só lê o painel quando a opção é usada; sem --enviar nada sai', async () => {
    expect((await run([])).panel).not.toHaveBeenCalled();
    expect((await run(['--chave-do-painel'])).code).toBe(0);
    expect(received).toHaveLength(0);
  });

  it('sem chave no painel: explica e não envia', async () => {
    const { code, screen } = await run(['--chave-do-painel', '--enviar'], { panel: async () => { throw new PanelError('Nenhuma chave de IA'); } });
    expect(code).toBe(2);
    expect(screen).toContain('Nenhuma chave de IA');
    expect(received).toHaveLength(0);
  });

  it('teto: recusa antes de perguntar se a estimativa passa', async () => {
    const ask = jest.fn(async () => 'SIM');
    const { code, screen } = await run(['--chave-do-painel', '--teto', '0.001', '--enviar'], { ask });
    expect(code).toBe(2);
    expect(screen).toContain('teto');
    expect(ask).not.toHaveBeenCalled();
    expect(received).toHaveLength(0);
  });

  it('teto: para no meio quando o provedor cobra mais do que o estimado', async () => {
    reply = ok({ prompt_tokens: 20000, completion_tokens: 0 }); // US$ 0,02 cada
    const { code, screen } = await run(['--chave-do-painel', '--teto', '0.1', '--enviar']);
    expect(code).toBe(1);
    expect(received.length).toBeLessThanOrEqual(5);
    expect(screen).toContain('Parou antes do fim');
  });

  it('chamada sem resposta conta pelo pior caso', async () => {
    const result = await runModel(tasks, model, async () => { throw new Error('caiu'); }, 0.003);
    expect(result.stopped).toBe('TETO');
    expect(result.usd).toBeGreaterThan(0);
    expect(result.usd).toBeLessThanOrEqual(0.003);
  });

  it('chave recusada: para na primeira e não repete o texto do provedor', async () => {
    reply = (res) => { res.statusCode = 401; res.end(JSON.stringify({ error: { message: `chave ${KEY} inválida` } })); };
    const { screen } = await run(['--chave-do-painel', '--enviar']);
    expect(received).toHaveLength(1);
    expect(screen).toContain('HTTP 401');
    expect(screen).not.toContain(KEY);
  });

  it.each([[[], 1], [['--teto', '0,5'], 0.5], [['--teto', '0'], null], [['--teto'], null], [['--teto', 'abc'], null]] as Array<[string[], number | null]>)('teto %j = %s', (args, value) => {
    expect(limitFrom(args)).toBe(value);
  });
});
