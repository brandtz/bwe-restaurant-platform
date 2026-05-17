import pino from 'pino'
import { env } from './env.js'

const REDACT_PATHS = [
  '*.password',
  '*.token',
  '*.api_token',
  '*.apiToken',
  '*.clover_api_token',
  '*.cloverApiToken',
  '*.secret',
  '*.authorization',
  'req.headers.authorization',
  'req.headers.cookie',
]

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
  formatters: {
    level(label) {
      return { level: label }
    },
  },
  base: { service: 'bwe-restaurant-platform' },
  timestamp: pino.stdTimeFunctions.isoTime,
})
