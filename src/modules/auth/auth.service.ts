import { eq } from 'drizzle-orm'
import { db } from '../../config/database'
import { redis } from '../../config/redis'
import { users } from '../../db/schema/users'
import { generateId, snowflakeToString } from '../../lib/snowflake'
import { ConflictError, UnauthorizedError } from '../../lib/errors'

const REFRESH_TOKEN_TTL = 60 * 60 * 24 * 7 // 7 days in seconds

function refreshTokenKey(token: string): string {
  return `refresh:${token}`
}

function userRefreshKey(userId: string): string {
  return `user_refresh:${userId}`
}

export async function registerUser(data: {
  email: string
  username: string
  displayName: string
  password: string
}) {
  // Check if email or username already exists
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, data.email))
    .limit(1)

  if (existing.length > 0) {
    throw new ConflictError('Email already registered')
  }

  const existingUsername = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, data.username))
    .limit(1)

  if (existingUsername.length > 0) {
    throw new ConflictError('Username already taken')
  }

  const id = generateId()
  const passwordHash = await Bun.password.hash(data.password)

  const [user] = await db
    .insert(users)
    .values({
      id,
      email: data.email,
      username: data.username,
      displayName: data.displayName,
      passwordHash,
    })
    .returning()

  return formatUser(user)
}

export async function loginUser(email: string, password: string) {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, email))
    .limit(1)

  if (!user) {
    throw new UnauthorizedError('Invalid email or password')
  }

  const valid = await Bun.password.verify(password, user.passwordHash)
  if (!valid) {
    throw new UnauthorizedError('Invalid email or password')
  }

  return formatUser(user)
}

export async function storeRefreshToken(
  userId: string,
  refreshToken: string,
): Promise<void> {
  // Store refresh token -> userId mapping
  await redis.set(refreshTokenKey(refreshToken), userId, 'EX', REFRESH_TOKEN_TTL)
  // Store userId -> refresh token for invalidation
  await redis.set(userRefreshKey(userId), refreshToken, 'EX', REFRESH_TOKEN_TTL)
}

export async function validateRefreshToken(
  refreshToken: string,
): Promise<string> {
  const userId = await redis.get(refreshTokenKey(refreshToken))
  if (!userId) {
    throw new UnauthorizedError('Invalid or expired refresh token')
  }
  return userId
}

export async function rotateRefreshToken(
  oldToken: string,
  userId: string,
  newToken: string,
): Promise<void> {
  // Delete old token
  await redis.del(refreshTokenKey(oldToken))
  // Store new token
  await storeRefreshToken(userId, newToken)
}

export async function getUserById(id: string) {
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, BigInt(id)))
    .limit(1)

  if (!user) {
    throw new UnauthorizedError('User not found')
  }

  return formatUser(user)
}

function formatUser(user: typeof users.$inferSelect) {
  return {
    id: snowflakeToString(user.id),
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    profileColor: user.profileColor,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
  }
}
