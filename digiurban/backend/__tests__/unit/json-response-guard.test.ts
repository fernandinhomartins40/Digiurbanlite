import express from 'express';
import { AddressInfo } from 'net';
import { sanitizeForLog } from '../../src/utils/logger';
import { withoutPasswordHash } from '../../src/utils/json-response-guard';

const HASH = `$2b$12$${'a1B/.'.repeat(10)}xyz`;

describe('respostas sem código de senha', () => {
  it('tira o código em qualquer nível e mantém o resto', async () => {
    const app = express();
    app.set('json replacer', withoutPasswordHash);
    const router = express.Router();
    router.get('/x', (_req, res) => {
      res.json({ password: HASH, citizen: { name: 'Pessoa Teste', password: HASH, family: [{ member: { id: '1', passwordHash: HASH } }] }, at: new Date(0) });
    });
    app.use(router);
    const server = app.listen(0);
    try {
      const body = await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/x`)).json();
      expect(body).toEqual({ citizen: { name: 'Pessoa Teste', family: [{ member: { id: '1' } }] }, at: '1970-01-01T00:00:00.000Z' });
    } finally {
      server.close();
    }
  });

  it('não mexe em textos comuns', () => {
    const data = { password: 'texto', note: 'x'.repeat(60), price: '$2b' };
    expect(JSON.parse(JSON.stringify(data, withoutPasswordHash))).toEqual(data);
  });
});

it('registros internos não levam RG, nome da mãe nem renda', () => {
  const out = JSON.stringify(sanitizeForLog({ updateData: { rg: '11.222.333-4', motherName: 'Mãe Teste', familyIncome: 'Até 1 salário', city: 'Cidade' } }));
  expect(out).not.toMatch(/11\.222|Mãe Teste|salário/);
  expect(out).toContain('Cidade');
});
