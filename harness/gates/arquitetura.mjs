#!/usr/bin/env node
// Verificador de arquitetura baseado na AST do TypeScript.
// Regras: G4, G5, G6, G7, G8, G9, G11, G13 e a proibição de comentários de supressão (G1/G2).
// Saída: uma violação por linha, em JSON ({ rule, file, detail }), para o scripts/gates.mjs consolidar.
//
// Todo import conta, inclusive os só de tipo: import / import type / import { type X } /
// export ... from / export * from / import x = require() / require() / import() /
// typeof import('...') em tipo / /// <reference> / vi.mock() / createRequire()().
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/')
const abs = (...p) => path.join(ROOT, ...p)
const inside = (file, dir) => file === dir || file.startsWith(dir + path.sep)

const CODE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const SKIP_DIRS = new Set(['node_modules', 'dist', '.balcao', 'coverage'])

const DIRS = {
  apiRoot: abs('api'),
  apiSrc: abs('api', 'src'),
  apiConfig: abs('api', 'src', 'config'),
  http: abs('api', 'src', 'http'),
  services: abs('api', 'src', 'services'),
  repositories: abs('api', 'src', 'repositories'),
  integrations: abs('api', 'src', 'integrations'),
  apiPrisma: abs('api', 'prisma'),
  webRoot: abs('web'),
  webSrc: abs('web', 'src'),
  webConfig: abs('web', 'src', 'config'),
}

const violations = []
const seen = new Set()
function report(rule, file, detail) {
  const key = `${rule}|${file}|${detail}`
  if (seen.has(key)) return
  seen.add(key)
  violations.push({ rule, file: rel(file), detail })
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else if (CODE_EXT.test(entry.name) && !entry.name.endsWith('.d.ts.map')) out.push(p)
  }
  return out
}

function loadProgram(projectDir, extraFiles) {
  const configPath = path.join(projectDir, 'tsconfig.json')
  const cfg = ts.readConfigFile(configPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(cfg.config || {}, ts.sys, projectDir)
  const options = { ...parsed.options, noEmit: true, allowJs: true, checkJs: false }
  const rootNames = [...new Set([...parsed.fileNames.map((f) => path.resolve(f)), ...extraFiles])]
  return { program: ts.createProgram({ rootNames, options }), options }
}

// ---------- coleta de imports ----------
function stringArg(node) {
  if (!node) return null
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text
  return null
}

const MOCK_CALLS = new Set(['mock', 'doMock', 'unmock', 'importActual', 'importMock', 'requireActual', 'requireMock', 'resolve'])

function collectImports(sf) {
  const found = []
  const add = (spec, node) => spec && found.push({ spec, node })
  for (const ref of sf.referencedFiles) add(ref.fileName, sf)
  for (const ref of sf.typeReferenceDirectives) add(ref.fileName, sf)

  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      add(stringArg(node.moduleSpecifier), node)
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      add(stringArg(node.moduleReference.expression), node)
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      add(stringArg(node.argument.literal), node)
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression
      const first = stringArg(node.arguments[0])
      if (callee.kind === ts.SyntaxKind.ImportKeyword) add(first, node)
      else if (ts.isIdentifier(callee) && callee.text === 'require') add(first, node)
      else if (ts.isPropertyAccessExpression(callee) && (callee.name.text === 'require' || MOCK_CALLS.has(callee.name.text))) add(first, node)
      else if (ts.isCallExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'createRequire') add(first, node)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

const isRelative = (s) => s === '.' || s === '..' || s.startsWith('./') || s.startsWith('../') || s.startsWith('/')

function packageName(spec) {
  const clean = spec.replace(/^node:/, '')
  const parts = clean.split('/')
  return clean.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

// Resolve um especificador: devolve { file } (arquivo do repositório ou de node_modules) e/ou { pkg }.
function resolveSpec(spec, fromFile, options) {
  const result = { pkg: null, file: null }
  if (!isRelative(spec)) result.pkg = packageName(spec)
  let resolved = null
  try {
    resolved = ts.resolveModuleName(spec, fromFile, options, ts.sys).resolvedModule
  } catch {
    resolved = null
  }
  if (resolved) result.file = path.resolve(resolved.resolvedFileName)
  else if (isRelative(spec)) result.file = path.resolve(path.dirname(fromFile), spec)
  // Caminho que entra em node_modules: o pacote é o que vem depois do último node_modules.
  if (result.file && result.file.includes(`${path.sep}node_modules${path.sep}`)) {
    const after = result.file.split(`${path.sep}node_modules${path.sep}`).pop().split(path.sep).join('/')
    const pkg = packageName(after)
    result.pkg = pkg.startsWith('@types/') ? pkg.slice('@types/'.length).replace('__', '/') : pkg
  }
  return result
}

// ---------- regras de import ----------
const PRISMA_PKGS = (p) => p === '@prisma/client' || p.startsWith('@prisma/') || p === '.prisma' || p === 'prisma'
const HTTP_PKGS = new Set(['express', 'multer', 'express-serve-static-core', 'body-parser'])
const typesBase = (p) => (p && p.startsWith('@types/') ? p.slice('@types/'.length) : p)

function checkImport(file, spec, target) {
  const pkg = typesBase(target.pkg)
  // G4: http/ não fala com Prisma nem com repositories/
  if (inside(file, DIRS.http)) {
    if (pkg && PRISMA_PKGS(pkg)) report('G4', file, `importa ${spec}`)
    if (target.file && inside(target.file, DIRS.repositories)) report('G4', file, `importa ${spec} (repositories/)`)
  }
  // G6: services/ não conhece Express, Multer nem http/
  if (inside(file, DIRS.services)) {
    if (pkg && HTTP_PKGS.has(pkg)) report('G6', file, `importa ${spec}`)
    if (target.file && inside(target.file, DIRS.http)) report('G6', file, `importa ${spec} (http/)`)
  }
  // G7: openai só em integrations/
  if (pkg === 'openai' && !inside(file, DIRS.integrations)) report('G7', file, `importa ${spec}`)
  // G8: nada em web/ importa arquivos de api/
  if (inside(file, DIRS.webRoot) && target.file && inside(target.file, DIRS.apiRoot)) report('G8', file, `importa ${spec} (api/)`)
}

// G6 também pega o namespace global Express (ex.: Express.Multer.File) usado sem import.
function leftmost(name) {
  while (ts.isQualifiedName(name)) name = name.left
  return name
}
function checkGlobalExpress(sf, file) {
  if (!inside(file, DIRS.services)) return
  const visit = (node) => {
    if (ts.isTypeReferenceNode(node) && ts.isQualifiedName(node.typeName) && leftmost(node.typeName).text === 'Express') {
      report('G6', file, 'usa o namespace global Express')
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

// ---------- G5: process.env e import.meta.env ----------
function isProcessExpr(node, checker) {
  if (ts.isParenthesizedExpression(node)) return isProcessExpr(node.expression, checker)
  if (ts.isIdentifier(node) && node.text === 'process') return true
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'process') return true
  if (ts.isElementAccessExpression(node) && stringArg(node.argumentExpression) === 'process') return true
  if (checker) {
    try {
      const sym = checker.getTypeAtLocation(node).getSymbol()
      if (sym && sym.getName() === 'Process') return true
    } catch {
      // sem tipo
    }
  }
  return false
}

function isImportMetaExpr(node, checker) {
  if (ts.isParenthesizedExpression(node)) return isImportMetaExpr(node.expression, checker)
  if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) return true
  if (checker) {
    try {
      const sym = checker.getTypeAtLocation(node).getSymbol()
      if (sym && sym.getName() === 'ImportMeta') return true
    } catch {
      // sem tipo
    }
  }
  return false
}

function envSource(node, checker) {
  if (isProcessExpr(node, checker)) return 'process.env'
  if (isImportMetaExpr(node, checker)) return 'import.meta.env'
  return null
}

function bindsEnv(pattern) {
  if (ts.isObjectBindingPattern(pattern)) {
    return pattern.elements.some((el) => {
      const key = el.propertyName || el.name
      return (ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === 'env'
    })
  }
  if (ts.isObjectLiteralExpression(pattern)) {
    return pattern.properties.some((p) => p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === 'env')
  }
  return false
}

function checkEnv(sf, file, checker) {
  const inApi = inside(file, DIRS.apiSrc) && !inside(file, DIRS.apiConfig)
  const inWeb = inside(file, DIRS.webSrc) && !inside(file, DIRS.webConfig)
  if (!inApi && !inWeb) return
  const hit = (what) => report('G5', file, `${what} fora de config/`)
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'env') {
      const src = envSource(node.expression, checker)
      if (src) hit(src)
    } else if (ts.isElementAccessExpression(node) && stringArg(node.argumentExpression) === 'env') {
      const src = envSource(node.expression, checker)
      if (src) hit(src)
    } else if (ts.isVariableDeclaration(node) && node.initializer && bindsEnv(node.name)) {
      const src = envSource(node.initializer, checker)
      if (src) hit(`${src} (desestruturado)`)
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && bindsEnv(node.left)) {
      const src = envSource(node.right, checker)
      if (src) hit(`${src} (desestruturado)`)
    } else if (ts.isImportDeclaration(node) && /^(node:)?process$/.test(stringArg(node.moduleSpecifier) || '')) {
      const named = node.importClause?.namedBindings
      if (named && ts.isNamedImports(named) && named.elements.some((e) => (e.propertyName || e.name).text === 'env')) hit('process.env (import { env })')
    } else if (ts.isCallExpression(node) && node.arguments.length >= 2) {
      // Reflect.get(process, 'env'), Object.getOwnPropertyDescriptor(import.meta, 'env')...
      const [obj, key] = node.arguments
      if (stringArg(key) === 'env') {
        const src = envSource(obj, checker)
        if (src) hit(src)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

// ---------- G11: endereço fixo fora de config/ ----------
const ADDRESS_PATTERNS = [
  [/\blocalhost\b/i, 'localhost'],
  [/\b127\.0\.0\.1\b/, '127.0.0.1'],
  [/\b0\.0\.0\.0\b/, '0.0.0.0'],
  [/\[::1?\]/, '[::1]'],
  [/(^|[^\w.])\/tmp(\/|$)/, '/tmp/'],
  [/^[a-z][a-z0-9+.-]*:\/\/[^/\s]*:\d{2,5}(\/|$)/i, 'URL com porta'],
]

function checkAddresses(sf, file) {
  const inApi = inside(file, DIRS.apiSrc) && !inside(file, DIRS.apiConfig)
  const inWeb = inside(file, DIRS.webSrc) && !inside(file, DIRS.webConfig)
  if (!inApi && !inWeb) return
  const visit = (node) => {
    let text = null
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) text = node.text
    else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) text = node.text
    else if (ts.isJsxText(node)) text = node.text
    if (text !== null) {
      for (const [re, label] of ADDRESS_PATTERNS) if (re.test(text)) report('G11', file, `endereço fixo (${label})`)
    }
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text)
      const parent = node.parent
      const portLike = value >= 1 && value <= 65535
      const nameOf = (n) => (n && (ts.isIdentifier(n) || ts.isStringLiteral(n)) ? n.text : '')
      // Nome de porta: port, PORT, apiPort, API_PORT, db-port. Não casa 'unsupported_type' nem 'report'.
      const isPortName = (name) => /(^|[_-])port$/i.test(name) || /[a-z0-9]Port$/.test(name)
      const lastSegment = (text) => text.split(/[.[\]'"\s]/).filter(Boolean).pop() || ''
      if (portLike && parent) {
        const isListenArg =
          ts.isCallExpression(parent) && ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === 'listen'
        const namedPort =
          ((ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) &&
            isPortName(nameOf(parent.name))) ||
          (ts.isBinaryExpression(parent) && isPortName(lastSegment(parent.left.getText(sf))))
        if (isListenArg || namedPort) report('G11', file, `porta fixa (${node.text})`)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

// ---------- G13: seed só com operações idempotentes ----------
const NON_IDEMPOTENT = new Set(['create', 'createMany', 'createManyAndReturn', '$executeRaw', '$executeRawUnsafe'])
function checkSeed(sf, file) {
  if (!inside(file, DIRS.apiPrisma)) return
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && NON_IDEMPOTENT.has(node.expression.name.text)) {
      report('G13', file, `seed chama ${node.expression.name.text}() (use upsert com chave fixa)`)
    }
    if (ts.isTaggedTemplateExpression(node) && ts.isPropertyAccessExpression(node.tag) && NON_IDEMPOTENT.has(node.tag.name.text)) {
      report('G13', file, `seed chama ${node.tag.name.text} (use upsert com chave fixa)`)
    }
    // create aninhado dentro de update/data roda a cada seed e duplica dados.
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && (node.name.text === 'create' || node.name.text === 'createMany')) {
      for (let p = node.parent; p; p = p.parent) {
        if (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && (p.name.text === 'update' || p.name.text === 'data')) {
          report('G13', file, `create aninhado em ${p.name.text} (duplica a cada seed)`)
          break
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}

// ---------- supressões: G1 (@ts-*) e G2 (eslint-disable) ----------
function checkSuppressions(sf, file) {
  if (!inside(file, DIRS.apiSrc) && !inside(file, DIRS.webSrc)) return
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, sf.languageVariant, sf.text)
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (kind !== ts.SyntaxKind.SingleLineCommentTrivia && kind !== ts.SyntaxKind.MultiLineCommentTrivia) continue
    const text = scanner.getTokenText()
    if (/@ts-(ignore|expect-error|nocheck)/.test(text)) report('G1', file, 'comentário de supressão @ts-*')
    if (/eslint-disable|eslint-enable|eslint\s+[a-z@]/i.test(text)) report('G2', file, 'comentário de supressão do eslint')
  }
}

// ---------- G9: ciclos ----------
function findCycles(graph) {
  let index = 0
  const stack = []
  const onStack = new Set()
  const idx = new Map()
  const low = new Map()
  const sccs = []
  const strong = (v) => {
    idx.set(v, index)
    low.set(v, index)
    index++
    stack.push(v)
    onStack.add(v)
    for (const w of graph.get(v) || []) {
      if (!graph.has(w)) continue
      if (!idx.has(w)) {
        strong(w)
        low.set(v, Math.min(low.get(v), low.get(w)))
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), idx.get(w)))
      }
    }
    if (low.get(v) === idx.get(v)) {
      const scc = []
      let w
      do {
        w = stack.pop()
        onStack.delete(w)
        scc.push(w)
      } while (w !== v)
      if (scc.length > 1 || (graph.get(v) || new Set()).has(v)) sccs.push(scc)
    }
  }
  for (const v of graph.keys()) if (!idx.has(v)) strong(v)
  return sccs
}

// ---------- execução ----------
const projects = [
  { dir: DIRS.apiRoot, src: DIRS.apiSrc, files: walk(DIRS.apiRoot) },
  { dir: DIRS.webRoot, src: DIRS.webSrc, files: walk(DIRS.webRoot) },
]

for (const project of projects) {
  const { program, options } = loadProgram(project.dir, project.files)
  const checker = program.getTypeChecker()
  const graph = new Map()
  for (const file of project.files) {
    const sf = program.getSourceFile(file) || ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const typed = program.getSourceFile(file) ? checker : null
    const edges = new Set()
    for (const { spec } of collectImports(sf)) {
      const target = resolveSpec(spec, file, options)
      checkImport(file, spec, target)
      if (target.file && !target.pkg) {
        // normaliza para o arquivo real (com extensão) quando existir
        let t = target.file
        if (!fs.existsSync(t) || fs.statSync(t).isDirectory()) {
          const candidates = ['.ts', '.tsx', '.js', '/index.ts', '/index.tsx', '/index.js'].map((e) => t.replace(/\.(js|jsx|mjs|cjs)$/, '') + e)
          t = candidates.find((c) => fs.existsSync(c)) || t
        }
        edges.add(t)
      }
    }
    if (inside(file, project.src)) graph.set(file, edges)
    checkGlobalExpress(sf, file)
    checkEnv(sf, file, typed)
    checkAddresses(sf, file)
    checkSeed(sf, file)
    checkSuppressions(sf, file)
  }
  for (const scc of findCycles(graph)) {
    const names = scc.map(rel).sort()
    for (const f of scc) report('G9', f, `import circular: ${names.join(' -> ')}`)
  }
}

for (const v of violations) process.stdout.write(JSON.stringify(v) + '\n')
process.exit(violations.length ? 1 : 0)
