import { countTicketsByStatusCategoryPriority } from '../repositories/stats-repository'
import { pingDatabase } from '../repositories/health-repository'

type Counts = Record<string, number>

function fill(initial: Counts, rows: { key: string | null; count: number }[]) {
  const out = { ...initial }
  for (const row of rows) out[row.key || 'untriaged'] = row.count
  return out
}

export async function ticketStats(count = countTicketsByStatusCategoryPriority) {
  const rows = await count()
  return {
    byStatus: fill({ open: 0, in_progress: 0, resolved: 0 }, rows.byStatus),
    byCategory: fill({ billing: 0, technical: 0, account: 0, other: 0, untriaged: 0 }, rows.byCategory),
    byPriority: fill({ low: 0, medium: 0, high: 0, urgent: 0, untriaged: 0 }, rows.byPriority),
  }
}

export async function checkDatabase(ping = pingDatabase) {
  await ping()
}
