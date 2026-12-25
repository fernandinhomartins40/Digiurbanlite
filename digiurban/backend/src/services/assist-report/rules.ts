/**
 * Contas do relatório "Resultado do assistente" (docs/produto/PLANO-PEDIDO-PRONTO.md,
 * 8.3 e 8.4). Funções puras: recebem os eventos e devolvem só números agregados,
 * cada um com a quantidade que o sustenta.
 */

/** Abaixo disto, "ainda é pouco para concluir" */
export const MIN_TO_CONCLUDE = 30;
/** Abaixo disto o valor não sai: seria quase o tempo de uma pessoa só */
export const MIN_TO_SHOW = 5;
export const TOO_FEW = 'Ainda é pouco para concluir';

export interface MetricRow {
  serviceId: string | null;
  event: string;
  /** modo do serviço gravado na hora do evento */
  mode: string | null;
  durationMs: number | null;
  fieldsTyped: number | null;
  fieldsSuggested: number | null;
  fieldsCorrected: number | null;
}

export type Unit = 'MS' | 'FIELDS' | 'PER_100' | 'PERCENT';

export interface Side {
  /** null = sem medição ou escondido por ter poucas */
  value: number | null;
  text: string;
  /** quantidade que sustenta o valor */
  count: number;
  countText: string;
}

export interface Measure {
  key: string;
  label: string;
  unit: Unit;
  /** null = a medida não existe no modo Manual */
  manual: Side | null;
  assisted: Side;
  /** só com MIN_TO_CONCLUDE ou mais nos dois lados */
  enough: boolean;
  conclusion: string;
  /** null = igual, ou ainda não dá para dizer */
  better: boolean | null;
  goal: string | null;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export const formatNumber = (value: number, digits = 1): string => value.toLocaleString('pt-BR', { maximumFractionDigits: digits });

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min${seconds % 60 ? ` ${seconds % 60} s` : ''}`;
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

const FORMAT: Record<Unit, (value: number) => string> = {
  MS: formatDuration,
  FIELDS: (value) => `${formatNumber(value)} ${value >= 2 ? 'campos' : 'campo'}`,
  PER_100: (value) => `${formatNumber(value)} em cada 100`,
  PERCENT: (value) => `${formatNumber(value)}%`,
};

type Sample = { value: number | null; count: number };
type Numbers = (keyof MetricRow & ('durationMs' | 'fieldsTyped'));

const medianOf = (event: string, field: Numbers) => (rows: MetricRow[]): Sample => {
  const values = rows.filter((row) => row.event === event).map((row) => row[field]).filter((value): value is number => value !== null);
  return { value: median(values), count: values.length };
};

const share = (part: number, total: number) => (total ? (part / total) * 100 : null);

/** Pedidos de correção ou documento para cada 100 decisões medidas na mesma tela */
const returns = (rows: MetricRow[]): Sample => {
  const count = rows.filter((row) => row.event === 'STAFF_DECISION').length;
  return { value: share(rows.filter((row) => row.event === 'STAFF_ASKED_CITIZEN').length, count), count };
};

const REQUEST_EVENTS = ['CITIZEN_REQUEST_SENT', 'COUNTER_REQUEST_SENT'];

/** Do total de campos sugeridos, quantos seguiram sem mudança. A quantidade é a de pedidos com sugestão. */
const suggestions = (rows: MetricRow[]): Sample => {
  const sent = rows.filter((row) => REQUEST_EVENTS.includes(row.event) && (row.fieldsSuggested ?? 0) > 0 && row.fieldsCorrected !== null);
  const total = sent.reduce((sum, row) => sum + row.fieldsSuggested!, 0);
  const corrected = sent.reduce((sum, row) => sum + row.fieldsCorrected!, 0);
  return { value: share(total - corrected, total), count: sent.length };
};

const cards = (rows: MetricRow[]): Sample => {
  const accepted = rows.filter((row) => row.event === 'CARD_ACCEPTED').length;
  const count = accepted + rows.filter((row) => row.event === 'CARD_CORRECTED').length;
  return { value: share(accepted, count), count };
};

interface Definition {
  key: string;
  label: string;
  unit: Unit;
  /** o que foi contado: [um, vários] */
  noun: [string, string];
  higherIsBetter?: boolean;
  onlyAssisted?: boolean;
  goal?: string;
  sample: (rows: MetricRow[]) => Sample;
}

const REQUESTS: [string, string] = ['pedido', 'pedidos'];

const DEFINITIONS: Definition[] = [
  { key: 'citizenTime', label: 'Tempo do cidadão para preencher no portal', unit: 'MS', noun: REQUESTS, sample: medianOf('CITIZEN_REQUEST_SENT', 'durationMs') },
  { key: 'citizenTyped', label: 'Campos que o cidadão digitou no portal', unit: 'FIELDS', noun: REQUESTS, goal: 'Meta: 50% a menos', sample: medianOf('CITIZEN_REQUEST_SENT', 'fieldsTyped') },
  { key: 'counterTime', label: 'Tempo para preencher no balcão', unit: 'MS', noun: REQUESTS, sample: medianOf('COUNTER_REQUEST_SENT', 'durationMs') },
  { key: 'counterTyped', label: 'Campos digitados no balcão', unit: 'FIELDS', noun: REQUESTS, sample: medianOf('COUNTER_REQUEST_SENT', 'fieldsTyped') },
  { key: 'decisionTime', label: 'Tempo do servidor até decidir', unit: 'MS', noun: ['decisão', 'decisões'], goal: 'Meta: 40% a menos', sample: medianOf('STAFF_DECISION', 'durationMs') },
  { key: 'returns', label: 'Vezes em que o pedido voltou para o cidadão', unit: 'PER_100', noun: ['decisão', 'decisões'], sample: returns },
  { key: 'suggestions', label: 'Campos sugeridos que ficaram sem mudança', unit: 'PERCENT', noun: ['pedido com sugestão', 'pedidos com sugestão'], higherIsBetter: true, goal: 'Meta: pelo menos 80%', sample: suggestions },
  { key: 'cards', label: 'Conferências que o servidor aceitou', unit: 'PERCENT', noun: ['avaliação', 'avaliações'], higherIsBetter: true, onlyAssisted: true, goal: 'Meta: pelo menos 90% para usar o modo Pronto', sample: cards },
];

function sideOf(sample: Sample, { unit, noun }: Definition): Side {
  const { count } = sample;
  const countText = `${formatNumber(count)} ${noun[count === 1 ? 0 : 1]}`;
  if (!count || sample.value === null) return { value: null, text: 'Sem medição', count, countText };
  if (count < MIN_TO_SHOW) return { value: null, text: `Aparece com ${MIN_TO_SHOW} ou mais`, count, countText };
  return { value: sample.value, text: FORMAT[unit](sample.value), count, countText };
}

/** Diferença do modo com ajuda em relação ao Manual */
function compare(manual: number, assisted: number, { unit, higherIsBetter }: Definition): Pick<Measure, 'conclusion' | 'better'> {
  if (manual === assisted) return { conclusion: 'Igual ao Manual', better: null };
  const less = assisted < manual;
  const better = higherIsBetter ? !less : less;
  const side = less ? 'a menos' : 'a mais';
  // porcentagem com porcentagem se compara em pontos; sem base (zero), só a direção
  if (unit === 'PERCENT') {
    const points = Math.round(Math.abs(assisted - manual));
    return points ? { conclusion: `${points} ${points === 1 ? 'ponto' : 'pontos'} ${side} que no Manual`, better } : { conclusion: 'Quase igual ao Manual', better: null };
  }
  if (!manual) return { conclusion: 'Mais que no Manual, que era zero', better };
  const percent = Math.round((Math.abs(assisted - manual) / manual) * 100);
  return percent ? { conclusion: `${formatNumber(percent)}% ${side} que no Manual`, better } : { conclusion: 'Quase igual ao Manual', better: null };
}

function measureOf(definition: Definition, manualRows: MetricRow[], assistedRows: MetricRow[]): Measure | null {
  const { key, label, unit, onlyAssisted } = definition;
  const manual = onlyAssisted ? null : sideOf(definition.sample(manualRows), definition);
  const assisted = sideOf(definition.sample(assistedRows), definition);
  if (!assisted.count && !manual?.count) return null;
  const enough = assisted.count >= MIN_TO_CONCLUDE && (!manual || manual.count >= MIN_TO_CONCLUDE);
  const result = !enough
    ? { conclusion: TOO_FEW, better: null }
    : manual
      ? compare(manual.value!, assisted.value!, definition)
      : { conclusion: 'Já dá para concluir', better: null };
  return { key, label, unit, manual, assisted, enough, ...result, goal: definition.goal ?? null };
}

export interface ServiceMeasures {
  serviceId: string;
  /** pedidos enviados e medidos, por modo */
  sentManual: number;
  sentAssisted: number;
  measures: Measure[];
}

/** READY conta como "com ajuda": para quem preenche é igual a ASSISTED */
const isAssisted = (mode: string | null) => mode === 'ASSISTED' || mode === 'READY';

/** Nunca mistura serviços: comparar serviços diferentes enganaria */
export function measureServices(rows: MetricRow[]): { services: ServiceMeasures[]; withoutMode: number } {
  const groups = new Map<string, { manual: MetricRow[]; assisted: MetricRow[] }>();
  let withoutMode = 0;
  for (const row of rows) {
    if (!row.serviceId) continue;
    const assisted = isAssisted(row.mode);
    if (!assisted && row.mode !== 'MANUAL') {
      withoutMode += 1; // não se adivinha o modo de um evento antigo
      continue;
    }
    if (!groups.has(row.serviceId)) groups.set(row.serviceId, { manual: [], assisted: [] });
    groups.get(row.serviceId)![assisted ? 'assisted' : 'manual'].push(row);
  }
  const sent = (list: MetricRow[]) => list.filter((row) => REQUEST_EVENTS.includes(row.event)).length;
  const services = [...groups].map(([serviceId, { manual, assisted }]) => ({
    serviceId,
    sentManual: sent(manual),
    sentAssisted: sent(assisted),
    measures: DEFINITIONS.map((definition) => measureOf(definition, manual, assisted)).filter((item): item is Measure => item !== null),
  }));
  return { services: services.filter((item) => item.measures.length), withoutMode };
}

export interface CreditsView {
  /** créditos usados para ajudar a preencher e para resumir */
  total: number;
  filling: number;
  summary: number;
  /** pedidos com a conferência preparada no período */
  prepared: number;
  /** destes, com texto escrito pela IA */
  preparedWithAi: number;
  perPrepared: number | null;
  enough: boolean;
}

export function creditsView(input: { filling: number; summary: number; prepared: number; preparedWithAi: number }): CreditsView {
  const total = input.filling + input.summary;
  return { ...input, total, perPrepared: input.prepared ? total / input.prepared : null, enough: input.prepared >= MIN_TO_CONCLUDE };
}
