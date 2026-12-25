/** Regras locais: o que sai do relato e o que cabe em cada campo. Dados fictícios. */

jest.mock('../../src/services/ai-gateway', () => ({}));

import { fitFieldValue, formFieldsOf, mergeSuggestions } from '../../src/services/assist/field-values';
import { findAddress, mentionsHome, suggestFromText, withoutPlaces } from '../../src/services/assist/text-suggestions';
import { isInText } from '../../src/services/assist/understand-ai';

const fieldsOf = (properties: any) => formFieldsOf({ type: 'object', properties });
const fit = (spec: any, value: unknown) => fitFieldValue(fieldsOf({ x: { title: 'Campo', ...spec } })[0], value);
const suggest = (properties: any, text: string, address?: unknown) =>
  Object.fromEntries(suggestFromText({ text, fields: fieldsOf(properties), address }).map((s) => [s.fieldId, s.value]));

it('confere tipo, opções, limites e formato', () => {
  expect(fit({ type: 'string', enum: ['Galhos Baixos', 'Outro'] }, 'galhos baixos')).toBe('Galhos Baixos');
  expect(fit({ type: 'string', enum: ['Galhos Baixos'] }, 'Caiu')).toBeNull();
  expect(fit({ type: 'integer', minimum: 1, maximum: 5 }, '3')).toBe(3);
  expect(fit({ type: 'integer', minimum: 1, maximum: 5 }, 9)).toBeNull();
  expect(fit({ type: 'integer' }, '2,5')).toBeNull();
  expect(fit({ type: 'string', format: 'date' }, '31/02/2027')).toBeNull();
  expect(fit({ type: 'string', format: 'date' }, '05/02/2027')).toBe('2027-02-05');
  expect(fit({ type: 'boolean' }, 'não')).toBe(false);
  expect(fit({ type: 'boolean' }, 'talvez')).toBeNull();
  expect(fit({ type: 'string', maxLength: 4 }, 'comprido')).toBeNull();
  expect(fit({ type: 'string', pattern: '^\\d{4}$' }, 'abcd')).toBeNull();
  expect(fit({ type: 'string', title: 'CPF do Titular' }, '111.222.333-44')).toBeNull();
  expect(fit({ type: 'string', title: 'CPF do Titular', maxLength: 11 }, '529.982.247-25')).toBe('52998224725');
  expect(fit({ type: 'array', items: { enum: ['a'] } }, 'a')).toBeNull();
});

it('formulário em lista (feito na tela) também funciona', () => {
  const [field] = formFieldsOf({ fields: [{ id: 'campo_1', type: 'select', label: 'Tipo', options: ['Poda', 'Corte'], required: true }] });
  expect(field).toMatchObject({ id: 'campo_1', title: 'Tipo', required: true });
  expect(fitFieldValue(field, 'poda')).toBe('Poda');
});

it('só usa a casa quando a pessoa fala da casa dela', () => {
  expect(mentionsHome('a árvore na frente da minha casa')).toBe(true);
  expect(mentionsHome('aqui em casa falta luz')).toBe(true);
  expect(mentionsHome('um buraco perto da minha casa')).toBe(false);
  expect(mentionsHome('na esquina da minha casa')).toBe(false);
  expect(mentionsHome('a casa do vizinho')).toBe(false);
  expect(mentionsHome('na frente da casa dela')).toBe(false);
  expect(mentionsHome('na frente da casa dela', true)).toBe(true);
});

it('acha o endereço escrito e não confunde com quantidade', () => {
  expect(findAddress('tem um buraco na rua das Flores 120')).toBe('rua das Flores 120');
  expect(findAddress('buraco na Av. Brasil, nº 1500, perto do posto')).toBe('Av. Brasil, nº 1500');
  expect(findAddress('poste apagado na Rua Santos Dumont')).toBe('Rua Santos Dumont');
  expect(findAddress('na minha rua tem 3 buracos')).toBeNull();
  expect(findAddress('a rua principal 3 postes apagados')).toBeNull();
  expect(withoutPlaces('quero podar a árvore na frente da minha casa')).toBe('quero podar a arvore');
});

it('lê opção, quantidade, motivo e data do relato', () => {
  const form = {
    tipo: { type: 'string', title: 'Tipo de Solicitação', enum: ['Poda', 'Supressão (Corte Total)'] },
    urgencia: { type: 'string', title: 'Urgência', enum: ['Alta', 'Baixa'] },
    quantidade: { type: 'integer', title: 'Quantidade de Árvores', minimum: 1 },
    data: { type: 'string', format: 'date', title: 'Data Preferida' },
    justificativa: { type: 'string', title: 'Justificativa', widget: 'textarea' },
  };
  expect(suggest(form, 'podar duas árvores altas até 10/03/2027 porque os galhos batem no telhado')).toEqual({
    tipo: 'Poda', quantidade: 2, data: '10/03/2027', justificativa: 'Os galhos batem no telhado',
  });
  expect(suggest(form, 'não quero poda')).toEqual({});
});

it('na dúvida não sugere: dois campos de lugar ou lugar que não é o do problema', () => {
  const casa = { logradouro: 'Rua A', numero: '1' };
  expect(suggest({ a: { type: 'string', title: 'Endereço do Problema' }, b: { type: 'string', title: 'Local da Ocorrência' } }, 'na minha casa', casa)).toEqual({});
  expect(suggest({ a: { type: 'string', title: 'Local do Evento' } }, 'na minha casa', casa)).toEqual({});
  expect(suggest({ a: { type: 'string', title: 'Endereço do Problema' } }, 'na minha casa', { cidade: 'Cidade Teste', uf: 'PR' })).toEqual({});
});

it('junta valores iguais e mantém os diferentes', () => {
  const fields = fieldsOf({ cnpj: { type: 'string', title: 'CNPJ' } });
  const item = (value: string, origin: any) => ({ fieldId: 'cnpj', value, origin, confidence: 'LOW' as const });
  const [same] = mergeSuggestions(fields, [item('11222333000181', 'TEXT'), item('11.222.333/0001-81', 'CARD')], new Set());
  expect(same).toMatchObject({ conflict: false, suggestions: [{ origin: 'CARD' }] });
});

it('texto que a pessoa não escreveu é recusado', () => {
  const [text, number] = fieldsOf({ motivo: { type: 'string', title: 'Motivo' }, qtd: { type: 'integer', title: 'Quantidade' } });
  const said = 'quero podar três árvores, os galhos batem no telhado';
  expect(isInText(text, 'os galhos batem no telhado', said, [])).toBe(true);
  expect(isInText(text, 'risco de acidente', said, [])).toBe(false);
  expect(isInText(text, said, said, [])).toBe(false);
  expect(isInText(number, 3, said, [])).toBe(true);
  expect(isInText(number, 7, said, [])).toBe(false);
});

it('texto longo e repetitivo não trava as regras', () => {
  const started = Date.now();
  for (const text of ['rua a '.repeat(166), 'Rua A '.repeat(166), 'perto da '.repeat(110), 'na frente da '.repeat(76), '1'.repeat(1000)]) {
    suggest({ a: { type: 'string', title: 'Endereço do Problema' } }, text);
  }
  expect(Date.now() - started).toBeLessThan(1000);
});
