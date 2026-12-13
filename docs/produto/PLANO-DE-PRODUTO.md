# DigiUrban: plano de produto
> Gerado em 13/12/2026 a partir da auditoria FUSE e de pesquisa de mercado. Commit: 8c2a593. Para implementar com o Claude Code: comece pela seção 9.

Este arquivo complementa os documentos de produto que já existem no repositório (`docs/produto/PLANO-PRODUTO.md`, de 11/11/2026, e `docs/produto/DIAGNOSTICO-PRODUTO.md`, de 12/11/2026). Aqueles tratam da experiência de uso (Mesa, Ctrl+K, telas em passos). Este trata de levar o produto ao mercado: o que vender, para quem, por quanto, como a prefeitura compra e o que falta para a primeira venda. Quando os dois falarem da mesma coisa, o de UX manda na tela e este manda na prioridade.

## 1. Resumo em uma página

**O que é.** Plataforma de governo digital para prefeituras, em nuvem e multi-município: portal e app do cidadão (pedidos com prazo, documentos, família, assistente), painel dos servidores (protocolos, balcão, mesa de trabalho, processo interno, organograma, agenda, mapa), Painel do Prefeito com modo TV, 23 apps de secretaria (saúde com TFD e farmácia, educação, assistência social, agricultura, habitação e outros), assinatura eletrônica avançada embutida, contratação pública guiada pela Lei 14.133 com pesquisa de preços automática, DigiBot (entende sem IA, usa IA paga por créditos quando precisa) e biometria facial com consentimento.

**Para quem.** Prefeituras pequenas e médias (inferido: 10 mil a 100 mil habitantes), começando pelo interior de São Paulo, onde está o único município de teste (Palmital). Quem decide: prefeito e secretário de administração; quem influencia: controle interno, jurídico e TI.

**Por que alguém pagaria.** Porque a prefeitura precisa cumprir obrigações que já existem (Carta de Serviços e ouvidoria com prazo de 30 dias da Lei 13.460/2017, processo de contratação documentado da Lei 14.133/2021) e porque o prefeito quer mostrar resultado. O DigiUrban entrega as duas coisas numa ferramenta só, com app nas lojas.

**Estado atual em uma frase.** Produto muito completo e no ar (digiurban.com.br respondeu em 11/12/2026, deploy automático com testes), mas sem nenhum município pagante: Palmital é teste sem contrato (`docs/apps-nativos/FALTA-PARA-REVISAO-APPLE.md`), a App Store recusou duas vezes e a página de venda ainda não mostra telas reais.

**Nota da matriz FUSE.** 60 de 100 (operacional, classe B). O piloto de 11/12/2026 mostrou que dois pontos da matriz estavam errados a favor do produto (o workflow roda testes; o isolamento por município é feito pelo token).

**Recomendação.** Levar ao mercado. É o produto mais maduro do universo cidade e o que absorve os outros: o Cidadi deve ser servido por ele (não como código separado) e a Cultura Viva deve virar um app dele.

**Os 3 próximos passos.**
1. Fechar a casa para venda: 2FA no console da plataforma, infraestrutura própria para dados de município (sair da VPS compartilhada com cerca de 20 apps), corrigir o domínio dos subdomínios (`*.digiurban.com` no nginx contra `digiurban.com.br` no DNS) e empurrar o commit de rollback do piloto (3cd789d).
2. Montar o kit de venda pública: pacote de entrada que caiba em dispensa por valor (até R$ 65.492,11 por ano em 2026), modelos de ETP e Termo de Referência, proposta padrão, contrato com SLA e acordo de tratamento de dados (LGPD).
3. Conseguir o primeiro contrato assinado (Palmital ou outro município da região) e transformar esse uso em atestado de capacidade técnica e caso com números na página de venda.

## 2. Nome, marca e domínio

| Item | Situação | Evidência |
|---|---|---|
| Domínio principal | digiurban.com.br, com www, notificacoes (envio de e-mail) e mail | `_contexto/Digiurbanlite.md`, mapa DNS |
| digiurban.com | Ocupado (conferido em 13/12/2026 pela ferramenta da Hostinger). Não está no DNS da conta. O nginx usa a regex `*.digiurban.com` (sem .br) | contexto, pendência do inventário |
| Marca nas lojas | "DigiUrban" (App Store id 6833740939), pacote `br.com.digiurban.app` | `docs/apps-nativos/FALTA-PARA-REVISAO-APPLE.md`, `docs/apps-nativos/PUBLICAR.md` |
| Grafia | O código e os documentos alternam "DigiUrban" e "Digiurban" | `docs/produto/*.md` contra `CLAUDE.md` |

**O nome combina com o produto?** Sim, com ressalvas. "Digi" + "Urban" comunica governo digital e cidade, é curto e tem o .com.br. Duas ressalvas: (1) "Urban" é inglês e o comprador é prefeito de cidade pequena, muitas vezes rural (inferido: soa como produto de capital); (2) a grafia oscila. Recomendação: manter o nome (já está nas lojas, no DNS e no domínio de e-mail), fixar a grafia "DigiUrban" em todo lugar e usar um subtítulo em português que explique: "DigiUrban, a prefeitura no celular".

**Cidadi.** O domínio cidadi.com também é do Charles e aponta para a mesma VPS. cidadi.com.br está ocupado (conferido em 13/12/2026; não sabemos por quem). A decisão sobre a marca Cidadi está no plano do repositório `cidadi`: a recomendação é servir a marca a partir deste código (o DigiUrban já resolve município por domínio próprio, campo `Tenant.customDomain` em `digiurban/backend/prisma/schema.prisma`) e arquivar o repositório separado.

## 3. O que o produto faz hoje

Fonte principal: `CLAUDE.md` do repositório (atualizado até 11/12/2026) conferido contra os arquivos citados. Contagens: 23 apps em `digiurban/frontend/app/admin/apps/`, cerca de 409 serviços declarados nos arquivos de catálogo `digiurban/backend/src/catalog/services/*.ts` (o documento de arquitetura fala em 404), 114 arquivos de rota em `digiurban/backend/src/routes/`, 40 arquivos de teste.

### 3.1 Cidadão (portal web, PWA e app nativo)

| Funcionalidade | Evidência |
|---|---|
| Login próprio do cidadão (cookie httpOnly separado do servidor) | `digiurban/backend/src/middleware/citizen-auth.ts` |
| Catálogo de serviços por secretaria, busca tolerante a erro de digitação | `digiurban/frontend/app/cidadao/servicos/`, `digiurban/backend/src/services/digibot/text-match.ts` |
| Pedir serviço em passos, com conferência e tela "Pedido recebido" | `docs/produto/DIAGNOSTICO-PRODUTO.md` seção 6.1 (feito em 12/11/2026) |
| Meus pedidos com etapa e data prevista | `digiurban/frontend/app/cidadao/protocolos/`, `digiurban/backend/src/services/citizen-protocol-eta.ts` |
| Meus documentos, família, perfil, níveis Bronze/Prata/Ouro | `digiurban/frontend/app/cidadao/{meus-documentos,familia,perfil}` |
| Assistente (DigiBot) com atendimento humano, fila e aviso fora do app | `ultrazend-messages-server/src/` (ver `CLAUDE.md`, seção "Arquitetura do Bot") |
| Biometria facial para conferir identidade, com consentimento por finalidade | `ultrazend-face-server/src/services/face/decisions.ts`, `docs/LGPD-RIPD-BIOMETRIA-FACIAL.md` |
| Excluir minha conta (exigência das lojas) | `digiurban/frontend/app/excluir-conta/` |
| Conferência pública de documento assinado por QR | `digiurban/frontend/app/validar-documento/page.tsx` |
| Página pública "Prefeitura em números" (opcional por município) | `digiurban/frontend/app/prefeitura-em-numeros/page.tsx`, `digiurban/backend/src/services/city-numbers/city-numbers.service.ts` |
| Landing própria de cada município no subdomínio (white-label) | `digiurban/frontend/components/landing/MunicipioLanding.tsx`, `digiurban/frontend/app/landing/page.tsx` |
| App nativo iOS e Android (Capacitor) com push | `digiurban/mobile/`, `docs/apps-nativos/` |

### 3.2 Servidores (painel da prefeitura)

| Funcionalidade | Evidência |
|---|---|
| Protocolos com etapas, pendências, prazo (SLA), atribuição e matriz de transição por papel | `digiurban/backend/src/config/protocol-status.config.ts`, `digiurban/backend/src/services/protocol-sla.service.ts` |
| Balcão (atendimento presencial em 3 passos) | `digiurban/frontend/app/admin/balcao/` |
| Mesa de trabalho e Primeiros passos do município | `digiurban/backend/src/services/activation/activation.service.ts`, `digiurban/frontend/app/admin/primeiros-passos/` |
| Busca global (pessoas, pedidos, telas) | `digiurban/backend/src/services/admin-search.service.ts` |
| Processo interno (memorando, ofício, parecer, processo administrativo) com caixa por unidade | `digiurban/backend/src/services/internal-process/`, `digiurban/frontend/app/admin/processos-internos/` |
| Contratação pública guiada pela Lei 14.133 (licitação, dispensa, inexigibilidade, registro de preços, adesão a ata), com documentos obrigatórios por etapa e limites da dispensa de 2026 | `digiurban/backend/src/services/internal-process/flows/flows.ts`, teste `__tests__/unit/internal-process-flows.test.ts` |
| Pesquisa de preços em fontes oficiais (Compras.gov.br e outras) com lista de compras | `digiurban/backend/src/services/prices/`, `digiurban/frontend/app/admin/pesquisa-precos/` |
| Assinatura eletrônica avançada (Lei 14.063/2020, art. 4º, II) com AC própria, PDF com folha de assinaturas e QR | `digiurban/backend/src/services/signing/signature.service.ts`, `signed-pdf.service.ts` |
| Modelos de documento por município (WYSIWYG) | `digiurban/frontend/app/admin/` (templates), `digiurban/backend/src/catalog/document-templates/` |
| Organograma, lotações, cargos, equipes | `digiurban/frontend/app/admin/organograma/`, `digiurban/backend/src/middleware/org-chart-auth.ts` |
| Agenda central e Agenda do Prefeito; mapa de pedidos geocodificados | `digiurban/backend/src/services/central-calendar.service.ts`, `jobs/protocol-geocoding.job.ts` |
| Gabinete: Painel do Prefeito com abas, "Cobrar" secretaria, modo TV | `digiurban/frontend/app/admin/gabinete/painel-prefeito/`, `digiurban/backend/src/services/gabinete/` |
| Resumo semanal ao gabinete | `digiurban/backend/src/services/city-numbers/weekly-summary.service.ts` |
| Assistente dos servidores com IA (cobrado em créditos do município) | `digiurban/backend/src/routes/admin-ai-assistant.routes.ts`, `services/ai-gateway/` |
| E-mail transacional por modelos editáveis (VeloMail) | `digiurban/backend/src/services/mail/` |
| 23 apps de secretaria (saúde, educação, assistência social, agricultura, cultura, esportes, turismo, habitação, licenciamento, meio ambiente, mobilidade, defesa civil, segurança escolar e outros) | `digiurban/frontend/app/admin/apps/*`, `digiurban/backend/src/services/{farmacia,habitacao,licenciamento,...}` |

### 3.3 Plataforma (dono do SaaS)

| Funcionalidade | Evidência |
|---|---|
| Console da plataforma: municípios, equipe (Admin/Suporte), auditoria, monitoramento, backups | `digiurban/frontend/app/super-admin/`, `digiurban/backend/src/routes/platform-panel.routes.ts` |
| Catálogo de planos editável (Básico R$ 299, Profissional R$ 799, Enterprise R$ 1.999 por mês, padrão do código) | `digiurban/backend/src/services/plan-config.service.ts` linhas 40 a 42 |
| Faturas por município (sem gateway de pagamento) | `digiurban/backend/src/services/platform-billing.service.ts`, modelo `Invoice` |
| Leads da página de venda | `digiurban/backend/src/routes/public-leads.routes.ts`, modelo `Lead` |
| Provisionamento de município com catálogo de serviços e modelos | `digiurban/backend/src/services/tenant-provisioning.service.ts` |
| Carteira de créditos de IA por município, aviso de saldo baixo | `CLAUDE.md` (IA = gateway), modelos `AiTenantWallet`, `AiCreditLedger` |
| Prazo de guarda (LGPD) configurável | `digiurban/backend/src/services/privacy-retention.service.ts` |
| Conector do super painel Fuse Admin v1 | commit 8c2a593 |

### 3.4 Integrações

ViaCEP; Compras.gov.br e outras fontes de preço; VeloMail (e-mail); provedores de IA por API (DeepSeek, Qwen e outros, com PII mascarada); Firebase/APNs para push; mapas (Leaflet e geocodificação). Não encontrei integração com e-SUS, CadÚnico oficial, sistemas de arrecadação (IPTU, ISS) nem com o Fala.BR (busca por esses termos em `digiurban/backend/src`; os nomes aparecem só em catálogos e textos).

### 3.5 O que está no ar

digiurban.com.br respondeu em 11/12/2026. Build e deploy automáticos pelo GitHub Actions (539 execuções; job `tests` antes do deploy em `.github/workflows/build-images.yml`). App iOS reenviado à Apple em 16/11/2026 (build 20) após duas recusas; situação atual não conferida. Tenants citados: `palmital` (teste, sem contrato, retirado da lista do app) e Município Demonstração.

## 4. O que falta ou está quebrado

| # | Problema | Evidência | Impacto na venda |
|---|---|---|---|
| 1 | Nenhum município pagante; nenhum atestado de capacidade técnica | `docs/apps-nativos/FALTA-PARA-REVISAO-APPLE.md` ("Palmital (teste, sem contrato)") | Sem atestado, muitas licitações eliminam a proposta (inferido: exigência comum de qualificação técnica) |
| 2 | Console da plataforma sem 2FA (só senha, com rate limit e bloqueio) | Registro do piloto, item E24 | Quem invade o console vê dados de todos os municípios |
| 3 | Dados de saúde, assistência social e biometria numa VPS compartilhada com cerca de 20 outras aplicações | `_contexto/Digiurbanlite.md` (VPS-A 953800), registro do piloto do Cidadi | Risco jurídico (LGPD, dado sensível) e pergunta certa de qualquer controle interno |
| 4 | nginx com `*.digiurban.com` e DNS sem curinga `*.digiurban.com.br` | Pendência do inventário | Subdomínio de município novo pode não abrir |
| 5 | `.env.production` versionado (sem segredos) | Pendência do inventário | Baixo; vira achado em auditoria de segurança do cliente |
| 6 | Caminho legado de token sem claim de município ainda aceito | Registro do piloto | Limpeza, não urgência (sessão de 24h já fechou a janela) |
| 7 | Rollback automático do deploy feito no piloto mas não enviado (commit local 3cd789d) | Registro do piloto | Uma falha de deploy deixa o município fora do ar |
| 8 | `ignoreBuildErrors: true` no Next.js | `digiurban/frontend/next.config.js` linha 127 | Erro de tipo vai para produção sem aviso |
| 9 | 40 arquivos de teste para cerca de 2.257 arquivos de código | Inventário, contagem local | Cada mudança grande arrisca quebrar módulo pouco usado |
| 10 | Cores fixas em 3.653 lugares, 2 sistemas de aviso, telas fora do padrão | `docs/produto/DIAGNOSTICO-PRODUTO.md` seção 2 | Demonstração parece "sistema antigo" no miolo |
| 11 | Página de venda com ilustrações, sem telas reais nem caso | `docs/produto/DIAGNOSTICO-PRODUTO.md` seção 6.1, etapa 6 | Prefeito não vê o produto antes da reunião |
| 12 | App iOS recusado duas vezes; exige carta de autorização de cada município listado | `docs/apps-nativos/FALTA-PARA-REVISAO-APPLE.md` | Cada venda precisa da carta antes de aparecer no app |
| 13 | Ouvidoria e pedido de acesso à informação existem só como serviços genéricos do catálogo; não vi prazos legais próprios (30+30 dias da Lei 13.460; 20+10 da LAI), anonimato, relatório anual automático nem Carta de Serviços publicada como tal | `digiurban/backend/src/catalog/services/administration.seed.ts` linhas 41 e 66; nenhuma rota de ouvidoria em `src/routes` | É a dor legal mais fácil de vender e hoje não aparece como módulo (inferido a partir da busca no código) |
| 14 | Sem gateway de cobrança: fatura com `paymentUrl` opcional, preenchimento manual | `digiurban/backend/src/services/platform-billing.service.ts` | Prefeitura paga por empenho e nota fiscal, então isto é menor; falta emissão de nota e controle de empenho |
| 15 | Sem canal WhatsApp para o DigiBot | `docs/produto/PLANO-PRODUTO.md` seção 4 ("Fora do plano: WhatsApp") | 64% das prefeituras já atendem por WhatsApp ou Telegram (TIC Governo 2025) |
| 16 | Sem integração com sistemas que a prefeitura já tem (arrecadação, folha, e-SUS) | busca no código | Objeção "já temos sistema" sem resposta |
| 17 | Documentação na raiz com dezenas de planos e auditorias antigas (mais de 25 arquivos .md e scripts soltos) | listagem da raiz do repositório | Confunde o Claude Code e quem chega |
| 18 | README ainda descreve SMTP próprio e llama.cpp, que foram removidos | `README.md` linhas 1 a 50 contra `CLAUDE.md` | Documento de venda técnica errado |
| 19 | Planos de preço do código (R$ 299 a R$ 1.999) sem relação com custo de implantação, suporte e IA | `plan-config.service.ts` | Preço baixo demais para sustentar suporte presencial (inferido) |

## 5. Pesquisa de mercado

### 5.1 Público e problema

- O Brasil tem 5.571 municípios (IBGE, estimativa de 01/07/2025). Fonte: agenciadenoticias.ibge.gov.br (ver seção 12).
- 96% das prefeituras têm site, mas só cerca de 21% têm aplicativo (leitura de gráfico, marcada como ambígua no próprio material), 64% atendem por WhatsApp ou Telegram, o telefone ainda é o canal de 83% e 27% usaram IA em 12 meses (22% entre as de até 10 mil habitantes). Fonte: TIC Governo 2025, Cetic.br, publicado em 23/07/2026 e 03/08/2026.
- 50% das prefeituras exigem login para serviços no site (47% nas de até 10 mil habitantes). Mesma fonte.
- Obrigações que já existem: Carta de Serviços ao Usuário (art. 7º), resposta da ouvidoria em 30 dias prorrogáveis uma vez (art. 16), relatório anual de gestão da ouvidoria (arts. 14 e 15) e conselhos de usuários (art. 18) da Lei 13.460/2017, em vigor para municípios com menos de 100 mil habitantes desde 720 dias após a publicação (art. 25). Lei 14.129/2021 (Governo Digital) vale para municípios que aderirem por norma própria (dplnews, 07/10/2021).

**Problema que o DigiUrban resolve, em uma linha:** a prefeitura pequena atende por telefone e papel, não sabe o que está atrasado, não cumpre os prazos da ouvidoria e monta processos de compra à mão; o prefeito não tem o que mostrar.

**Quem compra e o que quer** (de `docs/produto/DIAGNOSTICO-PRODUTO.md`, seção 5): prefeito (aparecer bem, cobrar a equipe), secretário de administração (tirar papel, cumprir prazo), controle interno e jurídico (rastro, LGPD, Lei 14.133), TI (não dar trabalho).

### 5.2 Concorrentes

Preços: nenhum dos concorrentes abaixo publica preço. Onde não achei, está escrito "não achei". Datas de consulta: 12 e 13/12/2026.

| Nome | País | O que faz | Preço público | Ponto forte | Ponto fraco | Fonte |
|---|---|---|---|---|---|---|
| Serpro, programa Prefeitura +Digital | Brasil (estatal federal) | Portal Cidades.gov.br, assinatura NeoSigner, e-mail, nuvem, certificado em nuvem para municípios de até 30 mil habitantes | Gratuito por até 24 meses (inscrições até 30/06/2025) | Gratuito, marca do governo federal, ICP-Brasil | Em 04/07/2025: 846 inscritos, 172 contratos e só 32 com alguma solução funcionando; não tem gestão de protocolos, mesa, painel do prefeito nem apps de secretaria | serpro.gov.br, notícias de 20/05/2025 e 04/07/2025 |
| 1Doc (Softplan) | Brasil | Protocolo, processo digital, ouvidoria, assinatura, comunicação interna; referência de mercado (o próprio DigiUrban fez engenharia reversa do encaminhamento por papel) | Não achei | 26 estados, 16,1 milhões de processos digitais em 2025 (+42,3% sobre 2023), marca forte | Não é app do cidadão completo nem tem apps de secretaria (inferido pelo escopo descrito) | Relatório ESG 1Doc 2025 (softplan.com.br) |
| Betha Sistemas | Brasil (SC) | ERP público em nuvem: arrecadação, contabilidade, saúde, educação, assistência social; 69 soluções | Não achei | Cerca de 800 municípios, 22 estados, 2,5 milhões de usuários, projeção de R$ 300 milhões em contratos em 2025 | Foco em retaguarda; a notícia não cita app do cidadão | brazileconomy.com.br, 17/10/2025 |
| IPM Sistemas (Atende.Net) | Brasil (SC) | ERP público com app do cidadão Atende.Net | Não achei | Municípios atendidos somam cerca de 78 milhões de habitantes | App com poucas avaliações na loja (35 na App Store dos EUA) | nsctotal.com.br, 08/07/2026; apps.apple.com |
| Colab | Brasil | App de zeladoria e participação, Colab Gov (painel), Colab Campo, criador de serviços sem código | Sigiloso (a proposta pública ao TCU remete a documento à parte) | Mais de 100 instituições, mais de 1 milhão de cidadãos cadastrados, 19 municípios citados | Não faz processo interno nem contratação pública | Proposta pública ao TCU (sites.tcu.gov.br) |
| CGU, plataforma Fala.BR | Brasil (federal) | Ouvidoria e pedidos de acesso à informação num só lugar | Não achei confirmação de gratuidade na página | Mais de 2 mil instâncias estaduais e municipais aderiram | Só ouvidoria e LAI; não se integra a protocolo da prefeitura | gov.br/acessoainformacao |
| Fornecedores locais e regionais de ERP com módulo de protocolo | Brasil | Licitam pacotes de "gestão pública em nuvem" com 20 a 25 módulos, incluindo app do cidadão e protocolo | Não achei valores nos editais lidos | Já estão dentro da prefeitura (contabilidade, folha) | Módulos de atendimento costumam ser acessórios do ERP (inferido) | Edital de Vacaria/RS (2022), TR de Santa Cruz do Rio Pardo/SP |

### 5.3 Tamanho e tendências (só com fonte)

- 3.664 startups declaram atuar com o governo como cliente (Observatório Sebrae Startups, publicado em 27/08/2026); 59 órgãos publicaram editais de Contrato Público para Solução Inovadora (CPSI) e 44 firmaram contratos com 248 fornecedores. Fonte: agenciasebrae.com.br.
- Betha projeta R$ 300 milhões em contratos em 2025 com cerca de 800 municípios (brazileconomy.com.br). Dá uma ordem de grandeza: inferido, R$ 375 mil por município por ano para um ERP completo, valor que não se compara diretamente a um sistema de atendimento.
- O Serpro estima economia de até R$ 150 mil por município com site, diário oficial e e-mail (balanço de 04/07/2025). Indica quanto a prefeitura pequena gasta hoje com esse tipo de serviço.
- Tendência: WhatsApp cresceu de 56% (2023) para 64% (2025) das prefeituras como canal de atendimento; IA chegou a 27% das prefeituras (TIC Governo 2025).
- Não achei número confiável para o tamanho do mercado de software de atendimento ao cidadão em reais.

### 5.4 O que faz o cliente pagar e o que reclama dos concorrentes

O que faz pagar (inferido a partir das fontes e do perfil do comprador):
- Cumprir a lei sem esforço: prazos da ouvidoria, Carta de Serviços, processo de compra com documentos e prazos.
- Prova visível: app nas lojas com o nome da cidade, painel na TV do gabinete, página pública de números.
- Implantação rápida e sem TI própria.
- Preço que caiba em dispensa (sem licitação demorada) e que se compare bem nas três cotações do ETP.

Reclamações dos concorrentes: não achei fontes públicas de reclamações sistemáticas (App Store sem volume suficiente; Reclame Aqui não pesquisado com sucesso). Sinais indiretos: o programa do Serpro teve 846 inscrições, mas só 32 municípios com solução funcionando em julho de 2025, o que sugere dificuldade de implantação mesmo quando é de graça (inferido).

### 5.5 Diferencial possível e mapa do universo cidade

Diferenciais raros e já construídos: contratação pública guiada pela Lei 14.133 com pesquisa de preços automática; assinatura eletrônica embutida sem custo por assinatura; DigiBot que funciona sem IA; app único do cidadão com o município escolhido no login; Painel do Prefeito com modo TV. O diferencial a construir: ouvidoria e LAI com prazos legais e relatório anual automáticos, e DigiBot no WhatsApp.

Posição frente ao Serpro: não competir em e-mail, nuvem e certificado (o Serpro dá de graça); complementar. O município pequeno que aderiu ao Prefeitura +Digital tem gratuidade por até 24 meses (até meados de 2027 para quem ativou em 2025): o DigiUrban deve integrar a assinatura ICP-Brasil e o portal Cidades.gov.br quando possível e vender o que o Serpro não tem (mesa, protocolo com prazo, painel, apps de secretaria, Lei 14.133).

**Os cinco repositórios do universo cidade:**

| App | Quem paga | O que faz | Estado em 12/2026 | Sobreposição | Recomendação |
|---|---|---|---|---|---|
| DigiUrban (`Digiurbanlite`) | Prefeitura | Gestão municipal e app do cidadão | No ar, sem cliente pagante | Núcleo | Levar ao mercado |
| Cidadi (`cidadi`) | Prefeitura | Cópia do DigiUrban de maio/2026 com outra marca | Parado desde 11/05/2026 | Quase 100% do DigiUrban | Servir a marca pelo DigiUrban e arquivar o repositório |
| Cultura Viva (`culturaviva`) | Secretaria de Cultura | Biblioteca, agenda, oficinas, notícias | Deploy falhou em 05/2026; página responde com o título "Lovable App" (13/12/2026) | O app Cultura do DigiUrban tem editais, projetos e oficinas, mas não biblioteca | Virar o app "Biblioteca e Agenda Cultural" do DigiUrban; manter culturapalmital.com.br |
| Palmital Digital (`Palmitaldigital`) | Comércio local e moradores | Rede social, mercado, empresas, delivery, corridas, notícias | Site não respondeu em 11/12/2026, respondeu em 13/12/2026 | Não sobrepõe o DigiUrban (outro comprador); sobrepõe o Divulga | Reposicionar como app de comércio da cidade |
| Divulga Palmital (`divulgapalmital`) | Comércio local | Versão anterior do Palmital Digital | Abandonado desde 12/2025 | Palmital Digital | Arquivar, levando prestadores de serviço e avaliações |

Ponte possível entre DigiUrban e Palmital Digital: avisos públicos da prefeitura publicados automaticamente no perfil oficial da prefeitura no Palmital Digital, por API e só com conteúdo público (sem dados pessoais). Juntar os dois num app só não é recomendado: compradores, controladores de dados (LGPD) e riscos diferentes.

## 6. Proposta de produto

**Posicionamento em uma frase.** "O cidadão pede pelo celular, a prefeitura responde no prazo da lei e o prefeito acompanha tudo" (frase já escolhida em `docs/produto/DIAGNOSTICO-PRODUTO.md`, acrescida de "no prazo da lei").

**Cliente ideal.** Prefeitura de 10 mil a 60 mil habitantes no interior de SP (depois PR e MG), com prefeito no primeiro ou segundo ano de mandato, sem sistema de protocolo digital ou com um sistema de protocolo que não tem app do cidadão. Inferido: 2027 é ano 3 dos mandatos que começaram em 2025, bom momento para mostrar entrega antes da eleição de 2028.

**Proposta de valor por pessoa.**
- Prefeito: painel com cobrança, modo TV, app com o nome da cidade, página de números.
- Secretário de administração: mesa com atrasos, processo interno sem papel, assinatura embutida.
- Controle interno e jurídico: Lei 14.133 guiada, rastro completo, LGPD (RIPD da biometria pronto).
- Ouvidor: prazos da Lei 13.460, relatório anual pronto (a construir).
- Cidadão: pedir sem ir à prefeitura e saber quando sai.

**Planos e preços sugeridos.** Os valores abaixo são sugestão (inferido) para validar com 3 a 5 prefeituras; a lógica é (1) caber em dispensa por valor no primeiro ano para municípios pequenos, (2) cobrar por porte (habitantes) e não por usuário, porque a prefeitura não controla quantos servidores usam, e (3) cobrar implantação à parte, porque é onde está o custo de verdade.

| Plano | Inclui | Até 15 mil hab. | 15 a 40 mil | 40 a 100 mil |
|---|---|---|---|---|
| Atende | Portal e app do cidadão, protocolos com prazo, balcão, mesa, ouvidoria e LAI com prazos legais, Carta de Serviços, DigiBot sem IA, assinatura eletrônica, Prefeitura em números | R$ 1.290/mês | R$ 1.990/mês | R$ 3.290/mês |
| Gestão | Atende + processo interno, contratação pela Lei 14.133, pesquisa de preços, organograma, agenda, Painel do Prefeito e modo TV | R$ 2.290/mês | R$ 3.490/mês | R$ 5.490/mês |
| Apps de secretaria | Cada app (Saúde com TFD e farmácia, Educação, Assistência Social, Agricultura etc.) | R$ 390/mês por app | R$ 590 | R$ 890 |
| IA | Créditos pré-pagos (a carteira já existe) | pacotes a partir de R$ 200 | idem | idem |
| Implantação | Configuração, carga de servidores e serviços, treinamento, carta da loja | R$ 4.900 | R$ 7.900 | R$ 12.900 |

Conta de dispensa (2026): o plano Gestão para município de até 15 mil habitantes dá R$ 27.480 por ano mais R$ 4.900 de implantação, total R$ 32.380, abaixo do limite de R$ 65.492,11 do art. 75, II (Decreto 12.807/2025). Município de 15 a 40 mil com Gestão e dois apps: (3.490 + 1.180) x 12 + 7.900 = R$ 63.940, no limite. Acima disso, o caminho é pregão eletrônico ou adesão a ata.

O catálogo de planos já é editável no console (`PlanConfig`), então os valores entram sem código; o que precisa de código é a cobrança por porte e por app (ver inventário V-03 e V-04).

**Como a prefeitura compra (Lei 14.133/2021).**

| Caminho | Quando usar | O que o DigiUrban precisa ter pronto |
|---|---|---|
| Dispensa por valor (art. 75, II) | Contrato anual até R$ 65.492,11 em 2026 (o valor muda todo ano por decreto; o próprio produto guarda isso em `DISPENSA_LIMITS`). A soma do que o município gasta no exercício com objetos da mesma natureza conta para o limite (art. 75, § 1º) | Proposta com planilha; ETP e TR modelo para a prefeitura adaptar; três cotações comparáveis (a prefeitura faz a pesquisa de preços; o próprio módulo do DigiUrban mostra como); certidões negativas; contrato com SLA; aviso de dispensa eletrônica publicado no PNCP pela prefeitura |
| Pregão eletrônico (serviço comum de TI) | Acima do limite da dispensa | Cadastro nos portais de compras usados pelas prefeituras da região (BLL, Portal de Compras Públicas, BNC e outros, a mapear) e no SICAF; atestado de capacidade técnica; preparo para prova de conceito, que a lei permite ao licitante provisoriamente vencedor (art. 17, § 3º) |
| Ata de registro de preços e adesão ("carona", art. 86) | Consórcios intermunicipais e associações licitam uma vez e vários municípios aderem | Relacionamento com consórcios da região; proposta preparada para ata com itens por porte |
| CPSI (Marco Legal das Startups, LC 182/2021) | Órgão quer testar solução inovadora | Só se aparecer edital; 59 órgãos publicaram até 2026 (Sebrae) |
| Inexigibilidade (art. 74) | Difícil de justificar, há concorrentes | Não contar com ela |

Documentos de habilitação que o Charles precisa ter sempre válidos: CNPJ com CNAE de desenvolvimento ou licenciamento de software, certidões federal, estadual, municipal, FGTS e trabalhista, balanço, atestados. O primeiro atestado é o ativo mais valioso do plano: por isso o primeiro contrato, mesmo pequeno, vem antes de qualquer marketing.

**Canais de venda e aquisição.**
1. Venda direta no Vale do Paranapanema e região de Assis e Ourinhos (perto de Palmital), com demonstração presencial no Município Demonstração.
2. Consórcios intermunicipais e associações de municípios (o Serpro fez parceria com a APM, a Associação Paulista de Municípios, segundo notícia de 2025 listada nas fontes; vale buscar o mesmo caminho).
3. Eventos: Marcha a Brasília em Defesa dos Municípios (maio), congressos estaduais de municípios.
4. Câmaras municipais como influenciadoras (vereador cobra app do cidadão).
5. Conteúdo: guias práticos ("Como cumprir a Lei 13.460 em município pequeno", "Checklist da dispensa eletrônica de software") que levam ao lead.

**Funil.** Página de venda com telas reais e um caso; formulário de lead (já existe, `POST /api/leads`); reunião de 30 minutos com o Município Demonstração; acesso de 30 dias ao demonstração com os dados da cidade carregados (sem dados pessoais reais); proposta com ETP e TR prontos; dispensa eletrônica; implantação em até 30 dias com Primeiros passos. Atenção: piloto gratuito em produção com dados reais de cidadãos exige termo formal (cooperação técnica sem ônus ou similar) e análise jurídica; sem isso, o piloto fica no ambiente de demonstração.

## 7. Inventário completo de melhorias

Legenda de prioridade: P0 bloqueia a primeira venda; P1 necessário no primeiro contrato; P2 ajuda a vender mais; P3 depois. Esforço: P (até 1 dia), M (2 a 5 dias), G (mais de 1 semana).

| ID | Área | Melhoria | Por que importa | Prio | Esforço | Critério de pronto |
|---|---|---|---|---|---|---|
| S-01 | segurança | TOTP obrigatório no login do console da plataforma (PlatformUser) | Um acesso ao console expõe todos os municípios | P0 | M | Login do console pede código; cadastro do código com QR; códigos de recuperação; teste |
| S-02 | segurança | TOTP opcional para administradores de município, obrigatório para quem tem acesso ao Gabinete | Contas de alto privilégio no município | P1 | M | Configurável por município; teste de login com e sem código |
| S-03 | segurança | Remover caminho legado de token sem claim de município | Limpeza apontada no piloto | P2 | P | Token sem claim recebe 401; teste |
| S-04 | segurança | Tirar `.env.production` do Git (manter `.env.production.example`) | Achado garantido em auditoria do cliente | P1 | P | Arquivos removidos do índice, exemplo documentado |
| S-05 | segurança | Política de senha e bloqueio também para o cidadão; aviso de login novo | Conta do cidadão dá acesso a documentos | P2 | M | Testes de bloqueio e e-mail de aviso pelo modelo |
| S-06 | segurança | Teste de invasão externo antes do primeiro contrato | Controle interno pede | P1 | M | Relatório com achados corrigidos |
| S-07 | segurança | Revisar CSRF nas rotas com cookie (sinal csrf=0 no inventário) | Cookies httpOnly sem proteção de origem | P1 | M | SameSite conferido, verificação de origem nas rotas de escrita, teste |
| S-08 | segurança | `ignoreBuildErrors: false` no Next.js depois de zerar erros de tipo | Erro de tipo não pode ir para produção | P2 | G | `next build` falha com erro de tipo; CI verde |
| L-01 | LGPD | Contrato de tratamento de dados (operador) padrão para anexar à proposta | Prefeitura é controladora; exige cláusulas | P0 | P | Documento em `docs/venda/` revisado por jurídico |
| L-02 | LGPD | Relatório de impacto (RIPD) geral da plataforma, além do de biometria | Dado de saúde e assistência social | P1 | M | `docs/LGPD-RIPD-PLATAFORMA.md` |
| L-03 | LGPD | Exportação dos dados do município ao fim do contrato (portabilidade) | Cláusula de saída exigida em TR | P1 | M | Botão no console gera pacote com dados e documentos; teste |
| L-04 | LGPD | Registro de operações de tratamento (quem viu dado sensível) visível ao encarregado do município | Art. 37 da LGPD | P2 | M | Tela de auditoria filtrada por dado sensível |
| L-05 | LGPD | Política de privacidade e termos por município (controlador = prefeitura) | Hoje a política fala da empresa | P1 | P | Página de privacidade mostra o município controlador |
| I-01 | infraestrutura | Ambiente próprio para o DigiUrban (VPS ou nuvem dedicada), fora da VPS compartilhada | Dado sensível e disponibilidade | P0 | G | Produção em servidor só do DigiUrban; DNS migrado; teste de restauração |
| I-02 | infraestrutura | Backup externo diário criptografado com teste mensal de restauração | SLA e LGPD | P0 | M | Backup fora do servidor; restauração cronometrada documentada |
| I-03 | infraestrutura | Corrigir domínio dos subdomínios: nginx para `*.digiurban.com.br` e curinga no DNS com certificado | Município novo precisa abrir no subdomínio | P0 | P | `teste.digiurban.com.br` abre com HTTPS |
| I-04 | infraestrutura | Enviar o commit de rollback do piloto (3cd789d) | Falha de deploy derruba o município | P0 | P | Push feito; deploy com falha simulada volta a release anterior |
| I-05 | infraestrutura | Domínio próprio do município (portal.cidade.sp.gov.br) com certificado automático | Prefeitura quer o domínio dela | P1 | M | Campo `customDomain` funciona ponta a ponta com HTTPS |
| I-06 | infraestrutura | Monitoramento externo de disponibilidade e página pública de status | SLA no contrato | P1 | P | Alerta em até 5 min; página de status |
| I-07 | infraestrutura | Ambiente de homologação separado com dados fictícios | Testar antes de cada release | P1 | M | `homolog.digiurban.com.br` atualizado por branch |
| I-08 | infraestrutura | Plano de capacidade: limite de municípios por servidor e custo por município | Precificar com margem | P2 | P | Planilha com custo mensal por município |
| Q-01 | qualidade | Testes de isolamento entre municípios no CI (o smoke já existe: `npm run smoke:tenant:isolation`) | Erro aqui é vazamento de dado | P0 | M | Smoke roda no CI com banco efêmero |
| Q-02 | qualidade | Testes E2E Playwright dos 5 fluxos de demonstração (pedir serviço, atender, concluir com documento assinado, processo de dispensa, painel do prefeito) | A demonstração não pode quebrar | P1 | G | 5 testes verdes no CI |
| Q-03 | qualidade | Limpar a raiz do repositório: mover planos e auditorias antigas para `docs/historico/`, apagar scripts soltos sem uso | Claude Code e pessoas se perdem | P1 | P | Raiz com README, CLAUDE.md, código e pastas de configuração |
| Q-04 | qualidade | Atualizar README (sem SMTP próprio nem llama.cpp) | Documento técnico de venda | P1 | P | README igual à arquitetura atual |
| Q-05 | qualidade | Cobertura mínima nos serviços críticos (protocolo, assinatura, processo interno, cobrança de IA) | Regressão silenciosa | P2 | G | Relatório de cobertura no CI com meta por pasta |
| Q-06 | qualidade | Retirar `alert()` e cores fixas restantes conforme o sistema do miolo | Consistência visual | P2 | G | Contagem de cores fixas cai pela metade |
| P-01 | produto | Módulo Ouvidoria (Lei 13.460): manifestação com tipo (reclamação, denúncia, sugestão, elogio, solicitação), opção anônima, prazo de 30 dias prorrogável uma vez com justificativa, resposta conclusiva | É a obrigação legal mais vendável | P0 | G | Fluxo completo com prazos calculados, prorrogação registrada, testes da regra de prazo |
| P-02 | produto | Pedido de acesso à informação (LAI) com prazo de 20 dias prorrogáveis por 10, recurso em instâncias | Obrigação legal | P1 | M | Fluxo com recurso e prazos; teste |
| P-03 | produto | Relatório anual da ouvidoria gerado sozinho (arts. 14 e 15) e publicado em página pública | Obrigação legal anual | P1 | M | PDF e página com totais por tipo e providências |
| P-04 | produto | Carta de Serviços ao Usuário pública a partir do catálogo (art. 7º): requisitos, prazo, canais, por serviço | Obrigação legal; o catálogo já tem os dados | P0 | M | Página pública por município, imprimível, atualizada sozinha |
| P-05 | produto | Pesquisa de satisfação pós-atendimento com indicador público (avaliação já existe em `ProtocolEvaluationSimplified`) | Lei 13.460 pede avaliação dos serviços | P2 | P | Nota média por serviço na Carta e em Prefeitura em números |
| P-06 | produto | DigiBot no WhatsApp (API oficial) com o mesmo motor | 64% das prefeituras já usam WhatsApp | P1 | G | Mensagem no número da prefeitura abre pedido com protocolo |
| P-07 | produto | Integração com assinatura ICP-Brasil (opcional, além da avançada) | Alguns atos exigem ICP | P2 | G | Documento assinado com certificado ICP validado |
| P-08 | produto | Importação de servidores e cidadãos por planilha | Implantação em um dia | P1 | M | Importa CSV com validação e relatório de erros |
| P-09 | produto | Conector de arrecadação: emitir segunda via de IPTU e taxas pelo link do sistema da prefeitura (deep link, sem integrar banco) | Objeção "já temos sistema" | P2 | M | Serviço do catálogo abre o sistema tributário do município |
| P-10 | produto | Diário oficial eletrônico simples (publicação assinada e busca) | Serpro estima esse gasto na conta de R$ 150 mil | P3 | G | Edição diária assinada, busca pública |
| P-11 | produto | Conselho de usuários (art. 18): cadastro, consultas e resultado | Obrigação pouco atendida | P3 | M | Consulta pública com votos |
| P-12 | produto | App "Biblioteca e Agenda Cultural" vindo do repositório culturaviva | Junta a Cultura Viva aqui | P2 | G | Acervo, empréstimo, reserva, agenda pública por município |
| P-13 | produto | Linha do tempo única do protocolo (pendente do plano de UX) | Tela onde o servidor passa o dia | P2 | M | Uma lista com mensagens, documentos e etapas |
| P-14 | produto | Avisos públicos da prefeitura enviados por API ao Palmital Digital (só conteúdo público) | Ponte com o app da cidade | P3 | M | Aviso publicado aparece no perfil oficial |
| P-15 | produto | Modelos de ETP e TR de software na biblioteca do processo interno (o produto ajuda a prefeitura a comprar o próprio produto) | Atalho de venda | P1 | P | Modelos no catálogo de documentos |
| U-01 | UX | Aplicar os quatro moldes de página (Fila, Ficha, Passos, Painel) às telas restantes | Plano de UX existente, etapa 7 | P2 | G | Telas por secretaria usando os moldes |
| U-02 | UX | Unir perfil e biometria do cidadão numa tela | Pendência do plano de UX | P3 | P | Tela única "Meu cadastro" |
| U-03 | UX | Acessibilidade conforme eMAG e WCAG AA (a Lei Brasileira de Inclusão, art. 63, exige sites de órgãos públicos acessíveis) | Exigência em TR e risco de questionamento | P1 | G | Auditoria automática sem erros graves nas 20 telas principais; leitor de tela testado |
| U-04 | UX | Modo de alto contraste e fonte maior no app do cidadão | Público idoso | P2 | M | Opção no "Eu" que persiste |
| U-05 | UX | Grafia única "DigiUrban" em telas, e-mails e lojas | Marca | P2 | P | Busca no código sem "Digiurban" em texto visível |
| O-01 | onboarding | Primeiros passos com carga guiada (brasão, secretarias, servidores por planilha, serviços revisados) chegando a 100% em um dia | "No ar em um dia" é argumento | P1 | M | Município de teste chega a 100% em menos de 4 horas |
| O-02 | onboarding | Gerador da carta de autorização da loja (Apple) com dados do município | Cada venda precisa da carta | P1 | P | PDF preenchido a partir do cadastro |
| O-03 | onboarding | Trilhas de treinamento em vídeo curto por papel (atendente, gestor, prefeito) | Implantação sem visita | P2 | M | 10 vídeos de até 3 min linkados no painel |
| O-04 | onboarding | Município Demonstração com dados de uma cidade fictícia plausível e roteiro de demonstração | Reunião de venda | P0 | M | Roteiro de 20 min executável sem erro |
| V-01 | vendas/cobrança | Kit de contratação: ETP, TR, minuta de contrato com SLA, proposta comercial, planilha de preços | Prefeitura compra com papel pronto | P0 | M | Pasta `docs/venda/` com os modelos revisados |
| V-02 | vendas/cobrança | Definir e cadastrar os preços por porte no catálogo `PlanConfig` | Preço atual não sustenta implantação | P0 | P | Planos novos no console |
| V-03 | vendas/cobrança | Cobrança por porte do município (faixa de habitantes pelo código IBGE) | Preço justo e previsível | P1 | M | Fatura calcula pela faixa; teste |
| V-04 | vendas/cobrança | Apps de secretaria como itens contratáveis (ligar e desligar por contrato, já há `features`) | Venda por módulos | P1 | M | Ligar app no console reflete no menu e na fatura |
| V-05 | vendas/cobrança | Controle de empenho, nota fiscal e vencimento por município no console | Prefeitura paga por empenho | P1 | M | Fatura com número do empenho e da nota; alerta de vencimento |
| V-06 | vendas/cobrança | Emissão automática de nota fiscal de serviço (integração com emissor) | Escala | P3 | M | Nota emitida ao gerar fatura |
| V-07 | vendas/cobrança | Relatório de uso por município para renovação (pedidos, tempo de resposta, usuários ativos) | Justificar renovação e aditivo | P2 | P | PDF mensal ao gestor do contrato |
| V-08 | vendas/cobrança | Cadastro como fornecedor nos portais de compras da região e no SICAF | Participar de pregões | P1 | P | Cadastros ativos listados em `docs/venda/` |
| V-09 | vendas/cobrança | Atestado de capacidade técnica do primeiro cliente | Requisito de habilitação | P0 | P | Atestado assinado arquivado |
| M-01 | marketing/SEO | Página de venda com telas reais, vídeo de 90 s e um caso com números | Prova antes da reunião | P0 | M | Página nova no ar; nenhuma ilustração genérica no topo |
| M-02 | marketing/SEO | Páginas por dor: Ouvidoria (Lei 13.460), Contratação (Lei 14.133), App do cidadão, Painel do prefeito | SEO e conversa com cada comprador | P1 | M | 4 páginas com formulário de lead |
| M-03 | marketing/SEO | Guias baixáveis (checklist da dispensa de software, guia da Carta de Serviços) em troca de contato | Geração de lead | P2 | M | 2 PDFs e captura no `Lead` |
| M-04 | marketing/SEO | Remover qualquer trecho com números de clientes ou depoimentos não confirmáveis | Venda pública exige referência verdadeira | P0 | P | Página sem "cidades que já usam" até existir cliente |
| M-05 | marketing/SEO | Calculadora pública "quanto custa para meu município" por número de habitantes | Transparência de preço é rara (nenhum concorrente pesquisado publica) | P2 | P | Página com cálculo pelos preços do catálogo |
| M-06 | marketing/SEO | Dados estruturados e sitemap por município (já há `robots.ts` e `sitemap.ts`) | Busca do cidadão pelo serviço da cidade | P3 | P | Sitemap lista serviços públicos de cada município |
| A-01 | suporte | Central de ajuda pública com artigos por papel | Reduz chamados | P1 | M | 30 artigos publicados |
| A-02 | suporte | Abertura de chamado dentro do painel com SLA por gravidade (assistência remota já existe no console) | SLA do contrato | P1 | M | Chamado com prazo e histórico |
| A-03 | suporte | Notas de versão visíveis no painel | Prefeitura vê evolução | P3 | P | "Novidades" com as últimas versões |
| A-04 | suporte | Acordo de nível de serviço escrito (disponibilidade, prazos de atendimento, janela de manutenção) | Vai no contrato | P0 | P | Documento em `docs/venda/SLA.md` |

Total: 71 itens.

## 8. Roteiro em fases

**Fase 0, arrumar a casa (2 a 3 semanas).** Objetivo: nada no produto envergonha numa auditoria do cliente. Itens: I-01, I-02, I-03, I-04, S-01, S-04, S-07, Q-01, Q-03, Q-04, M-04. Critério de saída: produção em servidor dedicado com backup testado, console com 2FA, subdomínio novo abre com HTTPS, smoke de isolamento no CI, raiz limpa.

**Fase 1, produto vendável mínimo (4 a 6 semanas).** Objetivo: dá para assinar com uma prefeitura de 15 mil habitantes por dispensa. Itens: P-01, P-04, P-15, O-04, V-01, V-02, L-01, L-05, A-04, M-01, P-08, O-01, O-02, V-09 (depende do contrato). Critério de saída: proposta enviada com kit completo; demonstração de 20 min sem erro; ouvidoria e Carta de Serviços no ar no Município Demonstração.

**Fase 2, lançamento (2 a 3 meses).** Objetivo: 3 municípios contratados na região. Itens: P-02, P-03, P-06, S-02, S-06, L-02, L-03, I-05, I-06, I-07, Q-02, U-03, V-03, V-04, V-05, V-08, M-02, A-01, A-02. Critério de saída: 3 contratos, NPS dos servidores medido, nenhum incidente de dado entre municípios.

**Fase 3, crescimento (6 a 12 meses).** Objetivo: 15 municípios e entrada em ata de registro de preços de consórcio. Itens: P-05, P-07, P-09, P-12, P-13, P-14, U-01, U-04, O-03, V-06, V-07, M-03, M-05, Q-05, Q-06, S-08, L-04, I-08, P-10, P-11, U-02, U-05, M-06, A-03, S-03, S-05. Critério de saída: receita recorrente que paga infraestrutura dedicada, suporte e uma pessoa de vendas.

## 9. Plano de execução para o Claude Code

Regras do repositório que valem para todas as tarefas: o `CLAUDE.md` manda trabalhar sempre na `main` e fazer commit e push direto. Todo push na `main` dispara o deploy no servidor (runner self-hosted). Por isso cada prompt abaixo pede commit local e só push depois do seu ok. Se preferir PR, troque a regra no `CLAUDE.md` antes de começar. Configuração nova vai em formulário do painel, nunca em `.env`. Textos em português com acentos, para usuário leigo.

### Tarefa 1. Enviar o rollback automático do piloto
- Objetivo: deploy com falha volta sozinho para a release anterior.
- Fecha: I-04.
- Arquivos: `scripts/vps-deploy-lib.sh`, `.github/workflows/build-images.yml`, `scripts/testes/vps-deploy-rollback.test.sh`.
- Passos: conferir se o commit 3cd789d está no clone local do piloto; aplicar sobre a `main` atual; rodar o teste de shell.
- Aceite: teste 21/21; shellcheck limpo; workflow chama `subir_com_rollback`.
- Como testar: `bash scripts/testes/vps-deploy-rollback.test.sh`.

```text
Prompt para o Claude Code:
Leia CLAUDE.md. Quero o rollback automático do deploy que foi feito no piloto FUSE (commit 3cd789d, "rollback automático no deploy"), aplicado sobre a main atual. Se o commit não estiver neste clone, reimplemente: em scripts/vps-deploy-lib.sh crie as funções subir_release_aplicacao, gravar_release_no_env e subir_com_rollback; no job deploy de .github/workflows/build-images.yml troque os comandos de subida por `subir_com_rollback "$RELEASE" "$RELEASE_ANTERIOR" .env || exit 1`, mantendo a ordem (app antes dos satélites) e os tempos de espera. Escreva scripts/testes/vps-deploy-rollback.test.sh com stubs de docker-compose, docker, curl e sleep cobrindo: sucesso, falha do app, falha do satélite, sem release anterior. Rode o teste no job tests. Rode shellcheck. Faça commit, não faça push: me mostre o diff e o resultado dos testes.
```

### Tarefa 2. Subdomínios de município com .com.br
- Objetivo: `{slug}.digiurban.com.br` abre com HTTPS.
- Fecha: I-03.
- Arquivos: `digiurban/nginx/`, `docker/nginx.conf`, `SETUP_SUBDOMINIOS.md`, variável `TENANT_BASE_DOMAIN`.
- Passos: trocar a regex `*.digiurban.com` por `*.digiurban.com.br`; documentar o registro curinga no DNS e o certificado curinga (desafio DNS); conferir `tenantPortalUrl()`.
- Aceite: teste de configuração do nginx (`nginx -t` em contêiner) e teste unitário da resolução de slug por host.
- Como testar: `curl -H "Host: teste.digiurban.com.br" localhost:3060` no ambiente local.

```text
Prompt para o Claude Code:
Leia CLAUDE.md e SETUP_SUBDOMINIOS.md. O nginx usa server_name com regex para *.digiurban.com (sem .br), mas o domínio real é digiurban.com.br. Encontre todas as ocorrências em docker/, digiurban/nginx/ e docker-compose.vps.yml e corrija para digiurban.com.br, mantendo o domínio raiz e www. Confira services/mail/links.ts (tenantPortalUrl) e o middleware que resolve o município pelo host; acrescente teste unitário que prova que palmital.digiurban.com.br resolve o slug palmital e que digiurban.com.br cai no seletor. Atualize SETUP_SUBDOMINIOS.md com os passos de DNS curinga e certificado curinga (desafio DNS), sem nenhum segredo. Commit local, sem push.
```

### Tarefa 3. 2FA no console da plataforma
- Objetivo: login do console exige código TOTP.
- Fecha: S-01.
- Arquivos: `digiurban/backend/prisma/schema.prisma` (PlatformUser), `routes/platform-panel.routes.ts`, rota `/api/super-admin/login`, `services/platform-team.service.ts`, telas em `digiurban/frontend/app/super-admin/`.
- Passos: migration com colunas do segredo cifrado (usar `platform_secrets`/encryption.service) e códigos de recuperação com hash; tela de cadastro com QR; login em duas etapas; obrigatório para PLATFORM_ADMIN depois do cadastro.
- Aceite: testes de login sem código (recusa), com código certo, com código errado (conta para bloqueio), com código de recuperação (uso único).
- Como testar: `npx jest __tests__/unit` no backend.

```text
Prompt para o Claude Code:
Leia CLAUDE.md, em especial a parte de console da plataforma (PlatformUser, platformConsoleAuth). Implemente TOTP (RFC 6238) no login do console (/api/super-admin/login): migration com campos para o segredo cifrado com o serviço de cifra existente, data de ativação e códigos de recuperação guardados com hash. Fluxo: senha certa -> se o usuário tem TOTP ativo, responde pedindo o código (sem emitir o cookie); código certo emite o cookie. Tela em /super-admin para ativar (QR, confirmação com um código, exibir 10 códigos de recuperação uma vez). Para PLATFORM_ADMIN sem TOTP, depois do login mostrar aviso que obriga a ativar antes de qualquer outra tela. Código errado conta para o bloqueio por tentativas que já existe. Use biblioteca mantida e conhecida para TOTP. Escreva testes unitários e de rota com supertest. Commit local, sem push; me mostre como testar.
```

### Tarefa 4. Smoke de isolamento entre municípios no CI
- Objetivo: o CI prova que um município não lê dado de outro.
- Fecha: Q-01.
- Arquivos: `.github/workflows/build-images.yml`, script `smoke:tenant:isolation` do backend.
- Passos: serviço Postgres no job tests; migrations com role não superusuário (RLS); rodar o smoke.
- Aceite: job falha se o smoke falhar.
- Como testar: rodar o workflow numa branch de teste ou localmente com `act`.

```text
Prompt para o Claude Code:
Leia CLAUDE.md (Multi-Tenant, RLS com role não superuser, smoke de isolamento). Acrescente ao job tests de .github/workflows/build-images.yml um serviço PostgreSQL 15, aplique as migrations com o usuário de migração e rode `npm run smoke:tenant:isolation` com o usuário da aplicação (não superusuário), para o RLS valer. Se o smoke precisar de variáveis, use valores fictícios definidos no próprio workflow (nunca segredos reais). O deploy continua dependendo do job tests. Commit local, sem push.
```

### Tarefa 5. Limpar a raiz e atualizar o README
- Objetivo: repositório legível para pessoas e para o Claude Code.
- Fecha: Q-03, Q-04, S-04.
- Arquivos: raiz do repositório, `README.md`, `.gitignore`.
- Passos: mover `AUDITORIA*.md`, `PLANO*.md`, `WORKFLOWS_*`, `*.sql`, `*.txt` de log e scripts soltos para `docs/historico/` (ou apagar os que nenhum arquivo referencia); tirar `.env.production` e `digiurban/frontend/.env.production` do índice e criar `.example`; reescrever o README com a arquitetura atual.
- Aceite: build e testes iguais antes e depois; nenhuma referência quebrada (buscar nomes movidos).
- Como testar: `npm run type-check` no backend e no frontend; workflow verde.

```text
Prompt para o Claude Code:
Leia CLAUDE.md. A raiz tem dezenas de planos, auditorias, SQL e scripts antigos. Para cada arquivo da raiz que não seja README.md, CLAUDE.md, package.json, docker-compose.vps.yml, Dockerfile, .github, docs, scripts, digiurban e as pastas ultrazend-*, generator, ai-training, apresentacao, anjoinovador: procure referências no repositório (grep) e nos workflows. Sem referência: mova para docs/historico/ mantendo o nome (planos e auditorias) ou apague (logs .txt, scripts de uma vez). Com referência: deixe e me liste. Tire .env.production e digiurban/frontend/.env.production do índice do git, crie .env.production.example com os nomes das variáveis e valores de exemplo, e acrescente ao .gitignore. Reescreva o README.md com a arquitetura atual descrita no CLAUDE.md (sem SMTP próprio, sem llama.cpp, com face-server, doc-engine e messages-server). Rode type-check do backend e do frontend. Commit local, sem push.
```

### Tarefa 6. Carta de Serviços ao Usuário pública
- Objetivo: cada município tem a Carta de Serviços da Lei 13.460, art. 7º, gerada do catálogo.
- Fecha: P-04.
- Arquivos: novo `digiurban/backend/src/routes/public-service-charter.routes.ts`, `digiurban/frontend/app/carta-de-servicos/page.tsx`, catálogo `ServiceSimplified`.
- Passos: rota pública por município com serviços ativos (nome, descrição, requisitos/documentos, prazo previsto, canais, secretaria); página imprimível; link no rodapé da landing do município e no app.
- Aceite: só serviços ativos; nenhum dado pessoal; município sem serviços mostra mensagem; teste de rota.
- Como testar: abrir `/carta-de-servicos` no subdomínio do Município Demonstração.

```text
Prompt para o Claude Code:
Leia CLAUDE.md. Quero a Carta de Serviços ao Usuário (Lei 13.460/2017, art. 7º) pública por município. Backend: GET /api/public/service-charter (resolve o município pelo host como as outras rotas públicas) devolve, agrupado por secretaria, os serviços ativos com nome, descrição, documentos exigidos, prazo previsto (do SLA configurado), formas de acesso (portal, app, balcão, bot) e se exige login. Nada de dado pessoal. Frontend: página /carta-de-servicos, sem login, com busca, versão para impressão (CSS print) e data da última atualização. Coloque o link no rodapé de components/landing/MunicipioLanding.tsx e no "Eu" do app do cidadão. Teste de rota com supertest (só ativos, isolado por município). Commit local, sem push.
```

### Tarefa 7. Módulo Ouvidoria com prazos legais
- Objetivo: manifestação de ouvidoria com tipos, anonimato e prazos da Lei 13.460.
- Fecha: P-01.
- Arquivos: `digiurban/backend/prisma/schema.prisma` (modelo novo com `tenantId` e `@@index([tenantId])`), `digiurban/backend/src/services/ouvidoria/` (novo), regra pura de prazo com teste, telas `digiurban/frontend/app/admin/ouvidoria/` e `digiurban/frontend/app/cidadao/ouvidoria/`.
- Passos: tipos (reclamação, denúncia, sugestão, elogio, solicitação, simplificação); identificada, com identidade preservada ou anônima (anônima sem acompanhamento por login, com código); prazo de 30 dias corridos com uma prorrogação justificada; resposta conclusiva; encaminhamento interno para secretarias (pode virar protocolo ou processo interno); painel do ouvidor com vencimentos.
- Aceite: regra de prazo testada (início, prorrogação única, vencido); denúncia com identidade preservada não mostra o nome a quem recebe o encaminhamento; isolamento por município.
- Como testar: `npx jest __tests__/unit/ouvidoria*`; fluxo manual no Município Demonstração.

```text
Prompt para o Claude Code:
Leia CLAUDE.md (multi-tenant: tabela nova precisa de tenantId String? e @@index([tenantId]); nested create precisa de tenantId explícito). Crie o módulo Ouvidoria da Lei 13.460/2017. Modelo OuvidoriaManifestacao (tipo: RECLAMACAO, DENUNCIA, SUGESTAO, ELOGIO, SOLICITACAO, SIMPLIFICACAO; identificacao: IDENTIFICADA, PRESERVADA, ANONIMA; codigo público de acompanhamento; prazoFinal; prorrogadaEm, justificativaProrrogacao; situação; resposta conclusiva) e OuvidoriaMovimento. Regra pura em services/ouvidoria/prazos.ts: prazo de 30 dias corridos a partir do recebimento, uma única prorrogação de 30 dias com justificativa obrigatória; testes unitários. Encaminhar para secretaria cria um movimento; quando a identificação é PRESERVADA, quem recebe o encaminhamento não vê nome, CPF nem contato. Anônima: cidadão acompanha só pelo código. Painel do ouvidor em /admin/ouvidoria (molde Fila: vence hoje, atrasadas, todas), formulário do cidadão em /cidadao/ouvidoria e versão sem login na landing do município. Aviso por e-mail pelo sistema de modelos (crie os modelos em lib/email/default-templates.ts e o teste exigido). Permissão nova "ouvidoria" atribuível a servidores. Commit local, sem push.
```

### Tarefa 8. Modelos de ETP e TR de software no catálogo
- Objetivo: a prefeitura encontra no próprio processo interno os modelos para contratar software (inclusive o DigiUrban).
- Fecha: P-15.
- Arquivos: `digiurban/backend/src/catalog/document-templates/`, `services/internal-process/flows/templates.ts`.
- Passos: acrescentar modelos neutros (sem citar marca) de ETP, TR e justificativa de dispensa para "solução de software em nuvem de atendimento ao cidadão", com campos `{{...}}`.
- Aceite: catálogo aplicado pelo botão "Atualizar catálogo" não sobrescreve modelo editado; teste de catálogo existente passa.
- Como testar: abrir processo de dispensa no Município Demonstração e gerar o ETP.

```text
Prompt para o Claude Code:
Leia CLAUDE.md (modelos de documento por município, catálogo "só acrescenta", catalogHash). Acrescente ao catálogo de documentos do processo interno (scope INTERNAL_PROCESS) três modelos neutros, sem citar nenhuma marca: Estudo Técnico Preliminar para contratação de solução de software em nuvem para atendimento ao cidadão; Termo de Referência do mesmo objeto (requisitos funcionais por módulo, SLA, LGPD com contrato de operador, portabilidade dos dados ao fim do contrato, suporte, treinamento, prova de conceito prevista no art. 17, § 3º da Lei 14.133); justificativa de contratação direta por valor (art. 75, II), lendo o limite do ano de DISPENSA_LIMITS. Use as variáveis já suportadas ({{municipalityName}} etc.). Atualize os testes de catálogo. Commit local, sem push.
```

### Tarefa 9. Preços por porte e apps como itens de contrato
- Objetivo: fatura calculada por faixa de habitantes e apps contratados.
- Fecha: V-02, V-03, V-04.
- Arquivos: `services/plan-config.service.ts`, `services/platform-billing.service.ts`, `PlanConfig` e `Tenant` no schema, telas `super-admin/plans` e `super-admin/billing`.
- Passos: faixas de população no `PlanConfig` (preço por faixa); população do município pelo código IBGE (campo manual com data da estimativa); apps contratados em `Tenant.features` com preço por app; fatura soma plano + apps.
- Aceite: testes da regra de preço (faixas, apps, fallback); console mostra a composição da fatura.
- Como testar: `npx jest __tests__/unit/platform-billing*`.

```text
Prompt para o Claude Code:
Leia CLAUDE.md e services/plan-config.service.ts e services/platform-billing.service.ts. Quero cobrança por porte do município. 1) PlanConfig ganha faixas de população (ex.: até 15 mil, 15 a 40 mil, 40 a 100 mil, acima) com preço mensal por faixa, editáveis no console. 2) Tenant ganha populacao (número) e populacaoReferencia (texto, ex.: "IBGE 2025"), editáveis no console. 3) Apps de secretaria contratados: usar Tenant.features e uma tabela de preço por app por faixa. 4) A fatura mensal soma plano da faixa + apps ligados e guarda a composição em metadata. Regra pura em arquivo próprio com testes (faixa limite, município sem população cai na menor faixa com aviso no console, app desligado não cobra). Migration aditiva. Telas super-admin/plans e super-admin/billing mostram a composição. Não mude a fatura já emitida. Commit local, sem push.
```

### Tarefa 10. Município Demonstração com roteiro
- Objetivo: demonstração de 20 minutos sem erro.
- Fecha: O-04.
- Arquivos: seeds em `digiurban/backend/prisma/` ou `scripts/`, `docs/venda/ROTEIRO-DEMONSTRACAO.md`.
- Passos: seed idempotente do Município Demonstração com secretarias, 15 servidores fictícios, 200 pedidos em várias situações, 3 processos internos (uma dispensa no meio), avaliações, pontos no mapa; nenhum nome real; roteiro com os 5 momentos (cidadão pede, servidor atende, documento assinado, dispensa guiada, painel na TV).
- Aceite: rodar o seed duas vezes não duplica; roteiro executado do começo ao fim.
- Como testar: `npm run db:seed` num banco local e seguir o roteiro.

```text
Prompt para o Claude Code:
Leia CLAUDE.md (runAsTenant, seeds e normalização de tenantId). Crie um seed idempotente para o tenant "Município Demonstração" com dados 100% fictícios (nomes gerados, CPFs inválidos de teste marcados como fictícios): secretarias padrão, 15 servidores com papéis variados e lotação no organograma, 40 cidadãos, 200 pedidos distribuídos nos últimos 90 dias em todas as situações (inclusive atrasados), avaliações, coordenadas dentro de um polígono plausível, 3 processos internos (um de dispensa na etapa de pesquisa de preços) e compromissos na Agenda do Prefeito. Nunca rodar em outro tenant. Escreva docs/venda/ROTEIRO-DEMONSTRACAO.md com um roteiro de 20 minutos em 5 momentos (cidadão pede pelo app, atendente resolve na Mesa, documento assinado e conferido pelo QR, dispensa guiada pela Lei 14.133, Painel do Prefeito no modo TV), com o login de demonstração descrito sem senha real. Commit local, sem push.
```

### Tarefa 11. Kit de venda pública (documentos)
- Objetivo: proposta, contrato, SLA, DPA e checklist de habilitação prontos.
- Fecha: V-01, A-04, L-01, V-08 (lista).
- Arquivos: `docs/venda/` (novo).
- Passos: escrever em Markdown os modelos; marcar campos a preencher; nada de valores finais sem o Charles.
- Aceite: revisão do Charles e de um advogado (fora do Claude Code).

```text
Prompt para o Claude Code:
Crie a pasta docs/venda/ com modelos em Markdown, em português claro, para vender o DigiUrban a prefeituras pela Lei 14.133/2021: PROPOSTA-COMERCIAL.md (escopo por plano, preços em campos [A PREENCHER], validade), MINUTA-CONTRATO.md (objeto, vigência de 12 meses prorrogável, reajuste anual por índice a escolher, obrigações, rescisão, portabilidade e devolução dos dados), SLA.md (disponibilidade mensal alvo, prazos de atendimento por gravidade, janela de manutenção, como medir), CONTRATO-OPERADOR-LGPD.md (prefeitura controladora, DigiUrban operadora, suboperadores listados: hospedagem, e-mail transacional VeloMail, provedores de IA por API com dados mascarados, push), CHECKLIST-HABILITACAO.md (certidões e cadastros que o fornecedor mantém válidos) e CAMINHOS-DE-COMPRA.md (dispensa por valor do art. 75, II com o limite do ano, pregão eletrônico, ata de registro de preços e adesão do art. 86, CPSI). Sem nomes de clientes, sem valores inventados. Marque no topo de cada arquivo "Rascunho: revisar com advogado". Commit local, sem push.
```

### Tarefa 12. Página de venda com telas reais
- Objetivo: a página mostra o produto e não promete clientes.
- Fecha: M-01, M-04.
- Arquivos: `digiurban/frontend/components/landing/DigiurbanLanding.tsx`, imagens em `digiurban/frontend/public/landing/`.
- Passos: capturas do Município Demonstração (Playwright) para as três provas; seções por dor (ouvidoria, contratação, app, painel); formulário de lead; remover qualquer número de clientes ou depoimento.
- Aceite: Lighthouse acessibilidade acima de 90; nenhum texto de cliente inexistente.
- Como testar: `npm run build` e abrir `/`.

```text
Prompt para o Claude Code:
Leia docs/produto/DIAGNOSTICO-PRODUTO.md seção 5 e components/landing/DigiurbanLanding.tsx. Refaça a landing institucional: topo com a frase "O cidadão pede pelo celular, a prefeitura responde no prazo da lei e o prefeito acompanha tudo"; três provas com capturas reais do Município Demonstração (gere as capturas com um script Playwright em scripts/capturas-landing.ts, salvando em public/landing/); seções curtas para Ouvidoria e Carta de Serviços (Lei 13.460), Contratação guiada (Lei 14.133), App do cidadão nas lojas, Painel do Prefeito; bloco "Como a prefeitura contrata" (dispensa por valor, pregão, ata) sem preços; formulário que usa POST /api/leads. Remova qualquer número de clientes, satisfação ou depoimento. Acessibilidade: textos alternativos, contraste AA, navegação por teclado. Commit local, sem push.
```

### Tarefa 13. Importação de servidores e cidadãos por planilha
- Objetivo: implantação em um dia.
- Fecha: P-08, parte de O-01.
- Arquivos: `digiurban/backend/src/routes/` (nova rota de importação), `services/staff-scope.service.ts`, telas em `admin/servidores` e `admin/cidadaos`.
- Passos: modelo CSV para baixar; validação linha a linha (CPF, e-mail, secretaria existente); prévia com erros; gravação em transação; convite por e-mail opcional.
- Aceite: testes com CSV válido, com erros e com duplicados.

```text
Prompt para o Claude Code:
Leia CLAUDE.md (lotação EmployeeAssignment é a fonte; syncUserDepartmentsFromAssignments). Crie importação por planilha CSV (UTF-8, separador ; ou ,) para servidores (nome, CPF, e-mail, secretaria, cargo, papel) e cidadãos (nome, CPF, nascimento, telefone, e-mail, endereço). Fluxo em passos: baixar modelo, enviar arquivo, prévia com erros por linha, confirmar. Validação de CPF, e-mail e secretaria existente; duplicado pelo CPF dentro do município vira atualização só se o administrador marcar. Gravação em transação com tenantId explícito. Servidor importado recebe convite pelo modelo de e-mail de boas-vindas (opcional, desligado por padrão). Só ADMIN. Testes de serviço e de rota. Commit local, sem push.
```

### Tarefa 14. LAI e relatório anual da ouvidoria
- Objetivo: pedidos de acesso à informação com recurso e relatório anual público.
- Fecha: P-02, P-03.
- Arquivos: `services/ouvidoria/` (da tarefa 7), página pública `/ouvidoria/relatorio`.
- Passos: tipo LAI com prazo de 20 dias prorrogáveis por 10; recursos; relatório anual (totais por tipo, prazo médio, providências) em PDF e página.
- Aceite: testes de prazo LAI; relatório sem dado pessoal.

```text
Prompt para o Claude Code:
Depois do módulo Ouvidoria (services/ouvidoria), acrescente pedido de acesso à informação (Lei 12.527/2011): prazo de 20 dias prorrogável por 10 com justificativa, negativa fundamentada, recurso em primeira e segunda instância com prazos configuráveis no painel. Regra pura de prazos com testes. Gere o relatório anual de gestão da ouvidoria (Lei 13.460, arts. 14 e 15): por ano, totais por tipo, prazo médio de resposta, percentual no prazo, principais assuntos e campo de texto "providências adotadas" preenchido pelo ouvidor; PDF assinado com o motor de assinatura existente e página pública /ouvidoria/relatorio sem nenhum dado pessoal. Commit local, sem push.
```

### Tarefa 15. DigiBot no WhatsApp (depois do contrato com provedor)
- Objetivo: o mesmo assistente atende pelo número de WhatsApp da prefeitura.
- Fecha: P-06.
- Arquivos: `ultrazend-messages-server/src/` (novo canal), configuração por município no painel (nunca `.env`).
- Passos: adaptador de canal para a API oficial do WhatsApp (Cloud API ou provedor escolhido pelo Charles), webhook assinado, mapeamento telefone para cidadão com confirmação, envio de protocolo e avisos de mudança de situação; janela de 24h e modelos aprovados.
- Aceite: testes com webhook simulado; mensagem abre pedido com número.

```text
Prompt para o Claude Code:
Leia CLAUDE.md (motor único do bot, CitizenAiOrchestrator, deliverChatMessage, configuração nova sempre pelo painel). Crie um canal WhatsApp no messages-server usando a API oficial (Cloud API da Meta) por meio de um adaptador isolado, para trocar de provedor depois. Configuração por município no Super-admin (número, identificadores e segredo do webhook guardados cifrados em platform_secrets; nunca em .env). Webhook com verificação de assinatura. Uma conversa do WhatsApp vira conversa do assistente com participantType do cidadão; se o telefone não estiver ligado a um cidadão, pedir CPF e confirmar por código enviado ao e-mail ou SMS cadastrado antes de mostrar qualquer dado. Mensagens fora da janela de 24h só por modelo aprovado. Avisos de mudança de situação do pedido vão pelo WhatsApp se o cidadão consentiu. Testes com webhook simulado. Commit local, sem push.
```

## 10. Métricas de sucesso

| Métrica | Meta Fase 1 | Meta Fase 2 | Meta Fase 3 | Onde medir |
|---|---|---|---|---|
| Municípios com contrato assinado | 1 | 3 | 15 | Console, `Tenant` com `paymentStatus` |
| Receita recorrente mensal | qualquer valor | R$ 8 mil (inferido: 3 municípios no plano Gestão) | R$ 45 mil | Faturas pagas |
| Tempo do contrato ao primeiro pedido real | 30 dias | 15 dias | 7 dias | Primeiros passos |
| Pedidos do cidadão por mês por 10 mil habitantes | medir | 150 | 300 | Prefeitura em números |
| Percentual de pedidos no prazo | medir | 80% | 90% | `ProtocolSLA` |
| Manifestações de ouvidoria respondidas no prazo legal | medir | 90% | 95% | Módulo Ouvidoria |
| Servidores ativos por semana / servidores cadastrados | medir | 60% | 75% | Auditoria de login |
| Disponibilidade mensal | 99,5% | 99,7% | 99,9% | Monitor externo |
| Incidentes de dado entre municípios | 0 | 0 | 0 | Smoke no CI, auditoria |
| Renovação de contrato | n/a | n/a | 90% | Console |

## 11. Riscos, dependências e decisões do Charles

**Decisões que só você pode tomar.**
1. Preços finais por porte e valor de implantação (a seção 6 traz uma sugestão para validar).
2. Servidor dedicado: onde (Hostinger VPS própria, nuvem nacional) e quanto pagar. Recomendação: sair da VPS compartilhada antes do primeiro contrato.
3. Primeiro município: Palmital (já tem tenant de teste) ou outro? Quem assina e por qual caminho (dispensa).
4. Cidadi: servir a marca pelo DigiUrban e arquivar o repositório (recomendado) ou manter? Ver plano do `cidadi`.
5. Cultura Viva: juntar como app do DigiUrban (recomendado)? Ver plano do `culturaviva`.
6. Fluxo de trabalho do Claude Code: manter "commit direto na main" (dispara deploy) ou mudar para branch e PR. Recomendação: PR com deploy só ao mesclar.
7. Provedor de WhatsApp e quem paga as mensagens (prefeitura ou incluído no plano).
8. Push dos commits locais do piloto (3cd789d).
9. Empresa que assina os contratos (o copyright nas lojas está como FUSE AGENCIA LTDA): CNAE, certidões, conta para receber de prefeitura.
10. Advogado para revisar contrato, SLA e contrato de operador (LGPD).

**Riscos.**
- Serpro gratuito para municípios de até 30 mil habitantes por até 24 meses: mitigação é complementar (ouvidoria, mesa, painel, Lei 14.133) e não competir em e-mail e nuvem.
- Ciclo de venda pública longo e sazonal (orçamento, ano eleitoral de 2028 com restrições de publicidade e de contratação perto do pleito): concentrar vendas em 2027.
- Dependência de uma pessoa (Charles) para venda, suporte e produto: implantação em um dia e central de ajuda reduzem o suporte.
- Escopo enorme (23 apps) para um time pequeno: vender a porta de entrada (Atende e Gestão) e só ligar apps de secretaria sob contrato.
- Apple exige carta de cada município listado: faz parte da implantação (O-02).
- Custo de IA: o gateway já cobra créditos e cai no caminho sem IA quando acaba o saldo.

**Dependências externas.** Domínio e DNS (Cloudflare para o domínio de envio), VeloMail (plano gratuito de 100 e-mails por dia, segundo o `CLAUDE.md`, insuficiente para mais de um município ativo), contas Apple e Google, provedor de WhatsApp, emissor de nota fiscal.

## 12. Fontes

Consultadas em 12 e 13/12/2026, salvo indicação.
- IBGE, população estimada 2025 (5.571 municípios), publicado em 28/08/2025: https://agenciadenoticias.ibge.gov.br/pt/agencia-noticias/44305-populacao-estimada-do-pais-chega-a-213-4-milhoes-de-habitantes-em-2025.html
- Cetic.br, TIC Governo 2025, material de imprensa: https://cetic.br/media/pdf/analises/20260803083915_pt_br_tic_governo_2025_lançamento_imprensa_v3.pdf
- Convergência Digital, TIC Governo e WhatsApp nas prefeituras, 23/07/2026: https://convergenciadigital.com.br/governo/telefone-ainda-reina-mas-whatsapp-e-telegram-ganham-escala-como-canal-de-atendimento-nas-prefeituras/
- Serpro, Prefeitura +Digital (lançamento): https://www.serpro.gov.br/menu/noticias/noticias-2025/serpro-e-prefeitura-mais-digital
- Serpro, balanço de 04/07/2025: https://www.serpro.gov.br/menu/noticias/noticias-2025/balanco-prefeitura-digital
- Agência Sebrae, govtechs e CPSI, 27/08/2026: https://agenciasebrae.com.br/arquivo/sudeste-e-nordeste-concentram-64-das-govtechs-brasileiras-empresas-de-software-dominam-contratos-publicos-de-inovacao/
- Softplan, relatório ESG 1Doc 2025: https://www.softplan.com.br/wp-content/uploads/2026/07/esg-relatorio-geral-2025-1doc.pdf
- Brazil Economy, Betha Sistemas, 17/10/2025: https://brazileconomy.com.br/2025/10/betha-sistemas-acelera-a-digitalizacao-do-setor-publico-e-alcanca-r-300-mi-em-contratos
- NSC Total, IPM Sistemas, 08/07/2026: https://www.nsctotal.com.br/colunistas/estela-benetti/de-cada-10-municipios-atendidos-por-govtech-de-sc-sete-tem-nota-maxima-do-tesouro-nacional
- App Store, Atende.Net: https://apps.apple.com/us/app/atende-net/id1330201742
- TCU, proposta pública da Colab: https://sites.tcu.gov.br/cpsi/arquivos-pdf-propostas/PropostaPublica-Colab.pdf
- CGU, Fala.BR visão geral: https://www.gov.br/acessoainformacao/pt-br/falabr/visao-geral
- Planalto, Decreto 12.807/2025 (valores de 2026 da Lei 14.133): https://www.planalto.gov.br/ccivil_03/_Ato2023-2026/2025/decreto/D12807.htm
- Câmara, Lei 13.460/2017 atualizada: https://www2.camara.leg.br/legin/fed/lei/2017/lei-13460-26-junho-2017-785098-normaatualizada-pl.html
- DPL News, Lei 14.129 para municípios, 07/10/2021: https://dplnews.com/?p=120226
- Edital de Vacaria/RS, pregão 01/2022 (escopo de gestão pública em nuvem): https://vacaria.rs.gov.br/docs/20221017_180157_pp-01-2022.pdf
- Termo de referência de Santa Cruz do Rio Pardo/SP (plataforma com 25 módulos): https://www.santacruzdoriopardo.sp.gov.br/assets/uploads/proposta/1793f212fb1d21fd1e519989a6cfaf30.pdf
- Documentos internos: `_contexto/Digiurbanlite.md`, `CLAUDE.md`, `ARQUITETURA-DE-PRODUTO.md`, `docs/produto/*.md`, `docs/apps-nativos/*.md` do repositório.
