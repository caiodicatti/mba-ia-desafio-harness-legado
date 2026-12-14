// Erros de domínio. Os serviços lançam estes erros; só a camada http sabe o status HTTP de cada um
// (http/errors.ts). O `code` é o mesmo campo "error" que a API sempre devolveu.
export abstract class DomainError extends Error {
  abstract readonly code: string
}

export class ValidationError extends DomainError {
  readonly code = 'validation_error'
}

export class ForbiddenError extends DomainError {
  readonly code = 'forbidden'
}

export class NotFoundError extends DomainError {
  readonly code = 'not_found'
}

export class InvalidTransitionError extends DomainError {
  readonly code = 'invalid_transition'
}

export class FileTooLargeError extends DomainError {
  readonly code = 'file_too_large'
}

export class UnsupportedFileTypeError extends DomainError {
  readonly code = 'unsupported_type'
}

export class EmailTakenError extends DomainError {
  readonly code = 'email_taken'
}

export class InvalidCredentialsError extends DomainError {
  readonly code = 'invalid_credentials'
}

export class UnauthorizedError extends DomainError {
  readonly code = 'unauthorized'
}
