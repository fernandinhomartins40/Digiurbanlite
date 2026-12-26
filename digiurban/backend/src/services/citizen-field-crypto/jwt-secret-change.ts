/**
 * Troca do JWT_SECRET sem perder o que ele tranca no banco: abre cada chave de
 * platform_secrets (e as chaves de IA) com o segredo antigo e tranca com o novo.
 *
 * Os dados do cidadão não são tocados: só muda a fechadura da chave deles.
 * Tudo ou nada: se um valor não abrir com o antigo nem com o novo, nada é
 * gravado. Repetir não faz mal: o que já abre com o novo fica como está.
 *
 * NÃO cobre as fotos e as senhas de câmera da biometria, que o
 * ultrazend-face-server tranca direto com o JWT_SECRET.
 * Uso: src/scripts/trocar-jwt-secret.ts. Passo a passo: docs/CIFRA-DADOS-CIDADAO.md.
 */

import { prisma } from '../../lib/prisma';
import { runAsPlatform } from '../../lib/tenant-context';
import { decryptSecret, encryptSecret } from '../ai-gateway/secrets';
import { openSecret, sealSecret } from '../platform-secrets.service';

/** openSecret e afins leem o segredo do ambiente a cada chamada */
function withSecret<T>(secret: string, work: () => T): T {
  const env = process.env as Record<string, string | undefined>;
  const current = env.JWT_SECRET;
  env.JWT_SECRET = secret;
  try {
    return work();
  } finally {
    if (current === undefined) delete env.JWT_SECRET;
    else env.JWT_SECRET = current;
  }
}

type Codec = { open: (stored: string) => string; seal: (plain: string) => string };
const PLATFORM: Codec = { open: openSecret, seal: sealSecret };
const AI: Codec = { open: decryptSecret, seal: encryptSecret };

/** string = novo valor; null = já está com o segredo novo; undefined = não abre com nenhum dos dois */
function relock(codec: Codec, stored: string, oldSecret: string, newSecret: string): string | null | undefined {
  const tryOpen = (secret: string) => {
    try {
      return withSecret(secret, () => codec.open(stored));
    } catch {
      return undefined;
    }
  };
  const plain = tryOpen(oldSecret);
  if (plain !== undefined) return withSecret(newSecret, () => codec.seal(plain));
  return tryOpen(newSecret) === undefined ? undefined : null;
}

export interface JwtSecretChange {
  relocked: number;
  already: number;
  /** nomes das chaves que não abrem com nenhum dos dois segredos */
  unreadable: string[];
  written: boolean;
}

export async function changeJwtSecret(oldSecret: string, newSecret: string, write: boolean): Promise<JwtSecretChange> {
  if (!oldSecret || !newSecret) throw new Error('Informe o segredo antigo e o novo');
  if (oldSecret === newSecret) throw new Error('O segredo novo é igual ao antigo');
  if (newSecret.length < 32) throw new Error('O segredo novo precisa ter ao menos 32 caracteres');

  return runAsPlatform(async () =>
    prisma.$transaction(async (tx) => {
      const result: JwtSecretChange = { relocked: 0, already: 0, unreadable: [], written: false };
      const updates: Array<() => Promise<unknown>> = [];
      const count = (name: string, next: string | null | undefined): next is string => {
        if (next === undefined) result.unreadable.push(name);
        else if (next === null) result.already += 1;
        else result.relocked += 1;
        return typeof next === 'string';
      };

      for (const row of await tx.platformSecret.findMany()) {
        const value = relock(PLATFORM, row.valueEnc, oldSecret, newSecret);
        // o valor anterior só serve por minutos, na troca do token interno: se não abrir, sai
        const previous = row.previousEnc ? relock(PLATFORM, row.previousEnc, oldSecret, newSecret) : null;
        if (count(row.key, value)) {
          updates.push(async () =>
            tx.platformSecret.update({
              where: { key: row.key },
              data: { valueEnc: value, ...(previous === null ? {} : { previousEnc: previous ?? null }) },
            })
          );
        }
      }
      // com AI_KEYS_ENCRYPTION_KEY, as chaves de IA não dependem do JWT_SECRET
      if (!process.env.AI_KEYS_ENCRYPTION_KEY) {
        for (const row of await tx.aiProviderCredential.findMany({ where: { apiKeyEnc: { not: null } }, select: { provider: true, apiKeyEnc: true } })) {
          const value = relock(AI, row.apiKeyEnc!, oldSecret, newSecret);
          if (count(`IA: ${row.provider}`, value)) {
            updates.push(async () => tx.aiProviderCredential.update({ where: { provider: row.provider }, data: { apiKeyEnc: value } }));
          }
        }
      }

      if (write && !result.unreadable.length) {
        for (const update of updates) await update();
        result.written = true;
      }
      return result;
    })
  );
}
