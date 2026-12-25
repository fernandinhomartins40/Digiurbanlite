/**
 * Cifra das fichas do cidadão e de campos do cadastro (citizen-field-crypto).
 *
 *  - AES-256-GCM com chave própria, criada sozinha no primeiro uso e guardada
 *    cifrada em platform_secrets (mesmo padrão de signing/keystore.service).
 *    ⚠️ Perder essa chave (ou o JWT_SECRET, que a protege) = perder as fichas
 *    e os campos cifrados do cadastro.
 *  - O conteúdo fica preso ao dono pelos dados autenticados (AAD): a linha
 *    copiada para outro cidadão, município ou ficha não abre.
 *  - Chave guardada que não abre = erro. NUNCA se cria outra por cima.
 *  - Nenhum erro daqui leva conteúdo, chave ou texto cifrado na mensagem.
 */

import crypto from 'crypto';
import { prisma } from '../../lib/prisma';
import { runAsPlatform } from '../../lib/tenant-context';
import { openSecret, sealSecret } from '../platform-secrets.service';

export const CARDS_KEY_NAME = 'citizen_cards_master_key';
const PREFIX = 'f1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** A chave não pôde ser lida: vale para todas as fichas, não só para uma */
export class CardKeyError extends Error {
  readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'CardKeyError';
  }
}

/** Este conteúdo não abre: alterado, copiado de outro dono ou de versão desconhecida */
export class SealedContentError extends Error {
  constructor(message = 'O conteúdo guardado não pôde ser aberto') {
    super(message);
    this.name = 'SealedContentError';
  }
}

async function readKey(): Promise<Buffer | null> {
  const row = await runAsPlatform(async () => prisma.platformSecret.findUnique({ where: { key: CARDS_KEY_NAME } }));
  if (!row) return null;
  let plain: string;
  try {
    plain = openSecret(row.valueEnc);
  } catch {
    throw new CardKeyError('A chave das fichas existe, mas não abre (o JWT_SECRET mudou?). Nenhuma chave nova foi criada.');
  }
  const key = Buffer.from(plain, 'base64');
  if (key.length !== 32) throw new CardKeyError('A chave das fichas está danificada. Nenhuma chave nova foi criada.');
  return key;
}

/** Fichas ou campos do cadastro (services/citizen-field-crypto) já cifrados com esta chave */
async function hasSealedContent(): Promise<boolean> {
  return runAsPlatform(async () => {
    if ((await prisma.citizenDataCard.count()) > 0) return true;
    const pattern = `${PREFIX}%`;
    const [row] = await prisma.$queryRaw<Array<{ found: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM citizens WHERE rg LIKE ${pattern} OR "motherName" LIKE ${pattern} OR "familyIncome" LIKE ${pattern})
          OR EXISTS (SELECT 1 FROM people WHERE rg LIKE ${pattern}) AS found`;
    return Boolean(row?.found);
  });
}

async function createKey(): Promise<Buffer> {
  // conteúdo cifrado sem chave = a chave foi perdida; criar outra esconderia o problema
  if (await hasSealedContent()) {
    const late = await readKey(); // outro processo pode ter criado a chave e a 1ª ficha agora mesmo
    if (late) return late;
    throw new CardKeyError('Há dados cifrados guardados, mas a chave deles sumiu. Restaure a cópia de segurança; nenhuma chave nova foi criada.');
  }

  const key = crypto.randomBytes(32);
  try {
    await runAsPlatform(async () =>
      prisma.platformSecret.create({ data: { key: CARDS_KEY_NAME, valueEnc: sealSecret(key.toString('base64')) } })
    );
    return key;
  } catch {
    // a coluna é única: se outro processo gravou antes, vale a dele
    const existing = await readKey();
    if (!existing) throw new CardKeyError('Não foi possível guardar a chave das fichas');
    return existing;
  }
}

let cached: Buffer | null = null;
let pending: Promise<Buffer> | null = null;

async function masterKey(): Promise<Buffer> {
  if (cached) return cached;
  if (!pending) {
    pending = (async () => {
      cached = (await readKey()) || (await createKey());
      return cached;
    })().finally(() => {
      pending = null;
    });
  }
  return pending;
}

/** Lista em JSON: ["a","bc"] e ["ab","c"] não se confundem */
function boundTo(owner: string[]): Buffer {
  if (!owner.length || owner.some((part) => !part)) throw new Error('Cifra sem dono: informe a quem o conteúdo pertence');
  return Buffer.from(JSON.stringify(owner), 'utf8');
}

export function isSealed(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

/**
 * Cifra um texto preso ao dono. `owner` = tudo o que identifica o lugar do
 * dado, ex.: ['citizen.rg', tenantId, citizenId]. Para abrir, repetir igual.
 */
export async function sealField(plain: string, owner: string[]): Promise<string> {
  const aad = boundTo(owner);
  const key = await masterKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** Abre o que sealField guardou. SealedContentError se não for deste dono. */
export async function openField(stored: string, owner: string[]): Promise<string> {
  const aad = boundTo(owner);
  if (!isSealed(stored)) throw new SealedContentError();
  const key = await masterKey();
  const raw = Buffer.from(stored.slice(PREFIX.length), 'base64');
  if (raw.length < IV_BYTES + TAG_BYTES) throw new SealedContentError();
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    throw new SealedContentError();
  }
}
