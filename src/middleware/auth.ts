import type { FastifyRequest, FastifyReply, preHandlerHookHandler } from 'fastify'
import { AuthService, type AnySession } from '../services/AuthService.js'
import { AuthenticationError, AuthorizationError } from '../errors/index.js'
import { TenantService } from '../services/TenantService.js'

declare module 'fastify' {
  interface FastifyRequest {
    session?: AnySession
    restaurantId?: string
  }
}

/**
 * Resolves the session from the Authorization header and attaches it to the
 * request. Use requireSession() or requireRestaurantContext() below to enforce.
 */
export async function attachSession(req: FastifyRequest): Promise<void> {
  const header = req.headers.authorization
  if (!header) return
  try {
    req.session = await AuthService.verifyToken(header)
  } catch {
    // Leave session undefined; downstream guards will reject if required.
  }
}

export function requireSession(): preHandlerHookHandler {
  return async (req, _reply) => {
    await attachSession(req)
    if (!req.session) throw new AuthenticationError()
  }
}

/**
 * Tenant firewall. The restaurant_id MUST come from the session, NEVER the
 * request body. If a route also accepts a :slug param, we verify it matches
 * the session's restaurantId.
 */
export function requireRestaurantContext(): preHandlerHookHandler {
  return async (req, _reply) => {
    await attachSession(req)
    if (!req.session) throw new AuthenticationError()
    if (!req.session.restaurantId) {
      throw new AuthorizationError('Session has no restaurant context')
    }
    req.restaurantId = req.session.restaurantId

    const slug = (req.params as { slug?: string } | undefined)?.slug
    if (slug) {
      const t = await TenantService.getBySlug(slug)
      if (!t || t.id !== req.session.restaurantId) {
        throw new AuthorizationError('Cross-tenant access denied')
      }
    }
  }
}

/** Public route that wants to read tenant context from a :slug path param. */
export function resolveTenantFromSlug(): preHandlerHookHandler {
  return async (req: FastifyRequest, _reply: FastifyReply) => {
    const slug = (req.params as { slug?: string } | undefined)?.slug
    if (!slug) throw new AuthorizationError('Missing tenant slug')
    const t = await TenantService.getBySlug(slug)
    if (!t) throw new AuthorizationError('Unknown tenant')
    req.restaurantId = t.id
  }
}

export function requireRole(...roles: Array<AnySession['role']>): preHandlerHookHandler {
  return async (req) => {
    await attachSession(req)
    if (!req.session) throw new AuthenticationError()
    if (!roles.includes(req.session.role)) throw new AuthorizationError('Insufficient role')
  }
}
