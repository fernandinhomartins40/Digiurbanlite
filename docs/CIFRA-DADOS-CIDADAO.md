# Cifra de RG, nome da mãe e renda: passo a passo

Guarda três dados do cadastro do cidadão embaralhados no banco: **RG, nome da mãe e renda da família**. Nas telas, nada muda. Quem copiar o banco sem a chave não lê esses dados.

**Vem desligada. Quem liga é o dono**, em Super-admin › Privacidade › "Proteção de RG, nome da mãe e renda".

> ## ⚠️ Leia antes de ligar
>
> **1. Voltar a versão do sistema.** Depois de ligar, o sistema só pode voltar para uma versão que já leia os dois formatos (dezembro de 2026 em diante). Uma versão mais antiga mostraria textos como `f1:Xk9...` no lugar do RG, poderia gravá-los por cima do dado certo e rebaixaria cadastros Prata e Ouro.
> Se precisar mesmo de uma versão mais antiga: **primeiro desfaça a proteção** (seção "Voltar atrás"), confira que ficou zero e só então troque a versão.
>
> **2. O `JWT_SECRET` é parte da chave.** A chave da cifra fica no banco (tabela `platform_secrets`), trancada com o `JWT_SECRET` do servidor. **Se ele for trocado ou perdido, RG, nome da mãe, renda e as fichas do cidadão não abrem mais. Não há como recuperar.** Não o troque sem seguir a seção "Trocar o `JWT_SECRET`".
>
> **3. Banco e `JWT_SECRET` andam juntos, mas guardados em lugares diferentes.** Uma cópia do banco sem o `JWT_SECRET` da mesma época não serve para recuperar estes dados. E os dois no mesmo lugar deixam a cifra sem efeito.

## O que guardar antes de ligar

| O quê | Onde pegar | Onde guardar |
|---|---|---|
| Cópia completa do banco (`.dump`) | Super-admin › Backups, botão de gerar e baixar | Num lugar **diferente** do `JWT_SECRET` |
| `JWT_SECRET` do servidor | Peça ao responsável técnico: ele o copia do servidor direto para o cofre | Cofre de senhas, com a data |

O `JWT_SECRET` nunca vai por e-mail nem por mensagem. Ninguém precisa mudar nada no servidor para ligar a proteção: ela é toda pelo painel. Se o servidor estiver usando o `JWT_SECRET` padrão do sistema, que é público, **o painel se recusa a ligar**: é preciso trocá-lo antes.

## 1. Preparar

1. Atualize o sistema inteiro: backend **e** servidor de biometria (`ultrazend-face-server`). O de biometria antigo copiaria o RG cifrado para o lugar errado.
2. Faça a cópia completa do banco (Super-admin › Backups) e baixe o arquivo.
3. Confirme com o responsável técnico que o `JWT_SECRET` está no cofre, com a data.
4. Peça a ele para restaurar a cópia num banco de teste, com o `JWT_SECRET` **tirado do cofre**, e fazer ali os passos 2 a 4. É a única prova de que os dois itens guardados funcionam juntos.

## 2. Ligar para os cadastros novos

A **leitura** dos dois formatos já funciona sozinha: não tem botão.

1. Ligue **"1. Proteger o que for gravado de agora em diante"**. O sistema testa a chave antes; se ela não funcionar, a opção não liga.
2. Espere 1 minuto.
3. Entre com um cidadão de teste, altere a renda e salve. A tela deve mostrar o valor normal, e o número de "Protegidos" deve subir.
4. **Faça uma nova cópia do banco.** Se esta foi a primeira vez que a chave foi usada, a cópia anterior não a tem.
5. Use assim por alguns dias antes de continuar.

## 3. Converter os cadastros antigos

1. Ligue **"2. Proteger também os cadastros antigos"**.
2. A rotina trabalha a cada 5 minutos, até 10 mil cadastros por vez. Pode desligar no meio: ao religar, ela continua de onde parou.
3. Quem estiver usando o sistema não percebe. Se alguém alterar um cadastro no mesmo instante, vale a alteração da pessoa.
4. Terminou quando "Em texto comum" chegar a **zero**.

## 4. Conferir

1. Clique em **"Conferir se tudo abre"**. O resultado precisa ser "Todos os valores protegidos abrem".
2. Abra dois ou três cadastros antigos e veja RG, nome da mãe e renda.
3. Faça outra cópia do banco. As cópias **anteriores** ainda têm os dados em texto comum: guarde-as com cuidado e apague-as quando não precisar mais.

Se algum valor não abrir, **não apague nenhuma cópia do banco**. Na tela, o campo aparece vazio, e o sistema não deixa esse vazio apagar o que está guardado. A pessoa pode digitar o dado de novo. Se *nenhum* valor abrir, quase sempre o `JWT_SECRET` mudou: volte o anterior.

## 5. Voltar atrás

1. Faça uma cópia do banco e confira que o `JWT_SECRET` é o mesmo.
2. **Desligue a opção 1.** A opção 2 desliga junto.
3. **Espere 1 minuto**, para todos os processos perceberem.
4. Clique em **"Desfazer a proteção"**. A tela mostra o andamento em "Atualizar". Se o servidor reiniciar no meio, clique de novo: continua de onde parou.
5. Só termina quando "Protegidos" chegar a **zero**. Se sobrar algum, é valor que não abre: fica como está, para não se perder.
6. Só agora, se for o caso, volte para uma versão antiga.

Desligar a opção 1 **não** desfaz nada sozinho: o que já foi protegido continua protegido e legível.

## Se o sistema subir com o `JWT_SECRET` errado

Acontece ao restaurar o banco em outro servidor, ou se alguém trocar o segredo. O sistema **não cai e não estraga nada**:

- as telas abrem, com RG, nome da mãe e renda vazios;
- salvar o resto do cadastro funciona, e o vazio não apaga o que está guardado;
- digitar um valor novo nesses campos é recusado com um aviso, mesmo com a opção 1 desligada;
- "Conferir se tudo abre" e "Desfazer a proteção" respondem que a chave não abre;
- a conversão para, o assistente do cidadão segue sem IA e nenhuma chave nova é criada.

**O que fazer:** ponha de volta o `JWT_SECRET` certo e reinicie. Tudo volta a abrir.

## Trocar o `JWT_SECRET`

Só faça se for preciso (segredo vazou, ou é o padrão público). É trabalho do **responsável técnico**, com o sistema parado. Trocar direto no servidor, sem os passos abaixo, tranca de uma vez os dados desta página, as **fichas do cidadão**, os **certificados de assinatura**, as chaves de e-mail, mapas, IA e avisos do celular.

Há um programa que passa essas chaves para o segredo novo. Ele grava tudo ou nada, e rodar de novo não faz mal:

1. Faça a cópia do banco e guarde o segredo **antigo** e o novo (32 caracteres ou mais) no cofre.
2. Pare o sistema, o servidor de mensagens e o de biometria. O banco continua ligado.
3. Defina `JWT_SECRET_ANTIGO` e `JWT_SECRET_NOVO` só para este comando, rode a conferência e depois grave:
   ```bash
   docker compose -f docker-compose.vps.yml run --rm --no-deps -e JWT_SECRET_ANTIGO -e JWT_SECRET_NOVO digiurban node /app/backend/dist/scripts/trocar-jwt-secret.js
   docker compose -f docker-compose.vps.yml run --rm --no-deps -e JWT_SECRET_ANTIGO -e JWT_SECRET_NOVO digiurban node /app/backend/dist/scripts/trocar-jwt-secret.js --gravar
   ```
4. Troque o `JWT_SECRET` no servidor, igual nos três serviços, e suba tudo.
5. Clique em **"Conferir se tudo abre"**. Todos terão de entrar de novo no sistema.
6. As cópias do banco feitas antes continuam precisando do segredo **antigo**: não o apague do cofre enquanto elas existirem.

> **Limite: biometria facial.** As fotos e as senhas das câmeras são trancadas direto com o `JWT_SECRET` pelo servidor de biometria, e este programa **não** as converte. Com o segredo trocado, elas deixam de abrir. Se o município usa biometria, não troque o segredo antes de resolver isso.

## O que esta proteção NÃO cobre

O mesmo dado pode existir em outros lugares, em texto comum:

- o que o cidadão digitou nos **pedidos**, e os registros criados a partir deles;
- **conversas** com o assistente e com servidores;
- **documentos** gerados, assinados ou enviados (fotos e PDFs);
- **RG do servidor público**, que fica no cadastro do servidor;
- a **renda de cada familiar** (composição familiar) e a renda informada na inscrição da habitação;
- **cópias do banco** e **registros (logs)** feitos antes de ligar;
- o **CPF**, que tem estudo próprio: `docs/CIFRA-CPF-ESTUDO.md`.

Ela também não protege contra quem tem acesso ao servidor ligado, onde estão o banco e o `JWT_SECRET`, nem contra um servidor público com permissão de ver o cadastro. Não diga "todos os dados estão criptografados".

Com a proteção, **não dá para pesquisar nem ordenar** por RG, nome da mãe ou renda. Hoje nenhuma tela faz isso, e o sistema recusa se alguém tentar criar.

## RG repetido no cadastro único (decisão do dono)

A tabela `people` liga os cadastros da mesma pessoa e guardava uma cópia do RG que nenhuma tela usa. O sistema **parou de copiar**. As cópias antigas continuam lá e entram na conversão da etapa 3. Somem quando a pessoa exclui a conta, se nenhum outro cadastro usar aquele registro.

Para apagar todas de uma vez, **depois de uma cópia do banco**, o responsável técnico pode rodar. Não dá para desfazer:

```sql
UPDATE people SET rg = NULL WHERE rg IS NOT NULL;
```

O RG do cidadão e o do servidor continuam nos cadastros de cada um.

## Para quem programa

- **Ensaio completo**: `npm run smoke:cifra`, com `SMOKE_ADMIN_URL` de um PostgreSQL local e descartável (uns 4 minutos). Repete tudo o que este documento descreve: ligar, converter com queda no meio, cópia, restauração com o segredo certo e com outro, troca do segredo e volta. Rode antes de publicar qualquer mudança aqui.
- Código: `digiurban/backend/src/services/citizen-field-crypto/`. Chave: `services/citizen-cards/card-crypto.ts`, a mesma das fichas.
- A extensão do Prisma vem **antes** da de município em `lib/prisma.ts`. Trocar a ordem faz `findUnique` devolver texto cifrado.
- `new PrismaClient()` avulso e SQL direto **não** abrem nem cifram. Use `lib/prisma`.
- Gravar com `updateMany`, ou por dentro de outro model, é recusado com a opção ligada.
- Valor ilegível vem `undefined`; vazio de verdade vem `null`. Antes de gravar por cima, use `unreadableFields()`. Para isso há `keepUnreadable()`, que também recusa valor novo quando é a chave que não abre.
- Pedir UM registro citando o campo no `select` dá **erro** se ele não abrir: é o que impede a IA de seguir sem os valores a esconder. Tela que só mostra o dado usa `tolerateUnreadable()`; nunca no que vai para a IA.
- `GET /api/platform/privacy/field-cipher` traz `keyReadable`: `null` sem chave, `false` quando ela não abre com o `JWT_SECRET` atual.
