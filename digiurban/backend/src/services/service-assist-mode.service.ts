/**
 * Modo de ajuda de cada serviço (docs/produto/PLANO-PEDIDO-PRONTO.md, seção 6.3):
 * MANUAL (padrão), ASSISTED ou READY. Só muda quando o administrador escolhe:
 * se a regra de READY deixar de valer depois, nada é trocado sozinho.
 */
import { prisma } from '../lib/prisma';
import { isAiBlockedArea } from './ai-protection';
import { assistModeOf, checkReadyMode, type AssistMode, type ReadyModeCheck } from './readiness';

export const ASSIST_MODES = ['MANUAL', 'ASSISTED', 'READY'] as const satisfies readonly AssistMode[];

export interface AssistModeView {
  mode: AssistMode;
  /** a regra para "Pronto", com o que falta */
  ready: ReadyModeCheck;
  /** nada deste serviço vai para IA externa; o resto da ajuda funciona */
  aiBlocked: boolean;
}

export class AssistModeError extends Error {
  constructor(message: string, readonly status: number, readonly ready?: ReadyModeCheck) {
    super(message);
  }
}

async function findService(tenantId: string, id: string) {
  const service = await prisma.serviceSimplified.findFirst({
    where: { id, tenantId },
    select: { id: true, name: true, assistMode: true, moduleType: true, formSchema: true, department: { select: { code: true, name: true } } },
  });
  if (!service) throw new AssistModeError('Serviço não encontrado.', 404);
  return service;
}

function viewOf(service: Awaited<ReturnType<typeof findService>>, mode: AssistMode, ready: ReadyModeCheck): AssistModeView {
  return {
    mode,
    ready,
    aiBlocked: isAiBlockedArea({
      departmentCode: service.department?.code,
      departmentName: service.department?.name,
      moduleType: service.moduleType,
      serviceName: service.name,
      formSchema: service.formSchema,
    }),
  };
}

export async function getAssistMode(tenantId: string, serviceId: string): Promise<AssistModeView> {
  const service = await findService(tenantId, serviceId);
  return viewOf(service, assistModeOf(service.assistMode), await checkReadyMode(service.id));
}

/** `from` igual ao modo pedido = nada mudou */
export async function setAssistMode(tenantId: string, serviceId: string, mode: AssistMode): Promise<{ from: AssistMode; view: AssistModeView }> {
  const service = await findService(tenantId, serviceId);
  const from = assistModeOf(service.assistMode);
  const ready = await checkReadyMode(service.id);
  if (from !== mode) {
    if (mode === 'READY' && !ready.allowed) throw new AssistModeError(`Ainda não dá para usar "Pronto". ${ready.message}`, 409, ready);
    // confere o modo lido: duas trocas ao mesmo tempo não se atropelam
    const { count } = await prisma.serviceSimplified.updateMany({
      where: { id: service.id, tenantId, assistMode: service.assistMode },
      data: { assistMode: mode },
    });
    if (!count) throw new AssistModeError('Outra pessoa acabou de mudar este serviço. Abra de novo e confira.', 409);
  }
  return { from, view: viewOf(service, mode, ready) };
}
