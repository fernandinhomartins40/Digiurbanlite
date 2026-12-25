/**
 * Opções da cifra (Super-admin › Privacidade). Tudo desligado por padrão.
 * ⚠️ Carregado por lib/prisma.ts: não importar o prisma central aqui.
 */

const TTL_MS = 30_000;

let cache: { at: number; write: boolean } | null = null;

/** Lida no máximo a cada 30 s, e só quando alguém grava um dos campos */
export async function isWriteEnabled(client: any): Promise<boolean> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.write;
  try {
    const row = await client.privacyRetentionSettings.findUnique({ where: { id: 'singleton' }, select: { fieldCipherWrite: true } });
    cache = { at: Date.now(), write: Boolean(row?.fieldCipherWrite) };
  } catch (error) {
    // nunca impede o cadastro: vale a última resposta; o que ficar em texto comum a conversão pega
    console.warn('[cifra] opção não lida agora:', error instanceof Error ? error.name : 'erro');
    return cache?.write ?? false;
  }
  return cache.write;
}

export function forgetOptions(): void {
  cache = null;
}
