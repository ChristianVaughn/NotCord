// Custom epoch: January 1, 2025 00:00:00 UTC
const CUSTOM_EPOCH = 1735689600000n

const WORKER_ID_BITS = 5n
const SEQUENCE_BITS = 12n

const MAX_WORKER_ID = (1n << WORKER_ID_BITS) - 1n
const MAX_SEQUENCE = (1n << SEQUENCE_BITS) - 1n

const WORKER_ID_SHIFT = SEQUENCE_BITS
const TIMESTAMP_SHIFT = SEQUENCE_BITS + WORKER_ID_BITS

let sequence = 0n
let lastTimestamp = -1n

const workerId = BigInt(process.env.WORKER_ID || '1')

if (workerId < 0n || workerId > MAX_WORKER_ID) {
  throw new Error(`Worker ID must be between 0 and ${MAX_WORKER_ID}`)
}

function currentTimestamp(): bigint {
  return BigInt(Date.now()) - CUSTOM_EPOCH
}

export function generateId(): bigint {
  let timestamp = currentTimestamp()

  if (timestamp === lastTimestamp) {
    sequence = (sequence + 1n) & MAX_SEQUENCE
    if (sequence === 0n) {
      // Sequence exhausted, wait for next millisecond
      while (timestamp <= lastTimestamp) {
        timestamp = currentTimestamp()
      }
    }
  } else {
    sequence = 0n
  }

  lastTimestamp = timestamp

  return (timestamp << TIMESTAMP_SHIFT) | (workerId << WORKER_ID_SHIFT) | sequence
}

export function extractTimestamp(id: bigint): Date {
  const timestamp = (id >> TIMESTAMP_SHIFT) + CUSTOM_EPOCH
  return new Date(Number(timestamp))
}

export function snowflakeToString(id: bigint): string {
  return id.toString()
}

export function stringToSnowflake(id: string): bigint {
  return BigInt(id)
}
