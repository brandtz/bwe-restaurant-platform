import { SignJWT, jwtVerify, type JWTPayload } from 'jose'
import { and, eq, gt, isNull } from 'drizzle-orm'
import { randomInt } from 'node:crypto'
import { db } from '../db/client.js'
import { otpRequests, customers, restaurants } from '../db/schema.js'
import { env } from '../lib/env.js'
import { hashOtp, newSalt } from '../lib/crypto.js'
import {
  AuthenticationError,
  NotFoundError,
  RateLimitError,
  ValidationError,
} from '../errors/index.js'
import { AuditService } from './AuditService.js'

const OTP_TTL_MIN = 10
const OTP_MAX_ATTEMPTS = 5
const ACCESS_TOKEN_TTL = '7d'
const SECRET = new TextEncoder().encode(env.JWT_SECRET)

export type SessionRole = 'customer' | 'staff' | 'org_admin' | 'org_manager' | 'super_admin'

export interface CustomerSession {
  sub: string
  restaurantId: string
  role: 'customer'
}

export interface StaffSession {
  sub: string
  restaurantId: string | null // null for super_admin
  role: Exclude<SessionRole, 'customer'>
}

export type AnySession = CustomerSession | StaffSession

export class AuthService {
  static async requestOtp(params: {
    restaurantSlug: string
    channel: 'sms' | 'email'
    target: string
    requestId?: string
  }): Promise<{ otpRequestId: string; debugOtp?: string }> {
    const [tenant] = await db
      .select()
      .from(restaurants)
      .where(and(eq(restaurants.slug, params.restaurantSlug), isNull(restaurants.deletedAt)))
      .limit(1)
    if (!tenant) throw new NotFoundError('Restaurant', params.restaurantSlug)

    // Rate-limit: max 5 unconsumed OTPs per target per hour (very simple guard).
    const cutoff = new Date(Date.now() - 60 * 60 * 1000)
    const recent = await db
      .select()
      .from(otpRequests)
      .where(
        and(
          eq(otpRequests.restaurantId, tenant.id),
          eq(otpRequests.target, params.target),
          gt(otpRequests.createdAt, cutoff),
        ),
      )
    if (recent.length >= 5) throw new RateLimitError('Too many OTP requests, try again later')

    const otp = String(randomInt(0, 1_000_000)).padStart(6, '0')
    const salt = newSalt()
    const otpHash = hashOtp(otp, salt)
    const expiresAt = new Date(Date.now() + OTP_TTL_MIN * 60 * 1000)

    let id = ''
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(otpRequests)
        .values({
          restaurantId: tenant.id,
          channel: params.channel,
          target: params.target,
          salt,
          otpHash,
          expiresAt,
        })
        .returning()
      id = row!.id
      await AuditService.log(tx, {
        restaurantId: tenant.id,
        actorType: 'system',
        event: 'auth.otp.requested',
        payload: { channel: params.channel, target: params.target },
        requestId: params.requestId,
      })
    })

    // TODO: dispatch via Twilio/SendGrid in NotificationService. In dev, return OTP.
    return env.NODE_ENV === 'development' ? { otpRequestId: id, debugOtp: otp } : { otpRequestId: id }
  }

  static async verifyOtp(params: {
    otpRequestId: string
    otp: string
    customerName?: string
    requestId?: string
  }): Promise<{ token: string; customerId: string; restaurantId: string }> {
    const [req] = await db
      .select()
      .from(otpRequests)
      .where(eq(otpRequests.id, params.otpRequestId))
      .limit(1)
    if (!req) throw new ValidationError('OTP request not found')
    if (req.consumedAt) throw new ValidationError('OTP already consumed')
    if (req.expiresAt < new Date()) throw new ValidationError('OTP expired')
    if (req.attempts >= OTP_MAX_ATTEMPTS) {
      throw new RateLimitError('Too many attempts — request a new code')
    }

    const computed = hashOtp(params.otp, req.salt)
    if (computed !== req.otpHash) {
      await db
        .update(otpRequests)
        .set({ attempts: req.attempts + 1 })
        .where(eq(otpRequests.id, req.id))
      throw new AuthenticationError('Invalid code')
    }

    let customerId = ''
    await db.transaction(async (tx) => {
      await tx
        .update(otpRequests)
        .set({ consumedAt: new Date() })
        .where(eq(otpRequests.id, req.id))

      // Upsert customer by channel/target
      const [existing] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.restaurantId, req.restaurantId),
            req.channel === 'email'
              ? eq(customers.email, req.target)
              : eq(customers.phone, req.target),
          ),
        )
        .limit(1)
      if (existing) {
        customerId = existing.id
      } else {
        const [created] = await tx
          .insert(customers)
          .values({
            restaurantId: req.restaurantId,
            email: req.channel === 'email' ? req.target : null,
            phone: req.channel === 'sms' ? req.target : null,
            name: params.customerName ?? null,
          })
          .returning()
        customerId = created!.id
      }

      await AuditService.log(tx, {
        restaurantId: req.restaurantId,
        actorId: customerId,
        actorType: 'customer',
        event: 'auth.otp.verified',
        payload: { otpRequestId: req.id, channel: req.channel },
        requestId: params.requestId,
      })
    })

    const token = await this.signCustomerToken(customerId, req.restaurantId)
    return { token, customerId, restaurantId: req.restaurantId }
  }

  static async signCustomerToken(customerId: string, restaurantId: string): Promise<string> {
    return new SignJWT({ restaurantId, role: 'customer' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(env.JWT_ISSUER)
      .setSubject(customerId)
      .setIssuedAt()
      .setExpirationTime(ACCESS_TOKEN_TTL)
      .sign(SECRET)
  }

  static async signStaffToken(
    staffId: string,
    role: Exclude<SessionRole, 'customer'>,
    restaurantId: string | null,
  ): Promise<string> {
    return new SignJWT({ restaurantId, role })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(env.JWT_ISSUER)
      .setSubject(staffId)
      .setIssuedAt()
      .setExpirationTime('12h')
      .sign(SECRET)
  }

  static async verifyToken(bearer: string): Promise<AnySession> {
    const token = bearer.startsWith('Bearer ') ? bearer.slice(7) : bearer
    let payload: JWTPayload
    try {
      const result = await jwtVerify(token, SECRET, { issuer: env.JWT_ISSUER })
      payload = result.payload
    } catch {
      throw new AuthenticationError('Invalid or expired token')
    }
    if (!payload.sub || typeof payload.sub !== 'string') {
      throw new AuthenticationError('Malformed token')
    }
    const role = payload.role as SessionRole | undefined
    if (!role) throw new AuthenticationError('Missing role')
    const restaurantId = (payload.restaurantId as string | null | undefined) ?? null
    if (role === 'customer') {
      if (!restaurantId) throw new AuthenticationError('Missing restaurantId')
      return { sub: payload.sub, restaurantId, role: 'customer' }
    }
    return { sub: payload.sub, restaurantId, role }
  }
}
