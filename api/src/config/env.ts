import { z } from 'zod'

// Único lugar da API que lê process.env (regra G5). Endereços fixos (porta, origem do CORS, pasta de
// anexos) só existem aqui como padrão (regra G11); o `npm run up` sempre passa os valores da cópia.
const raw = process.env

const DEFAULT_PORT = '4000'
const DEFAULT_CORS_ORIGIN = 'http://localhost:5173'
const DEFAULT_UPLOAD_DIR = '/tmp/balcao/uploads'
const DEFAULT_JWT_SECRET = 'dev-secret'
const DEFAULT_TRIAGE_INTERVAL_MS = 2000

const orDefault = (value: string | undefined, fallback: string) => (value ? value : fallback)

export const config = {
  nodeEnv: z.enum(['development', 'test', 'production']).default('development').parse(raw.NODE_ENV),
  port: orDefault(raw.PORT, DEFAULT_PORT),
  corsOrigin: orDefault(raw.CORS_ORIGIN, DEFAULT_CORS_ORIGIN),
  uploadDir: orDefault(raw.UPLOAD_DIR, DEFAULT_UPLOAD_DIR),
  jwtSecret: orDefault(raw.JWT_SECRET, DEFAULT_JWT_SECRET),
  aiMode: raw.AI_MODE === 'openai' ? 'openai' : 'fake',
  openaiApiKey: raw.OPENAI_API_KEY,
  triageIntervalMs: Number(raw.TRIAGE_INTERVAL_MS || DEFAULT_TRIAGE_INTERVAL_MS),
}

// Lida só quando o Prisma é criado: os testes unitários não precisam de banco.
export function databaseUrl(): string {
  return z.string().min(1).parse(raw.DATABASE_URL)
}
