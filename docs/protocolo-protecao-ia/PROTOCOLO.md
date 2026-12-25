# O protocolo

Versão 1, rascunho.

## 1. Objetivo

Muitos sistemas mandam para a IA o cadastro inteiro da pessoa quando bastaria uma parte. Este protocolo põe uma etapa no meio, o **protetor**, que decide o que pode sair. Ele busca três coisas:

1. **Reduzir:** a IA recebe só o que a tarefa precisa.
2. **Controlar:** cada campo tem uma regra escrita, e campo sem regra não sai.
3. **Comprovar:** cada envio deixa um recibo, sem o conteúdo.

### O que ele não faz

- Trocar um nome por código, com uma tabela para desfazer, é **pseudonimização** (LGPD, art. 13, § 4º). O dado **continua sendo pessoal** e as obrigações legais continuam: base legal, informação à pessoa, contrato com o fornecedor, prazo de guarda.
- Ele não acerta sempre. Em texto livre, algum dado pode escapar. Veja [LIMITES-CONHECIDOS.md](LIMITES-CONHECIDOS.md).
- Ele não julga se a resposta da IA está correta, e não substitui o controle de acesso do seu sistema.

### Palavras usadas aqui

| Palavra | Significado |
|---|---|
| Sistema | A sua aplicação |
| Protetor | O código que aplica as regras antes do envio |
| Finalidade | A tarefa pedida à IA, com nome e limites |
| Ficha de campos | A lista de campos de uma finalidade e a regra de cada um |
| Valor conhecido | Dado que o sistema já tem e que deve sumir do texto: nome do cliente, endereço |
| Recibo | O registro do que saiu, sem o conteúdo |

## 2. O caminho de uma chamada

1. O sistema informa a **finalidade**, os **campos** com suas regras, o **texto** (se houver) e os **valores conhecidos**.
2. O protetor recusa finalidade não registrada e entrada acima dos limites.
3. Campos barrados ficam de fora. Os outros viram código, viram faixa ou saem como estão.
4. O que vai sair passa pelo filtro de texto (seção 6).
5. O sistema grava o **recibo** e só depois envia.
6. A IA responde usando os códigos.
7. O protetor confere os códigos da resposta e troca cada um pelo valor, dentro do seu servidor.

Só o conteúdo devolvido pelo protetor (`payload`) pode ir para a IA. **As instruções fixas** ("Você resume pedidos...") são escritas por quem desenvolve e não devem conter dado de ninguém. Se uma instrução tiver uma parte que muda, essa parte também passa pelo protetor.

Imagem, áudio e PDF não passam: o protetor só entende texto e campos. Não os envie por fora.

## 3. Três níveis

| Nível | A IA recebe | Bom para |
|---|---|---|
| **1. Só estrutura** | O título do campo e "disponível" ou "falta" | Dizer o que falta num cadastro |
| **2. Ficha com códigos** | `[PESSOA_1]`, faixas e opções liberadas | Resumir um caso, sugerir uma resposta |
| **3. Texto filtrado** | O texto da pessoa, depois do filtro | Entender uma mensagem |

Comece pelo menor nível que resolva a tarefa.

O nível 1 muda o tratamento dos campos. Entre 2 e 3 o tratamento é o mesmo, e o número serve para classificar a finalidade no recibo e na revisão. **O que permite ou proíbe texto livre é o limite `allowsText`**, em qualquer nível. Uma finalidade de nível 2 pode aceitar uma descrição filtrada. No nível 1, use sempre `allowsText: false`.

## 4. Quatro regras por campo

| Regra | Efeito | Exemplo |
|---|---|---|
| `BLOCK` | Não sai | CPF, renda, saúde |
| `CODE` | Vira código | `Otília Brandt` vira `[PESSOA_1]` |
| `RANGE` | Vira faixa | Nascimento vira `40-49 anos`; valor vira `de 100 a 500`; data vira `há cerca de 1 mês` |
| `ALLOW` | Pode sair nesta finalidade | `Situação da entrega: Atrasada` |

O que acontece nos casos de dúvida:

- Campo **sem regra**, ou com regra desconhecida, é tratado como `BLOCK`.
- `CODE` sem tipo: o protetor tenta descobrir pelo nome do campo ("Placa do veículo"). Se não conseguir, o campo não sai.
- `RANGE` com valor que não dá para entender ("perguntar para a Leocádia"): o campo não sai.
- Objeto aninhado, como um endereço com rua e número dentro: o campo não sai.
- Campo vazio com regra que permite sair: vai como `não informado`.
- Campo `ALLOW` também passa pelo filtro. Se ele tiver mais de 160 caracteres e a finalidade não aceitar texto livre, não sai.
- O valor de um campo `BLOCK` ou `CODE` é procurado e retirado do texto livre quando pode ser reconhecido. Um valor barrado feito só de palavras comuns ("preciso de ajuda hoje"), ou uma descrição longa, não é procurado: se estiver também no texto, sai.

**O título do campo sai.** Escreva títulos sem dado de ninguém. Um título como "Resultado do exame de HIV" já conta algo, mesmo com valor em faixa. Nesse caso, use `BLOCK`, que esconde também o título.

### Dados que identificam em conjunto

Idade, bairro e profissão não dizem o nome, mas juntos podem apontar uma pessoa. São os campos `quasi`. Cada finalidade tem um limite deles (`maxQuasi`); o recomendado é **dois**. Acima do limite, a chamada é recusada. O protetor reconhece alguns pelo nome (idade, nascimento, bairro, distrito, comunidade, profissão, escolaridade, sexo, estado civil); os outros, marque na ficha.

## 5. Finalidade

Toda chamada diz para que serve. A finalidade é registrada **no código ou na configuração do sistema**, nunca escolhida por quem usa a tela. Ela define:

| Limite | O que controla |
|---|---|
| `level` | Nível 1, 2 ou 3 |
| `allowsText` | Se aceita texto livre |
| `maxTextChars` | Tamanho máximo do texto |
| `maxFields` | Quantidade máxima de campos |
| `maxFieldChars` | Tamanho somado dos valores |
| `maxQuasi` | Quantos dados que identificam em conjunto |

O mesmo campo pode ter regras diferentes em finalidades diferentes. O bairro pode sair para planejar uma rota e ficar barrado para sugerir uma resposta.

### Assuntos que ficam fora

O núcleo do protetor **não reconhece assunto sensível em texto livre**. "Minha vizinha tem diabetes" passa, porque não há documento nem nome ali. Por isso, cada sistema precisa decidir **antes** de chamar o protetor quais áreas e assuntos nunca vão para IA externa.

No Digiurban ficam fora: saúde, assistência social, atendimento a mulheres, segurança pública, denúncia sem identificação e dados de criança ou adolescente. Um filtro de palavras também barra relatos sensíveis nas mensagens dos cidadãos. Numa clínica, a escolha mais segura é não aceitar texto livre em nenhuma finalidade.

## 6. Códigos

O código tem o formato `[TIPO_NÚMERO]`. Os tipos são:

`PESSOA`, `ENDERECO`, `CPF`, `CNPJ`, `RG`, `SUS`, `PLACA`, `TEL`, `EMAIL`, `CEP`, `CARTAO` e `PROTOCOLO`.

`PROTOCOLO` serve para qualquer outro identificador: número de pedido, matrícula, prontuário.

### Ida

O filtro trabalha do mais certo para o menos certo:

1. **Valores conhecidos.** É a defesa mais forte, porque não depende de adivinhar. Informe nome, parentes, telefone e endereço que o sistema já tenha. Nomes são procurados também por partes, por apelidos comuns e com pequenos erros de digitação.
2. **Padrões.** CPF, CNPJ, RG, cartão do SUS, placa, telefone, e-mail, CEP, cartão de pagamento e endereço escrito com número.
3. **Nomes prováveis.** "Meu nome é...", "minha filha...", nomes de uma lista curta e palavras com maiúscula no meio da frase. É a parte que mais erra.

Antes disso, se alguém digitar `[PESSOA_1]` no texto, o protetor desfaz a imitação para `(PESSOA 1)`.

### Volta

- Código da resposta que não existe nesta chamada: a resposta é **recusada** (`UNKNOWN_CODE`). O sistema pode tentar mais uma vez. Se falhar de novo, segue sem IA.
- Os códigos são trocados numa passada só. Um valor devolvido nunca é lido de novo como código.
- A resposta com valores só pode aparecer para quem já tinha permissão de ver aqueles dados.
- Avise a IA, nas instruções, para copiar os códigos exatamente e não criar outros.

### Tabela de códigos

- Existe **só na memória, durante a chamada**. Não grave em banco, arquivo, fila ou registro de erros.
- A numeração recomeça a cada chamada. `[PESSOA_1]` de hoje não é a mesma pessoa de ontem.
- O código representa um **valor escrito**, não uma pessoa. "Joana Prado" e "Joana" no mesmo texto viram dois códigos.

## 7. Recibo

Um recibo por envio. Se o sistema tentar dois fornecedores, são dois recibos.

| Guarda | Exemplo |
|---|---|
| Quando, finalidade e nível | `rascunhar_resposta_ao_cliente`, 2 |
| Origem e área | tela do atendente, entregas |
| Fornecedor e modelo | o nome de cada um |
| Campos que saíram e a regra de cada um | `cliente: CODE`, `valor: RANGE` |
| Quantas trocas, por tipo | `PESSOA: 2`, `TEL: 1` |
| Campos barrados | `cpf`, `telefone` |
| Tokens de entrada e saída | os números informados pelo fornecedor |
| Resultado | `PENDING`, `OK`, `FAILED` ou `BLOCKED` |
| Caso e pessoa relacionados, se houver | identificadores internos |

Regras do recibo:

- **Nunca guarda o conteúdo**, nem pedaço dele, nem a resposta. Só nomes de campos, regras e contagens.
- É gravado **antes** do envio, como `PENDING`, e fechado depois. **Sem recibo gravado, nada sai.** Um recibo que ficou `PENDING` quer dizer "pode ter saído".
- Chamada barrada também deixa recibo (`BLOCKED`), sem fornecedor.
- Tem prazo de guarda. No Digiurban, o padrão é 365 dias.
- Recibo com identificador de pessoa é dado pessoal. Quando a conta é excluída, o vínculo é apagado e o recibo fica.
- Quem responde pelos dados deve conseguir consultar os recibos, e só os da sua empresa ou do seu órgão.

O protetor devolve a parte de campos, trocas e barrados (`report`). Gravar o recibo é trabalho do sistema.

## 8. Falha segura

**Erro no protetor significa não chamar a IA.** Nunca "manda assim mesmo".

| Erro | Quando |
|---|---|
| `UNKNOWN_PURPOSE` | Finalidade não registrada |
| `TEXT_NOT_ALLOWED` | Texto livre em finalidade que não aceita |
| `TOO_LONG` | Texto, campos ou valores acima do limite |
| `TOO_MANY_QUASI` | Dados demais que, juntos, identificam |
| `UNKNOWN_CODE` | A resposta trouxe código que não existe |
| `INTERNAL` | Qualquer outra falha |

- O sistema precisa funcionar sem IA: a tela continua, a pessoa preenche ou decide sozinha.
- A mensagem de erro nunca leva o conteúdo. O registro de erros também não guarda o que foi enviado nem recebido. Cuidado com a mensagem de erro do fornecedor, que pode repetir o seu texto.
- Texto grande demais é recusado. Se o sistema cortar o texto antes, corte entre palavras: meio CPF não é reconhecido pelo filtro.
- Não crie opção para desligar a proteção.
- A IA sugere. Aprovar, negar e assinar continuam com pessoas.

## 9. Para dizer que segue o protocolo

- [ ] Existe um único ponto do sistema que fala com a IA, e ele sempre passa pelo protetor.
- [ ] Toda chamada tem finalidade registrada e ficha de campos.
- [ ] Campo sem regra não sai.
- [ ] Os assuntos que ficam fora da IA externa estão escritos e são conferidos antes do protetor.
- [ ] Os valores conhecidos são informados sempre que há texto livre.
- [ ] A tabela de códigos não é gravada.
- [ ] Sem recibo gravado, nada sai, e o recibo não tem conteúdo.
- [ ] Erro no protetor não chama a IA, e o sistema continua funcionando.
- [ ] O teste de vazamento roda a cada mudança: zero em campo declarado e taxa publicada em texto livre.
- [ ] Ninguém promete mais do que isso a quem usa o sistema.
