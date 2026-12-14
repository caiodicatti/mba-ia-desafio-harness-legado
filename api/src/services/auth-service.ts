import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { User } from '../domain/ticket'
import { EmailTakenError, InvalidCredentialsError, UnauthorizedError, ValidationError } from '../domain/errors'
import { UserRepository } from '../repositories/user-repository'

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Nome é obrigatório'),
  email: z.string().trim().toLowerCase().email('E-mail inválido'),
  password: z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres'),
})

const loginSchema = z.object({
  email: z.string().trim().toLowerCase(),
  password: z.string(),
})

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new ValidationError(parsed.error.issues[0].message)
  return parsed.data
}

function serializeUser(user: User) {
  return { id: user.id, name: user.name, email: user.email, role: user.role }
}

export class AuthService {
  constructor(private users: UserRepository) {}

  async register(body: unknown) {
    const input = parse(registerSchema, body)
    const existing = await this.users.findByEmail(input.email)
    if (existing) throw new EmailTakenError('E-mail já cadastrado')
    const passwordHash = await bcrypt.hash(input.password, 10)
    const user = await this.users.create({ name: input.name, email: input.email, passwordHash, role: 'customer' })
    return serializeUser(user)
  }

  async login(body: unknown) {
    const input = parse(loginSchema, body)
    const user = await this.users.findByEmail(input.email)
    if (!user) throw new InvalidCredentialsError('E-mail ou senha inválidos')
    const ok = await bcrypt.compare(input.password, user.passwordHash)
    if (!ok) throw new InvalidCredentialsError('E-mail ou senha inválidos')
    return serializeUser(user)
  }

  async me(userId: string) {
    const user = await this.users.findById(userId)
    if (!user) throw new UnauthorizedError('Usuário não encontrado')
    return serializeUser(user)
  }
}
