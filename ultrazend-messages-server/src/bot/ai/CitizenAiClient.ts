import { AsyncLocalStorage } from 'async_hooks';
/**
 * ============================================================================
 * CLIENTE DE IA DO DIGIBOT — via gateway da plataforma (backend)
 * ============================================================================
 * Antes: chamava o serviço digiurban-ai (IA local llama.cpp), removido do
 * deploy; e sempre com o tenant "default" (consumo sem dono).
 *
 * Agora, gastando o mínimo de tokens:
 *   1. Regras locais (zero token): número de protocolo, CPF, e-mail,
 *      telefone, CEP, datas — nunca saem do servidor.
 *   2. DECISÕES (intenção, escolher serviço/opção, qual campo corrigir) →
 *      POST /api/internal/ai/decide → JEV (saída grátis), LLM só se a
 *      confiança for baixa.
 *   3. TEXTO (extrair campos livres, orientar o cidadão) →
 *      POST /api/internal/ai/complete → LLM chinês mais barato disponível.
 *
 * Cada chamada leva o município da conversa (X-Tenant-Id) e é cobrada da
 * carteira de créditos dele. Sem créditos (402) ou sem provedor (503), os
 * métodos devolvem null e o bot segue pelos menus — o cidadão nunca trava.
 *
 * Proteção (docs/produto/PLANO-PEDIDO-PRONTO.md): toda chamada leva a
 * finalidade, o cidadão (X-Citizen-Id) e os valores já conhecidos, para o
 * backend trocar por código antes de sair. Sem cidadão, sem o cadastro ou em
 * área bloqueada, a IA não é chamada.
 */

import axios, { AxiosInstance } from 'axios';
import logger from '../../utils/logger';
import { getBotTenantId } from '../tenant-context';
import { withServiceToken } from '../../utils/serviceToken';
import {
  CitizenAiCorrectionExtraction,
  CitizenAiFieldExtraction,
  CitizenAiGuidance,
  CitizenAiIntentAnalysis,
  CitizenAiSelection,
} from './types';
import { optionValueOf, parseDate } from './fieldValues';
import { AiCallContext, AiPurpose, KnownValue, compactKnown, loadCitizenKnown, shieldOptions } from './privacy';

/** Tamanho máximo do texto por finalidade (igual ao do backend) */
const TEXT_LIMITS: Record<AiPurpose, number> = {
  entender_pedido: 2000,
  extrair_campos: 4000,
  bot_intencao: 4000,
  bot_orientacao: 6000,
};

/**
 * Monta o texto dentro do limite. O que é `optional` (histórico, contexto) sai
 * primeiro, na ordem da lista. A mensagem nunca é cortada no meio: um telefone
 * pela metade escaparia do filtro. Se ainda assim não couber, null = sem IA.
 */
export function fitText(purpose: AiPurpose, parts: Array<{ text: string; optional?: boolean } | null | undefined | false>): string | null {
  const list = parts.filter((p): p is { text: string; optional?: boolean } => Boolean(p && p.text));
  const build = () => list.map((p) => p.text).join('\n');
  while (build().length > TEXT_LIMITS[purpose]) {
    const index = list.findIndex((p) => p.optional);
    if (index < 0) return null;
    list.splice(index, 1);
  }
  return build() || null;
}

type Field = {
  id: string;
  label: string;
  type?: string;
  required?: boolean;
  options?: Array<{ id?: string; label?: string; value?: string }>;
};

const INTENTS: Record<string, string> = {
  greeting: 'cumprimento ou saudação sem pedido',
  solicitar_servico: 'quer pedir, abrir, registrar ou solicitar um serviço da prefeitura',
  consultar_protocolo: 'quer saber o andamento de um pedido/protocolo',
  corrigir_dados: 'quer corrigir uma informação já dada neste atendimento',
  meu_perfil: 'quer ver ou alterar seus dados cadastrais',
  documentos: 'assunto sobre documentos emitidos ou enviados',
  minha_familia: 'assunto sobre membros da família/dependentes',
  notificacoes: 'avisos e notificações',
  avaliacao: 'quer avaliar um atendimento',
  ajuda: 'dúvida sobre como usar o sistema',
  atendimento_humano: 'pede atendente, pessoa, servidor ou suporte humano',
};

// ---------------------------------------------------------------- regras locais (0 token)

const RE = {
  protocol: /\b(?:\d{4}[-/.]?\d{4,8}|[A-Z]{2,5}-\d{4}-\d{3,8})\b/i,
  cpf: /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/,
  email: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  phone: /(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}/,
  cep: /\b\d{5}-?\d{3}\b/,
};

function localValue(field: Field, message: string): string | undefined {
  const key = `${field.id} ${field.label} ${field.type || ''}`.toLowerCase();
  const pick = (re: RegExp) => message.match(re)?.[0];
  if (key.includes('cpf')) return pick(RE.cpf)?.replace(/\D/g, '');
  if (field.type === 'email' || key.includes('e-mail') || key.includes('email')) return pick(RE.email);
  if (field.type === 'tel' || key.includes('telefone') || key.includes('celular') || key.includes('whatsapp')) return pick(RE.phone)?.replace(/\D/g, '');
  if (key.includes('cep')) return pick(RE.cep)?.replace(/\D/g, '');
  if (field.type === 'date' || key.includes('data')) {
    return parseDate(message, key.includes('nascimento'));
  }
  return undefined;
}

/** Opções do campo, com as pessoais trocadas por "opção N" e a escolha feita aqui quando dá */
function optionChoices(field: Field, message: string, known: KnownValue[]): { choices: Record<string, string>; localId?: string } | null {
  if (!Array.isArray(field.options) || field.options.length < 2) return null;
  const shield = shieldOptions(field.options.slice(0, 200), message, known);
  const choices: Record<string, string> = {};
  shield.labels.forEach((label, i) => {
    choices[`op${i}`] = label;
  });
  return { choices, localId: shield.localIndex === undefined ? undefined : `op${shield.localIndex}` };
}

function optionValue(field: Field, choiceId: string): string | undefined {
  const idx = Number(choiceId.replace('op', ''));
  const o = field.options?.[idx];
  return o ? optionValueOf(o) : undefined;
}

const clamp = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
};

// ---------------------------------------------------------------- teto de usos por conversa

const budgetStore = new AsyncLocalStorage<{ key: string; limit: number; citizenId?: string; citizenKnown?: Promise<KnownValue[]> }>();
const usage = new Map<string, number[]>();
const WINDOW_MS = 60 * 60 * 1000;

function usageInWindow(key: string): number {
  const now = Date.now();
  const list = (usage.get(key) || []).filter((t) => now - t < WINDOW_MS);
  usage.set(key, list);
  return list.length;
}

function countUsage(key: string) {
  usageInWindow(key);
  usage.get(key)!.push(Date.now());
  if (usage.size > 5000) {
    // limpeza simples: remove chaves sem uso recente
    for (const [k, v] of usage) if (!v.length || Date.now() - v[v.length - 1] > WINDOW_MS) usage.delete(k);
  }
}

// ---------------------------------------------------------------- cliente

export class CitizenAiClient {
  private readonly http: AxiosInstance;
  private readonly enabled: boolean;
  /** Após 503 (sem provedor), evita repetir a chamada por 60 s */
  private unavailableUntil = 0;

  constructor() {
    const baseURL = process.env.DIGIURBAN_API_URL || 'http://localhost:3001/api';
    // Token interno vem do painel (banco) ou do .env — resolvido a cada chamada
    this.enabled = (process.env.CITIZEN_AI_ENABLED || 'true').toLowerCase() !== 'false';
    this.http = axios.create({
      baseURL: `${baseURL.replace(/\/$/, '')}/internal/ai`,
      timeout: Number.parseInt(process.env.CITIZEN_AI_TIMEOUT_MS || '20000', 10),
      headers: { 'Content-Type': 'application/json' },
    });
    this.http.interceptors.request.use(withServiceToken);
    this.http.interceptors.request.use((config: any) => {
      const tenantId = getBotTenantId();
      if (tenantId) (config.headers as Record<string, string>)['X-Tenant-Id'] = tenantId;
      return config;
    });
  }

  available(): boolean {
    if (!this.enabled || Date.now() < this.unavailableUntil) return false;
    // teto de usos de IA da conversa atual (painel › DigiBot): acima dele, segue sem IA
    const budget = budgetStore.getStore();
    if (budget) {
      const used = usageInWindow(budget.key);
      if (budget.limit <= 0 || used >= budget.limit) return false;
    }
    return true;
  }

  /**
   * Executa o turno do cidadão com um teto de usos de IA por conversa (janela de
   * 1 hora). Protege o crédito do município de conversas longas ou repetitivas.
   */
  withBudget<T>(key: string, limit: number, fn: () => Promise<T>, citizenId?: string): Promise<T> {
    return budgetStore.run({ key, limit, citizenId }, fn);
  }

  /**
   * Valores que o backend deve esconder: respostas do atendimento + cadastro e
   * família (lidos uma vez por mensagem). null = não deu para ler o cadastro,
   * então a IA não é usada.
   */
  private async knownFor(ctx: AiCallContext): Promise<KnownValue[] | null> {
    if (!ctx.citizenId) return null;
    const turn = budgetStore.getStore();
    let loading = turn?.citizenId === ctx.citizenId ? turn.citizenKnown : undefined;
    if (!loading) {
      loading = loadCitizenKnown(ctx.citizenId);
      if (turn?.citizenId === ctx.citizenId) turn.citizenKnown = loading;
    }
    try {
      return compactKnown([...(ctx.known || []), ...(await loading)]);
    } catch {
      logger.warn('DigiBot IA: cadastro indisponível, seguindo sem IA');
      return null;
    }
  }

  private async call<T>(path: '/decide' | '/complete', purpose: AiPurpose, ctx: AiCallContext, body: Record<string, unknown>): Promise<T | null> {
    if (!ctx.citizenId || ctx.blocked || !this.available()) return null;
    const known = await this.knownFor(ctx);
    if (!known) return null;
    const budget = budgetStore.getStore();
    if (budget) countUsage(budget.key);
    const area = Object.fromEntries(Object.entries(ctx.area || {}).filter(([, v]) => v));
    try {
      const { data } = await this.http.post(
        path,
        { ...body, purpose, known, ...(Object.keys(area).length ? { area } : {}) },
        // o backend confere se o cidadão autorizou a IA (sem o "sim": 403 e segue sem IA)
        { headers: { 'X-Citizen-Id': ctx.citizenId } }
      );
      return data as T;
    } catch (error: any) {
      const status = error?.response?.status;
      if (status === 503) this.unavailableUntil = Date.now() + 60000;
      // 403 = o cidadão escolheu o atendimento sem IA, ou a área não usa IA
      // 402 = município sem créditos: segue pelos menus (o painel avisa o gestor)
      logger.warn('DigiBot IA: chamada não concluída', { path, status, code: error?.response?.data?.code });
      return null;
    }
  }

  private async decide(
    purpose: AiPurpose,
    ctx: AiCallContext,
    p: { task: string; state: string | null; instructions: string; choices: Record<string, string>; minConfidence?: number; returnTopOnLowConfidence?: boolean }
  ) {
    if (!p.state) return null;
    const r = await this.call<any>('/decide', purpose, ctx, p);
    if (!r || typeof r !== 'object') return null;
    // resposta fora do combinado: só vale escolha que estava na lista
    const known = (id: unknown): id is string => typeof id === 'string' && Object.prototype.hasOwnProperty.call(p.choices, id);
    return {
      choice: known(r.choice) ? r.choice : null,
      confidence: clamp(r.confidence),
      top: (Array.isArray(r.top) ? r.top : []).filter((t: any) => known(t?.id) && Number.isFinite(t.p)) as Array<{ id: string; p: number }>,
    };
  }

  private async complete(purpose: AiPurpose, ctx: AiCallContext, p: { task: string; prompt: string | null; system: string; maxTokens: number }) {
    if (!p.prompt) return null;
    return this.call<{ content: string; json?: any }>('/complete', purpose, ctx, { ...p, json: true, tier: 'fast' });
  }

  /**
   * Memória curta de intenções por município: frases que se repetem muito
   * ("oi", "quero segunda via", "como faço?") não gastam IA de novo.
   * Só para mensagens SEM contexto de etapa (triagem) e sem números (podem
   * conter dados pessoais). 15 min, até 500 frases.
   */
  private intentCache = new Map<string, { at: number; value: CitizenAiIntentAnalysis }>();

  private cacheKey(message: string): string | null {
    const normalized = message.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normalized || normalized.length > 80 || /\d/.test(message)) return null;
    return `${getBotTenantId() || 'default'}:${normalized}`;
  }

  /**
   * Encontra o serviço pelo SENTIDO da descrição do cidadão, entre todos os
   * serviços do município ("tem um buraco na minha rua" → Tapa-buraco), via
   * JEV. Devolve o escolhido (se houver certeza) e as 3 opções mais prováveis.
   */
  async matchService(params: AiCallContext & { message: string; services: Array<{ id: string; label: string; description?: string }> }): Promise<{ selectedId?: string; confidence: number; top: string[] } | null> {
    if (params.services.length < 2) return null;
    const choices: Record<string, string> = {};
    params.services.slice(0, 240).forEach((s) => {
      choices[s.id] = s.description ? `${s.label} — ${s.description}`.slice(0, 280) : s.label;
    });
    const r = await this.decide('entender_pedido', params, {
      task: 'match_service',
      state: fitText('entender_pedido', [{ text: `Pedido do cidadão à prefeitura: ${params.message}` }]),
      instructions: 'Qual serviço da prefeitura atende a este pedido?',
      choices,
      minConfidence: 0.7,
      returnTopOnLowConfidence: true,
    });
    if (!r) return null;
    return { selectedId: r.choice || undefined, confidence: clamp(r.confidence), top: r.top.filter((t) => t.p >= 0.12).map((t) => t.id) };
  }

  // ------------------------------------------------------------ API usada pelo orquestrador

  /** `recentMessages`: só frases livres da pessoa (nunca respostas de campo nem falas do bot) */
  async analyzeTurn(params: AiCallContext & { message: string; recentMessages: string[]; sessionContext?: string }): Promise<CitizenAiIntentAnalysis | null> {
    const protocolNumber = params.message.match(RE.protocol)?.[0];
    const state = fitText('bot_intencao', [
      { text: params.recentMessages.length ? `Mensagens anteriores: ${params.recentMessages.slice(-3).join(' | ')}` : '', optional: true },
      { text: params.sessionContext ? `Etapa atual: ${params.sessionContext}` : '', optional: true },
      { text: `Mensagem do cidadão: ${params.message}` },
    ]);

    const key = params.sessionContext ? null : this.cacheKey(params.message);
    const cached = key ? this.intentCache.get(key) : undefined;
    if (cached && Date.now() - cached.at < 15 * 60000) return { ...cached.value, protocolNumber };

    const r = await this.decide('bot_intencao', params, {
      task: 'intent',
      state,
      instructions: 'Qual é a intenção do cidadão nesta mensagem enviada ao atendimento da prefeitura?',
      choices: INTENTS,
    });
    if (!r) return protocolNumber ? { intent: 'consultar_protocolo', confidence: 0.8, protocolNumber } : null;
    const intent = (r.choice && r.choice in INTENTS ? r.choice : 'unknown') as CitizenAiIntentAnalysis['intent'];
    const result: CitizenAiIntentAnalysis = {
      intent,
      confidence: clamp(r.confidence),
      serviceQuery: intent === 'solicitar_servico' ? params.message.trim().slice(0, 160) : undefined,
      protocolNumber,
    };
    if (key && result.confidence >= 0.75) {
      if (this.intentCache.size >= 500) this.intentCache.delete(this.intentCache.keys().next().value as string);
      this.intentCache.set(key, { at: Date.now(), value: result });
    }
    return result;
  }

  async selectService(params: AiCallContext & { message: string; candidates: Array<{ id: string; label: string; description?: string }> }): Promise<CitizenAiSelection | null> {
    if (params.candidates.length === 0 || params.blocked) return null;
    const known = await this.knownFor(params);
    if (!known) return null;
    const candidates = params.candidates.slice(0, 240);
    const shield = shieldOptions(candidates, params.message, known);
    if (shield.localIndex !== undefined) return { selectedId: candidates[shield.localIndex].id, confidence: 0.95 };
    // opção com dado de pessoa vai só com o número, sem o id nem a descrição
    const ids: Record<string, string> = {};
    const choices: Record<string, string> = {};
    candidates.forEach((c, i) => {
      const id = shield.personal[i] ? `op${i}` : c.id;
      ids[id] = c.id;
      choices[id] = c.description && !shield.personal[i] ? `${shield.labels[i]} — ${c.description}`.slice(0, 280) : shield.labels[i];
    });
    const r = await this.decide('bot_intencao', params, {
      task: 'select_option',
      state: fitText('bot_intencao', [{ text: `Mensagem do cidadão: ${params.message}` }]),
      instructions: 'Qual destas opções atende ao que o cidadão escreveu?',
      choices,
    });
    if (!r) return null;
    const selectedId = r.choice ? ids[r.choice] : undefined;
    return { selectedId, confidence: selectedId ? clamp(r.confidence) : 0 };
  }

  /** `currentQuestion`: rótulo da pergunta que o bot acabou de fazer */
  async extractFields(params: AiCallContext & { message: string; serviceName: string; currentQuestion?: string; fields: Field[] }): Promise<CitizenAiFieldExtraction | null> {
    const values: CitizenAiFieldExtraction['values'] = {};
    const pending: Field[] = [];

    // 1) Dados com formato conhecido: regex local (não sai do servidor)
    const local = params.fields.map((field) => localValue(field, params.message));
    for (const [i, field] of params.fields.entries()) {
      const v = local[i];
      // o mesmo dado serviria a dois campos (CPF do aluno e do responsável): não chuta
      if (v && local.filter((other) => other === v).length === 1) values[field.id] = v;
      else pending.push(field);
    }

    if (pending.length === 0) return { values, confidence: 0.95 };

    const localOnly = () => ({ values, confidence: Object.keys(values).length ? 0.9 : 0 });
    if (params.blocked || !this.available()) return localOnly();
    const known = await this.knownFor(params);
    if (!known) return localOnly();

    // 2) Campo único com opções → decisão (JEV)
    const single = pending.length === 1 ? optionChoices(pending[0], params.message, known) : null;
    if (single) {
      const f = pending[0];
      if (single.localId) {
        values[f.id] = optionValue(f, single.localId)!;
        return { values, confidence: 0.95 };
      }
      const r = await this.decide('extrair_campos', params, {
        task: 'extract_option',
        state: fitText('extrair_campos', [{ text: `Mensagem do cidadão: ${params.message}` }]),
        instructions: `Qual opção do campo "${f.label}" o cidadão informou?`,
        choices: single.choices,
      });
      const chosen = r?.choice ? optionValue(f, r.choice) : undefined;
      if (chosen !== undefined) values[f.id] = chosen;
      return r ? { values, confidence: clamp(r.confidence) } : localOnly();
    }

    // 3) Texto livre → LLM barato (o backend troca os dados pessoais por código)
    const numbered = new Map<string, Record<string, string>>();
    const fieldText = pending
      .map((f) => {
        const options = optionChoices(f, params.message, known);
        if (options?.localId) values[f.id] = optionValue(f, options.localId)!;
        if (options) numbered.set(f.id, options.choices);
        const opts = options ? ` opções=${Object.values(options.choices).join(', ')}` : '';
        return `${f.id} | ${f.label} | tipo=${f.type || 'text'}${opts}`;
      })
      .join('\n');
    const r = await this.complete('extrair_campos', params, {
      task: 'extract_fields',
      prompt: fitText('extrair_campos', [
        { text: params.currentQuestion ? `Pergunta atual: ${params.currentQuestion}` : '', optional: true },
        { text: `Serviço: ${params.serviceName}`, optional: true },
        { text: `Campos:\n${fieldText}` },
        { text: `Mensagem do cidadão: ${params.message}` },
      ]),
      system:
        'Extraia dados de uma mensagem para um formulário municipal. Responda só JSON: {"values":{"<fieldId>":valor},"description":"opcional","confidence":0-1}. Não invente; omita o que não estiver na mensagem.',
      maxTokens: 350,
    });
    const raw = r?.json?.values && typeof r.json.values === 'object' && !Array.isArray(r.json.values) ? r.json.values : {};
    const allowed = new Set(pending.map((f) => f.id));
    for (const [k, v] of Object.entries(raw)) {
      if (!allowed.has(k) || values[k] !== undefined) continue;
      if (Array.isArray(v)) {
        if (v.length && v.every((item) => typeof item === 'string')) values[k] = v as string[];
        continue;
      }
      if (!(typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) continue;
      // "opção 2" volta a ser a opção de verdade
      const field = pending.find((f) => f.id === k)!;
      const hit = Object.entries(numbered.get(k) || {}).find(([, label]) => /^opção \d+$/.test(label) && label === String(v).trim().toLowerCase());
      values[k] = hit ? optionValue(field, hit[0]) ?? v : v;
    }
    return {
      values,
      description: typeof r?.json?.description === 'string' && r.json.description.trim() ? r.json.description.trim() : undefined,
      confidence: r ? clamp(r.json?.confidence) : Object.keys(values).length ? 0.9 : 0,
    };
  }

  async extractCorrection(params: AiCallContext & { message: string; sessionContext: string; fields: Field[] }): Promise<CitizenAiCorrectionExtraction | null> {
    if (params.blocked) return null;
    const choices: Record<string, string> = { descricao: 'a descrição geral do pedido' };
    params.fields.slice(0, 200).forEach((f) => (choices[f.id] = f.label));
    const which = await this.decide('extrair_campos', params, {
      task: 'correction_field',
      state: fitText('extrair_campos', [
        { text: params.sessionContext ? `Contexto: ${params.sessionContext}` : '', optional: true },
        { text: `Mensagem do cidadão: ${params.message}` },
      ]),
      instructions: 'Qual informação o cidadão quer corrigir?',
      choices,
      minConfidence: 0.6,
    });
    if (!which?.choice) return which ? { confidence: 0 } : null;

    if (which.choice === 'descricao') {
      return { description: params.message.trim(), confidence: clamp(which.confidence) };
    }
    const field = params.fields.find((f) => f.id === which.choice);
    if (!field) return { confidence: 0 };
    const local = localValue(field, params.message);
    if (local) return { fieldId: field.id, value: local, confidence: clamp(which.confidence) };
    const options = optionChoices(field, params.message, (await this.knownFor(params)) || []);
    if (options?.localId) return { fieldId: field.id, value: optionValue(field, options.localId), confidence: clamp(which.confidence) };
    const message = { text: `Mensagem do cidadão: ${params.message}` };
    if (options) {
      const opt = await this.decide('extrair_campos', params, {
        task: 'correction_option',
        state: fitText('extrair_campos', [message]),
        instructions: `Qual o novo valor do campo "${field.label}"?`,
        choices: options.choices,
      });
      return { fieldId: field.id, value: opt?.choice ? optionValue(field, opt.choice) : undefined, confidence: clamp(opt?.confidence ?? which.confidence) };
    }
    const r = await this.complete('extrair_campos', params, {
      task: 'correction_value',
      prompt: fitText('extrair_campos', [{ text: `Campo: ${field.label} (tipo ${field.type || 'texto'})` }, message]),
      system: 'Diga qual é o novo valor do campo informado pelo cidadão. Responda só JSON: {"value":"...","confidence":0-1}. Se não houver valor, value vazio.',
      maxTokens: 120,
    });
    const value = typeof r?.json?.value === 'string' || typeof r?.json?.value === 'number' ? r.json.value : undefined;
    return { fieldId: field.id, value: value === '' ? undefined : value, confidence: clamp(r?.json?.confidence ?? which.confidence) };
  }

  async generateGuidance(params: AiCallContext & {
    message: string;
    recentMessages: string[];
    sessionContext: string;
    availableActions: Array<{ id: string; label: string; description?: string }>;
    serviceSearchSummary?: string;
  }): Promise<CitizenAiGuidance | null> {
    const actions = params.availableActions.map((a) => `${a.id} | ${a.label} | ${a.description || ''}`).join('\n');
    const r = await this.complete('bot_orientacao', params, {
      task: 'guidance',
      prompt: fitText('bot_orientacao', [
        { text: params.recentMessages.length ? `Mensagens anteriores: ${params.recentMessages.slice(-3).join(' | ')}` : '', optional: true },
        { text: params.serviceSearchSummary ? `Busca interna: ${params.serviceSearchSummary}` : '', optional: true },
        { text: `Etapa: ${params.sessionContext || 'triagem inicial'}`, optional: true },
        { text: `Ações permitidas:\n${actions}` },
        { text: `Mensagem do cidadão: ${params.message}` },
      ]),
      system:
        'Você é o DigiBot, assistente da prefeitura. Responda só JSON: {"message":"até 2 frases curtas, naturais e empáticas, em português","suggestedActionIds":["até 3 ids da lista"],"confidence":0-1}. Não invente serviços, prazos ou dados; conduza para a próxima ação.',
      maxTokens: 220,
    });
    if (!r?.json) return null;
    const valid = new Set(params.availableActions.map((a) => a.id));
    return {
      message: typeof r.json.message === 'string' ? r.json.message.trim().slice(0, 600) : '',
      suggestedActionIds: Array.isArray(r.json.suggestedActionIds) ? r.json.suggestedActionIds.filter((id: unknown) => typeof id === 'string' && valid.has(id)).slice(0, 3) : [],
      confidence: clamp(r.json.confidence),
    };
  }
}

export const citizenAiClient = new CitizenAiClient();
