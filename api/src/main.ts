import { config } from './config/env'
import { app } from './http/app'

app.listen(config.port, () => {
  console.log(`API rodando na porta ${config.port}`)
})
