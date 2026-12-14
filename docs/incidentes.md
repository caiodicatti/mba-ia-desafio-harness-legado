# Registro de incidentes

Cada entrada é um erro real cometido por um agente durante a instalação do harness. Para cada uma: o que aconteceu, qual mudança no harness impede a repetição e o commit dessa mudança (`git show --stat <hash>`).

## 1. A re-subida deixou API, worker e front em dobro

- **O que aconteceu:** na primeira versão do `npm run up`, a segunda subida não encerrou os processos da primeira e subiu outros em portas novas (dois tsx, dois vite). O up guardava uma "assinatura" do PID logo depois do `spawn`, com `ps -o lstart,command`. Naquele instante o processo ainda não tinha feito o `exec` (o comando lido era o do pai), e no WSL o `lstart` oscila 1 s entre leituras. A assinatura nunca batia, e o up concluía que o PID "pertencia a outro programa".
- **Mudança no harness:** o PID só é reconhecido como da cópia se a linha de comando contém o caminho dela (`isOurs` em `scripts/lib/copia.mjs`). Além disso, `up` e `down` procuram processos órfãos da cópia pelo binário que rodam (`<cópia>/api/node_modules/.bin/tsx`, `<cópia>/web/node_modules/.bin/vite`) e encerram o grupo inteiro, mesmo sem `.balcao/state.json`. A validação "subir 3 vezes seguidas e contar processos" está em `docs/ambiente.md`.
- **Commit:** `fd48dcb`

## 2. A G11 acusou um falso positivo em código legítimo

- **O que aconteceu:** depois da refatoração, os gates acusaram `G11 api/src/http/errors.ts`. O verificador tratava como "porta fixa" qualquer número atribuído a um nome que *contivesse* "port", e `unsupported_type: 415` (o mapa de status HTTP) casava. Um gate que acusa código correto ensina o próximo agente a contornar a regra.
- **Mudança no harness:** só conta como porta um nome que *termina* em port (`port`, `apiPort`, `API_PORT`; não `unsupported_type`, `report` nem `transport`), e na expressão binária olha só o último segmento (`process.env.PORT`). O executor da bateria (`harness/plantar.mjs`) ganhou casos negativos (`esperado=passa`), e `harness/testes-gates/G11-z-negativo-nomes-parecidos-com-porta` garante que esses nomes nunca mais sejam acusados.
- **Commit:** `990faed`

## 3. A worktree de teste subiu com o código antigo

- **O que aconteceu:** para validar duas cópias, criei a worktree B (`git worktree add ../balcao-copia-b`) antes de commitar os scripts de subida. A worktree nasce do último commit, então a B não tinha `package.json` na raiz e `npm run up` falhou com um ENOENT confuso. Removi a worktree, commitei e rodei o mesmo `git worktree add` de novo. O Git reaproveitou o branch `balcao-copia-b` que tinha ficado da primeira tentativa, ainda apontando para o commit inicial, e a cópia B voltou a subir sem os scripts. Só percebi pelo `git worktree list`.
- **Mudança no harness:** o `npm run up` agora imprime o commit da cópia (e avisa quando há mudanças não commitadas, que uma worktree nova não herda). O AGENTS.md e o `docs/ambiente.md` dizem que a worktree nasce do último commit e que, para recriar uma, é preciso apagar o branch antigo (`git worktree remove` seguido de `git branch -D`).
- **Commit:** `3f0338a`

