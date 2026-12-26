import { protect } from '../../src/services/ai-protection';

/** Rua do cadastro + número escrito pela pessoa: um código só (falha vista na avaliação com IA real). */
const run = (text: string, street = 'Alameda Sibipiruna') => protect({ purpose: 'extrair_campos', text, known: [{ value: street, kind: 'ENDERECO' }] });

describe('número da casa junto com a rua conhecida', () => {
  test.each([
    ['Retirar entulho na Alameda Sibipiruna, 300.', 'Alameda Sibipiruna, 300'],
    ['Retirar entulho na Alameda Sibipiruna 300', 'Alameda Sibipiruna 300'],
    ['Retirar entulho na Alameda Sibipiruna nº 300 por favor', 'Alameda Sibipiruna nº 300'],
    ['Retirar entulho na alameda sibipiruna, 300 fundos', 'alameda sibipiruna, 300 fundos'],
    ['Retirar entulho na Alameda Sibipiruna, 300, casa 2.', 'Alameda Sibipiruna, 300, casa 2'],
  ])('%s', (text, address) => {
    const safe = run(text);
    expect(safe.payload).toBe(text.replace(address, '[ENDERECO_1]'));
    expect(safe.restore('[ENDERECO_1]')).toBe(address);
  });

  test('rua cujo nome é número', () => {
    expect(run('Buraco na Rua 7, 120.', 'Rua 7').payload).toBe('Buraco na [ENDERECO_1].');
  });

  test.each([
    ['Na Alameda Sibipiruna 12 sacos de entulho', '12 sacos'],
    ['Na Alameda Sibipiruna, 12 sacos de entulho', '12 sacos'],
    ['Na Alameda Sibipiruna, 3 postes apagados', '3 postes'],
    ['Festa na Alameda Sibipiruna, 12 de março', '12 de março'],
  ])('quantidade e data continuam no texto: %s', (text, kept) => {
    const { payload } = run(text);
    expect(payload).toContain(kept);
    expect(payload).not.toContain('Sibipiruna');
  });

  test('número já conhecido não puxa o que vem depois', () => {
    const { payload } = run('Rua das Acácias, 123, 4 galhos caídos', 'Rua das Acácias, 123');
    expect(payload).toBe('[ENDERECO_1], 4 galhos caídos');
  });
});
