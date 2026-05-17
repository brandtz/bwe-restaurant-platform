import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AuthService } from '../services/AuthService.js'
import { NotificationService } from '../services/NotificationService.js'

const requestOtpSchema = z.object({
  restaurantSlug: z.string().min(1).max(100),
  channel: z.enum(['sms', 'email']),
  target: z.string().min(3).max(200),
})

const verifyOtpSchema = z.object({
  otpRequestId: z.string().uuid(),
  otp: z.string().length(6),
  customerName: z.string().max(120).optional(),
})

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/auth/otp/request',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const body = requestOtpSchema.parse(req.body)
      const result = await AuthService.requestOtp({ ...body, requestId: req.id })
      if (body.channel === 'sms' && result.debugOtp) {
        // Best-effort SMS dispatch — no-op in environments without Twilio.
        await NotificationService.sendSms(
          body.target,
          `Your Tacos Pirekua code: ${result.debugOtp}`,
        )
      }
      return { otpRequestId: result.otpRequestId, ...(result.debugOtp ? { debugOtp: result.debugOtp } : {}) }
    },
  )

  app.post(
    '/auth/otp/verify',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req) => {
      const body = verifyOtpSchema.parse(req.body)
      const result = await AuthService.verifyOtp({ ...body, requestId: req.id })
      return result
    },
  )
}
