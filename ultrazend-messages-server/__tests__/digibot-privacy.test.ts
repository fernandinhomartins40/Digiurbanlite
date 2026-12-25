/**
 * DigiBot — o que sai para a IA. Conversas completas com o sistema e a IA
 * simulados, guardando cada chamada. Todos os dados são fictícios.
 */
const integration: Record<string, jest.Mock> = {};
jest.mock('../src/bot/DigiUrbanIntegration', () => ({ getDigiUrbanIntegration: () => integration }));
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

import { CitizenAiOrchestrator } from '../src/bot/ai/CitizenAiOrchestrator';
import { citizenAiClient, fitText } from '../src/bot/ai/CitizenAiClient';
import { compactKnown, isBlockedForAi, shieldOptions } from '../src/bot/ai/privacy';
import { AxiosError } from 'axios';

type Sent = { path: string; citizen?: string; body: any };
let sent: Sent[] = [];
let ai: (path: string, body: any) => any;

const PODA = {
  id: 'poda',
  name: 'Poda de árvore',
  description: 'Corte de galhos em via pública',
  moduleType: 'PODA',
  department: { id: 'd1', name: 'Secretaria de Meio Ambiente', code: 'MEIO_AMBIENTE' },
  formSchema: {
    required: ['nomeContato', 'cpfContato', 'telefoneContato', 'enderecoPoda', 'dependente', 'tipoPoda'],
    properties: {
      nomeContato: { type: 'string', title: 'Nome do contato no local' },
      cpfContato: { type: 'string', title: 'CPF do contato' },
      telefoneContato: { type: 'string', title: 'Telefone do contato' },
      enderecoPoda: { type: 'string', title: 'Endereço da árvore' },
      dependente: { type: 'string', title: 'Familiar que acompanha', enum: ['Teobaldo Quintela', 'Zuleica Quintela'] },
      tipoPoda: { type: 'string', title: 'Tipo de poda', enum: ['Galhos baixos', 'Árvore inteira'] },
    },
  },
};
const CONSULTA = {
  id: 'consulta',
  name: 'Agendamento de consulta',
  moduleType: 'CONSULTA',
  department: { id: 'd2', name: 'Secretaria Municipal de Saúde', code: 'SAUDE' },
  formSchema: { required: ['motivo', 'turno'], properties: { motivo: { type: 'string', title: 'Motivo' }, turno: { type: 'string', title: 'Turno', enum: ['Manhã', 'Tarde'] } } },
};

const SECRETS = ['Hermengarda', 'Valadares', '39053344705', '390.533.447-05', '43988776655', '98877-6655', 'Jacarandás', '1742', 'Teobaldo', 'Zuleica', 'Quintela', 'Anacleto', '52998224725', 'Violetas'];

beforeEach(() => {
  sent = [];
  ai = () => ({ choice: null, confidence: 0 });
  Object.assign(integration, {
    getBotKnowledge: jest.fn(async () => ({ config: { aiCallsPerConversation: 100 }, faqs: [] })),
    getCitizen: jest.fn(async () => ({
      id: 'cid1', name: 'Anacleto Quintela', cpf: '52998224725', email: 'anacleto@exemplo.test', phone: '43999990000', birthDate: '1980-05-10T00:00:00.000Z',
      address: { cep: '86010000', logradouro: 'Rua das Violetas', numero: '88', bairro: 'Jardim Ficção', cidade: 'Exemplo', uf: 'PR' },
    })),
    getFamilyMembers: jest.fn(async () => [{ member: { id: 'm1', name: 'Teobaldo Quintela', cpf: '11144477735' } }, { member: { id: 'm2', name: 'Zuleica Quintela' } }]),
    matchBotFaq: jest.fn(async () => null),
    recordBotUnanswered: jest.fn(async () => undefined),
    getDepartments: jest.fn(async () => []),
    searchServices: jest.fn(async (q: string) => (/poda/i.test(q) ? [PODA] : /consulta/i.test(q) ? [CONSULTA] : [])),
    listServices: jest.fn(async () => [PODA, CONSULTA]),
    getService: jest.fn(async (id: string) => (id === 'poda' ? PODA : CONSULTA)),
    formatProtocolReview: jest.fn(() => ({ reviewText: 'ok' })),
    createProtocol: jest.fn(async () => ({ id: 'p1', number: '2026-00001' })),
    getProtocols: jest.fn(async () => []),
  });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  (citizenAiClient as any).unavailableUntil = 0;
  (citizenAiClient as any).http.defaults.adapter = async (config: any) => {
    const body = JSON.parse(config.data);
    sent.push({ path: config.url, citizen: config.headers['X-Citizen-Id'], body });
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
  const past: string[] = [];
  const id = `conv${(seq += 1)}`;
  return async (message: string) => {
    const from = sent.length;
    past.push(`cidadao: ${message}`);
    const d = await bot.processText({ citizenId: 'cid1', flowId: 'f1', conversationId: id, message, existingExecution: state.execution ?? null, recentMessages: past.slice(-6) });
    past.push(`bot: ${d.response.message}`);
    // confere cada envio desta mensagem: fora de `known` e do texto digitado agora, nenhum dado
    for (const call of sent.slice(from)) {
      const { known, ...rest } = call.body;
      const text = JSON.stringify(rest).split(JSON.stringify(message).slice(1, -1)).join('');
      for (const secret of SECRETS) expect(text).not.toContain(secret);
    }
    return d;
  };
}

/** IA que entende: escolhe pela tarefa */
const smart = (path: string, body: any) => {
  if (path === '/complete') {
    if (body.task === 'guidance') return { content: '', json: { message: 'Posso ajudar.', suggestedActionIds: ['ajuda'], confidence: 0.9 } };
    if (body.task === 'extract_fields') return { content: '', json: { values: {}, confidence: 0.2 } };
    return { content: '', json: { value: 'Hermengarda Valadares Lima', confidence: 0.9 } };
  }
  if (body.state.includes('xpto')) return { choice: null, confidence: 0.2, top: [] };
  const pick: Record<string, string> = { match_service: 'poda', correction_field: 'nomeContato', extract_option: 'op0', select_option: 'poda' };
  return { choice: pick[body.task] ?? null, confidence: pick[body.task] ? 0.9 : 0.2, top: [] };
};

async function fill(say: ReturnType<typeof conversation>) {
  await say('Hermengarda Valadares');
  await say('390.533.447-05');
  await say('(43) 98877-6655');
  await say('Rua dos Jacarandás, 1742, perto do mercado');
}

describe('Conversa completa', () => {
  it('com IA: conclui o pedido e nenhum valor informado aparece no que sai', async () => {
    ai = smart;
    const say = conversation();
    let d = await say('tem um galho enorme caindo na calçada');
    expect(d.session.selectedServiceId).toBe('poda');
    await fill(say);
    d = await say('quem vai comigo é o Teobaldo, pode ser?');
    expect(d.session.collectedFormData?.dependente).toBe('Teobaldo Quintela'); // escolhido aqui, sem IA
    d = await say('Galhos baixos');
    expect(d.session.collectedFormData?.tipoPoda).toBe('Galhos baixos');
    expect(d.session.stage).toBe('awaiting_review_confirmation');
    d = await say('errei quem fica esperando, falta o Lima no final');
    expect(d.session.collectedFormData?.nomeContato).toBe('Hermengarda Valadares Lima');
    const correction = sent.find((c) => c.body.task === 'correction_field')!;
    expect(correction.body.state).toContain('Nome do contato no local: preenchido');
    d = await say('confirmar');
    expect(integration.createProtocol).toHaveBeenCalledTimes(1);
    // depois do pedido, o histórico não leva as respostas dadas
    await say('xpto primeira frase estranha');
    await say('xpto outra frase estranha');
    const guidance = sent.filter((c) => c.body.task === 'guidance').pop()!;
    expect(guidance.body.prompt).toContain('Mensagens anteriores: xpto primeira frase estranha');

    for (const call of sent) {
      expect(call.citizen).toBe('cid1');
      expect(['bot_intencao', 'bot_orientacao', 'entender_pedido', 'extrair_campos']).toContain(call.body.purpose);
      expect(call.body.known).toEqual(expect.arrayContaining([
        { value: 'Anacleto Quintela', kind: 'PESSOA' },
        { value: 'Teobaldo Quintela', kind: 'PESSOA' },
        { value: 'Rua das Violetas, 88', kind: 'ENDERECO' },
      ]));
      expect(call.body.system || call.body.instructions).toBeTruthy();
    }
    expect(correction.body.known).toEqual(expect.arrayContaining([
      { value: 'Hermengarda Valadares', kind: 'PESSOA' },
      { value: 'Rua dos Jacarandás, 1742, perto do mercado', kind: 'ENDERECO' },
    ]));
    expect(correction.body.area).toEqual({ departmentCode: 'MEIO_AMBIENTE', departmentName: 'Secretaria de Meio Ambiente', moduleType: 'PODA', serviceName: 'Poda de árvore' });
  });

  it.each([402, 403, 500, 503])('sem IA (%s): conclui o pedido pelos menus', async (status) => {
    ai = () => status;
    const say = conversation();
    await say('preciso de poda');
    await fill(say);
    await say('Teobaldo');
    const d = await say('Galhos baixos');
    expect(d.session.stage).toBe('awaiting_review_confirmation');
    await say('confirmar');
    expect(integration.createProtocol).toHaveBeenCalledTimes(1);
  });

  it('área bloqueada: conclui sem nenhuma chamada de IA', async () => {
    ai = smart;
    const say = conversation();
    await say('quero marcar consulta');
    await say('estou com uma dor muito forte nas costas desde ontem');
    await say('qualquer um serve');
    const d = await say('Tarde');
    expect(d.session.stage).toBe('awaiting_review_confirmation');
    await say('confirmar');
    expect(integration.createProtocol).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
  });

  it('cadastro indisponível: não chama a IA e o atendimento segue', async () => {
    integration.getCitizen.mockRejectedValue(new Error('fora do ar'));
    ai = smart;
    const d = await conversation()('tem um galho enorme caindo na calçada');
    expect(d.response.message).toBeTruthy();
    expect(sent).toEqual([]);
  });
});

describe('Regras de proteção', () => {
  it('sem cidadão não há chamada', async () => {
    expect(await citizenAiClient.analyzeTurn({ citizenId: '', message: 'quero algo', recentMessages: [] })).toBeNull();
    expect(sent).toEqual([]);
  });

  it('opção com nome de pessoa vira número e volta ao valor certo', async () => {
    ai = () => ({ choice: 'op1', confidence: 0.9 });
    const field = { id: 'quem', label: 'Quem', options: [{ id: 'Teobaldo Quintela', label: 'Teobaldo Quintela' }, { id: 'Zuleica Quintela', label: 'Zuleica Quintela' }] };
    const r = await citizenAiClient.extractFields({ citizenId: 'cid1', message: 'a segunda', serviceName: 'Poda', fields: [field] });
    expect(sent[0].body.choices).toEqual({ op0: 'opção 1', op1: 'opção 2' });
    expect(r?.values.quem).toBe('Zuleica Quintela');
  });

  it('opção comum do serviço continua com o nome', () => {
    expect(shieldOptions([{ label: 'Manhã' }, { label: 'Tarde' }], 'cedo', [{ value: 'Ana Souza', kind: 'PESSOA' }]).labels).toEqual(['Manhã', 'Tarde']);
  });

  it('corta o histórico antes da mensagem e nunca corta a mensagem', () => {
    const text = fitText('entender_pedido', [{ text: 'h'.repeat(1500), optional: true }, { text: 'm'.repeat(1000) }]);
    expect(text).toBe('m'.repeat(1000));
    expect(fitText('entender_pedido', [{ text: 'm'.repeat(2001) }])).toBeNull();
  });

  it('valores conhecidos respeitam os limites do backend', () => {
    const list = compactKnown(Array.from({ length: 300 }, (_, i) => ({ value: `Pessoa ${i} ${'x'.repeat(400)}`, kind: 'PESSOA' as const })));
    expect(list).toHaveLength(200);
    expect(list.every((k) => k.value.length <= 300)).toBe(true);
  });

  it('reconhece áreas que não usam IA', () => {
    expect(isBlockedForAi({ departmentCode: 'ASSISTENCIA_SOCIAL' })).toBe(true);
    expect(isBlockedForAi({ departmentName: 'Secretaria de Políticas para as Mulheres' })).toBe(true);
    expect(isBlockedForAi({ serviceName: 'Denúncia de maus-tratos' })).toBe(true);
    expect(isBlockedForAi({ serviceName: 'Curso' }, [{ id: 'c', label: 'Nome da criança' }])).toBe(true);
    expect(isBlockedForAi({ serviceName: 'Ouvidoria' }, [{ id: 'anonimo', label: 'Quer ficar anônimo?' }], { anonimo: 'Não' })).toBe(false);
    expect(isBlockedForAi({ departmentName: 'Secretaria de Obras', serviceName: 'Tapa-buraco' })).toBe(false);
  });
});
