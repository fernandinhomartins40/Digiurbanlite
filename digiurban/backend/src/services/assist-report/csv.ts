/** Planilha do relatório: só números agregados. Ponto e vírgula e vírgula decimal, como o Excel em português. */
import type { AssistReport } from './index';
import { formatNumber, MIN_TO_CONCLUDE, MIN_TO_SHOW, TOO_FEW, type Side, type Unit } from './rules';

/** Texto que começa como fórmula ganha um apóstrofo: o Excel mostra, não executa */
export function csvCell(value: unknown): string {
  const text = String(value ?? '');
  const safe = /^\s*[=+\-@＝＋－＠]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

const UNIT: Record<Unit, string> = { MS: 'minutos (mediana)', FIELDS: 'campos (mediana)', PER_100: 'para cada 100 decisões', PERCENT: '%' };
const decimal = (value: number, digits = 2) => value.toFixed(digits).replace('.', ',');

function sideCells(side: Side | null, unit: Unit): string[] {
  if (!side) return ['Não se aplica', '', ''];
  const value = side.value !== null ? decimal(unit === 'MS' ? side.value / 60_000 : side.value) : side.count ? `Não mostrado (menos de ${MIN_TO_SHOW})` : 'Sem medição';
  return [value, String(side.count), side.countText.replace(/^[\d.]+ /, '')];
}

const HEADER = [
  'Secretaria', 'Serviço', 'Período (dias)', 'Medida', 'Unidade',
  'Manual: valor', 'Manual: quantidade', 'Manual: o que foi contado',
  'Com ajuda: valor', 'Com ajuda: quantidade', 'Com ajuda: o que foi contado',
  'Conclusão', 'Meta',
];

export function reportToCsv(report: AssistReport): string {
  const lines: unknown[][] = [HEADER];
  for (const service of report.services) {
    for (const item of service.measures) {
      lines.push([
        service.departmentName, service.name, report.days, item.label, UNIT[item.unit],
        ...sideCells(item.manual, item.unit), ...sideCells(item.assisted, item.unit),
        item.conclusion, item.goal,
      ]);
    }
  }
  const { credits } = report;
  if (credits) {
    lines.push([
      'Todas', 'Todos os serviços', report.days, 'Créditos de IA por pedido preparado', 'créditos (média)', 'Não se aplica', '', '',
      credits.perPrepared === null ? 'Sem medição' : decimal(credits.perPrepared, 4), credits.prepared, credits.prepared === 1 ? 'pedido preparado' : 'pedidos preparados',
      credits.enough ? `Total de ${formatNumber(credits.total, 4)} créditos` : TOO_FEW, '',
    ]);
  }
  if (lines.length === 1) lines.push(['Nenhuma medição no período', '', report.days, ...Array(8).fill(''), `São necessários ${MIN_TO_CONCLUDE} de cada lado para concluir`, '']);
  return `\uFEFF${lines.map((line) => line.map(csvCell).join(';')).join('\r\n')}`;
}
