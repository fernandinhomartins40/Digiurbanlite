/**
 * Última barreira das respostas do servidor: o código da senha (bcrypt) nunca
 * sai em JSON, mesmo que uma consulta traga o cadastro inteiro (`include: { citizen: true }`).
 * Usado como `json replacer` do Express, então vale para todo `res.json`.
 */
const BCRYPT_HASH = /^\$2[abxy]\$\d{2}\$[./A-Za-z0-9]{53}$/;

export function withoutPasswordHash(_key: string, value: unknown): unknown {
  return typeof value === 'string' && value.length === 60 && BCRYPT_HASH.test(value) ? undefined : value;
}
