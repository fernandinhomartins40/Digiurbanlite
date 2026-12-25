import { refuseDatabaseUrl } from '../../scripts/pedido-pronto/safety';
import { findPersonal } from '../../scripts/pedido-pronto/leak';

describe('travas do smoke do pedido pronto', () => {
  it.each([
    undefined,
    '',
    'texto',
    'postgresql://u:p@banco.exemplo.com:5432/digiurban',
    'postgresql://u:p@localhost.exemplo.com:5432/teste',
    'postgresql://u:p@127.0.0.1:5432/teste?host=banco.exemplo.com',
    'postgresql://u:p@127.0.0.1:5432',
    'mysql://u:p@127.0.0.1:3306/teste',
  ])('recusa %s', (url) => {
    expect(refuseDatabaseUrl(url)).toBeTruthy();
  });

  it.each(['postgresql://u@127.0.0.1:55439/teste', 'postgres://u:p@localhost:5432/teste', 'postgresql://u@[::1]:5432/teste'])('aceita %s', (url) => {
    expect(refuseDatabaseUrl(url)).toBeNull();
  });

  it('acha o valor com outra pontuação e devolve só o rótulo', () => {
    const values = [{ label: 'CPF', value: '52998224725' }, { label: 'nome', value: 'Genésia' }];
    expect(findPersonal('cpf 529.982.247-25 de GENESIA', values).sort()).toEqual(['CPF', 'nome']);
    expect(findPersonal('nada aqui', values)).toEqual([]);
  });
});
