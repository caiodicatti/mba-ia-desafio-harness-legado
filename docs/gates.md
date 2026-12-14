# Gates

`npm run gates` (= `node scripts/gates.mjs`) roda todas as verificações em paralelo, sem parar na primeira falha. Termina com a lista consolidada, uma linha por violação: `<ID> <arquivo relativo à raiz>`, com o nome da dependência ou do export quando houver (ex.: `G10 api/package.json left-pad`). Sai com código 1 se houver violação. Não precisa da stack no ar. Os logs de cada verificação ficam em `.balcao/gates/`.

Opções: `npm run gates -- --so G4,G9` roda só essas regras. `npm run gates -- --sem G1,G2` pula essas (o hook usa, porque roda G1 e G2 antes, à parte).

## Regras

| ID | Invariante | Ferramenta |
|---|---|---|
| G1 | Zero erro de tipo em `api/` e `web/` | `tsc --noEmit` de cada projeto (tsconfig cobre todo o `src`). `@ts-ignore`/`@ts-expect-error`/`@ts-nocheck` em `api/src` e `web/src` também viram G1. |
| G2 | Lint sem erro e sem warning (variável/import sem uso, `any` explícito) | ESLint 10 + typescript-eslint (`eslint.config.mjs`), `--max-warnings 0`, `noInlineConfig` (comentário `eslint-disable` não tem efeito e também vira G2). |
| G3 | Testes unitários `api/src/**/*.test.ts` passam | Vitest da API, com relatório JSON por arquivo. |
| G4 | `api/src/http/` não importa `@prisma/client` nem `api/src/repositories/` | `harness/gates/arquitetura.mjs` (AST do TypeScript) |
| G5 | `process.env` só em `api/src/config/`, `import.meta.env` só em `web/src/config/` | `harness/gates/arquitetura.mjs` (sintaxe + tipo: pega apelidos como `const p = process; p.env`) |
| G6 | `api/src/services/` não importa express, multer nem `api/src/http/`, inclusive só tipo | `harness/gates/arquitetura.mjs` (também pega o namespace global `Express.Multer.File`) |
| G7 | openai só em `api/src/integrations/` | `harness/gates/arquitetura.mjs` |
| G8 | nada em `web/` importa arquivos de `api/`, inclusive só tipo | `harness/gates/arquitetura.mjs` |
| G9 | nenhum import circular em `api/src` e `web/src` (imports só de tipo contam) | `harness/gates/arquitetura.mjs` (Tarjan sobre o grafo resolvido pelo TypeScript) |
| G10 | nenhum arquivo, export (inclusive tipo) ou dependência sem uso | knip 6 (`api/knip.json`, `web/knip.json`) |
| G11 | nenhum endereço fixo (porta, localhost, 127.0.0.1, 0.0.0.0, /tmp, URL com porta) em `api/src` e `web/src` fora de `config/` | `harness/gates/arquitetura.mjs` |
| G12 | a documentação para agentes não mente: AGENTS.md com até 60 linhas, CLAUDE.md aponta para ele, e todo caminho, link e comando (npm run, npm test, npx, node, bash) citado em AGENTS.md, CLAUDE.md e `docs/*.md` existe | `harness/gates/docs.mjs` |
| G13 | a seed (`api/prisma/*.ts`) só usa operações idempotentes: nada de `create`, `createMany`, `$executeRaw` nem `create` aninhado em `update`/`data` | `harness/gates/arquitetura.mjs` |

### Formas de import que o verificador reconhece

Todas contam, inclusive as só de tipo: `import`, `import type`, `import { type X }`, `export ... from`, `export * from`, `export type ... from`, `import x = require()`, `require()`, `await import()`, `typeof import('...')` em tipo, `/// <reference path|types>`, `vi.mock()`/`vi.importActual()`, `createRequire(...)('...')`. O caminho é resolvido pelo próprio TypeScript, com e sem extensão (.js ou .ts), com `index` implícito e com subpath de pacote (`express/lib/...`, `@prisma/client/runtime/...`, `openai/resources`). Se não resolver, vale o caminho cru.

### Como as ferramentas tratam import só de tipo

Isto foi testado, não suposto:
- `tsc` e o Vitest (esbuild) apagam imports só de tipo na saída. Uma regra que olhasse o JS gerado, ou o grafo de runtime, não veria `import type { Request } from 'express'`. Por isso as regras de camada olham a AST do fonte.
- O typescript-eslint `no-restricted-imports` tem `allowTypeImports`. O dependency-cruiser só vê imports de tipo com `tsPreCompilationDeps`. Preferimos um verificador próprio, testado contra cada forma (bateria abaixo), a confiar numa opção que, errada, desliga a regra em silêncio.
- O knip conta exports de tipo sem uso (`types`) por padrão, e `ignoreExportsUsedInFile` fica desligado.

## Calibração (faça sempre que mexer em config de gate)

1. `npm run gates` na `main` tem de passar.
2. Kit oficial: `bash kit-gates/verificar.sh . "npm run -s gates"`. Todas as violações têm de sair `barrada`.
3. Bateria própria, com cerca de 50 variações de G1 a G10 e casos negativos: `npm run gates:bateria`.
4. Exemplos das regras próprias: `bash harness/violacoes/aplicar.sh` (todas) ou `bash harness/violacoes/aplicar.sh G11`.

Os três executores exigem `git status` limpo: eles plantam arquivos, rodam os gates, conferem a linha `<ID> <arquivo>` e desfazem tudo. O formato das violações está descrito no topo de `harness/plantar.mjs`. Para cobrir uma forma nova de violar uma regra, crie uma pasta em `harness/testes-gates/` com `manifesto` e `arquivos/...modelo`. Um caso com `esperado=passa` é negativo: código legítimo que os gates não podem acusar.

## Regras próprias: motivação

- **G11, endereço fixo fora de config.** Foi o que impediu duas cópias de rodar juntas: porta 4000 em `api/src/main.ts`, CORS preso a `localhost:5173`, front chamando `localhost:4000` direto e anexos em `/tmp/balcao/uploads` compartilhado entre cópias. Os padrões continuam existindo, mas só em `api/src/config/env.ts` e `web/src/config/env.ts`, e a subida sempre passa os valores da cópia.
- **G12, a documentação para agentes não mente.** O CLAUDE.md antigo mandava rodar um script de migração que nunca existiu, citava pastas inexistentes (controllers, store) e pedia ações destrutivas. Um agente lê esse arquivo primeiro e acredita nele. Agora todo comando e caminho citado é conferido mecanicamente, e o AGENTS.md não passa de 60 linhas.
- **G13, seed idempotente.** A seed antiga usava `create` e quebrava na 2ª subida (P2002, e-mail único). A subida roda a seed sempre, então ela só pode usar upsert com chave fixa.

Exemplos versionados: `harness/violacoes/` (aplicados por `bash harness/violacoes/aplicar.sh G11`, `G12` ou `G13`).
