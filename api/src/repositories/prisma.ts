import { PrismaClient } from '@prisma/client'
import { config, databaseUrl } from '../config/env'

export const prisma = new PrismaClient({
  datasources: { db: { url: databaseUrl() } },
  log: config.nodeEnv === 'development' ? ['warn', 'error'] : ['error'],
})
