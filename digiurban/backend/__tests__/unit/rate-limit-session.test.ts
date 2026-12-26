import jwt from 'jsonwebtoken';
import { sessionRateKey } from '../../src/middleware/rate-limit';

const SECRET = 'segredo-de-teste-com-tamanho-suficiente';
const withCookie = (cookie?: string) => sessionRateKey({ headers: { cookie } } as any);

describe('cota de chamadas por pessoa logada', () => {
  const before = process.env.JWT_SECRET;
  beforeAll(() => { process.env.JWT_SECRET = SECRET; });
  afterAll(() => { process.env.JWT_SECRET = before; });

  it('servidor e cidadão têm cota própria, mesmo no mesmo IP', () => {
    expect(withCookie(`x=1; digiurban_admin_token=${jwt.sign({ userId: 'u1' }, SECRET)}`)).toBe('sessao:u1');
    expect(withCookie(`digiurban_citizen_token=${jwt.sign({ citizenId: 'c1' }, SECRET)}`)).toBe('sessao:c1');
  });

  it('sem sessão, com sessão falsa ou vencida, vale a cota do IP', () => {
    expect(withCookie()).toBeNull();
    expect(withCookie(`digiurban_admin_token=${jwt.sign({ userId: 'u1' }, 'outro-segredo')}`)).toBeNull();
    expect(withCookie(`digiurban_admin_token=${jwt.sign({ userId: 'u1' }, SECRET, { expiresIn: -10 })}`)).toBeNull();
    expect(withCookie('digiurban_admin_token=%E0%A4%A')).toBeNull();
  });
});

describe('chamada do servidor do chat', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { isInternalNetworkCall } = require('../../src/middleware/rate-limit');
  const call = (originalUrl: string, headers = {}) => isInternalNetworkCall({ originalUrl, headers });
  it('direto pela rede interna tem cota própria', () => expect(call('/api/internal/ai/decide')).toBe(true));
  it('de fora, pelo nginx, segue na cota comum', () => expect(call('/api/internal/ai/decide', { 'x-forwarded-for': '1.2.3.4' })).toBe(false));
  it('outra rota segue na cota comum', () => expect(call('/api/protocols?x=/api/internal/')).toBe(false));
});
