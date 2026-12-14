import { Router } from 'express'
import { ticketStats } from '../../services/stats-service'
import { requireAuth, requireRole } from '../middlewares/auth'

const router = Router()

router.get('/', requireAuth, requireRole('admin'), async (_req, res, next) => {
  try {
    res.json(await ticketStats())
  } catch (err) {
    next(err)
  }
})

export default router
