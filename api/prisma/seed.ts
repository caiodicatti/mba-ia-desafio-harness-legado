import { PrismaClient } from '@prisma/client'
import bcrypt from 'bcryptjs'

// Seed idempotente: roda em toda subida (`npm run up`) e pode rodar quantas vezes for preciso.
// Só usa upsert com chave fixa (e-mail para usuários, id fixo para chamados e respostas):
// nada duplica e as contas voltam sempre com as senhas abaixo. A regra G13 dos gates proíbe create aqui.
const prisma = new PrismaClient()

const ACCOUNTS = [
  { name: 'Admin', email: 'admin@balcao.dev', password: 'Admin@123', role: 'admin' },
  { name: 'Ana Atendente', email: 'agente@balcao.dev', password: 'Agente@123', role: 'agent' },
  { name: 'Carlos Cliente', email: 'cliente@balcao.dev', password: 'Cliente@123', role: 'customer' },
] as const

async function upsertAccount(account: (typeof ACCOUNTS)[number]) {
  const existing = await prisma.user.findUnique({ where: { email: account.email } })
  const passwordOk = existing ? await bcrypt.compare(account.password, existing.passwordHash) : false
  const passwordHash = passwordOk && existing ? existing.passwordHash : await bcrypt.hash(account.password, 10)
  return prisma.user.upsert({
    where: { email: account.email },
    update: { name: account.name, role: account.role, passwordHash },
    create: { name: account.name, email: account.email, role: account.role, passwordHash },
  })
}

async function main() {
  const [admin, agent, customer] = await Promise.all(ACCOUNTS.map(upsertAccount))

  // Chamados de exemplo: `update: {}` preserva o que já mudou neles desde a primeira seed.
  await prisma.ticket.upsert({
    where: { id: '5eed0000-0000-4000-8000-000000000001' },
    update: {},
    create: {
      id: '5eed0000-0000-4000-8000-000000000001',
      title: 'Não consigo emitir a segunda via do boleto',
      description: 'Quando clico em segunda via aparece uma tela em branco. Preciso pagar até sexta.',
      customerId: customer.id,
    },
  })

  await prisma.ticket.upsert({
    where: { id: '5eed0000-0000-4000-8000-000000000002' },
    update: {},
    create: {
      id: '5eed0000-0000-4000-8000-000000000002',
      title: 'Erro ao salvar o perfil',
      description: 'Ao alterar o telefone no perfil aparece a mensagem "erro inesperado".',
      status: 'in_progress',
      category: 'technical',
      priority: 'medium',
      triageStatus: 'done',
      customerId: customer.id,
      assigneeId: agent.id,
    },
  })

  await prisma.ticket.upsert({
    where: { id: '5eed0000-0000-4000-8000-000000000003' },
    update: {},
    create: {
      id: '5eed0000-0000-4000-8000-000000000003',
      title: 'Dúvida sobre troca de senha',
      description: 'Qual o tamanho mínimo de senha que o sistema aceita?',
      status: 'resolved',
      category: 'account',
      priority: 'low',
      triageStatus: 'done',
      customerId: customer.id,
      assigneeId: agent.id,
    },
  })

  const replies = [
    { id: '5eed0000-0000-4000-8001-000000000001', ticketId: '5eed0000-0000-4000-8000-000000000002', authorId: agent.id, body: 'Oi, Carlos! Já estamos olhando o problema.' },
    { id: '5eed0000-0000-4000-8001-000000000002', ticketId: '5eed0000-0000-4000-8000-000000000003', authorId: agent.id, body: 'A senha precisa ter pelo menos 8 caracteres.' },
    { id: '5eed0000-0000-4000-8001-000000000003', ticketId: '5eed0000-0000-4000-8000-000000000003', authorId: customer.id, body: 'Obrigado!' },
  ]
  for (const reply of replies) {
    await prisma.reply.upsert({ where: { id: reply.id }, update: {}, create: reply })
  }

  console.log(`seed ok: ${admin.email}, ${agent.email}, ${customer.email}`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())
