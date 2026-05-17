import { createHmac, timingSafeEqual } from 'node:crypto'
import { and, eq, isNull } from 'drizzle-orm'
import { db } from '../db/client.js'
import {
  menuCategories,
  menuItems,
  modifierGroups,
  modifiers,
  itemModifierGroups,
} from '../db/schema.js'
import { CloverSyncError } from '../errors/index.js'
import { TenantService, type Restaurant } from './TenantService.js'
import { AuditService } from './AuditService.js'
import { logger } from '../lib/logger.js'

const CLOVER_BASE_URL = process.env.CLOVER_BASE_URL ?? 'https://api.clover.com'

type CloverCategory = { id: string; name: string; sortOrder?: number }
type CloverPrice = { price?: number }
type CloverItem = {
  id: string
  name: string
  price?: number
  alternateName?: string
  hidden?: boolean
  available?: boolean
  defaultTaxRates?: boolean
  categories?: { elements?: Array<{ id: string }> }
  modifierGroups?: { elements?: Array<{ id: string }> }
} & CloverPrice
type CloverModifierGroup = {
  id: string
  name: string
  minRequired?: number
  maxAllowed?: number
  sortOrder?: number
}
type CloverModifier = {
  id: string
  name: string
  price?: number
  modifierGroup?: { id: string }
}

export interface CloverSyncReport {
  added: { categories: number; items: number; groups: number; modifiers: number }
  updated: { categories: number; items: number; groups: number; modifiers: number }
  deactivated: { items: number }
  errors: string[]
}

export class CloverAdapter {
  private constructor(
    private readonly merchantId: string,
    private readonly token: string,
    private readonly restaurantId: string,
  ) {}

  static fromRestaurant(restaurant: Restaurant): CloverAdapter {
    if (!restaurant.cloverMerchantId) {
      throw new CloverSyncError('Restaurant missing cloverMerchantId')
    }
    const token = TenantService.decryptCloverToken(restaurant)
    if (!token) throw new CloverSyncError('Restaurant missing Clover API token')
    return new CloverAdapter(restaurant.cloverMerchantId, token, restaurant.id)
  }

  private async fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${CLOVER_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      throw new CloverSyncError(`HTTP ${res.status} on ${path}`, { body })
    }
    return (await res.json()) as T
  }

  async fetchCategories(): Promise<CloverCategory[]> {
    const data = await this.fetchJson<{ elements: CloverCategory[] }>(
      `/v3/merchants/${this.merchantId}/categories?limit=500`,
    )
    return data.elements ?? []
  }

  async fetchItems(): Promise<CloverItem[]> {
    const data = await this.fetchJson<{ elements: CloverItem[] }>(
      `/v3/merchants/${this.merchantId}/items?limit=1000&expand=categories,modifierGroups`,
    )
    return data.elements ?? []
  }

  async fetchModifierGroups(): Promise<CloverModifierGroup[]> {
    const data = await this.fetchJson<{ elements: CloverModifierGroup[] }>(
      `/v3/merchants/${this.merchantId}/modifier_groups?limit=500`,
    )
    return data.elements ?? []
  }

  async fetchModifiers(): Promise<CloverModifier[]> {
    const data = await this.fetchJson<{ elements: CloverModifier[] }>(
      `/v3/merchants/${this.merchantId}/modifiers?limit=2000&expand=modifierGroup`,
    )
    return data.elements ?? []
  }

  /**
   * Inbound menu sync. Upserts by clover_* id. Items missing from Clover are
   * soft-deleted (deletedAt set) — never hard-deleted.
   */
  async syncMenu(actorId: string, requestId?: string): Promise<CloverSyncReport> {
    const report: CloverSyncReport = {
      added: { categories: 0, items: 0, groups: 0, modifiers: 0 },
      updated: { categories: 0, items: 0, groups: 0, modifiers: 0 },
      deactivated: { items: 0 },
      errors: [],
    }

    const [cCategories, cItems, cGroups, cMods] = await Promise.all([
      this.fetchCategories(),
      this.fetchItems(),
      this.fetchModifierGroups(),
      this.fetchModifiers(),
    ])
    logger.info(
      {
        cats: cCategories.length,
        items: cItems.length,
        groups: cGroups.length,
        mods: cMods.length,
      },
      'Clover sync: fetched',
    )

    await db.transaction(async (tx) => {
      // ----- Categories -----
      const existingCats = await tx
        .select()
        .from(menuCategories)
        .where(eq(menuCategories.restaurantId, this.restaurantId))
      const catByClover = new Map(existingCats.map((c) => [c.cloverCategoryId, c]))

      const catIdByClover = new Map<string, string>()
      for (const cc of cCategories) {
        const existing = catByClover.get(cc.id)
        if (existing) {
          await tx
            .update(menuCategories)
            .set({
              name: cc.name,
              displayOrder: cc.sortOrder ?? existing.displayOrder,
              deletedAt: null,
              updatedAt: new Date(),
            })
            .where(eq(menuCategories.id, existing.id))
          catIdByClover.set(cc.id, existing.id)
          report.updated.categories += 1
        } else {
          const [row] = await tx
            .insert(menuCategories)
            .values({
              restaurantId: this.restaurantId,
              cloverCategoryId: cc.id,
              name: cc.name,
              displayOrder: cc.sortOrder ?? 0,
            })
            .returning()
          catIdByClover.set(cc.id, row!.id)
          report.added.categories += 1
        }
      }

      // ----- Modifier groups -----
      const existingGroups = await tx
        .select()
        .from(modifierGroups)
        .where(eq(modifierGroups.restaurantId, this.restaurantId))
      const groupByClover = new Map(existingGroups.map((g) => [g.cloverModifierGroupId, g]))
      const groupIdByClover = new Map<string, string>()
      for (const cg of cGroups) {
        const existing = groupByClover.get(cg.id)
        if (existing) {
          await tx
            .update(modifierGroups)
            .set({
              name: cg.name,
              minSelections: cg.minRequired ?? existing.minSelections,
              maxSelections: cg.maxAllowed ?? existing.maxSelections,
              isRequired: (cg.minRequired ?? 0) > 0,
              displayOrder: cg.sortOrder ?? existing.displayOrder,
              deletedAt: null,
              updatedAt: new Date(),
            })
            .where(eq(modifierGroups.id, existing.id))
          groupIdByClover.set(cg.id, existing.id)
          report.updated.groups += 1
        } else {
          const [row] = await tx
            .insert(modifierGroups)
            .values({
              restaurantId: this.restaurantId,
              cloverModifierGroupId: cg.id,
              name: cg.name,
              minSelections: cg.minRequired ?? 0,
              maxSelections: cg.maxAllowed ?? 1,
              isRequired: (cg.minRequired ?? 0) > 0,
              displayOrder: cg.sortOrder ?? 0,
            })
            .returning()
          groupIdByClover.set(cg.id, row!.id)
          report.added.groups += 1
        }
      }

      // ----- Modifiers -----
      const existingMods = await tx
        .select()
        .from(modifiers)
        .where(eq(modifiers.restaurantId, this.restaurantId))
      const modByClover = new Map(existingMods.map((m) => [m.cloverModifierId, m]))
      for (const cm of cMods) {
        const groupCloverId = cm.modifierGroup?.id
        const localGroupId = groupCloverId ? groupIdByClover.get(groupCloverId) : undefined
        if (!localGroupId) continue
        const existing = modByClover.get(cm.id)
        if (existing) {
          await tx
            .update(modifiers)
            .set({
              modifierGroupId: localGroupId,
              name: cm.name,
              priceDeltaCents: cm.price ?? 0,
              deletedAt: null,
              updatedAt: new Date(),
            })
            .where(eq(modifiers.id, existing.id))
          report.updated.modifiers += 1
        } else {
          await tx.insert(modifiers).values({
            restaurantId: this.restaurantId,
            modifierGroupId: localGroupId,
            cloverModifierId: cm.id,
            name: cm.name,
            priceDeltaCents: cm.price ?? 0,
          })
          report.added.modifiers += 1
        }
      }

      // ----- Items -----
      const existingItems = await tx
        .select()
        .from(menuItems)
        .where(eq(menuItems.restaurantId, this.restaurantId))
      const itemByClover = new Map(existingItems.map((i) => [i.cloverItemId, i]))
      const cloverItemIds = new Set(cItems.map((i) => i.id))

      for (const ci of cItems) {
        const firstCategoryCloverId = ci.categories?.elements?.[0]?.id
        const localCategoryId = firstCategoryCloverId
          ? catIdByClover.get(firstCategoryCloverId)
          : undefined
        // Items without a category are skipped — Clover allows it but we require one.
        if (!localCategoryId) {
          report.errors.push(`Item ${ci.id} (${ci.name}) skipped — no mapped category`)
          continue
        }
        const existing = itemByClover.get(ci.id)
        let localItemId: string
        if (existing) {
          await tx
            .update(menuItems)
            .set({
              categoryId: localCategoryId,
              name: ci.name,
              priceCents: ci.price ?? 0,
              isAvailable: !(ci.hidden ?? false),
              deletedAt: null,
              updatedAt: new Date(),
            })
            .where(eq(menuItems.id, existing.id))
          localItemId = existing.id
          report.updated.items += 1
        } else {
          const [row] = await tx
            .insert(menuItems)
            .values({
              restaurantId: this.restaurantId,
              categoryId: localCategoryId,
              cloverItemId: ci.id,
              name: ci.name,
              priceCents: ci.price ?? 0,
              isAvailable: !(ci.hidden ?? false),
            })
            .returning()
          localItemId = row!.id
          report.added.items += 1
        }

        // Replace modifier group links for this item
        await tx.delete(itemModifierGroups).where(eq(itemModifierGroups.itemId, localItemId))
        for (const link of ci.modifierGroups?.elements ?? []) {
          const localGroupId = groupIdByClover.get(link.id)
          if (!localGroupId) continue
          await tx.insert(itemModifierGroups).values({
            itemId: localItemId,
            modifierGroupId: localGroupId,
            restaurantId: this.restaurantId,
          })
        }
      }

      // Soft-delete items removed from Clover
      for (const ei of existingItems) {
        if (!ei.cloverItemId) continue
        if (!cloverItemIds.has(ei.cloverItemId) && !ei.deletedAt) {
          await tx
            .update(menuItems)
            .set({ deletedAt: new Date(), isAvailable: false })
            .where(and(eq(menuItems.id, ei.id), isNull(menuItems.deletedAt)))
          report.deactivated.items += 1
        }
      }

      await AuditService.log(tx, {
        restaurantId: this.restaurantId,
        actorId,
        actorType: 'staff',
        event: 'clover.menu.synced',
        payload: report as unknown as Record<string, unknown>,
        requestId,
      })
    })

    return report
  }

  /**
   * Outbound order injection. Creates a Clover order then adds line items.
   * Modifier mapping uses the local modifier rows' cloverModifierId.
   */
  async injectOrder(params: {
    orderId: string
    items: Array<{
      menuItemCloverId: string | null
      quantity: number
      modifierCloverIds: string[]
      nameSnapshot: string
      unitPriceCents: number
    }>
    note?: string
  }): Promise<{ cloverOrderId: string }> {
    const created = await this.fetchJson<{ id: string }>(
      `/v3/merchants/${this.merchantId}/orders`,
      {
        method: 'POST',
        body: JSON.stringify({
          state: 'open',
          note: params.note ?? `BWE order ${params.orderId.slice(0, 8)}`,
        }),
      },
    )
    const cloverOrderId = created.id

    for (const line of params.items) {
      if (!line.menuItemCloverId) {
        // Manually-created (pre-Clover seed) item — inject as custom line
        await this.fetchJson(
          `/v3/merchants/${this.merchantId}/orders/${cloverOrderId}/line_items`,
          {
            method: 'POST',
            body: JSON.stringify({
              name: line.nameSnapshot,
              price: line.unitPriceCents,
              unitQty: line.quantity,
            }),
          },
        )
        continue
      }
      for (let i = 0; i < line.quantity; i += 1) {
        const lineItem = await this.fetchJson<{ id: string }>(
          `/v3/merchants/${this.merchantId}/orders/${cloverOrderId}/line_items`,
          {
            method: 'POST',
            body: JSON.stringify({ item: { id: line.menuItemCloverId } }),
          },
        )
        for (const modCloverId of line.modifierCloverIds) {
          await this.fetchJson(
            `/v3/merchants/${this.merchantId}/orders/${cloverOrderId}/line_items/${lineItem.id}/modifications`,
            {
              method: 'POST',
              body: JSON.stringify({ modifier: { id: modCloverId } }),
            },
          )
        }
      }
    }

    return { cloverOrderId }
  }

  /**
   * Webhook signature verification. Clover signs with HMAC-SHA256 using a
   * per-merchant signing secret. Use this on /webhooks/clover.
   */
  static verifyWebhookSignature(payload: string, signature: string, signingSecret: string): boolean {
    const computed = createHmac('sha256', signingSecret).update(payload).digest('hex')
    const a = Buffer.from(computed)
    const b = Buffer.from(signature)
    if (a.length !== b.length) return false
    return timingSafeEqual(a, b)
  }
}
