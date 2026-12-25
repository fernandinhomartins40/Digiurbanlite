/**
 * O que dá para tirar do relato da pessoa SEM IA (docs/produto/PLANO-PEDIDO-PRONTO.md, 5.1).
 * Regras puras: nada de banco, nada de log. Tudo sai para a pessoa conferir.
 */

import { normalizeText } from '../apps/app-intelligence.service';
import { tokens, tokenSimilarity } from '../digibot/text-match';
import { meaningOfTitle } from './document-suggestions';
import { acceptsSuggestion, FormField, isDateField, isNumberField, isPlainText, optionsOf } from './field-values';
import type { FieldSuggestion } from './types';

export interface TextSuggestionInput {
  text: string;
  fields: FormField[];
  /** endereço do cadastro, só usado quando a pessoa fala da própria casa */
  address?: unknown;
  /** relato escrito pelo servidor: "a casa dela" também é a casa da pessoa */
  staff?: boolean;
}

// ---------------------------------------------------------------- lugares no texto

const HOME = String.raw`(?:minha (?:casa|residencia|calcada|moradia)|meu (?:portao|quintal)|nossa casa|aqui em casa|frente (?:de|a) casa|onde (?:eu )?moro)`;
const HOME_BY_STAFF = String.raw`(?:casa (?:dela|dele|da pessoa|do cidadao|da cidada|do solicitante)|onde (?:ela|ele|a pessoa) mora)`;
/** "perto da minha casa" e "a rua da minha casa" não são o endereço dela */
const NOT_THERE = /\b(?:perto|proxim[oa]s?|longe|rua|esquina|quadra|bairro|vizinh[oa]s?|lado|quarteirao)(?: (?:da|de|a|ao|do|em|na|no))*$/;

/** A pessoa disse que é na casa dela? */
export function mentionsHome(text: string, staff = false): boolean {
  const words = normalizeText(text);
  const pattern = new RegExp(String.raw`\b(?:${HOME}${staff ? `|${HOME_BY_STAFF}` : ''})\b`, 'g');
  for (const match of words.matchAll(pattern)) if (!NOT_THERE.test(words.slice(0, match.index).trim())) return true;
  return false;
}

const STREET = String.raw`(?:rua|avenida|av\.?|travessa|alameda|rodovia|estrada|largo|pra[çc]a)`;
const WITH_NUMBER = new RegExp(String.raw`(?<![\p{L}\d])${STREET}\s+([^,;!?\n\d]{2,60}?)(\s*,\s*|\s+)(n[º°.o]*\s*|n[uú]mero\s+)?(\d{1,5})(?![\d/])(?:\s+(\p{L}+))?`, 'iu');
const NAME_ONLY = new RegExp(
  String.raw`(?<![\p{L}\d])(?:[Rr]ua|[Aa]venida|[Aa]v\.?|[Tt]ravessa|[Aa]lameda|[Rr]odovia|[Ee]strada|[Ll]argo|[Pp]ra[çc]a)\s+(?:(?:d[aeo]s?|e)\s+)?\p{Lu}[\p{L}\d]+(?:\s+(?:(?:d[aeo]s?|e)\s+)?\p{Lu}[\p{L}\d]+)*`,
  'u'
);
/** Palavras que mostram que a frase seguiu, e não que é nome de rua */
const NOT_A_NAME = new Set(
  ('tem com ha que esta estao ta foi ficou sao era onde aqui minha meu nossa toda cheia sem perto frente lado faz desde existe tinha ' + 'quero preciso caiu quebrou apagou').split(' ')
);

/** Endereço escrito no relato, do jeito que a pessoa escreveu */
export function findAddress(text: string): string | null {
  const match = WITH_NUMBER.exec(text);
  if (match) {
    const [whole, name, gap, mark, , after] = match;
    const words = normalizeText(name).split(' ');
    // "rua principal 3 postes": o número é dos postes
    const counts = !mark && !gap.includes(',') && after && /s$/i.test(after);
    if (words.length <= 6 && !counts && !words.some((word) => NOT_A_NAME.has(word))) {
      return (after ? whole.slice(0, whole.length - after.length) : whole).trim();
    }
  }
  return NAME_ONLY.exec(text)?.[0].trim() ?? null;
}

/** Relato sem o lugar: "rua das Flores" não diz nada sobre qual é o serviço */
export function withoutPlaces(text: string, staff = false): string {
  const address = findAddress(text);
  const rest = normalizeText(address ? text.replace(address, ' ') : text);
  const place = new RegExp(String.raw`\b(?:(?:bem|na|no|em|de|da|do|a|ao|frente|lado|dentro|atras|perto|proximo) )*(?:${HOME}${staff ? `|${HOME_BY_STAFF}` : ''})\b`, 'g');
  return rest.replace(place, ' ').replace(/\s+/g, ' ').trim();
}

/** "Rua das Flores, 120, casa 2, Centro" */
export function addressLineOf(address: any): string | null {
  if (!address || typeof address !== 'object') return typeof address === 'string' ? address.trim() || null : null;
  const street = String(address.logradouro || address.street || '').trim();
  if (!street) return null;
  return [street, address.numero || address.number, address.complemento || address.complement, address.bairro || address.neighborhood]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

const PLACE_TITLE = /^(?:qual )?(?:o )?(?:endereco|local|localizacao)\b/;
/** Lugar que não é o do problema: trabalho, evento, retirada, lugar que a pessoa ainda vai escolher... */
const OTHER_PLACE = new RegExp(
  String.raw`\b(?:embarque|eventos?|empresa|estabelecimento|comercial|trabalho|operacao|retirada|pretendid[oa]|desejad[oa]|preferencial|sugerid[oa]|solicitad[oa]|nov[oa]|escola|praca|feira|agencia|projeto|atua|percurso|agroindustria|propriedade|atualizad[oa]|terreno|lotes?|tombado|tanques|captacao|empreendimento|destino|origem|entrega|anterior|eletronico|email|site|correspondencia|responsavel|instituicao|entidade)\b`
);

export const isPlaceField = (field: FormField): boolean => {
  const title = normalizeText(field.title);
  return isPlainText(field.spec) && PLACE_TITLE.test(title) && !OTHER_PLACE.test(title);
};

// ---------------------------------------------------------------- palavras

/** "podar" = "poda"; "cortar" = "corte" */
function sameWord(a: string, b: string): boolean {
  if (a === b || tokenSimilarity(a, b) >= 0.85) return true;
  const verb = /[aei]r$/;
  if (a.length < 5 || !verb.test(a) || verb.test(b)) return false;
  return b.length >= 4 && a.replace(verb, '') === b.replace(/[aeo]$/, '');
}

/** Antes da palavra, mudam o sentido dela: "não é poda", "na frente da praça" */
const TURNS_AROUND = new Set(['nao', 'sem', 'nunca', 'nem', 'frente', 'perto', 'lado', 'proximo', 'proxima', 'atras', 'longe']);
const REACH = 4;

const saidIn = (words: string[], token: string): boolean =>
  words.some((word, index) => sameWord(word, token) && !words.slice(Math.max(0, index - REACH), index).some((before) => TURNS_AROUND.has(before)));

/** "árvore alta" não é "urgência alta": estas só valem com o assunto do campo no texto */
const VAGUE = new Set('alta alto media medio baixa baixo grande pequeno pequena novo nova normal leve grave bom ruim urgente total parcial'.split(' '));
const NOT_A_CHOICE = new Set(['sim', 'nao', 'outro', 'outra', 'outros', 'outras', 'nenhum', 'nenhuma', 'nao sei', 'nao se aplica']);

function chosenOption(field: FormField, words: string[]) {
  const found = optionsOf(field.spec).flatMap((option) => {
    if (NOT_A_CHOICE.has(normalizeText(option.label))) return [];
    const parts = tokens(option.label);
    if (!parts.length || !parts.every((part) => saidIn(words, part))) return [];
    if (parts.every((part) => VAGUE.has(part)) && !tokens(field.title).some((part) => saidIn(words, part))) return [];
    return [{ option, size: parts.length }];
  });
  // "Poda" e "Poda de raiz": fica a mais completa. Duas do mesmo tamanho = dúvida
  const longest = Math.max(0, ...found.map((item) => item.size));
  const best = found.filter((item) => item.size === longest);
  return best.length === 1 ? best[0].option : null;
}

const NUMBER_WORDS: Record<string, number> = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const COUNT_TITLE = /^(?:quantidade|numero de|quantos|quantas|total de)\b/;

/** "Quantidade de árvores" + "podar duas árvores" → 2 */
function countIn(field: FormField, words: string[]): number | null {
  if (!COUNT_TITLE.test(normalizeText(field.title))) return null;
  const nouns = tokens(field.title).filter((word) => !['quantidade', 'numero', 'quantos', 'quantas', 'total', 'aproximada', 'aproximado', 'estimada', 'estimado'].includes(word));
  const found = new Set<number>();
  words.forEach((word, index) => {
    const number = /^\d{1,4}$/.test(word) ? Number(word) : NUMBER_WORDS[word];
    // "uma árvore" costuma ser só o artigo
    if (number === undefined || word === 'um' || word === 'uma') return;
    if (words[index + 1] && nouns.some((noun) => sameWord(words[index + 1], noun))) found.add(number);
  });
  return found.size === 1 ? [...found][0] : null;
}

const DESCRIPTION = /^(?:descricao|descreva|relato|conte)\b/;
const DESCRIPTION_OF = new Set(
  'descricao descreva relato conte detalhada detalhado completa opcional problema situacao ocorrencia pedido solicitacao necessidade servico fatos ocorrido irregularidade reclamacao atual aconteceu'.split(' ')
);

/** Campo que pede justamente o relato: "Descrição", "Descrição do Problema" */
export const isDescriptionField = (field: FormField): boolean => {
  const title = normalizeText(field.title);
  return isPlainText(field.spec) && DESCRIPTION.test(title) && tokens(title).every((word) => DESCRIPTION_OF.has(word));
};

const REASON_TITLE = /^(?:motivo|justificativa)\b/;
const REASON = /(?<![\p{L}])(?:porque|pois|por causa d[aeo]s?|devido (?:a|à|ao|às|aos)|j[aá] que)\s+([^.!?\n]{8,})/iu;

/** Só serve se houver um campo assim; com dois não há como saber qual */
const only = <T>(list: T[]): T | null => (list.length === 1 ? list[0] : null);

export function suggestFromText(input: TextSuggestionInput): FieldSuggestion[] {
  const { text, fields } = input;
  const suggestions: FieldSuggestion[] = [];
  const add = (field: FormField | null, value: FieldSuggestion['value'] | null | undefined, origin: FieldSuggestion['origin'] = 'TEXT') => {
    if (field && value !== null && value !== undefined && value !== '') suggestions.push({ fieldId: field.id, value, origin, confidence: 'LOW' });
  };
  const words = withoutPlaces(text, input.staff).split(' ').filter(Boolean);

  const place = only(fields.filter(isPlaceField));
  if (mentionsHome(text, input.staff)) add(place, addressLineOf(input.address), 'PROFILE');
  add(place, findAddress(text));

  for (const field of fields) {
    if (!acceptsSuggestion(field.spec)) continue;
    if (optionsOf(field.spec).length) add(field, chosenOption(field, words)?.value);
    else if (isNumberField(field.spec)) add(field, countIn(field, words));
  }

  const dates = [...new Set(text.match(/(?<!\d)\d{1,2}\/\d{1,2}\/\d{4}(?!\d)/g) || [])];
  add(only(fields.filter((field) => isDateField(field.spec) && !/nascimento/.test(normalizeText(field.title)))), only(dates));

  const documents: Array<[RegExp, (field: FormField) => boolean]> = [
    [/(?<![A-Za-z\d])[A-Za-z]{3}[ -]?\d[A-Za-z\d]\d{2}(?![A-Za-z\d])/g, (field) => /^placa(?: do| da)?(?: veiculo| carro| moto)?$/.test(normalizeText(field.title))],
    [/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, (field) => isOwn(field, 'cnpj')],
    [/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, (field) => isOwn(field, 'cpf')],
  ];
  for (const [pattern, fits] of documents) {
    add(only(fields.filter((field) => isPlainText(field.spec) && fits(field))), only([...new Set(text.match(pattern) || [])]));
  }

  const reason = REASON.exec(text)?.[1].trim();
  if (reason) add(only(fields.filter((field) => isPlainText(field.spec) && REASON_TITLE.test(normalizeText(field.title)))), reason[0].toUpperCase() + reason.slice(1));
  add(only(fields.filter(isDescriptionField)), text.trim());
  return suggestions;
}

/** Documento de quem pede, e não "do responsável" */
function isOwn(field: FormField, key: 'cpf' | 'cnpj'): boolean {
  const meaning = meaningOfTitle(field.title);
  return meaning?.key === key && !meaning.subject;
}
