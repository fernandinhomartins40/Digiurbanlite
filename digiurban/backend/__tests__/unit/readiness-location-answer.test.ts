import { evaluateReadiness } from '../../src/services/readiness/rules';

const input = (pendings: any[]): any => ({
  now: new Date('2027-03-10T12:00:00Z'),
  protocol: { id: 'p1', status: 'PROGRESSO', customData: {}, createdAt: new Date('2027-03-09T12:00:00Z') },
  service: { id: 's1', name: 'Serviço de teste', serviceType: 'COM_DADOS', moduleType: 'TESTE', requiresSpecificLocation: true },
  citizen: { name: 'Pessoa Teste', cpf: null },
  documents: [], readings: [], pendings,
});
const pending = (status: string, asksLocation = true) => ({ id: 'x', type: 'INFORMATION', status, title: 'Onde é', blocksProgress: true, metadata: { requiresCitizenAction: true, asksLocation } });
const place = (pendings: any[]) => evaluateReadiness(input(pendings)).checks.find((check) => check.code === 'LOCATION')?.result;

it('resposta com o local tira de "Falta algo" e pede para conferir', () => {
  expect(place([])).toBe('MISSING');
  expect(place([pending('OPEN')])).toBe('MISSING');
  expect(place([pending('UNDER_REVIEW', false)])).toBe('MISSING');
  expect(place([pending('UNDER_REVIEW')])).toBe('WARN');
  expect(place([pending('RESOLVED')])).toBe('WARN');
});
