/** Do relato ao serviço e aos campos sugeridos, com e sem IA. Dados fictícios. */

const db = {
  service: [] as any[],
  citizen: null as any,
  tags: [] as any[],
  owned: [] as any[],
  family: [] as any[],
};
jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    serviceSimplified: { findMany: jest.fn(async ({ where }: any) => db.service.filter((s) => s.isActive === where.isActive && (!where.id || s.id === where.id))) },
    citizen: { findFirst: jest.fn(async ({ where }: any) => (db.citizen?.id === where.id ? db.citizen : null)) },
    citizenCategory: { findMany: jest.fn(async () => db.tags) },
    citizenCategoryAssignment: { findMany: jest.fn(async () => db.owned) },
    familyComposition: { findMany: jest.fn(async () => db.family) },
    botServiceTerm: { findMany: jest.fn(async () => []) },
  },
}));
const ai = { decide: jest.fn(), complete: jest.fn() };
jest.mock('../../src/services/ai-gateway', () => ({ decide: (...a: any[]) => ai.decide(...a), complete: (...a: any[]) => ai.complete(...a) }));
const cards = jest.fn();
jest.mock('../../src/services/citizen-cards/citizen-cards.service', () => ({ cardOptionsForService: (...a: any[]) => cards(...a) }));
const audit = jest.fn();
jest.mock('../../src/utils/audit-logger', () => ({ logAuditEvent: (...a: any[]) => audit(...a) }));

import { prisma } from '../../src/lib/prisma';
import { runAsTenant } from '../../src/lib/tenant-context';
import { protect } from '../../src/services/ai-protection';
import { Channel, UnderstandInput, understandRequest } from '../../src/services/assist/understand.service';

const RELATO = 'quero podar a árvore na frente da minha casa';
const CASA = 'Rua das Acácias, 45, Jardim Azul';

const service = (id: string, name: string, code: string, extra: any = {}) => ({
  id, name, description: null, category: null, moduleType: null, serviceSubtype: 'SOLICITACAO_SIMPLES', minLevel: 'BRONZE', requiredTagId: null,
  isActive: true, assistMode: 'ASSISTED', formSchema: { type: 'object', properties: {} }, department: { id: `d-${code}`, name: code, code }, ...extra,
});
const podaForm = {
  type: 'object',
  properties: {
    citizen_name: { type: 'string', title: 'Nome' },
    enderecoArvore: { type: 'string', title: 'Endereço da Árvore', maxLength: 300 },
    motivoPoda: { type: 'string', title: 'Motivo da Poda', enum: ['Risco de Queda', 'Galhos Baixos', 'Outro'] },
    quantidade: { type: 'integer', title: 'Quantidade de Árvores', minimum: 1, maximum: 20 },
    descricao: { type: 'string', title: 'Descrição', maxLength: 500, widget: 'textarea' },
  },
  required: ['citizen_name', 'enderecoArvore', 'motivoPoda'],
};
const poda = (extra: any = {}) => service('poda', 'Poda de Árvore', 'SERVICOS_PUBLICOS', { formSchema: podaForm, ...extra });
const corte = () => service('corte', 'Autorização para Poda ou Supressão de Árvores', 'MEIO_AMBIENTE');
const luz = () => service('luz', 'Iluminação Pública', 'SERVICOS_PUBLICOS');
const consulta = () => service('consulta', 'Agendamento de Consulta Médica', 'SAUDE');

const ask = (input: Partial<UnderstandInput> = {}, channel: Channel = { kind: 'CITIZEN' }) =>
  runAsTenant('tenant-teste', async () => understandRequest('ana', { text: RELATO, ...input }, channel));
const field = (result: any, id: string) => result.services[0].fields.find((f: any) => f.fieldId === id);

beforeAll(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined));
beforeEach(() => {
  jest.clearAllMocks();
  db.service = [poda(), luz(), consulta()];
  db.citizen = {
    id: 'ana', name: 'Ana Exemplo da Silva', cpf: '52998224725', rg: null, email: 'ana@exemplo.test', phone: '(42) 99999-0000', phoneSecondary: null, motherName: null,
    address: { logradouro: 'Rua das Acácias', numero: '45', bairro: 'Jardim Azul', cidade: 'Cidade Teste', uf: 'PR', cep: '85000-000' },
    birthDate: new Date('1980-01-01'), aiConsent: null, verificationStatus: 'PENDING',
  };
  db.tags = [];
  db.owned = [];
  db.family = [];
  cards.mockResolvedValue({ kinds: [], options: [] });
  ai.decide.mockRejectedValue(new Error('sem IA'));
  ai.complete.mockRejectedValue(new Error('sem IA'));
});

describe('"quero podar a árvore na frente da minha casa"', () => {
  const expectPoda = (result: any) => {
    expect(result.chosenServiceId).toBe('poda');
    expect(field(result, 'enderecoArvore')).toEqual({
      fieldId: 'enderecoArvore', title: 'Endereço da Árvore', conflict: false,
      suggestions: [{ fieldId: 'enderecoArvore', value: CASA, origin: 'PROFILE', confidence: 'LOW' }],
    });
    expect(result.services[0].missing).toEqual([{ fieldId: 'motivoPoda', title: 'Motivo da Poda' }]);
  };

  it('sem IA: acha a poda, sugere o endereço e pede o motivo', async () => {
    const result = await ask();
    expectPoda(result);
    expect(result.usedAi).toBe(false);
    expect(ai.decide).not.toHaveBeenCalled();
    expect(ai.complete).not.toHaveBeenCalled(); // sem resposta sobre a IA = não
  });

  it('com IA: mesmo resultado, só com campos vazios enviados e valor inválido descartado', async () => {
    db.citizen.aiConsent = true;
    db.family = [{ head: { id: 'ana', name: 'Ana Exemplo da Silva' }, member: { id: 'beto', name: 'Beto Exemplo' } }];
    ai.complete.mockResolvedValue({ json: { campos: { campo_1: 'Porque sim', campo_2: 99, campo_9: 'x', status: 'APROVADO' } } });
    const result = await ask();
    expectPoda(result);
    expect(field(result, 'quantidade')).toBeUndefined();
    const sent = ai.complete.mock.calls[0][0];
    expect(sent).toMatchObject({ purpose: 'extrair_campos', tenantId: 'tenant-teste', citizenId: 'ana', source: 'citizen', departmentCode: 'SERVICOS_PUBLICOS' });
    expect(sent.prompt).toContain('Motivo da Poda');
    expect(sent.prompt).not.toContain('Endereço da Árvore');
    expect(sent.known).toEqual(expect.arrayContaining([{ value: 'Beto Exemplo', kind: 'PESSOA' }, { value: 'Ana Exemplo da Silva', kind: 'PESSOA' }]));
    expect(prisma.familyComposition.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: 'ACTIVE' }) }));
  });

  it('com IA: opção que existe entra como sugestão de baixa confiança', async () => {
    db.citizen.aiConsent = true;
    ai.complete.mockResolvedValue({ json: { campos: { campo_1: 'galhos baixos' } } });
    const result = await ask({ text: `${RELATO}, os galhos estão batendo na cabeça` });
    expect(field(result, 'motivoPoda').suggestions).toEqual([{ fieldId: 'motivoPoda', value: 'Galhos Baixos', origin: 'TEXT', confidence: 'LOW' }]);
    expect(result).toMatchObject({ usedAi: true });
    expect(result.services[0].missing).toEqual([]);
  });

  it('o que sai passa pelo protetor real sem nome, endereço ou documento', async () => {
    db.citizen.aiConsent = true;
    ai.complete.mockResolvedValue({ json: {} });
    await ask({ text: `${RELATO}, sou a Ana Exemplo, CPF 529.982.247-25, moro na Rua das Acácias, 45` });
    const { purpose, prompt, fields, known } = ai.complete.mock.calls[0][0];
    const { payload } = protect({ purpose, text: prompt, fields, known });
    expect(payload).not.toMatch(/Exemplo|529|Acácias|Acacias/);
    expect(payload).toContain('campo_1');
  });
});

describe('escolha do serviço', () => {
  it('com dúvida e sem autorização: até três opções, já preparadas', async () => {
    db.service = [poda(), corte(), luz()];
    const result = await ask();
    expect(result.chosenServiceId).toBeNull();
    expect(result.services.map((s) => s.id).sort()).toEqual(['corte', 'poda']);
    expect(result.message).toContain('Escolha');
    expect(ai.decide).not.toHaveBeenCalled();
  });

  it('frases que apontam para serviços diferentes: a pessoa escolhe', async () => {
    const result = await ask({ text: 'quero podar a árvore, a lâmpada da rua apagou' });
    expect(result.chosenServiceId).toBeNull();
    expect(result.services.map((s) => s.id).sort()).toEqual(['luz', 'poda']);
  });

  it('com dúvida e autorização: a IA escolhe só entre os enviados', async () => {
    db.service = [poda(), corte(), luz()];
    db.citizen.aiConsent = true;
    ai.decide.mockResolvedValue({ choice: 'poda', confidence: 0.9, top: [{ id: 'poda', p: 0.9 }] });
    expect((await ask()).chosenServiceId).toBe('poda');
    const sent = ai.decide.mock.calls[0][0];
    expect(Object.keys(sent.choices).sort()).toEqual(['corte', 'poda']);
    expect(sent).toMatchObject({ purpose: 'entender_pedido', state: RELATO });

    ai.decide.mockResolvedValue({ choice: 'inventado', confidence: 1, top: [{ id: 'inventado', p: 1 }] });
    const invented = await ask();
    expect(invented.chosenServiceId).toBeNull();
    expect(invented.services).toHaveLength(2);
  });

  it('erro da IA não atrapalha e não escreve o relato no log', async () => {
    const logs = [console.warn as unknown as jest.SpyInstance, jest.spyOn(console, 'error').mockImplementation(() => undefined)];
    db.service = [poda(), corte()];
    db.citizen.aiConsent = true;
    ai.decide.mockRejectedValue(new Error(`falhou com ${RELATO}`));
    expect((await ask()).services).toHaveLength(2);
    expect(JSON.stringify(logs.flatMap((log) => log.mock.calls))).not.toContain('podar');
    logs[1].mockRestore();
  });

  it('serviço inativo, só de informação, acima do nível ou sem a etiqueta não entra', async () => {
    db.service = [
      poda({ id: 'inativo', isActive: false }),
      poda({ id: 'informacao', serviceSubtype: 'CONSULTA_PUBLICA' }),
      poda({ id: 'prata', minLevel: 'SILVER' }),
      poda({ id: 'etiqueta', requiredTagId: 'produtor' }),
    ];
    db.tags = [{ id: 'produtor' }];
    const result = await ask();
    expect(result).toMatchObject({ chosenServiceId: null, services: [] });
    expect(result.message).toContain('Não encontrei');
    for (const serviceId of ['inativo', 'informacao', 'prata', 'etiqueta']) await expect(ask({ serviceId })).rejects.toMatchObject({ statusCode: 404 });

    db.citizen.verificationStatus = 'VERIFIED';
    db.owned = [{ categoryId: 'produtor' }];
    expect((await ask()).services.map((s) => s.id).sort()).toEqual(['etiqueta', 'prata']);
  });

  it('relato de Saúde não chama a IA', async () => {
    db.citizen.aiConsent = true;
    db.service = [consulta(), service('exame', 'Consulta de Resultados de Exames', 'SAUDE'), poda()];
    await ask({ text: 'preciso marcar uma consulta com o médico' });
    await ask({ text: 'consulta' }); // sem palavra sensível: a secretaria do serviço já barra
    await ask({ text: 'quero podar a árvore, tenho alergia e estou em tratamento' });
    await ask({ serviceId: 'consulta', text: 'quero marcar' });
    expect(ai.decide).not.toHaveBeenCalled();
    expect(ai.complete).not.toHaveBeenCalled();
  });

  it('conta de menor de idade não usa IA', async () => {
    db.citizen.aiConsent = true;
    db.citizen.birthDate = new Date(Date.now() - 15 * 365 * 24 * 3600 * 1000);
    await ask();
    expect(ai.complete).not.toHaveBeenCalled();
  });

  it('modo MANUAL: acha o serviço, sem campos, fichas nem IA', async () => {
    db.citizen.aiConsent = true;
    db.service = [poda({ assistMode: 'MANUAL' })];
    const result = await ask();
    expect(result).toMatchObject({ chosenServiceId: 'poda', services: [{ assisted: false, fields: [], missing: [] }] });
    expect(ai.complete).not.toHaveBeenCalled();
    expect(cards).not.toHaveBeenCalled();
  });

  it('denúncia que pode ser anônima não recebe ficha, sugestão nem IA', async () => {
    db.citizen.aiConsent = true;
    db.service = [poda({ formSchema: { properties: { ...podaForm.properties, anonima: { type: 'boolean', title: 'Quero ficar anônimo' } }, required: podaForm.required } })];
    const result = await ask();
    expect(result.services[0].fields).toEqual([]);
    expect(cards).not.toHaveBeenCalled();
    expect(ai.complete).not.toHaveBeenCalled();
  });
});

describe('junção das sugestões', () => {
  const card = (id: string, value: string) => ({
    card: { id, kind: 'IMOVEL', label: id, needsConfirmation: false, data: {} },
    suggestions: [{ fieldId: 'enderecoArvore', value, origin: 'CARD', confidence: 'HIGH' }],
  });

  it('valores diferentes: devolve os dois, ficha primeiro', async () => {
    cards.mockResolvedValue({ kinds: ['IMOVEL'], options: [card('casa', 'Rua do Sítio, 9')] });
    const result = await ask({ documentSuggestions: [{ fieldId: 'enderecoArvore', value: CASA.toUpperCase(), origin: 'DOCUMENT', confidence: 'HIGH' }] });
    const address = field(result, 'enderecoArvore');
    expect(address.conflict).toBe(true);
    expect(address.suggestions.map((s: any) => [s.origin, s.value])).toEqual([['CARD', 'Rua do Sítio, 9'], ['PROFILE', CASA]]);
    expect(result.services[0].usedCards.map((c) => c.id)).toEqual(['casa']);
  });

  it('duas fichas do mesmo tipo: a pessoa escolhe', async () => {
    cards.mockResolvedValue({ kinds: ['IMOVEL'], options: [card('casa', 'Rua A, 1'), card('sitio', 'Rua B, 2')] });
    const open = await ask({ text: 'quero podar a árvore' });
    expect(open.services[0]).toMatchObject({ usedCards: [], cardChoices: [{ id: 'casa' }, { id: 'sitio' }] });
    expect(field(open, 'enderecoArvore')).toBeUndefined();
    const picked = await ask({ text: 'quero podar a árvore', cardIds: ['sitio'] });
    expect(field(picked, 'enderecoArvore').suggestions[0].value).toBe('Rua B, 2');
  });

  it('campo já preenchido não recebe sugestão nem conta como falta', async () => {
    const result = await ask({ filled: ['enderecoArvore', 'motivoPoda'] });
    expect(field(result, 'enderecoArvore')).toBeUndefined();
    expect(result.services[0].missing).toEqual([]);
  });
});

describe('balcão', () => {
  const staff: Channel = { kind: 'STAFF', userId: 'servidor-1' };

  it('vale o consentimento do cidadão; nível não é conferido', async () => {
    db.service = [poda({ minLevel: 'GOLD' })];
    expect((await ask({ text: 'quer podar a árvore na frente da casa dela' }, staff)).services[0].fields[0].suggestions[0].value).toBe(CASA);
    expect(ai.complete).not.toHaveBeenCalled();
    db.citizen.aiConsent = true;
    await ask({}, staff);
    expect(ai.complete.mock.calls[0][0]).toMatchObject({ source: 'admin', citizenId: 'ana' });
  });

  it('abrir ficha no atendimento fica registrado, sem o conteúdo', async () => {
    cards.mockResolvedValue({ kinds: ['IMOVEL'], options: [{ card: { id: 'casa', kind: 'IMOVEL', label: 'Casa', needsConfirmation: false }, suggestions: [{ fieldId: 'enderecoArvore', value: 'Rua do Sítio, 9', origin: 'CARD', confidence: 'HIGH' }] }] });
    await ask({}, staff);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ userId: 'servidor-1', citizenId: 'ana', action: 'CITIZEN_CARD_OPENED' }));
    expect(JSON.stringify(audit.mock.calls)).not.toContain('Sítio');
  });

  it('pessoa que não existe é recusada', async () => {
    await expect(runAsTenant('tenant-teste', async () => understandRequest('ninguem', { text: RELATO }, staff))).rejects.toMatchObject({ statusCode: 404 });
    await expect(runAsTenant('tenant-teste', async () => understandRequest('', { text: RELATO }, staff))).rejects.toMatchObject({ statusCode: 404 });
  });
});
