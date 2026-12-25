/**
 * ============================================================================
 * GATEWAY DE IA DA PLATAFORMA
 * ============================================================================
 * Um ponto único para toda IA do DigiUrban (bot do cidadão, painel, API):
 *
 *   decide()   → JEV (decisão tipada, saída grátis). Se o JEV não estiver
 *                disponível ou a confiança ficar abaixo do mínimo, cai para
 *                um LLM barato com resposta em JSON.
 *   complete() → LLM "fast" ou "smart", escolhido pelo menor custo efetivo.
 *
 * Roteamento "o que mais entrega e menos gasta": para cada modelo habilitado
 * (com chave válida e região permitida) calcula o custo estimado da chamada e
 * penaliza taxa de falha e latência observadas. Em erro, tenta o próximo.
 *
 * LGPD: toda chamada informa a finalidade e passa por guard() (área, assunto e
 * protetor, sem como desligar); cada envio deixa recibo gravado ANTES de sair
 * (ai-receipts) e a resposta é restaurada localmente. Município não usa provedor
 * hospedado na China (decisão D1 pendente). Cobrança: cada chamada de município debita a carteira dele
 * (billing.ts); chamadas da própria plataforma (tenantId null) não cobram.
 */

import { prisma } from '../../lib/prisma';
import { runAsPlatform } from '../../lib/tenant-context';
import { MODEL_DEFAULTS, PROVIDER_DEFAULTS, providerDefault, type AiTier } from './catalog';
import { decryptSecret, encryptSecret, last4 } from './secrets';
import { chatCompletion, jevDecision, ProviderError, testProvider } from './providers';
import { assertHasCredits, chargeUsage, getBillingSettings } from './billing';
import { ProtectionError, type Protected } from '../ai-protection';
import { closeReceipt, openReceipt } from '../ai-receipts';
import { blockedError, guard, receiptBase, scrub } from './guard';
import { AiBlockedError } from './types';
import type { CallContext, CompleteInput, CompleteResult, DecideInput, DecideResult } from './types';

export * from './types';
export { clipText } from './guard';

export class AiUnavailableError extends Error {
  status = 503;
  constructor(message = 'IA indisponível: nenhum provedor configurado. Cadastre uma chave em Super-admin › IA.') {
    super(message);
  }
}

// ---------------------------------------------------------------- catálogo

let catalogReady = false;
export async function ensureCatalog(): Promise<void> {
  if (catalogReady) return;
  await runAsPlatform(async () => {
    for (const p of PROVIDER_DEFAULTS) {
      await prisma.aiProviderCredential.upsert({
        where: { provider: p.provider },
        create: { provider: p.provider, label: p.label, baseUrl: p.baseUrl, dataRegion: p.dataRegion, zeroRetention: p.zeroRetention },
        update: {},
      });
    }
    for (const m of MODEL_DEFAULTS) {
      await prisma.aiModelConfig.upsert({
        where: { provider_modelId: { provider: m.provider, modelId: m.modelId } },
        create: m,
        update: {},
      });
    }
  });
  catalogReady = true;
}

function isReadable(enc: string): boolean {
  try {
    decryptSecret(enc);
    return true;
  } catch {
    return false;
  }
}

export async function listProviders() {
  await ensureCatalog();
  const rows = await runAsPlatform(async () => prisma.aiProviderCredential.findMany({ orderBy: { provider: 'asc' } }));
  return rows.map(({ apiKeyEnc, ...r }) => ({
    ...r,
    hasKey: Boolean(apiKeyEnc),
    // false = a chave foi cifrada com outro segredo do servidor (ex.: JWT_SECRET
    // trocado) — precisa ser cadastrada de novo pelo formulário
    keyReadable: apiKeyEnc ? isReadable(apiKeyEnc) : true,
    kind: providerDefault(r.provider)?.kind || 'openai',
    signupUrl: providerDefault(r.provider)?.signupUrl,
    notes: providerDefault(r.provider)?.notes,
  }));
}

export async function saveProvider(provider: string, input: { apiKey?: string; removeKey?: boolean; isEnabled?: boolean; baseUrl?: string; dataRegion?: string; zeroRetention?: boolean }) {
  await ensureCatalog();
  const data: any = {};
  if (input.apiKey?.trim()) {
    data.apiKeyEnc = encryptSecret(input.apiKey.trim());
    data.apiKeyLast4 = last4(input.apiKey);
    data.lastTestAt = null;
    data.lastTestOk = null;
    data.lastTestError = null;
  }
  if (input.removeKey) Object.assign(data, { apiKeyEnc: null, apiKeyLast4: null, isEnabled: false });
  if (typeof input.isEnabled === 'boolean' && !input.removeKey) data.isEnabled = input.isEnabled;
  if (input.baseUrl) {
    if (!/^https:\/\//.test(input.baseUrl)) throw Object.assign(new Error('O endereço precisa começar com https://'), { status: 400 });
    data.baseUrl = input.baseUrl.trim();
  }
  if (input.dataRegion) data.dataRegion = input.dataRegion;
  if (typeof input.zeroRetention === 'boolean') data.zeroRetention = input.zeroRetention;
  const row = await runAsPlatform(async () => prisma.aiProviderCredential.update({ where: { provider }, data }));
  if (row.isEnabled && !row.apiKeyEnc) {
    await runAsPlatform(async () => prisma.aiProviderCredential.update({ where: { provider }, data: { isEnabled: false } }));
    throw Object.assign(new Error('Cadastre a chave antes de ativar o provedor'), { status: 400 });
  }
  const { apiKeyEnc, ...safe } = row;
  return { ...safe, hasKey: Boolean(apiKeyEnc) };
}

export async function testProviderCredential(provider: string) {
  await ensureCatalog();
  return runAsPlatform(async () => {
    const cred = await prisma.aiProviderCredential.findUnique({ where: { provider } });
    if (!cred?.apiKeyEnc) throw Object.assign(new Error('Cadastre a chave primeiro'), { status: 400 });
    const kind = providerDefault(provider)?.kind || 'openai';
    const sample = await prisma.aiModelConfig.findFirst({ where: { provider, tier: kind === 'jev' ? 'decision' : undefined } });
    let result: { ok: boolean; detail: string; models?: string[] };
    try {
      result = await testProvider(kind, cred.baseUrl, decryptSecret(cred.apiKeyEnc), sample?.modelId);
    } catch (error: any) {
      result = { ok: false, detail: error?.message || 'Falha no teste' };
    }
    await prisma.aiProviderCredential.update({
      where: { provider },
      data: { lastTestAt: new Date(), lastTestOk: result.ok, lastTestError: result.ok ? null : result.detail.slice(0, 300) },
    });
    return result;
  });
}

export async function listModelConfigs() {
  await ensureCatalog();
  return runAsPlatform(async () => prisma.aiModelConfig.findMany({ orderBy: [{ tier: 'asc' }, { inputPricePerMUsd: 'asc' }] }));
}

export async function upsertModelConfig(input: { id?: string; provider: string; modelId: string; label: string; tier: AiTier; inputPricePerMUsd: number; outputPricePerMUsd: number; cachedInputPricePerMUsd?: number | null; isEnabled?: boolean }) {
  const { id, ...data } = input;
  return runAsPlatform(async () =>
    id
      ? prisma.aiModelConfig.update({ where: { id }, data })
      : prisma.aiModelConfig.upsert({ where: { provider_modelId: { provider: data.provider, modelId: data.modelId } }, create: data, update: data })
  );
}

// ---------------------------------------------------------------- roteador

interface Candidate {
  model: Awaited<ReturnType<typeof listModelConfigs>>[number];
  baseUrl: string;
  apiKey: string;
  score: number;
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};

const CHINA_HOSTS = new Set(PROVIDER_DEFAULTS.filter((p) => p.dataRegion === 'CN').map((p) => hostOf(p.baseUrl)));

/** Região marcada no painel OU endereço conhecido da China: trocar só a marca não libera. */
export function isChinaHosted(cred: { dataRegion: string; baseUrl: string }): boolean {
  const host = hostOf(cred.baseUrl);
  return cred.dataRegion === 'CN' || CHINA_HOSTS.has(host) || host.endsWith('.cn') || host === 'dashscope.aliyuncs.com';
}

/** forTenant: chamada de município nunca vai para provedor hospedado na China (D1). */
async function candidates(tier: AiTier, estIn: number, estOut: number, forTenant: boolean): Promise<Candidate[]> {
  await ensureCatalog();
  const settings = await getBillingSettings();
  return runAsPlatform(async () => {
    const [creds, models] = await Promise.all([
      prisma.aiProviderCredential.findMany({ where: { isEnabled: true, apiKeyEnc: { not: null } } }),
      prisma.aiModelConfig.findMany({ where: { tier, isEnabled: true } }),
    ]);
    const credBy = new Map(creds.filter((c) => (!forTenant && settings.allowChinaHosted) || !isChinaHosted(c)).map((c) => [c.provider, c]));
    const now = Date.now();
    const list: Candidate[] = [];
    for (const m of models) {
      const cred = credBy.get(m.provider);
      if (!cred?.apiKeyEnc) continue;
      // disjuntor: modelo que falhou nos últimos 2 min fica de fora se houver outro
      const recentlyFailed = m.lastFailureAt && now - m.lastFailureAt.getTime() < 120000;
      const estCost = (estIn * m.inputPricePerMUsd + estOut * m.outputPricePerMUsd) / 1e6;
      const failRate = m.calls > 0 ? m.failures / m.calls : 0;
      const latencyFactor = 1 + Math.min(m.avgLatencyMs, 30000) / 20000;
      // retenção zero e fora da China ganham leve preferência (LGPD) em empate de custo
      const lgpdFactor = cred.zeroRetention ? 0.95 : cred.dataRegion === 'CN' ? 1.05 : 1;
      const score = (estCost + 1e-7) * (1 + 4 * failRate) * latencyFactor * lgpdFactor * (recentlyFailed ? 50 : 1);
      try {
        list.push({ model: m, baseUrl: cred.baseUrl, apiKey: decryptSecret(cred.apiKeyEnc), score });
      } catch {
        /* chave ilegível (troca de AI_KEYS_ENCRYPTION_KEY) — ignora */
      }
    }
    return list.sort((a, b) => a.score - b.score);
  });
}

async function recordStats(modelId: string, ok: boolean, latencyMs: number, error?: string) {
  await runAsPlatform(async () => {
    const m = await prisma.aiModelConfig.findUnique({ where: { id: modelId } });
    if (!m) return;
    const avg = m.calls === 0 ? latencyMs : Math.round(m.avgLatencyMs * 0.8 + latencyMs * 0.2);
    await prisma.aiModelConfig.update({
      where: { id: modelId },
      data: {
        calls: { increment: 1 },
        ...(ok ? { avgLatencyMs: avg } : { failures: { increment: 1 }, lastFailureAt: new Date(), lastError: (error || '').slice(0, 300) }),
      },
    });
  }).catch(() => undefined);
}

const costOf = (m: Candidate['model'], inTok: number, outTok: number, cachedIn = 0) =>
  ((inTok - cachedIn) * m.inputPricePerMUsd + cachedIn * (m.cachedInputPricePerMUsd ?? m.inputPricePerMUsd) + outTok * m.outputPricePerMUsd) / 1e6;

const estTokens = (s: string) => Math.ceil(s.length / 3.5);

/** Só o tipo da falha: a mensagem do provedor pode repetir o que foi enviado. */
function errorLabel(error: any): string {
  if (!(error instanceof ProviderError)) return 'Falha interna';
  if (error.status === 401 || error.status === 403) return 'Chave recusada';
  if (error.status === 402) return 'Sem saldo no provedor';
  if (error.status === 404) return 'Modelo não encontrado';
  if (error.status === 429) return 'Limite de chamadas do provedor';
  if (error.status) return `Erro HTTP ${error.status}`;
  return ['Tempo esgotado', 'Resposta sem conteúdo'].includes(error.message) ? error.message : 'Falha de rede';
}

/** Há IA para os municípios? (provedor na China não conta) */
export async function isAiAvailable(): Promise<boolean> {
  const fast = await candidates('fast', 500, 200, true);
  if (fast.length) return true;
  return (await candidates('decision', 500, 0, true)).length > 0;
}

// ---------------------------------------------------------------- envio

/** Recibo antes, envio depois. Sem recibo, nada sai. */
async function withReceipt<T>(ctx: CallContext, report: Protected['report'], c: Candidate, send: () => Promise<T>): Promise<{ result: T; receiptId: string; latencyMs: number }> {
  let receiptId: string;
  try {
    receiptId = await openReceipt({ ...receiptBase(ctx, report), provider: c.model.provider, modelId: c.model.modelId });
  } catch {
    throw blockedError('RECEIPT_FAILED');
  }
  const started = Date.now();
  try {
    const result = await send();
    const latencyMs = Date.now() - started;
    void recordStats(c.model.id, true, latencyMs);
    return { result, receiptId, latencyMs };
  } catch (error) {
    void recordStats(c.model.id, false, Date.now() - started, errorLabel(error));
    await closeReceipt(receiptId, 'FAILED');
    throw error;
  }
}

/** A resposta já chegou: falha na cobrança não pode causar outro envio. */
async function charge(ctx: CallContext, c: Candidate, usage: { inputTokens: number; outputTokens: number; cachedInputTokens?: number }, latencyMs: number): Promise<number> {
  if (!ctx.tenantId) return 0;
  try {
    const { credits } = await chargeUsage({
      tenantId: ctx.tenantId,
      task: ctx.task || ctx.purpose,
      source: ctx.source,
      provider: c.model.provider,
      modelId: c.model.modelId,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: costOf(c.model, usage.inputTokens, usage.outputTokens, usage.cachedInputTokens),
      latencyMs,
    });
    return credits;
  } catch {
    console.error('[ai-gateway] consumo não debitado');
    return 0;
  }
}

interface Answer {
  content: string;
  provider: string;
  model: string;
  credits: number;
  receiptId: string;
  usage: { inputTokens: number; outputTokens: number };
}

/** Tenta os modelos do mais barato ao mais caro. `prompt` e `system` já protegidos. */
async function askModels(ctx: CallContext, report: Protected['report'], ask: { system?: string; prompt: string; json?: boolean; tier?: 'fast' | 'smart'; maxTokens?: number }): Promise<Answer> {
  const tiers: Array<'fast' | 'smart'> = ask.tier === 'smart' ? ['smart', 'fast'] : ['fast', 'smart'];
  const estIn = estTokens((ask.system || '') + ask.prompt);
  let lastError = '';
  for (const tier of tiers) {
    const list = await candidates(tier, estIn, ask.maxTokens ?? 300, Boolean(ctx.tenantId));
    for (const c of list.slice(0, 3)) {
      try {
        const { result: r, receiptId, latencyMs } = await withReceipt(ctx, report, c, () =>
          chatCompletion({
            baseUrl: c.baseUrl,
            apiKey: c.apiKey,
            model: c.model.modelId,
            system: ask.system || undefined,
            prompt: ask.prompt,
            json: ask.json,
            maxTokens: ask.maxTokens,
            avoidChina: Boolean(ctx.tenantId),
          })
        );
        const credits = await charge(ctx, c, r, latencyMs);
        return { content: r.content, provider: c.model.provider, model: c.model.modelId, credits, receiptId, usage: { inputTokens: r.inputTokens, outputTokens: r.outputTokens } };
      } catch (error) {
        if (error instanceof AiBlockedError) throw error;
        lastError = errorLabel(error);
      }
    }
  }
  throw new AiUnavailableError(lastError ? `Nenhum provedor respondeu (${lastError})` : undefined);
}

function parseJson(content: string): any {
  try {
    return JSON.parse(content.match(/\{[\s\S]*\}/)?.[0] || content);
  } catch {
    return undefined;
  }
}

const CODE_NOTE =
  'Trechos entre colchetes com número, no texto abaixo, são códigos que substituem dados protegidos. Se precisar citar um deles, copie o código exatamente como está. Nunca crie códigos nem tente adivinhar o dado.';

// ---------------------------------------------------------------- API pública do gateway

/**
 * `prompt` e `fields` são protegidos aqui dentro; a resposta volta com os valores.
 * AiBlockedError, 402 (sem créditos) e 503 (sem provedor): seguir sem IA.
 */
export async function complete(input: CompleteInput): Promise<CompleteResult> {
  const safe = await guard(input, input.prompt);
  // o bot manda a instrução pela rede: pode não ser fixa
  const fixed = input.system && input.source === 'bot' ? await scrub(input, input.system) : input.system;
  const system = [fixed, Object.keys(safe.report.masked).length ? CODE_NOTE : ''].filter(Boolean).join('\n\n');
  if (input.tenantId) await assertHasCredits(input.tenantId);

  let credits = 0;
  // código que não existe: uma nova tentativa e, depois, erro
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const answer = await askModels(input, safe.report, { system, prompt: safe.payload, json: input.json, tier: input.tier, maxTokens: input.maxTokens });
    credits += answer.credits;
    try {
      const content = safe.restore(answer.content);
      const parsed = input.json ? parseJson(answer.content) : undefined;
      const json = parsed === undefined ? undefined : safe.restoreDeep(parsed);
      await closeReceipt(answer.receiptId, 'OK', answer.usage);
      return { content, json, provider: answer.provider, model: answer.model, credits };
    } catch (error) {
      await closeReceipt(answer.receiptId, 'FAILED', answer.usage);
      if (!(error instanceof ProtectionError) || error.code !== 'UNKNOWN_CODE') throw blockedError('INTERNAL');
    }
  }
  throw blockedError('UNKNOWN_CODE');
}

/** Identificador que é palavra do sistema vai como está; o resto vira opcao_N. */
const PLAIN_ID = /^(?!opcao_)[a-z][a-z_]{0,40}\d{0,3}$/i;

export async function decide(input: DecideInput): Promise<DecideResult> {
  const safe = await guard(input, input.state);
  const instructions = await scrub(input, input.instructions);
  const choices: Record<string, string> = {};
  const idOf = new Map<string, string>();
  for (const [index, [id, description]] of Object.entries(input.choices).entries()) {
    const alias = PLAIN_ID.test(id) ? id : `opcao_${index + 1}`;
    idOf.set(alias, id);
    choices[alias] = await scrub(input, description);
  }
  if (!idOf.has('nenhuma')) choices.nenhuma = 'nenhuma das opções se aplica';
  if (input.tenantId) await assertHasCredits(input.tenantId);
  const minConfidence = input.minConfidence ?? 0.75;
  let credits = 0;

  // 1) JEV: decisão tipada, saída grátis
  const jev = await candidates('decision', estTokens(safe.payload + instructions + JSON.stringify(choices)), 0, Boolean(input.tenantId));
  for (const c of jev.slice(0, 2)) {
    try {
      const { result: r, receiptId, latencyMs } = await withReceipt(input, safe.report, c, () =>
        jevDecision({ baseUrl: c.baseUrl, apiKey: c.apiKey, model: c.model.modelId, state: safe.payload, instructions, choices })
      );
      credits += await charge(input, c, { inputTokens: r.inputTokens, outputTokens: 0 }, latencyMs);
      await closeReceipt(receiptId, 'OK', { inputTokens: r.inputTokens });
      // 3 opções mais prováveis (para o bot sugerir quando não há certeza)
      const top = Object.entries(r.probabilities)
        .filter(([alias]) => alias !== 'nenhuma' && idOf.has(alias))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([alias, p]) => ({ id: idOf.get(alias)!, p }));
      const via = `jev:${c.model.modelId}`;
      if (r.confidence >= minConfidence) {
        return { choice: !r.choice || r.choice === 'nenhuma' ? null : idOf.get(r.choice) ?? null, confidence: r.confidence, via, credits, top };
      }
      if (input.returnTopOnLowConfidence && top.length) return { choice: null, confidence: r.confidence, via, credits, top };
      break; // confiança baixa → confirma com LLM abaixo
    } catch (error) {
      if (error instanceof AiBlockedError) throw error;
    }
  }

  // 2) LLM barato com resposta JSON (fallback): mesmo conteúdo já protegido, sem passar de novo pelo filtro
  const list = Object.entries(choices).map(([alias, description]) => `- ${alias}: ${description}`).join('\n');
  const answer = await askModels(input, safe.report, {
    tier: 'fast',
    json: true,
    maxTokens: 60,
    system: 'Você classifica mensagens de cidadãos para um sistema municipal. Responda só JSON: {"choice":"<id>","confidence":0-1}.',
    prompt: `${instructions}\nOpções:\n${list}\n\nMensagem e contexto:\n${safe.payload}`,
  });
  await closeReceipt(answer.receiptId, 'OK', answer.usage);
  const json = parseJson(answer.content);
  // só vale identificador da lista; texto da resposta nunca volta para quem chamou
  const choice = typeof json?.choice === 'string' && json.choice !== 'nenhuma' ? idOf.get(json.choice) ?? null : null;
  const confidence = Math.max(0, Math.min(1, Number(json?.confidence) || 0));
  return { choice, confidence, via: `llm:${answer.model}`, credits: credits + answer.credits, top: choice ? [{ id: choice, p: confidence }] : [] };
}
