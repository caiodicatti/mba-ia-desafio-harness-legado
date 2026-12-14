# Balcão

Central de chamados. Clientes abrem chamados, uma IA faz a triagem (categoria e prioridade) em segundo plano, atendentes assumem, respondem e resolvem, e o admin acompanha as estatísticas.

- `api/`: API em Express + Prisma e o worker de triagem (processo separado).
- `web/`: front em React + Vite.
- `blackbox/`: testes caixa-preta da API (o contrato HTTP).
- `scripts/`, `harness/`, `.githooks/`: o harness (subida por cópia, gates, hook).

Para agentes, a porta de entrada é o [AGENTS.md](AGENTS.md).

## 1. Como rodar

**Pré-requisitos:** Linux ou macOS (no Windows, WSL), Node.js 22 ou superior, Docker com `docker compose` v2 e Git. Nada mais: sem psql, sem Postgres instalado e sem portas fixas.

| O quê | Comando (na raiz) |
|---|---|
| Subir tudo (Postgres, migrations, seed, API, worker, front) | `npm run up` |
| Derrubar o que a subida desta cópia iniciou | `npm run down` (ou `npm run down -- --purge` para apagar também banco, logs e anexos) |
| Rodar os gates | `npm run gates` |
| Blackbox contra esta cópia | `npm run blackbox` |

A partir de um clone limpo, `npm run up` é o único passo. Ele instala as dependências (`npm ci`, só quando o lockfile muda), escolhe portas livres, sobe um Postgres só desta cópia, roda `prisma generate`, as migrations e a seed, sobe API, worker e front em background e ativa o hook do Git. Pode rodar de novo sem derrubar: reaproveita portas e banco, reinicia os processos e não duplica nada. No fim, ele informa:

```
Balcão no ar (cópia 6d118b7d)
  API:     http://localhost:4815   (health: http://localhost:4815/api/health)
  Front:   http://localhost:5915   (proxy /api -> API desta cópia)
  Banco:   127.0.0.1:26115/balcao   (container do projeto balcao-6d118b7d)
  Anexos:  /caminho/da/copia/.balcao/uploads
  Logs:    /caminho/da/copia/.balcao/logs
```

As portas variam de cópia para cópia. Use as que a sua subida imprimiu.

Duas worktrees rodam juntas sem conflito:

```bash
git worktree add ../copia-b
cd ../copia-b && npm run up
```

A IA roda em modo fake por padrão (palavras-chave, sem chave nenhuma). Para usar a OpenAI, coloque `AI_MODE=openai` e `OPENAI_API_KEY=...` em `api/.env`: a subida mantém essas chaves.

## 2. Contas da seed

| Papel | E-mail | Senha |
|---|---|---|
| admin | `admin@balcao.dev` | `Admin@123` |
| atendente | `agente@balcao.dev` | `Agente@123` |
| cliente | `cliente@balcao.dev` | `Cliente@123` |

A seed roda em toda subida e é idempotente: só usa upsert, então não duplica nada e as senhas voltam a ser essas.

## 3. Gates

`npm run gates` roda todas as verificações em paralelo, sem parar na primeira falha. Termina com uma linha por violação, `<ID> <arquivo>` (dependência sem uso: `G10 api/package.json <nome>`), e sai com código diferente de 0 se algo falhar. Não precisa da stack no ar. Na `main`, passa.

| ID | Regra | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/` | `tsc --noEmit` de cada projeto |
| G2 | Lint sem erro e sem warning (sem uso, `any` explícito) | ESLint 10 + typescript-eslint, `--max-warnings 0`, comentários de configuração desligados |
| G3 | Testes unitários `api/src/**/*.test.ts` passam | Vitest |
| G4 | `api/src/http/` não importa `@prisma/client` nem `repositories/` | verificador AST próprio (`harness/gates/arquitetura.mjs`) |
| G5 | `process.env` só em `api/src/config/`, `import.meta.env` só em `web/src/config/` | verificador AST (sintaxe + tipos) |
| G6 | `services/` não importa express, multer nem `http/` (nem só tipo) | verificador AST |
| G7 | `openai` só em `api/src/integrations/` | verificador AST |
| G8 | `web/` não importa arquivos de `api/` (nem só tipo) | verificador AST |
| G9 | Nenhum import circular em `api/src` e `web/src` | verificador AST (grafo resolvido pelo TypeScript) |
| G10 | Nenhum arquivo, export (inclusive tipo) ou dependência sem uso | knip |
| **G11** | Nenhum endereço fixo (porta, localhost, 127.0.0.1, /tmp) em `api/src` e `web/src` fora de `config/` | verificador AST |
| **G12** | A documentação para agentes não mente: AGENTS.md com até 60 linhas, CLAUDE.md aponta para ele, todo caminho e comando citado (AGENTS.md, CLAUDE.md, `docs/`) existe | `harness/gates/docs.mjs` |
| **G13** | A seed só usa operações idempotentes (sem `create`/`createMany`) | verificador AST |

Comentários de supressão (`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`) em `api/src` e `web/src` são acusados (G2/G1). Nenhum arquivo dessas pastas fica fora de verificação. A única exceção é a que a própria regra define (`config/` na G5 e na G11, `integrations/` na G7).

**Exemplos de violação das regras próprias**, versionados em `harness/violacoes/`. Cada comando aplica o exemplo, roda os gates, confere a linha `<ID> <arquivo>` e desfaz tudo (precisa de `git status` limpo):

```bash
bash harness/violacoes/aplicar.sh G11   # URL com localhost:4000 num serviço, app.listen(4000) no http, /tmp no front
bash harness/violacoes/aplicar.sh G12   # AGENTS.md citando `npm run migrate` e api/src/controllers/
bash harness/violacoes/aplicar.sh G13   # seed com prisma.user.create e um seed extra com createMany
```

Para ver uma violação na mão, copie o `.modelo` para o caminho indicado (sem a extensão `.modelo`) e rode `npm run gates`.

**Calibração:** `bash kit-gates/verificar.sh . "npm run -s gates"` (kit oficial) e `npm run gates:bateria` (cerca de 50 variações próprias de G1 a G10: `import type`, `import { type X }`, `export * from`, `import x = require()`, `require()`, `await import()`, `typeof import()`, extensão `.js`/`.ts`, `index` implícito, subpaths de pacote, `process.env['X']`, `const { env } = process`, `globalThis.process.env`, apelidos, `import.meta['env']`...). Detalhes em [docs/gates.md](docs/gates.md).

**Hook:** `.githooks/pre-commit`, ativado pela subida (`core.hooksPath`). Roda explicitamente `tsc` da API e do front (G1) e `eslint --max-warnings 0` (G2), depois os outros gates, e bloqueia o commit se algo falhar.

## 4. Decisões

**Isolamento das cópias.** Cada worktree tem uma identidade (hash curto do caminho absoluto) e um estado em `.balcao/` (ignorado pelo Git): portas, PIDs, logs, anexos e hash dos lockfiles. Optei por **um Postgres por cópia** (`docker compose -p balcao-<id>`, porta livre, só em 127.0.0.1) em vez de uma base por cópia num Postgres compartilhado. Assim a derrubada de uma cópia (`docker compose -p balcao-<id> down`) não tem como afetar outra, e nenhuma cópia depende de um servidor que outra subiu. Portas são escolhidas livres (API 4100–4899, front 5200–5999, banco 25400–26199) e reaproveitadas na re-subida. Anexos vão para `<cópia>/.balcao/uploads`. O front fala com a API da própria cópia por um proxy do Vite (`/api`), o que também acaba com o CORS e com a diferença entre `localhost` e `127.0.0.1`. Cada processo sobe como líder do próprio grupo, e o down encerra o grupo inteiro (tsx watch e filhos, vite e esbuild), e só da cópia certa: o PID só é tratado como da cópia se a linha de comando contém o caminho dela. Detalhes em [docs/ambiente.md](docs/ambiente.md).

**Como as violações existentes foram corrigidas (sem esconder nada):**
- G4: as rotas chamam só serviços. `api/src/services/container.ts` monta os serviços com os repositórios reais, e health e stats ganharam serviço e repositório próprios.
- G6: erros de domínio em `api/src/domain/errors.ts`. `api/src/http/errors.ts` traduz para os mesmos status, códigos e corpos de antes (testado em `api/src/http/errors.test.ts`). O upload chega ao serviço como `UploadedFile` de domínio, e a rota traduz do Multer.
- G5/G11: `api/src/config/env.ts` e `web/src/config/env.ts` são os únicos leitores de env e os únicos lugares com endereço padrão.
- G7: a sugestão de resposta saiu da rota e foi para um serviço que usa `api/src/integrations/ai-client.ts`. O modo openai continua compilando, com o texto de prompt unificado no da integração.
- G8: o front tem os próprios tipos do contrato HTTP.
- G9: `formatTicketRef` foi para o `notification-service`, o que quebrou o ciclo com o `ticket-service`.
- G10: removidos `utils/legacy-sla.ts`, exports mortos, `lodash` (API) e `axios` (front).
- G2: nenhum `any`. Os handlers usam os tipos do Express, e o usuário autenticado vem de `currentUser(req)`.
- Seed reescrita com upsert e chaves fixas.
- Intermitência da blackbox (`atendente vê chamados de todos...`): a causa era o relógio desta máquina (WSL2), que oscila cerca de 7 s para trás e para a frente, então `createdAt` não é monótono. A listagem passou a ordenar por uma coluna `seq` (serial, ordem de inserção, migration nova), que nunca aparece nas respostas. O contrato "mais recentes primeiro" fica garantido mesmo com o relógio voltando. Com o relógio normal, a ordem é idêntica à de antes.

**Documentação para agentes.** O CLAUDE.md antigo mentia: mandava rodar um script de migração que não existe, citava pastas que não existem (controllers, store), mandava usar `any`, mandava dar kill -9 em quem estivesse numa porta e recriar o banco do zero quando a seed falhasse. Ele virou um ponteiro para o `AGENTS.md`, um índice de até 60 linhas com progressive disclosure para `docs/` (ambiente, arquitetura, gates, incidentes). A regra G12 confere mecanicamente que todo comando e caminho citado existe. As instruções obsoletas (seis passos em três terminais, kill -9, `docker compose down -v` para "consertar" a seed) saíram do README e da documentação.

## 5. Registro de incidentes

Erros reais cometidos por agentes durante a instalação do harness, e a mudança no harness que impede cada um de se repetir: [docs/incidentes.md](docs/incidentes.md).
