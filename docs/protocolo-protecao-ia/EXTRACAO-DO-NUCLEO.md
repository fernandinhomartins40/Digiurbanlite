# O que falta para o núcleo virar biblioteca

O núcleo fica em `digiurban/backend/src/services/ai-protection/core/`: 9 arquivos TypeScript, cerca de 1.800 linhas. As regras próprias do Digiurban ficam ao lado, em `ai-protection/digiurban/`.

## Dependências, conferidas em 25/12/2026

- **Nenhum pacote externo.** Todos os `import` apontam para arquivos da própria pasta.
- **Nenhum recurso do Node.js.** O núcleo compila sozinho, em modo estrito e sem os tipos do Node, e o resultado roda. Não usa rede, disco, variável de ambiente nem console.
- **Precisa de ES2020** ou mais novo (`matchAll`; com ES2019 não compila).
- Um teste do projeto falha se algum arquivo do núcleo importar algo de fora dele.

Navegador ainda não foi testado. E o lugar certo do protetor é o servidor: no navegador, a pessoa pode pular a etapa.

## O que falta

### Obrigatório antes de publicar

- [ ] **Decidir publicar e escolher a licença.** O repositório não tem arquivo de licença; sem ela, ninguém pode reutilizar. A licença precisa cobrir o código, os casos de teste, a lista de palavras e estes textos.
- [ ] **Fechar o teste de ataque** e corrigir o que ele achar.
- [ ] **Criar o pacote:** `package.json` próprio, `index.ts` do núcleo (hoje a porta de entrada, `ai-protection/index.ts`, mistura núcleo e Digiurban), compilação, tipos e número de versão.
- [ ] **Levar os testes junto.** `ai-protection.test.ts` e `ai-leak.test.ts` usam as finalidades do Digiurban. O pacote precisa de um conjunto próprio de finalidades de teste. A régua importa só os tipos do núcleo, por caminho relativo.
- [ ] **Limpar os comentários** que citam o plano interno do projeto.
- [ ] **Escolher nome e responsável**, com um canal reservado para avisar falhas de segurança.

### Necessário para servir a outros sistemas

- [ ] **Tipos de código abertos.** A lista é fixa, com 12 tipos brasileiros. Quem precisar de `PASSAPORTE` ou `CONTA` hoje usa `PROTOCOLO`.
- [ ] **Vocabulário por área.** Nomes, palavras comuns e termos de rua estão no código e puxam para prefeitura. Precisa aceitar listas extras.
- [ ] **Padrões por país e idioma.** Documentos, telefones e endereços são do Brasil. O dia das datas com hora segue o horário de Brasília.
- [ ] **Faixas configuráveis.** Idade, dinheiro e data têm degraus fixos, e a data recente sai com os dias exatos.
- [ ] **Um código por pessoa**, juntando "Joana Prado" e "Joana" quando for seguro.
- [ ] **Leitor da ficha em JSON**, com conferência do formato e aviso claro do que está errado. Hoje cada sistema faz a conversão.

### O que cada sistema ainda precisa ter

Estas partes existem no Digiurban fora do núcleo, ligadas ao banco e às regras dele. Podem virar exemplos, não código pronto:

| Parte | Onde está hoje |
|---|---|
| Ponto único que fala com a IA, com a segunda tentativa | `services/ai-gateway/gateway.ts` |
| Bloqueio de áreas e de assunto sensível | `ai-protection/digiurban/field-policy.ts` e `services/ai-gateway/guard.ts` |
| Regra automática a partir de um formulário | `ai-protection/digiurban/field-policy.ts` |
| Busca dos valores conhecidos no cadastro | `services/ai-gateway/known-people.ts` |
| Gravação e consulta dos recibos | `services/ai-receipts/` |

Quem usar só o núcleo e esquecer o bloqueio de assuntos terá uma proteção bem menor. A documentação do pacote precisa dizer isso logo no começo.

## Ordem sugerida

1. Resultado do ataque e correções.
2. Medida de qualidade com um modelo real, com autorização de gasto.
3. Pacote privado usado pelo próprio Digiurban, para provar a separação.
4. Tipos e vocabulário abertos.
5. Licença e publicação, se o dono decidir.
