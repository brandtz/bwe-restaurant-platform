import { env } from '../lib/env.js'
import { logger } from '../lib/logger.js'

/**
 * Phase 1 notifications: SMS via Twilio for OTP + order updates.
 * For now this is a thin shim — calls are no-ops when Twilio is not
 * configured, which keeps local dev frictionless.
 */
export class NotificationService {
  static async sendSms(to: string, body: string): Promise<void> {
    if (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || !env.TWILIO_FROM_NUMBER) {
      logger.info({ to, body }, 'SMS skipped (Twilio not configured)')
      return
    }
    const auth = Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')
    const url = `https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`
    const form = new URLSearchParams({ To: to, From: env.TWILIO_FROM_NUMBER, Body: body })
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    })
    if (!res.ok) {
      const text = await res.text()
      logger.error({ status: res.status, text }, 'Twilio SMS send failed')
    }
  }

  static async sendOrderReadySms(to: string, orderId: string): Promise<void> {
    await this.sendSms(to, `Your order is ready for pickup. Reference: ${orderId.slice(0, 8)}`)
  }
}
