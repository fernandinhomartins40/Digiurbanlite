/**
 * DigiBot — respostas aos campos e links do chat (regras puras). Dados fictícios.
 */
import { displayValue, FieldDef, fieldKind, matchOption, parseField } from '../src/bot/ai/fieldValues';
import { isAllowedLink, neutralizeLinks } from '../src/bot/ai/safeLinks';

const select = (...labels: string[]): FieldDef => ({ id: 'x', label: 'Campo', type: 'select', options: labels.map((l) => ({ id: l, label: l })) });
const multi = (...labels: string[]): FieldDef => ({ ...select(...labels), type: 'multiselect' });
const value = (field: FieldDef, input: unknown, fromAi = false) => {
  const r = parseField(field, input, { fromAi });
  return r.ok ? r.value : undefined;
};
const text = (label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ id: 'campo_1', label, type: 'text', ...extra });

describe('Campo de lista', () => {
  const ramo = select('Comércio', 'Indústria', 'Serviços', 'Outro');
  const motivo = select('Risco de Queda', 'Obstrução de Fiação', 'Obstrução de Sinalização', 'Galhos Baixos', 'Outro');
  const serie = select('Pré I', 'Pré II', '1º Ano', '2º Ano', '3º Ano', 'EJA');

  it.each([
    [ramo, 'Comércio', 'Comércio'],
    [ramo, 'COMERCIO', 'Comércio'],
    [ramo, '2', 'Indústria'],
    [ramo, 'opção 3', 'Serviços'],
    [ramo, 'a segunda', 'Indústria'],
    [ramo, 'comercoi', 'Comércio'],
    [ramo, 'servicos', 'Serviços'],
    [ramo, 'é um comércio de roupas', 'Comércio'],
    [ramo, 'outro', 'Outro'],
    [motivo, 'galhos', 'Galhos Baixos'],
    [motivo, 'fiação', 'Obstrução de Fiação'],
    [motivo, 'risco de qeda', 'Risco de Queda'],
    [serie, '2', '2º Ano'],
    [serie, 'segundo ano', '2º Ano'],
    [serie, 'pre ii', 'Pré II'],
    [select('Pai', 'Avô/Avó', 'Tio(a)', 'Irmão(ã)'), 'tia', 'Tio(a)'],
    [select('Pai', 'Avô/Avó', 'Tio(a)', 'Irmão(ã)'), 'irmã', 'Irmão(ã)'],
    [select('Poda', 'Poda Total'), 'quero poda total', 'Poda Total'],
  ])('aceita com tolerância (%#): "%s"', (field, input, expected) => {
    expect(value(field as FieldDef, input)).toBe(expected);
  });

  it.each([
    [ramo, 'padaria'],
    [ramo, '9'],
    [ramo, '0'],
    [ramo, '-1'],
    [ramo, '1.5'],
    [ramo, ''],
    [ramo, '🙂'],
    [ramo, 'não é comércio'],
    [ramo, 'comércio e indústria'],
    [ramo, 'fica do outro lado da rua'],
    [ramo, 'constructor'],
    [motivo, 'obstrução'],
    [motivo, 'talvez galhos'],
    [serie, '7'],
    [select('Casa', 'Caso'), 'casx'],
  ])('recusa o que não existe ou é ambíguo (%#)', (field, input) => {
    expect(value(field as FieldDef, input)).toBeUndefined();
  });

  it('a IA não escolhe pela posição e não inventa opção', () => {
    expect(value(ramo, '2', true)).toBeUndefined();
    expect(value(ramo, 'Agropecuária', true)).toBeUndefined();
    expect(value(ramo, { a: 1 }, true)).toBeUndefined();
    expect(value(ramo, 'comércio', true)).toBe('Comércio');
  });

  it('devolve o valor gravado, não o rótulo', () => {
    expect(value({ ...ramo, options: [{ value: 'manha', label: 'Manhã' }, { value: 'tarde', label: 'Tarde' }] }, 'Tarde')).toBe('tarde');
  });

  it('múltipla escolha: tudo existe ou pergunta de novo', () => {
    const f = multi('Poda', 'Limpeza', 'Plantio');
    expect(value(f, '1, 3')).toEqual(['Poda', 'Plantio']);
    expect(value(f, '1 e 1')).toEqual(['Poda']);
    expect(value(f, 'poda e limpesa')).toEqual(['Poda', 'Limpeza']);
    expect(value(f, 'todas')).toEqual(['Poda', 'Limpeza', 'Plantio']);
    expect(value(f, '1, 9')).toBeUndefined();
    expect(value(f, 'poda, pintura')).toBeUndefined();
    expect(value(f, 'poda e pintura')).toBeUndefined();
    expect(value(multi('Limpeza e Conservação', 'Poda'), 'limpeza e conservacao, poda')).toEqual(['Limpeza e Conservação', 'Poda']);
    expect(value(f, ['Poda', 'Plantio'], true)).toEqual(['Poda', 'Plantio']);
    expect(value(f, ['Poda', 'Pintura'], true)).toBeUndefined();
  });

  it('a frase de nova pergunta mostra as opções', () => {
    expect(parseField(ramo, 'padaria')).toEqual({ ok: false, reason: 'Não encontrei essa opção. Escolha uma destas: Comércio, Indústria, Serviços ou Outro.' });
  });

  it('texto vazio não escolhe a primeira da lista', () => {
    expect(matchOption('', [{ id: 'a', label: 'A' }])).toBeUndefined();
    expect(matchOption('!!!', [{ id: 'a', label: 'A' }])).toBeUndefined();
  });
});

describe('Outros tipos', () => {
  const bool: FieldDef = { id: 'b', label: 'Tem portão?', type: 'boolean', options: [{ id: 'true', label: 'Sim' }, { id: 'false', label: 'Não' }] };
  it.each([['sim', true], ['true', true], ['Não', false], ['false', false], ['nao, nunca', false], ['s', true], [true, true], ['não sei', undefined], ['talvez', undefined], ['azul', undefined]])('sim ou não: %s', (input, expected) => {
    expect(value(bool, input)).toBe(expected);
  });

  const number = (validation = {}): FieldDef => ({ id: 'n', label: 'Quantidade', type: 'number', validation });
  it.each([['3', 3], ['uns 20 m2', 20], ['20m²', 20], ['R$ 1.500,50', 1500.5], ['1.500', 1500], ['2,5', 2.5], ['2.5', 2.5], ['três', 3], ['uma árvore', 1], ['uma ou duas', undefined], ['um monte', undefined], ['2 mil', 2000], ['-5', undefined], ['entre 10 e 20', undefined], ['muitos', undefined], ['constructor', undefined]])('número: %s', (input, expected) => {
    expect(value(number(), input)).toBe(expected);
  });
  it('número respeita mínimo, máximo e inteiro', () => {
    expect(value(number({ min: 1 }), '0')).toBeUndefined();
    expect(value(number({ max: 10 }), '11')).toBeUndefined();
    expect(value(number({ integer: true }), '2,5')).toBeUndefined();
    expect(value(number({ min: -10 }), '-5')).toBe(-5);
  });

  const date: FieldDef = { id: 'd', label: 'Data da visita', type: 'date' };
  it.each([['25/03/2026', '2026-03-25'], ['5/3/2026', '2026-03-05'], ['2026-03-25', '2026-03-25'], ['25 de março de 2026', '2026-03-25'], ['25.03.26', '2026-03-25'], ['31/02/2026', undefined], ['99/99/9999', undefined], ['25/03', undefined], ['29/02/2025', undefined], ['amanhã cedo', undefined], ['de 01/03/2026 a 02/03/2026', undefined]])('data: %s', (input, expected) => {
    expect(value(date, input)).toBe(expected);
  });
  it('nascimento não fica no futuro', () => {
    const birth: FieldDef = { ...date, label: 'Data de Nascimento do Aluno' };
    expect(value(birth, `10/10/${new Date().getFullYear() + 1}`)).toBeUndefined();
    expect(value(birth, '10/10/85')).toBe('1985-10-10');
  });

  it.each([['14:30', '14:30'], ['14h30', '14:30'], ['9 horas', '09:00'], ['25:00', undefined], ['10:75', undefined]])('horário: %s', (input, expected) => {
    expect(value({ id: 'h', label: 'Hora', type: 'time' }, input)).toBe(expected);
  });
  it('data e horário', () => {
    const f: FieldDef = { id: 'dh', label: 'Quando', type: 'date-time' };
    expect(value(f, '25/03/2026 às 14h30')).toBe('2026-03-25T14:30');
    expect(value(f, '2026-03-25T14:30:00-03:00')).toBe('2026-03-25T14:30');
    expect(value(f, '25/03/2026')).toBeUndefined();
  });

  it.each([
    ['E-mail', 'Meu e-mail é Maria@Exemplo.com.', 'maria@exemplo.com'],
    ['E-mail', 'maria@exemplo', undefined],
    ['Telefone', '(43) 98877-6655', '43988776655'],
    ['Telefone', '+55 43 98877-6655', '43988776655'],
    ['Telefone', '98877-6655', undefined],
    ['Telefone', '00 00000-0000', undefined],
    ['CPF do Contato', '390.533.447-05', '39053344705'],
    ['CPF do Contato', '390.533.447-06', undefined],
    ['CPF do Contato', '111.111.111-11', undefined],
    ['CNPJ', '11.222.333/0001-81', '11222333000181'],
    ['CNPJ', '11.222.333/0001-82', undefined],
    ['CPF ou CNPJ', '11222333000181', '11222333000181'],
    ['CPF ou CNPJ', '39053344705', '39053344705'],
    ['CEP', '86010-000', '86010000'],
    ['CEP', '8601', undefined],
  ])('%s: "%s"', (label, input, expected) => {
    expect(value(text(label), input)).toBe(expected);
  });

  it('campo misto continua livre', () => {
    expect(fieldKind(text('Nome e CPF do responsável'))).toBe('text');
    expect(fieldKind(text('Telefone ou e-mail'))).toBe('text');
    expect(fieldKind(text('Local do telefone público'))).toBe('text');
  });

  it('texto: formato e tamanho do cadastro do serviço', () => {
    expect(value(text('CNPJ da obra', { validation: { pattern: '^\\d{4}$' }, type: 'textarea' }), 'ano 2026')).toBe('2026');
    expect(value(text('Ano', { validation: { pattern: '^\\d{4}$' } }), 'agora')).toBeUndefined();
    expect(value(text('Ano', { validation: { pattern: '([' } }), 'agora')).toBe('agora');
    expect(parseField(text('Motivo', { validation: { minLength: 30 } }), 'curto')).toEqual({ ok: false, reason: 'Escreva um pouco mais, com pelo menos 30 letras.' });
    expect(value(text('Motivo', { validation: { maxLength: 5 } }), 'comprido')).toBeUndefined();
    expect(value(text('Motivo'), '???')).toBeUndefined();
  });

  it('revisão em formato de gente', () => {
    expect([false, ['A', 'B'], '2026-03-25', '14:30', '2026-03-25T14:30', 2.5, 2026].map(displayValue)).toEqual(['Não', 'A, B', '25/03/2026', '14:30', '25/03/2026 14:30', '2,5', '2026']);
  });
});

describe('Links do texto da IA', () => {
  const env = { ...process.env };
  beforeEach(() => {
    process.env.FRONTEND_URL = 'https://digiurban.exemplo.test';
  });
  afterAll(() => {
    process.env = env;
  });

  it.each([
    ['https://www.gov.br/receita', true],
    ['https://prefeitura.pr.gov.br/a', true],
    ['www.saude.gov.br', true],
    ['https://digiurban.exemplo.test/cidadao', true],
    ['https://gov.br.mal.test', false],
    ['https://falsogov.br', false],
    ['https://gov.br@mal.test/x', false],
    ['https://outra.digiurban.exemplo.test', false],
    ['javascript:alert(1)', false],
    ['ftp://x.gov.br', false],
  ])('%s → %s', (url, ok) => {
    expect(isAllowedLink(url)).toBe(ok);
  });

  // o que o chat transformaria em link depois de tirar os trechos em código
  const clickable = (out: string) => out.replace(/`[^`]*`/g, '').match(/\]\(|\]\[|\]:|<\w|https?:|www\.|\S@\S/gi) || [];

  it.each([
    'Acesse https://mal.test/x agora',
    'Clique [aqui](https://mal.test/?d=1)',
    'Clique [site da prefeitura](<https://mal.test> "gov.br")',
    'Clique [aqui][1]\n\n[1]: https://mal.test',
    '<https://mal.test>',
    '<a href="https://mal.test">x</a>',
    '![x](https://mal.test/p.png)',
    'https\\://mal.test',
    '&#104;ttps://mal.test',
    'ht\u200btps://mal.test',
    '`x` www.mal.test. Fim',
    '_https://mal.test_',
    '**https://mal.test**',
    'mande para golpe@mal.test',
  ])('nada de fora fica clicável: %s', (raw) => {
    const out = neutralizeLinks(raw);
    expect(clickable(out)).toEqual([]);
    expect(out).toContain('mal.test');
  });

  it('nome de gov.br não esconde endereço de fora', () => {
    expect(neutralizeLinks('[https://www.gov.br](https://mal.test)')).toBe('https://www.gov.br: `https://mal.test`');
  });

  it('gov.br e o próprio site continuam; texto comum não muda', () => {
    expect(neutralizeLinks('Veja https://www.gov.br/cpf e https://digiurban.exemplo.test/ajuda.')).toBe('Veja https://www.gov.br/cpf e https://digiurban.exemplo.test/ajuda.');
    expect(neutralizeLinks('Posso ajudar com **poda** & limpeza?')).toBe('Posso ajudar com **poda** & limpeza?');
  });
});
