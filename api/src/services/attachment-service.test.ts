import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { AttachmentService } from './attachment-service'
import { Attachment, CurrentUser, Ticket } from '../domain/ticket'
import { NotFoundError } from '../domain/errors'

const ticket = { id: 't1', customerId: 'c1' } as Ticket

const fakeTicketService = {
  getById: async (user: CurrentUser, id: string) => {
    if (id !== ticket.id || (user.role === 'customer' && user.id !== ticket.customerId)) {
      throw new NotFoundError('Chamado não encontrado')
    }
    return ticket
  },
}

const fakeAttachments = {
  create: async (data: Omit<Attachment, 'id' | 'createdAt'>): Promise<Attachment> => ({ id: 'att1', createdAt: new Date(), ...data }),
  findById: async () => null,
}

const customer: CurrentUser = { id: 'c1', role: 'customer' }
const file = (size: number, mimeType: string, originalName: string) => ({ size, mimeType, originalName, buffer: Buffer.from('oi') })

describe('AttachmentService', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anexos-teste-'))
  const service = new AttachmentService(fakeAttachments, fakeTicketService, dir)

  it('exige arquivo', async () => {
    await expect(service.upload(customer, 't1', undefined)).rejects.toMatchObject({ code: 'validation_error' })
  })

  it('recusa arquivo maior que 5 MB', async () => {
    await expect(service.upload(customer, 't1', file(5 * 1024 * 1024 + 1, 'text/plain', 'a.txt'))).rejects.toMatchObject({
      code: 'file_too_large',
    })
  })

  it('recusa tipo não suportado', async () => {
    await expect(service.upload(customer, 't1', file(10, 'image/gif', 'a.gif'))).rejects.toMatchObject({ code: 'unsupported_type' })
  })

  it('não deixa outro cliente enviar', async () => {
    await expect(service.upload({ id: 'c2', role: 'customer' }, 't1', undefined)).rejects.toBeInstanceOf(NotFoundError)
  })

  it('grava o arquivo na pasta configurada', async () => {
    const saved = await service.upload(customer, 't1', file(2, 'text/plain', 'nota.txt'))
    expect(saved).toMatchObject({ ticketId: 't1', uploaderId: 'c1', originalName: 'nota.txt', sizeBytes: 2 })
    expect(fs.readFileSync(path.join(dir, saved.storedName), 'utf8')).toBe('oi')
  })
})
