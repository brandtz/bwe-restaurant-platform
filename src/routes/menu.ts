import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { resolveTenantFromSlug } from '../middleware/auth.js'
import { MenuService } from '../services/MenuService.js'
import { TenantService } from '../services/TenantService.js'

export async function registerMenuRoutes(app: FastifyInstance): Promise<void> {
  // Public read — anyone visiting tacospirekua.com can see the menu.
  app.get(
    '/restaurants/:slug',
    { preHandler: resolveTenantFromSlug() },
    async (req) => {
      const t = await TenantService.requireById(req.restaurantId!)
      return {
        id: t.id,
        slug: t.slug,
        name: t.name,
        timezone: t.timezone,
        config: t.config,
      }
    },
  )

  app.get(
    '/restaurants/:slug/menu',
    { preHandler: resolveTenantFromSlug() },
    async (req) => {
      return MenuService.getMenu(req.restaurantId!)
    },
  )

  // Staff: toggle item availability without a full Clover sync.
  const toggleSchema = z.object({ isAvailable: z.boolean() })
  app.patch(
    '/admin/menu-items/:itemId/availability',
    {
      preHandler: app.requireRestaurantContext,
    },
    async (req) => {
      const { itemId } = req.params as { itemId: string }
      const { isAvailable } = toggleSchema.parse(req.body)
      const updated = await MenuService.setItemAvailability(
        req.restaurantId!,
        itemId,
        isAvailable,
        req.session!.sub,
        req.id,
      )
      return { id: updated.id, isAvailable: updated.isAvailable }
    },
  )
}
