/**
 * Chave e modelos cadastrados no painel (Super-admin › Chaves de API), para a
 * avaliação de qualidade. SÓ LÊ duas tabelas da plataforma: não liga, não grava
 * estatística e não cobra município. A chave fica na memória e nunca vai para a tela.
 */
import type { Model } from './eval-core';

export interface PanelProvider {
  models: Model[];
  apiKey: string;
}

/** Recado para quem está no terminal; qualquer outro erro sai só com o nome */
export class PanelError extends Error {}

interface Credential { provider: string; baseUrl: string; dataRegion: string; isEnabled: boolean; apiKeyEnc: string | null }
interface ModelRow { provider: string; modelId: string; tier: string; inputPricePerMUsd: number; outputPricePerMUsd: number }

export interface PanelDeps {
  credentials: () => Promise<Credential[]>;
  models: (provider: string) => Promise<ModelRow[]>;
  decrypt: (stored: string) => string;
  isChinaHosted: (credential: Credential) => boolean;
}

export async function choosePanelProvider(deps: PanelDeps, wantedProvider?: string, wantedModel?: string): Promise<PanelProvider> {
  // o JEV só decide: não escreve texto
  const all = (await deps.credentials()).filter((item) => item.provider !== 'jev');
  const usable = all.filter((item) => item.isEnabled && item.apiKeyEnc && !deps.isChinaHosted(item));
  let credential: Credential | undefined;
  if (wantedProvider) {
    credential = all.find((item) => item.provider === wantedProvider);
    if (!credential?.apiKeyEnc) throw new PanelError(`Não há chave de "${wantedProvider}" no painel. Cadastre em Super-admin › Chaves de API.`);
    if (!credential.isEnabled) throw new PanelError(`O provedor "${wantedProvider}" está desligado no painel. Ligue em Super-admin › Chaves de API.`);
    if (deps.isChinaHosted(credential)) throw new PanelError(`O provedor "${wantedProvider}" processa os dados na China e não é usado pelos municípios. Escolha outro.`);
  } else {
    if (!usable.length) throw new PanelError('Nenhuma chave de IA que escreva texto está cadastrada e ligada no painel. Cadastre em Super-admin › Chaves de API.');
    if (usable.length > 1) throw new PanelError(`Há mais de um provedor ligado no painel. Escolha um com --provedor: ${usable.map((item) => item.provider).join(', ')}.`);
    credential = usable[0];
  }
  const { provider, baseUrl } = credential;
  const models = (await deps.models(provider)).filter((item) => item.tier !== 'decision' && (!wantedModel || item.modelId === wantedModel));
  if (!models.length) throw new PanelError(wantedModel ? `O modelo "${wantedModel}" não está ligado no painel para "${provider}".` : `Nenhum modelo de "${provider}" está ligado no painel.`);
  // sem preço o teto de gasto não teria como funcionar
  const unpriced = models.find((item) => !(item.inputPricePerMUsd > 0) || !(item.outputPricePerMUsd >= 0));
  if (unpriced) throw new PanelError(`O modelo "${unpriced.modelId}" está sem preço no painel. Informe o preço para o teto de gasto funcionar.`);
  let apiKey: string;
  try {
    apiKey = deps.decrypt(credential.apiKeyEnc!).trim();
  } catch {
    throw new PanelError('A chave do painel não pôde ser lida. Rode com o mesmo JWT_SECRET (ou AI_KEYS_ENCRYPTION_KEY) do servidor.');
  }
  if (!apiKey) throw new PanelError(`A chave de "${provider}" no painel está vazia.`);
  return { apiKey, models: models.map(({ modelId, inputPricePerMUsd, outputPricePerMUsd }) => ({ provider, baseUrl, modelId, inputPricePerMUsd, outputPricePerMUsd })) };
}

export async function loadPanelProvider(wantedProvider?: string, wantedModel?: string): Promise<PanelProvider> {
  if (!process.env.DATABASE_URL) throw new PanelError('Para usar a chave do painel é preciso DATABASE_URL (rode no servidor do sistema).');
  // carregados só aqui: sem a opção, a avaliação não abre o banco
  const [{ PrismaClient }, { decryptSecret }, { isChinaHosted }] = await Promise.all([
    import('@prisma/client'),
    import('../../src/services/ai-gateway/secrets'),
    import('../../src/services/ai-gateway/gateway'),
  ]);
  const db = new PrismaClient({ log: [], errorFormat: 'minimal' });
  try {
    return await choosePanelProvider({
      credentials: async () => db.aiProviderCredential.findMany({ select: { provider: true, baseUrl: true, dataRegion: true, isEnabled: true, apiKeyEnc: true }, orderBy: { provider: 'asc' } }),
      models: async (provider) => db.aiModelConfig.findMany({ where: { provider, isEnabled: true }, orderBy: { inputPricePerMUsd: 'asc' } }),
      decrypt: decryptSecret,
      isChinaHosted,
    }, wantedProvider, wantedModel);
  } catch (error) {
    if (error instanceof PanelError) throw error;
    throw new PanelError('Não foi possível ler o painel no banco. Confira DATABASE_URL e se o banco está no ar.');
  } finally {
    await db.$disconnect();
  }
}
