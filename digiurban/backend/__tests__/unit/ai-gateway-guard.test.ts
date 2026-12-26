/** Portão da IA: nada sai sem finalidade, proteção e recibo (P2, P5 e P7 do plano). */
jest.mock('../../src/lib/prisma', () => ({ prisma: require('../fixtures/ai-gateway/fake').prisma }));

import fs from 'fs';
import path from 'path';
import { charges, provider, receipts, reset, sent, state, TENANT } from '../fixtures/ai-gateway/fake';
import { recordBlocked, type BlockReason } from '../../src/services/ai-receipts';
import { AiBlockedError, clipText, complete, decide, isAiAvailable } from '../../src/services/ai-gateway';

const US = 'https://api.exemplo.com/v1';
const base = { tenantId: TENANT, purpose: 'bot_orientacao' as const, source: 'bot' as const };
const codeOf = (work: Promise<unknown>) => work.then(() => 'enviou', (error) => (error instanceof AiBlockedError ? error.code : `${error.status}`));

beforeEach(() => {
  reset();
  provider('eua', US, 'US');
});

describe('proteção', () => {
  const text = 'Sou Joana Prates Lima, moro na Rua das Acácias, 45, CPF 529.982.247-25 e quero podar a árvore';
  const known = [{ value: 'Joana Prates Lima', kind: 'PESSOA' as const }];

  it('P2: nome, endereço e documento não saem; a resposta volta com os valores', async () => {
    state.replies = ['{"nome":"[PESSOA_1]"}'];
    const result = await complete({ ...base, prompt: text, known, json: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].raw).not.toMatch(/Joana|Prates|Ac[áa]cias|529|247-25/);
    expect(sent[0].raw).toContain('podar a árvore');
    expect(result.json).toEqual({ nome: 'Joana Prates Lima' });
    expect(result.content).toContain('Joana Prates Lima');
  });

  it.each([
    'Minha mãe está com câncer e preciso de ajuda',
    'fui agredida pelo meu marido',
    'meu filho Pedro de 7 anos precisa de vaga',
    'tomo remédio controlado',
  ])('P2: relato de saúde, violência ou criança não vai nem filtrado: %s', async (prompt) => {
    expect(await codeOf(complete({ ...base, prompt }))).toBe('BLOCKED_AREA');
    expect(sent).toHaveLength(0);
    expect(receipts).toEqual([expect.objectContaining({ outcome: 'BLOCKED', purpose: 'bot_orientacao', blockedReason: 'ASSUNTO_DELICADO' })]);
  });

  it('pedido comum não é confundido com assunto sensível', async () => {
    for (const prompt of ['Quero falar com a Secretaria de Saúde', 'Tem um buraco na rua há 3 meses', 'Preciso da segunda via do IPTU']) {
      expect(await codeOf(complete({ ...base, prompt }))).toBe('enviou');
    }
  });

  it('P5: a coluna antiga desligada no banco não desliga a proteção', async () => {
    expect(state.settings.redactPii).toBe(false);
    await complete({ ...base, prompt: text });
    await complete({ ...base, tenantId: null, source: 'platform', prompt: text });
    for (const call of sent) expect(call.raw).not.toMatch(/Joana|529\.982/);
  });

  it('finalidade desconhecida ou ausente é recusada', async () => {
    expect(await codeOf(complete({ ...base, purpose: undefined as any, prompt: 'oi' }))).toBe('UNKNOWN_PURPOSE');
    expect(await codeOf(decide({ ...base, purpose: 'Joana Prates' as any, state: 'oi', instructions: 'x', choices: { a: 'a' } }))).toBe('UNKNOWN_PURPOSE');
    expect(sent).toHaveLength(0);
    expect(JSON.stringify(receipts)).not.toContain('Joana');
  });

  it('área bloqueada por qualquer caminho', async () => {
    for (const extra of [{ departmentCode: 'SAUDE' }, { area: 'ASSISTENCIA_SOCIAL' }, { area: { anonymous: true } }, { area: { serviceName: 'Matrícula escolar' }, departmentCode: 'EDUCACAO' }]) {
      expect(await codeOf(complete({ ...base, ...extra, prompt: 'oi' }))).toBe('BLOCKED_AREA');
    }
    expect(sent).toHaveLength(0);
  });

  it('texto grande demais não sai cortado: é recusado', async () => {
    expect(await codeOf(complete({ ...base, prompt: 'poda '.repeat(2000) }))).toBe('TOO_LONG');
    expect(sent).toHaveLength(0);
  });

  it('clipText não parte um documento ao meio', () => {
    expect(clipText('meu CPF 529.982.247-25 aqui', 14)).toBe('meu CPF');
    expect(clipText('curto', 14)).toBe('curto');
  });
});

describe('código inventado pela IA', () => {
  it('tenta mais uma vez e aceita a resposta boa', async () => {
    state.replies = ['Olá [PESSOA_9]', 'Olá'];
    expect((await complete({ ...base, prompt: 'oi' })).content).toBe('Olá');
    expect(sent).toHaveLength(2);
    expect(receipts.map((r) => r.outcome)).toEqual(['FAILED', 'OK']);
  });

  it('na segunda vez vira erro, sem terceira tentativa', async () => {
    state.replies = ['Olá [PESSOA_9]'];
    expect(await codeOf(complete({ ...base, prompt: 'oi' }))).toBe('UNKNOWN_CODE');
    expect(sent).toHaveLength(2);
  });
});

describe('motivo do bloqueio no recibo: só código da lista', () => {
  const cpf = { key: 'cpf', label: 'CPF', value: '529.982.247-25', rule: 'BLOCK' as const };
  const quasi = ['Idade', 'Bairro', 'Profissão'].map((label) => ({ key: label, label, value: 'Centro', rule: 'ALLOW' as const }));
  it.each<[BlockReason, any]>([
    ['AREA_SEM_IA', { departmentCode: 'SAUDE', prompt: 'oi' }],
    ['ASSUNTO_DELICADO', { prompt: 'fui agredida pelo meu marido' }],
    ['TEXTO_GRANDE', { prompt: 'poda '.repeat(2000) }],
    ['DADOS_DEMAIS', { prompt: 'oi', fields: quasi }],
    ['CAMPO_NAO_PERMITIDO', { fields: [cpf] }],
    ['CAMPO_NAO_PERMITIDO', { purpose: 'rascunhar_resposta', prompt: 'texto livre' }],
    ['FINALIDADE_NAO_REGISTRADA', { purpose: 'Joana Prates', prompt: 'oi' }],
    ['FALHA_PROTECAO', { prompt: '  ' }],
    ['FALHA_PROTECAO', { prompt: 'oi', known: [{ value: 'Joana', kind: 'INVENTADO' }] }],
  ])('%s', async (reason, extra) => {
    expect(await codeOf(complete({ ...base, ...extra }))).not.toBe('enviou');
    expect(sent).toHaveLength(0);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({ outcome: 'BLOCKED', blockedReason: reason });
    expect(JSON.stringify(receipts)).not.toMatch(/Joana|529|agredida|marido|Centro/);
  });

  it('texto no lugar do código não é gravado', async () => {
    await recordBlocked({ tenantId: TENANT, purpose: 'bot_intencao', source: 'bot' }, 'Joana Prates tem câncer' as any);
    expect(receipts[0].blockedReason).toBe('FALHA_PROTECAO');
  });

  it('envio que saiu não tem motivo', async () => {
    await complete({ ...base, prompt: 'oi' });
    expect(receipts[0].blockedReason).toBeUndefined();
  });
});

describe('recibo', () => {
  it('é gravado antes do envio, atualizado depois e nunca leva conteúdo', async () => {
    const fields = [{ key: 'cpf_dono', label: 'CPF', value: '529.982.247-25', rule: 'BLOCK' as const }, { key: 'tipo', label: 'Tipo de poda', value: 'Galhos baixos', rule: 'ALLOW' as const }];
    await complete({ ...base, prompt: 'Sou Joana Prates Lima', fields, protocolId: 'p1', citizenId: 'c1', departmentCode: 'MEIO_AMBIENTE' });
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      sentBefore: 0, tenantId: TENANT, purpose: 'bot_orientacao', level: 3, provider: 'eua', modelId: 'modelo-eua', outcome: 'OK', inputTokens: 10, outputTokens: 5,
      protocolId: 'p1', citizenId: 'c1', departmentCode: 'MEIO_AMBIENTE', fields: [{ key: 'tipo', rule: 'ALLOW' }], blocked: ['cpf_dono'], maskedCounts: { PESSOA: 1 },
    });
    expect(JSON.stringify(receipts)).not.toMatch(/Joana|529|Galhos/);
  });

  it('se não gravar antes, nada é enviado', async () => {
    state.receiptFails = true;
    expect(await codeOf(complete({ ...base, prompt: 'oi' }))).toBe('RECEIPT_FAILED');
    provider('jev', US, 'US', 'decision');
    expect(await codeOf(decide({ ...base, state: 'oi', instructions: 'qual', choices: { a: 'a' } }))).toBe('RECEIPT_FAILED');
    expect(sent).toHaveLength(0);
    expect(charges).toHaveLength(0);
  });

  it('falha do provedor fica no recibo; o erro não repete o que o provedor disse', async () => {
    state.replies = [{ status: 500, body: { error: { message: 'eco: Joana Prates' } } }];
    const error: any = await complete({ ...base, prompt: 'oi' }).catch((e) => e);
    expect(error.status).toBe(503);
    expect(error.message).not.toContain('Joana');
    expect(receipts.map((r) => r.outcome)).toEqual(['FAILED']);
  });

  it('sem crédito não há envio nem recibo de envio', async () => {
    state.balance = 0;
    expect(await codeOf(complete({ ...base, prompt: 'oi' }))).toBe('402');
    expect(receipts).toHaveLength(0);
  });
});

describe('decide()', () => {
  it('protege também quando cai para o texto, inclusive as opções', async () => {
    state.replies = ['{"choice":"opcao_2","confidence":0.9}'];
    const result = await decide({
      ...base, purpose: 'bot_intencao', state: 'Sou Joana Prates Lima, é para a Benedita', instructions: 'Para quem é o pedido?',
      known: [{ value: 'Benedita Prates', kind: 'PESSOA' }],
      choices: { 'clx-111': 'Período Preferencial', 'clx-222': 'Benedita Prates (mãe)' },
    });
    expect(result).toMatchObject({ choice: 'clx-222', confidence: 0.9 });
    expect(sent[0].raw).not.toMatch(/joana|benedita|clx-/i);
    expect(sent[0].raw).toContain('Período Preferencial');
  });

  it('identificador que não está na lista não volta', async () => {
    state.replies = ['{"choice":"[PESSOA_7]","confidence":1}'];
    expect((await decide({ ...base, state: 'oi', instructions: 'qual', choices: { a: 'a', b: 'b' } })).choice).toBeNull();
  });
});

describe('P7: provedor hospedado na China', () => {
  beforeEach(() => reset());

  it('fica fora das chamadas de município, mesmo permitido no painel ou com a região trocada', async () => {
    provider('deepseek', 'https://api.deepseek.com/v1', 'CN');
    provider('moonshot', 'https://api.moonshot.ai/v1', 'US');
    expect(state.settings.allowChinaHosted).toBe(true);
    expect(await codeOf(complete({ ...base, prompt: 'oi' }))).toBe('503');
    expect(await isAiAvailable()).toBe(false);
    expect(sent).toHaveLength(0);
    await complete({ ...base, tenantId: null, source: 'platform', prompt: 'oi' });
    expect(sent).toHaveLength(1);
  });

  it('o OpenRouter recebe a lista de quem pode hospedar', async () => {
    provider('openrouter', 'https://openrouter.ai/api/v1', 'US');
    await complete({ ...base, prompt: 'oi' });
    expect(sent[0].body.provider).toMatchObject({ zdr: true, data_collection: 'deny' });
    expect(sent[0].body.provider.only).not.toContain('deepseek');
  });
});

it('ninguém fala com o provedor por fora do portão', () => {
  const root = path.resolve(__dirname, '../../src');
  const allowed = new Set(['services/ai-gateway/gateway.ts', 'services/ai-gateway/providers.ts']);
  const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : /\.[jt]sx?$/.test(f.name) ? [path.join(dir, f.name)] : []));
  const all = files(root);
  expect(all.length).toBeGreaterThan(100);
  const outside = all.filter((file) => {
    const name = path.relative(root, file).replace(/\\/g, '/');
    return !allowed.has(name) && /\bchatCompletion\b|\bjevDecision\b|\/chat\/completions['"`]|\/systemone['"`]/.test(fs.readFileSync(file, 'utf8'));
  });
  expect(outside).toEqual([]);
});
