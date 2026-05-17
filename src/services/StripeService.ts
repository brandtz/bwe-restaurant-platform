import Stripe from 'stripe'
import { env } from '../lib/env.js'
import { ExternalServiceError, ValidationError } from '../errors/index.js'
import type { Restaurant } from './TenantService.js'

let _stripe: Stripe | null = null
function getStripe(): Stripe {
  if (_stripe) return _stripe
  if (!env.STRIPE_SECRET_KEY) {
    throw new ExternalServiceError('Stripe', 'STRIPE_SECRET_KEY is not configured')
  }
  _stripe = new Stripe(env.STRIPE_SECRET_KEY, {
    apiVersion: '2024-06-20',
    typescript: true,
  })
  return _stripe
}

/**
 * BWE operates as a Stripe Connect platform. Each restaurant is a Connected
 * Express account. Payments are taken on the Connected account; an optional
 * application fee accrues to BWE.
 */
export class StripeService {
  /** Generate a Connect Express onboarding link for the restaurant owner. */
  static async createOnboardingLink(
    restaurant: Restaurant,
    returnUrl: string,
    refreshUrl: string,
  ): Promise<{ accountId: string; url: string }> {
    const stripe = getStripe()
    let accountId = restaurant.stripeAccountId
    if (!accountId) {
      const account = await stripe.accounts.create({
        type: 'express',
        country: 'US',
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        business_type: 'company',
        metadata: { restaurantId: restaurant.id, restaurantSlug: restaurant.slug },
      })
      accountId = account.id
    }
    const link = await stripe.accountLinks.create({
      account: accountId,
      return_url: returnUrl,
      refresh_url: refreshUrl,
      type: 'account_onboarding',
    })
    return { accountId, url: link.url }
  }

  /** Create a PaymentIntent on the restaurant's Connected account. */
  static async createPaymentIntent(params: {
    restaurant: Restaurant
    amountCents: number
    orderId: string
    customerEmail?: string
  }): Promise<{ clientSecret: string; paymentIntentId: string }> {
    if (!params.restaurant.stripeAccountId) {
      throw new ValidationError('Restaurant has not completed Stripe onboarding')
    }
    if (params.amountCents < 50) {
      throw new ValidationError('Order total is below Stripe minimum ($0.50)')
    }
    const stripe = getStripe()
    const applicationFee =
      params.restaurant.stripePlatformFeeBps > 0
        ? Math.floor((params.amountCents * params.restaurant.stripePlatformFeeBps) / 10_000)
        : undefined

    const intent = await stripe.paymentIntents.create(
      {
        amount: params.amountCents,
        currency: 'usd',
        automatic_payment_methods: { enabled: true },
        application_fee_amount: applicationFee,
        receipt_email: params.customerEmail,
        metadata: {
          orderId: params.orderId,
          restaurantId: params.restaurant.id,
          restaurantSlug: params.restaurant.slug,
        },
      },
      { stripeAccount: params.restaurant.stripeAccountId },
    )
    if (!intent.client_secret) {
      throw new ExternalServiceError('Stripe', 'PaymentIntent missing client_secret')
    }
    return { clientSecret: intent.client_secret, paymentIntentId: intent.id }
  }

  /** Verify a webhook signature against the configured endpoint secret. */
  static verifyWebhook(rawBody: Buffer | string, signature: string): Stripe.Event {
    if (!env.STRIPE_WEBHOOK_SECRET) {
      throw new ExternalServiceError('Stripe', 'STRIPE_WEBHOOK_SECRET is not configured')
    }
    const stripe = getStripe()
    return stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET)
  }
}
