import fs from 'fs';
import path from 'path';
import { runEval } from '../../scripts/ai-quality-eval';
import { Chat, EXTRACT_SYSTEM, goalsMissed, loadTasks, measureLeak, promptOf, questionOf, runModel, score, SUMMARY_SYSTEM, type ExtractTask, type Task } from '../../scripts/pedido-pronto/eval-core';
import { containsPiece } from '../fixtures/ai-leak/harness';

const tasks = loadTasks();
const model = { provider: 'teste', baseUrl: 'http://127.0.0.1', modelId: 'simulado', inputPricePerMUsd: 1, outputPricePerMUsd: 1 };

/** Modelo simulado que acerta tudo; no texto protegido, responde com o código que recebeu */
function perfect(task: Task, prompt: string): string {
  if (task.tipo === 'RESUMIR') return JSON.stringify({ resumo: task.fatos.map((group) => group[0]).join(' '), resposta: `Recebemos o pedido. ${task.pedir[0] || ''}` });
  const text = prompt.slice(prompt.lastIndexOf('\n') + 1);
  const campos: Record<string, string> = {};
  for (const [key, expected] of Object.entries(task.esperado)) {
    const value = Array.isArray(expected) ? expected[0] : expected;
    if (value === null) continue;
    const parts = value.split(', ');
    const code = parts.length > 1 ? text.match(/\[ENDERECO_\d+\](?:, \d+)?/)?.[0] : /^\d{2}[\d./-]{12,}$/.test(value) ? text.match(/\[CNPJ_\d+\]/)?.[0] : undefined;
    campos[key] = containsPiece(text, value) || !code ? value : code;
  }
  return JSON.stringify({ campos });
}
const taskOf = (prompt: string) => tasks.find((task) => prompt === promptOf(task) || prompt === questionOf(task, true).prompt)!;
const goodChat: Chat = async ({ prompt }) => ({ content: perfect(taskOf(prompt), prompt), inputTokens: Math.ceil(prompt.length / 3.5), outputTokens: 50 });

describe('avaliação de qualidade da IA (só simulação)', () => {
  it('tem cerca de 30 tarefas, sem repetir, e todo trecho pessoal está no texto', () => {
    expect(tasks.length).toBeGreaterThanOrEqual(28);
    expect(new Set(tasks.map((task) => task.id)).size).toBe(tasks.length);
    for (const task of tasks) {
      for (const piece of task.pessoais) expect(containsPiece(task.texto, piece)).toBe(true);
      if (task.tipo === 'EXTRAIR') expect(Object.keys(task.esperado)).toHaveLength(task.campos.length);
    }
  });

  it.each([
    ['assist/understand-ai.ts', EXTRACT_SYSTEM],
    ['readiness/readiness-ai.ts', SUMMARY_SYSTEM],
  ])('usa as mesmas instruções de %s', (file, lines) => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/services', file), 'utf8');
    for (const line of lines) expect(source).toContain(line);
  });

  it('com proteção, o vazamento fica na meta', () => {
    expect(measureLeak(tasks).rate).toBeLessThanOrEqual(0.02);
  });

  it('um modelo perfeito tira nota máxima com e sem proteção', async () => {
    const result = await runModel(tasks, model, goodChat);
    expect(result).toMatchObject({ failures: 0, pairs: tasks.length, qualityPlain: 1, qualitySafe: 1, worse: [] });
  });

  it('nota: erro, invenção, promessa, código inventado e resposta sem formato', () => {
    const task = tasks.find((item) => item.id === 'poda-04') as ExtractTask;
    const same = (text: string) => text;
    expect(score(task, '{"campos":{}}', same)).toBe(1);
    expect(score(task, '{"campos":{"campo_1":"Rua X"}}', same)).toBe(0.75);
    expect(score(task, 'não sei', same)).toBe(0);
    const safe = questionOf(task, true);
    expect(score(task, '{"campos":{"campo_1":"[ENDERECO_9]"}}', safe.restore)).toBe(0);
    const summary = tasks.find((item) => item.id === 'resumo-09')!;
    expect(score(summary, '{"resumo":"poste dando choque","resposta":"Seu pedido foi aprovado."}', same)).toBeLessThan(1);
  });

  it('chamadas demais sem resposta não contam como meta atingida', async () => {
    const result = await runModel(tasks, model, async () => { throw new Error('fora do ar'); });
    expect(result.pairs).toBe(0);
    expect(goalsMissed(measureLeak(tasks), result, tasks.length).length).toBeGreaterThan(0);
  });

  describe('só envia com chave e confirmação', () => {
    const run = async (args: string[], answer: string | null, key?: string) => {
      const chat = jest.fn(goodChat);
      const lines: string[] = [];
      const ask = answer === null ? null : jest.fn(async () => { lines.push('PERGUNTA'); return answer; });
      const code = await runEval(args, { say: (line) => lines.push(line), ask, chat }, key ?? '');
      return { code, chat, lines };
    };
    it.each([
      ['sem --enviar', [], 'SIM', 'k', 0],
      ['sem chave', ['--enviar'], 'SIM', '', 2],
      ['sem terminal', ['--enviar'], null, 'k', 2],
      ['sem dizer SIM', ['--enviar'], 'sim', 'k', 2],
    ] as Array<[string, string[], string | null, string, number]>)('%s: nada sai', async (_name, args, answer, key, expected) => {
      const { code, chat } = await run(args, answer, key);
      expect(code).toBe(expected);
      expect(chat).not.toHaveBeenCalled();
    });
    it('mostra o custo antes de perguntar e não escreve conteúdo na tela', async () => {
      const { chat, lines } = await run(['--enviar'], 'SIM', 'chave-secreta');
      expect(chat).toHaveBeenCalledTimes(tasks.length * 2);
      expect(lines.findIndex((line) => line.includes('US$'))).toBeLessThan(lines.indexOf('PERGUNTA'));
      const screen = lines.join('\n');
      expect(screen).not.toContain('chave-secreta');
      for (const task of tasks) for (const piece of task.pessoais) expect(containsPiece(screen, piece)).toBe(false);
    });
  });
});
