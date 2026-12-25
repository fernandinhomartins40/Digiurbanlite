# Limites conhecidos

Números medidos em 25/12/2026 no código do Digiurban, **só com dados fictícios**.

## O que foi medido

### Teste de vazamento

Medida feita com 194 casos, já com os do teste de ataque e depois das correções.

| Grupo | Casos | Pedaços a proteger | Vazaram | Taxa |
|---|---|---|---|---|
| Campos declarados | 22 | 45 | 0 | 0% |
| Texto: valores conhecidos | 36 | 66 | 0 | 0% |
| Texto: padrões | 38 | 45 | 0 | 0% |
| Texto: nomes que ninguém informou | 38 | 59 | 1 | 1,7% |
| Texto: tentativas de enganar | 36 | 47 | 0 | 0% |
| Texto: nada a trocar | 24 | 0 | - | - |
| **Texto livre, total** | **172** | **217** | **1** | **0,5%** |

Nenhum dos 190 pedaços que deviam ficar no texto livre foi trocado, e nenhum caso deu erro.

O vazamento conhecido: "Fale com o **Jardim**, o pedreiro, sobre o muro do parque." O sobrenome é também uma palavra comum, e o sistema não tinha sido avisado dele.

**Como ler:** são poucos casos, escritos no mesmo projeto que o protetor. Com textos novos, espere resultado pior. O número serve para comparar versões e ferramentas, não para prever o uso real.

### Tarefas de avaliação

São 30 tarefas fictícias de preencher campos e resumir pedidos. Com proteção, **0 de 56** pedaços pessoais apareceriam no envio. O programa rodou sem `--enviar`: nada foi mandado a nenhuma IA.

### Sistema inteiro, com IA simulada

Um teste de ponta a ponta criou dois municípios fictícios e fez pedidos de três serviços num banco local descartável. A IA era um programa local que gravava o que recebia.

- 455 conferências, todas certas.
- 60 envios à IA simulada, com **zero valor pessoal** do teste encontrado neles.
- Um recibo para cada envio, sem valor pessoal nos recibos.

Isso mostra que as peças funcionam juntas e que nada passou por fora do protetor nos caminhos testados. A IA simulada não mostra como um modelo de verdade responde.

## O que NÃO foi medido

| Falta medir | Por quê importa |
|---|---|
| Qualidade das respostas com um modelo real | Trocar dados por códigos pode piorar a resposta. A meta interna é manter pelo menos 95% da qualidade sem proteção; ninguém conferiu ainda |
| Tokens e custo com um modelo real | Não se sabe se a proteção gasta mais ou menos. **Não prometa economia** |
| Vazamento com dados reais | Pessoas escrevem de formas que os casos não cobrem |
| Quantas vezes um modelo real cria código que não existe | Cada vez custa uma nova tentativa ou deixa a pessoa sem IA |
| Chance de identificar alguém juntando o que sobrou | Só existe o limite por quantidade; não há conta sobre grupos pequenos |
| Outros idiomas, sotaques escritos e outros países | As regras são do português do Brasil |

## Resultado do teste de ataque

Em 25/12/2026 o filtro foi atacado de propósito, com dados inventados. Ele **falhou** em várias tentativas. As falhas viraram casos de teste e foram corrigidas:

- CPF e telefone escritos com outros algarismos (⁶, ⑥, ٦), com sinais estranhos ou quebrados em linhas.
- Nome partido em pedaços ou com número no lugar de letra ("G3n1v4ld0").
- Coordenada com vírgula, link de mapa, perfil de rede social, chave PIX, conta de banco, OAB e processo judicial.
- Link ou imagem na resposta da IA que levaria um dado para outro site.

Os 24 casos novos não vazam mais. Quem escreveu as correções conhecia os ataques, então o número é otimista: um ataque novo ainda pode passar. O relatório está em [RELATORIO-ATAQUE-PROTECAO.md](../produto/RELATORIO-ATAQUE-PROTECAO.md).

## Limites do próprio desenho

**Assunto sensível passa.** O núcleo procura quem é a pessoa, não o que se conta sobre ela. "Minha vizinha tem diabetes" sai como está. Barrar assuntos é tarefa do sistema, antes do protetor. No Digiurban isso é feito por área e por uma lista de palavras, e essa lista não faz parte do teste de vazamento.

**A história pode identificar.** "Sou a única dentista do bairro Aurora" não tem nome nem número e aponta uma pessoa. O filtro não percebe.

**O limite de dados indiretos só olha campos.** Bairro e profissão escritos no texto livre não são contados. Idade dita de forma comum ("tenho 47 anos") vira faixa; dita de outro jeito, fica.

**Nome de rua sem número fica**, a não ser que seja um endereço conhecido ou venha depois de algo como "moro na". A escolha é de propósito: "a Rua das Flores precisa de poda" é o assunto do pedido.

**Data em faixa ainda diz algo.** Uma data recente vira "há menos de 1 semana" ou "há cerca de 1 mês". Se até isso for delicado, use `BLOCK`.

**Uma pessoa pode ter vários códigos.** "Joana Prado", "Joana" e "JOANA PRADO" viram três códigos. Não vaza, mas a IA pode contar três pessoas.

**O tipo do código pode enganar.** Data de nascimento e outros números sem tipo próprio saem como `[PROTOCOLO_1]`.

**Imitação de código na resposta.** Código inexistente com sublinhado (`[CLIENTE_1]`) é recusado. Um texto parecido, de tipo desconhecido e com espaço (`[cliente 1]`), passa como texto comum. Nenhum dado sai por isso, mas a frase pode chegar estranha à tela.

**O protetor só vê o que passa por ele.** Uma chamada direta à IA em outro ponto do sistema, um anexo ou um registro de erros com o texto original anulam a proteção.

**O fornecedor continua importando.** O protocolo reduz o que ele recebe, e não controla o que faz com isso. Contrato, país e prazo de guarda precisam de avaliação separada.

## Como repetir as medidas

Em `digiurban/backend`:

```bash
npx tsx scripts/ai-leak-report.ts      # teste de vazamento
npx tsx scripts/ai-quality-eval.ts     # tarefas; sem --enviar, nada sai
```

O teste de ponta a ponta exige um PostgreSQL local, novo e vazio, com as migrations aplicadas. O começo de `scripts/smoke-pedido-pronto.ts` explica como rodar.
