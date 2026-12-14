#!/usr/bin/env node
// G12: a documentação para agentes não mente.
// Confere AGENTS.md (no máximo 60 linhas), CLAUDE.md (aponta para o AGENTS.md) e docs/*.md (menos o
// registro de incidentes, que é histórico): todo link e todo caminho citado existe, e todo comando
// citado (npm run <script>, npm test, node/bash <arquivo>, npx <pacote>) existe na pasta em que roda.
// Caminhos ignorados pelo Git (ex.: .balcao/, criada pela subida) contam como existentes.
// Placeholders entre < > são ignorados. Saída: uma violação por linha, em JSON.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const MAX_AGENTS_LINES = 60
const violations = []
const report = (file, detail) => violations.push({ rule: 'G12', file, detail })

const docs = ['AGENTS.md', 'CLAUDE.md']
const docsDir = path.join(ROOT, 'docs')
if (fs.existsSync(docsDir)) {
  for (const f of fs.readdirSync(docsDir).sort()) if (f.endsWith('.md') && f !== 'incidentes.md') docs.push(`docs/${f}`)
}

const ignoredByGit = (p) => spawnSync('git', ['check-ignore', '-q', p], { cwd: ROOT }).status === 0
function exists(p) {
  const clean = p.replace(/[#?].*$/, '').replace(/\/+$/, '')
  if (!clean) return true
  if (fs.existsSync(path.join(ROOT, clean))) return true
  return ignoredByGit(clean)
}

function pkgJson(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

const PATH_EXT = /\.(md|ts|tsx|mts|mjs|js|json|sh|ya?ml|prisma|sql|css|html)$/

// Um token é tratado como caminho do repositório se começa por uma entrada que existe na raiz
// (api/, web/, docs/, scripts/...), por ./ ou ../, ou se termina numa extensão de arquivo.
// Assim `openai/resources` ou `express/lib/...` (subpath de pacote) não são confundidos com caminho.
const ROOT_ENTRIES = new Set(fs.readdirSync(ROOT))
function looksLikePath(token) {
  if (!token || /\s/.test(token) || token.includes('<') || token.includes('...') || /^[a-z]+:\/\//i.test(token)) return false
  if (token.startsWith('@') || token.startsWith('/') || token.startsWith('-')) return false
  const first = token.replace(/^\.\//, '').split('/')[0]
  return token.startsWith('../') || (token.includes('/') && ROOT_ENTRIES.has(first)) || PATH_EXT.test(token)
}

function checkPath(doc, token) {
  let p = token.replace(/^\.\//, '')
  if (p.includes('*')) {
    // glob: confere a parte fixa (ex.: api/src/**/*.test.ts -> api/src)
    p = p.split('*')[0].replace(/\/[^/]*$/, '')
  }
  if (!exists(p)) report(doc, `caminho citado não existe: ${token}`)
}

function checkCommand(doc, line) {
  let cwd = '.'
  for (const raw of line.split(/&&|\|\||;|\|/)) {
    const words = raw.trim().replace(/^\$\s*/, '').split(/\s+/).filter(Boolean)
    // Variáveis de ambiente no início (API_URL=... npm run blackbox)
    while (words.length && /^[A-Z_][A-Z0-9_]*=/.test(words[0])) words.shift()
    if (!words.length || words.some((w) => w.includes('<'))) continue
    const [cmd, ...rest] = words
    if (cmd === 'cd') {
      const target = path.join(cwd, rest[0] || '.')
      if (!exists(target)) report(doc, `cd para pasta que não existe: ${rest[0]}`)
      cwd = target
      continue
    }
    if (cmd === 'npm') {
      let dir = cwd
      const words2 = []
      for (let i = 0; i < rest.length; i++) {
        if (rest[i] === '--prefix' || rest[i] === '-C') dir = path.join(cwd, rest[++i] || '')
        else if (rest[i] === '--') break
        else if (!rest[i].startsWith('-')) words2.push(rest[i])
      }
      const [sub, name] = words2
      const pkg = pkgJson(dir)
      if (!pkg) {
        report(doc, `npm em pasta sem package.json: ${dir}`)
        continue
      }
      if (sub === 'run' || sub === 'run-script') {
        if (!name || !(pkg.scripts || {})[name]) report(doc, `script npm não existe em ${dir}/package.json: ${name}`)
      } else if (sub === 'test' || sub === 'start') {
        if (!(pkg.scripts || {})[sub]) report(doc, `script npm não existe em ${dir}/package.json: ${sub}`)
      }
      continue
    }
    if (cmd === 'npx') {
      const name = rest.find((a) => !a.startsWith('-'))
      const all = (d) => ({ ...(pkgJson(d)?.dependencies || {}), ...(pkgJson(d)?.devDependencies || {}) })
      const binDir = (d) => path.join(ROOT, d, 'node_modules', '.bin', name || '')
      if (name && !all(cwd)[name] && !all('.')[name] && !fs.existsSync(binDir(cwd))) report(doc, `npx de pacote que não está no projeto: ${name}`)
      continue
    }
    if (cmd === 'node' || cmd === 'bash' || cmd === 'sh') {
      const file = rest.find((a) => !a.startsWith('-'))
      if (file && !exists(path.join(cwd, file))) report(doc, `arquivo do comando não existe: ${file}`)
      continue
    }
    if (cmd.startsWith('./') && !exists(path.join(cwd, cmd))) report(doc, `script não existe: ${cmd}`)
  }
}

const COMMAND_START = /^(\$\s*)?([A-Z_][A-Z0-9_]*=\S+\s+)*(npm|npx|node|bash|sh|cd|\.\/)\b/

for (const doc of docs) {
  const full = path.join(ROOT, doc)
  if (!fs.existsSync(full)) {
    report(doc, 'arquivo ausente')
    continue
  }
  const text = fs.readFileSync(full, 'utf8')
  const lines = text.split('\n')
  if (doc === 'AGENTS.md' && lines.length - (text.endsWith('\n') ? 1 : 0) > MAX_AGENTS_LINES) {
    report(doc, `tem ${lines.length - 1} linhas (máximo ${MAX_AGENTS_LINES})`)
  }
  if (doc === 'CLAUDE.md' && !/AGENTS\.md/.test(text)) report(doc, 'não aponta para o AGENTS.md')

  // links markdown para arquivos locais
  for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1]
    if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue
    const resolved = path.relative(ROOT, path.join(path.dirname(full), target.replace(/[#?].*$/, '')))
    if (!exists(resolved)) report(doc, `link quebrado: ${target}`)
  }

  // blocos de código: cada linha é um comando
  let inFence = false
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) {
      const cmd = line.replace(/\s+#.*$/, '').trim()
      if (COMMAND_START.test(cmd)) checkCommand(doc, cmd)
      continue
    }
    // código inline
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      const code = m[1].trim()
      if (COMMAND_START.test(code)) checkCommand(doc, code)
      else if (looksLikePath(code)) checkPath(doc, code)
    }
  }
}

for (const v of violations) process.stdout.write(JSON.stringify(v) + '\n')
process.exit(violations.length ? 1 : 0)
