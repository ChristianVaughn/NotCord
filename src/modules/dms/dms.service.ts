import { eq, and, inArray, sql } from 'drizzle-orm'
import { db } from '../../config/database'
import { redis } from '../../config/redis'
import { dmChannels, dmChannelMembers } from '../../db/schema/dmChannels'
import { users } from '../../db/schema/users'
import { generateId, snowflakeToString } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError } from '../../lib/errors'
import { isBlocked } from '../friends/friends.service'
import { mongoDB, bigintToLong, longToBigint } from '../../config/mongodb'
import { Long } from 'mongodb'

function messagesCollection() {
  return mongoDB.collection('messages')
}

async function getPresence(userId: string): Promise<string> {
  try {
    return (await redis.get(`presence:${userId}`)) ?? 'offline'
  } catch {
    return 'offline'
  }
}

export async function getUserDmChannels(userId: bigint) {
  // Get all DM channel IDs for this user
  const myMemberships = await db
    .select({ dmChannelId: dmChannelMembers.dmChannelId })
    .from(dmChannelMembers)
    .where(eq(dmChannelMembers.userId, userId))

  if (myMemberships.length === 0) return []

  const dmChannelIds = myMemberships.map((m) => m.dmChannelId)

  // Get all members of those DM channels (to find the other user)
  const allMembers = await db
    .select({
      dmChannelId: dmChannelMembers.dmChannelId,
      userId: dmChannelMembers.userId,
    })
    .from(dmChannelMembers)
    .where(inArray(dmChannelMembers.dmChannelId, dmChannelIds))

  // Get the DM channels metadata
  const channelRows = await db
    .select()
    .from(dmChannels)
    .where(inArray(dmChannels.id, dmChannelIds))

  const channelMap = new Map(channelRows.map((c) => [snowflakeToString(c.id), c]))

  // For each DM, find the other user
  const otherUserIds = new Set<bigint>()
  const dmToOtherUser = new Map<string, bigint>()
  for (const m of allMembers) {
    if (m.userId !== userId) {
      const key = snowflakeToString(m.dmChannelId)
      dmToOtherUser.set(key, m.userId)
      otherUserIds.add(m.userId)
    }
  }

  // Batch fetch other users
  const userMap = new Map<string, { id: bigint; username: string; displayName: string; avatarUrl: string | null }>()
  if (otherUserIds.size > 0) {
    const userRows = await db
      .select({
        id: users.id,
        username: users.username,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(inArray(users.id, [...otherUserIds]))

    for (const u of userRows) {
      userMap.set(snowflakeToString(u.id), u)
    }
  }

  // Fetch last message per DM channel from MongoDB
  const lastMessages = await getLastMessagesForChannels(dmChannelIds)

  // Build response
  const results = []
  for (const dmChannelIdStr of dmChannelIds.map(snowflakeToString)) {
    const otherId = dmToOtherUser.get(dmChannelIdStr)
    if (!otherId) continue

    const otherUser = userMap.get(snowflakeToString(otherId))
    if (!otherUser) continue

    const presence = await getPresence(snowflakeToString(otherId))
    const channel = channelMap.get(dmChannelIdStr)
    const lastMsg = lastMessages.get(dmChannelIdStr)

    results.push({
      id: dmChannelIdStr,
      recipient: {
        id: snowflakeToString(otherUser.id),
        username: otherUser.username,
        displayName: otherUser.displayName,
        avatarUrl: otherUser.avatarUrl,
        status: presence,
      },
      last_message: lastMsg ?? null,
      created_at: channel?.createdAt.toISOString() ?? null,
    })
  }

  return results
}

async function getLastMessagesForChannels(
  channelIds: bigint[],
): Promise<Map<string, { id: string; content: string; author_id: string; created_at: string }>> {
  if (channelIds.length === 0) return new Map()

  const pipeline = [
    { $match: { channel_id: { $in: channelIds.map(bigintToLong) } } },
    { $sort: { _id: -1 as const } },
    {
      $group: {
        _id: '$channel_id',
        latest_id: { $first: '$_id' },
        content: { $first: '$content' },
        author_id: { $first: '$author_id' },
        created_at: { $first: '$created_at' },
      },
    },
  ]

  const results = await messagesCollection().aggregate(pipeline).toArray()

  const map = new Map<string, { id: string; content: string; author_id: string; created_at: string }>()
  for (const r of results) {
    const channelIdStr = longToBigint(r._id as Long).toString()
    map.set(channelIdStr, {
      id: longToBigint(r.latest_id as Long).toString(),
      content: r.content as string,
      author_id: longToBigint(r.author_id as Long).toString(),
      created_at: (r.created_at as Date).toISOString(),
    })
  }

  return map
}

export async function openDmChannel(userId: bigint, recipientId: bigint) {
  if (userId === recipientId) {
    throw new ForbiddenError('Cannot open a DM with yourself')
  }

  // Check recipient exists
  const [recipient] = await db
    .select({ id: users.id, username: users.username, displayName: users.displayName, avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.id, recipientId))
    .limit(1)

  if (!recipient) {
    throw new NotFoundError('User not found')
  }

  // Check block status
  const blocked = await isBlocked(userId, recipientId)
  if (blocked) {
    throw new ForbiddenError('Cannot open a DM with this user')
  }

  // Check if DM channel already exists between these two users
  const existingChannel = await findExistingDmChannel(userId, recipientId)
  if (existingChannel) {
    const presence = await getPresence(snowflakeToString(recipientId))
    return {
      id: snowflakeToString(existingChannel),
      recipient: {
        id: snowflakeToString(recipient.id),
        username: recipient.username,
        displayName: recipient.displayName,
        avatarUrl: recipient.avatarUrl,
        status: presence,
      },
      last_message: null,
      created_at: null,
    }
  }

  // Create new DM channel
  const channelId = generateId()
  await db.transaction(async (tx) => {
    await tx.insert(dmChannels).values({ id: channelId })
    await tx.insert(dmChannelMembers).values([
      { dmChannelId: channelId, userId },
      { dmChannelId: channelId, userId: recipientId },
    ])
  })

  // Subscribe both users to the DM channel events if they're online
  // Use lazy import to avoid circular dependency (gateway -> dms -> gateway)
  const channelIdStr = snowflakeToString(channelId)
  const { subscribeUserToChannel } = await import('../gateway/gateway.handler')
  subscribeUserToChannel(snowflakeToString(userId), channelIdStr)
  subscribeUserToChannel(snowflakeToString(recipientId), channelIdStr)

  const presence = await getPresence(snowflakeToString(recipientId))

  return {
    id: channelIdStr,
    recipient: {
      id: snowflakeToString(recipient.id),
      username: recipient.username,
      displayName: recipient.displayName,
      avatarUrl: recipient.avatarUrl,
      status: presence,
    },
    last_message: null,
    created_at: new Date().toISOString(),
  }
}

async function findExistingDmChannel(userA: bigint, userB: bigint): Promise<bigint | null> {
  // Find DM channels where userA is a member
  const aMemberships = await db
    .select({ dmChannelId: dmChannelMembers.dmChannelId })
    .from(dmChannelMembers)
    .where(eq(dmChannelMembers.userId, userA))

  if (aMemberships.length === 0) return null

  // Check if userB is also in any of those channels
  const dmChannelIds = aMemberships.map((m) => m.dmChannelId)
  const [shared] = await db
    .select({ dmChannelId: dmChannelMembers.dmChannelId })
    .from(dmChannelMembers)
    .where(
      and(
        eq(dmChannelMembers.userId, userB),
        inArray(dmChannelMembers.dmChannelId, dmChannelIds),
      )
    )
    .limit(1)

  return shared?.dmChannelId ?? null
}

// Get DM channel IDs for a given user (used by gateway)
export async function getUserDmChannelIds(userId: bigint): Promise<bigint[]> {
  const rows = await db
    .select({ dmChannelId: dmChannelMembers.dmChannelId })
    .from(dmChannelMembers)
    .where(eq(dmChannelMembers.userId, userId))

  return rows.map((r) => r.dmChannelId)
}
