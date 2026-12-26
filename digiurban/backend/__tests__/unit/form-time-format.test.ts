jest.mock('../../src/lib/prisma', () => ({ prisma: {} }));
import { validateFormData } from '../../src/lib/json-schema-validator';

const ok = (format: string, v: string) =>
  validateFormData({ type: 'object', properties: { x: { type: 'string', format } }, required: ['x'] }, { x: v }).valid;

describe('campo de hora do formulário', () => {
  it.each(['14:30', '00:00', '23:59:59', '14:30:00-03:00', '14:30:00Z'])('aceita %s', (v) => expect(ok('time', v)).toBe(true));
  it.each(['25:00', '14:75', '9h', '', '14:30 texto'])('recusa hora "%s"', (v) => expect(ok('time', v)).toBe(false));
  it.each(['2026-03-25T14:30', '2026-03-25T14:30:00-03:00', '2026-03-25T14:30:00.000Z'])('aceita %s', (v) => expect(ok('date-time', v)).toBe(true));
  it.each(['2026-02-31T14:30', '2026-03-25', '2026-03-25T25:00', '2026-03-25T14:30T10:00'])('recusa data e hora "%s"', (v) => expect(ok('date-time', v)).toBe(false));
});
