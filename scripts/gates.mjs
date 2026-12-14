#!/usr/bin/env node
// Gates do Balcão: roda TODAS as verificações (em paralelo, sem parar na primeira falha) e termina
// com a lista consolidada, uma linha por violação: "<ID> <arquivo relativo à raiz> [nome]".
// Sai com código 1 se qualquer regra falhar. Não precisa da stack no ar.
//
//   npm run gates                 todas as regras
//   npm run gates -- --sem G1,G2  pula regras (usado pelo hook, que roda G1 e G2 antes, à parte)
//   npm run gates -- --so G4,G9   só essas regras
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, '.balcao', 'gates')
fs.mkdirSync(OUT, { recursive: true })
const rel = (p) => path.relative(ROOT, path.resolve(ROOT, p)).split(path.sep).join('/')
const bin = (dir, name) => path.join(ROOT, dir, 'node_modules', '.bin', name)

function argList(flag) {
  const i = process.argv.indexOf(flag)
  return i === -1 ? null : (process.argv[i + 1] || '').split(',').map((s) => s.trim().toUpperCase())
}
const only = argList('--so')
const skip = argList('--sem') || []

function run(cmd, args, cwd = ROOT) {
  return new Promise((resolve) => {
    if (!fs.existsSync(cmd) && cmd.includes(path.sep)) {
      resolve({ code: 127, out: `ferramenta não encontrada: ${rel(cmd)}. Rode \`npm run up\` (ou npm ci em api/, web/ e na raiz).` })
      return
    }
    const child = spawn(cmd, args, { cwd, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (out += d))
    child.on('error', (err) => resolve({ code: 127, out: String(err) }))
    child.on('close', (code) => resolve({ code, out }))
  })
}

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

// Cada verificação devolve { violations: [[ID, arquivo, extra?]], out }.
const CHECKS = [
  ...['api', 'web'].map((proj) => ({
    rules: ['G1'],
    name: `G1 tipos (${proj})`,
    async exec() {
      const r = await run(bin(proj, 'tsc'), ['--noEmit', '--pretty', 'false', '-p', `${proj}/tsconfig.json`])
      const v = []
      for (const line of r.out.split('\n')) {
        const m = /^(.+?)\(\d+,\d+\): error /.exec(line)
        if (m) v.push(['G1', rel(m[1])])
        else if (/error TS\d+/.test(line)) v.push(['G1', `${proj}/tsconfig.json`])
      }
      if (r.code !== 0 && !v.length) v.push(['G1', `${proj}/`, '(tsc falhou; veja o log)'])
      return { violations: v, out: r.out }
    },
  })),
  {
    rules: ['G2'],
    name: 'G2 lint (api, web)',
    async exec() {
      const json = path.join(OUT, 'eslint.json')
      fs.rmSync(json, { force: true })
      const r = await run(bin('.', 'eslint'), ['--max-warnings', '0', '--format', 'json', '--output-file', json, 'api', 'web'])
      const v = []
      let text = ''
      for (const f of readJson(json) || []) {
        for (const m of f.messages) {
          v.push(['G2', rel(f.filePath)])
          text += `${rel(f.filePath)}:${m.line || 0}:${m.column || 0} ${m.severity === 2 ? 'erro' : 'aviso'} ${m.message} (${m.ruleId || 'parse'})\n`
        }
      }
      if (r.code !== 0 && !v.length) v.push(['G2', 'eslint.config.mjs', '(eslint falhou; veja o log)'])
      return { violations: v, out: text || r.out }
    },
  },
  {
    rules: ['G3'],
    name: 'G3 testes unitários (api)',
    async exec() {
      const json = path.join(OUT, 'vitest.json')
      fs.rmSync(json, { force: true })
      const r = await run(bin('api', 'vitest'), ['run', '--reporter=default', '--reporter=json', `--outputFile.json=${json}`], path.join(ROOT, 'api'))
      const v = []
      const report = readJson(json)
      for (const t of report?.testResults || []) {
        if (t.status !== 'passed') v.push(['G3', rel(t.name)])
      }
      if (r.code !== 0 && !v.length) v.push(['G3', 'api/src/', '(vitest falhou; veja o log)'])
      return { violations: v, out: r.out }
    },
  },
  ...['api', 'web'].map((proj) => ({
    rules: ['G10'],
    name: `G10 código morto (${proj})`,
    async exec() {
      const r = await run(bin('.', 'knip'), ['--directory', proj, '--reporter', 'json', '--no-progress', '--no-config-hints'])
      const v = []
      let data = null
      try {
        data = JSON.parse(r.out.slice(r.out.indexOf('{')))
      } catch {
        data = null
      }
      if (!data) {
        v.push(['G10', `${proj}/knip.json`, '(knip falhou; veja o log)'])
        return { violations: v, out: r.out }
      }
      let text = ''
      for (const issue of data.issues || []) {
        const file = `${proj}/${issue.file}`
        for (const [kind, items] of Object.entries(issue)) {
          if (!Array.isArray(items)) continue
          for (const item of items) {
            const names = Array.isArray(item) ? item.map((i) => i.name) : [item.name]
            const name = names.join(',')
            if (kind === 'files') v.push(['G10', file])
            else if (/dependencies|unlisted|binaries|unresolved|catalog/i.test(kind)) v.push(['G10', file, name])
            else v.push(['G10', file, name])
            text += `${kind}: ${file} ${kind === 'files' ? '' : name}\n`
          }
        }
      }
      return { violations: v, out: text || r.out }
    },
  })),
  {
    rules: ['G12'],
    name: 'G12 documentação para agentes',
    async exec() {
      const r = await run(process.execPath, [path.join(ROOT, 'harness', 'gates', 'docs.mjs')])
      const v = []
      let text = ''
      for (const line of r.out.split('\n')) {
        if (!line.startsWith('{')) continue
        const item = JSON.parse(line)
        v.push([item.rule, item.file])
        text += `${item.rule} ${item.file}: ${item.detail}\n`
      }
      if (r.code !== 0 && !v.length) v.push(['G12', 'AGENTS.md', '(verificador falhou; veja o log)'])
      return { violations: v, out: text || r.out }
    },
  },
  {
    rules: ['G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G11', 'G13', 'G1', 'G2'],
    name: 'G4-G9, G11, G13 arquitetura (AST)',
    async exec() {
      const r = await run(process.execPath, [path.join(ROOT, 'harness', 'gates', 'arquitetura.mjs')])
      const v = []
      let text = ''
      for (const line of r.out.split('\n')) {
        if (!line.startsWith('{')) continue
        const item = JSON.parse(line)
        v.push([item.rule, item.file])
        text += `${item.rule} ${item.file}: ${item.detail}\n`
      }
      if (r.code !== 0 && !v.length) v.push(['G4', 'harness/gates/arquitetura.mjs', '(verificador falhou; veja o log)'])
      return { violations: v, out: text || r.out }
    },
  },
]

// --sem pula uma verificação só quando todas as regras dela estão puladas. O verificador de
// arquitetura também acusa supressões como G1/G2, e essas linhas continuam valendo no hook.
const selected = CHECKS.filter((c) => !c.rules.every((id) => skip.includes(id)) && (!only || c.rules.some((id) => only.includes(id))))

const started = Date.now()
const results = await Promise.all(
  selected.map(async (c) => {
    const t0 = Date.now()
    const res = await c.exec()
    if (only) res.violations = res.violations.filter(([id]) => only.includes(id))
    const logFile = path.join(OUT, `${c.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.log`)
    fs.writeFileSync(logFile, res.out)
    return { ...c, ...res, ms: Date.now() - t0, logFile }
  }),
)

const lines = []
for (const r of results) {
  const ok = r.violations.length === 0
  process.stdout.write(`${ok ? 'ok    ' : 'FALHOU'} ${r.name} (${(r.ms / 1000).toFixed(1)}s)\n`)
  if (!ok) {
    const detail = r.out.trim().split('\n').slice(0, 30)
    for (const d of detail) process.stdout.write(`         ${d}\n`)
    process.stdout.write(`         log: ${rel(r.logFile)}\n`)
  }
  for (const [id, file, extra] of r.violations) lines.push(`${id} ${file}${extra ? ` ${extra}` : ''}`)
}

const unique = [...new Set(lines)].sort((a, b) => {
  const n = (s) => Number(s.slice(1, s.indexOf(' ')))
  return n(a) - n(b) || a.localeCompare(b)
})
process.stdout.write(`\nGates: ${selected.length} verificações em ${((Date.now() - started) / 1000).toFixed(1)}s\n`)
if (unique.length) {
  process.stdout.write(`\nViolações (${unique.length}):\n${unique.join('\n')}\n`)
  process.exit(1)
}
process.stdout.write('Nenhuma violação.\n')
