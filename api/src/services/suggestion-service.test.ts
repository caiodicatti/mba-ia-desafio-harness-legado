import { describe, expect, it } from 'vitest'
import { SuggestionService } from './suggestion-service'
import { ForbiddenError } from '../domain/errors'
import { Ticket, User } from '../domain/ticket'

const ticket = { id: 't1', customerId: 'c1', title: 'Erro no login', description: 'Não entra' } as Ticket
const tickets = { getById: async () => ticket }

describe('SuggestionService', () => {
  it('monta a sugestão fake com o nome do cliente', async () => {
    const users = { findById: async () => ({ name: 'Maria' }) as User }
    const service = new SuggestionService(tickets, users)
    expect(await service.suggest({ id: 'a1', role: 'agent' }, 't1')).toBe(
      'Olá, Maria! Recebemos o seu chamado "Erro no login" e a nossa equipe já está analisando.',
    )
  })

  it('usa "cliente" quando o cliente não existe', async () => {
    const service = new SuggestionService(tickets, { findById: async () => null })
    expect(await service.suggest({ id: 'adm', role: 'admin' }, 't1')).toContain('Olá, cliente!')
  })

  it('cliente não pede sugestão', async () => {
    const service = new SuggestionService(tickets, { findById: async () => null })
    await expect(service.suggest({ id: 'c1', role: 'customer' }, 't1')).rejects.toBeInstanceOf(ForbiddenError)
  })
})
