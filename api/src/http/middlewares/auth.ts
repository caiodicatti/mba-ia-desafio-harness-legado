import { NextFunction, Request, Response } from 'express'
import jwt from 'jsonwebtoken'
import { config } from '../../config/env'
import { CurrentUser, Role } from '../../domain/ticket'
import { UnauthorizedError } from '../../domain/errors'

type AuthenticatedRequest = Request & { user?: CurrentUser }

export function signToken(user: { id: string; role: string }) {
  return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: '8h' })
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'unauthorized', message: 'Token ausente' })
  }
  try {
    const payload = jwt.verify(header.slice(7), config.jwtSecret)
    if (typeof payload === 'string') throw new Error('payload inesperado')
    ;(req as AuthenticatedRequest).user = { id: String(payload.sub), role: payload.role as Role }
    next()
  } catch {
    return res.status(401).json({ error: 'unauthorized', message: 'Token inválido' })
  }
}

// Usuário autenticado pelo requireAuth.
export function currentUser(req: Request): CurrentUser {
  const user = (req as AuthenticatedRequest).user
  if (!user) throw new UnauthorizedError('Token ausente')
  return user
}

export function requireRole(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as AuthenticatedRequest).user
    if (!user || !roles.includes(user.role)) {
      return res.status(403).json({ error: 'forbidden', message: 'Sem permissão' })
    }
    next()
  }
}
