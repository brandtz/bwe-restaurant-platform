import type { DB } from '../db/client.js'
import { auditLog } from '../db/schema.js'

type ActorType = 'customer' | 'staff' | 'system'

export interface AuditEntry {
  restaurantId: string | null
  actorId?: string | null
  actorType: ActorType
  event: string
  payload?: Record<string, unknown>
  requestId?: string
}

/**
 * Append-only audit log. ALL DB writes must call this inside the same
 * transaction as the write itself. Audit rows are immutable — there is no
 * update or delete path on this table.
 *
 * Pass the active transaction handle (or db) as the first arg so the audit
 * row is committed atomically with the data it describes.
 */
export class AuditService {
  static async log(tx: DB, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLog).values({
      restaurantId: entry.restaurantId,
      actorId: entry.actorId ?? null,
      actorType: entry.actorType,
      event: entry.event,
      payload: entry.payload ?? {},
      requestId: entry.requestId ?? null,
    })
  }
}
