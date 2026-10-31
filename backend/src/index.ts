import { config } from './config.js'
import { pool } from './db.js'
import { buildApp } from './server.js'

const app = await buildApp()
await app.listen({ port: config.PORT, host: '0.0.0.0' })

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    await app.close()
    await pool.end()
    process.exit(0)
  })
}
