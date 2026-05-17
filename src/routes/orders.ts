import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { resolveTenantFromSlug } from '../middleware/auth.js'
import { OrderService } from '../services/OrderService.js'
import { TenantService } from '../services/TenantService.js'
import { StripeService } from '../services/StripeService.js'
import { CloverAdapter } from '../services/CloverAdapter.js'
import { db } from '../db/client.js'
import { menuItems, modifiers as modifiersTable, orderItems, orderItemModifiers } from '../db/schema.js'
import { eq } from 'drizzle-orm'

const createOrderSchema = z.object({
  customerName: z.string().min(1).max(120),
  customerPhone: z.string().min(7).max(20),
  customerEmail: z.string().email().max(200).optional(),
  notes: z.string().max(500).optional(),
  pickupAt: z.string().datetime().optional(),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        quantity: z.number().int().positive().max(50),
        modifierIds: z.array(z.string().uuid()).default([]),
        notes: z.string().max(200).optional(),
      }),
    )
    .min(1)
    .max(50),
})

export async function registerOrderRoutes(app: FastifyInstance): Promise<void> {
  // Public create — guest checkout allowed.
  app.post(
    '/restaurants/:slug/orders',
    {
      preHandler: resolveTenantFromSlug(),
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req) => {
      const body = createOrderSchema.parse(req.body)
      const restaurant = await TenantService.requireById(req.restaurantId!)
      const order = await OrderService.createPendingOrder(
        {
          restaurantId: restaurant.id,
          ...body,
          pickupAt: body.pickupAt ? new Date(body.pickupAt) : null,
        },
        req.id,
      )
      // Create the PaymentIntent on the Connected account if Stripe is set up.
      let payment: { clientSecret: string; paymentIntentId: string } | null = null
      if (restaurant.stripeAccountId) {
        payment = await StripeService.createPaymentIntent({
          restaurant,
          amountCents: order.totalCents,
          orderId: order.orderId,
          customerEmail: body.customerEmail,
        })
      }
      return {
        orderId: order.orderId,
        subtotalCents: order.subtotalCents,
        taxCents: order.taxCents,
        totalCents: order.totalCents,
        payment,
      }
    },
  )

  app.get(
    '/restaurants/:slug/orders/:orderId',
    { preHandler: resolveTenantFromSlug() },
    async (req) => {
      const { orderId } = req.params as { orderId: string }
      return OrderService.getById(req.restaurantId!, orderId)
    },
  )

  // Manual order injection retry — admin only.
  app.post(
    '/admin/orders/:orderId/clover-inject',
    { preHandler: app.requireRestaurantContext },
    async (req) => {
      const { orderId } = req.params as { orderId: string }
      const restaurant = await TenantService.requireById(req.restaurantId!)
      const order = await OrderService.getById(restaurant.id, orderId)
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
      const menuRows = await db.select().from(menuItems).where(eq(menuItems.restaurantId, restaurant.id))
      const modRows = await db
        .select()
        .from(modifiersTable)
        .where(eq(modifiersTable.restaurantId, restaurant.id))
      const cloverItemIdByLocal = new Map(menuRows.map((m) => [m.id, m.cloverItemId]))
      const cloverModIdByLocal = new Map(modRows.map((m) => [m.id, m.cloverModifierId]))

      const adapter = CloverAdapter.fromRestaurant(restaurant)
      const result = await adapter.injectOrder({
        orderId: order.id,
        items: items.map((it) => ({
          menuItemCloverId: it.menuItemId ? cloverItemIdByLocal.get(it.menuItemId) ?? null : null,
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
      return { cloverOrderId: result.cloverOrderId }
    },
  )
}
