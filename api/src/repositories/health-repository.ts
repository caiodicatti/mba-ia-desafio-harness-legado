import { prisma } from './prisma'

export async function pingDatabase() {
  await prisma.$queryRaw`SELECT 1`
}
