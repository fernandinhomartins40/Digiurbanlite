/** Lê do banco tudo o que as regras precisam para conferir um pedido (só leitura). */

import type { ProtocolStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ACTIVE_PROTOCOL_STATUSES } from '../protocol-access.service';
import type { ReadinessInput, ReadinessReading } from './rules';
import type { AssistMode } from './types';

/** Modos em que o cartão existe. Qualquer outro valor vale como MANUAL. */
export const ASSISTED_MODES: AssistMode[] = ['ASSISTED', 'READY'];

export const assistModeOf = (value: unknown): AssistMode => (ASSISTED_MODES.includes(value as AssistMode) ? (value as AssistMode) : 'MANUAL');
export const isOpenProtocol = (status: ProtocolStatus) => ACTIVE_PROTOCOL_STATUSES.includes(status);

const PROTOCOL_SELECT = {
  id: true,
  number: true,
  status: true,
  description: true,
  customData: true,
  latitude: true,
  longitude: true,
  address: true,
  specificLocation: true,
  locationType: true,
  dueDate: true,
  currentStageId: true,
  citizenId: true,
  serviceId: true,
  citizen: {
    select: {
      name: true, cpf: true, rg: true, email: true, phone: true, phoneSecondary: true, motherName: true,
      address: true, birthDate: true, aiConsent: true,
    },
  },
  citizenLinks: { select: { linkedCitizen: { select: { name: true, cpf: true, birthDate: true } } } },
  department: { select: { code: true, name: true } },
  service: {
    select: {
      id: true, name: true, description: true, serviceType: true, moduleType: true, formSchema: true, assistMode: true,
      requiresDocuments: true, requiredDocuments: true, requiresSpecificLocation: true,
      department: { select: { code: true, name: true } },
    },
  },
  documentFiles: { select: { id: true, documentType: true, isRequired: true, status: true, fileName: true, fileUrl: true } },
  pendings: { select: { id: true, type: true, status: true, title: true, dueDate: true, blocksProgress: true, metadata: true } },
  stages: { select: { id: true, stageName: true, stageOrder: true, status: true, metadata: true } },
  dataFields: { select: { fieldKey: true, fieldLabel: true, fieldValue: true, status: true } },
  sla: { select: { expectedEndDate: true, isPaused: true } },
} as const;

async function readProtocol(protocolId: string) {
  return prisma.protocolSimplified.findFirst({ where: { id: protocolId }, select: PROTOCOL_SELECT });
}

export type ProtocolRow = NonNullable<Awaited<ReturnType<typeof readProtocol>>>;

export interface ReadinessSnapshot {
  row: ProtocolRow;
  mode: AssistMode;
  input: ReadinessInput;
}

export async function loadReadinessSnapshot(protocolId: string, now: Date): Promise<ReadinessSnapshot | null> {
  const row = await readProtocol(protocolId);
  if (!row) return null;
  const mode = assistModeOf(row.service.assistMode);

  // manual ou encerrado: ninguém vai usar o resto
  const useful = mode !== 'MANUAL' && isOpenProtocol(row.status);
  const documentIds = row.documentFiles.map((document) => document.id);
  const [readings, similarProtocols] = await Promise.all([
    useful && documentIds.length
      ? prisma.documentReading.findMany({
          where: { source: 'PROTOCOL_DOCUMENT', documentId: { in: documentIds } },
          select: { documentId: true, fileKey: true, status: true, detectedKind: true, nameMatch: true, cpfMatch: true, textQuality: true, lineCount: true },
        })
      : ([] as ReadinessReading[]),
    useful
      ? prisma.protocolSimplified.findMany({
          where: { citizenId: row.citizenId, serviceId: row.serviceId, id: { not: row.id }, status: { in: ACTIVE_PROTOCOL_STATUSES } },
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: { id: true, number: true, status: true },
        })
      : [],
  ]);

  return {
    row,
    mode,
    input: {
      now,
      protocol: row,
      service: row.service,
      citizen: { name: row.citizen.name, cpf: row.citizen.cpf },
      documents: row.documentFiles,
      readings,
      pendings: row.pendings,
      stages: row.stages,
      dataFields: row.dataFields,
      sla: row.sla,
      similarProtocols,
    },
  };
}
