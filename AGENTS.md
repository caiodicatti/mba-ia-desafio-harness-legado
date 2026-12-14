# AGENTS.md: Balcão

Central de chamados: API Express + Prisma e worker de triagem em `api/`, front React + Vite em `web/`.
Este arquivo é o índice. O detalhe fica em `docs/`. Tudo o que está aqui é conferido pela regra G12.

## Ambiente (cada worktree é uma cópia isolada)
- Subir: `npm run up` (na raiz). Sobe Postgres próprio, migra, roda a seed, sobe API, worker e front.
  No fim imprime a URL da API, a do front, o banco e a pasta de anexos. Pode repetir sem derrubar.
- Derrubar: `npm run down`. Para apagar também banco, logs e anexos: `npm run down -- --purge`.
- Estado da cópia (portas, PIDs, logs, anexos): `.balcao/state.json`, `.balcao/logs/`, `.balcao/uploads/`.
- Não existe porta fixa: use as URLs que o `npm run up` imprimiu (ou `.balcao/state.json`).
- A config da API vem de `api/.env`, reescrito pela subida. Não edite os endereços dele à mão.
- Blackbox (contrato HTTP) contra esta cópia: `npm run blackbox`.
- Outra cópia: `git worktree add ../<pasta>` nasce do último commit (commite antes). Para recriar,
  remova a worktree e apague o branch antigo, senão o Git reaproveita o branch velho.
- Detalhe e problemas conhecidos: [docs/ambiente.md](docs/ambiente.md)

## Contas da seed
| Papel | E-mail | Senha |
|---|---|---|
| admin | admin@balcao.dev | Admin@123 |
| atendente | agente@balcao.dev | Agente@123 |
| cliente | cliente@balcao.dev | Cliente@123 |

## Gates
- `npm run gates`: roda tudo, sem parar na primeira falha, e termina com uma linha por violação
  no formato `<ID> <arquivo>`. Sai com código diferente de 0 se algo falhar. Não precisa da stack.
- O hook `.githooks/pre-commit` (ativado pela subida) roda tipo (G1), lint (G2) e os demais gates.
- Corrija o código. Supressão (eslint-disable, @ts-ignore, @ts-expect-error, @ts-nocheck) é acusada.
- Regras, ferramentas e calibração: [docs/gates.md](docs/gates.md)

## Regras de camada (resumo)
- G4: `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/`. Use `api/src/services/container.ts`.
- G5: `process.env` só em `api/src/config/`. `import.meta.env` só em `web/src/config/`.
- G6: `api/src/services/` não importa express, multer nem `api/src/http/`, nem só tipo.
  Erros de regra: `api/src/domain/errors.ts`. O status HTTP de cada um fica em `api/src/http/errors.ts`.
- G7: o pacote openai só em `api/src/integrations/`.
- G8: nada em `web/` importa arquivos de `api/`, nem só tipo. O front tem os próprios tipos.
- G9: nenhum import circular. G10: nenhum arquivo, export ou dependência sem uso.
- G11: nada de porta, localhost, 127.0.0.1 ou /tmp fora das pastas `config/`.
- G12: todo comando e caminho citado aqui e em `docs/` existe.
- G13: `api/prisma/seed.ts` só usa upsert com chave fixa (create duplica na 2ª subida).
- Camadas e fluxo de uma requisição: [docs/arquitetura.md](docs/arquitetura.md)

## Como trabalhar
1. `npm run up`
2. Altere o código. O teste unitário fica ao lado: `api/src/**/*.test.ts` (rode com `cd api && npm test`).
3. `npm run gates` e, se mexeu na API, `npm run blackbox`.
4. Commit. O hook bloqueia se algum gate falhar.
- A API HTTP não muda (rotas, corpos, status, códigos). A suíte `blackbox/` é o contrato.
- Erros que agentes já cometeram aqui: [docs/incidentes.md](docs/incidentes.md)
