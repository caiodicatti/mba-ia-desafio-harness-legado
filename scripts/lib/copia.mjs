// Funções compartilhadas por up.mjs e down.mjs.
// Só usa módulos do Node: roda igual no Linux e no macOS, sem lsof, ss, jq ou psql.
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fs.realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'))
export const STATE_DIR = path.join(ROOT, '.balcao')
export const STATE_FILE = path.join(STATE_DIR, 'state.json')
export const LOG_DIR = path.join(STATE_DIR, 'logs')
export const UPLOAD_DIR = path.join(STATE_DIR, 'uploads')
export const COMPOSE_FILE = path.join(ROOT, 'docker-compose.yml')

// Identidade da cópia: hash curto do caminho absoluto da worktree. Estável por diretório.
export const COPY_ID = createHash('sha1').update(ROOT).digest('hex').slice(0, 8)
export const COMPOSE_PROJECT = `balcao-${COPY_ID}`

export function log(msg) {
  process.stdout.write(`[balcao ${COPY_ID}] ${msg}\n`)
}

export function fail(msg) {
  process.stderr.write(`\n[balcao ${COPY_ID}] ERRO: ${msg}\n`)
  process.exit(1)
}

export function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return {}
  }
}

export function writeState(state) {
  fs.mkdirSync(STATE_DIR, { recursive: true })
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n')
}

// ---------- docker ----------

export function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', ...opts })
}

export function compose(args, env = {}, opts = {}) {
  return docker(['compose', '-f', COMPOSE_FILE, '-p', COMPOSE_PROJECT, ...args], {
    env: { ...process.env, ...env },
    ...opts,
  })
}

export function dockerAvailable() {
  const r = docker(['info', '--format', '{{.ServerVersion}}'])
  return r.status === 0
}

// Porta publicada hoje pelo container db desta cópia (ou null).
export function composeDbPort() {
  const r = compose(['port', 'db', '5432'])
  if (r.status !== 0) return null
  const m = /:(\d+)\s*$/.exec(r.stdout.trim().split('\n')[0] || '')
  return m ? Number(m[1]) : null
}

// Portas publicadas por qualquer container (para não escolher uma que o Docker já reservou).
export function dockerPublishedPorts() {
  const r = docker(['ps', '--format', '{{.Ports}}'])
  const ports = new Set()
  if (r.status !== 0) return ports
  for (const m of r.stdout.matchAll(/:(\d+)->/g)) ports.add(Number(m[1]))
  return ports
}

// ---------- portas ----------

function canListen(port, host) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', (err) => {
      // Família de endereço indisponível (ex.: sem IPv6) não quer dizer porta ocupada.
      resolve(err.code === 'EAFNOSUPPORT' || err.code === 'EADDRNOTAVAIL')
    })
    srv.listen({ port, host, exclusive: true }, () => srv.close(() => resolve(true)))
  })
}

export async function isPortFree(port, reserved = new Set()) {
  if (reserved.has(port)) return false
  for (const host of ['127.0.0.1', '0.0.0.0', '::']) {
    if (!(await canListen(port, host))) return false
  }
  return true
}

// Porta preferida derivada da identidade: cópias diferentes começam a procura em pontos diferentes.
export function preferredPort(base, span) {
  return base + (parseInt(COPY_ID.slice(0, 6), 16) % span)
}

export async function pickPort({ current, base, span, reserved }) {
  if (current && (await isPortFree(current, reserved))) return current
  const start = preferredPort(base, span)
  for (let i = 0; i < span; i++) {
    const port = base + ((start - base + i) % span)
    if (await isPortFree(port, reserved)) return port
  }
  fail(`nenhuma porta livre entre ${base} e ${base + span - 1}`)
}

// ---------- processos ----------

// Um PID só é tratado como desta cópia se a linha de comando dele contém o caminho da cópia
// (todo processo iniciado pelo up roda um binário de <cópia>/api ou <cópia>/web). Assim um PID
// reaproveitado por outro programa nunca é morto. Não usamos a hora de início: no WSL o `ps -o lstart`
// oscila 1 s entre leituras, e o comando lido logo após o spawn ainda é o do pai (antes do exec).
export function processCommand(pid) {
  const r = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
  if (r.status !== 0) return null
  return r.stdout.trim() || null
}

export function isOurs(pid) {
  const cmd = processCommand(pid)
  return cmd !== null && cmd.includes(ROOT + path.sep)
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

function groupAlive(pgid) {
  try {
    process.kill(-pgid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Encerra o grupo de processos inteiro (o processo iniciado e todos os filhos dele).
// Cada processo é iniciado com detached: true, então ele lidera o próprio grupo.
export async function stopProcess(name, info) {
  if (!info || !info.pid) return false
  const { pid } = info
  if (!groupAlive(pid)) return false
  if (isAlive(pid) && !isOurs(pid)) {
    log(`${name}: PID ${pid} agora pertence a outro programa; não vou mexer nele`)
    return false
  }
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    return false
  }
  for (let i = 0; i < 50 && groupAlive(pid); i++) await sleep(100)
  if (groupAlive(pid)) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // já saiu
    }
    for (let i = 0; i < 20 && groupAlive(pid); i++) await sleep(100)
  }
  log(`${name}: encerrado (grupo ${pid})`)
  return true
}

// Processos desta cópia que o estado não conhece (ex.: .balcao/state.json apagado, ou uma re-subida
// antiga que não conseguiu encerrar os anteriores). Reconhecidos pelo binário que rodam:
// <cópia>/api/node_modules/.bin/tsx ou <cópia>/web/node_modules/.bin/vite. Devolve os grupos (pgid).
export function strayGroups(knownPgids = []) {
  const r = spawnSync('ps', ['-eo', 'pid=,pgid=,command='], { encoding: 'utf8' })
  if (r.status !== 0) return []
  const markers = [path.join(ROOT, 'api', 'node_modules', '.bin', 'tsx') + ' ', path.join(ROOT, 'web', 'node_modules', '.bin', 'vite')]
  const groups = new Set()
  for (const line of r.stdout.split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    if (!m) continue
    const [, pid, pgid, cmd] = m
    if (Number(pid) === process.pid) continue
    if (markers.some((mk) => cmd.includes(mk) || cmd.endsWith(mk.trim())) && !knownPgids.includes(Number(pgid))) {
      groups.add(Number(pgid))
    }
  }
  return [...groups]
}

export async function stopStrays(knownPgids = []) {
  for (const pgid of strayGroups(knownPgids)) {
    log(`processo órfão desta cópia encontrado (grupo ${pgid}); encerrando`)
    await stopProcess('órfão', { pid: pgid })
  }
}

export function gitTopLevel() {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: ROOT, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}
