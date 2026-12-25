/** Resultado do assistente: contas, privacidade, permissão, município e planilha. Dados fictícios. */
import express from 'express';
import request from 'supertest';

const session: any = {};
jest.mock('../../src/middleware/admin-auth', () => {
  const { requireMinRole } = jest.requireActual('../../src/middleware/admin-auth');
  return { requireMinRole, adminAuthMiddleware: (req: any, _res: any, next: any) => { req.user = session.user; next(); } };
});
jest.mock('../../src/lib/tenant-context', () => ({ ...jest.requireActual('../../src/lib/tenant-context'), tryGetTenantId: () => 'cidade-a' }));
const db: any = {
  serviceSimplified: { findMany: jest.fn() },
  assistMetricEvent: { findMany: jest.fn() },
  aiCreditLedger: { groupBy: jest.fn() },
  protocolReadiness: { count: jest.fn() },
};
jest.mock('../../src/lib/prisma', () => ({ prisma: db }));

import router from '../../src/routes/assist-report.routes';
import { csvCell } from '../../src/services/assist-report/csv';
import { creditsView, formatDuration, measureServices, median, type MetricRow } from '../../src/services/assist-report/rules';

const app = express().use('/r', router);
const row = (mode: string | null, event: string, numbers: Partial<MetricRow> = {}): MetricRow => ({
  serviceId: 'poda', event, mode, durationMs: null, fieldsTyped: null, fieldsSuggested: null, fieldsCorrected: null, ...numbers,
});
const times = (n: number, make: (i: number) => MetricRow) => Array.from({ length: n }, (_, i) => make(i));
const measure = (rows: MetricRow[], key: string) => measureServices(rows).services[0]?.measures.find((item) => item.key === key);

describe('contas', () => {
  it('mediana', () => {
    expect(median([])).toBeNull();
    expect(median([7])).toBe(7);
    expect(median([100, 1, 3])).toBe(3);
    expect(median([10, 2, 100, 4])).toBe(7);
    const original = [3, 1, 2];
    median(original);
    expect(original).toEqual([3, 1, 2]);
  });

  it('tempo por extenso', () => {
    expect([0, 59_400, 59_600, 90_000, 3_599_900, 4_800_000].map(formatDuration)).toEqual(['0 s', '59 s', '1 min', '1 min 30 s', '1 h', '1 h 20 min']);
  });

  it('usa a mediana: um valor muito alto não muda o resultado', () => {
    const rows = [
      ...times(30, (i) => row('MANUAL', 'STAFF_DECISION', { durationMs: i ? 600_000 : 80_000_000 })),
      ...times(30, () => row('ASSISTED', 'STAFF_DECISION', { durationMs: 300_000 })),
    ];
    expect(measure(rows, 'decisionTime')).toMatchObject({
      enough: true, better: true, conclusion: '50% a menos que no Manual',
      manual: { text: '10 min', count: 30, countText: '30 decisões' }, assisted: { text: '5 min', count: 30 },
    });
  });

  it.each([[29, 30], [30, 29]])('com %i no Manual e %i com ajuda ainda não conclui', (manual, assisted) => {
    const rows = [
      ...times(manual, () => row('MANUAL', 'CITIZEN_REQUEST_SENT', { durationMs: 100_000, fieldsTyped: 10 })),
      ...times(assisted, () => row('ASSISTED', 'CITIZEN_REQUEST_SENT', { durationMs: 50_000, fieldsTyped: 5 })),
    ];
    expect(measure(rows, 'citizenTyped')).toMatchObject({ enough: false, better: null, conclusion: 'Ainda é pouco para concluir', manual: { count: manual }, assisted: { count: assisted } });
  });

  it('com menos de 5 mostra a quantidade e esconde o valor', () => {
    const at = (n: number) => measure(times(n, () => row('MANUAL', 'STAFF_DECISION', { durationMs: 123_000 })), 'decisionTime')!;
    expect(at(4).manual).toEqual({ value: null, text: 'Aparece com 5 ou mais', count: 4, countText: '4 decisões' });
    expect(at(5).manual).toMatchObject({ value: 123_000, count: 5 });
    expect(at(5).assisted).toMatchObject({ value: null, text: 'Sem medição', count: 0 });
  });

  it('devoluções para cada 100 decisões, com base zero sem dividir por zero', () => {
    const decisions = (mode: string) => times(40, () => row(mode, 'STAFF_DECISION', { durationMs: 1 }));
    const asked = (mode: string, n: number) => times(n, () => row(mode, 'STAFF_ASKED_CITIZEN'));
    expect(measure([...decisions('MANUAL'), ...asked('MANUAL', 20), ...decisions('ASSISTED'), ...asked('ASSISTED', 10)], 'returns')).toMatchObject({
      manual: { value: 50, count: 40 }, assisted: { value: 25, count: 40 }, conclusion: '50% a menos que no Manual', better: true,
    });
    expect(measure([...decisions('MANUAL'), ...decisions('ASSISTED'), ...asked('ASSISTED', 10)], 'returns')).toMatchObject({ conclusion: 'Mais que no Manual, que era zero', better: false });
    expect(measure([...decisions('MANUAL'), ...decisions('ASSISTED')], 'returns')).toMatchObject({ conclusion: 'Igual ao Manual', better: null });
  });

  it('sugestões: conta campos, junta portal e balcão e ignora pedido sem sugestão', () => {
    const sent = (mode: string, suggested: number, corrected: number) => (i: number) =>
      row(mode, i % 2 ? 'CITIZEN_REQUEST_SENT' : 'COUNTER_REQUEST_SENT', { fieldsTyped: 1, fieldsSuggested: suggested, fieldsCorrected: corrected, durationMs: 1 });
    const rows = [...times(30, sent('MANUAL', 4, 2)), ...times(30, sent('READY', 10, 1)), ...times(8, sent('ASSISTED', 0, 0))];
    expect(measure(rows, 'suggestions')).toMatchObject({ manual: { value: 50, count: 30 }, assisted: { value: 90, count: 30 }, conclusion: '40 pontos a mais que no Manual', better: true });
    expect(measureServices(rows).services[0]).toMatchObject({ sentManual: 30, sentAssisted: 38 });
  });

  it('conferência do servidor não existe no Manual', () => {
    const rows = [...times(27, () => row('ASSISTED', 'CARD_ACCEPTED')), ...times(3, () => row('ASSISTED', 'CARD_CORRECTED'))];
    expect(measure(rows, 'cards')).toMatchObject({ manual: null, enough: true, assisted: { value: 90, count: 30, countText: '30 avaliações' } });
  });

  it('não adivinha o modo nem mistura serviços', () => {
    const { services, withoutMode } = measureServices([
      row(null, 'STAFF_DECISION', { durationMs: 1 }),
      row('OUTRO', 'STAFF_DECISION', { durationMs: 1 }),
      row('MANUAL', 'STAFF_DECISION', { durationMs: 1 }),
      { ...row('ASSISTED', 'STAFF_DECISION', { durationMs: 1 }), serviceId: 'alvara' },
    ]);
    expect(withoutMode).toBe(2);
    expect(services.map((item) => [item.serviceId, item.measures[0].manual!.count, item.measures[0].assisted.count])).toEqual([['poda', 1, 0], ['alvara', 0, 1]]);
  });

  it('créditos por pedido preparado', () => {
    expect(creditsView({ filling: 6, summary: 9, prepared: 30, preparedWithAi: 20 })).toMatchObject({ total: 15, perPrepared: 0.5, enough: true });
    expect(creditsView({ filling: 6, summary: 0, prepared: 0, preparedWithAi: 0 })).toMatchObject({ perPrepared: null, enough: false });
  });
});

describe('rotas', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    session.user = { id: 'pessoa-1', role: 'ADMIN' };
    db.serviceSimplified.findMany.mockResolvedValue([{ id: 'poda', name: '=1+1 Poda', assistMode: 'ASSISTED', department: { name: 'Meio Ambiente' } }]);
    db.assistMetricEvent.findMany.mockResolvedValue(times(6, () => row('MANUAL', 'STAFF_DECISION', { durationMs: 90_000 })));
    db.aiCreditLedger.groupBy.mockResolvedValue([{ task: 'resumir_pedido', _sum: { credits: -3 } }, { task: 'extrair_campos', _sum: { credits: -1 } }]);
    db.protocolReadiness.count.mockImplementation(async ({ where }: any) => (where.usedAi ? 5 : 8));
  });

  it('servidor comum não entra; período fora da lista é recusado', async () => {
    session.user = { id: 'x', role: 'USER' };
    await request(app).get('/r').expect(403);
    await request(app).get('/r/export.csv').expect(403);
    session.user = { id: 'x', role: 'ADMIN' };
    for (const days of ['7', 'abc', '', '99999']) await request(app).get(`/r?days=${days}`).expect(400);
    expect(db.assistMetricEvent.findMany).not.toHaveBeenCalled();
  });

  it('administrador vê o município e os créditos; toda consulta leva o município', async () => {
    const { body } = await request(app).get('/r?days=90').expect(200);
    expect(body.data).toMatchObject({ days: 90, withoutMode: 0, credits: { total: 4, filling: 1, summary: 3, prepared: 8, preparedWithAi: 5, perPrepared: 0.5, enough: false } });
    expect(body.data.services[0]).toMatchObject({ currentMode: 'ASSISTED', departmentName: 'Meio Ambiente' });
    for (const fn of [db.serviceSimplified.findMany, db.assistMetricEvent.findMany, db.aiCreditLedger.groupBy, db.protocolReadiness.count]) {
      for (const [args] of fn.mock.calls) expect(args.where.tenantId).toBe('cidade-a');
    }
    // o DigiBot usa as mesmas finalidades com outra origem
    expect(db.aiCreditLedger.groupBy.mock.calls[0][0].where.source).toEqual({ in: ['citizen', 'admin'] });
  });

  it('gerente vê só as próprias secretarias, sem os créditos; sem secretaria, nada', async () => {
    session.user = { id: 'g', role: 'MANAGER', departmentIds: ['meio'] };
    const { body } = await request(app).get('/r').expect(200);
    expect(body.data.credits).toBeNull();
    expect(db.aiCreditLedger.groupBy).not.toHaveBeenCalled();
    expect(db.serviceSimplified.findMany.mock.calls[0][0].where.AND).toEqual([{ departmentId: 'meio' }]);
    expect(db.assistMetricEvent.findMany.mock.calls[0][0].where.serviceId).toEqual({ in: ['poda'] });
    session.user = { id: 'c', role: 'COORDINATOR', departmentIds: [] };
    await request(app).get('/r').expect(200);
    expect(db.serviceSimplified.findMany.mock.calls[1][0].where.AND).toEqual([{ departmentId: '__no_department__' }]);
  });

  it('planilha com BOM, sem fórmula e com a quantidade ao lado de cada valor', async () => {
    const response = await request(app).get('/r/export.csv?days=30').buffer(true).parse((res, done) => {
      const parts: Buffer[] = [];
      res.on('data', (part: Buffer) => parts.push(part)).on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    expect(response.headers['content-disposition']).toContain('resultado-assistente-30-dias.csv');
    expect([...response.body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = response.body.toString('utf8').split('\r\n').map((line: string) => line.split(';'));
    expect(new Set(lines.map((line: string[]) => line.length))).toEqual(new Set([13]));
    const decision = lines.find((line: string[]) => line[3].includes('até decidir'))!;
    expect(decision.slice(0, 2)).toEqual(['"Meio Ambiente"', '"\'=1+1 Poda"']);
    expect(decision.slice(5, 10)).toEqual(['"1,50"', '"6"', '"decisões"', '"Sem medição"', '"0"']);
    expect(lines[lines.length - 1].slice(8, 11)).toEqual(['"0,5000"', '"8"', '"pedidos preparados"']);
  });

  it.each(['=A1', '+1', '-1', '@x', '\t=1', '  =1', '\rx', '＝1'])('fórmula %j vira texto', (value) => {
    expect(csvCell(value).startsWith('"\'')).toBe(true);
  });

  it('aspas e texto comum ficam como estão', () => expect(csvCell('Rua "A" - centro')).toBe('"Rua ""A"" - centro"'));

  it('falha do banco: erro simples, sem detalhe', async () => {
    const log = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    db.assistMetricEvent.findMany.mockRejectedValue(new Error('segredo do banco'));
    const { body } = await request(app).get('/r').expect(500);
    expect(JSON.stringify([body, log.mock.calls])).not.toContain('segredo');
    log.mockRestore();
  });
});
