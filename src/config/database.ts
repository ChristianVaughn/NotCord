import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { env } from './env'

const client = postgres(env.DATABASE_URL)

export const db = drizzle(client)

export async function checkPostgres(): Promise<boolean> {
  try {
    await client`SELECT 1`
    console.log('[PostgreSQL] Connected')
    return true
  } catch (err) {
    console.error('[PostgreSQL] Connection failed:', err)
    return false
  }
}
