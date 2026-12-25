/** Ficha → campo do serviço: liga pelo título e, na dúvida, não liga. */

import { cardDraftsFromForm, cardKindsForService, serviceAcceptsCards, suggestionsFromCard } from '../../src/services/citizen-cards/card-mapper';
import { isValidCnpj, parseCardData, parseCardLabel } from '../../src/services/citizen-cards/card-schemas';

const service = (properties: Record<string, any>, name = 'Serviço qualquer') => ({ name, moduleType: null, formSchema: { type: 'object', properties } });
const field = (title: string, extra: any = {}) => ({ campo_1: { type: 'string', title, ...extra } });
const cards = {
  IMOVEL: { endereco: 'Rua das Flores, 10', inscricaoImobiliaria: '01.02.003', areaTerreno: 250.5, areaConstruida: 90 },
  VEICULO: { placa: 'ABC1D23', marcaModelo: 'Fiat Uno' },
  NEGOCIO: { cnpj: '11222333000181', razaoSocial: 'Loja Exemplo Ltda', nomeFantasia: 'Loja Exemplo', ramo: 'Comércio', endereco: 'Rua B, 20' },
} as const;
const values = (kind: keyof typeof cards, target: any) =>
  suggestionsFromCard({ kind, data: { ...cards[kind] } as any, needsConfirmation: false }, target).map((item) => item.value);

describe('liga pelo título', () => {
  it.each([
    ['IMOVEL', 'Endereço do Imóvel', 'Rua das Flores, 10'],
    ['IMOVEL', 'Endereço Completo do Imóvel', 'Rua das Flores, 10'],
    ['IMOVEL', 'Inscrição Imobiliária (se possuir)', '01.02.003'],
    ['IMOVEL', 'Área do Terreno (m²)', '250,5'],
    ['VEICULO', 'Placa do Veículo', 'ABC1D23'],
    ['VEICULO', 'Marca/Modelo do Veículo', 'Fiat Uno'],
    ['NEGOCIO', 'CNPJ (se já constituída)', '11.222.333/0001-81'],
    ['NEGOCIO', 'Razão Social da Empresa', 'Loja Exemplo Ltda'],
    ['NEGOCIO', 'Endereço do Estabelecimento', 'Rua B, 20'],
  ] as const)('%s: %s', (kind, title, expected) => {
    expect(values(kind, service(field(title)))).toEqual([expected]);
  });

  it.each([
    'Endereço', 'Endereço Completo', 'Endereço Residencial', 'Endereço da Obra', 'Bairro', 'Matrícula do Imóvel', 'Tipo de Uso do Imóvel',
    'Possui Imóvel?', 'Área do Terreno', 'Área do Terreno (hectares)', 'Área do Terreno Real (m²)', 'Área a Construir (m²)', 'Área do Imóvel (m²)',
    'Número de Inscrição (Imobiliária ou Municipal)', 'Inscrição Municipal', 'Placa do Veículo (se visível)', 'Modelo do Veículo', 'Tipo de Veículo',
    'CPF/CNPJ', 'CPF/CNPJ Vendedor', 'Nome Fantasia Desejado', 'Endereço Comercial Atualizado', 'Nome do Estabelecimento', 'Tipo de Atividade',
  ])('na dúvida não liga: %s', (title) => {
    const target = service(field(title));
    expect([...values('IMOVEL', target), ...values('VEICULO', target), ...values('NEGOCIO', target)]).toEqual([]);
  });

  it('dois campos para o mesmo dado, ou outra empresa no formulário: não liga', () => {
    expect(values('VEICULO', service({ a: { type: 'string', title: 'Placa' }, b: { type: 'string', title: 'Placa do Veículo' } }))).toEqual([]);
    expect(values('NEGOCIO', service({ a: { type: 'string', title: 'CNPJ' }, b: { type: 'string', title: 'Empresa Empregadora' } }))).toEqual([]);
  });

  it('respeita o jeito do campo: só números, opções e tamanho', () => {
    expect(values('NEGOCIO', service(field('CNPJ', { pattern: '^\\d{14}$', maxLength: 14 })))).toEqual(['11222333000181']);
    expect(values('NEGOCIO', service(field('Ramo de Atividade', { enum: ['Indústria', 'COMERCIO'] })))).toEqual(['COMERCIO']);
    expect(values('NEGOCIO', service(field('Ramo de Atividade', { enum: ['Indústria'] })))).toEqual([]);
    expect(values('IMOVEL', service(field('Área do Terreno (m²)', { type: 'number' })))).toEqual([250.5]);
    expect(values('IMOVEL', service(field('Endereço do Imóvel', { maxLength: 5 })))).toEqual([]);
    expect(values('VEICULO', service(field('Placa', { type: 'boolean' })))).toEqual([]);
  });

  it('formulário feito na tela (lista fields)', () => {
    const target = { name: 'Novo', formSchema: { fields: [{ id: 'campo_9', label: 'Placa do veículo', type: 'text' }] } };
    expect(suggestionsFromCard({ kind: 'VEICULO', data: cards.VEICULO as any, needsConfirmation: true }, target)).toEqual([
      { fieldId: 'campo_9', value: 'ABC1D23', origin: 'CARD', confidence: 'LOW' },
    ]);
  });
});

describe('denúncia e anonimato', () => {
  it.each(['Denúncia de Transporte Clandestino', 'Reclamação sobre Trânsito', 'Manifestação na Ouvidoria', 'Registro de Boletim de Ocorrência'])('%s', (name) => {
    expect(serviceAcceptsCards(service(field('Placa do Veículo'), name))).toBe(false);
    expect(values('VEICULO', service(field('Placa do Veículo'), name))).toEqual([]);
  });

  it('formulário que permite ficar anônimo', () => {
    const target = service({ ...field('Placa do Veículo'), denunciaAnonima: { type: 'boolean', title: 'Quero sigilo' } });
    expect(cardKindsForService(target)).toEqual([]);
    expect(cardDraftsFromForm(target, { campo_1: 'ABC1D23' })).toEqual([]);
  });
});

describe('do pedido para a ficha', () => {
  it('monta só com valor válido e que identifique a ficha', () => {
    const target = service({ p: { type: 'string', title: 'Placa' }, m: { type: 'string', title: 'Marca/Modelo' }, t: { type: 'number', title: 'Área do Terreno (m²)' }, e: { type: 'string', title: 'Endereço do Imóvel' } });
    expect(cardDraftsFromForm(target, { p: 'abc 1234', m: 'Uno', t: '250,5', e: 'Rua A, 1' })).toEqual([
      { kind: 'IMOVEL', data: { endereco: 'Rua A, 1', areaTerreno: 250.5 } },
      { kind: 'VEICULO', data: { placa: 'ABC1234', marcaModelo: 'Uno' } },
    ]);
    expect(cardDraftsFromForm(target, { p: 'não sei', m: 'Uno', t: 10 })).toEqual([]);
  });
});

describe('conteúdo da ficha', () => {
  it('recusa campo fora da lista sem repetir o que foi enviado', () => {
    const parsed = parseCardData('VEICULO', { placa: 'ABC1D23', cartaoSus: '700000000000005' });
    expect(parsed.ok).toBe(false);
    expect(JSON.stringify(parsed)).not.toMatch(/7000|cartaoSus|ABC1D23/);
  });

  it('erros em português e sem o valor', () => {
    for (const [kind, data] of [['NEGOCIO', { cnpj: '11222333000180' }], ['VEICULO', { placa: 'QUALQUER' }], ['IMOVEL', { areaTerreno: '12x' }], ['IMOVEL', {}], ['IMOVEL', null], ['IMOVEL', { cep: '123' }]] as const) {
      const parsed: any = parseCardData(kind, data);
      expect(parsed.ok).toBe(false);
      expect(parsed.error).toMatch(/inválid|informe|Preencha/);
      expect(parsed.error).not.toMatch(/11222333000180|QUALQUER|12x/);
    }
  });

  it('CNPJ de números e com letras', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('12.ABC.345/01DE-35')).toBe(true);
    expect(isValidCnpj('12.ABC.345/01DE-36')).toBe(false);
    expect(isValidCnpj('11111111111111')).toBe(false);
  });

  it('nome da ficha não aceita placa nem número de documento', () => {
    expect(parseCardLabel('NEGOCIO', ' Minha  loja 2 ')).toEqual({ ok: true, value: 'Minha loja 2' });
    expect(parseCardLabel('IMOVEL', '')).toEqual({ ok: true, value: 'Meu imóvel' });
    for (const label of ['Uno ABC1D23', 'Carro abc-1234', 'CNPJ 11.222.333/0001-81', 'x'.repeat(61)]) expect(parseCardLabel('VEICULO', label).ok).toBe(false);
  });
});
