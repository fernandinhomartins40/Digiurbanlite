/** Cenários do smoke "pedido pronto para decidir" (D3.1 a D3.4 e os dois pontos em aberto). */
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import type { FakeAi, FakeReader } from './fakes';
import { BROKEN_REPLIES } from './fakes';
import { findPersonal, type PersonalValue } from './leak';
import { Answer, call, City, cpfMask, createCity, createPerson, newCnpj, newCpf, Person, Pilot, PILOTS, prisma, runAsTenant, runRoutines, setAiEnabled, setBalance } from './world';

export interface Kit {
  ai: FakeAi;
  reader: FakeReader;
  /** pasta dos arquivos enviados no teste */
  root: string;
  section: (title: string) => void;
  check: (label: string, ok: boolean, detail?: unknown) => void;
  /** todos os valores pessoais criados até agora */
  secrets: PersonalValue[];
}

interface Sent {
  protocolId: string;
  number: string;
}

const CHILD_BIRTH_DATE = '2019-03-14';

// ------------------------------------------------------------------ o que cada serviço pede

interface Form {
  data: Record<string, unknown>;
  description: string;
  secrets: PersonalValue[];
  /** linhas da foto de cada documento */
  linesOf: (documentName: string) => string[];
}

function formOf(pilot: Pilot, person: Person): Form {
  const spoken = `Sou ${person.name}, CPF ${cpfMask(person.cpf)}.`;
  if (pilot === 'PODA_CANTEIRO') {
    return {
      data: { enderecoArvore: `${person.street}, ${person.number}`, localizacao: 'Calçada', motivoPoda: 'Galhos Baixos', descricao: `${spoken} Os galhos batem no telhado e na fiação.` },
      description: `${spoken} Moro na ${person.street}, ${person.number}. Os galhos batem no telhado e na fiação.`,
      secrets: [],
      linesOf: () => ['FOTO'],
    };
  }
  if (pilot === 'ALVARA_FUNCIONAMENTO') {
    const cnpj = newCnpj();
    return {
      data: {
        cnpj, razaoSocial: 'Quitutaria Jaburandi Ltda', nomeFantasia: 'Jaburandi Quitutes', ramoAtividade: 'Comércio', atividadePrincipal: 'Padaria e confeitaria',
        enderecoEstabelecimento: 'Avenida Maracatinzal, 77', areaEstabelecimento: 85, horarioFuncionamento: '8h às 18h',
      },
      description: `${spoken} Quero abrir uma padaria e preciso do alvará.`,
      secrets: [{ label: 'CNPJ', value: cnpj }, { label: 'razão social', value: 'Jaburandi' }, { label: 'endereço do negócio', value: 'Maracatinzal' }],
      linesOf: (name) =>
        /cnpj/i.test(name)
          ? ['REPÚBLICA FEDERATIVA DO BRASIL', 'CADASTRO NACIONAL DA PESSOA JURÍDICA', 'COMPROVANTE DE INSCRIÇÃO E DE SITUAÇÃO CADASTRAL', 'NOME EMPRESARIAL', 'QUITUTARIA JABURANDI LTDA']
          : /resid/i.test(name)
            ? ['COMPANHIA DE ENERGIA', 'CONTA DE ENERGIA ELÉTRICA', 'VENCIMENTO 10/12/2026', 'CEP 85000-000', person.name.toUpperCase()]
            : [name.toUpperCase(), 'DOCUMENTO DE TESTE'],
    };
  }
  const child = 'Belarmina Stroparo';
  const childCpf = newCpf();
  return {
    data: {
      nomeAluno: child, dataNascimentoAluno: CHILD_BIRTH_DATE, cpfAluno: childCpf, sexoAluno: 'Feminino', grauParentesco: 'Pai', escolaPreferencial: 'Escola Municipal de Teste',
      serie: '1º Ano', turnoDesejado: 'Matutino', possuiNecessidadesEspeciais: false,
    },
    description: `${spoken} Quero matricular ${child}.`,
    secrets: [{ label: 'nome da criança', value: 'Belarmina' }, { label: 'CPF da criança', value: childCpf }],
    linesOf: (name) =>
      /nascimento/i.test(name)
        ? ['REPÚBLICA FEDERATIVA DO BRASIL', 'REGISTRO CIVIL DAS PESSOAS NATURAIS', 'CERTIDÃO DE NASCIMENTO', 'NOME', child.toUpperCase(), 'DATA DE NASCIMENTO 14/03/2019']
        : /identidade/i.test(name)
          ? ['REPÚBLICA FEDERATIVA DO BRASIL', 'CARTEIRA DE IDENTIDADE', 'REGISTRO GERAL', 'NOME', person.name.toUpperCase(), `CPF ${cpfMask(person.cpf)}`]
          : /resid/i.test(name)
            ? ['COMPANHIA DE ENERGIA', 'CONTA DE ENERGIA ELÉTRICA', 'VENCIMENTO 10/12/2026', 'CEP 85000-000', person.name.toUpperCase()]
            : ['CADERNETA DE VACINAÇÃO', 'CARTÃO DE VACINA'],
  };
}

// ------------------------------------------------------------------ passos

interface Attachment {
  documentName: string;
  fileName: string;
  image: Buffer;
  width: number;
}

async function attach(kit: Kit, form: Form, names: string[], fileNameOf: (name: string, index: number) => string = (_name, i) => `foto-${i + 1}.jpg`): Promise<Attachment[]> {
  const list: Attachment[] = [];
  for (const [i, documentName] of names.entries()) list.push({ documentName, fileName: fileNameOf(documentName, i), ...(await kit.reader.photo(form.linesOf(documentName))) });
  return list;
}

function requestBody(form: Form, files: Attachment[], extra: Record<string, string> = {}): FormData {
  const body = new FormData();
  body.append('description', form.description);
  body.append('priority', '3');
  Object.entries(extra).forEach(([key, value]) => body.append(key, value));
  body.append('customFormData', JSON.stringify(form.data));
  if (files.length) body.append('documentTypes', JSON.stringify(files.map((file) => file.documentName)));
  files.forEach((file) => body.append('documents', new Blob([new Uint8Array(file.image)], { type: 'image/jpeg' }), file.fileName));
  return body;
}

const cardOf = async (city: City, protocolId: string) => (await call(city.admin.token, 'GET', `/api/admin/readiness/${protocolId}`)).body?.data;

/** Só rótulos e códigos: nada do conteúdo do pedido aparece no relatório do teste */
const brief = (view: any) =>
  view?.card ? { situação: view.card.status, faltando: view.card.missing?.map((item: any) => item.label), conferir: view.card.checks?.filter((item: any) => item.result !== 'OK').map((item: any) => item.code), passo: view.card.nextStep?.code } : { motivo: view?.reason ?? 'sem resposta' };
const why = (answer: Answer) => ({ http: answer.status, erro: answer.body?.error });

const openPendings = (city: City, protocolId: string) =>
  runAsTenant(city.id, async () => prisma.protocolPending.findMany({ where: { protocolId, status: { in: ['OPEN', 'IN_PROGRESS', 'UNDER_REVIEW'] } }, orderBy: { createdAt: 'asc' } }));

const pinAt = (person: Person) => JSON.stringify({ latitude: -25.39, longitude: -51.45, address: `${person.street}, ${person.number}`, source: 'PIN' });

async function submit(kit: Kit, city: City, person: Person, pilot: Pilot, form: Form, files: Attachment[], extra: Record<string, string> = {}): Promise<Sent | null> {
  const answer = await call(person.token, 'POST', `/api/citizen/services/${city.services[pilot].id}/request`, requestBody(form, files, extra));
  if (answer.status !== 201) {
    kit.check('pedir: o pedido entra', false, why(answer));
    return null;
  }
  const { id, number } = answer.body.protocol;
  kit.secrets.push({ label: 'número do pedido', value: number }, { label: 'identificador do pedido', value: id });
  return { protocolId: id, number };
}

/** Pendência criada como a tela do servidor cria (ProtocolPendingCreationForm.tsx) */
const askCitizen = (city: City, protocolId: string, text: string, field?: { id: string; fieldKey: string; fieldLabel: string }, asksLocation = false) =>
  call(city.admin.token, 'POST', `/api/protocols/${protocolId}/pendings`, {
    type: 'INFORMATION', title: 'Completar informações do pedido', description: text, blocksProgress: true, requiresReview: true,
    ...(field
      ? {
          sourceType: 'DATA_FIELD', sourceEntityType: 'DATA_FIELD', sourceEntityId: field.id,
          metadata: { requiresCitizenAction: true, fieldId: field.id, fieldKey: field.fieldKey, fieldLabel: field.fieldLabel, fieldType: 'text', fields: [{ id: field.id, key: field.fieldKey, label: field.fieldLabel, type: 'text', required: true }] },
        }
      : { sourceType: 'READINESS_CARD', metadata: { requiresCitizenAction: true, ...(asksLocation ? { asksLocation } : {}) } }),
  });

const settle = (city: City, protocolId: string, pendingId: string) =>
  call(city.admin.token, 'PUT', `/api/protocols/${protocolId}/pendings/${pendingId}/resolve`, { resolution: 'Conferido pela equipe' });

const move = (city: City, protocolId: string, status: string) => call(city.admin.token, 'PATCH', `/api/protocols/${protocolId}/status`, { status, comment: 'Teste' });

// ------------------------------------------------------------------ pedir → preparar → faltar → responder → decidir

export interface FlowOptions {
  /** o cartão deve ter texto da IA? */
  expectAi: boolean;
  readerDown?: boolean;
}

async function flow(kit: Kit, city: City, person: Person, pilot: Pilot, options: FlowOptions): Promise<string | null> {
  const { check } = kit;
  const form = formOf(pilot, person);
  kit.secrets.push(...form.secrets);
  const required = city.services[pilot].documents.filter((item) => item.required).map((item) => item.name);
  const left = required[required.length - 1];
  const files = await attach(kit, form, required.slice(0, -1));
  // o portal só deixa pedir a poda com o ponto no mapa (solicitar/page.tsx)
  const place = pilot === 'PODA_CANTEIRO' ? { locationData: pinAt(person) } : undefined;
  const sent = await submit(kit, city, person, pilot, form, files, place);
  if (!sent) return null;
  const { protocolId } = sent;
  check('pedir: o pedido entra', true);

  await runRoutines();
  let view = await cardOf(city, protocolId);
  check('preparar: o cartão existe', Boolean(view?.card), brief(view));
  if (!view?.card) return protocolId;
  check('a resposta sugerida nunca fica vazia', Boolean(view.card.reply?.text));

  const readings = await runAsTenant(city.id, async () => prisma.documentReading.count({ where: { status: 'DONE', documentId: { in: (await prisma.protocolDocument.findMany({ where: { protocolId }, select: { id: true } })).map((item) => item.id) } } }));
  if (left) check(options.readerDown ? 'leitor fora do ar: nada é dado como lido' : 'os documentos enviados foram lidos', readings === (options.readerDown ? 0 : files.length), { lidos: readings, enviados: files.length });
  const sla = await runAsTenant(city.id, async () => prisma.protocolSLA.count({ where: { protocolId } }));
  check('o pedido tem prazo (SLA)', sla === 1);

  let pendingId: string | undefined;
  if (left) {
    check('faltar documento: "Falta algo" com o nome certo', view.card.status === 'MISSING' && view.card.missing.length === 1 && view.card.missing[0].label === left, brief(view));
    const pendings = await openPendings(city, protocolId);
    check('o cidadão recebe uma pendência só, do documento que falta', pendings.length === 1 && pendings[0].type === 'DOCUMENT', pendings.map((item) => item.type));
    pendingId = pendings[0]?.id;
    if (!pendingId) return protocolId;
    const [photo] = await attach(kit, form, [left]);
    const body = new FormData();
    // o que a tela manda (CitizenPendingsTab.tsx): o código do pedido de documento, não o nome
    const asked = (pendings[0].metadata as any)?.documentRequests?.[0] || (pendings[0].metadata as any) || {};
    body.append('fileMetadata', JSON.stringify([{ docId: asked.id || asked.documentId || asked.documentType, documentType: left, required: true }]));
    body.append('documents', new Blob([new Uint8Array(photo.image)], { type: 'image/jpeg' }), 'resposta.jpg');
    const answer = await call(person.token, 'PATCH', `/api/citizen/protocols/${protocolId}/pendings/${pendingId}/resolve-with-document`, body);
    check('responder: o documento é aceito', answer.status === 200, why(answer));
  } else {
    check('sem nada faltando, não diz "Falta algo"', view.card.status !== 'MISSING', brief(view));
    const fields = (await call(city.admin.token, 'GET', `/api/protocols/${protocolId}/data-fields`)).body?.data;
    const field = (Array.isArray(fields) ? fields : fields?.fields || []).find((item: any) => item.fieldKey === 'enderecoArvore');
    const refusal = await call(city.admin.token, 'PUT', `/api/protocols/${protocolId}/data-fields/${field?.id}/reject`, { rejectionReason: 'Endereço incompleto' });
    check('o servidor recusa o endereço da árvore', refusal.status === 200, why(refusal));
    view = await cardOf(city, protocolId);
    check('faltar campo: "Falta algo" com o nome certo', view.card.status === 'MISSING' && view.card.missing.some((item: any) => item.label === 'Endereço da Árvore'), brief(view));
    pendingId = (await openPendings(city, protocolId))[0]?.id;
    if (!pendingId) {
      const asked = await askCitizen(city, protocolId, view.card.askCitizenText, field);
      check('o servidor pede com o texto do cartão', asked.status === 201, why(asked));
      pendingId = asked.body?.data?.id;
    }
    const answer = await call(person.token, 'PATCH', `/api/citizen/protocols/${protocolId}/pendings/${pendingId}/resolve`, { resolution: `${person.street}, ${person.number}, perto da praça` });
    check('responder: o endereço é aceito', answer.status === 200, why(answer));
  }

  await runRoutines();
  view = await cardOf(city, protocolId);
  check('respondido: sai de "Falta algo" e pede para conferir a resposta', view?.card?.status === 'REVIEW' && view.card.nextStep?.code === 'REVIEW_ANSWER', brief(view));
  if (pendingId) {
    const settled = await settle(city, protocolId, pendingId);
    check('a equipe encerra a pendência', settled.status === 200, why(settled));
  }
  await runRoutines();
  view = await cardOf(city, protocolId);
  check('conferido: nada mais faltando nem para conferir ("Pronto")', view?.card?.status === 'READY', brief(view));
  check(options.expectAi ? 'o texto veio da IA' : 'o texto é o modelo pronto, sem IA', view?.card?.usedAi === options.expectAi && (options.expectAi ? Boolean(view.card.summary) : view.card.summary === null && view.card.reply.source === 'TEMPLATE'), {
    usouIa: view?.card?.usedAi, origem: view?.card?.reply?.source,
  });
  if (options.readerDown && left) check('sem leitor, o cartão avisa para conferir os documentos', view.card.checks.some((item: any) => item.code === 'DOCUMENTS_TO_CONFIRM'), brief(view));

  const feedback = await call(city.admin.token, 'POST', `/api/admin/readiness/${protocolId}/feedback`, { feedback: 'ACCEPTED' });
  check('o servidor avalia o cartão', feedback.status === 200, why(feedback));
  const status = async () => (await runAsTenant(city.id, async () => prisma.protocolSimplified.findFirst({ where: { id: protocolId }, select: { status: true } })))?.status;
  if ((await status()) !== 'PROGRESSO') await move(city, protocolId, 'PROGRESSO');
  const done = await move(city, protocolId, 'CONCLUIDO');
  check('decidir: o pedido é concluído', done.status === 200 && (await status()) === 'CONCLUIDO', why(done));
  const before = await runAsTenant(city.id, async () => prisma.protocolReadiness.findFirst({ where: { protocolId } }));
  await runRoutines();
  const after = await runAsTenant(city.id, async () => prisma.protocolReadiness.findFirst({ where: { protocolId } }));
  view = await cardOf(city, protocolId);
  check('encerrado: o cartão some e não é refeito', view?.card === null && view.reason === 'CLOSED' && before?.updatedAt.getTime() === after?.updatedAt.getTime(), brief(view));
  return protocolId;
}

// ------------------------------------------------------------------ cenário completo

export async function runScenarios(kit: Kit): Promise<void> {
  const { check, section, ai, reader } = kit;
  section('Preparo: dois municípios e os três serviços do catálogo');
  const a = await createCity('a');
  const b = await createCity('b');
  await setBalance(a, 100_000);
  await setBalance(b, 100_000);
  check('os três serviços existem nos dois municípios', PILOTS.every((key) => a.services[key]?.id && b.services[key]?.id));

  const person = async (city: City, options: Parameters<typeof createPerson>[1] = {}) => {
    const created = await createPerson(city, options);
    kit.secrets.push(...created.secrets);
    return created;
  };

  // ---------------------------------------------------------------- modo
  section('Modo do serviço');
  const first = await person(a);
  const manual = await submit(kit, a, first, 'PODA_CANTEIRO', formOf('PODA_CANTEIRO', first), []);
  await runRoutines();
  if (manual) {
    const view = await cardOf(a, manual.protocolId);
    check('serviço Manual (padrão) não ganha cartão', view?.mode === 'MANUAL' && view.card === null, brief(view));
  }
  for (const city of [a, b]) {
    for (const key of PILOTS) {
      const answer = await call(city.admin.token, 'PUT', `/api/admin/service-assist-mode/${city.services[key].id}`, { mode: 'ASSISTED' });
      if (answer.status !== 200) check(`ligar a ajuda em ${key}`, false, why(answer));
      if (city === a && key === 'MATRICULA_ESCOLAR') check('a matrícula avisa que nada dela vai para a IA', answer.body?.aiBlocked === true);
      if (city === a && key === 'PODA_CANTEIRO') check('poda pode usar IA', answer.body?.aiBlocked === false);
    }
  }
  const early = await call(a.admin.token, 'PUT', `/api/admin/service-assist-mode/${a.services.PODA_CANTEIRO.id}`, { mode: 'READY' });
  check('"Pronto" é recusado sem 30 pedidos avaliados', early.status === 409, why(early));

  // ---------------------------------------------------------------- entender
  section('Entender o pedido (IA ligada)');
  const talker = await person(a);
  const relative = await person(a);
  await runAsTenant(a.id, async () => prisma.familyComposition.create({ data: { headId: talker.id, memberId: relative.id, relationship: 'SPOUSE', status: 'ACTIVE', tenantId: a.id } as any }));
  let before = ai.calls.length;
  const text = `Oi, aqui é ${talker.name}, CPF ${cpfMask(talker.cpf)}. Tem umas árvores grandes na ${talker.street}, ${talker.number}, e meu marido ${relative.name.split(' ')[0]} pediu para ver. Meu fone é ${talker.secrets.find((item) => item.label === 'telefone')!.value}`;
  const guess = await call(talker.token, 'POST', '/api/citizen/assist/understand', { text });
  check('devolve opções de serviço para o relato', guess.status === 200 && guess.body?.data?.services?.length > 0, why(guess));
  check('a poda está entre as opções', guess.body?.data?.services?.some((item: any) => item.id === a.services.PODA_CANTEIRO.id));
  const detail = await call(talker.token, 'POST', '/api/citizen/assist/understand', { text, serviceId: a.services.PODA_CANTEIRO.id });
  check('sugere campos para o serviço escolhido', detail.body?.data?.services?.[0]?.assisted === true && Array.isArray(detail.body.data.services[0].fields), why(detail));
  check('a IA foi chamada neste passo', ai.calls.length > before, { chamadas: ai.calls.length - before });
  before = ai.calls.length;
  const child = await call(talker.token, 'POST', '/api/citizen/assist/understand', { text: `Quero matricular minha filha na escola, ela tem 6 anos`, serviceId: a.services.MATRICULA_ESCOLAR.id });
  check('matrícula: funciona e não chama a IA', child.status === 200 && ai.calls.length === before, { chamadas: ai.calls.length - before });

  // ---------------------------------------------------------------- fichas
  section('Meus dados: ficha do negócio');
  const owner = await person(a);
  const business = formOf('ALVARA_FUNCIONAMENTO', owner);
  kit.secrets.push(...business.secrets);
  const saved = await call(owner.token, 'POST', '/api/citizen/data-cards', {
    kind: 'NEGOCIO', label: 'Minha padaria', serviceId: a.services.ALVARA_FUNCIONAMENTO.id,
    data: { cnpj: business.data.cnpj, razaoSocial: business.data.razaoSocial, nomeFantasia: business.data.nomeFantasia, endereco: business.data.enderecoEstabelecimento },
  });
  const cardId = saved.body?.card?.id as string;
  check('guarda a ficha', saved.status === 201, why(saved));
  const row = await runAsTenant(a.id, async () => prisma.citizenDataCard.findFirst({ where: { id: cardId } }));
  check('no banco, o conteúdo está cifrado', Boolean(row) && findPersonal(JSON.stringify(row), business.secrets).length === 0);
  const forService = await call(owner.token, 'GET', `/api/citizen/data-cards/for-service/${a.services.ALVARA_FUNCIONAMENTO.id}`);
  const filled = new Set((forService.body?.options?.[0]?.suggestions || []).map((item: any) => item.fieldId));
  check('CNPJ, razão social, nome e endereço não precisam ser digitados de novo', ['cnpj', 'razaoSocial', 'nomeFantasia', 'enderecoEstabelecimento'].every((id) => filled.has(id)), [...filled]);
  const poda = await call(owner.token, 'GET', `/api/citizen/data-cards/for-service/${a.services.MATRICULA_ESCOLAR.id}`);
  check('matrícula não usa ficha', poda.body?.options?.length === 0, why(poda));

  // ---------------------------------------------------------------- D3.1
  let protocolOfA = '';
  for (const pilot of PILOTS) {
    section(`Pedido completo, IA ligada: ${a.services[pilot].name}`);
    before = ai.calls.length;
    const id = await flow(kit, a, await person(a), pilot, { expectAi: pilot !== 'MATRICULA_ESCOLAR' });
    protocolOfA ||= id || '';
    const calls = ai.calls.length - before;
    check(pilot === 'MATRICULA_ESCOLAR' ? 'nenhuma chamada à IA' : 'a IA foi chamada', pilot === 'MATRICULA_ESCOLAR' ? calls === 0 : calls > 0, { chamadas: calls });
  }
  section('O texto da IA volta com o dado certo');
  const restored = await runAsTenant(a.id, async () => prisma.protocolReadiness.findMany({ where: { usedAi: true } }));
  check('nenhum código [PESSOA_1] sobra no resumo gravado', restored.length > 0 && restored.every((item) => !/\[[A-Z]+_\d+\]/.test(`${item.summary}${item.suggestedReply}`)), { cartões: restored.length });

  section('Pedido completo no segundo município');
  const personB = await person(b);
  const protocolOfB = await flow(kit, b, personB, 'ALVARA_FUNCIONAMENTO', { expectAi: true });
  check('pedido do município B criado', Boolean(protocolOfB));

  // ---------------------------------------------------------------- D3.2
  const modes: Array<{ name: string; start: () => Promise<unknown> | void; stop: () => Promise<unknown> | void; consent?: boolean | null; calls: 'none' | 'some'; ai: boolean; readerDown?: boolean }> = [
    { name: 'IA desligada', start: () => setAiEnabled(false), stop: () => setAiEnabled(true), calls: 'none', ai: false },
    { name: 'sem créditos', start: () => setBalance(a, 0), stop: () => setBalance(a, 100_000), calls: 'none', ai: false },
    { name: 'consentimento negado', start: () => undefined, stop: () => undefined, consent: false, calls: 'none', ai: false },
    { name: 'consentimento sem resposta', start: () => undefined, stop: () => undefined, consent: null, calls: 'none', ai: false },
    { name: 'resposta quebrada da IA', start: () => void (ai.mode = 'BROKEN'), stop: () => void (ai.mode = 'OK'), calls: 'some', ai: false },
    { name: 'leitor de documentos fora do ar', start: () => void (reader.down = true), stop: () => void (reader.down = false), calls: 'some', ai: true, readerDown: true },
  ];
  for (const mode of modes) {
    await mode.start();
    for (const pilot of PILOTS) {
      section(`${mode.name}: ${a.services[pilot].name}`);
      const who = await person(a, { consent: mode.consent });
      before = ai.calls.length;
      const help = await call(who.token, 'POST', '/api/citizen/assist/understand', { text: `Preciso de ajuda. Sou ${who.name}, moro na ${who.street}, ${who.number}.`, serviceId: a.services[pilot].id });
      check('a ajuda para preencher responde sem erro', help.status === 200, why(help));
      if (mode.readerDown) {
        const photo = await reader.photo(['CADASTRO NACIONAL DA PESSOA JURÍDICA']);
        const body = new FormData();
        body.append('serviceId', a.services[pilot].id);
        body.append('document', 'Cartão CNPJ');
        body.append('file', new Blob([new Uint8Array(photo.image)], { type: 'image/jpeg' }), 'foto.jpg');
        const read = await call(who.token, 'POST', '/api/citizen/assist/read-document', body);
        check('a foto não lida vira aviso, não erro', read.status === 200 && read.body?.data?.read === false, why(read));
      }
      await flow(kit, a, who, pilot, { expectAi: mode.ai && pilot !== 'MATRICULA_ESCOLAR', readerDown: mode.readerDown });
      const calls = ai.calls.length - before;
      const none = mode.calls === 'none' || pilot === 'MATRICULA_ESCOLAR';
      check(none ? 'nenhuma chamada à IA' : 'a IA foi chamada', none ? calls === 0 : calls > 0, { chamadas: calls });
    }
    await mode.stop();
  }
  // o rodízio de respostas ruins precisa ter passado por todas
  section('Respostas quebradas, uma a uma');
  ai.mode = 'BROKEN';
  for (const reply of BROKEN_REPLIES) {
    const who = await person(a);
    const sent = await submit(kit, a, who, 'PODA_CANTEIRO', formOf('PODA_CANTEIRO', who), []);
    before = ai.calls.length;
    await runRoutines();
    const view = sent && (await cardOf(a, sent.protocolId));
    check(`${reply} (rodízio): cartão completo pelas regras`, Boolean(view?.card) && !view.card.usedAi && view.card.reply.source === 'TEMPLATE' && ai.calls.length > before, brief(view));
  }
  ai.mode = 'OK';

  section('Leitura da foto na hora (leitor funcionando)');
  const certificate = await reader.photo(formOf('MATRICULA_ESCOLAR', talker).linesOf('Certidão de nascimento'));
  const readBody = new FormData();
  readBody.append('serviceId', a.services.MATRICULA_ESCOLAR.id);
  readBody.append('document', 'Certidão de nascimento');
  readBody.append('file', new Blob([new Uint8Array(certificate.image)], { type: 'image/jpeg' }), 'certidao.jpg');
  before = ai.calls.length;
  const read = await call(talker.token, 'POST', '/api/citizen/assist/read-document', readBody);
  const suggested = (read.body?.data?.suggestions || []).map((item: any) => item.fieldId);
  check('a certidão preenche nome e nascimento da criança', ['nomeAluno', 'dataNascimentoAluno'].every((id) => suggested.includes(id)), { tipo: read.body?.data?.documentKind, campos: suggested });
  check('a leitura não chama a IA', ai.calls.length === before);

  await locationScenario(kit, a, person);
  await counterScenario(kit, a, person);
  await isolationScenario(kit, a, b, { owner, cardId, protocolOfA, personB });
  await metricsScenario(kit, a, owner);
  await receiptScenario(kit, a, b);
}

type NewPerson = (city: City, options?: Parameters<typeof createPerson>[1]) => Promise<Person>;

// ------------------------------------------------------------------ ponto 1: falta só o local

async function locationScenario(kit: Kit, city: City, person: NewPerson) {
  const { check, section } = kit;
  const poda = city.services.PODA_CANTEIRO;
  section('Ponto 1: falta só o local');
  const who = await person(city);
  const plain = await submit(kit, city, who, 'PODA_CANTEIRO', formOf('PODA_CANTEIRO', who), []);
  await runRoutines();
  let view = plain && (await cardOf(city, plain.protocolId));
  const stored = plain && (await runAsTenant(city.id, async () => prisma.protocolSimplified.findFirst({ where: { id: plain.protocolId }, select: { latitude: true, address: true } })));
  check('o pedido de poda sem ponto no mapa fica sem local gravado', stored?.latitude === null && stored?.address === null);
  // decisão: o endereço da árvore já é campo obrigatório e o balcão não pede ponto no mapa
  check('poda sem ponto no mapa: o cartão não acusa falta de local', Boolean(view?.card) && !view.card.missing.some((item: any) => item.kind === 'LOCATION'), brief(view));

  // com a coluna ligada a regra vale para qualquer serviço
  await runAsTenant(city.id, async () => prisma.serviceSimplified.update({ where: { id: poda.id }, data: { requiresSpecificLocation: true } }));
  const other = await person(city);
  const sent = await submit(kit, city, other, 'PODA_CANTEIRO', formOf('PODA_CANTEIRO', other), []);
  if (!sent) return;
  await runRoutines();
  view = await cardOf(city, sent.protocolId);
  check('serviço que exige local: falta só o local', view?.card?.status === 'MISSING' && view.card.missing.length === 1 && view.card.missing[0].kind === 'LOCATION', brief(view));
  const asked = await askCitizen(city, sent.protocolId, view.card.askCitizenText, undefined, true);
  check('o servidor pede o local ao cidadão', asked.status === 201, why(asked));
  const answer = await call(other.token, 'PATCH', `/api/citizen/protocols/${sent.protocolId}/pendings/${asked.body?.data?.id}/resolve`, { resolution: `Fica na ${other.street}, ${other.number}, em frente à praça` });
  check('o cidadão responde o local por escrito', answer.status === 200, why(answer));
  await runRoutines();
  view = await cardOf(city, sent.protocolId);
  check('depois da resposta o cartão sai de "Falta algo"', view?.card?.status !== 'MISSING', brief(view));
  const settled = await settle(city, sent.protocolId, asked.body?.data?.id);
  await runRoutines();
  view = await cardOf(city, sent.protocolId);
  check('depois que a equipe aceita a resposta, sai de "Falta algo"', settled.status === 200 && view?.card?.status !== 'MISSING', brief(view));
  const pin = await call(city.admin.token, 'PUT', `/api/map/protocols/${sent.protocolId}/location`, { latitude: -25.3935, longitude: -51.4562 });
  await runRoutines();
  view = await cardOf(city, sent.protocolId);
  check('quando o servidor marca o ponto no mapa, sai de "Falta algo"', pin.status === 200 && view?.card?.status !== 'MISSING', brief(view));

  const third = await person(city);
  const pinned = await submit(kit, city, third, 'PODA_CANTEIRO', formOf('PODA_CANTEIRO', third), [], { locationData: pinAt(third) });
  await runRoutines();
  view = pinned && (await cardOf(city, pinned.protocolId));
  check('pedido com ponto no mapa já nasce sem falta de local', view?.card?.checks.some((item: any) => item.code === 'LOCATION' && item.result === 'OK'), brief(view));
  await runAsTenant(city.id, async () => prisma.serviceSimplified.update({ where: { id: poda.id }, data: { requiresSpecificLocation: false } }));
}

// ------------------------------------------------------------------ ponto 2: balcão

async function counterScenario(kit: Kit, city: City, person: NewPerson) {
  const { check, section } = kit;
  for (const pilot of ['ALVARA_FUNCIONAMENTO', 'MATRICULA_ESCOLAR'] as const) {
    section(`Ponto 2: balcão, ${city.services[pilot].name}`);
    const who = await person(city);
    const form = formOf(pilot, who);
    kit.secrets.push(...form.secrets);
    const names = city.services[pilot].documents.filter((item) => item.required).map((item) => item.name);
    const left = names[0];
    // fora da ordem do serviço e com o nome do arquivo de OUTRO documento: só `documentTypes` diz qual é qual
    const order = names.slice(1).reverse();
    const files = await attach(kit, form, order, (_name, i) => `${order[(i + 1) % order.length]}.jpg`);
    const answer = await call(city.admin.token, 'POST', `/api/citizen/services/${city.services[pilot].id}/request`, requestBody(form, files, { adminCitizenId: who.id }));
    check('o pedido do balcão entra', answer.status === 201, why(answer));
    if (answer.status !== 201) continue;
    const protocolId = answer.body.protocol.id as string;
    kit.secrets.push({ label: 'número do pedido', value: answer.body.protocol.number }, { label: 'identificador do pedido', value: protocolId });
    const saved = await runAsTenant(city.id, async () =>
      prisma.protocolSimplified.findFirst({ where: { id: protocolId }, select: { channel: true, createdById: true, citizenId: true, documentFiles: { select: { documentType: true, fileUrl: true, status: true } } } })
    );
    check('fica no nome da pessoa, com o servidor que atendeu', saved?.channel === 'BALCAO' && saved.citizenId === who.id && saved.createdById === city.admin.id);
    const wrong: string[] = [];
    for (const file of files) {
      const rows = saved!.documentFiles.filter((item) => item.documentType === file.documentName && item.fileUrl);
      const disk = rows.length === 1 ? path.join(kit.root, rows[0].fileUrl!.replace(/^\/+/, '')) : '';
      // sharp a partir da memória: no Windows ele segura o arquivo aberto
      const width = disk && fs.existsSync(disk) ? (await sharp(fs.readFileSync(disk)).metadata()).width : null;
      if (width !== file.width) wrong.push(file.documentName);
    }
    check(`cada um dos ${files.length} arquivos ficou no documento certo`, wrong.length === 0, { errados: wrong });
    check('só o documento não entregue fica pendente', saved!.documentFiles.filter((item) => !item.fileUrl).map((item) => item.documentType).join() === left, saved!.documentFiles.filter((item) => !item.fileUrl).map((item) => item.documentType));
    await runRoutines();
    const view = await cardOf(city, protocolId);
    check('o cartão aponta só esse documento', view?.card?.missing?.length === 1 && view.card.missing[0].label === left, brief(view));
    check('o cartão confirma os documentos lidos', Boolean(view?.card?.checks.some((item: any) => item.code === 'DOCUMENT_KIND' && item.result === 'OK')) || !view?.card?.checks.some((item: any) => item.code === 'DOCUMENTS_TO_CONFIRM'), brief(view));
    check('a leitura não acusa documento trocado', Boolean(view?.card) && !view.card.checks.some((item: any) => item.code === 'DOCUMENT_KIND' && item.result === 'WARN'), brief(view));
  }
}

// ------------------------------------------------------------------ D3.3

async function isolationScenario(kit: Kit, a: City, b: City, known: { owner: Person; cardId: string; protocolOfA: string; personB: Person }) {
  const { check, section } = kit;
  section('Um município não alcança o outro');
  const refused = (answer: Answer) => [401, 403, 404].includes(answer.status);
  const tries: Array<[string, Promise<Answer>]> = [
    ['cartão do pedido', call(b.admin.token, 'GET', `/api/admin/readiness/${known.protocolOfA}`)],
    ['refazer o cartão', call(b.admin.token, 'POST', `/api/admin/readiness/${known.protocolOfA}/refresh`)],
    ['avaliar o cartão', call(b.admin.token, 'POST', `/api/admin/readiness/${known.protocolOfA}/feedback`, { feedback: 'CORRECTED' })],
    ['fichas pelo balcão', call(b.admin.token, 'GET', `/api/admin/citizen-cards/${known.owner.id}/for-service/${b.services.ALVARA_FUNCIONAMENTO.id}`)],
    ['confirmar ficha pelo balcão', call(b.admin.token, 'POST', `/api/admin/citizen-cards/${known.owner.id}/${known.cardId}/confirm`)],
    ['confirmar ficha pelo portal', call(known.personB.token, 'POST', `/api/citizen/data-cards/${known.cardId}/confirm`)],
    ['alterar ficha', call(known.personB.token, 'PUT', `/api/citizen/data-cards/${known.cardId}`, { label: 'Outra' })],
    ['apagar ficha', call(known.personB.token, 'DELETE', `/api/citizen/data-cards/${known.cardId}`)],
    ['ficha com serviço do outro', call(known.personB.token, 'GET', `/api/citizen/data-cards/for-service/${a.services.ALVARA_FUNCIONAMENTO.id}`)],
    ['entender com serviço do outro', call(known.personB.token, 'POST', '/api/citizen/assist/understand', { text: 'preciso de poda', serviceId: a.services.PODA_CANTEIRO.id })],
    ['entender em nome de pessoa do outro', call(b.admin.token, 'POST', '/api/admin/assist/understand', { text: 'preciso de poda', citizenId: known.owner.id })],
    ['ver o modo do serviço', call(b.admin.token, 'GET', `/api/admin/service-assist-mode/${a.services.PODA_CANTEIRO.id}`)],
    ['mudar o modo do serviço', call(b.admin.token, 'PUT', `/api/admin/service-assist-mode/${a.services.PODA_CANTEIRO.id}`, { mode: 'MANUAL' })],
    ['medir com serviço do outro', call(b.admin.token, 'POST', '/api/assist-metrics', { event: 'STAFF_ASKED_CITIZEN', serviceId: a.services.PODA_CANTEIRO.id })],
    ['sessão de B dizendo que é A', call(b.admin.token, 'GET', `/api/admin/readiness/${known.protocolOfA}`, undefined, { 'X-Tenant-Slug': a.slug })],
    ['cidadão de B dizendo que é A', call(known.personB.token, 'GET', '/api/citizen/data-cards', undefined, { 'X-Tenant-Slug': a.slug })],
  ];
  for (const [label, attempt] of tries) {
    const answer = await attempt;
    check(`recusado: ${label}`, refused(answer), { http: answer.status });
  }
  const list = await call(known.personB.token, 'GET', '/api/citizen/data-cards');
  check('a lista de fichas de B não traz a de A', list.status === 200 && !JSON.stringify(list.body).includes(known.cardId));
  const [receiptsA, receiptsB] = [await call(a.admin.token, 'GET', '/api/admin/ai-receipts?pageSize=100'), await call(b.admin.token, 'GET', '/api/admin/ai-receipts?pageSize=100')];
  const idsA = new Set((receiptsA.body?.receipts || []).map((item: any) => item.id));
  check('cada um vê os seus recibos, sem mistura', idsA.size > 0 && receiptsB.body?.receipts?.length > 0 && !receiptsB.body.receipts.some((item: any) => idsA.has(item.id)));
  const filtered = await call(b.admin.token, 'GET', `/api/admin/ai-receipts?protocolId=${known.protocolOfA}`);
  check('filtrar recibos pelo pedido do outro não traz nada', filtered.body?.total === 0);
  const same = await runAsTenant(a.id, async () => prisma.citizenDataCard.findFirst({ where: { id: known.cardId } }));
  check('a ficha de A continua igual', same?.label === 'Minha padaria');
  const own = await runAsTenant(a.id, async () => prisma.protocolReadiness.findFirst({ where: { protocolId: known.protocolOfA }, select: { feedback: true } }));
  check('a avaliação do cartão de A continua igual', own?.feedback === 'ACCEPTED');
  const colleague = await createPerson(a);
  kit.secrets.push(...colleague.secrets);
  check('no mesmo município, outra pessoa também não abre a ficha', refused(await call(colleague.token, 'POST', `/api/citizen/data-cards/${known.cardId}/confirm`)));
  check('servidor não abre as fichas pela rota do cidadão', refused(await call(a.admin.token, 'GET', '/api/citizen/data-cards')));
}

// ------------------------------------------------------------------ medição e recibos

async function metricsScenario(kit: Kit, city: City, person: Person) {
  const { check, section } = kit;
  section('Medição sem dado pessoal');
  const serviceId = city.services.PODA_CANTEIRO.id;
  const numbers = { serviceId, durationMs: 60_000, fieldsTotal: 4, fieldsTyped: 1, fieldsSuggested: 3, fieldsCorrected: 1 };
  const own = await call(person.token, 'POST', '/api/assist-metrics', { event: 'CITIZEN_REQUEST_SENT', ...numbers });
  check('o envio do cidadão é medido', own.status === 204, why(own));
  const counter = await call(city.admin.token, 'POST', '/api/assist-metrics', { event: 'COUNTER_REQUEST_SENT', ...numbers });
  check('o envio do balcão é medido', counter.status === 204, why(counter));
  const extra = await call(person.token, 'POST', '/api/assist-metrics', { event: 'CITIZEN_REQUEST_SENT', ...numbers, nome: person.name });
  check('campo a mais (nome) é recusado', extra.status === 400, why(extra));
  const rows = await runAsTenant(city.id, async () => prisma.assistMetricEvent.findMany({}));
  check('as avaliações do cartão também foram medidas', rows.some((item) => item.event === 'CARD_ACCEPTED'));
  check('nada pessoal na medição', findPersonal(JSON.stringify(rows), kit.secrets).length === 0, findPersonal(JSON.stringify(rows), kit.secrets));
}

async function receiptScenario(kit: Kit, a: City, b: City) {
  const { check, section, ai } = kit;
  section('Recibos e o que saiu para a IA');
  const rows = await prisma_receipts([a.id, b.id]);
  const sent = rows.filter((item) => item.outcome !== 'BLOCKED');
  check('um recibo para cada envio, nem mais nem menos', sent.length === ai.calls.length, { recibos: sent.length, envios: ai.calls.length });
  check('nenhum recibo ficou sem resultado', !rows.some((item) => item.outcome === 'PENDING'), rows.filter((item) => item.outcome === 'PENDING').length);
  check('nenhum recibo da Educação', !rows.some((item) => item.departmentCode === 'EDUCACAO' && item.outcome !== 'BLOCKED'));
  // o recibo aponta para o pedido e a pessoa de propósito (seção 3.7); o resto não pode ter nada
  const contents = JSON.stringify(rows.map(({ protocolId: _p, citizenId: _c, ...rest }) => rest));
  check('nenhum valor pessoal nos recibos', findPersonal(contents, kit.secrets).length === 0, findPersonal(contents, kit.secrets));
  const leaks: Record<string, number> = {};
  for (const item of ai.calls) for (const label of findPersonal(item.raw, kit.secrets)) leaks[label] = (leaks[label] || 0) + 1;
  check(`nenhum valor pessoal nos ${ai.calls.length} envios à IA`, ai.calls.length > 0 && Object.keys(leaks).length === 0, leaks);
  // a própria régua precisa funcionar
  const sample = kit.secrets.filter((item) => ['nome', 'CPF', 'telefone', 'rua', 'CNPJ', 'nome da criança'].includes(item.label));
  check('a régua acha cada tipo de valor quando ele está lá', sample.every((item) => findPersonal(JSON.stringify({ x: `texto ${item.value} fim` }), [item]).length === 1));
}

const prisma_receipts = async (tenantIds: string[]) => {
  const all = [];
  for (const id of tenantIds) all.push(...(await runAsTenant(id, async () => prisma.aiEgressReceipt.findMany({}))));
  return all;
};
