# Agentes: Pedido pronto para decidir

Lista de agentes e tarefas para executar o [PLANO-PEDIDO-PRONTO.md](PLANO-PEDIDO-PRONTO.md).

**Para começar, peça ao Claude Code:**

> Você é o orquestrador. Leia `docs/produto/AGENTES-PEDIDO-PRONTO.md` e execute a partir da onda 0, lançando os agentes de cada onda em paralelo.

## Visão geral

| Onda | Agentes | Resultado |
|---|---|---|
| **0** | Orquestrador, sozinho | Banco, contratos e linha de base |
| **1** | A1, A2, A3, A4, A5 | Fundação |
| **2** | B1, B2, B3, B4, B5 | IA protegida e serviços ligados |
| **3** | C1, C2, C3, C4 | Telas |
| **4** | D1, D2, D3 | Relatório, cifra e teste de ponta a ponta |
| **5** | E1, E2 | Ataque ao protocolo e texto aberto |

| Agente | Nome | Depende de |
|---|---|---|
| A1 | Protetor | Onda 0 |
| A2 | Teste de vazamento | Onda 0 (contrato) |
| A3 | Fichas (servidor) | Onda 0 |
| A4 | Leitura que preenche | Onda 0 |
| A5 | Regras de conferência | Onda 0 |
| B1 | Portão da IA e recibos | A1, A2 |
| B2 | DigiBot protegido | A1 |
| B3 | Tela Meus dados | A3 |
| B4 | Preparo do pedido | A1, A5 |
| B5 | Entender o pedido | A1, A3, A4 |
| C1 | Pedido assistido | A3, A4, B4, B5 |
| C2 | Tela do servidor | B4 |
| C3 | Balcão | A4, B5 |
| C4 | Painel de controle | B1, B4 |
| D1 | Relatório de resultado | B4, C1, C2 |
| D2 | Cifra dos campos antigos | A3 |
| D3 | Teste de ponta a ponta | Ondas 1 a 3 |
| E1 | Atacante | Ondas 1 a 4 |
| E2 | Texto do protocolo aberto | E1 |

## Regras do orquestrador

1. **Leia antes:** `CLAUDE.md` e o plano inteiro. Confirme `git status` limpo na `main` e igual ao GitHub. Se não estiver, pare e avise.
2. **Tudo na `main`**, sem branch nem worktree. Cada agente tem arquivos próprios.
3. **Só o orquestrador usa git para alterar algo.** Um commit por agente, em português, e push ao fim da onda. O push publica na VPS: só envie com tipos e testes passando.
4. **Arquivos só do orquestrador:**
   - `digiurban/backend/src/index.ts`
   - `digiurban/backend/prisma/schema.prisma` e migrations
   - `digiurban/backend/package.json`
   - `digiurban/frontend/components/admin/navigation/admin-nav-config.ts`
   - `.github/workflows/**`
   - `CLAUDE.md`
5. Lance os agentes da onda **na mesma mensagem**, tipo `general-purpose`, sem definir modelo nem esforço.
6. **Não acesse a VPS para escrever, não rode migration em banco compartilhado e não mude chaves ou configurações de produção.** As migrations são aplicadas pelo deploy.
7. Teste que precise de banco usa só banco local descartável. Sem banco, diga que não foi rodado.
8. Nunca use dado real de cidadão em teste, prompt ou relatório.

### Texto comum a todos os agentes

Copie no começo de cada briefing, seguido do bloco do agente:

> Projeto Digiurban, em `c:\FuseDev\Digiurbanlite`. Leia `CLAUDE.md` e as seções indicadas de `docs/produto/PLANO-PEDIDO-PRONTO.md`: são obrigatórios.
> Outros agentes trabalham na mesma pasta agora. Altere **somente** os seus arquivos. Não altere `backend/src/index.ts`, `schema.prisma`, migrations, `package.json`, `admin-nav-config.ts`, workflows nem `CLAUDE.md`: descreva a mudança exata no relatório. Não use git para alterar nada.
> Regras que não se negociam: tudo funciona sem IA; nada sai para a IA sem `protect()`; erro no protetor significa não chamar a IA; a IA não muda situação, não aprova e não assina; nunca registrar em log conteúdo enviado, recebido ou dado pessoal; toda consulta respeita município e permissão existentes; em gravação aninhada, `tenantId` explícito.
> Textos em português simples, com acentos, para pessoas leigas. A marca se escreve "Digiurban". Reaproveite serviços e componentes; sem dependência nova. Não remova função existente.
> Regra nova leva teste em `digiurban/backend/__tests__/unit/`, com dados fictícios.
> No fim, rode `npm run type-check` nas pastas alteradas e os seus testes. Erro em arquivo de outro agente: cite, não conserte.
> Relatório curto: arquivos alterados; rotas e onde montar; mudanças pedidas em arquivos compartilhados; resultado dos testes; o que não foi feito ou conferido.

### Ao fim de cada onda

1. Leia os relatórios e aplique as mudanças nos arquivos compartilhados.
2. Rode os tipos de backend e frontend e `npx jest __tests__/unit --forceExit` no backend. Se o bot mudou, `npx jest` em `ultrazend-messages-server`. Compare com a linha de base.
3. Confira com `git diff --stat` se alguém saiu dos seus arquivos.
4. Confira o **portão da onda**. Se falhar, devolva ao agente. Não avance.
5. Commits, push e resumo curto ao dono.

---

## Onda 0: orquestrador

- [x] **0.1** Rodar e guardar a linha de base: tipos do backend e do frontend, testes do backend e do bot.
- [x] **0.2** Criar no `schema.prisma` os itens da seção 7 do plano, com `tenantId String?` e índices, relações com `onDelete` adequado e `@@map` em snake_case.
- [x] **0.3** Escrever a migration, só com acréscimos. Revisar o SQL: nenhum `DROP`, nenhum `NOT NULL` sem padrão. Conferir como as migrations recentes tratam o RLS e seguir igual.
- [x] **0.4** Rodar `npx prisma validate` e `npx prisma generate`.
- [x] **0.5** Criar `digiurban/backend/src/services/ai-protection/core/types.ts` com o contrato da seção 7.
- [x] **0.6** Criar `digiurban/backend/src/services/readiness/types.ts` com `ReadinessStatus = 'READY' | 'MISSING' | 'REVIEW'` e `ReadinessCheck = { code; label; result: 'OK' | 'MISSING' | 'WARN'; detail? }`.
- [x] **0.7** Criar `digiurban/backend/src/services/assist/types.ts` com `FieldSuggestion = { fieldId; value; origin: 'PROFILE' | 'CARD' | 'DOCUMENT' | 'TEXT'; confidence: 'HIGH' | 'LOW' }`.
- [x] **0.8** Commit e push.

**Portão:** nada mudou no uso do sistema, e a linha de base continua igual.

---

## Onda 1: fundação

### A1. Protetor

- **Missão:** criar o núcleo que decide e transforma o que pode ir para a IA.
- **Plano:** seções 3 e 7.
- **Arquivos:** `backend/src/services/ai-protection/**` (menos `core/types.ts`, só leitura), `backend/__tests__/unit/ai-protection*.test.ts`.

- [x] **A1.1** `core/protect.ts`: `protect()`, `restore()` e `restoreDeep()`, com a tabela só em memória e numeração nova a cada chamada.
- [x] **A1.2** `core/known-values.ts`: trocar valores conhecidos no texto, sem diferenciar maiúscula ou acento, incluindo nome completo, primeiro nome e sobrenomes. Ignorar partículas ("da", "de") e não trocar pedaço de outra palavra.
- [x] **A1.3** `core/patterns.ts`: padrões da seção 3.6. Partir de `ai-gateway/pii.ts`, sem apagá-lo (é do B1). Documento sem pontuação só conta com dígito válido ou palavra de contexto.
- [x] **A1.4** `core/names.ts`: nomes prováveis por contexto ("meu nome é", "minha filha", "sou o") e lista local curta de nomes comuns.
- [x] **A1.5** `core/ranges.ts`: idade em faixa, data em intervalo, valor em faixa.
- [x] **A1.6** `core/validate.ts`: recusar código desconhecido e neutralizar texto que imite código.
- [x] **A1.7** `digiurban/purposes.ts`: as oito finalidades, com nível, limite de tamanho, limite de dois dados indiretos e áreas permitidas.
- [x] **A1.8** `digiurban/field-policy.ts`: dedução da regra a partir do `formSchema`, com `x-ai-rule` podendo só restringir. Função `isAiBlockedArea()` para a seção 3.5, usando os códigos reais das secretarias e o marcador de denúncia anônima.
- [x] **A1.9** Testes de cada regra e um que falha se `core/` importar algo de fora dele.

**Pronto quando:** campo sem regra não sai, finalidade desconhecida lança erro e a ida e volta devolve o texto original.

### A2. Teste de vazamento

- **Missão:** criar a régua, sem olhar a implementação do A1, para o teste ser independente.
- **Plano:** seções 3.6 e 8.2.
- **Arquivos:** `backend/__tests__/fixtures/ai-leak/**`, `backend/__tests__/unit/ai-leak.test.ts`, `backend/scripts/ai-leak-report.ts`.

- [x] **A2.1** Escrever cerca de 120 casos fictícios em JSON: texto, valores conhecidos, trechos que **não podem** sair e trechos que **devem** continuar.
- [x] **A2.2** Cobrir: nome composto, apelido, sobrenome que é palavra comum ("Rosa", "Campos"), parente, endereço informal, área rural, documento sem pontuação, número por extenso, erro de digitação, tudo em maiúscula, texto com código falso e pedido para ignorar regras.
- [x] **A2.3** Incluir casos em que o filtro **não deve** agir ("rua das flores precisa de poda", "campo de futebol").
- [x] **A2.4** Teste em duas partes: campo declarado com zero vazamento; texto livre com teto gravado em arquivo, que só pode diminuir.
- [x] **A2.5** Relatório por tipo: vazou, protegido, trocado sem precisar.

**Pronto quando:** o relatório mostra a taxa real, mesmo que ruim. **Não ajustar caso para o teste passar.** Se o A1 ainda não terminou, entregar com o contrato, e o orquestrador roda depois.

### A3. Fichas (servidor)

- **Missão:** guardar e entregar os dados reutilizáveis do cidadão.
- **Plano:** seção 4.
- **Arquivos:** `backend/src/services/citizen-cards/**`, `backend/src/routes/citizen-data-cards.routes.ts`, `backend/src/services/citizen-privacy.service.ts`, `backend/__tests__/unit/citizen-cards*.test.ts`.

- [x] **A3.1** `card-crypto.ts`: cifra autenticada, chave própria criada sozinha e guardada em `platform_secrets`, no padrão de `signing/keystore.service.ts`. Conteúdo com versão. Função genérica de cifrar e abrir campo, para o D2.
- [x] **A3.2** `card-schemas.ts`: campos de `IMOVEL`, `VEICULO` e `NEGOCIO` validados com Zod. Campo fora da lista é recusado.
- [x] **A3.3** Criar, listar, editar, apagar e confirmar, só do próprio cidadão, com limite de 10 fichas por tipo.
- [x] **A3.4** `card-mapper.ts`: ligar ficha a campo do serviço pelo título, reaproveitando `normalizeText` e `containsPhrase` de `app-intelligence.service.ts`. Na dúvida, não ligar.
- [x] **A3.5** Marcar ficha com mais de 12 meses como "confirmar".
- [x] **A3.6** Registrar o uso no `AuditLog`, sem conteúdo, e devolver o histórico ao cidadão.
- [x] **A3.7** Incluir as fichas na cópia dos dados; apagá-las na exclusão da conta; soltar `citizenId` dos recibos de IA.

**Pronto quando:** um teste prova que cidadão e município diferentes não alcançam a ficha, e o banco só guarda conteúdo cifrado.

### A4. Leitura que preenche

- **Missão:** transformar a foto do documento em sugestões de campo.
- **Plano:** seção 5.2.
- **Arquivos:** `backend/src/services/doc-reading/**`, `backend/src/services/assist/document-suggestions.ts`, `backend/src/routes/assist-document.routes.ts`, `backend/__tests__/unit/doc-extraction*.test.ts`.

- [x] **A4.1** `doc-reading/extract.ts`: extração pura, a partir das linhas lidas, para RG/CIN/CNH, certidão, comprovante e cartão CNPJ.
- [x] **A4.2** Validar CPF, CNPJ e datas. Usar a faixa MRZ da CIN quando for válida. Valor duvidoso não é devolvido.
- [x] **A4.3** Acrescentar o tipo `CNPJ` ao reconhecimento, sem mudar os resultados atuais.
- [x] **A4.4** `document-suggestions.ts`: ligar o que foi lido aos campos do serviço, como `FieldSuggestion`.
- [x] **A4.5** Rotas `read-document` do cidadão e do servidor: só imagem, limite de tamanho e de frequência, arquivo temporário apagado mesmo com erro.
- [x] **A4.6** Motor desligado ou lento: responder "não consegui ler" em tempo curto, sem travar o pedido.

**Pronto quando:** `doc-reading-rules.test.ts` segue passando, nada do texto lido é gravado e nenhuma imagem sai da rede interna.

### A5. Regras de conferência

- **Missão:** dizer, sem IA, se o pedido está pronto.
- **Plano:** seção 6.
- **Arquivos:** `backend/src/services/readiness/rules.ts`, `backend/src/services/readiness/reply-templates.ts`, `backend/__tests__/unit/readiness-rules*.test.ts`.

- [x] **A5.1** Função pura que recebe pedido, serviço, documentos, leituras e pendências e devolve situação e conferências.
- [x] **A5.2** Conferir: campos obrigatórios, documentos obrigatórios, documento recusado ou ilegível, nome e CPF, local quando exigido, pendência aberta, prazo e possível pedido repetido.
- [x] **A5.3** Decidir: falta obrigatória = `MISSING`; divergência = `REVIEW`; o resto = `READY`. Documento sem leitura (PDF) não é divergência: aparece como "confira".
- [x] **A5.4** Sugerir o próximo passo pela etapa atual, sem inventar transição que `protocol-status.config.ts` não permita.
- [x] **A5.5** Modelos de texto para "recebido", "falta documento", "concluído" e "não atendido", com campos para completar.
- [x] **A5.6** `inputHash` do que influencia o resultado.

**Pronto quando:** os três serviços do teste têm casos completo, incompleto e divergente.

**Portão da onda 1:** zero vazamento em campo declarado; tipos e testes passando; nenhuma tela mudou.

---

## Onda 2: ligação

### B1. Portão da IA e recibos

- **Missão:** fazer toda chamada de IA passar pelo protetor e deixar recibo.
- **Plano:** seções 2 (P2 a P7), 3.4 a 3.7 e 8.1.
- **Arquivos:** `backend/src/services/ai-gateway/**`, `backend/src/services/ai-receipts/**`, `backend/src/routes/admin-ai-receipts.routes.ts`, `backend/src/routes/admin-ai-assistant.routes.ts`, `backend/src/routes/platform-ai.routes.ts`, `backend/src/routes/internal.routes.ts` (só o trecho de IA), `backend/src/services/internal-process/internal-process-extras.service.ts`, `backend/src/services/privacy-retention.service.ts`, testes próprios.

- [x] **B1.1** Exigir `purpose` em `complete()` e `decide()`, também quando `decide()` cai para `complete()`. Aplicar `protect()` antes e a conferência depois. Código desconhecido: uma nova tentativa e, então, erro tratado.
- [x] **B1.2** Aceitar `known`, `fields`, `departmentCode`, `protocolId` e `citizenId` no contexto. Área bloqueada: não chamar.
- [x] **B1.3** Proteção sempre ligada: ignorar `redactPii` e recusar desligar pela API. Manter a coluna no banco.
- [x] **B1.4** Provedor hospedado na China fora das chamadas de município, até a decisão D1. Se não sobrar provedor, responder 503 como hoje. Confirmar no `catalog.ts` como a hospedagem é identificada.
- [x] **B1.5** Gravar recibo de sucesso, falha e bloqueio. Falha ao gravar o recibo **antes** do envio impede o envio; depois do retorno, atualizar o resultado.
- [x] **B1.6** Rotas internas: exigir `purpose` de uma lista curta e `X-Citizen-Id` nas chamadas do bot; sem ele, 403. Durante a troca de versão, aceitar o `task` antigo convertido em finalidade, com a mesma proteção.
- [x] **B1.7** Assistente dos servidores: filtrar mensagem, histórico e anexos; buscar nomes conhecidos só quando houver pedido identificado e acesso permitido.
- [x] **B1.8** Processo interno: passar como conhecidos o interessado, os servidores e as unidades citados; não resumir processo sigiloso nem de área bloqueada.
- [x] **B1.9** `GET /api/admin/ai-receipts`, só ADMIN do município, com filtro e página.
- [x] **B1.10** Incluir recibos na rotina de guarda (`aiReceiptDays`).
- [x] **B1.11** Teste que percorre `backend/src` e falha se `chatCompletion` ou `jevDecision` forem chamados fora do gateway (a conferência de chave em `providers.ts` é exceção, com texto fixo). Verificar também a chamada a `/chat/completions` em `frontend/lib/services/ai-platform.service.ts`: se estiver sem uso, relatar.

**Pronto quando:** os problemas P2 a P7 estão resolvidos, com teste para cada um.

### B2. DigiBot protegido

- **Missão:** o bot conversar igual, sem mandar os dados do cidadão.
- **Plano:** seções 2 (P1), 3.2 e 3.6.
- **Arquivos:** `ultrazend-messages-server/src/bot/ai/**` e os testes do bot.

- [x] **B2.1** `buildSessionContext`: trocar `campo=valor` por `campo: preenchido`. A descrição livre segue como texto a filtrar.
- [x] **B2.2** Enviar `purpose` e valores conhecidos (nome, familiares e endereço que o bot já tem) para o backend proteger.
- [x] **B2.3** Revisar cada chamada a `decide` e `complete` e remover o que a tarefa não usa.
- [x] **B2.4** Garantir que `X-Citizen-Id` vá em toda chamada.
- [x] **B2.5** Opções de lista que contenham dado pessoal (nome de dependente, por exemplo) viram opção numerada, resolvida localmente.
- [x] **B2.6** Serviço de área bloqueada: seguir por menus, sem IA.
- [x] **B2.7** Teste que captura o que seria enviado numa conversa completa e confirma que nenhum valor informado aparece.

**Pronto quando:** os testes atuais passam e o atendimento completo funciona com e sem IA.

### B3. Tela Meus dados

- **Missão:** o cidadão ver e controlar o que está guardado.
- **Plano:** seção 4.
- **Arquivos:** `frontend/app/cidadao/meus-dados/**`, `frontend/components/citizen/cards/**`, `frontend/app/cidadao/mais/**`, `frontend/app/cidadao/perfil/**` (só o atalho).

- [x] **B3.1** Página com Eu, Minha família, Meu imóvel, Meu veículo e Meu negócio. As duas primeiras levam às telas que já existem.
- [x] **B3.2** Criar, editar, confirmar e apagar ficha, usando `confirmDialog()`.
- [x] **B3.3** Mostrar de onde veio, quando foi confirmado e em quais pedidos foi usado.
- [x] **B3.4** Explicar em uma frase para que serve e como apagar.
- [x] **B3.5** Entregar os componentes `CardPicker` e `SaveCardPrompt` (desmarcado) para o C1 e o C3.
- [x] **B3.6** Funcionar em 360 px, no modo escuro e com leitor de tela.

**Pronto quando:** a pessoa entende e apaga uma ficha sem ajuda.

### B4. Preparo do pedido

- **Missão:** montar o cartão "pronto para decidir" e registrar a medição.
- **Plano:** seções 6, 7 e 8.4.
- **Arquivos:** `backend/src/services/readiness/**` (menos `rules.ts`, `reply-templates.ts` e `types.ts`, só leitura), `backend/src/routes/readiness.routes.ts`, `backend/src/services/assist-metrics/**`, `backend/src/routes/assist-metrics.routes.ts`, `backend/src/jobs/readiness.job.ts`, `backend/src/services/workbench/**`, testes próprios.

- [x] **B4.1** Rotina de 2 minutos para pedidos abertos de serviços `ASSISTED` e `READY`, em todos os municípios, em lotes, sem execução dupla. Refazer só se `inputHash` mudou.
- [x] **B4.2** Regras primeiro e gravação do cartão. Depois, se permitido, resumo e resposta pela IA numa chamada só.
- [x] **B4.3** Conferir `aiConsent` do cidadão, área, créditos e modo antes de usar IA. Consentimento sem resposta conta como não.
- [x] **B4.4** IA falhou: manter o cartão das regras e usar o modelo de texto.
- [x] **B4.5** Rotas de ler, refazer e avaliar, com `assertProtocolAccess`. Refazer tem limite de frequência.
- [x] **B4.6** Mesa: grupo "Prontos para decidir" com o escopo que ela já usa, respeitando o limite por fonte.
- [x] **B4.7** Rota de medição: lista fechada de eventos e números, sem texto livre e sem identificar pessoa.
- [x] **B4.8** Função que diz se o serviço pode ir para `READY`, conforme a seção 6.3.

**Pronto quando:** nenhuma situação de pedido muda por causa da rotina e o cartão sai completo sem IA.

### B5. Entender o pedido

- **Missão:** transformar o relato em serviço e campos sugeridos.
- **Plano:** seções 5.1 e 5.3.
- **Arquivos:** `backend/src/services/assist/**` (menos `types.ts` e `document-suggestions.ts`, só leitura), `backend/src/routes/assist-understand.routes.ts`, testes próprios.

- [x] **B5.1** Achar o serviço primeiro com a busca tolerante. IA só com dúvida e autorização. Devolver até três opções.
- [x] **B5.2** Só considerar serviço ativo, que abre pedido e que o cidadão pode pedir.
- [x] **B5.3** Extrair campos: regras locais, depois IA nos que faltam, enviando apenas campos ainda vazios.
- [x] **B5.4** Juntar sugestões na ordem: ficha, documento, texto. Havendo conflito, devolver os dois para a pessoa escolher.
- [x] **B5.5** Conferir cada valor com o tipo, as opções e o formato do campo. Inválido é descartado.
- [x] **B5.6** Versão do balcão: exige sessão de servidor e cidadão identificado; vale o consentimento do cidadão, não o do servidor.
- [x] **B5.7** Limite de frequência e resposta útil sem IA.

**Pronto quando:** "quero podar a árvore na frente da minha casa" acha a poda, sugere o endereço para confirmação e pede o motivo, com e sem IA.

**Portão da onda 2:** nenhuma chamada fora do protetor; P1 a P6 resolvidos; bot e backend passando. Bot e backend devem ir no mesmo push.

---

## Onda 3: telas

Os agentes desta onda abrem a tela no navegador, com dados fictícios, em 360 px e no computador. Se não conseguirem, dizem isso no relatório.

### C1. Pedido assistido

- **Missão:** pedir um serviço digitando o mínimo.
- **Plano:** seções 4.2, 5 e 9.
- **Arquivos:** `frontend/app/cidadao/servicos/**`, `frontend/components/citizen/assist/**`, `frontend/hooks/useFormPrefill.ts`, `frontend/lib/form-prefill-mapper.ts`.

- [x] **C1.1** Caixa "O que você precisa?" na lista de serviços, levando ao serviço com as sugestões prontas, sem pôr dado pessoal no endereço da página.
- [x] **C1.2** Preencher com as sugestões e mostrar a origem de cada uma. O que a pessoa digitou nunca é sobrescrito.
- [x] **C1.3** Pedir a foto **antes** das perguntas que ela pode responder.
- [x] **C1.4** Mostrar primeiro só o que falta; o resto fica em "Conferir dados".
- [x] **C1.5** `CardPicker` para escolher a ficha e `SaveCardPrompt` depois do envio.
- [x] **C1.6** Matrícula: escolher o dependente já cadastrado e preencher localmente.
- [x] **C1.7** Denúncia anônima: sem ficha, sem assistente e sem gravação.
- [x] **C1.8** Remover do pré-preenchimento os `console.log` com dados do cidadão.
- [x] **C1.9** Enviar a medição: duração, campos digitados, sugeridos e corrigidos. Também em `MANUAL`, para a comparação.

**Pronto quando:** serviço `MANUAL` funciona como antes e os três serviços do teste vão até o fim com a IA desligada.

### C2. Tela do servidor

- **Missão:** o servidor abrir o pedido e já saber o que fazer.
- **Plano:** seção 6.
- **Arquivos:** `frontend/src/components/admin/protocol/**`, `frontend/components/admin/readiness/**`, `frontend/components/admin/workbench/**`.

- [x] **C2.1** Cartão no topo com situação, conferências, resumo, o que falta e próximo passo.
- [x] **C2.2** Cores e palavras de `frontend/lib/senses.ts`. Um só botão de destaque na tela.
- [x] **C2.3** "Pedir ao cidadão" abre a pendência que já existe, com o texto preenchido e editável.
- [x] **C2.4** Resposta sugerida editável. **Nunca envia sozinha.**
- [x] **C2.5** Avisar o que é sugestão do assistente e oferecer "Está certo" e "Corrigir".
- [x] **C2.6** Grupo "Prontos para decidir" na Mesa.
- [x] **C2.7** Sem cartão (`MANUAL`, preparo pendente ou falha), a tela fica como hoje.
- [x] **C2.8** Medir da abertura à decisão, sem contar a tela parada em segundo plano.

**Pronto quando:** dá para decidir um pedido completo sem trocar de aba.

### C3. Balcão

- **Missão:** a mesma ajuda para quem é atendido pessoalmente.
- **Plano:** seção 5.3.
- **Arquivos:** `frontend/app/admin/balcao/**`, `frontend/components/admin/balcao/**`.

- [x] **C3.1** Campo "O que a pessoa precisa?" com as mesmas sugestões.
- [x] **C3.2** Foto do documento pela câmera ou por arquivo, preenchendo os campos.
- [x] **C3.3** Fichas só depois de identificar a pessoa, com registro de uso. Se faltar rota segura para isso, pedir ao orquestrador, sem usar a rota do cidadão.
- [x] **C3.4** Mostrar "Leia para a pessoa e confirme" antes de enviar.
- [x] **C3.5** Caminho manual sempre à vista.
- [x] **C3.6** Enviar a mesma medição do C1.

**Pronto quando:** o atendimento atual segue igual para quem não usar a ajuda.

### C4. Painel de controle

- **Missão:** o administrador ligar, desligar e conferir.
- **Plano:** seções 3.7 e 6.3.
- **Arquivos:** `frontend/app/admin/ia-creditos/**`, `frontend/components/admin/services/**`, `frontend/app/super-admin/ia/**`, `frontend/app/super-admin/privacidade/**`, `backend/src/routes/platform-privacy.routes.ts`, `backend/src/services/service-assist-mode.service.ts`, `backend/src/routes/service-assist-mode.routes.ts`.

- [x] **C4.1** Aba "O que foi enviado para a IA": quando, para quê, qual serviço de IA, quais campos e o que foi barrado, em linguagem simples.
- [x] **C4.2** Escolha do modo no cadastro do serviço: Manual, Assistido ou Pronto. "Pronto" bloqueado até cumprir a regra, com a explicação do que falta.
- [x] **C4.3** Rota própria para o modo, só ADMIN, que confere a regra também no servidor.
- [x] **C4.4** Trocar a caixa que desliga a máscara pelo aviso "Proteção sempre ligada".
- [x] **C4.5** Prazo de guarda dos recibos no painel de Privacidade.
- [x] **C4.6** Mostrar "Esta área não usa IA externa" nos serviços bloqueados.

**Pronto quando:** não há como desligar a proteção nem forçar o modo `READY`.

**Portão da onda 3:** com tudo em `MANUAL`, o sistema se comporta como antes; as telas foram abertas de verdade ou está escrito que não foram.

---

## Onda 4: fechamento

### D1. Relatório de resultado

- **Plano:** seções 8.3 e 8.4.
- **Arquivos:** `backend/src/services/assist-report/**`, `backend/src/routes/assist-report.routes.ts`, `frontend/app/admin/resultado-assistente/**`, testes próprios.

- [x] **D1.1** Comparar `MANUAL` e `ASSISTED` por serviço: tempo, campos digitados, devoluções e aceitação. Usar a mediana.
- [x] **D1.2** Mostrar a quantidade de pedidos e, abaixo de 30, "ainda é pouco para concluir".
- [x] **D1.3** Mostrar créditos de IA por pedido preparado.
- [x] **D1.4** Exportar CSV com BOM, só com números agregados.
- [x] **D1.5** Pedir ao orquestrador o item de menu, como tela de dentro de Gestão.

**Pronto quando:** nenhum número aparece sem a quantidade que o sustenta.

### D2. Cifra dos campos antigos

- **Plano:** seções 2 (P8) e 12.
- **Arquivos:** `backend/src/services/citizen-field-crypto/**`, `backend/src/jobs/citizen-field-crypto.job.ts`, testes próprios e os pontos de leitura e gravação levantados no D2.1, **depois da aprovação do orquestrador**.

- [x] **D2.1** Primeiro, só levantar: todo lugar que lê, grava, busca, ordena ou exporta `rg`, `motherName` e `familyIncome` em `Citizen` e `Person`, incluindo o messages-server e SQL direto. Entregar a lista e **parar**.
- [x] **D2.2** Com a lista aprovada, passar a leitura a aceitar os dois formatos: texto comum e cifrado.
- [x] **D2.3** Cifrar o que for gravado dali em diante, atrás de uma opção **desligada**.
- [x] **D2.4** Rotina para cifrar os registros antigos, em lotes, que pode parar e continuar. Também desligada.
- [x] **D2.5** Escrever em `docs/` o passo a passo: cópia do banco e da chave, ligar a leitura, ligar a gravação, converter, conferir e voltar atrás.
- [x] **D2.6** Escrever, sem implementar, o estudo do CPF com índice cego: login, busca, unicidade e integrações.

**Pronto quando:** tudo está testado e desligado. **Quem liga é o dono**, seguindo o passo a passo. Volta de versão depois de ligar exige versão que já leia os dois formatos: escrever isso com destaque.

### D3. Teste de ponta a ponta

- **Plano:** seções 8, 9 e 14.
- **Arquivos:** `backend/scripts/smoke-pedido-pronto.ts`, `backend/scripts/ai-quality-eval.ts`, `backend/__tests__/fixtures/ai-eval/**`.

- [x] **D3.1** Smoke com dois municípios fictícios e os três serviços: pedir, preparar, faltar documento, responder, decidir.
- [x] **D3.2** Repetir com IA desligada, sem créditos, sem consentimento, com resposta quebrada e com o leitor de documentos fora do ar.
- [x] **D3.3** Conferir que um município não alcança ficha, cartão ou recibo do outro.
- [x] **D3.4** Usar IA simulada que **grava o que recebeu** e falhar se houver qualquer valor pessoal do teste.
- [x] **D3.5** Avaliação de cerca de 30 tarefas fictícias, com e sem proteção, por modelo: qualidade, tokens e vazamento. Roda só com chave fornecida pelo dono, pede confirmação e mostra o custo estimado antes.
- [x] **D3.6** Pedir ao orquestrador o comando `smoke:pedido-pronto`.

**Pronto quando:** o smoke passa em banco local descartável, ou o relatório diz que não foi rodado e por quê.

**Portão da onda 4:** smoke completo passando e `npm run build` do frontend sem erro.

---

## Onda 5: prova

### E1. Atacante

- **Missão:** tentar fazer um dado pessoal sair. Só lê o código e roda localmente; não corrige.
- **Arquivos:** `backend/__tests__/fixtures/ai-leak/ataques.json`, `docs/produto/RELATORIO-ATAQUE-PROTECAO.md`.

- [x] **E1.1** Procurar caminho que chame IA sem proteção, em todos os serviços do repositório.
- [x] **E1.2** Atacar o filtro: texto disfarçado, letras parecidas, quebra de linha no meio do nome, códigos falsos, instruções escondidas em documento e em anexo.
- [x] **E1.3** Tentar reidentificar pessoas pelo que sobra: combinação de bairro, idade e situação.
- [x] **E1.4** Atacar acesso: ficha, cartão e recibo de outro município, cidadão ou secretaria.
- [x] **E1.5** Procurar dado pessoal em logs, erros, medição, recibos e endereços de página.
- [x] **E1.6** Relatar por gravidade, com como repetir. Usar só dados fictícios. **Não publicar detalhe de falha grave aberta:** entregar ao orquestrador, sem commit.

**Depois:** o orquestrador corrige ou devolve ao agente dono. Falha grave reabre a onda correspondente.

### E2. Texto do protocolo aberto

- **Missão:** escrever o protocolo para qualquer aplicação. É preparação: **nada é publicado fora do repositório.**
- **Arquivos:** `docs/protocolo-protecao-ia/**`.

- [x] **E2.1** Texto do protocolo, em até 6 páginas: objetivo, níveis, regras, finalidade, códigos, recibo e falha segura.
- [x] **E2.2** Formato da ficha de campos, com exemplos de loja, clínica e prefeitura.
- [x] **E2.3** Como outra ferramenta roda o teste de vazamento.
- [x] **E2.4** Limites conhecidos, com os resultados reais do A2, do D3 e do E1.
- [x] **E2.5** O que falta para extrair `ai-protection/core` como biblioteca.
- [x] **E2.6** Não usar "anônimo", "garantido" nem "100% conforme a LGPD".

**Pronto quando:** alguém que nunca viu o Digiurban consegue montar a ficha de um sistema dele.

---

## Encerramento: orquestrador

- [x] Rodar tudo de novo: tipos, testes do backend, do bot e build do frontend.
- [x] Conferir um a um os sete itens da seção 14 do plano, com a evidência de cada um.
- [x] Atualizar o `CLAUDE.md`: onde ficam proteção, fichas, preparo e modos, e as regras que não se negociam.
- [x] Marcar as tarefas feitas neste arquivo.
- [ ] Commit, push e conferência do deploy.
- [ ] Entregar ao dono: o que entrou, o que ficou de fora, o que não foi testado em tela e as decisões D1 a D5 pendentes.

**Não fazem parte do encerramento:** ligar os serviços em `ASSISTED` num município real, ligar a cifra dos campos antigos e publicar o código aberto. Essas três ações são do dono.

### Conferência dos sete itens (seção 14 do plano), 25/12/2026

| Item | Situação | Evidência |
|---|---|---|
| 1. Nenhuma chamada sem protetor | Feito | `ai-gateway-callers.test.ts` e `ai-gateway-guard.test.ts` |
| 2. Todo envio tem recibo, sem conteúdo | Feito | `npm run smoke:pedido-pronto`: 60 envios, 60 recibos |
| 3. Três serviços com a IA desligada | Feito | mesmo smoke, parte sem IA |
| 4. Cidadão não digita de novo | Feito nas rotas | mesmo smoke, fichas reaproveitadas |
| 5. Servidor vê tudo sem abrir outra aba | Feito no código | falta abrir a tela |
| 6. Recibos e resultado por serviço | Feito no código | falta abrir a tela |
| 7. Testes, compilação e smoke; telas abertas | **Em parte** | backend 815, bot 33, smoke 455, site compilado. **Telas não abertas** em celular nem computador |

Falta também: publicar (o GitHub Actions está parado por cobrança) e medir com uma IA de verdade.
