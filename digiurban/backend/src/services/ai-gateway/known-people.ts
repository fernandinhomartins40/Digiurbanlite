/** Valores que o sistema já conhece e devem sumir do texto antes de ir para a IA. */
import { prisma } from '../../lib/prisma';
import { isAiBlockedArea, protectServiceData, type AreaInput, type KnownValue } from '../ai-protection';

export const CITIZEN_KNOWN_SELECT = {
  name: true, cpf: true, rg: true, email: true, phone: true, phoneSecondary: true, motherName: true, address: true,
} as const;

interface CitizenKnown {
  name: string;
  cpf: string;
  rg: string | null;
  email: string;
  phone: string | null;
  phoneSecondary: string | null;
  motherName: string | null;
  address: unknown;
}

export function knownList(items: Array<[unknown, KnownValue['kind']]>): KnownValue[] {
  return items
    .filter(([value]) => (typeof value === 'string' || typeof value === 'number') && String(value).trim())
    .map(([value, kind]) => ({ value: String(value).trim().slice(0, 500), kind }));
}

/** Cadastro do cidadão (o endereço é sempre { cep, logradouro, numero, ... }) */
export function citizenKnownValues(citizen: CitizenKnown): KnownValue[] {
  const address = (citizen.address && typeof citizen.address === 'object' ? citizen.address : {}) as Record<string, unknown>;
  return knownList([
    [citizen.name, 'PESSOA'], [citizen.motherName, 'PESSOA'], [citizen.cpf, 'CPF'], [citizen.rg, 'RG'], [citizen.email, 'EMAIL'],
    [citizen.phone, 'TEL'], [citizen.phoneSecondary, 'TEL'],
    [[address.logradouro, address.numero].filter(Boolean).join(', '), 'ENDERECO'], [address.cep, 'CEP'],
  ]);
}

/** Pedido citado: área dele e tudo o que se sabe de quem pediu. A permissão de ver é de quem chama. */
export async function protocolAiContext(where: { id: string } | { number: string }) {
  const protocol = await prisma.protocolSimplified.findFirst({
    where,
    select: {
      id: true, number: true, departmentId: true, assignedUserId: true, currentAssignedUserId: true, customData: true, moduleType: true,
      address: true, specificLocation: true,
      department: { select: { code: true, name: true } },
      service: { select: { name: true, moduleType: true, formSchema: true } },
      citizen: { select: { id: true, ...CITIZEN_KNOWN_SELECT } },
    },
  });
  if (!protocol) return null;
  const area: AreaInput = {
    departmentCode: protocol.department?.code,
    departmentName: protocol.department?.name,
    moduleType: protocol.moduleType || protocol.service?.moduleType,
    serviceName: protocol.service?.name,
    formSchema: protocol.service?.formSchema,
    formData: protocol.customData,
  };
  const family = await prisma.familyComposition.findMany({
    where: { status: 'ACTIVE', OR: [{ headId: protocol.citizen.id }, { memberId: protocol.citizen.id }] },
    select: { head: { select: { name: true } }, member: { select: { name: true } } },
    take: 40,
  });
  const known = [
    ...citizenKnownValues(protocol.citizen),
    ...knownList(family.flatMap((link) => [[link.head?.name, 'PESSOA'], [link.member?.name, 'PESSOA']] as Array<[unknown, KnownValue['kind']]>)),
    ...knownList([[protocol.address, 'ENDERECO'], [protocol.specificLocation, 'ENDERECO'], [protocol.number, 'PROTOCOLO']]),
    ...protectServiceData(protocol.service?.formSchema, protocol.customData as Record<string, unknown> | null).known.filter((item) => item.value.length <= 500),
  ];
  return { protocol, area, known };
}

/** Com várias áreas envolvidas, vale a bloqueada. */
export const strictestArea = (areas: AreaInput[]): AreaInput | undefined => areas.find((area) => isAiBlockedArea(area)) ?? areas[0];

/** O protetor aceita até 500 valores. */
export function uniqueKnown(items: KnownValue[], max = 480): KnownValue[] {
  const seen = new Map<string, KnownValue>();
  for (const item of items) seen.set(`${item.kind}|${item.value}`, item);
  return [...seen.values()].slice(0, max);
}
