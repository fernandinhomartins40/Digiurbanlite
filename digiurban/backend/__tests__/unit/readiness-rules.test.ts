import {
  evaluateReadiness,
  NOTICE_CODES,
  readinessInputHash,
  ReadinessDocument,
  ReadinessInput,
  ReadinessReading,
} from '../../src/services/readiness/rules';
import { isTransitionAllowed } from '../../src/config/protocol-status.config';
import { economicDevelopmentServices } from '../../src/catalog/services/economic-development.seed';
import { educationServices } from '../../src/catalog/services/education.seed';
import { publicServices } from '../../src/catalog/services/public-services.seed';
import { expandRequiredDocuments } from '../../src/shared/constants/required-documents';

// dados fictícios
const NOW = new Date('2027-03-10T12:00:00Z');
const CPF = '52998224725';
const CNPJ = '11222333000181';

function catalogService(moduleType: string) {
  const item = [...publicServices, ...economicDevelopmentServices, ...educationServices].find((s) => s.moduleType === moduleType)!;
  return {
    id: `srv-${moduleType}`,
    name: item.name,
    description: item.description,
    serviceType: item.serviceType,
    moduleType: item.moduleType,
    formSchema: item.formSchema,
    requiresDocuments: item.requiresDocuments,
    requiredDocuments: expandRequiredDocuments(item.requiredDocuments as any) as unknown,
  };
}

const requiredNames = (moduleType: string) =>
  ((catalogService(moduleType).requiredDocuments as any[]) || []).map((item) => item.name as string);

function sentDocuments(moduleType: string): ReadinessDocument[] {
  return requiredNames(moduleType).map((documentType, index) => ({
    id: `doc-${index}`,
    documentType,
    isRequired: true,
    status: 'UPLOADED',
    fileName: `arquivo-${index}.jpg`,
    fileUrl: `/uploads/arquivo-${index}.jpg`,
  }));
}

function reading(document: ReadinessDocument, extra: Partial<ReadinessReading> = {}): ReadinessReading {
  return {
    documentId: document.id,
    fileKey: document.fileUrl!,
    status: 'DONE',
    detectedKind: 'DESCONHECIDO',
    nameMatch: 'NOT_FOUND',
    cpfMatch: 'NOT_FOUND',
    textQuality: 0.95,
    lineCount: 20,
    ...extra,
  };
}

function build(moduleType: string, customData: unknown, extra: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    now: NOW,
    protocol: { id: 'p1', status: 'VINCULADO', description: 'Pedido de teste', customData },
    service: catalogService(moduleType),
    citizen: { name: 'Maria Teste da Silva', cpf: CPF },
    documents: [],
    readings: [],
    pendings: [],
    ...extra,
  };
}

const PODA = { citizenId: 'c1', enderecoArvore: 'Rua das Flores, 10', localizacao: 'Calçada', motivoPoda: 'Galhos Baixos', _meta: {}, _geoSource: 'none' };
const ALVARA = {
  cnpj: CNPJ,
  razaoSocial: 'Padaria Teste Ltda',
  nomeFantasia: 'Padaria Teste',
  ramoAtividade: 'Comércio',
  atividadePrincipal: 'Padaria',
  enderecoEstabelecimento: 'Rua Central, 1',
  areaEstabelecimento: 80,
};
const MATRICULA = {
  nomeAluno: 'João Teste da Silva',
  dataNascimentoAluno: '2020-05-01',
  sexoAluno: 'Masculino',
  grauParentesco: 'Mãe',
  escolaPreferencial: 'Escola Teste',
  serie: 'Pré I',
  turnoDesejado: 'Matutino',
  possuiNecessidadesEspeciais: false,
};

function matricula(identity: Partial<ReadinessReading> = {}): ReadinessInput {
  const documents = sentDocuments('MATRICULA_ESCOLAR');
  return build('MATRICULA_ESCOLAR', MATRICULA, {
    documents,
    readings: [
      // certidão da criança: o nome comparado é o do responsável, não vale como divergência
      reading(documents[0], { detectedKind: 'CERTIDAO', nameMatch: 'NO_MATCH' }),
      reading(documents[1], { detectedKind: 'CNH', nameMatch: 'MATCH', cpfMatch: 'MATCH', ...identity }),
      reading(documents[2], { detectedKind: 'COMPROVANTE_RESIDENCIA', nameMatch: 'MATCH' }),
      reading(documents[3]),
    ],
  });
}

const check = (input: ReadinessInput, code: string) => evaluateReadiness(input).checks.find((item) => item.code === code);

describe('pronto para decidir: Poda de Árvore em Canteiro', () => {
  it('completo', () => {
    const result = evaluateReadiness(build('PODA_CANTEIRO', PODA));
    expect(result.status).toBe('READY');
    expect(result.missing).toEqual([]);
    expect(result.nextStep).toMatchObject({ code: 'START', targetStatus: 'PROGRESSO' });
  });

  it('incompleto', () => {
    const result = evaluateReadiness(build('PODA_CANTEIRO', { ...PODA, enderecoArvore: '  ' }));
    expect(result.status).toBe('MISSING');
    expect(result.missing).toEqual([{ kind: 'FIELD', label: 'Endereço da Árvore', reason: 'NOT_SENT' }]);
    expect(result.nextStep).toMatchObject({ code: 'ASK_CITIZEN', targetStatus: 'PENDENCIA' });
  });

  it('divergente: serviço exige local e só há o endereço de casa', () => {
    const input = build('PODA_CANTEIRO', PODA);
    input.service.requiresSpecificLocation = true;
    expect(evaluateReadiness(input).status).toBe('MISSING');
    Object.assign(input.protocol, { address: 'Rua da Casa, 5', locationType: 'CITIZEN_ADDRESS' });
    expect(evaluateReadiness(input).status).toBe('REVIEW');
    Object.assign(input.protocol, { latitude: -25.1, longitude: -51.1, locationType: 'MANUAL_PIN' });
    expect(evaluateReadiness(input).status).toBe('READY');
  });
});

describe('pronto para decidir: Alvará de Funcionamento', () => {
  it('completo só com PDF: pronto, com aviso para conferir', () => {
    const documents = sentDocuments('ALVARA_FUNCIONAMENTO');
    const result = evaluateReadiness(
      build('ALVARA_FUNCIONAMENTO', ALVARA, { documents, readings: documents.map((item) => reading(item, { status: 'SKIPPED' })) })
    );
    expect(result.status).toBe('READY');
    expect(result.checks.find((item) => item.code === 'DOCUMENTS_TO_CONFIRM')?.result).toBe('WARN');
  });

  it('incompleto: falta um documento e outro foi recusado', () => {
    const documents = sentDocuments('ALVARA_FUNCIONAMENTO').slice(0, 4);
    documents[0].status = 'REJECTED';
    const result = evaluateReadiness(build('ALVARA_FUNCIONAMENTO', ALVARA, { documents }));
    expect(result.status).toBe('MISSING');
    expect(result.missing).toEqual([
      { kind: 'DOCUMENT', label: 'Cartão CNPJ', reason: 'REJECTED' },
      { kind: 'DOCUMENT', label: 'Auto de vistoria do Corpo de Bombeiros (AVCB)', reason: 'NOT_SENT' },
    ]);
  });

  it('divergente: CNPJ com dígito errado e comprovante que parece outro documento', () => {
    const documents = sentDocuments('ALVARA_FUNCIONAMENTO');
    const input = build('ALVARA_FUNCIONAMENTO', { ...ALVARA, cnpj: '11222333000182' }, { documents });
    const result = evaluateReadiness(input);
    expect(result.status).toBe('REVIEW');
    expect(result.checks.find((item) => item.code === 'FIELD_VALUES')?.detail).toContain('CNPJ');
    expect(JSON.stringify(result.checks)).not.toContain('11222333000182');

    input.protocol.customData = ALVARA;
    input.readings = [reading(documents[2], { detectedKind: 'CNH' })];
    expect(check(input, 'DOCUMENT_KIND')?.result).toBe('WARN');
    expect(evaluateReadiness(input).status).toBe('REVIEW');
  });

  it('aceita CNPJ com letras', () => {
    const input = build('ALVARA_FUNCIONAMENTO', { ...ALVARA, cnpj: '12.ABC.345/01DE-35' });
    expect(check(input, 'FIELD_VALUES')?.result).toBe('OK');
  });
});

describe('pronto para decidir: Matrícula Escolar', () => {
  it('completo: CNH vale como identidade e a certidão da criança não acusa o responsável', () => {
    const result = evaluateReadiness(matricula());
    expect(result.status).toBe('READY');
    expect(result.checks.find((item) => item.code === 'IDENTITY')?.result).toBe('OK');
    expect(result.checks.some((item) => item.code === 'DOCUMENTS_TO_CONFIRM')).toBe(false);
  });

  it('incompleto: sem a certidão e sem a série', () => {
    const input = matricula();
    input.documents = input.documents.slice(1);
    input.protocol.customData = { ...MATRICULA, serie: '' };
    const result = evaluateReadiness(input);
    expect(result.status).toBe('MISSING');
    expect(result.missing.map((item) => item.label)).toEqual(['Série/Ano pretendido', 'Certidão de nascimento']);
  });

  it('divergente: CPF, nome ou foto ilegível viram "conferir", nunca recusa', () => {
    for (const extra of [
      { cpfMatch: 'NO_MATCH' },
      { nameMatch: 'NO_MATCH' },
      { nameMatch: 'PARTIAL', cpfMatch: 'NOT_FOUND' },
      { lineCount: 0 },
      { status: 'FAILED' },
    ]) {
      const result = evaluateReadiness(matricula(extra));
      expect(result.status).toBe('REVIEW');
      expect(result.missing).toEqual([]);
      expect(result.nextStep?.code).toBe('REVIEW_POINTS');
    }
  });

  it('o que uma pessoa aprovou ou a leitura de um envio antigo não geram divergência', () => {
    const approved = matricula({ cpfMatch: 'NO_MATCH' });
    approved.documents[1].status = 'APPROVED';
    expect(evaluateReadiness(approved).status).toBe('READY');

    const old = matricula({ cpfMatch: 'NO_MATCH', fileKey: '/uploads/antigo.jpg' });
    expect(evaluateReadiness(old).status).toBe('READY');
  });
});

describe('documentos', () => {
  it('nome antigo do catálogo atende ao documento atual', () => {
    const input = matricula();
    input.documents[2].documentType = 'Comprovante de Endereço';
    input.documents[1].documentType = 'RG';
    expect(check(input, 'REQUIRED_DOCUMENTS')?.result).toBe('OK');
  });

  it('opcional ausente não falta; pedido pela equipe fora da lista falta', () => {
    const input = build('PODA_CANTEIRO', PODA);
    Object.assign(input.service, { requiresDocuments: true, requiredDocuments: JSON.stringify([{ name: 'Fotos do local', required: false }]) });
    expect(evaluateReadiness(input).status).toBe('READY');
    input.documents = [{ id: 'x', documentType: 'Procuração', isRequired: true, status: 'PENDING' }];
    expect(evaluateReadiness(input).missing).toEqual([{ kind: 'DOCUMENT', label: 'Procuração', reason: 'NOT_SENT' }]);
  });

  it('foto do local sem texto não é ilegível', () => {
    const input = build('PODA_CANTEIRO', PODA);
    input.documents = [{ id: 'x', documentType: 'Fotos do local', isRequired: false, status: 'UPLOADED', fileUrl: '/f.jpg' }];
    input.readings = [reading(input.documents[0], { lineCount: 0, textQuality: 0 })];
    expect(evaluateReadiness(input).status).toBe('READY');
  });

  it('documento pedido por uma etapa também é obrigatório', () => {
    const input = build('PODA_CANTEIRO', PODA, {
      stages: [{ id: 's1', stageName: 'Análise', stageOrder: 1, status: 'IN_PROGRESS', metadata: { requiredDocumentTypes: ['Laudo técnico'] } }],
    });
    input.service.requiresDocuments = true;
    expect(evaluateReadiness(input).missing.map((item) => item.label)).toEqual(['Laudo técnico']);
  });
});

describe('formulário', () => {
  it('lê a lista `fields`, aceita "não" e zero, e acha a descrição que o assistente guarda no pedido', () => {
    const input = build('PODA_CANTEIRO', { a: false, b: 0 });
    input.service.formSchema = {
      fields: [
        { id: 'a', label: 'Tem fio?', type: 'checkbox', required: true },
        { id: 'b', label: 'Quantos?', type: 'number', required: true },
        { id: 'descricao', label: 'Descrição', type: 'text', required: true },
        { id: 'citizen_name', label: 'Nome', type: 'text', required: true },
      ],
    };
    expect(evaluateReadiness(input).status).toBe('READY');
    input.protocol.description = input.service.description;
    expect(evaluateReadiness(input).missing.map((item) => item.label)).toEqual(['Descrição']);
  });

  it('campo recusado pela equipe volta como falta', () => {
    const input = build('PODA_CANTEIRO', PODA, {
      dataFields: [{ fieldKey: 'motivoPoda', fieldLabel: 'motivoPoda', fieldValue: 'Outro', status: 'REJECTED' }],
    });
    expect(evaluateReadiness(input).missing).toEqual([{ kind: 'FIELD', label: 'Motivo da Poda', reason: 'REJECTED' }]);
  });
});

describe('pendências, prazo e pedido repetido', () => {
  const pending = { id: 'pe1', type: 'INFORMATION' as const, status: 'OPEN' as const, title: 'Informar o ponto de referência', blocksProgress: true };

  it('pendência com o cidadão espera; respondida ou da equipe pede conferência; que não trava só avisa', () => {
    const at = (extra: object) => evaluateReadiness(build('PODA_CANTEIRO', PODA, { pendings: [{ ...pending, ...extra }] }));
    expect(at({})).toMatchObject({ status: 'MISSING', nextStep: { code: 'WAIT_CITIZEN', targetStatus: null } });
    expect(at({ status: 'UNDER_REVIEW' })).toMatchObject({ status: 'REVIEW', nextStep: { code: 'REVIEW_ANSWER' } });
    expect(at({ type: 'INSPECTION' }).status).toBe('REVIEW');
    expect(at({ blocksProgress: false }).status).toBe('READY');
    expect(at({ status: 'RESOLVED' }).status).toBe('READY');
  });

  it('prazo vencido e pedido repetido são só aviso', () => {
    const input = build('PODA_CANTEIRO', PODA, {
      sla: { expectedEndDate: '2027-03-01T00:00:00Z' },
      similarProtocols: [
        { id: 'p1', number: '2027-1', status: 'VINCULADO' },
        { id: 'p2', number: '2027-2', status: 'PROGRESSO' },
        { id: 'p3', number: '2027-3', status: 'CONCLUIDO' },
      ],
    });
    const result = evaluateReadiness(input);
    expect(result.status).toBe('READY');
    const warns = result.checks.filter((item) => item.result === 'WARN');
    expect(warns.map((item) => item.code)).toEqual(['DEADLINE', 'POSSIBLE_DUPLICATE']);
    expect(warns.every((item) => NOTICE_CODES.has(item.code))).toBe(true);
    expect(warns[1].detail).toContain('2027-2');
    expect(warns[1].detail).not.toContain('2027-3');
  });
});

describe('próximo passo', () => {
  const stages = [
    { id: 's2', stageName: 'Conclusão', stageOrder: 2, status: 'PENDING' as const },
    { id: 's1', stageName: 'Análise', stageOrder: 1, status: 'IN_PROGRESS' as const },
  ];

  it('segue a etapa atual e, na última, sugere decidir', () => {
    const input = build('PODA_CANTEIRO', PODA, { stages });
    Object.assign(input.protocol, { status: 'PROGRESSO', currentStageId: 's1' });
    expect(evaluateReadiness(input).nextStep).toEqual({
      code: 'ADVANCE_STAGE',
      text: 'Concluir a etapa "Análise" e seguir para "Conclusão".',
      targetStatus: null,
    });
    input.protocol.currentStageId = 's2';
    expect(evaluateReadiness(input).nextStep).toMatchObject({ code: 'DECIDE', targetStatus: 'CONCLUIDO' });
  });

  it('pedido encerrado não tem próximo passo, nem para o administrador', () => {
    for (const status of ['CONCLUIDO', 'CANCELADO'] as const) {
      const input = build('PODA_CANTEIRO', {}, { actorRole: 'ADMIN' });
      input.protocol.status = status;
      expect(evaluateReadiness(input).nextStep).toBeNull();
    }
  });

  it('nunca sugere transição que a configuração não permite', () => {
    for (const actorRole of ['USER', 'COORDINATOR', 'MANAGER', 'ADMIN', 'CITIZEN'] as const) {
      for (const status of ['VINCULADO', 'PROGRESSO', 'PENDENCIA', 'ATUALIZACAO'] as const) {
        for (const data of [PODA, {}]) {
          const input = build('PODA_CANTEIRO', data, { actorRole });
          input.protocol.status = status;
          const target = evaluateReadiness(input).nextStep?.targetStatus;
          if (target) expect(isTransitionAllowed(status, target, actorRole)).toBe(true);
        }
      }
    }
  });
});

describe('inputHash', () => {
  const base = () => {
    const input = matricula();
    input.sla = { expectedEndDate: '2027-03-20T00:00:00Z' };
    return input;
  };

  it('não depende da ordem das chaves nem das listas, nem do tempo que passa', () => {
    const other = base();
    other.protocol.customData = Object.fromEntries(Object.entries(MATRICULA).reverse());
    other.documents.reverse();
    other.readings.reverse();
    other.now = new Date('2027-03-19T00:00:00Z');
    expect(readinessInputHash(other)).toBe(readinessInputHash(base()));
    expect(evaluateReadiness(other)).toEqual(evaluateReadiness(base()));
  });

  it('muda uma vez quando o prazo vence', () => {
    const at = (now: string) => readinessInputHash({ ...base(), now: new Date(now) });
    expect(at('2027-03-21T00:00:00Z')).not.toBe(at('2027-03-19T00:00:00Z'));
    expect(at('2027-04-21T00:00:00Z')).toBe(at('2027-03-21T00:00:00Z'));
  });

  it('muda com campo, documento, leitura e pendência; não muda com controle interno', () => {
    const original = readinessInputHash(base());
    const changed = (change: (input: ReadinessInput) => void) => {
      const input = base();
      change(input);
      return readinessInputHash(input) !== original;
    };
    expect(changed((i) => (i.protocol.customData = { ...MATRICULA, serie: 'Pré II' }))).toBe(true);
    expect(changed((i) => (i.documents[0].fileUrl = '/novo.jpg'))).toBe(true);
    expect(changed((i) => (i.readings[1].cpfMatch = 'NO_MATCH'))).toBe(true);
    expect(changed((i) => i.pendings.push({ id: 'a', type: 'DOCUMENT', status: 'OPEN', title: 'x', blocksProgress: true }))).toBe(true);
    expect(changed((i) => (i.protocol.customData = { ...MATRICULA, _meta: { status: 'ACTIVE' } }))).toBe(false);
  });
});
