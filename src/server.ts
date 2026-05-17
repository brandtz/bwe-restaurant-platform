import Fastify from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import sensible from '@fastify/sensible'
import rateLimit from '@fastify/rate-limit'
import { env, corsOrigins } from './lib/env.js'
import { logger } from './lib/logger.js'
import { newRequestId } from './lib/crypto.js'
import { isAppError } from './errors/index.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerMenuRoutes } from './routes/menu.js'
import { registerOrderRoutes } from './routes/orders.js'
import { registerAdminRoutes } from './routes/admin.js'
import { registerCloverWebhook } from './routes/webhooks/clover.js'
import { registerStripeWebhook } from './routes/webhooks/stripe.js'

const app = Fastify({
  logger,
  genReqId: () => newRequestId(),
  trustProxy: true,
  bodyLimit: 1_000_000, // 1MB — orders shouldn't be larger
})

await app.register(helmet, { contentSecurityPolicy: false })
await app.register(cors, {
  origin: corsOrigins.length ? corsOrigins : true,
  credentials: true,
})
await app.register(sensible)
await app.register(rateLimit, {
  max: 300,
  timeWindow: '1 minute',
  // Per-route overrides applied in the route registrations below.
})

app.get('/healthz', async () => ({ ok: true, ts: new Date().toISOString() }))
app.get('/', async () => ({ service: 'bwe-restaurant-platform', status: 'ok' }))

// Stripe webhook MUST receive raw body for signature verification.
app.addContentTypeParser(
  'application/json',
  { parseAs: 'buffer' },
  (req, body: Buffer, done) => {
    ;(req as unknown as { rawBody: Buffer }).rawBody = body
    try {
      const text = body.toString('utf8')
      done(null, text.length ? JSON.parse(text) : {})
    } catch (err) {
      done(err as Error)
    }
  },
)

await registerAuthRoutes(app)
await registerMenuRoutes(app)
await registerOrderRoutes(app)
await registerAdminRoutes(app)
await registerCloverWebhook(app)
await registerStripeWebhook(app)

app.setErrorHandler((err, req, reply) => {
  if (isAppError(err)) {
    req.log.warn({ err: { code: err.code, statusCode: err.statusCode, message: err.message } }, 'AppError')
    return reply.status(err.statusCode).send({
      error: { code: err.code, message: err.message, details: err.details },
    })
  }
  req.log.error({ err }, 'Unhandled error')
  return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } })
})

const port = env.PORT
const host = '0.0.0.0'
try {
  await app.listen({ port, host })
  app.log.info({ port, host, env: env.NODE_ENV }, 'BWE Restaurant Platform listening')
} catch (err) {
  app.log.fatal({ err }, 'Failed to start server')
  process.exit(1)
}
