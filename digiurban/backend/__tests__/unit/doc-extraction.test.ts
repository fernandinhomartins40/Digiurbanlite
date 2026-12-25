/** Dados aproveitados da foto do documento. Todos os dados são fictícios. */
import { extractDocument, isPersonName, isValidCnh, isValidCnpj, properName, writtenDate } from '../../src/services/doc-reading/extract';
import { analyzeReading, detectKind, EngineLine, kindMatches, mrzCheckDigit } from '../../src/services/doc-reading/rules';

const today = new Date('2026-12-01T12:00:00Z');
/** linhas só com texto, na ordem de leitura */
const plain = (texts: string[], score = 0.97): EngineLine[] => texts.map((text) => ({ text, score }));
/** linhas com posição, como o motor manda: [texto, x, y, nota?] */
const placed = (rows: Array<[string, number, number, number?]>): EngineLine[] => rows.map(([text, x, y, score]) => ({ text, x, y, score: score ?? 0.97 }));
const values = (lines: EngineLine[], options = {}) => {
  const result = extractDocument(lines, { today, ...options });
  return Object.fromEntries(Object.entries(result.fields).map(([key, item]) => [key, item!.value]));
};

function td1(birth: string, surname: string, given: string) {
  const doc = '52998224'.padEnd(9, '<');
  const l1 = `IDBRA${doc}${mrzCheckDigit(doc)}`.padEnd(30, '<');
  const base = `${birth}${mrzCheckDigit(birth)}F350101${mrzCheckDigit('350101')}BRA`.padEnd(29, '<');
  const l2 = base + mrzCheckDigit(l1.slice(5, 30) + base.slice(0, 7) + base.slice(8, 15) + base.slice(18, 29));
  return [l1, l2, `${surname}<<${given.replace(/ /g, '<')}`.padEnd(30, '<')];
}

const RG: Array<[string, number, number, number?]> = [
  ['CARTEIRA DE IDENTIDADE', 600, 20],
  ['REGISTRO GERAL', 60, 100],
  ['12.345.678-9', 330, 101],
  ['DATA DE EXPEDIÇÃO', 900, 100],
  ['10/05/2010', 1200, 101],
  ['NOME', 60, 180],
  ['MARIA DA SILVA SOUZA', 330, 181],
  ['FILIAÇÃO', 60, 260],
  ['JOSÉ PEREIRA SOUZA', 330, 261],
  ['ANA LÚCIA DA SILVA', 330, 320],
  ['NATURALIDADE', 60, 400],
  ['DATA DE NASCIMENTO', 900, 400],
  ['CURITIBA - PR', 60, 460],
  ['01/02/1980', 905, 461],
  ['CPF', 60, 540],
  ['529.982.247-25', 330, 541],
];
const without = (rows: typeof RG, text: string) => rows.filter(([item]) => item !== text);

describe('extração — identidade', () => {
  it('RG: nome do titular, CPF, nascimento e número', () => {
    expect(values(placed(RG))).toEqual({ name: 'Maria da Silva Souza', cpf: '529.982.247-25', birthDate: '1980-02-01', rg: '12.345.678-9' });
  });

  it('valor que a leitura perdeu fica vazio: não vira o nome dos pais nem a data de expedição', () => {
    expect(values(placed(without(RG, 'MARIA DA SILVA SOUZA')))).not.toHaveProperty('name');
    expect(values(placed(without(RG, '01/02/1980')))).not.toHaveProperty('birthDate');
    expect(values(placed(without(RG, '12.345.678-9')))).not.toHaveProperty('rg');
  });

  it('sem a posição das linhas também não chuta', () => {
    const texts = RG.map(([text]) => text);
    expect(values(plain(texts))).not.toHaveProperty('birthDate'); // há outra data por perto
    expect(values(plain(texts.filter((text) => text !== 'MARIA DA SILVA SOUZA')))).not.toHaveProperty('name');
  });

  it('leitura ruim, data impossível ou futura não é devolvida', () => {
    const swap = (from: string, to: string, score?: number) => placed(RG.map((row) => (row[0] === from ? [to, row[1], row[2], score] : row)) as typeof RG);
    expect(values(swap('MARIA DA SILVA SOUZA', 'MARIA DA SILVA SOUZA', 0.6))).not.toHaveProperty('name');
    expect(values(swap('01/02/1980', '31/02/1980'))).not.toHaveProperty('birthDate');
    expect(values(swap('01/02/1980', '01/02/2090'))).not.toHaveProperty('birthDate');
    // nascimento depois da expedição: alguma das duas foi lida errado
    expect(values(swap('01/02/1980', '01/02/2018'))).not.toHaveProperty('birthDate');
    expect(values(swap('529.982.247-25', '529.982.247-26'))).not.toHaveProperty('cpf');
  });

  it('CPF do responsável não vira o do titular, e dois CPFs são dúvida', () => {
    const base = placed(without(without(RG, 'CPF'), '529.982.247-25'));
    expect(values([...base, ...placed([['CPF DO RESPONSÁVEL 529.982.247-25', 60, 540]])])).not.toHaveProperty('cpf');
    expect(values([...placed(RG), ...placed([['CPF 111.444.777-35', 60, 700]])])).not.toHaveProperty('cpf');
  });

  it('CNH: nome, nascimento, CPF, número com dígito conferido', () => {
    expect(isValidCnh('02650306461')).toBe(true);
    expect(isValidCnh('02650306462')).toBe(false);
    const cnh = placed([
      ['CARTEIRA NACIONAL DE HABILITAÇÃO', 500, 20],
      ['2 e 1 NOME E SOBRENOME', 300, 100],
      ['1ª HABILITAÇÃO', 1200, 100],
      ['JOÃO CARLOS DE ALMEIDA', 300, 140],
      ['15/08/2003', 1200, 140],
      ['3 DATA, LOCAL E UF DE NASCIMENTO', 700, 200],
      ['20/03/1985, PALMITAL, PR', 700, 240],
      ['4a DATA EMISSÃO', 700, 300],
      ['4b VALIDADE', 1100, 300],
      ['10/01/2023', 700, 340],
      ['09/01/2033', 1100, 340],
      ['4c DOC. IDENTIDADE/ÓRG. EMISSOR/UF', 700, 400],
      ['98765432 SESP PR', 700, 440],
      ['4d CPF', 700, 500],
      ['5 Nº REGISTRO', 1100, 500],
      ['111.444.777-35', 700, 540],
      ['02650306461', 1100, 540],
      ['FILIAÇÃO', 700, 700],
      ['PEDRO DE ALMEIDA', 700, 740],
    ]);
    expect(values(cnh)).toEqual({ name: 'João Carlos de Almeida', birthDate: '1985-03-20', cpf: '111.444.777-35', cnhNumber: '02650306461', rg: '98765432' });
  });

  it('CIN: a faixa MRZ válida confirma nascimento e nome; se não combina, fica vazio', () => {
    const head = ['CARTEIRA DE IDENTIDADE NACIONAL', 'CPF 529.982.247-25'];
    const mrz = td1('800201', 'SOUZA', 'MARIA DA SILVA');
    const onlyMrz = extractDocument(plain([...head, ...mrz]), { today });
    expect(onlyMrz.kind).toBe('CIN');
    expect(onlyMrz.fields.birthDate).toEqual({ value: '1980-02-01', confidence: 'HIGH' });
    expect(onlyMrz.fields.name).toEqual({ value: 'Maria da Silva Souza', confidence: 'LOW' });
    const both = extractDocument(plain([...head, 'NOME: MARIA DA SILVA SOUZA', ...mrz]), { today });
    expect(both.fields.name).toEqual({ value: 'Maria da Silva Souza', confidence: 'HIGH' });
    expect(values(plain([...head, 'NOME: CARLA MENDES ROCHA', ...mrz]))).not.toHaveProperty('name');
    expect(values(plain([...head, 'DATA DE NASCIMENTO 05/06/1979', ...mrz]))).not.toHaveProperty('birthDate');
    // dígito de controle errado: a faixa é ignorada
    const bad = [mrz[0], mrz[1].replace('800201', '800202'), mrz[2]];
    expect(values(plain([...head, ...bad]))).toEqual({ cpf: '529.982.247-25', rg: '529.982.247-25' });
  });
});

describe('extração — certidão de nascimento', () => {
  const cert = [
    'REGISTRO CIVIL DAS PESSOAS NATURAIS',
    'CERTIDÃO DE NASCIMENTO',
    'NOME',
    'PEDRO HENRIQUE SOUZA LIMA',
    'MATRÍCULA',
    'DATA DE NASCIMENTO POR EXTENSO',
    'DIA',
    'MÊS',
    'ANO',
    'QUINZE DE MARÇO DE DOIS MIL E DEZOITO',
    '15',
    '03',
    '2018',
    'HORA DE NASCIMENTO',
    'FILIAÇÃO',
    'ANA PAULA SOUZA',
    'CARLOS LIMA',
    'AVÓS',
    'JOÃO SOUZA',
    'DATA DO REGISTRO POR EXTENSO',
    'VINTE DE MARÇO DE DOIS MIL E DEZOITO',
    'CPF 529.982.247-25',
  ];

  it('nome da criança, nascimento e filiação; nunca o CPF nem quem é a mãe', () => {
    const result = extractDocument(plain(cert), { today });
    expect(result.holder).toBe('CHILD');
    expect(result.fields.birthDate).toEqual({ value: '2018-03-15', confidence: 'HIGH' });
    expect(values(plain(cert))).toEqual({ name: 'Pedro Henrique Souza Lima', birthDate: '2018-03-15', parents: 'Ana Paula Souza e Carlos Lima' });
  });

  it('extenso e números que não combinam = vazio; mãe só com o rótulo', () => {
    expect(values(plain(cert.map((text) => (text === '15' ? '16' : text))))).not.toHaveProperty('birthDate');
    const labelled = cert.flatMap((text) => (text === 'FILIAÇÃO' ? ['MÃE: ANA PAULA SOUZA', 'PAI: CARLOS LIMA'] : text === 'ANA PAULA SOUZA' || text === 'CARLOS LIMA' ? [] : [text]));
    expect(values(plain(labelled))).toMatchObject({ motherName: 'Ana Paula Souza', fatherName: 'Carlos Lima' });
  });

  it('certidão de casamento não gera sugestão', () => {
    expect(values(plain(['REGISTRO CIVIL DAS PESSOAS NATURAIS', 'CERTIDÃO DE CASAMENTO', 'NOME', 'ANA PAULA SOUZA']))).toEqual({});
  });

  it('data por extenso', () => {
    expect(writtenDate('Primeiro de janeiro de mil novecentos e noventa e nove')).toBe('1999-01-01');
    expect(writtenDate('trinta e um de fevereiro de dois mil')).toBeNull();
    expect(writtenDate('quinze de março de dois mil e dezxito')).toBeNull();
  });
});

describe('extração — comprovante de residência', () => {
  const company = ['ENERGIA FICTÍCIA DISTRIBUIÇÃO S.A.', 'RUA DA USINA, 500 - CURITIBA - PR', 'CEP 81200-240', 'CNPJ 11.222.333/0001-81'];
  const bill = ['FATURA DE ENERGIA', 'CONSUMO KWH', 'VENCIMENTO 10/11/2026'];
  const customer = ['MARIA DA SILVA SOUZA', 'RUA XV DE NOVEMBRO, 123 - APTO 4', 'BAIRRO: JARDIM ÁGUA CLARA', '86900-000 PALMITAL PR'];

  it('CEP e endereço do cliente, não os da empresa', () => {
    expect(values(plain([...company, ...bill, ...customer]))).toEqual({
      cep: '86900-000',
      street: 'Rua XV de Novembro',
      houseNumber: '123',
      address: 'Rua XV de Novembro, 123',
      neighborhood: 'Jardim Água Clara',
    });
  });

  it('só o endereço da empresa, ou dois CEPs = vazio', () => {
    expect(values(plain([...company, ...bill]))).toEqual({});
    expect(values(plain([...bill, ...customer, 'TOTAL', 'LEITURA', 'AVISO', 'RUA DAS FLORES, 9', 'CEP 87000-111']))).toEqual({});
  });

  it('texto comprido e estranho não trava', () => {
    const started = Date.now();
    extractDocument(plain([...bill, `RUA ${'A'.repeat(5000)}`, `RUA ${'A1 '.repeat(2000)}`]), { today });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe('extração — cartão CNPJ', () => {
  const card: Array<[string, number, number]> = [
    ['CADASTRO NACIONAL DA PESSOA JURÍDICA', 500, 20],
    ['NÚMERO DE INSCRIÇÃO', 60, 100],
    ['COMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO CADASTRAL', 500, 100],
    ['11.222.333/0001-81', 60, 130],
    ['NOME EMPRESARIAL', 60, 200],
    ['INSTITUTO DE BELEZA MODELO LTDA', 60, 230],
    ['TÍTULO DO ESTABELECIMENTO (NOME DE FANTASIA)', 60, 300],
    ['PORTE', 1200, 300],
    ['SALÃO MODELO', 60, 330],
    ['ME', 1200, 330],
    ['CÓDIGO E DESCRIÇÃO DA ATIVIDADE ECONÔMICA PRINCIPAL', 60, 400],
    ['96.02-5-01 - Cabeleireiros, manicure e pedicure', 60, 430],
    ['CEP', 60, 500],
    ['86900-000', 60, 530],
  ];

  it('CNPJ, razão social, nome fantasia e atividade', () => {
    expect(values(placed(card))).toEqual({
      cnpj: '11.222.333/0001-81',
      legalName: 'INSTITUTO DE BELEZA MODELO LTDA',
      tradeName: 'SALÃO MODELO',
      activity: '96.02-5-01 - Cabeleireiros, manicure e pedicure',
    });
    const noTrade = card.map(([text, x, y]) => [text === 'SALÃO MODELO' ? '********' : text, x, y] as [string, number, number]);
    expect(values(placed(noTrade))).not.toHaveProperty('tradeName');
    const wrongDigit = card.map(([text, x, y]) => [text.replace('0001-81', '0001-82'), x, y] as [string, number, number]);
    expect(values(placed(wrongDigit))).toEqual({});
  });

  it('confere o dígito, também no formato com letras', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11.222.333/0001-80')).toBe(false);
    expect(isValidCnpj('12.ABC.345/01DE-35')).toBe(true); // exemplo da Receita Federal
    expect(isValidCnpj('00.000.000/0000-00')).toBe(false);
  });

  it('reconhecimento novo não muda os tipos que já existiam', () => {
    expect(detectKind(card.map(([text]) => text).join('\n'))).toBe('CNPJ');
    expect(detectKind('COMPROVANTE DE INSCRICAO NO CPF SITUACAO CADASTRAL')).toBe('CPF');
    expect(detectKind('FATURA CONSUMO KWH CNPJ 11.222.333/0001-81')).toBe('COMPROVANTE_RESIDENCIA');
    // "CPF (empresa: cartão CNPJ)" continua aceito
    expect(kindMatches('CPF', 'CNPJ')).toBe(true);
    expect(analyzeReading(placed(card), [], 'CPF', {}).kindMatches).toBe(true);
  });
});

describe('extração — geral', () => {
  it('documento não reconhecido, vazio ou sem aproveitamento = nada', () => {
    expect(extractDocument([], { today })).toEqual({ kind: 'DESCONHECIDO', holder: null, fields: {} });
    expect(values(plain(['FOTO DO BURACO', 'NOME: MARIA DA SILVA']))).toEqual({});
    expect(values(plain(['TITULO ELEITORAL', 'JUSTICA ELEITORAL', 'NOME: MARIA DA SILVA']))).toEqual({});
  });

  it('nome de pessoa', () => {
    expect(isPersonName('MARIA DO NASCIMENTO')).toBe(true);
    for (const text of ['MARIA', 'CURITIBA - PR', 'DATA DE NASCIMENTO', 'REPUBLICA FEDERATIVA DO BRASIL', 'MARIA 123 SILVA']) expect(isPersonName(text)).toBe(false);
    expect(properName("JOÃO D'ÁVILA DOS SANTOS")).toBe("João D'Ávila dos Santos");
  });
});
