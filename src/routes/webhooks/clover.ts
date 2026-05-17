import type { FastifyInstance } from 'fastify'
import { logger } from '../../lib/logger.js'

/**
 * Clover webhook receiver. Used for inventory change events to trigger a
 * background sync. For Phase 1 this is a logged no-op so we have the route
 * registered and can wire up Clover webhook URLs during merchant onboarding.
 */
export async function registerCloverWebhook(app: FastifyInstance): Promise<void> {
  app.post('/webhooks/clover', async (req, reply) => {
    // Webhook signature verification will require the per-merchant signing
    // secret stored alongside the Clover API token. Implement when Clover
    // webhook subscriptions are configured.
    logger.info({ headers: req.headers, body: req.body }, 'Clover webhook received')
    return reply.send({ received: true })
  })
}
