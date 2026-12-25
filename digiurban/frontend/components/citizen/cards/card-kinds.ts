/**
 * Fichas "Meus dados": tipos da API (/api/citizen/data-cards) e como cada dado
 * é mostrado e digitado. Usado na tela Meus dados, no pedido e no balcão.
 */

import { Building2, Car, Store } from 'lucide-react';

export type CardKind = 'IMOVEL' | 'VEICULO' | 'NEGOCIO';
export type CardData = Record<string, string | number>;

export interface CardUse {
  usedAt: string;
  serviceName: string | null;
  protocolNumber: string | null;
  channel: 'PORTAL' | 'BALCAO';
}

export interface CitizenCard {
  id: string;
  kind: CardKind;
  label: string;
  /** null = a ficha não abre; só dá para apagar */
  data: CardData | null;
  source: 'CITIZEN' | 'DOCUMENT' | 'STAFF';
  confirmedAt: string;
  needsConfirmation: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CardSuggestion {
  fieldId: string;
  value: string | number | boolean;
  origin: 'PROFILE' | 'CARD' | 'DOCUMENT' | 'TEXT';
  confidence: 'HIGH' | 'LOW';
}

/** Ficha que preenche algum campo do serviço */
export interface CardOption {
  card: CitizenCard;
  suggestions: CardSuggestion[];
}

/** Dados de um pedido que dá para guardar em ficha */
export interface CardDraft {
  kind: CardKind;
  label: string;
  data: CardData;
}

export interface CardField {
  key: string;
  label: string;
  type?: 'cep' | 'cnpj' | 'placa' | 'area';
  hint?: string;
  placeholder?: string;
  maxLength?: number;
}

interface KindInfo {
  title: string;
  /** "Guardar os dados {ofThis}" */
  ofThis: string;
  icon: React.ComponentType<{ className?: string }>;
  purpose: string;
  labelExample: string;
  fields: CardField[];
}

export const CARD_KINDS: CardKind[] = ['IMOVEL', 'VEICULO', 'NEGOCIO'];

export const CARD_KIND_INFO: Record<CardKind, KindInfo> = {
  IMOVEL: {
    title: 'Meu imóvel',
    ofThis: 'deste imóvel',
    icon: Building2,
    purpose: 'Ajuda em pedidos sobre casa, terreno e IPTU.',
    labelExample: 'Minha casa',
    fields: [
      { key: 'endereco', label: 'Endereço', placeholder: 'Rua e número', maxLength: 300 },
      { key: 'bairro', label: 'Bairro', maxLength: 120 },
      { key: 'cep', label: 'CEP', type: 'cep', placeholder: '00000-000' },
      { key: 'inscricaoImobiliaria', label: 'Inscrição imobiliária', hint: 'É o número do imóvel na prefeitura. Vem no carnê do IPTU.', maxLength: 40 },
      { key: 'areaTerreno', label: 'Área do terreno, em m²', type: 'area' },
      { key: 'areaConstruida', label: 'Área construída, em m²', type: 'area' },
    ],
  },
  VEICULO: {
    title: 'Meu veículo',
    ofThis: 'deste veículo',
    icon: Car,
    purpose: 'Ajuda em pedidos que perguntam a placa.',
    labelExample: 'Meu carro',
    fields: [
      { key: 'placa', label: 'Placa', type: 'placa', placeholder: 'ABC1D23', maxLength: 8 },
      { key: 'marcaModelo', label: 'Marca e modelo', maxLength: 80 },
    ],
  },
  NEGOCIO: {
    title: 'Meu negócio',
    ofThis: 'deste negócio',
    icon: Store,
    purpose: 'Ajuda em pedidos de alvará e outros da sua empresa.',
    labelExample: 'Minha loja',
    fields: [
      { key: 'cnpj', label: 'CNPJ', type: 'cnpj', placeholder: '00.000.000/0000-00', maxLength: 18 },
      { key: 'razaoSocial', label: 'Razão social', hint: 'O nome da empresa no CNPJ.', maxLength: 200 },
      { key: 'nomeFantasia', label: 'Nome fantasia', hint: 'O nome que os clientes conhecem.', maxLength: 200 },
      { key: 'ramo', label: 'O que o negócio faz', placeholder: 'Exemplo: padaria', maxLength: 120 },
      { key: 'endereco', label: 'Endereço do negócio', placeholder: 'Rua e número', maxLength: 300 },
    ],
  },
};

const compact = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Do jeito que a pessoa está acostumada a ver */
export function formatCardValue(field: CardField, value: string | number): string {
  const text = String(value);
  if (field.type === 'cep') return text.replace(/^(\d{5})-?(\d{3})$/, '$1-$2');
  // CNPJ pode ter letras (formato em uso desde julho de 2026)
  if (field.type === 'cnpj') return compact(text).replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, '$1.$2.$3/$4-$5');
  if (field.type === 'area' && typeof value === 'number') return value.toLocaleString('pt-BR', { maximumFractionDigits: 6 });
  return text;
}

/** Linhas preenchidas da ficha, na ordem do formulário */
export function cardLines(kind: CardKind, data: CardData | null): Array<{ label: string; value: string }> {
  if (!data) return [];
  return CARD_KIND_INFO[kind].fields
    .filter((field) => data[field.key] !== undefined && data[field.key] !== '')
    .map((field) => ({
      label: field.type === 'area' ? field.label.replace(', em m²', '') : field.label,
      value: field.type === 'area' ? `${formatCardValue(field, data[field.key])} m²` : formatCardValue(field, data[field.key]),
    }));
}

/** Uma linha para reconhecer a ficha numa lista */
export const cardSummary = (kind: CardKind, data: CardData | null) =>
  cardLines(kind, data).slice(0, 2).map((line) => line.value).join(' · ');

/** "1.250,50", "1250,5" ou "360 m²" → número; NaN se não for número */
function parseArea(text: string): number {
  const clean = text.replace(/\s|m²|m2/gi, '');
  if (clean.includes(',')) return Number(clean.replace(/\./g, '').replace(',', '.'));
  return Number(/^\d{1,3}(\.\d{3})+$/.test(clean) ? clean.replace(/\./g, '') : clean);
}

/** O que foi digitado → o que a API espera. Só confere o básico: a regra fica no servidor. */
export function cardDataFromForm(kind: CardKind, values: Record<string, string>): { data: CardData } | { error: string; fieldKey?: string } {
  const data: CardData = {};
  for (const field of CARD_KIND_INFO[kind].fields) {
    const typed = (values[field.key] || '').trim();
    if (!typed) continue;
    if (field.type === 'area') {
      const area = parseArea(typed);
      if (!(area > 0)) return { error: `${field.label}: escreva só o número. Exemplo: 250`, fieldKey: field.key };
      data[field.key] = area;
    } else if (field.type === 'cep') {
      data[field.key] = typed.replace(/\D/g, '');
    } else if (field.type === 'cnpj' || field.type === 'placa') {
      data[field.key] = compact(typed);
    } else {
      data[field.key] = typed;
    }
  }
  if (!Object.keys(data).length) return { error: 'Preencha pelo menos um dado.', fieldKey: CARD_KIND_INFO[kind].fields[0].key };
  return { data };
}

export const formatCardDate = (value: string) => new Date(value).toLocaleDateString('pt-BR');
