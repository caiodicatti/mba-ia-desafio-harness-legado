# Arquitetura e camadas

```
web/src  ──HTTP /api (proxy do Vite)──►  api/src/http  ──►  api/src/services  ──►  api/src/repositories  ──►  Postgres
                                                              │
                                                              └──►  api/src/integrations (IA fake/openai)
api/src/jobs/triage-worker.ts  ──►  repositories + integrations   (processo separado)
```

| Pasta | Papel | Pode importar | Não pode importar |
|---|---|---|---|
| `api/src/config/` | Única leitura de `process.env`. Padrões de porta, CORS e anexos. | zod | — |
| `api/src/domain/` | Tipos de domínio (`api/src/domain/ticket.ts`) e erros de regra (`api/src/domain/errors.ts`). | nada | — |
| `api/src/http/` | Express: app, rotas, middlewares, tradução de erro em status HTTP. | services, domain, config | `@prisma/client`, repositories (G4) |
| `api/src/services/` | Regras de negócio. `api/src/services/container.ts` monta os serviços com os repositórios reais. | domain, repositories, integrations, config | express, multer, http (G6) |
| `api/src/repositories/` | Acesso ao banco via Prisma. Devolvem tipos de domínio. | `@prisma/client`, domain, config | — |
| `api/src/integrations/` | Cliente de IA (fake por padrão, openai opcional). | openai, domain, config | — |
| `api/src/jobs/` | Worker de triagem (processo separado da API). | repositories, integrations, config | — |
| `web/src/config/` | Única leitura de `import.meta.env`. | — | — |
| `web/src/` | Front. Tipos do contrato HTTP próprios (`web/src/api/tickets.ts`). | — | qualquer arquivo de `api/` (G8) |

## Erros

Os serviços lançam erros de `api/src/domain/errors.ts` (`ValidationError`, `ForbiddenError`, `NotFoundError`...). Cada um tem o `code` que a API sempre devolveu no campo `error`. Só `api/src/http/errors.ts` sabe o status HTTP de cada código. Ele devolve sempre `{"error": code, "message": mensagem}`, como antes da refatoração. Para criar um erro novo: classe em `api/src/domain/errors.ts`, status no mapa do http e um caso em `api/src/http/errors.test.ts`.

## Upload

A rota (`api/src/http/routes/tickets.ts`) recebe o arquivo pelo Multer e o traduz para `UploadedFile` (`api/src/domain/ticket.ts`). O serviço (`api/src/services/attachment-service.ts`) valida e grava em `config.uploadDir`, que vem de `UPLOAD_DIR` (por cópia: `.balcao/uploads`).

## Ordem das listagens

Chamados e respostas são ordenados pela coluna `seq` (serial, ordem de inserção), que nunca aparece nas respostas: as rotas serializam campo a campo. O motivo está em [ambiente.md](ambiente.md#problemas-conhecidos-todos-reais).

## Testes unitários

Ficam ao lado do código (`api/src/**/*.test.ts`) e não usam banco. Os serviços recebem repositórios fakes pelo construtor (ou funções, em `api/src/services/stats-service.ts`). Nenhum teste importa `api/src/services/container.ts`, porque ele cria o Prisma. Rode com `cd api && npm test`. Os gates rodam o mesmo (G3).
