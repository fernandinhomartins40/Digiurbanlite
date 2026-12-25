/** Banco e provedores de mentira para os testes do portão da IA. Dados fictícios. */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste-com-mais-de-16';

export const TENANT = 'municipio-teste';
export const sent: Array<{ url: string; body: any; raw: string }> = [];
export const receipts: any[] = [];
export const charges: any[] = [];

export const state = {
  /** redactPii desligado de propósito: a coluna não pode mais valer */
  settings: { id: 'singleton', usdToBrl: 5, markup: 3, creditValueBrl: 0.01, minChargeCredits: 0.1, allowChinaHosted: true, redactPii: false, lowBalanceCredits: 0 } as any,
  creds: [] as any[],
  models: [] as any[],
  receiptFails: false,
  balance: 100,
  /** resposta de cada chamada, na ordem; a última se repete */
  replies: [] as Array<string | { status: number; body: any }>,
};

export function provider(name: string, baseUrl: string, dataRegion: string, tier = 'fast') {
  const { encryptSecret } = require('../../../src/services/ai-gateway/secrets');
  state.creds.push({ provider: name, baseUrl, dataRegion, zeroRetention: false, isEnabled: true, apiKeyEnc: encryptSecret(`chave-${name}`) });
  state.models.push({ id: `m-${name}`, provider: name, modelId: `modelo-${name}`, tier, isEnabled: true, inputPricePerMUsd: 0.1, outputPricePerMUsd: 0.1, calls: 0, failures: 0, avgLatencyMs: 0 });
}

export function reset() {
  sent.length = receipts.length = charges.length = state.creds.length = state.models.length = 0;
  state.receiptFails = false;
  state.balance = 100;
  state.replies = ['ok'];
  (global as any).fetch = async (url: string, init: any) => {
    const reply = state.replies[Math.min(sent.length, state.replies.length - 1)];
    sent.push({ url, body: JSON.parse(init.body), raw: init.body });
    if (typeof reply !== 'string') return { ok: false, status: reply.status, text: async () => JSON.stringify(reply.body) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: reply } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) };
  };
}

const wallet = () => ({ id: 'w', tenantId: TENANT, balance: state.balance, lowBalanceThreshold: 0 });
export const prisma: any = {
  aiProviderCredential: { upsert: async () => ({}), findMany: async () => state.creds },
  aiModelConfig: { upsert: async () => ({}), findMany: async ({ where }: any) => state.models.filter((m) => m.tier === where.tier), findUnique: async () => null, update: async () => ({}) },
  aiBillingSettings: {
    upsert: async ({ update }: any) => Object.assign(state.settings, update),
  },
  aiTenantWallet: { upsert: async () => wallet(), update: async () => wallet() },
  aiCreditLedger: { create: async ({ data }: any) => charges.push(data) },
  aiEgressReceipt: {
    create: async ({ data }: any) => {
      if (state.receiptFails) throw new Error('banco fora do ar');
      const row = { id: `r${receipts.length + 1}`, sentBefore: sent.length, ...data };
      receipts.push(row);
      return row;
    },
    update: async ({ where, data }: any) => Object.assign(receipts.find((r) => r.id === where.id), data),
  },
  $transaction: async (fn: any) => (typeof fn === 'function' ? fn(prisma) : Promise.all(fn)),
};
