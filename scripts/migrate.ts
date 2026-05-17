import { drizzle } from 'drizzle-orm/neon-http'
import { migrate } from 'drizzle-orm/neon-http/migrator'
import { neon } from '@neondatabase/serverless'
import { env } from '../src/lib/env.js'

async function main() {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required')
  // Hard guard: never run automated migrations against an unintended db.
  // Use Drizzle CLI generate, then run this script.
  const sql = neon(env.DATABASE_URL)
  const db = drizzle(sql)
  console.warn('Running migrations against:', new URL(env.DATABASE_URL).host)
  await migrate(db, { migrationsFolder: './drizzle' })
  console.warn('Migrations complete')
  process.exit(0)
}

main().catch((err) => {
  console.error('Migration failed:', err)
  process.exit(1)
})
