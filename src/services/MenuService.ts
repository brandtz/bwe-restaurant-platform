import { and, eq, isNull, asc } from 'drizzle-orm'
import { db } from '../db/client.js'
import {
  menuCategories,
  menuItems,
  modifierGroups,
  modifiers,
  itemModifierGroups,
} from '../db/schema.js'
import { NotFoundError } from '../errors/index.js'
import { TenantService } from './TenantService.js'
import { AuditService } from './AuditService.js'

export interface MenuPayload {
  categories: Array<{
    id: string
    name: string
    displayOrder: number
    items: Array<{
      id: string
      name: string
      description: string | null
      priceCents: number
      imageUrl: string | null
      isAvailable: boolean
      modifierGroups: Array<{
        id: string
        name: string
        minSelections: number
        maxSelections: number
        isRequired: boolean
        modifiers: Array<{ id: string; name: string; priceDeltaCents: number; isAvailable: boolean }>
      }>
    }>
  }>
}

export class MenuService {
  /**
   * Public read of the full menu for a given tenant. Soft-deleted rows are excluded.
   * Returns categories ordered by displayOrder, items within each category likewise.
   */
  static async getMenu(restaurantId: string): Promise<MenuPayload> {
    await TenantService.requireById(restaurantId)

    const cats = await db
      .select()
      .from(menuCategories)
      .where(
        and(
          eq(menuCategories.restaurantId, restaurantId),
          eq(menuCategories.isActive, true),
          isNull(menuCategories.deletedAt),
        ),
      )
      .orderBy(asc(menuCategories.displayOrder))

    if (cats.length === 0) return { categories: [] }

    const items = await db
      .select()
      .from(menuItems)
      .where(and(eq(menuItems.restaurantId, restaurantId), isNull(menuItems.deletedAt)))
      .orderBy(asc(menuItems.displayOrder))

    const links = await db
      .select()
      .from(itemModifierGroups)
      .where(eq(itemModifierGroups.restaurantId, restaurantId))
      .orderBy(asc(itemModifierGroups.displayOrder))

    const groups = await db
      .select()
      .from(modifierGroups)
      .where(and(eq(modifierGroups.restaurantId, restaurantId), isNull(modifierGroups.deletedAt)))
      .orderBy(asc(modifierGroups.displayOrder))

    const mods = await db
      .select()
      .from(modifiers)
      .where(and(eq(modifiers.restaurantId, restaurantId), isNull(modifiers.deletedAt)))
      .orderBy(asc(modifiers.displayOrder))

    const modsByGroup = new Map<string, typeof mods>()
    for (const m of mods) {
      const arr = modsByGroup.get(m.modifierGroupId) ?? []
      arr.push(m)
      modsByGroup.set(m.modifierGroupId, arr)
    }

    const groupById = new Map(groups.map((g) => [g.id, g]))
    const groupsByItem = new Map<string, string[]>()
    for (const l of links) {
      const arr = groupsByItem.get(l.itemId) ?? []
      arr.push(l.modifierGroupId)
      groupsByItem.set(l.itemId, arr)
    }

    const itemsByCategory = new Map<string, typeof items>()
    for (const it of items) {
      const arr = itemsByCategory.get(it.categoryId) ?? []
      arr.push(it)
      itemsByCategory.set(it.categoryId, arr)
    }

    return {
      categories: cats.map((c) => ({
        id: c.id,
        name: c.name,
        displayOrder: c.displayOrder,
        items: (itemsByCategory.get(c.id) ?? []).map((it) => ({
          id: it.id,
          name: it.name,
          description: it.description,
          priceCents: it.priceCents,
          imageUrl: it.imageUrl,
          isAvailable: it.isAvailable,
          modifierGroups: (groupsByItem.get(it.id) ?? [])
            .map((gid) => groupById.get(gid))
            .filter((g): g is NonNullable<typeof g> => Boolean(g))
            .map((g) => ({
              id: g.id,
              name: g.name,
              minSelections: g.minSelections,
              maxSelections: g.maxSelections,
              isRequired: g.isRequired,
              modifiers: (modsByGroup.get(g.id) ?? []).map((m) => ({
                id: m.id,
                name: m.name,
                priceDeltaCents: m.priceDeltaCents,
                isAvailable: m.isAvailable,
              })),
            })),
        })),
      })),
    }
  }

  /** Staff/admin: 86 an item (toggle isAvailable) without a Clover sync. */
  static async setItemAvailability(
    restaurantId: string,
    itemId: string,
    isAvailable: boolean,
    actorId: string,
    requestId?: string,
  ) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(menuItems)
        .set({ isAvailable, updatedAt: new Date() })
        .where(and(eq(menuItems.id, itemId), eq(menuItems.restaurantId, restaurantId)))
        .returning()
      if (!row) throw new NotFoundError('MenuItem', itemId)
      await AuditService.log(tx, {
        restaurantId,
        actorId,
        actorType: 'staff',
        event: 'menu.item.availability_changed',
        payload: { itemId, isAvailable },
        requestId,
      })
      return row
    })
  }
}
