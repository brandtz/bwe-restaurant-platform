import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { requireRestaurantContext, requireRole } from '../middleware/auth.js'
import { TenantService } from '../services/TenantService.js'
import { CloverAdapter } from '../services/CloverAdapter.js'
import { StripeService } from '../services/StripeService.js'
import { db } from '../db/client.js'
import { restaurants, orders } from '../db/schema.js'
import { and, desc, eq, isNull } from 'drizzle-orm'

declare module 'fastify' {
  interface FastifyInstance {
    requireRestaurantContext: ReturnType<typeof requireRestaurantContext>
  }
}

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.decorate('requireRestaurantContext', requireRestaurantContext())

  // ----- Super admin: provision a tenant -----
  const createTenantSchema = z.object({
    slug: z
      .string()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9-]+$/),
    name: z.string().min(1).max(200),
    timezone: z.string().default('America/Los_Angeles'),
    config: z.record(z.unknown()).default({}),
  })
  app.post(
    '/super/tenants',
    { preHandler: requireRole('super_admin') },
    async (req) => {
      const body = createTenantSchema.parse(req.body)
      const [row] = await db.insert(restaurants).values(body).returning()
      return row
    },
  )

  app.get(
    '/super/tenants',
    { preHandler: requireRole('super_admin') },
    async () => {
      const rows = await db
        .select()
        .from(restaurants)
        .where(isNull(restaurants.deletedAt))
        .orderBy(desc(restaurants.createdAt))
      return rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        stripeAccountId: r.stripeAccountId,
        cloverMerchantId: r.cloverMerchantId,
        isActive: r.isActive,
        createdAt: r.createdAt,
      }))
    },
  )

  // ----- Set Clover credentials (super admin only) -----
  const setCloverSchema = z.object({
    restaurantId: z.string().uuid(),
    cloverMerchantId: z.string().min(1),
    cloverApiToken: z.string().min(1),
  })
  app.post(
    '/super/tenants/clover',
    { preHandler: requireRole('super_admin') },
    async (req) => {
      const body = setCloverSchema.parse(req.body)
      const updated = await TenantService.setCloverCredentials(
        body.restaurantId,
        body.cloverMerchantId,
        body.cloverApiToken,
        req.session!.sub,
        req.id,
      )
      return { id: updated.id, cloverMerchantId: updated.cloverMerchantId }
    },
  )

  // ----- Stripe Connect onboarding link -----
  const onboardSchema = z.object({
    returnUrl: z.string().url(),
    refreshUrl: z.string().url(),
  })
  app.post(
    '/admin/stripe/onboarding-link',
    { preHandler: app.requireRestaurantContext },
    async (req) => {
      const body = onboardSchema.parse(req.body)
      const restaurant = await TenantService.requireById(req.restaurantId!)
      const link = await StripeService.createOnboardingLink(
        restaurant,
        body.returnUrl,
        body.refreshUrl,
      )
      await TenantService.setStripeAccount(restaurant.id, link.accountId, req.session!.sub, req.id)
      return link
    },
  )

  // ----- Clover sync trigger -----
  app.post(
    '/admin/clover/sync',
    { preHandler: app.requireRestaurantContext },
    async (req) => {
      const restaurant = await TenantService.requireById(req.restaurantId!)
      const adapter = CloverAdapter.fromRestaurant(restaurant)
      const report = await adapter.syncMenu(req.session!.sub, req.id)
      return report
    },
  )

  // ----- Order list / detail (admin) -----
  app.get(
    '/admin/orders',
    { preHandler: app.requireRestaurantContext },
    async (req) => {
      const status = (req.query as { status?: string })?.status
      const rows = await db
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.restaurantId, req.restaurantId!),
            isNull(orders.deletedAt),
            ...(status ? [eq(orders.status, status as 'pending')] : []),
          ),
        )
        .orderBy(desc(orders.placedAt))
        .limit(100)
      return rows
    },
  )
}
