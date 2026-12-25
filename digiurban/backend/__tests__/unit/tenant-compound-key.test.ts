/** Chave única composta dentro de um município: o findFirst interno precisa dos campos soltos */
import { Prisma, PrismaClient } from '@prisma/client';
import { tenantExtension } from '../../src/lib/prisma-tenant-extension';
import { runAsTenant } from '../../src/lib/tenant-context';
import { isDocumentGenerationStage } from '../../src/services/service-workflow.service';

const calls: Array<{ operation: string; args: any }> = [];
// No Prisma, a extensão aplicada antes roda primeiro. A do município procura o dono
// no cliente de baixo (findFirst) e segue com a operação para a camada seguinte.
const note = (operation: string, args: any) => {
  calls.push({ operation, args });
  return null as any;
};
const below = Prisma.defineExtension({
  query: { $allModels: { $allOperations: async ({ operation, args, query }) => (operation === 'findFirst' ? note(operation, args) : query(args)) } },
});
const database = Prisma.defineExtension({ query: { $allModels: { $allOperations: async ({ operation, args }) => note(operation, args) } } });
const client = new PrismaClient({ datasources: { db: { url: 'postgresql://x@127.0.0.1:1/x' } } })
  .$extends(below)
  .$extends(tenantExtension)
  .$extends(database) as unknown as PrismaClient;
const key = { source: 'PROTOCOL_DOCUMENT', documentId: 'doc-1' };

beforeEach(() => calls.splice(0));

it('findUnique abre a chave composta e mantém o município', async () => {
  await runAsTenant('t1', async () => client.documentReading.findUnique({ where: { source_documentId: key } as any }));
  expect(calls).toEqual([{ operation: 'findFirst', args: { where: { AND: [key, { tenantId: 't1' }] } } }]);
});

it.each(['update', 'delete', 'upsert'])('%s confere o dono com os campos soltos', async (operation) => {
  const args = { where: { source_documentId: key }, ...(operation === 'upsert' ? { create: {}, update: {} } : operation === 'update' ? { data: {} } : {}) };
  await runAsTenant('t1', async () => (client.documentReading as any)[operation](args));
  expect(calls[0]).toEqual({ operation: 'findFirst', args: { where: key, select: { tenantId: true } } });
  expect(calls[1].operation).toBe(operation);
  expect(calls[1].args.where).toEqual({ source_documentId: key });
});

it('a etapa Conclusão com documentos gerados não exige modelo de documento', () => {
  const tabs = ['resumo', 'documentos-gerados'];
  expect(isDocumentGenerationStage({ name: 'Conclusão', stageType: 'CONCLUSION' }, tabs, 'documentos-gerados')).toBe(false);
  expect(isDocumentGenerationStage({ name: 'Emissão do alvará' }, tabs, 'documentos-gerados')).toBe(true);
  expect(isDocumentGenerationStage({ name: 'Emissão e conclusão', stageType: 'DOCUMENT_GENERATION' }, tabs, 'documentos-gerados')).toBe(true);
});
