/** LGPD: fichas na cópia dos dados e fora do banco quando a conta é excluída. */

const tx: Record<string, any> = new Proxy({} as Record<string, any>, {
  get(target, name: string) {
    target[name] ||= { updateMany: jest.fn().mockResolvedValue({}), deleteMany: jest.fn().mockResolvedValue({}), update: jest.fn().mockResolvedValue({}), create: jest.fn().mockResolvedValue({}) };
    return target[name];
  },
});
const transaction = jest.fn(async (fn: any) => fn(tx));
const list = async () => [];
const listCards = jest.fn();

jest.mock('../../src/lib/prisma', () => ({
  prisma: {
    citizen: { findUnique: async () => ({ id: 'c1', name: 'Pessoa Exemplo', password: 'x' }) },
    protocolSimplified: { findMany: list },
    citizenDocument: { findMany: list },
    familyComposition: { findMany: list },
    citizenCategoryAssignment: { findMany: list },
    faceRecognitionIdentity: { findFirst: async () => null },
    notificationPreference: { findFirst: async () => null },
    nativePushDevice: { findMany: list },
    auditLog: { findMany: list },
    citizenDataCard: { findMany: (...args: any[]) => listCards(...args) },
    $transaction: (...args: any[]) => transaction(...(args as [any])),
  },
}));
jest.mock('../../src/services/protocol-status-wrapper.service', () => ({ cancelProtocolByCitizen: jest.fn() }));
jest.mock('../../src/services/face-platform-client.service', () => ({
  __esModule: true,
  default: { revokeConsent: jest.fn().mockResolvedValue(undefined), deleteCitizenBiometry: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../../src/services/citizen-cards/card-crypto', () => ({
  ...jest.requireActual('../../src/services/citizen-cards/card-crypto'),
  openField: async (stored: string) => stored,
}));

import { deleteCitizenAccount, exportCitizenData } from '../../src/services/citizen-privacy.service';

it('excluir a conta apaga as fichas e solta os recibos, na mesma transação, também do dependente', async () => {
  for (const id of ['dependente', 'c1']) {
    await deleteCitizenAccount(id, {});
    expect(tx.citizenDataCard.deleteMany).toHaveBeenLastCalledWith({ where: { citizenId: id } });
    expect(tx.aiEgressReceipt.updateMany).toHaveBeenLastCalledWith({ where: { citizenId: id }, data: { citizenId: null } });
  }
  expect(transaction).toHaveBeenCalledTimes(2);
});

it('a cópia dos dados traz as fichas abertas', async () => {
  const now = new Date();
  listCards.mockResolvedValue([{ id: 'f1', tenantId: 't', citizenId: 'c1', kind: 'VEICULO', label: 'Carro', dataEncrypted: '{"placa":"ABC1D23"}', source: 'CITIZEN', confirmedAt: now, createdAt: now, updatedAt: now }]);
  const copy: any = await exportCitizenData('c1');
  expect(copy.fichas).toEqual([{ tipo: 'Veículo', nome: 'Carro', dados: { placa: 'ABC1D23' }, criadaEm: now, confirmadaEm: now, usos: [] }]);
});

it('falha ao abrir as fichas não impede a cópia do resto', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  listCards.mockRejectedValue(new Error('chave'));
  const copy: any = await exportCitizenData('c1');
  expect(copy.cadastro.name).toBe('Pessoa Exemplo');
  expect(copy.fichas).toHaveProperty('aviso');
});
