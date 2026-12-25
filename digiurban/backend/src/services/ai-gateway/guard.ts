/** O que acontece ANTES de qualquer envio: finalidade, área, assunto e proteção. */
import { isAiBlockedArea, isAiPurpose, protect, ProtectionError, type AiPurpose, type Protected } from '../ai-protection';
import { recordBlocked, type ReceiptBase } from '../ai-receipts';
import { AiBlockedError, type AiBlockedCode, type CallContext } from './types';

const MESSAGE: Partial<Record<AiBlockedCode, string>> = {
  BLOCKED_AREA: 'Este assunto não é enviado para a IA. Siga sem ela.',
  TOO_LONG: 'O texto é grande demais para a IA. Diminua o texto ou siga sem ela.',
  UNKNOWN_CODE: 'A IA não respondeu direito. Siga sem ela.',
};

export const blockedError = (code: AiBlockedCode) => new AiBlockedError(code, MESSAGE[code]);

export function receiptBase(input: CallContext, report?: Protected['report']): ReceiptBase {
  const area = input.area;
  return {
    tenantId: input.tenantId,
    purpose: input.purpose,
    source: input.source,
    departmentCode: input.departmentCode ?? (typeof area === 'string' ? area : area?.departmentCode),
    protocolId: input.protocolId,
    citizenId: input.citizenId,
    report,
  };
}

function isBlockedArea({ area, departmentCode }: CallContext): boolean {
  if (isAiBlockedArea(departmentCode)) return true;
  if (!area) return false;
  return isAiBlockedArea(typeof area === 'string' ? area : { ...area, departmentCode: area.departmentCode ?? departmentCode });
}

/** Finalidades com texto escrito pelo cidadão */
const CITIZEN_TEXT: ReadonlySet<AiPurpose> = new Set<AiPurpose>(['entender_pedido', 'extrair_campos', 'bot_intencao', 'bot_orientacao', 'resumir_pedido']);

/**
 * Saúde, violência ou criança no relato, quando ainda não se sabe o serviço
 * (a secretaria não basta). Só fatos sobre pessoas: "Secretaria de Saúde" passa.
 */
const PERSONAL_SENSITIVE = new RegExp(
  '\\b(?:' +
    [
      'doente', 'doencas?', 'diagnostic\\w*', 'laudos? medic\\w+', 'atestados? medic\\w+', 'receitas? medicas?', 'prontuario', 'cancer', 'quimioterapia', 'hiv', 'soropositiv\\w+',
      'depressao', 'esquizofren\\w+', 'epilep\\w+', 'alzheimer', 'parkinson', 'diabet\\w+', 'hipertens\\w+', 'autis\\w+', 'deficien(?:te|tes|cia|cias)', 'cadeirante',
      'gravida', 'gestante', 'gravidez', 'aborto', 'cirurgias?', 'remedios?', 'medicamentos?', 'internad[oa]', 'tratamento (?:medico|de saude|psicologico|psiquiatrico)', 'cid [a-z]\\d{2}',
      'usuari[oa] de drogas?', 'dependente quimico', 'alcoolatra',
      'estupr\\w+', 'violencia', 'agredi\\w+', 'agressor\\w*', 'abus(?:o|ou|ad[oa]) (?:sexual\\w*|de menor|de crianca)', 'maus tratos', 'medida protetiva', 'me bate(?:u)?', 'ameacou me matar',
    ].join('|') +
    ')\\b|\\b(?:filh[oa]|net[oa]|crianca|bebe|menin[oa]|sobrinh[oa]|enteado|enteada)\\b(?: \\S+){0,5} \\d{1,2} (?:anos|meses)\\b',
);

export function hasPersonalSensitiveText(text: string): boolean {
  const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  return PERSONAL_SENSITIVE.test(plain);
}

async function blockCall(input: CallContext, code: AiBlockedCode): Promise<never> {
  await recordBlocked(receiptBase(input));
  throw blockedError(code);
}

/** Lança AiBlockedError (com recibo de bloqueio) ou devolve o único texto que pode sair. */
export async function guard(input: CallContext, text?: string): Promise<Protected> {
  const block = (code: AiBlockedCode) => blockCall(input, code);
  if (!isAiPurpose(input.purpose)) return block('UNKNOWN_PURPOSE');
  if (isBlockedArea(input)) return block('BLOCKED_AREA');
  if (text && CITIZEN_TEXT.has(input.purpose) && hasPersonalSensitiveText(text)) return block('BLOCKED_AREA');
  let result: Protected;
  try {
    result = protect({ purpose: input.purpose, text, fields: input.fields, known: input.known });
  } catch (error) {
    return block(error instanceof ProtectionError ? error.code : 'INTERNAL');
  }
  // nada a enviar é erro de quem chamou
  if (!result.payload.trim()) return block('INTERNAL');
  return result;
}

/**
 * Textos curtos que acompanham a mensagem (opções, instrução do bot). São do
 * sistema, mas podem trazer nome de pessoa. O código é trocado por uma frase,
 * porque a numeração seria outra. Procura em minúsculas: "Período Preferencial"
 * não é nome de gente.
 */
export async function scrub(input: CallContext, text: string): Promise<string> {
  try {
    const { payload, report } = protect({ purpose: 'bot_orientacao', text: text.toLowerCase(), known: input.known });
    if (!Object.keys(report.masked).length) return text;
    return payload.replace(/\[[A-Z]+_\d+\]/g, 'dado protegido');
  } catch (error) {
    return blockCall(input, error instanceof ProtectionError ? error.code : 'INTERNAL');
  }
}

/** Corta sem partir palavra nem documento: meio CPF não seria reconhecido pelo filtro. */
export function clipText(value: unknown, max: number): string {
  const text = String(value ?? '').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  if (/\s/.test(text[max])) return cut.trimEnd();
  const space = cut.search(/\s\S*$/);
  return space > 0 ? cut.slice(0, space) : '';
}
