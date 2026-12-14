import { describe, expect, it } from 'vitest'
import { checkDatabase, ticketStats } from './stats-service'

describe('ticketStats', () => {
  it('preenche zeros e agrupa sem triagem em untriaged', async () => {
    const stats = await ticketStats(async () => ({
      byStatus: [{ key: 'open', count: 2 }],
      byCategory: [
        { key: 'billing', count: 1 },
        { key: null, count: 1 },
      ],
      byPriority: [{ key: null, count: 2 }],
    }))
    expect(stats).toEqual({
      byStatus: { open: 2, in_progress: 0, resolved: 0 },
      byCategory: { billing: 1, technical: 0, account: 0, other: 0, untriaged: 1 },
      byPriority: { low: 0, medium: 0, high: 0, urgent: 0, untriaged: 2 },
    })
  })

  it('checkDatabase propaga a falha do banco', async () => {
    await expect(
      checkDatabase(async () => {
        throw new Error('fora')
      }),
    ).rejects.toThrow('fora')
  })
})
