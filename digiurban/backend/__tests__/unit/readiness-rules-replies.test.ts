import { openBlanks, pickReplyTemplate, renderReply, REPLY_TEMPLATE_LABEL, ReplyTemplateKind } from '../../src/services/readiness/reply-templates';

const data = { serviceName: 'Poda de Árvore em Canteiro', protocolNumber: '2027-000001', citizenName: 'Maria Teste da Silva' };

describe('modelos de resposta', () => {
  it('não prometem prazo nem decisão, não citam servidor e usam só o primeiro nome', () => {
    for (const kind of Object.keys(REPLY_TEMPLATE_LABEL) as ReplyTemplateKind[]) {
      const { text, blanks } = renderReply(kind, data);
      expect(text).toContain('Olá, Maria!');
      expect(text).toContain('2027-000001');
      expect(text).not.toMatch(/Silva|\bdias?\b|prazo|em breve|será (aprovado|atendido|deferido)|servidor|atendente/i);
      expect(openBlanks(text)).toEqual(blanks);
    }
  });

  it('lista o que falta, sem repetir', () => {
    const missing = [
      { kind: 'DOCUMENT' as const, label: 'Cartão CNPJ', reason: 'REJECTED' as const },
      { kind: 'FIELD' as const, label: 'Razão Social', reason: 'NOT_SENT' as const },
      { kind: 'FIELD' as const, label: 'Razão Social', reason: 'NOT_SENT' as const },
    ];
    const { text, blanks } = renderReply('MISSING_DOCUMENT', { ...data, missing });
    expect(text).toContain('- Cartão CNPJ (precisa corrigir ou enviar de novo)');
    expect(text.match(/Razão Social/g)).toHaveLength(1);
    expect(blanks).toEqual([]);
  });

  it('pedido aberto nunca recebe modelo de decisão', () => {
    expect(pickReplyTemplate('PROGRESSO', { missing: [] })).toBe('RECEIVED');
    expect(pickReplyTemplate('VINCULADO', { missing: [{ kind: 'FIELD', label: 'x', reason: 'NOT_SENT' }] })).toBe('MISSING_DOCUMENT');
    expect(pickReplyTemplate('CONCLUIDO', { missing: [] })).toBe('CONCLUDED');
    expect(pickReplyTemplate('CANCELADO', { missing: [] })).toBe('NOT_ATTENDED');
  });
});
