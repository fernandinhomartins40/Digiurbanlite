/**
 * Travas dos testes do "pedido pronto": só banco local e nenhuma saída de rede.
 * Este arquivo não importa nada do produto: roda antes de tudo.
 */
import net from 'net';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** Por que este endereço de banco não serve; null = pode usar. A mensagem nunca repete o endereço (tem senha). */
export function refuseDatabaseUrl(value: string | undefined): string | null {
  if (!value) return 'Defina DATABASE_URL na linha do comando, com um banco local e descartável.';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'DATABASE_URL não é um endereço válido.';
  }
  if (!['postgresql:', 'postgres:'].includes(url.protocol)) return 'DATABASE_URL precisa ser de um PostgreSQL.';
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) return 'DATABASE_URL não é local. Este teste só roda em localhost ou 127.0.0.1.';
  // o Prisma aceita ?host= e ele vale mais que o endereço principal
  if ([...url.searchParams.keys()].some((key) => key.toLowerCase() === 'host')) return 'DATABASE_URL não pode ter "host" nos parâmetros.';
  if (url.pathname.length < 2) return 'DATABASE_URL precisa do nome do banco.';
  return null;
}

/** Destinos recusados (só endereço e porta; nunca o conteúdo) */
export const refusedConnections = new Set<string>();

/**
 * Só as portas dos simuladores passam. Todo o resto (provedor de IA, mapas,
 * e-mail, servidor de mensagens) falha como se estivesse fora do ar. O banco usa
 * o motor nativo do Prisma e não passa por aqui.
 */
export function lockNetwork(allowedPorts: Set<number>): void {
  const original = net.Socket.prototype.connect;
  (net.Socket.prototype as any).connect = function lockedConnect(this: net.Socket, ...args: any[]) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const target = typeof first === 'object' && first ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : 'localhost' };
    const host = String(target.host || 'localhost').toLowerCase();
    if (LOCAL_HOSTS.has(host) && allowedPorts.has(Number(target.port))) return (original as any).apply(this, args);
    const label = target.path ? 'canal local' : `${host}:${target.port}`;
    refusedConnections.add(label);
    const error: any = new Error('conexão recusada pelo teste');
    error.code = 'ECONNREFUSED';
    process.nextTick(() => this.destroy(error));
    return this;
  };
}
