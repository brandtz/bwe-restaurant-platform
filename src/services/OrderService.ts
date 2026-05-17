import { and, eq, isNull } from 'drizzle-orm'
import { db } from '../db/client.js'
import {
  menuItems,
  modifiers,
  orders,
  orderItems,
  orderItemModifiers,
  customers,
} from '../db/schema.js'
import { NotFoundError, ValidationError } from '../errors/index.js'
import { TenantService } from './TenantService.js'
import { AuditService } from './AuditService.js'

export interface LineItemInput {
  menuItemId: string
  quantity: number
  modifierIds: string[]
  notes?: string
}

export interface CreateOrderInput {
  restaurantId: string
  customerName: string
  customerPhone: string
  customerEmail?: string
  notes?: string
  pickupAt?: Date | null
  items: LineItemInput[]
}

export interface CreatedOrder {
  orderId: string
  subtotalCents: number
  taxCents: number
  totalCents: number
}

const TAX_BPS = 0 // Springfield, OR currently has 0% sales tax. Adjust per tenant later.

export class OrderService {
  /**
   * Create a pending order. Server-side price recompute — client-sent prices
   * are ignored. Wraps everything in a single transaction and writes an audit
   * row in the same tx.
   */
  static async createPendingOrder(
    input: CreateOrderInput,
    requestId?: string,
  ): Promise<CreatedOrder> {
    if (input.items.length === 0) throw new ValidationError('Order must have at least one item')
    await TenantService.requireById(input.restaurantId)

    // Pre-fetch menu items and modifiers needed for price recompute.
    const itemIds = Array.from(new Set(input.items.map((i) => i.menuItemId)))
    const modIds = Array.from(new Set(input.items.flatMap((i) => i.modifierIds)))

    const items = itemIds.length
      ? await db
          .select()
          .from(menuItems)
          .where(and(eq(menuItems.restaurantId, input.restaurantId), isNull(menuItems.deletedAt)))
      : []
    const itemById = new Map(items.filter((i) => itemIds.includes(i.id)).map((i) => [i.id, i]))

    const mods = modIds.length
      ? await db
          .select()
          .from(modifiers)
          .where(and(eq(modifiers.restaurantId, input.restaurantId), isNull(modifiers.deletedAt)))
      : []
    const modById = new Map(mods.filter((m) => modIds.includes(m.id)).map((m) => [m.id, m]))

    // Validate every referenced id exists for this tenant
    for (const it of input.items) {
      if (!itemById.has(it.menuItemId)) {
        throw new ValidationError(`Unknown menu item: ${it.menuItemId}`)
      }
      if (it.quantity < 1 || it.quantity > 50) {
        throw new ValidationError(`Invalid quantity for ${it.menuItemId}: ${it.quantity}`)
      }
      for (const mid of it.modifierIds) {
        if (!modById.has(mid)) {
          throw new ValidationError(`Unknown modifier: ${mid}`)
        }
      }
      const baseItem = itemById.get(it.menuItemId)!
      if (!baseItem.isAvailable) {
        throw new ValidationError(`Item not available: ${baseItem.name}`)
      }
    }

    // Compute subtotal server-side
    let subtotalCents = 0
    const computedLines = input.items.map((line) => {
      const base = itemById.get(line.menuItemId)!
      let lineCents = base.priceCents
      const lineMods = line.modifierIds.map((mid) => modById.get(mid)!)
      for (const m of lineMods) lineCents += m.priceDeltaCents
      const lineTotal = lineCents * line.quantity
      subtotalCents += lineTotal
      return { base, line, lineMods, unitPriceCents: lineCents }
    })
    const taxCents = Math.round((subtotalCents * TAX_BPS) / 10_000)
    const totalCents = subtotalCents + taxCents

    return db.transaction(async (tx) => {
      // Upsert lightweight customer record by phone
      const [existingCustomer] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.restaurantId, input.restaurantId),
            eq(customers.phone, input.customerPhone),
          ),
        )
        .limit(1)
      let customerId = existingCustomer?.id
      if (!customerId) {
        const [created] = await tx
          .insert(customers)
          .values({
            restaurantId: input.restaurantId,
            phone: input.customerPhone,
            email: input.customerEmail ?? null,
            name: input.customerName,
          })
          .returning()
        customerId = created!.id
      }

      const [order] = await tx
        .insert(orders)
        .values({
          restaurantId: input.restaurantId,
          customerId,
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          customerEmail: input.customerEmail ?? null,
          orderType: 'pickup',
          status: 'pending',
          subtotalCents,
          taxCents,
          totalCents,
          notes: input.notes ?? null,
          pickupAt: input.pickupAt ?? null,
        })
        .returning()

      for (const line of computedLines) {
        const [oi] = await tx
          .insert(orderItems)
          .values({
            orderId: order!.id,
            restaurantId: input.restaurantId,
            menuItemId: line.base.id,
            quantity: line.line.quantity,
            unitPriceCents: line.unitPriceCents,
            nameSnapshot: line.base.name,
            notes: line.line.notes ?? null,
          })
          .returning()
        for (const m of line.lineMods) {
          await tx.insert(orderItemModifiers).values({
            orderItemId: oi!.id,
            restaurantId: input.restaurantId,
            modifierId: m.id,
            nameSnapshot: m.name,
            priceDeltaCents: m.priceDeltaCents,
          })
        }
      }

      await AuditService.log(tx, {
        restaurantId: input.restaurantId,
        actorId: customerId,
        actorType: 'customer',
        event: 'order.created',
        payload: {
          orderId: order!.id,
          subtotalCents,
          taxCents,
          totalCents,
          itemCount: input.items.length,
        },
        requestId,
      })

      return { orderId: order!.id, subtotalCents, taxCents, totalCents }
    })
  }

  static async getById(restaurantId: string, orderId: string) {
    const [row] = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.restaurantId, restaurantId),
          isNull(orders.deletedAt),
        ),
      )
      .limit(1)
    if (!row) throw new NotFoundError('Order', orderId)
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId))
    const itemIds = items.map((i) => i.id)
    const oims = itemIds.length
      ? await db
          .select()
          .from(orderItemModifiers)
          .where(eq(orderItemModifiers.restaurantId, restaurantId))
      : []
    const modsByItem = new Map<string, typeof oims>()
    for (const m of oims) {
      if (!itemIds.includes(m.orderItemId)) continue
      const arr = modsByItem.get(m.orderItemId) ?? []
      arr.push(m)
      modsByItem.set(m.orderItemId, arr)
    }
    return {
      ...row,
      items: items.map((i) => ({ ...i, modifiers: modsByItem.get(i.id) ?? [] })),
    }
  }

  static async markPaid(
    restaurantId: string,
    orderId: string,
    stripePaymentIntentId: string,
    requestId?: string,
  ) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(orders)
        .set({ stripePaymentIntentId, status: 'confirmed', updatedAt: new Date() })
        .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
        .returning()
      if (!row) throw new NotFoundError('Order', orderId)
      await AuditService.log(tx, {
        restaurantId,
        actorType: 'system',
        event: 'order.paid',
        payload: { orderId, stripePaymentIntentId },
        requestId,
      })
      return row
    })
  }

  static async markCloverSynced(
    restaurantId: string,
    orderId: string,
    cloverOrderId: string,
    requestId?: string,
  ) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(orders)
        .set({ cloverOrderId, cloverSyncError: null, updatedAt: new Date() })
        .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
        .returning()
      if (!row) throw new NotFoundError('Order', orderId)
      await AuditService.log(tx, {
        restaurantId,
        actorType: 'system',
        event: 'order.clover_synced',
        payload: { orderId, cloverOrderId },
        requestId,
      })
      return row
    })
  }

  static async markCloverSyncFailed(
    restaurantId: string,
    orderId: string,
    err: string,
    requestId?: string,
  ) {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(orders)
        .set({
          status: 'clover_sync_failed',
          cloverSyncError: err,
          cloverSyncAttempts: 1, // simple counter; bump via SQL if retrying later
          updatedAt: new Date(),
        })
        .where(and(eq(orders.id, orderId), eq(orders.restaurantId, restaurantId)))
        .returning()
      if (!row) throw new NotFoundError('Order', orderId)
      await AuditService.log(tx, {
        restaurantId,
        actorType: 'system',
        event: 'order.clover_sync_failed',
        payload: { orderId, err },
        requestId,
      })
      return row
    })
  }
}
