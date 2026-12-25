# Ficha de campos

A ficha diz, para cada finalidade, quais campos existem e o que acontece com cada um. É um arquivo JSON que uma pessoa consegue ler e revisar.

O formato do arquivo é uma proposta deste protocolo. O núcleo não lê o arquivo: ele recebe os campos já com a regra. A conversão é curta e está [no fim desta página](#da-ficha-para-o-protetor).

## Formato

```json
{
  "formato": "ficha-de-campos/1",
  "sistema": "Nome do sistema",
  "finalidades": {
    "nome_da_finalidade": {
      "descricao": "O que a IA vai fazer.",
      "limites": {
        "level": 2,
        "allowsText": false,
        "maxTextChars": 0,
        "maxFields": 20,
        "maxFieldChars": 2000,
        "maxQuasi": 2
      },
      "campos": [
        { "key": "cliente", "label": "Cliente", "rule": "CODE", "kind": "PESSOA", "motivo": "a resposta chama pelo nome" },
        { "key": "cpf", "label": "CPF", "rule": "BLOCK", "kind": "CPF", "motivo": "não ajuda na tarefa" }
      ]
    }
  }
}
```

### Cada campo

| Parte | Obrigatória | Conteúdo |
|---|---|---|
| `key` | Sim | Nome técnico. Vai para o recibo |
| `label` | Sim | Título. **Vai para a IA** quando o campo sai |
| `rule` | Sim | `BLOCK`, `CODE`, `RANGE` ou `ALLOW`. Sem ela, o campo não sai |
| `kind` | Em `CODE`; recomendado em `BLOCK` | `PESSOA`, `ENDERECO`, `CPF`, `CNPJ`, `RG`, `SUS`, `PLACA`, `TEL`, `EMAIL`, `CEP`, `CARTAO` ou `PROTOCOLO` |
| `quasi` | Não | `true` se, junto com outros, ajuda a identificar a pessoa |
| `motivo` | Recomendado | Por que esta regra. É para quem revisa; o protetor ignora |

Em campo `BLOCK`, o `kind` ajuda a tirar o mesmo valor do texto livre, mesmo escrito com outra pontuação.

## Como montar a sua

1. **Escreva a tarefa numa frase.** "Sugerir a resposta a uma reclamação de entrega." Isso é uma finalidade. Outra tarefa, outra ficha.
2. **Liste todos os campos** que o sistema tem à mão nessa hora, inclusive os que não pretende enviar.
3. **Para cada campo, siga as perguntas** e pare na primeira que servir:

| Pergunta | Regra |
|---|---|
| A tarefa funciona sem ele? | `BLOCK` |
| Fala de saúde, violência, raça, religião, política, vida sexual, biometria, renda ou criança? | `BLOCK` |
| A resposta precisa citar, mas a IA não precisa saber o valor? | `CODE` |
| Basta a ordem de grandeza (idade, data, dinheiro)? | `RANGE` |
| É opção de lista fechada, número ou sim/não que não fala da pessoa? | `ALLOW` |
| Nenhuma das anteriores | `BLOCK` |

4. **Marque com `quasi`** idade, bairro, profissão, cargo e parecidos. Se passarem de dois, escolha quais ficam.
5. **Decida o texto livre.** Se a tarefa não precisa dele, use `allowsText: false`. Se precisa, liste os valores conhecidos que vai informar.
6. **Rode com dados inventados** e leia o conteúdo que sairia. Se você não mostraria aquilo a um estranho, volte ao passo 3.

Campo em que a pessoa digita qualquer coisa não deve ser `ALLOW`. Ou ele é `BLOCK`, ou vai como texto livre, pelo filtro.

Se uma lista tem a opção "Outro", confira no sistema se o valor é mesmo uma das opções antes de usar `ALLOW`. O protetor não conhece a sua lista.

## Exemplos completos

Os três arquivos trazem também um caso fictício e o resultado esperado. Foram conferidos com o núcleo em 25/12/2026. As datas em faixa dependem do dia, por isso cada arquivo tem um `hoje` fixo.

### Loja: [exemplos/loja.json](exemplos/loja.json)

Tarefa: sugerir a resposta a uma reclamação de entrega.

A pessoa escreveu:

> Oi, aqui é a Otília Brandt. O pedido PED-88213 não chegou na Rua dos Cedros, 731. Podem ligar no 11 90000-1234?

A IA recebe:

```text
Cliente: [PESSOA_1]
Número do pedido: [PROTOCOLO_1]
Data da compra: há cerca de 1 mês
Valor do pedido: de 100 a 500
Situação da entrega: Atrasada

Texto:
Oi, aqui é a [PESSOA_1]. O pedido [PROTOCOLO_1] não chegou na [ENDERECO_1]. Podem ligar no [TEL_1]?
```

CPF, telefone e endereço do cadastro ficaram barrados.

### Clínica: [exemplos/clinica.json](exemplos/clinica.json)

São duas tarefas, ambas **sem texto livre**, porque o núcleo não reconhece informação de saúde.

Conferir o cadastro, no nível 1 (aqui só o nome estava preenchido):

```text
Nome completo: disponível
Telefone: falta
Número do convênio: falta
```

Escrever o lembrete, no nível 2:

```text
Paciente: [PESSOA_1]
Data de nascimento: 40-49 anos
Data da consulta: em menos de 1 mês
Formato da consulta: Presencial
```

Especialidade, motivo da consulta e prontuário ficaram barrados. O nome da clínica nas instruções fixas também pode revelar o assunto ("Clínica de Oncologia"): evite.

### Prefeitura: [exemplos/prefeitura.json](exemplos/prefeitura.json)

Tarefa: resumir um pedido de poda.

```text
Solicitante: [PESSOA_1]
Local da árvore: [ENDERECO_1]
Bairro: Aurora
Tipo de poda: Galhos baixos
Perto de fio elétrico?: sim
Data do pedido: há cerca de 1 mês

Texto:
Sou a [PESSOA_2], da [ENDERECO_2]. Os galhos encostam no fio. Meu vizinho [PESSOA_3] também reclamou.
```

Repare em duas coisas:

- `campo_criado_ontem` estava nos dados e não na ficha. Foi barrado.
- A mesma solicitante virou `[PESSOA_1]` no campo e `[PESSOA_2]` no texto, porque foi escrita de dois jeitos. Nada vazou, mas a IA pode achar que são duas pessoas.

## Da ficha para o protetor

Em JavaScript, com o núcleo atual:

```js
const { createProtector } = require('./core/protect');

const purposes = Object.fromEntries(
  Object.entries(ficha.finalidades).map(([nome, f]) => [nome, f.limites]),
);
const protect = createProtector({ purposes });

function montar(ficha, finalidade, valores, texto, conhecidos = []) {
  const { campos } = ficha.finalidades[finalidade];
  const naFicha = new Set(campos.map((c) => c.key));
  // dado que ninguém declarou: entra barrado e aparece no recibo
  const fora = Object.keys(valores)
    .filter((key) => !naFicha.has(key))
    .map((key) => ({ key, label: key, rule: 'BLOCK' }));
  return {
    purpose: finalidade,
    fields: [...campos, ...fora].map(({ key, label, rule, kind, quasi }) => ({
      key, label, rule, kind, quasi, value: valores[key],
    })),
    text: texto,
    known: conhecidos,
  };
}

const seguro = protect(montar(ficha, finalidade, valores, texto, conhecidos));
// 1. grave o recibo com seguro.report
// 2. envie só seguro.payload
// 3. devolva os valores: seguro.restore(respostaDaIA)
```

Se a IA responder em JSON, abra o JSON primeiro e use `seguro.restoreDeep(objeto)`. Assim, um nome com aspas não estraga a resposta.

Em outra linguagem, siga as regras do [PROTOCOLO.md](PROTOCOLO.md) e confira a sua versão com o [teste de vazamento](TESTE-DE-VAZAMENTO.md).
