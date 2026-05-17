import type { FastifyInstance, FastifyRequest } from 'fastify'
import { StripeService } from '../../services/StripeService.js'
import { OrderService } from '../../services/OrderService.js'
import { TenantService } from '../../services/TenantService.js'
import { CloverAdapter } from '../../services/CloverAdapter.js'
import { db } from '../../db/client.js'
import {
  menuItems,
  modifiers as modifiersTable,
  orderItems,
  orderItemModifiers,
} from '../../db/schema.js'
import { eq } from 'drizzle-orm'

export async function registerStripeWebhook(app: FastifyInstance): Promise<void> {
  app.post('/webhooks/stripe', async (req: FastifyRequest, reply) => {
    const sig = req.headers['stripe-signature']
    const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody
    if (!sig || typeof sig !== 'string' || !rawBody) {
      return reply.status(400).send({ error: 'Missing signature' })
    }
    let event
    try {
      event = StripeService.verifyWebhook(rawBody, sig)
    } catch (err) {
      req.log.warn({ err }, 'Stripe webhook signature verification failed')
      return reply.status(400).send({ error: 'Bad signature' })
    }

    req.log.info({ type: event.type, id: event.id }, 'Stripe webhook received')

    if (event.type === 'payment_intent.succeeded') {
      const intent = event.data.object as { id: string; metadata: Record<string, string> }
      const orderId = intent.metadata.orderId
      const restaurantId = intent.metadata.restaurantId
      if (!orderId || !restaurantId) return reply.send({ ignored: true })

      await OrderService.markPaid(restaurantId, orderId, intent.id, req.id)

      // Best-effort Clover injection. Failures are recorded but do not fail the webhook.
      const restaurant = await TenantService.getById(restaurantId)
      if (restaurant?.cloverMerchantId) {
        try {
          const adapter = CloverAdapter.fromRestaurant(restaurant)
          const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId))
          const oims = await db
            .select()
            .from(orderItemModifiers)
            .where(eq(orderItemModifiers.restaurantId, restaurant.id))
          const itemIdSet = new Set(items.map((i) => i.id))
          const modsByItem = new Map<string, typeof oims>()
          for (const m of oims) {
            if (!itemIdSet.has(m.orderItemId)) continue
            const arr = modsByItem.get(m.orderItemId) ?? []
            arr.push(m)
            modsByItem.set(m.orderItemId, arr)
          }
          const menuRows = await db
            .select()
            .from(menuItems)
            .where(eq(menuItems.restaurantId, restaurant.id))
          const modRows = await db
            .select()
            .from(modifiersTable)
            .where(eq(modifiersTable.restaurantId, restaurant.id))
          const cloverItemIdByLocal = new Map(menuRows.map((m) => [m.id, m.cloverItemId]))
          const cloverModIdByLocal = new Map(modRows.map((m) => [m.id, m.cloverModifierId]))

          const result = await adapter.injectOrder({
            orderId,
            items: items.map((it) => ({
              menuItemCloverId: it.menuItemId
                ? cloverItemIdByLocal.get(it.menuItemId) ?? null
                : null,
              quantity: it.quantity,
              modifierCloverIds: (modsByItem.get(it.id) ?? [])
                .map((m) => (m.modifierId ? cloverModIdByLocal.get(m.modifierId) : null))
                .filter((x): x is string => Boolean(x)),
              nameSnapshot: it.nameSnapshot,
              unitPriceCents: it.unitPriceCents,
            })),
            note: `Online order ${orderId.slice(0, 8)}`,
          })
          await OrderService.markCloverSynced(restaurant.id, orderId, result.cloverOrderId, req.id)
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          req.log.error({ err, orderId }, 'Clover injection failed in Stripe webhook')
          await OrderService.markCloverSyncFailed(restaurant.id, orderId, message, req.id)
        }
      }
    }

    return reply.send({ received: true })
  })
}
