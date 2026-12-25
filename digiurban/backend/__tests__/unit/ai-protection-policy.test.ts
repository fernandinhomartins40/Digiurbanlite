/** Finalidades, regra deduzida do formulário e áreas fora da IA externa. */
import { allServices } from '../../src/catalog/services';
import {
  AI_BLOCKED_DEPARTMENTS, AI_PURPOSES, deriveFieldPolicies, deriveFieldPolicy, isAiBlockedArea, isPurposeAllowedInArea, protect, protectServiceData,
} from '../../src/services/ai-protection';

const service = (moduleType: string) => {
  const found = allServices.find((s) => s.moduleType === moduleType);
  if (!found) throw new Error(`Serviço ${moduleType} não existe no catálogo`);
  return found;
};
const blocked = (moduleType: string, formData?: unknown) => {
  const s = service(moduleType);
  return isAiBlockedArea({ departmentCode: s.departmentCode, moduleType, serviceName: s.name, formSchema: s.formSchema, formData });
};
const rule = (key: string, prop: any) => deriveFieldPolicy(key, prop).rule;

describe('finalidades', () => {
  it('são as oito do plano, com nível, limite e no máximo dois dados indiretos', () => {
    const levels = Object.fromEntries(Object.entries(AI_PURPOSES).map(([name, p]) => [name, p.level]));
    expect(levels).toEqual({
      entender_pedido: 3, extrair_campos: 3, bot_intencao: 3, bot_orientacao: 3, resumir_pedido: 2, rascunhar_resposta: 2, resumir_processo_interno: 3, assistente_servidor: 3,
    });
    for (const p of Object.values(AI_PURPOSES)) {
      expect(p.maxQuasi).toBe(2);
      expect(p.maxFieldChars).toBeGreaterThan(0);
      expect(p.allowsText).toBe(p.maxTextChars > 0);
    }
  });

  it('nenhuma vale em área bloqueada', () => {
    for (const name of Object.keys(AI_PURPOSES)) {
      expect(isPurposeAllowedInArea(name, { departmentCode: 'SERVICOS_PUBLICOS' })).toBe(true);
      expect(isPurposeAllowedInArea(name, { departmentCode: 'SAUDE' })).toBe(false);
    }
    expect(isPurposeAllowedInArea('outra', { departmentCode: 'SERVICOS_PUBLICOS' })).toBe(false);
  });
});

describe('regra do campo', () => {
  it('segue a seção 3.3', () => {
    expect(rule('citizen_name', { type: 'string', enum: ['a'] })).toBe('BLOCK');
    expect(rule('estadoCivil', { type: 'string', enum: ['Solteiro'] })).toBe('BLOCK');
    expect(rule('ponto', { type: 'string', title: 'Ponto de Referência' })).toBe('BLOCK');
    expect(rule('area', { type: 'number', title: 'Área (m²)' })).toBe('BLOCK');
    expect(rule('tipo', { type: 'string', title: 'Tipo de Poda', enum: ['Galhos Baixos'] })).toBe('ALLOW');
    expect(rule('urgente', { type: 'boolean', title: 'Caso Urgente?' })).toBe('ALLOW');
    expect(rule('dataEvento', { type: 'string', title: 'Data do Evento', format: 'date' })).toBe('RANGE');
    expect(deriveFieldPolicy('descricao', { type: 'string', title: 'Descrição', widget: 'textarea' })).toMatchObject({ rule: 'BLOCK', freeText: true });
    expect(rule('x', undefined)).toBe('BLOCK');
  });

  it.each(['Condição de Saúde', 'Tipo de Violência', 'Raça/Cor', 'Religião', 'Tipo de Deficiência', 'Faixa de Renda', 'Quantas Crianças?', 'Inscrito no CadÚnico?', 'Sexo do Aluno', 'CID-10'])(
    'tema sensível não sai nem liberado: %s', (title) => {
      expect(rule('campo_1', { type: 'string', title, enum: ['A', 'B'], 'x-ai-rule': 'ALLOW' })).toBe('BLOCK');
    });

  it('não confunde palavra parecida com tema sensível', () => {
    for (const title of ['Cidade do Evento', 'Motivo da Suspensão', 'Cor do Veículo']) expect(rule('campo_1', { type: 'string', title, enum: ['A'] })).toBe('ALLOW');
  });

  it('opção sensível também fecha o campo', () => {
    expect(rule('assunto', { type: 'string', title: 'Assunto', enum: ['Iluminação', 'Violência doméstica'] })).toBe('BLOCK');
  });

  it('x-ai-rule só restringe; marcação desconhecida fecha', () => {
    const list = { type: 'string', title: 'Tipo', enum: ['A'] };
    expect(rule('t', { ...list, 'x-ai-rule': 'BLOCK' })).toBe('BLOCK');
    expect(rule('t', { ...list, 'x-ai-rule': 'qualquer' })).toBe('BLOCK');
    expect(rule('t', { type: 'string', title: 'Texto', 'x-ai-rule': 'ALLOW' })).toBe('BLOCK');
    expect(rule('t', { type: 'string', title: 'Data', format: 'date', 'x-ai-rule': 'ALLOW' })).toBe('RANGE');
  });

  it('lê também a lista `fields` da tela de criar serviço', () => {
    const policies = deriveFieldPolicies({ fields: [{ id: 'campo_1', label: 'Tipo', type: 'select', options: ['A'] }, { id: 'campo_2', label: 'Relato', type: 'textarea' }, { id: 'campo_3', label: 'Nome do dono', type: 'text' }] });
    expect(policies.map((p) => [p.key, p.rule, Boolean(p.freeText)])).toEqual([['campo_1', 'ALLOW', false], ['campo_2', 'BLOCK', true], ['campo_3', 'BLOCK', false]]);
  });
});

describe('pedido de poda do catálogo', () => {
  const data = {
    enderecoArvore: 'Rua das Acácias, 123', localizacao: 'Calçada', motivoPoda: 'Galhos Baixos', descricao: 'Sou a Genivalda, da Rua das Acácias 123, e o galho bate no fio',
    citizen_name: 'Genivalda Teste', foraDoFormulario: 'segredo qualquer',
  };

  it('sai só o liberado, e o endereço some da descrição', () => {
    const { fields, freeTexts, known } = protectServiceData(service('PODA_CANTEIRO').formSchema, data);
    const p = protect({ purpose: 'resumir_pedido', fields, known, text: freeTexts.map((t) => t.value).join('\n') });
    expect(p.payload).toContain('Localização: Calçada\nMotivo da Poda: Galhos Baixos');
    expect(p.payload).toContain('galho bate no fio');
    expect(p.payload).not.toMatch(/Genivalda|Acácias|123|segredo/);
    expect(p.report.blocked).toEqual(expect.arrayContaining(['enderecoArvore', 'citizen_name', 'foraDoFormulario']));
  });

  it('valor fora da lista de opções não sai', () => {
    const { fields } = protectServiceData(service('PODA_CANTEIRO').formSchema, { motivoPoda: 'segredo da Genivalda' });
    expect(protect({ purpose: 'resumir_pedido', fields }).payload).toBe('');
  });
});

describe('todo o catálogo', () => {
  it('nenhum valor digitado em texto curto, número ou cadastro sai como campo', () => {
    for (const s of allServices) {
      if (!s.formSchema) continue;
      const policies = deriveFieldPolicies(s.formSchema);
      const props = s.formSchema.properties ?? {};
      const data = Object.fromEntries(policies.map((p) => [p.key, props[p.key]?.enum?.[0] ?? (props[p.key]?.type === 'boolean' ? true : `Zyxwv${p.key} 7391`)]));
      const { fields } = protectServiceData(s.formSchema, data);
      // sem os dados indiretos: aqui interessa só o vazamento
      const p = protect({ purpose: 'resumir_pedido', fields: fields.filter((f) => !f.quasi) });
      expect({ service: s.name, leak: /Zyxwv|7391/.test(p.payload) }).toEqual({ service: s.name, leak: false });
    }
  });
});

describe('áreas fora da IA externa', () => {
  it('os códigos bloqueados existem no catálogo', () => {
    const codes = new Set(allServices.map((s) => s.departmentCode));
    for (const code of AI_BLOCKED_DEPARTMENTS) expect(codes.has(code)).toBe(true);
    for (const s of allServices) if (AI_BLOCKED_DEPARTMENTS.has(s.departmentCode)) expect(isAiBlockedArea(s.departmentCode)).toBe(true);
  });

  it('reconhece secretaria com outro código ou só pelo nome', () => {
    for (const departmentName of ['Secretaria Municipal de Saúde', 'Secretaria da Mulher', 'Guarda Municipal']) expect(isAiBlockedArea({ departmentName })).toBe(true);
    expect(isAiBlockedArea('ASSISTENCIA')).toBe(true);
    for (const code of ['SERVICOS_PUBLICOS', 'AGRICULTURA', 'FINANCAS', 'EDUCACAO']) expect(isAiBlockedArea(code)).toBe(false);
    expect(isAiBlockedArea({ departmentCode: 'AGRICULTURA', serviceName: 'Assistência Técnica Rural' })).toBe(false);
  });

  it('os três serviços do teste', () => {
    expect(blocked('PODA_CANTEIRO')).toBe(false);
    expect(blocked('ALVARA_FUNCIONAMENTO')).toBe(false);
    expect(blocked('MATRICULA_ESCOLAR')).toBe(true);
  });

  it('denúncia anônima: só libera quando a pessoa disse claramente que não é', () => {
    const formSchema = { properties: { campo_9: { type: 'boolean', title: 'Desejo fazer denúncia anônima' } } };
    const area = (formData?: unknown) => isAiBlockedArea({ departmentCode: 'MEIO_AMBIENTE', formSchema, formData });
    expect([area(), area({}), area({ campo_9: true }), area({ campo_9: 'sim' })]).toEqual([true, true, true, true]);
    expect([area({ campo_9: false }), area({ campo_9: 'Não' })]).toEqual([false, false]);
    expect(isAiBlockedArea({ departmentCode: 'MEIO_AMBIENTE', formData: { dados: { denunciaAnonima: 'true' } } })).toBe(true);
    expect(isAiBlockedArea({ departmentCode: 'MEIO_AMBIENTE', anonymous: true })).toBe(true);
  });

  it('criança ou adolescente', () => {
    expect(isAiBlockedArea({ departmentCode: 'ESPORTES', serviceName: 'Escolinha para crianças' })).toBe(true);
    expect(isAiBlockedArea({ departmentCode: 'CULTURA', formSchema: { properties: { a: { title: 'Nome da Criança' } } } })).toBe(true);
    expect(isAiBlockedArea({ departmentCode: 'CULTURA', involvesMinor: true })).toBe(true);
  });
});
