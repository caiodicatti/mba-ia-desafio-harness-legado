// Monta os serviços com os repositórios reais (Prisma). A camada http importa daqui e nunca de
// repositories/ (regra G4). Os testes unitários não importam este arquivo: criam os serviços com fakes.
import { attachmentRepository } from '../repositories/attachment-repository'
import { replyRepository } from '../repositories/reply-repository'
import { ticketRepository } from '../repositories/ticket-repository'
import { userRepository } from '../repositories/user-repository'
import { AttachmentService } from './attachment-service'
import { AuthService } from './auth-service'
import { SuggestionService } from './suggestion-service'
import { TicketService } from './ticket-service'

export const ticketService = new TicketService(ticketRepository, replyRepository)
export const attachmentService = new AttachmentService(attachmentRepository, ticketService)
export const authService = new AuthService(userRepository)
export const suggestionService = new SuggestionService(ticketService, userRepository)
