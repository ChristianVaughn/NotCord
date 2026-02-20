import Redis from 'ioredis'
import { env } from './env'

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: 3,
  connectTimeout: 10000,
  family: 4, // Force IPv4 — Docker binds to 0.0.0.0, not IPv6
  retryStrategy(times) {
    // Never give up — keep retrying with exponential backoff capped at 5s
    return Math.min(times * 500, 5000)
  },
  lazyConnect: true,
})

redis.on('error', (err) => {
  // Only log once per unique message to avoid spam
  if (err.message.includes('ETIMEDOUT') || err.message.includes('ECONNREFUSED')) {
    return // Suppress repeated connection errors, retryStrategy handles reconnect
  }
  console.error('[Redis] Error:', err.message)
})

redis.on('connect', () => {
  console.log('[Redis] Connected')
})

redis.on('reconnecting', () => {
  console.log('[Redis] Reconnecting...')
})

export async function connectRedis(): Promise<boolean> {
  try {
    await redis.connect()
    return true
  } catch (err: any) {
    console.error('[Redis] Initial connection failed:', err.message || err)
    // retryStrategy will keep trying in the background
    return false
  }
}

export async function checkRedis(): Promise<boolean> {
  try {
    if (redis.status !== 'ready') return false
    const pong = await redis.ping()
    return pong === 'PONG'
  } catch {
    return false
  }
}
