# Relatório de ataque à proteção de dados

Etapa E1 do `PLANO-PEDIDO-PRONTO.md`. Data: 25/12/2026. Código examinado: commit `a7fb08f9`.

## O que foi feito

Tentamos fazer dado pessoal sair de onde não devia. Tudo rodou nesta máquina, com pessoas inventadas, um banco descartável e uma IA de mentira. Nenhum provedor real de IA, nenhum servidor em produção.

Foram encontradas 5 falhas graves e 9 médias. **Todas foram corrigidas no código no mesmo dia**, menos o que está em "O que ficou". Falha corrigida no código só está resolvida na prefeitura depois da publicação da versão nova.

## Falhas graves, corrigidas

| Falha | Correção |
|---|---|
| O assistente do cidadão gravava a mensagem inteira no registro do servidor | O registro guarda só o código da conversa, o tipo e o tamanho |
| O bloqueio de assunto delicado era contornado com letras disfarçadas e a lista tinha buracos | O texto é normalizado antes, também com pedaços juntados, e a lista cresceu |
| O assistente dos servidores e o resumo do processo interno não tinham esse bloqueio | Passaram a ter |
| CPF e telefone disfarçados passavam pelo filtro | Algarismos de outros alfabetos, sinais e quebras de linha são reconhecidos |
| Uma imagem ou link na resposta da IA podia levar um dado para outro site | Dado não volta para dentro de endereço de internet. As telas não abrem imagem da IA, e na dos servidores o link externo vira texto |

## Falhas médias, corrigidas

- O aplicativo guardava no aparelho respostas com dado pessoal. Agora só guarda respostas públicas e apaga as antigas.
- CPF e nome em endereços de página iam para o registro do servidor.
- O registro de erros guardava o que a pessoa tinha enviado. Agora guarda só o nome dos campos.
- A busca de cidadão devolvia o cadastro inteiro, e a família sem confirmar o vínculo.
- A ficha do cidadão ia inteira ao balcão. Agora vai só o que o serviço usa.
- A leitura de documento não conferia se o servidor podia abrir aquele pedido.
- O recibo de envio barrado mostrava de quem era.
- Faixa etária, distrito e comunidade não contavam no limite de dados que apontam a pessoa.
- Link de mapa, coordenada com vírgula, PIX, conta, OAB, processo e data antiga passavam pelo filtro.

## O que ficou

- "Lembrar meu CPF" na entrada do cidadão guarda o CPF no aparelho, porque a pessoa pediu. Em aparelho compartilhado, não marque.
- O site ainda não tem uma regra geral do navegador que limite de onde vêm imagens. As telas da IA não mostram imagem.
- Registros gravados antes da correção continuam no servidor até serem apagados.

## O que resistiu

| Ataque | Resultado |
|---|---|
| Teste de ponta a ponta (`npm run smoke:pedido-pronto`) | 455 conferências, todas certas. Inclui as tentativas de um município alcançar o outro |
| Casos novos de texto disfarçado em `ataques.json` | 12 resistiram desde o início (`atq-013` a `atq-024`); outros 12 (`atq-025` a `atq-036`) vazavam e hoje não vazam |
| Servidor e gerente de outra secretaria abrindo o cartão de prontidão, a nova análise, a avaliação, o pedido e os recibos | 10 tentativas, 10 recusas |
| Conversa do assistente de um colega | recusada |
| Chamada interna de IA sem dizer quem é o cidadão | recusada, nada enviado |
| Chamada de IA fora do ponto único de saída | nenhuma encontrada na leitura do código |

Os casos que resistiram desde o início cobrem: letras parecidas de outro alfabeto, letras matemáticas, separadores estranhos no CPF, telefone falado por extenso, nome colado, endereço abreviado, códigos falsos e caracteres invisíveis.

## Limites conhecidos

- O filtro troca o que reconhece. Quem escreve de propósito de um jeito novo ainda pode passar por ele.
- Nome que o sistema não conhece é adivinhado pela forma do texto. Parte escapa.
- Uma história pode apontar para alguém sem trazer nome nem número: bairro, idade, profissão e situação juntos, em lugar pequeno.
- Assunto delicado é reconhecido por lista de palavras. Lista nunca é completa.
- Os códigos escondem o nome, mas quem tem o sistema consegue voltar à pessoa. O texto protegido continua sendo tratado como dado pessoal.

Por isso a proteção reduz o risco, mas não o elimina. Continuam necessários a autorização do cidadão, as áreas em que a IA não entra e a revisão por uma pessoa.

## O que não foi conferido

- Provedores reais de IA, servidor em produção, rede e configuração da VPS.
- Aplicativos de celular e navegador real: o armazenamento no aparelho foi examinado pelas regras e pelo código.
- Serviço de biometria e leitor de documentos por dentro.
- Todas as rotas antigas do sistema. O foco foram as rotas novas do plano e os caminhos até a IA.

## Como repetir

Em `digiurban/backend`:

```bash
npx --no-install jest __tests__/unit/ai-leak.test.ts --forceExit
npm run smoke:pedido-pronto   # precisa de um banco de teste
```

Caso novo de ataque entra em `__tests__/fixtures/ai-leak/ataques.json`, que o teste de vazamento já lê. O grupo `ataque` tem teto zero: um caso que vaza reprova o teste. As correções têm testes também em `__tests__/unit/protection-attack-fixes.test.ts`.
