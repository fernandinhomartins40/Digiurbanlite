/**
 * Direitos do titular (LGPD art. 18) pelo próprio portal:
 *  - baixar uma cópia dos meus dados;
 *  - excluir a minha conta.
 *
 * Na exclusão ficam só o nome, o CPF e os pedidos já feitos — a prefeitura
 * precisa guardar o registro do atendimento (LGPD art. 16, I: obrigação
 * legal). Todo o resto é apagado: contato, endereço, nascimento, documentos
 * pessoais, fichas de imóvel/veículo/negócio, biometria, família, conversas que não viraram pedido, avisos,
 * celulares com o app e o acesso ao portal. Dependentes sem conta própria
 * cadastrados pela pessoa saem junto (ownedDependentIds).
 */

import * as fs from 'fs';
import * as path from 'path';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { runAsPlatform } from '../lib/tenant-context';
import { BCRYPT_ROUNDS } from '../config/security';
import { exportCards } from './citizen-cards/citizen-cards.service';
import { unreadableFields } from './citizen-field-crypto/fields';
import facePlatformClientService from './face-platform-client.service';
import { cancelProtocolByCitizen } from './protocol-status-wrapper.service';

const OPEN_STATUSES = ['VINCULADO', 'PROGRESSO', 'PENDENCIA', 'ATUALIZACAO'];

const PERSONAL_DOCUMENT_WHERE = {
  AND: [{ OR: [{ sourceType: null }, { sourceType: 'UPLOAD' }] }, { NOT: { documentType: { startsWith: 'Protocolo:' } } }],
};

/** Cópia dos dados do cidadão, em linguagem de gente (sem senha, sem dados de terceiros além do nome) */
export async function exportCitizenData(citizenId: string) {
  const citizen = await prisma.citizen.findUnique({ where: { id: citizenId } });
  if (!citizen) return null;

  const [protocols, documents, familyAsHead, familyAsMember, tags, face, preferences, devices, cards] = await Promise.all([
    prisma.protocolSimplified.findMany({
      where: { citizenId },
      orderBy: { createdAt: 'desc' },
      select: { number: true, status: true, createdAt: true, concludedAt: true, customData: true, service: { select: { name: true } } },
    }),
    prisma.citizenDocument.findMany({
      where: { citizenId },
      orderBy: { uploadedAt: 'desc' },
      select: { documentType: true, fileName: true, status: true, uploadedAt: true, reviewedAt: true, rejectionReason: true },
    }),
    prisma.familyComposition.findMany({
      where: { headId: citizenId },
      select: { relationship: true, isDependent: true, status: true, member: { select: { name: true } } },
    }),
    prisma.familyComposition.findMany({
      where: { memberId: citizenId },
      select: { relationship: true, status: true, head: { select: { name: true } } },
    }),
    prisma.citizenCategoryAssignment.findMany({
      where: { citizenId, active: true },
      select: { assignedAt: true, category: { select: { name: true } } },
    }),
    prisma.faceRecognitionIdentity.findFirst({ where: { citizenId }, select: { status: true, createdAt: true } }),
    prisma.notificationPreference.findFirst({ where: { citizenId } }).catch(() => null),
    prisma.nativePushDevice.findMany({ where: { citizenId }, select: { platform: true, createdAt: true, lastUsed: true } }),
    exportCards(citizenId),
  ]);

  const { password: _password, failedLoginAttempts: _attempts, lockedUntil: _locked, ...profile } = citizen;

  // guardado, mas ilegível agora: a cópia diz isso em vez de esconder o campo
  const unreadable = Object.fromEntries(unreadableFields(citizen).map((field) => [field, 'Guardado, mas não foi possível abrir agora. Fale com a prefeitura.']));

  return {
    geradoEm: new Date().toISOString(),
    explicacao: 'Cópia dos seus dados guardados no Portal do Cidadão (LGPD, art. 18). As fotos dos documentos podem ser baixadas em "Meus documentos".',
    cadastro: { ...profile, ...unreadable },
    pedidos: protocols.map((protocol) => ({
      numero: protocol.number,
      servico: protocol.service?.name || null,
      situacao: protocol.status,
      abertoEm: protocol.createdAt,
      concluidoEm: protocol.concludedAt,
      dadosInformados: protocol.customData,
    })),
    documentos: documents.map((document) => ({
      tipo: document.documentType,
      arquivo: document.fileName,
      situacao: document.status,
      enviadoEm: document.uploadedAt,
      conferidoEm: document.reviewedAt,
      motivoDaRecusa: document.rejectionReason,
    })),
    familia: {
      pessoasQueAdicionei: familyAsHead.map((link) => ({ nome: link.member.name, parentesco: link.relationship, dependente: link.isDependent, situacao: link.status })),
      familiasDeQueFacoParte: familyAsMember.map((link) => ({ responsavel: link.head.name, parentesco: link.relationship, situacao: link.status })),
    },
    fichas: cards,
    etiquetas: tags.map((tag) => ({ nome: tag.category.name, desde: tag.assignedAt })),
    biometriaFacial: face ? { cadastrada: true, situacao: face.status, desde: face.createdAt } : { cadastrada: false },
    preferenciasDeAviso: preferences,
    celularesComOApp: devices.map((device) => ({ sistema: device.platform === 'IOS' ? 'iPhone' : 'Android', desde: device.createdAt, ultimoAviso: device.lastUsed })),
  };
}

export async function countOpenProtocols(citizenId: string): Promise<number> {
  return prisma.protocolSimplified.count({ where: { citizenId, status: { in: OPEN_STATUSES as any } } });
}

export const ACCOUNT_DELETED_REASON = 'Conta excluída pelo cidadão';
const ACCOUNT_DELETED_NOTE = 'Conta excluída a pedido do titular';
export const ACCOUNT_DELETED_MARK = '[mensagem apagada: conta excluída]';

/** Dependentes cadastrados por esta pessoa que não têm acesso próprio (sem e-mail): são excluídos junto */
export async function ownedDependentIds(citizenId: string): Promise<string[]> {
  const links = await prisma.familyComposition.findMany({
    where: { headId: citizenId, isDependent: true, member: { registrationSource: 'FAMILY', email: '' } },
    select: { memberId: true },
  });
  return links.map((link) => link.memberId);
}

/**
 * Exclusão com pedido em andamento: cancela cada um pelo motor de status
 * (fecha pendências e avisa a equipe). Devolve quantos foram cancelados.
 */
export async function cancelOpenProtocols(citizenId: string): Promise<number> {
  const open = await prisma.protocolSimplified.findMany({ where: { citizenId, status: { in: OPEN_STATUSES as any } }, select: { id: true } });
  let cancelled = 0;
  for (const protocol of open) {
    try {
      await cancelProtocolByCitizen(protocol.id, citizenId, ACCOUNT_DELETED_REASON);
      cancelled++;
    } catch (error) {
      console.error('[privacy] não cancelou o pedido', protocol.id, error instanceof Error ? error.message : error);
    }
  }
  return cancelled;
}

function removeFile(filePath: string | null | undefined) {
  if (!filePath) return;
  try {
    const fullPath = path.isAbsolute(filePath) ? filePath : path.join(process.cwd(), filePath);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch {
    // arquivo já não existe: segue
  }
}

/**
 * Cadastro único (Person) que só esta conta usa. Olha todos os municípios: a
 * mesma pessoa pode ter cadastro em outro, ou ser servidora. Conta já excluída
 * pelo titular não conta como uso.
 */
async function personOnlyUsedBy(citizenId: string): Promise<string | null> {
  return runAsPlatform(async () => {
    const citizen = await prisma.citizen.findUnique({ where: { id: citizenId }, select: { personId: true } });
    if (!citizen?.personId) return null;
    const person = await prisma.person.findUnique({
      where: { id: citizen.personId },
      select: { user: { select: { id: true } }, citizens: { select: { id: true, isActive: true, verificationNotes: true } } },
    });
    if (!person || person.user) return null;
    const inUse = person.citizens.some((other) => other.id !== citizenId && (other.isActive || !other.verificationNotes?.startsWith(ACCOUNT_DELETED_NOTE)));
    return inUse ? null : citizen.personId;
  });
}

/**
 * Exclui a conta a pedido do titular. Quem chama já conferiu a senha e
 * cancelou os pedidos em andamento (cancelOpenProtocols).
 */
export async function deleteCitizenAccount(citizenId: string, context: { ip?: string | null; userAgent?: string | null }) {
  const actor = { type: 'CITIZEN' as const, id: citizenId };

  // 1. biometria (fora do banco principal: face-server)
  for (const purpose of ['IDENTITY_VERIFICATION', 'SCHOOL_SECURITY'] as const) {
    await facePlatformClientService.revokeConsent(citizenId, purpose, 'Conta excluída a pedido do titular', actor as any).catch(() => undefined);
  }
  await facePlatformClientService.deleteCitizenBiometry(citizenId, actor as any, 'Conta excluída a pedido do titular').catch(() => undefined);

  // 2. arquivos dos documentos pessoais
  const documents = await prisma.citizenDocument.findMany({ where: { citizenId, ...PERSONAL_DOCUMENT_WHERE }, select: { id: true, filePath: true } });
  documents.forEach((document) => removeFile(document.filePath));

  // conversas (assistente e atendente) que não viraram pedido; as de pedido ficam com o pedido.
  // shortcut: anexos do chat ficam no disco do messages-server (só some a referência); apagar lá quando houver rota interna para isso
  const ownConversation: Prisma.ConversationWhereInput = {
    protocolId: null,
    OR: [
      { participant1Id: citizenId, participant1Type: 'CITIZEN' },
      { participant2Id: citizenId, participant2Type: 'CITIZEN' },
    ],
  };

  const ownPersonId = await personOnlyUsedBy(citizenId);

  // 3. banco: apaga o que é pessoal e deixa só o necessário para os pedidos já feitos
  await prisma.$transaction(async (tx) => {
    await tx.message.updateMany({
      where: { conversation: ownConversation, content: { not: ACCOUNT_DELETED_MARK } },
      data: { content: ACCOUNT_DELETED_MARK, attachments: Prisma.DbNull, metadata: Prisma.DbNull, isDeleted: true, deletedAt: new Date(), deletedBy: 'account-deletion' },
    });
    await tx.conversation.updateMany({ where: ownConversation, data: { lastMessagePreview: null } });
    await tx.flowExecution.updateMany({ where: { citizenId }, data: { state: {}, history: [], metadata: Prisma.DbNull } });
    await tx.botConversation.deleteMany({ where: { citizenId } });
    await tx.proactiveNotification.deleteMany({ where: { citizenId } });
    await tx.documentReading.deleteMany({ where: { source: 'CITIZEN_DOCUMENT', documentId: { in: documents.map((document) => document.id) } } });
    await tx.citizenDocument.deleteMany({ where: { id: { in: documents.map((document) => document.id) } } });
    await tx.familyComposition.deleteMany({ where: { OR: [{ headId: citizenId }, { memberId: citizenId }] } });
    await tx.familyInvite.deleteMany({ where: { headId: citizenId } });
    await tx.citizenCategoryAssignment.deleteMany({ where: { citizenId } });
    await tx.pushSubscription.deleteMany({ where: { citizenId } });
    await tx.nativePushDevice.deleteMany({ where: { citizenId } });
    await tx.notificationPreference.deleteMany({ where: { citizenId } });
    await tx.notification.deleteMany({ where: { citizenId } });
    await tx.citizenDataCard.deleteMany({ where: { citizenId } });
    // o recibo fica (não tem conteúdo), sem apontar para a pessoa
    await tx.aiEgressReceipt.updateMany({ where: { citizenId }, data: { citizenId: null } });
    // o resumo e a resposta sugerida podem citar a pessoa; as conferências ficam
    await tx.protocolReadiness.updateMany({ where: { protocol: { citizenId } }, data: { summary: null, suggestedReply: null } });
    await tx.passwordResetToken.deleteMany({ where: { citizenId } });
    await tx.citizen.update({
      where: { id: citizenId },
      data: {
        email: '',
        phone: null,
        phoneSecondary: null,
        birthDate: null,
        aiConsent: null,
        aiConsentAt: null,
        address: Prisma.DbNull,
        homeLatitude: null,
        homeLongitude: null,
        homeLocationSource: null,
        homeLocationAt: null,
        homeLocationKey: null,
        rg: null,
        motherName: null,
        maritalStatus: null,
        occupation: null,
        familyIncome: null,
        avatar: null,
        password: await bcrypt.hash(randomBytes(24).toString('base64url'), BCRYPT_ROUNDS),
        isActive: false,
        verificationStatus: 'PENDING',
        verificationNotes: `${ACCOUNT_DELETED_NOTE} em ${new Date().toLocaleDateString('pt-BR')}.`,
      },
    });
    if (ownPersonId) await tx.person.update({ where: { id: ownPersonId }, data: { rg: null } });
    await tx.auditLog.create({
      data: {
        citizenId,
        action: 'CITIZEN_ACCOUNT_DELETED_BY_OWNER',
        resource: 'CITIZEN',
        details: { documentsRemoved: documents.length, ip: context.ip || null, userAgent: (context.userAgent || '').slice(0, 200) },
      },
    });
  });
}
