const required = [
  'DATABASE_URL',
  'MONGODB_URL',
  'REDIS_URL',
  'JWT_SECRET',
  'JWT_ACCESS_EXPIRY',
  'JWT_REFRESH_EXPIRY',
  'WORKER_ID',
] as const

type EnvKey = (typeof required)[number] | 'PORT' | 'NODE_ENV'

function validateEnv(): Record<EnvKey, string> {
  const missing: string[] = []

  for (const key of required) {
    if (!process.env[key]) {
      missing.push(key)
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`)
  }

  return {
    DATABASE_URL: process.env.DATABASE_URL!,
    MONGODB_URL: process.env.MONGODB_URL!,
    REDIS_URL: process.env.REDIS_URL!,
    JWT_SECRET: process.env.JWT_SECRET!,
    JWT_ACCESS_EXPIRY: process.env.JWT_ACCESS_EXPIRY!,
    JWT_REFRESH_EXPIRY: process.env.JWT_REFRESH_EXPIRY!,
    WORKER_ID: process.env.WORKER_ID!,
    PORT: process.env.PORT || '3000',
    NODE_ENV: process.env.NODE_ENV || 'development',
  }
}

export const env = validateEnv()
