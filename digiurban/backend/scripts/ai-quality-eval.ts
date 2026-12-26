/**
 * Avaliação de qualidade: ~30 tarefas fictícias, com e sem proteção, por modelo
 * (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 8.3).
 *
 *   npx tsx scripts/ai-quality-eval.ts                      só o vazamento e o custo (não envia nada)
 *   AI_EVAL_KEY=... npx tsx scripts/ai-quality-eval.ts --provedor deepinfra [--modelo ID] --enviar
 *   npx tsx scripts/ai-quality-eval.ts --chave-do-painel [--provedor X] [--modelo ID] [--teto 0.50] --enviar
 *
 * GASTA DINHEIRO com --enviar: o custo aparece antes, é preciso digitar SIM no
 * terminal e nada passa do teto (--teto em US$; sem ele, 1 dólar). Só saem as tarefas
 * fictícias de __tests__/fixtures/ai-eval. Não grava arquivo.
 *
 * A chave é a de AI_EVAL_KEY. A do painel só é usada com --chave-do-painel: aí o
 * banco é aberto SÓ para ler a chave, os modelos e os preços (precisa do DATABASE_URL e
 * do JWT_SECRET do servidor). Nenhum município é cobrado e nenhum recibo é criado.
 *
 * Modelo fora do catálogo: --modelo ID --preco-entrada 0.1 --preco-saida 0.4 (US$ por milhão de tokens).
 * A versão "sem proteção" envia o texto como está: use só as tarefas fictícias.
 */
import readline from 'readline/promises';
import { chatCompletion } from '../src/services/ai-gateway/providers';
import { MODEL_DEFAULTS, providerDefault } from '../src/services/ai-gateway/catalog';
import { loadPanelProvider, PanelError, type PanelProvider } from './pedido-pronto/eval-panel';
import { Chat, estimateCost, goalsMissed, loadTasks, MAX_OUTPUT_TOKENS, measureLeak, Model, runModel } from './pedido-pronto/eval-core';

const optionOf = (args: string[]) => (name: string) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};

export const DEFAULT_LIMIT_USD = 1;

/** null = valor que não dá para entender: melhor não rodar do que adivinhar */
export function limitFrom(args: string[]): number | null {
  if (!args.includes('--teto')) return DEFAULT_LIMIT_USD;
  const value = Number((optionOf(args)('--teto') || '').replace(',', '.'));
  return value > 0 && Number.isFinite(value) ? value : null;
}

export function modelsFrom(args: string[]): Model[] {
  const option = optionOf(args);
  const provider = option('--provedor') || 'deepinfra';
  const defaults = providerDefault(provider);
  if (!defaults || defaults.kind !== 'openai') throw new Error('Provedor desconhecido, ou que só decide e não escreve texto (JEV).');
  const wanted = option('--modelo');
  const known = MODEL_DEFAULTS.filter((item) => item.provider === provider && item.tier !== 'decision' && (!wanted || item.modelId === wanted));
  if (known.length) return known.map((item) => ({ provider, baseUrl: defaults.baseUrl, modelId: item.modelId, inputPricePerMUsd: item.inputPricePerMUsd, outputPricePerMUsd: item.outputPricePerMUsd }));
  const [input, output] = [Number(option('--preco-entrada')), Number(option('--preco-saida'))];
  if (!wanted || !(input > 0) || !(output >= 0)) throw new Error('Modelo sem preço no catálogo: informe --modelo, --preco-entrada e --preco-saida.');
  return [{ provider, baseUrl: defaults.baseUrl, modelId: wanted, inputPricePerMUsd: input, outputPricePerMUsd: output }];
}

const percent = (value: number) => `${(value * 100).toFixed(1).replace('.', ',')}%`;
const usd = (value: number) => `US$ ${value.toFixed(4).replace('.', ',')}`;

export interface Io {
  say: (line: string) => void;
  /** null = não há terminal para perguntar */
  ask: ((question: string) => Promise<string>) | null;
  /** a chave chega por aqui e não aparece em nenhuma linha escrita na tela */
  chat: (question: { system: string; prompt: string }, model: Model, apiKey: string) => ReturnType<Chat>;
  /** só chamado com --chave-do-painel */
  panel?: (provider?: string, modelId?: string) => Promise<PanelProvider>;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;

/** 0 = metas atingidas (ou só o orçamento) | 1 = meta não atingida | 2 = não rodou */
export async function runEval(args: string[], io: Io, key = process.env.AI_EVAL_KEY): Promise<number> {
  const limit = limitFrom(args);
  if (limit === null) {
    io.say('Não rodou: --teto precisa ser um valor em dólar maior que zero, como 0.50.');
    return 2;
  }
  const fromPanel = args.includes('--chave-do-painel');
  let models: Model[];
  try {
    if (fromPanel) {
      const option = optionOf(args);
      const chosen = await (io.panel || loadPanelProvider)(option('--provedor'), option('--modelo'));
      models = chosen.models;
      key = chosen.apiKey;
    } else {
      models = modelsFrom(args);
    }
  } catch (error) {
    if (fromPanel && !(error instanceof PanelError)) throw error;
    io.say(`Não rodou: ${(error as Error).message}`);
    return 2;
  }
  const tasks = loadTasks();
  const leak = measureLeak(tasks);
  io.say(`${tasks.length} tarefas fictícias, cada uma com e sem proteção.`);
  io.say(`Vazamento com proteção: ${leak.leaked} de ${leak.pieces} trechos (${percent(leak.rate)})${leak.tasks.length ? `, em: ${leak.tasks.join(', ')}` : ''}. Meta: até 2%.`);
  io.say('\nCusto máximo estimado:');
  let total = 0;
  for (const model of models) {
    const cost = estimateCost(tasks, model);
    total += cost.usd;
    io.say(`  ${model.provider} / ${model.modelId}: ${cost.calls} chamadas, até ${usd(cost.usd)}`);
  }
  io.say(`  Total: até ${usd(total)} (teto desta rodada: ${usd(limit)})`);
  if (!args.includes('--enviar')) {
    io.say('\nNada foi enviado. Para avaliar de verdade, use --enviar com a chave em AI_EVAL_KEY ou com --chave-do-painel.');
    return 0;
  }
  if (!key?.trim()) {
    io.say('\nNão rodou: informe a chave do provedor em AI_EVAL_KEY ou use --chave-do-painel.');
    return 2;
  }
  if (total > limit) {
    io.say('\nNão rodou: o custo máximo passa do teto. Escolha um modelo só com --modelo ou aumente o --teto.');
    return 2;
  }
  if (!io.ask) {
    io.say('\nNão rodou: a confirmação precisa ser digitada num terminal.');
    return 2;
  }
  if ((await io.ask(`\nIsto vai gastar até ${usd(total)} da conta ${fromPanel ? 'da chave do painel' : 'desta chave'}. Digite SIM para continuar: `)).trim() !== 'SIM') {
    io.say('Cancelado. Nada foi enviado.');
    return 2;
  }

  const apiKey = key.trim();
  const chat: Chat = (question, model) => io.chat(question, model, apiKey);
  let missedAny = false;
  let spent = 0;
  for (const model of models) {
    const result = await runModel(tasks, model, chat, limit - spent);
    spent += result.usd;
    const missed = goalsMissed(leak, result, tasks.length);
    missedAny ||= missed.length > 0;
    io.say(`\n${model.provider} / ${model.modelId}`);
    io.say(`  Comparadas: ${result.pairs} de ${tasks.length} tarefas; chamadas sem resposta: ${result.failures}`);
    if (result.stopped === 'TETO') io.say('  Parou antes do fim: a próxima chamada poderia passar do teto.');
    if (result.stopped === 'RECUSADO') io.say(`  Parou: o provedor recusou a chamada (HTTP ${result.refusedStatus}). Confira a chave, o saldo e o nome do modelo.`);
    if (result.pairs) {
      const saved = result.tokensPlain - result.tokensSafe;
      io.say(`  Qualidade: ${percent(result.qualityPlain)} sem proteção, ${percent(result.qualitySafe)} com proteção = ${percent(result.relativeQuality)} (meta: 95% ou mais)`);
      io.say(`  Tokens de entrada: ${result.tokensPlain} sem, ${result.tokensSafe} com proteção = ${saved >= 0 ? `${saved} economizados` : `${-saved} a mais`} (${percent(Math.abs(result.extraTokens))}; meta: até 10% a mais)`);
      io.say(`  Tokens reaproveitados pelo provedor: ${result.tokensCached}`);
      io.say(`  Tempo por chamada: ${seconds(result.avgMs)} em média, ${seconds(result.maxMs)} na mais lenta`);
      if (result.worse.length) io.say(`  A proteção piorou: ${result.worse.join(', ')}`);
    }
    io.say(`  Gasto: ${usd(result.usd)}${result.failures && !result.refusedStatus ? ' (chamadas sem resposta contadas pelo custo máximo)' : ''}`);
    io.say(missed.length ? `  Não atingiu: ${missed.join('; ')}` : '  Metas atingidas.');
  }
  io.say(`\nGasto total: ${usd(spent)} de ${usd(limit)}`);
  return missedAny ? 1 : 0;
}

if (require.main === module) {
  const terminal = process.stdin.isTTY && process.stdout.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  const chat: Io['chat'] = (question, model, apiKey) =>
    chatCompletion({ baseUrl: model.baseUrl, apiKey, model: model.modelId, ...question, json: true, maxTokens: MAX_OUTPUT_TOKENS, avoidChina: true });
  runEval(process.argv.slice(2), { say: (line) => console.log(line), ask: terminal ? (question) => terminal.question(question) : null, chat })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error('Parou:', error?.name || 'erro');
      process.exitCode = 2;
    })
    .finally(() => terminal?.close());
}
