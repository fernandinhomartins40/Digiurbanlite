/** Procura valores pessoais fictícios no que saiu para a IA, nos recibos e nos registros. */
import { containsPiece } from '../../__tests__/fixtures/ai-leak/harness';

export interface PersonalValue {
  /** o que é (aparece no relatório no lugar do valor) */
  label: string;
  value: string;
}

/** Só os rótulos: o relatório nunca repete o valor */
export function findPersonal(content: string, values: PersonalValue[]): string[] {
  // JSON escrito com \u00e9 também conta
  const plain = content.replace(/\\u([0-9a-f]{4})/gi, (_all, code) => String.fromCharCode(parseInt(code, 16))).replace(/\\[nrt]/g, ' ');
  return [...new Set(values.filter((item) => item.value && containsPiece(plain, item.value)).map((item) => item.label))];
}
