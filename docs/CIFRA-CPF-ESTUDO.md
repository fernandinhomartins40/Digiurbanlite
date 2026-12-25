# Estudo: cifrar o CPF

**Situação: só estudo. Nada foi implementado.** O CPF ficou fora da cifra de RG, nome da mãe e renda porque o sistema **procura** por ele o tempo todo, e texto cifrado não se procura.

## Resumo

- Dá para fazer com um **índice cego**: um código calculado a partir do CPF, que permite achar a pessoa sem guardar o número aberto.
- É um projeto bem maior que o dos outros campos: mexe em login, cadastro, buscas, regras de "não repetir", outros servidores e relatórios.
- **Recomendação:** não fazer antes do primeiro município. Primeiro ligar e acompanhar a cifra atual. Antes de cifrar, vale reduzir onde o CPF é copiado e mostrado.

## Como funcionaria

Cada cadastro teria duas colunas novas no lugar do CPF aberto:

| Coluna | Para quê |
|---|---|
| `cpfEnc` | O CPF cifrado, como o RG hoje. Serve para **mostrar**. |
| `cpfHash` | O índice cego: HMAC-SHA-256 do CPF, só com os números, usando uma chave secreta. Serve para **achar** e **não repetir**. |

O mesmo CPF gera sempre o mesmo código, então a comparação exata funciona.

**A chave secreta é indispensável.** Existem poucos CPFs possíveis: um código sem chave (SHA-256 puro) seria quebrado em minutos, testando todos. Ela precisa ser **diferente** da chave da cifra e nunca ficar no banco sem proteção.

**Limite:** quem tiver o banco e essa chave descobre todos os CPFs. O ganho é contra o vazamento só do banco ou de uma cópia dele.

## O que muda em cada parte

### Login
O cidadão entra com CPF ou e-mail. O sistema calcularia o código do CPF digitado e procuraria por ele. Para o cidadão, nada muda. A escolha entre municípios usa o mesmo código, por isso ele precisa ser **igual em todos os municípios**. O efeito é que se percebe que a mesma pessoa tem cadastro em dois, como já acontece hoje com o cadastro único.

### Busca do servidor
- **CPF completo:** funciona.
- **Parte do CPF:** deixa de funcionar. Hoje algumas telas acham com os primeiros números.
- **Saída possível:** exigir o CPF inteiro e, para parte, orientar a busca por nome. Um segundo código só com os 4 últimos números é possível, mas revela mais; só se fizer falta.
- Ordenar por CPF também acaba.

### Não repetir
As regras do banco passam para o código:

| Hoje | Passaria a ser |
|---|---|
| `citizens`: município + CPF | município + `cpfHash` |
| `people`: CPF único | `cpfHash` único |
| `users` (servidores): município + CPF | município + `cpfHash` |

Outras tabelas dos apps também têm regra de CPF único e entram no levantamento. Cuidados: tirar pontos e traços **antes** de calcular, senão o mesmo CPF vira dois; e resolver os CPFs gravados com formatos diferentes antes da troca.

### Outros servidores e integrações
- **Biometria** (`ultrazend-face-server`): acha a pessoa pelo CPF e lê o banco direto. Precisa da chave do código, ou passar a pedir isso ao backend. A segunda opção é melhor.
- **Mensagens e bot** (`ultrazend-messages-server`): lê o CPF direto do banco para mostrar mascarado. Deveria receber já mascarado do backend.
- **Registry:** usa o CPF como chave natural para juntar registros repetidos e tem índice de busca. Precisa do mesmo código.
- **Leitura de documentos:** compara o CPF da foto com o do cadastro. Basta abrir na hora.
- **Proteção da IA:** precisa do CPF aberto para retirá-lo do texto. Se não abrir, a IA não pode ser chamada.
- **Conferência pública de assinatura, certificados, documentos e exportações:** precisam do número aberto na hora de gerar.
- **Sistemas do governo:** exigem o CPF real no envio. O código só serve por dentro.

### Cópias
O CPF está em muito mais lugares que o RG: respostas dos pedidos, apps das secretarias (habitação, saúde, educação e outros têm coluna própria), convites de família, conversas, certificados e registros de auditoria. **Cifrar só o cadastro protege pouco enquanto essas cópias ficarem abertas.** O primeiro passo real é listar todas.

## Caminho sugerido

1. **Levantar** todo uso e toda cópia do CPF, como foi feito para o RG. É daqui que sai o tamanho do trabalho.
2. **Reduzir:** onde uma tabela guarda o CPF mas já tem o cidadão ligado, usar o cadastro.
3. **Padronizar** os CPFs gravados (só números) e resolver repetidos.
4. **Criar `cpfHash`** e preencher, com o CPF aberto ainda lá.
5. **Trocar as buscas**, uma a uma: login, cadastro, balcão, família, biometria, Registry. Comparar as duas respostas por um tempo.
6. **Trocar as regras de "não repetir"** para o código.
7. **Gravar `cpfEnc`** e ler dele.
8. **Apagar o CPF aberto** só depois de semanas sem diferença, com cópia do banco e volta ensaiada.

Até a etapa 7, dá para voltar atrás sem perder nada. **A etapa 8 é a que não tem volta fácil.**

## Riscos

| Risco | Resposta |
|---|---|
| Ninguém consegue entrar | Manter as duas formas até a etapa 8 e o login por e-mail |
| Perder a chave do código | Dá para recalcular a partir de `cpfEnc`, se a chave da cifra existir. Guardar as duas |
| Trocar a chave do código | Exige recalcular todos os cadastros. Guardar a versão da chave junto |
| Cadastro repetido por formato diferente | Um único ponto que limpa e calcula, com teste |
| Relatório ou consulta feita à mão no banco | Param de achar por CPF. Avisar antes |

## Decisões que cabem ao dono

1. A busca por parte do CPF pode acabar?
2. Os outros servidores passam a pedir ao backend, em vez de ler o banco?
3. As cópias nos apps das secretarias entram no projeto ou ficam para depois?

## Alternativa mais simples para agora

Criptografar o **disco** e as **cópias** do banco no servidor. Isso protege tudo, inclusive o CPF e as cópias nos pedidos, contra roubo de disco ou de cópia, sem mudar o sistema. Não protege contra quem entra no banco ligado.
