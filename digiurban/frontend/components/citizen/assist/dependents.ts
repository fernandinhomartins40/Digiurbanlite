/**
 * Pedido em nome de um filho ou outro dependente já cadastrado na família. Tudo
 * acontece no aparelho: nenhum dado da criança sai para o assistente.
 */

import { plain } from './field-values';
import type { AssistField, FieldValue } from './types';

export interface Dependent {
  id: string;
  name: string;
  cpf: string | null;
  birthDate: string | null;
  relationship: string;
}

const CHILD = /\b(aluno|aluna|estudante|crianca|menor|filho|filha|dependente)\b/;
const OTHER_PERSON = /\b(mae|pai|responsavel|escola|professor)\b/;

const asksChild = (field: AssistField, what: RegExp) => {
  const title = plain(field.label);
  return what.test(title) && CHILD.test(title) && !OTHER_PERSON.test(title);
};
const asksName = (field: AssistField) => !field.options?.length && asksChild(field, /^nome\b/);

export const asksForChild = (fields: AssistField[]) => fields.some(asksName);

/** Só vínculo confirmado, e só dependente ou menor de idade */
export function dependentsFrom(members: any[]): Dependent[] {
  const limit = new Date();
  limit.setFullYear(limit.getFullYear() - 18);
  return (Array.isArray(members) ? members : [])
    .filter((link) => link?.status === 'ACTIVE' && link.member?.name && (link.isDependent || (link.member.birthDate && new Date(link.member.birthDate) > limit)))
    .map((link) => ({
      id: String(link.member.id),
      name: link.member.name,
      cpf: link.member.cpf || null,
      birthDate: link.member.birthDate || null,
      relationship: link.relationship,
    }));
}

const MALE = ['SON', 'GRANDSON', 'BROTHER'];
const FEMALE = ['DAUGHTER', 'GRANDDAUGHTER', 'SISTER'];

export function valuesFromDependent(fields: AssistField[], person: Dependent): Array<{ fieldId: string; value: FieldValue }> {
  const option = (field: AssistField, wanted: string) => field.options?.find((item) => plain(item).startsWith(wanted));
  return fields.flatMap((field) => {
    let value: FieldValue | null | undefined;
    if (asksName(field)) value = person.name;
    else if (asksChild(field, /\bnascimento\b/)) value = person.birthDate?.slice(0, 10);
    else if (asksChild(field, /\bcpf\b/)) value = person.cpf;
    else if (asksChild(field, /^sexo\b/)) {
      value = MALE.includes(person.relationship) ? option(field, 'masculino') : FEMALE.includes(person.relationship) ? option(field, 'feminino') : null;
    } else if (/\bparentesco\b|^voce e o que\b/.test(plain(field.label))) {
      // "é meu filho" não diz se quem pede é o pai ou a mãe: a pessoa responde
      if (['GRANDSON', 'GRANDDAUGHTER'].includes(person.relationship)) value = option(field, 'avo');
      else if (['BROTHER', 'SISTER'].includes(person.relationship)) value = option(field, 'irmao');
    }
    return value ? [{ fieldId: field.id, value }] : [];
  });
}
