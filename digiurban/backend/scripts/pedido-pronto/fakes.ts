/**
 * Simuladores usados pelo smoke: provedor de IA, leitor de documentos e fila.
 * O provedor de IA é um servidor HTTP de verdade: grava exatamente o que saiu.
 */
import http from 'http';
import net, { AddressInfo } from 'net';
import sharp from 'sharp';

const listen = (server: net.Server) =>
  new Promise<number>((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));

const bodyOf = async (req: http.IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
};

// ------------------------------------------------------------------ IA

export type AiMode = 'OK' | 'BROKEN';
/** Um defeito por pedido, em rodízio */
export const BROKEN_REPLIES = ['texto sem formato', 'código que não existe', 'erro 500 repetindo o texto', 'promessa de aprovação', 'resposta vazia'] as const;

export interface AiCall {
  /** endereço, cabeçalhos e corpo, como chegaram */
  raw: string;
  body: any;
}

export class FakeAi {
  readonly calls: AiCall[] = [];
  mode: AiMode = 'OK';
  private broken = 0;
  private readonly server = http.createServer((req, res) => void this.answer(req, res));
  port = 0;

  async start() {
    this.port = await listen(this.server);
    return this.port;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse) {
    const text = await bodyOf(req);
    const body = JSON.parse(text);
    this.calls.push({ raw: `${req.method} ${req.url}\n${JSON.stringify(req.headers)}\n${text}`, body });
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    const chat = (content: string) => send(200, { choices: [{ message: { content } }], usage: { prompt_tokens: Math.ceil(text.length / 4), completion_tokens: 40 } });

    if (this.mode === 'BROKEN') {
      switch (BROKEN_REPLIES[this.broken++ % BROKEN_REPLIES.length]) {
        case 'texto sem formato': return chat('Claro! Aqui está o que você pediu, sem formato nenhum');
        case 'código que não existe': return chat('{"resumo":"Pedido de [PESSOA_987]","resposta":"Olá, [PESSOA_987]"}');
        case 'erro 500 repetindo o texto': return send(500, { error: { message: `falhou ao ler: ${text}` } });
        case 'promessa de aprovação': return chat('{"resumo":"","resposta":"Seu pedido foi aprovado e fica pronto em 2 dias."}');
        default: return send(200, { choices: [] });
      }
    }
    if (req.url?.endsWith('/systemone')) {
      const criteria = body.questions.decision.criteria as Record<string, string>;
      const choice = Object.keys(criteria).find((id) => /poda de árvore em canteiro/i.test(criteria[id])) || 'nenhuma';
      return send(200, { answers: { decision: { answer: choice, confidence: 0.95, probabilities: { [choice]: 0.95 } } }, usage: { input_tokens: 100 } });
    }
    const prompt = String(body.messages?.[body.messages.length - 1]?.content || '');
    const system = String(body.messages?.[0]?.content || '');
    if (system.includes('"campos"')) return chat('{"campos":{}}');
    if (system.includes('"resumo"')) {
      const code = prompt.match(/\[[A-Z]+_\d+\]/)?.[0];
      return chat(JSON.stringify({ resumo: `Resumo de teste${code ? ` sobre ${code}` : ''}`, resposta: 'Olá! Recebemos o seu pedido e ele está em análise.' }));
    }
    return chat('{"choice":"nenhuma","confidence":0}');
  }
}

// ------------------------------------------------------------------ leitor de documentos

/** Cada foto de teste tem uma largura própria: é assim que ela é reconhecida depois de regravada. */
export class FakeReader {
  private readonly texts = new Map<number, string[]>();
  private nextWidth = 400;
  reads = 0;
  down = false;
  port = 0;
  private readonly server = http.createServer((req, res) => void this.answer(req, res));

  async start() {
    this.port = await listen(this.server);
    return this.port;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  /** Foto fictícia que, quando lida, devolve estas linhas */
  async photo(lines: string[]): Promise<{ width: number; image: Buffer }> {
    const width = this.nextWidth;
    this.nextWidth += 1;
    this.texts.set(width, lines);
    const image = await sharp({ create: { width, height: 300, channels: 3, background: '#dddddd' } }).jpeg().toBuffer();
    return { width, image };
  }

  private async answer(req: http.IncomingMessage, res: http.ServerResponse) {
    const body = JSON.parse(await bodyOf(req));
    res.setHeader('Content-Type', 'application/json');
    if (this.down) {
      res.statusCode = 503;
      return res.end('{}');
    }
    this.reads += 1;
    const { width } = await sharp(Buffer.from(body.image, 'base64')).metadata();
    const lines = this.texts.get(width || 0) || [];
    return res.end(JSON.stringify({ lines: lines.map((text, i) => ({ text, score: 0.96, box: [[10, 20 * i], [390, 20 * i], [390, 20 * i + 16], [10, 20 * i + 16]] })), codes: [], ms: 5 }));
  }
}

// ------------------------------------------------------------------ fila

/**
 * Redis de mentira: aceita a conexão e não entrega nada. O teste não depende de
 * Redis e nenhum aviso sai de verdade (o aviso do sininho é gravado no banco).
 */
export class FakeQueue {
  queued = 0;
  port = 0;
  private readonly sockets = new Set<net.Socket>();
  private readonly server = net.createServer((socket) => {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      for (;;) {
        const parsed = readCommand(pending);
        if (!parsed) break;
        pending = pending.subarray(parsed.size);
        this.reply(socket, parsed.args);
      }
    });
  });

  async start() {
    this.port = await listen(this.server);
    return this.port;
  }

  stop() {
    this.sockets.forEach((socket) => socket.destroy());
    this.server.close();
  }

  private reply(socket: net.Socket, args: string[]) {
    const name = args[0]?.toUpperCase();
    if (name === 'INFO') {
      const info = 'redis_version:7.2.0\r\nmaxmemory_policy:noeviction\r\nloading:0\r\n';
      return socket.write(`$${Buffer.byteLength(info)}\r\n${info}\r\n`);
    }
    if (name === 'EVALSHA' || name === 'EVAL') {
      this.queued += 1;
      return socket.write('$1\r\n1\r\n');
    }
    if (name === 'XREAD') return setTimeout(() => socket.destroyed || socket.write('*-1\r\n'), 5000).unref();
    if (['GET', 'HGET'].includes(name)) return socket.write('$-1\r\n');
    if (['SET', 'SETEX', 'SELECT', 'CLIENT', 'AUTH', 'HMSET'].includes(name)) return socket.write('+OK\r\n');
    return socket.write(':0\r\n');
  }
}

function readCommand(data: Buffer): { args: string[]; size: number } | null {
  const lineEnd = (from: number) => data.indexOf('\r\n', from);
  let end = lineEnd(0);
  if (end < 0 || data[0] !== 42) return null;
  const count = Number(data.toString('latin1', 1, end));
  let at = end + 2;
  const args: string[] = [];
  for (let i = 0; i < count; i += 1) {
    end = lineEnd(at);
    if (end < 0) return null;
    const size = Number(data.toString('latin1', at + 1, end));
    const start = end + 2;
    if (data.length < start + size + 2) return null;
    args.push(data.toString('utf8', start, start + size));
    at = start + size + 2;
  }
  return { args, size: at };
}

// ------------------------------------------------------------------ registros do produto

/** Guarda tudo o que o produto escreve na tela, para conferir que não há dado pessoal */
export class LogCapture {
  private parts: string[] = [];
  private readonly out = process.stdout.write.bind(process.stdout);
  private readonly err = process.stderr.write.bind(process.stderr);

  start() {
    const keep = (chunk: any) => {
      this.parts.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
      return true;
    };
    (process.stdout as any).write = (chunk: any, a?: any, b?: any) => (keep(chunk), (typeof a === 'function' ? a : b)?.(), true);
    (process.stderr as any).write = (chunk: any, a?: any, b?: any) => (keep(chunk), (typeof a === 'function' ? a : b)?.(), true);
  }

  stop() {
    (process.stdout as any).write = this.out;
    (process.stderr as any).write = this.err;
  }

  /** Escreve na tela de verdade */
  say(text: string) {
    this.out(`${text}\n`);
  }

  get lines(): string[] {
    return this.parts.join('').split('\n');
  }
}
