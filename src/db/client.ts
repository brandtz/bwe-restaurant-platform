import { neon, neonConfig } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import * as schema from './schema.js'
import { env } from '../lib/env.js'

// Neon HTTP driver works for both local and serverless. For long-running
// transactions we'd swap in the Pool driver — kept simple for Phase 1.
neonConfig.fetchConnectionCache = true

const sql = neon(env.DATABASE_URL)
export const db = drizzle(sql, { schema, logger: env.NODE_ENV === 'development' })

export type DB = typeof db
export { schema }
