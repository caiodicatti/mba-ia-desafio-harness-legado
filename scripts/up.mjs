#!/usr/bin/env node
// Sobe o Balcão inteiro desta cópia (worktree): Postgres próprio, API, worker e front.
// Pode rodar quantas vezes quiser: na re-subida, reaproveita portas e banco e reinicia os processos.
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  COMPOSE_PROJECT,
  COPY_ID,
  LOG_DIR,
  ROOT,
  STATE_DIR,
  UPLOAD_DIR,
  compose,
  composeDbPort,
  dockerAvailable,
  dockerPublishedPorts,
  fail,
  gitTopLevel,
  isAlive,
  log,
  pickPort,
  readState,
  stopProcess,
  stopStrays,
  writeState,
} from './lib/copia.mjs'

const API_DIR = path.join(ROOT, 'api')
const WEB_DIR = path.join(ROOT, 'web')
const LOCK = path.join(STATE_DIR, 'up.lock')

// ---------- 1. pré-requisitos ----------
const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor < 22) fail(`Node.js ${process.versions.node} encontrado; o Balcão precisa do Node 22 ou superior.`)
if (spawnSync('docker', ['--version']).status !== 0) fail('Docker não encontrado no PATH. Instale o Docker e tente de novo.')
if (!dockerAvailable()) fail('O Docker está instalado mas não responde. Inicie o Docker (daemon/Desktop) e rode de novo.')
if (spawnSync('docker', ['compose', 'version']).status !== 0) fail('O plugin "docker compose" (v2) não está disponível.')

fs.mkdirSync(LOG_DIR, { recursive: true })
fs.mkdirSync(UPLOAD_DIR, { recursive: true })

// Trava simples contra duas subidas simultâneas da MESMA cópia.
if (fs.existsSync(LOCK)) {
  const other = Number(fs.readFileSync(LOCK, 'utf8'))
  if (other && other !== process.pid && isAlive(other)) fail(`já existe uma subida desta cópia em andamento (PID ${other}).`)
}
fs.writeFileSync(LOCK, String(process.pid))
process.on('exit', () => fs.rmSync(LOCK, { force: true }))

log(`cópia ${ROOT}`)
const state = readState()

// ---------- 2. derruba processos antigos desta cópia (re-subida limpa) ----------
for (const name of ['web', 'worker', 'api']) {
  await stopProcess(name, state.processes?.[name])
}
// Também os que o estado não conhece: nunca deixa a mesma cópia com processos em dobro.
await stopStrays()
state.processes = {}
writeState({ ...state, id: COPY_ID, root: ROOT })

// ---------- 3. dependências (npm ci só quando precisa) ----------
function depsHash(dir) {
  const h = createHash('sha256')
  for (const f of ['package.json', 'package-lock.json']) {
    const p = path.join(dir, f)
    if (fs.existsSync(p)) h.update(fs.readFileSync(p))
  }
  return h.digest('hex')
}

function run(cmd, args, opts = {}) {
  const logFile = opts.logFile
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: opts.cwd || ROOT, env: opts.env || process.env })
  if (logFile) fs.writeFileSync(logFile, `$ ${cmd} ${args.join(' ')}\n${r.stdout || ''}${r.stderr || ''}`)
  if (r.status !== 0) {
    const out = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n').slice(-25).join('\n')
    fail(`${opts.what || cmd} falhou.\n${out}${logFile ? `\nLog completo: ${logFile}` : ''}`)
  }
  return r
}

state.deps = state.deps || {}
for (const [name, dir] of [
  ['raiz', ROOT],
  ['api', API_DIR],
  ['web', WEB_DIR],
]) {
  const hash = depsHash(dir)
  if (!fs.existsSync(path.join(dir, 'node_modules')) || state.deps[name] !== hash) {
    log(`instalando dependências de ${name} (npm ci)...`)
    run('npm', ['ci', '--no-audit', '--no-fund'], {
      cwd: dir,
      what: `npm ci em ${name}`,
      logFile: path.join(LOG_DIR, `npm-ci-${name}.log`),
    })
    state.deps[name] = hash
    writeState(state)
  } else {
    log(`dependências de ${name} em dia`)
  }
}

// ---------- 4. portas ----------
const reserved = dockerPublishedPorts()
const runningDbPort = composeDbPort()
if (runningDbPort) reserved.delete(runningDbPort)

state.ports = state.ports || {}
const apiPort = await pickPort({ current: state.ports.api, base: 4100, span: 800, reserved })
reserved.add(apiPort)
const webPort = await pickPort({ current: state.ports.web, base: 5200, span: 800, reserved })
reserved.add(webPort)

// ---------- 5. Postgres desta cópia ----------
let dbPort = runningDbPort
if (!dbPort) {
  for (let attempt = 0; attempt < 5 && !dbPort; attempt++) {
    const candidate = await pickPort({ current: attempt === 0 ? state.ports.db : null, base: 25400, span: 800, reserved })
    log(`subindo Postgres (projeto ${COMPOSE_PROJECT}, porta ${candidate})...`)
    const r = compose(['up', '-d', '--wait'], { BALCAO_DB_PORT: String(candidate) })
    if (r.status === 0) {
      dbPort = candidate
    } else if (/port is already allocated|address already in use|bind/i.test(r.stderr)) {
      log(`porta ${candidate} recusada pelo Docker; tentando outra`)
      reserved.add(candidate)
    } else {
      fail(`docker compose up falhou:\n${r.stderr.trim()}`)
    }
  }
  if (!dbPort) fail('não consegui publicar o Postgres em nenhuma porta')
} else {
  log(`Postgres já no ar (projeto ${COMPOSE_PROJECT}, porta ${dbPort})`)
  const r = compose(['up', '-d', '--wait'], { BALCAO_DB_PORT: String(dbPort) })
  if (r.status !== 0) fail(`docker compose up falhou:\n${r.stderr.trim()}`)
}

state.ports = { api: apiPort, web: webPort, db: dbPort }
state.composeProject = COMPOSE_PROJECT
writeState(state)

// ---------- 6. configuração da API (api/.env desta cópia) ----------
const DB_URL = `postgresql://balcao:balcao@127.0.0.1:${dbPort}/balcao`
const API_URL = `http://localhost:${apiPort}`
const WEB_URL = `http://localhost:${webPort}`

function readEnvFile(file) {
  const out = {}
  if (!fs.existsSync(file)) return out
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1')
  }
  return out
}

const envFile = path.join(API_DIR, '.env')
const managed = {
  DATABASE_URL: DB_URL,
  DATABASE_URL_TEST: `postgresql://balcao:balcao@127.0.0.1:${dbPort}/balcao_test`,
  PORT: String(apiPort),
  UPLOAD_DIR,
  CORS_ORIGIN: WEB_URL,
}
// Valores do usuário (ex.: AI_MODE, OPENAI_API_KEY) são mantidos; os endereços são sempre os desta cópia.
const apiEnv = { JWT_SECRET: 'dev-secret', AI_MODE: 'fake', OPENAI_API_KEY: '', TRIAGE_INTERVAL_MS: '2000', ...readEnvFile(envFile), ...managed }
fs.writeFileSync(
  envFile,
  '# Gerado por `npm run up` para esta cópia. Os endereços são reescritos a cada subida;\n' +
    '# as outras chaves (AI_MODE, OPENAI_API_KEY, ...) são mantidas.\n' +
    Object.entries(apiEnv)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n') +
    '\n',
)

// Ambiente limpo para os processos: nada herdado do shell sobrescreve os endereços da cópia.
const childEnv = { ...process.env, ...apiEnv, NODE_ENV: process.env.NODE_ENV || 'development', PRISMA_HIDE_UPDATE_MESSAGE: '1' }

// ---------- 7. Prisma: generate, migrate e seed ----------
const bin = (dir, name) => path.join(dir, 'node_modules', '.bin', name)
log('prisma generate...')
run(bin(API_DIR, 'prisma'), ['generate'], { cwd: API_DIR, env: childEnv, what: 'prisma generate', logFile: path.join(LOG_DIR, 'prisma-generate.log') })
log('prisma migrate deploy...')
run(bin(API_DIR, 'prisma'), ['migrate', 'deploy'], { cwd: API_DIR, env: childEnv, what: 'prisma migrate deploy', logFile: path.join(LOG_DIR, 'prisma-migrate.log') })
log('seed (idempotente)...')
run(bin(API_DIR, 'tsx'), ['prisma/seed.ts'], { cwd: API_DIR, env: childEnv, what: 'seed', logFile: path.join(LOG_DIR, 'seed.log') })

// ---------- 8. API, worker e front em background ----------
function start(name, cwd, cmd, args, env) {
  const logFile = path.join(LOG_DIR, `${name}.log`)
  const fd = fs.openSync(logFile, 'w')
  const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] })
  fs.closeSync(fd)
  child.unref()
  state.processes[name] = { pid: child.pid, log: logFile }
  writeState(state)
  return logFile
}

start('api', API_DIR, bin(API_DIR, 'tsx'), ['watch', 'src/main.ts'], childEnv)
start('worker', API_DIR, bin(API_DIR, 'tsx'), ['watch', 'src/jobs/triage-worker.ts'], childEnv)
start('web', WEB_DIR, bin(WEB_DIR, 'vite'), [], {
  ...process.env,
  BALCAO_WEB_PORT: String(webPort),
  BALCAO_API_URL: `http://127.0.0.1:${apiPort}`,
})

// ---------- 9. espera tudo responder ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function waitHttp(name, url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let last = ''
  while (Date.now() < deadline) {
    const proc = state.processes[name]
    if (proc && !isAlive(proc.pid)) break
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(3000) })
      if (res.ok) return
      last = `HTTP ${res.status}`
    } catch (err) {
      last = err.cause?.code || err.message
    }
    await sleep(500)
  }
  const proc = state.processes[name]
  const tail = proc && fs.existsSync(proc.log) ? fs.readFileSync(proc.log, 'utf8').trim().split('\n').slice(-20).join('\n') : ''
  fail(`${name} não respondeu em ${url} (${last || 'processo saiu'}).\nÚltimas linhas de ${proc?.log}:\n${tail}`)
}

async function waitLog(name, pattern, timeoutMs) {
  const proc = state.processes[name]
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fs.existsSync(proc.log) && pattern.test(fs.readFileSync(proc.log, 'utf8'))) return
    await sleep(300)
  }
  const tail = fs.existsSync(proc.log) ? fs.readFileSync(proc.log, 'utf8').trim().split('\n').slice(-20).join('\n') : ''
  fail(`${name} não iniciou (esperava "${pattern.source}").\nÚltimas linhas de ${proc.log}:\n${tail}`)
}

log('aguardando API, worker e front...')
await waitHttp('api', `http://127.0.0.1:${apiPort}/api/health`, 90_000)
await waitLog('worker', /worker de triagem rodando/, 60_000)
await waitHttp('web', `http://127.0.0.1:${webPort}/`, 90_000)
await waitHttp('web', `http://127.0.0.1:${webPort}/api/health`, 30_000)

// ---------- 10. hook do Git e commit da cópia ----------
let commitLine = ''
if (gitTopLevel()) {
  spawnSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT })
  const git = (...a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
  const dirty = git('status', '--porcelain') ? ' (com mudanças não commitadas: uma worktree nova NÃO as herda)' : ''
  commitLine = `  Commit:  ${git('rev-parse', '--abbrev-ref', 'HEAD')} @ ${git('log', '-1', '--format=%h %s')}${dirty}\n`
}

writeState(state)
const line = '-'.repeat(60)
process.stdout.write(`
${line}
Balcão no ar (cópia ${COPY_ID})
  API:     ${API_URL}   (health: ${API_URL}/api/health)
  Front:   ${WEB_URL}   (proxy /api -> API desta cópia)
  Banco:   127.0.0.1:${dbPort}/balcao   (container do projeto ${COMPOSE_PROJECT})
  Anexos:  ${UPLOAD_DIR}
  Logs:    ${LOG_DIR}
${commitLine}  Derrubar: npm run down
${line}
`)
