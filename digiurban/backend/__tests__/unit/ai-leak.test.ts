/**
 * Teste de vazamento do protetor de dados para IA. Sem banco, sem IA, só dados fictícios.
 * - Campo declarado: zero vazamento, sem teto.
 * - Texto livre: não pode piorar em relação a fixtures/ai-leak/baseline.json.
 * Relatório completo: npx tsx scripts/ai-leak-report.ts
 */
import { protect } from '../../src/services/ai-protection';
import { containsPiece, loadBaseline, loadCases, measureText, runCase, worseThan } from '../fixtures/ai-leak/harness';

const cases = loadCases();
const fieldCases = cases.filter((c) => c.group === 'campo');
const textCases = cases.filter((c) => c.group !== 'campo');

describe('casos do teste de vazamento', () => {
  it('têm id único e trechos que existem no texto', () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
    for (const c of textCases) {
      for (const piece of [...c.mustNotLeak, ...c.mustKeep]) {
        expect({ id: c.id, piece, found: containsPiece(c.text || '', piece) }).toEqual({ id: c.id, piece, found: true });
      }
    }
  });
});

describe('campos declarados: zero vazamento', () => {
  it.each(fieldCases.map((c) => [c.id, c.category, c] as const))('%s (%s)', (_id, _category, item) => {
    const { error, leaked, lost, reportLeaked } = runCase(protect, item);
    expect({ error, leaked, lost, reportLeaked }).toEqual({ error: undefined, leaked: [], lost: [], reportLeaked: [] });
  });
});

describe('texto livre: a taxa não pode piorar', () => {
  const results = textCases.map((c) => runCase(protect, c));

  it('o protetor não dá erro em texto comum', () => {
    expect(results.filter((r) => r.error).map((r) => `${r.item.id}: ${r.error}`)).toEqual([]);
  });

  it('o relatório de trocas nunca leva conteúdo', () => {
    expect(results.filter((r) => r.reportLeaked.length).map((r) => r.item.id)).toEqual([]);
  });

  it('fica dentro do teto gravado', () => {
    const baseline = loadBaseline();
    if (baseline.status !== 'MEDIDO') {
      throw new Error('Teto ainda não medido. Rode em digiurban/backend: npx tsx scripts/ai-leak-report.ts --gravar');
    }
    expect(worseThan(measureText(results), baseline.tetos)).toEqual([]);
  });
});
