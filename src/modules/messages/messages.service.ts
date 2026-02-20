import { Long } from 'mongodb'
import { eq, inArray } from 'drizzle-orm'
import { mongoDB, bigintToLong, longToBigint } from '../../config/mongodb'
import { redis } from '../../config/redis'
import { db } from '../../config/database'
import { users } from '../../db/schema/users'
import { generateId, snowflakeToString, extractTimestamp } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError } from '../../lib/errors'
import { ServerEvent } from '../gateway/gateway.events'
import { broadcastToChannel } from '../gateway/gateway.handler'

interface MessageDocument {
  _id: Long
  channel_id: Long
  author_id: Long
  content: string
  attachments: { url: string; filename: string; content_type?: string; size?: number }[]
  reactions: { emoji: string; user_ids: Long[]; count: number }[]
  edited_at: Date | null
  created_at: Date
}

function messagesCollection() {
  return mongoDB.collection<MessageDocument>('messages')
}

async function publishEvent(channelId: string, event: string, data: unknown) {
  // Broadcast directly to locally connected clients (always works)
  broadcastToChannel(channelId, event, data)

  // Also publish to Redis for multi-instance distribution
  try {
    await redis.publish(
      `events:channel:${channelId}`,
      JSON.stringify({ t: event, d: data })
    )
  } catch {
    // Redis may be unavailable, local broadcast still works
  }
}

async function fetchAuthorMap(authorIds: bigint[]): Promise<Map<string, {
  id: string
  username: string
  displayName: string
  avatarUrl: string | null
}>> {
  if (authorIds.length === 0) return new Map()

  const uniqueIds = [...new Set(authorIds.map((id) => id))]
  const userRows = await db
    .select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
    })
    .from(users)
    .where(inArray(users.id, uniqueIds))

  const map = new Map<string, {
    id: string
    username: string
    displayName: string
    avatarUrl: string | null
  }>()

  for (const u of userRows) {
    map.set(snowflakeToString(u.id), {
      id: snowflakeToString(u.id),
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    })
  }

  return map
}

function formatMessage(
  doc: MessageDocument,
  author: { id: string; username: string; displayName: string; avatarUrl: string | null },
) {
  return {
    id: longToBigint(doc._id).toString(),
    channel_id: longToBigint(doc.channel_id).toString(),
    author,
    content: doc.content,
    attachments: doc.attachments ?? [],
    reactions: (doc.reactions ?? []).map((r) => ({
      emoji: r.emoji,
      count: r.count,
      user_ids: r.user_ids.map((uid) => longToBigint(uid).toString()),
    })),
    edited_at: doc.edited_at ? doc.edited_at.toISOString() : null,
    created_at: doc.created_at.toISOString(),
  }
}

export async function createMessage(
  channelId: bigint,
  authorId: bigint,
  data: { content: string; attachments?: { url: string; filename: string; content_type?: string; size?: number }[] },
) {
  const messageId = generateId()
  const now = new Date()

  const doc: MessageDocument = {
    _id: bigintToLong(messageId),
    channel_id: bigintToLong(channelId),
    author_id: bigintToLong(authorId),
    content: data.content,
    attachments: data.attachments ?? [],
    reactions: [],
    edited_at: null,
    created_at: now,
  }

  await messagesCollection().insertOne(doc)

  // Fetch author info from PG
  const authorMap = await fetchAuthorMap([authorId])
  const author = authorMap.get(snowflakeToString(authorId))!

  const formatted = formatMessage(doc, author)

  await publishEvent(
    snowflakeToString(channelId),
    ServerEvent.MESSAGE_CREATE,
    formatted,
  )

  return formatted
}

export async function getMessages(
  channelId: bigint,
  options: { limit?: number; before?: string },
) {
  let limit = options.limit ?? 50
  if (limit < 1) limit = 1
  if (limit > 100) limit = 100

  const filter: Record<string, unknown> = {
    channel_id: bigintToLong(channelId),
  }

  if (options.before) {
    filter._id = { $lt: bigintToLong(BigInt(options.before)) }
  }

  const docs = await messagesCollection()
    .find(filter)
    .sort({ _id: -1 })
    .limit(limit)
    .toArray()

  // Batch-fetch all author info
  const authorIds = docs.map((d) => longToBigint(d.author_id))
  const authorMap = await fetchAuthorMap(authorIds)

  return docs.map((doc) => {
    const authorIdStr = longToBigint(doc.author_id).toString()
    const author = authorMap.get(authorIdStr) ?? {
      id: authorIdStr,
      username: 'Unknown',
      displayName: 'Unknown',
      avatarUrl: null,
    }
    return formatMessage(doc, author)
  })
}

export async function getMessage(messageId: bigint) {
  const doc = await messagesCollection().findOne({
    _id: bigintToLong(messageId),
  })

  if (!doc) {
    throw new NotFoundError('Message not found')
  }

  return doc
}

export async function updateMessage(
  messageId: bigint,
  userId: bigint,
  content: string,
) {
  const doc = await getMessage(messageId)

  if (longToBigint(doc.author_id) !== userId) {
    throw new ForbiddenError('You can only edit your own messages')
  }

  const now = new Date()
  await messagesCollection().updateOne(
    { _id: bigintToLong(messageId) },
    { $set: { content, edited_at: now } }
  )

  const channelIdStr = longToBigint(doc.channel_id).toString()

  const eventData = {
    id: longToBigint(doc._id).toString(),
    channel_id: channelIdStr,
    content,
    edited_at: now.toISOString(),
  }

  await publishEvent(channelIdStr, ServerEvent.MESSAGE_UPDATE, eventData)

  // Return the full updated message
  const authorMap = await fetchAuthorMap([longToBigint(doc.author_id)])
  const author = authorMap.get(longToBigint(doc.author_id).toString())!
  return formatMessage(
    { ...doc, content, edited_at: now },
    author,
  )
}

export async function deleteMessage(
  messageId: bigint,
  userId: bigint,
  hasManageMessages: boolean,
) {
  const doc = await getMessage(messageId)

  const isAuthor = longToBigint(doc.author_id) === userId
  if (!isAuthor && !hasManageMessages) {
    throw new ForbiddenError('Missing permission to delete this message')
  }

  await messagesCollection().deleteOne({ _id: bigintToLong(messageId) })

  const channelIdStr = longToBigint(doc.channel_id).toString()
  await publishEvent(channelIdStr, ServerEvent.MESSAGE_DELETE, {
    id: longToBigint(doc._id).toString(),
    channel_id: channelIdStr,
  })
}

export async function addReaction(
  messageId: bigint,
  userId: bigint,
  emoji: string,
) {
  const doc = await getMessage(messageId)
  const userLong = bigintToLong(userId)

  // Check if this emoji reaction already exists
  const existingReaction = doc.reactions.find((r) => r.emoji === emoji)

  if (existingReaction) {
    // Check if user already reacted (compare as bigint since MongoDB may return numbers)
    const alreadyReacted = existingReaction.user_ids.some(
      (uid) => longToBigint(uid) === userId
    )
    if (alreadyReacted) return // Already reacted, no-op

    // Add user to existing reaction
    await messagesCollection().updateOne(
      { _id: bigintToLong(messageId), 'reactions.emoji': emoji },
      {
        $push: { 'reactions.$.user_ids': userLong },
        $inc: { 'reactions.$.count': 1 },
      }
    )
  } else {
    // Create new reaction entry
    await messagesCollection().updateOne(
      { _id: bigintToLong(messageId) },
      {
        $push: {
          reactions: {
            emoji,
            user_ids: [userLong],
            count: 1,
          },
        },
      }
    )
  }

  const channelIdStr = longToBigint(doc.channel_id).toString()
  await publishEvent(channelIdStr, ServerEvent.REACTION_ADD, {
    message_id: longToBigint(doc._id).toString(),
    channel_id: channelIdStr,
    user_id: userId.toString(),
    emoji,
  })
}

export async function removeReaction(
  messageId: bigint,
  userId: bigint,
  emoji: string,
) {
  const doc = await getMessage(messageId)
  const userLong = bigintToLong(userId)

  const reaction = doc.reactions.find((r) => r.emoji === emoji)
  if (!reaction) return // No such reaction, no-op

  const hasReacted = reaction.user_ids.some((uid) => longToBigint(uid) === userId)
  if (!hasReacted) return // User hasn't reacted, no-op

  if (reaction.count <= 1) {
    // Remove the entire reaction entry
    await messagesCollection().updateOne(
      { _id: bigintToLong(messageId) },
      { $pull: { reactions: { emoji } } }
    )
  } else {
    // Remove user from reaction
    await messagesCollection().updateOne(
      { _id: bigintToLong(messageId), 'reactions.emoji': emoji },
      {
        $pull: { 'reactions.$.user_ids': userLong },
        $inc: { 'reactions.$.count': -1 },
      }
    )
  }

  const channelIdStr = longToBigint(doc.channel_id).toString()
  await publishEvent(channelIdStr, ServerEvent.REACTION_REMOVE, {
    message_id: longToBigint(doc._id).toString(),
    channel_id: channelIdStr,
    user_id: userId.toString(),
    emoji,
  })
}

export async function getLatestMessageIds(
  channelIds: bigint[],
): Promise<Map<string, string>> {
  if (channelIds.length === 0) return new Map()

  const pipeline = [
    { $match: { channel_id: { $in: channelIds.map(bigintToLong) } } },
    { $sort: { _id: -1 as const } },
    { $group: { _id: '$channel_id', latest_id: { $first: '$_id' } } },
  ]

  const results = await messagesCollection().aggregate(pipeline).toArray()

  const map = new Map<string, string>()
  for (const r of results) {
    map.set(
      longToBigint(r._id as Long).toString(),
      longToBigint(r.latest_id as Long).toString()
    )
  }

  return map
}
