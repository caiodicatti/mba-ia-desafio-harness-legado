import { describe, expect, it } from 'vitest'
import { AuthService } from './auth-service'
import { EmailTakenError, InvalidCredentialsError, UnauthorizedError, ValidationError } from '../domain/errors'
import { User } from '../domain/ticket'
import { NewUser, UserRepository } from '../repositories/user-repository'

class FakeUserRepository implements UserRepository {
  users: User[] = []

  async findById(id: string) {
    return this.users.find((u) => u.id === id) || null
  }

  async findByEmail(email: string) {
    return this.users.find((u) => u.email === email) || null
  }

  async create(data: NewUser) {
    const user: User = { id: `u${this.users.length + 1}`, createdAt: new Date(), ...data, role: data.role ?? 'customer' }
    this.users.push(user)
    return user
  }
}

describe('AuthService', () => {
  it('cadastra cliente sem expor o hash', async () => {
    const service = new AuthService(new FakeUserRepository())
    const user = await service.register({ name: 'Maria', email: 'maria@x.com', password: '12345678' })
    expect(user).toEqual({ id: 'u1', name: 'Maria', email: 'maria@x.com', role: 'customer' })
  })

  it('valida o cadastro', async () => {
    const service = new AuthService(new FakeUserRepository())
    await expect(service.register({ name: 'Maria', email: 'maria@x.com', password: '1234567' })).rejects.toBeInstanceOf(ValidationError)
  })

  it('recusa e-mail repetido', async () => {
    const service = new AuthService(new FakeUserRepository())
    await service.register({ name: 'Maria', email: 'maria@x.com', password: '12345678' })
    await expect(service.register({ name: 'Outra', email: 'maria@x.com', password: '12345678' })).rejects.toBeInstanceOf(
      EmailTakenError,
    )
  })

  it('faz login com a senha certa e recusa a errada', async () => {
    const service = new AuthService(new FakeUserRepository())
    await service.register({ name: 'Maria', email: 'maria@x.com', password: '12345678' })
    const user = await service.login({ email: 'maria@x.com', password: '12345678' })
    expect(user.email).toBe('maria@x.com')
    await expect(service.login({ email: 'maria@x.com', password: 'errada123' })).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    )
  })

  it('me devolve o usuário ou recusa quem não existe', async () => {
    const service = new AuthService(new FakeUserRepository())
    const created = await service.register({ name: 'Maria', email: 'maria@x.com', password: '12345678' })
    expect(await service.me(created.id)).toEqual(created)
    await expect(service.me('nao-existe')).rejects.toBeInstanceOf(UnauthorizedError)
  })
})
