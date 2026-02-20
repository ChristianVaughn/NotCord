import { MongoClient, Long } from 'mongodb'
import { env } from './env'

const client = new MongoClient(env.MONGODB_URL)

export const mongo = client
export const mongoDB = client.db()

export async function connectMongo(): Promise<boolean> {
  try {
    await client.connect()
    await client.db().command({ ping: 1 })
    console.log('[MongoDB] Connected')
    return true
  } catch (err) {
    console.error('[MongoDB] Connection failed:', err)
    return false
  }
}

export async function checkMongo(): Promise<boolean> {
  try {
    await client.db().command({ ping: 1 })
    return true
  } catch {
    return false
  }
}

export async function setupMongoCollections(): Promise<void> {
  const db = client.db()

  const collections = await db.listCollections({ name: 'messages' }).toArray()
  if (collections.length === 0) {
    await db.createCollection('messages')
    console.log('[MongoDB] Created messages collection')
  }

  const messagesCollection = db.collection('messages')

  // Primary query pattern: fetch messages in a channel, newest first
  await messagesCollection.createIndex(
    { channel_id: 1, _id: -1 },
    { name: 'idx_channel_messages' }
  )

  console.log('[MongoDB] Indexes ensured')
}

export function bigintToLong(value: bigint): Long {
  return Long.fromBigInt(value)
}

export function longToBigint(value: Long | number | bigint | { toBigInt?: () => bigint; toString: () => string }): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number') return BigInt(value)
  if (typeof value === 'object' && value !== null && 'toBigInt' in value && typeof value.toBigInt === 'function') {
    return value.toBigInt()
  }
  // Fallback: parse the string representation
  return BigInt(value.toString())
}
