/**
 * DigiBot — conversa completa nos serviços-piloto (poda, alvará de funcionamento
 * e matrícula, que fica sem IA), com os formulários DE VERDADE do catálogo e o
 * sistema e a IA simulados. O protocolo simulado confere os dados como o backend.
 * Dados fictícios.
 */
const integration: Record<string, any> = {};
jest.mock('../src/bot/DigiUrbanIntegration', () => {
  const real = jest.requireActual('../src/bot/DigiUrbanIntegration');
  return { getDigiUrbanIntegration: () => integration, DigiUrbanIntegration: real.DigiUrbanIntegration, default: real.default };
});
jest.mock('../src/utils/serviceToken', () => ({ withServiceToken: (config: any) => config }));
jest.mock('../src/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), info: jest.fn(), error: jest.fn() } }));
jest.mock('../src/bot/flow/FlowStateManager', () => ({
  FlowStateManager: class {
    execution: any;
    async createExecution(citizenId: string, flowId: string) {
      this.execution = { id: 'ex1', flowId, citizenId, state: {}, metadata: { engine: 'ai_assistant' } };
      return this.execution;
    }
    async getExecution() {
      return this.execution;
    }
    async updateExecution(_id: string, u: any) {
      this.execution = { ...this.execution, state: { ...this.execution.state, ...JSON.parse(JSON.stringify(u.stateUpdates)) }, metadata: u.metadata };
    }
  },
}));

import { AxiosError } from 'axios';
import { CitizenAiOrchestrator } from '../src/bot/ai/CitizenAiOrchestrator';
import { citizenAiClient } from '../src/bot/ai/CitizenAiClient';
import { DigiUrbanIntegration } from '../src/bot/DigiUrbanIntegration';
import { environmentServices } from '../../digiurban/backend/src/catalog/services/environment.seed';
import { publicServices } from '../../digiurban/backend/src/catalog/services/public-services.seed';
import { economicDevelopmentServices } from '../../digiurban/backend/src/catalog/services/economic-development.seed';
import { educationServices } from '../../digiurban/backend/src/catalog/services/education.seed';

const DEPARTMENTS: Record<string, string> = {
  MEIO_AMBIENTE: 'Secretaria de Meio Ambiente',
  SERVICOS_PUBLICOS: 'Secretaria de Serviços Públicos',
  DESENVOLVIMENTO_ECONOMICO: 'Secretaria de Desenvolvimento Econômico',
  EDUCACAO: 'Secretaria de Educação',
};
const pick = (list: any[], name: string) => {
  const s = list.find((x) => x.name === name);
  if (!s) throw new Error(`serviço ${name} saiu do catálogo`);
  return {
    ...s,
    id: s.moduleType.toLowerCase(),
    department: { id: s.departmentCode, code: s.departmentCode, name: DEPARTMENTS[s.departmentCode] },
    requiredDocuments: (s.requiredDocuments || []).map((d: any) => ({ id: d.code || d, name: d.code || d, required: d.required !== false })),
  };
};
const PODA = pick(environmentServices, 'Autorização para Poda ou Supressão de Árvores');
const CANTEIRO = pick(publicServices, 'Poda de Árvore em Canteiro');
const ALVARA = pick(economicDevelopmentServices, 'Alvará de Funcionamento');
const MATRICULA = pick(educationServices, 'Matrícula Escolar');
const ALL = [PODA, CANTEIRO, ALVARA, MATRICULA];

/** Mesmas regras do validador do backend que estes formulários usam */
function schemaErrors(schema: any, data: any): string[] {
  const errors: string[] = schema.required.filter((k: string) => data[k] === undefined);
  for (const [k, v] of Object.entries<any>(data)) {
    const p = schema.properties[k];
    if (!p) continue;
    const type = p.type === 'integer' ? Number.isInteger(v) : p.type === typeof v;
    if (!type || (p.enum && !p.enum.includes(v)) || (p.pattern && !new RegExp(p.pattern).test(v)) || (p.minLength && v.length < p.minLength) || (p.maxLength && v.length > p.maxLength) || (p.minimum !== undefined && v < p.minimum) || (p.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v))) errors.push(k);
  }
  return errors;
}

let sent: any[] = [];
let ai: (path: string, body: any) => any;

beforeEach(() => {
  sent = [];
  ai = () => ({ choice: null, confidence: 0 });
  Object.assign(integration, {
    getBotKnowledge: jest.fn(async () => ({ config: { aiCallsPerConversation: 100 }, faqs: [] })),
    getCitizen: jest.fn(async () => ({ id: 'cid1', name: 'Anacleto Quintela', cpf: '52998224725' })),
    getFamilyMembers: jest.fn(async () => []),
    matchBotFaq: jest.fn(async () => null),
    recordBotUnanswered: jest.fn(async () => undefined),
    getDepartments: jest.fn(async () => []),
    searchServices: jest.fn(async (q: string) => (/canteiro/i.test(q) ? [CANTEIRO] : /poda/i.test(q) ? [PODA] : /alvar/i.test(q) ? [ALVARA] : /matr/i.test(q) ? [MATRICULA] : [])),
    listServices: jest.fn(async () => ALL),
    getService: jest.fn(async (id: string) => ALL.find((s) => s.id === id)),
    formatProtocolReview: DigiUrbanIntegration.prototype.formatProtocolReview,
    createProtocol: jest.fn(async ({ serviceId, customData }: any) => {
      const errors = schemaErrors(ALL.find((s) => s.id === serviceId)!.formSchema, customData);
      if (errors.length) throw Object.assign(new Error('400'), { response: { status: 400, data: { error: `Dados do formulário inválidos: ${errors.join(', ')}` } } });
      return { id: 'p1', number: '2026-00001' };
    }),
    getProtocols: jest.fn(async () => []),
  });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (citizenAiClient as any).unavailableUntil = 0;
  (citizenAiClient as any).http.defaults.adapter = async (config: any) => {
    const body = JSON.parse(config.data);
    sent.push({ path: config.url, body });
    const data = ai(config.url, body);
    if (typeof data === 'number') throw new AxiosError('erro', 'ERR', config, null, { status: data, data: {}, statusText: '', headers: {}, config } as any);
    return { data, status: 200, statusText: 'OK', headers: {}, config };
  };
});
afterEach(() => jest.restoreAllMocks());

let seq = 0;
function conversation() {
  const bot = new CitizenAiOrchestrator();
  const state = (bot as any).stateManager;
  const base = () => ({ citizenId: 'cid1', flowId: 'f1', conversationId: `piloto${seq}`, existingExecution: state.execution ?? null });
  seq += 1;
  const say = (message: string) => bot.processText({ ...base(), message, recentMessages: [] });
  const upload = (...ids: string[]) => bot.processUpload({ ...base(), files: ids.map((id) => ({ documentId: id, fileName: `${id}.pdf`, filePath: `uploads/bot/${id}.pdf` })) });
  return { say, upload };
}
const optionIds = (d: any) => (d.response.data?.options || []).map((o: any) => o.id);
const created = () => integration.createProtocol.mock.calls[0]?.[0];

/** IA que devolve lixo de todo tipo */
const GARBAGE: Array<[string, any]> = [
  ['vazio', null],
  ['texto puro', 'desculpe, não sei'],
  ['lista', []],
  ['escolha inventada', { choice: 'servico_que_nao_existe', confidence: 0.99, top: [{ id: 'nao_existe', p: 0.9 }, null, 'x'], content: '' }],
  ['tipos trocados', { choice: { a: 1 }, confidence: 'alta', top: 'x', content: 5, json: 'x' }],
  ['json sem sentido', { choice: null, confidence: null, content: '{', json: { values: [1, 2], message: { a: 1 }, suggestedActionIds: 'x', confidence: 'x', description: 7 } }],
  ['valores inventados', { choice: null, confidence: 0.9, content: '', json: { values: { tipoSolicitacao: 'Transplante', quantidadeArvores: -3, ramoAtividade: 'Agropecuária', cnpj: '123', areaEstabelecimento: 'grande', campoEstranho: 'x' }, confidence: 0.9 } }],
];

async function fillPoda(c: ReturnType<typeof conversation>, first = 'preciso de poda') {
  let d = await c.say(first);
  expect(d.session.selectedServiceId).toBe(PODA.id);
  d = await c.say('poda');
  d = await c.say('No início da Rua das Acácias, em frente à secretaria');
  d = await c.say('uma duas');
  expect(d.session.currentFieldId).toBe('quantidadeArvores');
  d = await c.say('2 árvores');
  d = await c.say('Preciso trocar o portão e os galhos não deixam, dá para passar só abaixado');
  expect(d.session.stage).toBe('awaiting_documents');
  d = await c.upload('CPF', 'COMPROVANTE_PROPRIEDADE', 'FOTOS_LOCAL');
  expect(d.session.stage).toBe('awaiting_review_confirmation');
  return d;
}
const PODA_DATA = {
  tipoSolicitacao: 'Poda',
  localArvore: 'No início da Rua das Acácias, em frente à secretaria',
  quantidadeArvores: 2,
  justificativa: 'Preciso trocar o portão e os galhos não deixam, dá para passar só abaixado',
};

async function fillAlvara(c: ReturnType<typeof conversation>) {
  let d = await c.say('quero alvará de funcionamento');
  expect(d.session.currentFieldId).toBe('cnpj');
  d = await c.say('11.222.333/0001-82');
  expect(d.session.currentFieldId).toBe('cnpj'); // dígito errado não passa
  d = await c.say('11.222.333/0001-81');
  await c.say('Ferreira & Barreira Reparos Ltda');
  d = await c.say('Atendente Virtual Fictício');
  expect(d.session.currentFieldId).toBe('ramoAtividade');
  d = await c.say('Serviços'); // também é palavra de comando
  expect(d.session.collectedFormData?.ramoAtividade).toBe('Serviços');
  await c.say('Prestação de serviços de limpeza');
  await c.say('Rua Inicial, 10, Centro');
  d = await c.say('1.250,5 m²');
  expect(d.session.stage).toBe('awaiting_documents');
  d = await c.upload('CNPJ', 'CONTRATO_SOCIAL', 'COMPROVANTE_RESIDENCIA', 'PLANTA', 'AVCB');
  expect(d.session.stage).toBe('awaiting_review_confirmation');
  return d;
}
const ALVARA_DATA = {
  cnpj: '11222333000181',
  razaoSocial: 'Ferreira & Barreira Reparos Ltda',
  nomeFantasia: 'Atendente Virtual Fictício',
  ramoAtividade: 'Serviços',
  atividadePrincipal: 'Prestação de serviços de limpeza',
  enderecoEstabelecimento: 'Rua Inicial, 10, Centro',
  areaEstabelecimento: 1250.5,
};

describe.each([
  ['IA sem resposta útil', () => ({ choice: null, confidence: 0, content: '', json: null })],
  ['sem créditos (402)', () => 402],
  ['sem autorização (403)', () => 403],
  ['IA com erro (500)', () => 500],
  ['sem provedor (503)', () => 503],
  ...GARBAGE.map(([name, body]): [string, () => any] => [`resposta malformada: ${name}`, () => body]),
])('%s', (_name, answer) => {
  it('poda: conclui o pedido só com dados válidos', async () => {
    ai = answer;
    const c = conversation();
    await fillPoda(c);
    const d = await c.say('confirmar');
    expect(d.response.message).toContain('2026-00001');
    expect(created().customData).toEqual(PODA_DATA);
  });

  it('alvará: conclui o pedido só com dados válidos', async () => {
    ai = answer;
    const c = conversation();
    await fillAlvara(c);
    await c.say('confirmar');
    expect(created().customData).toEqual(ALVARA_DATA);
  });

  it('frase sem sentido não derruba a conversa', async () => {
    ai = answer;
    const c = conversation();
    const d = await c.say('xpto zzz qwerty');
    expect(d.response.message).toBeTruthy();
    expect(d.session.selectedServiceId).toBeUndefined();
  });
});

describe('Com IA', () => {
  it('poda: entende pelo sentido e aproveita o que foi dito', async () => {
    ai = (path, body) => {
      if (body.task === 'match_service') return { choice: PODA.id, confidence: 0.9 };
      if (body.task === 'extract_fields' && body.prompt.includes('galho')) return { content: '', json: { values: { tipoSolicitacao: 'poda', quantidadeArvores: '3', localArvore: 'Rua das Acácias, 50' }, confidence: 0.9 } };
      return path === '/complete' ? { content: '', json: { values: {} } } : { choice: null, confidence: 0 };
    };
    const c = conversation();
    let d = await c.say('tem galho de 3 árvores caindo na Rua das Acácias, 50');
    expect(d.session.collectedFormData).toEqual({ tipoSolicitacao: 'Poda', quantidadeArvores: 3, localArvore: 'Rua das Acácias, 50' });
    expect(d.session.currentFieldId).toBe('justificativa');
    d = await c.say('curto demais');
    expect(d.response.message).toContain('pelo menos 30 letras');
    d = await c.say('Os galhos estão encostando na rede elétrica da rua');
    d = await c.upload('CPF', 'COMPROVANTE_PROPRIEDADE', 'FOTOS_LOCAL');
    await c.say('confirmar');
    expect(integration.createProtocol).toHaveBeenCalledTimes(1);
  });

  it('valor inventado pela IA na correção não entra; a opção é perguntada', async () => {
    const c = conversation();
    await fillAlvara(c);
    ai = (_path, body) => (body.task === 'correction_field' ? { choice: 'ramoAtividade', confidence: 0.9 } : { choice: 'op99', confidence: 0.9 });
    let d = await c.say('o ramo de atividade está errado, coloque agropecuária');
    expect(d.session.currentFieldId).toBe('ramoAtividade');
    expect(d.session.collectedFormData?.ramoAtividade).toBe('Serviços'); // até a nova resposta
    expect(optionIds(d)).toEqual(['Comércio', 'Indústria', 'Serviços', 'Outro']);
    d = await c.say('industria');
    expect(d.session.stage).toBe('awaiting_review_confirmation'); // sem pedir os documentos de novo
    expect(d.session.collectedFormData?.ramoAtividade).toBe('Indústria');
  });

  it('texto da IA sai marcado e sem link para fora; o da prefeitura continua clicável', async () => {
    ai = (path) => (path === '/complete' ? { content: '', json: { message: 'Veja [aqui](https://mal.test/x)', suggestedActionIds: ['ajuda'], confidence: 0.9 } } : { choice: null, confidence: 0 });
    let d = await conversation().say('xpto zzz qwerty');
    expect(d.response.message).toBe('Veja aqui: `https://mal.test/x`');
    expect(d.response.metadata?.aiText).toBe(true);

    integration.matchBotFaq = jest.fn(async () => ({ id: 'f1', question: 'Onde pago?', answer: 'Em [nosso parceiro](https://parceiro.test)', score: 1 }));
    d = await conversation().say('onde pago o carnê?');
    expect(d.response.message).toContain('[nosso parceiro](https://parceiro.test)');
    expect(d.response.metadata?.aiText).toBeUndefined();
  });
});

describe('Matrícula escolar', () => {
  it('conclui sem nenhuma chamada de IA', async () => {
    ai = () => ({ choice: MATRICULA.id, confidence: 1 });
    const c = conversation();
    await c.say('quero fazer matrícula');
    await c.say('Teobaldo Fictício da Silva');
    let d = await c.say('31/02/2018');
    expect(d.session.currentFieldId).toBe('dataNascimentoAluno');
    await c.say('10/03/2018');
    await c.say('masculino');
    await c.say('sou a tia dele');
    await c.say('Escola Municipal Exemplo, na secretaria antiga');
    d = await c.say('2');
    expect(d.session.collectedFormData?.serie).toBe('2º Ano');
    await c.say('vespertno');
    await c.upload('CERTIDAO_NASCIMENTO', 'IDENTIDADE', 'COMPROVANTE_RESIDENCIA', 'CARTAO_VACINA');
    await c.say('confirmar');
    expect(created().customData).toEqual({
      nomeAluno: 'Teobaldo Fictício da Silva', dataNascimentoAluno: '2018-03-10', sexoAluno: 'Masculino', grauParentesco: 'Tio(a)',
      escolaPreferencial: 'Escola Municipal Exemplo, na secretaria antiga', serie: '2º Ano', turnoDesejado: 'Vespertino',
    });
    expect(sent).toEqual([]);
  });
});

describe('A pessoa nunca fica presa', () => {
  it('opção errada: mostra a lista; na segunda vez oferece atendente e menu', async () => {
    const c = conversation();
    await c.say('preciso de poda em canteiro');
    await c.say('Avenida Fictícia, 20');
    let d = await c.say('telhado');
    expect(d.session.currentFieldId).toBe('localizacao');
    expect(d.response.message).toContain('Canteiro Central, Calçada, Praça, Parque ou Outro');
    expect(optionIds(d)).not.toContain('falar_atendente');
    d = await c.say('telhado de novo');
    expect(optionIds(d)).toEqual(['Canteiro Central', 'Calçada', 'Praça', 'Parque', 'Outro', 'falar_atendente', 'voltar_menu']);
    d = await c.say('calcada');
    expect(d.session.collectedFormData).toEqual({ enderecoArvore: 'Avenida Fictícia, 20', localizacao: 'Calçada' });
    d = await c.say('xx');
    expect(optionIds(d)).not.toContain('falar_atendente'); // a contagem é por pergunta
    await c.say('xx');
    d = await c.say('falar_atendente');
    expect(d.requestHumanHandover).toBe(true);
  });

  it('"não sei" explica e mantém os dados; "voltar_menu" sai', async () => {
    const c = conversation();
    await c.say('preciso de poda em canteiro');
    await c.say('Avenida Fictícia, 20');
    let d = await c.say('não sei');
    expect(d.session.stage).toBe('collecting_fields');
    expect(d.session.collectedFormData?.enderecoArvore).toBe('Avenida Fictícia, 20');
    expect(optionIds(d)).toContain('voltar_menu');
    d = await c.say('voltar_menu');
    expect(d.session.stage).toBe('triage');
  });

  it('corrigir no meio do pedido não perde os campos que faltam', async () => {
    const c = conversation();
    await c.say('preciso de poda em canteiro');
    await c.say('Avenida Fictícia, 20');
    let d = await c.say('corrigir');
    expect(d.session.stage).toBe('awaiting_correction_field');
    d = await c.say('enderecoArvore');
    d = await c.say('Avenida Fictícia, 30');
    expect(d.session.currentFieldId).toBe('localizacao');
    d = await c.say('corrigir endereço da árvore para Rua Inventada, 5');
    expect(d.session.collectedFormData?.enderecoArvore).toBe('Rua Inventada, 5');
    expect(d.session.currentFieldId).toBe('localizacao');
    await c.say('praça');
    d = await c.say('galhos baixos');
    expect(d.session.stage).toBe('awaiting_review_confirmation');
    expect((d.response.data as any).reviewCard.formFields[0]).toEqual({ label: 'Endereço da Árvore', value: 'Rua Inventada, 5' });
    d = await c.say('corrigir localização para telhado');
    expect(d.session.currentFieldId).toBe('localizacao');
    d = await c.say('corrigir localização: parque');
    expect(d.session.collectedFormData?.localizacao).toBe('Parque');
    expect(d.session.stage).toBe('awaiting_review_confirmation');
  });

  it('texto na hora dos documentos mostra o envio de novo', async () => {
    const c = conversation();
    await c.say('quero alvará de funcionamento');
    for (const m of ['11222333000181', 'Loja Fictícia Ltda', 'Loja Fictícia', '1', 'Venda de roupas', 'Rua A, 1', '30']) await c.say(m);
    const d = await c.say('como mando?');
    expect(d.response.messageType).toBe('upload');
    expect((d.response.data as any).requiredDocuments).toHaveLength(5);
  });

  it('outro pedido não herda os documentos do anterior', async () => {
    const c = conversation();
    await fillPoda(c);
    await c.say('confirmar');
    const d = await c.say('preciso de poda');
    expect(d.session.uploadedDocuments).toEqual([]);
  });

  it('"pedido de poda" vai direto ao serviço; "novo pedido" abre as opções', async () => {
    await fillPoda(conversation(), 'quero fazer um pedido de poda');
    const d = await conversation().say('quero fazer um novo pedido');
    expect(d.session.stage).toBe('awaiting_request_mode');
  });
});
