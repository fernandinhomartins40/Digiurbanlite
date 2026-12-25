/**
 * Saúde, violência ou criança no relato, quando ainda não se sabe o serviço
 * (a secretaria não basta). Só fatos sobre pessoas: "Secretaria de Saúde" passa.
 */
import { fold, sanitize } from '../core/text';

const TERMS = [
  'doente', 'doencas?', 'diagnostic\\w*', 'laudos? medic\\w+', 'atestados? medic\\w+', 'receitas? medicas?', 'prontuario', 'cancer', 'tumor', 'quimioterapia', 'radioterapia',
  'hiv', 'aids', 'soropositiv\\w+', 'hepatite', 'tuberculos\\w+', 'hanseniase', 'sifilis', 'hemodialise', 'avc', 'derrame cerebral', 'infart\\w+', 'marca ?passo', 'transplant\\w+',
  'depressao', 'depressiv[oa]', 'ansiolitico', 'esquizofren\\w+', 'bipolar(?:idade)?', 'epilep\\w+', 'alzheimer', 'parkinson', 'demencia', 'esclerose', 'lupus', 'fibromialgia',
  'diabet\\w+', 'insulina', 'hipertens\\w+', 'pressao alta', 'asma', 'autis\\w+', 'tea', 'tdah', 'sindrome de down', 'sindrome do panico', 'crises? de panico', 'crise convulsiva', 'convuls\\w+',
  'deficien(?:te|tes|cia|cias)', 'cadeirante', 'cadeira de rodas', 'surd[oa]s?', 'paraplegic\\w*', 'tetraplegic\\w*', 'amputad[oa]', 'acamad[oa]s?', 'invalid(?:ez|o por)', 'mobilidade reduzida',
  'gravida', 'gestante', 'gravidez', 'aborto', 'puerperio', 'cirurgias?', 'remedios?', 'medicamentos?', 'rivotril', 'clonazepam', 'fluoxetina', 'ritalina', 'internad[oa]',
  'tratamento (?:medico|de saude|psicologico|psiquiatrico)', 'psiquiatr\\w+', 'psicolog[oa]', 'caps', 'apae', 'cid [a-z] ?\\d{2}',
  'usuari[oa] de drogas?', 'viciad[oa]s?', 'dependente quimico', 'dependencia quimica', 'alcoolatra', 'alcoolismo', 'crack', 'cocaina', 'maconha', 'overdose',
  'suicid\\w+', 'me matar', 'tirar a (?:propria|minha) vida', 'automutil\\w+',
  'estupr\\w+', 'violencia', 'violent[oa]', 'agredi\\w+', 'agress(?:or|ao|oes|iv)\\w*', 'espanc\\w+', 'abus(?:o|ou|ad[oa]) (?:sexual\\w*|de menor|de crianca)', 'maus tratos', 'medida protetiva', 'maria da penha',
  'me bat(?:e|eu|ia)', 'bat(?:e|eu|ia) (?:em mim|na mulher|na esposa|nos? filhos?|nas? criancas?|na mae)', 'apanh(?:o|a|ei|ava|ou) d[oa]s?', 'apanhando', 'me amea[cs]\\w*', 'amea[cs]\\w+ (?:me matar|de morte)',
  '(?:marido|esposo|esposa|filh[oa]|pai|mae|irmao|irma|net[oa]|companheir[oa]|ex)(?: \\w+){0,3} pres[oa]', 'presidio', 'penitenciaria', 'cadeia', 'ex presidiari[oa]', 'tornozeleira',
  'transexual', 'transgener[oa]', 'travesti', '(?:mulher|homem|pessoa|sou|filh[oa]) trans', 'homossexual', 'lesbica', 'orientacao sexual',
  'bpc', 'loas', 'menor(?:es)? de idade', 'guarda d[oa]s? (?:filh[oa]s?|crianca|menor|net[oa]s?)', 'conselho tutelar', 'orf(?:ao|a|aos)',
];

const SMALL = '(?:\\d{1,2}|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezassete|dezessete)';
const CHILD_AGE = `(?:filh[oa]|net[oa]|crianca|bebe|menin[oa]|sobrinh[oa]|enteado|enteada|garot[oa]|gemeos|gemeas)s? (?:\\S+ ){0,5}?${SMALL} (?:anos|aninhos|mes|meses|mesinhos)`;

const PERSONAL = new RegExp(`\\b(?:${TERMS.join('|')}|${CHILD_AGE}|${SMALL} (?:aninhos|mesinhos))\\b`);
/** Palavra inteira, para o que só aparece depois de juntar pedaços. */
const JOINED = new RegExp(`^(?:${TERMS.join('|')})$`);

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };

/** O texto como se lê e as formas em que uma palavra costuma ser disfarçada. */
export function sensitiveForms(text: string): string[] {
  const folded = fold(sanitize(text));
  const plain = clean(folded);
  const forms = new Set([plain]);
  // "dia-betes", "dia.betes"
  forms.add(clean(folded.replace(/(?<=[a-z0-9])[^a-z0-9\s](?=[a-z0-9])/g, '')));
  // "d i a b e t e s"
  forms.add(plain.replace(/(?<![a-z0-9])[a-z](?: [a-z](?![a-z0-9])){3,}/g, (run) => run.replace(/ /g, '')));
  // "d1abetes"
  forms.add(clean(folded.replace(/[@$]/g, (c) => (c === '@' ? 'a' : 's'))).replace(/[a-z0-9]+/g, (word) => (/[a-z]/.test(word) && /\d/.test(word) ? word.replace(/\d/g, (d) => LEET[d] ?? d) : word)));
  return [...forms];
}

const clean = (value: string): string => value.replace(/[^a-z0-9]+/g, ' ').trim();

export function hasPersonalSensitiveText(text: string): boolean {
  const forms = sensitiveForms(text);
  if (forms.some((form) => PERSONAL.test(form))) return true;
  // "dia\nbetes", "de pres são": pedaços vizinhos que formam a palavra
  const words = forms[0].split(' ');
  for (let i = 0; i < words.length; i += 1) {
    let joined = words[i];
    for (let j = i + 1; j < words.length && j - i < 4 && joined.length < 20; j += 1) {
      joined += words[j];
      if (joined.length >= 6 && JOINED.test(joined)) return true;
    }
  }
  return false;
}
