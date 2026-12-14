import type { Request, Response } from 'express'
import { describe, expect, it } from 'vitest'
import { errorHandler } from './errors'
import {
  EmailTakenError,
  FileTooLargeError,
  ForbiddenError,
  InvalidCredentialsError,
  InvalidTransitionError,
  NotFoundError,
  UnauthorizedError,
  UnsupportedFileTypeError,
  ValidationError,
} from '../domain/errors'

function respond(err: unknown) {
  const out = { status: 0, body: undefined as unknown }
  const res = {
    status(code: number) {
      out.status = code
      return this
    },
    json(body: unknown) {
      out.body = body
      return this
    },
  } as unknown as Response
  errorHandler(err, {} as Request, res, () => undefined)
  return out
}

describe('errorHandler', () => {
  it.each([
    [new ValidationError('m'), 422, 'validation_error'],
    [new UnauthorizedError('m'), 401, 'unauthorized'],
    [new InvalidCredentialsError('m'), 401, 'invalid_credentials'],
    [new ForbiddenError('m'), 403, 'forbidden'],
    [new NotFoundError('m'), 404, 'not_found'],
    [new EmailTakenError('m'), 409, 'email_taken'],
    [new InvalidTransitionError('m'), 409, 'invalid_transition'],
    [new FileTooLargeError('m'), 413, 'file_too_large'],
    [new UnsupportedFileTypeError('m'), 415, 'unsupported_type'],
  ])('mapeia %s para %i', (err, status, code) => {
    expect(respond(err)).toEqual({ status, body: { error: code, message: 'm' } })
  })

  it('JSON inválido vira 400 bad_request', () => {
    expect(respond(Object.assign(new Error('x'), { type: 'entity.parse.failed' }))).toEqual({
      status: 400,
      body: { error: 'bad_request', message: 'JSON inválido' },
    })
  })
})
