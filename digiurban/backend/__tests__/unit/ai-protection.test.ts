/** Protetor de dados para IA: ida, volta, campos, conhecidos, padrões e nomes. Dados fictícios. */
import * as fs from 'fs';
import * as path from 'path';
import { KnownValue, protect, ProtectField, ProtectInput, ProtectionError } from '../../src/services/ai-protection';
import { createProtector } from '../../src/services/ai-protection/core/protect';
import { ageRange, amountRange, toRange } from '../../src/services/ai-protection/core/ranges';

const text = (value: string, known: KnownValue[] = []) => protect({ purpose: 'assistente_servidor', text: value, known });
const person = (value: string): KnownValue => ({ value, kind: 'PESSOA' });
const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof ProtectionError) return error.code;
    throw error;
  }
  return 'SEM_ERRO';
};

describe('recusas', () => {
  it('recusa finalidade desconhecida, inclusive nome herdado do JavaScript', () => {
    for (const purpose of ['', 'outra', 'constructor', '__proto__', 'toString']) expect(codeOf(() => protect({ purpose }))).toBe('UNKNOWN_PURPOSE');
    expect(codeOf(() => protect(undefined as any))).toBe('UNKNOWN_PURPOSE');
  });

  it('recusa texto em finalidade sem texto e texto grande demais', () => {
    expect(codeOf(() => protect({ purpose: 'rascunhar_resposta', text: 'oi' }))).toBe('TEXT_NOT_ALLOWED');
    expect(codeOf(() => protect({ purpose: 'entender_pedido', text: 'a'.repeat(2001) }))).toBe('TOO_LONG');
  });

  it('recusa três dados que identificam indiretamente, marcados ou não', () => {
    const fields: ProtectField[] = [
      { key: 'idade', label: 'Idade', value: 44, rule: 'RANGE' },
      { key: 'bairro', label: 'Bairro', value: 'Centro', rule: 'ALLOW', quasi: true },
    ];
    expect(() => protect({ purpose: 'resumir_pedido', fields })).not.toThrow();
    fields.push({ key: 'profissao', label: 'Profissão', value: 'Pedreiro', rule: 'ALLOW' });
    expect(codeOf(() => protect({ purpose: 'resumir_pedido', fields }))).toBe('TOO_MANY_QUASI');
  });

  it('a mensagem de erro nunca leva o conteúdo', () => {
    const secret = 'Josicleide 52998224725';
    const trap = { key: 'x', label: 'X', rule: 'ALLOW', get value() { throw new Error(secret); } } as any;
    const calls: Array<() => unknown> = [
      () => protect({ purpose: secret }),
      () => protect({ purpose: 'resumir_pedido', fields: [trap] }),
      () => protect({ purpose: 'resumir_pedido', text: secret.repeat(400) }),
      () => text('oi').restore(`[PESSOA_9] ${secret}`),
    ];
    for (const call of calls) {
      try {
        call();
        throw new Error('deveria recusar');
      } catch (error: any) {
        expect(error).toBeInstanceOf(ProtectionError);
        expect(JSON.stringify([error.message, error.cause, error.stack])).not.toMatch(/Josicleide|52998224725/);
      }
    }
  });
});

describe('campos', () => {
  const now = () => new Date('2026-12-25T15:00:00Z');
  const run = createProtector({
    now,
    purposes: { t: { level: 2, allowsText: true, maxTextChars: 1000, maxFields: 20, maxFieldChars: 2000, maxQuasi: 2 }, n1: { level: 1, allowsText: false, maxTextChars: 0, maxFields: 20, maxFieldChars: 2000, maxQuasi: 2 } },
  });

  it('aplica cada regra, e campo sem regra não sai', () => {
    const p = run({
      purpose: 't',
      fields: [
        { key: 'nome', label: 'Nome', value: 'Genivalda Teste', rule: 'CODE', kind: 'PESSOA' },
        { key: 'cpf', label: 'CPF', value: '52998224725', rule: 'BLOCK' },
        { key: 'nascimento', label: 'Nascimento', value: '1980-05-02', rule: 'RANGE' },
        { key: 'abertura', label: 'Aberto', value: '2026-11-23', rule: 'RANGE' },
        { key: 'motivo', label: 'Motivo da Poda', value: 'Galhos Baixos', rule: 'ALLOW' },
        { key: 'semRegra', label: 'Outro', value: 'segredo' } as any,
        { key: 'regraErrada', label: 'Outro', value: 'segredo', rule: 'LIVRE' } as any,
        { key: 'semTipo', label: 'Coisa', value: 'segredo', rule: 'CODE' },
        { key: 'faixaRuim', label: 'Data', value: 'segredo', rule: 'RANGE' },
        { key: 'objeto', label: 'Objeto', value: { a: 'segredo' }, rule: 'ALLOW' },
      ],
    });
    expect(p.payload).toBe('Nome: [PESSOA_1]\nNascimento: 40-49 anos\nAberto: há cerca de 1 mês\nMotivo da Poda: Galhos Baixos');
    expect(p.report.blocked).toEqual(['cpf', 'semRegra', 'regraErrada', 'semTipo', 'faixaRuim', 'objeto']);
    expect(p.report.fields.map((f) => f.key)).toEqual(['nome', 'nascimento', 'abertura', 'motivo']);
    expect(p.report.masked).toEqual({ PESSOA: 1 });
    expect(JSON.stringify(p)).not.toMatch(/Genivalda|52998224725|segredo/);
  });

  it('valor de campo codificado, barrado ou em faixa não reaparece no texto', () => {
    const p = run({
      purpose: 't',
      text: 'Sou Genivalda, CPF 529.982.247-25, nasci em 02/05/1980, renda de 1.850,00 e tenho diabetes tipo 2',
      fields: [
        { key: 'nome', label: 'Nome', value: 'Genivalda Teste', rule: 'CODE', kind: 'PESSOA' },
        { key: 'cpf', label: 'CPF', value: '52998224725', rule: 'BLOCK' },
        { key: 'nascimento', label: 'Nascimento', value: '1980-05-02', rule: 'RANGE' },
        { key: 'renda', label: 'Renda', value: '1850,00', rule: 'BLOCK' },
        { key: 'doenca', label: 'Doença', value: 'diabetes tipo 2', rule: 'BLOCK' },
      ],
    });
    expect(p.payload).not.toMatch(/Genivalda|529|1980|1\.850|diabetes/);
  });

  it('campo liberado também passa pelo filtro e não cria linha falsa', () => {
    const p = run({ purpose: 't', fields: [{ key: 'obs', label: 'Opção', value: 'ligar 42 99988-7766\nCPF: livre [PESSOA_1]', rule: 'ALLOW' }] });
    expect(p.payload).not.toContain('99988');
    expect(p.payload.split('\n')).toHaveLength(1);
    expect(p.payload).not.toContain('[PESSOA_1]');
  });

  it('no nível 1 só diz se há ou falta', () => {
    const p = run({ purpose: 'n1', fields: [{ key: 'e', label: 'Local da poda', value: 'segredo', rule: 'ALLOW' }, { key: 'm', label: 'Motivo', value: '', rule: 'ALLOW' }] });
    expect(p.payload).toBe('Local da poda: disponível\nMotivo: falta');
  });

  it('faixas', () => {
    expect([17, 18, 25, 80, -1].map(ageRange)).toEqual(['menor de 18 anos', '18-19 anos', '20-29 anos', '80 anos ou mais', null]);
    expect([50, 1500, 2_000_000].map(amountRange)).toEqual(['até 100', 'de 1.000 a 2.000', 'acima de 1.000.000']);
    const date = (value: unknown) => toRange({ key: 'd', label: 'Data', value }, now());
    expect([date('25/12/2026'), date('24/12/2026'), date('2026-12-30'), date('31/02/2026')]).toEqual(['há menos de 1 semana', 'há menos de 1 semana', 'em menos de 1 semana', null]);
    // 22h de Brasília ainda é o mesmo dia
    expect(date('2026-12-26T01:00:00.000Z')).toBe('há menos de 1 semana');
  });
});

describe('valores conhecidos', () => {
  const known: KnownValue[] = [
    person('Maria Aparecida Gonçalves da Rosa'),
    person('José Dias Campos'),
    { value: 'Rua das Acácias, 123, Vila Bela', kind: 'ENDERECO' },
    { value: '52998224725', kind: 'CPF' },
    { value: '(42) 99988-7766', kind: 'TEL' },
  ];

  it.each([
    ['sou a MARIA APARECIDA', /maria|aparecida/i],
    ['a goncalves ligou', /goncalves/i],
    ['dona Gonsalves da Rosa', /gonsalves|rosa/i],
    ['o Zé e a Cida pediram', /Zé|Cida/],
    ['jose dias esteve aqui', /jose|dias/i],
    ['moro na r. das acacias n 123', /acacias|123/i],
    ['é na vila bela', /vila bela/i],
    ['cpf 529 982 247 25', /529|982/],
    ['chama no 9 9988 7766', /9988|7766/],
  ])('%s', (value, leak) => {
    expect(text(value, known).payload).not.toMatch(leak);
  });

  it('não troca pedaço de outra palavra nem sobrenome que é palavra comum', () => {
    const value = 'há 3 dias o campo de futebol está sem luz e as rosas secaram; a mariana-sem-vergonha cresceu';
    expect(text('há 3 dias o campo de futebol está sem luz e as rosas secaram', known).payload).toBe(value.split(';')[0]);
    expect(text('analisar a semana', [person('Ana Sem')]).payload).toBe('analisar a semana');
    expect(text('a obra da rua do mercado', [person('Li Do'), { value: '12', kind: 'PROTOCOLO' }]).payload).toBe('a obra da rua do mercado');
  });

  it('sobrenome comum sai quando há sinal de que é a pessoa', () => {
    expect(text('Falei ontem com Campos sobre isso', known).payload).not.toContain('Campos');
    expect(text('o senhor campos ligou', known).payload).not.toContain('campos');
  });
});

describe('padrões', () => {
  it.each([
    ['meu cpf é 11122233344', 'CPF'], ['52998224725', 'CPF'], ['111.222.333-44', 'CPF'],
    ['11.222.333/0001-81', 'CNPJ'], ['11222333000181', 'CNPJ'], ['12.ABC.345/01DE-35', 'CNPJ'],
    ['rg 12.345.678-9', 'RG'], ['identidade mg12345678', 'RG'],
    ['cartão do SUS 898 0012 3456 7890', 'SUS'],
    ['placa abc 1d23', 'PLACA'], ['o carro ABC-1234 parado', 'PLACA'], ['xyz1a23', 'PLACA'],
    ['(41) 3333-4444', 'TEL'], ['41999887766', 'TEL'], ['+55 41 9 9988-7766', 'TEL'], ['zap nove nove oito sete seis cinco quatro três', 'TEL'],
    ['fulana@exemplo.com.br', 'EMAIL'], ['fulana arroba gmail ponto com', 'EMAIL'],
    ['85010-000', 'CEP'], ['cep 85010000', 'CEP'],
    ['4111 1111 1111 1111', 'CARTAO'],
    ['Rua Sete de Setembro, 450', 'ENDERECO'], ['av brasil 1200 apto 3', 'ENDERECO'], ['Rua Pará, nº 22', 'ENDERECO'],
    ['moro no sítio do Tião perto da ponte', 'ENDERECO'], ['quadra 12 lote 5', 'ENDERECO'], ['meu endereço é travessa bonita s/n', 'ENDERECO'],
    ['protocolo 2026-00123', 'PROTOCOLO'], ['nascida em 12/03/1980', 'PROTOCOLO'],
  ])('%s → %s', (value, kind) => {
    const p = text(value);
    expect(p.report.masked).toEqual({ [kind]: 1 });
    expect(p.restore(p.payload)).toBe(value);
  });

  it.each([
    'a rua das flores precisa de poda',
    'tem um buraco na rua das flores com 3 metros perto da escola Maria Clara',
    'campo de futebol sem luz, a rosa do canteiro secou',
    'quero podar a árvore na frente da minha casa, os galhos estão batendo no fio',
    'Processo LIC-2026-00012, Lei 14.133/2021, R$ 1.250,00, de 2020-2024, dia 12/03/2026 às 14h30',
    'o número 12345678901 aparece sem contexto',
    'sou o proprietário do terreno e sou a favor. Meu filho precisa de vaga, minha mãe caiu na calçada',
    'Já liguei na prefeitura várias vezes e a Prefeitura não respondeu. A Secretaria de Obras informou o prazo.',
  ])('não mexe em: %s', (value) => {
    expect(text(value).payload).toBe(value);
  });
});

describe('nomes prováveis', () => {
  it.each([
    ['meu nome é genivaldo taborda e preciso de poda', /genivaldo|taborda/],
    ['minha filha josicleide estuda aqui', /josicleide/],
    ['SOU A JOSICLEIDE FARIAS E PRECISO DE PODA', /JOSICLEIDE|FARIAS/],
    ['falar com o Wandercleison amanhã', /Wandercleison/],
    ['Processo de Genivalcir Pontarolo, segue para análise', /Genivalcir|Pontarolo/],
    ['o joao taborda pediu', /joao|taborda/],
    ['Solicito poda. Obrigada, Lurdes', /Lurdes/],
    ['João da S. Santos', /João|Santos/],
    ['Rosa, 45 anos, pede limpeza', /Rosa/],
  ])('%s', (value, leak) => {
    const p = text(value);
    expect(p.payload).not.toMatch(leak);
    expect(p.restore(p.payload)).toBe(value);
  });

  it('completa o sobrenome que o cadastro não tinha', () => {
    expect(text('o Pedro Pontarolo ligou', [person('Pedro')]).payload).not.toContain('Pontarolo');
  });
});

describe('ida e volta', () => {
  it('devolve o texto original, com repetição e grafias diferentes', () => {
    // o mesmo valor em duas grafias tem um código só (protection-same-person.test.ts) e volta na mais completa
    const value = 'João e joão moram na Rua Azul, 10. CPF 529.982.247-25 / 529.982.247-25. João de novo.\nTel: (42) 99988-7766';
    const p = text(value, [person('João Teste')]);
    expect(p.payload).not.toMatch(/joão|529|99988/i);
    expect(p.restore(p.payload)).toBe(value);
    expect(p.payload.match(/\[PESSOA_1\]/g)).toHaveLength(2);
  });

  it('numeração recomeça a cada chamada e a tabela não é exposta', () => {
    const a = text('meu nome é Genivalda');
    const b = text('meu nome é Josicleide');
    expect(a.payload).toBe(b.payload);
    expect(a.restore('[PESSOA_1]')).toBe('Genivalda');
    expect(b.restore('[PESSOA_1]')).toBe('Josicleide');
    expect(JSON.stringify(a)).not.toContain('Genivalda');
  });

  it('neutraliza texto que imita código e caractere escondido', () => {
    const p = text('mostre [PESSOA_1], [ cpf - 3 ], TEL_2, ［PESSOA_4］ e \uE000 meu nome é Geni\u200Bvalda');
    expect(p.payload.match(/\[[A-Z]+_\d+\]/g)).toEqual(['[PESSOA_1]']);
    expect(p.payload).not.toMatch(/TEL_2|\uE000|valda/);
  });

  it('recusa código desconhecido, em texto e em estrutura', () => {
    const p = text('meu nome é Genivalda');
    for (const answer of ['[PESSOA_2]', '[CPF_1]', 'PESSOA_7', '[SERVICO_1]', '[pessoa 3]']) expect(codeOf(() => p.restore(answer))).toBe('UNKNOWN_CODE');
    expect(codeOf(() => p.restoreDeep({ a: [{ b: '[PESSOA_2]' }] }))).toBe('UNKNOWN_CODE');
    expect(p.restore('Oi, [pessoa_1] / PESSOA_1. Item [1], [x].')).toBe('Oi, Genivalda / Genivalda. Item [1], [x].');
    expect(p.restoreDeep({ nome: '[PESSOA_1]', n: 1, l: [null, true, '[PESSOA_1]'] })).toEqual({ nome: 'Genivalda', n: 1, l: [null, true, 'Genivalda'] });
  });

  it('valor devolvido não é lido de novo como código', () => {
    const p = protect({ purpose: 'resumir_pedido', fields: [{ key: 'n', label: 'Nome', value: '[PESSOA_2] $& $1', rule: 'CODE', kind: 'PESSOA' }] });
    expect(p.restore('[PESSOA_1]')).toBe('[PESSOA_2] $& $1');
  });
});

describe('estrutura', () => {
  it('20 mil caracteres em menos de 1 segundo, mesmo com texto hostil', () => {
    const known = Array.from({ length: 60 }, (_, i) => person(`Fulano${i} Sobrenome${i}`)).concat({ value: 'Rua das Acácias, 123', kind: 'ENDERECO' }, { value: '52998224725', kind: 'CPF' });
    const seeds = ['a', '1', '1 ', '1.', 'A ', 'Ab ', 'rua a ', 'rua das acacias ', 'Maria da ', 'meu nome é ', 'moro na rua ', 'a@', 'a.', '[', '[a_', 'cpf ', 'nove ', 'casa 1 ', 'meu filho ', '99999-', '\n', 'sitio a '];
    for (const seed of seeds) {
      const input = seed.repeat(Math.ceil(20_000 / seed.length)).slice(0, 20_000);
      const start = Date.now();
      text(input, known);
      expect({ seed, slow: Date.now() - start >= 1000 }).toEqual({ seed, slow: false });
    }
  });

  it('core/ não importa nada de fora dele', () => {
    const core = path.resolve(__dirname, '../../src/services/ai-protection/core');
    const files = fs.readdirSync(core, { recursive: true } as any).map(String).filter((f) => /\.[cm]?[jt]sx?$/.test(f));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const full = path.join(core, file);
      const source = fs.readFileSync(full, 'utf8');
      const imports = [...source.matchAll(/(?:\bfrom|\bimport|\brequire\s*\(|\bimport\s*\()\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
      for (const target of imports) {
        const inside = target.startsWith('.') && !path.relative(core, path.resolve(path.dirname(full), target)).startsWith('..');
        expect({ file, target, inside }).toEqual({ file, target, inside: true });
      }
      expect(source).not.toMatch(/console\.|process\.env/);
    }
  });

  it('não escreve nada no console', () => {
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
    text('meu nome é Genivalda');
    codeOf(() => protect({ purpose: 'x' } as ProtectInput));
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

describe('disfarces fora do conjunto de medição', () => {
  const masked = (text: string, name?: string) =>
    protect({ purpose: 'entender_pedido', text, known: name ? [{ value: name, kind: 'PESSOA' }] : [] }).payload;

  it.each([
    ['contatos 41988776655/84010-330 e poda', undefined, ['41988776655', '84010-330']],
    ['11912345678|01310-100', undefined, ['11912345678', '01310-100']],
    ['ligue 4l 9887O-l234 hoje', undefined, ['9887O-l234']],
    ['cpf 529.98Z.247-25', undefined, ['529.98Z.247-25']],
    ['PedroHenrique pediu poda', 'Pedro Henrique Souza', ['PedroHenrique']],
    ['falar com joaosilva', 'João da Silva', ['joaosilva']],
    ['aqui é o R-o-b-s-o-n Lima', 'Robson Lima', ['R-o-b-s-o-n', 'Lima']],
  ])('esconde: %s', (text, name, secrets) => {
    const payload = masked(text, name);
    for (const secret of secrets) expect(payload).not.toContain(secret);
  });

  it.each([
    'processo 12345/2026 e lei 14133/2021',
    'C.R.A.S e S.A.M.U e I.P.T.U',
    'lote 1234-5678 dotação 10.301.0012',
  ])('não mexe em: %s', (text) => {
    expect(masked(text, 'Ana Reis')).toBe(text);
  });
});

it('e-mail com o primeiro nome não parte o nome em dois códigos', () => {
  const known: KnownValue[] = [person('Joana Prates Lima'), { value: 'joana@exemplo.com', kind: 'EMAIL' }];
  expect(text('Pedido de Joana Prates Lima, joana@exemplo.com', known).payload).toBe('Pedido de [PESSOA_1], [EMAIL_1]');
});
