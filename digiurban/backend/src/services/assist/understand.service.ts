/**
 * "O que você precisa?": do relato para o serviço e os campos sugeridos
 * (docs/produto/PLANO-PEDIDO-PRONTO.md, 5.1 e 5.3).
 *
 * As regras locais vêm sempre primeiro e bastam. A IA só entra com dúvida real,
 * autorização do CIDADÃO (no balcão também) e assunto permitido. Nada é gravado:
 * tudo volta como sugestão, com a origem, para a pessoa conferir. O relato não vai
 * para log nem banco.
 */

import { prisma } from '../../lib/prisma';
import { tryGetTenantContext } from '../../lib/tenant-context';
import { logAuditEvent } from '../../utils/audit-logger';
import { isAiBlockedArea, isSensitiveTopic, KnownValue } from '../ai-protection';
import type { AreaInput, EntityKind } from '../ai-protection';
import { containsPhrase, normalizeText } from '../apps/app-intelligence.service';
import { cardOptionsForService } from '../citizen-cards/citizen-cards.service';
import { searchServicesForBot } from '../digibot/digibot.service';
import { expandQuery, tokens, tokenSimilarity } from '../digibot/text-match';
import { isInformationOnly, meetsLevel } from '../service-access-level';
import { FormField, formFieldsOf, mergeSuggestions, SuggestedField } from './field-values';
import { suggestFromText, withoutPlaces } from './text-suggestions';
import type { FieldSuggestion } from './types';
import { AiAsk, askForFields, askWhichService } from './understand-ai';

export const MIN_TEXT = 3;
export const MAX_TEXT = 1000;
const MAX_OPTIONS = 3;
const MAX_AI_CHOICES = 8;
const MAX_PARTS = 3;
/** Nota da busca a partir da qual um resultado único dispensa pergunta */
const SURE = 0.75;

export class UnderstandError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
    this.name = 'UnderstandError';
  }
}

export interface UnderstandInput {
  text: string;
  /** serviço já escolhido pela pessoa: não procura outro */
  serviceId?: string;
  /** fichas escolhidas quando há mais de uma do mesmo tipo */
  cardIds?: string[];
  /** o que saiu de `read-document`, para juntar */
  documentSuggestions?: FieldSuggestion[];
  /** campos que a pessoa já preencheu: não recebem sugestão nem vão para a IA */
  filled?: string[];
}

export interface CardSummary {
  id: string;
  kind: string;
  label: string;
  needsConfirmation: boolean;
}

export interface UnderstoodService {
  id: string;
  name: string;
  description: string | null;
  department: { id: string; name: string } | null;
  /** false = modo MANUAL: só achou o serviço */
  assisted: boolean;
  fields: SuggestedField[];
  /** obrigatórios sem sugestão: é o que falta perguntar */
  missing: Array<{ fieldId: string; title: string }>;
  /** fichas que entraram nas sugestões (para registrar o uso depois do envio) */
  usedCards: CardSummary[];
  /** mais de uma ficha do mesmo tipo: a pessoa escolhe e chama de novo com `cardIds` */
  cardChoices: CardSummary[];
}

export interface UnderstandResult {
  /** null = há dúvida (ou nada encontrado): mostrar as opções */
  chosenServiceId: string | null;
  /** até três, o mais provável primeiro */
  services: UnderstoodService[];
  usedAi: boolean;
  message: string | null;
}

export type Channel = { kind: 'CITIZEN' } | { kind: 'STAFF'; userId: string };

const SERVICE_SELECT = {
  id: true, name: true, description: true, category: true, moduleType: true, serviceSubtype: true, minLevel: true, requiredTagId: true,
  formSchema: true, assistMode: true, department: { select: { id: true, name: true, code: true } },
} as const;

const loadServices = (serviceId?: string) => prisma.serviceSimplified.findMany({ where: { isActive: true, ...(serviceId ? { id: serviceId } : {}) }, select: SERVICE_SELECT });
type Service = Awaited<ReturnType<typeof loadServices>>[number];

const loadCitizen = (citizenId: string) =>
  prisma.citizen.findFirst({
    where: { id: citizenId, isActive: true },
    select: {
      id: true, name: true, cpf: true, rg: true, email: true, phone: true, phoneSecondary: true, motherName: true, address: true,
      birthDate: true, aiConsent: true, verificationStatus: true,
    },
  });
type Citizen = NonNullable<Awaited<ReturnType<typeof loadCitizen>>>;

/** Dado de criança ou adolescente nunca vai para IA externa (plano, 3.5) */
function isMinor(birthDate: Date | null): boolean {
  if (!birthDate) return false;
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - 18);
  return birthDate > limit;
}

/** Ativo, que abre pedido e que a pessoa pode pedir. No balcão, o servidor confere nível e etiqueta. */
async function allowedServices(citizen: Citizen, channel: Channel, serviceId?: string): Promise<Service[]> {
  const services = (await loadServices(serviceId)).filter((service) => !isInformationOnly(service.serviceSubtype));
  if (channel.kind === 'STAFF') return services;
  const tagIds = [...new Set(services.flatMap((service) => (service.requiredTagId ? [service.requiredTagId] : [])))];
  let refused = new Set<string>();
  if (tagIds.length) {
    const [tags, owned] = await Promise.all([
      prisma.citizenCategory.findMany({ where: { id: { in: tagIds }, active: true }, select: { id: true } }),
      prisma.citizenCategoryAssignment.findMany({ where: { citizenId: citizen.id, active: true, categoryId: { in: tagIds } }, select: { categoryId: true } }),
    ]);
    const has = new Set(owned.map((item) => item.categoryId));
    refused = new Set(tags.map((tag) => tag.id).filter((id) => !has.has(id)));
  }
  return services.filter((service) => meetsLevel(citizen.verificationStatus, service.minLevel) && !(service.requiredTagId && refused.has(service.requiredTagId)));
}

const areaOf = (service: Service): AreaInput => ({
  departmentCode: service.department?.code,
  departmentName: service.department?.name,
  moduleType: service.moduleType,
  serviceName: service.name,
  formSchema: service.formSchema,
});

type Found = Awaited<ReturnType<typeof searchServicesForBot<Service>>>;
const isSure = (results: Found): boolean => results.length === 1 && results[0].matchScore >= SURE;

/**
 * Busca tolerante do DigiBot. O endereço sai antes: "rua das Flores" atrapalha a
 * nota. Relato com várias frases é lido também frase a frase, porque cada
 * detalhe a mais ("os galhos batem no telhado") baixa a nota do texto inteiro.
 */
async function searchLocally(text: string, services: Service[], staff: boolean): Promise<{ found: Service[]; sure: boolean }> {
  const query = withoutPlaces(text, staff);
  let results = await searchServicesForBot(query, services, MAX_AI_CHOICES);
  if (isSure(results)) return { found: results, sure: true };
  if (!results.length) results = await searchServicesForBot(text, services, MAX_AI_CHOICES);

  const parts = text.split(/[,;!?\n]+|\.\s+/).map((part) => withoutPlaces(part, staff)).filter(Boolean);
  if (parts.length > 1) {
    const byPart: Found[] = [];
    for (const part of parts.slice(0, MAX_PARTS)) byPart.push(await searchServicesForBot(part, services, MAX_AI_CHOICES));
    const best = byPart.filter(isSure).map(([only]) => only);
    // só há certeza se nenhuma outra frase apontar para outro serviço
    const agreed = best.length > 0 && [results, ...byPart].every((list) => !list.length || list.some((item) => item.id === best[0].id)) && best.every((item) => item.id === best[0].id);
    if (agreed) return { found: [best[0]], sure: true };
    results = [...results, ...byPart.flat().sort((a, b) => b.matchScore - a.matchScore)];
  }
  if (results.length) return { found: [...new Map(results.map((item) => [item.id, item])).values()].slice(0, MAX_AI_CHOICES), sure: false };

  // nada claro: os que citam uma palavra do relato (ou sinônimo), sem aceitar palavra só parecida
  const words = expandQuery(query);
  const says = (value: string | null) => {
    const said = tokens(value || '');
    return Math.max(0, ...words.filter((word) => said.some((other) => tokenSimilarity(word.token, other) >= 0.85)).map((word) => word.weight));
  };
  const loose = services
    .map((service) => ({ service, score: says(service.name) * 2 + says(service.description) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_OPTIONS);
  return { found: loose.map((item) => item.service), sure: false };
}

/** O que o sistema já sabe da pessoa e da família: some do texto antes de sair */
async function knownValues(citizen: Citizen): Promise<KnownValue[]> {
  const links = await prisma.familyComposition.findMany({
    where: { status: 'ACTIVE', OR: [{ headId: citizen.id }, { memberId: citizen.id }] },
    select: { head: { select: { id: true, name: true } }, member: { select: { id: true, name: true } } },
  });
  const address = (citizen.address && typeof citizen.address === 'object' ? citizen.address : { logradouro: citizen.address }) as Record<string, unknown>;
  const street = address.logradouro ?? address.street;
  const number = address.numero ?? address.number;
  const items: Array<[unknown, EntityKind]> = [
    [citizen.name, 'PESSOA'], [citizen.motherName, 'PESSOA'], [citizen.cpf, 'CPF'], [citizen.rg, 'RG'], [citizen.email, 'EMAIL'],
    [citizen.phone, 'TEL'], [citizen.phoneSecondary, 'TEL'],
    [street && number ? `${street}, ${number}` : null, 'ENDERECO'], [street, 'ENDERECO'],
    [address.bairro ?? address.neighborhood, 'ENDERECO'], [address.cep ?? address.zipcode, 'CEP'],
    ...links.flatMap(({ head, member }) => [head, member].filter((person) => person.id !== citizen.id).map((person): [unknown, EntityKind] => [person.name, 'PESSOA'])),
  ];
  return items.flatMap(([value, kind]) => (value ? [{ value: String(value).slice(0, 500), kind }] : [])).slice(0, 200);
}

/** Denúncia que pode ser anônima: sem ficha, sem sugestão e sem IA */
const allowsAnonymous = (service: Service, fields: FormField[]): boolean =>
  [service.name, service.moduleType, ...fields.flatMap((field) => [field.id, field.title])].some((name) => containsPhrase(normalizeText(name), 'anonim'));

const isAssisted = (service: Service): boolean => service.assistMode === 'ASSISTED' || service.assistMode === 'READY';

async function cardsFor(citizen: Citizen, service: Service, channel: Channel, cardIds: string[]) {
  const usedCards: CardSummary[] = [];
  const cardChoices: CardSummary[] = [];
  const suggestions: FieldSuggestion[] = [];
  try {
    const { options } = await cardOptionsForService(citizen.id, service.id);
    for (const kind of new Set(options.map((option) => option.card.kind))) {
      const same = options.filter((option) => option.card.kind === kind);
      const picked = same.length === 1 ? same[0] : same.find((option) => cardIds.includes(option.card.id));
      const summary = ({ card }: (typeof same)[number]): CardSummary => ({ id: card.id, kind: card.kind, label: card.label, needsConfirmation: card.needsConfirmation });
      if (picked) {
        usedCards.push(summary(picked));
        suggestions.push(...picked.suggestions);
      }
      if (same.length > 1) cardChoices.push(...same.map(summary));
    }
    if (channel.kind === 'STAFF' && options.length) {
      // o servidor só abre a ficha durante o atendimento, e isso fica registrado
      await logAuditEvent({
        citizenId: citizen.id,
        userId: channel.userId,
        action: 'CITIZEN_CARD_OPENED',
        resource: 'CITIZEN_DATA_CARD',
        details: { cardIds: options.map((option) => option.card.id), serviceId: service.id, channel: 'BALCAO' },
        success: true,
      });
    }
  } catch (error) {
    console.error('[assist] fichas indisponíveis:', error instanceof Error ? error.name : 'erro');
    return { usedCards: [], cardChoices: [], suggestions: [] };
  }
  return { usedCards, cardChoices, suggestions };
}

interface Prepared {
  service: UnderstoodService;
  usedAi: boolean;
}

async function prepare(service: Service, input: UnderstandInput, citizen: Citizen, channel: Channel, chosen: boolean, ask: () => Promise<AiAsk | null>): Promise<Prepared> {
  const base: UnderstoodService = {
    id: service.id,
    name: service.name,
    description: service.description,
    department: service.department ? { id: service.department.id, name: service.department.name } : null,
    assisted: isAssisted(service),
    fields: [],
    missing: [],
    usedCards: [],
    cardChoices: [],
  };
  if (!base.assisted) return { service: base, usedAi: false };
  const fields = formFieldsOf(service.formSchema);
  const filled = new Set(input.filled || []);
  const missingFrom = (merged: SuggestedField[]) =>
    fields.filter((field) => field.required && !filled.has(field.id) && !merged.some((item) => item.fieldId === field.id)).map((field) => ({ fieldId: field.id, title: field.title }));
  if (allowsAnonymous(service, fields)) return { service: { ...base, missing: missingFrom([]) }, usedAi: false };

  // no balcão, a ficha só é aberta para o serviço já definido
  const cards = chosen || channel.kind === 'CITIZEN' ? await cardsFor(citizen, service, channel, input.cardIds || []) : { usedCards: [], cardChoices: [], suggestions: [] };
  const suggestions: FieldSuggestion[] = [
    ...cards.suggestions,
    ...(chosen ? input.documentSuggestions || [] : []).map((item) => ({ ...item, origin: 'DOCUMENT' as const })),
    ...suggestFromText({ text: input.text, fields, address: citizen.address, staff: channel.kind === 'STAFF' }),
  ];
  let merged = mergeSuggestions(fields, suggestions, filled);
  let usedAi = false;

  if (chosen && missingFrom(merged).length && !isAiBlockedArea(areaOf(service))) {
    const allowed = await ask();
    if (allowed) {
      const empty = fields.filter((field) => !filled.has(field.id) && !merged.some((item) => item.fieldId === field.id));
      const answers = await askForFields(allowed, service.formSchema, empty, areaOf(service));
      if (answers?.length) {
        usedAi = true;
        merged = mergeSuggestions(fields, [...suggestions, ...answers], filled);
      }
    }
  }
  return { service: { ...base, fields: merged, missing: missingFrom(merged), usedCards: cards.usedCards, cardChoices: cards.cardChoices }, usedAi };
}

export async function understandRequest(citizenId: string, input: UnderstandInput, channel: Channel): Promise<UnderstandResult> {
  // sem dono, o Prisma ignoraria o filtro
  const citizen = citizenId ? await loadCitizen(citizenId) : null;
  if (!citizen) throw new UnderstandError(404, 'Pessoa não encontrada ou com a conta desativada.');
  const text = input.text.trim();
  const services = await allowedServices(citizen, channel, input.serviceId);
  const byId = new Map(services.map((service) => [service.id, service]));

  let pending: Promise<AiAsk | null> | null = null;
  /** Tudo o que precisa valer para a IA ser usada. Na falha ao juntar os dados conhecidos, não usa. */
  const ask = () =>
    (pending ??= (async (): Promise<AiAsk | null> => {
      const context = tryGetTenantContext();
      if (citizen.aiConsent !== true || !context?.tenantId || context.isPlatform || isMinor(citizen.birthDate) || isSensitiveTopic(text)) return null;
      try {
        return { tenantId: context.tenantId, citizenId: citizen.id, source: channel.kind === 'STAFF' ? 'admin' : 'citizen', known: await knownValues(citizen), text };
      } catch (error) {
        console.error('[assist] dados conhecidos indisponíveis, sem IA:', error instanceof Error ? error.name : 'erro');
        return null;
      }
    })());

  let candidates: Service[];
  let chosenServiceId: string | null = null;
  let usedAi = false;
  if (input.serviceId) {
    candidates = services;
    if (!candidates.length) throw new UnderstandError(404, 'Este serviço não está disponível para este pedido.');
    chosenServiceId = candidates[0].id;
  } else {
    const { found, sure } = await searchLocally(text, services, channel.kind === 'STAFF');
    candidates = found.map((service) => byId.get(service.id)!);
    if (sure) chosenServiceId = candidates[0].id;
    // um serviço de área protegida entre os prováveis já indica o assunto
    else if (candidates.length && !candidates.some((service) => isAiBlockedArea(areaOf(service)))) {
      const allowed = await ask();
      const codes = new Set(candidates.map((service) => service.department?.code));
      const answer = allowed && (await askWhichService(allowed, candidates, codes.size === 1 ? [...codes][0] || undefined : undefined));
      if (answer) {
        usedAi = true;
        chosenServiceId = answer.chosenId;
        const place = (id: string) => (answer.order.includes(id) ? answer.order.indexOf(id) : answer.order.length);
        candidates = [...candidates].sort((a, b) => place(a.id) - place(b.id));
      }
    }
  }

  const prepared: Prepared[] = [];
  for (const service of candidates.slice(0, MAX_OPTIONS)) prepared.push(await prepare(service, input, citizen, channel, service.id === chosenServiceId, ask));
  return {
    chosenServiceId,
    services: prepared.map((item) => item.service),
    usedAi: usedAi || prepared.some((item) => item.usedAi),
    message: !prepared.length
      ? 'Não encontrei um serviço para isso. Escreva de outro jeito ou escolha na lista de serviços.'
      : chosenServiceId ? null : 'Encontrei estas opções. Escolha a que combina com o que você precisa.',
  };
}
