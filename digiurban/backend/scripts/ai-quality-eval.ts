/**
 * Avaliação de qualidade: ~30 tarefas fictícias, com e sem proteção, por modelo
 * (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 8.3).
 *
 *   npx tsx scripts/ai-quality-eval.ts                      só o vazamento e o custo (não envia nada)
 *   AI_EVAL_KEY=... npx tsx scripts/ai-quality-eval.ts --provedor deepinfra [--modelo ID] --enviar
 *
 * GASTA DINHEIRO com --enviar. Por isso a chave é a que o dono informar em
 * AI_EVAL_KEY (nunca a do painel nem a do .env), o custo aparece antes e é preciso
 * digitar SIM no terminal. Não abre o banco e não grava arquivo.
 *
 * Modelo fora do catálogo: --modelo ID --preco-entrada 0.1 --preco-saida 0.4 (US$ por milhão de tokens).
 * A versão "sem proteção" envia o texto como está: use só as tarefas fictícias.
 */
import readline from 'readline/promises';
import { chatCompletion } from '../src/services/ai-gateway/providers';
import { MODEL_DEFAULTS, providerDefault } from '../src/services/ai-gateway/catalog';
import { Chat, estimateCost, goalsMissed, loadTasks, MAX_OUTPUT_TOKENS, measureLeak, Model, runModel } from './pedido-pronto/eval-core';

export function modelsFrom(args: string[]): Model[] {
  const option = (name: string) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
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
  chat: Chat;
}

/** 0 = metas atingidas (ou só o orçamento) | 1 = meta não atingida | 2 = não rodou */
export async function runEval(args: string[], io: Io, key = process.env.AI_EVAL_KEY): Promise<number> {
  let models: Model[];
  try {
    models = modelsFrom(args);
  } catch (error) {
    io.say((error as Error).message);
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
  io.say(`  Total: até ${usd(total)}`);
  if (!args.includes('--enviar')) {
    io.say('\nNada foi enviado. Para avaliar de verdade, use --enviar com a chave em AI_EVAL_KEY.');
    return 0;
  }
  if (!key?.trim()) {
    io.say('\nNão rodou: informe a chave do provedor em AI_EVAL_KEY.');
    return 2;
  }
  if (!io.ask) {
    io.say('\nNão rodou: a confirmação precisa ser digitada num terminal.');
    return 2;
  }
  if ((await io.ask(`\nIsto vai gastar até ${usd(total)} da conta desta chave. Digite SIM para continuar: `)).trim() !== 'SIM') {
    io.say('Cancelado. Nada foi enviado.');
    return 2;
  }

  let missedAny = false;
  for (const model of models) {
    const result = await runModel(tasks, model, io.chat);
    const missed = goalsMissed(leak, result, tasks.length);
    missedAny ||= missed.length > 0;
    io.say(`\n${model.provider} / ${model.modelId}`);
    io.say(`  Comparadas: ${result.pairs} de ${tasks.length} tarefas; chamadas sem resposta: ${result.failures}`);
    if (result.pairs) {
      io.say(`  Qualidade: ${percent(result.qualityPlain)} sem proteção, ${percent(result.qualitySafe)} com proteção = ${percent(result.relativeQuality)} (meta: 95% ou mais)`);
      io.say(`  Tokens de entrada: ${result.tokensPlain} sem, ${result.tokensSafe} com = ${percent(result.extraTokens)} a mais (meta: até 10%)`);
      if (result.worse.length) io.say(`  A proteção piorou: ${result.worse.join(', ')}`);
    }
    io.say(`  Gasto: ${usd(result.usd)}`);
    io.say(missed.length ? `  Não atingiu: ${missed.join('; ')}` : '  Metas atingidas.');
  }
  return missedAny ? 1 : 0;
}

if (require.main === module) {
  const terminal = process.stdin.isTTY && process.stdout.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
  const chat: Chat = (question, model) =>
    chatCompletion({ baseUrl: model.baseUrl, apiKey: process.env.AI_EVAL_KEY!.trim(), model: model.modelId, ...question, json: true, maxTokens: MAX_OUTPUT_TOKENS, avoidChina: true });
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
