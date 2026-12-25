/**
 * Relatório "Resultado do assistente": compara, serviço por serviço, os pedidos
 * feitos no modo Manual com os feitos com ajuda. Só leitura e só agregados: os
 * eventos não guardam pessoa, servidor nem pedido.
 */
import { prisma } from '../../lib/prisma';
import { buildProtocolScopeWhere, type ProtocolAccessActor } from '../protocol-access.service';
import { assistModeOf, type AssistMode } from '../readiness';
import { creditsView, measureServices, type CreditsView, type ServiceMeasures } from './rules';

export { reportToCsv } from './csv';

export const REPORT_DAYS = [30, 90, 180, 365] as const;
export const DEFAULT_REPORT_DAYS = 180;

export interface AssistReport {
  days: number;
  from: Date;
  services: Array<ServiceMeasures & { name: string; departmentName: string; currentMode: AssistMode }>;
  /** do município inteiro; null para quem não é administrador (mesma regra de "IA e créditos") */
  credits: CreditsView | null;
  /** medições sem o modo gravado, deixadas de fora */
  withoutMode: number;
}

/** Finalidades do gateway usadas no pedido assistido (o DigiBot tem outra origem e fica de fora) */
const FILLING_TASKS = ['entender_pedido', 'extrair_campos'];
const SUMMARY_TASK = 'resumir_pedido';

async function loadCredits(tenantId: string, from: Date): Promise<CreditsView> {
  // o período vai sempre até agora: `generatedAt` alcança todo cartão preparado ou refeito nele
  const prepared = { tenantId, generatedAt: { gte: from } };
  const [usage, count, withAi] = await Promise.all([
    prisma.aiCreditLedger.groupBy({
      by: ['task'],
      where: { tenantId, kind: 'USAGE', source: { in: ['citizen', 'admin'] }, task: { in: [...FILLING_TASKS, SUMMARY_TASK] }, createdAt: { gte: from } },
      _sum: { credits: true },
    }),
    prisma.protocolReadiness.count({ where: prepared }),
    prisma.protocolReadiness.count({ where: { ...prepared, usedAi: true } }),
  ]);
  // no extrato o consumo é negativo
  const spent = (match: (task: string | null) => boolean) =>
    usage.filter((row) => match(row.task)).reduce((sum, row) => sum + Math.abs(Number(row._sum.credits ?? 0)), 0);
  return creditsView({
    filling: spent((task) => task !== SUMMARY_TASK),
    summary: spent((task) => task === SUMMARY_TASK),
    prepared: count,
    preparedWithAi: withAi,
  });
}

export async function getAssistReport(tenantId: string, actor: ProtocolAccessActor, days: number, now = new Date()): Promise<AssistReport> {
  const from = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const isAdmin = actor.role === 'ADMIN' || actor.role === 'SUPER_ADMIN';
  // gerente e coordenador: só os serviços das próprias secretarias, como nos protocolos
  const services = await prisma.serviceSimplified.findMany({
    where: { tenantId, AND: buildProtocolScopeWhere(actor) },
    select: { id: true, name: true, assistMode: true, department: { select: { name: true } } },
  });
  const byId = new Map(services.map((service) => [service.id, service]));
  const [rows, credits] = await Promise.all([
    services.length
      ? prisma.assistMetricEvent.findMany({
          where: { tenantId, serviceId: { in: [...byId.keys()] }, createdAt: { gte: from } },
          select: { serviceId: true, event: true, mode: true, durationMs: true, fieldsTyped: true, fieldsSuggested: true, fieldsCorrected: true },
        })
      : [],
    isAdmin ? loadCredits(tenantId, from) : null,
  ]);
  const { services: measured, withoutMode } = measureServices(rows);
  return {
    days,
    from,
    services: measured
      .map((item) => {
        const service = byId.get(item.serviceId)!;
        return { ...item, name: service.name, departmentName: service.department?.name ?? '', currentMode: assistModeOf(service.assistMode) };
      })
      .sort((a, b) => b.sentManual + b.sentAssisted - (a.sentManual + a.sentAssisted) || a.name.localeCompare(b.name, 'pt-BR')),
    credits,
    withoutMode,
  };
}
