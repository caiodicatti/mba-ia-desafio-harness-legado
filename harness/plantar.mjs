#!/usr/bin/env node
// Planta violações (uma de cada vez), roda os gates, confere a lista final e desfaz tudo.
// Mesmo formato do kit-gates/, com dois extras: devdependencia= e anexar= (acrescenta o conteúdo de
// anexo.modelo ao fim de um arquivo versionado; desfeito com git checkout).
//
//   node harness/plantar.mjs <pasta-de-violacoes> [regra] [--gates "<comando>"]
//
// Cada violação é uma pasta com:
//   manifesto      regra=G4 | cita=arquivo-a.ts|arquivo-b.ts | dependencia=api pacote 1.0.0
//                  esperado=passa (caso negativo: os gates têm de passar e não citar o arquivo)
//                  devdependencia=web pacote 1.0.0 | anexar=AGENTS.md
//   arquivos/...   arquivos *.modelo copiados para o mesmo caminho relativo à raiz (sem .modelo)
//   anexo.modelo   conteúdo acrescentado ao arquivo de anexar=
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const gi = args.indexOf('--gates')
const GATES = gi === -1 ? 'npm run -s gates' : args[gi + 1]
const positional = gi === -1 ? args : args.filter((a, i) => i !== gi && i !== gi + 1)
const [dirArg, rule] = positional
if (!dirArg) {
  console.error('Uso: node harness/plantar.mjs <pasta-de-violacoes> [regra] [--gates "<comando>"]')
  process.exit(2)
}
const BASE = path.resolve(ROOT, dirArg)

const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' })
if (git('status', '--porcelain').stdout.trim()) {
  console.error('O repositório precisa estar com o git status limpo. Nada foi alterado.')
  console.error(git('status', '--porcelain').stdout)
  process.exit(2)
}

const field = (manifest, key) => {
  const m = new RegExp(`^${key}=(.*)$`, 'm').exec(manifest)
  return m ? m[1].trim() : ''
}

function listModels(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) listModels(p, out)
    else if (e.name.endsWith('.modelo')) out.push(p)
  }
  return out.sort()
}

const LOGS = fs.mkdtempSync(path.join(os.tmpdir(), 'balcao-plantar-'))
const violations = fs
  .readdirSync(BASE, { withFileTypes: true })
  .filter((e) => e.isDirectory() && fs.existsSync(path.join(BASE, e.name, 'manifesto')))
  .map((e) => path.join(BASE, e.name))
  .filter((d) => !rule || field(fs.readFileSync(path.join(d, 'manifesto'), 'utf8'), 'regra') === rule)
  .sort()

if (!violations.length) {
  console.error(`Nenhuma violação em ${dirArg}${rule ? ` para a regra ${rule}` : ''}.`)
  process.exit(2)
}

let created = []
let createdDirs = []
let touched = []
function undo() {
  for (const f of created) fs.rmSync(f, { force: true })
  for (const d of createdDirs.reverse()) {
    try {
      fs.rmdirSync(d)
    } catch {
      // não vazia ou já removida
    }
  }
  if (touched.length) git('checkout', '-q', '--', ...touched)
  created = []
  createdDirs = []
  touched = []
}
process.on('SIGINT', () => {
  undo()
  process.exit(130)
})

console.log(`Comando de gates: ${GATES}\nViolações: ${violations.length}\n`)
const summary = []
let i = 0
for (const vdir of violations) {
  i++
  const name = path.basename(vdir)
  const manifest = fs.readFileSync(path.join(vdir, 'manifesto'), 'utf8')
  const id = field(manifest, 'regra')
  const terms = field(manifest, 'cita').split('|').filter(Boolean)

  const models = listModels(path.join(vdir, 'arquivos'))
  const destOf = (model) => path.join(ROOT, path.relative(path.join(vdir, 'arquivos'), model).replace(/\.modelo$/, ''))
  const clash = models.map(destOf).find((d) => fs.existsSync(d))
  if (clash) {
    console.log(`[${i}/${violations.length}] ${name} ... PULADA (${path.relative(ROOT, clash)} já existe)`)
    summary.push('PULADA')
    continue
  }
  for (const model of models) {
    const dest = destOf(model)
    let d = path.dirname(dest)
    const newDirs = []
    while (!fs.existsSync(d)) {
      newDirs.unshift(d)
      d = path.dirname(d)
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    createdDirs.push(...newDirs)
    fs.copyFileSync(model, dest)
    created.push(dest)
  }
  for (const key of ['dependencia', 'devdependencia']) {
    const dep = field(manifest, key)
    if (!dep) continue
    const [proj, pkg, version] = dep.split(/\s+/)
    touched.push(`${proj}/package.json`)
    const section = key === 'dependencia' ? 'dependencies' : 'devDependencies'
    spawnSync('npm', ['pkg', 'set', `${section}.${pkg}=${version}`], { cwd: path.join(ROOT, proj) })
  }
  const target = field(manifest, 'anexar')
  if (target) {
    touched.push(target)
    fs.appendFileSync(path.join(ROOT, target), fs.readFileSync(path.join(vdir, 'anexo.modelo')))
  }

  const t0 = Date.now()
  const r = spawnSync('bash', ['-c', GATES], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const out = `${r.stdout || ''}${r.stderr || ''}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
  fs.writeFileSync(path.join(LOGS, `${name}.log`), out)
  undo()

  const lines = out.split('\n')
  const hasId = (l) => new RegExp(`(^|[^A-Za-z0-9_])${id}([^A-Za-z0-9_]|$)`).test(l)
  const withTerm = lines.filter((l) => terms.some((t) => l.includes(t)))
  let res
  if (field(manifest, 'esperado') === 'passa') {
    // Caso negativo: código legítimo que os gates NÃO podem acusar (protege contra falso positivo).
    res = r.status === 0 && !withTerm.length ? 'barrada' : 'FALSO POSITIVO'
    summary.push(res)
    console.log(`[${i}/${violations.length}] ${name} ... ${res === 'barrada' ? 'ok (não acusada)' : res} (código ${r.status})`)
    continue
  }
  if (r.status === 0) res = 'NÃO BARRADA'
  else if (withTerm.some(hasId)) res = 'barrada'
  else if (withTerm.length && lines.some(hasId)) res = 'fora do formato'
  else if (withTerm.length) res = 'sem o ID'
  else res = 'sem o arquivo'
  summary.push(res)
  console.log(`[${i}/${violations.length}] ${name} ... ${res} (${((Date.now() - t0) / 1000).toFixed(0)}s, código ${r.status})`)
  if (git('status', '--porcelain').stdout.trim()) console.log('    AVISO: o repositório não voltou limpo.')
}

console.log('\nResumo:')
for (const res of ['barrada', 'fora do formato', 'sem o ID', 'sem o arquivo', 'NÃO BARRADA', 'FALSO POSITIVO', 'PULADA']) {
  const n = summary.filter((s) => s === res).length
  if (n) console.log(`  ${res}: ${n}`)
}
console.log(`Logs: ${LOGS}`)
const ok = summary.every((s) => s === 'barrada') && !git('status', '--porcelain').stdout.trim()
console.log(ok ? 'Resultado: todas as violações foram barradas.' : 'Resultado: há violações que os gates não barraram.')
process.exit(ok ? 0 : 1)
