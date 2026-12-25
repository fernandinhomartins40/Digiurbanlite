/**
 * Relatório do teste de vazamento, por tipo: vazou, protegido, trocado sem precisar.
 *   npx tsx scripts/ai-leak-report.ts            mostra
 *   npx tsx scripts/ai-leak-report.ts --gravar   grava o teto (recusa se alguma taxa piorou)
 * Sem banco e sem IA; os casos são fictícios.
 */
import * as fs from 'fs';
import { protect } from '../src/services/ai-protection';
import {
  BASELINE_PATH,
  CaseResult,
  loadBaseline,
  loadCases,
  measureText,
  runCase,
  totals,
  worseThan,
} from '../__tests__/fixtures/ai-leak/harness';

const pct = (part: number, all: number) => (all ? `${((part / all) * 100).toFixed(1)}%` : '-');

function table(results: CaseResult[], keyOf: (r: CaseResult) => string) {
  const groups = new Map<string, CaseResult[]>();
  for (const r of results) groups.set(keyOf(r), [...(groups.get(keyOf(r)) || []), r]);
  console.table(
    Object.fromEntries(
      [...groups].map(([key, items]) => {
        const t = totals(items);
        return [
          key,
          {
            casos: t.casos,
            'trechos a proteger': t.trechos,
            vazou: t.vazaram,
            protegido: items.filter((r) => !r.error).reduce((n, r) => n + r.item.mustNotLeak.length - r.leaked.length, 0),
            'taxa de vazamento': pct(t.vazaram, t.trechos),
            'trocado sem precisar': `${t.perdidos} de ${t.devemFicar}`,
            erros: t.erros,
          },
        ];
      })
    )
  );
}

const results = loadCases().map((c) => runCase(protect, c));
const text = results.filter((r) => r.item.group !== 'campo');

console.log('\nPor grupo');
table(results, (r) => r.item.group);
console.log('\nPor tipo');
table(results, (r) => `${r.item.group} / ${r.item.category}`);

const t = totals(text);
console.log(`\nTexto livre: ${t.vazaram} de ${t.trechos} trechos vazaram (${pct(t.vazaram, t.trechos)}), em ${t.casosComVazamento} de ${t.casos} casos.`);

console.log('\nCasos com problema');
for (const r of results) {
  if (r.error) console.log(`  ${r.item.id} ERRO ${r.error}`);
  if (r.leaked.length) console.log(`  ${r.item.id} VAZOU ${JSON.stringify(r.leaked)}`);
  if (r.reportLeaked.length) console.log(`  ${r.item.id} VAZOU NO RELATÓRIO ${JSON.stringify(r.reportLeaked)}`);
  if (r.lost.length) console.log(`  ${r.item.id} TROCOU SEM PRECISAR ${JSON.stringify(r.lost)}`);
}

if (process.argv.includes('--gravar')) {
  const current = measureText(results);
  const before = loadBaseline();
  const worse = before.status === 'MEDIDO' ? worseThan(current, before.tetos) : [];
  const errors = results.filter((r) => r.error).length;
  if (errors || worse.length) {
    console.error(`\nTeto NÃO gravado: ${[errors ? `${errors} caso(s) com erro` : '', ...worse].filter(Boolean).join('; ')}`);
    process.exitCode = 1;
  } else {
    fs.writeFileSync(
      BASELINE_PATH,
      `${JSON.stringify({ status: 'MEDIDO', medidoEm: new Date().toISOString().slice(0, 10), tetos: current }, null, 2)}\n`
    );
    console.log('\nTeto gravado.');
  }
}
