# Plano: Pedido pronto para decidir

> Criado em 25/12/2026. Situação: aprovado para virar tarefa, nada implementado ainda.
> Quem executa: [AGENTES-PEDIDO-PRONTO.md](AGENTES-PEDIDO-PRONTO.md).

## 1. Resumo

**Promessa:** "Sua equipe digita menos e decide mais rápido."

O cidadão conta o que precisa e confere. O sistema preenche, lê os documentos, aponta o que falta e resume. O servidor recebe o pedido pronto e decide. A IA ajuda sem receber a identidade de ninguém pelos campos do sistema, e cada envio deixa um recibo.

O plano tem quatro partes, que se completam:

| Parte | Para quem | O que entrega |
|---|---|---|
| **Proteção** | Todos | Protocolo que decide o que pode ir para a IA, com recibo |
| **Meus dados** | Cidadão | Informa uma vez, reaproveita sempre |
| **Pedido assistido** | Cidadão e balcão | Texto livre vira formulário preenchido |
| **Pronto para decidir** | Servidor | Conferência, resumo, o que falta e resposta sugerida |

### Decisões já tomadas

1. **Híbrido.** Todo passo funciona à mão, sem IA. A IA é ajuda opcional.
2. **O padrão é a IA não receber dado nenhum.** Códigos e texto filtrado só quando a tarefa exige.
3. **Quem decide é o servidor.** O sistema não aprova, não nega, não assina e não muda a situação do pedido.
4. **"Meus dados" cresce aos poucos.** Nada de cadastro gigante no começo.
5. **Prioridade em conflito:** privacidade, depois qualidade, depois economia.
6. **Começa por três serviços** (seção 9), e não pelo catálogo inteiro.

## 2. Como está hoje

Conferido no código em 25/12/2026.

### O que já existe e será reaproveitado

| Já existe | Onde |
|---|---|
| Porta única de saída para a IA | `digiurban/backend/src/services/ai-gateway/gateway.ts` (`complete`, `decide`) |
| Troca de CPF, CNPJ, e-mail, telefone, CEP e cartão por marcadores | `digiurban/backend/src/services/ai-gateway/pii.ts` |
| Escolha do cidadão sobre usar IA | `Citizen.aiConsent` |
| Pré-preenchimento com o cadastro | `digiurban/frontend/hooks/useFormPrefill.ts`, `digiurban/frontend/lib/form-prefill-mapper.ts` |
| Reuso de documento aprovado | `digiurban/frontend/app/cidadao/servicos/[id]/solicitar/page.tsx` |
| Leitura local de documentos (só confere) | `digiurban/backend/src/services/doc-reading/` |
| Busca de serviço tolerante, sem IA | `digiurban/backend/src/services/digibot/text-match.ts` |
| Reconhecimento de campo pelo título | `digiurban/backend/src/services/apps/app-intelligence.service.ts` |
| Mesa de trabalho do servidor | `digiurban/backend/src/services/workbench/` |

### O que precisa ser corrigido

| # | Problema | Onde | Gravidade |
|---|---|---|---|
| P1 | O DigiBot monta o contexto com os **valores** já informados (`dados=campo=valor`, até 8 campos). Nome, endereço e outros textos não são cobertos pela máscara atual | `ultrazend-messages-server/src/bot/ai/CitizenAiOrchestrator.ts`, `buildSessionContext` | Alta |
| P2 | A máscara não cobre nomes, endereços nem informação de saúde em texto livre | `ai-gateway/pii.ts` | Alta |
| P3 | O resumo de processo interno envia assunto, texto e despachos só com essa máscara | `services/internal-process/internal-process-extras.service.ts` | Alta |
| P4 | O assistente dos servidores envia o texto dos anexos (até 3, de 6.000 caracteres) só com essa máscara | `routes/admin-ai-assistant.routes.ts` | Alta |
| P5 | A máscara pode ser desligada por uma caixa no painel | `redactPii`, `app/super-admin/ia/page.tsx` | Alta |
| P6 | Se a chamada do bot chega sem `X-Citizen-Id`, a autorização do cidadão não é conferida | `routes/internal.routes.ts`, `ensureCitizenAiConsent` | Média |
| P7 | Provedores com dados na China são permitidos por padrão | `AiBillingSettings.allowChinaHosted` | Decisão do dono |
| P8 | CPF, RG, nome da mãe e renda ficam como texto comum nos campos do banco | `model Citizen` | Média |
| P9 | O pré-preenchimento escreve os dados do cidadão no console do navegador | `hooks/useFormPrefill.ts` | Baixa |
| P10 | O mesmo dado é perguntado em vários serviços: endereço do imóvel (16), CNPJ (14), placa (8) | `backend/src/catalog/services/` | Experiência |

**P1 a P6 devem estar resolvidos antes do primeiro município real.**

## 3. Parte 1: o protocolo de proteção

### 3.1 O que ele promete e o que não promete

- **Promete:** reduzir, controlar e comprovar o que sai para a IA.
- **Não promete:** anonimato, risco zero nem "100% conforme a LGPD". Trocar nome por código, com como desfazer, é **pseudonimização**: o dado continua pessoal e as obrigações legais continuam.

### 3.2 Três níveis

| Nível | A IA recebe | Usado em |
|---|---|---|
| **1. Só estrutura** (padrão) | Nomes de campos, contagens, "disponível" ou "falta" | Escolher campos, perguntas do gestor |
| **2. Ficha com códigos** | `[PESSOA_1]`, faixas e opções liberadas | Resumo e resposta sugerida |
| **3. Texto filtrado** | Texto livre depois do filtro | Entender o pedido, bot, processo interno |

### 3.3 Quatro regras por campo

| Regra | Efeito | Exemplo |
|---|---|---|
| `BLOCK` | Nunca sai | CPF, renda, saúde |
| `CODE` | Vira código | Nome vira `[PESSOA_1]` |
| `RANGE` | Vira faixa | Nascimento vira `40-49 anos`; data vira `há 32 dias` |
| `ALLOW` | Pode sair nesta finalidade | Tipo de poda: `Galhos baixos` |

**Campo sem regra não sai.** Para os serviços, a regra é deduzida com cautela em `field-policy.ts`:

- campo `citizen_*`: `BLOCK`;
- texto curto: `BLOCK`;
- texto longo: só pelo filtro do nível 3;
- opção de lista, sim/não: `ALLOW`, exceto se o título indicar tema sensível (saúde, violência, raça, religião, deficiência, renda, criança), que é `BLOCK`;
- data: `RANGE`;
- o cadastro do serviço pode restringir com `x-ai-rule`, nunca afrouxar um tema sensível.

### 3.4 Finalidades da primeira versão

Toda chamada informa uma finalidade registrada. Finalidade desconhecida é recusada.

| Finalidade | Nível | Quem usa |
|---|---|---|
| `entender_pedido` | 3 | Tela do cidadão e balcão |
| `extrair_campos` | 3 | Tela do cidadão, balcão e bot |
| `bot_intencao` | 3 | DigiBot |
| `bot_orientacao` | 3 | DigiBot |
| `resumir_pedido` | 2, mais a descrição filtrada | Protocolo |
| `rascunhar_resposta` | 2 | Protocolo |
| `resumir_processo_interno` | 3 | Processo interno |
| `assistente_servidor` | 3, mais números agregados | Assistente |

Cada finalidade aceita no máximo **dois** dados que identificam indiretamente (faixa de idade, bairro, profissão). Isso evita montar o retrato de uma pessoa. O alerta por contagem real de grupo pequeno fica para a versão seguinte.

### 3.5 Áreas fora da IA externa

No lançamento, **nada** destas áreas vai para IA externa, nem filtrado: Saúde, Assistência Social, Políticas para as Mulheres, Segurança Pública, denúncia anônima e dados de criança ou adolescente. Nelas valem só as regras locais.

### 3.6 Ida e volta

1. O chamador informa finalidade, campos, texto e **valores conhecidos** (nome do cidadão, familiares, endereço).
2. O protetor troca os valores conhecidos por código. É a defesa mais forte para nomes, porque não depende de adivinhar.
3. Os padrões cobrem CPF, CNPJ, RG, cartão do SUS, placa, telefone, e-mail, CEP, cartão e endereço escrito.
4. Uma regra local procura outros nomes prováveis ("meu filho Pedro", "sou a Maria").
5. A IA responde com códigos.
6. O conferente recusa código que não existe, tenta mais uma vez e, se falhar, segue sem IA.
7. O sistema troca os códigos pelos valores, só com o que o usuário já tinha permissão de abrir.

**Regras técnicas:**
- A tabela de códigos existe **só na memória, durante a chamada**. Não é gravada.
- A numeração recomeça a cada chamada: `[PESSOA_1]` não identifica a mesma pessoa em chamadas diferentes.
- Texto digitado que imite um código (`[PESSOA_1]`) é neutralizado antes.
- **Erro no protetor = não chama a IA.** Nunca "manda assim mesmo".
- Imagem, áudio e PDF nunca vão para a IA externa.
- O registro de erros não grava o texto enviado nem o recebido.

### 3.7 Recibo de cada envio

Tabela `AiEgressReceipt`. Guarda finalidade, área, provedor, modelo, nomes dos campos enviados e a regra de cada um, contagem de trocas por tipo, campos barrados, tokens, resultado e, se houver, o pedido e o cidadão relacionados. **Nunca guarda o conteúdo.**

Prazo de guarda inicial: 365 dias, ajustável no painel de Privacidade. Na exclusão da conta, o vínculo com o cidadão é apagado e o recibo permanece.

### 3.8 Feito para sair do Digiurban

O núcleo fica em `digiurban/backend/src/services/ai-protection/core/` e **não importa** Prisma, Express nem nada do Digiurban. O que é específico fica em `ai-protection/digiurban/`. Assim o núcleo poderá virar biblioteca aberta sem ser reescrito. Um teste impede que essa separação se perca.

## 4. Parte 2: Meus dados

### 4.1 Fichas

| Ficha | Onde fica | Conteúdo |
|---|---|---|
| **Eu** | `Citizen` (já existe) | Identidade, contato, endereço |
| **Minha família** | `FamilyComposition` (já existe) | Vínculos confirmados |
| **Meu imóvel** | `CitizenDataCard` (nova) | Endereço, inscrição imobiliária, área |
| **Meu veículo** | `CitizenDataCard` | Placa, marca/modelo |
| **Meu negócio** | `CitizenDataCard` | CNPJ, razão social, nome fantasia, ramo, endereço |

"Eu" e "Minha família" não são copiadas: a tela só reúne o que já existe. O conteúdo das fichas novas é **cifrado desde o primeiro dia**.

**Por que não usar o Registry:** ele é o cadastro do município, formado por pedidos aprovados e indexado para consulta. "Meus dados" é do cidadão, cifrado e sem índice.

O cartão do SUS e qualquer dado de saúde ou de assistência social ficam fora das fichas e continuam no setor.

### 4.2 Como a ficha nasce e é usada

1. No fim de um pedido, o sistema pergunta: "Quer guardar os dados deste imóvel para o próximo pedido?" A caixa vem **desmarcada**.
2. No próximo pedido que precisar, o sistema oferece a ficha. Com mais de uma, a pessoa escolhe.
3. Dado com mais de 12 meses sem confirmação aparece com "Ainda está certo?".
4. A pessoa edita, apaga e vê quando e em qual serviço a ficha foi usada.

### 4.3 Regras

- O cidadão só vê e usa as próprias fichas. Para familiar, exigir vínculo `ACTIVE` com `canActForFamilyMember()`.
- O servidor **não navega** pelas fichas. Ele vê apenas o que foi enviado no pedido. No balcão, usa a ficha só durante o atendimento daquela pessoa, com registro.
- Ficha entra na cópia dos dados (LGPD) e é apagada com a conta.
- Denúncia anônima não oferece nem grava ficha.
- Uso registrado no `AuditLog` já existente (`CITIZEN_CARD_USED`), sem o conteúdo.

## 5. Parte 3: pedido assistido

### 5.1 Caminho do cidadão

1. **"O que você precisa?"** A pessoa escreve ou usa o ditado do próprio teclado do celular. O áudio não passa pelo Digiurban.
2. **Achar o serviço.** Primeiro a busca local. A IA só entra se ela não tiver certeza e o cidadão tiver autorizado. Com dúvida, mostra até três opções.
3. **Preencher.** Nesta ordem: ficha, documento lido, texto da pessoa.
4. **Conferir.** Cada campo sugerido mostra a origem: "do seu cadastro", "do documento", "do que você escreveu".
5. **Completar** só o que falta e enviar.

Exemplo, com *"quero podar a árvore na frente da minha casa"*:

- a IA recebe o texto filtrado e a lista `endereco_da_arvore: disponível`, `motivo: falta`;
- a IA devolve o serviço e os campos que reconheceu;
- o sistema local põe o endereço e pergunta o motivo.

### 5.2 Leitura de documento que preenche

A foto é lida pelo `ultrazend-doc-engine`, dentro da rede interna. O sistema devolve **sugestões** e não grava o texto lido.

| Documento | Campos sugeridos |
|---|---|
| RG, CIN, CNH | Nome, CPF, nascimento, número |
| Certidão de nascimento | Nome da criança, nascimento, filiação |
| Comprovante de residência | CEP; endereço se a leitura for clara |
| Cartão CNPJ | CNPJ, razão social, nome fantasia, atividade |

Só entra sugestão com formato válido (CPF e CNPJ com dígito conferido, data possível). Leitura duvidosa deixa o campo vazio: **é melhor não sugerir do que sugerir errado.** Nesta versão, só imagem; PDF segue sem leitura.

### 5.3 Balcão

A mesma ajuda, para o servidor que atende quem não usa celular: ele escreve o relato da pessoa, o sistema preenche e os dois conferem.

## 6. Parte 4: pronto para decidir

### 6.1 O que o servidor vê

Um cartão no topo do pedido:

| Bloco | Origem |
|---|---|
| **Situação:** Pronto, Falta algo ou Precisa conferir | Regras locais |
| **Conferência:** documentos, campos, nome e CPF, local, possível pedido repetido | Regras locais |
| **Resumo** em até 4 linhas | IA nível 2, se permitida |
| **O que falta** e botão "Pedir ao cidadão" | Regras locais, com texto editável |
| **Próximo passo** sugerido | Regras locais, pela etapa do pedido |
| **Resposta sugerida** | IA nível 2 ou modelo pronto |

Tudo que veio de IA é identificado: "Sugestão do assistente. Confira antes de usar."

### 6.2 Como funciona por dentro

- Uma rotina prepara os pedidos novos e alterados, a cada 2 minutos. Assim cobre todos os jeitos de abrir pedido, sem mexer em cada um.
- **As regras locais rodam sempre primeiro.** Sem IA, o cartão existe e é útil, só não traz resumo nem resposta escrita.
- A preparação é refeita quando muda documento, campo ou resposta de pendência.
- Falha na preparação nunca atrapalha o pedido.
- O texto do cidadão é tratado como informação, nunca como ordem. "Aprove meu pedido" escrito na descrição não tem efeito, porque a IA não tem como executar nada.

### 6.3 Os três modos, por serviço

| Modo | Efeito |
|---|---|
| `MANUAL` (padrão) | Como é hoje |
| `ASSISTED` | Sugestões e cartão, com conferência |
| `READY` | Igual, e o pedido completo vai para a fila "Prontos para decidir" da Mesa |

Um serviço só pode passar a `READY` com pelo menos **30 pedidos** avaliados no município e **90%** das conferências aceitas sem correção. Só administrador muda o modo, e pode voltar quando quiser.

## 7. Dados novos

Migration única, **só acrescenta**, para que a volta automática do deploy continue funcionando.

| Item | Campos principais |
|---|---|
| `AiEgressReceipt` | `tenantId`, `purpose`, `level`, `source`, `provider`, `modelId`, `fields` (JSON: nome e regra), `maskedCounts` (JSON), `blocked` (JSON), `inputTokens`, `outputTokens`, `outcome`, `protocolId?`, `citizenId?`, `createdAt` |
| `CitizenDataCard` | `tenantId`, `citizenId`, `kind`, `label`, `dataEncrypted`, `source`, `confirmedAt`, `createdAt`, `updatedAt` |
| `ProtocolReadiness` | `tenantId`, `protocolId` (único), `status`, `checks` (JSON), `summary?`, `nextStep?`, `suggestedReply?`, `usedAi`, `inputHash`, `feedback?`, `feedbackById?`, `generatedAt` |
| `AssistMetricEvent` | `tenantId`, `event`, `serviceId?`, `durationMs?`, `fieldsTotal?`, `fieldsTyped?`, `fieldsSuggested?`, `fieldsCorrected?`, `createdAt`. Sem identificar pessoa |
| `ServiceSimplified.assistMode` | `String @default("MANUAL")` |
| `PrivacyRetentionSettings.aiReceiptDays` | `Int @default(365)` |

Toda tabela municipal tem `tenantId String?` e `@@index([tenantId])`.

### Rotas novas

| Rota | Quem | O quê |
|---|---|---|
| `GET/POST/PUT/DELETE /api/citizen/data-cards` | Cidadão | Fichas |
| `POST /api/citizen/data-cards/:id/confirm` | Cidadão | "Ainda está certo" |
| `POST /api/citizen/assist/understand` | Cidadão | Texto para serviço e campos |
| `POST /api/citizen/assist/read-document` | Cidadão | Foto para sugestões |
| `POST /api/admin/assist/understand`, `/read-document` | Servidor | O mesmo, no balcão |
| `GET /api/admin/readiness/:protocolId` | Servidor com acesso | Cartão |
| `POST /api/admin/readiness/:protocolId/refresh`, `/feedback` | Servidor com acesso | Refazer, avaliar |
| `POST /api/assist-metrics` | Sessão válida | Medição sem dado pessoal |
| `GET /api/admin/ai-receipts` | ADMIN | Recibos do município |
| `GET /api/admin/assist-report` | ADMIN | Resultados |

### Contrato do protetor

```ts
export type FieldRule = 'BLOCK' | 'CODE' | 'RANGE' | 'ALLOW';
export type EntityKind =
  | 'PESSOA' | 'ENDERECO' | 'CPF' | 'CNPJ' | 'RG' | 'SUS'
  | 'PLACA' | 'TEL' | 'EMAIL' | 'CEP' | 'CARTAO' | 'PROTOCOLO';

export interface ProtectInput {
  purpose: string;
  /** campos estruturados, com a regra já resolvida */
  fields?: Array<{ key: string; label: string; value: unknown; rule: FieldRule; kind?: EntityKind; quasi?: boolean }>;
  /** texto livre: só aceito em finalidade que permita */
  text?: string;
  /** valores que o sistema já conhece e devem sumir do texto */
  known?: Array<{ value: string; kind: EntityKind }>;
}

export interface Protected {
  payload: string;
  report: { fields: Array<{ key: string; rule: FieldRule }>; masked: Record<string, number>; blocked: string[] };
  /** devolve o texto com os valores; lança erro se houver código desconhecido */
  restore(text: string): string;
  restoreDeep<T>(value: T): T;
}

/** lança ProtectionError: quem chama segue sem IA */
export function protect(input: ProtectInput): Protected;
```

## 8. Qualidade, economia e medição

### 8.1 Economia de tokens

1. Regra local antes de IA, sempre.
2. Só os campos da finalidade.
3. Instruções fixas no começo e parte variável no fim, para aproveitar desconto de repetição.
4. Códigos curtos.
5. Nada é refeito se o pedido não mudou (`inputHash`).
6. Modelo mais barato **aprovado** para a tarefa; o mais caro só se ele falhar.
7. Limite de tamanho por finalidade.

### 8.2 Teste de vazamento

- Cerca de 120 textos fictícios em português do Brasil, com nomes comuns e incomuns, apelidos, parentes, endereços informais, números sem pontuação e tentativas de enganar o filtro.
- Roda no CI, sem IA e sem banco.
- **Campo declarado: zero vazamento, ou não publica.**
- Texto livre: publicar a taxa real. O CI trava se ela piorar.

### 8.3 Metas iniciais

São pontos de partida. **O valor de hoje ainda não foi medido** e será medido antes do piloto.

| Medida | Meta |
|---|---|
| Vazamento em campo declarado | 0 |
| Vazamento em texto livre, no teste | Até 2%, buscando reduzir |
| Qualidade em relação a sem proteção | Pelo menos 95% |
| Tokens a mais em texto livre | No máximo 10% |
| Campos digitados pelo cidadão | 50% a menos |
| Tempo do servidor até decidir | 40% a menos |
| Pedidos devolvidos por falta de documento | 30% a menos |
| Sugestões aceitas sem correção | Pelo menos 80%; 90% para o modo `READY` |

### 8.4 Como medir

1. **Antes:** com o modo `MANUAL`, registrar tempo e campos digitados nos três serviços.
2. **Durante:** os mesmos números com `ASSISTED`.
3. **Comparar** só serviços iguais, mostrando a quantidade de pedidos. Com menos de 30, escrever "ainda é pouco para concluir".

## 9. Serviços do teste

| Serviço do catálogo | O que testa | IA externa |
|---|---|---|
| **Poda de Árvore em Canteiro** (`PODA_CANTEIRO`) | Texto livre, endereço, poucos campos | Sim |
| **Alvará de Funcionamento** (`ALVARA_FUNCIONAMENTO`) | Ficha "Meu negócio", 5 documentos, 10 campos | Sim |
| **Matrícula Escolar** (`MATRICULA_ESCOLAR`) | Família, leitura de certidão | **Não**: dados de criança, só regras locais |

Na poda, o endereço da casa é só sugestão: a árvore pode estar em outro lugar.

## 10. Etapas

| Etapa | Entrega | Só avança se |
|---|---|---|
| **0. Preparação** | Migration, contratos, linha de base | Compilação e testes como antes |
| **1. Fundação** | Protetor, teste de vazamento, fichas, leitura, regras de conferência | Zero vazamento em campo declarado |
| **2. Ligação** | Todas as chamadas de IA protegidas, recibos, bot corrigido, serviços de apoio | Nenhuma chamada de IA fora do protetor |
| **3. Telas** | Pedido assistido, Meus dados, cartão do servidor, balcão, painel | Modo `MANUAL` igual ao de hoje |
| **4. Fechamento** | Relatório, cifra dos campos antigos, teste de ponta a ponta | Smoke completo passa |
| **5. Prova** | Ataque ao protocolo e texto aberto | Falhas graves corrigidas |
| **6. Piloto** | Três serviços num município | Metas da seção 8 revistas com números reais |

As etapas 0 a 5 são dos agentes. A 6 depende do dono e de um município.

## 11. O que depende do dono

Nenhum item impede o começo: vale o padrão até haver decisão.

| # | Decisão | Padrão até decidir | Prazo |
|---|---|---|---|
| D1 | Países onde a IA pode processar dados | Dados de município **não** vão para provedor na China. A União Europeia é reconhecida pela ANPD; outros países exigem contrato adequado | Antes do piloto |
| D2 | Município e serviços do piloto | Os três da seção 9 | Antes da etapa 6 |
| D3 | Revisão por advogado de proteção de dados: textos, base legal, relatório de impacto e contratos | Nada é anunciado como "conforme" | Antes do primeiro município real |
| D4 | Nome público do protocolo | "Protocolo de Proteção de Dados para IA" (provisório) | Antes de abrir o código |
| D5 | Data de publicação do código aberto (licença sugerida: Apache 2.0) | Não publicar | Depois da etapa 5 |

### Pendências de lançamento fora deste plano

Apontadas em [PLANO-DE-PRODUTO.md](PLANO-DE-PRODUTO.md) e não reconferidas aqui: login em duas etapas no console da plataforma, servidor próprio para dados de município, endereço dos subdomínios e primeiro contrato.

## 12. Riscos

| Risco | Resposta |
|---|---|
| Nome incomum passa pelo filtro | Valores conhecidos primeiro, áreas sensíveis fora, teste público e honesto |
| Servidor aceita sugestão sem ler | Origem visível, campos editáveis, amostra para revisão, decisão sempre explícita |
| Sugestão errada faz perder confiança | Na dúvida, deixar vazio; modo por serviço |
| Provedor de IA fora do ar ou sem créditos | Tudo segue pelas regras locais |
| Perda da chave que cifra as fichas | Chave guardada como a da assinatura digital, com cópia de segurança documentada antes do piloto |
| Cifrar CPF quebrar login e buscas | CPF fica fora desta versão; exige estudo próprio, com índice cego |
| Muitas mudanças de uma vez | Padrão `MANUAL`, migration que só acrescenta, entrega por ondas |
| Mudança na regra da ANPD | Regras e termos num lugar só; conferir o site antes do piloto |

## 13. Fora desta versão

- Decisão automática de qualquer tipo.
- IA externa em Saúde, Assistência Social, Mulheres e Segurança.
- Envio de imagem ou áudio para IA externa.
- Leitura automática de PDF.
- Cifra do CPF.
- Previsão de demanda.
- Perguntas do gestor em linguagem natural (próximo serviço, no nível 1).
- Troca de dados com outros sistemas da prefeitura.

## 14. Pronto quando

1. Nenhuma chamada de IA de município sai sem passar pelo protetor, e um teste garante isso.
2. Todo envio tem recibo, sem conteúdo.
3. Os três serviços funcionam por inteiro **com a IA desligada**.
4. O cidadão que já guardou os dados não digita de novo CNPJ, placa ou endereço do imóvel.
5. O servidor vê situação, conferência e o que falta sem abrir outra aba.
6. O administrador vê os recibos e o resultado por serviço.
7. Testes, compilação e smoke passam, e as telas foram abertas de verdade no celular e no computador.
