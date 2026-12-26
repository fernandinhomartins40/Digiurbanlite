/** A mesma pessoa ou documento tem um código só; na dúvida, códigos diferentes. Dados fictícios. */
import { protect, type KnownValue, type ProtectField } from '../../src/services/ai-protection';

const person = (value: string): KnownValue => ({ value, kind: 'PESSOA' });
const run = (text: string, known: KnownValue[] = [], fields?: ProtectField[]) => protect({ purpose: 'entender_pedido', text, known, fields });
const codes = (payload: string, kind = 'PESSOA') => payload.match(new RegExp(`\\[${kind}_\\d+\\]`, 'g')) ?? [];
const genivalda = person('Genivalda Prates Lima');

describe('mesmo valor, mesmo código', () => {
  it.each([
    ['nome completo e primeiro nome', 'Sou Genivalda Prates Lima. Podem ligar para Genivalda.'],
    ['sem o nome do meio', 'Sou Genivalda Prates Lima. Assinado: Genivalda Lima.'],
    ['maiúscula e acento', 'GENIVALDA PRATES LIMA pediu. A genivalda aguarda.'],
    ['letras separadas', 'Sou Genivalda Prates Lima. Nome: G.e.n.i.v.a.l.d.a'],
    ['números no lugar de letras', 'Sou Genivalda Prates Lima. Nome: G3n1v4ld4'],
    ['nome partido', 'Sou Genivalda Prates Lima. Nome: Geni valda'],
    ['mesmo som', 'Sou Genivalda Prates Lima. Assinado: Jenivalda.'],
  ])('%s', (_name, text) => {
    const p = run(text, [genivalda]);
    expect(codes(p.payload)).toEqual(['[PESSOA_1]', '[PESSOA_1]']);
    expect(p.restore('[PESSOA_1]')).toMatch(/^genivalda prates lima$/i);
    expect(p.payload).not.toMatch(/genivalda|prates|lima/i);
  });

  it('campo com código e o texto falam da mesma pessoa', () => {
    const p = run('Aqui é a Genivalda, preciso de poda', [], [{ key: 'nome', label: 'Nome', value: 'Genivalda Prates Lima', rule: 'CODE', kind: 'PESSOA' }]);
    expect(codes(p.payload)).toEqual(['[PESSOA_1]', '[PESSOA_1]']);
  });

  it('só devolve o que foi escrito, nunca o cadastro inteiro', () => {
    const p = run('Aqui é a Genivalda, preciso de poda', [genivalda]);
    expect(p.restore('[PESSOA_1]')).toBe('Genivalda');
  });

  it.each([
    ['CPF', 'CPF 529.982.247-25, repito: 52998224725', '529.982.247-25'],
    ['TEL', 'Ligue (42) 99988-7766 ou +55 42 999887766', '(42) 99988-7766'],
    ['EMAIL', 'joana.teste@exemplo.com ou Joana.Teste@Exemplo.com', 'joana.teste@exemplo.com'],
    ['CEP', 'CEP 85010-000, isto é, cep 85010000', '85010-000'],
  ])('%s escrito de dois jeitos', (kind, text, value) => {
    const p = run(text);
    expect(new Set(codes(p.payload, kind)).size).toBe(1);
    expect(codes(p.payload, kind)).toHaveLength(2);
    expect(p.restore(`[${kind}_1]`).replace(/^\+55 /, '')).toContain(kind === 'TEL' ? '42' : value);
  });

  it('telefone conhecido sem o DDD', () => {
    const p = run('Ligue 99988-7766 ou (42) 99988-7766', [{ value: '42999887766', kind: 'TEL' }]);
    expect(new Set(codes(p.payload, 'TEL')).size).toBe(1);
  });
});

describe('pessoas diferentes nunca têm o mesmo código', () => {
  const maria = person('Maria Souza Prates');
  it.each<[string, string, KnownValue[]]>([
    ['duas conhecidas com o mesmo primeiro nome', 'Maria Souza Prates pediu. Maria aguarda.', [maria, person('Maria Kowalski')]],
    ['vizinha de mesmo nome', 'Sou Maria Souza Prates. Minha vizinha Maria reclamou.', [maria]],
    ['parentesco depois do nome', 'Sou Maria Souza Prates. A Maria, minha filha, assina.', [maria]],
    ['outra Maria', 'Sou Maria Souza Prates. A outra Maria não veio.', [maria]],
    ['Maria da esquina', 'Sou Maria Souza Prates. Falem com a Maria da esquina.', [maria]],
    ['sobrenome que ninguém conhece', 'Sou Maria Souza Prates. Falem com Maria Taborda.', [maria]],
    ['nome composto', 'Sou Maria Souza Prates. Falem com Ana Maria.', [maria]],
    ['pai e filho', 'José Prates Lima pediu. José Prates Lima Filho assinou.', [person('José Prates Lima')]],
    ['filho cadastrado, pai citado', 'José Lima Filho pediu. José Lima assinou.', [person('José Lima Filho')]],
    ['irmãos com uma letra de diferença', 'Genivalda Prates Lima pediu. Genivaldo Prates Lima assinou.', [genivalda]],
    ['só o sobrenome', 'Genivalda Prates Lima pediu. O senhor Prates assinou.', [genivalda]],
    ['apelido no diminutivo', 'Carlos Prates Lima pediu. Carlinhos assinou.', [person('Carlos Prates Lima')]],
    ['mãe com nome contido no da filha', 'Maria Souza Prates pediu. Maria Souza assinou.', [maria, person('Maria Souza')]],
  ])('%s', (_name, text, known) => {
    const found = codes(run(text, known).payload);
    expect(found.length).toBeGreaterThanOrEqual(2);
    expect(found[1]).not.toBe(found[0]);
  });

  it('uma menção duvidosa vale para todas: a vizinha não vira a cidadã na frase seguinte', () => {
    const p = run('Sou Maria Souza Prates. Minha vizinha Maria reclamou. Maria ligou ontem.', [person('Maria Souza Prates')]);
    expect(codes(p.payload)).toEqual(['[PESSOA_1]', '[PESSOA_2]', '[PESSOA_2]']);
  });

  it('documentos e telefones diferentes', () => {
    expect(new Set(codes(run('CPF 529.982.247-25 e CPF 111.444.777-35').payload, 'CPF')).size).toBe(2);
    expect(new Set(codes(run('(42) 99988-7766 e (41) 99988-7766').payload, 'TEL')).size).toBe(2);
    const two: KnownValue[] = [{ value: '42999887766', kind: 'TEL' }, { value: '41999887766', kind: 'TEL' }];
    expect(new Set(codes(run('99988-7766 e (42) 99988-7766', two).payload, 'TEL')).size).toBe(2);
  });
});

it('nome repetido em texto enorme continua rápido', () => {
  const started = Date.now();
  protect({ purpose: 'assistente_servidor', text: 'Genivalda ligou para a Genivalda Lima sobre a poda. '.repeat(700), known: [genivalda] });
  expect(Date.now() - started).toBeLessThan(3000);
});
