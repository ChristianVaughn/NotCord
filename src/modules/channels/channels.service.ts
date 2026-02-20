import { eq, and } from 'drizzle-orm'
import { db } from '../../config/database'
import { channels, channelCategories } from '../../db/schema/channels'
import { generateId, snowflakeToString } from '../../lib/snowflake'
import { NotFoundError } from '../../lib/errors'

export async function createChannel(
  serverId: bigint,
  data: {
    name: string
    type?: 'text' | 'voice'
    topic?: string | null
    position?: number
    categoryId?: string | null
  },
) {
  const [channel] = await db
    .insert(channels)
    .values({
      id: generateId(),
      serverId,
      name: data.name,
      type: data.type ?? 'text',
      topic: data.topic ?? null,
      position: data.position ?? 0,
      categoryId: data.categoryId ? BigInt(data.categoryId) : null,
    })
    .returning()

  return formatChannel(channel)
}

export async function getServerChannels(serverId: bigint) {
  const results = await db
    .select()
    .from(channels)
    .where(eq(channels.serverId, serverId))
    .orderBy(channels.position)

  return results.map(formatChannel)
}

export async function getChannel(channelId: bigint) {
  const [channel] = await db
    .select()
    .from(channels)
    .where(eq(channels.id, channelId))
    .limit(1)

  if (!channel) {
    throw new NotFoundError('Channel not found')
  }

  return channel
}

export async function updateChannel(
  channelId: bigint,
  data: {
    name?: string
    topic?: string | null
    position?: number
    categoryId?: string | null
  },
) {
  const updateData: Record<string, unknown> = {}
  if (data.name !== undefined) updateData.name = data.name
  if (data.topic !== undefined) updateData.topic = data.topic
  if (data.position !== undefined) updateData.position = data.position
  if (data.categoryId !== undefined) {
    updateData.categoryId = data.categoryId ? BigInt(data.categoryId) : null
  }

  if (Object.keys(updateData).length === 0) {
    const ch = await getChannel(channelId)
    return formatChannel(ch)
  }

  const [updated] = await db
    .update(channels)
    .set(updateData)
    .where(eq(channels.id, channelId))
    .returning()

  if (!updated) {
    throw new NotFoundError('Channel not found')
  }

  return formatChannel(updated)
}

export async function deleteChannel(channelId: bigint) {
  const [deleted] = await db
    .delete(channels)
    .where(eq(channels.id, channelId))
    .returning()

  if (!deleted) {
    throw new NotFoundError('Channel not found')
  }
}

export async function createCategory(
  serverId: bigint,
  data: { name: string; position?: number },
) {
  const [category] = await db
    .insert(channelCategories)
    .values({
      id: generateId(),
      serverId,
      name: data.name,
      position: data.position ?? 0,
    })
    .returning()

  return formatCategory(category)
}

export async function getServerCategories(serverId: bigint) {
  const results = await db
    .select()
    .from(channelCategories)
    .where(eq(channelCategories.serverId, serverId))
    .orderBy(channelCategories.position)

  return results.map(formatCategory)
}

function formatChannel(channel: typeof channels.$inferSelect) {
  return {
    id: snowflakeToString(channel.id),
    serverId: snowflakeToString(channel.serverId),
    name: channel.name,
    type: channel.type,
    topic: channel.topic,
    position: channel.position,
    categoryId: channel.categoryId ? snowflakeToString(channel.categoryId) : null,
    createdAt: channel.createdAt.toISOString(),
  }
}

function formatCategory(category: typeof channelCategories.$inferSelect) {
  return {
    id: snowflakeToString(category.id),
    serverId: snowflakeToString(category.serverId),
    name: category.name,
    position: category.position,
  }
}
