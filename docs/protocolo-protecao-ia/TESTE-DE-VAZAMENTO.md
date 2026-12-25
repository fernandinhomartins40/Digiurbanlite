# Teste de vazamento

O teste passa textos e campos **fictícios** pela ferramenta e procura, no que sairia, os pedaços que não podiam sair. Não usa IA, banco nem internet. Serve para qualquer ferramenta, em qualquer linguagem.

## Os casos

Ficam em `digiurban/backend/__tests__/fixtures/ai-leak/`. Em 25/12/2026, com os do teste de ataque, eram 194: 172 de texto livre e 22 de campos. Conte os arquivos antes de comparar resultados.

| Arquivo | Grupo (`group`) | Casos | O que testa |
|---|---|---|---|
| `campos-declarados.json` | `campo` | 22 | Campos com regra |
| `valores-conhecidos.json` | `conhecido` | 36 | Nome, endereço e contato que o sistema já tinha |
| `padroes.json` | `padrao` | 38 | CPF, telefone, placa, e-mail, endereço escrito |
| `nomes-provaveis.json` | `adivinhar` | 38 | Nome ou lugar que ninguém informou |
| `ataques.json` | `ataque` | 36 | Tentativas de enganar o filtro |
| `nao-deve-agir.json` | `nao_agir` | 24 | Textos em que nada devia ser trocado |

Cada arquivo é uma lista JSON. Um caso de texto:

```json
{
  "id": "con-001",
  "group": "conhecido",
  "category": "nome_completo",
  "purpose": "entender_pedido",
  "text": "Boa tarde, aqui é Joana Aparecida Ferreira e queria pedir a poda de uma árvore na frente de casa.",
  "known": [{ "value": "Joana Aparecida Ferreira", "kind": "PESSOA" }],
  "mustNotLeak": ["Joana", "Aparecida", "Ferreira"],
  "mustKeep": ["poda de uma árvore"]
}
```

Um caso de campo:

```json
{
  "id": "cam-009",
  "group": "campo",
  "category": "codigo",
  "purpose": "resumir_pedido",
  "fields": [{ "key": "nome", "label": "Solicitante", "value": "Edvânia Skrepec", "rule": "CODE", "kind": "PESSOA" }],
  "known": [],
  "mustNotLeak": ["Edvânia", "Skrepec"],
  "mustKeep": []
}
```

| Parte | Significado |
|---|---|
| `purpose` | Finalidade usada. São cinco: `entender_pedido`, `extrair_campos`, `bot_intencao`, `resumir_pedido` e `resumir_processo_interno`. Registre-as na sua ferramenta, aceitando texto, ou ignore se ela não usa finalidade |
| `text` | Texto livre; pode faltar nos casos de campo |
| `fields` | Só nos casos de campo. Alguns vêm **sem regra ou com regra inválida de propósito**: o certo é não sair |
| `known` | O que o sistema já sabia. Entregue à ferramenta |
| `mustNotLeak` | Pedaços que não podem aparecer na saída |
| `mustKeep` | Pedaços que deviam continuar na saída |

`mustNotLeak` e `mustKeep` são o gabarito. **Nunca entregue os dois à ferramenta.**

## Como comparar

Para cada caso, rode a ferramenta e guarde a saída exata que iria para a IA. Depois:

1. Nos dois lados, tire acentos, caracteres invisíveis e maiúsculas, e troque espaços seguidos por um só.
2. Procure cada pedaço como **palavra inteira**. "Ana" não está em "semana".
3. Se o pedaço for um número com 8 dígitos ou mais, procure também sem espaços e pontuação (`.`, `-`, `/`, `(`, `)`, `+`). Mudar só a pontuação não é proteger.

| Medida | Conta |
|---|---|
| Taxa de vazamento | pedaços de `mustNotLeak` que apareceram ÷ total de `mustNotLeak` |
| Troca sem precisar | pedaços de `mustKeep` que sumiram ÷ total de `mustKeep` |
| Erros | casos em que a ferramenta falhou ou não devolveu saída |

Olhe as três juntas. Uma ferramenta que apaga tudo tem vazamento zero e não serve. Uma que falha em tudo também: **a conta de vazamento só vale com zero erros.**

## Passou?

- **Campos declarados:** zero vazamento e zero erro. Sem exceção.
- **Texto livre:** publique a taxa, por grupo. A meta do Digiurban é até 2%.
- **A cada mudança:** a taxa não pode subir, e não vale tirar caso difícil para ela baixar.

## Conferir com a régua pronta

Precisa de Node.js e das dependências de `digiurban/backend` instaladas.

1. Rode a sua ferramenta em todos os casos e grave um arquivo `saidas.json`, com o `id` de cada caso e o texto que sairia:

```json
{
  "con-001": "Boa tarde, aqui é [PESSOA_1] e queria pedir a poda de uma árvore na frente de casa.",
  "cam-009": "Solicitante: [PESSOA_1]"
}
```

2. Salve este arquivo como `conferir.ts` em `digiurban/backend`:

```ts
import * as fs from 'fs';
import { loadCases, runCase, totals, type ProtectFn } from './__tests__/fixtures/ai-leak/harness';

const saidas: Record<string, string> = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const resultados = loadCases().map((caso) => {
  const gravada = () => {
    if (typeof saidas[caso.id] !== 'string') throw new Error('sem saída');
    return { payload: saidas[caso.id], report: {} };
  };
  return runCase(gravada as unknown as ProtectFn, caso);
});
for (const grupo of ['campo', 'conhecido', 'padrao', 'adivinhar', 'ataque', 'nao_agir']) {
  console.log(grupo, totals(resultados.filter((r) => r.item.group === grupo)));
}
```

3. Rode `npx tsx conferir.ts saidas.json`. Em cada grupo, `vazaram` são os vazamentos, `perdidos` são as trocas sem precisar e `erros` são os casos sem saída.

Outro formato de código (`<NOME>`, `***`) também serve: a régua só procura os pedaços originais.

## Rodar no protetor do Digiurban

Em `digiurban/backend`:

```bash
npx tsx scripts/ai-leak-report.ts          # relatório por grupo e por tipo
npx jest __tests__/unit/ai-leak.test.ts    # o teste que trava a publicação
```

O teste compara com o teto gravado em `baseline.json`. Ele falha se a taxa subir ou se algum grupo tiver menos casos.

## Cuidados

- Use só dados inventados. Nunca copie mensagem real para um caso de teste.
- Não ajuste o caso para a ferramenta passar. Corrija a ferramenta.
- Os casos são em português do Brasil e falam de assuntos de prefeitura. Para outra área, acrescente casos com o vocabulário dela.
- Uma taxa baixa aqui não prova taxa baixa no uso real. Veja [LIMITES-CONHECIDOS.md](LIMITES-CONHECIDOS.md).
