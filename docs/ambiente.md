# Ambiente: subida, derrubada e isolamento entre cópias

## Comandos

| Comando | O que faz |
|---|---|
| `npm run up` | Sobe a cópia inteira e imprime API, front, banco e pasta de anexos. Pode repetir sem derrubar. |
| `npm run down` | Encerra API, worker e front desta cópia e remove o container do Postgres dela. O volume (dados) fica. |
| `npm run down -- --purge` | Igual, e também apaga o volume do banco e a pasta `.balcao/` (logs, anexos, estado). |
| `npm run blackbox` | Roda a suíte `blackbox/` contra a API desta cópia (lê a porta em `.balcao/state.json`). |

Pré-requisitos: Node.js 22 ou superior, Docker com `docker compose` v2 e Git. Nada mais no host (nem psql, nem lsof): a lógica está em Node (`scripts/up.mjs`, `scripts/down.mjs`, `scripts/lib/copia.mjs`).

## O que a subida faz, em ordem

1. Confere Node 22+, Docker no ar e `docker compose`. Falha com mensagem clara se faltar algo.
2. Calcula a identidade da cópia: os 8 primeiros caracteres do SHA-1 do caminho absoluto da worktree. É estável por diretório: a mesma pasta sempre gera o mesmo id, e duas worktrees nunca geram o mesmo.
3. Encerra os processos que a própria cópia tinha subido antes (pelo PID salvo e, por garantia, procurando processos cuja linha de comando roda `<cópia>/api/node_modules/.bin/tsx` ou `<cópia>/web/node_modules/.bin/vite`). Por isso re-subir nunca duplica processo.
4. Roda `npm ci` na raiz, em `api/` e em `web/` só quando `node_modules` não existe ou o hash de `package.json` + `package-lock.json` mudou (guardado em `.balcao/state.json`).
5. Escolhe portas livres: API na faixa 4100–4899, front na 5200–5999, Postgres na 25400–26199. A procura começa num ponto derivado do id, e a porta anterior da cópia é reaproveitada se continuar livre. Portas publicadas por qualquer container Docker contam como ocupadas.
6. Sobe o Postgres da cópia com `docker compose -p balcao-<id>`, publicado só em 127.0.0.1 na porta escolhida, e espera o healthcheck (`--wait`).
7. Escreve `api/.env` com os endereços da cópia (`DATABASE_URL`, `PORT`, `UPLOAD_DIR`, `CORS_ORIGIN`). As outras chaves que você colocar lá (ex.: `AI_MODE=openai`, `OPENAI_API_KEY`) são mantidas.
8. Roda `prisma generate`, `prisma migrate deploy` e a seed (idempotente, só com upsert).
9. Sobe API (`tsx watch src/main.ts`), worker (`tsx watch src/jobs/triage-worker.ts`) e front (Vite) em background. Cada um lidera o próprio grupo de processos, e o PID fica em `.balcao/state.json`. Os logs vão para `.balcao/logs/`.
10. Espera `GET /api/health` da API, o log do worker, a página do front e `GET /api/health` pelo proxy do front. Se algo não responder no prazo, mostra as últimas linhas do log certo.
11. Configura `git config core.hooksPath .githooks`, o que ativa o hook pre-commit.

## Isolamento entre cópias

| Recurso | Como fica separado |
|---|---|
| Portas | Escolhidas livres por cópia e guardadas em `.balcao/state.json`. |
| Banco | Um Postgres por cópia: projeto compose `balcao-<id>`, container `balcao-<id>-db-1`, volume `balcao-<id>_pgdata`. |
| Anexos | `<cópia>/.balcao/uploads`, caminho absoluto passado em `UPLOAD_DIR`. |
| Worker | Um por cópia, ligado ao banco da cópia. Por isso nunca tria chamado de outra. |
| Front → API | O Vite da cópia faz proxy de `/api` para a API da mesma cópia (`BALCAO_API_URL`, em `web/vite.config.ts`). O front chama sempre `/api` relativo, então não há CORS nem confusão entre `localhost` e `127.0.0.1`. |

Por que um Postgres por cópia, e não uma base por cópia num Postgres compartilhado: a derrubada fica trivial e segura (`docker compose -p balcao-<id> down` só enxerga os recursos daquela cópia). Nenhuma cópia depende de outra estar no ar, e não há um servidor compartilhado que alguém possa derrubar por engano. O custo é um container a mais por worktree, aceitável em desenvolvimento.

## Validação manual que o harness já passou

```bash
npm run up && npm run up       # a 2ª subida reaproveita portas e banco e não duplica processos
git worktree add ../copia-b
cd ../<copia-b> && npm run up  # portas, banco e anexos diferentes
npm run blackbox               # contra a cópia B
npm run down                   # derruba só a B; a A continua respondendo em /api/health
```

Conferir que não sobrou nada de uma cópia: `docker ps` não lista `balcao-<id>-db-1`, e nenhum processo roda `tsx`/`vite` a partir da pasta da cópia.

## Problemas conhecidos (todos reais)

- **A worktree nova sobe com código antigo (ou sem `package.json`)**: `git worktree add` cria a cópia a partir do último commit, sem as mudanças não commitadas. E, se um branch com o nome da pasta já existir (de uma tentativa anterior), o Git o reaproveita, mesmo que aponte para um commit velho. Commite antes, e para recriar rode `git worktree remove ../<pasta>` e `git branch -D <pasta>`. A subida imprime o commit da cópia e avisa quando há mudanças não commitadas.
- **"Docker não responde"**: o daemon (ou o Docker Desktop) está parado. Inicie e rode `npm run up` de novo.
- **A subida parou esperando a API ou o front**: a mensagem mostra as últimas linhas do log certo (`.balcao/logs/api.log`, `.balcao/logs/worker.log` ou `.balcao/logs/web.log`). Corrija e rode `npm run up` de novo. Ela reinicia os processos da cópia, não precisa derrubar.
- **Chamado parado em "Em triagem"**: veja `.balcao/logs/worker.log`. O `tsx watch` recarrega o worker quando o código muda, e um erro de sintaxe o deixa parado até você corrigir.
- **Prisma reclama de client desatualizado**: `npm run up` sempre roda `prisma generate`. Não dependa do postinstall do Prisma: o npm novo não roda scripts de pós-instalação fora do `allowScripts`.
- **`createdAt` fora de ordem**: nesta máquina (WSL2) o relógio oscila cerca de 7 s para trás e para a frente. Por isso a listagem de chamados e respostas usa a coluna `seq` (ordem de inserção) e não `createdAt`. Não volte a ordenar por data.
- **Integração (`cd api && npm run test:integration`)**: usa o banco `balcao_test` no Postgres da cópia (`DATABASE_URL_TEST` no `api/.env`). Crie-o uma vez com `docker compose -p balcao-<id> exec db psql -U balcao -c "CREATE DATABASE balcao_test"` (o `<id>` aparece na saída da subida). Nenhum gate cobra esses testes.
- **Nunca** mate processo pela porta (`kill -9` em quem estiver na 4000, por exemplo). A porta pode ser de outra cópia ou de outro projeto. Use `npm run down` na cópia certa.
