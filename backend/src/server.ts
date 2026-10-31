import Fastify, { type FastifyError } from 'fastify'
import cookie from '@fastify/cookie'
import helmet from '@fastify/helmet'
import jwt from '@fastify/jwt'
import multipart from '@fastify/multipart'
import rateLimit from '@fastify/rate-limit'
import { ZodError } from 'zod'
import { config, isDev } from './config.js'
import { pool } from './db.js'
import { AppError } from './lib/errors.js'
import type { AuthUser } from './lib/types.js'
import authRoutes from './routes/auth.js'
import dashboardRoutes from './routes/dashboard.js'
import importRoutes from './routes/import.js'
import billRoutes from './routes/bills.js'
import masterRoutes from './routes/master.js'
import mediaRoutes from './routes/media.js'
import projectRoutes from './routes/projects.js'
import submissionRoutes from './routes/submissions.js'

export async function buildApp() {
  const app = Fastify({
    logger: isDev ? { level: 'info', transport: undefined } : { level: 'info' },
    trustProxy: true, // behind CloudFront / ALB in AWS
    bodyLimit: 1_000_000,
  })

  await app.register(helmet, { contentSecurityPolicy: false }) // CSP is set by CloudFront for the SPA
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' })
  await app.register(cookie)
  await app.register(multipart)
  await app.register(jwt, {
    secret: config.JWT_SECRET,
    formatUser: (p) => {
      if (p.typ !== 'access') throw new Error('Not an access token')
      return {
        id: p.sub, role: p.role, name: p.name, agencyId: p.agencyId,
        circleId: p.circleId, divisionId: p.divisionId, subdivisionId: p.subdivisionId, sectionId: p.sectionId,
      } satisfies AuthUser
    },
  })

  app.setErrorHandler((err: FastifyError | AppError | ZodError, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({ code: 'VALIDATION', message: err.issues[0]?.message ?? 'Invalid input', issues: err.issues })
    }
    if (err instanceof AppError) return reply.code(err.status).send({ code: err.code, message: err.message })
    const status = (err as FastifyError).statusCode ?? 500
    if (status < 500) return reply.code(status).send({ code: (err as FastifyError).code ?? 'ERROR', message: err.message })
    req.log.error(err)
    return reply.code(500).send({ code: 'INTERNAL', message: 'Something went wrong. The error has been logged.' })
  })

  // Behind CloudFront: refuse /api calls that did not come through our distribution.
  if (config.ORIGIN_SECRET) {
    app.addHook('onRequest', async (req, reply) => {
      if (req.url.startsWith('/api/') && req.headers['x-origin-verify'] !== config.ORIGIN_SECRET) {
        return reply.code(403).send({ code: 'FORBIDDEN', message: 'Direct access is not allowed' })
      }
    })
  }

  app.get('/health', async () => {
    await pool.query('SELECT 1')
    return { ok: true }
  })

  await app.register(
    async (api) => {
      await api.register(authRoutes)
      await api.register(masterRoutes)
      await api.register(projectRoutes)
      await api.register(submissionRoutes)
      await api.register(mediaRoutes)
      await api.register(dashboardRoutes)
      await api.register(importRoutes)
      await api.register(billRoutes)
    },
    { prefix: '/api/v1' },
  )

  return app
}
