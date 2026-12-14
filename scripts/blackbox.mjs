#!/usr/bin/env node
// Roda a suíte caixa-preta (blackbox/) contra a API DESTA cópia (precisa do `npm run up` antes).
// Outro endereço: API_URL=http://localhost:4123 npm run blackbox
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, fail, readState } from './lib/copia.mjs'

const state = readState()
const apiUrl = process.env.API_URL || (state.ports?.api ? `http://localhost:${state.ports.api}` : null)
if (!apiUrl) fail('nenhuma API desta cópia registrada em .balcao/state.json. Rode `npm run up` antes.')

const dir = path.join(ROOT, 'blackbox')
if (!fs.existsSync(path.join(dir, 'node_modules'))) {
  const r = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' })
  if (r.status !== 0) fail('npm ci em blackbox/ falhou')
}
console.log(`blackbox contra ${apiUrl}`)
const r = spawnSync('npm', ['test', '--', ...process.argv.slice(2)], {
  cwd: dir,
  stdio: 'inherit',
  env: { ...process.env, API_URL: apiUrl },
})
process.exit(r.status ?? 1)
