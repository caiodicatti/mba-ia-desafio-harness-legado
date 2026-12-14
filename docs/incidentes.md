# Registro de incidentes

Cada entrada é um erro real cometido por um agente durante a instalação do harness. Para cada uma: o que aconteceu, qual mudança no harness impede a repetição e o commit dessa mudança (`git show --stat <hash>`).

## 1. A re-subida deixou API, worker e front em dobro

- **O que aconteceu:** na primeira versão do `npm run up`, a segunda subida não encerrou os processos da primeira e subiu outros em portas novas (dois tsx, dois vite). O up guardava uma "assinatura" do PID logo depois do `spawn`, com `ps -o lstart,command`. Naquele instante o processo ainda não tinha feito o `exec` (o comando lido era o do pai), e no WSL o `lstart` oscila 1 s entre leituras. A assinatura nunca batia, e o up concluía que o PID "pertencia a outro programa".
- **Mudança no harness:** o PID só é reconhecido como da cópia se a linha de comando contém o caminho dela (`isOurs` em `scripts/lib/copia.mjs`). Além disso, `up` e `down` procuram processos órfãos da cópia pelo binário que rodam (`<cópia>/api/node_modules/.bin/tsx`, `<cópia>/web/node_modules/.bin/vite`) e encerram o grupo inteiro, mesmo sem `.balcao/state.json`. A validação "subir 3 vezes seguidas e contar processos" está em `docs/ambiente.md`.
- **Commit:** `fd48dcb`

