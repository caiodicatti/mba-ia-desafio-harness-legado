#!/usr/bin/env node
// Derruba tudo o que `npm run up` iniciou NESTA cópia: API, worker, front e o container do Postgres.
// Não toca em outras cópias nem em outros projetos. Rodar duas vezes não dá erro.
//   npm run down             -> para processos e remove o container (os dados do banco ficam no volume)
//   npm run down -- --purge  -> também apaga o volume do banco e a pasta .balcao (logs, anexos, estado)
import fs from 'node:fs'
import { COMPOSE_PROJECT, COPY_ID, STATE_DIR, compose, dockerAvailable, log, readState, stopProcess, stopStrays, writeState } from './lib/copia.mjs'

const purge = process.argv.includes('--purge')
const state = readState()

for (const name of ['web', 'worker', 'api']) {
  const stopped = await stopProcess(name, state.processes?.[name])
  if (!stopped) log(`${name}: nada rodando`)
}
await stopStrays()
if (fs.existsSync(STATE_DIR)) writeState({ ...state, processes: {} })

if (dockerAvailable()) {
  const args = ['down', '--remove-orphans']
  if (purge) args.push('--volumes')
  const r = compose(args, { BALCAO_DB_PORT: String(state.ports?.db || 5432) })
  if (r.status !== 0) {
    process.stderr.write(r.stderr)
    process.exitCode = 1
  } else {
    log(`container do projeto ${COMPOSE_PROJECT} removido${purge ? ' (volume apagado)' : ''}`)
  }
} else {
  log('Docker não responde: não consegui remover o container do Postgres desta cópia')
  process.exitCode = 1
}

if (purge) {
  fs.rmSync(STATE_DIR, { recursive: true, force: true })
  log('.balcao/ apagada')
}
log(`cópia ${COPY_ID} derrubada`)
