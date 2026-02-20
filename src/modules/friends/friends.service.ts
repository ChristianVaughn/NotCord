import { eq, and, or, inArray } from 'drizzle-orm'
import { db } from '../../config/database'
import { redis } from '../../config/redis'
import { friendships } from '../../db/schema/friendships'
import { users } from '../../db/schema/users'
import { generateId, snowflakeToString } from '../../lib/snowflake'
import { NotFoundError, ForbiddenError, ConflictError } from '../../lib/errors'
import { ServerEvent } from '../gateway/gateway.events'
import { sendToUser } from '../gateway/gateway.handler'

async function getPresence(userId: string): Promise<string> {
  try {
    return (await redis.get(`presence:${userId}`)) ?? 'offline'
  } catch {
    return 'offline'
  }
}

function formatUserWithPresence(
  user: { id: bigint; username: string; displayName: string; avatarUrl: string | null },
  presence: string,
) {
  return {
    id: snowflakeToString(user.id),
    username: user.username,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    status: presence,
  }
}

export async function getFriends(userId: bigint) {
  // Get all friendships where the user is involved
  const allFriendships = await db
    .select()
    .from(friendships)
    .where(
      or(
        eq(friendships.requesterId, userId),
        eq(friendships.addresseeId, userId),
      )
    )

  const accepted: typeof allFriendships = []
  const incoming: typeof allFriendships = []
  const outgoing: typeof allFriendships = []

  for (const f of allFriendships) {
    if (f.status === 'blocked') continue
    if (f.status === 'accepted') {
      accepted.push(f)
    } else if (f.status === 'pending') {
      if (f.addresseeId === userId) {
        incoming.push(f)
      } else {
        outgoing.push(f)
      }
    }
  }

  // Collect all other user IDs we need to fetch
  const otherUserIds = new Set<bigint>()
  for (const f of [...accepted, ...incoming, ...outgoing]) {
    otherUserIds.add(f.requesterId === userId ? f.addresseeId : f.requesterId)
  }

  // Batch fetch user info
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

  // Build response with presence
  const formatList = async (list: typeof allFriendships) => {
    const results = []
    for (const f of list) {
      const otherId = f.requesterId === userId ? f.addresseeId : f.requesterId
      const otherIdStr = snowflakeToString(otherId)
      const user = userMap.get(otherIdStr)
      if (!user) continue
      const presence = await getPresence(otherIdStr)
      results.push({
        ...formatUserWithPresence(user, presence),
        friendship_id: snowflakeToString(f.id),
        since: f.createdAt.toISOString(),
      })
    }
    return results
  }

  return {
    friends: await formatList(accepted),
    incoming: await formatList(incoming),
    outgoing: await formatList(outgoing),
  }
}

export async function sendFriendRequest(requesterId: bigint, targetUsername: string) {
  // Look up the target user by username
  const [target] = await db
    .select({ id: users.id, username: users.username, displayName: users.displayName, avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.username, targetUsername))
    .limit(1)

  if (!target) {
    throw new NotFoundError('User not found')
  }

  if (target.id === requesterId) {
    throw new ForbiddenError('Cannot send a friend request to yourself')
  }

  // Check if any friendship already exists between these users (in either direction)
  const [existing] = await db
    .select()
    .from(friendships)
    .where(
      or(
        and(eq(friendships.requesterId, requesterId), eq(friendships.addresseeId, target.id)),
        and(eq(friendships.requesterId, target.id), eq(friendships.addresseeId, requesterId)),
      )
    )
    .limit(1)

  if (existing) {
    if (existing.status === 'blocked') {
      // If the target blocked the requester, don't reveal it
      if (existing.requesterId === target.id) {
        throw new ForbiddenError('Cannot send a friend request to this user')
      }
      // If the requester blocked the target, they need to unblock first
      throw new ForbiddenError('You have blocked this user. Unblock them first.')
    }
    if (existing.status === 'accepted') {
      throw new ConflictError('You are already friends with this user')
    }
    if (existing.status === 'pending') {
      // If there's already a pending request from the target to us, auto-accept
      if (existing.requesterId === target.id) {
        await db
          .update(friendships)
          .set({ status: 'accepted' })
          .where(eq(friendships.id, existing.id))

        const requesterUser = await db
          .select({ id: users.id, username: users.username, displayName: users.displayName, avatarUrl: users.avatarUrl })
          .from(users)
          .where(eq(users.id, requesterId))
          .limit(1)

        // Notify both users
        sendToUser(snowflakeToString(target.id), ServerEvent.FRIEND_REQUEST_ACCEPT, {
          user: formatUserWithPresence(requesterUser[0], 'online'),
        })
        sendToUser(snowflakeToString(requesterId), ServerEvent.FRIEND_REQUEST_ACCEPT, {
          user: formatUserWithPresence(target, 'online'),
        })

        return { status: 'accepted' as const, user: formatUserWithPresence(target, 'online') }
      }
      throw new ConflictError('Friend request already sent')
    }
  }

  // Create new friendship
  const id = generateId()
  await db.insert(friendships).values({
    id,
    requesterId,
    addresseeId: target.id,
    status: 'pending',
  })

  // Fetch requester info for the event
  const [requester] = await db
    .select({ id: users.id, username: users.username, displayName: users.displayName, avatarUrl: users.avatarUrl })
    .from(users)
    .where(eq(users.id, requesterId))
    .limit(1)

  // Notify the target user via gateway
  sendToUser(snowflakeToString(target.id), ServerEvent.FRIEND_REQUEST_CREATE, {
    user: formatUserWithPresence(requester, 'online'),
    friendship_id: snowflakeToString(id),
  })

  return { status: 'pending' as const, user: formatUserWithPresence(target, 'offline') }
}

export async function acceptFriendRequest(userId: bigint, otherUserId: bigint) {
  // Find a pending request where the other user is the requester and we are the addressee
  const [request] = await db
    .select()
    .from(friendships)
    .where(
      and(
        eq(friendships.requesterId, otherUserId),
        eq(friendships.addresseeId, userId),
        eq(friendships.status, 'pending'),
      )
    )
    .limit(1)

  if (!request) {
    throw new NotFoundError('No pending friend request from this user')
  }

  await db
    .update(friendships)
    .set({ status: 'accepted' })
    .where(eq(friendships.id, request.id))

  // Fetch both users for the event
  const userRows = await db
    .select({ id: users.id, username: users.username, displayName: users.displayName, avatarUrl: users.avatarUrl })
    .from(users)
    .where(inArray(users.id, [userId, otherUserId]))

  const userMap = new Map(userRows.map((u) => [snowflakeToString(u.id), u]))
  const currentUser = userMap.get(snowflakeToString(userId))!
  const otherUser = userMap.get(snowflakeToString(otherUserId))!

  // Notify both users
  sendToUser(snowflakeToString(otherUserId), ServerEvent.FRIEND_REQUEST_ACCEPT, {
    user: formatUserWithPresence(currentUser, 'online'),
  })
  sendToUser(snowflakeToString(userId), ServerEvent.FRIEND_REQUEST_ACCEPT, {
    user: formatUserWithPresence(otherUser, 'online'),
  })
}

export async function removeFriend(userId: bigint, otherUserId: bigint) {
  // Find any non-blocked friendship between these users
  const [friendship] = await db
    .select()
    .from(friendships)
    .where(
      and(
        or(
          and(eq(friendships.requesterId, userId), eq(friendships.addresseeId, otherUserId)),
          and(eq(friendships.requesterId, otherUserId), eq(friendships.addresseeId, userId)),
        ),
        or(eq(friendships.status, 'accepted'), eq(friendships.status, 'pending')),
      )
    )
    .limit(1)

  if (!friendship) {
    throw new NotFoundError('No friendship found with this user')
  }

  await db.delete(friendships).where(eq(friendships.id, friendship.id))

  // Notify both users
  sendToUser(snowflakeToString(userId), ServerEvent.FRIEND_REMOVE, {
    user_id: snowflakeToString(otherUserId),
  })
  sendToUser(snowflakeToString(otherUserId), ServerEvent.FRIEND_REMOVE, {
    user_id: snowflakeToString(userId),
  })
}

export async function blockUser(userId: bigint, targetUserId: bigint) {
  if (userId === targetUserId) {
    throw new ForbiddenError('Cannot block yourself')
  }

  // Check target exists
  const [target] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1)

  if (!target) {
    throw new NotFoundError('User not found')
  }

  // Check if a friendship exists in either direction
  const [existing] = await db
    .select()
    .from(friendships)
    .where(
      or(
        and(eq(friendships.requesterId, userId), eq(friendships.addresseeId, targetUserId)),
        and(eq(friendships.requesterId, targetUserId), eq(friendships.addresseeId, userId)),
      )
    )
    .limit(1)

  if (existing) {
    if (existing.status === 'blocked' && existing.requesterId === userId) {
      // Already blocked by us
      return
    }

    // Delete existing friendship and create a new block record with us as requester
    await db.delete(friendships).where(eq(friendships.id, existing.id))
  }

  // Create block (requester = blocker)
  await db.insert(friendships).values({
    id: generateId(),
    requesterId: userId,
    addresseeId: targetUserId,
    status: 'blocked',
  })

  // Notify the target that the friendship was removed (don't reveal block)
  sendToUser(snowflakeToString(targetUserId), ServerEvent.FRIEND_REMOVE, {
    user_id: snowflakeToString(userId),
  })
}

export async function unblockUser(userId: bigint, targetUserId: bigint) {
  const [block] = await db
    .select()
    .from(friendships)
    .where(
      and(
        eq(friendships.requesterId, userId),
        eq(friendships.addresseeId, targetUserId),
        eq(friendships.status, 'blocked'),
      )
    )
    .limit(1)

  if (!block) {
    throw new NotFoundError('User is not blocked')
  }

  await db.delete(friendships).where(eq(friendships.id, block.id))
}

// Helper: check if user A is blocked by user B
export async function isBlocked(userA: bigint, userB: bigint): Promise<boolean> {
  const [block] = await db
    .select({ id: friendships.id })
    .from(friendships)
    .where(
      and(
        or(
          and(eq(friendships.requesterId, userA), eq(friendships.addresseeId, userB)),
          and(eq(friendships.requesterId, userB), eq(friendships.addresseeId, userA)),
        ),
        eq(friendships.status, 'blocked'),
      )
    )
    .limit(1)

  return !!block
}
