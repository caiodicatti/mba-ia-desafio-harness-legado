import { prisma } from './prisma'

export async function countTicketsByStatusCategoryPriority() {
  const [byStatus, byCategory, byPriority] = await Promise.all([
    prisma.ticket.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.ticket.groupBy({ by: ['category'], _count: { _all: true } }),
    prisma.ticket.groupBy({ by: ['priority'], _count: { _all: true } }),
  ])
  return {
    byStatus: byStatus.map((row) => ({ key: row.status, count: row._count._all })),
    byCategory: byCategory.map((row) => ({ key: row.category, count: row._count._all })),
    byPriority: byPriority.map((row) => ({ key: row.priority, count: row._count._all })),
  }
}
