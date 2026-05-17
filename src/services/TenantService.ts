import { eq, and, isNull } from 'drizzle-orm'
import { db, type DB } from '../db/client.js'
import { restaurants } from '../db/schema.js'
import { NotFoundError, AuthorizationError } from '../errors/index.js'
import { encryptSecret, decryptSecret } from '../lib/crypto.js'
import { AuditService } from './AuditService.js'

export type Restaurant = typeof restaurants.$inferSelect

export class TenantService {
  /**
   * Resolve a tenant from a slug. Returns null if not found or soft-deleted.
   * This is the safe public lookup — no secrets included.
   */
  static async getBySlug(slug: string): Promise<Restaurant | null> {
    const [row] = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.slug, slug), isNull(restaurants.deletedAt)))
      .limit(1)
    return row ?? null
  }

  static async getById(id: string): Promise<Restaurant | null> {
    const [row] = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.id, id), isNull(restaurants.deletedAt)))
      .limit(1)
    return row ?? null
  }

  static async requireById(id: string): Promise<Restaurant> {
    const row = await this.getById(id)
    if (!row) throw new NotFoundError('Restaurant', id)
    return row
  }

  /**
   * Tenant firewall assertion: confirms a session/auth context's restaurantId
   * matches the resource it's trying to act on. Always called before any
   * service method that touches tenant data.
   */
  static requireOrgMembership(sessionRestaurantId: string, resourceRestaurantId: string): void {
    if (sessionRestaurantId !== resourceRestaurantId) {
      throw new AuthorizationError('Cross-tenant access denied')
    }
  }

  /**
   * Decrypt the Clover API token at use time. Never exposed via API.
   */
  static decryptCloverToken(restaurant: Restaurant): string | null {
    if (!restaurant.cloverApiTokenEncrypted) return null
    return decryptSecret(restaurant.cloverApiTokenEncrypted)
  }

  /**
   * Super-admin only: update Clover credentials. Encrypts at rest.
   */
  static async setCloverCredentials(
    restaurantId: string,
    cloverMerchantId: string,
    cloverApiToken: string,
    actorId: string,
    requestId?: string,
  ): Promise<Restaurant> {
    return db.transaction(async (tx: DB) => {
      const [row] = await tx
        .update(restaurants)
        .set({
          cloverMerchantId,
          cloverApiTokenEncrypted: encryptSecret(cloverApiToken),
          updatedAt: new Date(),
        })
        .where(eq(restaurants.id, restaurantId))
        .returning()
      if (!row) throw new NotFoundError('Restaurant', restaurantId)
      await AuditService.log(tx, {
        restaurantId,
        actorId,
        actorType: 'staff',
        event: 'tenant.clover_credentials.updated',
        payload: { cloverMerchantId },
        requestId,
      })
      return row
    })
  }

  static async setStripeAccount(
    restaurantId: string,
    stripeAccountId: string,
    actorId: string,
    requestId?: string,
  ): Promise<Restaurant> {
    return db.transaction(async (tx: DB) => {
      const [row] = await tx
        .update(restaurants)
        .set({ stripeAccountId, updatedAt: new Date() })
        .where(eq(restaurants.id, restaurantId))
        .returning()
      if (!row) throw new NotFoundError('Restaurant', restaurantId)
      await AuditService.log(tx, {
        restaurantId,
        actorId,
        actorType: 'staff',
        event: 'tenant.stripe_account.linked',
        payload: { stripeAccountId },
        requestId,
      })
      return row
    })
  }
}
